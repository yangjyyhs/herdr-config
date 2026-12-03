// History: past Claude Code conversations started in the focused pane's folder.
// Click one to resume it (`claude --resume <id>` in a new tab of this space); one that
// is already open in a terminal is focused instead. Titles: the /rename name, else
// Claude's ai-title, else the first prompt. Search filters by title and first prompt.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, agents, exec, hc, theme, run, appHome, home } from "herdr";

const SCRIPT = () => `${appHome()}/mods/jayson-history/sessions.sh`;
const REFRESH = 15000;

function location() {
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const space = spaces().find((s) => s.active);
  // A mod pane (the editor, a viewer, a diff) has no folder: use a terminal's in the same
  // tab, then in the same space. The space's own folder is only where it was made (stale).
  const all = panes(), tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const near = pane?.cwd ? null
    : all.find((p) => p.tab === (pane?.tab ?? f?.tab) && p.terminal && p.cwd)?.cwd
      ?? all.find((p) => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd;
  return pane?.cwd || near || f?.cwd || space?.folder || null;
}

function ago(sec) {
  const s = Math.max(0, Date.now() / 1000 - sec);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  const d = new Date(sec * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

const shortPath = (p) => { const h = home(); return h && p?.startsWith(h) ? "~" + p.slice(h.length) : p ?? ""; };

export default class History extends View {
  init(_props, cx) {
    this.list = [];
    this.running = {}; // session id -> terminal address
    this.folder = null;
    this.loading = false;
    this.query = "";
    this.search = InputState.new({ placeholder: "Search conversations" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.refresh(cx);
    cx.timer.every(REFRESH, (cx) => this.refresh(cx));
    // Follow the focused folder (cheap check; the heavy read only when it changes).
    cx.timer.every(1000, (cx) => { if (location() !== this.folder) this.refresh(cx); });
  }

  refresh(cx) {
    if (this.loading) return;
    const folder = location();
    if (folder !== this.folder) this.list = [];
    this.folder = folder;
    if (!folder) { cx.notify(); return; }
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", [SCRIPT(), folder], { timeout: 20000 });
        if (this.folder === folder) {
          this.list = r.stdout.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
          this.error = null;
        }
      } catch (e) { this.error = String(e.message ?? e); }
      // Which of them are open now: our status line prints a hidden "sid:<id>".
      const running = {};
      for (const a of agents().filter((a) => /claude/i.test(a.app ?? "") && !a.address.includes("/"))) {
        try {
          const s = await hc(["read", a.address]);
          const sid = /sid:([0-9a-f-]{36})/.exec(s.stdout ?? "")?.[1];
          if (sid) running[sid] = a.address;
        } catch {}
      }
      this.running = running;
      this.loading = false;
      cx.notify();
    });
  }

  open(s) {
    const term = this.running[s.id];
    if (term) { run("pane.focus", { terminal: term }); return; }
    const space = spaces().find((x) => x.active)?.id;
    run("tab.new", { ...(space ? { space } : {}), folder: this.folder, argv: ["claude", "--resume", s.id] });
  }

  render() {
    const t = theme();
    const q = this.query.trim().toLowerCase();
    const items = q ? this.list.filter((s) => `${s.title} ${s.first}`.toLowerCase().includes(q)) : this.list;
    const row = (s) => {
      const live = Boolean(this.running[s.id]);
      const title = s.title || s.first || "(untitled)";
      return v_flex().id(`h-${s.id}`).flex_none().px(10).py(7).gap(2).rounded(7).cursor_pointer()
        .hover((x) => x.bg(t.hover))
        .tooltip(live ? "Open — click to jump there" : "Click to resume this conversation")
        .on_click(() => this.open(s))
        .child(h_flex().gap(6).items_center()
          .when(live, (e) => e.child(div().size(6).rounded(3).flex_none().bg(t.ansi2)))
          .child(div().flex_1().min_w(0).truncate().text_size(12.8).font_medium().text_color(t.foreground).child(title))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(s.mtime))))
        .when(Boolean(s.title && s.first), (e) => e.child(div().truncate().text_size(11.5).text_color(t.dim).child(s.first)));
    };
    return v_flex().id("history").size_full().min_h(0).rounded(10).overflow_hidden().border_1().border_color(t.border)
      .bg(t.background).text_color(t.foreground).text_size(13)
      .child(v_flex().flex_none().p(8).gap(6).border_b(1).border_color(t.border)
        .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().tooltip(this.folder ?? "").child(this.folder ? shortPath(this.folder) : "No folder"))
          .child(div().flex_none().child(this.loading ? "…" : `${this.list.length}`))
          .child(div().id("h-refresh").flex_none().px(4).rounded(4).cursor_pointer().hover((x) => x.bg(t.hover).text_color(t.foreground))
            .tooltip("Refresh").on_click((_e, cx) => this.refresh(cx)).child("⟳")))
        .child(h_flex().h(28).px(8).items_center().rounded(6).border_1().border_color(t.input).bg(t.surface)
          .child(Input.new(this.search).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground))))
      .child(v_flex().id("h-list").flex_1().min_h(0).p(4).gap(1).overflow_y_scrollbar()
        .when(!items.length, (e) => e.child(div().p(10).text_size(12).text_color(t.dim)
          .child(this.error ?? (this.loading ? "Loading…" : q ? "No matching conversations" : "No Claude conversations in this folder yet"))))
        .children(items.map(row)));
  }
}
