"""Pure stdlib Prometheus text metrics (zero PII, zero health-data labels).

Counts and histograms live in memory per process, so they assume a single API worker
(``uvicorn --workers 1``, see ``infra/production/compose.prod.yml``) and reset on restart.
"""

from __future__ import annotations

import threading
from collections import defaultdict

PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"

ALLOWED_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"})
DURATION_BUCKETS: tuple[float, ...] = (0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)


def _escape_label(value: str) -> str:
    """Escape a Prometheus label value per text exposition format v0.0.4."""
    return value.replace("\\", "\\\\").replace("\n", "\\n").replace('"', '\\"')


def _normalize_method(method: str) -> str:
    upper = method.upper()
    return upper if upper in ALLOWED_METHODS else "OTHER"


def _status_class(status_code: int) -> str:
    if 100 <= status_code <= 599:
        return f"{status_code // 100}xx"
    return "other"


class MetricsRegistry:
    """Thread-safe per-app HTTP metrics registry with bounded label cardinality."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: dict[tuple[str, str, str], int] = defaultdict(int)
        self._duration_buckets: dict[tuple[str, str], list[int]] = {}
        self._duration_sum: dict[tuple[str, str], float] = defaultdict(float)
        self._duration_count: dict[tuple[str, str], int] = defaultdict(int)
        self._unhandled_errors = 0

    def record_request(
        self, method: str, route: str, status_code: int, duration_seconds: float
    ) -> None:
        """Record one completed HTTP request using its matched route template."""
        norm_method = _normalize_method(method)
        norm_status = _status_class(status_code)
        dur = max(0.0, duration_seconds)
        with self._lock:
            self._requests[(norm_method, route, norm_status)] += 1
            hist_key = (norm_method, route)
            buckets = self._duration_buckets.get(hist_key)
            if buckets is None:
                buckets = [0] * len(DURATION_BUCKETS)
                self._duration_buckets[hist_key] = buckets
            for idx, bound in enumerate(DURATION_BUCKETS):
                if dur <= bound:
                    buckets[idx] += 1
            self._duration_sum[hist_key] += dur
            self._duration_count[hist_key] += 1

    def inc_unhandled_error(self) -> None:
        """Increment the count of unhandled exceptions escaping handlers."""
        with self._lock:
            self._unhandled_errors += 1

    def render_prometheus(self) -> str:
        """Render all metrics in Prometheus text exposition format v0.0.4."""
        with self._lock:
            requests = sorted(self._requests.items())
            hist_keys = sorted(self._duration_count)
            buckets_copy = {k: list(self._duration_buckets[k]) for k in hist_keys}
            sums_copy = {k: self._duration_sum[k] for k in hist_keys}
            counts_copy = {k: self._duration_count[k] for k in hist_keys}
            errors = self._unhandled_errors

        lines: list[str] = [
            "# HELP http_requests_total Total HTTP requests by method, route, and status class.",
            "# TYPE http_requests_total counter",
        ]
        for (method, route, status_class), count in requests:
            m, r, s = _escape_label(method), _escape_label(route), _escape_label(status_class)
            lines.append(
                f'http_requests_total{{method="{m}",route="{r}",status_class="{s}"}} {count}'
            )

        lines.extend(
            [
                "# HELP http_request_duration_seconds HTTP request latency in seconds.",
                "# TYPE http_request_duration_seconds histogram",
            ]
        )
        for key in hist_keys:
            m, r = _escape_label(key[0]), _escape_label(key[1])
            for bound, count in zip(DURATION_BUCKETS, buckets_copy[key], strict=True):
                lines.append(
                    f'http_request_duration_seconds_bucket{{method="{m}",route="{r}",'
                    f'le="{bound:g}"}} {count}'
                )
            total_count = counts_copy[key]
            lines.append(
                f'http_request_duration_seconds_bucket{{method="{m}",route="{r}",'
                f'le="+Inf"}} {total_count}'
            )
            lines.append(
                f'http_request_duration_seconds_sum{{method="{m}",route="{r}"}} '
                f"{sums_copy[key]:.6f}"
            )
            lines.append(
                f'http_request_duration_seconds_count{{method="{m}",route="{r}"}} {total_count}'
            )

        lines.extend(
            [
                "# HELP http_unhandled_errors_total Unhandled exceptions raised during requests.",
                "# TYPE http_unhandled_errors_total counter",
                f"http_unhandled_errors_total {errors}",
            ]
        )
        return "\n".join(lines) + "\n"
