#!/bin/sh
# Claude Code hook: records the in-process subagents of a Claude Code running in a
# Herdr terminal, so Herdr's jayson-agents list can show them as "Sub" under it.
# One file per running subagent: ~/.local/state/claude-subagents/<terminal>/<agent_id>.json
# Usage (from settings.json hooks): herdr-subagents.sh session|pre|start|stop  (payload on stdin)
ev="$1"
t=$(printf '%s' "$HC_TERMINAL_ID" | tr -cd 'A-Za-z0-9_-')
[ -n "$t" ] || exit 0  # not running inside Herdr
in=$(cat)
# Kept by session, not by terminal: a resumed or pre-warmed Claude Code keeps an old
# terminal's HC_TERMINAL_ID. Herdr maps the session to its terminal (the hidden
# "sid:" on the status line).
s=$(printf '%s' "$in" | jq -r '.session_id // empty' 2>/dev/null | tr -cd '0-9a-f-')
if [ -n "$s" ]; then d="$HOME/.local/state/claude-subagents/sid-$s"; else d="$HOME/.local/state/claude-subagents/$t"; fi
mkdir -p "$d" || exit 0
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
    # Claim the oldest unclaimed description. mv is atomic, so subagents started
    # at the same moment each get a different one (not all the first).
    desc=""; ptype=""; mine=""
    for p in $(ls "$d"/.pending-* 2>/dev/null | grep -v '\.claimed-' | sort); do
      if mv "$p" "$p.claimed-$$" 2>/dev/null; then mine="$p.claimed-$$"; break; fi
    done
    if [ -n "$mine" ]; then
      desc=$(jq -r '.desc' "$mine" 2>/dev/null); ptype=$(jq -r '.type' "$mine" 2>/dev/null); rm -f "$mine"
    fi
    printf '%s' "$in" | jq -c --arg desc "$desc" --arg ptype "$ptype" --argjson now "$(date +%s)" \
      '{id: .agent_id, type: (.agent_type // (if $ptype == "" then "agent" else $ptype end)), desc: $desc, started: $now}' \
      > "$d/$id.json" 2>/dev/null
    # The exact description: Claude Code's own meta file for this subagent
    # (<session>/subagents/agent-<id>.meta.json). It may appear a moment later.
    tp=$(printf '%s' "$in" | jq -r '.transcript_path // empty' 2>/dev/null)
    [ -n "$tp" ] && (
      meta="${tp%.jsonl}/subagents/agent-$id.meta.json"
      for _ in 1 2 3 4 5 6; do [ -f "$meta" ] && break; sleep 0.5; done
      m=$(jq -r '.description // empty' "$meta" 2>/dev/null)
      [ -n "$m" ] && [ -f "$d/$id.json" ] && jq -c --arg m "$m" '.desc = $m' "$d/$id.json" > "$d/$id.json.tmp" 2>/dev/null \
        && mv "$d/$id.json.tmp" "$d/$id.json"
    ) >/dev/null 2>&1 &
    ;;
  stop)
    [ -n "$id" ] && rm -f "$d/$id.json" ;;
esac
# Drop descriptions no subagent claimed within 10 minutes.
find "$d" -name '.pending-*' -mmin +10 -delete 2>/dev/null
exit 0
