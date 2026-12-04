// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, closeOverlay, props, exec, hc, theme, shared, setShared, watchFolder, window, layout, pickFolder, nextCommand, home } from "herdr";

// ── Folders (Jayson) ─────────────────────────────────────────────
// Spaces can live in named folders. Kept in shared state "space.folders":
// { list: [{ id, name }], of: { spaceId: folderId } }.
const FOLDERS = "space.folders";
function folderData() {
  const d = shared(FOLDERS) ?? {};
  return { list: [...(d.list ?? [])], of: { ...(d.of ?? {}) } };
}
// Taken out of a folder on purpose: remembered as "__none" so auto-placing by path
// doesn't put it back.
function assignFolder(spaceId, folderId) {
  const d = folderData();
  d.of[spaceId] = folderId || "__none";
  setShared(FOLDERS, d);
}
// The Jayson_workSpace folder knows its path on disk, and the repos it starts with.
// The starter folder, under whoever's home this runs in.
const jaysonPath = () => `${home()}/Jayson_WorkSpace`;
const inside = (path, root) => Boolean(path && root) && (path === root || path.startsWith(root + "/"));
// A space never placed yet goes to the folder whose path holds where it is.
function autoPlace(sp, ps) {
  const d = folderData();
  const withPath = d.list.filter((f) => f.path);
  if (!withPath.length) return;
  let changed = false;
  for (const s of sp) {
    if (s.id in d.of || s.machine) continue;
    const at = place(s, ps);
    const f = withPath.find((x) => inside(at, x.path));
    if (f) { d.of[s.id] = f.id; changed = true; }
  }
  if (changed) setShared(FOLDERS, d);
}
function newFolder(name, spaceId) {
  const d = folderData();
  const id = "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  d.list.push({ id, name: name.trim() || "New folder" });
  if (spaceId) d.of[spaceId] = id;
  setShared(FOLDERS, d);
}
function renameFolder(id, name) {
  const d = folderData();
  const f = d.list.find((x) => x.id === id);
  if (f && name.trim()) f.name = name.trim();
  setShared(FOLDERS, d);
}
function deleteFolder(id) {
  const d = folderData();
  d.list = d.list.filter((x) => x.id !== id);
  for (const [s, f] of Object.entries(d.of)) if (f === id) d.of[s] = "__none";
  setShared(FOLDERS, d);
}
function moveFolder(id, by) {
  const d = folderData();
  const i = d.list.findIndex((x) => x.id === id), j = i + by;
  if (i < 0 || j < 0 || j >= d.list.length) return;
  [d.list[i], d.list[j]] = [d.list[j], d.list[i]];
  setShared(FOLDERS, d);
}
// The active space's left bar (the same blue as the usage bars).
const ACTIVE_BLUE = "#3b82f6";
const FOLDER_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    const p = props();
    if (p?.menu) return;
    if (p?.prompt) {
      this.text = p.value ?? "";
      this.input = InputState.new({ value: this.text });
      if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
      this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
      this.input.on("submit", () => this.submitPrompt());
      this.input.focus();
      cx.timer.after(600, () => this.input.focus());
      this.handle = cx.focus_handle();
      return;
    }
    this.closedFolders = new Set(JSON.parse(localStorage.getItem("folders.closed") ?? "[]"));
    // Cmd-Shift-↑ / Cmd-Shift-↓ (keys.json: jayson-spaces.prev / .next) walk the spaces in
    // sidebar order: each folder's spaces, then 未分類.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "next" || c === "prev") this.step(c === "next" ? 1 : -1);
        else if (c === "tabnext" || c === "tabprev") this.tabStep(c === "tabnext" ? 1 : -1);
        else if (c === "closetab") this.closeTab();
        else if (c === "folderprev") this.folderStep(-1);
        cx.notify();
      }
    });
    this.overFolder = null;
    this.lastIn = {}; // folder id (or "__loose") -> the space last active in it
    // First run: start with one folder.
    if (shared(FOLDERS) == null) setShared(FOLDERS, { list: [{ id: "f-jayson", name: "Jayson_workSpace", path: jaysonPath() }], of: {} });
    // Jayson_workSpace knows its path: spaces opened under it land in it.
    const d0 = folderData();
    const jf = d0.list.find((f) => f.id === "f-jayson");
    if (jf && !jf.path) { jf.path = jaysonPath(); setShared(FOLDERS, d0); }
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    // A space asked for from a folder's +: the first new local one joins that folder,
    // wherever its picked path is.
    if (this.pendingFolder) {
      const pf = this.pendingFolder;
      const fresh = sp.find((s) => !s.machine && !pf.before.has(s.id));
      if (fresh) { assignFolder(fresh.id, pf.folderId); this.pendingFolder = null; }
      else if (now - pf.at > 10000) this.pendingFolder = null;
    }
    autoPlace(sp, panes());
    // The space last used in each folder (未分類 too), for Cmd-Shift-P.
    const act = sp.find((s) => s.active);
    if (act) { const d = folderData(); this.lastIn[d.list.some((f) => f.id === d.of[act.id]) ? d.of[act.id] : "__loose"] = act.id; }
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        await Promise.all(keys.map((key) => this.check(key, cx)));
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await Promise.all([
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      ]);
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await Promise.all([
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      ]);
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "jayson-spaces", kind: "popup", width: 220, height: 320, props: { menu: "space", id: w.id } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : this.foldered(rows, draw, t, collapsed);
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) return [head];
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      return [cell(head), ...guidance, ...(folded ? [] : mine.length ? this.foldered(mine, draw, t, collapsed) : [loading(m) ? loadingRow(m) : cell(empty)])];
    });
  }

  // Space ids as the sidebar lists them: folders in order, then the loose ones.
  // A worktree row follows the space it sits under.
  navIds() {
    const d = folderData();
    const known = new Set(d.list.map((f) => f.id));
    const buckets = new Map(d.list.map((f) => [f.id, []]));
    const loose = [];
    let cur = null;
    for (const r of this.ordered()) {
      if (!r.tree) cur = known.has(d.of[r.w.id]) ? d.of[r.w.id] : null;
      (cur ? buckets.get(cur) : loose).push(r.w.id);
    }
    return [...d.list.flatMap((f) => buckets.get(f.id)), ...loose];
  }

  // One space up or down the list; stops at the ends. Opens a folded folder it lands in.
  step(dir) {
    const ids = this.navIds();
    if (!ids.length) return;
    const i = ids.indexOf(spaces().find((s) => s.active)?.id);
    const j = i < 0 ? 0 : i + dir;
    if (j < 0 || j >= ids.length) return;
    const folder = folderData().of[ids[j]];
    if (folder && this.closedFolders.delete(folder)) localStorage.setItem("folders.closed", JSON.stringify([...this.closedFolders]));
    run("space.select", { id: ids[j] });
  }

  // Cmd-Shift-P (keys.json: jayson-spaces.folderprev): to the folder above the one you are
  // in, from 未分類 up through the folders, then round to 未分類 again. Empty folders are
  // skipped; it lands on the space you last used there, else the folder's first.
  folderStep(dir) {
    const d = folderData();
    const known = new Set(d.list.map((f) => f.id));
    const groups = [...d.list.map((f) => f.id), "__loose"];
    const ids = this.navIds();
    const of = (id) => (known.has(d.of[id]) ? d.of[id] : "__loose");
    const members = (g) => ids.filter((id) => of(id) === g);
    const cur = spaces().find((s) => s.active);
    let i = groups.indexOf(cur ? of(cur.id) : "__loose");
    for (let n = 0; n < groups.length - 1; n++) {
      i = (i + dir + groups.length) % groups.length;
      const m = members(groups[i]);
      if (!m.length) continue;
      const to = m.includes(this.lastIn[groups[i]]) ? this.lastIn[groups[i]] : m[0];
      if (this.closedFolders.delete(groups[i])) localStorage.setItem("folders.closed", JSON.stringify([...this.closedFolders]));
      run("space.select", { id: to });
      return;
    }
  }

  // Cmd-Shift-← / Cmd-Shift-→: the active space's tabs (1, 2, 3, …). Past the last tab, a new one.
  // Cmd-Shift-Backspace: close the tab you are on; on the last one, the whole space
  // (no question asked, like the X).
  closeTab() {
    const s = spaces().find((x) => x.active);
    if (!s) return;
    const tab = (s.tabs ?? []).find((x) => x.active);
    if ((s.tabs ?? []).length > 1 && tab) run("tab.close", { id: tab.id, confirmed: true });
    else run("space.close", { id: s.id, confirmed: true });
  }


  tabStep(dir) {
    const s = spaces().find((x) => x.active);
    if (!s) return;
    const tabs = (s.tabs ?? []).filter((x) => !x.settled);
    const i = tabs.findIndex((x) => x.active);
    const j = i + dir;
    if (j >= 0 && j < tabs.length) run("tab.select", { id: tabs[j].id });
    else if (dir > 0) run("tab.new", { space: s.id });
  }

  // ── Folders ───────────────────────────────────────────────────
  // Rows split into the person's folders (in their order), then the loose ones.
  // A worktree row follows the space it sits under.
  foldered(rows, draw, t, collapsed) {
    const d = folderData();
    if (collapsed || !d.list.length) return rows.map(draw);
    const known = new Set(d.list.map((f) => f.id));
    const buckets = new Map(d.list.map((f) => [f.id, []]));
    const loose = [];
    let cur = null;
    for (const r of rows) {
      if (!r.tree) cur = known.has(d.of[r.w.id]) ? d.of[r.w.id] : null;
      (cur ? buckets.get(cur) : loose).push(r);
    }
    const out = [];
    for (const f of d.list) {
      const mine = buckets.get(f.id);
      const open = !this.closedFolders.has(f.id);
      out.push(this.folderHead(f, mine, open, t));
      if (!open) continue;
      const inner = mine.length
        ? mine.map(draw)
        : [div().h(24).px(8).flex().items_center().text_size(11).text_color(t.dim).child("拖曳 space 到這裡")];
      out.push(v_flex().flex_none().ml(17).pl(5).mb(4).border_l(1).border_color(t.border).children(inner));
    }
    if (loose.length) {
      out.push(this.looseHead(t));
      out.push(...loose.map((r) => draw({ ...r, loose: true })));
    }
    return out;
  }

  looseHead(t) {
    const drop = this.pressed !== null && this.overFolder === "__loose";
    return h_flex().id("folder-loose").h(24).mt(4).flex_none().px(8).items_center().rounded(6)
      .text_size(10.5).text_color(t.dim)
      .when(drop, (el) => el.bg(t.accent + "22").text_color(t.accent))
      .on_mouse_move((_e, cx) => {
        if (this.pressed !== null && this.overFolder !== "__loose") { this.overFolder = "__loose"; this.over = null; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed !== null) assignFolder(this.pressed, null);
        this.pressed = null; this.over = null; this.overFolder = null; cx.notify();
      })
      .child("未分類");
  }

  folderHead(f, mine, open, t) {
    const top = mine.reduce((m, r) => ((FOLDER_RANK[r.w.status] ?? 0) > (FOLDER_RANK[m] ?? 0) ? r.w.status : m), null);
    const drop = this.pressed !== null && this.overFolder === f.id;
    const hasActive = mine.some((r) => r.w.active);
    return h_flex().id(`folder-${f.id}`).h(28).flex_none().px(6).gap(6).items_center().rounded(7)
      .text_size(12.5).cursor_pointer()
      .when(drop, (el) => el.bg(t.accent + "26").border_1().border_color(t.accent))
      .when(!drop, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_move((_e, cx) => {
        if (this.pressed !== null && this.overFolder !== f.id) { this.overFolder = f.id; this.over = null; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed !== null) {
          assignFolder(this.pressed, f.id);
          this.closedFolders.delete(f.id);
        } else {
          this.closedFolders.has(f.id) ? this.closedFolders.delete(f.id) : this.closedFolders.add(f.id);
        }
        localStorage.setItem("folders.closed", JSON.stringify([...this.closedFolders]));
        this.pressed = null; this.over = null; this.overFolder = null;
        cx.notify();
      })
      .on_mouse_down("right", () => openOverlay({ mod: "jayson-spaces", kind: "popup", width: 210, height: 220, props: { menu: "folder", id: f.id } }))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
      .child(svg("mods/workspace-chrome/folder.svg").size(14).flex_none().text_color(t.accent))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(hasActive || open ? t.foreground : t.muted).child(f.name))
      .when(!open && top && top !== "idle", (el) => el.child(div().size(6).rounded(3).flex_none().bg(t[top] ?? t.dim)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(mine.filter((r) => !r.tree).length)))
      // +: pick a folder (the system picker); a new terminal space opens there and
      // lands in this folder, even when the picked path is outside it.
      .when(Boolean(f.path), (el) => el.child(div().id(`folder-add-${f.id}`).size(20).flex_none().flex().items_center().justify_center().rounded(5)
        .text_color(t.dim).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("選擇資料夾，開新 Terminal")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_up("left", (_e, cx) => {
          cx.stop_propagation();
          this.pressed = null; this.over = null; this.overFolder = null;
          this.closedFolders.delete(f.id);
          localStorage.setItem("folders.closed", JSON.stringify([...this.closedFolders]));
          cx.notify();
          cx.spawn(async (cx) => {
            let picked = null;
            try { picked = await pickFolder({ prompt: "開啟" }); } catch {}
            if (!picked) return;
            this.pendingFolder = { folderId: f.id, before: new Set(spaces().map((s) => s.id)), at: Date.now() };
            run("space.new", { folder: picked, machine: "" });
            cx.notify();
          });
        })
        .child(svg("mods/workspace-chrome/plus.svg").size(12))));
  }

  menuItem(t, id, label, action, opts = {}) {
    return h_flex().id(id).h(29).px(8).gap(8).rounded(6).items_center().flex_none()
      .text_color(opts.danger ? t.blocked : t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => { closeOverlay(props().overlay); action(); })
      .child(opts.icon ? svg(`mods/workspace-chrome/${opts.icon}.svg`).size(13).flex_none().text_color(opts.danger ? t.blocked : t.muted) : div().w(13).flex_none())
      .child(div().flex_1().truncate().child(label))
      .when(Boolean(opts.check), (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none()));
  }

  renderMenu(t) {
    const p = props();
    const d = folderData();
    const label = (s) => div().px(8).pt(4).pb(4).text_size(10.5).text_color(t.dim).child(s);
    const sep = () => div().h(1).my(4).mx(4).bg(t.border).flex_none();
    const items = [];
    if (p.menu === "space") {
      const cur = d.of[p.id] ?? null;
      items.push(label("移動到資料夾"));
      for (const f of d.list) items.push(this.menuItem(t, `mv-${f.id}`, f.name, () => assignFolder(p.id, f.id), { icon: "folder", check: cur === f.id }));
      if (cur) items.push(this.menuItem(t, "mv-none", "移出資料夾", () => assignFolder(p.id, null), { icon: "x" }));
      items.push(this.menuItem(t, "mv-new", "新資料夾…", () => this.openPrompt("new", { space: p.id }), { icon: "folder-plus" }));
      items.push(sep());
      items.push(this.menuItem(t, "sp-rename", "重新命名 Space", () => run("space.rename", { id: p.id }), { icon: "square-pen" }));
      items.push(this.menuItem(t, "sp-more", "更多選項…", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: p.id } } }), { icon: "layers" }));
    } else if (p.menu === "folder") {
      const f = d.list.find((x) => x.id === p.id);
      if (f) {
        const i = d.list.indexOf(f);
        items.push(label(f.name));
        items.push(this.menuItem(t, "fd-rename", "重新命名", () => this.openPrompt("rename", { folder: f.id, value: f.name }), { icon: "square-pen" }));
        if (i > 0) items.push(this.menuItem(t, "fd-up", "上移", () => moveFolder(f.id, -1), { icon: "chevron-left" }));
        if (i < d.list.length - 1) items.push(this.menuItem(t, "fd-down", "下移", () => moveFolder(f.id, 1), { icon: "chevron-right" }));
        items.push(sep());
        items.push(this.menuItem(t, "fd-del", "刪除資料夾（保留 spaces）", () => deleteFolder(f.id), { icon: "x", danger: true }));
      }
    }
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8).children(items);
  }

  openPrompt(kind, extra) {
    openOverlay({ mod: "jayson-spaces", kind: "dialog", width: 380, height: 210, props: { prompt: kind, ...extra } });
  }

  submitPrompt() {
    const p = props();
    closeOverlay(p.overlay);
    if (p.prompt === "rename") renameFolder(p.folder, this.text);
    else newFolder(this.text, p.space);
  }

  renderPrompt(t) {
    const p = props();
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("folder-prompt").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(p.prompt === "rename" ? "重新命名資料夾" : "新增資料夾"))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("名稱（例如 Jayson_workSpace）"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("fp-cancel", "取消", false, () => closeOverlay(p.overlay)))
        .child(button("fp-save", "儲存", true, () => this.submitPrompt())));
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree, loose }, t) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    // 未分類 (in no folder): a white avatar with a dark letter.
    const fill = loose ? "#e8dcc4" : color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const letter = loose ? "#5a4a32" : "#ffffff";
    const hot = this.hoverRow === w.id;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      // The space you're in is a raised card like the active tab: a lighter surface,
      // a soft shadow and a thin blue bar on its left edge.
      .when(on, (el) => el.bg(ACTIVE_BLUE + "38").border_1().border_color(ACTIVE_BLUE + "cc").shadow_sm()
        .child(div().absolute().left(-1).top(5).bottom(5).w(4).rounded(2).bg(ACTIVE_BLUE)))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && (this.over !== over || this.overFolder)) {
          this.over = over;
          this.overFolder = null;
          cx.notify();
        }
      })
      .on_mouse_up("left", (e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
          // Dropped beside a space in another folder: it joins that folder.
          assignFolder(from, folderData().of[w.id] ?? null);
        } else if (from === w.id) {
          run("space.select", { id: w.id });
          // Cmd-click: a new tab (1, 2, 3, …) in this space, shown at once.
          if (e.modifiers?.platform) run("tab.new", { space: w.id });
        }
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .on_hover((h, cx) => {
        if (h) this.hoverRow = w.id;
        else if (this.hoverRow === w.id) this.hoverRow = null;
        cx.notify();
      })
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).when(loose, a => a.border_1().border_color(t.border)).items_center().justify_center().text_size(10.5).font_bold().text_color(letter).child([...w.name][0]?.toUpperCase() ?? "?")))
          .child(div().flex_shrink(1).min_w(0).max_w(150).truncate().text_color(on ? "#ffffff" : t.foreground).when(on, (el) => el.font_semibold()).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          // How many tabs this space has.
          .child(this.tabCount(w, on, t))
          // X: close this space (Herdr asks first: not confirmed). Always there, dim;
          // brighter while the row is hovered.
          .child(div().id(`space-close-${w.id}`).size(18).flex_none().flex().items_center().justify_center().rounded(4)
            .text_color(t.dim).opacity(hot || on ? 1 : 0.45)
            .hover((s) => s.bg(t.raised).text_color(t.foreground).opacity(1)).tooltip("關閉這個 Space")
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_mouse_up("left", (_e, cx) => {
              cx.stop_propagation();
              this.pressed = null; this.over = null; this.overFolder = null;
              run("space.close", { id: w.id, confirmed: true });
              cx.notify();
            })
            .child(svg("mods/workspace-chrome/x.svg").size(11))),
      );
  }

  // A small pill: the number of tabs, neon in the space you're in.
  tabCount(w, on, t) {
    const n = (w.tabs ?? []).length;
    return h_flex().flex_none().h(16).min_w(16).px(4).items_center().justify_center().rounded(8)
      .text_size(10.5).font_semibold()
      .bg(on ? ACTIVE_BLUE + "33" : t.raised).text_color(on ? "#ffffff" : t.dim)
      .tooltip(`${n} tab${n === 1 ? "" : "s"}`)
      .child(String(n));
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    if (props()?.menu) return this.renderMenu(t);
    if (props()?.prompt) return this.renderPrompt(t);
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child(div().flex_1().child("Spaces")))
        .when(!collapsed, el => el.child(div().id("folder-new").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("新增資料夾")
          .on_click(() => this.openPrompt("new", {})).child(svg("mods/workspace-chrome/folder-plus.svg").size(14))))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always")
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.overFolder = null; cx.notify(); })
        .children(this.grouped(t, collapsed)));
  }
}
