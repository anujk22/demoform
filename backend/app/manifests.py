from __future__ import annotations

import json
import time
from collections.abc import Callable
from contextlib import AbstractContextManager
from copy import deepcopy
from typing import Protocol

from app.errors import ConflictError, NotFoundError
from app.models import ProjectManifest, utc_now
from app.storage import ObjectStore

ManifestMutation = Callable[[ProjectManifest], ProjectManifest]


class ManifestLockManager(Protocol):
    def project_lock(self, project_id: str) -> AbstractContextManager[None]: ...


class ManifestRepository:
    def __init__(self, storage: ObjectStore, locks: ManifestLockManager) -> None:
        self.storage = storage
        self.locks = locks

    @staticmethod
    def current_key(project_id: str) -> str:
        return f"projects/{project_id}/manifest.json"

    @staticmethod
    def history_key(manifest: ProjectManifest) -> str:
        stamp = manifest.updated_at.strftime("%Y%m%dT%H%M%S.%fZ")
        return (
            f"projects/{manifest.project_id}/manifest_history/{manifest.revision:08d}-{stamp}.json"
        )

    @staticmethod
    def _serialize(manifest: ProjectManifest) -> bytes:
        payload = manifest.model_dump(mode="json", exclude_none=True)
        if manifest.source is None:
            payload["source"] = None
        return json.dumps(payload, indent=2, sort_keys=True).encode("utf-8")

    def create(self, manifest: ProjectManifest) -> ProjectManifest:
        payload = self._serialize(manifest)
        with self.locks.project_lock(manifest.project_id):
            self.storage.put_bytes(
                self.history_key(manifest),
                payload,
                content_type="application/json",
                immutable=True,
                retention_days=30,
            )
            self.storage.put_bytes(
                self.current_key(manifest.project_id),
                payload,
                content_type="application/json",
                immutable=True,
            )
        return manifest

    def get_with_etag(self, project_id: str) -> tuple[ProjectManifest, str]:
        try:
            payload, info = self.storage.get_bytes(self.current_key(project_id))
        except NotFoundError as exc:
            raise NotFoundError(f"project not found: {project_id}") from exc
        return ProjectManifest.model_validate_json(payload), info.etag

    def get(self, project_id: str) -> ProjectManifest:
        return self.get_with_etag(project_id)[0]

    def mutate(
        self,
        project_id: str,
        mutation: ManifestMutation,
        *,
        max_conflict_retries: int = 5,
    ) -> ProjectManifest:
        del max_conflict_retries
        with self.locks.project_lock(project_id):
            current = self.get(project_id)
            candidate = mutation(deepcopy(current))
            if candidate.project_id != current.project_id:
                raise ValueError("manifest mutation cannot change project_id")
            candidate.revision = current.revision + 1
            candidate.updated_at = utc_now()
            candidate = ProjectManifest.model_validate(candidate.model_dump())
            payload = self._serialize(candidate)
            self.storage.put_bytes(
                self.history_key(candidate),
                payload,
                content_type="application/json",
                immutable=True,
                retention_days=30,
            )
            for attempt in range(3):
                self.storage.put_bytes(
                    self.current_key(project_id),
                    payload,
                    content_type="application/json",
                )
                observed = self.get(project_id)
                if observed.revision == candidate.revision:
                    return candidate
                if attempt < 2:
                    time.sleep(1.05)
            raise ConflictError("manifest current pointer failed read-after-write revision check")

    def recover_projects(self) -> list[ProjectManifest]:
        manifests: list[ProjectManifest] = []
        for item in self.storage.list("projects"):
            parts = item.key.split("/")
            if len(parts) != 3 or parts[0] != "projects" or parts[2] != "manifest.json":
                continue
            payload, _ = self.storage.get_bytes(item.key)
            manifests.append(ProjectManifest.model_validate_json(payload))
        return manifests

    def export_json(self, project_id: str) -> dict[str, object]:
        manifest = self.get(project_id)
        payload = json.loads(manifest.model_dump_json())
        if not isinstance(payload, dict):
            raise TypeError("manifest serialization did not produce an object")
        return {str(key): value for key, value in payload.items()}
