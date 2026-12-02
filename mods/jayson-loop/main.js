// Plays animated images in its block, one after another in a shuffled order: each loops
// on its own and the next one comes in every 20 seconds (props.every, in seconds).
// It plays every .webp/.gif in backgrounds/aespa/ (aespa GIFs from GIPHY, converted with
// ffmpeg; re-read every few minutes, so new files join by themselves).
// props.src plays a single image instead; props.dir another folder (relative to the Herdr home).
import { View, div, image } from "gpui-kit";
import { props, theme, exec, appHome, checking } from "herdr";

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export default class Loop extends View {
  init(_props, cx) {
    this.list = [];
    this.i = 0;
    if (checking()) return;
    this.scan(cx);
    cx.timer.every(5 * 60 * 1000, (cx) => this.scan(cx));
    cx.timer.every((props()?.every ?? 20) * 1000, (cx) => {
      if (this.list.length > 1) { this.i = (this.i + 1) % this.list.length; cx.notify(); }
    });
  }

  // The folder's images, shuffled; the one on screen stays first so nothing jumps.
  scan(cx) {
    const p = props() ?? {};
    if (p.src) { this.list = [p.src]; cx.notify(); return; }
    const dir = p.dir ?? "backgrounds/aespa";
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && ls -1 | grep -iE "\\.(webp|gif)$"', "ls", `${appHome()}/${dir}`]);
        const files = r.stdout.split("\n").filter(Boolean).map((f) => `${dir}/${f}`);
        const known = new Set(this.list);
        if (files.length === known.size && files.every((f) => known.has(f))) return;
        const current = this.list[this.i];
        const rest = shuffle(files.filter((f) => f !== current));
        this.list = files.includes(current) ? [current, ...rest] : rest;
        this.i = 0;
        cx.notify();
      } catch {}
    });
  }

  render() {
    const src = this.list[this.i];
    return div().id("loop").size_full().overflow_hidden().bg(theme().chrome).flex().items_center().justify_center()
      .when(Boolean(src), (el) => el.child(image(src).size_full()));
  }
}
