#!/bin/sh
# One line on a new Mac — needs nothing but macOS (no git, no Xcode tools):
#   curl -fsSL https://raw.githubusercontent.com/yangjyyhs/herdr-config/main/scripts/bootstrap.sh | sh
# Downloads this repo to ~/herdr-config (git clone when git works, else the GitHub
# tarball) and runs scripts/install.sh. Run it again to update.
set -eu
REPO_URL="https://github.com/yangjyyhs/herdr-config"
DEST="$HOME/herdr-config"

if git --version >/dev/null 2>&1; then
  if [ -d "$DEST/.git" ]; then git -C "$DEST" pull --ff-only; else git clone "$REPO_URL" "$DEST"; fi
else
  echo "▸ git isn't available; downloading the repo as a tarball …"
  tmp=$(mktemp -d)
  curl -fsSL "$REPO_URL/archive/refs/heads/main.tar.gz" | tar -xz -C "$tmp"
  rm -rf "$DEST"
  mv "$tmp"/herdr-config-main "$DEST"
  rmdir "$tmp" 2>/dev/null || true
fi
exec sh "$DEST/scripts/install.sh"
