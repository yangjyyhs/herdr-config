# Claude plan usage for the status line, from Herdr's shared.json "claude.usage".
#   5h ━━━━━━──  74%  3h06m   │   7d ━───────  16%  6d7h
def esc(c): "\u001b[" + c + "m";
def dim(s): esc("38;5;244") + s + esc("0");
def tone(p): if p >= 80 then "38;2;248;113;113" elif p >= 50 then "38;2;234;179;8" else "38;2;74;222;128" end;
def bar(p): ((p / 12.5) | round) as $n
  | esc(tone(p)) + ([range(0; $n)] | map("━") | join("")) + esc("0")
  + esc("38;5;238") + ([range($n; 8)] | map("─") | join("")) + esc("0");
def pad2: tostring | if length < 2 then "0" + . else . end;
def left(iso):
  ((iso | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) - now) as $s
  | if $s <= 0 then "now"
    elif $s < 3600 then "\(($s / 60) | floor)m"
    elif $s < 86400 then "\(($s / 3600) | floor)h\((($s % 3600) / 60) | floor | pad2)m"
    else "\(($s / 86400) | floor)d\((($s % 86400) / 3600) | floor)h" end;
def meter(name; w):
  if w == null then empty else
    (w.utilization | round) as $p
    | dim(name) + " " + bar($p) + " " + esc("1;" + tone($p)) + ("\($p)%" | if length < 4 then " " * (4 - length) + . else . end) + esc("0")
      + "  " + dim(left(w.resets_at))
  end;
."claude.usage" as $c
| if $c.usage == null then empty else
    ([meter("5h"; $c.usage.five_hour), meter("7d"; $c.usage.seven_day), meter("Opus"; $c.usage.seven_day_opus)] | join("   " + dim("│") + "   "))
    + (if (now * 1000 - $c.at) > 900000 then "  " + dim("· stale") else "" end)
  end
