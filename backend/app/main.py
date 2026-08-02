from __future__ import annotations

import logging
import re
import secrets
import tempfile
from pathlib import Path
from typing import Annotated, Any

import uvicorn
from fastapi import Cookie, FastAPI, File, Form, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.errors import ConflictError, DemoformError, NotFoundError, ValidationError
from app.models import (
    ActivateVersionRequest,
    AnalysisRequest,
    ApplyNarrationDiffRequest,
    AssetSignResponse,
    BackgroundRequest,
    CreateCommentRequest,
    CreateProjectRequest,
    CreateProjectResponse,
    GenerationSceneStatus,
    JobAccepted,
    JobStatusResponse,
    ProjectManifest,
    RegenerateRequest,
    SaveScenesRequest,
    SettingsUpdateRequest,
    TrimRequest,
)
from app.runtime import get_service
from app.storage import LocalObjectStore

app = FastAPI(title="Demoform API", version="1.0.0")
logger = logging.getLogger("demoform.api")
settings = get_service().settings
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(DemoformError)
async def demoform_error_handler(request: Request, exc: DemoformError) -> JSONResponse:
    del request
    status = (
        404 if isinstance(exc, NotFoundError) else 409 if isinstance(exc, ConflictError) else 422
    )
    return JSONResponse(
        status_code=status,
        content={"error": exc.__class__.__name__, "detail": str(exc)},
    )


@app.exception_handler(RequestValidationError)
async def request_validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    del request
    return JSONResponse(
        status_code=422,
        content={"error": "RequestValidationError", "detail": str(exc)},
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    del request
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": "HttpError", "detail": str(exc.detail)},
    )


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled API error", extra={"path": request.url.path})
    return JSONResponse(
        status_code=500,
        content={"error": "InternalServerError", "detail": "An internal error occurred."},
    )


@app.get("/api/health")
def health() -> dict[str, Any]:
    service = get_service()
    return {
        "status": "ok",
        "storage": "local" if service.settings.use_local_storage else "b2",
        "demo_mode": service.settings.effective_runtime_mode == "demo",
        "runtime_mode": service.settings.effective_runtime_mode,
        "max_external_spend_usd": service.settings.max_external_spend_usd,
    }


@app.get("/api/local-assets")
def local_asset(key: str = Query(min_length=1)) -> FileResponse:
    service = get_service()
    if not isinstance(service.storage, LocalObjectStore):
        raise NotFoundError("local asset serving is disabled")
    match = re.fullmatch(r"(?:projects|rejected)/([A-Za-z0-9_-]{22})/(.+)", key)
    if not match or ".." in Path(key).parts:
        raise ValidationError("local asset key is outside the project namespace")
    service.manifests.get(match.group(1))
    info = service.storage.head(key)
    if info is None:
        raise NotFoundError(f"object not found: {key}")
    return FileResponse(service.storage.local_path(key), media_type=info.content_type)


@app.post("/api/projects", response_model=CreateProjectResponse)
def create_project(request: CreateProjectRequest) -> CreateProjectResponse:
    service = get_service()
    manifest = service.create_project(request)
    return CreateProjectResponse(
        project_id=manifest.project_id,
        project_url=f"{service.settings.public_base_url}/projects/{manifest.project_id}",
    )


@app.post("/api/projects/{project_id}/source", response_model=ProjectManifest)
async def upload_source(project_id: str, file: UploadFile = File(...)) -> ProjectManifest:
    if not file.filename:
        raise ValidationError("Upload filename is required.")
    with tempfile.TemporaryDirectory(prefix="demoform-api-upload-") as raw_dir:
        path = Path(raw_dir) / Path(file.filename).name
        total = 0
        with path.open("wb") as handle:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > 500 * 1024 * 1024:
                    raise ValidationError("Recording exceeds the 500MB upload limit.")
                handle.write(chunk)
        return await run_in_threadpool(
            get_service().upload_source_path, project_id, file.filename, path
        )


@app.get("/api/projects/{project_id}/frames")
def list_frames(project_id: str) -> list[dict[str, Any]]:
    return get_service().frames(project_id)


@app.post("/api/projects/{project_id}/analyze", response_model=ProjectManifest)
def analyze(
    project_id: str,
    request: AnalysisRequest,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> ProjectManifest:
    _generation_session(response, demoform_session)
    return get_service().analyze(project_id, request.steering)


@app.put("/api/projects/{project_id}/scenes", response_model=ProjectManifest)
def save_scenes(project_id: str, request: SaveScenesRequest) -> ProjectManifest:
    return get_service().save_scenes(project_id, request.revision, request.scenes, request.title)


def _generation_session(
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> str:
    session_id = demoform_session or secrets.token_urlsafe(24)
    if demoform_session is None:
        response.set_cookie(
            "demoform_session",
            session_id,
            httponly=True,
            samesite="lax",
            secure=settings.public_base_url.startswith("https://"),
            max_age=86400,
        )
    get_service().jobs.consume_session_action(session_id, settings.generation_cap_per_session)
    return session_id


@app.post("/api/projects/{project_id}/generate", response_model=JobAccepted)
def generate(
    project_id: str, response: Response, demoform_session: Annotated[str | None, Cookie()] = None
) -> JobAccepted:
    _generation_session(response, demoform_session)
    job = get_service().freeze_and_generate(project_id)
    return JobAccepted(job_id=job.job_id)


@app.get("/api/projects/{project_id}/status", response_model=JobStatusResponse)
def status(
    project_id: str,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> JobStatusResponse:
    service = get_service()
    manifest = service.manifests.get(project_id)
    jobs = service.jobs.list_project(project_id)
    scene_attempts = service.jobs.latest_provider_attempts_by_scene(project_id)
    active = next((job for job in jobs if job.state in {"queued", "leased"}), None)
    latest_job = jobs[0] if jobs else None
    percent = int((latest_job.progress.get("progress", 0) if latest_job else 0) or 0)
    if latest_job and latest_job.state == "succeeded":
        percent = 100
    final_url = None
    if manifest.final_renders:
        final_url = service.storage.presign_get(
            manifest.final_renders[-1].b2_key,
            service.settings.b2_presigned_url_ttl_seconds,
        )
    if latest_job and latest_job.state == "failed":
        project_state = "failed"
    elif manifest.final_renders and active is None:
        project_state = "complete"
    elif active and active.kind == "analyze":
        project_state = "analyzing"
    elif active or manifest.generation_frozen:
        project_state = "generating"
    elif manifest.scenes:
        project_state = "ready"
    else:
        project_state = "draft"
    return JobStatusResponse(
        project_id=project_id,
        state=project_state,
        percent=percent,
        scenes=[
            GenerationSceneStatus(
                scene_id=scene.scene_id,
                stage="complete" if scene.segment_render else "queued",
                percent=100 if scene.segment_render else 0,
                generation_mode=(
                    "cached"
                    if scene_attempts.get(scene.scene_id, {}).get("cache_reuse")
                    else "fixture"
                    if scene_attempts.get(scene.scene_id, {}).get("provider")
                    == "demoform-development-fixture"
                    else "live"
                    if scene.scene_id in scene_attempts
                    else None
                ),
                provider=scene_attempts.get(scene.scene_id, {}).get("provider"),
            )
            for scene in manifest.scenes
        ],
        current_message=str(latest_job.progress.get("stage")) if latest_job else None,
        final_render_url=final_url,
        generation_cap={
            "used": service.jobs.session_action_count(demoform_session),
            "limit": settings.generation_cap_per_session,
        },
        error=latest_job.error if latest_job else None,
    )


@app.get("/api/projects/{project_id}/manifest", response_model=ProjectManifest)
def get_manifest(project_id: str) -> ProjectManifest:
    return get_service().manifests.get(project_id)


@app.post("/api/scenes/{scene_id}/regenerate", response_model=JobAccepted)
def regenerate(
    scene_id: str,
    request: RegenerateRequest,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> JobAccepted:
    _generation_session(response, demoform_session)
    service = get_service()
    manifest, _ = service.find_scene(scene_id)
    job = service.enqueue(
        manifest.project_id,
        "regenerate",
        request.model_dump(exclude_none=True),
        scene_id,
    )
    return JobAccepted(job_id=job.job_id)


@app.post("/api/scenes/{scene_id}/versions/activate")
def activate_version(scene_id: str, request: ActivateVersionRequest) -> dict[str, Any]:
    manifest, job = get_service().activate_version(scene_id, request.track, request.v)
    return {"manifest": manifest, "job_id": job.job_id if job else None}


@app.post("/api/scenes/{scene_id}/trim")
def trim_scene(scene_id: str, request: TrimRequest) -> dict[str, Any]:
    manifest, job = get_service().trim_scene(scene_id, request.in_s, request.out_s)
    return {"manifest": manifest, "job_id": job.job_id}


@app.post("/api/scenes/{scene_id}/background")
def background(
    scene_id: str,
    request: BackgroundRequest,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> dict[str, Any]:
    service = get_service()
    _, scene = service.find_scene(scene_id)
    if request.enabled and (scene.background is None or scene.background.active_version is None):
        _generation_session(response, demoform_session)
    manifest, job = service.toggle_background(scene_id, request.enabled)
    return {"manifest": manifest, "job_id": job.job_id}


@app.delete("/api/scenes/{scene_id}")
def delete_scene(scene_id: str) -> dict[str, Any]:
    manifest, job = get_service().delete_scene(scene_id)
    return {"manifest": manifest, "job_id": job.job_id}


@app.post("/api/scenes/{scene_id}/comments")
def comment(
    scene_id: str,
    request: CreateCommentRequest,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> dict[str, Any]:
    _generation_session(response, demoform_session)
    _, created = get_service().create_comment(scene_id, request.t_local_s, request.text)
    if created.router_plan is None:
        raise ValidationError("comment router did not produce a plan")
    return {
        "comment_id": created.comment_id,
        "track": created.router_plan.track,
        "revised_script": created.router_plan.revised_script,
        "steering": created.router_plan.steering,
        "confirmation": created.router_plan.confirmation,
    }


@app.post("/api/comments/{comment_id}/apply", response_model=JobAccepted)
def apply_comment(
    comment_id: str,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> JobAccepted:
    _generation_session(response, demoform_session)
    job = get_service().apply_comment(comment_id)
    return JobAccepted(job_id=job.job_id)


@app.put("/api/projects/{project_id}/settings")
def update_settings(project_id: str, request: SettingsUpdateRequest) -> dict[str, Any]:
    manifest, job = get_service().update_settings(
        project_id, music=request.music, transition=request.transition
    )
    return {"manifest": manifest, "job_id": job.job_id}


@app.post("/api/projects/{project_id}/export", response_model=JobAccepted)
def export(project_id: str) -> JobAccepted:
    job = get_service().enqueue(project_id, "export", {})
    return JobAccepted(job_id=job.job_id)


@app.post("/api/projects/{project_id}/insert")
async def insert_clip(
    project_id: str,
    response: Response,
    file: UploadFile = File(...),
    after_scene_id: str | None = Form(default=None),
    adjust_narration: bool = Form(default=False),
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> dict[str, Any]:
    if not file.filename:
        raise ValidationError("Inserted clip filename is required.")
    _generation_session(response, demoform_session)
    with tempfile.TemporaryDirectory(prefix="demoform-api-insert-") as raw_dir:
        path = Path(raw_dir) / Path(file.filename).name
        total = 0
        with path.open("wb") as handle:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > 500 * 1024 * 1024:
                    raise ValidationError("Inserted clip exceeds 500MB.")
                handle.write(chunk)
        manifest, narration_diff, job = await run_in_threadpool(
            get_service().insert_clip_path,
            project_id,
            file.filename,
            path,
            after_scene_id=after_scene_id,
            adjust_narration=adjust_narration,
        )
    return {"manifest": manifest, "narration_diff": narration_diff, "job_id": job.job_id}


@app.post("/api/projects/{project_id}/insert/narration/apply")
def apply_insert_narration(
    project_id: str,
    request: ApplyNarrationDiffRequest,
    response: Response,
    demoform_session: Annotated[str | None, Cookie()] = None,
) -> dict[str, Any]:
    _generation_session(response, demoform_session)
    manifest, jobs = get_service().apply_narration_diff(project_id, request.narration_diff)
    return {"manifest": manifest, "job_ids": [job.job_id for job in jobs]}


@app.get("/api/assets/sign", response_model=AssetSignResponse)
def sign_asset(key: str = Query(min_length=1)) -> AssetSignResponse:
    match = re.fullmatch(r"(?:projects|rejected)/([A-Za-z0-9_-]{22})/(.+)", key)
    if not match or ".." in Path(key).parts:
        raise ValidationError("asset key is outside the project namespace")
    service = get_service()
    manifest = service.manifests.get(match.group(1))
    referenced: set[str] = set()

    def collect(value: Any) -> None:
        if isinstance(value, dict):
            for nested in value.values():
                collect(nested)
        elif isinstance(value, list):
            for nested in value:
                collect(nested)
        elif isinstance(value, str) and value.startswith("projects/"):
            referenced.add(value)

    collect(manifest.model_dump(mode="json"))
    thumbnail_match = re.fullmatch(
        rf"projects/{re.escape(manifest.project_id)}/thumbs/"
        r"([A-Za-z0-9_-]{22})_v([1-9][0-9]*)\.jpg",
        key,
    )
    thumbnail_referenced = False
    if thumbnail_match:
        scene_id, raw_version = thumbnail_match.groups()
        scene = next((item for item in manifest.scenes if item.scene_id == scene_id), None)
        version = int(raw_version)
        tracks = [scene.visual] if scene else []
        if scene and scene.background:
            tracks.append(scene.background)
        if scene and scene.user_upload:
            tracks.append(scene.user_upload)
        thumbnail_referenced = any(
            any(item.v == version for item in track.versions) for track in tracks
        )
    if key not in referenced and not thumbnail_referenced:
        raise ValidationError("asset key is not referenced by the project manifest")
    return AssetSignResponse(
        url=service.storage.presign_get(key, service.settings.b2_presigned_url_ttl_seconds),
        expires_in=service.settings.b2_presigned_url_ttl_seconds,
    )


@app.get("/api/projects/{project_id}/watch")
def watch(project_id: str) -> dict[str, Any]:
    service = get_service()
    manifest = service.manifests.get(project_id)
    if not manifest.final_renders:
        raise NotFoundError("project has no final render")
    latest = manifest.final_renders[-1]
    return {
        "project_id": project_id,
        "title": manifest.title,
        "render": latest,
        "url": service.storage.presign_get(
            latest.b2_key, service.settings.b2_presigned_url_ttl_seconds
        ),
    }


def run() -> None:
    service = get_service()
    uvicorn.run("app.main:app", host=service.settings.api_host, port=service.settings.api_port)


if __name__ == "__main__":
    run()
