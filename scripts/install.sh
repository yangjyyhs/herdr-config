#!/bin/sh
# Sets up this Herdr setup on a Mac: config into ~/.config/herdr-app, the Claude Code
# side (status line, subagent hook) into ~/.claude, then opens Herdr on the "jayson"
# layout. Safe to run again: files it would overwrite are backed up first.
#   make start        (or: sh scripts/install.sh)
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
HOME_DIR="$HOME/.config/herdr-app"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$HOME_DIR/.backup-$STAMP"
export PATH="$HOME/.local/bin:$HOME/.local/git-env/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

say()  { printf '\033[1;34m▸\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m✗\033[0m %s\n' "$*"; exit 1; }

# ---------------------------------------------------------------- 1. checks
[ "$(uname)" = Darwin ] || die "This setup is for macOS."
if [ ! -d /Applications/Herdr.app ] && ! command -v herdr-app >/dev/null 2>&1; then
  warn "Herdr isn't installed. Opening https://herdr.dev — install it, open it once, then run 'make start' again."
  open "https://herdr.dev" 2>/dev/null || true
  exit 1
fi
ok "Herdr $(defaults read /Applications/Herdr.app/Contents/Info.plist CFBundleShortVersionString 2>/dev/null || echo installed)"
command -v jq  >/dev/null 2>&1 || die "jq is missing (macOS 15+ ships /usr/bin/jq; else: brew install jq)."
git --version >/dev/null 2>&1 || warn "git isn't usable yet: Source Control and the repo ticker need it (xcode-select --install)."
ok "jq"
if command -v claude >/dev/null 2>&1; then ok "Claude Code ($(command -v claude))"
else warn "Claude Code isn't installed: the agents list, usage, model line and AI Summary need it (https://claude.com/claude-code)."; fi

# ------------------------------------------------- 2. Herdr's home must exist
if [ ! -f "$HOME_DIR/AGENTS.md" ]; then
  say "Opening Herdr once so it creates $HOME_DIR …"
  open -a Herdr
  i=0; while [ ! -f "$HOME_DIR/AGENTS.md" ] && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done
  [ -f "$HOME_DIR/AGENTS.md" ] || die "Herdr didn't create $HOME_DIR. Open Herdr by hand, then run make start again."
fi

# ------------------------------------------------------ 3. config into place
backup() { # backup <path relative to HOME_DIR>
  if [ -e "$HOME_DIR/$1" ]; then mkdir -p "$BACKUP/$(dirname "$1")"; cp -R "$HOME_DIR/$1" "$BACKUP/$1"; fi
}
if [ "$REPO" = "$HOME_DIR" ]; then
  ok "Config is already $HOME_DIR (this repo)"
else
  say "Copying config into $HOME_DIR …"
  cd "$REPO"
  # The repo's files: git's list when this is a clone that git can read, else every
  # file here (a downloaded tarball holds only the repo's files).
  list() { if [ -d .git ] && git ls-files >/dev/null 2>&1; then git ls-files; else find . -type f ! -path './.git/*' | sed 's|^\./||'; fi; }
  list | while IFS= read -r f; do
    if [ -e "$HOME_DIR/$f" ] && ! cmp -s "$f" "$HOME_DIR/$f"; then backup "$f"; fi
    mkdir -p "$HOME_DIR/$(dirname "$f")"
    cp "$f" "$HOME_DIR/$f"
  done
  [ -d "$BACKUP" ] && ok "Replaced files backed up in $BACKUP" || ok "Config copied"
fi
find "$HOME_DIR/mods" -name '*.sh' -path '*/jayson-*' -exec chmod +x {} + 2>/dev/null || true
mkdir -p "$HOME/Jayson_WorkSpace"

# The small "Herdr Notify" app that posts jayson-toast's macOS notifications (a click opens
# Herdr at that agent). Built here, and one hello notification sent, so macOS asks to allow
# its notifications now rather than on the first real one.
if sh "$HOME_DIR/mods/jayson-toast/build-notify.sh" >/dev/null 2>&1; then
  printf 'Herdr\nNotifications are set up\nClicking one opens Herdr at that agent.\n' > "$HOME_DIR/mods/jayson-toast/.notify-request"
  : > "$HOME_DIR/mods/jayson-toast/.notify-action"
  open -g "$HOME/Applications/Herdr Notify.app" 2>/dev/null || true
  ok "Herdr Notify (~/Applications): if macOS asks, allow its notifications"
else warn "Couldn't build Herdr Notify: macOS notifications from Herdr won't open Herdr when clicked."; fi

# -------------------------------------------------------- 4. Claude Code side
say "Installing the Claude Code status line and subagent hook …"
mkdir -p "$HOME/.claude/hooks"
for f in statusline-model.sh statusline-usage.jq; do
  [ -e "$HOME/.claude/$f" ] && ! cmp -s "$REPO/claude/$f" "$HOME/.claude/$f" && { mkdir -p "$BACKUP/claude"; cp "$HOME/.claude/$f" "$BACKUP/claude/"; }
  cp "$REPO/claude/$f" "$HOME/.claude/$f"
done
cp "$REPO/claude/hooks/herdr-subagents.sh" "$HOME/.claude/hooks/herdr-subagents.sh"
chmod +x "$HOME/.claude/statusline-model.sh" "$HOME/.claude/hooks/herdr-subagents.sh"
SETTINGS="$HOME/.claude/settings.json"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
mkdir -p "$BACKUP/claude"; cp "$SETTINGS" "$BACKUP/claude/settings.json"
# statusLine from the snippet; each hook added once (matched by its command).
jq --slurpfile snip "$REPO/claude/settings-snippet.json" '
  .statusLine = $snip[0].statusLine
  | .hooks = (reduce ($snip[0].hooks // {} | to_entries[]) as $e (.hooks // {};
      .[$e.key] = ((.[$e.key] // []) as $have
        | $have + [ $e.value[] | select(([.hooks[]?.command] - [$have[].hooks[]?.command]) | length > 0) ])))
' "$SETTINGS" > "$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS"
ok "Claude Code: ~/.claude/statusline-model.sh, hooks/herdr-subagents.sh, settings.json"

# ------------------------------------------------------------ 5. open Herdr
say "Opening Herdr on the jayson layout …"
open -a Herdr
i=0; until herdr-app status >/dev/null 2>&1 || [ $i -ge 30 ]; do sleep 1; i=$((i + 1)); done
if herdr-app do layout.switch '{"name":"jayson"}' >/dev/null 2>&1; then ok "Layout: jayson"
else warn "Couldn't switch layout yet; press ⌘⇧L in Herdr to pick 'jayson'."; fi

# --------------------------------------------------------------- 6. checks
fail=0
for m in "$HOME_DIR"/mods/jayson-*/; do
  if herdr-app check "$m" >/dev/null 2>&1; then :; else warn "check failed: $m"; fail=1; fi
done
[ $fail = 0 ] && ok "All mods pass herdr-app check"
[ -d "$BACKUP" ] && [ -n "$(ls -A "$BACKUP" 2>/dev/null)" ] || rm -rf "$BACKUP"
printf '\n\033[1;32mDone.\033[0m Shortcuts: SHORTCUTS.md · Claude login: run "claude auth login" if needed.\n'
