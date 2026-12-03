# Draws the Agent buddy's pixel-art scenes, one PPM per frame (72x52, cut off at the feet: the mod stands it on its caption).
# Only the buddy and its things are drawn; everything else is magenta (#ff00ff), which make.sh
# turns transparent, so Herdr's own sidebar colour shows through.
# Usage: awk -v scene=typing|sleep -v f=3 -f draw.awk > frame.ppm   (make.sh runs it for every frame)
function C(n) { return col[n] }
function px(x, y, c) { x += OX; y += OY; if (x >= 0 && x < W && y >= 0 && y < H) g[int(x), int(y)] = c }
function rect(x, y, w, h, c,   i, j) { for (j = 0; j < h; j++) for (i = 0; i < w; i++) px(x + i, y + j, c) }
function zee(x, y, c) { rect(x, y, 4, 1, c); px(x + 2, y + 1, c); px(x + 1, y + 2, c); rect(x, y + 3, 4, 1, c) }
# The buddy: a 14x9 orange block with eyes, side arms and four legs. pose: type|sleep
function buddy(x, y, pose, f) {
  rect(x, y, 14, 9, C("O")); rect(x, y + 8, 14, 1, C("Od")); rect(x, y, 14, 1, C("Ol"))
  if (pose == "sleep") { rect(x + 2, y + 4, 3, 1, C("K")); rect(x + 9, y + 4, 3, 1, C("K")); return }
  if (f % 12 == 7) { rect(x + 5, y + 3, 1, 1, C("K")); rect(x + 11, y + 3, 1, 1, C("K")) }
  else { rect(x + 5, y + 2, 1, 2, C("K")); rect(x + 11, y + 2, 1, 2, C("K")) }
  rect(x - 2, y + 4, 2, 2, C("O")); rect(x + 14, y + 4 + (f % 2), 5, 1, C("O"))
  rect(x + 1, y + 9, 1, 2, C("Od")); rect(x + 4, y + 9, 1, 2, C("Od")); rect(x + 9, y + 9, 1, 2, C("Od")); rect(x + 12, y + 9, 1, 2, C("Od"))
}
BEGIN {
  W = 72; OY = 14; H = OY + 38; OX = 12   # the bottom row is where the feet stand
  split("O 217 119 87|Od 176 88 60|Ol 236 150 116|K 24 22 28|W 244 244 240|" \
        "wood 128 88 58|woodd 98 66 42|dark 46 50 60|screen 18 22 32|shadow 0 0 1|" \
        "g1 120 220 140|g2 120 170 250|g3 240 140 190|g4 250 210 110|leaf 90 160 90|pot 190 110 70|" \
        "drop 120 190 255|zz 170 180 230|bed 112 84 150|bedd 84 62 116|blanket 92 124 206|blanketd 70 98 172", P, "|")
  for (i in P) { split(P[i], a, " "); col[a[1]] = a[2] " " a[3] " " a[4] }

  if (scene == "typing") {
    rect(0, 31, 7, 7, C("pot")); rect(-1, 26, 3, 5, C("leaf")); rect(4, 24, 3, 7, C("leaf")); rect(1, 22, 2, 9, C("leaf"))   # plant
    rect(26, 30, 21, 2, C("wood")); rect(28, 32, 2, 6, C("woodd")); rect(43, 32, 2, 6, C("woodd"))                         # desk
    rect(28, 15, 15, 12, C("dark")); rect(29, 16, 13, 10, C("screen")); rect(34, 27, 3, 3, C("dark"))                      # monitor
    split("8 5 10 6 9", len, " "); split("g1 g2 g3 g1 g4", lc, " "); split("0 1 2 1 0", ind, " ")
    total = (f % 16) * 3
    for (i = 1; i <= 5; i++) { n = total - (i - 1) * 7; if (n > len[i]) n = len[i]; if (n > 0) rect(30 + ind[i], 15 + 2 * i, n, 1, C(lc[i])) }
    if (f % 4 < 2) px(30 + ind[5] + (total - 28 > 0 ? (total - 28 > 9 ? 9 : total - 28) : 0), 25, C("W"))                  # cursor
    rect(28, 29, 11, 1, C("K")); rect(43, 27, 3, 3, C("W")); px(46, 28, C("W"))                                           # keyboard, mug
    if (f % 4 < 2) { px(44, 25, C("W")); px(45, 24, C("W")) } else { px(45, 25, C("W")); px(44, 24, C("W")) }             # steam
    buddy(11, 27, "type", f)
    if (f % 8 >= 2) px(10, 26 + int((f % 8) / 2), C("drop"))
  }
  else if (scene == "sleep") {
    OY -= 3   # the bed stands on its legs, 3 below the buddy's feet line
    rect(4, 34, 40, 4, C("bed")); rect(4, 37, 40, 1, C("bedd")); rect(4, 38, 2, 3, C("woodd")); rect(42, 38, 2, 3, C("woodd")); rect(3, 28, 2, 13, C("woodd"))
    rect(6, 29, 9, 5, C("W"))
    breathe = (int(f / 6) % 2)
    buddy(8, 23 + breathe, "sleep", f)
    rect(14, 30 - breathe, 30, 4 + breathe, C("blanket")); rect(14, 30 - breathe, 30, 1, C("blanketd"))
    for (i = 0; i < 3; i++) { t = (f + i * 8) % 24; if (t < 18) zee(22 + i * 4 + int(t / 6), 20 - int(t / 2), C("zz")) }
  }
  print "P3"; print W, H; print 255
  for (y = 0; y < H; y++) { line = ""; for (x = 0; x < W; x++) line = line ((x, y) in g ? g[x, y] : "255 0 255") " "; print line }
}
