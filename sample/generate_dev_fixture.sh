#!/usr/bin/env sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
output="$script_dir/dev-fixture.mp4"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is required to generate the development fixture" >&2
  exit 1
fi

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=6" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=6" \
  -vf "drawbox=x=0:y=0:w=1920:h=160:color=red@0.90:t=fill,drawbox=x=0:y=920:w=1920:h=160:color=red@0.90:t=fill,drawbox=x=0:y=0:w=1920:h=1080:color=white@0.35:t=24" \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact \
  -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -r 30 \
  -c:a aac -b:a 192k -movflags +faststart \
  -metadata comment="DEMOFORM_DEVELOPMENT_FIXTURE_DO_NOT_SEED" \
  "$output"

echo "Created development-only fixture: $output"
