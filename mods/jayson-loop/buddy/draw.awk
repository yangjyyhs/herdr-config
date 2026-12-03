# Draws the Agent buddy's pixel-art scenes, one PPM per frame (72x90, the shape of its block: a 48x48 scene in the
# middle, its walls, sky and floor running out to the edges, so the buddy stays small).
# Usage: awk -v scene=typing -v f=3 -f draw.awk > frame.ppm   (make.sh runs it for every frame)
function C(n) { return col[n] }
function px(x, y, c) { x += OX; y += OY; if (x >= 0 && x < W && y >= 0 && y < H) g[int(x), int(y)] = c }
# full(): paints in canvas pixels (no offset), for backgrounds that run to the edges
function full(x, y, w, h, c,   i, j) { for (j = 0; j < h; j++) for (i = 0; i < w; i++) if (x + i < W && y + j < H) g[int(x + i), int(y + j)] = c }
function rect(x, y, w, h, c,   i, j) { for (j = 0; j < h; j++) for (i = 0; i < w; i++) px(x + i, y + j, c) }
function zee(x, y, c) { rect(x, y, 4, 1, c); px(x + 2, y + 1, c); px(x + 1, y + 2, c); rect(x, y + 3, 4, 1, c) }
# The buddy: a 14x9 orange block with eyes, side arms and four legs. pose: stand|type|carry|sleep|play
function buddy(x, y, pose, f,   lift) {
  rect(x, y, 14, 9, C("O")); rect(x, y + 8, 14, 1, C("Od")); rect(x, y, 14, 1, C("Ol"))
  if (pose == "sleep") { rect(x + 2, y + 4, 3, 1, C("K")); rect(x + 9, y + 4, 3, 1, C("K")) }
  else if (pose == "play" || pose == "type") { rect(x + 5, y + 2, 1, 2, C("K")); rect(x + 11, y + 2, 1, 2, C("K")) }
  else if (f % 12 == 7) { rect(x + 3, y + 3, 1, 1, C("K")); rect(x + 10, y + 3, 1, 1, C("K")) }
  else { rect(x + 3, y + 2, 1, 2, C("K")); rect(x + 10, y + 2, 1, 2, C("K")) }
  if (pose == "carry") { rect(x - 1, y - 4, 1, 8, C("O")); rect(x + 14, y - 4, 1, 8, C("O")) }
  else if (pose == "type") { rect(x - 2, y + 4, 2, 2, C("O")); rect(x + 14, y + 4 + (f % 2), 5, 1, C("O")) }
  else if (pose == "play") { rect(x + 14, y + 5, 3, 1, C("O")); rect(x + 17, y + 4 + (f % 2), 5, 3, C("W")); px(x + 18, y + 5 + (f % 2), C("K")); px(x + 20, y + 5 + (f % 2), C("K")) }
  else if (pose != "sleep") { rect(x - 2, y + 4, 2, 2, C("O")); rect(x + 14, y + 4, 2, 2, C("O")) }
  if (pose == "sleep") return
  lift = (pose == "carry") ? f % 2 : 0
  rect(x + 1, y + 9, 1, 2 - lift, C("Od")); rect(x + 4, y + 9, 1, 2 - (1 - lift) * (pose == "carry"), C("Od"))
  rect(x + 9, y + 9, 1, 2 - lift, C("Od")); rect(x + 12, y + 9, 1, 2 - (1 - lift) * (pose == "carry"), C("Od"))
}
function brick(x, y, w) { rect(x, y, w, 3, C("R")); rect(x, y + 2, w, 1, C("Rd")); px(x + int(w / 2), y, C("Rd")); px(x + int(w / 2), y + 1, C("Rd")) }
BEGIN {
  W = 72; H = 90; OX = 12; OY = 26
  split("O 217 119 87|Od 176 88 60|Ol 236 150 116|K 24 22 28|W 244 244 240|R 186 74 52|Rd 140 52 38|" \
        "wall 244 236 222|floor 196 160 124|wood 128 88 58|woodd 98 66 42|dark 46 50 60|screen 18 22 32|" \
        "g1 120 220 140|g2 120 170 250|g3 240 140 190|g4 250 210 110|leaf 90 160 90|pot 190 110 70|" \
        "sky 160 208 240|cloud 250 252 255|ground 168 132 96|pebble 136 104 74|grass 110 170 90|" \
        "night 32 36 64|nightfl 54 48 78|moon 250 236 170|star 220 220 255|bed 112 84 150|blanket 92 124 206|blanketd 70 98 172|" \
        "tv 30 30 36|bag 84 68 140|bagd 64 52 110|drop 120 190 255|zz 200 210 255|game1 30 30 90|game2 250 220 80|game3 240 90 110", P, "|")
  for (i in P) { split(P[i], a, " "); col[a[1]] = a[2] " " a[3] " " a[4] }

  if (scene == "typing") {
    full(0, 0, W, H, C("wall")); full(0, 38 + OY, W, H, C("floor")); full(0, 38 + OY, W, 1, C("woodd"))
    rect(4, 6, 12, 9, C("sky")); rect(4, 6, 12, 1, C("wood")); rect(4, 14, 12, 1, C("wood")); rect(9, 6, 1, 9, C("wood"))  # window
    rect(2, 31, 5, 7, C("pot")); rect(1, 26, 3, 5, C("leaf")); rect(5, 24, 3, 7, C("leaf")); rect(3, 22, 2, 9, C("leaf")) # plant
    rect(26, 30, 21, 2, C("wood")); rect(28, 32, 2, 6, C("woodd")); rect(43, 32, 2, 6, C("woodd"))                        # desk
    rect(28, 15, 15, 12, C("dark")); rect(29, 16, 13, 10, C("screen")); rect(34, 27, 3, 3, C("dark"))                     # monitor
    split("8 5 10 6 9", len, " "); split("g1 g2 g3 g1 g4", lc, " "); split("0 1 2 1 0", ind, " ")
    total = (f % 16) * 3
    for (i = 1; i <= 5; i++) { n = total - (i - 1) * 7; if (n > len[i]) n = len[i]; if (n > 0) rect(30 + ind[i], 15 + 2 * i, n, 1, C(lc[i])) }
    if (f % 4 < 2) px(30 + ind[5] + (total - 28 > 0 ? (total - 28 > 9 ? 9 : total - 28) : 0), 25, C("W"))                 # cursor
    rect(28, 29, 11, 1, C("K")); rect(43, 27, 3, 3, C("W")); px(46, 28, C("W"))                                          # keyboard, mug
    if (f % 4 < 2) { px(44, 25, C("W")); px(45, 24, C("W")) } else { px(45, 25, C("W")); px(44, 24, C("W")) }            # steam
    buddy(11, 27, "type", f)
    if (f % 8 >= 2) px(10, 26 + int((f % 8) / 2), C("drop"))
  }
  else if (scene == "bricks") {
    full(0, 0, W, H, C("sky")); rect(-8, 16, 6, 2, C("cloud")); rect(48, 2, 8, 2, C("cloud")); rect(6, 6, 8, 2, C("cloud")); rect(8, 5, 4, 1, C("cloud")); rect(32, 10, 9, 2, C("cloud")); rect(34, 9, 4, 1, C("cloud"))
    full(0, 38 + OY, W, H, C("ground")); full(0, 38 + OY, W, 1, C("grass"))
    for (k = 0; k < 18; k++) { x = (k * 13 + 5 - f * 2) % W; if (x < 0) x += W; full(x, 40 + OY + (k * 5) % 13, 2, 1, C("pebble")) }
    bob = (f % 2 == 0) ? 0 : -1
    buddy(17, 27 + bob, "carry", f)
    brick(16, 20 + bob, 16); brick(18, 17 + bob, 12); brick(21, 14 + bob, 6)
    if (f % 6 >= 2) px(15, 25 + int((f % 6) / 2) + bob, C("drop"))
  }
  else if (scene == "sleep") {
    full(0, 0, W, H, C("night")); full(0, 40 + OY, W, H, C("nightfl"))
    rect(30, 5, 14, 11, C("dark")); rect(31, 6, 12, 9, C("game1")); rect(38, 7, 3, 3, C("moon")); px(37, 8, C("moon")); px(33, 8, C("star")); px(35, 12, C("star")); px(41, 12, C("star"))
    rect(4, 34, 40, 4, C("bed")); rect(4, 38, 2, 3, C("woodd")); rect(42, 38, 2, 3, C("woodd")); rect(3, 28, 2, 10, C("woodd"))
    rect(6, 29, 9, 5, C("W"))
    breathe = (int(f / 6) % 2)
    buddy(8, 23 + breathe, "sleep", f)
    rect(14, 30 - breathe, 30, 4 + breathe, C("blanket")); rect(14, 30 - breathe, 30, 1, C("blanketd"))
    for (i = 0; i < 3; i++) { t = (f + i * 8) % 24; zee(22 + i * 4 + int(t / 6), 20 - int(t / 2), C(t < 18 ? "zz" : "night")) }
  }
  else if (scene == "ps5") {
    full(0, 0, W, H, C("night")); full(0, 40 + OY, W, H, C("nightfl"))
    rect(27, 33, 20, 7, C("woodd"))                                                         # TV stand
    rect(28, 14, 19, 13, C("tv")); rect(29, 15, 17, 11, C("game1")); rect(36, 27, 4, 6, C("tv"))
    rect(29, 23, 17, 3, C("leaf"))                                                          # game: ground
    px(30 + (f * 2) % 15, 21 - (f % 4 == 1 || f % 4 == 2), C("game2")); px(31 + (f * 2) % 15, 21 - (f % 4 == 1 || f % 4 == 2), C("game2")); px(30 + (f * 2) % 15, 22, C("game2")); px(31 + (f * 2) % 15, 22, C("game2"))
    px(44 - (f % 15), 22, C("game3")); px(44 - (f % 15), 21, C("game3"))
    if (f % 8 == 0) rect(29, 15, 17, 11, C("W"))                                            # flash
    rect(24, 26, 2, 7, C("W")); px(24, 29, C("K")); px(25, 29, C("K"))                      # console
    rect(2, 33, 22, 7, C("bag")); rect(2, 39, 22, 1, C("bagd")); rect(4, 31, 6, 2, C("bag"))  # beanbag
    buddy(4, 24 + (f % 4 == 3), "play", f)
    if (f % 8 == 0) { px(30, 12, C("g4")); px(45, 12, C("g4")); px(28, 13, C("g4")) }
  }
  print "P3"; print W, H; print 255
  for (y = 0; y < H; y++) { line = ""; for (x = 0; x < W; x++) line = line ((x, y) in g ? g[x, y] : "0 0 0") " "; print line }
}
