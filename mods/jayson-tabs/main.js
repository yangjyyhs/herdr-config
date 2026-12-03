import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, props } from "herdr";

// Breathing light: a soft halo and a core that fade in and out natively (no timer).
function breath(color, size = 8, period = 1800) {
  const halo = size + 8;
  return div().relative().size(halo).flex_none().flex().items_center().justify_center()
    .child(div().absolute().top(0).left(0).size(halo).rounded(halo).bg(color + "55").loop("opacity", { from: 0, to: 1, period }))
    .child(div().size(size).rounded(size).bg(color).loop("opacity", { from: 0.35, to: 1, period }));
}

// The active tab: filled with the same light blue as the focused window's border
// (layouts/jayson.json pane.focus.color).
const LIGHT_BLUE = "#4f97cf";
// What each pane of a merged (split) tab was called: { terminal: tab name }.
const PANE_NAMES = "tabs.paneNames";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.merges = []; // tab merges in progress (see merge / tickMerge)
    cx.timer.every(200, () => this.tickMerge());
    this.scroll = ScrollHandle.new();
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // Cmd-S (keys.json: jayson-tabs.panels). The tab bar is always shown, so it
    // gets the key even when both side columns are folded away.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "panels") this.stepPanels();
        else if (c === "unsplit") this.unsplit();
        else if (c === "unsplit_all") this.unsplitAll();
        else if (c === "merge_left") {
          // Put the current tab beside the one on its left (same as dragging it there).
          const sp = spaces().find((s) => s.active), k = sp?.tabs.findIndex((x) => x.active) ?? -1;
          if (k > 0) this.merge(sp.tabs[k], sp.tabs[k - 1], cx);
        }
        cx.notify();
      }
    });
  }

  // Folds the left columns one at a time: Files first, then the Spaces/Agents
  // sidebar; unfolds in reverse: Spaces/Agents first, then Files.
  stepPanels() {
    const root = layout();
    const tree = find(root, "tree"), side = find(root, "sidebar");
    const treeOn = Boolean(tree) && !tree.hidden, sideOn = Boolean(side) && !side.hidden;
    let dir = localStorage.getItem("panels.dir") ?? "close";
    if (treeOn && sideOn) dir = "close";
    else if (!treeOn && !sideOn) dir = "open";
    localStorage.setItem("panels.dir", dir);
    if (dir === "close") {
      if (treeOn) run("layout.hide", { id: "tree" });
      else if (sideOn) run("layout.hide", { id: "sidebar" });
    } else {
      if (!sideOn) run("layout.show", { id: "sidebar" });
      else if (!treeOn) run("layout.show", { id: "tree" });
    }
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // A split tab's panes as segments inside its box: "1 · Claude │ 2 · zsh".
  // Names come from the tabs they were merged from (shared "tabs.paneNames",
  // by terminal), else the program. Click one to go to that pane.
  segments(c, tabPanes, t) {
    const names = shared(PANE_NAMES) ?? {};
    const out = [];
    tabPanes.forEach((p, k) => {
      if (k) out.push(div().w(1).h(15).flex_none().bg(c.active ? LIGHT_BLUE + "55" : t.border));
      const label = (p.terminal && names[p.terminal]) || String(k + 1);
      const prog = p.program;
      const on = c.active && p.focused;
      out.push(h_flex().id(`seg-${p.pane}`).h(21).px(6).gap(5).rounded(5).items_center().flex_none()
        .when(on, el => el.bg(LIGHT_BLUE + "30").text_color(t.foreground))
        .when(!on, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => { cx.stop_propagation(); if (!c.active) run("tab.select", { id: c.id }); run("pane.focus", { pane: p.pane }); })
        .child(div().text_size(11.5).font_semibold().child(label))
        .when(Boolean(prog?.icon), el => el.child(prog.tint ? svg(prog.icon).size(12).text_color(t.muted) : image(prog.icon).size(12)))
        .when(Boolean(prog?.name) && !prog?.shell, el => el.child(div().max_w(90).truncate().text_size(12).child(prog.name)))
        .when(p.status === "working", el => el.child(breath(t.working, 6)))
        .when(p.status === "blocked", el => el.child(breath(t.blocked, 6, 900)))
        .when(p.status === "done", el => el.child(div().size(6).rounded(3).bg(t.done))));
    });
    return out;
  }

  // Drop tab `from` on the middle of tab `to`: its terminals move to the right of
  // `to`'s focused pane, so the two read side by side; `from` closes once empty.
  // Each terminal keeps running (park takes its pane away, keep gives it a new one).
  merge(from, to, cx) {
    const ps = panes();
    const terms = ps.filter((p) => p.tab === from.id && p.terminal).map((p) => p.terminal);
    if (!terms.length) return;
    const target = ps.find((p) => p.tab === to.id && p.focused && p.terminal) ?? ps.find((p) => p.tab === to.id && p.terminal);
    // Remember what each pane was called, so the merged tab can show "1 │ 2".
    const live = new Set(ps.map((p) => p.terminal).filter(Boolean));
    const names = Object.fromEntries(Object.entries(shared(PANE_NAMES) ?? {}).filter(([k]) => live.has(k)));
    for (const p of ps.filter((p) => p.tab === to.id && p.terminal)) names[p.terminal] ??= to.name;
    for (const terminal of terms) if (terms.length === 1 || !names[terminal]) names[terminal] = from.name;
    setShared(PANE_NAMES, names);
    for (const terminal of terms) run("terminal.park", { terminal });
    // park and keep are acknowledged first and applied when the core replies, and timers
    // started from a mouse handler don't fire: the init-time ticker (tickMerge) finishes
    // the move, checking each step, so a terminal is never left without a pane.
    this.merges.push({ terms, to: to.id, target: target?.pane ?? null, phase: "parking", at: Date.now(), tries: 0, last: 0 });
  }

  // ⌘⌥\ (keys.json: jayson-tabs.unsplit): the focused pane of a split tab becomes
  // its own tab again, still running (park, then keep as a tab).
  unsplit() {
    const ps = panes(), me = ps.find((p) => p.focused);
    if (!me?.terminal || ps.filter((p) => p.tab === me.tab).length < 2) return;
    run("terminal.park", { terminal: me.terminal });
    this.merges.push({ terms: [me.terminal], to: null, target: null, where: "tab", phase: "parking", at: Date.now(), tries: 0, last: 0 });
  }

  // ⌘⇧End (keys.json: jayson-tabs.unsplit_all): every pane of the current split tab
  // but the first becomes its own tab, each still running.
  unsplitAll() {
    const ps = panes(), me = ps.find((p) => p.focused);
    if (!me) return;
    const mine = ps.filter((p) => p.tab === me.tab);
    const terms = mine.slice(1).map((p) => p.terminal).filter(Boolean);
    if (!terms.length) return;
    for (const terminal of terms) run("terminal.park", { terminal });
    // When they are all out, come back to the first pane (the split's left one).
    this.merges.push({ terms, to: null, target: null, where: "tab", phase: "parking", at: Date.now(), tries: 0, last: 0, home: { tab: me.tab, pane: mine[0].pane } });
  }

  goHome(m) {
    if (!m.home) return;
    run("tab.select", { id: m.home.tab });
    run("pane.focus", { pane: m.home.pane });
  }

  tickMerge() {
    const m = this.merges[0];
    if (!m) return;
    const now = Date.now();
    const shownTerms = new Set(panes().map((p) => p.terminal).filter(Boolean));
    const place = (where) => {
      if (m.to) run("tab.select", { id: m.to });
      if (m.target) run("pane.focus", { pane: m.target });
      for (const terminal of m.terms.filter((x) => !shownTerms.has(x))) run("terminal.keep", { terminal, place: where });
      m.last = now; m.tries++;
    };
    if (m.phase === "parking") {
      if (m.terms.every((x) => !shownTerms.has(x))) { m.phase = "placing"; place(m.where ?? "right"); }
      else if (now - m.at > 4000) this.merges.shift(); // never parked: nothing moved, nothing lost
      return;
    }
    if (m.terms.every((x) => shownTerms.has(x))) { this.merges.shift(); this.goHome(m); return; }
    if (now - m.last < 700) return;
    if (m.tries < 4) place(m.where ?? "right");
    else { place("tab"); this.merges.shift(); this.goHome(m); } // last resort: back as its own tab
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
      const tabPanes = panes().filter(p => p.tab === c.id);
      const split = tabPanes.length > 1;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        // The tab you're on: outlined in the window border's light blue, with a faint
        // tint and a light-blue bold name (no solid fill). The others melt into the bar.
        .relative()
        // A split tab (several panes) is always boxed, its panes as segments inside.
        .border(1).border_color(c.active ? LIGHT_BLUE : split ? t.input : t.chrome).bg(c.active ? LIGHT_BLUE + "14" : t.chrome).text_color(c.active ? LIGHT_BLUE : t.dim)
        .when(split, el => el.px(4).gap(3))
        .when(c.active, el => el.font_semibold())
        .when(!c.active, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; this.over = null; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        // Dragging another tab over this one: its middle merges them side by side,
        // its edges reorder (as before).
        .on_mouse_move((e, cx) => {
          if (this.pressed === null || this.pressed === i) { if (this.over) { this.over = null; cx.notify(); } return; }
          const w = e.bounds?.width || 1, x = e.local_position?.x ?? w / 2;
          const zone = x < w * 0.15 ? "before" : x > w * 0.85 ? "after" : "merge";
          if (this.over?.i !== i || this.over?.zone !== zone) { this.over = { i, zone }; cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => {
          const from = this.pressed, over = this.over; this.pressed = null; this.over = null;
          if (from !== null && from !== i && over?.i === i && over.zone === "merge") this.merge(shown[from], c, cx);
          else if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
          cx.notify();
        })
        .when(this.pressed === i && Boolean(this.over), el => el.opacity(0.5))
        .when(this.over?.i === i && this.over.zone === "merge", el => el.border_color(t.accent).bg(t.accent + "26").text_color(t.foreground)
          .child(div().absolute().top(-1).right(-1).px(4).h(14).flex().items_center().rounded(4).bg(t.accent).text_size(10).font_bold().text_color(t.accent_foreground).child("⇆")))
        .when(this.over?.i === i && this.over.zone !== "merge", el => el.child(div().absolute().top(4).bottom(4).w(2).rounded(1).bg(t.accent)
          .when(this.over.zone === "before", b => b.left(-3)).when(this.over.zone === "after", b => b.right(-3))))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(split, el => el.children(this.segments(c, tabPanes, t)))
        .when(!split && Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .when(!split, el => el.child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name)))
        .when(!split && c.status === "working", el => el.child(breath(t.working, 7)))
        .when(!split && c.status === "blocked", el => el.child(breath(t.blocked, 6, 900)))
        .when(!split && c.status === "done", el => el.child(div().size(6).rounded(3).bg(t.done)))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      // Let go just past a tab whose middle it was over: still a merge.
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed, over = this.over; this.pressed = null; this.over = null;
        if (from !== null && over?.zone === "merge" && over.i !== from && shown[from] && shown[over.i]) this.merge(shown[from], shown[over.i], cx);
        cx.notify();
      })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item)))
      // props.noNew: the layout puts + elsewhere (jayson: at the right end of the stock bar).
      .when(!props()?.noNew, el => el.child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/jayson-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/jayson-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/jayson-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
