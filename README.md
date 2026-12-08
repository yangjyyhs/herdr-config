# Jayson's Herdr setup

![What it looks like (illustration, sample data)](docs/preview.svg)

My personal layout and mods for the [Herdr](https://herdr.dev) app. This folder is
`~/.config/herdr-app`; only my own files are tracked (see `.gitignore`), not the ones
Herdr writes or ships itself.

All keyboard shortcuts: [SHORTCUTS.md](SHORTCUTS.md).

## What's in it

| Path | What |
|---|---|
| `layouts/jayson.json` | The window: sidebar (spaces + agents), file tree, tabs, panes, status bar |
| `mods/jayson-spaces` | Spaces in folders (e.g. `Jayson_workSpace`), folder paths, close X, tab counts, ⌘⇧↑/↓ |
| `mods/jayson-agents` | Main / Sub agents (incl. Claude Code's own subagents), model + mode line, Accept button |
| `mods/jayson-tabs` | Tab bar, active tab outline, ⌘S folds panels, ⌘⇧←/→ |
| `mods/jayson-pane` | Pane header with status lights |
| `mods/jayson-files`, `mods/jayson-editor` | File tree and editable file pane (⌘S saves, ⌘F find, ⌘G next) |
| `mods/jayson-history` | History tab: past Claude conversations in the focused folder; click to resume (or jump to it if open) |
| `mods/jayson-toast` | Notifications: agent finished / needs you, with its last reply, plus a macOS notification when Herdr is in the background (posted by a small "Herdr Notify" app it builds in ~/Applications, so clicking it opens Herdr at that agent) |
| `mods/jayson-git`, `mods/jayson-sidetabs` | Cursor-style Source Control tab next to Files: commit box (⌘↩), pull/push/sync, stage/unstage/discard, diffs |
| `mods/jayson-workspace-status` | Status bar: repo ticker (with the GitHub account gh is using, pinned at its left; its dialog switches accounts and adds one with ＋), CPU/MEM/GPU and Claude usage (each clickable: details, reset times, pace; the CPU/MEM/GPU details can quit a top process and open Activity Monitor); fetches Claude usage (`claude-usage.sh`) and model (`claude-model.sh`) |
| `mods/jayson-window` | An older window scene (not used by the layout) |
| `keys.json`, `settings.json` | My shortcuts and settings |
| `claude/` | Claude Code side: status line (model + usage), subagent hook, settings snippet |

## Set up on a new Mac

One line, nothing else needed (no git, no Xcode tools):

```sh
curl -fsSL https://raw.githubusercontent.com/yangjyyhs/herdr-config/main/scripts/bootstrap.sh | sh
```

It downloads this repo to `~/herdr-config` and runs `scripts/install.sh`, which:

1. checks Herdr (opens herdr.dev if it is missing), jq, git and Claude Code;
2. copies the config into `~/.config/herdr-app`, backing up any file it replaces (`.backup-<time>/`), and builds the small "Herdr Notify" app in `~/Applications` that posts macOS notifications (allow them when macOS asks: a click opens Herdr at that agent);
3. installs the Claude Code status line and subagent hook and merges them into `~/.claude/settings.json` (your other settings stay);
4. opens Herdr on the `jayson` layout and runs `herdr-app check` on every mod.

With a clone (and Xcode command-line tools for `make`): `make start` does the same, `make update` pulls and re-installs, `make check` checks the mods, `make save` copies `~/.claude` changes back into the repo. Run either again any time: it is safe to repeat.
Needs `jq` (macOS ships it) and Claude Code logged in (the usage script reads its
login from the macOS Keychain at run time; no credentials are stored here).

## Sidebar loop

`mods/jayson-loop` plays animated WebPs in the `aespa-loop` block under the Agents list, a new one
every 20 seconds (`props.every`), each looping meanwhile; click it to skip ahead; hover for ⚙ to choose another folder (any folder of gif/webp/jpg/png) and when to switch: every N seconds, or after each animation has played N times (its length read from the file by `mods/jayson-loop/durations.sh`). ⏻ turns it off (the block folds to a thin bar with ▶ Play to turn it back on). No repeats: a shuffled bag where every file plays once per round (kept across restarts, and a round never opens with the one just played). It plays every .webp/.gif in `Gifs/` and its subfolders (`Gifs/Aespa/`, `Gifs/NBA/`, `Gifs/Wonyoung/`, `Gifs/IVE/`, `Gifs/IU/`, `Gifs/Window/`; choose one of those in ⚙ to play only it; re-read every 5 minutes, so new files join by themselves):
GIFs picked from GIPHY, kept on this machine only (git-ignored). Herdr's layout background
only shows a still frame, so moving pictures go in a block. To refill the folder:
`ffmpeg -i giphy.mp4 -vf "scale=480:-2,fps=20" -an -c:v libwebp_anim -loop 0 -q:v 80 N.webp`
(GIPHY serves each GIF as `https://media.giphy.com/media/<id>/giphy.mp4`). `props.src` plays one file;
`backgrounds/aespa-loop.webp` is a CC BY 3.0 clip from "5 Facts To Get To Know aespa" by Warner Music
New Zealand (Wikimedia Commons), usable with `"props": {"src": "backgrounds/aespa-loop.webp"}`.


Or pick **🤖 Agent buddy** at the top of ⚙: a little buddy that types at its computer while an AI Agent works, takes a coffee break when none do and sleeps when the tokens run out, on a transparent background so it sits in the sidebar's own colour; a caption says how many agents are at work (or when the token limit comes back). Two styles: **Pixel** and **Cartoon** (a flat 2D illustration, folder `buddy/2d/`). Pixel is a hand-drawn 2D pixel-game sprite set (`buddy/pixel/`): outlined sprites in a small palette, drawn frame by frame by `buddy/pixel.rb` (typing at a small retro computer with a coffee, code filling the screen, bouncy, tired or nearly dead as the 5-hour limit runs down; a coffee break with the computer asleep; the same square orange buddy asleep on a little cushion, tucked under a soft blanket) and built by `buddy/make.sh`, which also keeps the first, simpler pixel version in `buddy/pixel-classic/`. Cartoon scenes are a picture and a 5 s loop each, made with Magnific (Seedance 2.5, the same first and last frame) on a green screen and keyed out with ffmpeg into transparent WebPs in `buddy/2d/`. Every style has `work/` (typing) and `idle/` (asleep: only when the 5-hour or week limit is used up); Both also have stages that follow the 5-hour limit while agents work: `work-energetic/` (0–25 %), `work/` (25–50 %), `work-tired/` (50–75 %) and `work-dying/` (75–100 %), and `rest/`, a coffee break when no agent is at work. A style without a stage or `rest/` falls back to `work/` or `idle/`. Drop more `.webp`/`.gif` in any of them to add scenes.


![Agent buddy in Pixel: energetic, normal, tired and nearly dead as the 5-hour limit runs down, a coffee break with no agents, asleep when the tokens run out](docs/agent-buddy.gif)

([MP4](docs/agent-buddy.mp4))

## Stock bar

The top bar's right side has a group per market, `▎US` and `▎TW` (terminal-style labels):
its pinned items stay put, the rest take turns in the group's own one-line ticker, which
slides up to the next one and stays N seconds on each. Indices show their level and the points they moved,
stocks their price and percent; up green, down red. US stocks trade 23 hours a day, 5 days a week
(Nasdaq and NYSE Arca, since Dec 6 2026): outside the regular session `▎US` says Overnight,
Pre-market or After-hours and stocks show their latest extended-hours price (indices keep the
last close); Closed only in the pause and on weekends. Taiwan says Pre-open or Closed. Click a group to add (`2330`, `AAPL`,
`.IXIC`), pin/unpin or remove items and set the timing; ↻ refreshes now; + opens a new tab.
Refreshing is gentle on the TWSE (it blocks callers asking more than ~3 times in 5 s): pinned
items every N s (≥ 5) while their market is open, ticker items when they come up if older
than 15 s, closed markets every 5 min at most, Taiwan calls ≥ 2 s apart. Quotes: CNBC (US)
and the TWSE's public quote service (Taiwan); no API key. Mod: `mods/jayson-stocks`.
