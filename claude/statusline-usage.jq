# Claude plan usage for the status line, from Herdr's shared.json "claude.usage".
def esc(c): "\u001b[" + c + "m";
def color(p): if p >= 80 then "38;2;248;81;73" elif p >= 50 then "38;2;227;179;65" else "38;2;63;185;80" end;
def bar(p): [range(0; 5)] | map(if . < ((p / 20) | round) then "▰" else "▱" end) | join("");
def left(iso):
  ((iso | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) - now) as $s
  | if $s <= 0 then "now"
    elif $s < 3600 then "\(($s / 60) | floor)m"
    elif $s < 86400 then "\(($s / 3600) | floor)h\((($s % 3600) / 60) | floor)m"
    else "\(($s / 86400) | floor)d\((($s % 86400) / 3600) | floor)h" end;
def meter(name; w):
  if w == null then empty else
    (w.utilization | round) as $p
    | esc("2") + name + esc("0") + " " + esc(color($p)) + bar($p) + " \($p)%" + esc("0")
      + esc("2") + " ↻" + left(w.resets_at) + esc("0")
  end;
."claude.usage" as $c
| if $c.usage == null then empty else
    ([meter("5h"; $c.usage.five_hour), meter("Week"; $c.usage.seven_day), meter("Opus"; $c.usage.seven_day_opus)] | join("  ·  "))
    + (if (now * 1000 - $c.at) > 900000 then esc("2") + " (old)" + esc("0") else "" end)
  end
