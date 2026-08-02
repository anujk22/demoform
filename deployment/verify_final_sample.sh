#!/usr/bin/env sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
sample="$repo_dir/sample/recording.mp4"
fixture="$repo_dir/sample/dev-fixture.mp4"

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "sha256sum or shasum is required" >&2
    return 1
  fi
}

if [ ! -f "$sample" ]; then
  echo "Missing final sample: $sample" >&2
  exit 1
fi
if ! command -v ffprobe >/dev/null 2>&1; then
  echo "ffprobe is required" >&2
  exit 1
fi

marker=$(ffprobe -v error -show_entries format_tags=comment -of default=nw=1:nk=1 "$sample" || true)
if [ "$marker" = "DEMOFORM_DEVELOPMENT_FIXTURE_DO_NOT_SEED" ]; then
  echo "Final sample is the development fixture" >&2
  exit 1
fi

dimensions=$(ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height -of csv=p=0:s=x "$sample")
if [ "$dimensions" != "1920x1080" ]; then
  echo "Final sample must be 1920x1080, got $dimensions" >&2
  exit 1
fi

duration=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$sample")
awk -v value="$duration" 'BEGIN { if (value <= 0 || value > 600) exit 1 }' || {
  echo "Final sample duration must be greater than 0 and at most 600 seconds" >&2
  exit 1
}

if [ -f "$fixture" ]; then
  fixture_hash=$(sha256_file "$fixture")
  sample_hash=$(sha256_file "$sample")
  if [ "$fixture_hash" = "$sample_hash" ]; then
    echo "Final sample bytes match the development fixture" >&2
    exit 1
  fi
fi

echo "Final sample accepted: $dimensions, ${duration}s"
