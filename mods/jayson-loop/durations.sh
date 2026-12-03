#!/bin/sh
# Prints "<file>\t<ms per play>" for each image in a folder and its subfolders: the sum of its frame
# durations (WebP ANMF chunks, GIF graphic-control delays); 0 for still images.
# Usage: durations.sh <folder>
cd "$1" 2>/dev/null || exit 0
for f in * */*; do
  case "$f" in
    *.webp|*.WEBP) xxd -p "$f" | tr -d '\n' | awk -v name="$f" '
      function le(s, n,   i, v) { v = 0; for (i = n; i >= 1; i--) v = v * 256 + strtonum("0x" substr(s, 2 * i - 1, 2)); return v }
      function strtonum(x,   i, c, v, d) { v = 0; x = tolower(substr(x, 3)); for (i = 1; i <= length(x); i++) { c = substr(x, i, 1); d = index("0123456789abcdef", c) - 1; v = v * 16 + d } return v }
      { h = $0; pos = 24; ms = 0; L = length(h)
        while (pos + 16 <= L) {
          cc = substr(h, pos + 1, 8); size = le(substr(h, pos + 9, 8), 4)
          if (cc == "414e4d46") ms += le(substr(h, pos + 17 + 24, 6), 3)
          pos += 16 + 2 * (size + size % 2)
        }
        printf "%s\t%d\n", name, ms }' ;;
    *.gif|*.GIF) xxd -p "$f" | tr -d '\n' | awk -v name="$f" '
      function hex(x,   i, v) { v = 0; x = tolower(x); for (i = 1; i <= length(x); i++) v = v * 16 + index("0123456789abcdef", substr(x, i, 1)) - 1; return v }
      { h = $0; ms = 0; s = h
        while ((p = index(s, "21f904")) > 0) { d = hex(substr(s, p + 10, 2)) + 256 * hex(substr(s, p + 12, 2)); ms += (d < 2 ? 10 : d) * 10; s = substr(s, p + 6) }
        printf "%s\t%d\n", name, ms }' ;;
    *.jpg|*.jpeg|*.png|*.JPG|*.JPEG|*.PNG) printf "%s\t0\n" "$f" ;;
  esac
done
