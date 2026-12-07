// Status bar (Jayson): machine, branch, agents, and Claude plan usage with
// reset times. Usage comes from ./claude-usage.sh every 5 minutes; the reset
// countdown redraws once a minute.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { spaces, panes, agents, theme, run, window, keys, exec, appHome, home, shared, setShared, openOverlay, closeOverlay, props, pickFolder, hc, readTextFile } from "herdr";

const POLL = 5 * 60 * 1000;
// Repo ticker: git status every 30s, a quiet `git fetch` every 5 min (so "to pull"
// is known). It scrolls left continuously. Which repos and how fast: shared
// "ticker.config" { repos: [paths] | null (= repos of open spaces), speed (px/s) }.
const GH_KEY = "ticker.ghUser"; // the GitHub account gh is using now
const GH_ENV = 'PATH="$HOME/.local/git-env/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; ';
const REPO_STATUS = 30 * 1000, REPO_FETCH = 5 * 60 * 1000, TICK = 500;
const TICKER_KEY = "ticker.config";
const USAGE_KEY = "claude.usage"; // { usage, at }: the last fetch, for the details dialog
// Taipei's live weather (Open-Meteo, free, no key; only these coordinates are sent)
// picks the lo-fi window's scene: rain, snow or clear. Time stays on "oto" (the clock).
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast?latitude=25.0330&longitude=121.5654&current=weather_code&timezone=Asia%2FTaipei";
function lofiWeather(code) {
  const c = Number(code);
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "kar";
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95) return "yagmur";
  return "normal";
}
const GAP = 36; // space between repos in the ticker

// Every git repo under the home folder (a few levels deep), skipping folders that are
// big or not yours (Library, caches, node_modules, virtualenvs, the Trash, plugins …).
// Takes well under a second; cached in shared "ticker.scan" { at, repos }.
const SCAN_KEY = "ticker.scan";
const SCAN_EVERY = 10 * 60 * 1000;
const SKIP = ["Library", ".Trash", "node_modules", ".cache", ".venv", "venv", ".npm", ".cargo", ".rustup", ".local", "Applications",
  ".conda", ".mamba", "google-cloud-sdk", ".cursor", ".vscode", "Pictures", "Movies", "Music", ".ollama", ".gradle", ".m2", "Pods",
  ".pnpm-store", "__pycache__", "plugins", ".grokbot", ".gemini", ".jdks", ".Trashes"];
async function scanHomeRepos() {
  const prune = SKIP.map((n) => `-name '${n}'`).join(" -o ");
  const r = await exec("sh", ["-c", `find "$1" -maxdepth 6 \\( ${prune} \\) -prune -o -name .git -print -prune 2>/dev/null | sed 's|/\\.git$||' | sort`, "scan", home()], { timeout: 20000 });
  return r.stdout.split("\n").filter(Boolean);
}
// The status bar's buttons (Claude Usage, the repo ticker, CPU/MEM/GPU): one look,
// raised like a button: 24px, rounded 6, raised fill, a clear border, blue on hover.
const chip = (t, el) => el.flex_none().h(24).px(10).gap(6).items_center().rounded(6).bg(t.raised).border_1().border_color(t.input).shadow_xs().text_size(13).cursor_pointer()
  .hover((s) => s.bg(t.hover).border_color(t.accent));
function tickerConfig() {
  const c = shared(TICKER_KEY) ?? {};
  const speed = Number(c.speed) > 0 ? Number(c.speed) : 25;
  return { ...c, repos: Array.isArray(c.repos) ? c.repos : null, speed: Math.max(10, Math.min(200, speed)) };
}

// "## main...origin/main [ahead 1, behind 2]" and the changed-file lines after it.
function parseStatus(out) {
  const lines = out.split("\n").filter(Boolean);
  const head = lines[0] ?? "";
  const m = /^## (?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(head);
  const info = m?.[3] ?? "";
  return {
    branch: m?.[1] ?? "?",
    upstream: Boolean(m?.[2]),
    ahead: Number(/ahead (\d+)/.exec(info)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(info)?.[1] ?? 0),
    changes: lines.length - 1,
  };
}

// ── System stats (./sysinfo.sh: "key<TAB>value" lines) ──────────
const SYS_POLL = 5000, SYS_DETAIL_POLL = 3000;
// Processes the details dialog never offers to quit: quitting them logs you out, stops
// Herdr and its terminals, or isn't the person's to quit.
const NO_QUIT = new Set(["loginwindow", "WindowServer", "kernel_task", "launchd", "Herdr", "herdr-app", "herdr-core", "hc"]);
function parseSys(out) {
  const s = { top_cpu: [], top_mem: [] };
  for (const line of out.split("\n")) {
    const [k, ...v] = line.split("\t");
    if (!k || !v.length) continue;
    if (k === "top_cpu" || k === "top_mem") s[k].push({ cpu: Number(v[0]), rss: Number(v[1]) * 1024, pid: Number(v[2]), uid: v[3], name: v.slice(4).join("\t") });
    else if (k === "swap") s.swap = { total: v[0], used: v[1] };
    else s[k] = v.length === 1 ? v[0] : v;
  }
  const n = (x) => (x === undefined || x === "" || isNaN(Number(x)) ? null : Number(x));
  s.cpu = n(s.cpu); s.gpu = n(s.gpu);
  s.mem_used = n(s.mem_used); s.mem_total = n(s.mem_total);
  s.mem = s.mem_used != null && s.mem_total ? Math.round((s.mem_used / s.mem_total) * 100) : null;
  return s;
}
function readSys(full) {
  return exec("/bin/sh", [`${appHome()}/mods/jayson-workspace-status/sysinfo.sh`, ...(full ? ["full"] : [])], { timeout: 10000 })
    .then((r) => parseSys(r.stdout));
}
const pctColor = (t, p) => (p == null ? t.dim : p >= 80 ? t.ansi1 : p >= 50 ? t.ansi3 : t.ansi2);
const gb = (b) => (b == null ? "–" : `${(b / 1024 ** 3).toFixed(1)} GB`);
const mb = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
// "3072.00M" → "3.0 GB"
const swapText = (x) => { const m = /^([\d.]+)M$/.exec(x ?? ""); return m ? gb(Number(m[1]) * 1024 ** 2) : (x ?? "–"); };

// claude-opus-5-5 → "Opus 5.5"; anything else as it is.
function prettyModel(id) {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?/i.exec(id ?? "");
  if (!m) return id ?? "";
  return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? "." + m[3] : ""}`;
}
const isClaude = (p) => p?.program?.key === "claude" || /claude/i.test(p?.program?.name ?? "");

function untilText(iso, now) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - now;
  if (!(ms > 0)) return "resetting";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d${h % 24}h`;
}

// "today 15:00", "tomorrow 09:30", "Mon 12/7 15:59".
function resetWhen(ms, now) {
  const d = new Date(ms), n = new Date(now);
  const pad = (x) => String(x).padStart(2, "0");
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(n)) / 86400000);
  if (diff === 0) return `today ${hm}`;
  if (diff === 1) return `tomorrow ${hm}`;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
const H5 = 5 * 3600 * 1000, D7 = 7 * 86400 * 1000;

function clock(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    if (props()?.config) {
      this.cfgQuery = "";
      this.cfgSearch = InputState.new({ placeholder: "Search repos" });
      this.cfgSearch.on("change", (_e, cx) => { this.cfgQuery = this.cfgSearch.value(); cx.notify(); });
      this.loadCandidates(cx);
      this.loadAccounts(cx);
      // A login finished in its tab adds an account: keep the list current while open.
      cx.timer.every(3000, (cx) => this.loadAccounts(cx));
      return;
    }
    if (props()?.usage) { cx.timer.every(60000, (cx) => cx.notify()); return; }
    if (props()?.sysinfo) {
      this.sysFull = null;
      this.focus = cx.focus_handle();
      this.focus.focus();
      this.pollSys(cx, true);
      cx.timer.every(SYS_DETAIL_POLL, (cx) => this.pollSys(cx, true));
      return;
    }
    // CPU / MEM / GPU right of the ticker; redraws only when a percent changes.
    this.sys = null;
    this.pollSys(cx, false);
    cx.timer.every(SYS_POLL, (cx) => this.pollSys(cx, false));
    // The model of the focused Claude Code terminal (else the last one focused).
    this.model = null;
    this.modelTerm = null;


    this.usage = null;
    this.error = null;
    // Reuse the last fetch (kept in shared state) instead of asking again on every
    // reload: the usage endpoint rate-limits.
    const last = shared(USAGE_KEY);
    if (last?.usage) { this.usage = last.usage; this.at = last.at; }
    this.loading = !this.usage;
    if (!last?.at || Date.now() - last.at > POLL) this.fetchUsage(cx);
    cx.timer.every(POLL, (cx) => this.fetchUsage(cx));
    cx.timer.every(60000, (cx) => cx.notify());
    this.repos = {}; // repo top folder -> { name, space, branch, upstream, ahead, behind, changes }
    // Local status first (instant), the network fetch a moment later.
    this.scanRepos(cx);
    cx.timer.every(SCAN_EVERY, (cx) => this.scanRepos(cx));
    this.refreshRepos(cx, false);
    this.fetchGhUser(cx);
    cx.timer.every(REPO_STATUS, (cx) => this.fetchGhUser(cx));
    cx.timer.after(3000, (cx) => this.refreshRepos(cx, true));
    cx.timer.every(REPO_STATUS, (cx) => this.refreshRepos(cx, false));
    cx.timer.every(REPO_FETCH, (cx) => this.refreshRepos(cx, true));
    // The lo-fi window (istanbul-lofi) follows Taipei's real weather.
    this.syncWeather(cx);
    cx.timer.every(15 * 60 * 1000, (cx) => this.syncWeather(cx));
    // Scrolling: one copy of the repo line is stripW wide; each lap slides the strip
    // left by stripW natively (a transition), then a fresh strip starts back at 0.
    this.stripW = 0;
    this.viewW = 0;
    this.lap = 0;
    this.moving = false;
    this.gen = 0;
    this.reposKey = JSON.stringify(tickerConfig().repos);
    // Once: the user asked for a slower ticker; 40 px/s becomes 25.
    if (!localStorage.getItem("speed.slowed")) {
      localStorage.setItem("speed.slowed", "1");
      if (tickerConfig().speed >= 40) setShared(TICKER_KEY, { ...(shared(TICKER_KEY) ?? {}), speed: 25 });
    }
    this.speed = tickerConfig().speed;
    cx.timer.every(TICK, (cx) => {
      const cfg = tickerConfig();
      const key = JSON.stringify(cfg.repos);
      if (key !== this.reposKey) { this.reposKey = key; this.refreshRepos(cx, true); }
      if (cfg.speed !== this.speed) { this.speed = cfg.speed; this.restartScroll(cx); }
    });
  }

  // Starts a lap: a new strip at 0, then (next frame) its target moves to -stripW.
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

  syncWeather(cx) {
    cx.spawn(async (cx) => {
      try {
        const j = await (await fetch(WEATHER_URL)).json();
        const hava = lofiWeather(j.current?.weather_code);
        if (shared("istanbul-lofi.hava") !== hava) setShared("istanbul-lofi.hava", hava);
        if (shared("istanbul-lofi.zaman") !== "oto") setShared("istanbul-lofi.zaman", "oto");
      } catch {}
    });
  }

  // The folders open spaces are in (local only), each with a space there.
  openDirs() {
    const ps = panes();
    const dirs = new Map();
    for (const s of spaces()) {
      if (s.machine) continue;
      const tabs = new Set((s.tabs ?? []).map((x) => x.id));
      const dir = ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
      if (dir && !dirs.has(dir)) dirs.set(dir, s.id);
    }
    return dirs;
  }

  // The tracked repos' status (the chosen list, else the open spaces' repos), fetched first when asked.
  // Find every repo under the home folder; when the list changes, the ticker follows.
  scanRepos(cx) {
    cx.spawn(async (cx) => {
      try {
        const repos = await scanHomeRepos();
        const before = JSON.stringify(shared(SCAN_KEY)?.repos ?? []);
        setShared(SCAN_KEY, { at: Date.now(), repos });
        if (JSON.stringify(repos) !== before) { this.repoBusy = false; this.refreshRepos(cx, false); }
      } catch {}
    });
  }

  // The GitHub account gh is using now (its active account), shown at the ticker's left.
  fetchGhUser(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", GH_ENV + "gh config get -h github.com user"], { timeout: 5000 });
        const user = r.code === 0 ? r.stdout.trim() || null : null;
        if (user !== (shared(GH_KEY) ?? null)) setShared(GH_KEY, user);
      } catch {}
    });
  }

  refreshRepos(cx, fetch) {
    if (this.repoBusy) return;
    this.repoBusy = true;
    cx.spawn(async (cx) => {
      try {
        const chosen = tickerConfig().repos;
        const open = this.openDirs();
        const dirs = chosen ? new Map(chosen.map((d) => [d, [...open].find(([o]) => o === d || o.startsWith(d + "/"))?.[1] ?? null])) : open;
        const next = {};
        for (const [dir, space] of dirs) {
          try {
            const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 5000 });
            if (top.code !== 0) continue;
            const root = top.stdout.trim();
            if (next[root]) continue;
            if (fetch) await exec("sh", ["-c", "GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes' git fetch --quiet --no-tags 2>/dev/null; true"], { cwd: root, timeout: 30000 }).catch(() => null);
            const st = await exec("git", ["status", "--porcelain=v1", "-b"], { cwd: root, timeout: 10000 });
            if (st.code !== 0) continue;
            next[root] = { name: root.split("/").pop(), space, ...parseStatus(st.stdout) };
          } catch {}
        }
        this.repos = next;
      } finally {
        this.repoBusy = false;
        cx.notify();
      }
    });
  }

  // The repo ticker: every repo's name, branch, pull?, commit?, push?, scrolling left without
  // stopping. Click: its settings.
  ticker(t) {
    const list = Object.values(this.repos).sort((a, b) => b.behind - a.behind || b.changes - a.changes || b.ahead - a.ahead || a.name.localeCompare(b.name));
    const open = () => openOverlay({ mod: "jayson-workspace-status", kind: "dialog", width: 520, height: 585, props: { config: true } });
    const pill = chip(t, h_flex().id("repo-ticker")).flex_1().min_w(0).pl(10).pr(0).gap(8)
      .overflow_hidden()
      .hover((s) => s.bg(t.hover)).on_click(open)
      .child(svg("mods/workspace-chrome/git-branch.svg").size(13).flex_none().text_color(t.dim))
      .when(Boolean(shared(GH_KEY)), (el) => el
        .child(div().flex_none().font_semibold().text_color(t.accent).child(`@${shared(GH_KEY)}`))
        .child(div().flex_none().text_color(t.border).child("│")));
    if (!list.length) return pill.tooltip("Click to choose repos").child(div().text_color(t.dim).child("No repos tracked · click to choose"));
    const seg = (text, color, bold) => div().flex_none().text_color(color).when(Boolean(bold), (el) => el.font_semibold()).child(text);
    const item = (r) => {
      const pull = !r.upstream ? seg("no remote", t.dim) : r.behind ? seg(`↓ ${r.behind} to pull`, t.ansi3, true) : seg("✓ no pull", t.ansi2);
      const commit = r.changes ? seg(`● ${r.changes} to commit`, t.ansi1, true) : seg("✓ committed", t.ansi2);
      // Push: commits on this branch the remote doesn't have yet.
      const push = !r.upstream ? null : r.ahead ? seg(`↑ ${r.ahead} to push`, t.ansi4, true) : seg("✓ pushed", t.ansi2);
      return h_flex().flex_none().gap(8).items_center().pr(GAP)
        .child(seg(r.name, t.foreground, true)).child(seg(r.branch, t.dim))
        .child(seg("│", t.border)).child(pull)
        .child(seg("│", t.border)).child(commit)
        .when(Boolean(push), (el) => el.child(seg("│", t.border)).child(push));
    };
    // Enough copies of the line to fill the view while one slides out.
    const copies = Math.max(2, this.stripW ? Math.ceil(this.viewW / this.stripW) + 1 : 2);
    const line = (k) => h_flex().flex_none().items_center().children(list.map(item))
      .when(k === 0, (el) => el.id("ticker-line").on_size_change((size, cx) => {
        if (Math.abs(size.width - this.stripW) > 1) { this.stripW = size.width; this.restartScroll(cx); }
      }));
    const W = this.stripW;
    const strip = h_flex().id(`ticker-strip-${this.lap}`).absolute().top(0).bottom(0).items_center()
      .left(this.moving && W ? -W : 0)
      .transition("left", { duration: Math.max(100, Math.round((W / this.speed) * 1000)), easing: "linear" })
      .children(Array.from({ length: copies }, (_, k) => line(k)));
    return pill.tooltip(`${shared(GH_KEY) ? `GitHub: ${shared(GH_KEY)} (gh's active account) · ` : ""}Click to choose repos and speed`)
      .child(div().id("ticker-view").relative().flex_1().min_w(0).h_full().overflow_hidden()
        .on_size_change((size, cx) => { if (Math.abs(size.width - this.viewW) > 1) { this.viewW = size.width; cx.notify(); } })
        .child(strip));
  }

  // ── System stats ─────────────────────────────────────────────
  pollSys(cx, full) {
    if (this.sysBusy) return;
    this.sysBusy = true;
    cx.spawn(async (cx) => {
      try {
        const s = await readSys(full);
        if (full) { this.sysFull = s; this.sysAt = Date.now(); cx.notify(); }
        else {
          const prev = this.sys;
          this.sys = s;
          if (!prev || prev.cpu !== s.cpu || prev.mem !== s.mem || prev.gpu !== s.gpu) cx.notify();
        }
      } catch {} finally { this.sysBusy = false; }
    });
  }

  // "CPU 23%  MEM 61%  GPU 12%": plain text, the percent colored by load. Click: details.
  sysBlock(t) {
    const s = this.sys;
    const stat = (label, p) => h_flex().flex_none().gap(4).items_center()
      .child(div().text_color(t.dim).child(label))
      .child(div().font_medium().text_color(pctColor(t, p)).child(p == null ? "–" : `${p}%`));
    return chip(t, h_flex().id("sys-stats")).gap(10).cursor_pointer()
      .hover((x) => x.bg(t.hover))
      .tooltip(s ? `Memory ${gb(s.mem_used)} of ${gb(s.mem_total)} · click for details` : "Click for system details")
      .on_click(() => openOverlay({ mod: "jayson-workspace-status", kind: "dialog", width: 560, height: 700, props: { sysinfo: true } }))
      .child(stat("CPU", s?.cpu ?? null))
      .child(stat("MEM", s?.mem ?? null))
      .child(stat("GPU", s?.gpu ?? null));
  }

  quitProc(p, cx) {
    this.quitting ??= {};
    const st = this.quitting[p.pid];
    if (st === "sent") return;
    if (st === "force") { this.quitting[p.pid] = "sure"; cx.notify(); return; }
    const sig = st === "sure" ? "-KILL" : "-TERM";
    this.quitting[p.pid] = "sent";
    cx.notify();
    cx.spawn(async (cx) => {
      try { await exec("/bin/kill", [sig, String(p.pid)], { timeout: 3000 }); } catch {}
      await cx.sleep(1500);
      let alive = false;
      try { alive = (await exec("/bin/kill", ["-0", String(p.pid)], { timeout: 3000 })).code === 0; } catch {}
      if (alive) this.quitting[p.pid] = "force"; else delete this.quitting[p.pid];
      this.pollSys(cx, true);
      cx.notify();
    });
  }

  // ── System details dialog ────────────────────────────────────
  renderSys(t) {
    const s = this.sysFull;
    const btn = (id, label, action, primary) => div().id(id).px(10).h(26).flex().items_center().rounded(6).text_size(12)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .cursor_pointer().hover((x) => x.opacity(0.85)).on_click(action).child(label);
    const close = () => closeOverlay(props().overlay);
    const bar = (p) => div().relative().w_full().h(4).rounded(2).bg(t.border).overflow_hidden()
      .child(div().absolute().left(0).top(0).bottom(0).rounded(2).w(`${Math.max(0, Math.min(100, p ?? 0))}%`).bg(pctColor(t, p)));
    const kv = (k, v, color) => h_flex().justify_between().items_center().text_size(12)
      .child(div().text_color(t.muted).child(k))
      .child(div().text_color(color ?? t.foreground).child(v));
    const section = (title, p, sub, rows) => v_flex().gap(6).py(10).border_b(1).border_color(t.border)
      .child(h_flex().items_center().justify_between()
        .child(h_flex().gap(8).items_baseline()
          .child(div().font_semibold().child(title))
          .child(div().text_size(11.5).text_color(t.dim).child(sub ?? "")))
        .child(div().font_semibold().text_size(15).text_color(pctColor(t, p)).child(p == null ? "–" : `${p}%`)))
      .child(bar(p))
      .children(rows.filter(Boolean));
    // Quit: first a normal quit (SIGTERM). If it is still there a moment later the button
    // turns into Force quit, which asks once more before SIGKILL.
    const quitBtn = (id, p) => {
      if (!p.pid || p.uid !== s.uid || NO_QUIT.has(p.name)) return div().w(64).flex_none();
      const st = this.quitting?.[p.pid];
      const label = st === "sent" ? "Quitting…" : st === "force" ? "Force quit" : st === "sure" ? "Sure?" : "Quit";
      const red = st === "force" || st === "sure";
      return div().id(`${id}-quit`).w(64).h(20).flex_none().flex().items_center().justify_center().rounded(5).text_size(11)
        .bg(st === "sure" ? t.blocked : t.raised).text_color(st === "sure" ? t.solid_foreground : red ? t.blocked : t.muted)
        .cursor_pointer().hover((x) => x.opacity(0.85))
        .tooltip(st === "force" ? `${p.name} didn't quit. Force quit it (unsaved work is lost)` : `Quit ${p.name} (pid ${p.pid})`)
        .on_click((_e, cx) => this.quitProc(p, cx))
        .child(label);
    };
    const procs = (id, title, list, value) => v_flex().gap(2).pt(4)
      .child(div().text_size(11).text_color(t.dim).child(title))
      .children(list.map((p, i) => h_flex().id(`${id}-${i}`).gap(8).items_center().text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(p.name))
        .child(div().w(70).flex_none().text_right().text_color(t.muted).child(value(p)))
        .child(quitBtn(`${id}-${i}`, p))));
    const pressure = { 1: ["Normal", t.ansi2], 2: ["Warning", t.ansi3], 4: ["Critical", t.ansi1] }[s?.pressure] ?? ["–", t.dim];
    const cores = s?.pcores && s?.ecores ? `${s.ncpu} cores (${s.pcores}P + ${s.ecores}E)` : s?.ncpu ? `${s.ncpu} cores` : "";
    const load = Array.isArray(s?.load) ? s.load : String(s?.load ?? "").split(" ");
    return v_flex().id("sys-root").size_full().p(16).gap(2).bg(t.popover).text_color(t.foreground).text_size(13)
      .when(Boolean(this.focus), (el) => el.track_focus(this.focus)).on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      .child(h_flex().items_center().justify_between().pb(4)
        .child(div().text_size(14).font_semibold().child("System"))
        .child(btn("sys-close", "Done", close, true)))
      .when(!s, (el) => el.child(div().py(10).text_color(t.dim).child("Reading system stats…")))
      .when(Boolean(s), (el) => el
        .child(section("CPU", s.cpu, [s.chip, cores].filter(Boolean).join(" · "), [
          kv("Load average (1 · 5 · 15 min)", load.filter(Boolean).join(" · ") || "–"),
          procs("tc", "Top processes by CPU", s.top_cpu, (p) => `${p.cpu.toFixed(1)}%`),
        ]))
        .child(section("Memory", s.mem, `${gb(s.mem_used)} of ${gb(s.mem_total)}`, [
          kv("Pressure", s.mem_free_pct ? `${pressure[0]} · ${s.mem_free_pct}% free` : pressure[0], pressure[1]),
          kv("App · Wired · Compressed", `${gb(Number(s.mem_app))} · ${gb(Number(s.mem_wired))} · ${gb(Number(s.mem_comp))}`),
          kv("Swap used", s.swap ? `${swapText(s.swap.used)} of ${swapText(s.swap.total)}` : "–"),
          procs("tm", "Top processes by memory", s.top_mem, (p) => mb(p.rss)),
        ]))
        .child(section("GPU", s.gpu, [s.gpu_model, s.gpu_cores ? `${s.gpu_cores}-core GPU` : ""].filter(Boolean).join(" · "), [
          s.gpu_renderer != null ? kv("Renderer · Tiler", `${s.gpu_renderer}% · ${s.gpu_tiler ?? "–"}%`) : null,
          s.gpu_mem ? kv("GPU memory in use", mb(Number(s.gpu_mem))) : null,
        ])))
      .child(h_flex().pt(8).gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(this.sysAt ? `Updated ${new Date(this.sysAt).toLocaleTimeString()} · refreshes every ${SYS_DETAIL_POLL / 1000}s` : ""))
        .child(btn("sys-activity", "Activity Monitor", () => exec("open", ["-a", "Activity Monitor"]).catch(() => {}))));
  }

  // ── Ticker settings popup ────────────────────────────────────
  // Candidates: every repo under the home folder, repos open in spaces, and the chosen ones.
  loadCandidates(cx) {
    cx.spawn(async (cx) => {
      const found = new Set();
      try {
        (await scanHomeRepos()).forEach((d) => found.add(d));
      } catch {}
      for (const [dir] of this.openDirs()) {
        try {
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 5000 });
          if (top.code === 0) found.add(top.stdout.trim());
        } catch {}
      }
      (tickerConfig().repos ?? []).forEach((d) => found.add(d));
      this.candidates = [...found].sort((a, b) => a.split("/").pop().localeCompare(b.split("/").pop()));
      this.defaults = new Set();
      for (const [dir] of this.openDirs()) for (const c of this.candidates) if (dir === c || dir.startsWith(c + "/")) this.defaults.add(c);
      cx.notify();
    });
  }

  // The GitHub accounts gh is logged in to (github.com), read from gh's own hosts.yml.
  loadAccounts(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", `awk '/^github.com:/{g=1;next} /^[^ ]/{g=0} g&&/^    users:/{u=1;next} g&&u&&/^        [^ ]/{sub(/:.*/,"");gsub(/ /,"");print;next} g&&/^    [^ ]/{u=0}' "\${GH_CONFIG_DIR:-$HOME/.config/gh}/hosts.yml"`], { timeout: 5000 });
        this.accounts = r.stdout.split("\n").map((x) => x.trim()).filter(Boolean);
      } catch { this.accounts = []; }
      cx.notify();
    });
  }

  // Adds an account: gh's browser login in a new tab (it needs a terminal for the code).
  // The new account becomes gh's active one; the list picks it up when it's done.
  addAccount() {
    const login = GH_ENV + "gh auth login -h github.com -p https -w; echo; echo 'Done: you can close this tab (Cmd+W).'; read _";
    run("tab.new", { name: "GitHub login", argv: ["/bin/sh", "-c", login] });
    closeOverlay(props()?.overlay);
  }

  // Makes another account gh's active one (git pushes through gh, so they follow).
  switchAccount(user, cx) {
    if (this.switching) return;
    this.switching = user;
    this.acctNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", GH_ENV + 'gh auth switch -h github.com -u "$1" 2>&1', "sw", user], { timeout: 15000 });
        if (r.code === 0) setShared(GH_KEY, user);
        else this.acctNote = (r.stdout || r.stderr || "Couldn't switch").trim().split("\n").pop();
      } catch (e) { this.acctNote = String(e?.message ?? e); }
      this.switching = null;
      cx.notify();
    });
  }

  renderConfig(t) {
    const cfg = tickerConfig();
    const chosen = new Set(cfg.repos ?? [...(this.defaults ?? [])]);
    const set = (patch) => setShared(TICKER_KEY, { ...cfg, ...patch });
    const toggle = (d) => { chosen.has(d) ? chosen.delete(d) : chosen.add(d); set({ repos: [...chosen] }); };
    const btn = (id, label, action, primary) => div().id(id).px(10).h(26).flex().items_center().rounded(6).text_size(12)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .cursor_pointer().hover((s) => s.opacity(0.85)).on_click(action).child(label);
    const short = (p) => p.startsWith(home() + "/") ? "~" + p.slice(home().length) : p;
    return v_flex().w_full().p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(14).font_semibold().child("Repo ticker"))
        .child(btn("cfg-close", "Done", () => closeOverlay(props().overlay), true)))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().text_color(t.muted).mr(2).child("GitHub account"))
        .children((this.accounts ?? []).map((u) => {
          const on = u === shared(GH_KEY), busy = this.switching === u;
          return div().id(`acct-${u}`).px(10).h(26).flex().items_center().gap(6).rounded(6).text_size(12)
            .border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.raised)
            .text_color(on ? t.accent_foreground : t.foreground).when(on, (el) => el.font_semibold())
            .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.switchAccount(u, cx)))
            .child(busy ? "Switching…" : `${on ? "✓ " : ""}@${u}`);
        }))
        .child(div().id("acct-add").w(26).h(26).flex().items_center().justify_center().rounded(6).text_size(14)
          .border_1().border_color(t.input).bg(t.raised).text_color(t.foreground)
          .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Add a GitHub account (gh auth login)")
          .on_click(() => this.addAccount()).child("＋"))
        .when(!this.accounts, (el) => el.child(div().text_size(12).text_color(t.dim).child("Reading…")))
        .when(Boolean(this.accounts) && !this.accounts.length, (el) => el.child(div().text_size(12).text_color(t.dim).child("Not logged in: run gh auth login"))))
      .when(Boolean(this.acctNote), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.acctNote)))
      .child(h_flex().gap(8).items_center()
        .child(div().text_color(t.muted).child("Scroll speed"))
        .child(btn("speed-down", "−", () => set({ speed: Math.max(10, cfg.speed - 10) })))
        .child(div().w(64).text_center().font_semibold().child(`${cfg.speed} px/s`))
        .child(btn("speed-up", "+", () => set({ speed: Math.min(200, cfg.speed + 10) })))
        .child(div().text_size(11).text_color(t.dim).child("slower ← → faster")))
      .child(h_flex().items_center().justify_between()
        .child(div().text_color(t.muted).child(cfg.repos ? "Tracking the repos you chose" : "Tracking repos of open spaces"))
        .when(Boolean(cfg.repos), (el) => el.child(btn("cfg-reset", "Use open spaces", () => set({ repos: null })))))
      .child(h_flex().h(30).px(8).gap(6).items_center().rounded(6).border_1().border_color(t.input).bg(t.surface)
        .child(Input.new(this.cfgSearch).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`${chosen.size} selected · ${(this.candidates ?? []).length} repos`)))
      .child(v_flex().id("cfg-list").h(300).flex_none().overflow_y_scrollbar().gap(2).p(4).rounded(8).border_1().border_color(t.border)
        .children((this.candidates ?? []).filter((d) => !this.cfgQuery?.trim() || d.toLowerCase().includes(this.cfgQuery.trim().toLowerCase())).map((d) => {
          const on = chosen.has(d);
          return h_flex().id(`cfg-${d}`).h(30).px(8).gap(9).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click(() => toggle(d))
            .child(div().size(16).flex_none().rounded(4).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
              .flex().items_center().justify_center().text_size(11).text_color(t.accent_foreground).child(on ? "✓" : ""))
            .child(div().flex_none().font_medium().child(d.split("/").pop()))
            .child(div().flex_1().min_w(0).truncate().text_right().text_size(11).text_color(t.dim).child(short(d)));
        }))
        .when(!this.candidates, (el) => el.child(div().p(8).text_color(t.dim).child("Looking for repos…"))))
      .child(h_flex().justify_start()
        .child(btn("cfg-add", "＋ Add a repo folder…", (_e, cx) => cx.spawn(async (cx) => {
          const dir = await pickFolder({ prompt: "Track" }).catch(() => null);
          if (!dir) return;
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 5000 }).catch(() => null);
          if (top?.code !== 0) { this.cfgNote = "That folder is not a git repo"; cx.notify(); return; }
          const root = top.stdout.trim();
          if (!this.candidates.includes(root)) this.candidates.push(root);
          const c = tickerConfig();
          setShared(TICKER_KEY, { ...c, repos: [...new Set([...(c.repos ?? [...(this.defaults ?? [])]), root])] });
          this.cfgNote = null;
          cx.notify();
        }))))
      .when(Boolean(this.cfgNote), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.cfgNote)));
  }

  fetchUsage(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", [`${appHome()}/mods/jayson-workspace-status/claude-usage.sh`], { timeout: 20000 });
        const j = JSON.parse(r.stdout.trim() || "{}");
        if (j.error || !j.five_hour) { this.error = String(j.error ?? "no data"); }
        else {
          this.usage = j; this.error = null; this.at = Date.now();
          // The details popup reads it from here.
          setShared(USAGE_KEY, { usage: j, at: this.at });
        }
      } catch (e) {
        this.error = "unavailable";
      }
      this.loading = false;
      this.refreshing = false;
      cx.notify();
    });
  }

  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  // One limit: label, a small bar, percent, and when it resets.
  meter(t, id, label, w, now) {
    if (!w) return null;
    const pct = Math.max(0, Math.min(100, Math.round(Number(w.utilization ?? 0))));
    // Always blue; only the percent turns red near the limit.
    const BLUE = "#3b82f6", W = 44;
    return h_flex().id(id).gap(5).items_center()
      .tooltip(`${label} usage ${pct}% · resets ${clock(w.resets_at)}`)
      .child(div().text_color(t.muted).child(label))
      .child(div().relative().w(W).h(6).rounded(3).bg(BLUE + "33").overflow_hidden()
        .child(div().absolute().left(0).top(0).h(6).rounded(3).w(Math.max(3, (W * pct) / 100)).bg(BLUE)))
      .child(div().font_semibold().text_color(pct >= 80 ? t.blocked : t.foreground).child(`${pct}%`))
      .child(div().text_color(t.dim).child(`↻ ${untilText(w.resets_at, now)}`));
  }

  // The bar shows the 5h limit only; a click opens every limit in detail.
  // Which Claude Code session is in front: the focused pane if it runs Claude, else the
  // last one that did. Its status line prints a hidden "sid:<id>"; the context file is
  // ~/.local/state/claude-context/<id>.json { pct, used, size, model }.
  refreshCtx(cx) {
    const ps = panes();
    const f = ps.find((p) => p.focused);
    if (f?.terminal && isClaude(f)) this.ctxTerm = f.terminal;
    else if (this.ctxTerm && !ps.some((p) => p.terminal === this.ctxTerm)) this.ctxTerm = null;
    const term = this.ctxTerm;
    if (!term) { if (this.ctx) { this.ctx = null; cx.notify(); } return; }
    cx.spawn(async (cx) => {
      try {
        const s = await hc(["read", term]);
        const sid = /sid:([0-9a-f-]{36})/.exec(s.stdout ?? "")?.[1];
        const text = sid ? await readTextFile(`${home()}/.local/state/claude-context/${sid}.json`) : null;
        const c = text ? JSON.parse(text) : null;
        if (JSON.stringify(c) !== JSON.stringify(this.ctx)) { this.ctx = c; cx.notify(); }
      } catch {}
    });
  }

  // "Context 66% · 664k / 1M": plain text (not a button), the percent coloured by level.
  ctxBlock(t) {
    const c = this.ctx;
    if (!c || c.pct == null) return null;
    const k = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1e3)}k`);
    const p = Math.round(c.pct);
    return h_flex().id("claude-ctx").flex_none().h(24).px(8).gap(5).items_center().text_size(13)
      .tooltip(`${c.model ?? "Claude"} · context ${p}% used (${(c.used ?? 0).toLocaleString()} of ${(c.size ?? 0).toLocaleString()} tokens)`)
      .child(div().text_color(t.dim).child("Context"))
      .child(div().font_medium().text_color(p >= 80 ? "#f87171" : p >= 50 ? "#eab308" : "#4ade80").child(`${p}%`))
      .child(div().text_color(t.dim).child(`· ${k(c.used ?? 0)} / ${k(c.size ?? 0)}`));
  }

  // The status bar's "Claude Usage" button (far left, under the Claude Code status
  // line's "◆ Opus"). Click: the details dialog (every limit, reset times, pace).
  usageBlock(t) {
    const now = Date.now(), u = this.usage;
    const brief = u ? [["5h", u.five_hour], ["Week", u.seven_day]].filter(([, w]) => w)
      .map(([n, w]) => `${n} ${Math.round(Number(w.utilization ?? 0))}% · resets in ${untilText(w.resets_at, now)}`).join("   ") : (this.error ? `Usage: ${this.error}` : "Loading…");
    return chip(t, h_flex().id("claude-usage")).cursor_pointer()
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(brief)
      .on_click((_e, cx) => {
        if (!u) { this.loading = true; cx.notify(); this.fetchUsage(cx); }
        const rows = u ? [u.five_hour, u.seven_day, u.seven_day_opus, u.seven_day_sonnet].filter(Boolean).length : 1;
        openOverlay({ mod: "jayson-workspace-status", kind: "dialog", width: 480, height: 112 + rows * 118, props: { usage: true } });
      })
      .child(div().text_color("#d97757").child("◆"))
      .child(div().font_medium().child("Claude Usage"));
  }

  // ── Usage details dialog ─────────────────────────────────────
  // One limit: percent, a bar with a tick for how much of the window has passed,
  // the exact reset time, and the pace (where you'll be at reset, or when you'll run out).
  usageRow(t, label, w, now, windowMs) {
    if (!w) return null;
    const raw = Math.max(0, Number(w.utilization ?? 0));
    const pct = Math.min(100, Math.round(raw));
    const color = pct >= 80 ? "#f87171" : pct >= 50 ? "#eab308" : "#4ade80";
    const BAR = 448;
    const resetAt = w.resets_at ? new Date(w.resets_at).getTime() : null;
    const left = resetAt ? Math.max(0, resetAt - now) : null;
    const passed = left != null && windowMs ? Math.min(1, Math.max(0, 1 - left / windowMs)) : null;
    // Pace: the share used so far, spread over the share of the window that has passed.
    let pace = null, paceColor = t.dim;
    if (passed != null && passed > 0.02 && raw > 0) {
      const projected = raw / passed;
      if (projected < 100) { pace = `On pace for ~${Math.round(projected)}% by the reset`; paceColor = "#4ade80"; }
      else {
        const toFull = ((100 - raw) / raw) * passed * windowMs; // ms until 100% at this rate
        pace = raw >= 100 ? "Limit reached — waits for the reset" : `At this pace you'll hit the limit in ~${untilText(new Date(now + toFull).toISOString(), now)} (before the reset)`;
        paceColor = raw >= 100 || toFull < (left ?? Infinity) * 0.5 ? "#f87171" : "#eab308";
      }
    }
    const extra = w.limit_dollars != null || w.used_dollars != null
      ? `Extra usage: $${Number(w.used_dollars ?? 0).toFixed(2)}${w.limit_dollars != null ? ` of $${Number(w.limit_dollars).toFixed(2)}` : ""}` : null;
    return v_flex().gap(6).py(10).border_b(1).border_color(t.border)
      .child(h_flex().items_center().justify_between()
        .child(div().font_semibold().child(label))
        .child(h_flex().gap(6).items_baseline()
          .child(div().font_semibold().text_size(17).text_color(color).child(`${pct}%`))
          .child(div().text_size(11.5).text_color(t.dim).child(`${Math.max(0, 100 - pct)}% left`))))
      .child(div().relative().w(BAR).h(8).rounded(4).bg(t.border)
        .child(div().absolute().left(0).top(0).bottom(0).rounded(4).w(Math.max(4, (BAR * pct) / 100)).bg(color))
        .when(passed != null, (el) => el.child(div().absolute().top(-3).bottom(-3).w(2).rounded(1).bg(t.foreground).opacity(0.75)
          .left(Math.round(BAR * passed) - 1).tooltip(`${Math.round(passed * 100)}% of this window has passed`))))
      .child(h_flex().items_center().justify_between().text_size(11.5).text_color(t.muted)
        .child(div().child(resetAt ? `Resets in ${untilText(w.resets_at, now)}` : "No reset time"))
        .child(div().text_color(t.dim).child(resetAt ? resetWhen(resetAt, now) : "")))
      .when(Boolean(pace), (el) => el.child(div().text_size(11.5).text_color(paceColor).child(pace)))
      .when(Boolean(extra), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(extra)));
  }

  renderUsage(t) {
    const s = shared(USAGE_KEY);
    const u = s?.usage, now = Date.now();
    const btn = (id, label, action, primary) => div().id(id).px(10).h(26).flex().items_center().rounded(6).text_size(12)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .cursor_pointer().hover((x) => x.opacity(0.85)).on_click(action).child(label);
    return v_flex().w_full().p(16).gap(4).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().items_center().justify_between().pb(4)
        .child(h_flex().gap(6).items_center().child(div().size(8).rounded(4).bg("#d97757")).child(div().text_size(14).font_semibold().child("Claude usage")))
        .child(btn("usage-close", "Done", () => closeOverlay(props().overlay), true)))
      .when(!u, (el) => el.child(div().py(10).text_color(t.dim).child("No usage data yet.")))
      .when(Boolean(u), (el) => el
        .children([["5-hour limit", u.five_hour, H5], ["Weekly limit", u.seven_day, D7], ["Weekly Opus limit", u.seven_day_opus, D7], ["Weekly Sonnet limit", u.seven_day_sonnet, D7]]
          .filter(([, w]) => w).map(([label, w, win]) => this.usageRow(t, label, w, now, win))))
      .child(h_flex().pt(8).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .child(div().child(s?.at ? `Updated ${clock(new Date(s.at).toISOString())} · refreshes every 5 min` : ""))
        .child(btn("usage-refresh", this.refreshing ? "Refreshing…" : "Refresh", (_e, cx) => {
          if (this.refreshing) return;
          this.refreshing = true; cx.notify();
          this.fetchUsage(cx);
        })));
  }

  refreshModel(cx) {
    const ps = panes();
    const p = ps.find((x) => x.focused && isClaude(x)) ?? ps.find((x) => x.terminal === this.modelTerm && isClaude(x));
    if (!p?.terminal) return;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", [`${appHome()}/mods/jayson-workspace-status/claude-model.sh`, p.terminal, p.cwd ?? ""], { timeout: 5000 });
        const id = r.stdout.trim();
        if (id && (id !== this.model || p.terminal !== this.modelTerm)) {
          this.model = id;
          this.modelTerm = p.terminal;
          cx.notify();
        }
      } catch {}
    });
  }

  modelChip(t) {
    if (!this.model) return null;
    return h_flex().id("claude-model").flex_none().gap(6).items_center().px(7).h(18).rounded(5)
      .bg("#d9775722").border_1().border_color("#d9775755")
      .tooltip(`${this.model} · ${this.modelTerm}`)
      .child(div().size(6).rounded(3).bg("#d97757"))
      .child(div().text_color(t.foreground).font_medium().child(prettyModel(this.model)));
  }

  render() {
    const t = theme();
    if (props()?.config) return this.renderConfig(t);
    if (props()?.usage) return this.renderUsage(t);
    if (props()?.sysinfo) return this.renderSys(t);
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    // Not clickable: plain text, no frame.
    const label = (icon, text) => h_flex().flex_none().h(24).px(10).gap(6).items_center().text_size(13).text_color(t.dim).child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(4).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .child(this.usageBlock(t))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      // No agent count; only a warning when an agent is waiting for you.
      .when(needs > 0, el => el.child(div().flex_none().text_color(t.blocked).child(`${needs} needs you`)))
      .child(this.ticker(t))
      .child(this.sysBlock(t));
  }
}
