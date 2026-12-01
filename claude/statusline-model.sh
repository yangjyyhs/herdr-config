#!/bin/sh
# Claude Code status line, two lines:
#   ◆ Opus 5.5   5h ▃▃▃▃▃▃▃▃ 74% · 3h   7d ▃▃▃▃▃▃▃▃ 16% · 6d
#   ✦ 一次只做好一件事，就是最快的路。
# Model: from the JSON Claude Code passes on stdin.
# Usage: from Herdr's cache (~/.config/herdr-app/shared.json "claude.usage"),
# which the jayson-workspace-status mod refreshes every 5 minutes.
# Quote: a new one every hour, from the list below.
name=$(jq -r '.model.display_name // .model.id // empty' 2>/dev/null)
cache="$HOME/.config/herdr-app/shared.json"
usage=""
[ -f "$cache" ] && usage=$(jq -r -f "$HOME/.claude/statusline-usage.jq" "$cache" 2>/dev/null)
line=""
[ -n "$name" ] && line=$(printf '\033[38;2;217;119;87m◆\033[0m \033[38;5;250m%s\033[0m' "$name")
if [ -n "$usage" ]; then
  [ -n "$line" ] && line="$line   "
  line="$line$usage"
fi
[ -n "$line" ] && printf "%b\n" "$line"

quote=$(awk -v n="$(( $(date +%s) / 3600 ))" 'NF { q[c++] = $0 } END { if (c) print q[n % c] }' <<'EOF'
一次只做好一件事，就是最快的路。
今天的進度，就是明天的底氣。
卡住的時候，先把問題寫清楚。
慢慢來，比較快。
完成比完美更重要。
你比昨天的自己更厲害了。
每一個 bug，都是更懂系統的機會。
先讓它能動，再讓它變好。
休息一下，答案常在轉身時出現。
專注當下這一步就好。
小步快跑，持續前進。
你做的東西，正在讓事情變得更好。
EOF
)
[ -n "$quote" ] && printf '\033[38;5;243m✦ %s\033[0m\n' "$quote"
