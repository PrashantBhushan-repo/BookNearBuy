"""
What Prometheus reads from the ML service (R7): how long each background job took, how big its
output was, and when it last succeeded. Nothing about any person.
"""

from prometheus_client import Counter, Gauge, Histogram

REBUILD_SECONDS = Histogram(
    "booknearbuy_ml_feed_rebuild_seconds",
    "Time to recompute every recommendation list into Redis.",
    buckets=(0.5, 1, 2, 5, 10, 30, 60, 120),
)
REBUILD_LISTS = Gauge("booknearbuy_ml_feed_lists", "Lists written by the last successful rebuild.")
REFRESH_SECONDS = Histogram(
    "booknearbuy_ml_content_refresh_seconds",
    "Time to embed changed books and rebuild the 'more like this' and 'also read' lists.",
    buckets=(1, 5, 15, 60, 300, 900, 1800),
)
LAST_SUCCESS = Gauge(
    "booknearbuy_ml_last_success_timestamp_seconds",
    "Unix time of the last successful run of each job.",
    ["job"],
)
FAILURES = Counter("booknearbuy_ml_job_failures_total", "Failed runs of each job.", ["job"])
