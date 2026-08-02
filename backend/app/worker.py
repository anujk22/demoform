from __future__ import annotations

import logging
import os
import socket
import threading
import time
import uuid

from app.jobs import Job
from app.runtime import get_service

logger = logging.getLogger("demoform.worker")


def handle_job(job: Job, worker_id: str) -> None:
    service = get_service()
    if job.kind == "analyze":
        service.analyze(job.project_id, job.payload.get("steering"))
    elif job.kind == "generate_project":
        service.generate_project(job, worker_id)
    elif job.kind in {"regenerate", "comment_apply"}:
        updated = service.regenerate(job)
        if job.kind == "comment_apply":
            after = service._scene(updated, job.scene_id or "")
            track = str(job.payload.get("track", "audio"))
            if track == "visual" and after.visual_source == "recording":
                versions = after.background.versions if after.background else []
            else:
                versions = after.visual.versions if track == "visual" else after.audio.versions
            if not versions:
                raise ValueError("comment apply produced no asset version")
            service.resolve_comment(
                job.project_id,
                after.scene_id,
                str(job.payload["comment_id"]),
                versions[-1].v,
                job.job_id,
                track,
            )
    elif job.kind == "render_segment":
        if not job.scene_id:
            raise ValueError("render_segment requires scene_id")
        service.render_segment(job.project_id, job.scene_id)
        service.export_project(job.project_id)
    elif job.kind == "export":
        service.export_project(job.project_id)
    else:
        raise ValueError(f"unsupported job kind: {job.kind}")


def work_once(worker_id: str | None = None) -> bool:
    service = get_service()
    identity = worker_id or f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
    job = service.jobs.lease_next(identity, service.settings.worker_lease_seconds)
    if job is None:
        return False
    stop_heartbeat = threading.Event()

    def renew_lease() -> None:
        interval = max(5.0, service.settings.worker_lease_seconds / 3)
        while not stop_heartbeat.wait(interval):
            try:
                service.jobs.heartbeat(job.job_id, identity, service.settings.worker_lease_seconds)
            except Exception:
                logger.exception("job lease heartbeat failed", extra={"job_id": job.job_id})
                return

    heartbeat = threading.Thread(target=renew_lease, daemon=True)
    heartbeat.start()
    try:
        service.jobs.set_progress(job.job_id, identity, {"stage": "started", "progress": 1})
        handle_job(job, identity)
        service.jobs.succeed(job.job_id, identity, {"stage": "done", "progress": 100})
    except Exception as exc:
        state = service.jobs.fail(job.job_id, identity, str(exc))
        logger.exception("job failed", extra={"job_id": job.job_id, "state": state})
    finally:
        stop_heartbeat.set()
        heartbeat.join(timeout=1)
    return True


def run() -> None:
    logging.basicConfig(level=logging.INFO)
    worker_id = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
    service = get_service()
    while True:
        if not work_once(worker_id):
            time.sleep(service.settings.worker_poll_seconds)


if __name__ == "__main__":
    run()
