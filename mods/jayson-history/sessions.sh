#!/bin/sh
# Lists the Claude Code conversations started in a folder, one JSON object per line:
#   {"id","mtime","size","title","first"}
# title: the /rename name, else Claude's own ai-title; first: the first real prompt.
# Usage: sessions.sh <folder>
cwd="$1"
dir="$HOME/.claude/projects/$(printf '%s' "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"
[ -d "$dir" ] || exit 0
ls -t -- "$dir"/*.jsonl 2>/dev/null | head -n 200 | while IFS= read -r f; do
  id=$(basename "$f" .jsonl)
  mtime=$(stat -f %m "$f" 2>/dev/null || echo 0)
  size=$(stat -f %z "$f" 2>/dev/null || echo 0)
  named=$(grep -o '"type":"agent-name","agentName":"[^"]*"' "$f" | tail -n 1 | sed 's/.*"agentName":"//; s/"$//')
  [ -n "$named" ] || named=$(grep -o '"type":"custom-title","customTitle":"[^"]*"' "$f" | tail -n 1 | sed 's/.*"customTitle":"//; s/"$//')
  ai=$(grep -o '"type":"ai-title","aiTitle":"[^"]*"' "$f" | tail -n 1 | sed 's/.*"aiTitle":"//; s/"$//')
  first=$(grep -m 60 '"type":"user"' "$f" | jq -r 'select(.isMeta != true) | .message.content
      | if type == "string" then . else (map(select(.type == "text") | .text) | join(" ")) end' 2>/dev/null \
    | tr '\n' ' ' | sed 's/<[a-z_-]*>[^<]*<\/[a-z_-]*>//g' | tr -s ' ' | sed 's/^ //' | cut -c1-160)
  # Sessions with no prompt of yours (a /resume probe, an empty start) aren't worth listing.
  [ -n "$first$named$ai" ] || continue
  jq -cn --arg id "$id" --argjson mtime "$mtime" --argjson size "$size" --arg named "$named" --arg ai "$ai" --arg first "$first" \
    '{id: $id, mtime: $mtime, size: $size, title: (if $named != "" then $named elif $ai != "" then $ai else "" end), named: ($named != ""), first: $first}'
done
