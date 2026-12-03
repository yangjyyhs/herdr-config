// Notifications (Jayson): Herdr's toast, plus — when it's about a Claude Code agent
// (finished / needs you) — the agent's last reply as a one-line summary, and a macOS
// notification when the Herdr window isn't in front. Click: run its action (go to
// the agent) and dismiss. Set as the layout root's "toast".
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, panes, hc, exec, appHome, home, window, writeTextFile } from "herdr";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

// The terminal a toast is about: its action's terminal, or the pane's terminal.
function terminalOf(p) {
  const a = p.action?.args ?? {};
  if (typeof a.terminal === "string") return a.terminal;
  if (typeof a.pane === "string") return panes().find((x) => x.pane === a.pane)?.terminal ?? null;
  return null;
}

export default class Toast extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.summary = null;
    const term = terminalOf(p);
    if (!term || term.includes("/")) { this.osNotify(p, null, cx); return; }
    cx.spawn(async (cx) => {
      let summary = null;
      try {
        const screen = await hc(["read", term]);
        const sid = /sid:([0-9a-f-]{36})/.exec(screen.stdout ?? "")?.[1];
        if (sid) {
          const r = await exec("/bin/sh", [`${appHome()}/mods/jayson-toast/last-reply.sh`, sid], { timeout: 5000 });
          summary = r.stdout.trim() || null;
        }
      } catch {}
      this.summary = summary;
      this.osNotify(p, summary, cx);
      cx.notify();
    });
  }

  // A macOS notification too, only when Herdr isn't the front window (Herdr plays the sound).
  // Posted by the small "Herdr Notify" app (notify.applescript, built by build-notify.sh the
  // first time), so a click brings Herdr to the front and runs the toast's action (goes to the
  // agent); a plain `osascript` notification would open Script Editor instead.
  osNotify(p, summary, cx) {
    if (window()?.active || window()?.platform !== "macos" || !p.title) return;
    const line = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
    const body = line(summary || p.body).slice(0, 220);
    const dir = `${appHome()}/mods/jayson-toast`;
    const app = `${home()}/Applications/Herdr Notify.app`;
    cx.spawn(async () => {
      try {
        await writeTextFile(`${dir}/.notify-action`, p.action?.name ? `${p.action.name}\n${JSON.stringify(p.action.args ?? {})}\n` : "");
        await writeTextFile(`${dir}/.notify-request`, `Herdr\n${line(p.title)}\n${body}\n`);
        await exec("/bin/sh", ["-c", 'test -d "$1" || /bin/sh "$2/build-notify.sh"; open -g "$1"', "notify", app, dir], { timeout: 20000 });
      } catch {}
    });
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const body = this.summary || p.body || "";
    return h_flex()
      .id("toast")
      .size_full()
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(login ? `${login[1]} needs a login: run` : p.title ?? ""))
          .when(!login && Boolean(body), (el) => el.child(div().truncate().text_size(12).text_color(this.summary ? t.foreground : t.muted).opacity(this.summary ? 0.85 : 1)
            .tooltip(body).child(body)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
