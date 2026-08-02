from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.errors import ConflictError
from app.jobs import JobDatabase
from app.main import app
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.models import ProjectManifest
from app.pipelines import PipelineRunner
from app.service import DemoformService
from app.storage import LocalObjectStore


def test_local_presigned_url_is_http_reachable(tmp_path: Path, monkeypatch) -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    manifests = ManifestRepository(storage, jobs)
    service = DemoformService(
        settings,
        storage,
        jobs,
        manifests,
        MediaEngine(settings),
        PipelineRunner(settings, storage, jobs),
    )
    project_id = "A" * 22
    manifests.create(ProjectManifest(project_id=project_id, title="Local playback"))
    key = f"projects/{project_id}/renders/final/v1.mp4"
    storage.put_bytes(key, b"video-bytes", content_type="video/mp4", immutable=True)
    monkeypatch.setattr("app.main.get_service", lambda: service)

    url = storage.presign_get(key)
    response = TestClient(app).get(url)

    assert url.startswith("/api/local-assets?")
    assert response.status_code == 200
    assert response.content == b"video-bytes"
    assert response.headers["content-type"].startswith("video/mp4")


def test_local_file_upload_is_immutable_and_byte_exact(tmp_path: Path) -> None:
    storage = LocalObjectStore(tmp_path / "objects")
    source = tmp_path / "recording.mp4"
    source.write_bytes(b"streamed-video-bytes")

    stored = storage.put_file(
        "projects/project/source/recording.mp4",
        source,
        content_type="video/mp4",
        immutable=True,
    )
    payload, fetched = storage.get_bytes(stored.key)

    assert payload == b"streamed-video-bytes"
    assert fetched.etag == stored.etag
    assert stored.size == source.stat().st_size
    with pytest.raises(ConflictError):
        storage.put_file(
            stored.key,
            source,
            content_type="video/mp4",
            immutable=True,
        )
