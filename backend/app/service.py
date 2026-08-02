from __future__ import annotations

import hashlib
import json
import secrets
import shutil
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Literal

from app.config import Settings
from app.errors import ConflictError, NotFoundError, ValidationError
from app.jobs import Job, JobDatabase
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.models import (
    AnalysisResult,
    AssetVersion,
    BackgroundTrack,
    CommentPlan,
    CommentResolution,
    CommentRouterOutput,
    CreateProjectRequest,
    FinalRender,
    NarrationDiff,
    NarrationSmoothingOutput,
    ProjectManifest,
    Scene,
    SceneComment,
    SceneKind,
    SegmentRender,
    SourceMedia,
    TightenedScript,
    Trim,
    VersionedTrack,
    VisualSource,
    utc_now,
)
from app.pipelines import GeneratedAsset, PipelineRunner
from app.storage import ObjectStore

ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-"


def secure_id(length: int = 22, *, prefix: str = "") -> str:
    return prefix + "".join(secrets.choice(ID_ALPHABET) for _ in range(length - len(prefix)))


class DemoformService:
    def __init__(
        self,
        settings: Settings,
        storage: ObjectStore,
        jobs: JobDatabase,
        manifests: ManifestRepository,
        media: MediaEngine,
        pipelines: PipelineRunner,
    ) -> None:
        self.settings = settings
        self.storage = storage
        self.jobs = jobs
        self.manifests = manifests
        self.media = media
        self.pipelines = pipelines

    def create_project(self, request: CreateProjectRequest) -> ProjectManifest:
        project_id = secure_id()
        manifest = ProjectManifest(
            project_id=project_id,
            title=request.title,
            prompt=request.prompt,
            footage_notes=request.footage_notes,
        )
        self.manifests.create(manifest)
        self.jobs.index_project(project_id, manifest.title, manifest.revision)
        return manifest

    def upload_source(self, project_id: str, filename: str, data: bytes) -> ProjectManifest:
        with tempfile.TemporaryDirectory(prefix="demoform-upload-input-") as raw_dir:
            source = Path(raw_dir) / Path(filename).name
            source.write_bytes(data)
            return self.upload_source_path(project_id, filename, source)

    def upload_source_path(
        self, project_id: str, filename: str, uploaded_path: Path
    ) -> ProjectManifest:
        manifest = self.manifests.get(project_id)
        if manifest.generation_frozen:
            raise ConflictError("source cannot change after generation starts")
        extension = Path(filename).suffix.lower()
        if extension not in {".mp4", ".webm", ".mov"}:
            raise ValidationError("Upload an MP4, WebM, or MOV file.")
        if uploaded_path.stat().st_size > 500 * 1024 * 1024:
            raise ValidationError("Recording exceeds the 500MB upload limit.")
        with tempfile.TemporaryDirectory(prefix="demoform-upload-") as raw_dir:
            root = Path(raw_dir)
            source = root / f"source{extension}"
            normalized = root / "recording.mp4"
            shutil.copyfile(uploaded_path, source)
            original_probe = self.media.probe(source)
            if original_probe["duration_s"] > 600:
                raise ValidationError("Recording exceeds the 10 minute duration limit.")
            normalized_probe = self.media.normalize(source, normalized)
            source_key = f"projects/{project_id}/source/recording.mp4"
            with normalized.open("rb") as handle:
                normalized_sha256 = hashlib.file_digest(handle, "sha256").hexdigest()
            self.storage.put_file(
                source_key,
                normalized,
                content_type="video/mp4",
                immutable=True,
            )
            frame_dir = root / "frames"
            frame_records = []
            for index, (t_s, frame) in enumerate(self.media.sample_frames(normalized, frame_dir)):
                key = f"projects/{project_id}/source/frames/f_{index:05d}.jpg"
                self.storage.put_bytes(
                    key, frame.read_bytes(), content_type="image/jpeg", immutable=True
                )
                frame_records.append({"t_s": t_s, "b2_key": key})
            self.storage.put_bytes(
                f"projects/{project_id}/source/frames/index.json",
                json.dumps(frame_records, separators=(",", ":")).encode(),
                content_type="application/json",
                immutable=True,
            )

        source_model = SourceMedia(
            b2_key=source_key,
            duration_s=normalized_probe["duration_s"],
            width=normalized_probe["width"],
            height=normalized_probe["height"],
            fps=normalized_probe["fps"],
            content_sha256=normalized_sha256,
            original_filename=Path(filename).name[:255],
            development_fixture=(
                original_probe.get("comment") == "DEMOFORM_DEVELOPMENT_FIXTURE_DO_NOT_SEED"
            ),
        )

        def mutation(current: ProjectManifest) -> ProjectManifest:
            current.source = source_model
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def frames(self, project_id: str) -> list[dict[str, Any]]:
        self.manifests.get(project_id)
        payload, _ = self.storage.get_bytes(f"projects/{project_id}/source/frames/index.json")
        return [
            {
                "t_s": record["t_s"],
                "key": record["b2_key"],
                "url": self.storage.presign_get(
                    record["b2_key"], self.settings.b2_presigned_url_ttl_seconds
                ),
            }
            for record in json.loads(payload)
        ]

    def enqueue(
        self, project_id: str, kind: str, payload: dict[str, Any], scene_id: str | None = None
    ) -> Job:
        self.manifests.get(project_id)
        return self.jobs.enqueue(
            project_id=project_id,
            kind=kind,
            payload=payload,
            scene_id=scene_id,
            max_attempts=2,
        )

    def analyze_development_fixture(
        self, project_id: str, steering: str | None = None
    ) -> ProjectManifest:
        manifest = self.manifests.get(project_id)
        if manifest.source is None:
            raise ValidationError("Upload a source recording before analysis.")
        if not self.settings.fixture_fallback_enabled:
            raise ValidationError("No executable free analysis route is configured.")
        duration = manifest.source.duration_s
        intro_duration = 5.0
        outro_duration = 5.0
        usable = max(24.0, duration - 4.0)
        footage_duration = min(14.0, max(6.0, usable / 4.0))
        starts = [
            min(2 + index * footage_duration, max(2.0, duration - footage_duration))
            for index in range(3)
        ]
        scenes: list[Scene] = [
            Scene(
                scene_id=secure_id(prefix="s"),
                order=1,
                kind=SceneKind.INTRO,
                title="Introduction",
                visual_source=VisualSource.GENERATED,
                script=f"Meet {manifest.title}, built to make the work in this demo faster and clearer.",
                generated_prompt=f"Clean cinematic title card for {manifest.title}",
                target_duration_s=intro_duration,
            )
        ]
        for index, start in enumerate(starts):
            end = min(duration, start + footage_duration)
            start = round(start * 2) / 2
            end = round(end * 2) / 2
            scenes.append(
                Scene(
                    scene_id=secure_id(prefix="s"),
                    order=index + 2,
                    kind=SceneKind.FOOTAGE,
                    title=f"Product moment {index + 1}",
                    visual_source=VisualSource.RECORDING,
                    script=f"Here is product moment {index + 1}, shown directly in the real application.",
                    generated_prompt="Dark premium abstract background framing a software product demo",
                    target_duration_s=max(3.0, min(20.0, end - start)),
                    recording_in_s=start,
                    recording_out_s=end,
                    trim=Trim(in_s=start, out_s=end),
                    background=BackgroundTrack(enabled=True),
                )
            )
            if index == 1:
                scenes.append(
                    Scene(
                        scene_id=secure_id(prefix="s"),
                        order=4,
                        kind=SceneKind.BROLL,
                        title="The outcome",
                        visual_source=VisualSource.GENERATED,
                        script="The result is a polished workflow that stays focused on the product.",
                        generated_prompt="Cinematic product workflow visualization, no text, dark studio lighting",
                        target_duration_s=6.0,
                    )
                )
        scenes = sorted(scenes, key=lambda scene: scene.order)
        for order, scene in enumerate(scenes, 1):
            scene.order = order
        scenes.append(
            Scene(
                scene_id=secure_id(prefix="s"),
                order=len(scenes) + 1,
                kind=SceneKind.OUTRO,
                title="Ready to share",
                visual_source=VisualSource.GENERATED,
                script=f"That is {manifest.title}. Build the product, then let the demo explain it.",
                generated_prompt=f"Elegant closing title card for {manifest.title}",
                target_duration_s=outro_duration,
            )
        )

        def mutation(current: ProjectManifest) -> ProjectManifest:
            current.scenes = scenes
            if steering:
                current.footage_notes = (
                    f"{current.footage_notes}\nAnalysis steering: {steering}".strip()
                )
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def analyze(self, project_id: str, steering: str | None = None) -> ProjectManifest:
        manifest = self.manifests.get(project_id)
        if manifest.source is None:
            raise ValidationError("Upload a source recording before analysis.")
        report = self.pipelines._allowed_route("analysis")
        if report is None:
            return self.analyze_development_fixture(project_id, steering)
        frames_payload, _ = self.storage.get_bytes(
            f"projects/{project_id}/source/frames/index.json"
        )
        frame_records = json.loads(frames_payload)
        image_keys = [item["b2_key"] for item in frame_records[::5]]
        prompt = f"""
Analyze a product screen recording and return the Demoform scene proposal JSON.
User prompt: {manifest.prompt}
Footage notes: {manifest.footage_notes}
Steering: {steering or "none"}
Duration seconds: {manifest.source.duration_s}
Create exactly one intro, one outro, one broll at the script midpoint, and 3-8
footage scenes. Every duration is 3-20 seconds. Footage timestamps snap to 0.5
seconds, stay inside the recording, and do not overlap. Return JSON only.
""".strip()
        result = self.pipelines.structured_json(
            job_id=f"analysis-{secure_id()}",
            project_id=project_id,
            scene_id=None,
            capability="analysis",
            prompt=prompt,
            response_model=AnalysisResult,
            image_keys=image_keys,
        )
        footage_ranges: list[tuple[float, float]] = []
        for proposal in result.value.scenes:
            if proposal.kind != SceneKind.FOOTAGE:
                continue
            if proposal.recording_in_s is None or proposal.recording_out_s is None:
                raise ValidationError("analysis footage scenes require recording bounds")
            if proposal.recording_in_s >= proposal.recording_out_s:
                raise ValidationError("analysis footage scene bounds must increase")
            if proposal.recording_out_s > manifest.source.duration_s:
                raise ValidationError("analysis footage scene exceeds source duration")
            footage_ranges.append((proposal.recording_in_s, proposal.recording_out_s))
        footage_ranges.sort()
        if any(
            current[0] < previous[1]
            for previous, current in zip(footage_ranges, footage_ranges[1:], strict=False)
        ):
            raise ValidationError("analysis footage scenes must not overlap")
        scenes = []
        for order, proposal in enumerate(
            sorted(result.value.scenes, key=lambda item: item.order), 1
        ):
            visual_source = (
                VisualSource.RECORDING
                if proposal.kind == SceneKind.FOOTAGE
                else VisualSource.GENERATED
            )
            trim = (
                Trim(in_s=proposal.recording_in_s, out_s=proposal.recording_out_s)
                if proposal.kind == SceneKind.FOOTAGE
                and proposal.recording_in_s is not None
                and proposal.recording_out_s is not None
                else None
            )
            scenes.append(
                Scene(
                    scene_id=secure_id(prefix="s"),
                    order=order,
                    kind=proposal.kind,
                    title=proposal.title,
                    visual_source=visual_source,
                    script=proposal.script,
                    generated_prompt=proposal.visual_prompt,
                    target_duration_s=proposal.target_duration_s,
                    recording_in_s=proposal.recording_in_s,
                    recording_out_s=proposal.recording_out_s,
                    trim=trim,
                    background=(
                        BackgroundTrack(enabled=proposal.background_enabled)
                        if proposal.kind == SceneKind.FOOTAGE
                        else None
                    ),
                )
            )

        def mutation(current: ProjectManifest) -> ProjectManifest:
            current.title = result.value.title
            current.scenes = scenes
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def save_scenes(
        self, project_id: str, revision: int, scenes: list[Scene], title: str | None
    ) -> ProjectManifest:
        def mutation(current: ProjectManifest) -> ProjectManifest:
            if current.revision != revision:
                raise ConflictError(
                    f"stale manifest revision {revision}; current revision is {current.revision}"
                )
            if current.generation_frozen:
                raise ConflictError("scene boundaries are frozen after Generate")
            current.scenes = scenes
            if title:
                current.title = title
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def freeze_and_generate(self, project_id: str) -> Job:
        def mutation(current: ProjectManifest) -> ProjectManifest:
            if current.source is None:
                raise ValidationError("Upload source footage first.")
            ordered = sorted(current.scenes, key=lambda scene: scene.order)
            if not ordered or ordered[0].kind != SceneKind.INTRO:
                raise ValidationError("scene graph must begin with the intro")
            if ordered[-1].kind != SceneKind.OUTRO:
                raise ValidationError("scene graph must end with the outro")
            if ordered[len(ordered) // 2].kind != SceneKind.BROLL:
                raise ValidationError("b-roll must be at the scene-list midpoint")
            footage_ranges: list[tuple[float, float]] = []
            for scene in ordered:
                if scene.kind != SceneKind.FOOTAGE or scene.visual_source != VisualSource.RECORDING:
                    continue
                if scene.recording_in_s is None or scene.recording_out_s is None:
                    raise ValidationError("recording scenes require frozen source bounds")
                if scene.recording_out_s > current.source.duration_s:
                    raise ValidationError("recording scene exceeds source duration")
                footage_ranges.append((scene.recording_in_s, scene.recording_out_s))
            footage_ranges.sort()
            overlaps = any(
                right[0] < left[1]
                for left, right in zip(footage_ranges, footage_ranges[1:], strict=False)
            )
            if overlaps and not (
                self.settings.fixture_fallback_enabled and current.source.development_fixture
            ):
                raise ValidationError("recording scenes must not overlap")
            current.generation_frozen = True
            return current

        self._index(self.manifests.mutate(project_id, mutation))
        return self.enqueue(project_id, "generate_project", {})

    def generate_project(self, job: Job, worker_id: str) -> ProjectManifest:
        manifest = self.manifests.get(job.project_id)
        scenes = [item for item in manifest.scenes if not item.deleted]
        completed = 0
        with ThreadPoolExecutor(max_workers=self.settings.generation_concurrency) as executor:
            futures = {
                executor.submit(self._ensure_scene_assets, job, scene): scene for scene in scenes
            }
            for future in as_completed(futures):
                future.result()
                completed += 1
                self.jobs.set_progress(
                    job.job_id,
                    worker_id,
                    {
                        "stage": "generating",
                        "scene_id": futures[future].scene_id,
                        "progress": int(completed / len(scenes) * 70),
                    },
                )
        for index, scene in enumerate(scenes):
            self.render_segment(job.project_id, scene.scene_id)
            self.jobs.set_progress(
                job.job_id,
                worker_id,
                {
                    "stage": "rendering",
                    "scene_id": scene.scene_id,
                    "progress": 70 + int((index + 1) / len(scenes) * 20),
                },
            )
        return self.export_project(job.project_id)

    def _ensure_scene_assets(self, job: Job, scene: Scene) -> None:
        current = self.find_scene(scene.scene_id)[1]
        if current.audio.active_version is None:
            generated = self.pipelines.generate(
                job_id=job.job_id,
                project_id=job.project_id,
                scene_id=scene.scene_id,
                track="audio",
                prompt=scene.script,
                version=1,
                voice="narrator_a",
            )
            self._append_generated(job.project_id, scene.scene_id, "audio", generated)
            if generated.version.duration_s and generated.version.duration_s > 20:
                self._tighten_audio(job, scene, generated.version.v)
        current = self.find_scene(scene.scene_id)[1]
        if scene.visual_source == VisualSource.GENERATED and current.visual.active_version is None:
            generated = self.pipelines.generate(
                job_id=job.job_id,
                project_id=job.project_id,
                scene_id=scene.scene_id,
                track="visual",
                prompt=scene.generated_prompt or scene.script,
                version=1,
                capability_override="video" if scene.kind == SceneKind.BROLL else "image",
            )
            self._append_generated(job.project_id, scene.scene_id, "visual", generated)
        if (
            current.background
            and current.background.enabled
            and current.background.active_version is None
        ):
            generated = self.pipelines.generate(
                job_id=job.job_id,
                project_id=job.project_id,
                scene_id=scene.scene_id,
                track="background",
                prompt=scene.generated_prompt or "Premium dark software demo background",
                version=1,
            )
            self._append_generated(job.project_id, scene.scene_id, "background", generated)

    def _append_generated(
        self, project_id: str, scene_id: str, track: str, generated: GeneratedAsset
    ) -> ProjectManifest:
        active_version = generated.version.v
        if track in {"visual", "background"}:
            for version in generated.versions:
                self._write_thumbnail(project_id, scene_id, version)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            scene = self._scene(current, scene_id)
            target = getattr(scene, track)
            if target is None:
                if track != "background":
                    raise ValidationError(f"scene has no {track} track")
                target = BackgroundTrack(enabled=True)
                scene.background = target
            existing = {item.v for item in target.versions}
            if any(item.v in existing for item in generated.versions):
                raise ConflictError(f"{track} version collision during provider retry")
            target.versions.extend(generated.versions)
            target.active_version = active_version
            scene.segment_render = None
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def _write_thumbnail(self, project_id: str, scene_id: str, version: AssetVersion) -> None:
        key = f"projects/{project_id}/thumbs/{scene_id}_v{version.v}.jpg"
        if self.storage.head(key) is not None:
            return
        with tempfile.TemporaryDirectory(prefix="demoform-thumbnail-") as raw_dir:
            root = Path(raw_dir)
            source = self._materialize(version.b2_key, root / Path(version.b2_key).name)
            output = root / "thumbnail.jpg"
            self.media.thumbnail(source, output)
            self.storage.put_bytes(
                key,
                output.read_bytes(),
                content_type="image/jpeg",
                immutable=True,
            )

    def activate_version(
        self, scene_id: str, track: str, version: int
    ) -> tuple[ProjectManifest, Job | None]:
        manifest, _ = self.find_scene(scene_id)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            scene = self._scene(current, scene_id)
            target = getattr(scene, track)
            if target is None or not any(item.v == version for item in target.versions):
                raise ValidationError(f"{track} version {version} does not exist")
            if target.active_version == version:
                return current
            target.active_version = version
            scene.segment_render = None
            return current

        updated = self._index(self.manifests.mutate(manifest.project_id, mutation))
        job = self.enqueue(updated.project_id, "render_segment", {}, scene_id)
        return updated, job

    def trim_scene(self, scene_id: str, in_s: float, out_s: float) -> tuple[ProjectManifest, Job]:
        if round(in_s * 2) != in_s * 2 or round(out_s * 2) != out_s * 2:
            raise ValidationError("trim points must snap to 0.5 seconds")
        if not 3 <= out_s - in_s <= 20:
            raise ValidationError("scene duration must stay between 3 and 20 seconds")
        manifest, _ = self.find_scene(scene_id)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            scene = self._scene(current, scene_id)
            if scene.visual_source not in {VisualSource.RECORDING, VisualSource.USER_UPLOAD}:
                raise ValidationError("only footage and user clips can be trimmed")
            if scene.visual_source == VisualSource.RECORDING:
                if scene.recording_in_s is None or scene.recording_out_s is None:
                    raise ValidationError("recording bounds are missing")
                if in_s < scene.recording_in_s or out_s > scene.recording_out_s:
                    raise ValidationError("trim must remain within the frozen recording bounds")
            elif scene.user_upload:
                upload = scene.user_upload.active()
                if upload is None or upload.duration_s is None or out_s > upload.duration_s:
                    raise ValidationError("trim must remain within the uploaded clip duration")
            scene.trim = Trim(in_s=in_s, out_s=out_s)
            scene.segment_render = None
            return current

        updated = self._index(self.manifests.mutate(manifest.project_id, mutation))
        return updated, self.enqueue(updated.project_id, "render_segment", {}, scene_id)

    def toggle_background(self, scene_id: str, enabled: bool) -> tuple[ProjectManifest, Job]:
        manifest, _ = self.find_scene(scene_id)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            scene = self._scene(current, scene_id)
            if scene.kind != SceneKind.FOOTAGE:
                raise ValidationError("backgrounds apply only to footage scenes")
            if scene.background is None:
                scene.background = BackgroundTrack(enabled=enabled)
            else:
                scene.background.enabled = enabled
            scene.segment_render = None
            return current

        updated = self._index(self.manifests.mutate(manifest.project_id, mutation))
        updated_scene = self._scene(updated, scene_id)
        if enabled and updated_scene.background and updated_scene.background.active_version is None:
            job = self.enqueue(
                updated.project_id,
                "regenerate",
                {"track": "visual", "steering": "Generate the enabled scene background."},
                scene_id,
            )
        else:
            job = self.enqueue(updated.project_id, "render_segment", {}, scene_id)
        return updated, job

    def update_settings(
        self,
        project_id: str,
        *,
        music: bool | None,
        transition: Literal["crossfade", "cut"] | None,
    ) -> tuple[ProjectManifest, Job]:
        def mutation(current: ProjectManifest) -> ProjectManifest:
            if music is not None:
                current.settings.music = music
            if transition is not None:
                if transition not in {"crossfade", "cut"}:
                    raise ValidationError("transition must be crossfade or cut")
                current.settings.transition = transition
            return current

        updated = self._index(self.manifests.mutate(project_id, mutation))
        return updated, self.enqueue(project_id, "export", {})

    def delete_scene(self, scene_id: str) -> tuple[ProjectManifest, Job]:
        manifest, scene = self.find_scene(scene_id)
        if scene.kind != SceneKind.BROLL and scene.visual_source != VisualSource.USER_UPLOAD:
            raise ValidationError("only b-roll and user-upload scenes can be deleted")

        def mutation(current: ProjectManifest) -> ProjectManifest:
            target = self._scene(current, scene_id)
            target.deleted = True
            target.deleted_at = utc_now()
            return current

        updated = self._index(self.manifests.mutate(manifest.project_id, mutation))
        return updated, self.enqueue(updated.project_id, "export", {})

    def insert_clip_path(
        self,
        project_id: str,
        filename: str,
        uploaded_path: Path,
        *,
        after_scene_id: str | None,
        adjust_narration: bool,
    ) -> tuple[ProjectManifest, list[dict[str, str]], Job]:
        extension = Path(filename).suffix.lower()
        if extension not in {".mp4", ".webm", ".mov"}:
            raise ValidationError("Insert an MP4, WebM, or MOV clip.")
        manifest = self.manifests.get(project_id)
        if not manifest.generation_frozen:
            raise ConflictError("insert clip is available after the initial graph is generated")
        if after_scene_id is None:
            raise ValidationError("after_scene_id is required for clip insertion")
        scene_id = secure_id(prefix="s")
        with tempfile.TemporaryDirectory(prefix="demoform-insert-") as raw_dir:
            root = Path(raw_dir)
            normalized = root / "clip.mp4"
            self.media.normalize(uploaded_path, normalized)
            probe = self.media.probe(normalized)
            clip_duration = float(probe["duration_s"])
            if clip_duration < 3:
                raise ValidationError("Inserted clips must be at least 3 seconds long.")
            duration = min(20.0, int(clip_duration * 2) / 2)
            key = f"projects/{project_id}/scenes/{scene_id}/user/u1.mp4"
            self.storage.put_file(
                key,
                normalized,
                content_type="video/mp4",
                immutable=True,
            )
            version = self.pipelines.ingest_user_upload(
                project_id=project_id,
                scene_id=scene_id,
                path=normalized,
                b2_key=key,
                duration_s=float(probe["duration_s"]),
            )
            self._write_thumbnail(project_id, scene_id, version)
        insertion_index = len(manifest.scenes) - 1
        if after_scene_id:
            insertion_index = next(
                (
                    index + 1
                    for index, item in enumerate(manifest.scenes)
                    if item.scene_id == after_scene_id
                ),
                -1,
            )
            if insertion_index < 0:
                raise NotFoundError(f"scene not found: {after_scene_id}")
        inserted = Scene(
            scene_id=scene_id,
            order=insertion_index + 1,
            kind=SceneKind.FOOTAGE,
            title="Inserted clip",
            visual_source=VisualSource.USER_UPLOAD,
            script="Here is another product moment in the workflow.",
            target_duration_s=duration,
            trim=Trim(in_s=0, out_s=duration),
            user_upload=VersionedTrack(active_version=1, versions=[version]),
        )
        narration_diff: list[dict[str, str]] = []
        if adjust_narration:
            neighbors = [
                item
                for item in (
                    manifest.scenes[insertion_index - 1] if insertion_index > 0 else None,
                    manifest.scenes[insertion_index]
                    if insertion_index < len(manifest.scenes)
                    else None,
                )
                if item and not item.deleted
            ]
            route = self.pipelines._allowed_route("comment_routing")
            if route is not None:
                smoothed = self.pipelines.structured_json(
                    job_id=f"smoothing-{secure_id()}",
                    project_id=project_id,
                    scene_id=scene_id,
                    capability="comment_routing",
                    prompt=(
                        "Smooth the neighboring narration around an inserted clip. Return JSON with "
                        "narration_diff entries containing scene_id, exact before, and revised after. "
                        f"Neighbors: {[{'scene_id': item.scene_id, 'script': item.script} for item in neighbors]}"
                    ),
                    response_model=NarrationSmoothingOutput,
                )
                narration_diff = [item.model_dump() for item in smoothed.value.narration_diff]
            else:
                proposed = [
                    {
                        "scene_id": item.scene_id,
                        "before": item.script,
                        "after": item.script.rstrip(".")
                        + ", leading naturally into the next moment.",
                    }
                    for item in neighbors
                ]
                self.pipelines.development_text_provenance(
                    project_id=project_id,
                    scene_id=scene_id,
                    purpose="insert-narration-smoothing",
                    payload={"proposed_diff": proposed},
                )
                narration_diff = proposed

        def mutation(current: ProjectManifest) -> ProjectManifest:
            current.scenes.insert(insertion_index, inserted)
            for order, scene in enumerate(current.scenes, 1):
                scene.order = order
            return current

        updated = self._index(self.manifests.mutate(project_id, mutation))
        job = self.enqueue(
            project_id,
            "regenerate",
            {"track": "audio", "steering": "Narrate the inserted clip clearly."},
            scene_id,
        )
        return updated, narration_diff, job

    def create_comment(
        self, scene_id: str, t_local_s: float, text: str
    ) -> tuple[ProjectManifest, SceneComment]:
        manifest, scene = self.find_scene(scene_id)
        active_audio = scene.audio.active()
        scene_duration = active_audio.duration_s if active_audio else scene.target_duration_s
        if scene_duration is None or t_local_s > scene_duration:
            raise ValidationError("comment timestamp falls outside the scene")
        lowered = text.lower()
        route = self.pipelines._allowed_route("comment_routing")
        if route is not None:
            routed = self.pipelines.structured_json(
                job_id=f"comment-{secure_id()}",
                project_id=manifest.project_id,
                scene_id=scene_id,
                capability="comment_routing",
                prompt=(
                    "Route this timestamp edit comment. Return JSON only with track audio, visual, "
                    "or script_and_audio; revised_script when needed; and concise steering.\n"
                    f"Scene: {scene.model_dump_json(exclude={'comments'})}\nComment: {text}"
                ),
                response_model=CommentRouterOutput,
            )
            track = routed.value.track
            revised = routed.value.revised_script
            steering = routed.value.steering
            provenance = routed.provenance
        else:
            track = (
                "visual"
                if any(word in lowered for word in ("visual", "image", "background", "color"))
                else "audio"
            )
            revised = None
            if any(word in lowered for word in ("shorter", "script", "say", "word")):
                track = "script_and_audio"
                revised = scene.script
            steering = text
            provenance = self.pipelines.development_text_provenance(
                project_id=manifest.project_id,
                scene_id=scene_id,
                purpose="comment-router",
                payload={"track": track, "revised_script": revised, "steering": steering},
            )
        plan_payload = {
            "track": track,
            "revised_script": revised,
            "steering": steering,
            "confirmation": (
                "Regenerate the visual with this direction?"
                if track == "visual"
                else "Revise the script and regenerate voiceover?"
                if track == "script_and_audio"
                else "Regenerate voiceover with this direction?"
            ),
        }
        comment = SceneComment(
            comment_id=secure_id(prefix="c"),
            t_local_s=t_local_s,
            text=text,
            status="planned",
            router_plan=CommentPlan(**plan_payload, provenance=provenance),
        )

        def mutation(current: ProjectManifest) -> ProjectManifest:
            self._scene(current, scene_id).comments.append(comment)
            return current

        updated = self._index(self.manifests.mutate(manifest.project_id, mutation))
        return updated, comment

    def apply_narration_diff(
        self, project_id: str, narration_diff: list[NarrationDiff]
    ) -> tuple[ProjectManifest, list[Job]]:
        def mutation(current: ProjectManifest) -> ProjectManifest:
            for diff in narration_diff:
                scene = self._scene(current, diff.scene_id)
                if scene.script != diff.before:
                    raise ConflictError(
                        f"narration changed before smoothing confirmation: {diff.scene_id}"
                    )
                scene.script = diff.after
            return current

        updated = self._index(self.manifests.mutate(project_id, mutation))
        jobs = [
            self.enqueue(
                project_id,
                "regenerate",
                {
                    "track": "audio",
                    "script": diff.after,
                    "steering": "Smooth narration around the inserted clip.",
                },
                diff.scene_id,
            )
            for diff in narration_diff
        ]
        return updated, jobs

    def apply_comment(self, comment_id: str) -> Job:
        for manifest in self.manifests.recover_projects():
            for scene in manifest.scenes:
                comment = next(
                    (item for item in scene.comments if item.comment_id == comment_id), None
                )
                if comment:
                    if comment.status != "planned" or comment.router_plan is None:
                        raise ConflictError("comment is not ready to apply")
                    return self.enqueue(
                        manifest.project_id,
                        "comment_apply",
                        {
                            "comment_id": comment_id,
                            "track": comment.router_plan.track,
                            "steering": comment.router_plan.steering,
                            "revised_script": comment.router_plan.revised_script,
                        },
                        scene.scene_id,
                    )
        raise NotFoundError(f"comment not found: {comment_id}")

    def regenerate(self, job: Job) -> ProjectManifest:
        if not job.scene_id:
            raise ValidationError("regenerate job requires scene_id")
        manifest, scene = self.find_scene(job.scene_id)
        requested = job.payload.get("track", "audio")
        if requested in {"audio", "script_and_audio"}:
            revised = job.payload.get("script") or job.payload.get("revised_script")
            if revised:

                def script_mutation(current: ProjectManifest) -> ProjectManifest:
                    self._scene(current, scene.scene_id).script = str(revised)
                    return current

                manifest = self._index(self.manifests.mutate(manifest.project_id, script_mutation))
                scene = self._scene(manifest, scene.scene_id)
            track: Literal["audio", "visual", "background"] = "audio"
            target = scene.audio
            prompt = scene.script + (
                f"\nDirection: {job.payload['steering']}" if job.payload.get("steering") else ""
            )
            voice = job.payload.get("voice") or "narrator_a"
        else:
            if scene.visual_source == VisualSource.RECORDING:
                track = "background"
                if scene.background is None:
                    scene.background = BackgroundTrack(enabled=True)
                target = scene.background
            else:
                track = "visual"
                target = scene.visual
            prompt = (scene.generated_prompt or scene.script) + (
                f"\nDirection: {job.payload['steering']}" if job.payload.get("steering") else ""
            )
            voice = None
        version = max((item.v for item in target.versions), default=0) + 1
        generated = self.pipelines.generate(
            job_id=job.job_id,
            project_id=manifest.project_id,
            scene_id=scene.scene_id,
            track=track,
            prompt=prompt,
            version=version,
            voice=voice,
            capability_override="video"
            if track == "visual" and scene.kind == SceneKind.BROLL
            else None,
        )
        self._append_generated(manifest.project_id, scene.scene_id, track, generated)
        if track == "audio" and generated.version.duration_s and generated.version.duration_s > 20:
            self._tighten_audio(job, scene, generated.version.v)
        updated = self.render_segment(manifest.project_id, scene.scene_id)
        return self.export_project(updated.project_id)

    def _tighten_audio(self, job: Job, scene: Scene, prior_version: int) -> None:
        tightened = self.pipelines.structured_json(
            job_id=job.job_id,
            project_id=job.project_id,
            scene_id=scene.scene_id,
            capability="analysis",
            prompt=(
                "Shorten this narration so spoken audio is at most 20 seconds while preserving "
                f"meaning. Return JSON with script only. Script: {scene.script}"
            ),
            response_model=TightenedScript,
        )

        def script_mutation(current: ProjectManifest) -> ProjectManifest:
            self._scene(current, scene.scene_id).script = tightened.value.script
            return current

        self._index(self.manifests.mutate(job.project_id, script_mutation))
        replacement = self.pipelines.generate(
            job_id=job.job_id,
            project_id=job.project_id,
            scene_id=scene.scene_id,
            track="audio",
            prompt=tightened.value.script,
            version=prior_version + 1,
            voice="narrator_a",
        )
        if replacement.version.duration_s and replacement.version.duration_s > 20:
            raise ValidationError("auto-tightened narration still exceeds 20 seconds")
        self._append_generated(job.project_id, scene.scene_id, "audio", replacement)

    def resolve_comment(
        self, project_id: str, scene_id: str, comment_id: str, version: int, job_id: str, track: str
    ) -> ProjectManifest:
        def mutation(current: ProjectManifest) -> ProjectManifest:
            comment = next(
                (
                    item
                    for item in self._scene(current, scene_id).comments
                    if item.comment_id == comment_id
                ),
                None,
            )
            if comment is None:
                raise NotFoundError("comment disappeared during apply")
            comment.status = "resolved"
            comment.resolved_at = utc_now()
            comment.resolved_by = CommentResolution(
                track="visual" if track == "visual" else "audio",
                new_version=version,
                job_id=job_id,
            )
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def render_segment(self, project_id: str, scene_id: str) -> ProjectManifest:
        manifest, scene = self.find_scene(scene_id)
        if manifest.project_id != project_id:
            raise NotFoundError("scene does not belong to project")
        audio = scene.audio.active()
        if audio is None:
            raise ValidationError("scene has no active audio")
        visual_key = self._visual_key(manifest, scene)
        background = (
            scene.background.active() if scene.background and scene.background.enabled else None
        )
        render_hash = self.segment_hash(manifest, scene)
        if scene.segment_render and scene.segment_render.render_hash == render_hash:
            return manifest
        with tempfile.TemporaryDirectory(prefix="demoform-render-") as raw_dir:
            root = Path(raw_dir)
            visual_path = self._materialize(visual_key, root / Path(visual_key).name)
            audio_path = self._materialize(audio.b2_key, root / Path(audio.b2_key).name)
            background_path = (
                self._materialize(background.b2_key, root / Path(background.b2_key).name)
                if background
                else None
            )
            output = root / "segment.mp4"
            self.media.render_scene(
                scene=scene,
                visual_path=visual_path,
                audio_path=audio_path,
                background_path=background_path,
                output=output,
            )
            key = f"projects/{project_id}/renders/segments/{scene_id}_{render_hash}.mp4"
            self.storage.put_file(key, output, content_type="video/mp4", immutable=True)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            target = self._scene(current, scene_id)
            target.segment_render = SegmentRender(
                b2_key=key, render_hash=render_hash, renderer_policy_version=1
            )
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def export_project(self, project_id: str) -> ProjectManifest:
        manifest = self.manifests.get(project_id)
        scenes = [scene for scene in manifest.scenes if not scene.deleted]
        if any(scene.segment_render is None for scene in scenes):
            raise ValidationError("all active scenes must have segment renders before export")
        render_hash = self.final_hash(manifest)
        if any(item.render_hash == render_hash for item in manifest.final_renders):
            return manifest
        with tempfile.TemporaryDirectory(prefix="demoform-export-") as raw_dir:
            root = Path(raw_dir)
            segments = [
                self._materialize(scene.segment_render.b2_key, root / f"{index:03d}.mp4")
                for index, scene in enumerate(scenes)
                if scene.segment_render
            ]
            durations = [self.media.probe(path)["duration_s"] for path in segments]
            output = root / "final.mp4"
            self.media.assemble_final(
                segments=segments,
                durations=durations,
                settings=manifest.settings,
                output=output,
            )
            version = len(manifest.final_renders) + 1
            key = f"projects/{project_id}/renders/final/v{version}.mp4"
            self.storage.put_file(key, output, content_type="video/mp4", immutable=True)

        def mutation(current: ProjectManifest) -> ProjectManifest:
            current.final_renders.append(
                FinalRender(v=version, b2_key=key, render_hash=render_hash)
            )
            return current

        return self._index(self.manifests.mutate(project_id, mutation))

    def segment_hash(self, manifest: ProjectManifest, scene: Scene) -> str:
        audio = scene.audio.active()
        background = (
            scene.background.active() if scene.background and scene.background.enabled else None
        )
        active_visual = scene.visual.active()
        payload = {
            "visual": self._visual_key(manifest, scene),
            "source_content_sha256": (
                manifest.source.content_sha256
                if scene.visual_source == VisualSource.RECORDING and manifest.source
                else None
            ),
            "visual_content_sha256": active_visual.content_sha256 if active_visual else None,
            "audio": audio.b2_key if audio else None,
            "audio_content_sha256": audio.content_sha256 if audio else None,
            "background_enabled": bool(scene.background and scene.background.enabled),
            "background": background.b2_key if background else None,
            "background_content_sha256": background.content_sha256 if background else None,
            "trim": scene.trim.model_dump() if scene.trim else None,
            "renderer_policy_version": 1,
            "output": "1920x1080-30-h264-yuv420p-aac192",
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    def final_hash(self, manifest: ProjectManifest) -> str:
        payload = {
            "segments": [
                scene.segment_render.render_hash
                for scene in manifest.scenes
                if not scene.deleted and scene.segment_render
            ],
            "transition": manifest.settings.transition,
            "music": manifest.settings.music,
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    def find_scene(self, scene_id: str) -> tuple[ProjectManifest, Scene]:
        for manifest in self.manifests.recover_projects():
            for scene in manifest.scenes:
                if scene.scene_id == scene_id:
                    return manifest, scene
        raise NotFoundError(f"scene not found: {scene_id}")

    def _visual_key(self, manifest: ProjectManifest, scene: Scene) -> str:
        if scene.visual_source == VisualSource.RECORDING:
            if manifest.source is None:
                raise ValidationError("recording scene has no project source")
            return manifest.source.b2_key
        if scene.visual_source == VisualSource.USER_UPLOAD:
            active = scene.user_upload.active() if scene.user_upload else None
        else:
            active = scene.visual.active()
        if active is None:
            raise ValidationError("scene has no active visual")
        return active.b2_key

    def _materialize(self, key: str, path: Path) -> Path:
        data, _ = self.storage.get_bytes(key)
        path.write_bytes(data)
        return path

    @staticmethod
    def _scene(manifest: ProjectManifest, scene_id: str) -> Scene:
        scene = next((item for item in manifest.scenes if item.scene_id == scene_id), None)
        if scene is None:
            raise NotFoundError(f"scene not found: {scene_id}")
        return scene

    def _index(self, manifest: ProjectManifest) -> ProjectManifest:
        self.jobs.index_project(manifest.project_id, manifest.title, manifest.revision)
        return manifest
