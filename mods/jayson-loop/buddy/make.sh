#!/bin/sh
# Rebuilds the Agent buddy animations (work/*.webp, idle/*.webp) from draw.awk. Needs ffmpeg.
# Usage: make.sh [ffmpeg path]
cd "$(dirname "$0")" || exit 1
FF=${1:-ffmpeg}; T=$(mktemp -d)
build() { # scene frames fps out
  i=0; while [ $i -lt "$2" ]; do awk -v scene="$1" -v f=$i -f draw.awk > "$T/$1-$(printf %03d $i).ppm"; i=$((i + 1)); done
  "$FF" -v error -y -framerate "$3" -i "$T/$1-%03d.ppm" -vf "scale=432:432:flags=neighbor" -c:v libwebp_anim -lossless 1 -loop 0 "$4"
}
build typing 16 8 work/typing.webp
build bricks 36 8 work/bricks.webp
build sleep 24 6 idle/sleep.webp
build ps5 16 8 idle/ps5.webp
rm -rf "$T"; ls -l work idle
