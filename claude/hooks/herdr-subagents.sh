#!/bin/sh
# Claude Code hook: records the in-process subagents of a Claude Code running in a
# Herdr terminal, so Herdr's jayson-agents list can show them as "Sub" under it.
# One file per running subagent: ~/.local/state/claude-subagents/<terminal>/<agent_id>.json
# Usage (from settings.json hooks): herdr-subagents.sh session|pre|start|stop  (payload on stdin)
ev="$1"
t=$(printf '%s' "$HC_TERMINAL_ID" | tr -cd 'A-Za-z0-9_-')
[ -n "$t" ] || exit 0  # not running inside Herdr
d="$HOME/.local/state/claude-subagents/$t"
mkdir -p "$d" || exit 0
in=$(cat)
id=$(printf '%s' "$in" | jq -r '.agent_id // empty' 2>/dev/null | tr -cd 'A-Za-z0-9_-')

case "$ev" in
  session)
    # A new Claude session in this terminal: nothing of the old one is running.
    rm -f "$d"/*.json "$d"/.pending-*
    # Remember this session's transcript, so Herdr's status bar can show the model.
    printf '%s' "$in" | jq -r '.transcript_path // empty' > "$d/.transcript" 2>/dev/null ;;
  touch)
    # Each prompt: keep the transcript pointer current (resumes and forks change it).
    printf '%s' "$in" | jq -r '.transcript_path // empty' > "$d/.transcript.tmp" 2>/dev/null \
      && [ -s "$d/.transcript.tmp" ] && mv "$d/.transcript.tmp" "$d/.transcript" || rm -f "$d/.transcript.tmp" ;;
  pre)
    # The Agent tool call carries the description; SubagentStart doesn't.
    printf '%s' "$in" | jq -c '{desc: (.tool_input.description // ""), type: (.tool_input.subagent_type // "")}' \
      > "$d/.pending-$(date +%s)-$$" 2>/dev/null ;;
  start)
    [ -n "$id" ] || exit 0
    p=$(ls "$d"/.pending-* 2>/dev/null | head -n 1)
    desc=""; ptype=""
    if [ -n "$p" ]; then
      desc=$(jq -r '.desc' "$p" 2>/dev/null); ptype=$(jq -r '.type' "$p" 2>/dev/null); rm -f "$p"
    fi
    printf '%s' "$in" | jq -c --arg desc "$desc" --arg ptype "$ptype" --argjson now "$(date +%s)" \
      '{id: .agent_id, type: (.agent_type // (if $ptype == "" then "agent" else $ptype end)), desc: $desc, started: $now}' \
      > "$d/$id.json" 2>/dev/null ;;
  stop)
    [ -n "$id" ] && rm -f "$d/$id.json" ;;
esac
# Drop descriptions no subagent claimed within 10 minutes.
find "$d" -name '.pending-*' -mmin +10 -delete 2>/dev/null
exit 0
