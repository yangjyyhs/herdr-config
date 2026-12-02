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
