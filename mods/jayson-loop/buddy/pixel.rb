# Draws the Agent buddy's Pixel style: 2D pixel-game sprites, one PPM per frame.
# The canvas is 108x78 (4x up = 432x312) and is cut off at the feet: the bottom row is where the
# buddy's chair or bed stands, right on the mod's caption. Every object is its own layer
# with a dark sprite outline and 3-tone shading; everything else is magenta (#ff00ff), which
# make.sh turns transparent so Herdr's sidebar colour shows through.
# Usage: ruby pixel.rb typing|typing-energetic|typing-tired|typing-dying|rest|rest-tired|rest-dying|sleep <outdir>   (make.sh runs it)
W, H = 108, 78
C = {
  out: "2b1b2e", o1: "ffb27a", o2: "f2783c", o3: "c2502a",
  w1: "d39a62", w2: "a86d3e", w3: "74472a",
  m1: "f1e6cc", m2: "d4c3a0", m3: "a39272",
  s0: "16222e", cg: "8be38a", cb: "7cc4ff", cp: "ff86c0", cy: "ffd86b", cx: "6e7f91",
  wh: "fff7ea", wh2: "dccfbe", b1: "9cc0ff", b2: "5d86d6", b3: "3e5ea8",
  g1: "9ad866", g2: "58a447", g3: "3a7a3a", t1: "e07a4a", t2: "ad5230",
  cof: "6b3e26", steam: "d8dce6", zz: "d6defc", pink: "ff9aa8", moon: "fff0b0", moon2: "e8cf7a",
  k1: "d6c8b4", k2: "b9a990", k3: "8e7f6a", s1: "eeb08e", s2: "d98e68", s3: "ad6a4e", blush: "e7a3a0",
  r1: "e3c9bf", r2: "cfaca3", r3: "a3827c", bub: "c9d8e6", zzs: "9c98b4"
}

class Layer
  attr_reader :g
  def initialize; @g = {}; end
  def px(x, y, c); @g[[x, y]] = c if x >= 0 && y >= 0 && x < W && y < H; end
  def rect(x, y, w, h, c); h.times { |j| w.times { |i| px(x + i, y + j, c) } }; end
  # A rectangle with round corners of radius r.
  def rrect(x, y, w, h, c, r = 2)
    r = [r, (w - 1) / 2, (h - 1) / 2].min
    h.times do |j|
      w.times do |i|
        cx = i.clamp(r, w - 1 - r); cy = j.clamp(r, h - 1 - r)
        next if (i - cx)**2 + (j - cy)**2 > r * r + r * 0.6
        px(x + i, y + j, c)
      end
    end
  end
  # 3-tone shading: a light top/left edge, a dark bottom (2 rows) and right edge.
  def shade(hi, lo)
    k = @g.keys; on = ->(x, y) { @g.key?([x, y]) }
    k.each do |(x, y)|
      @g[[x, y]] = if !on.(x, y - 1) then hi
                   elsif !on.(x, y + 1) || !on.(x, y + 2) || !on.(x + 1, y) then lo
                   elsif !on.(x - 1, y) then hi
                   else @g[[x, y]] end
    end
    self
  end
  # The sprite outline: every empty pixel next to this layer.
  def outline
    add = []
    @g.each_key { |(x, y)| [[1, 0], [-1, 0], [0, 1], [0, -1]].each { |dx, dy| add << [x + dx, y + dy] unless @g.key?([x + dx, y + dy]) } }
    add.each { |(x, y)| px(x, y, :out) }
    self
  end
end

def zee(l, x, y, s, c = :zzs) # a "Z", s pixels wide
  l.rect(x, y, s, 1, c); l.rect(x, y + s - 1, s, 1, c)
  (1...s - 1).each { |i| l.px(x + s - 1 - i, y + i, c) }
end

# The work scene's furniture, shared by every typing mood and the coffee break.
def chair_layer
  chair = Layer.new
  chair.rect(8, 34, 4, 29, :w2)
  chair.rect(8, 62, 28, 3, :w1); chair.rect(10, 65, 3, 13, :w2); chair.rect(31, 65, 3, 13, :w2)
  chair.shade(:w1, :w3).outline
end

def desk_layer # a small desk: just the computer and a coffee
  desk = Layer.new
  desk.rect(40, 55, 46, 4, :w1); desk.rect(44, 59, 3, 19, :w2); desk.rect(80, 59, 3, 19, :w2)
  desk.shade(:w1, :w3).outline
end

# A small retro computer; `screen` draws on it (code, a moon), `led` its power light.
def monitor_layer(led)
  mon = Layer.new
  mon.rrect(53, 34, 22, 18, :m2, 2); mon.rect(60, 52, 8, 3, :m2)
  mon.shade(:m1, :m3)
  mon.rrect(55, 36, 18, 13, :out, 1); mon.rrect(56, 37, 16, 11, :s0, 1)
  mon.px(72, 50, led ? :cg : :m2)
  yield mon if block_given?
  mon.outline
end

# Code being typed: 4 lines; `t` (0...20) is how far along, `cursor` blinks at the end.
def code_on(mon, t, cursor)
  code = [[[0, 3, :cb], [4, 7, :cx]], [[2, 3, :cp], [6, 6, :cg]], [[2, 2, :cy], [5, 4, :cx], [10, 3, :cb]], [[0, 2, :cb], [3, 8, :cx]]]
  k = t / 5; done = (t % 5 + 1) * 3
  code.each_with_index do |segs, i|
    next if i > k
    lim = i < k ? 99 : done
    segs.each { |(x0, n, c)| n.times { |j| mon.px(58 + x0 + j, 39 + i * 2, c) if x0 + j < lim } }
    if i == k && cursor
      last = segs.map { |(x0, n, _)| [x0 + n, lim].min }.max
      mon.px(58 + last, 39 + i * 2, :wh)
    end
  end
end

def keyboard_layer(key) # key: the lit key (0..6), or nil
  kb = Layer.new
  kb.rect(43, 53, 14, 2, :m2); kb.shade(:m1, :m3)
  (0..6).each { |i| kb.px(44 + i * 2, 53, :m3) }
  kb.px(44 + key * 2, 53, :cy) if key
  kb.outline
end

def mug_layer(x, y)
  mug = Layer.new
  mug.rect(x, y, 5, 7, :wh); mug.shade(:wh, :wh2); mug.rect(x + 1, y, 3, 1, :cof)
  mug.rect(x + 5, y + 2, 1, 1, :wh2); mug.rect(x + 6, y + 2, 1, 3, :wh2); mug.rect(x + 5, y + 4, 1, 1, :wh2)
  mug.rect(x + 1, y + 3, 2, 2, :t1)
  mug.outline
end

def steam_layer(x, y, f)
  st = Layer.new; s = (f / 3) % 2
  [[0, 3], [1, 2], [0, 1], [1, 0]].each_with_index { |(dx, dy), i| st.px(x + (dx + i + s) % 2, y + dy - (f % 3 == 0 ? 0 : 1), :steam) }
  st
end

def sparkle(l, x, y, big)
  l.px(x, y, :wh)
  (big ? [1, 2] : [1]).each { |d| [[d, 0], [-d, 0], [0, d], [0, -d]].each { |dx, dy| l.px(x + dx, y + dy, :cy) } }
end

# The buddy at its computer. mood: :normal (the 25–50 % stage of the 5-hour limit), :energetic
# (0–25 %), :tired (50–75 %) or :dying (75–100 %). 20 frames.
def typing(f, mood = :normal)
  ls = [chair_layer, desk_layer]
  # How fast it works: code on the screen, the key lit, which paw is down.
  t, key, d = case mood
              when :energetic then [(f * 2) % 20, (f * 3) % 7, f % 2]
              when :tired then [f / 2, ((f / 3) * 5) % 7, (f / 3) % 2]
              when :dying then [7, f % 10 == 0 ? 3 : nil, 0]
              else [f, (f * 5) % 7, f % 2]
              end
  ls << monitor_layer(f % 10 < 8) { |m| code_on(m, t, f % 2 == 0) }
  if mood != :tired && mood != :dying && t % 5 == 4 # a sparkle when a line is done
    sp = Layer.new; sparkle(sp, 77, 32, false); ls << sp
  end
  ls << keyboard_layer(key)
  ls << mug_layer(77, 48) << steam_layer(78, 42, f)

  if mood == :dying
    # Slumped over the desk, pale, x x eyes, one limp arm on the keys; its little soul
    # floats out above it and bobs back.
    body = Layer.new
    body.rrect(18, 45, 30, 17, :s2, 5); body.shade(:s1, :s3)
    body.px(22, 48, :wh)
    # "x x" eyes, and a wobbly mouth.
    [32, 39].each { |ex| [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]].each { |(sx, sy)| body.px(ex + sx, 50 + sy, :out) } }
    w = (f / 3) % 2; [35, 36, 37, 38].each_with_index { |x, i| body.px(x, 55 + (i + w) % 2, :out) }
    ls << body.outline
    legs = Layer.new; legs.rect(31, 61, 3, 6, :s3); legs.rect(36, 61, 3, 6, :s3); ls << legs.outline
    arm = Layer.new; arm.rrect(42, 52 + (f % 10 == 0 ? 1 : 0), 11, 4, :s2, 1); ls << arm.shade(:s1, :s3).outline
    bob = [0, 1, 2, 3, 2, 1][(f / 3) % 6]; sway = [0, 1, 1, 0, -1, -1][(f / 3) % 6]
    soul = Layer.new; gx = 38 + sway; gy = 33 - bob
    soul.rrect(gx, gy, 5, 5, :wh, 2); soul.px(gx + 1, gy + 5, :wh); soul.px(gx + 2, gy + 6, :wh); soul.px(gx + 2, gy + 5, :wh)
    soul.px(gx + 1, gy + 2, :zzs); soul.px(gx + 3, gy + 2, :zzs)
    ls << soul.outline
    return ls
  end

  # energetic bounces in its seat; tired slouches 2 px lower.
  oy = mood == :energetic ? -((f / 2) % 2) : mood == :tired ? 2 : 0
  body = Layer.new
  body.rrect(17, 37 + oy, 26, 25 - [oy, 0].max, :o2, 5); body.shade(:o1, :o3)
  body.px(21, 40 + oy, :wh); body.px(22, 40 + oy, :o1); body.px(21, 41 + oy, :o1)
  case mood
  when :energetic # sparkly eyes, a big open smile, rosy cheeks
    [32, 38].each { |x| body.rect(x, 45 + oy, 2, 3, :out); body.px(x, 45 + oy, :wh); body.px(x + 1, 47 + oy, :wh) }
    body.rect(30, 49 + oy, 2, 1, :pink); body.rect(40, 49 + oy, 2, 1, :pink)
    body.rect(34, 49 + oy, 3, 2, :out); body.px(35, 50 + oy, :pink)
  when :tired # heavy half-shut eyes with dark rings, a flat mouth
    [32, 38].each { |x| body.rect(x, 46 + oy, 2, 1, :o3); body.rect(x, 47 + oy, 2, 1, :out); body.rect(x, 49 + oy, 2, 1, :o3) }
    body.rect(35, 51 + oy, 3, 1, :out)
  else
    if f % 20 == 13
      body.rect(32, 47, 2, 1, :out); body.rect(38, 47, 2, 1, :out)
    else
      body.rect(32, 45, 2, 3, :out); body.rect(38, 45, 2, 3, :out); body.px(32, 45, :wh); body.px(38, 45, :wh)
    end
    body.rect(30, 49, 2, 1, :pink); body.rect(40, 49, 2, 1, :pink); body.px(36, 50, :out)
  end
  ls << body.outline
  legs = Layer.new; lg = (f / 4) % 2
  legs.rect(33, 61, 3, 6 + lg, :o3); legs.rect(37, 61, 3, 7 - lg, :o3); ls << legs.outline

  # Two chubby paws taking turns on the keys: the far one behind, the near one in front.
  far = Layer.new
  far.rect(41, 50, 11, 3, :o3); far.rrect(50, 49 + d, 5, 4, :o2, 1)
  ls << far.shade(:o2, :o3).outline
  near = Layer.new
  near.rrect(38, 51, 8, 4, :o2, 1); near.rrect(44, 50 + (1 - d), 5, 4, :o2, 1)
  ls << near.shade(:o1, :o3).outline

  fx = Layer.new
  if mood == :energetic # a twinkling star by its head, and bounce lines
    sparkle(fx, 47, 32 + oy, (f / 2) % 2 == 0)
    if f % 4 < 2 then fx.px(14, 36, :cy); fx.px(15, 35, :cy); fx.px(13, 39, :cy); fx.px(14, 38, :cy) end
    ls << fx
  elsif mood == :tired # a sweat drop sliding down, and a sigh now and then
    sy = 41 + oy + (f / 5) % 3
    fx.px(23, sy, :cb); fx.rect(22, sy + 1, 2, 2, :cb); fx.px(22, sy + 1, :wh)
    if (4..11).cover?(f)
      p = (f - 4) / 3; fx.rrect(44 + p, 47 + oy - p * 2, 4, 3, :steam, 1)
    end
    ls << fx
  end
  ls
end

# A coffee break: no agent at work, tokens left. Leaning back, a mug held up near its face, a sip
# now and then; the computer sleeps with a moon on its screen. 24 frames. The face keeps the
# 5-hour limit's mood, so coffee doesn't hide how worn out it is:
#   :normal (0–50 %) eyes shut happily · :tired (50–75 %) slouched, heavy eyes, dark rings, a sweat drop
#   :dying (75–100 %) slumped lower, pale, x x eyes, a wobbly mouth, the mug shaking, a gloomy cloud
def rest(f, mood = :normal)
  ls = [chair_layer, desk_layer]
  ls << monitor_layer(false) { |m| m.rect(63, 40, 1, 5, :moon); m.px(64, 39, :moon); m.px(64, 45, :moon); m.px(65, 39, :moon2); m.px(65, 45, :moon2) }
  ls << keyboard_layer(nil)
  b = (f / 6) % 2; sip = (14..19).cover?(f) ? 2 : 0
  oy = { normal: 0, tired: 2, dying: 4 }.fetch(mood)
  hi, mid, lo = mood == :dying ? %i[s1 s2 s3] : %i[o1 o2 o3]
  y = 37 + b + oy
  body = Layer.new
  body.rrect(15, y, 26, 62 - y, mid, 5); body.shade(hi, lo)
  body.px(19, y + 3, :wh); body.px(20, y + 3, hi); body.px(19, y + 4, hi)
  case mood
  when :tired # heavy half-shut eyes with dark rings, a flat mouth
    [29, 35].each { |x| body.rect(x, y + 9, 3, 1, lo); body.rect(x, y + 10, 3, 1, :out); body.rect(x, y + 12, 3, 1, lo) }
    body.rect(31, y + 14, 3, 1, :out) unless sip > 0
  when :dying # "x x" eyes and a wobbly mouth
    [29, 35].each { |ex| [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]].each { |(sx, sy)| body.px(ex + sx, y + 8 + sy, :out) } }
    w = (f / 3) % 2
    [31, 32, 33, 34].each_with_index { |x, i| body.px(x, y + 13 + (i + w) % 2, :out) } unless sip > 0
  else # eyes shut happily, rosy cheeks, a little smile
    [29, 35].each { |x| body.px(x, y + 9, :out); body.px(x + 1, y + 8, :out); body.px(x + 2, y + 9, :out) }
    body.rect(27, y + 11, 2, 1, :pink); body.rect(37, y + 11, 2, 1, :pink)
    unless sip > 0 then body.px(32, y + 12, :out); body.px(33, y + 13, :out); body.px(34, y + 12, :out) end
  end
  ls << body.outline
  legs = Layer.new; legs.rect(30, 61, 3, 7, lo); legs.rect(35, 61, 3, 7, lo); ls << legs.outline
  mx = mood == :dying ? [0, 1, 0, -1][f % 4] : 0
  my = 48 - sip + b + oy
  far = Layer.new; far.rrect(44 + mx, my + 2, 4, 4, mid, 1); ls << far.shade(mid, lo).outline
  ls << mug_layer(39 + mx, my) << steam_layer(40 + mx, my - 6, f)
  near = Layer.new; near.rrect(35 + mx, my + 2, 6, 4, mid, 1); ls << near.shade(hi, lo).outline

  fx = Layer.new
  if mood != :normal # a sweat drop sliding down
    sy = y + 4 + (f / 6) % 3
    fx.px(18, sy, :cb); fx.rect(17, sy + 1, 2, 2, :cb); fx.px(17, sy + 1, :wh)
  end
  if mood == :dying # a little grey cloud of gloom drizzling over its head
    cloud = Layer.new; cy = 29 + oy - (f / 8) % 2
    cloud.rrect(21, cy, 14, 4, :cx, 2); cloud.rrect(24, cy - 2, 7, 3, :cx, 1)
    ls << cloud.outline
    [23, 27, 31].each_with_index { |x, i| fx.px(x, cy + 5 + (f + i * 2) % 4, :cb) }
  end
  ls << fx
  ls
end

def sleep(f) # 24 frames: the same square orange buddy, asleep on a little cushion, tucked in
  ls = []; b = (f / 6) % 2
  cush = Layer.new
  cush.rrect(24, 66, 60, 12, :k2, 5); cush.shade(:k1, :k3)
  cush.rrect(29, 66, 50, 4, :k3, 1) # the dip it sleeps in
  ls << cush.outline

  body = Layer.new; y = 45 - b
  body.rrect(41, y, 26, 24 + b, :o2, 5); body.shade(:o1, :o3)
  body.px(45, y + 3, :wh); body.px(46, y + 3, :o1); body.px(45, y + 4, :o1)
  [47, 57].each { |x| body.px(x, y + 9, :out); body.px(x + 1, y + 10, :out); body.px(x + 2, y + 10, :out); body.px(x + 3, y + 9, :out) }
  body.rect(45, y + 12, 2, 1, :pink); body.rect(60, y + 12, 2, 1, :pink)
  body.px(53, y + 12, :out)
  ls << body.outline

  # Tucked in up to its chest: a soft blanket with a folded-over top edge.
  bl = Layer.new; tb = 60
  bl.rrect(36, tb, 36, 70 - tb, :r2, 3); bl.shade(:r1, :r3)
  bl.g.keys.each { |(x, yy)| bl.g[[x, yy]] = :r1 if bl.g[[x, yy]] == :r2 && (x - 36) % 4 == 2 }
  bl.rect(37, tb, 34, 2, :r1); bl.rect(37, tb + 2, 34, 1, :r3)
  ls << bl.outline
  paw = Layer.new; [44, 60].each { |x| paw.rrect(x, tb - 2, 5, 4, :o2, 1) }; ls << paw.shade(:o1, :o3).outline

  # A snot bubble that swells and shrinks with the breath.
  r = [2, 2, 3, 3, 3, 2][(f / 4) % 6]
  bub = Layer.new; bub.rrect(39 - r * 2, y + 11 - r, r * 2 + 1, r * 2 + 1, :bub, r)
  bub.px(40 - r * 2, y + 12 - r, :wh)
  ls << bub.outline

  zl = Layer.new
  2.times do |i|
    t = (f + i * 12) % 24
    next if t >= 18
    zee(zl, 68 + t / 3, 40 - t, t < 8 ? 4 : 5)
  end
  ls << zl
  ls
end

# Scenes: typing, typing-energetic, typing-tired, typing-dying (20 frames), rest, rest-tired, rest-dying, sleep (24).
scene, dir = ARGV
draw = { "typing" => ->(f) { typing(f) }, "typing-energetic" => ->(f) { typing(f, :energetic) },
         "typing-tired" => ->(f) { typing(f, :tired) }, "typing-dying" => ->(f) { typing(f, :dying) },
         "rest" => ->(f) { rest(f) }, "rest-tired" => ->(f) { rest(f, :tired) },
         "rest-dying" => ->(f) { rest(f, :dying) }, "sleep" => ->(f) { sleep(f) } }.fetch(scene)
n = scene.start_with?("typing") ? 20 : 24
flat = ->(fn, k) { k.times.map { |f| fn.(f).each_with_object({}) { |l, g| g.merge!(l.g) } } }
frames = flat.(draw, n)
# Centre the scene across the panel (one shift for every frame, so nothing jumps). Every desk
# scene takes the normal typing's shift, so the desk stays put when the buddy's mood changes.
ref = scene == "sleep" ? frames : flat.(->(f) { typing(f) }, 20)
xs = ref.flat_map { |g| g.keys.map(&:first) }
dx = (W - (xs.max - xs.min + 1)) / 2 - xs.min
frames.each_with_index do |g0, f|
  g = g0.each_with_object({}) { |((x, y), c), h| h[[x + dx, y]] = c }
  File.open(format("%s/%s-%03d.ppm", dir, scene, f), "w") do |io|
    io.puts "P3", "#{W} #{H}", "255"
    H.times do |yy|
      io.puts(W.times.map { |x| (c = g[[x, yy]]) ? C[c].scan(/../).map { |h| h.to_i(16) }.join(" ") : "255 0 255" }.join(" "))
    end
  end
end
