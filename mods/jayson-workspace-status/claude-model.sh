#!/bin/sh
# Prints the model the Claude Code session in a Herdr terminal last answered with,
# then the name it was given with /rename (empty line if none).
# Usage: claude-model.sh <terminal address> <cwd> [session id]
# The session id (read off the terminal's status line) is the surest; then the hook's record.
t=$(printf '%s' "$1" | tr -cd 'A-Za-z0-9_-')
cwd="$2"
sid=$(printf "%s" "$3" | tr -cd "0-9a-f-")
f=""
[ -n "$sid" ] && f=$(ls -- "$HOME"/.claude/projects/*/"$sid".jsonl 2>/dev/null | head -n 1)
# Recorded by ~/.claude/hooks/herdr-subagents.sh at SessionStart.
[ -z "$f" ] && [ -n "$t" ] && [ -f "$HOME/.local/state/claude-subagents/$t/.transcript" ] && f=$(cat "$HOME/.local/state/claude-subagents/$t/.transcript")
if [ -z "$f" ] || [ ! -f "$f" ]; then
  # Fallback: the newest transcript of the project folder Claude Code keeps for this cwd.
  dir="$HOME/.claude/projects/$(printf '%s' "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"
  f=$(ls -t -- "$dir"/*.jsonl 2>/dev/null | head -n 1)
fi
[ -n "$f" ] && [ -f "$f" ] || exit 0
# Line 1: the model its last answer used. Line 2: the session's name from /rename, if any.
tail -n 400 "$f" | grep -o '"model":"[^"]*"' | grep -v synthetic | tail -n 1 | sed 's/"model":"//; s/"$//'
grep -o '"type":"agent-name","agentName":"[^"]*"' "$f" | tail -n 1 | sed 's/.*"agentName":"//; s/"$//'
