#!/bin/sh
# Rebuilds the hand-drawn pixel buddies, with a transparent background (the magenta in the frames). Needs ffmpeg.
#   pixel/         the Pixel style: 2D pixel-game sprites drawn by pixel.rb (108x78, the bottom 60 rows 4x up = 432x240):
#                  work/ (+ work-energetic, work-tired, work-dying: the 5-hour limit stages), rest/ (coffee break; + rest-tired, rest-dying: the same stages), idle/ (asleep)
#   pixel-classic/ the first, simpler version drawn by draw.awk (72x52, 6x up); not shown, kept as a recipe
# (2d/, the Cartoon style, is made with Magnific, not here.)
# Usage: make.sh [ffmpeg path]
cd "$(dirname "$0")" || exit 1
FF=${1:-ffmpeg}; T=$(mktemp -d)
enc() { # pattern fps out [crop before scaling]
  "$FF" -v error -y -framerate "$2" -i "$1" -vf "${4:+$4,}colorkey=0xFF00FF:0.01:0,scale=432:-1:flags=neighbor,format=rgba" \
    -c:v libwebp_anim -lossless 1 -loop 0 "$3"
}
classic() { # scene frames fps out
  i=0; while [ $i -lt "$2" ]; do awk -v scene="$1" -v f=$i -f draw.awk > "$T/c-$1-$(printf %03d $i).ppm"; i=$((i + 1)); done
  enc "$T/c-$1-%03d.ppm" "$3" "$4"
}
ruby pixel.rb typing "$T" && enc "$T/typing-%03d.ppm" 8 pixel/work/typing.webp crop=108:60:0:18
ruby pixel.rb sleep "$T" && enc "$T/sleep-%03d.ppm" 6 pixel/idle/sleep.webp crop=108:60:0:18
mkdir -p pixel/work-energetic && ruby pixel.rb typing-energetic "$T" && enc "$T/typing-energetic-%03d.ppm" 10 pixel/work-energetic/typing.webp crop=108:60:0:18
mkdir -p pixel/work-tired && ruby pixel.rb typing-tired "$T" && enc "$T/typing-tired-%03d.ppm" 6 pixel/work-tired/typing.webp crop=108:60:0:18
mkdir -p pixel/work-dying && ruby pixel.rb typing-dying "$T" && enc "$T/typing-dying-%03d.ppm" 5 pixel/work-dying/typing.webp crop=108:60:0:18
mkdir -p pixel/rest && ruby pixel.rb rest "$T" && enc "$T/rest-%03d.ppm" 6 pixel/rest/coffee.webp crop=108:60:0:18
mkdir -p pixel/rest-tired && ruby pixel.rb rest-tired "$T" && enc "$T/rest-tired-%03d.ppm" 5 pixel/rest-tired/coffee.webp crop=108:60:0:18
mkdir -p pixel/rest-dying && ruby pixel.rb rest-dying "$T" && enc "$T/rest-dying-%03d.ppm" 5 pixel/rest-dying/coffee.webp crop=108:60:0:18
classic typing 16 8 pixel-classic/work/typing.webp
classic sleep 24 6 pixel-classic/idle/sleep.webp
rm -rf "$T"; ls -l pixel/* pixel-classic/*
