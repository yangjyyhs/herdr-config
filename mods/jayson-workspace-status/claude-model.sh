#!/bin/sh
# Prints the model the Claude Code session in a Herdr terminal last answered with
# (e.g. claude-opus-5-5), or nothing.
# Usage: claude-model.sh <terminal address> <cwd>
t=$(printf '%s' "$1" | tr -cd 'A-Za-z0-9_-')
cwd="$2"
f=""
# Recorded by ~/.claude/hooks/herdr-subagents.sh at SessionStart.
[ -n "$t" ] && [ -f "$HOME/.local/state/claude-subagents/$t/.transcript" ] && f=$(cat "$HOME/.local/state/claude-subagents/$t/.transcript")
if [ -z "$f" ] || [ ! -f "$f" ]; then
  # Fallback: the newest transcript of the project folder Claude Code keeps for this cwd.
  dir="$HOME/.claude/projects/$(printf '%s' "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"
  f=$(ls -t -- "$dir"/*.jsonl 2>/dev/null | head -n 1)
fi
[ -n "$f" ] && [ -f "$f" ] || exit 0
tail -n 400 "$f" | grep -o '"model":"[^"]*"' | grep -v synthetic | tail -n 1 | sed 's/"model":"//; s/"$//'
