# Jayson's Herdr setup

My personal layout and mods for the [Herdr](https://herdr.dev) app. This folder is
`~/.config/herdr-app`; only my own files are tracked (see `.gitignore`), not the ones
Herdr writes or ships itself.

## What's in it

| Path | What |
|---|---|
| `layouts/jayson.json` | The window: sidebar (spaces + agents), file tree, tabs, panes, status bar |
| `mods/jayson-spaces` | Spaces in folders (e.g. `Jayson_workSpace`), folder paths, close X, tab counts, ⌘⇧↑/↓ |
| `mods/jayson-agents` | Main / Sub agents (incl. Claude Code's own subagents), model + mode line, Accept button |
| `mods/jayson-tabs` | Tab bar, active tab outline, ⌘S folds panels, ⌘⇧←/→ |
| `mods/jayson-pane` | Pane header with status lights |
| `mods/jayson-files`, `mods/jayson-editor` | File tree and editable file pane (⌘S saves) |
| `mods/jayson-workspace-status` | Status bar: repo ticker; fetches Claude usage (`claude-usage.sh`) and model (`claude-model.sh`) |
| `mods/jayson-window` | An older window scene (not used by the layout) |
| `keys.json`, `settings.json` | My shortcuts and settings |
| `claude/` | Claude Code side: status line (model + usage), subagent hook, settings snippet |

## Set up on a new Mac

```sh
# 1. Herdr installed and started once, then:
cd ~/.config/herdr-app
git init && git remote add origin https://github.com/yangjyyhs/herdr-config.git
git fetch && git checkout -f -t origin/main

# 2. Claude Code side
mkdir -p ~/.claude/hooks
cp claude/statusline-model.sh claude/statusline-usage.jq ~/.claude/
cp claude/hooks/herdr-subagents.sh ~/.claude/hooks/
chmod +x ~/.claude/statusline-model.sh ~/.claude/hooks/herdr-subagents.sh
# then merge claude/settings-snippet.json into ~/.claude/settings.json

# 3. Switch Herdr to the layout
herdr-app do layout.switch '{"name":"jayson"}'
```

Needs `jq` (macOS ships it) and Claude Code logged in (the usage script reads its
login from the macOS Keychain at run time; no credentials are stored here).

## Sea-window background

The window background (`backgrounds/sea-*.jpg`) follows Taipei's weather: clear, cloudy,
rain, snow, or night. `mods/jayson-workspace-status` checks Open-Meteo every 15 minutes
and sets the layout's root `background`. To force one, set shared state `sea.force`
(e.g. `"snow"`).

Photo: "Bedroom window view of Seto Inland Sea at dawn, Onomichi, Ikuchi Island, Japan"
by OKJaguar, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0), via Wikimedia
Commons. The weather versions are adaptations made with `tools/make-sea-backgrounds.js`
(`osascript -l JavaScript tools/make-sea-backgrounds.js <photo> backgrounds`), shared under
the same license.
