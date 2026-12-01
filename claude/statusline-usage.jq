# Claude plan usage for the status line, from Herdr's shared.json "claude.usage".
# Compact and quiet:  5h ••••• 74% · 3h   7d ••••• 16% · 6d  (5 small dots, 20% each)
# Grey by default; the percent turns amber at 80% and red at 95%.
def esc(c): "\u001b[" + c + "m";
def dim(s): esc("38;5;243") + s + esc("0");
def pct(p): (if p >= 95 then esc("38;2;248;113;113") elif p >= 80 then esc("38;2;234;179;8") else esc("38;5;250") end) + "\(p)%" + esc("0");
def tint(p): if p >= 95 then "38;2;248;113;113" elif p >= 80 then "38;2;234;179;8" else "38;5;250" end;
def bar(p): ((p / 20) | round) as $n
  | esc(tint(p)) + ([range(0; $n)] | map("•") | join("")) + esc("0")
  + esc("38;5;238") + ([range($n; 5)] | map("•") | join("")) + esc("0");
def left(iso):
  ((iso | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) - now) as $s
  | if $s <= 0 then "now"
    elif $s < 3600 then "\(($s / 60) | floor)m"
    elif $s < 86400 then "\(($s / 3600) | floor)h"
    else "\(($s / 86400) | floor)d" end;
def meter(name; w):
  if w == null then empty else
    (w.utilization | round) as $p | dim(name) + " " + bar($p) + " " + pct($p) + dim(" · " + left(w.resets_at))
  end;
."claude.usage" as $c
| if $c.usage == null then empty else
    [meter("5h"; $c.usage.five_hour), meter("7d"; $c.usage.seven_day)] | join("   ")
  end
