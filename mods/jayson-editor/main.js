// Editable file pane (Jayson): opened from jayson-files. ⌘S / Ctrl+S or the Save
// button writes the file; a dot in the header means unsaved changes. Another
// file clicked in the tree comes in through shared "editor.open".
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { props, panes, readTextFile, writeTextFile, theme, settings, shared, home, nextCommand } from "herdr";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html", py: "python", md: "markdown" };
const LIMIT = 1000000;

function shown(p) {
  const h = home();
  return h && p?.startsWith(h + "/") ? "~" + p.slice(h.length) : p ?? "";
}

export default class FileEditor extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.state = null;
    this.saved = null; // the text on disk as last read or written
    this.dirty = false;
    this.error = null;
    this.note = null;
    this.lastOpen = shared("editor.open")?.at ?? 0;
    this.load(props()?.file, cx);
    // Cmd-S while this pane has the keyboard (keys.json "mod:jayson-editor").
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save") this.save(cx);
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
    const btn = (id, label, on, action) => div().id(id).px(10).h(24).flex().items_center().rounded(6).text_size(12)
      .bg(on ? t.solid : t.raised).text_color(on ? t.solid_foreground : t.muted)
      .cursor_pointer().hover((s) => s.opacity(0.85)).on_click(action).child(label);
    return v_flex().id("editor").track_focus(this.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if ((e.modifiers.platform || e.modifiers.control) && e.key === "s") { cx.stop_propagation(); this.save(cx); }
      })
      .child(h_flex().h(34).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().flex_shrink(0).max_w(220).truncate().child(name))
        .when(this.dirty, (el) => el.child(div().size(7).rounded(4).bg(t.accent).flex_none()))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.note ?? shown(this.file)))
        .when(Boolean(this.state), (el) => el.child(btn("save", "儲存 ⌘S", this.dirty, (_e, cx) => this.save(cx))))
        .when(Boolean(this.state) && this.dirty, (el) => el.child(btn("revert", "還原", false, (_e, cx) => this.load(this.file, cx)))))
      .child(this.state
        ? Editor.new(this.state).flex_1().min_h(0)
        : div().p(14).text_color(t.dim).child(this.error ?? "讀取中…"));
  }
}
