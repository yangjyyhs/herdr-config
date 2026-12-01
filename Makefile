# Jayson's Herdr setup.
#   make start    set everything up on this Mac and open Herdr (safe to re-run)
#   make update   pull the latest from GitHub, then set up again
#   make check    run herdr-app check on every mod
#   make save     copy the Claude Code side (~/.claude) back into this repo
.PHONY: start install update check save help
.DEFAULT_GOAL := help

start: install

install:
	@sh scripts/install.sh

update:
	@git pull --ff-only
	@sh scripts/install.sh

check:
	@for m in mods/jayson-*/; do herdr-app check "$$m" >/dev/null 2>&1 && echo "✓ $$m" || echo "✗ $$m"; done

save:
	@cp ~/.claude/statusline-model.sh ~/.claude/statusline-usage.jq claude/
	@cp ~/.claude/hooks/herdr-subagents.sh claude/hooks/
	@jq '{statusLine, hooks}' ~/.claude/settings.json > claude/settings-snippet.json
	@git status --short claude/

help:
	@sed -n 's/^#   //p' Makefile
