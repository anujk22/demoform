from __future__ import annotations

import json
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from app.errors import ConflictError, NotFoundError

JobState = Literal["queued", "leased", "succeeded", "failed"]


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def _parse_time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


@dataclass(frozen=True)
class Job:
    job_id: str
    project_id: str
    scene_id: str | None
    kind: str
    state: JobState
    payload: dict[str, Any]
    progress: dict[str, Any]
    attempts: int
    max_attempts: int
    lease_owner: str | None
    lease_expires_at: datetime | None
    error: str | None
    created_at: datetime
    updated_at: datetime


class JobDatabase:
    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=15, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute("PRAGMA busy_timeout = 15000")
        try:
            yield connection
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    project_id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    manifest_revision INTEGER NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS jobs (
                    job_id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    scene_id TEXT,
                    kind TEXT NOT NULL,
                    state TEXT NOT NULL CHECK (state IN ('queued','leased','succeeded','failed')),
                    payload_json TEXT NOT NULL,
                    progress_json TEXT NOT NULL DEFAULT '{}',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL DEFAULT 2,
                    lease_owner TEXT,
                    lease_expires_at TEXT,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS jobs_lease_idx
                    ON jobs(state, lease_expires_at, created_at);
                CREATE INDEX IF NOT EXISTS jobs_project_idx
                    ON jobs(project_id, created_at);

                CREATE TABLE IF NOT EXISTS provider_attempts (
                    attempt_id TEXT PRIMARY KEY,
                    job_id TEXT,
                    project_id TEXT NOT NULL,
                    scene_id TEXT,
                    track TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    model TEXT,
                    status TEXT NOT NULL,
                    estimated_cost_usd REAL,
                    reported_cost_usd REAL,
                    free_quota_confirmed INTEGER NOT NULL,
                    cache_reuse INTEGER NOT NULL DEFAULT 0,
                    detail TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS session_actions (
                    session_id TEXT NOT NULL,
                    action_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (session_id, action_id)
                );
                CREATE INDEX IF NOT EXISTS session_actions_idx
                    ON session_actions(session_id, created_at);

                CREATE TABLE IF NOT EXISTS project_locks (
                    project_id TEXT PRIMARY KEY,
                    lease_owner TEXT NOT NULL,
                    lease_expires_at TEXT NOT NULL
                );
                """
            )

    @contextmanager
    def project_lock(
        self,
        project_id: str,
        *,
        lease_seconds: int = 30,
        wait_seconds: float = 10.0,
    ) -> Iterator[None]:
        owner = uuid.uuid4().hex
        deadline = time.monotonic() + wait_seconds
        while True:
            now = _now()
            acquired = False
            with self.connect() as connection:
                connection.execute("BEGIN IMMEDIATE")
                try:
                    row = connection.execute(
                        "SELECT lease_expires_at FROM project_locks WHERE project_id = ?",
                        (project_id,),
                    ).fetchone()
                    if row is None or (_parse_time(row[0]) or now) <= now:
                        connection.execute(
                            """
                            INSERT INTO project_locks(project_id, lease_owner, lease_expires_at)
                            VALUES (?, ?, ?)
                            ON CONFLICT(project_id) DO UPDATE SET
                                lease_owner = excluded.lease_owner,
                                lease_expires_at = excluded.lease_expires_at
                            """,
                            (project_id, owner, _iso(now + timedelta(seconds=lease_seconds))),
                        )
                        acquired = True
                    connection.execute("COMMIT")
                except Exception:
                    connection.execute("ROLLBACK")
                    raise
            if acquired:
                break
            if time.monotonic() >= deadline:
                raise ConflictError(f"timed out acquiring manifest lease for {project_id}")
            time.sleep(0.05)
        try:
            yield
        finally:
            with self.connect() as connection:
                connection.execute(
                    "DELETE FROM project_locks WHERE project_id = ? AND lease_owner = ?",
                    (project_id, owner),
                )

    @staticmethod
    def _job(row: sqlite3.Row) -> Job:
        return Job(
            job_id=row["job_id"],
            project_id=row["project_id"],
            scene_id=row["scene_id"],
            kind=row["kind"],
            state=row["state"],
            payload=json.loads(row["payload_json"]),
            progress=json.loads(row["progress_json"]),
            attempts=row["attempts"],
            max_attempts=row["max_attempts"],
            lease_owner=row["lease_owner"],
            lease_expires_at=_parse_time(row["lease_expires_at"]),
            error=row["error"],
            created_at=_parse_time(row["created_at"]) or _now(),
            updated_at=_parse_time(row["updated_at"]) or _now(),
        )

    def index_project(self, project_id: str, title: str, revision: int) -> None:
        with self.connect() as connection:
            connection.execute(
                """
                INSERT INTO projects(project_id, title, manifest_revision, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(project_id) DO UPDATE SET
                    title = excluded.title,
                    manifest_revision = excluded.manifest_revision,
                    updated_at = excluded.updated_at
                """,
                (project_id, title, revision, _iso(_now())),
            )

    def clear_project_index(self) -> None:
        with self.connect() as connection:
            connection.execute("DELETE FROM projects")

    def enqueue(
        self,
        *,
        project_id: str,
        kind: str,
        payload: dict[str, Any],
        scene_id: str | None = None,
        max_attempts: int = 2,
    ) -> Job:
        job_id = uuid.uuid4().hex
        now = _iso(_now())
        with self.connect() as connection:
            connection.execute(
                """
                INSERT INTO jobs(
                    job_id, project_id, scene_id, kind, state, payload_json,
                    progress_json, max_attempts, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'queued', ?, '{}', ?, ?, ?)
                """,
                (
                    job_id,
                    project_id,
                    scene_id,
                    kind,
                    json.dumps(payload, separators=(",", ":"), sort_keys=True),
                    max_attempts,
                    now,
                    now,
                ),
            )
        return self.get(job_id)

    def enqueue_unique_active(
        self,
        *,
        project_id: str,
        kind: str,
        payload: dict[str, Any],
        scene_id: str | None = None,
        max_attempts: int = 2,
    ) -> Job:
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                row = connection.execute(
                    """
                    SELECT * FROM jobs
                    WHERE project_id = ? AND kind = ? AND state IN ('queued','leased')
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (project_id, kind),
                ).fetchone()
                if row is not None:
                    connection.execute("COMMIT")
                    return self._job(row)
                job_id = uuid.uuid4().hex
                now = _iso(_now())
                connection.execute(
                    """
                    INSERT INTO jobs(
                        job_id, project_id, scene_id, kind, state, payload_json,
                        progress_json, max_attempts, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, 'queued', ?, '{}', ?, ?, ?)
                    """,
                    (
                        job_id,
                        project_id,
                        scene_id,
                        kind,
                        json.dumps(payload, separators=(",", ":"), sort_keys=True),
                        max_attempts,
                        now,
                        now,
                    ),
                )
                row = connection.execute(
                    "SELECT * FROM jobs WHERE job_id = ?", (job_id,)
                ).fetchone()
                connection.execute("COMMIT")
            except Exception:
                connection.execute("ROLLBACK")
                raise
        return self._job(row)

    def get(self, job_id: str) -> Job:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
        if row is None:
            raise NotFoundError(f"job not found: {job_id}")
        return self._job(row)

    def list_project(self, project_id: str, *, limit: int = 100) -> list[Job]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?",
                (project_id, limit),
            ).fetchall()
        return [self._job(row) for row in rows]

    def lease_next(self, worker_id: str, lease_seconds: int) -> Job | None:
        now = _now()
        expires = now + timedelta(seconds=lease_seconds)
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                row = connection.execute(
                    """
                    SELECT * FROM jobs
                    WHERE attempts < max_attempts
                      AND (state = 'queued' OR (state = 'leased' AND lease_expires_at < ?))
                    ORDER BY created_at ASC
                    LIMIT 1
                    """,
                    (_iso(now),),
                ).fetchone()
                if row is None:
                    connection.execute("COMMIT")
                    return None
                connection.execute(
                    """
                    UPDATE jobs
                    SET state = 'leased', lease_owner = ?, lease_expires_at = ?,
                        attempts = attempts + 1, updated_at = ?, error = NULL
                    WHERE job_id = ?
                    """,
                    (worker_id, _iso(expires), _iso(now), row["job_id"]),
                )
                updated = connection.execute(
                    "SELECT * FROM jobs WHERE job_id = ?", (row["job_id"],)
                ).fetchone()
                connection.execute("COMMIT")
            except Exception:
                connection.execute("ROLLBACK")
                raise
        return self._job(updated)

    def heartbeat(self, job_id: str, worker_id: str, lease_seconds: int) -> None:
        now = _now()
        with self.connect() as connection:
            cursor = connection.execute(
                """
                UPDATE jobs SET lease_expires_at = ?, updated_at = ?
                WHERE job_id = ? AND state = 'leased' AND lease_owner = ?
                """,
                (_iso(now + timedelta(seconds=lease_seconds)), _iso(now), job_id, worker_id),
            )
        if cursor.rowcount != 1:
            raise ConflictError("worker no longer owns job lease")

    def set_progress(self, job_id: str, worker_id: str, progress: dict[str, Any]) -> None:
        with self.connect() as connection:
            cursor = connection.execute(
                """
                UPDATE jobs SET progress_json = ?, updated_at = ?
                WHERE job_id = ? AND state = 'leased' AND lease_owner = ?
                """,
                (json.dumps(progress, sort_keys=True), _iso(_now()), job_id, worker_id),
            )
        if cursor.rowcount != 1:
            raise ConflictError("worker no longer owns job lease")

    def succeed(self, job_id: str, worker_id: str, progress: dict[str, Any] | None = None) -> None:
        with self.connect() as connection:
            cursor = connection.execute(
                """
                UPDATE jobs SET state = 'succeeded', progress_json = ?, lease_owner = NULL,
                    lease_expires_at = NULL, updated_at = ?
                WHERE job_id = ? AND state = 'leased' AND lease_owner = ?
                """,
                (json.dumps(progress or {"stage": "done"}), _iso(_now()), job_id, worker_id),
            )
        if cursor.rowcount != 1:
            raise ConflictError("worker no longer owns job lease")

    def fail(self, job_id: str, worker_id: str, error: str) -> JobState:
        current = self.get(job_id)
        state: JobState = "queued" if current.attempts < current.max_attempts else "failed"
        with self.connect() as connection:
            cursor = connection.execute(
                """
                UPDATE jobs SET state = ?, error = ?, lease_owner = NULL,
                    lease_expires_at = NULL, updated_at = ?
                WHERE job_id = ? AND state = 'leased' AND lease_owner = ?
                """,
                (state, error[:4000], _iso(_now()), job_id, worker_id),
            )
        if cursor.rowcount != 1:
            raise ConflictError("worker no longer owns job lease")
        return state

    def consume_session_action(self, session_id: str, cap: int) -> int:
        action_id = uuid.uuid4().hex
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                used = connection.execute(
                    "SELECT COUNT(*) FROM session_actions WHERE session_id = ?", (session_id,)
                ).fetchone()[0]
                if used >= cap:
                    connection.execute("ROLLBACK")
                    raise ConflictError(
                        "Public demo generation limit reached to control provider costs."
                    )
                connection.execute(
                    "INSERT INTO session_actions(session_id, action_id, created_at) VALUES (?, ?, ?)",
                    (session_id, action_id, _iso(_now())),
                )
                connection.execute("COMMIT")
            except ConflictError:
                raise
            except Exception:
                connection.execute("ROLLBACK")
                raise
        return int(used) + 1

    def session_action_count(self, session_id: str | None) -> int:
        if not session_id:
            return 0
        with self.connect() as connection:
            row = connection.execute(
                "SELECT COUNT(*) FROM session_actions WHERE session_id = ?", (session_id,)
            ).fetchone()
        return int(row[0])

    def latest_provider_attempts_by_scene(self, project_id: str) -> dict[str, dict[str, Any]]:
        return {
            str(row["scene_id"]): row
            for row in self.provider_attempts(project_id)
            if row["scene_id"] is not None
        }

    def provider_attempts(self, project_id: str) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                """
                SELECT * FROM provider_attempts
                WHERE project_id = ? AND scene_id IS NOT NULL
                ORDER BY created_at ASC, rowid ASC
                """,
                (project_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def record_provider_attempt(
        self,
        *,
        job_id: str | None,
        project_id: str,
        scene_id: str | None,
        track: str,
        provider: str,
        model: str | None,
        status: str,
        free_quota_confirmed: bool,
        estimated_cost_usd: float | None = None,
        reported_cost_usd: float | None = None,
        cache_reuse: bool = False,
        detail: str | None = None,
    ) -> str:
        attempt_id = uuid.uuid4().hex
        with self.connect() as connection:
            connection.execute(
                """
                INSERT INTO provider_attempts(
                    attempt_id, job_id, project_id, scene_id, track, provider, model,
                    status, estimated_cost_usd, reported_cost_usd, free_quota_confirmed,
                    cache_reuse, detail, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    attempt_id,
                    job_id,
                    project_id,
                    scene_id,
                    track,
                    provider,
                    model,
                    status,
                    estimated_cost_usd,
                    reported_cost_usd,
                    int(free_quota_confirmed),
                    int(cache_reuse),
                    detail,
                    _iso(_now()),
                ),
            )
        return attempt_id

    def total_reported_cost(self) -> float:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT COALESCE(SUM(reported_cost_usd), 0) FROM provider_attempts"
            ).fetchone()
        return float(row[0])
