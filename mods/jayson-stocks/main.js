// Stock bar for the top of the window, one group per market, then ↻ and +:
//   [▎US  S&P 500 ▼2.94 │ ⇅ AAPL 351.57 ▲0.11% ]  [▎TW  加權 ▲614.71 │ ⇅ 台積電 2,310 ▲1.32% ]  ↻  +
// Each group: its label (terminal style: dark frame, white mono text, a coloured line on
// the left), its pinned items (fixed), then a one-line ticker of its other items that
// slides up to the next one and stays N seconds on each.
// Indices show their level and the points they moved; stocks their price and percent.
// Up green, down red.
// Any item, index or stock, can be pinned or not, and removed, in the settings (click a group).
//
// Refreshing (the TWSE blocks callers that ask more than ~3 times in 5 s; its own data
// changes every 5 s):
//   pinned items     every `every` s (≥ 5) while their market is open
//   ticker items     when shown (and the next one, beforehand) if older than 15 s
//   market closed    nothing more often than every 5 minutes
//   ↻                everything now
//   Taiwan calls at least 2 s apart; each call asks for everything due at once.
// Quotes, no API key: CNBC (US, quote.cnbc.com restQuote) and the TWSE's quote service
// (Taiwan, listed and OTC, mis.twse.com.tw getStockInfo.jsp).
// Settings: shared "stocks.config" { items: [{ key: "us:.SPX" | "tw:2330", pinned }],
//   every: s (pinned refresh), pause: s (per ticker item) }. Quotes: "stocks.quotes".
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, exec, shared, setShared, openOverlay, closeOverlay, checking, settings } from "herdr";

const CONFIG = "stocks.config";
const QUOTES = "stocks.quotes";
const MARKETS = {
  us: { label: "US", title: "US market", line: "#5b7fa6" },
  tw: { label: "TW", title: "Taiwan market", line: "#4f8a8b" },
};
// Names for index symbols (CNBC's / the TWSE's codes).
const INDEX_NAMES = { "us:.SPX": "S&P 500", "us:.IXIC": "Nasdaq", "us:.DJI": "Dow", "us:.SOX": "SOX", "us:.NDX": "Nasdaq 100", "tw:T00": "加權", "tw:O00": "櫃買" };
const DEFAULT_ITEMS = [{ key: "us:.SPX", pinned: true }, { key: "tw:T00", pinned: true }, { key: "tw:2330", pinned: false }];
const UP = "#4ade80", DOWN = "#f87171";
const ROW = 26;           // ticker line height
const SLIDE = 350;        // ms for one slide up
const MIN_SCALE = 0.72;   // the smallest the markets scale to before they show less:
// everything; no "Closed" / index levels; just the pinned items; just Taiwan's.
const STAGES = [{}, { short: true }, { short: true, bare: true }, { short: true, bare: true, solo: true }];
const BUTTONS = 76;       // the bar's ↻ and + buttons, their gaps and its right padding
const STALE_SHOWN = 15;   // s: a ticker item older than this is refetched when it shows
const CLOSED_EVERY = 300; // s: at most this often while the market is closed
const TW_GAP = 2000;      // ms between Taiwan calls
const MONO = "JetBrains Mono";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

function config() {
  const c = shared(CONFIG) ?? {};
  let items = Array.isArray(c.items) ? c.items.filter((i) => i?.key) : null;
  // From the first version (symbols, indices always on): keep the stocks, unpinned.
  if (!items) items = [...DEFAULT_ITEMS, ...(c.symbols ?? []).filter((k) => !DEFAULT_ITEMS.some((d) => d.key === k)).map((key) => ({ key, pinned: false }))];
  return {
    items,
    every: Math.max(5, Math.min(120, Number(c.every) || 10)),
    pause: Math.max(2, Math.min(30, Number(c.pause) || 4)),
  };
}
const save = (patch) => setShared(CONFIG, { ...config(), ...patch });
const market = (key) => key.slice(0, 2);
const isIndex = (key) => key in INDEX_NAMES || key.startsWith("us:.");
const num = (s) => { const n = parseFloat(String(s ?? "").replace(/[,+%]/g, "")); return Number.isFinite(n) ? n : null; };
// 7420.3 → "7,420.30" (no Intl here: done by hand).
const fmt = (n, d = 2) => {
  if (n == null || !Number.isFinite(n)) return "–";
  const [i, f] = Math.abs(n).toFixed(d).split(".");
  return (n < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
};
// The name shown: yours (renamed in the settings), else the index's, else the quote's.
const nameOf = (item, q) => item?.name || INDEX_NAMES[item?.key] || q?.name || (item?.key ?? "").slice(3);
const STEP = 31; // settings row height + gap: one row of dragging
const tint = (t, change) => !change ? t.dim : change > 0 ? UP : DOWN;
const arrow = (change) => change > 0 ? "▲" : change < 0 ? "▼" : "■";
// What someone types → a key: 2330, 2330.TW, 00878 → tw:…; AAPL, .IXIC → us:…
function keyOf(text) {
  const s = text.trim().toUpperCase().replace(/\.(TW|TWO)$/, "");
  if (!s) return null;
  if (/^\d{4,6}[A-Z]?$/.test(s) || s === "T00" || s === "O00") return `tw:${s}`;
  if (/^[A-Z.\-]{1,10}$/.test(s)) return `us:${s}`;
  return null;
}

// A market's own clock: weekday, minutes since its midnight, and its date ("2026-12-04").
function marketClock(m, now = new Date()) {
  let off = 8; // Taipei
  if (m === "us") { // New York: daylight time from the 2nd Sunday of March to the 1st Sunday of November.
    const y = now.getUTCFullYear();
    const sunday = (month, nth) => { const first = new Date(Date.UTC(y, month, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + (nth - 1) * 7; };
    const dstStart = Date.UTC(y, 2, sunday(2, 2), 7), dstEnd = Date.UTC(y, 10, sunday(10, 1), 6);
    off = now.getTime() >= dstStart && now.getTime() < dstEnd ? -4 : -5;
  }
  const d = new Date(now.getTime() + off * 3600000);
  return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) };
}
const HOURS = { tw: [540, 815], us: [570, 960] }; // the regular session, minutes since midnight
// Where a market is now: "open" (the regular session), "pre" (Taiwan: a trading day, before
// the bell), "closed" (after the close, weekends, holidays), and for the US, which trades
// 23 hours a day, 5 days a week (Nasdaq and NYSE Arca, since Dec 6 2026; New York time):
// "night" 21:00–04:00 (Sunday night to Friday morning), "premkt" 04:00–09:30, "open"
// 09:30–16:00, "post" 16:00–20:00, then an hour's pause; Friday 20:00 to Sunday 21:00 closed.
// Neither quote service says so outright, so the clock decides, and the quotes catch
// holidays: 20 minutes after the bell, quotes that still show no trade today (each quote's
// `day`: the date of its last regular trade; null: none today; undefined: can't tell) mean
// there is no regular session today.
function marketStatus(m, quotes = shared(QUOTES)?.quotes ?? {}, now = new Date()) {
  const { day, min, date } = marketClock(m, now);
  const [open, close] = HOURS[m];
  if (m === "us") {
    if (day === 6) return "closed";
    if (day === 0) return min >= 1260 ? "night" : "closed";
    if (min < 240) return "night";
    if (min >= 1260) return day === 5 ? "closed" : "night";
    if (min >= 1200) return "closed";
    if (min < open) return "premkt";
    if (min >= close) return "post";
  } else {
    if (day < 1 || day > 5 || min > close) return "closed";
    if (min < open) return "pre";
  }
  if (min >= open + 20) {
    const told = Object.entries(quotes).filter(([k, q]) => market(k) === m && q?.day !== undefined).map(([, q]) => q.day);
    if (told.length && !told.includes(date)) return "closed";
  }
  return "open";
}
// Trading now (any session): quotes refresh as often as in the regular one.
const isOpen = (m) => !["pre", "closed"].includes(marketStatus(m));
const STATUS_LABEL = { pre: "Pre-open", closed: "Closed", night: "Overnight", premkt: "Pre-market", post: "After-hours" };

// One call per market for the given keys. → { key: { name, price, change, pct, at } }
async function fetchUS(codes) {
  const out = {};
  const url = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols="
    + encodeURIComponent(codes.join("|")) + "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json";
  const r = await exec("curl", ["-s", "--max-time", "12", "-A", UA, url], { timeout: 15000 });
  let list = JSON.parse(r.stdout)?.FormattedQuoteResult?.FormattedQuote ?? [];
  if (!Array.isArray(list)) list = [list];
  for (const q of list) {
    if (!q?.symbol || num(q.last) == null) continue;
    // day: the date of its last trade (in New York), for marketStatus's holiday check.
    const day = /^\d{4}-\d{2}-\d{2}/.test(q.last_time ?? "") ? q.last_time.slice(0, 10) : undefined;
    // Outside the regular session a stock's latest trade is its extended quote (pre-market,
    // after-hours, overnight), its change from the last regular close. Indices have none.
    const x = q.curmktstatus !== "REG_MKT" && num(q.ExtendedMktQuote?.last) != null ? q.ExtendedMktQuote : null;
    out[`us:${q.symbol}`] = x
      ? { name: q.symbol, price: num(x.last), change: num(x.change), pct: num(x.change_pct), at: Date.now(), day, ext: x.type ?? true }
      : { name: q.symbol, price: num(q.last), change: num(q.change), pct: num(q.change_pct), at: Date.now(), day };
  }
  return out;
}
async function fetchTW(codes) {
  const out = {};
  // A code may be listed (tse) or OTC (otc): ask for both, keep what comes back.
  const ch = codes.flatMap((c) => {
    const l = c.toLowerCase();
    return l === "t00" ? ["tse_t00.tw"] : l === "o00" ? ["otc_o00.tw"] : [`tse_${l}.tw`, `otc_${l}.tw`];
  });
  const url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + encodeURIComponent(ch.join("|")) + "&json=1&delay=0";
  const r = await exec("curl", ["-s", "--max-time", "12", "-A", UA, url], { timeout: 15000 });
  for (const q of JSON.parse(r.stdout)?.msgArray ?? []) {
    const prev = num(q.y);
    // No trade yet ("-"): the best bid, else yesterday's close.
    const price = num(q.z) ?? num(String(q.b ?? "").split("_")[0]) ?? prev;
    if (price == null || prev == null) continue;
    const change = price - prev;
    // day: today if it traded today (volume > 0), null if not; an index reports no volume.
    const day = q.v == null ? undefined : num(q.v) > 0 && /^\d{8}$/.test(q.d ?? "") ? `${q.d.slice(0, 4)}-${q.d.slice(4, 6)}-${q.d.slice(6)}` : null;
    out[`tw:${String(q.c).toUpperCase()}`] = { name: q.n, price, change, pct: prev ? (change / prev) * 100 : 0, at: Date.now(), day };
  }
  return out;
}

export default class Stocks extends View {
  init(_props, cx) {
    if (props()?.config) {
      this.text = "";
      this.input = InputState.new({ placeholder: "2330, 00878, AAPL, .IXIC…" });
      this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.bad = false; cx.notify(); });
      this.input.focus();
      cx.timer.after(400, () => this.input.focus());
      this.handle = cx.focus_handle();
      // Renaming one row (✎): its key, in this field. Dragging one: { key, m, y0, dy }.
      this.editing = null;
      this.renameInput = InputState.new({ placeholder: "Name" });
      this.drag = null;
      return;
    }
    // Per market: which ticker item shows, whether it's sliding, since when it shows.
    this.tk = { us: { pos: 0, lap: 0, moving: false, since: Date.now() }, tw: { pos: 0, lap: 0, moving: false, since: Date.now() } };
    this.w = {}; // measured widths at full size: itemW / labelW → px
    this.busy = { us: false, tw: false };
    this.lastTw = 0;
    this.force = false;
    if (checking()) return;
    this.tick(cx);
    cx.timer.every(1000, (cx) => this.tick(cx));
  }

  // A market's ticker items: the ones that aren't pinned.
  tickerKeys(m, c = config()) { return c.items.filter((i) => !i.pinned && market(i.key) === m).map((i) => i.key); }

  // Every second: slide tickers whose time is up, and fetch what's due.
  tick(cx) {
    const c = config();
    const now = Date.now();
    for (const m of ["us", "tw"]) {
      const keys = this.tickerKeys(m, c);
      const k = this.tk[m];
      if (k.pos >= keys.length) k.pos = 0;
      if (keys.length > 1 && !k.moving && now - k.since >= c.pause * 1000) this.slide(m, keys.length, cx);
    }
    this.fetchDue(cx, c);
  }

  // Slide up to the next item; once it's there, it becomes the shown one (a new lap starts
  // at top 0 with no movement).
  slide(m, n, cx) {
    const k = this.tk[m];
    k.moving = true;
    cx.notify();
    cx.timer.after(SLIDE + 40, (cx) => {
      k.pos = (k.pos + 1) % Math.max(1, n);
      // Back at the first: a new column at top 0, so it jumps there without sliding.
      if (k.pos === 0) k.lap++;
      k.moving = false;
      k.since = Date.now();
      cx.notify();
    });
  }

  fetchDue(cx, c = config()) {
    const quotes = shared(QUOTES)?.quotes ?? {};
    const now = Date.now();
    const age = (key) => (now - (quotes[key]?.at ?? 0)) / 1000;
    for (const m of ["us", "tw"]) {
      if (this.busy[m] || (m === "tw" && now - this.lastTw < TW_GAP)) continue;
      const open = isOpen(m);
      const due = new Set();
      for (const i of c.items) {
        if (market(i.key) !== m) continue;
        if (this.force || (i.pinned && age(i.key) >= (open ? c.every : CLOSED_EVERY))) due.add(i.key);
      }
      // The ticker's shown item and the next one.
      const keys = this.tickerKeys(m, c);
      const k = this.tk[m];
      for (const key of [keys[k.pos], keys[(k.pos + 1) % Math.max(1, keys.length)]]) {
        if (key && age(key) >= (open ? STALE_SHOWN : CLOSED_EVERY)) due.add(key);
      }
      if (due.size) this.fetch(m, [...due], cx);
    }
    this.force = false;
  }

  fetch(m, keys, cx) {
    this.busy[m] = true;
    if (m === "tw") this.lastTw = Date.now();
    cx.spawn(async (cx) => {
      try {
        const got = await (m === "us" ? fetchUS : fetchTW)(keys.map((k) => k.slice(3)));
        if (Object.keys(got).length) setShared(QUOTES, { at: Date.now(), quotes: { ...(shared(QUOTES)?.quotes ?? {}), ...got } });
      } catch {}
      this.busy[m] = false;
      cx.notify();
    });
  }

  seg(text, color, bold) {
    return div().flex_none().text_color(color).when(Boolean(bold), (el) => el.font_semibold()).child(text);
  }

  // Terminal-style market label: dark frame, white mono text, a coloured line on the left.
  // `state` (in the bar): outside the regular session a dim tag follows the name (Overnight,
  // Pre-market, After-hours, Pre-open, Closed); not trading at all ("pre", "closed"), the line
  // goes grey too, so a quiet price isn't read as live.
  label(t, m, state = "open", short = false) {
    const quiet = ["pre", "closed"].includes(state);
    const closed = state !== "open";
    const s = this.s ?? 1;
    return h_flex().flex_none().h(18 * s).pr(6 * s).gap(5 * s).items_center().rounded(3).border_1().border_color(t.input).bg(t.background)
      .child(div().w(2).h_full().bg(quiet ? t.dim : MARKETS[m].line))
      .child(div().font_family(MONO).text_size(11 * s).font_bold().text_color("#ffffff").child(MARKETS[m].label))
      .when(closed && !short, (el) => el.child(div().font_family(MONO).text_size(9.5 * s).text_color(t.dim).child(STATUS_LABEL[state])));
  }

  // An item: an index shows the points it moved; a stock its price and percent.
  item(t, key, q) {
    const name = nameOf(config().items.find((i) => i.key === key) ?? { key }, q);
    const row = h_flex().flex_none().gap(5 * (this.s ?? 1)).items_center().child(this.seg(name, t.foreground, true));
    if (!q) return row.child(this.seg("–", t.dim));
    const col = tint(t, q.change);
    // An index: its level, then the points it moved.
    if (isIndex(key)) return row.when(!STAGES[this.stage ?? 0].short, (el) => el.child(this.seg(fmt(q.price), t.muted))).child(this.seg(`${arrow(q.change)}${fmt(Math.abs(q.change))}`, col, true));
    return row.child(this.seg(fmt(q.price, q.price >= 1000 ? 0 : 2), t.muted))
      .child(this.seg(`${arrow(q.change)}${fmt(Math.abs(q.pct))}%`, col, true));
  }

  // Keeps an element's width, as it would be at full size (scale 1), under `key`. The scale
  // is the one it was drawn at, so a measurement is right whenever it arrives.
  measured(el, key) {
    const s = this.s ?? 1, zoom = settings()?.zoom || 1;
    return el.on_size_change((size, cx) => {
      const w = size.width / zoom / s;
      if (w > 0 && Math.abs((this.w[key] ?? 0) - w) > 0.5) { this.w[key] = w; cx.notify(); }
    });
  }

  // One line tall. Inside, every item stacked in a column (and the first again at the
  // end, to wrap), moved up one line per slide. Each line's width is measured; the
  // ticker takes the width of the one it shows and eases to the next one's as it slides,
  // so there's never blank space after it.
  ticker(t, m, keys, quotes) {
    const k = this.tk[m];
    const s = this.s ?? 1;
    const row = ROW * s;
    const shown = k.pos % keys.length;
    const list = keys.length > 1 ? [...keys, keys[0]] : keys;
    const target = Math.ceil((this.w[this.itemW(keys[(shown + (k.moving ? 1 : 0)) % keys.length], STAGES[this.stage ?? 0].short)] ?? 0) * s);
    return div().id(`tk-${m}`).h(row).flex_none().overflow_hidden()
      .when(target > 0, (el) => el.w(target).transition("width", { duration: SLIDE, easing: "ease-in-out" }))
      .child(v_flex().id(`tk-${m}-${k.lap}`).relative().items_start()
        .top(-(shown + (k.moving ? 1 : 0)) * row).transition("top", { duration: SLIDE, easing: "ease-in-out" })
        .children(list.map((key, i) => {
          const line = h_flex().id(`tkw-${m}-${i}-${key}`).flex_none().h(row).items_center().child(this.item(t, key, quotes[key]));
          return i < keys.length ? this.measured(line, this.itemW(key, STAGES[this.stage ?? 0].short)) : line;
        })));
  }

  // What a market shows in a stage (see STAGES): its pinned items, always, and its ticker's.
  parts(m, c, stage) {
    const pinned = c.items.filter((i) => i.pinned && market(i.key) === m).map((i) => i.key);
    return { pinned, turns: stage.bare && pinned.length ? [] : this.tickerKeys(m, c) };
  }
  // The names widths are kept under: an index and a label are narrower when short.
  itemW(key, short) { return short && isIndex(key) ? `${key}~short` : key; }
  labelW(m, short) { return `label-${m}-${short ? "open" : marketStatus(m)}`; }

  // A market's width at full size, from its parts' measured widths (never the animated
  // whole), with its ticker at its widest. Parts not drawn yet: a guess.
  widthOf(m, c, stage) {
    const { pinned, turns } = this.parts(m, c, stage);
    if (!pinned.length && !turns.length) return 0;
    const w = (key) => this.w[this.itemW(key, stage.short)] ?? (stage.short && isIndex(key) ? 105 : 160);
    const label = this.labelW(m, stage.short);
    return 17 + (this.w[label] ?? (label.endsWith("open") ? 30 : 80)) + pinned.reduce((a, key) => a + 10 + w(key), 0)
      + (pinned.length && turns.length ? 11 : 0) + (turns.length ? 10 + Math.max(...turns.map(w)) : 0);
  }

  // Fit the bar's width, on every render: the markets scale with the window (text and
  // spacing, 1 to MIN_SCALE); when the smallest size still doesn't fit, the next of STAGES.
  // Pinned items never join the ticker. Nothing is remembered but the current stage (8 px of
  // slack before going back), so it always comes back when there's room.
  fit(c) {
    const room = (this.avail ?? 0) - BUTTONS - 4;
    if (!(room > 0)) return;
    const width = (stage) => {
      const us = this.widthOf("us", c, stage), tw = this.widthOf("tw", c, stage);
      return stage.solo && tw ? tw : us + tw + (us && tw ? 6 : 0);
    };
    const was = this.stage ?? 0;
    let n = STAGES.findIndex((stage, i) => width(stage) * MIN_SCALE <= room - (i < was ? 8 : 0));
    if (n < 0) n = STAGES.length - 1;
    this.stage = n;
    const next = Math.max(MIN_SCALE, Math.min(1, room / Math.max(1, width(STAGES[n]))));
    const now = this.s ?? 1;
    // Shrink as soon as it doesn't fit; grow only for a visible difference.
    if (next < now - 0.002 || next > now + 0.015 || (next === 1 && now !== 1)) this.s = next;
  }

  render() {
    const t = theme();
    if (props()?.config) return this.renderConfig(t);
    const c = config();
    this.fit(c);
    const stage = STAGES[this.stage ?? 0];
    const s = this.s ?? 1;
    const quotes = shared(QUOTES)?.quotes ?? {};
    const open = () => openOverlay({ mod: "jayson-stocks", kind: "dialog", width: 560, height: 660, props: { config: true } });
    const stop = (_e, cx) => cx.stop_propagation();
    const newest = Math.max(0, ...Object.values(quotes).map((q) => q.at ?? 0));
    const ago = newest ? Math.round((Date.now() - newest) / 1000) : null;
    const when = ago == null ? "Loading quotes…" : ago < 60 ? `Updated ${ago} s ago` : `Updated ${Math.round(ago / 60)} min ago`;
    const group = (m) => {
      const { pinned, turns: keys } = this.parts(m, c, stage);
      if (!pinned.length && !keys.length) return null;
      return h_flex().id(`grp-${m}`).flex_none().h(28 * s).pl(5 * s).pr(10 * s).gap(10 * s).items_center().rounded(6)
        .bg(t.raised).border_1().border_color(t.input).shadow_xs().text_size(12.5 * s).cursor_pointer()
        .hover((st) => st.bg(t.hover).border_color(t.accent))
        .on_mouse_down("left", stop)
        .tooltip(`${MARKETS[m].title} · ${{ open: "open", pre: "not open yet today", closed: "closed", night: "overnight session", premkt: "pre-market", post: "after-hours" }[marketStatus(m, quotes)]} · ${when} · click for settings`)
        .on_click(open)
        .child(this.measured(h_flex().id(`lbl-${m}`).flex_none().child(this.label(t, m, marketStatus(m, quotes), stage.short)), this.labelW(m, stage.short)))
        .children(pinned.map((key) => this.measured(h_flex().id(`pin-${key}`).flex_none().child(this.item(t, key, quotes[key])), this.itemW(key, stage.short))))
        .when(pinned.length > 0 && keys.length > 0, (el) => el.child(div().w(1).h(14 * s).bg(t.border)))
        .when(keys.length > 0, (el) => el.child(this.ticker(t, m, keys, quotes)));
    };
    const iconBtn = (id, label, tip, action, size = 16) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_size(size).text_color(t.dim).cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).tooltip(tip).on_click(action).child(label);
    const zoom = settings()?.zoom || 1;
    return h_flex().id("stocks-bar").size_full().overflow_hidden().items_center().justify_end().gap(6).pr(8)
      .on_size_change((size, cx) => { const w = size.width / zoom; if (Math.abs((this.avail ?? 0) - w) > 0.5) { this.avail = w; cx.notify(); } })
      .child(h_flex().id("stocks-markets").flex_none().items_center().gap(6 * s)
        .children((stage.solo && c.items.some((i) => market(i.key) === "tw") ? ["tw"] : ["us", "tw"]).map(group).filter(Boolean)))
      .child(iconBtn("stocks-refresh", "↻", `Refresh now · ${when}`, (_e, cx) => { this.force = true; this.lastTw = 0; this.fetchDue(cx); }, 15))
      // The + menu (new terminal, agents, worktree…), here at the right end of the bar.
      .child(iconBtn("stocks-new-tab", "+", "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })));
  }

  add(cx) {
    const key = keyOf(this.text);
    if (!key) { this.bad = true; cx.notify(); return; }
    const c = config();
    if (!c.items.some((i) => i.key === key)) save({ items: [...c.items, { key, pinned: isIndex(key) }] });
    this.text = "";
    this.input.set_value("");
    cx.notify();
  }

  // ✎: rename a row in place; Enter keeps it ("" goes back to its own name), Esc drops it.
  startRename(item, cx) {
    this.editing = item.key;
    this.renameInput.set_value(item.name ?? "");
    this.renameInput.focus();
    cx.notify();
  }
  commitRename(cx) {
    const key = this.editing, name = this.renameInput.value().trim();
    save({ items: config().items.map((x) => x.key === key ? { ...x, name: name || undefined } : x) });
    this.editing = null;
    this.input.focus();
    cx.notify();
  }

  // Where the dragged row would land, among its market's rows.
  dropAt() {
    const d = this.drag;
    const list = config().items.filter((i) => market(i.key) === d.m);
    const from = list.findIndex((i) => i.key === d.key);
    return { list, from, to: Math.max(0, Math.min(list.length - 1, from + Math.round(d.dy / STEP))) };
  }
  // Drop: that market's rows in their new order; the other market's keep their places.
  drop(cx) {
    const { list, from, to } = this.dropAt();
    this.drag = null;
    if (from >= 0 && to !== from) {
      const moved = [...list];
      moved.splice(to, 0, moved.splice(from, 1)[0]);
      const m = market(moved[0].key);
      let n = 0;
      save({ items: config().items.map((x) => market(x.key) === m ? moved[n++] : x) });
    }
    cx.notify();
  }

  renderConfig(t) {
    const p = props();
    const c = config();
    const quotes = shared(QUOTES)?.quotes ?? {};
    const zoom = settings()?.zoom || 1;
    const btn = (id, label, action, primary) => div().id(id).h(30).px(12).flex().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const caption = (text) => div().text_size(11.5).text_color(t.dim).child(text);
    const setItems = (fn) => save({ items: fn(config().items) });
    const stepper = (id, value, unit, min, max, step, set) => h_flex().gap(6).items_center()
      .child(btn(`${id}-minus`, "−", () => set(Math.max(min, value - step))))
      .child(div().w(52).text_center().font_family(MONO).text_size(13).font_semibold().child(`${value} ${unit}`))
      .child(btn(`${id}-plus`, "+", () => set(Math.min(max, value + step))));
    const small = (id, label, tip, action) => div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(5)
      .text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
      .tooltip(tip).on_click(action).child(label);
    const drag = this.drag ? this.dropAt() : null;
    const row = (i, idx) => {
      const q = quotes[i.key];
      const index = isIndex(i.key);
      const editing = this.editing === i.key;
      // While dragging: the dragged row follows the pointer, the rows it passes make room.
      let shift = 0, dragged = false;
      if (drag && market(i.key) === this.drag.m) {
        if (i.key === this.drag.key) { shift = this.drag.dy; dragged = true; }
        else if (drag.from < drag.to && idx > drag.from && idx <= drag.to) shift = -STEP;
        else if (drag.from > drag.to && idx >= drag.to && idx < drag.from) shift = STEP;
      }
      return h_flex().id(`row-${i.key}`).relative().top(shift).h(30).pl(4).pr(4).gap(6).items_center().rounded(6)
        .when(!this.drag, (el) => el.hover((s) => s.bg(t.hover)))
        .when(dragged, (el) => el.bg(t.selected).border_1().border_color(t.accent).shadow_md())
        // ⋮⋮ drag handle: up and down sets the order (the ticker's and the pinned ones').
        .child(div().id(`drag-${i.key}`).w(14).h(22).flex_none().flex().items_center().justify_center().text_size(12)
          .text_color(t.dim).cursor_grab().hover((s) => s.text_color(t.foreground)).tooltip("Drag to reorder")
          .on_mouse_down("left", (e, cx) => {
            cx.stop_propagation();
            this.drag = { key: i.key, m: market(i.key), y0: e.position.y, dy: 0 };
            cx.notify();
          })
          .child("⋮⋮"))
        .child(editing
          ? Input.new(this.renameInput).flex_1().min_w(0).h(24).px(6).rounded(5).border_1().border_color(t.accent).bg(t.background).text_size(12.5)
          : div().flex_1().min_w(0).truncate().text_size(12.5).when(Boolean(i.name), (el) => el.font_semibold()).child(nameOf(i, q)))
        .child(div().w(50).font_family(MONO).text_size(10.5).text_color(t.dim).child(index ? "INDEX" : i.key.slice(3)))
        // The price (an index's level) and how far it moved.
        .child(div().w(74).text_right().font_family(MONO).text_size(12).text_color(t.foreground)
          .child(q ? fmt(q.price, q.price >= 1000 ? 0 : 2) : "–"))
        .child(div().w(72).text_right().text_size(12).font_semibold().text_color(q ? tint(t, q.change) : t.dim)
          .child(!q ? "not found?" : index ? `${arrow(q.change)}${fmt(Math.abs(q.change))}` : `${arrow(q.change)}${fmt(Math.abs(q.pct))}%`))
        // 📌 pinned: stays in place; otherwise it takes turns in the ticker.
        .child(div().id(`pin-${i.key}`).w(68).h(22).flex_none().flex().items_center().justify_center().rounded(5).text_size(11).cursor_pointer()
          .border_1().border_color(i.pinned ? t.accent : t.input).bg(i.pinned ? t.selected : "#00000000")
          .text_color(i.pinned ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground))
          .tooltip(i.pinned ? "Pinned: always shown · click to put it in the ticker" : "In the ticker · click to pin it")
          .on_click(() => setItems((items) => items.map((x) => x.key === i.key ? { ...x, pinned: !x.pinned } : x)))
          .child(i.pinned ? "📌 Pinned" : "⇅ Ticker"))
        .child(editing
          ? small(`ok-${i.key}`, "✓", "Save name (Enter)", (_e, cx) => this.commitRename(cx))
          : small(`ren-${i.key}`, "✎", "Rename", (_e, cx) => this.startRename(i, cx)))
        .child(small(`rm-${i.key}`, "×", "Remove", () => setItems((items) => items.filter((x) => x.key !== i.key))));
    };
    const section = (m) => {
      const mine = c.items.filter((i) => market(i.key) === m);
      return v_flex().rounded(10).border_1().border_color(t.border).bg(t.surface)
        .child(h_flex().h(36).px(10).gap(10).items_center().border_b(1).border_color(t.border)
          .child(this.label(t, m))
          .child(div().flex_1().text_size(13.5).font_semibold().child(MARKETS[m].title))
          .child(div().text_size(11).text_color(isOpen(m) ? UP : t.dim).child(marketStatus(m) === "open" ? "● Open" : `${isOpen(m) ? "●" : "○"} ${STATUS_LABEL[marketStatus(m)]}`)))
        .child(v_flex().p(4).gap(1)
          .children(mine.map(row))
          .when(!mine.length, (el) => el.child(div().px(10).py(6).text_size(11.5).text_color(t.dim)
            .child(m === "tw" ? "Nothing yet — add one above (e.g. 2330)" : "Nothing yet — add one above (e.g. AAPL)"))));
    };
    return v_flex().id("stocks-config").track_focus(this.handle).size_full().p(18).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.editing) { this.editing = null; this.input.focus(); cx.notify(); } else closeOverlay(p.overlay);
          cx.stop_propagation();
        }
        if (e.key === "enter") { if (this.editing) this.commitRename(cx); else this.add(cx); cx.stop_propagation(); }
      })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; } // released outside
        this.drag.dy = (e.position.y - this.drag.y0) / zoom;
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => { if (this.drag) this.drop(cx); })
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child("Stocks"))
        .child(btn("st-done", "Done", () => closeOverlay(p.overlay), true)))
      .child(v_flex().gap(6)
        .child(caption("Add — numbers go to Taiwan (2330, 00878), letters to US (AAPL); indices: .IXIC .DJI .SOX, O00 (櫃買)"))
        .child(h_flex().gap(8)
          .child(Input.new(this.input).flex_1().h(32).px(10).rounded(8).border_1().border_color(this.bad ? DOWN : t.accent).bg(t.background).text_size(12.8))
          .child(btn("st-add", "Add", (_e, cx) => this.add(cx)))))
      .child(caption("⋮⋮ drag to reorder · ✎ rename · 📌 / ⇅ pin or put in the ticker"))
      .child(v_flex().id("st-list").flex_1().min_h(0).gap(10).overflow_y_scroll().child(section("us")).child(section("tw")))
      .child(h_flex().gap(16).items_end()
        .child(v_flex().gap(6).child(caption("Ticker: seconds on each")).child(stepper("st-pause", c.pause, "s", 2, 30, 1, (v) => save({ pause: v }))))
        .child(v_flex().gap(6).child(caption("Pinned: refresh every")).child(stepper("st-every", c.every, "s", 5, 120, 5, (v) => save({ every: v })))))
      .child(div().text_size(10.5).text_color(t.dim).child("Ticker items refresh as they come up (if older than 15 s). Closed markets: every 5 min at most."));
  }
}
