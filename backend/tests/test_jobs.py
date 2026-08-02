from __future__ import annotations

from pathlib import Path

import pytest

from app.errors import ConflictError
from app.jobs import JobDatabase


def test_job_lease_is_durable_and_owner_scoped(tmp_path: Path) -> None:
    database = JobDatabase(tmp_path / "jobs.db")
    queued = database.enqueue(project_id="A" * 22, kind="analyze", payload={})

    leased = database.lease_next("worker-a", 30)

    assert leased is not None
    assert leased.job_id == queued.job_id
    assert leased.attempts == 1
    assert database.lease_next("worker-b", 30) is None
    with pytest.raises(ConflictError):
        database.succeed(queued.job_id, "worker-b")
    database.succeed(queued.job_id, "worker-a")
    assert database.get(queued.job_id).state == "succeeded"


def test_generation_cap_is_atomic(tmp_path: Path) -> None:
    database = JobDatabase(tmp_path / "jobs.db")
    assert database.consume_session_action("session", 2) == 1
    assert database.consume_session_action("session", 2) == 2
    with pytest.raises(ConflictError, match="cost"):
        database.consume_session_action("session", 2)


def test_project_lock_serializes_and_releases(tmp_path: Path) -> None:
    database = JobDatabase(tmp_path / "jobs.db")
    with database.project_lock("A" * 22):
        with pytest.raises(ConflictError):
            with database.project_lock("A" * 22, wait_seconds=0.01):
                pass
    with database.project_lock("A" * 22):
        pass
