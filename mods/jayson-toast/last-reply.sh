#!/bin/sh
# The last thing a Claude Code agent said, for a finished / needs-you notification.
# Usage: last-reply.sh <session id>   (prints one line, at most ~300 chars)
sid=$(printf '%s' "$1" | tr -cd '0-9a-f-')
[ -n "$sid" ] || exit 0
f=$(ls -- "$HOME"/.claude/projects/*/"$sid".jsonl 2>/dev/null | head -n 1)
[ -n "$f" ] || exit 0
tail -n 300 "$f" | jq -r 'select(.type == "assistant") | .message.content[]? | select(.type == "text") | .text' 2>/dev/null \
  | awk 'NF { buf = buf $0 " " } /^$/ { if (buf != "") last = buf; buf = "" } END { if (buf != "") last = buf; print last }' \
  | sed 's/\*\*//g; s/`//g; s/^#* *//; s/  */ /g' | cut -c1-300
