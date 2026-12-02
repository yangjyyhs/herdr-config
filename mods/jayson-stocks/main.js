// Stock ticker for the top bar: the US and Taiwan market indices (always on) and the
// stocks you pick, scrolling left without stopping.
//   Index:  S&P 500  7,420.30  ▲16.10  +0.22%     (points and percent)
//   Stock:  台積電  2,310  ▲1.32%                  (price and percent)
// Quotes, no API key:
//   US (and the indices)  CNBC  quote.cnbc.com/quote-html-webservice/restQuote/...
//   Taiwan (listed, OTC)   TWSE  mis.twse.com.tw/stock/api/getStockInfo.jsp
// Refreshed every 1, 2 or 5 minutes. Click it: add/remove stocks, refresh time, colours.
// Settings are shared state "stocks.config" { symbols: ["tw:2330", "us:AAPL"], every: minutes,
//   redUp: true (Taiwan colours: red up, green down) | false, speed: px/s }.
// The last quotes are kept in "stocks.quotes" so a restart shows them at once.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, exec, shared, setShared, openOverlay, closeOverlay, checking } from "herdr";

const CONFIG = "stocks.config";
const QUOTES = "stocks.quotes";
const INDICES = [
  { key: "us:.SPX", name: "S&P 500" },
  { key: "us:.IXIC", name: "Nasdaq" },
  { key: "us:.DJI", name: "Dow" },
  { key: "tw:T00", name: "加權指數" },
];
const EVERY = [1, 2, 5];
const GAP = 34;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

function config() {
  const c = shared(CONFIG) ?? {};
  return {
    symbols: Array.isArray(c.symbols) ? c.symbols : ["tw:2330"],
    every: EVERY.includes(Number(c.every)) ? Number(c.every) : 2,
    redUp: c.redUp !== false,
    speed: Math.max(10, Math.min(150, Number(c.speed) || 35)),
  };
}
const save = (patch) => setShared(CONFIG, { ...config(), ...patch });
const num = (s) => { const n = parseFloat(String(s ?? "").replace(/[,+%]/g, "")); return Number.isFinite(n) ? n : null; };
// 7420.3 → "7,420.30" (no Intl here: done by hand).
const fmt = (n, d = 2) => {
  if (n == null || !Number.isFinite(n)) return "–";
  const [i, f] = Math.abs(n).toFixed(d).split(".");
  return (n < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
};
// What someone types → a key: 2330, 2330.TW, 00878 → tw:…; AAPL, nvda → us:…
function keyOf(text) {
  const s = text.trim().toUpperCase().replace(/\.(TW|TWO)$/, "");
  if (!s) return null;
  if (/^\d{4,6}[A-Z]?$/.test(s)) return `tw:${s}`;
  if (/^[A-Z.\-]{1,10}$/.test(s)) return `us:${s}`;
  return null;
}

// Fetch every quote: one CNBC call, one TWSE call. → { key: { name, price, change, pct } }
async function fetchQuotes(keys) {
  const out = {};
  const us = keys.filter((k) => k.startsWith("us:")).map((k) => k.slice(3));
  const tw = keys.filter((k) => k.startsWith("tw:")).map((k) => k.slice(3));
  const jobs = [];
  if (us.length) jobs.push((async () => {
    const url = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols="
      + encodeURIComponent(us.join("|")) + "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json";
    const r = await exec("curl", ["-s", "--max-time", "12", "-A", UA, url], { timeout: 15000 });
    let list = JSON.parse(r.stdout)?.FormattedQuoteResult?.FormattedQuote ?? [];
    if (!Array.isArray(list)) list = [list];
    for (const q of list) {
      if (!q?.symbol || num(q.last) == null) continue;
      out[`us:${q.symbol}`] = { name: q.symbol, price: num(q.last), change: num(q.change), pct: num(q.change_pct) };
    }
  })());
  if (tw.length) jobs.push((async () => {
    // A code may be listed (tse) or OTC (otc): ask for both, keep what comes back.
    const ch = tw.flatMap((c) => c.toLowerCase() === "t00" ? ["tse_t00.tw"] : [`tse_${c.toLowerCase()}.tw`, `otc_${c.toLowerCase()}.tw`]);
    const url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(ch.join("|")) + "&json=1&delay=0";
    const r = await exec("curl", ["-s", "--max-time", "12", "-A", UA, url], { timeout: 15000 });
    for (const q of JSON.parse(r.stdout)?.msgArray ?? []) {
      const prev = num(q.y);
      // No trade yet ("-"): the best bid, else yesterday's close.
      const price = num(q.z) ?? num(String(q.b ?? "").split("_")[0]) ?? prev;
      if (price == null || prev == null) continue;
      const change = price - prev;
      out[`tw:${String(q.c).toUpperCase()}`] = { name: q.n, price, change, pct: prev ? (change / prev) * 100 : 0 };
    }
  })());
  await Promise.allSettled(jobs);
  return out;
}

export default class Stocks extends View {
  init(_props, cx) {
    if (props()?.config) {
      this.text = "";
      this.input = InputState.new({ placeholder: "2330 or AAPL" });
      this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.bad = false; cx.notify(); });
      this.input.focus();
      cx.timer.after(400, () => this.input.focus());
      this.handle = cx.focus_handle();
      return;
    }
    this.stripW = 0; this.viewW = 0; this.lap = 0; this.gen = 0; this.moving = false;
    this.speed = config().speed;
    this.fetchedFor = "";
    this.at = shared(QUOTES)?.at ?? 0;
    if (checking()) return;
    // Every 10 s: refresh when the time is up or the list changed.
    const tick = (cx) => {
      const c = config();
      const want = JSON.stringify(c.symbols);
      if (want !== this.fetchedFor || Date.now() - this.at >= c.every * 60000) this.refresh(cx);
      if (c.speed !== this.speed) { this.speed = c.speed; this.restartScroll(cx); }
    };
    tick(cx);
    cx.timer.every(10000, tick);
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    const c = config();
    const keys = [...INDICES.map((i) => i.key), ...c.symbols];
    this.fetchedFor = JSON.stringify(c.symbols);
    cx.spawn(async (cx) => {
      try {
        const got = await fetchQuotes(keys);
        if (Object.keys(got).length) {
          this.at = Date.now();
          setShared(QUOTES, { at: this.at, quotes: { ...(shared(QUOTES)?.quotes ?? {}), ...got } });
        }
      } catch {}
      this.busy = false;
      cx.notify();
    });
  }

  // Starts a lap: a new strip at 0, then (next frame) it slides to -stripW.
  restartScroll(cx) {
    const gen = ++this.gen;
    this.lap++;
    this.moving = false;
    cx.notify();
    if (!this.stripW) return;
    const duration = Math.round((this.stripW / this.speed) * 1000);
    cx.timer.after(50, (cx) => {
      if (gen !== this.gen) return;
      this.moving = true;
      cx.notify();
      cx.timer.after(duration + 30, (cx) => { if (gen === this.gen) this.restartScroll(cx); });
    });
  }

  colors(t, change) {
    const { redUp } = config();
    if (!change) return t.dim;
    const up = change > 0;
    return up === redUp ? "#f87171" : "#4ade80";
  }

  item(t, entry, q) {
    const seg = (text, color, bold) => div().flex_none().text_color(color).when(Boolean(bold), (el) => el.font_semibold()).child(text);
    const name = entry.name ?? q?.name ?? entry.key.slice(3);
    if (!q) return h_flex().flex_none().gap(6).items_center().pr(GAP).child(seg(name, t.muted, true)).child(seg("–", t.dim));
    const col = this.colors(t, q.change);
    const arrow = q.change > 0 ? "▲" : q.change < 0 ? "▼" : "■";
    const pct = `${q.pct > 0 ? "+" : ""}${fmt(q.pct)}%`;
    const row = h_flex().flex_none().gap(6).items_center().pr(GAP).child(seg(name, t.foreground, true));
    return entry.index
      ? row.child(seg(fmt(q.price), t.muted)).child(seg(`${arrow}${fmt(Math.abs(q.change))}`, col, true)).child(seg(pct, col))
      : row.child(seg(fmt(q.price, q.price >= 1000 ? 0 : 2), t.muted)).child(seg(`${arrow}${pct.replace(/^[+-]/, "")}`, col, true));
  }

  render() {
    const t = theme();
    if (props()?.config) return this.renderConfig(t);
    const c = config();
    const quotes = shared(QUOTES)?.quotes ?? {};
    const entries = [
      ...INDICES.map((i) => ({ ...i, index: true })),
      ...c.symbols.map((key) => ({ key, name: quotes[key]?.name })),
    ];
    const open = () => openOverlay({ mod: "jayson-stocks", kind: "dialog", width: 440, height: 520, props: { config: true } });
    const copies = Math.max(2, this.stripW ? Math.ceil(this.viewW / this.stripW) + 1 : 2);
    const line = (k) => h_flex().flex_none().items_center().children(entries.map((e) => this.item(t, e, quotes[e.key])))
      .when(k === 0, (el) => el.id("stocks-line").on_size_change((size, cx) => {
        if (Math.abs(size.width - this.stripW) > 1) { this.stripW = size.width; this.restartScroll(cx); }
      }));
    const W = this.stripW;
    const strip = h_flex().id(`stocks-strip-${this.lap}`).absolute().top(0).bottom(0).items_center()
      .left(this.moving && W ? -W : 0)
      .transition("left", { duration: Math.max(100, Math.round((W / this.speed) * 1000)), easing: "linear" })
      .children(Array.from({ length: copies }, (_, k) => line(k)));
    const ago = this.at ? Math.max(0, Math.round((Date.now() - this.at) / 60000)) : null;
    return h_flex().size_full().items_center().pr(10)
      .child(h_flex().id("stocks").flex_1().min_w(0).h(26).pl(10).gap(8).items_center().rounded(6)
        .bg(t.raised).border_1().border_color(t.input).shadow_xs().text_size(12.5).cursor_pointer().overflow_hidden()
        .hover((s) => s.bg(t.hover).border_color(t.accent))
        .tooltip(`${ago == null ? "Loading quotes…" : `Updated ${ago ? `${ago} min ago` : "just now"}`} · every ${c.every} min · click to choose stocks`)
        .on_click(open)
        .child(div().flex_none().text_size(12).text_color(t.dim).child("📈"))
        .child(div().id("stocks-view").relative().flex_1().min_w(0).h_full().overflow_hidden()
          .on_size_change((size, cx) => { if (Math.abs(size.width - this.viewW) > 1) { this.viewW = size.width; cx.notify(); } })
          .child(strip)));
  }

  add(cx) {
    const key = keyOf(this.text);
    const c = config();
    if (!key) { this.bad = true; cx.notify(); return; }
    if (!c.symbols.includes(key)) save({ symbols: [...c.symbols, key] });
    this.text = "";
    this.input.set_value("");
    cx.notify();
  }

  renderConfig(t) {
    const p = props();
    const c = config();
    const quotes = shared(QUOTES)?.quotes ?? {};
    const btn = (id, label, action, primary) => div().id(id).h(30).px(12).flex().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const seg = (id, options, value, set) => h_flex().gap(4).p(3).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .children(options.map(([v, label]) => div().id(`${id}-${v}`).flex_1().h(26).flex().items_center().justify_center().rounded(6).text_size(12.5).cursor_pointer()
        .bg(value === v ? t.raised : "#00000000").text_color(value === v ? t.foreground : t.muted)
        .when(value === v, (el) => el.font_semibold().shadow_xs()).hover((s) => s.text_color(t.foreground))
        .on_click(() => set(v)).child(label)));
    const label = (text) => div().text_size(11.5).text_color(t.dim).child(text);
    const row = (key, name, removable) => {
      const q = quotes[key];
      return h_flex().id(`row-${key}`).h(30).px(10).gap(8).items_center().rounded(6).hover((s) => s.bg(t.hover))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(name ?? q?.name ?? key.slice(3)))
        .child(div().text_size(11.5).text_color(t.dim).child(key.startsWith("tw:") ? "TW" : "US"))
        .child(div().w(64).text_size(12).text_color(q ? this.colors(t, q.change) : t.dim).child(q ? `${q.pct > 0 ? "+" : ""}${fmt(q.pct)}%` : "not found?"))
        .child(removable
          ? div().id(`rm-${key}`).size(22).flex().items_center().justify_center().rounded(5).text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Remove")
            .on_click(() => save({ symbols: config().symbols.filter((k) => k !== key) })).child("×")
          : div().w(22).text_size(10.5).text_color(t.dim).child("🔒"));
    };
    return v_flex().id("stocks-config").track_focus(this.handle).size_full().p(18).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); }
        if (e.key === "enter") { this.add(cx); cx.stop_propagation(); }
      })
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("Stock ticker"))
        .child(btn("st-done", "Done", () => closeOverlay(p.overlay), true)))
      .child(v_flex().gap(6)
        .child(label("Add a stock — Taiwan: 2330, 00878 · US: AAPL, NVDA"))
        .child(h_flex().gap(8)
          .child(Input.new(this.input).flex_1().h(32).px(10).rounded(8).border_1().border_color(this.bad ? "#f87171" : t.accent).bg(t.background).text_size(12.8))
          .child(btn("st-add", "Add", (_e, cx) => this.add(cx)))))
      .child(v_flex().flex_1().min_h(0).gap(2).id("st-list").overflow_y_scroll()
        .children(INDICES.map((i) => row(i.key, i.name, false)))
        .children(c.symbols.map((k) => row(k, null, true))))
      .child(v_flex().gap(6).child(label("Refresh every"))
        .child(seg("st-every", EVERY.map((m) => [m, `${m} min`]), c.every, (v) => save({ every: v }))))
      .child(v_flex().gap(6).child(label("Colours"))
        .child(seg("st-col", [[true, "🔴 Up  🟢 Down (TW)"], [false, "🟢 Up  🔴 Down (US)"]], c.redUp, (v) => save({ redUp: v }))));
  }
}
