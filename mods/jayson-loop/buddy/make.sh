#!/bin/sh
# Rebuilds the pixel-art Agent buddy (pixel/work/typing.webp, pixel/idle/sleep.webp) from draw.awk,
# the first version; the live set in work/ and idle/ is now clay (made with Magnific). Copy
# these over work/ and idle/ to go back to pixels.
# with a transparent background (the magenta in the frames). Needs ffmpeg.
# Usage: make.sh [ffmpeg path]
cd "$(dirname "$0")" || exit 1
FF=${1:-ffmpeg}; T=$(mktemp -d)
build() { # scene frames fps out
  i=0; while [ $i -lt "$2" ]; do awk -v scene="$1" -v f=$i -f draw.awk > "$T/$1-$(printf %03d $i).ppm"; i=$((i + 1)); done
  "$FF" -v error -y -framerate "$3" -i "$T/$1-%03d.ppm" -vf "colorkey=0xFF00FF:0.01:0,scale=432:312:flags=neighbor,format=rgba" \
    -c:v libwebp_anim -lossless 1 -loop 0 "$4"
}
build typing 16 8 pixel/work/typing.webp
build sleep 24 6 pixel/idle/sleep.webp
rm -rf "$T"; ls -l pixel/work pixel/idle
