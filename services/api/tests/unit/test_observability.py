"""Unit and in-process ASGI tests for metrics, W3C traceparent, and /metrics auth."""

from __future__ import annotations

import json
import logging
import re

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from pydantic import ValidationError

from buddy_coach.core.logging import JsonFormatter, trace_id_var
from buddy_coach.core.metrics import PROMETHEUS_CONTENT_TYPE, MetricsRegistry
from buddy_coach.core.middleware import (
    UnhandledErrorMiddleware,
    parse_or_new_traceparent,
)
from buddy_coach.health.router import _authorized_bearer
from buddy_coach.main import create_app
from tests.support import make_settings, production_settings

TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
METRICS_TOKEN = "metrics-token-" + "a" * 32


def test_metrics_registry_renders_valid_prometheus_exposition() -> None:
    reg = MetricsRegistry()
    reg.record_request("GET", "/health/live", 200, 0.005)
    reg.record_request("GET", "/health/live", 200, 0.2)
    reg.record_request("GET", "/health/live", 500, 15.0)
    reg.inc_unhandled_error()

    text = reg.render_prometheus()
    assert text.count("# TYPE http_requests_total counter") == 1
    assert text.count("# TYPE http_request_duration_seconds histogram") == 1
    assert text.count("# TYPE http_unhandled_errors_total counter") == 1
    assert 'http_requests_total{method="GET",route="/health/live",status_class="2xx"} 2' in text
    assert 'http_requests_total{method="GET",route="/health/live",status_class="5xx"} 1' in text
    # Cumulative buckets: 0.005 <= 0.01 (1), 0.2 <= 0.25 (2), 15.0 only in +Inf (3).
    assert (
        'http_request_duration_seconds_bucket{method="GET",route="/health/live",le="0.01"} 1'
        in text
    )
    assert (
        'http_request_duration_seconds_bucket{method="GET",route="/health/live",le="0.25"} 2'
        in text
    )
    assert (
        'http_request_duration_seconds_bucket{method="GET",route="/health/live",le="10"} 2' in text
    )
    assert (
        'http_request_duration_seconds_bucket{method="GET",route="/health/live",le="+Inf"} 3'
        in text
    )
    assert 'http_request_duration_seconds_count{method="GET",route="/health/live"} 3' in text
    assert 'http_request_duration_seconds_sum{method="GET",route="/health/live"} 15.205000' in text
    assert "http_unhandled_errors_total 1\n" in text


def test_metrics_registry_bounds_cardinality_and_escapes_labels() -> None:
    reg = MetricsRegistry()
    reg.record_request("PROPFIND", 'a"b\\c\nd', 999, -1.0)
    text = reg.render_prometheus()
    assert 'method="OTHER"' in text
    assert 'status_class="other"' in text
    assert 'route="a\\"b\\\\c\\nd"' in text
    assert (
        'http_request_duration_seconds_sum{method="OTHER",route="a\\"b\\\\c\\nd"} 0.000000' in text
    )


def test_parse_or_new_traceparent() -> None:
    valid_trace = "4bf92f3577b34da6a3ce929d0e0e4736"
    valid_parent = "00f067aa0ba902b7"
    incoming = f"00-{valid_trace}-{valid_parent}-00"
    trace_id, header = parse_or_new_traceparent(incoming)
    assert trace_id == valid_trace
    match = TRACEPARENT_RE.match(header)
    assert match is not None
    assert match.group(1) == valid_trace
    assert match.group(2) != valid_parent  # fresh server hop span id
    assert match.group(3) == "00"

    for bad in (
        "",
        "not-a-traceparent",
        "01-" + valid_trace + "-" + valid_parent + "-01",
        "00-" + "0" * 32 + "-" + valid_parent + "-01",
        "00-" + valid_trace + "-" + "0" * 16 + "-01",
        "00-" + valid_trace.upper() + "-" + valid_parent + "-01",
        incoming + "\n",
    ):
        gen_trace, gen_header = parse_or_new_traceparent(bad)
        m = TRACEPARENT_RE.match(gen_header)
        assert m is not None
        assert m.group(1) == gen_trace
        assert gen_trace != "0" * 32
        assert m.group(2) != "0" * 16
        assert m.group(3) == "01"


async def test_metrics_endpoint_auth_and_isolation() -> None:
    disabled_app = create_app(make_settings(metrics_token=None))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=disabled_app), base_url="http://test"
    ) as client:
        res = await client.get("/metrics")
    assert res.status_code == 404
    assert res.headers["cache-control"] == "no-store"

    app_a = create_app(make_settings(metrics_token=METRICS_TOKEN))
    app_b = create_app(make_settings(metrics_token=METRICS_TOKEN))
    async with (
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app_a), base_url="http://test"
        ) as client_a,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app_b), base_url="http://test"
        ) as client_b,
    ):
        # Missing / malformed / wrong / non-ASCII bearer headers -> 401 with no-store & challenge.
        assert _authorized_bearer("Bearer café", METRICS_TOKEN) is False
        for headers in (
            {},
            {"Authorization": "Basic abc"},
            {"Authorization": f"Bearer  {METRICS_TOKEN}"},
            {"Authorization": f"Bearer {METRICS_TOKEN} extra"},
            {"Authorization": "Bearer wrong"},
        ):
            denied = await client_a.get("/metrics", headers=headers)
            assert denied.status_code == 401
            assert denied.headers["cache-control"] == "no-store"
            assert denied.headers["www-authenticate"] == "Bearer"

        await client_a.get("/health/live")
        await client_a.get("/does-not-exist")
        ok_a = await client_a.get("/metrics", headers={"Authorization": f"bearer {METRICS_TOKEN}"})
        ok_b = await client_b.get("/metrics", headers={"Authorization": f"Bearer {METRICS_TOKEN}"})

    assert ok_a.status_code == 200
    assert ok_a.headers["content-type"].startswith(PROMETHEUS_CONTENT_TYPE.split(";")[0])
    assert ok_a.headers["cache-control"] == "no-store"
    assert (
        'http_requests_total{method="GET",route="/health/live",status_class="2xx"} 1' in ok_a.text
    )
    assert 'route="unmatched"' in ok_a.text
    assert "/does-not-exist" not in ok_a.text  # never leaks raw unmatched paths
    assert "/health/live" not in ok_b.text  # per-app registry isolation


async def test_unhandled_error_counter_increments_mid_stream() -> None:
    metrics = MetricsRegistry()
    inner = FastAPI()

    @inner.get("/stream-fail")
    async def stream_fail() -> StreamingResponse:
        async def chunks():  # type: ignore[no-untyped-def]
            yield b"start"
            raise RuntimeError("boom mid-stream")

        return StreamingResponse(chunks(), media_type="text/plain")

    wrapped = UnhandledErrorMiddleware(inner, metrics=metrics)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=wrapped), base_url="http://test"
    ) as client:
        with pytest.raises(RuntimeError, match="boom mid-stream"):
            await client.get("/stream-fail")
    assert "http_unhandled_errors_total 1\n" in metrics.render_prometheus()


async def test_traceparent_header_and_log_correlation() -> None:
    app = create_app(make_settings())
    incoming_trace = "0af7651916cd43dd8448eb211c80319c"
    incoming = f"00-{incoming_trace}-b7ad6b7169203331-01"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.get("/health/live", headers={"traceparent": incoming})
    assert res.status_code == 200
    echoed = res.headers["traceparent"]
    m = TRACEPARENT_RE.match(echoed)
    assert m is not None
    assert m.group(1) == incoming_trace
    assert m.group(2) != "b7ad6b7169203331"
    assert trace_id_var.get() is None  # reset after request

    token = trace_id_var.set(incoming_trace)
    try:
        record = logging.LogRecord("test", logging.INFO, "", 0, "hello", (), None)
        payload = json.loads(JsonFormatter().format(record))
        assert payload["trace_id"] == incoming_trace
    finally:
        trace_id_var.reset(token)


def test_metrics_token_config_validation() -> None:
    assert make_settings(metrics_token="   ").metrics_token is None
    with pytest.raises(ValidationError, match="ASCII"):
        make_settings(metrics_token="café-" + "x" * 32)
    for inner in (" ", "\t", "\n", "\x00", "\x7f"):
        with pytest.raises(ValidationError, match="ASCII"):
            make_settings(metrics_token=f"{'x' * 32}{inner}{'x' * 32}")
    with pytest.raises(ValidationError, match="32 characters in staging and production"):
        production_settings(metrics_token="too-short")
    assert production_settings(metrics_token=METRICS_TOKEN).metrics_token is not None
