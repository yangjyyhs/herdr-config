// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, home, exec, watchFolder, hc, appHome, readTextFile } from "herdr";

const SUBS_DIR = () => `${home()}/.local/state/claude-subagents`;

// Breathing light: a soft halo and a core that fade in and out natively (no timer).
function breath(color, size = 8, period = 1800) {
  const halo = size + 8;
  return div().relative().size(halo).flex_none().flex().items_center().justify_center()
    .child(div().absolute().top(0).left(0).size(halo).rounded(halo).bg(color + "55").loop("opacity", { from: 0, to: 1, period }))
    .child(div().size(size).rounded(size).bg(color).loop("opacity", { from: 0.35, to: 1, period }));
}


// Role badge: M for a top-level agent, Sub for one an agent started.
function roleBadge(t, sub) {
  const c = sub ? t.ansi5 : t.accent;
  return div().flex_none().px(4).h(14).rounded(3).bg(c + "22").border_1().border_color(c + "55")
    .flex().items_center().text_size(8.5).font_bold().text_color(c).child(sub ? "Sub" : "M");
}

// A row's name: the last folder of where it runs (home as ~), else null.

// Claude's mascot at work, after Claude Code's own "thinking" star (· ✢ ✳ ✶ ✻ ✽):
// the main agent bobs gently with a morphing star at its corner; a subagent is a
// small "baby Claude" that hops quicker with a tiny star beside it. All native.
const CLAUDE_ORANGE = "#D97757";
const STAR = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];
const isClaude = (p) => p?.key === "claude" || /claude/i.test(p?.name ?? "") || /claude/i.test(p?.icon ?? "");
function workingClaude(p, size = 16) {
  const box = size + 6;
  return div().relative().w(box).h(box).flex_none()
    .child(div().absolute().left(1).top(3).loop("top", { from: 4, to: 1, period: 760, easing: "ease-in-out" })
      .child(svg(p?.icon ?? "icons/claude.svg").size(size).text_color(CLAUDE_ORANGE)))
    .child(div().absolute().right(-2).top(-4).text_size(10).font_bold().text_color(CLAUDE_ORANGE).frames(STAR, 120).child("✻"));
}
function babyClaude(p) {
  return h_flex().flex_none().items_center().gap(1)
    .child(div().relative().w(12).h(14).flex_none()
      .child(div().absolute().left(1).top(5).loop("top", { from: 5, to: 0, period: 460, easing: "ease-out" })
        .child(svg(p?.icon ?? "icons/claude.svg").size(10).text_color(CLAUDE_ORANGE))))
    .child(div().w(8).text_size(8).text_color(CLAUDE_ORANGE).frames(STAR, 150).child("✻"));
}

function folderName(p) {
  if (!p) return null;
  const h = home();
  const clean = p.replace(/\/+$/, "") || "/";
  if (h && clean === h.replace(/\/+$/, "")) return "~";
  return clean.split("/").filter(Boolean).pop() || clean;
}
// A folder for a row's right side: home as ~, only the last two parts.
function shortPath(p) {
  if (!p) return "";
  const h = home();
  const s = h && (p === h || p.startsWith(h + "/")) ? "~" + p.slice(h.length) : p;
  const parts = s.split("/").filter(Boolean);
  return parts.length > 2 ? "…/" + parts.slice(-2).join("/") : s;
}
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

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// claude-opus-5-5 → "Opus 5.5"; anything else as it is.
function prettyModel(id) {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?/i.exec(id ?? "");
  if (!m) return id ?? "";
  return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? "." + m[3] : ""}`;
}

// Names people gave agents: { address: name } (an address stays with its terminal).
const NAMES_KEY = "agent.names";

export default class Agents extends View {
  // The rename dialog (this mod opened as an overlay with props { rename, value }).
  initRename(cx) {
    this.text = props().value ?? "";
    this.input = InputState.new({ value: this.text });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.saveName());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  saveName(reset = false) {
    const p = props();
    const names = { ...(shared(NAMES_KEY) ?? {}) };
    const text = reset ? "" : this.text.trim();
    if (text) names[p.rename] = text; else delete names[p.rename];
    // Forget names of terminals that are gone.
    const live = new Set(terminals().map((x) => x.address));
    for (const k of Object.keys(names)) if (!live.has(k)) delete names[k];
    setShared(NAMES_KEY, names);
    closeOverlay(p.overlay);
  }

  renderRename(t) {
    const p = props();
    const named = Boolean((shared(NAMES_KEY) ?? {})[p.rename]);
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("agent-rename").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("Rename agent"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Name (empty = folder name)"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(h_flex().pt(20).gap(8)
        .when(named, (el) => el.child(button("ar-reset", "Reset", false, () => this.saveName(true))))
        .child(div().flex_1())
        .child(button("ar-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("ar-save", "Save", true, () => this.saveName())));
  }

  // ── A Claude Code subagent's live view (a window; props { subview: {parent, id, desc, type, started} }).
  // Claude Code's in-process subagents aren't terminals, so this reads the subagent's own
  // transcript: <parent session>/subagents/agent-<id>.jsonl.
  openSubview(k) {
    const id = k.address.slice(`cc-${k.parentAddr}-`.length);
    openOverlay({ mod: "jayson-agents", kind: "window", key: `sub-${id}`, width: 560, height: 460,
      props: { subview: { parent: k.parentAddr, dir: k.dir ?? k.parentAddr, sid: k.sid ?? null, id, desc: k.desc || k.type || "Subagent", type: k.type, started: k.started } } });
  }

  initSubview(cx) {
    this.steps = [];
    this.subDone = false;
    this.subScroll = ScrollHandle.new();
    this.readSubview(cx);
    cx.timer.every(2000, (cx) => this.readSubview(cx));
  }

  readSubview(cx) {
    if (this.subReading) return;
    this.subReading = true;
    const s = props().subview;
    cx.spawn(async (cx) => {
      try {
        // The parent's transcript: by session id when known, else the hook's per-terminal note.
        const tp = s.sid
          ? (await exec("sh", ["-c", 'ls -- "$1"/.claude/projects/*/"$2".jsonl 2>/dev/null | head -n 1', "tp", home(), s.sid])).stdout.trim()
          : ((await readTextFile(`${home()}/.local/state/claude-subagents/${s.dir ?? s.parent}/.transcript`)) ?? "").trim();
        const file = `${tp.replace(/\.jsonl$/, "")}/subagents/agent-${s.id}.jsonl`;
        const r = await exec("tail", ["-n", "80", file], { timeout: 5000 });
        const steps = [];
        const short = (v, n = 140) => { const x = String(v ?? "").replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n - 1) + "…" : x; };
        for (const line of r.stdout.split("\n")) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          const content = e.message?.content;
          if (!Array.isArray(content)) continue;
          for (const c of content) {
            if (e.type === "assistant" && c.type === "text" && c.text?.trim()) steps.push({ kind: "say", text: short(c.text, 400) });
            else if (e.type === "assistant" && c.type === "tool_use") {
              const i = c.input ?? {};
              const what = i.description || i.command || i.file_path || i.pattern || i.path || i.url || i.query || "";
              steps.push({ kind: "tool", name: c.name, text: short(what) });
            } else if (e.type === "user" && c.type === "tool_result" && c.is_error) steps.push({ kind: "err", text: short(Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join(" ") : c.content) });
          }
        }
        // Still running while the hook keeps its record.
        this.subDone = (await readTextFile(`${home()}/.local/state/claude-subagents/${s.dir ?? s.parent}/${s.id}.json`)) == null;
        const changed = JSON.stringify(steps.slice(-60)) !== JSON.stringify(this.steps);
        this.steps = steps.slice(-60);
        this.subError = r.code === 0 ? null : "No activity yet.";
        if (changed && this.steps.length) this.subScroll.scroll_to_item(this.steps.length - 1);
      } catch { this.subError = "Can't read this subagent's log."; }
      this.subReading = false;
      cx.notify();
    });
  }


  renderSubview(t) {
    const p = props(), s = p.subview;
    const mins = s.started ? Math.max(0, Math.floor((Date.now() / 1000 - s.started) / 60)) : null;
    const tone = { tool: t.accent, say: t.foreground, err: t.blocked };
    const btn = (id, label, action) => div().id(id).px(10).h(26).flex().items_center().rounded(6).text_size(12)
      .bg(t.raised).border_1().border_color(t.input).text_color(t.foreground).cursor_pointer()
      .hover((x) => x.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
    const rows = this.steps.map((st, i) => h_flex().id(`st-${i}`).flex_none().gap(8).items_start().py(3).text_size(12)
      .child(div().flex_none().w(16).text_color(tone[st.kind]).child(st.kind === "tool" ? "▸" : st.kind === "err" ? "!" : "✦"))
      .when(st.kind === "tool", (el) => el.child(div().flex_none().font_semibold().text_color(t.accent).child(st.name)))
      .child(div().flex_1().min_w(0).text_color(st.kind === "say" ? t.foreground : t.muted).child(st.text)));
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(44).px(14).gap(10).items_center().border_b(1).border_color(t.border).flex_none()
        .child(this.subDone ? svg("icons/claude.svg").size(14).text_color(CLAUDE_ORANGE) : babyClaude({}))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(13.5).font_semibold().child(s.desc))
          .child(div().text_size(11).text_color(t.dim).child([s.type, mins != null ? `${mins}m` : null, this.subDone ? "finished" : "running"].filter(Boolean).join(" · "))))
        .child(btn("sv-parent", "Go to parent", () => { run("pane.focus", { terminal: s.parent }); }))
        .child(btn("sv-close", "✕", () => closeOverlay(p.overlay))))
      .child(v_flex().id("sv-list").flex_1().min_h(0).px(14).py(8).overflow_y_scrollbar().track_scroll(this.subScroll)
        .when(!rows.length, (el) => el.child(div().text_size(12).text_color(t.dim).child(this.subError ?? "Loading…")))
        .children(rows));
  }

  init(_props, cx) {
    if (props()?.sortMenu) return;
    if (props()?.rename) { this.initRename(cx); return; }
    if (props()?.subview) { this.initSubview(cx); return; }
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // Claude Code's own subagents run inside its process, not as terminals: a Claude
    // Code hook (~/.claude/hooks/herdr-subagents.sh) leaves one file per running one.
    this.claudeSubs = {}; // terminal address -> [{ id, type, desc, started }]
    // Agents waiting on a yes/no prompt: address -> { question }. Read from their screen.
    this.prompts = {};
    cx.timer.every(1200, (cx) => this.scanPrompts(cx));
    // Each Claude agent's permission mode (Plan / Auto / Accept …): address -> label.
    this.modes = {};
    this.models = {}; // address -> model id (claude-opus-5-5)
    this.titles = {}; // address -> the name Claude Code was given with /rename
    this.scanModes(cx);
    cx.timer.every(4000, (cx) => this.scanModes(cx));
    this.loadClaudeSubs(cx);
    cx.timer.every(15000, (cx) => this.loadClaudeSubs(cx));
    cx.spawn(async (cx) => {
      try {
        await exec("mkdir", ["-p", SUBS_DIR()]);
        for (;;) { await watchFolder(SUBS_DIR()); this.loadClaudeSubs(cx); }
      } catch {}
    });
  }

  loadClaudeSubs(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", 'for f in "$1"/*/*.json; do [ -f "$f" ] && printf "%s\\t%s\\n" "$(basename "$(dirname "$f")")" "$(cat "$f")"; done; true', "subs", SUBS_DIR()]);
        const next = {}, now = Date.now() / 1000;
        for (const line of r.stdout.split("\n")) {
          const tab = line.indexOf("\t");
          if (tab < 0) continue;
          try {
            const s = JSON.parse(line.slice(tab + 1));
            if (now - (s.started ?? now) > 12 * 3600) continue; // left over from a crash
            (next[line.slice(0, tab)] ??= []).push(s);
          } catch {}
        }
        const before = JSON.stringify(this.claudeSubs);
        this.claudeSubs = next;
        if (JSON.stringify(next) !== before) cx.notify();
      } catch {}
    });
  }

  // A Claude Code subagent dressed as a sub-agent terminal for the tree.
  claudeKids(all, addr) {
    if (addr.includes("/")) return [];
    const parent = all.find((x) => x.address === addr);
    // The hook files subagents by session ("sid-<id>"); older records by terminal.
    const sid = this.sids?.[addr];
    const dir = sid && this.claudeSubs[`sid-${sid}`] ? `sid-${sid}` : addr;
    return (this.claudeSubs[dir] ?? []).map((s) => ({
      address: `cc-${addr}-${s.id}`, claude: true, parentAddr: addr, state: "live", status: "working",
      program: parent?.program, desc: s.desc, type: s.type, started: s.started, cwd: parent?.cwd, dir, sid,
    }));
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = [...all.filter((k) => k.parent === addr && k.state === "live"), ...(lead.length ? [] : this.claudeKids(all, addr))];
    return kids.flatMap((k, i) => {
      if (k.claude) return [{ t: k, lines: [...lead, i === kids.length - 1 ? "└" : "├"] }];
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    // A working Claude subagent (in-process or its own terminal): baby Claude hopping.
    const babyOn = k.claude || (isClaude(k.program) && kidStatus(k, this.listed) === "working");
    const pic = babyOn ? babyClaude(k.program) : icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(k.claude ? 24 : 39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (k.claude ? this.openSubview(k) : this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(k.claude ? 5 : 8).child(pic)))
      .child(div().mr(6).child(roleBadge(t, true)))
      // A Claude Code subagent: its task, and its type small on the right.
      .when(Boolean(k.claude), el => el
        .child(div().flex_1().min_w(0).mr(6).truncate().text_color(t.foreground).tooltip(`${k.desc || k.type} · ${k.type}`).child(k.desc || k.type))
        .child(this.status(t, { status: "working" }, compact)))
      .when(!k.claude, el => el.children(this.plainSub(t, k, on, st, compact)));
  }

  plainSub(t, k, on, st, compact) {
    return [
      div().flex_shrink(0).max_w(120).truncate().text_color(on ? t.foreground : t.muted).child(folderName(k.cwd) || k.program?.name || k.name || k.template || k.address),
      div().flex_1().min_w(0).ml(6).mr(6).truncate().text_right().text_size(10.5).text_color(t.dim).tooltip(k.cwd ?? "").child(shortPath(k.cwd)),
      this.status(t, { status: st }, compact),
    ];
  }

  // Claude Code's permission mode, from the footer of its screen
  // ("⏸ plan mode on", "▸▸ auto mode on", "⏵⏵ accept edits on", …): a short label, else null.
  static modeOf(screen) {
    const m = /(plan mode|auto mode|accept edits|bypass permissions|manual mode|default mode) on/i.exec(screen.split("\n").slice(-8).join("\n"));
    if (!m) return null;
    return { "plan mode": "Plan", "auto mode": "Auto", "accept edits": "Accept", "bypass permissions": "Bypass", "manual mode": "Manual", "default mode": "Default" }[m[1].toLowerCase()];
  }

  // Every 4s: each Claude agent's mode.
  scanModes(cx) {
    if (this.scanningModes) return;
    const list = agents().filter((a) => isClaude(a.program));
    if (!list.length && !Object.keys(this.modes).length) return;
    this.scanningModes = true;
    const cwds = new Map(panes().map((p) => [p.pane, p.cwd]));
    cx.spawn(async (cx) => {
      const next = {}, models = {}, titles = {}, sids = {};
      for (const a of list) {
        let sid = "";
        try {
          const r = await hc(["read", a.address]);
          const mode = r.code === 0 ? Agents.modeOf(r.stdout) : null;
          if (mode) next[a.address] = mode;
          // Which conversation runs here: the hidden "sid:" our status line prints.
          sid = r.code === 0 ? (/sid:([0-9a-f-]{36})/.exec(r.stdout)?.[1] ?? "") : "";
          if (sid) sids[a.address] = sid;
        } catch {}
        // The model its last answer used (follows /model), from its transcript.
        try {
          const r = await exec("/bin/sh", [`${appHome()}/mods/jayson-workspace-status/claude-model.sh`, a.address, cwds.get(a.pane) ?? "", sid], { timeout: 5000 });
          const [id, title] = r.stdout.split("\n").map((s) => s.trim());
          if (id) models[a.address] = id;
          if (title) titles[a.address] = title;
        } catch {}
      }
      this.scanningModes = false;
      if (JSON.stringify(next) !== JSON.stringify(this.modes) || JSON.stringify(models) !== JSON.stringify(this.models) || JSON.stringify(titles) !== JSON.stringify(this.titles) || JSON.stringify(sids) !== JSON.stringify(this.sids)) {
        this.modes = next; this.models = models; this.titles = titles; this.sids = sids; cx.notify();
      }
    });
  }

  // A small colored line, like Claude Code's own footer: auto yellow, plan green, accept purple.
  modeBadge(t, mode) {
    const look = {
      Auto: ["⏵⏵ auto", "#e3b341"],
      Plan: ["⏸ plan", "#3fb950"],
      Accept: ["⏵⏵ accept edits", "#a371f7"],
      Bypass: ["⏵⏵ bypass", t.blocked],
      Manual: ["⏸ manual", t.dim],
      Default: ["default", t.dim],
    }[mode] ?? [mode, t.dim];
    return div().flex_none().text_color(look[1]).tooltip(`Claude Code mode: ${mode}`).child(look[0]);
  }

  // The small line above an agent's name: model first, then mode ("Opus 5.5 · ⏵⏵ auto").
  metaLine(t, address) {
    const model = this.models[address], mode = this.modes[address];
    return h_flex().flex_none().h(11).gap(4).items_center().text_size(8.5).font_semibold()
      .when(Boolean(model), (el) => el.child(div().flex_none().text_color("#d97757").tooltip(model).child(prettyModel(model))))
      .when(Boolean(model && mode), (el) => el.child(div().flex_none().text_color(t.dim).child("·")))
      .when(Boolean(mode), (el) => el.child(this.modeBadge(t, mode)));
  }

  // A permission prompt on an agent's screen with the cursor on "1. Yes" (Claude Code's
  // "Do you want to …?" menu): its question, else null.
  static promptOf(screen) {
    if (!/❯\s*1\.\s*Yes\b/.test(screen)) return null;
    const q = /(Do you want to[^\n?]*\?)/.exec(screen)?.[1] ?? "Approve this request?";
    return { question: q.trim() };
  }

  // Looks at blocked agents' screens only while some are blocked.
  scanPrompts(cx) {
    const blocked = agents().filter((a) => a.status === "blocked").map((a) => a.address);
    const known = Object.keys(this.prompts);
    if (!blocked.length && !known.length) return;
    if (this.scanning) return;
    this.scanning = true;
    cx.spawn(async (cx) => {
      const next = {};
      for (const addr of blocked) {
        try {
          const r = await hc(["read", addr]);
          const p = r.code === 0 ? Agents.promptOf(r.stdout) : null;
          if (p) next[addr] = p;
        } catch {}
      }
      this.scanning = false;
      if (JSON.stringify(next) !== JSON.stringify(this.prompts)) { this.prompts = next; cx.notify(); }
    });
  }

  // Accept: check the screen once more, then press Enter on "1. Yes".
  accept(addr, cx) {
    this.prompts[addr] = { ...this.prompts[addr], sending: true };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", addr]);
        if (r.code === 0 && Agents.promptOf(r.stdout)) await hc(["keys", addr, "enter"]);
      } catch {}
      delete this.prompts[addr];
      cx.notify();
    });
  }

  acceptButton(t, a) {
    const p = this.prompts[a.address];
    // A calm, solid green (GitHub's primary button): #1f883d, darker on hover.
    return div().id(`accept-${a.address}`).flex_none().px(9).h(20).flex().items_center().rounded(6)
      .bg("#1f883d").border_1().border_color("#1a7f37").text_color("#ffffff").text_size(11).font_medium().cursor_pointer()
      .hover((s) => s.bg("#1a7f37"))
      .tooltip(`${p.question} · Accept = 1. Yes (Enter)`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); if (!p.sending) this.accept(a.address, cx); })
      .child(p.sending ? "…" : "Accept");
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return breath(t.working, 7);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.rename) return this.renderRename(t);
    if (props()?.subview) return this.renderSubview(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const paneList = panes();
    const cwdOf = new Map(paneList.map((p) => [p.pane, p.cwd]));
    const leads = leadPanes(paneList);
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = a.status === "working" && isClaude(a.program) ? workingClaude(a.program, 16) : icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      // Name first (which agent it is), then where it runs, small, on the right.
      // The name is the folder it runs in (its last part); the program when that's unknown.
      const cwd = cwdOf.get(a.pane) ?? null;
      // A name the person gave (right-click → Rename) wins.
      // Herdr rename, then Claude Code /rename, then the folder.
      const given = (shared(NAMES_KEY) ?? {})[a.address] || this.titles[a.address];
      const name = given || folderName(cwd) || a.program?.name || a.app || label(a);
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(this.modes[a.address] || this.models[a.address] ? 38 : 30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        // Right-click: give this agent a name of its own.
        .on_mouse_down("right", () => openOverlay({ mod: "jayson-agents", kind: "dialog", width: 380, height: 220, props: { rename: a.address, value: name } }))
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(roleBadge(t, Boolean(all.find((x) => x.address === a.address)?.parent)))
        // Model, then mode, on a small line above the name (Claude Code's own colors).
        .child(v_flex().flex_1().min_w(0).gap(1)
          .when(Boolean(this.modes[a.address] || this.models[a.address]), (el) => el.child(this.metaLine(t, a.address)))
          .child(h_flex().min_w(0).gap(6).items_center()
            .child(div().when(Boolean(given), (el) => el.flex_1().min_w(0)).when(!given, (el) => el.flex_shrink(0).max_w(130)).truncate().tooltip(given ? (cwd ?? "") : "").text_color(idle ? t.muted : t.foreground).child(name))
            // Named: the name says it; the path only when it has none.
            .when(!given, (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(10.5).text_color(t.dim).tooltip(cwd ?? "").child(shortPath(cwd))))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when) && !this.prompts[a.address], el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        // Waiting on a yes/no prompt: Accept right here.
        .when(a.status === "blocked" && Boolean(this.prompts[a.address]), el => el.child(this.acceptButton(t, a)))
        .child(this.status(t, a, (byPriority && !isPinned) || Boolean(this.prompts[a.address])));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(h_flex().gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim).child("Agents")
              .child(div().text_size(10.5).text_color(t.accent).child(`${list.filter((a) => !all.find((x) => x.address === a.address)?.parent).length} M`))
              .child(div().text_size(10.5).text_color(t.ansi5).child(`${list.reduce((n, a) => n + this.tree(all, a.address).length, 0)} Sub`)))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "jayson-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
