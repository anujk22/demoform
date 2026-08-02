from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.media import MediaEngine
from app.models import ProjectSettings


def test_media_binary_paths_must_be_absolute() -> None:
    with pytest.raises(ValidationError, match="media binary paths must be absolute"):
        Settings(_env_file=None, ffmpeg_bin="ffmpeg")


def test_ffmpeg_samples_frames_without_opencv(tmp_path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if ffmpeg is None or ffprobe is None:
        pytest.skip("FFmpeg is not installed in the test environment")
    settings = Settings(
        _env_file=None,
        ffmpeg_bin=Path(ffmpeg),
        ffprobe_bin=Path(ffprobe),
        ffmpeg_concurrency=1,
    )
    media = MediaEngine(settings)
    source = Path(__file__).resolve().parents[2] / "sample" / "dev-fixture.mp4"

    frames = media.sample_frames(source, tmp_path / "frames")

    assert frames
    assert frames[0][0] == 0
    assert all(path.suffix == ".jpg" and path.is_file() for _, path in frames)


def test_final_render_matches_declared_media_invariants(tmp_path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if ffmpeg is None or ffprobe is None:
        pytest.skip("FFmpeg is not installed in the test environment")
    settings = Settings(
        _env_file=None,
        ffmpeg_bin=Path(ffmpeg),
        ffprobe_bin=Path(ffprobe),
        ffmpeg_concurrency=1,
    )
    media = MediaEngine(settings)
    segments = [tmp_path / "one.mp4", tmp_path / "two.mp4"]
    for segment in segments:
        media._run(
            [
                str(settings.ffmpeg_bin),
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=1920x1080:r=30:d=1",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:sample_rate=48000:duration=1",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-ac",
                "2",
                "-ar",
                "48000",
                "-b:a",
                "192k",
                "-shortest",
                str(segment),
            ]
        )
    output = tmp_path / "final.mp4"

    media.assemble_final(
        segments=segments,
        durations=[1, 1],
        settings=ProjectSettings(music=False, transition="cut"),
        output=output,
    )

    probe = media.probe(output)
    assert probe["audio_codec"] == "aac"
    assert probe["audio_channels"] == 2
    assert probe["audio_sample_rate"] == 48000
    assert 184 <= probe["audio_bitrate_kbps"] <= 200
