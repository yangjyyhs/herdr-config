// Plays the animated images in backgrounds/aespa/ (aespa GIFs from GIPHY, converted with
// ffmpeg) in its block, a new one every 20 seconds (props.every, in seconds); each loops
// meanwhile. Click it to skip to the next one now.
//
// No repeats: a shuffled "bag" — every file plays once before any plays again. The bag and
// where it is are kept in localStorage, so a reload or restart carries on instead of starting
// over; a new round never opens with the one that just played; files added to the folder
// (re-read every 5 minutes) join the rest of the current round, removed ones drop out.
// props.src plays a single image instead; props.dir another folder (relative to the Herdr home).
import { View, div, image } from "gpui-kit";
import { props, theme, exec, appHome, checking } from "herdr";

const KEY = "loop.bag";
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export default class Loop extends View {
  init(_props, cx) {
    this.files = [];
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    this.bag = saved?.bag ?? []; // this round's order
    this.pos = saved?.pos ?? 0;  // index of the one on screen
    this.since = Date.now();
    if (checking()) return;
    this.scan(cx);
    cx.timer.every(5 * 60 * 1000, (cx) => this.scan(cx));
    // A 1 s tick that advances once `every` seconds have passed since the last change,
    // so a click (which resets the clock) gets a full turn too.
    cx.timer.every(1000, (cx) => {
      if (Date.now() - this.since >= (props()?.every ?? 20) * 1000) this.next(cx);
    });
  }

  save() { localStorage.setItem(KEY, JSON.stringify({ bag: this.bag, pos: this.pos })); }

  // A fresh round: every file, shuffled, not starting with the one just played.
  newRound(last) {
    const order = shuffle([...this.files]);
    if (order.length > 1 && order[0] === last) order.push(order.shift());
    return order;
  }

  next(cx) {
    this.since = Date.now();
    if (this.files.length < 2) return;
    const last = this.bag[this.pos];
    if (this.pos + 1 < this.bag.length) this.pos++;
    else { this.bag = this.newRound(last); this.pos = 0; }
    this.save();
    cx.notify();
  }

  // Keep the round in step with the folder: drop files that are gone, add new ones at
  // random places among those not yet played this round.
  scan(cx) {
    const p = props() ?? {};
    if (p.src) { this.files = [p.src]; this.bag = [p.src]; this.pos = 0; cx.notify(); return; }
    const dir = p.dir ?? "backgrounds/aespa";
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && ls -1 | grep -iE "\\.(webp|gif)$"', "ls", `${appHome()}/${dir}`]);
        this.files = r.stdout.split("\n").filter(Boolean).map((f) => `${dir}/${f}`);
        const have = new Set(this.files);
        const current = this.bag[this.pos];
        const played = this.bag.slice(0, this.pos).filter((f) => have.has(f));
        let ahead = this.bag.slice(this.pos + 1).filter((f) => have.has(f));
        const inBag = new Set([...played, ...ahead, current]);
        for (const f of this.files) if (!inBag.has(f)) ahead.splice(Math.floor(Math.random() * (ahead.length + 1)), 0, f);
        if (have.has(current)) { this.bag = [...played, current, ...ahead]; this.pos = played.length; }
        else if (ahead.length) { this.bag = [...played, ...ahead]; this.pos = played.length; this.since = Date.now(); }
        else { this.bag = this.newRound(current); this.pos = 0; this.since = Date.now(); }
        this.save();
        cx.notify();
      } catch {}
    });
  }

  render() {
    const src = this.bag[this.pos];
    return div().id("loop").size_full().overflow_hidden().bg(theme().chrome).flex().items_center().justify_center()
      .cursor_pointer()
      .tooltip(this.files.length > 1 ? `Click for the next one (${this.pos + 1} / ${this.bag.length})` : "")
      .on_click((_e, cx) => this.next(cx))
      .when(Boolean(src), (el) => el.child(image(src).size_full()));
  }
}
