// Jayson's window: a strip above the terminals showing Taipei through a window.
// The sky follows the real time of day (sunrise/sunset from the forecast), the sun
// and moon move across it, stars twinkle at night, and clouds, rain, snow, fog and
// thunder follow the live weather (Open-Meteo, free, no key; only Taipei's
// coordinates are sent, every 15 minutes). Taipei 101's tip light shows the agents:
// orange pulse while one works, red blink when one needs you.
// Motion is native (.loop / .transition); timers only fetch data, tick the clock
// once a minute, and restart the falling rain/snow sheet once per lap.

import { View, div } from "gpui-kit";
import { agents, theme, props } from "herdr";

const CITY = { name: "台北", lat: 25.0330, lon: 121.5654, tz: "Asia/Taipei" };
const URL = `https://api.open-meteo.com/v1/forecast?latitude=${CITY.lat}&longitude=${CITY.lon}`
  + "&current=temperature_2m,weather_code,is_day,cloud_cover,wind_speed_10m"
  + `&daily=sunrise,sunset&timezone=${encodeURIComponent(CITY.tz)}&forecast_days=2`;
const WEATHER_EVERY = 15 * 60 * 1000;
const CLAUDE = "#d97757";

// ── Small helpers ───────────────────────────────────────────────
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, f) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * f));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// The same "random" layout every render: stars, clouds, buildings stay put.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const pad = (n) => String(n).padStart(2, "0");

// WMO weather code → what to draw and what to call it.
function weatherOf(code) {
  const c = Number(code);
  if (c === 0) return { kind: "clear", label: "晴" };
  if (c === 1) return { kind: "clear", label: "大致晴朗" };
  if (c === 2) return { kind: "cloudy", label: "多雲" };
  if (c === 3) return { kind: "overcast", label: "陰天" };
  if (c === 45 || c === 48) return { kind: "fog", label: "霧" };
  if (c >= 51 && c <= 57) return { kind: "rain", amount: 0.4, label: "毛毛雨" };
  if (c === 61 || c === 80) return { kind: "rain", amount: 0.6, label: c === 80 ? "陣雨" : "小雨" };
  if (c === 63 || c === 81 || c === 66) return { kind: "rain", amount: 0.85, label: c === 81 ? "陣雨" : "雨" };
  if (c === 65 || c === 82 || c === 67) return { kind: "rain", amount: 1, label: "大雨" };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { kind: "snow", amount: c === 75 || c === 86 ? 1 : 0.6, label: "雪" };
  if (c >= 95) return { kind: "storm", amount: 1, label: "雷雨" };
  return { kind: "cloudy", label: "多雲" };
}

// Sky colors (top, horizon) for each part of the day.
const SKY = {
  night: ["#0a0f24", "#1d2a4a"],
  dawn: ["#2f3a6b", "#f2a65a"],
  day: ["#3f86d6", "#a9d6f2"],
  dusk: ["#3b2c62", "#ef8a5a"],
};

export default class WindowView extends View {
  init(_props, cx) {
    this.w = 0;
    this.h = 0;
    this.lap = 0;
    this.falling = false;
    this.gen = 0;
    try { this.wx = JSON.parse(localStorage.getItem("weather") ?? "null"); } catch { this.wx = null; }
    if (!this.wx || Date.now() - (this.wx.at ?? 0) > WEATHER_EVERY) this.fetchWeather(cx);
    cx.timer.every(WEATHER_EVERY, (cx) => this.fetchWeather(cx));
    cx.timer.every(60000, (cx) => cx.notify()); // the sun, moon and clock move by the minute
    this.restartFall(cx);
  }

  fetchWeather(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(URL);
        const j = await r.json();
        const cur = j.current ?? {};
        this.wx = {
          at: Date.now(),
          temp: cur.temperature_2m,
          code: cur.weather_code,
          isDay: cur.is_day,
          cloud: cur.cloud_cover,
          wind: cur.wind_speed_10m,
          sunrise: j.daily?.sunrise ?? [],
          sunset: j.daily?.sunset ?? [],
        };
        localStorage.setItem("weather", JSON.stringify(this.wx));
        this.error = null;
      } catch (e) {
        this.error = "天氣暫時抓不到";
      }
      this.restartFall(cx);
      cx.notify();
    });
  }

  // Rain and snow fall as a sheet twice the strip's height sliding down one
  // height per lap (a linear transition), then a fresh sheet starts at the top:
  // the two halves are the same, so the jump doesn't show.
  restartFall(cx) {
    const gen = ++this.gen;
    const w = weatherOf(props()?.demo?.code ?? this.wx?.code);
    if (!(w.kind === "rain" || w.kind === "storm" || w.kind === "snow") || !this.h) { this.falling = false; return; }
    const ms = w.kind === "snow" ? 9000 : 1300;
    this.lap++;
    this.falling = false;
    cx.notify();
    cx.timer.after(50, (cx) => {
      if (gen !== this.gen) return;
      this.falling = true;
      cx.notify();
      cx.timer.after(ms + 30, (cx) => { if (gen === this.gen) this.restartFall(cx); });
    });
  }

  // Where in the day we are, from the forecast's sunrise/sunset (else the clock).
  phase(now) {
    const day = (list) => (list ?? []).map((s) => new Date(s).getTime()).filter((n) => n > 0);
    const rises = day(this.wx?.sunrise), sets = day(this.wx?.sunset);
    const d = new Date(now);
    const rise = rises[0] ?? new Date(d.getFullYear(), d.getMonth(), d.getDate(), 6, 0).getTime();
    const set = sets[0] ?? new Date(d.getFullYear(), d.getMonth(), d.getDate(), 17, 30).getTime();
    const nextRise = rises[1] ?? rise + 86400000;
    const H = 45 * 60000;
    let name = "night";
    if (Math.abs(now - rise) < H) name = "dawn";
    else if (Math.abs(now - set) < H) name = "dusk";
    else if (now > rise && now < set) name = "day";
    // Sun: 0 at sunrise, 1 at sunset. Moon: 0 at sunset, 1 at the next sunrise.
    const sun = (now - rise) / (set - rise);
    const nightStart = now >= set ? set : set - 86400000;
    const nightEnd = now >= set ? nextRise : rise;
    const moon = (now - nightStart) / (nightEnd - nightStart);
    return { name, sun, moon };
  }

  sky(top, bottom, h) {
    const bands = 36;
    return div().absolute().top(0).left(0).right(0).bottom(0).flex().flex_col()
      .children(Array.from({ length: bands }, (_, i) => div().w_full().h(h / bands + 1).bg(mix(top, bottom, i / (bands - 1)))));
  }

  body(x, y, size, color, glow) {
    const g = size * 2.6;
    return div().absolute().left(x - g / 2).top(y - g / 2).size(g).flex().items_center().justify_center()
      .child(div().absolute().size(g).rounded(g).bg(glow).loop("opacity", { from: 0.55, to: 1, period: 5200 }))
      .child(div().size(size).rounded(size).bg(color));
  }

  stars(w, h, amount) {
    if (amount <= 0) return [];
    const r = rng(7);
    const n = Math.round(46 * amount);
    return Array.from({ length: n }, (_, i) => {
      const x = r() * w, y = r() * h * 0.6, s = r() < 0.15 ? 2.5 : 1.5;
      return div().absolute().left(x).top(y).size(s).rounded(s).bg("#ffffff")
        .loop("opacity", { from: 0.2 + r() * 0.3, to: 0.95, period: 1600 + Math.floor(r() * 3600) });
    });
  }

  clouds(w, h, cover, night, dark) {
    const n = Math.round(clamp(cover, 0, 100) / 18);
    if (!n) return [];
    const r = rng(23);
    const color = dark ? (night ? "#2b3140" : "#8a919c") : night ? "#3a4256" : "#f6f8fb";
    return Array.from({ length: n }, (_, i) => {
      const cw = 70 + r() * 90, ch = cw * 0.34;
      const x = r() * (w - cw), y = 6 + r() * h * 0.38;
      const drift = 30 + r() * 50;
      return div().absolute().left(x).top(y).w(cw).h(ch).opacity(night ? 0.8 : 0.92)
        .loop("left", { from: x, to: x + drift, period: 38000 + Math.floor(r() * 26000), easing: "ease-in-out" })
        .child(div().absolute().left(0).bottom(0).w(cw).h(ch * 0.55).rounded(ch).bg(color))
        .child(div().absolute().left(cw * 0.18).top(ch * 0.12).size(ch * 0.75).rounded(ch).bg(color))
        .child(div().absolute().left(cw * 0.45).top(0).size(ch * 0.9).rounded(ch).bg(color));
    });
  }

  // Taipei's skyline: random towers with Taipei 101 a little right of centre.
  skyline(w, h, night, dayColor, tip) {
    const r = rng(101);
    const ground = h;
    const color = night ? "#070a12" : dayColor;
    const lit = "#ffd98a";
    const out = [];
    let x = -6;
    const towerX = w * 0.52;
    while (x < w) {
      const bw = 16 + r() * 34, bh = h * (0.12 + r() * 0.3);
      if (Math.abs(x + bw / 2 - towerX) > 40) {
        const b = div().absolute().left(x).top(ground - bh).w(bw).h(bh).bg(color);
        out.push(b);
        if (night) {
          // A few lit windows; some flicker slowly.
          for (let wy = ground - bh + 5; wy < ground - 4; wy += 7) {
            for (let wx = x + 3; wx < x + bw - 4; wx += 6) {
              if (r() < 0.22) {
                const win = div().absolute().left(wx).top(wy).w(2.5).h(3).bg(lit).opacity(0.85);
                out.push(r() < 0.2 ? win.loop("opacity", { from: 0.2, to: 0.9, period: 4000 + Math.floor(r() * 6000) }) : win);
              }
            }
          }
        }
      }
      x += bw + 2 + r() * 6;
    }
    // Taipei 101: a base, eight stacked flared sections, a crown and the spire.
    const tc = night ? "#0b0f1a" : mix(dayColor, "#000000", 0.12);
    let y = ground;
    const part = (bw, bh) => { y -= bh; out.push(div().absolute().left(towerX - bw / 2).top(y).w(bw).h(bh).bg(tc)); };
    part(36, h * 0.16);
    for (let i = 0; i < 8; i++) {
      part(26, h * 0.055);
      out.push(div().absolute().left(towerX - 16).top(y).w(32).h(2).bg(tc));
      if (night) out.push(div().absolute().left(towerX - 11).top(y + 3).w(22).h(1).bg("#4fb3ff").opacity(0.35));
    }
    part(14, h * 0.05);
    part(3, h * 0.12);
    // The tip light: the agents' state.
    out.push(div().absolute().left(towerX - 4).top(y - 7).size(8).rounded(4).bg(tip.color)
      .when(Boolean(tip.period), (el) => el.loop("opacity", { from: 0.15, to: 1, period: tip.period })));
    out.push(div().absolute().left(towerX - 11).top(y - 14).size(22).rounded(11).bg(tip.color + "40")
      .when(Boolean(tip.period), (el) => el.loop("opacity", { from: 0, to: 1, period: tip.period })));
    return out;
  }

  fall(w, h, kind, amount) {
    const n = Math.round((kind === "snow" ? 70 : 90) * amount);
    // The same drops in both halves (same seed), built twice: elements are single-use.
    const drops = () => {
      const r = rng(kind === "snow" ? 5 : 3);
      return Array.from({ length: n }, () => {
        const x = r() * w, y = r() * h;
        return kind === "snow"
          ? div().absolute().left(x).top(y).size(2 + r() * 2).rounded(3).bg("#ffffff").opacity(0.9)
            .loop("left", { from: x - 4, to: x + 4, period: 2400 + Math.floor(r() * 2000), easing: "ease-in-out" })
          : div().absolute().left(x).top(y).w(1).h(9 + r() * 8).bg("#b9d4f1").opacity(0.55);
      });
    };
    const half = (top) => div().absolute().left(0).top(top).w(w).h(h).children(drops());
    const ms = kind === "snow" ? 9000 : 1300;
    return div().id(`fall-${this.lap}`).absolute().left(0).w(w).h(h * 2)
      .top(this.falling ? 0 : -h)
      .transition("top", { duration: ms, easing: "linear" })
      .child(half(0)).child(half(h));
  }

  render() {
    const t = theme();
    // props().demo = { code, hour, cloud } previews a weather and time (for checking looks).
    const demo = props()?.demo;
    const now = demo?.hour != null ? new Date().setHours(demo.hour, 0, 0, 0) : Date.now();
    const wx = demo ? { ...(this.wx ?? { temp: 20, wind: 5, at: Date.now() }), code: demo.code ?? this.wx?.code, cloud: demo.cloud ?? 60 } : this.wx;
    const w = this.w, h = this.h;
    const weather = weatherOf(wx?.code);
    const ph = this.phase(now);
    const night = ph.name === "night";
    const gloomy = ["overcast", "rain", "storm", "snow", "fog"].includes(weather.kind) || (wx?.cloud ?? 0) > 80;
    const gray = night ? "#151a24" : "#7d8794";
    let [top, bottom] = SKY[ph.name];
    if (gloomy) { top = mix(top, gray, 0.55); bottom = mix(bottom, gray, 0.55); }

    // Agents → Taipei 101's tip light.
    const list = agents();
    const tip = list.some((a) => a.status === "blocked") ? { color: "#ff4d4f", period: 700 }
      : list.some((a) => a.status === "working") ? { color: CLAUDE, period: 1500 }
      : { color: night ? "#ff6b6b" : "#c7ccd4", period: night ? 3000 : 0 };

    const root = div().id("window-root").relative().size_full().overflow_hidden().rounded(10)
      .border_1().border_color(t.border).bg(top)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.w) > 1 || Math.abs(size.height - this.h) > 1) {
          this.w = size.width; this.h = size.height; this.restartFall(cx); cx.notify();
        }
      });
    if (!w || !h) return root;

    const sunUp = ph.sun > -0.02 && ph.sun < 1.02;
    const arc = (p) => ({ x: w * (0.06 + 0.88 * clamp(p, 0, 1)), y: h * 0.78 - Math.sin(Math.PI * clamp(p, 0, 1)) * h * 0.6 });
    const sunAt = arc(ph.sun), moonAt = arc(ph.moon);
    const starAmount = (night ? 1 : ph.name === "day" ? 0 : 0.35) * (1 - clamp((wx?.cloud ?? 0) / 100, 0, 0.9));
    const timeText = (() => { const d = new Date(now); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; })();
    const label = wx ? `${Math.round(wx.temp)}° ${weather.label} · ${CITY.name} · ${timeText}` : `${CITY.name} · ${timeText}`;
    const working = list.filter((a) => a.status === "working").length;
    const needs = list.filter((a) => a.status === "blocked").length;

    return root
      .tooltip(wx ? `${CITY.name} ${weather.label} ${Math.round(wx.temp)}°C · 雲量 ${wx.cloud}% · 風速 ${wx.wind} km/h · 更新於 ${new Date(wx.at).toTimeString().slice(0, 5)} (Open-Meteo)` : (this.error ?? "讀取天氣中…"))
      .child(this.sky(top, bottom, h))
      .children(this.stars(w, h, starAmount))
      .when(sunUp && !(gloomy && (wx?.cloud ?? 0) > 90), (el) => el.child(this.body(sunAt.x, sunAt.y, 20, ph.name === "day" ? "#fff2c4" : "#ffcf8a", ph.name === "day" ? "#fff6d633" : "#ffb36b44")))
      .when(!sunUp && !(gloomy && (wx?.cloud ?? 0) > 85), (el) => el.child(this.body(moonAt.x, moonAt.y, 16, "#eceadf", "#dfe6ff22")))
      .children(this.clouds(w, h, wx?.cloud ?? 0, night, gloomy))
      .when(weather.kind === "fog", (el) => el.child(div().absolute().top(0).left(0).right(0).bottom(0).bg((night ? "#3a4252" : "#c9cfd6") + "66")
        .loop("opacity", { from: 0.6, to: 1, period: 9000 })))
      .children(this.skyline(w, h, night || ph.name === "dusk" && gloomy, mix(bottom, "#1d2433", 0.72), tip))
      .when(["rain", "storm", "snow"].includes(weather.kind), (el) => el.child(this.fall(w, h, weather.kind === "snow" ? "snow" : "rain", weather.amount ?? 0.6)))
      .when(weather.kind === "storm", (el) => el.child(div().absolute().top(0).left(0).right(0).bottom(0).bg("#ffffff")
        .loop("opacity", { from: 0, to: 0.12, period: 6000, easing: "ease-in" })))
      // The window: two mullions and a frame line, over the view.
      .child(div().absolute().top(0).bottom(0).left(w / 3 - 2).w(4).bg(t.chrome).opacity(0.9))
      .child(div().absolute().top(0).bottom(0).left((2 * w) / 3 - 2).w(4).bg(t.chrome).opacity(0.9))
      // Weather and agents, small, bottom left.
      .child(div().absolute().left(10).bottom(8).flex().items_center().gap(8).px(8).h(20).rounded(10).bg("#00000066")
        .text_size(11).text_color("#f2f4f8")
        .child(div().child(label))
        .when(working > 0 || needs > 0, (el) => el.child(div().text_color(needs ? "#ff8a8a" : "#ffb38f")
          .child(needs ? `● ${needs} needs you` : `● ${working} working`))));
  }
}
