"""Unit tests for GPX and TCX activity file parsing and XML security guards."""

from __future__ import annotations

import time
import tracemalloc
from datetime import UTC, datetime

import pytest

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.workouts.domain import (
    MAX_IMPORT_BATCH,
    ActivityType,
    LoadSource,
    WorkoutSource,
    session_load,
)
from buddy_coach.workouts.fit import FitNoActivityError, FitUnreadableError, workouts_from_file
from buddy_coach.workouts.gpx_tcx import workouts_from_gpx_tcx
from buddy_coach.workouts.schemas import RejectedWorkout
from tests.support import FIT_RUN, fit_file

GPX_SAMPLE = b"""<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"
     xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk>
    <name>Morning Trail</name>
    <type>trail_running</type>
    <trkseg>
      <trkpt lat="47.3769" lon="8.5417">
        <ele>400.0</ele>
        <time>2026-11-18T07:00:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="47.3859" lon="8.5417">
        <ele>401.5</ele>
        <time>2026-11-18T07:10:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>160</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="47.3949" lon="8.5417">
        <ele>410.0</ele>
        <time>2026-11-18T07:20:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="47.4049" lon="8.5417">
        <ele>410.0</ele>
        <time>2026-11-18T08:20:00Z</time>
      </trkpt>
      <trkpt lat="47.4139" lon="8.5417">
        <ele>412.0</ele>
        <time>2026-11-18T08:30:00Z</time>
      </trkpt>
    </trkseg>
  </trk>
</gpx>
"""

TCX_SAMPLE = b"""<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="Biking">
      <Id>2026-11-18T06:00:00Z</Id>
      <Lap StartTime="2026-11-18T06:00:00Z">
        <TotalTimeSeconds>1200</TotalTimeSeconds>
        <DistanceMeters>8000</DistanceMeters>
        <Calories>280</Calories>
        <AverageHeartRateBpm><Value>140</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>155</Value></MaximumHeartRateBpm>
        <Track>
          <Trackpoint><Time>2026-11-18T06:00:00Z</Time><AltitudeMeters>400</AltitudeMeters></Trackpoint>
          <Trackpoint><Time>2026-11-18T06:10:00Z</Time><AltitudeMeters>402</AltitudeMeters></Trackpoint>
          <Trackpoint><Time>2026-11-18T06:20:00Z</Time><AltitudeMeters>420</AltitudeMeters></Trackpoint>
        </Track>
      </Lap>
      <Lap StartTime="2026-11-18T06:20:00Z">
        <TotalTimeSeconds>2400</TotalTimeSeconds>
        <DistanceMeters>16000</DistanceMeters>
        <Calories>520</Calories>
        <AverageHeartRateBpm><Value>155</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>172</Value></MaximumHeartRateBpm>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
"""


def test_gpx_parses_segments_haversine_hysteresis_and_hr() -> None:
    [workout] = workouts_from_file(GPX_SAMPLE)
    assert workout.source is WorkoutSource.FIT_FILE
    assert workout.external_id.startswith("gpx-")
    assert workout.activity is ActivityType.TRAIL_RUNNING
    # Pause between 07:20 and 08:20 is excluded: 20 min + 10 min = 30 min.
    assert workout.duration_min == 30.0
    # 3 steps of 0.01 deg lat (~1 km each), jump across pause excluded.
    assert workout.distance_km is not None
    assert 2.8 <= workout.distance_km <= 3.3
    # 1.5 m jitter ignored, 400 -> 410 counts as 10 m, 410 -> 412 ignored.
    assert workout.elevation_gain_m == 10.0
    assert (workout.avg_hr, workout.max_hr) == (150.0, 160.0)


def test_gpx_without_namespace_ignores_nan_and_inf() -> None:
    data = b"""<gpx><trk><type>Running</type><trkseg>
      <trkpt lat="NaN" lon="8.5"><ele>inf</ele><time>2026-11-18T07:00:00Z</time></trkpt>
      <trkpt lat="47.0" lon="8.5"><ele>100</ele><time>2026-11-18T07:30:00Z</time></trkpt>
    </trkseg></trk></gpx>"""
    [workout] = workouts_from_gpx_tcx(data)
    assert workout.activity is ActivityType.RUNNING
    assert workout.duration_min == 30.0
    assert workout.distance_km is None
    assert workout.elevation_gain_m is None


def test_tcx_merges_laps_with_weighted_hr_and_elevation() -> None:
    [workout] = workouts_from_file(TCX_SAMPLE)
    assert workout.source is WorkoutSource.FIT_FILE
    assert workout.external_id.startswith("tcx-")
    assert workout.activity is ActivityType.CYCLING
    assert workout.duration_min == 60.0
    assert workout.distance_km == 24.0
    assert workout.kcal == 800.0
    assert workout.elevation_gain_m == 20.0
    # Weighted average: (140*1200 + 155*2400) / 3600 = 150.0
    assert (workout.avg_hr, workout.max_hr) == (150.0, 172.0)


def test_tcx_falls_back_to_activity_id_and_clamps_hr_order() -> None:
    data = b"""<TrainingCenterDatabase><Activities><Activity Sport="Running">
      <Id>2026-11-18T06:00:00Z</Id>
      <Lap>
        <TotalTimeSeconds>1800</TotalTimeSeconds>
        <AverageHeartRateBpm><Value>160</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>158</Value></MaximumHeartRateBpm>
      </Lap>
    </Activity></Activities></TrainingCenterDatabase>"""
    [workout] = workouts_from_gpx_tcx(data)
    assert workout.started_at.hour == 6
    assert (workout.avg_hr, workout.max_hr) == (160.0, 160.0)


def test_empty_gpx_raises_no_activity() -> None:
    with pytest.raises(FitNoActivityError):
        workouts_from_gpx_tcx(b"<gpx><trk><trkseg><trkpt lat='1' lon='2'/></trkseg></trk></gpx>")


@pytest.mark.parametrize(
    "payload",
    [
        b"<!DOCTYPE gpx [<!ENTITY xxe 'boom'>]><gpx/>",
        b"<?xml version='1.0'?><!entity foo 'bar'><gpx/>",
        b"\xff\xfe<\x00g\x00p\x00x\x00/\x00>\x00",
        b"<html/>",
        b"<gpx><broken",
    ],
)
def test_unsafe_or_malformed_xml_is_rejected(payload: bytes) -> None:
    with pytest.raises(FitUnreadableError):
        workouts_from_file(payload)


def test_too_many_tracks_is_rejected() -> None:
    tracks = b"".join(b"<trk/>" for _ in range(MAX_IMPORT_BATCH + 1))
    with pytest.raises(ValidationFailedError) as exc:
        workouts_from_gpx_tcx(b"<gpx>" + tracks + b"</gpx>")
    assert exc.value.reason == "fit_too_many_sessions"


def test_session_load_falls_back_when_rest_hr_meets_ceiling() -> None:
    # An 80-year-old swimmer has predicted ceiling 142 bpm; resting HR 145 must not crash.
    result = session_load(
        ActivityType.SWIMMING, 45, rpe=None, avg_hr=135, age_years=80, rest_hr=145
    )
    assert result.source is LoadSource.HEART_RATE
    assert result.load > 0


def _gpx(*times: str, hr: tuple[int, ...] = (), sport: str = "running", extra: str = "") -> bytes:
    """A track with one point per time."""
    points = "".join(
        f'<trkpt lat="47.{i}" lon="8.5"><time>{time}</time>'
        + (f"<extensions><hr>{hr[i]}</hr></extensions>" if hr else "")
        + "</trkpt>"
        for i, time in enumerate(times)
    )
    track = f"<trk><type>{sport}</type><trkseg>{points}</trkseg></trk>"
    return f"<gpx>{extra}{track}</gpx>".encode()


def _tcx(start: str, seconds: int = 1800, *, hr: int = 150, max_hr: int = 170) -> bytes:
    return f"""<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>{start}</Id>
      <Lap StartTime="{start}"><TotalTimeSeconds>{seconds}</TotalTimeSeconds>
        <AverageHeartRateBpm><Value>{hr}</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>{max_hr}</Value></MaximumHeartRateBpm>
      </Lap></Activity></Activities></TrainingCenterDatabase>""".encode()


RUN = ("2026-11-18T07:00:00Z", "2026-11-18T07:30:00Z")


@pytest.mark.parametrize(
    "encoding",
    ["shift_jis", "big5", "utf-7", "nonsense", "cp037", "utf-16", "rot13", "", "x\xe4"],
)
def test_an_encoding_that_cannot_be_read_is_refused(encoding: str) -> None:
    declaration = f'<?xml version="1.0" encoding="{encoding}"?>'.encode("latin-1")
    with pytest.raises(FitUnreadableError):
        workouts_from_file(declaration + _gpx(*RUN))


@pytest.mark.parametrize("encoding", ["UTF-8", "us-ascii", "ISO-8859-1", "windows-1252"])
def test_usual_encodings_are_read(encoding: str) -> None:
    declaration = f"<?xml version='1.0' encoding='{encoding}'?>".encode()
    assert len(workouts_from_file(declaration + _gpx(*RUN))) == 1
    assert len(workouts_from_file(b"\xef\xbb\xbf" + _gpx(*RUN))) == 1


def test_the_id_names_the_activity_not_the_file() -> None:
    [first] = workouts_from_file(_gpx(*RUN))
    [again] = workouts_from_file(_gpx(*RUN, hr=(140, 150), extra="<metadata/>"))
    [millis] = workouts_from_file(_gpx("2026-11-18T07:00:00.000Z", RUN[1]))
    [offset] = workouts_from_file(_gpx("2026-11-18T08:00:00+01:00", RUN[1]))
    assert {w.external_id for w in (again, millis, offset)} == {first.external_id}
    [later] = workouts_from_file(_gpx("2026-11-18T07:01:00Z", RUN[1]))
    [ride] = workouts_from_file(_gpx(*RUN, sport="cycling"))
    twice = workouts_from_file(_gpx(*RUN).replace(b"</trk>", b"</trk>" + _gpx(*RUN)[5:-6]))
    ids = {w.external_id for w in (first, later, ride, *twice)}
    assert len(twice) == 2
    assert len(ids) == 4  # the first of the two is the same activity

    [tcx] = workouts_from_file(_tcx(RUN[0]))
    [tcx_again] = workouts_from_file(_tcx(RUN[0], hr=151))
    assert tcx.external_id == tcx_again.external_id
    assert tcx.external_id != first.external_id


def test_one_impossible_heart_rate_does_not_count() -> None:
    [workout] = workouts_from_file(_gpx(*RUN, "2026-11-18T07:31:00Z", hr=(140, 250, 150)))
    assert (workout.avg_hr, workout.max_hr) == (145, 150)
    [none] = workouts_from_file(_gpx(*RUN, hr=(250, 12)))
    assert (none.avg_hr, none.max_hr) == (None, None)
    [tcx] = workouts_from_file(_tcx(RUN[0], hr=150, max_hr=245))
    assert (tcx.avg_hr, tcx.max_hr) == (150, None)


def test_a_track_without_length_or_start_is_skipped_and_named() -> None:
    data = b"<gpx>" + b"".join(
        _gpx(*times)[5:-6] for times in (RUN, (RUN[0], "2026-11-18T07:00:02Z"), ("never",))
    )
    rejected: list[RejectedWorkout] = []
    assert len(workouts_from_file(data + b"</gpx>", "UTC", rejected)) == 1
    assert [(r.index, r.reason) for r in rejected] == [
        (1, "duration_min: too_short"),
        (2, "started_at: missing"),
    ]


def test_times_without_a_zone_are_local_and_keep_the_id_when_the_zone_changes() -> None:
    late = _gpx("2026-11-18T23:00:00", "2026-11-18T23:30:00")
    [zurich] = workouts_from_file(late, "Europe/Zurich")
    assert zurich.started_at == datetime(2026, 11, 18, 22, 0, tzinfo=UTC)
    assert zurich.duration_min == 30
    [new_york] = workouts_from_file(late, "America/New_York")
    assert new_york.started_at == datetime(2026, 11, 19, 4, 0, tzinfo=UTC)
    assert new_york.external_id == zurich.external_id
    [tcx] = workouts_from_file(_tcx("2026-11-18T23:00:00"), "Europe/Zurich")
    assert tcx.started_at == zurich.started_at
    [with_zone] = workouts_from_file(_gpx(*RUN), "Europe/Zurich")
    assert with_zone.started_at == datetime(2026, 11, 18, 7, 0, tzinfo=UTC)


def test_the_hours_of_the_clock_change_are_read() -> None:
    # 25 October 2026: 02:00-03:00 comes twice. 29 March 2026: it does not exist.
    [twice] = workouts_from_file(
        _gpx("2026-10-25T02:15:00", "2026-10-25T02:45:00"), "Europe/Zurich"
    )
    assert twice.started_at == datetime(2026, 10, 25, 0, 15, tzinfo=UTC)
    assert twice.duration_min == 30
    [across] = workouts_from_file(
        _gpx("2026-10-25T01:30:00", "2026-10-25T03:30:00"), "Europe/Zurich"
    )
    assert across.duration_min == 180
    [missing] = workouts_from_file(
        _gpx("2026-03-29T02:30:00", "2026-03-29T03:45:00"), "Europe/Zurich"
    )
    assert missing.started_at == datetime(2026, 3, 29, 1, 30, tzinfo=UTC)
    assert missing.duration_min == 15
    with pytest.raises(FitNoActivityError):  # outside what a date can be
        workouts_from_file(_gpx("0001-01-01T00:00:00"), "Europe/Zurich")


_MANY = range(60_000)


@pytest.mark.parametrize(
    "extra",
    [
        "<x " + " ".join(f'a{i}=""' for i in _MANY) + "/>",
        "".join(f"<n{i}/>" for i in _MANY),
        "".join(f'<x a{i}=""/>' for i in _MANY),
        "".join(f'<x xmlns:p{i}="u"/>' for i in _MANY),
        "<a>" * 60_000 + "</a>" * 60_000,
    ],
    ids=["attributes", "names", "attribute names", "prefixes", "depth"],
)
def test_xml_that_would_fill_the_memory_is_refused(extra: str) -> None:
    with pytest.raises(FitUnreadableError):
        workouts_from_file(_gpx(*RUN, extra=extra))


def test_read_elements_are_freed() -> None:
    data = _gpx(*RUN, extra="<wpt><name>a</name></wpt>" * 60_000)
    tracemalloc.start()
    try:
        assert len(workouts_from_file(data)) == 1
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert peak < 6 * len(data)  # the elements alone would take 6 MB and more


_LONG = 1_000_000


@pytest.mark.parametrize(
    "data",
    [
        _gpx(*RUN, extra="<b/>" * 30_000).replace(b"<gpx>", b'<gpx xmlns="' + b"u" * _LONG + b'">'),
        _gpx(*RUN, extra='<p:b p:a="" p:c=""/>' * 30_000).replace(
            b"<gpx>", b'<gpx xmlns:p="' + b"u" * _LONG + b'">'
        ),
        _gpx(*RUN, extra="<desc>" + "ab\n" * _LONG + "</desc>"),
        _gpx(*RUN, extra="<desc>" + "ab<!---->" * 300_000 + "</desc>"),
        _gpx(*RUN, extra="<desc>" + "&amp;ab" * 400_000 + "</desc>"),
    ],
    ids=["namespace", "namespace of attributes", "lines", "comments", "entities"],
)
def test_long_texts_and_namespaces_cost_little(data: bytes) -> None:
    started = time.thread_time()
    tracemalloc.start()
    try:
        assert len(workouts_from_file(data)) == 1
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert time.thread_time() - started < 5
    assert peak < 10 * _LONG


def test_a_real_file_with_a_long_description_and_extensions_is_read() -> None:
    names = 'xmlns="http://www.topografix.com/GPX/1/1" xmlns:ns3="http://www.garmin.com/x/v1"'
    point = (
        '<trkpt lat="47.{0}" lon="8.5"><time>2026-11-18T07:{0:02}:00Z</time><extensions>'
        '<ns3:TrackPointExtension xmlns:ns3="http://www.garmin.com/x/v1"><ns3:hr>150</ns3:hr>'
        "<ns3:cad>85</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>"
    )
    points = "".join(point.format(i) for i in range(60))
    text = "A long run = a good day &amp; more.\n" * 5_000
    data = (
        f"<gpx {names}><metadata><desc><![CDATA[{text}]]></desc></metadata>"
        f"<trk><desc>{text}</desc><type> <!-- sport -->trail_running</type>"
        f"<trkseg>{points}</trkseg></trk></gpx>"
    )
    [workout] = workouts_from_file(data.encode())
    assert workout.activity is ActivityType.TRAIL_RUNNING
    assert (workout.duration_min, workout.avg_hr) == (59, 150)


def test_a_file_full_of_opening_brackets_is_refused_at_once() -> None:
    started = time.thread_time()
    with pytest.raises(FitUnreadableError):
        workouts_from_file(b"<gpx>" + b"<" * 10_000_000)
    assert time.thread_time() - started < 0.5


@pytest.mark.parametrize("data", [_gpx(*RUN), fit_file(FIT_RUN)], ids=["gpx", "fit"])
def test_a_decode_that_takes_too_long_is_given_up(
    data: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert len(workouts_from_file(data)) == 1
    monkeypatch.setattr("buddy_coach.workouts.fit.MAX_DECODE_SECONDS", 0.0)
    with pytest.raises(ValidationFailedError, match="too large") as refused:
        workouts_from_file(data)
    assert (refused.value.code, refused.value.reason) == ("validation_failed", "fit_too_large")
