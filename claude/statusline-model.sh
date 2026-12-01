#!/bin/sh
# Claude Code status line: model, then Claude plan usage with reset countdowns.
#   ◆ Opus 5.5  ·  5h ▰▰▰▰▱ 74% ↻1h12m  ·  Week ▰▱▱▱▱ 16% ↻6d
# Model: from the JSON Claude Code passes on stdin.
# Usage: from Herdr's cache (~/.config/herdr-app/shared.json "claude.usage"),
# which the jayson-workspace-status mod refreshes every 5 minutes.
name=$(jq -r '.model.display_name // .model.id // empty' 2>/dev/null)
cache="$HOME/.config/herdr-app/shared.json"
usage=""
[ -f "$cache" ] && usage=$(jq -r -f "$HOME/.claude/statusline-usage.jq" "$cache" 2>/dev/null)
line=""
[ -n "$name" ] && line=$(printf '\033[38;2;217;119;87m◆ %s\033[0m' "$name")
if [ -n "$usage" ]; then
  [ -n "$line" ] && line="$line   \033[38;5;244m│\033[0m   "
  line="$line$usage"
fi
[ -n "$line" ] && printf "%b\n" "$line"
