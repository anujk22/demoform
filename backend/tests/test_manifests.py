from __future__ import annotations

import json
from pathlib import Path

import jsonschema

from app.jobs import JobDatabase
from app.manifests import ManifestRepository
from app.models import ProjectManifest
from app.service import secure_id
from app.storage import LocalObjectStore


def test_manifest_history_and_current_survive_sqlite_rebuild(tmp_path: Path) -> None:
    storage = LocalObjectStore(tmp_path / "objects")
    database = JobDatabase(tmp_path / "jobs.db")
    repository = ManifestRepository(storage, database)
    project_id = secure_id()
    repository.create(ProjectManifest(project_id=project_id, title="Demo"))

    updated = repository.mutate(
        project_id,
        lambda manifest: manifest.model_copy(update={"title": "Changed"}),
    )
    assert updated.revision == 1
    assert len(storage.list(f"projects/{project_id}/manifest_history")) == 2

    (tmp_path / "jobs.db").unlink()
    rebuilt = ManifestRepository(storage, JobDatabase(tmp_path / "jobs.db"))
    assert rebuilt.get(project_id).title == "Changed"


def test_serialized_manifest_matches_shared_schema(tmp_path: Path) -> None:
    storage = LocalObjectStore(tmp_path / "objects")
    repository = ManifestRepository(storage, JobDatabase(tmp_path / "jobs.db"))
    project_id = secure_id()
    repository.create(ProjectManifest(project_id=project_id, title="Schema proof"))
    payload, _ = storage.get_bytes(f"projects/{project_id}/manifest.json")
    schema_path = Path(__file__).resolve().parents[2] / "shared/schema/manifest.schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))

    jsonschema.Draft202012Validator(schema).validate(json.loads(payload))


def test_recovery_ignores_nested_genblaze_manifests(tmp_path: Path) -> None:
    storage = LocalObjectStore(tmp_path / "objects")
    repository = ManifestRepository(storage, JobDatabase(tmp_path / "jobs.db"))
    project_id = secure_id()
    repository.create(ProjectManifest(project_id=project_id, title="Recovery proof"))
    storage.put_bytes(
        f"projects/{project_id}/provenance/manifest.json",
        b'{"schema_version":"1.5","run":{}}',
        content_type="application/json",
        immutable=True,
    )

    recovered = repository.recover_projects()

    assert [manifest.project_id for manifest in recovered] == [project_id]
