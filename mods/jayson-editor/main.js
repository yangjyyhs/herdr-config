// Editable file pane (Jayson): opened from jayson-files. ⌘S / Ctrl+S or the Save
// button writes the file; a dot in the header means unsaved changes. Another
// file clicked in the tree comes in through shared "editor.open".
//
// Find / Replace, like Cursor: ⌘F opens a floating widget at the top right
// (⌘⌥F with Replace open). Aa = match case, ab = whole word, .* = regex.
// Find box: Enter / ⇧Enter (or ⌘G / ⌘⇧G) next / previous. Replace box: Enter
// replaces the current match, ⌘Enter replaces all ($1… work with regex). Esc closes.
// The built-in Editor exposes no selection or scroll API, so while a query is typed
// the body shows a read-only, syntax-coloured view with every match highlighted.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { props, panes, readTextFile, writeTextFile, theme, settings, shared, home, nextCommand } from "herdr";
import { tokens, SYNTAX } from "./highlight.js";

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
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default class FileEditor extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.state = null;
    this.saved = null; // the text on disk as last read or written
    this.dirty = false;
    this.error = null;
    this.note = null;
    this.lastOpen = shared("editor.open")?.at ?? 0;
    // Find / Replace widget.
    this.findOpen = false;
    this.replaceOpen = false;
    this.focusedField = null; // "find" | "replace"
    this.opt = { caseSensitive: false, wholeWord: false, regex: false };
    this.reError = null;
    this.lines = [];
    this.matches = []; // { line, start, end }
    this.byLine = new Map(); // line -> indices into matches
    this.cur = -1;
    this.findList = VirtualListScrollHandle.new();
    this.findInput = InputState.new({ placeholder: "Find" });
    this.findInput.on("change", (_e, cx) => { this.search(true); cx.notify(); });
    this.findInput.on("submit", (e, cx) => { this.step(e?.shift ? -1 : 1); cx.notify(); });
    this.findInput.on("focus", (_e, cx) => { this.focusedField = "find"; cx.notify(); });
    this.findInput.on("blur", (_e, cx) => { if (this.focusedField === "find") this.focusedField = null; cx.notify(); });
    this.replaceInput = InputState.new({ placeholder: "Replace" });
    this.replaceInput.on("submit", (e, cx) => { e?.secondary ? this.replaceAll() : this.replaceOne(); cx.notify(); });
    this.replaceInput.on("focus", (_e, cx) => { this.focusedField = "replace"; cx.notify(); });
    this.replaceInput.on("blur", (_e, cx) => { if (this.focusedField === "replace") this.focusedField = null; cx.notify(); });
    this.load(props()?.file, cx);
    // The code editor (gpui-component Input) binds cmd-f to its own search deep in the
    // focus path, so keys.json and on_key_down never see it. Bindings in the same
    // contexts, installed later, take precedence; on_action on the root catches them.
    cx.bind_keys(["Input", "Editor", "JaysonEditor"].flatMap((context) => [
      { keystroke: "cmd-f", action: "jayson-editor-find", context },
      { keystroke: "cmd-alt-f", action: "jayson-editor-replace", context },
      { keystroke: "cmd-g", action: "jayson-editor-find-next", context },
      { keystroke: "cmd-shift-g", action: "jayson-editor-find-prev", context },
    ]));
    // Keys while this pane has the keyboard (keys.json "mod:jayson-editor").
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save") this.save(cx);
        else if (c === "find") this.openFind(false);
        else if (c === "replace") this.openFind(true);
        else if (c === "find_next") this.findOpen ? this.step(1) : this.openFind(false);
        else if (c === "find_prev") this.findOpen ? this.step(-1) : this.openFind(false);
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

  // ---- find / replace ----

  openFind(withReplace) {
    if (!this.state) return;
    this.findOpen = true;
    if (withReplace) this.replaceOpen = true;
    const input = withReplace ? this.replaceInput : this.findInput;
    input.focus();
    const q = input.value();
    if (q) try { input.set_selected_range({ start: 0, end: q.length }); } catch {}
    this.search(false);
  }

  closeFind(refocus = true) {
    if (!this.findOpen) return;
    this.findOpen = false;
    this.matches = [];
    this.byLine = new Map();
    this.lines = [];
    this.cur = -1;
    this.reError = null;
    if (refocus) this.handle.focus();
  }

  // The query as a regex (global), honouring case / whole word / regex; null if none.
  pattern() {
    const q = this.findInput.value();
    if (!q) return null;
    let src = this.opt.regex ? q : escapeRe(q);
    if (this.opt.wholeWord) src = `\\b(?:${src})\\b`;
    try { this.reError = null; return new RegExp(src, this.opt.caseSensitive ? "g" : "gi"); }
    catch (e) { this.reError = "Invalid regex"; return null; }
  }

  // Recomputes matches against the editor's current text. `fresh` (the query
  // changed) starts at the first match; otherwise it keeps the position.
  search(fresh) {
    const prev = this.matches[this.cur];
    this.matches = [];
    this.byLine = new Map();
    this.truncated = false;
    const re = this.state ? this.pattern() : null;
    this.lines = this.state && this.findInput.value() ? this.state.value().split("\n") : [];
    if (!re) { this.cur = -1; return; }
    outer: for (let i = 0; i < this.lines.length; i++) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(this.lines[i])) !== null) {
        if (m[0] === "") { re.lastIndex++; continue; }
        if (this.matches.length >= MAX_MATCHES) { this.truncated = true; break outer; }
        if (!this.byLine.has(i)) this.byLine.set(i, []);
        this.byLine.get(i).push(this.matches.length);
        this.matches.push({ line: i, start: m.index, end: m.index + m[0].length });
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

  // What one match becomes: the replace text, with $1… expanded in regex mode.
  replacement(text) {
    const r = this.replaceInput.value();
    if (!this.opt.regex) return r;
    const re = this.pattern();
    if (!re) return r;
    return text.replace(new RegExp(re.source, re.flags.replace("g", "")), r);
  }

  setText(text) {
    this.state.set_value(text);
    this.dirty = text !== this.saved;
  }

  replaceOne() {
    const m = this.matches[this.cur];
    if (!m || !this.state) return;
    const lines = this.state.value().split("\n");
    const line = lines[m.line];
    lines[m.line] = line.slice(0, m.start) + this.replacement(line.slice(m.start, m.end)) + line.slice(m.end);
    const keep = this.cur;
    this.setText(lines.join("\n"));
    this.search(true);
    // Stay at the same place: the next match is now at the old index.
    if (this.matches.length) { this.cur = Math.min(keep, this.matches.length - 1); this.reveal(); }
    this.note = "Replaced 1";
  }

  replaceAll() {
    const re = this.pattern();
    if (!re || !this.state || !this.matches.length) return;
    const n = this.matches.length;
    const r = this.replaceInput.value();
    const text = this.state.value().split("\n").map((l) => l.replace(re, this.opt.regex ? r : () => r)).join("\n");
    this.setText(text);
    this.search(true);
    this.note = `Replaced ${n}`;
  }

  // One line of the read-only view: syntax colours, matches highlighted on top.
  findRow(i, t, gutter) {
    const raw = this.lines[i] ?? "";
    const idx = this.byLine.get(i) ?? [];
    const curLine = this.matches[this.cur]?.line === i;
    // Cut the syntax tokens at match boundaries.
    const marks = idx.map((k) => ({ ...this.matches[k], on: k === this.cur }));
    const parts = [];
    let pos = 0;
    for (const tok of tokens(raw, this.file)) {
      const end = pos + tok.text.length;
      let p = pos;
      while (p < end) {
        const m = marks.find((x) => x.start <= p && p < x.end);
        const next = m ? Math.min(end, m.end) : Math.min(end, ...marks.filter((x) => x.start > p).map((x) => x.start), end);
        const text = untab(raw.slice(p, next));
        const color = SYNTAX[tok.kind] ?? t.foreground;
        parts.push(div().flex_none().whitespace_nowrap()
          .when(Boolean(m), (el) => el.rounded(2).bg(m.on ? "#f5a62366" : "#f5a62326").border_1().border_color(m.on ? "#f5a623" : "#f5a62300"))
          .text_color(color).when(tok.kind === "comment", (el) => el.italic())
          .child(text));
        p = next;
      }
      pos = end;
    }
    return h_flex().h(ROW).w_full().items_center().overflow_hidden().cursor_pointer()
      .when(curLine, (el) => el.bg(t.hover))
      .child(div().w(gutter).flex_none().pr(12).text_right().text_color(curLine ? t.foreground : t.dim).child(String(i + 1)))
      .children(parts);
  }

  // The floating Find / Replace widget (top right, like Cursor).
  findWidget(t) {
    const q = this.findInput.value();
    const n = this.matches.length;
    const count = this.reError ? this.reError : !q ? "No results" : n ? `${this.cur + 1} of ${n}${this.truncated ? "+" : ""}` : "No results";
    const bad = Boolean(this.reError) || (q && !n);
    const icon = (id, file, enabled, action, tip) => div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(enabled ? t.muted : t.dim).when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(tip).on_click((_e, cx) => { if (enabled) { action(); cx.notify(); } })
      .child(svg(ICON + file).size(14));
    const toggle = (id, label, key, tip, extra) => div().id(id).h(18).px(3).flex_none().flex().items_center().rounded(3).cursor_pointer()
      .text_size(11).font_semibold().tooltip(tip)
      .border_1().border_color(this.opt[key] ? t.accent : "#00000000")
      .bg(this.opt[key] ? t.accent + "33" : "#00000000").text_color(this.opt[key] ? t.foreground : t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.opt[key] = !this.opt[key]; this.search(false); cx.notify(); })
      .when(Boolean(extra), extra).child(label);
    const field = (id, state, focused, trailing, width) => h_flex().id(id).w(width).h(26).pl(6).pr(3).gap(4).items_center().rounded(4)
      .border_1().border_color(focused ? t.accent : bad && id === "find-field" ? t.ansi1 + "aa" : t.input).bg(t.background).cursor_text()
      .on_click((_e, cx) => { state.focus(); cx.notify(); })
      .child(Input.new(state).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground))
      .children(trailing);
    const findRow = h_flex().gap(4).items_center()
      .child(field("find-field", this.findInput, this.focusedField === "find", [
        toggle("opt-case", "Aa", "caseSensitive", "Match Case"),
        toggle("opt-word", "ab", "wholeWord", "Match Whole Word", (el) => el.underline()),
        toggle("opt-regex", ".*", "regex", "Use Regular Expression"),
      ], 250))
      .child(div().w(70).flex_none().text_size(11.5).text_color(bad ? t.ansi1 : t.muted).truncate().child(count))
      .child(icon("find-prev", "chevron-up.svg", n > 0, () => this.step(-1), "Previous Match (⇧Enter)"))
      .child(icon("find-next", "chevron-down.svg", n > 0, () => this.step(1), "Next Match (Enter)"))
      .child(icon("find-close", "x.svg", true, () => this.closeFind(), "Close (Esc)"));
    const textBtn = (id, label, enabled, action, tip) => div().id(id).h(22).px(6).flex_none().flex().items_center().rounded(4)
      .text_size(11.5).text_color(enabled ? t.muted : t.dim).tooltip(tip)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { if (enabled) { action(); cx.notify(); } }).child(label);
    const replaceRow = h_flex().gap(4).items_center()
      .child(field("replace-field", this.replaceInput, this.focusedField === "replace", [], 250))
      .child(textBtn("rep-one", "Replace", n > 0, () => this.replaceOne(), "Replace (Enter)"))
      .child(textBtn("rep-all", "All", n > 0, () => this.replaceAll(), "Replace All (⌘Enter)"));
    return h_flex().id("find-widget").absolute().top(6).right(18).gap(2).items_start().p(4).rounded(6)
      .bg(t.popover).border_1().border_color(t.input).shadow_md().text_color(t.foreground)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().id("rep-toggle").w(18).flex_none().self_stretch().flex().items_center().justify_center().rounded(3).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Toggle Replace (⌘⌥F)")
        .on_click((_e, cx) => { this.replaceOpen = !this.replaceOpen; if (this.replaceOpen) this.replaceInput.focus(); cx.notify(); })
        .child(svg(ICON + (this.replaceOpen ? "chevron-down.svg" : "chevron-right.svg")).size(12)))
      .child(v_flex().gap(4).child(findRow).when(this.replaceOpen, (el) => el.child(replaceRow)));
  }

  findView(t) {
    const gutter = String(this.lines.length).length * 8 + 22;
    return div().size_full().relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(13).text_color(t.foreground)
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
      .on_action("jayson-editor-find", (_e, cx) => { this.openFind(false); cx.notify(); })
      .on_action("jayson-editor-replace", (_e, cx) => { this.openFind(true); cx.notify(); })
      .on_action("jayson-editor-find-next", (_e, cx) => { this.findOpen ? this.step(1) : this.openFind(false); cx.notify(); })
      .on_action("jayson-editor-find-prev", (_e, cx) => { this.findOpen ? this.step(-1) : this.openFind(false); cx.notify(); })
      .on_key_down((e, cx) => {
        const mod = e.modifiers.platform || e.modifiers.control;
        if (mod && e.key === "s") { cx.stop_propagation(); this.save(cx); }
        else if (mod && e.key === "f") { cx.stop_propagation(); this.openFind(Boolean(e.modifiers.alt)); cx.notify(); }
        else if (this.findOpen && e.key === "escape") { cx.stop_propagation(); this.closeFind(); cx.notify(); }
      })
      .child(h_flex().h(34).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().flex_shrink(0).max_w(220).truncate().child(name))
        .when(this.dirty, (el) => el.child(div().size(7).rounded(4).bg(t.accent).flex_none()))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.note ?? shown(this.file)))
        .when(Boolean(this.state), (el) => el.child(btn("save", "儲存 ⌘S", this.dirty, (_e, cx) => this.save(cx))))
        .when(Boolean(this.state) && this.dirty, (el) => el.child(btn("revert", "還原", false, (_e, cx) => this.load(this.file, cx)))))
      // The body; the find widget floats over its top-right corner.
      .child(div().flex_1().min_h(0).relative()
        .child(!this.state
          ? div().p(14).text_color(t.dim).child(this.error ?? "讀取中…")
          : finding ? this.findView(t)
          : Editor.new(this.state).size_full())
        .when(this.findOpen && Boolean(this.state), (el) => el.child(this.findWidget(t))));
  }
}
