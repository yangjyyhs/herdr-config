#!/bin/sh
# Runs the last notification's action (.notify-action: a command name, then its JSON args), e.g. go to the agent.
f="$(dirname "$0")/.notify-action"
[ -f "$f" ] || exit 0
name=$(sed -n 1p "$f"); args=$(sed -n 2p "$f")
[ -n "$name" ] && "$HOME/.local/bin/herdr-app" do "$name" "${args:-{\}}"
