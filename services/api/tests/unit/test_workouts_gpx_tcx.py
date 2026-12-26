"""Unit tests for GPX and TCX activity file parsing and XML security guards."""

from __future__ import annotations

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
