# Draws the Agent buddy's Pixel style: 2D pixel-game sprites, one PPM per frame.
# The canvas is 108x78 (4x up = 432x312) and is cut off at the feet: the bottom row is where the
# buddy's chair or bed stands, right on the mod's caption. Every object is its own layer
# with a dark sprite outline and 3-tone shading; everything else is magenta (#ff00ff), which
# make.sh turns transparent so Herdr's sidebar colour shows through.
# Usage: ruby pixel.rb typing|sleep <outdir>   (make.sh runs it)
W, H = 108, 78
C = {
  out: "2b1b2e", o1: "ffb27a", o2: "f2783c", o3: "c2502a",
  w1: "d39a62", w2: "a86d3e", w3: "74472a",
  m1: "f1e6cc", m2: "d4c3a0", m3: "a39272",
  s0: "16222e", cg: "8be38a", cb: "7cc4ff", cp: "ff86c0", cy: "ffd86b", cx: "6e7f91",
  wh: "fff7ea", wh2: "dccfbe", b1: "9cc0ff", b2: "5d86d6", b3: "3e5ea8",
  g1: "9ad866", g2: "58a447", g3: "3a7a3a", t1: "e07a4a", t2: "ad5230",
  cof: "6b3e26", steam: "d8dce6", zz: "d6defc", pink: "ff9aa8", moon: "fff0b0", moon2: "e8cf7a"
}

class Layer
  attr_reader :g
  def initialize; @g = {}; end
  def px(x, y, c); @g[[x, y]] = c if x >= 0 && y >= 0 && x < W && y < H; end
  def rect(x, y, w, h, c); h.times { |j| w.times { |i| px(x + i, y + j, c) } }; end
  # A rectangle with round corners of radius r.
  def rrect(x, y, w, h, c, r = 2)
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

def zee(l, x, y, s) # a "Z", s pixels wide
  l.rect(x, y, s, 1, :zz); l.rect(x, y + s - 1, s, 1, :zz)
  (1...s - 1).each { |i| l.px(x + s - 1 - i, y + i, :zz) }
end

def typing(f) # 20 frames
  ls = []
  chair = Layer.new
  chair.rect(8, 34, 4, 29, :w2); chair.rect(8, 40, 6, 2, :w2)
  chair.rect(8, 62, 28, 3, :w1); chair.rect(10, 65, 3, 13, :w2); chair.rect(31, 65, 3, 13, :w2)
  ls << chair.shade(:w1, :w3).outline

  desk = Layer.new
  desk.rect(40, 55, 66, 4, :w1); desk.rect(44, 59, 4, 19, :w2); desk.rect(99, 59, 4, 19, :w2); desk.rect(82, 59, 17, 6, :w2)
  ls << desk.shade(:w1, :w3).outline
  desk.px(90, 61, :cy); desk.px(91, 61, :cy) # drawer handle

  mon = Layer.new
  mon.rrect(50, 24, 33, 27, :m2, 3); mon.rect(60, 51, 13, 4, :m2)
  mon.shade(:m1, :m3)
  mon.rrect(53, 27, 26, 20, :out, 2); mon.rrect(54, 28, 24, 18, :s0, 2)
  mon.px(79, 48, f % 10 < 8 ? :cg : :m2)
  ls << mon.outline
  # Code being typed: 5 lines, one every 4 frames.
  code = [[[0, 3, :cb], [4, 7, :cx]], [[2, 4, :cp], [7, 9, :cg]], [[2, 3, :cy], [6, 5, :cx], [12, 4, :cb]],
          [[4, 6, :cg], [11, 6, :cp]], [[0, 2, :cb], [3, 9, :cx]]]
  k = f / 4; done = (f % 4 + 1) * 4
  code.each_with_index do |segs, i|
    next if i > k
    lim = i < k ? 99 : done
    segs.each { |(x0, n, c)| n.times { |j| mon.px(56 + x0 + j, 30 + i * 3, c) if x0 + j < lim } }
    if i == k && f % 2 == 0
      last = segs.map { |(x0, n, _)| [x0 + n, lim].min }.max
      mon.rect(56 + last, 29 + i * 3, 1, 2, :wh)
    end
  end
  if f % 4 == 3 # a sparkle when a line is done
    sp = Layer.new; sp.px(86, 22, :cy); sp.px(85, 23, :cy); sp.px(87, 23, :cy); sp.px(86, 24, :cy); sp.px(86, 23, :wh); ls << sp
  end

  kb = Layer.new
  kb.rect(43, 53, 18, 2, :m2); kb.shade(:m1, :m3)
  (0..8).each { |i| kb.px(44 + i * 2, 53, :m3) }
  kb.px(44 + ((f * 7) % 9) * 2, 53, :cy)
  ls << kb.outline

  mug = Layer.new
  mug.rect(86, 47, 6, 8, :wh); mug.shade(:wh, :wh2); mug.rect(87, 47, 4, 1, :cof)
  mug.rect(92, 49, 2, 1, :wh2); mug.rect(93, 49, 1, 4, :wh2); mug.rect(92, 52, 2, 1, :wh2)
  mug.rect(88, 50, 2, 2, :t1)
  ls << mug.outline
  st = Layer.new; s = (f / 3) % 2
  [[87, 44], [88, 43], [87, 42], [88, 41]].each_with_index { |(x, y), i| st.px(x + (i + s) % 2, y - (f % 3 == 0 ? 0 : 1), :steam) }
  ls << st

  pot = Layer.new; pot.rect(95, 47, 8, 8, :t1); pot.rect(94, 47, 10, 2, :t1); ls << pot.shade(:t1, :t2).outline
  leaf = Layer.new; sw = (f / 5) % 2
  leaf.rrect(93 + sw, 39, 5, 8, :g2, 2); leaf.rrect(99, 37 - sw, 5, 10, :g2, 2); leaf.rrect(96, 42, 4, 5, :g2, 1)
  ls << leaf.shade(:g1, :g3).outline

  body = Layer.new
  body.rrect(17, 37, 26, 25, :o2, 5); body.shade(:o1, :o3)
  body.px(21, 40, :wh); body.px(22, 40, :o1); body.px(21, 41, :o1)
  if f % 20 == 13
    body.rect(32, 47, 2, 1, :out); body.rect(38, 47, 2, 1, :out)
  else
    body.rect(32, 45, 2, 3, :out); body.rect(38, 45, 2, 3, :out); body.px(32, 45, :wh); body.px(38, 45, :wh)
  end
  body.rect(30, 49, 2, 1, :pink); body.rect(40, 49, 2, 1, :pink); body.px(36, 50, :out)
  ls << body.outline
  legs = Layer.new; lg = (f / 4) % 2
  legs.rect(33, 61, 3, 6 + lg, :o3); legs.rect(37, 61, 3, 7 - lg, :o3); ls << legs.outline

  # Two chubby paws taking turns on the keys: the far one behind, the near one in front.
  far = Layer.new; d = f % 2
  far.rect(41, 50, 11, 3, :o3); far.rrect(50, 49 + d, 5, 4, :o2, 1)
  ls << far.shade(:o2, :o3).outline
  near = Layer.new
  near.rrect(38, 51, 8, 4, :o2, 1); near.rrect(44, 50 + (1 - d), 5, 4, :o2, 1)
  ls << near.shade(:o1, :o3).outline
  ls
end

def sleep(f) # 24 frames
  ls = []; b = (f / 6) % 2
  sky = Layer.new
  sky.rrect(84, 4, 10, 10, :moon, 4); 10.times { |j| 10.times { |i| sky.g.delete([87 + i, 2 + j]) if (i - 4)**2 + (j - 4)**2 <= 18 } }
  sky.outline
  [[70, 8, 0], [100, 18, 8], [62, 20, 16]].each do |(x, y, o)|
    t = (f + o) % 24
    next if t >= 16
    sky.px(x, y, :cy); if t % 8 < 4 then sky.px(x - 1, y, :moon2); sky.px(x + 1, y, :moon2); sky.px(x, y - 1, :moon2); sky.px(x, y + 1, :moon2) end
  end
  ls << sky

  bed = Layer.new
  bed.rrect(4, 34, 9, 44, :w2, 3); bed.rrect(95, 48, 8, 30, :w2, 3)
  bed.rect(12, 63, 84, 6, :w1); bed.rect(16, 69, 3, 9, :w2); bed.rect(90, 69, 3, 9, :w2)
  ls << bed.shade(:w1, :w3).outline
  mat = Layer.new; mat.rect(12, 57, 83, 6, :wh); ls << mat.shade(:wh, :wh2).outline

  pil = Layer.new; pil.rrect(13, 48, 22, 10, :wh, 3); ls << pil.shade(:wh, :wh2).outline

  body = Layer.new; y = 37 - b
  body.rrect(17, y, 26, 22, :o2, 5); body.shade(:o1, :o3)
  [25, 34].each { |x| body.px(x, y + 10, :out); body.px(x + 1, y + 11, :out); body.px(x + 2, y + 11, :out); body.px(x + 3, y + 10, :out) }
  body.rect(23, y + 13, 2, 1, :pink); body.rect(37, y + 13, 2, 1, :pink)
  ls << body.outline

  cap = Layer.new
  cap.rect(18, y - 2, 24, 3, :wh)
  6.times { |r| cap.rect(19 + r, y - 3 - r, 20 - r * 3, 1, :b2) }
  cap.rect(24, y - 9, 4, 1, :b2); cap.rect(21, y - 9, 3, 2, :b2)
  cap.shade(:b1, :b3); cap.rect(18, y - 2, 24, 3, :wh); cap.rect(18, y, 24, 1, :wh2)
  cap.rrect(15, y - 11, 5, 5, :wh, 2)
  ls << cap.outline

  bl = Layer.new; top = 51 - b
  bl.rrect(28, top, 69, 14 + b, :b2, 2)
  bl.shade(:b1, :b3)
  bl.g.keys.each { |(x, yy)| bl.g[[x, yy]] = :b1 if bl.g[[x, yy]] == :b2 && ((x - 28) / 6 + (yy - top) / 4).even? && yy > top + 2 }
  bl.rect(28, top, 69, 3, :wh); bl.rect(28, top + 2, 69, 1, :wh2)
  ls << bl.outline
  hand = Layer.new; hand.rrect(40, top - 2, 6, 4, :o2, 1); ls << hand.shade(:o1, :o3).outline

  zl = Layer.new
  3.times do |i|
    t = (f + i * 8) % 24
    next if t >= 20
    s = t < 7 ? 4 : 5
    zee(zl, 47 + t / 2, 34 - t, s)
  end
  ls << zl.outline
  ls
end

scene, dir = ARGV
n = scene == "typing" ? 20 : 24
n.times do |f|
  g = {}
  send(scene, f).each { |l| g.merge!(l.g) }
  File.open(format("%s/%s-%03d.ppm", dir, scene, f), "w") do |io|
    io.puts "P3", "#{W} #{H}", "255"
    H.times do |yy|
      io.puts(W.times.map { |x| (c = g[[x, yy]]) ? C[c].scan(/../).map { |h| h.to_i(16) }.join(" ") : "255 0 255" }.join(" "))
    end
  end
end
