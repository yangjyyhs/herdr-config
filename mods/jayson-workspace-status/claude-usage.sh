#!/bin/sh
# Prints Claude plan usage as one line of JSON:
#   {"five_hour":{"utilization":42,"resets_at":"..."},"seven_day":{...},"seven_day_opus":{...}}
# The OAuth token comes from the macOS Keychain item Claude Code keeps, is
# never printed, and is only sent to api.anthropic.com.
creds=$(security find-generic-password -s "Claude Code-credentials" -w 2>/dev/null) || { echo '{"error":"Claude Code login not found"}'; exit 0; }
token=$(printf '%s' "$creds" | /usr/bin/jq -r '.claudeAiOauth.accessToken // empty' 2>/dev/null)
[ -n "$token" ] || { echo '{"error":"token not found"}'; exit 0; }
out=$(curl -s --max-time 15 https://api.anthropic.com/api/oauth/usage \
  -H "Authorization: Bearer $token" \
  -H "anthropic-beta: oauth-2025-04-20" \
  -H "Content-Type: application/json") || { echo '{"error":"network error"}'; exit 0; }
printf '%s' "$out" | /usr/bin/jq -c '{five_hour, seven_day, seven_day_opus, error: (.error.message // .error // null)}' 2>/dev/null || echo '{"error":"bad response"}'
