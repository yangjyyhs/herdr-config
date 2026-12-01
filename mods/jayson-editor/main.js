// Editable file pane (Jayson): opened from jayson-files. ⌘S / Ctrl+S or the Save
// button writes the file; a dot in the header means unsaved changes. Another
// file clicked in the tree comes in through shared "editor.open".
// ⌘F opens a find bar (keys.json "mod:jayson-editor"): Enter / Shift+Enter (or
// ⌘G / ⌘⇧G) step through matches, Esc closes. The built-in Editor exposes no
// selection or scroll API, so while a query is typed the body shows a read-only
// view of the file with every match highlighted and the current one scrolled into view.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { props, panes, readTextFile, writeTextFile, theme, settings, shared, home, nextCommand } from "herdr";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html", py: "python", md: "markdown" };
const LIMIT = 1000000;
const MAX_MATCHES = 10000;
const ROW = 20;
const ICON = "mods/jayson-editor/";

function shown(p) {
  const h = home();
  return h && p?.startsWith(h + "/") ? "~" + p.slice(h.length) : p ?? "";
}

const untab = (s) => s.replace(/\t/g, "    ");

export default class FileEditor extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.state = null;
    this.saved = null; // the text on disk as last read or written
    this.dirty = false;
    this.error = null;
    this.note = null;
    this.lastOpen = shared("editor.open")?.at ?? 0;
    // Find bar.
    this.findOpen = false;
    this.findFocused = false;
    this.caseSensitive = false;
    this.lines = [];
    this.matches = []; // { line, start, end }
    this.byLine = new Map(); // line -> indices into matches
    this.cur = -1;
    this.findList = VirtualListScrollHandle.new();
    this.findInput = InputState.new({ placeholder: "在檔案中搜尋" });
    this.findInput.on("change", (_e, cx) => { this.search(true); cx.notify(); });
    this.findInput.on("submit", (e, cx) => { this.step(e?.shift ? -1 : 1); cx.notify(); });
    this.findInput.on("focus", (_e, cx) => { this.findFocused = true; cx.notify(); });
    this.findInput.on("blur", (_e, cx) => { this.findFocused = false; cx.notify(); });
    this.load(props()?.file, cx);
    // The code editor (gpui-component Input) binds cmd-f to its own search deep in the
    // focus path, so keys.json and on_key_down never see it. Bindings in the same
    // contexts, installed later, take precedence; on_action on the root catches them.
    cx.bind_keys(["Input", "Editor", "JaysonEditor"].flatMap((context) => [
      { keystroke: "cmd-f", action: "jayson-editor-find", context },
      { keystroke: "cmd-g", action: "jayson-editor-find-next", context },
      { keystroke: "cmd-shift-g", action: "jayson-editor-find-prev", context },
    ]));
    // Keys while this pane has the keyboard (keys.json "mod:jayson-editor").
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save") this.save(cx);
        else if (c === "find") this.openFind();
        else if (c === "find_next") this.findOpen ? this.step(1) : this.openFind();
        else if (c === "find_prev") this.findOpen ? this.step(-1) : this.openFind();
        cx.notify();
      }
    });
  }

  load(file, cx) {
    this.file = file;
    this.state?.release();
    this.state = null;
    this.error = null;
    this.note = null;
    this.dirty = false;
    this.closeFind(false);
    if (!file) { this.error = "沒有檔案"; return; }
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(file);
        if (this.file !== file) return;
        if (text === null) this.error = "檔案不存在";
        else if (text.includes("\0")) this.error = "二進位檔，無法編輯";
        else if (text.length >= LIMIT) this.error = "檔案太大（超過 1 MB），無法編輯";
        else {
          const t = theme(), ext = file.includes(".") ? file.split(".").pop().toLowerCase() : "txt";
          this.saved = text;
          this.state = EditorState.new({
            language: LANG[ext] ?? ext, value: text, readonly: false, soft_wrap: ["md", "markdown", "txt"].includes(ext),
            font_family: settings().font_family, font_size: 13,
            syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
          });
          this.state.on("change", (_e, cx) => {
            const d = this.state.value() !== this.saved;
            if (d !== this.dirty) { this.dirty = d; cx.notify(); }
          });
        }
      } catch (e) {
        if (this.file === file) this.error = `讀取失敗：${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  save(cx) {
    if (!this.state || !this.dirty) return;
    const file = this.file, text = this.state.value();
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(file, text, this.saved);
        if (this.file !== file) return;
        this.saved = text;
        this.dirty = this.state.value() !== text;
        this.note = "已儲存";
      } catch (e) {
        this.note = "儲存失敗：檔案被其他程式改過，請重新開啟";
      }
      cx.notify();
    });
  }

  // ---- find ----

  openFind() {
    if (!this.state) return;
    this.findOpen = true;
    this.findInput.focus();
    const q = this.findInput.value();
    if (q) try { this.findInput.set_selected_range({ start: 0, end: q.length }); } catch {}
    this.search(false);
  }

  closeFind(refocus = true) {
    if (!this.findOpen) return;
    this.findOpen = false;
    this.matches = [];
    this.byLine = new Map();
    this.lines = [];
    this.cur = -1;
    if (refocus) this.handle.focus();
  }

  // Recomputes matches against the editor's current text. `fresh` (the query
  // changed) starts at the first match; otherwise it keeps the position.
  search(fresh) {
    const q = this.findInput.value();
    const prev = this.matches[this.cur];
    this.matches = [];
    this.byLine = new Map();
    this.lines = this.state && q ? this.state.value().split("\n") : [];
    this.truncated = false;
    if (!q || !this.state) { this.cur = -1; return; }
    const needle = this.caseSensitive ? q : q.toLowerCase();
    outer: for (let i = 0; i < this.lines.length; i++) {
      const raw = this.lines[i];
      let hay = this.caseSensitive ? raw : raw.toLowerCase();
      if (hay.length !== raw.length) hay = raw; // lowercasing changed lengths; fall back to exact
      let from = 0, at;
      while ((at = hay.indexOf(needle, from)) !== -1) {
        if (this.matches.length >= MAX_MATCHES) { this.truncated = true; break outer; }
        if (!this.byLine.has(i)) this.byLine.set(i, []);
        this.byLine.get(i).push(this.matches.length);
        this.matches.push({ line: i, start: at, end: at + needle.length });
        from = at + Math.max(1, needle.length);
      }
    }
    if (!this.matches.length) { this.cur = -1; return; }
    if (!fresh && prev) {
      const k = this.matches.findIndex((m) => m.line > prev.line || (m.line === prev.line && m.start >= prev.start));
      this.cur = k === -1 ? 0 : k;
    } else this.cur = 0;
    this.reveal();
  }

  step(dir) {
    const n = this.matches.length;
    if (!n) return;
    this.cur = (this.cur + dir + n) % n;
    this.reveal();
  }

  reveal() {
    const m = this.matches[this.cur];
    if (m) this.findList.scroll_to_item(m.line, "center");
  }

  findRow(i, t, gutter) {
    const raw = this.lines[i] ?? "";
    const idx = this.byLine.get(i);
    const curLine = this.matches[this.cur]?.line === i;
    const parts = [];
    if (idx) {
      let pos = 0;
      for (const k of idx) {
        const m = this.matches[k];
        if (m.start > pos) parts.push(div().flex_none().whitespace_nowrap().child(untab(raw.slice(pos, m.start))));
        const on = k === this.cur;
        parts.push(div().flex_none().whitespace_nowrap().rounded(2)
          .bg(on ? t.accent : t.selection).text_color(on ? t.accent_foreground : t.foreground)
          .child(untab(raw.slice(m.start, m.end))));
        pos = m.end;
      }
      if (pos < raw.length) parts.push(div().flex_none().whitespace_nowrap().child(untab(raw.slice(pos))));
    } else if (raw) parts.push(div().flex_none().whitespace_nowrap().text_color(t.muted).child(untab(raw)));
    return h_flex().h(ROW).w_full().items_center().overflow_hidden().cursor_pointer()
      .when(curLine, (el) => el.bg(t.hover))
      .child(div().w(gutter).flex_none().pr(12).text_right().text_color(curLine ? t.foreground : t.dim).child(String(i + 1)))
      .children(parts);
  }

  findBar(t) {
    const q = this.findInput.value();
    const n = this.matches.length;
    const count = !q ? "" : n ? `${this.cur + 1} / ${n}${this.truncated ? "+" : ""}` : "無結果";
    const icon = (id, file, enabled, action) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(enabled ? t.muted : t.dim).when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { if (enabled) { action(); cx.notify(); } })
      .child(svg(ICON + file).size(14));
    return h_flex().h(36).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border).bg(t.chrome).text_size(12.5)
      .child(h_flex().id("find-field").flex_1().min_w(0).max_w(420).h(26).px(8).gap(6).items_center().rounded(6).border_1()
        .border_color(this.findFocused ? t.accent : t.input).bg(t.background).cursor_text()
        .on_click((_e, cx) => { this.findInput.focus(); cx.notify(); })
        .child(svg(ICON + "search.svg").size(13).flex_none().text_color(t.dim))
        .child(Input.new(this.findInput).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground))
        .child(div().flex_none().text_size(11.5).text_color(q && !n ? t.ansi1 : t.dim).child(count)))
      .child(div().id("find-case").h(24).px(6).flex_none().flex().items_center().rounded(6).text_size(11.5).font_semibold().cursor_pointer()
        .bg(this.caseSensitive ? t.selected : t.chrome).text_color(this.caseSensitive ? t.foreground : t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { this.caseSensitive = !this.caseSensitive; this.search(false); cx.notify(); })
        .child("Aa"))
      .child(icon("find-prev", "chevron-up.svg", n > 0, () => this.step(-1)))
      .child(icon("find-next", "chevron-down.svg", n > 0, () => this.step(1)))
      .child(div().flex_1())
      .child(icon("find-close", "x.svg", true, () => this.closeFind()));
  }

  findView(t) {
    const gutter = String(this.lines.length).length * 8 + 22;
    return div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(13).text_color(t.foreground)
      .child(v_virtual_list("find-lines", this.lines.length, ROW, (i) => "L" + i,
        (range) => { const out = []; for (let i = range.start; i < range.end; i++) out.push(this.findRow(i, t, gutter)); return out; })
        .track_scroll(this.findList).size_full()
        .on_item_click((key, cx) => {
          const k = this.byLine.get(Number(key.slice(1)))?.[0];
          if (k !== undefined) { this.cur = k; cx.notify(); }
        }))
      .child(Scrollbar.vertical("find-lines").absolute().inset_0());
  }

  render(cx) {
    const t = theme();
    // A file clicked in the tree for this tab.
    const req = shared("editor.open");
    const mine = panes().find((p) => p.pane === props()?.pane);
    if (req && req.at > this.lastOpen && (!mine || req.tab === mine.tab)) {
      this.lastOpen = req.at;
      if (req.file !== this.file) {
        if (this.dirty) this.note = `尚未儲存，先儲存再開 ${req.file.split("/").pop()}`;
        else this.load(req.file, cx);
      }
    }
    const name = this.file?.split("/").pop() ?? "";
    const finding = this.findOpen && Boolean(this.state) && this.findInput.value() !== "";
    const btn = (id, label, on, action) => div().id(id).px(10).h(24).flex().items_center().rounded(6).text_size(12)
      .bg(on ? t.solid : t.raised).text_color(on ? t.solid_foreground : t.muted)
      .cursor_pointer().hover((s) => s.opacity(0.85)).on_click(action).child(label);
    return v_flex().id("editor").key_context("JaysonEditor").track_focus(this.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_action("jayson-editor-find", (_e, cx) => { this.openFind(); cx.notify(); })
      .on_action("jayson-editor-find-next", (_e, cx) => { this.findOpen ? this.step(1) : this.openFind(); cx.notify(); })
      .on_action("jayson-editor-find-prev", (_e, cx) => { this.findOpen ? this.step(-1) : this.openFind(); cx.notify(); })
      .on_key_down((e, cx) => {
        const mod = e.modifiers.platform || e.modifiers.control;
        if (mod && e.key === "s") { cx.stop_propagation(); this.save(cx); }
        else if (mod && e.key === "f") { cx.stop_propagation(); this.openFind(); cx.notify(); }
        else if (this.findOpen && e.key === "escape") { cx.stop_propagation(); this.closeFind(); cx.notify(); }
      })
      .child(h_flex().h(34).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().flex_shrink(0).max_w(220).truncate().child(name))
        .when(this.dirty, (el) => el.child(div().size(7).rounded(4).bg(t.accent).flex_none()))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.note ?? shown(this.file)))
        .when(Boolean(this.state), (el) => el.child(btn("save", "儲存 ⌘S", this.dirty, (_e, cx) => this.save(cx))))
        .when(Boolean(this.state) && this.dirty, (el) => el.child(btn("revert", "還原", false, (_e, cx) => this.load(this.file, cx)))))
      .when(this.findOpen && Boolean(this.state), (el) => el.child(this.findBar(t)))
      .child(!this.state
        ? div().p(14).text_color(t.dim).child(this.error ?? "讀取中…")
        : finding ? this.findView(t)
        : Editor.new(this.state).flex_1().min_h(0));
  }
}
