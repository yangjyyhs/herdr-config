#!/bin/sh
# Claude Code status line:
#   ◆ Opus 5.5   5h ◕ 78% · 2h   Week ◔ 17% · 6d
# Model: from the JSON Claude Code passes on stdin.
# Usage: from Herdr's cache (~/.config/herdr-app/shared.json "claude.usage"),
# which the jayson-workspace-status mod refreshes every 5 minutes.
in=$(cat)
name=$(printf "%s" "$in" | jq -r ".model.display_name // .model.id // empty" 2>/dev/null)
# The session id, hidden (SGR 8 + near-background colour): Herdr reads it off the screen
# to know which conversation runs in which terminal, even after a resume.
sid=$(printf "%s" "$in" | jq -r ".session_id // empty" 2>/dev/null | tr -cd "0-9a-f-")
cache="$HOME/.config/herdr-app/shared.json"
usage=""
[ -f "$cache" ] && usage=$(jq -r -f "$HOME/.claude/statusline-usage.jq" "$cache" 2>/dev/null)
line=""
[ -n "$name" ] && line=$(printf '\033[38;2;217;119;87m◆\033[0m \033[38;5;250m%s\033[0m' "$name")
if [ -n "$usage" ]; then
  [ -n "$line" ] && line="$line   "
  line="$line$usage"
fi
# Context (this conversation), right after Week: "Context ◑ 66% · 664k/1M".
ctx=$(printf "%s" "$in" | jq -r '.context_window as $c | if ($c.used_percentage // null) == null then empty else
  ($c.used_percentage | round) as $p
  | (if $p >= 80 then "38;2;248;113;113" elif $p >= 50 then "38;2;234;179;8" else "38;2;74;222;128" end) as $t
  | (if $p >= 88 then "●" elif $p >= 63 then "◕" elif $p >= 38 then "◑" elif $p >= 13 then "◔" else "○" end) as $pie
  | (((($c.current_usage // {}) | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)) / 1000 | round | tostring) + "k") as $used
  | (($c.context_window_size // 0) as $s | if $s >= 1000000 then "\($s / 1000000 | floor)M" else "\($s / 1000 | round)k" end) as $size
  | "\u001b[38;5;243mContext\u001b[0m \u001b[\($t)m\($pie) \($p)%\u001b[0m\u001b[38;5;243m · \($used)/\($size)\u001b[0m" end' 2>/dev/null)
[ -n "$ctx" ] && line="$line   $ctx"
[ -n "$sid" ] && line="$line\033[8;38;5;234m  sid:$sid\033[0m"
[ -n "$line" ] && printf "%b\n" "$line"

# For Herdr's status bar: this session's context use, one small file per session.
if [ -n "$sid" ]; then
  d="$HOME/.local/state/claude-context"; mkdir -p "$d"
  printf "%s" "$in" | jq -c '{pct: .context_window.used_percentage,
      used: ((.context_window.current_usage // {}) | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)),
      size: .context_window.context_window_size, model: .model.display_name, at: now}' > "$d/$sid.json.tmp" 2>/dev/null \
    && mv "$d/$sid.json.tmp" "$d/$sid.json"
fi
