from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_reports_ok() -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_metrics_are_served_for_prometheus() -> None:
    response = client.get("/metrics/")

    assert response.status_code == 200
    assert "booknearbuy_ml_feed_rebuild_seconds_count" in response.text
    assert "booknearbuy_ml_job_failures_total" in response.text
