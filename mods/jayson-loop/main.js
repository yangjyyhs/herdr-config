// Plays the images of one folder in its block — .webp/.gif animations and .jpg/.png photos —
// a new one every N seconds, each looping meanwhile. Click it to skip to the next one now.
// Hover shows ⚙: choose another folder (macOS folder picker), back to the default
// (Gifs/ at the top of the Herdr home), and the seconds per image. Subfolders count too (one level), so
// Gifs/ plays every subfolder (Aespa, NBA, Wonyoung, IVE, IU, Window) mixed; pick Gifs/NBA for just that one. No images leaves it empty.
// Settings are shared state "loop.config" { dir: absolute path | null, every: seconds,
//   mode: "seconds" | "plays", plays: N } — "plays" switches after an animation played N times
//   (its length from durations.sh: the sum of its frame durations); still photos keep `every`.
// Herdr shows images from its own home only, so a chosen folder is linked in as
// backgrounds/.loop-folder (a symlink).
//
// Or "Agent buddy" (config.source "agent"): an animated buddy instead of the folder, in pixel art or as a
// cartoon (a flat 2D illustration, folder 2d/), config.style "pixel" | "2d", a new scene every `every` s.
// Which folder of buddy/<style>/ plays (see buddyKind):
//   work/          an AI agent works (typing); also the 25–50 % stage of the 5-hour limit
//   work-energetic/ work-tired/ work-dying/   while working at 0–25 / 50–75 / 75–100 % of the
//                  5-hour limit; a style without one types as in work/
//   rest/          no agent at work, tokens left: a coffee break (a style without one sleeps, idle/)
//   rest-tired/ rest-dying/   the coffee break at 50–75 / 75–100 % of the 5-hour limit (else rest/)
//   idle/          asleep: the 5-hour or week limit is used up
// Any .webp/.gif dropped in those folders joins in.
//
// No repeats: a shuffled "bag" — every file plays once before any plays again. The bag and
// where it is are kept in localStorage, so a reload or restart carries on; a new round never
// opens with the one that just played; files added to the folder (re-read every 5 minutes)
// join the rest of the current round, removed ones drop out.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, settings, theme, exec, appHome, home, checking, shared, setShared, openOverlay, closeOverlay, pickFolder, run, layout, agents } from "herdr";

const KEY = "loop.bag";
const CONFIG = "loop.config";
const DEFAULT_DIR = "Gifs";
const BUDDY = "mods/jayson-loop/buddy";
const KINDS = ["work", "work-energetic", "work-tired", "work-dying", "rest", "rest-tired", "rest-dying", "idle"];
const LINK = "backgrounds/.loop-folder";
const STILLS = "backgrounds/.loop-still"; // the paused picture (first frame), regenerated
const BLOCK = "aespa-loop"; // the layout block this sits in (resized when turned off / on)
const BAR = 30;
const CAPTION = 26; // the Agent buddy's caption line under its picture
const PIC = 240 / 432; // the buddy pictures' height / width (432x240, cut off at the feet)
function findNode(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) { const f = findNode(c, id); if (f) return f; }
  return null;
}
// mode "seconds": a new image every `every` s. mode "plays": after an animation has played
// `plays` times (its length from durations.sh); still images keep `every` s.
const config = () => {
  const c = shared(CONFIG) ?? {};
  return { dir: c.dir ?? null, every: Math.max(5, Math.min(120, Number(c.every) || 20)),
    mode: c.mode === "plays" ? "plays" : "seconds", plays: Math.max(1, Math.min(10, Number(c.plays) || 2)),
    off: Boolean(c.off), source: c.source === "agent" ? "agent" : "gifs", style: c.style === "2d" ? "2d" : "pixel", height: Math.max(120, Number(c.height) || 360) };
};
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const shortPath = (p) => { const h = home(); return p && h && p.startsWith(h) ? "~" + p.slice(h.length) : p ?? ""; };

export default class Loop extends View {
  init(_props, cx) {
    if (props()?.settings) return;
    this.files = [];
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    this.bag = saved?.bag ?? []; // this round's order
    this.pos = saved?.pos ?? 0;  // index of the one on screen
    this.dirKey = saved?.dirKey ?? null;
    this.since = Date.now();
    this.hovered = false;
    this.durations = {}; // image path -> ms per play (0: a still image)
    this.buddy = { "2d": {}, pixel: {} }; // the Agent buddy's scenes: style -> kind (KINDS) -> files
    this.bi = 0; this.bSince = Date.now();
    if (checking()) return;
    this.scan(cx); this.scanBuddy(cx);
    cx.timer.every(5 * 60 * 1000, (cx) => { this.scan(cx); this.scanBuddy(cx); });
    // 1 s tick: advance once `every` seconds have passed since the last change (a click
    // resets the clock), and pick up a new folder chosen in the settings.
    cx.timer.every(1000, (cx) => {
      const c = config();
      // Agent buddy: a new scene when the mood changes, and every `every` s.
      if (c.source === "agent") {
        const mood = this.buddyKind(this.mood());
        if (mood !== this.bMood) { this.bMood = mood; this.bi = Math.floor(Math.random() * 64); this.bSince = Date.now(); cx.notify(); }
        else if (!c.off && Date.now() - this.bSince >= c.every * 1000) { this.bi++; this.bSince = Date.now(); cx.notify(); }
        return;
      }
      this.bMood = null;
      if ((c.dir ?? DEFAULT_DIR) !== this.dirKey) { this.scan(cx); return; }
      // Show time only while an AI agent works and tokens are left; otherwise the
      // picture freezes (a still of it) and the clock waits.
      const mood = this.mood();
      if (mood !== this.lastMood) {
        this.lastMood = mood;
        if (mood === "dance") this.since = Date.now(); else this.freeze(cx);
        cx.notify();
      }
      if (!c.off && mood === "dance" && Date.now() - this.since >= this.turnMs(c)) this.next(cx);
    });
  }

  // "broke": a Claude plan limit (5 h or week) is used up · "idle": no AI agent is
  // working · "dance": show time.
  mood() {
    const u = shared("claude.usage")?.usage;
    const full = (w) => w && (Number(w.utilization) >= 100 || Boolean(w.locked_reason));
    if (u && (full(u.five_hour) || full(u.seven_day))) return "broke";
    return agents().some((a) => a.status === "working") ? "dance" : "idle";
  }

  // The Agent buddy's folder: asleep when a limit is used up, a coffee break with no agent at
  // work, and how tired it looks follows the 5-hour limit's use — at work and over coffee alike
  // (rest-tired/, rest-dying/ when the style has them, else rest/).
  buddyKind(mood) {
    const has = (k) => (this.buddy[config().style]?.[k] ?? []).length > 0;
    if (mood === "broke") return "idle";
    const w = shared("claude.usage")?.usage?.five_hour;
    const p = Number(w?.utilization_precise ?? w?.utilization);
    const stage = !isFinite(p) ? "" : p < 25 ? "-energetic" : p < 50 ? "" : p < 75 ? "-tired" : "-dying";
    if (mood === "idle") return has(`rest${stage}`) ? `rest${stage}` : has("rest") ? "rest" : "idle";
    return has(`work${stage}`) ? `work${stage}` : "work";
  }

  // When the used-up limit comes back: "3:00 PM", or "Mon 3:00 PM" if not today.
  backAt() {
    const u = shared("claude.usage")?.usage ?? {};
    const at = [u.five_hour, u.seven_day].filter((w) => w && Number(w.utilization) >= 100 && w.resets_at)
      .map((w) => new Date(w.resets_at)).sort((a, b) => b - a)[0];
    if (!at || isNaN(at)) return null;
    const h = at.getHours(), m = String(at.getMinutes()).padStart(2, "0");
    const time = `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
    const today = new Date().toDateString() === at.toDateString();
    return today ? time : `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][at.getDay()]} ${time}`;
  }

  // A still of the one on screen (its first frame), for the paused look. Photos are
  // their own still. A fresh file name each time, so the view doesn't keep an old one.
  freeze(cx) {
    const src = this.bag[this.pos];
    if (!src || !/\.(webp|gif)$/i.test(src)) { this.still = src ?? null; return; }
    const dir = `${appHome()}/${STILLS}`;
    const name = `${STILLS}/${Date.now()}.jpg`;
    cx.spawn(async (cx) => {
      try {
        await exec("sh", ["-c", 'mkdir -p "$1" && rm -f "$1"/*.jpg; sips -s format jpeg "$2" --out "$3" >/dev/null', "sh", dir, `${appHome()}/${src}`, `${appHome()}/${name}`]);
        this.still = name;
        cx.notify();
      } catch { this.still = null; }
    });
  }

  // The buddy's scenes: buddy/<style>/<kind>/ (animations or pictures), kinds as in KINDS.
  scanBuddy(cx) {
    cx.spawn(async (cx) => {
      for (const style of ["2d", "pixel"]) for (const kind of KINDS) {
        try {
          const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && ls -1 | grep -iE "\\.(webp|gif|jpe?g|png)$"', "ls", `${appHome()}/${BUDDY}/${style}/${kind}`]);
          this.buddy[style][kind] = r.stdout.split("\n").filter(Boolean).map((f) => `${BUDDY}/${style}/${kind}/${f}`);
        } catch {}
      }
      cx.notify();
    });
  }

  renderBuddy(t, c, mood, gear, power) {
    const kind = this.buddyKind(mood);
    const list = this.buddy[c.style]?.[kind] ?? [];
    const src = list.length ? list[this.bi % list.length] : null;
    const n = agents().filter((a) => a.status === "working").length;
    const caption = mood === "broke" ? `💸 Broke — ${this.backAt() ? `back at ${this.backAt()}` : "back soon-ish"}`
      : mood === "dance" ? `⚒ ${n} AI Agent${n === 1 ? "" : "s"} at work`
      : kind === "rest" ? "☕ No agents — coffee break" : "💤 No agents — on a break";
    // The picture (432x240, cut off at the feet) stands on the caption: full width, its height
    // from that, at the bottom of the block.
    const w = this.bw ?? 0;
    return v_flex().id("buddy").relative().size_full().overflow_hidden().bg(t.chrome).cursor_pointer().justify_end()
      .on_size_change((size, cx) => { const z = settings()?.zoom || 1, bw = size.width / z, bh = size.height / z;
        if (Math.abs((this.bw ?? 0) - bw) > 0.5 || Math.abs((this.bh ?? 0) - bh) > 0.5) { this.bw = bw; this.bh = bh; cx.notify(); }
        // The block fits the buddy: just the picture and its caption, so no empty space above
        // it covers the agents list (the GIFs keep their own height, config.height).
        const fit = Math.ceil(bw * PIC) + CAPTION;
        if (!c.off && bw > 0 && Math.abs(bh - fit) > 2) run("layout.resize", { id: BLOCK, px: fit }); })
      .on_hover((h, cx) => { this.hovered = h; cx.notify(); })
      .when(list.length > 1, (el) => el.tooltip("Click for another scene"))
      .on_click((_e, cx) => { this.bi++; this.bSince = Date.now(); cx.notify(); })
      .when(Boolean(src) && w > 0, (el) => el.child(image(src).w(w).h(w * PIC).flex_none()))
      .child(div().flex_none().w_full().pb(6).pt(2).px(8).text_color(t.muted)
        .text_size(11.5).text_center().truncate().child(caption))
      .when(this.hovered, (el) => el.child(gear).child(power));
  }

  // How long the image on screen stays: N seconds, or N plays of its animation.
  turnMs(c = config()) {
    const one = this.durations[this.bag[this.pos]] ?? 0;
    return c.mode === "plays" && one > 0 ? Math.max(1000, one * c.plays) : c.every * 1000;
  }

  // Each animation's length (sum of its frame durations), read in the background.
  readDurations(rel, cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", [`${appHome()}/mods/jayson-loop/durations.sh`, `${appHome()}/${rel}`], { timeout: 120000 });
        const d = {};
        for (const line of r.stdout.split("\n")) { const [f, ms] = line.split("\t"); if (f) d[`${rel}/${f}`] = Number(ms) || 0; }
        this.durations = d;
        cx.notify();
      } catch {}
    });
  }

  save() { localStorage.setItem(KEY, JSON.stringify({ bag: this.bag, pos: this.pos, dirKey: this.dirKey })); }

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

  // Read the folder; keep the round in step with it (a different folder starts a new round).
  scan(cx) {
    const c = config();
    const key = c.dir ?? DEFAULT_DIR;
    cx.spawn(async (cx) => {
      try {
        // A folder in the Herdr home ("Gifs") is used as is; one picked elsewhere
        // (an absolute path) is linked in so image() can show it.
        let rel = c.dir ?? DEFAULT_DIR;
        if (c.dir?.startsWith("/")) {
          await exec("ln", ["-sfn", c.dir, `${appHome()}/${LINK}`]);
          rel = LINK;
        }
        const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && find -L . -maxdepth 2 -type f ! -name ".*" | sed "s|^\\./||" | sort | grep -iE "\\.(webp|gif|jpe?g|png)$"', "ls", `${appHome()}/${rel}`]);
        this.files = r.stdout.split("\n").filter(Boolean).map((f) => `${rel}/${f}`);
        this.readDurations(rel, cx);
        if (key !== this.dirKey) { this.dirKey = key; this.bag = this.newRound(null); this.pos = 0; this.since = Date.now(); }
        else {
          const have = new Set(this.files);
          const current = this.bag[this.pos];
          const played = this.bag.slice(0, this.pos).filter((f) => have.has(f));
          const ahead = this.bag.slice(this.pos + 1).filter((f) => have.has(f));
          const inBag = new Set([...played, ...ahead, current]);
          for (const f of this.files) if (!inBag.has(f)) ahead.splice(Math.floor(Math.random() * (ahead.length + 1)), 0, f);
          if (have.has(current)) { this.bag = [...played, current, ...ahead]; this.pos = played.length; }
          else if (ahead.length) { this.bag = [...played, ...ahead]; this.pos = played.length; this.since = Date.now(); }
          else { this.bag = this.newRound(current); this.pos = 0; this.since = Date.now(); }
        }
        this.save();
        cx.notify();
      } catch {}
    });
  }

  // ── The settings dialog (this mod opened with props { settings: true }) ──
  renderSettings(t) {
    const c = config();
    const set = (patch) => setShared(CONFIG, { ...c, ...patch });
    const btn = (id, label, action, primary) => div().id(id).px(12).h(28).flex().items_center().rounded(6).text_size(12.5)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).border_1().border_color(primary ? t.solid : t.input)
      .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
    return v_flex().w_full().p(18).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("Loop settings"))
        .child(btn("ls-done", "Done", () => closeOverlay(props().overlay), true)))
      .child(v_flex().gap(6)
        .child(div().text_size(11.5).text_color(t.dim).child("Show"))
        .child(h_flex().gap(4).p(3).rounded(8).bg(t.surface).border_1().border_color(t.border)
          .children([["gifs", "🎞 GIFs"], ["agent", "🤖 Agent buddy"]].map(([s, label]) => div().id(`ls-src-${s}`)
            .flex_1().h(30).flex().items_center().justify_center().rounded(6).text_size(13).cursor_pointer()
            .bg(c.source === s ? t.raised : "#00000000").text_color(c.source === s ? t.foreground : t.muted)
            .when(c.source === s, (el) => el.font_semibold().shadow_xs())
            .hover((st) => st.text_color(t.foreground))
            .on_click(() => { set({ source: s }); if (s === "gifs" && !c.off) run("layout.resize", { id: BLOCK, px: c.height }); }).child(label)))))
      .when(c.source === "agent", (el) => el
        .child(div().text_size(12).text_color(t.muted).child("A little buddy that works while your AI Agents work — typing away, more tired as the 5-hour limit runs down — takes a coffee break when none are running, and sleeps when you are out of tokens."))
        .child(v_flex().gap(6)
          .child(div().text_size(11.5).text_color(t.dim).child("Style"))
          .child(h_flex().gap(4).p(3).rounded(8).bg(t.surface).border_1().border_color(t.border)
            .children([["pixel", "Pixel"], ["2d", "Cartoon"]].map(([s, label]) => div().id(`ls-style-${s}`)
              .flex_1().h(26).flex().items_center().justify_center().rounded(6).text_size(12.5).cursor_pointer()
              .bg(c.style === s ? t.raised : "#00000000").text_color(c.style === s ? t.foreground : t.muted)
              .when(c.style === s, (el) => el.font_semibold().shadow_xs())
              .hover((st) => st.text_color(t.foreground))
              .on_click(() => set({ style: s })).child(label)))))
        .child(v_flex().gap(6)
          .child(div().text_size(11.5).text_color(t.dim).child("Seconds per scene"))
          .child(h_flex().gap(8).items_center()
            .child(btn("lb-minus", "−", () => set({ every: Math.max(5, c.every - 5) })))
            .child(div().w(70).text_center().text_size(15).font_semibold().child(`${c.every} s`))
            .child(btn("lb-plus", "+", () => set({ every: Math.min(120, c.every + 5) }))))))
      .when(c.source === "gifs", (el) => el
      .child(v_flex().gap(6)
        .child(div().text_size(11.5).text_color(t.dim).child("Folder"))
        .child(div().px(10).py(7).rounded(6).bg(t.surface).border_1().border_color(t.border).truncate().text_size(12).text_color(t.muted)
          .child(c.dir?.startsWith("/") ? shortPath(c.dir) : `~/.config/herdr-app/${c.dir ?? DEFAULT_DIR}`))
        .child(h_flex().gap(8)
          .child(btn("ls-pick", "📁 Choose folder…", (_e, cx) => cx.spawn(async (cx) => {
            // macOS's own folder chooser, opened at the folder in use (Herdr's pickFolder
            // can't take a starting folder). Cancel → null.
            const start = c.dir?.startsWith("/") ? c.dir : `${appHome()}/${c.dir ?? DEFAULT_DIR}`;
            const dir = await exec("osascript", ["-e", "on run argv", "-e", "tell me to activate",
              "-e", 'return POSIX path of (choose folder with prompt "Folder for the loop" default location (POSIX file (item 1 of argv)))',
              "-e", "end run", start], { timeout: 600000 })
              .then((r) => (r.code === 0 ? r.stdout.trim().replace(/\/$/, "") || null : null))
              .catch(() => pickFolder({ prompt: "Choose" }).catch(() => null));
            if (dir) set({ dir });
            cx.notify();
          })))))
      .child(v_flex().gap(6)
        .child(div().text_size(11.5).text_color(t.dim).child("Next one after"))
        .child(h_flex().gap(4).p(3).rounded(8).bg(t.surface).border_1().border_color(t.border)
          .children([["seconds", "N seconds"], ["plays", "N plays"]].map(([m, label]) => div().id(`ls-mode-${m}`)
            .flex_1().h(26).flex().items_center().justify_center().rounded(6).text_size(12.5).cursor_pointer()
            .bg(c.mode === m ? t.raised : "#00000000").text_color(c.mode === m ? t.foreground : t.muted)
            .when(c.mode === m, (el) => el.font_semibold().shadow_xs())
            .hover((s) => s.text_color(t.foreground))
            .on_click(() => set({ mode: m })).child(label)))))
      .when(c.mode === "plays", (el) => el.child(v_flex().gap(6)
        .child(div().text_size(11.5).text_color(t.dim).child("Plays per animation"))
        .child(h_flex().gap(8).items_center()
          .child(btn("lp-minus", "−", () => set({ plays: Math.max(1, c.plays - 1) })))
          .child(div().w(70).text_center().text_size(15).font_semibold().child(`${c.plays}×`))
          .child(btn("lp-plus", "+", () => set({ plays: Math.min(10, c.plays + 1) }))))))
      .child(v_flex().gap(6)
        .child(div().text_size(11.5).text_color(t.dim).child(c.mode === "plays" ? "Seconds for still photos" : "Seconds per image"))
        .child(h_flex().gap(8).items_center()
          .child(btn("ls-minus", "−", () => set({ every: Math.max(5, c.every - 5) })))
          .child(div().w(70).text_center().text_size(15).font_semibold().child(`${c.every} s`))
          .child(btn("ls-plus", "+", () => set({ every: Math.min(120, c.every + 5) }))))));
  }

  // On / off: off folds the block to a thin bar (BAR px) with a button to turn it back on;
  // on brings back the height it had (config.height). Kept in "loop.config".off.
  setOn(on) {
    const c = config();
    const node = findNode(layout(), BLOCK);
    if (!on && node?.size?.px > BAR && c.source === "gifs") setShared(CONFIG, { ...(shared(CONFIG) ?? {}), off: true, height: node.size.px });
    else setShared(CONFIG, { ...(shared(CONFIG) ?? {}), off: !on });
    run("layout.resize", { id: BLOCK, px: on ? c.height : BAR });
    this.since = Date.now();
  }

  render() {
    const t = theme();
    if (props()?.settings) return this.renderSettings(t);
    const src = this.bag[this.pos];
    const c = config();
    if (c.off) {
      return h_flex().id("loop-off").size_full().px(10).gap(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
        .child(div().flex_1().truncate().text_size(11.5).text_color(t.dim).child("🙈 Nothing to see here, boss"))
        .child(div().id("loop-on").h(20).px(8).flex().items_center().rounded(5).text_size(11.5).cursor_pointer()
          .bg(t.raised).border_1().border_color(t.input).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground).border_color(t.accent))
          .tooltip("Coast is clear?").on_click(() => this.setOn(true)).child("👀 Peek"));
    }
    const mood = this.mood();
    // (Agent buddy: the block is just the buddy's picture and caption, so the corner is right above it.)
    const cornerTop = 6;
    const corner = (id, label, tip, action, right) => div().id(id).absolute().top(cornerTop).right(right).size(24).rounded(6).flex().items_center().justify_center()
      .bg("#000000aa").text_color("#ffffff").text_size(13).cursor_pointer().hover((s) => s.bg("#000000dd"))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(); })
      .child(label);
    const gear = corner("loop-gear", "⚙", "What to show, and timing",
      () => openOverlay({ mod: "jayson-loop", kind: "dialog", width: 420, height: 480, props: { settings: true } }), 6);
    const power = corner("loop-power", "⏻", "Boss incoming? Hide it", () => this.setOn(false), 34);
    if (c.source === "agent") return this.renderBuddy(t, c, mood, gear, power);
    // Not show time: the still, dimmed, with a word on top.
    if (src && mood !== "dance") {
      const [head, body] = mood === "broke"
        ? ["💸 Too bad! You're broke.", `Out of tokens — the dancers went home. ${this.backAt() ? `Back at ${this.backAt()}.` : "Back soon-ish."}`]
        : ["💤 No agents, no dance.", "Put an AI Agent to work — the show starts when they do!"];
      return div().id("loop").relative().size_full().overflow_hidden().bg(t.chrome)
        .on_hover((h, cx) => { this.hovered = h; cx.notify(); })
        .when(Boolean(this.still), (el) => el.child(image(this.still).absolute().inset_0().size_full().opacity(0.35)))
        .child(div().absolute().inset_0().bg("#000000a0"))
        .child(v_flex().absolute().inset_0().px(16).gap(6).items_center().justify_center()
          .child(div().text_size(14).font_semibold().text_color("#ffffff").text_center().child(head))
          .child(div().text_size(12).text_color("#ffffffcc").text_center().child(body)))
        .when(this.hovered, (el) => el.child(gear).child(power));
    }
    return div().id("loop").relative().size_full().overflow_hidden().bg(t.chrome).flex().items_center().justify_center()
      .cursor_pointer()
      .on_hover((h, cx) => { this.hovered = h; cx.notify(); })
      .tooltip(this.files.length > 1 ? `Click for the next one (${this.pos + 1} / ${this.bag.length}) · ${c.mode === "plays" ? `${c.plays} plays each` : `every ${c.every} s`}` : "")
      .on_click((_e, cx) => this.next(cx))
      .when(Boolean(src), (el) => el.child(image(src).size_full()))
      .when(!src, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(this.dirKey ? "No images in this folder" : "")))
      .when(this.hovered || !src, (el) => el.child(gear).child(power));
  }
}
