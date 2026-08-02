from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
import threading
from functools import cache
from pathlib import Path
from typing import Any

from app.config import Settings
from app.errors import MediaError
from app.models import ProjectSettings, Scene


@cache
def media_process_slots(limit: int) -> threading.BoundedSemaphore:
    return threading.BoundedSemaphore(limit)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class MediaEngine:
    def __init__(self, settings: Settings) -> None:
        self.ffmpeg = str(settings.ffmpeg_bin)
        self.ffprobe = str(settings.ffprobe_bin)
        self._process_slots = media_process_slots(settings.ffmpeg_concurrency)
        self.music_path = settings.music_path
        self.require_music_asset = not settings.fixture_fallback_enabled

    def _execute(self, command: list[str]) -> subprocess.CompletedProcess[str]:
        try:
            with self._process_slots:
                return subprocess.run(command, check=False, capture_output=True, text=True)
        except OSError as exc:
            raise MediaError(f"media command could not start: {exc}") from exc

    def _run(self, command: list[str]) -> None:
        result = self._execute(command)
        if result.returncode != 0:
            detail = result.stderr[-4000:] or result.stdout[-4000:]
            raise MediaError(f"media command failed ({result.returncode}): {detail}")

    def probe(self, path: Path) -> dict[str, Any]:
        command = [
            self.ffprobe,
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            str(path),
        ]
        result = self._execute(command)
        if result.returncode != 0:
            raise MediaError(f"ffprobe failed: {result.stderr[-2000:]}")
        payload = json.loads(result.stdout)
        video = next(
            (
                stream
                for stream in payload.get("streams", [])
                if stream.get("codec_type") == "video"
            ),
            None,
        )
        if video is None:
            raise MediaError("uploaded file contains no video stream")
        audio = next(
            (
                stream
                for stream in payload.get("streams", [])
                if stream.get("codec_type") == "audio"
            ),
            None,
        )
        duration = float(video.get("duration") or payload.get("format", {}).get("duration") or 0)
        rate = str(video.get("avg_frame_rate") or "0/1").split("/")
        fps = float(rate[0]) / max(float(rate[1]), 1.0)
        return {
            "duration_s": duration,
            "width": int(video.get("width", 0)),
            "height": int(video.get("height", 0)),
            "fps": fps,
            "video_codec": video.get("codec_name"),
            "pixel_format": video.get("pix_fmt"),
            "audio_codec": audio.get("codec_name") if audio else None,
            "audio_bitrate_kbps": round(int(audio.get("bit_rate") or 0) / 1000)
            if audio
            else None,
            "audio_channels": int(audio.get("channels") or 0) if audio else None,
            "audio_sample_rate": int(audio.get("sample_rate") or 0) if audio else None,
            "format_name": payload.get("format", {}).get("format_name", ""),
            "comment": payload.get("format", {}).get("tags", {}).get("comment"),
        }

    def normalize(self, source: Path, output: Path) -> dict[str, Any]:
        output.parent.mkdir(parents=True, exist_ok=True)
        self._run(
            [
                self.ffmpeg,
                "-y",
                "-i",
                str(source),
                "-vf",
                "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30",
                "-c:v",
                "libx264",
                "-preset",
                "medium",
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
                "-movflags",
                "+faststart",
                str(output),
            ]
        )
        return self.probe(output)

    def sample_frames(self, source: Path, output_dir: Path) -> list[tuple[float, Path]]:
        output_dir.mkdir(parents=True, exist_ok=True)
        self._run(
            [
                self.ffmpeg,
                "-y",
                "-i",
                str(source),
                "-vf",
                "fps=1/2,scale=480:-2",
                "-q:v",
                "3",
                str(output_dir / "f_%05d.jpg"),
            ]
        )
        return [
            (index * 2.0, path) for index, path in enumerate(sorted(output_dir.glob("f_*.jpg")))
        ]

    def audio_duration(self, path: Path) -> float:
        return float(self.probe_audio(path)["duration_s"])

    def thumbnail(self, source: Path, output: Path) -> None:
        output.parent.mkdir(parents=True, exist_ok=True)
        self._run(
            [
                self.ffmpeg,
                "-y",
                "-i",
                str(source),
                "-vf",
                "scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2",
                "-frames:v",
                "1",
                "-q:v",
                "3",
                str(output),
            ]
        )

    def probe_audio(self, path: Path) -> dict[str, Any]:
        command = [
            self.ffprobe,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
            str(path),
        ]
        result = self._execute(command)
        if result.returncode != 0:
            raise MediaError(f"ffprobe audio failed: {result.stderr[-2000:]}")
        duration = float(json.loads(result.stdout).get("format", {}).get("duration") or 0)
        if duration <= 0:
            raise MediaError("audio duration is zero")
        return {"duration_s": duration}

    def render_scene(
        self,
        *,
        scene: Scene,
        visual_path: Path,
        audio_path: Path,
        output: Path,
        background_path: Path | None = None,
    ) -> float:
        duration = self.audio_duration(audio_path)
        output.parent.mkdir(parents=True, exist_ok=True)
        if visual_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
            command = [
                self.ffmpeg,
                "-y",
                "-loop",
                "1",
                "-i",
                str(visual_path),
                "-i",
                str(audio_path),
                "-t",
                f"{duration:.3f}",
                "-vf",
                "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,zoompan=z='min(zoom+0.00025,1.06)':d=1:s=1920x1080:fps=30",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                str(output),
            ]
        else:
            start = scene.trim.in_s if scene.trim else scene.recording_in_s or 0
            end = scene.trim.out_s if scene.trim else scene.recording_out_s
            visual_duration = max((end - start) if end is not None else duration, 0.1)
            speed_ratio = visual_duration / duration
            speed_ratio = min(1.05, max(0.95, speed_ratio))
            inputs = [
                self.ffmpeg,
                "-y",
                "-ss",
                f"{start:.3f}",
                "-t",
                f"{visual_duration:.3f}",
                "-i",
                str(visual_path),
            ]
            if background_path is not None:
                inputs.extend(["-loop", "1", "-i", str(background_path)])
                audio_index = 2
                video_filter = (
                    f"[0:v]setpts=PTS/{speed_ratio:.6f},scale=1680:944[screen];"
                    "[1:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,"
                    "zoompan=z='min(zoom+0.00025,1.06)':d=1:s=1920x1080:fps=30[bg];"
                    "[bg][screen]overlay=(W-w)/2:(H-h)/2:shortest=1,"
                    f"tpad=stop_mode=clone:stop_duration={duration:.3f},trim=duration={duration:.3f}[v]"
                )
            else:
                audio_index = 1
                video_filter = (
                    f"[0:v]setpts=PTS/{speed_ratio:.6f},scale=1920:1080:force_original_aspect_ratio=decrease,"
                    f"pad=1920:1080:(ow-iw)/2:(oh-ih)/2,tpad=stop_mode=clone:stop_duration={duration:.3f},"
                    f"trim=duration={duration:.3f}[v]"
                )
            inputs.extend(["-i", str(audio_path)])
            command = inputs + [
                "-filter_complex",
                video_filter,
                "-map",
                "[v]",
                "-map",
                f"{audio_index}:a:0",
                "-t",
                f"{duration:.3f}",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                str(output),
            ]
        self._run(command)
        return duration

    def assemble_final(
        self,
        *,
        segments: list[Path],
        durations: list[float],
        settings: ProjectSettings,
        output: Path,
    ) -> None:
        if not segments:
            raise MediaError("cannot assemble a final render without segments")
        output.parent.mkdir(parents=True, exist_ok=True)
        command = [self.ffmpeg, "-y"]
        for segment in segments:
            command.extend(["-i", str(segment)])
        filter_parts: list[str] = []
        if settings.transition == "cut" or len(segments) == 1:
            joined = "".join(f"[{index}:v][{index}:a]" for index in range(len(segments)))
            filter_parts.append(f"{joined}concat=n={len(segments)}:v=1:a=1[basev][basea]")
        else:
            video_label = "0:v"
            audio_label = "0:a"
            elapsed = durations[0]
            for index in range(1, len(segments)):
                offset = max(0.0, elapsed - 0.3)
                next_video = f"vx{index}"
                next_audio = f"ax{index}"
                filter_parts.append(
                    f"[{video_label}][{index}:v]xfade=transition=fade:duration=0.3:offset={offset:.3f}[{next_video}]"
                )
                filter_parts.append(
                    f"[{audio_label}][{index}:a]acrossfade=d=0.3:c1=tri:c2=tri[{next_audio}]"
                )
                video_label = next_video
                audio_label = next_audio
                elapsed += durations[index] - 0.3
            filter_parts.append(f"[{video_label}]null[basev]")
            filter_parts.append(f"[{audio_label}]anull[basea]")
        music_index: int | None = None
        if settings.music and self.music_path.is_file():
            music_index = len(segments)
            command.extend(["-stream_loop", "-1", "-i", str(self.music_path)])
            filter_parts.append(f"[{music_index}:a]volume=0.125[musicduck]")
            filter_parts.append("[basea][musicduck]amix=inputs=2:duration=first:normalize=0[outa]")
        else:
            if settings.music and self.require_music_asset:
                raise MediaError(f"bundled music asset is missing: {self.music_path}")
            filter_parts.append("[basea]anull[outa]")
        command.extend(
            [
                "-filter_complex",
                ";".join(filter_parts),
                "-map",
                "[basev]",
                "-map",
                "[outa]",
                "-r",
                "30",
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
                "-movflags",
                "+faststart",
                "-shortest",
                str(output),
            ]
        )
        self._run(command)
        self.assert_final_render(output)

    def assert_final_render(self, output: Path) -> dict[str, Any]:
        probe = self.probe(output)
        expected = {
            "width": 1920,
            "height": 1080,
            "video_codec": "h264",
            "pixel_format": "yuv420p",
            "audio_codec": "aac",
            "audio_channels": 2,
            "audio_sample_rate": 48000,
        }
        failures = [
            f"{name}={probe.get(name)!r}, expected {value!r}"
            for name, value in expected.items()
            if probe.get(name) != value
        ]
        if abs(float(probe.get("fps") or 0) - 30) > 0.01:
            failures.append(f"fps={probe.get('fps')!r}, expected 30")
        bitrate = int(probe.get("audio_bitrate_kbps") or 0)
        if not 184 <= bitrate <= 200:
            failures.append(f"audio_bitrate_kbps={bitrate}, expected 192 (+/- 8)")
        if failures:
            raise MediaError("final render invariant failed: " + "; ".join(failures))
        return probe


def temp_directory() -> tempfile.TemporaryDirectory[str]:
    return tempfile.TemporaryDirectory(prefix="demoform-")
