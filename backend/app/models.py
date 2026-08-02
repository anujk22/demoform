from __future__ import annotations

from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


def utc_now() -> datetime:
    return datetime.now(UTC)


ProjectId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{22}$")]
SceneId = Annotated[str, StringConstraints(pattern=r"^s[0-9A-Za-z_-]+$")]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SceneKind(StrEnum):
    INTRO = "intro"
    FOOTAGE = "footage"
    BROLL = "broll"
    OUTRO = "outro"


class VisualSource(StrEnum):
    GENERATED = "generated"
    RECORDING = "recording"
    USER_UPLOAD = "user_upload"


class AssetStatus(StrEnum):
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    ACCEPTED_LOW_CONFIDENCE = "accepted_low_confidence"


class SourceMedia(StrictModel):
    b2_key: str
    duration_s: float = Field(gt=0, le=600)
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    fps: float = Field(gt=0)
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    original_filename: str | None = Field(default=None, min_length=1, max_length=255)
    development_fixture: bool = False


class ProjectSettings(StrictModel):
    aspect: Literal["16:9"] = "16:9"
    music: bool = True
    transition: Literal["crossfade", "cut"] = "crossfade"


class ProvenanceRef(StrictModel):
    manifest_b2_key: str
    manifest_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    canonical_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    native_manifest_uri: str | None = None
    pipeline_run_id: str = Field(min_length=1, max_length=200)
    step_id: str = Field(min_length=1, max_length=200)
    parent_run_id: str | None = Field(default=None, max_length=200)


class AssetCost(StrictModel):
    amount_usd: float = Field(ge=0)
    source: Literal["provider_reported", "estimated", "free_quota", "unknown"]


class AssetEvaluation(StrictModel):
    score: int = Field(ge=0, le=100)
    reasons: list[str] = Field(default_factory=list)
    evaluator_provenance: ProvenanceRef


class AssetVersion(StrictModel):
    v: int = Field(ge=1)
    b2_key: str
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    provenance: ProvenanceRef
    provider: str
    model: str
    status: AssetStatus
    prompt_hash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    duration_s: float | None = Field(default=None, gt=0)
    voice: str | None = None
    eval: AssetEvaluation | None = None
    cost: AssetCost
    created_at: datetime = Field(default_factory=utc_now)


class VersionedTrack(StrictModel):
    active_version: int | None = Field(default=None, ge=1)
    versions: list[AssetVersion] = Field(default_factory=list)

    @model_validator(mode="after")
    def active_version_exists(self) -> VersionedTrack:
        numbers = [item.v for item in self.versions]
        if len(numbers) != len(set(numbers)):
            raise ValueError("track version numbers must be unique")
        if numbers != sorted(numbers):
            raise ValueError("track versions must be append-only and ordered")
        if self.active_version is not None and self.active_version not in numbers:
            raise ValueError("active_version must reference an existing version")
        return self

    def active(self) -> AssetVersion | None:
        return next((item for item in self.versions if item.v == self.active_version), None)


class BackgroundTrack(VersionedTrack):
    enabled: bool = True


class Trim(StrictModel):
    in_s: float = Field(ge=0, multiple_of=0.5)
    out_s: float = Field(gt=0, multiple_of=0.5)

    @model_validator(mode="after")
    def ordered(self) -> Trim:
        if self.out_s <= self.in_s:
            raise ValueError("trim out_s must be greater than in_s")
        return self


class CommentResolution(StrictModel):
    track: Literal["audio", "visual"]
    new_version: int = Field(ge=1)
    job_id: str | None = Field(default=None, max_length=80)


class CommentPlan(StrictModel):
    track: Literal["audio", "visual", "script_and_audio"]
    revised_script: str | None = Field(default=None, max_length=2000)
    steering: str = Field(min_length=1, max_length=2000)
    confirmation: str = Field(min_length=1, max_length=500)
    provenance: ProvenanceRef


class SceneComment(StrictModel):
    comment_id: str
    t_local_s: float = Field(ge=0)
    text: str = Field(min_length=1, max_length=1000)
    status: Literal["pending", "planned", "resolved", "cancelled"] = "pending"
    created_at: datetime = Field(default_factory=utc_now)
    router_plan: CommentPlan | None = None
    resolved_by: CommentResolution | None = None
    resolved_at: datetime | None = None


class SegmentRender(StrictModel):
    b2_key: str
    render_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    renderer_policy_version: int = Field(default=1, ge=1)
    rendered_at: datetime = Field(default_factory=utc_now)


class Scene(StrictModel):
    scene_id: SceneId
    order: int = Field(ge=1)
    kind: SceneKind
    title: str = Field(min_length=1, max_length=120)
    visual_source: VisualSource
    script: str = Field(min_length=1, max_length=2000)
    generated_prompt: str | None = Field(default=None, max_length=4000)
    target_duration_s: float = Field(ge=3, le=20)
    recording_in_s: float | None = Field(default=None, ge=0)
    recording_out_s: float | None = Field(default=None, gt=0)
    trim: Trim | None = None
    user_upload: VersionedTrack | None = None
    visual: VersionedTrack = Field(default_factory=VersionedTrack)
    background: BackgroundTrack | None = None
    audio: VersionedTrack = Field(default_factory=VersionedTrack)
    comments: list[SceneComment] = Field(default_factory=list)
    segment_render: SegmentRender | None = None
    deleted: bool = False
    deleted_at: datetime | None = None

    @model_validator(mode="after")
    def validate_time_bounds(self) -> Scene:
        if self.recording_in_s is not None and self.recording_out_s is not None:
            if self.recording_out_s <= self.recording_in_s:
                raise ValueError("recording_out_s must be greater than recording_in_s")
        if self.kind == SceneKind.FOOTAGE and self.visual_source == VisualSource.RECORDING:
            if self.recording_in_s is None or self.recording_out_s is None:
                raise ValueError("recording footage requires source in/out points")
            if self.trim is None:
                raise ValueError("recording footage requires trim")
        if self.visual_source == VisualSource.USER_UPLOAD:
            if self.user_upload is None or self.trim is None:
                raise ValueError("user upload scenes require user_upload and trim")
        if self.kind in {SceneKind.INTRO, SceneKind.OUTRO}:
            if self.deleted or self.visual_source != VisualSource.GENERATED:
                raise ValueError("intro and outro must remain active generated scenes")
        return self


class FinalRender(StrictModel):
    v: int = Field(ge=1)
    b2_key: str
    render_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    rendered_at: datetime = Field(default_factory=utc_now)
    resolution: Literal["1920x1080"] = "1920x1080"
    fps: Literal[30] = 30
    video_codec: Literal["h264"] = "h264"
    pixel_format: Literal["yuv420p"] = "yuv420p"
    audio_codec: Literal["aac"] = "aac"
    audio_bitrate_kbps: Literal[192] = 192


class DemoSeed(StrictModel):
    seed_version: int = Field(ge=1)
    built_at: datetime
    source_is_final_sample: Literal[True] = True
    fallback_attempt_id: str = Field(min_length=1)
    resolved_comment_id: str = Field(min_length=1)


class ProjectManifest(StrictModel):
    schema_version: Literal[1] = 1
    revision: int = Field(default=0, ge=0)
    project_id: ProjectId
    title: str = Field(default="Untitled Demo", min_length=1, max_length=160)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)
    source: SourceMedia | None = None
    prompt: str = Field(default="", max_length=20000)
    footage_notes: str = Field(default="", max_length=20000)
    settings: ProjectSettings = Field(default_factory=ProjectSettings)
    scenes: list[Scene] = Field(default_factory=list)
    final_renders: list[FinalRender] = Field(default_factory=list)
    generation_frozen: bool = False
    demo_seed: DemoSeed | None = None

    @model_validator(mode="after")
    def scene_ids_and_orders_are_unique(self) -> ProjectManifest:
        scene_ids = [scene.scene_id for scene in self.scenes]
        orders = [scene.order for scene in self.scenes]
        if len(scene_ids) != len(set(scene_ids)):
            raise ValueError("scene ids must be unique")
        if len(orders) != len(set(orders)):
            raise ValueError("scene orders must be unique")
        if orders != sorted(orders):
            raise ValueError("scenes must be stored in order")
        if self.generation_frozen:
            if self.source is None or not self.prompt:
                raise ValueError("a frozen graph requires source media and a prompt")
            counts = {kind: sum(scene.kind == kind for scene in self.scenes) for kind in SceneKind}
            if counts[SceneKind.INTRO] != 1 or counts[SceneKind.OUTRO] != 1:
                raise ValueError("a frozen graph requires exactly one intro and one outro")
            if counts[SceneKind.BROLL] != 1:
                raise ValueError("a frozen graph requires exactly one broll node")
            original_footage = sum(
                scene.kind == SceneKind.FOOTAGE and scene.visual_source == VisualSource.RECORDING
                for scene in self.scenes
            )
            if not 3 <= original_footage <= 8:
                raise ValueError("initial graph requires 3-8 recording footage scenes")
        return self


class CreateProjectRequest(StrictModel):
    title: str = Field(default="Untitled Demo", min_length=1, max_length=160)
    prompt: str = Field(default="", max_length=20000)
    footage_notes: str = Field(default="", max_length=20000)


class CreateProjectResponse(StrictModel):
    project_id: ProjectId
    project_url: str


class AnalysisRequest(StrictModel):
    steering: str | None = Field(default=None, max_length=4000)


class SceneProposal(StrictModel):
    scene_id: SceneId
    order: int = Field(ge=1)
    kind: SceneKind
    title: str = Field(min_length=1, max_length=120)
    script: str = Field(min_length=1, max_length=2000)
    target_duration_s: float = Field(ge=3, le=20)
    recording_in_s: float | None = Field(default=None, ge=0, multiple_of=0.5)
    recording_out_s: float | None = Field(default=None, gt=0, multiple_of=0.5)
    visual_prompt: str = Field(min_length=1, max_length=4000)
    background_enabled: bool = True


class AnalysisResult(StrictModel):
    title: str = Field(min_length=1, max_length=160)
    voice_style: str = Field(min_length=1, max_length=100)
    scenes: list[SceneProposal] = Field(min_length=6, max_length=11)

    @model_validator(mode="after")
    def required_scene_mix(self) -> AnalysisResult:
        ordered = sorted(self.scenes, key=lambda scene: scene.order)
        if len({scene.order for scene in ordered}) != len(ordered):
            raise ValueError("analysis scene order values must be unique")
        counts = {kind: sum(scene.kind == kind for scene in self.scenes) for kind in SceneKind}
        if counts[SceneKind.INTRO] != 1 or counts[SceneKind.OUTRO] != 1:
            raise ValueError("analysis requires exactly one intro and outro")
        if counts[SceneKind.BROLL] != 1:
            raise ValueError("analysis requires exactly one broll")
        if not 3 <= counts[SceneKind.FOOTAGE] <= 8:
            raise ValueError("analysis requires 3-8 footage scenes")
        if ordered[0].kind != SceneKind.INTRO or ordered[-1].kind != SceneKind.OUTRO:
            raise ValueError("analysis requires intro first and outro last")
        if ordered[len(ordered) // 2].kind != SceneKind.BROLL:
            raise ValueError("analysis requires broll at the scene-list midpoint")
        return self


class EvaluationOutput(StrictModel):
    score: int = Field(ge=0, le=100)
    reasons: list[str]


class CommentRouterOutput(StrictModel):
    track: Literal["audio", "visual", "script_and_audio"]
    revised_script: str | None = Field(default=None, max_length=2000)
    steering: str = Field(min_length=1, max_length=2000)


class TightenedScript(StrictModel):
    script: str = Field(min_length=1, max_length=2000)


class SaveScenesRequest(StrictModel):
    revision: int = Field(ge=0)
    title: str | None = Field(default=None, min_length=1, max_length=160)
    scenes: list[Scene]


class RegenerateRequest(StrictModel):
    track: Literal["audio", "visual", "script_and_audio"]
    script: str | None = Field(default=None, max_length=2000)
    steering: str | None = Field(default=None, max_length=2000)
    voice: str | None = Field(default=None, max_length=100)


class ActivateVersionRequest(StrictModel):
    track: Literal["audio", "visual", "background"]
    v: int = Field(ge=1)


class BackgroundRequest(StrictModel):
    enabled: bool


class SettingsUpdateRequest(StrictModel):
    music: bool | None = None
    transition: Literal["crossfade", "cut"] | None = None


class TrimRequest(StrictModel):
    in_s: float = Field(ge=0)
    out_s: float = Field(gt=0)

    @model_validator(mode="after")
    def validate_trim(self) -> TrimRequest:
        if self.out_s <= self.in_s:
            raise ValueError("out_s must be greater than in_s")
        return self


class CreateCommentRequest(StrictModel):
    t_local_s: float = Field(ge=0)
    text: str = Field(min_length=1, max_length=1000)


class InsertPosition(StrictModel):
    after_scene_id: SceneId | None = None
    adjust_narration: bool = False


class NarrationDiff(StrictModel):
    scene_id: SceneId
    before: str
    after: str


class NarrationSmoothingOutput(StrictModel):
    narration_diff: list[NarrationDiff]


class ApplyNarrationDiffRequest(StrictModel):
    narration_diff: list[NarrationDiff] = Field(min_length=1, max_length=2)


class JobAccepted(StrictModel):
    job_id: str
    status: Literal["queued"] = "queued"


class GenerationSceneStatus(StrictModel):
    scene_id: SceneId
    stage: str
    percent: int = Field(ge=0, le=100)
    detail: str | None = None
    generation_mode: Literal["live", "cached", "fixture"] | None = None
    provider: str | None = None


class JobStatusResponse(StrictModel):
    project_id: ProjectId
    state: str
    percent: int = Field(ge=0, le=100)
    scenes: list[GenerationSceneStatus]
    current_message: str | None = None
    final_render_url: str | None = None
    generation_cap: dict[str, int] | None = None
    error: str | None = None


class AssetSignResponse(StrictModel):
    url: str
    expires_in: int


class ApiError(StrictModel):
    error: str
    detail: str


class ProviderModelStatus(StrictModel):
    model: str
    capabilities: list[Literal["chat", "vision_chat", "tts", "image", "video"]]
    availability_status: Literal["available", "unavailable", "unknown", "not_checked"]
    live_checked: bool
    try_for_free: bool | None = None


class ProviderPreflight(StrictModel):
    provider: Literal["openai", "nvidia", "elevenlabs", "replicate", "luma"]
    configured: bool
    auth_status: Literal["not_configured", "not_checked", "authenticated", "failed"]
    quota_status: Literal[
        "unknown",
        "free_confirmed",
        "positive_balance_required",
        "exhausted",
        "not_exposed",
    ]
    quota_detail: str | None = None
    models: list[ProviderModelStatus]
    could_trigger_paid_usage: bool


class RoutePreflight(StrictModel):
    route_id: str
    capability: Literal["analysis", "evaluation", "comment_routing", "tts", "image", "video"]
    priority: int = Field(ge=1)
    provider: Literal["openai", "nvidia", "elevenlabs", "replicate", "luma"]
    model: str
    executable: bool
    spend_guard_decision: Literal[
        "allow_confirmed_free",
        "block_paid",
        "block_unknown_quota",
        "block_unavailable",
        "block_unconfigured",
    ]
    reason: str | None = None


class PreflightReport(StrictModel):
    checked_at: datetime = Field(default_factory=utc_now)
    max_external_spend_usd: float
    providers: list[ProviderPreflight]
    routes: list[RoutePreflight]
    all_required_capabilities_executable: bool


class StoragePreflight(StrictModel):
    checked_at: datetime = Field(default_factory=utc_now)
    configured: bool
    auth_status: Literal["not_configured", "authenticated", "failed"]
    bucket: str | None
    object_lock_enabled: bool | None
    rejected_lifecycle_rule_present: bool | None
    detail: str
