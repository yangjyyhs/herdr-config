// Source Control, Cursor style, for the repo of the focused pane's folder.
// One mod, three roles (by props):
//   (none)            the side panel: branch, sync, commit box, Staged / Changes lists
//   { diff: {...} }   a pane showing one file's colored diff (opened by the panel)
//   { confirm: {...}} the "Discard changes?" dialog
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar, v_virtual_list } from "gpui-base";
import { tokens, SYNTAX } from "./highlight.js";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, run, shared, setShared, props, openOverlay, closeOverlay, home, layout } from "herdr";

// Open diffs per space: { spaceId: { diff, at } }.
const OPEN_KEY = "jayson-git.open";
const openDiffs = () => shared(OPEN_KEY) ?? {};
const activeSpace = () => spaces().find((s) => s.active)?.id ?? null;
function findNode(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) { const f = findNode(c, id); if (f) return f; }
  return null;
}

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const MAX_FILES = 2000, MAX_DIFF = 4000;
const ASSET = "mods/jayson-git";

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  // A mod pane (the editor, a viewer, a diff) has no folder: use a terminal's in the same
  // tab, then in the same space. The space's own folder is only where it was made (stale).
  const all = panes(), tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const near = pane?.cwd ? null
    : all.find((p) => p.tab === (pane?.tab ?? f?.tab) && p.terminal && p.cwd)?.cwd
      ?? all.find((p) => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd;
  return { cwd: pane?.cwd || near || f?.cwd || space?.folder || null, on };
}

// `git` on the PATH exec uses; if it can't start there, the user's own build.
let gitBin = null;
async function git(args, { cwd, on, timeout } = {}) {
  const tries = gitBin ? [gitBin] : on ? ["git"] : ["git", `${home()}/.local/git-env/bin/git`, "/usr/bin/git"];
  let last;
  for (const bin of tries) {
    try {
      const r = await exec(bin, args, { cwd, on, timeout });
      if (!on) gitBin = bin;
      return r;
    } catch (e) {
      last = e;
      if (!/not found|No such file|cannot start/i.test(String(e))) throw e;
    }
  }
  throw last;
}
const ok = async (args, opts) => {
  const r = await git(args, opts);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `git ${args[0]} failed`).trim());
  return r;
};
// Network commands never wait on a password prompt nobody can see.
const NET = ["-c", "credential.interactive=never"];

const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; return { kind: "@", text: line }; }
    const k = line[0];
    if (k === "-") return { kind: k, a: old++, text: untab(line.slice(1)) || " " };
    if (k === "+") return { kind: k, b: next++, text: untab(line.slice(1)) || " " };
    if (k === " ") return { kind: k, a: old++, b: next++, text: untab(line.slice(1)) || " " };
    return { kind: "", text: line };
  });
}

// Side by side (Cursor/GitHub split view): each row is { L, R } where a side is
// { n, text, kind: "" | "-" | "+" } or null (a filler opposite an extra line).
// A run of removed lines followed by added lines is paired line by line.
function splitRows(rows) {
  const out = [];
  let dels = [], adds = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      const d = dels[i], a = adds[i];
      out.push({ L: d ? { n: d.a, text: d.text, kind: "-" } : null, R: a ? { n: a.b, text: a.text, kind: "+" } : null, change: true });
    }
    dels = []; adds = [];
  };
  for (const r of rows) {
    if (r.kind === "-") { if (adds.length) flush(); dels.push(r); continue; }
    if (r.kind === "+") { adds.push(r); continue; }
    flush();
    if (r.kind === "@") out.push({ hunk: r.text });
    else if (r.kind === " ") out.push({ L: { n: r.a, text: r.text, kind: "" }, R: { n: r.b, text: r.text, kind: "" } });
    else out.push({ note: r.text });
  }
  flush();
  return out;
}

// Porcelain v2: "1 XY ...8 fields... path", "2 XY ...9 fields... path\0orig", "u XY ...10... path", "? path".
function parseStatus(out) {
  const f = out.split("\0"), info = { branch: null, upstream: null, ahead: 0, behind: 0, oid: null };
  const staged = [], changes = [], merge = [];
  for (let i = 0; i < f.length; i++) {
    const e = f[i];
    if (!e) continue;
    if (e.startsWith("# ")) {
      const [, k, ...v] = e.split(" ");
      if (k === "branch.head") info.branch = v.join(" ");
      else if (k === "branch.oid") info.oid = v[0];
      else if (k === "branch.upstream") info.upstream = v.join(" ");
      else if (k === "branch.ab") { info.ahead = Math.abs(+v[0]) || 0; info.behind = Math.abs(+v[1]) || 0; }
      continue;
    }
    const type = e[0];
    if (type === "?") { changes.push({ path: e.slice(2), letter: "U", untracked: true }); continue; }
    if (type === "!") continue;
    const xy = e.slice(2, 4);
    const parts = e.split(" ");
    if (type === "u") { merge.push({ path: parts.slice(10).join(" "), letter: "!", conflict: true }); continue; }
    let path, orig = null;
    if (type === "2") { path = parts.slice(9).join(" "); orig = f[++i]; }
    else path = parts.slice(8).join(" ");
    const letter = (c) => c === "A" || c === "C" ? "A" : c === "D" ? "D" : c === "R" ? "R" : "M";
    if (xy[0] !== ".") staged.push({ path, orig, letter: letter(xy[0]), staged: true });
    if (xy[1] !== ".") changes.push({ path, letter: letter(xy[1]) });
  }
  return { info, staged, changes, merge };
}

const letterColor = (l, t) => l === "A" || l === "U" ? t.ansi2 : l === "D" || l === "!" ? t.ansi1 : l === "R" ? t.ansi4 : t.blocked;

export default class Git extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.confirm) { this.role = "confirm"; this.handle = cx.focus_handle(); this.handle.focus(); return; }
    if (p.diff || p.stage) { this.role = "diff"; this.isStage = Boolean(p.stage); this.initDiff(p.diff ?? null, cx); return; }
    this.role = "panel";
    this.staged = []; this.changes = []; this.merge = []; this.info = {}; this.collapsed = {};
    this.message = ""; this.root = null; this.on = null; this.hover = null; this.ping = shared("jayson-git.ping");
    this.input = TextareaState.new({ placeholder: "Message (⌘Enter to commit)" });
    this.input.set_auto_grow(2, 8);
    this.input.on("change", (_e, cx) => {
      const had = Boolean(this.message.trim());
      this.message = this.input.value();
      if (had !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (e, cx) => { if (e?.secondary) this.commit(cx); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(15000, (cx) => this.refresh(cx));
  }

  // ---------- panel: data ----------

  key() { const l = props()?.cwd ? { cwd: props().cwd, on: null } : location(); return l.cwd ? JSON.stringify(l) : this.context ?? null; }

  watch(dirs, cx) {
    if (this.on) return;
    const want = dirs.join("\n");
    if (this.watched === want) return;
    this.watched = want;
    for (const dir of dirs) cx.spawn(async (cx) => {
      try {
        while (this.watched === want) {
          await watchFolder(dir);
          if (this.watched !== want) return;
          // Coalesce a burst (an editor save, git's own writes) into one refresh.
          if (!this.soon) { this.soon = true; cx.timer.after(250, (cx) => { this.soon = false; this.refresh(cx); }); }
        }
      } catch { if (this.watched === want) this.watched = null; }
    });
  }

  refresh(cx) {
    if (this.loading || this.busy) { this.again = true; return; }
    const k = this.key();
    if (!k) return;
    if (k !== this.context) {
      this.context = k; this.root = null; this.staged = []; this.changes = []; this.merge = []; this.info = {};
      this.watched = null; this.notRepo = false; this.error = null;
    }
    const { cwd, on } = JSON.parse(k), context = k;
    this.loading = true; this.again = false;
    cx.spawn(async (cx) => {
      try {
        const top = await git(["rev-parse", "--show-toplevel", "--absolute-git-dir"], { cwd, on });
        if (this.context !== context) return;
        if (top.code !== 0) { this.notRepo = true; this.root = null; this.staged = []; this.changes = []; this.merge = []; this.info = {}; return; }
        const [root, gitDir] = top.stdout.trim().split("\n");
        const st = await ok([...READ, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--find-renames"], { cwd: root, on });
        if (this.context !== context) return;
        const s = parseStatus(st.stdout);
        let remotes = [];
        if (!s.info.upstream) remotes = (await git(["remote"], { cwd: root, on }).catch(() => ({ stdout: "" }))).stdout.split("\n").filter(Boolean);
        if (this.context !== context) return;
        this.notRepo = false; this.root = root; this.on = on; this.info = { ...s.info, remotes, hasHead: s.info.oid && s.info.oid !== "(initial)" };
        this.staged = s.staged.slice(0, MAX_FILES); this.changes = s.changes.slice(0, MAX_FILES); this.merge = s.merge.slice(0, MAX_FILES);
        this.limited = s.staged.length > MAX_FILES || s.changes.length > MAX_FILES;
        this.error = null;
        this.watch(gitDir && !gitDir.startsWith(root + "/") ? [root, gitDir] : [root], cx);
      } catch (e) { if (this.context === context) this.error = String(e.message ?? e); }
      finally {
        this.loading = false;
        const n = this.root ? this.staged.length + this.changes.length + this.merge.length : 0;
        if (shared("jayson-git.count") !== n) setShared("jayson-git.count", n);
        cx.notify();
        if (this.again) this.refresh(cx);
      }
    });
  }

  flash(text, cx, level = "error") {
    this.note = { text: text.split("\n").filter(Boolean).slice(-3).join("\n"), level, at: Date.now() };
    const at = this.note.at;
    cx.timer.after(level === "error" ? 9000 : 3500, (cx) => { if (this.note?.at === at) { this.note = null; cx.notify(); } });
    cx.notify();
  }

  // Runs git steps in order, then refreshes; errors show briefly under the commit box.
  act(label, steps, cx, done) {
    if (!this.root || this.busy) return;
    const root = this.root, on = this.on;
    this.busy = label; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const step of steps) {
          const args = step;
          if (!args) continue;
          if (args.net) {
            // `env` puts GIT_TERMINAL_PROMPT=0 in front, so a password prompt nobody sees can't hang it.
            const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", on ? "git" : gitBin ?? "git", ...NET, ...args.net], { cwd: root, on, timeout: 180000 });
            if (r.code !== 0) throw new Error((r.stderr || r.stdout || "failed").trim());
          } else await ok(args, { cwd: root, on, timeout: 180000 });
        }
        done?.(cx);
      } catch (e) { this.flash(`${label} failed: ${e.message ?? e}`, cx); }
      finally { this.busy = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  netGit(args) { return { net: args }; }

  stage(files, cx) { this.act("Stage", [["add", "-A", "--", ...files.map((f) => f.path)]], cx); }
  unstage(files, cx) {
    const paths = files.flatMap((f) => f.orig ? [f.path, f.orig] : [f.path]);
    this.act("Unstage", [this.info.hasHead ? ["restore", "--staged", "--", ...paths] : ["rm", "-q", "--cached", "-r", "--", ...paths]], cx);
  }
  stageAll(cx) { this.act("Stage All", [["add", "-A"]], cx); }
  unstageAll(cx) { this.act("Unstage All", [this.info.hasHead ? ["reset", "-q"] : ["rm", "-q", "-r", "--cached", "."]], cx); }

  askDiscard(files) {
    const n = files.length;
    openOverlay({ mod: "jayson-git", kind: "dialog", width: 440, height: 190,
      props: { confirm: { root: this.root, on: this.on, files: files.map((f) => ({ path: f.path, untracked: Boolean(f.untracked) })),
        title: n === 1 ? `Discard changes in ${files[0].path.split("/").pop()}?` : `Discard changes in ${n} files?`,
        detail: files.some((f) => f.untracked)
          ? "Untracked files will be DELETED. This cannot be undone."
          : "Your changes will be lost. This cannot be undone." } } });
  }

  commit(cx) {
    const message = this.message.trim();
    if (!message || !this.root || this.busy) return;
    if (!this.staged.length && !this.changes.length) return this.flash("Nothing to commit", cx, "info");
    const all = !this.staged.length;
    this.act("Commit", [all ? ["add", "-A"] : null, ["commit", "-q", "-m", message]], cx, (cx) => {
      this.message = ""; this.input.set_value(""); this.flash("Committed", cx, "info");
    });
  }

  // ✨ AI Summary: Claude (your Claude Code login, `claude -p`, Haiku) reads what you're
  // about to commit (staged, else everything) plus the last few subjects for style,
  // and writes the commit message into the box. No tools, no saved session, no hooks.
  summarize(cx) {
    if (!this.root || this.summarizing) return;
    if (this.on) return this.flash("AI Summary works on this computer's repos only", cx, "error");
    if (!this.staged.length && !this.changes.length && !this.merge.length) return this.flash("Nothing to summarize", cx, "info");
    this.summarizing = true;
    cx.notify();
    const mode = this.staged.length ? "staged" : "all";
    const script = String.raw`
      g="$1"; c="$2"; mode="$3"
      {
        echo "Recent commit subjects (match their style and language):"; "$g" log -5 --format='- %s' 2>/dev/null; echo
        if [ "$mode" = staged ]; then
          echo "Staged changes:"; "$g" diff --cached --stat; echo; "$g" diff --cached --no-color --no-ext-diff
        else
          echo "All changes (nothing staged; they will all be committed):"; "$g" diff HEAD --stat 2>/dev/null; echo
          "$g" diff HEAD --no-color --no-ext-diff 2>/dev/null
          "$g" ls-files --others --exclude-standard | head -n 40 | while IFS= read -r f; do
            echo; echo "New file: $f"; head -c 4000 -- "$f" 2>/dev/null; echo
          done
        fi
      } | head -c 60000 | "$c" -p --model haiku --tools "" --no-session-persistence --setting-sources "" \
        "Write the git commit message for these changes. First line: a concise imperative subject (max 72 characters). If the change has several parts, add a blank line and 1-4 short '- ' bullets. Follow the language and conventions of the recent subjects. Output ONLY the commit message: no quotes, no code fences, no preamble." 2>/dev/null`;
    cx.spawn(async (cx) => {
      try {
        const claude = await exec("sh", ["-c", 'command -v claude || echo "$1/.local/bin/claude"', "c", home()]);
        const r = await exec("sh", ["-c", script, "sum", gitBin ?? "git", claude.stdout.trim() || "claude", mode], { cwd: this.root, timeout: 120000 });
        const msg = r.stdout.replace(/^```[a-z]*\n?|```\s*$/g, "").trim();
        if (r.code !== 0 || !msg) throw new Error(r.stderr?.trim() || "Claude returned nothing (is Claude Code logged in?)");
        this.input.set_value(msg);
        this.message = msg;
        this.flash(`✨ Summarized ${mode === "staged" ? "staged" : "all"} changes`, cx, "info");
      } catch (e) {
        this.flash(`AI Summary failed: ${String(e.message ?? e).slice(0, 160)}`, cx, "error");
      }
      this.summarizing = false;
      cx.notify();
    });
  }

  pull(cx) { this.act("Pull", [this.netGit(["pull", "--no-edit"])], cx); }
  push(cx) {
    const i = this.info;
    if (!i.upstream) {
      const remote = i.remotes?.includes("origin") ? "origin" : i.remotes?.[0];
      if (!remote) return this.flash("No remote to push to (git remote add …)", cx);
      return this.act("Publish", [this.netGit(["push", "-u", remote, "HEAD"])], cx);
    }
    this.act("Push", [this.netGit(["push"])], cx);
  }
  sync(cx) { this.act("Sync", [this.netGit(["pull", "--no-edit"]), this.netGit(["push"])], cx); }
  fetch(cx) { this.act("Fetch", [this.netGit(["fetch", "--prune"])], cx); }

  openDiff(file) {
    const diff = { root: this.root, on: this.on, path: file.path, orig: file.orig ?? null, staged: Boolean(file.staged), untracked: Boolean(file.untracked), conflict: Boolean(file.conflict), letter: file.letter };
    // The layout's "diff-stage" block (above the terminals) shows it: its size is a
    // layout weight (diff 7 : terminals 3 by default) and Herdr keeps your drag.
    // Each space keeps its own open diff (shared "jayson-git.open": space -> {diff, at});
    // the stage shows the active space's and hides itself where there is none.
    const space = activeSpace();
    if (!space) return;
    setShared(OPEN_KEY, { ...openDiffs(), [space]: { diff, at: Date.now() } });
    run("layout.show", { id: "diff-stage" });
  }

  // ---------- diff pane ----------

  initDiff(diff, cx) {
    this.rows = []; this.width = 300; this.at = 0; this.shownFor = null;
    if (this.isStage) {
      // Follow space switches: show this space's diff, or hide the stage.
      this.syncStage(cx);
      cx.timer.every(300, (cx) => this.syncStage(cx));
      return;
    }
    if (!diff) { this.loadingDiff = false; this.diff = {}; this.diffError = "Click a changed file in Source Control."; return; }
    this.loadDiff(diff, cx);
  }

  syncStage(cx) {
    const space = activeSpace();
    // Forget diffs of spaces that are gone.
    const all = openDiffs(), live = new Set(spaces().map((s) => s.id));
    if (Object.keys(all).some((k) => !live.has(k))) setShared(OPEN_KEY, Object.fromEntries(Object.entries(all).filter(([k]) => live.has(k))));
    const want = space ? all[space] : null;
    const hidden = Boolean(findNode(layout(), "diff-stage")?.hidden);
    if (want) {
      if (hidden) run("layout.show", { id: "diff-stage" });
      if (this.shownFor !== space || want.at !== this.at) { this.shownFor = space; this.at = want.at; this.loadDiff(want.diff, cx); }
    } else if (!hidden) run("layout.hide", { id: "diff-stage" });
  }

  closeStage() {
    const space = activeSpace(), all = { ...openDiffs() };
    if (space) delete all[space];
    setShared(OPEN_KEY, all);
    run("layout.hide", { id: "diff-stage" });
  }

  loadDiff(d, cx) {
    this.diff = d; this.diffError = null; this.rows = []; this.loadingDiff = true;
    const want = d;
    cx.spawn(async (cx) => {
      let lines;
      try {
        if (d.untracked) {
          const text = await readTextFile(`${d.root}/${d.path}`, { on: d.on }).catch(() => null);
          if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
          else if (text.includes("\0")) lines = ["Binary file"];
          else { const ls = text.replace(/\n$/, "").split("\n"); lines = [`@@ -0,0 +1,${ls.length} @@ new file`, ...ls.slice(0, MAX_DIFF).map((l) => `+${l}`)]; }
        } else {
          // Whole file as context, so both sides read as the full file (like Cursor).
          const args = [...READ, "diff", "--no-ext-diff", "--no-color", "-M", "-U100000", ...(d.staged ? ["--cached"] : []), "--", d.path, ...(d.orig ? [d.orig] : [])];
          const r = await ok(args, { cwd: d.root, on: d.on });
          const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
          lines = first < 0 ? [/Binary files/.test(r.stdout) ? "Binary file changed" : r.stdout.trim() ? all.filter((l) => !l.startsWith("diff --git") && !l.startsWith("index ")).join(" · ") || "No text changes" : "No changes"] : all.slice(first);
        }
      } catch (e) { lines = []; this.diffError = String(e.message ?? e); }
      if (this.diff !== want) return;
      const cut = lines.slice(0, MAX_DIFF).map((l) => l.length > 2000 ? l.slice(0, 2000) + "… (line truncated)" : l);
      if (lines.length > MAX_DIFF) cut.push(`… ${lines.length - MAX_DIFF} more lines not shown`);
      this.rows = diffRows(cut);
      this.pairs = splitRows(this.rows);
      this.width = Math.max(300, ...this.rows.map((r) => (r.text.length + 1) * 7 + 90));
      this.loadingDiff = false;
      cx.notify();
    });
  }

  renderDiff(cx) {
    const t = theme(), d = this.diff ?? {};
    const add = this.rows.filter((r) => r.kind === "+").length, del = this.rows.filter((r) => r.kind === "-").length;
    const row = ({ kind, a, b, text }) => {
      if (kind === "@") return div().w_full().h(20).px(12).flex_none().flex().items_center().truncate().bg(t.raised).text_color(t.dim).child(text);
      return h_flex().w_full().h(20).flex_none().items_center()
        .when(kind === "+", (e) => e.bg(t.ansi2 + "22")).when(kind === "-", (e) => e.bg(t.ansi1 + "22"))
        .child(div().w(36).flex_none().text_right().text_color(t.dim).child(a === undefined ? "" : String(a)))
        .child(div().w(36).flex_none().text_right().text_color(t.dim).child(b === undefined ? "" : String(b)))
        .child(div().w(18).flex_none().text_center().text_color(kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : t.dim).child(kind === "+" || kind === "-" ? kind : ""))
        .child(div().flex_1().min_w(0).truncate().text_color(kind === "" ? t.muted : t.foreground).child(text));
    };
    const name = (d.path ?? "").split("/").pop();
    return v_flex().id("git-diff").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(34).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(11).font_semibold().text_color(letterColor(d.letter, t)).child(d.letter ?? ""))
        .child(div().font_semibold().child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`${d.orig ? d.orig + " → " : ""}${d.path ?? ""}`))
        .child(div().text_size(11).text_color(t.dim).child(d.untracked ? "Untracked" : d.staged ? "Staged" : d.conflict ? "Conflict" : "Working Tree"))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .child(div().id("diff-reload").px(6).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.loadDiff(this.diff, cx)).child("⟳"))
        .when(this.isStage, (e) => e.child(div().id("diff-close").px(6).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.closeStage()).child("✕"))))
      .child(this.sideBySide(t, d));
  }

  // Before (left) | After (right), aligned; changed lines tinted, fillers striped,
  // and a strip on the right edge marking where the changes are in the file.
  sideBySide(t, d) {
    const pairs = this.pairs ?? [];
    const red = t.ansi1, green = t.ansi2;
    const side = (s, right) => {
      if (!s) return div().flex_1().min_w(0).h(20).bg(t.raised + "66");
      const tint = s.kind === "-" ? red : s.kind === "+" ? green : null;
      return h_flex().flex_1().min_w(0).h(20).items_center()
        .when(Boolean(tint), (e) => e.bg(tint + "24"))
        .child(div().w(3).h_full().flex_none().when(Boolean(tint), (e) => e.bg(tint)))
        .child(div().w(38).pr(6).flex_none().text_right().text_color(tint ?? t.dim).child(s.n === undefined ? "" : String(s.n)))
        .child(div().w(14).flex_none().text_color(tint ?? t.dim).child(s.kind === "-" ? "−" : s.kind === "+" ? "+" : ""))
        // Code in IDE colors; unchanged lines a little dimmer.
        .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().when(!s.kind, (e) => e.opacity(0.78))
          .children(tokens(s.text, d.path).map((k) => div().flex_none().whitespace_nowrap().text_color(SYNTAX[k.kind] ?? t.foreground).when(k.kind === "comment", (e) => e.italic()).child(k.text))));
    };
    const row = (p) => {
      if (p.hunk !== undefined) return div().w_full().h(20).px(12).flex_none().flex().items_center().truncate().bg(t.raised).text_color(t.dim).child(p.hunk);
      if (p.note !== undefined) return div().w_full().h(20).px(12).flex_none().flex().items_center().truncate().text_color(t.dim).child(p.note);
      return h_flex().w_full().h(20).flex_none()
        .child(side(p.L, false))
        .child(div().w(1).h_full().flex_none().bg(t.border))
        .child(side(p.R, true));
    };
    const labels = d.untracked ? ["Before · (new file)", "After · working tree"]
      : d.staged ? ["Before · HEAD", "After · staged"] : ["Before · HEAD / staged", "After · working tree"];
    // Overview ticks: one per run of changed rows, at its place in the file.
    const ticks = [];
    for (let i = 0; i < pairs.length; i++) {
      if (!pairs[i].change) continue;
      let j = i; while (j + 1 < pairs.length && pairs[j + 1].change) j++;
      const kinds = pairs.slice(i, j + 1);
      const color = kinds.some((p) => p.L) && kinds.some((p) => p.R) ? t.ansi3 : kinds.some((p) => p.R) ? green : red;
      ticks.push({ top: i / Math.max(1, pairs.length), h: (j - i + 1) / Math.max(1, pairs.length), color });
      i = j;
      if (ticks.length > 300) break;
    }
    const changes = ticks.length;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(24).flex_none().border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(div().flex_1().px(12).flex().items_center().child(labels[0]))
        .child(div().w(1).h_full().bg(t.border))
        .child(div().flex_1().px(12).flex().items_center().justify_between()
          .child(labels[1]).child(div().text_color(t.ansi3).child(changes ? `${changes} change${changes > 1 ? "s" : ""}` : ""))))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(12)
        .child(div().absolute().top(0).bottom(0).left(0).right(10)
          .child(v_virtual_list("git-diff-rows", pairs.length, 20, (i) => String(i),
            (range) => pairs.slice(range.start, range.end).map(row)).size_full()))
        .child(Scrollbar.vertical("git-diff-rows").viewport_from_layout().absolute().inset_0())
        .child(div().absolute().top(0).bottom(0).right(0).w(8).bg(t.raised + "88")
          .children(ticks.map((k) => div().absolute().left(1).right(1).top(`${(k.top * 100).toFixed(2)}%`).h(`${Math.max(0.6, k.h * 100).toFixed(2)}%`).min_h(2).rounded(1).bg(k.color))))
        .when(this.loadingDiff || Boolean(this.diffError), (e) => e.child(div().absolute().top(8).px(12).text_color(this.diffError ? t.ansi1 : t.dim).child(this.diffError ?? "Loading diff…"))));
  }

  // ---------- confirm dialog ----------

  discard() {
    const p = props(), c = p.confirm;
    if (this.running) return;
    this.running = true;
    const tracked = c.files.filter((f) => !f.untracked).map((f) => f.path), untracked = c.files.filter((f) => f.untracked).map((f) => f.path);
    (async () => {
      try {
        if (tracked.length) await ok(["restore", "--worktree", "--", ...tracked], { cwd: c.root, on: c.on });
        if (untracked.length) await ok(["clean", "-f", "-q", "--", ...untracked], { cwd: c.root, on: c.on });
      } catch (e) { setShared("jayson-git.error", { text: `Discard failed: ${e.message ?? e}`, at: Date.now() }); }
      finally { setShared("jayson-git.ping", Date.now()); closeOverlay(p.overlay); }
    })();
  }

  renderConfirm() {
    const t = theme(), c = props()?.confirm ?? {};
    const button = (id, label, bg, fg, border, onClick) =>
      h_flex().id(id).h(30).px(14).items_center().rounded(7).border_1().border_color(border).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex().id("git-confirm").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.discard();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(13)
      .child(div().text_size(15).font_semibold().text_color(t.foreground).truncate().child(c.title ?? "Discard changes?"))
      .child(div().flex_1().min_h(0).text_color(t.muted).child(c.detail ?? ""))
      .child(h_flex().justify_end().gap(8).text_size(12)
        .child(button("git-no", "Cancel", t.raised, t.foreground, t.input, () => closeOverlay(props().overlay)))
        .child(button("git-yes", "Discard", t.ansi1, t.background, t.ansi1, () => this.discard())));
  }

  // ---------- panel: view ----------

  button(id, label, onClick, { primary = false, disabled = false, title = null } = {}, t) {
    return h_flex().id(id).h(26).px(9).gap(5).items_center().justify_center().rounded(6).text_size(12)
      .bg(primary && !disabled ? t.solid : t.raised).text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
      .border_1().border_color(primary && !disabled ? t.solid : t.border)
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => onClick(cx)))
      .child(label);
  }

  icon(id, label, onClick, t, color) {
    return div().id(id).w(20).h(20).flex().items_center().justify_center().rounded(5).text_size(13).text_color(color ?? t.muted).cursor_pointer()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
  }

  section(key, title, files, actions, t, out) {
    if (!files.length) return;
    const open = !this.collapsed[key], hid = `sec-${key}`;
    out.push(h_flex().id(hid).h(26).flex_none().pl(4).pr(6).gap(4).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_hover((h, cx) => { const v = h ? hid : this.hover === hid ? null : this.hover; if (v !== this.hover) { this.hover = v; cx.notify(); } })
      .on_click((_e, cx) => { this.collapsed[key] = open; cx.notify(); })
      .child(svg(`${ASSET}/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().flex_1().text_size(11).font_semibold().text_color(t.muted).child(title.toUpperCase()))
      .when(this.hover === hid, (e) => e.children(actions))
      .child(div().px(6).h(16).flex().items_center().rounded(8).bg(t.raised).text_size(10).text_color(t.muted).child(String(files.length))));
    if (!open) return;
    for (const f of files) {
      const rid = `${key}-${f.path}`, parts = f.path.split("/"), name = parts.pop(), hov = this.hover === rid;
      const btns = [];
      if (key === "staged") btns.push(this.icon(`${rid}-unstage`, "−", (cx) => this.unstage([f], cx), t));
      else {
        if (key === "changes") btns.push(this.icon(`${rid}-discard`, "↶", () => this.askDiscard([f]), t));
        btns.push(this.icon(`${rid}-stage`, "+", (cx) => this.stage([f], cx), t));
      }
      out.push(h_flex().id(rid).h(24).flex_none().pl(22).pr(6).gap(6).items_center().rounded(6).cursor_pointer()
        .bg(hov ? t.hover : "#00000000")
        .on_hover((h, cx) => { const v = h ? rid : this.hover === rid ? null : this.hover; if (v !== this.hover) { this.hover = v; cx.notify(); } })
        .on_click((_e, cx) => this.openDiff(f))
        .child(div().flex_none().max_w(200).truncate().text_color(f.letter === "D" ? t.muted : t.foreground).when(f.letter === "D", (e) => e.line_through()).child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(f.orig ? `← ${f.orig}` : parts.join("/")))
        .when(hov, (e) => e.children(btns))
        .child(div().w(12).flex_none().text_center().text_size(11).font_semibold().text_color(letterColor(f.letter, t)).child(f.letter)));
    }
  }

  renderPanel(cx) {
    const ping = shared("jayson-git.ping");
    if (ping !== this.ping) { this.ping = ping; this.refresh(cx); }
    const err = shared("jayson-git.error");
    if (err && err.at !== this.errAt) { this.errAt = err.at; if (Date.now() - err.at < 10000) this.flash(err.text, cx); }
    if (this.key() !== this.context) this.refresh(cx);
    const t = theme(), i = this.info ?? {};
    const total = this.staged.length + this.changes.length + this.merge.length;

    const top = h_flex().h(36).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().text_color(t.muted).child("⎇"))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(this.root ? (i.branch === "(detached)" ? `detached ${String(i.oid ?? "").slice(0, 7)}` : i.branch ?? "…") : "Source Control"))
      .when(Boolean(this.root && i.upstream), (e) => e.child(div().text_size(11).text_color(i.behind || i.ahead ? t.foreground : t.dim).child(`↓${i.behind} ↑${i.ahead}`)))
      .when(Boolean(this.root), (e) => e
        .child(this.icon("git-fetch", "⟳", (cx) => this.fetch(cx), t))
        .child(this.button("git-pull", "↓ Pull", (cx) => this.pull(cx), { disabled: Boolean(this.busy) || !i.upstream }, t))
        .child(this.button("git-push", "↑ Push", (cx) => this.push(cx), { disabled: Boolean(this.busy) }, t)));

    if (!this.root) {
      return v_flex().id("git").size_full().min_h(0).rounded(10).overflow_hidden().border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(13).child(top)
        .child(v_flex().p(16).gap(6).text_color(t.dim)
          .child(div().child(this.error ? "Git error" : this.notRepo ? "Not a git repository" : this.loading ? "Loading…" : "No folder"))
          .child(div().text_size(12).child(this.error ?? (this.notRepo ? `The focused pane's folder isn't inside a git repo.` : "")))
          .when(this.notRepo, (e) => e.child(div().text_size(12).child("Focus a terminal inside a repo, or run `git init`."))));
    }

    const has = Boolean(this.message.trim());
    let label, action, disabled = Boolean(this.busy);
    if (this.busy) { label = `${this.busy}…`; action = () => {}; }
    else if (total && (has || this.staged.length)) { label = this.staged.length ? "✓ Commit" : "✓ Commit All"; action = (cx) => this.commit(cx); disabled = !has; }
    else if (!i.upstream && i.hasHead) { label = "☁ Publish Branch"; action = (cx) => this.push(cx); }
    else if (i.ahead && i.behind) { label = `⇅ Sync Changes ${i.behind}↓ ${i.ahead}↑`; action = (cx) => this.sync(cx); }
    else if (i.behind) { label = `↓ Pull ${i.behind}`; action = (cx) => this.pull(cx); }
    else if (i.ahead) { label = `↑ Push ${i.ahead}`; action = (cx) => this.push(cx); }
    else { label = total ? "✓ Commit" : "✓ Up to date"; action = (cx) => this.commit(cx); disabled = !total || !has; }

    const commitBox = v_flex().flex_none().p(10).gap(8).border_b(1).border_color(t.border)
      .child(div().id("git-message").w_full().px(8).py(6).rounded(7).border_1().border_color(this.typing ? t.accent : t.input).bg(t.surface).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => { if (e.keystroke === "cmd-enter" || e.keystroke === "ctrl-enter") { cx.stop_propagation(); this.commit(cx); } })
        .child(h_flex().w_full().items_start().gap(4)
          .child(div().flex_1().min_w(0).child(Textarea.new(this.input).w_full().text_size(13).text_color(t.foreground)))
          // ✨ AI Summary (writes the message from the diff)
          .child(div().id("git-ai").flex_none().h(22).px(5).flex().items_center().gap(3).rounded(5).text_size(12)
            .tooltip(this.summarizing ? "Writing the commit message…" : "AI Summary: write the commit message from your changes")
            .text_color(this.summarizing ? t.accent : t.muted)
            .when(!this.summarizing, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.summarize(cx); })
            .when(this.summarizing, (e) => e.child(div().text_size(11).frames(["·", "✢", "✳", "✶", "✻", "✽"], 150).child("✻")))
            .when(!this.summarizing, (e) => e.child("✨")))))
      .child(h_flex().id("git-main").w_full().h(30).items_center().justify_center().rounded(7).text_size(13).font_semibold()
        .bg(disabled ? t.raised : t.accent).text_color(disabled ? t.dim : t.accent_foreground)
        .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
        .child(label))
      .when(Boolean(this.note), (e) => e.child(div().text_size(11).text_color(this.note.level === "error" ? t.ansi1 : t.ansi2).child(this.note.text)));

    const rows = [];
    this.section("merge", "Merge Changes", this.merge, [this.icon("merge-stage-all", "+", (cx) => this.stage(this.merge, cx), t)], t, rows);
    this.section("staged", "Staged Changes", this.staged, [this.icon("staged-unstage-all", "−", (cx) => this.unstageAll(cx), t)], t, rows);
    this.section("changes", "Changes", this.changes, [
      this.icon("changes-discard-all", "↶", () => this.askDiscard(this.changes), t),
      this.icon("changes-stage-all", "+", (cx) => this.stageAll(cx), t)], t, rows);

    const bulk = h_flex().flex_none().px(10).pt(8).gap(6)
      .child(this.button("git-stage-all", "+ Stage All", (cx) => this.stageAll(cx), { disabled: !this.changes.length && !this.merge.length || Boolean(this.busy) }, t))
      .child(this.button("git-unstage-all", "− Unstage All", (cx) => this.unstageAll(cx), { disabled: !this.staged.length || Boolean(this.busy) }, t));

    return v_flex().id("git").size_full().min_h(0).rounded(10).overflow_hidden().border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(13)
      .child(top).child(commitBox).when(total > 0, (e) => e.child(bulk))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("git-list").absolute().inset_0().overflow_y_scroll().p(6).children(rows)
          .when(!total, (e) => e.child(div().p(8).text_color(t.dim).child(this.loading && !this.info.branch ? "Loading…" : "No changes")))
          .when(Boolean(this.limited), (e) => e.child(div().p(8).text_size(11).text_color(t.dim).child(`Showing the first ${MAX_FILES} files per section`))))
        .child(Scrollbar.vertical("git-list").absolute().inset_0()));
  }

  render(cx) {
    if (this.role === "confirm") return this.renderConfirm();
    if (this.role === "diff") return this.renderDiff(cx);
    return this.renderPanel(cx);
  }
}
