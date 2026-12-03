// Stock bar for the top of the window, left to right:
//   [US] S&P 500 · Nasdaq · Dow  [TW] 加權   (indices: fixed, never scroll; points and %)
//   ‹ [US] AAPL NVDA … [TW] 台積電 … ›       (your stocks: a ticker; price and %)
//   +                                          (new tab: the + menu, moved here from the tabs)
// US is blue, Taiwan amber (each group opens with its flag badge, each stock has a bar in
// its colour); up is green, down red. The ticker runs at the repo ticker's speed
// (shared "ticker.config".speed, set in the status bar's ticker settings).
// Quotes, no API key:
//   US (and its indices)  CNBC  quote.cnbc.com/quote-html-webservice/restQuote/...
//   Taiwan (listed, OTC)   TWSE  mis.twse.com.tw/stock/api/getStockInfo.jsp
// Refreshed every 1, 2 or 5 minutes. Click the ticker: add/remove stocks, refresh time.
// Settings: shared "stocks.config" { symbols: ["tw:2330", "us:AAPL"], every: minutes }.
// The last quotes are kept in "stocks.quotes" so a restart shows them at once.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, exec, shared, setShared, openOverlay, closeOverlay, checking } from "herdr";

const CONFIG = "stocks.config";
const QUOTES = "stocks.quotes";
const MARKETS = {
  us: { flag: "🇺🇸", label: "US", title: "US stocks", color: "#3b82f6" },
  tw: { flag: "🇹🇼", label: "TW", title: "Taiwan stocks", color: "#f59e0b" },
};
const INDICES = [
  { key: "us:.SPX", name: "S&P 500" },
  { key: "us:.IXIC", name: "Nasdaq" },
  { key: "us:.DJI", name: "Dow" },
  { key: "tw:T00", name: "加權" },
];
const UP = "#4ade80", DOWN = "#f87171";
const EVERY = [1, 2, 5];
const GAP = 26;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

function config() {
  const c = shared(CONFIG) ?? {};
  return {
    symbols: Array.isArray(c.symbols) ? c.symbols : ["tw:2330"],
    every: EVERY.includes(Number(c.every)) ? Number(c.every) : 2,
  };
}
// The repo ticker's speed (px/s), so both bars move together.
const speedNow = () => { const s = Number(shared("ticker.config")?.speed); return s > 0 ? Math.max(10, Math.min(200, s)) : 25; };
const save = (patch) => setShared(CONFIG, { ...config(), ...patch });
const market = (key) => key.slice(0, 2);
const num = (s) => { const n = parseFloat(String(s ?? "").replace(/[,+%]/g, "")); return Number.isFinite(n) ? n : null; };
// 7420.3 → "7,420.30" (no Intl here: done by hand).
const fmt = (n, d = 2) => {
  if (n == null || !Number.isFinite(n)) return "–";
  const [i, f] = Math.abs(n).toFixed(d).split(".");
  return (n < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
};
const tint = (t, change) => !change ? t.dim : change > 0 ? UP : DOWN;
const arrow = (change) => change > 0 ? "▲" : change < 0 ? "▼" : "■";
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
      this.input = InputState.new({ placeholder: "2330, 00878, AAPL, NVDA…" });
      this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.bad = false; cx.notify(); });
      this.input.focus();
      cx.timer.after(400, () => this.input.focus());
      this.handle = cx.focus_handle();
      return;
    }
    this.stripW = 0; this.viewW = 0; this.lap = 0; this.gen = 0; this.moving = false;
    this.speed = speedNow();
    this.fetchedFor = "";
    this.at = shared(QUOTES)?.at ?? 0;
    if (checking()) return;
    // Every 10 s: refresh when the time is up or the list changed; follow the repo
    // ticker's speed.
    const tick = (cx) => {
      const c = config();
      if (JSON.stringify(c.symbols) !== this.fetchedFor || Date.now() - this.at >= c.every * 60000) this.refresh(cx);
      const s = speedNow();
      if (s !== this.speed) { this.speed = s; this.restartScroll(cx); }
    };
    tick(cx);
    cx.timer.every(10000, tick);
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    const c = config();
    this.fetchedFor = JSON.stringify(c.symbols);
    cx.spawn(async (cx) => {
      try {
        const got = await fetchQuotes([...INDICES.map((i) => i.key), ...c.symbols]);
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

  // 🇺🇸 US / 🇹🇼 TW: a solid badge in the market's colour.
  badge(m) {
    const M = MARKETS[m];
    return h_flex().flex_none().h(18).px(6).gap(4).items_center().rounded(4).bg(M.color)
      .text_size(11).font_bold().text_color("#ffffff").child(M.flag).child(M.label);
  }

  seg(text, color, bold) {
    return div().flex_none().text_color(color).when(Boolean(bold), (el) => el.font_semibold()).child(text);
  }

  // A fixed index: name, level, points, percent.
  index(t, entry, q) {
    const row = h_flex().flex_none().gap(5).items_center().child(this.seg(entry.name, t.foreground, true));
    if (!q) return row.child(this.seg("–", t.dim));
    const col = tint(t, q.change);
    return row.child(this.seg(fmt(q.price), t.muted))
      .child(this.seg(`${arrow(q.change)}${fmt(Math.abs(q.change))}`, col, true))
      .child(this.seg(`${q.pct > 0 ? "+" : ""}${fmt(q.pct)}%`, col));
  }

  // A stock in the ticker: its market's bar, name, price, percent.
  stock(t, key, q) {
    const name = q?.name ?? key.slice(3);
    const row = h_flex().flex_none().gap(5).items_center().pr(GAP)
      .child(div().flex_none().w(3).h(14).rounded(2).bg(MARKETS[market(key)].color))
      .child(this.seg(name, t.foreground, true));
    if (!q) return row.child(this.seg("–", t.dim));
    const col = tint(t, q.change);
    return row.child(this.seg(fmt(q.price, q.price >= 1000 ? 0 : 2), t.muted))
      .child(this.seg(`${arrow(q.change)}${fmt(Math.abs(q.pct))}%`, col, true));
  }

  render() {
    const t = theme();
    if (props()?.config) return this.renderConfig(t);
    const c = config();
    const quotes = shared(QUOTES)?.quotes ?? {};
    const open = () => openOverlay({ mod: "jayson-stocks", kind: "dialog", width: 460, height: 600, props: { config: true } });
    const stop = (_e, cx) => cx.stop_propagation();
    const pill = (el) => el.h(26).px(10).gap(10).items_center().rounded(6).bg(t.raised).border_1().border_color(t.input).shadow_xs().text_size(12.5);

    // Fixed: each market's indices behind its badge.
    const fixed = (m) => h_flex().flex_none().gap(10).items_center().child(this.badge(m))
      .children(INDICES.filter((i) => market(i.key) === m).map((i) => this.index(t, i, quotes[i.key])));

    // Ticker: your stocks, US then Taiwan, each group behind its badge.
    const groups = ["us", "tw"].map((m) => [m, c.symbols.filter((k) => market(k) === m)]).filter(([, ks]) => ks.length);
    const line = (k) => h_flex().flex_none().items_center()
      .children(groups.map(([m, ks]) => h_flex().flex_none().items_center().gap(8)
        .child(this.badge(m)).child(h_flex().flex_none().items_center().children(ks.map((key) => this.stock(t, key, quotes[key]))))))
      .when(k === 0, (el) => el.id("stocks-line").on_size_change((size, cx) => {
        if (Math.abs(size.width - this.stripW) > 1) { this.stripW = size.width; this.restartScroll(cx); }
      }));
    const W = this.stripW;
    const copies = Math.max(2, W ? Math.ceil(this.viewW / W) + 1 : 2);
    const strip = h_flex().id(`stocks-strip-${this.lap}`).absolute().top(0).bottom(0).items_center()
      .left(this.moving && W ? -W : 0)
      .transition("left", { duration: Math.max(100, Math.round((W / this.speed) * 1000)), easing: "linear" })
      .children(Array.from({ length: copies }, (_, k) => line(k)));
    const ago = this.at ? Math.max(0, Math.round((Date.now() - this.at) / 60000)) : null;
    const when = ago == null ? "Loading quotes…" : `Updated ${ago ? `${ago} min ago` : "just now"}`;

    return h_flex().size_full().items_center().gap(6).pr(8)
      .child(pill(h_flex().id("stocks-fixed").flex_none().cursor_pointer()).hover((s) => s.bg(t.hover).border_color(t.accent))
        .on_mouse_down("left", stop).tooltip(`${when} · click to choose stocks`).on_click(open)
        .child(fixed("us")).child(div().w(1).h(14).bg(t.border)).child(fixed("tw")))
      .child(pill(h_flex().id("stocks").flex_1().min_w(0).pr(0).cursor_pointer().overflow_hidden())
        .hover((s) => s.bg(t.hover).border_color(t.accent))
        .on_mouse_down("left", stop).tooltip(`${when} · every ${c.every} min · click to choose stocks`).on_click(open)
        .child(groups.length
          ? div().id("stocks-view").relative().flex_1().min_w(0).h_full().overflow_hidden()
            .on_size_change((size, cx) => { if (Math.abs(size.width - this.viewW) > 1) { this.viewW = size.width; cx.notify(); } })
            .child(strip)
          : div().text_color(t.dim).child("No stocks yet · click to add")))
      // The + menu (new terminal, agents, worktree…), here at the right end of the bar.
      .child(div().id("stocks-new-tab").size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .text_size(16).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop).tooltip("New tab")
        .on_click(() => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })).child("+"));
  }

  add(cx) {
    const key = keyOf(this.text);
    if (!key) { this.bad = true; cx.notify(); return; }
    const c = config();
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
    const label = (text) => div().text_size(11.5).text_color(t.dim).child(text);
    const row = (key, name, removable) => {
      const q = quotes[key];
      return h_flex().id(`row-${key}`).h(30).pl(10).pr(4).gap(8).items_center().rounded(6).hover((s) => s.bg(t.hover))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).when(!removable, (el) => el.font_semibold())
          .child(name ?? q?.name ?? key.slice(3)))
        .child(div().text_size(11).text_color(t.dim).child(key.slice(3) !== (name ?? q?.name) && removable && market(key) === "tw" ? key.slice(3) : ""))
        .child(div().w(80).text_size(12).text_color(t.muted).child(q ? fmt(q.price, q.price >= 1000 ? 0 : 2) : ""))
        .child(div().w(70).text_size(12).font_semibold().text_color(q ? tint(t, q.change) : t.dim)
          .child(q ? `${arrow(q.change)}${fmt(Math.abs(q.pct))}%` : "not found?"))
        .child(removable
          ? div().id(`rm-${key}`).size(22).flex().items_center().justify_center().rounded(5).text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Remove")
            .on_click(() => save({ symbols: config().symbols.filter((k) => k !== key) })).child("×")
          : div().size(22).flex().items_center().justify_center().text_size(10).text_color(t.dim).tooltip("Index: always shown").child("📌"));
    };
    // One card per market: flag "logo", title, its index (fixed), then your stocks.
    const section = (m) => {
      const M = MARKETS[m];
      const mine = c.symbols.filter((k) => market(k) === m);
      return v_flex().rounded(10).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
        .child(h_flex().h(36).px(10).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().w(4).h(18).rounded(2).bg(M.color))
          .child(div().text_size(18).child(M.flag))
          .child(div().flex_1().text_size(13.5).font_semibold().child(M.title))
          .child(div().h(18).px(6).flex().items_center().rounded(4).bg(M.color).text_size(10.5).font_bold().text_color("#ffffff").child(M.label)))
        .child(v_flex().p(4).gap(1)
          .children(INDICES.filter((i) => market(i.key) === m).map((i) => row(i.key, i.name, false)))
          .when(Boolean(mine.length), (el) => el.child(div().h(1).mx(8).my(2).bg(t.border)))
          .children(mine.map((k) => row(k, null, true)))
          .when(!mine.length, (el) => el.child(div().px(10).py(6).text_size(11.5).text_color(t.dim)
            .child(m === "tw" ? "No Taiwan stocks yet — add one above (e.g. 2330)" : "No US stocks yet — add one above (e.g. AAPL)"))));
    };
    return v_flex().id("stocks-config").track_focus(this.handle).size_full().p(18).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); }
        if (e.key === "enter") { this.add(cx); cx.stop_propagation(); }
      })
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("Stocks"))
        .child(btn("st-done", "Done", () => closeOverlay(p.overlay), true)))
      .child(v_flex().gap(6)
        .child(label("Add a stock — numbers go to Taiwan (2330, 00878), letters to US (AAPL)"))
        .child(h_flex().gap(8)
          .child(Input.new(this.input).flex_1().h(32).px(10).rounded(8).border_1().border_color(this.bad ? DOWN : t.accent).bg(t.background).text_size(12.8))
          .child(btn("st-add", "Add", (_e, cx) => this.add(cx)))))
      .child(v_flex().id("st-list").flex_1().min_h(0).gap(10).overflow_y_scroll().child(section("us")).child(section("tw")))
      .child(v_flex().gap(6).child(label("Refresh every"))
        .child(h_flex().gap(4).p(3).rounded(8).bg(t.surface).border_1().border_color(t.border)
          .children(EVERY.map((m) => div().id(`st-every-${m}`).flex_1().h(26).flex().items_center().justify_center().rounded(6).text_size(12.5).cursor_pointer()
            .bg(c.every === m ? t.raised : "#00000000").text_color(c.every === m ? t.foreground : t.muted)
            .when(c.every === m, (el) => el.font_semibold().shadow_xs()).hover((s) => s.text_color(t.foreground))
            .on_click(() => save({ every: m })).child(`${m} min`)))))
      .child(div().text_size(10.5).text_color(t.dim).child("Speed follows the repo ticker at the bottom · up green, down red"));
  }
}
