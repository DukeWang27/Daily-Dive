// Ascent: the daily expedition. Three ice picks, six holds, one summit.
// Each day: a category and six conditions. The player commits three answers; each meets some conditions; every
// condition (hold) counts once, the first time it is secured: 1,000 m each, 6,000 m at the summit. No timer.
//
// Fairness rules built in here:
//   - Typing an answer only says whether it is recognised ("Swing: Swordfish", "Did you mean ...?", "Not in today's
//     guide"): never which conditions it meets. That is revealed only after the pick is committed, and a committed pick
//     can't be changed.
//   - Unrecognised text, a slip and a repeat of an earlier pick never use a pick. A recognised answer that secures
//     nothing new does: that is a strategic choice, not a typo.
//   - Online, picks are committed to the server (ascent_pick), which holds the masks; scores and statistics come only
//     from real finished expeditions. Offline builds (the private playtest) score in the browser from the day file.
(function () {
  "use strict";
  const R = window.AscentRules, Match = window.AscentMatch, Solver = window.AscentSolver;
  const $ = s => document.querySelector(s);
  const h = (spec, attrs, ...kids) => {
    const [base, id] = spec.split("#"), [tag, ...cls] = base.split("."), n = document.createElement(tag || "div"); if (cls.length) n.className = cls.join(" "); if (id) n.id = id;
    if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith("on")) n[k] = v; else if (k === "text") n.textContent = v; else if (k in n && k !== "list") n[k] = v; else n.setAttribute(k, v === true ? "" : v); }
    for (const k of kids.flat(9)) if (k != null && k !== false && k !== "") add(n, k);
    return n;
  };
  // Append only real nodes and text: an optional piece left out (null, false, undefined) adds nothing, never the word "null".
  const add = (el, ...kids) => el.append(...kids.flat(9).filter(k => k != null && k !== false && k !== ""));
  const fmt = n => Number(n).toLocaleString("en-US"), m = n => `${fmt(n)} m`;
  // Pick tiers: how many new conditions one pick secured. Rarer swings get rarer colours.
  const TIERS = [
    { rarity: "Slip", name: "Slip", color: "#8f9aab", note: "nothing new" },
    { rarity: "Common", name: "Foothold", color: "#dbe4ee", note: "1 new hold" },
    { rarity: "Rare", name: "Anchor", color: "#5ec8ff", note: "2 holds in one swing" },
    { rarity: "Epic", name: "Ridge Run", color: "#ff7eb0", note: "3 holds in one swing" },
    { rarity: "Legendary", name: "Summit Strike", color: "#7cf0c0", note: "4+ holds in one swing" },
  ];
  const tierOf = gain => TIERS[Math.min(4, Math.round((gain || 0) / (stages.length > 1 ? 500 : 1000)))];

  // ---------- Configuration ----------
  const PARAMS = new URLSearchParams(location.search);
  const BACKEND = { url: "https://lrubyctrjrkzbbshlois.supabase.co", anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxydWJ5Y3RyanJremJic2hsb2lzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1NDAzODMsImV4cCI6MjExMTExNjM4M30.fHMwQT9ioTTmlrrC9PZku2brxuqffvGQ8kv7JohTinY", providers: [] };
  if (PARAMS.get("api")) BACKEND.url = PARAMS.get("api");
  if (PARAMS.get("key")) BACKEND.anonKey = PARAMS.get("key");
  const OFFLINE = !!window.ASCENT_OFFLINE || PARAMS.has("offline");
  const DAYS_PATH = window.ASCENT_DAYS_PATH || "ascent-days/";
  const TEST = PARAMS.has("test");
  const LAUNCH = (PARAMS.get("launch") || window.ASCENT_LAUNCH || "2026-11-29").split("-").map(Number);
  const CLASSIC_URL = window.ASCENT_CLASSIC_URL || "index.html";
  const MIN_STATS = 20;          // community figures need at least this many finished expeditions
  // Small effects (counters, signs) follow the device's reduced-motion setting. The climb itself always plays unless the
  // player turns on "Reduce motion" in the menu: a device setting turned off long ago shouldn't silently remove the game.
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches || PARAMS.has("still");
  const calmClimb = (() => { try { return localStorage.getItem("deeple:ascent:reduce-motion") === "1"; } catch { return false; } })() || PARAMS.has("still");

  const store = {
    get(k, d) { try { const v = localStorage.getItem("deeple:ascent:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("deeple:ascent:" + k, JSON.stringify(v)); } catch { /* fine */ } },
  };
  // The guest id: the same random id Deeple Classic uses on this device, if it has one.
  const playerId = (() => { let id = store.get("pid", null); if (!id) { try { id = JSON.parse(localStorage.getItem("iceberg:pid")); } catch { id = null; } }
    if (!id || !/^[a-zA-Z0-9-]{6,64}$/.test(id)) id = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set("pid", id); return id; })();
  // Day numbers: day 1 is the launch date; days change at the player's own midnight.
  const dayNumber = (d = new Date()) => Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(LAUNCH[0], LAUNCH[1] - 1, LAUNCH[2])) / 864e5) + 1;
  const TODAY = (OFFLINE || TEST) && PARAMS.get("day") ? +PARAMS.get("day") : (window.ASCENT_DAY || dayNumber());

  // ---------- Talking to the database ----------
  const A = window.Account;
  async function rpc(fn, args) {
    if (A && A.signedIn) return A.rpc(fn, args);
    const r = await fetch(`${BACKEND.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: BACKEND.anonKey, Authorization: `Bearer ${BACKEND.anonKey}`, "Content-Type": "application/json" }, body: JSON.stringify(args || {}) });
    const t = await r.text(), j = t ? JSON.parse(t) : null;
    if (!r.ok) { const e = new Error((j && (j.message || j.hint)) || "error"); e.code = j && j.message; throw e; }
    return j;
  }
  const offlineDays = new Map();
  const offlineDay = n => { if (!offlineDays.has(n)) offlineDays.set(n, fetch(`${DAYS_PATH}${n}.json`).then(r => r.ok ? r.json() : null).catch(() => null)); return offlineDays.get(n); };
  // The same operations online (the server decides) and offline (the browser decides from the day file).
  const api = OFFLINE ? {
    async day(n) { const d = await offlineDay(n); return d && { day: n, puzzle: d.puzzle }; },
    async progress(n) { const s = store.get("day:" + n, null); return { picks: s ? s.picks : [], done: !!(s && s.done) }; },
    async pick(n, slot, name) {
      const d = await offlineDay(n), x = d && d.masks[name]; if (!x) throw Object.assign(new Error("unknown_name"), { code: "unknown_name" });
      const s = store.get("day:" + n, { picks: [] }); if (s.done) throw Object.assign(new Error("already_finished"), { code: "already_finished" });
      if (slot !== s.picks.length + 1) throw Object.assign(new Error("wrong_slot"), { code: "wrong_slot" });
      const held = s.picks.reduce((t, p) => t | p.mask, 0), fresh = x[2] & ~held;
      return { slot, answer_id: x[0], name: x[1], mask: x[2], fresh, gain: R.bits(fresh) * R.PER_HOLD, held: held | x[2], done: slot === 3 || (held | x[2]) === 63 };
    },
    async stats() { return null; },     // no community here: nobody else plays an offline copy
    async reveal(n) { const d = await offlineDay(n); return d && { solutions: d.solutions, answers: unpack(d.puzzle).names.filter(x => x.name === x.canon).map(x => [x.answer_id, x.name, d.masks[x.name][2]]), popular: [], combos: [] }; },
    async practice(n) { const d = await offlineDay(n); return d; },
    async practiceDays() { return []; },
  } : {
    day: n => rpc("ascent_day", { p_day: n }),
    progress: n => rpc("ascent_progress", { p_day: n, p_player: playerId }),
    pick: (n, slot, name) => rpc("ascent_pick", { p_day: n, p_player: playerId, p_slot: slot, p_name: name }),
    stats: (n, alt) => rpc("ascent_stats", { p_day: n, p_altitude: alt }),
    reveal: n => rpc("ascent_reveal", { p_day: n, p_player: playerId }),
    practice: n => rpc("ascent_practice", { p_day: n }),
    practiceDays: () => rpc("ascent_practice_days", {}),
  };
  // Privacy-conscious play events (supabase/0013-0016): anonymous, write-only, off in tests and on this machine.
  const LOGGING = !OFFLINE && !TEST && !PARAMS.has("nolog") && !/^(localhost|127\.)/.test(location.hostname);
  const track = (kind, data, day = TODAY) => { if (!LOGGING) return; fetch(`${BACKEND.url}/rest/v1/rpc/log_event`, { method: "POST", keepalive: true, headers: { apikey: BACKEND.anonKey, Authorization: `Bearer ${BACKEND.anonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_tester: playerId, p_kind: kind, p_day: day, p_data: data || {}, p_build: "ascent" }) }).catch(() => {}); };
  addEventListener("error", e => { if (LOGGING) fetch(`${BACKEND.url}/rest/v1/rpc/log_error`, { method: "POST", keepalive: true, headers: { apikey: BACKEND.anonKey, Authorization: `Bearer ${BACKEND.anonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_message: String(e.message).slice(0, 300), p_place: `ascent:${(e.filename || "").split("/").pop()}:${e.lineno || 0}`, p_ua: navigator.userAgent.slice(0, 160), p_build: "ascent" }) }).catch(() => {}); });

  // ---------- The scene and sound (ascent/mountain.js, ascent/sound.js) ----------
  const S = window.AscentSound || { unlock() {}, play() {}, ambience() {}, setMuted() {}, get muted() { return true; } };
  let scene = null;
  function makeScene() {
    const c = $("#scene");
    if (window.AscentScene) { try { scene = window.AscentScene.create(c, { reducedMotion: calmClimb, low: PARAMS.has("low"), sound: window.AscentSound }); addEventListener("resize", () => { if (scene) { scene.resize(); fitScene(); } }); hurryHooks(); return; } catch (e) { console.error(e); } }
    // Without the mountain (a failed load): a plain sky, and the game works the same.
    c.hidden = true; document.body.prepend(h("div.sky-fallback"));
    scene = { fallback: true, setAltitude() {}, async climb(a, b, o) { for (let k = 0; k < ((o && o.holds) || 0); k++) o.onHold && o.onHold(k); }, async summit() {}, zoneAt: () => ({ name: "" }), resize() {} };
  }
  // Tapping the mountain (or pressing Escape) while it climbs speeds the animation up (scene.hurry, when offered).
  function hurryHooks() {
    const go = () => { if (busy && scene && scene.hurry) scene.hurry(); };
    $("#scene").addEventListener("pointerdown", go);
    addEventListener("keydown", e => { if (e.key === "Escape" || e.key === " ") go(); });
  }
  const gauge = alt => { const g = $("#gauge"), pct = 100 * alt / (stages.length ? maxAlt() : 6000); g.querySelector("i").style.height = `${pct}%`; const b = g.querySelector("b"); b.style.bottom = `${pct}%`; b.textContent = m(alt); };

  // ---------- State ----------
  let mode = "daily";             // "daily" (ranked, once) or "practice" (a past day, replayable, stored nowhere)
  let day = TODAY, puzzle = null, matcher = null, picks = [], done = false, practiceData = null, phase = "loading";
  let pending = null;
  let isAdmin = false, adminRun = false;
  // Replaying a puzzle (practice climbs, admin runs) is for admins only; the private offline playtest is the owner's.
  const canReplay = () => isAdmin || OFFLINE;   // an admin replaying any day (unranked, stored nowhere)             // the recognised name waiting for "Swing"
  // A day is one or more stages climbed in order (Base Camp, High Camp, Summit), three picks and six holds each.
  // Picks are numbered 1-9 across the day; stage s (0-based) uses picks 3s+1..3s+3.
  let stages = [], stage = 0;
  const STAGE_NAMES = ["Base Camp", "High Camp", "Summit"];
  const stageOf = slot => Math.floor((slot - 1) / 3);
  const stOf = p => p.st != null ? p.st : stageOf(p.slot);
  const sp = (s = stage) => picks.filter(p => stOf(p) === s);
  const heldOf = s => sp(s).reduce((t, p) => t | p.mask, 0);
  const held = () => heldOf(stage);
  const perHold = () => stages.length > 1 ? 500 : 1000;
  const maxAlt = () => 6 * perHold() * Math.max(1, stages.length);
  const altitude = () => stages.reduce((t, _, k) => t + R.bits(heldOf(k)) * perHold(), 0);
  const sceneAlt = a => a * 6000 / maxAlt();
  const stageOver = k => sp(k).length >= 3 || heldOf(k) === 63;
  const nextSlot = () => { for (let k = 0; k < stages.length; k++) if (!stageOver(k)) return k * 3 + sp(k).length + 1; return null; };
  const setStage = k => { stage = k; puzzle = stages[k].puzzle; matcher = stages[k].matcher; };
  const multi = () => stages.length > 1;
  // Timed days (supabase/0020): a clock per camp (60 s), any number of answers, seconds left carry over to the next camp.
  // The server keeps the clock; this copy only shows it (practice and admin runs keep it here).
  let timed = false, STAGE_MS = 60000, timeLeftFinal = null;
  let clock = { running: -1, deadline: 0, banks: [], ran: [] };
  let tickT = null, chain = Promise.resolve(), climbQ = Promise.resolve(), tried = new Set(), leaving = false;
  const resetTimed = () => { stopTick(); clock = { running: -1, deadline: 0, banks: [], ran: [] }; chain = Promise.resolve(); climbQ = Promise.resolve(); tried = new Set(); leaving = false; timeLeftFinal = null; };
  const msLeft = () => Math.max(0, clock.deadline - Date.now());
  const budgetOf = k => STAGE_MS + (k > 0 ? clock.banks[k - 1] || 0 : 0);
  const clockText = ms => { const t = Math.ceil(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  const secs = ms => Math.round((ms || 0) / 1000);
  const shortCond = t => String(t).replace(/\s*\([^)]*\)/g, "").trim();
  function applyClock(ck) {
    if (!ck) return; clock.running = -1;
    for (const x of ck.stages || []) { const k = x.stage - 1; if (x.ended) { clock.banks[k] = x.bank_ms || 0; clock.ran[k] = !x.bank_ms; } else if (x.left_ms != null) { clock.running = k; clock.deadline = Date.now() + x.left_ms; } }
  }
  const saveLocal = () => { if (mode === "daily") store.set("day:" + day, { picks, done, at: Date.now(), category: stages.map(x => x.puzzle.category).join(" · "), alt: altitude(), max: maxAlt() }); };

  // Names arrive compact ([answer_id, name, canonical name if different]); older days may use objects.
  const unpack = pz => { pz.names = (pz.names || []).map(x => Array.isArray(x) ? { answer_id: x[0], name: x[1], canon: x[2] || x[1] } : x); return pz; };
  // ---------- Loading a day ----------
  async function load() {
    phase = "loading"; render();
    try {
      const d = await api.day(day);
      if (!d || !(d.puzzle || (d.stages && d.stages.length))) { phase = "nopuzzle"; return render(); }
      stages = (d.stages && d.stages.length ? d.stages : [{ puzzle: d.puzzle }]).map(x => { const pz = unpack(x.puzzle); return { puzzle: pz, matcher: Match.create(pz.names) }; });
      resetTimed(); timed = !!d.timed; STAGE_MS = d.stage_ms || 60000;
      const pr = await api.progress(day).catch(() => store.get("day:" + day, null) || { picks: [] });
      picks = (pr.picks || []).map((p, i) => ({ slot: p.slot || i + 1, st: p.stage ? p.stage - 1 : p.st, answer_id: p.answer_id, name: p.name, mask: p.mask, gain: p.gain }));
      let between = false;
      if (timed) {
        const ck = pr.clock || { stage: 1, stages: [] }; applyClock(ck); timeLeftFinal = pr.time_left_ms;
        done = !!pr.done || ck.stage == null;
        const cur = done ? stages.length - 1 : ck.stage - 1;
        // A finished camp whose next one hasn't started: show the camp's result and the next climb.
        between = !done && cur > 0 && !(ck.stages || []).some(x => x.stage === ck.stage);
        setStage(between ? cur - 1 : cur);
      } else {
        const ns = nextSlot(); done = !!pr.done || ns === null;
        setStage(ns === null ? stages.length - 1 : stageOf(ns));
      }
      saveLocal();
      const total = Math.round(altitude() / perHold());
      if (scene.setRoute) scene.setRoute(Array.from({ length: total }, (_, i) => sceneAlt(i * perHold())));
      scene.setAltitude(sceneAlt(altitude()), { instant: true, summit: done && altitude() === maxAlt() }); gauge(altitude());
      phase = done ? "result" : between ? "stage" : "intro"; render();
      if (done) showResult();
      else if (!store.get("tutorial-seen", false) && !TEST) openTutorial();
    } catch (e) { phase = "error"; render(e); }
  }

  // ---------- Rendering ----------
  const card = () => $("#card");
  function setMeta() { $("#meta").textContent = mode === "practice" ? `${adminRun ? "Admin" : "Practice"} #${day}` : `#${String(day).padStart(3, "0")}`; fitScene(); }
  // Frame the climber in the part of the screen the card doesn't cover (scene.setInset, when the scene offers it).
  function fitScene() { if (!scene || !scene.setInset) return; requestAnimationFrame(() => { const c = $("#card"), t = $(".top"); if (!c) return; const r = c.getBoundingClientRect(), wide = innerWidth >= 900; scene.setInset({ top: t ? t.getBoundingClientRect().bottom : 0, bottom: wide ? 0 : Math.max(0, innerHeight - r.top) }); }); }
  function render(err) {
    setMeta(); const c = card(); c.textContent = "";
    if (phase === "loading") { add(c, h("p.eyebrow", "Ascent"), h("p", "Packing the rope…")); return; }
    if (phase === "error") { add(c, h("p.eyebrow", "Ascent"), h("h1", "Can't reach the mountain"), h("p.rule", "Check your connection, then try again."), h("button.btn", { type: "button", onclick: load }, "Try again")); return; }
    if (phase === "nopuzzle") { add(c, h("p.eyebrow", "Ascent"), h("h1", "No expedition today yet"), h("p.rule", day < 1 ? "Ascent opens soon. In the meantime, try Deeple Classic." : "Today's expedition isn't ready. Come back a little later."), h("div.row", canReplay() ? h("button.btn.ghost", { type: "button", onclick: openPractice }, "Practice") : null, h("a.btn.ghost", { href: CLASSIC_URL }, "Deeple Classic"))); return; }
    if (phase === "intro") return renderIntro(c);
    if (phase === "play") return renderPlay(c);
    if (phase === "result") return renderResultShell(c);
    if (phase === "stage") return timed ? stageClearTimed() : stageClear();
  }
  function holdsList(final) {
    const list = h("ul.holds", { "aria-label": "The six conditions" });
    const mine = sp();
    puzzle.conditions.forEach((cond, i) => {
      const by = mine.findIndex((p, k) => (p.mask & ~mine.slice(0, k).reduce((t, q) => t | q.mask, 0)) >> i & 1);
      const got = by >= 0;
      const li = h(`li.hold${got ? ".got" : final ? ".missed" : ""}`, { "data-i": i, title: timed ? cond.text : null, "aria-label": `${cond.text}: ${got ? (timed ? "taken" : `secured by pick ${by + 1}`) : final ? "missed" : "open"}` },
        h("span.mk", got ? (timed ? "✓" : String(by + 1)) : ""), h("span", timed && !final ? shortCond(cond.text) : cond.text));
      if (got) li.style.setProperty("--tc", tierOf(mine[by].gain).color);
      add(list, li);
    });
    return list;
  }
  const AXE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21 16.5 4.5M12 4.5c2.2-1.4 5-1.6 7.5-.6-1.7.6-3.2 1.7-4.2 3.1" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function picksRow() {
    const row = h("div.picks");
    const mine = sp();
    for (let i = 0; i < 3; i++) {
      const p = mine[i], n = h("span.n"); n.innerHTML = AXE; add(n, `Pick ${i + 1}`);
      if (p) { const t = tierOf(p.gain), el = h("div.pick.done", n, h("b", { title: p.name }, p.name), h("span.gain", `+${m(p.gain)}`, h("em", t.rarity))); el.style.setProperty("--tc", t.color); add(row, el); }
      else add(row, h(`div.pick${i === mine.length && !done ? ".next" : ""}`, n, h("span.empty", i === mine.length && !done ? "Your next pick" : "—")));
    }
    return row;
  }
  // Today's route on a trail-sign plaque, with the altitude reached so far beside it.
  function signpost(label) {
    return h("div.signpost", h("div.plaque", h("small", label), h("h1", puzzle.category)),
      h("div.alt-read", "Altitude", h("b#alt-read", fmt(altitude())), "metres"));
  }
  function renderIntro(c) {
    const started = picks.length > 0;
    c.classList.add("intro");
    add(c, h("p.eyebrow", mode === "practice" ? `${adminRun ? "Admin run" : "Practice climb"} · expedition #${day}` : `Daily expedition #${String(day).padStart(3, "0")}`),
      h("p.title", "Ascent"),
      h("p.lede", timed ? `${stages.length > 1 ? `${stages.length} camps` : "One climb"}, one minute each. Name anything that fits a hold, as many answers as you like. One clever answer can grab several holds at once, and seconds you save carry up the mountain.` : multi() ? `Today's expedition has ${stages.length} climbs: ${STAGE_NAMES.slice(0, stages.length).join(", then ")}. Each has three ice picks and six holds, and each is harder than the last.` : "Three ice picks. Six holds. One summit. Pick three answers that together meet all six conditions."),
      signpost(multi() ? `${STAGE_NAMES[stage]} · stage ${stage + 1} of ${stages.length}` : "Today's route"), puzzle.category_rule ? h("p.rule", puzzle.category_rule) : null,
      timed ? h("button.btn.wide", { type: "button", id: "start", onclick: () => { S.unlock(); beginCamp(); } }, clock.running === stage ? `Continue · ${clockText(msLeft())} left` : `Start climbing · ${clockText(budgetOf(stage))}`) :
      h("button.btn.wide", { type: "button", id: "start", onclick: () => { S.unlock(); startPlay(); } }, started ? `Continue the climb · ${3 - sp().length} pick${3 - sp().length === 1 ? "" : "s"} left${multi() ? ` at ${STAGE_NAMES[stage]}` : ""}` : "Start climbing"),
      h("div.row.center", { style: "margin-top:10px" }, h("button.link", { type: "button", onclick: openTutorial }, "How to play"), canReplay() ? [h("span", { style: "color:var(--faint)" }, "·"), h("button.link" + (isAdmin ? ".admin-link" : ""), { type: "button", onclick: openReplay }, isAdmin ? "Replay any day" : "Practice")] : null, h("span", { style: "color:var(--faint)" }, "·"), h("a.link", { href: CLASSIC_URL }, "Deeple Classic")),
      mode === "daily" ? h("p.fine", timed ? "One ranked expedition a day. Once a camp starts, its clock keeps running, even if you leave." : "One ranked expedition a day. No timer: take as long as you like.") : h("p.fine", "Practice climbs don't count towards rankings or streaks."));
  }
  function startPlay() {
    phase = "play"; render(); if (mode === "daily" && !picks.length) track("start", {});
    S.ambience && S.ambience(altitude());
    setTimeout(() => { const i = $("#answer"); if (i) i.focus({ preventScroll: true }); }, 50);
  }
  function renderPlay(c) {
    c.classList.remove("intro");
    if (timed) return renderPlayTimed(c);
    const input = h("input", { id: "answer", type: "text", autocomplete: "off", autocapitalize: "words", spellcheck: false, enterkeyhint: "go", maxLength: 60, placeholder: `Name ${/^[aeiou]/i.test(puzzle.category) ? "an" : "a"} ${singular(puzzle.category)}…`, "aria-label": "Your answer" });
    const go = h("button.btn", { type: "submit", id: "go" }, "Check");
    const form = h("form.entry", { onsubmit: e => { e.preventDefault(); submit(); } }, input, go);
    input.addEventListener("input", () => { if (pending) { pending = null; go.textContent = "Check"; go.classList.remove("swing"); hint(""); } });
    add(c, signpost(`${multi() ? STAGE_NAMES[stage] + " · " : ""}Pick ${Math.min(3, sp().length + 1)} of 3 · #${String(day).padStart(3, "0")}`),
      h("p.rule", puzzle.category_rule || "", h("button.link", { type: "button", onclick: openTutorial }, "Rules")), holdsList(false), picksRow(), form, h("p.hint#hint", { role: "status" }));
  }
  const singular = cat => { const w = String(cat).toLowerCase(); return /ies$/.test(w) ? w.slice(0, -3) + "y" : /(ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w; };
  function hint(text, kind, extra) { const n = $("#hint"); if (!n) return; n.className = "hint" + (kind ? " " + kind : ""); n.textContent = ""; if (text) add(n, text); if (extra) add(n, extra); }

  // ---------- Picking ----------
  let busy = false;
  async function submit() {
    if (timed) return submitTimed();
    if (busy || done) return;
    const input = $("#answer"), go = $("#go"), text = input.value.trim();
    if (pending) return commit(pending);
    const j = matcher.judge(text);
    if (j.status === "empty") return;
    if (j.status === "unknown") {
      if (mode === "daily") track("unknown", { len: text.length });
      return hint(`“${text}” isn't in today's guide. Check the spelling, or try another answer. No pick used.`, "warn",
        h("button.link", { type: "button", onclick: () => suggest(text) }, "It should count"));
    }
    const e = j.entry;
    if (sp().some(p => p.answer_id === e.answer_id)) return hint(`You've already climbed with ${e.canon || e.name}. No pick used.`, "warn");
    pending = e; go.textContent = `Swing: ${shorten(e.name)}`; go.classList.add("swing");
    hint(j.status === "suggest" ? h("span", "Did you mean ", h("b", e.name), "? Swing to commit it, or keep typing.") : h("span", "Swing to commit ", h("b", e.name), ". A pick can't be changed once it's in."), "");
    go.focus({ preventScroll: true });
  }
  const shorten = s => s.length > 16 ? s.slice(0, 15) + "…" : s;
  async function suggest(text) {
    try { if (!OFFLINE) await rpc("ascent_dispute", { p_day: day, p_player: playerId, p_text: text.slice(0, 80), p_kind: "missing", p_note: null }); hint(`Thanks: “${text}” is sent to the editors. It doesn't use a pick.`, "good"); }
    catch { hint("Couldn't send that just now.", "warn"); }
  }
  async function commit(e) {
    if (busy) return; busy = true; S.unlock();
    const go = $("#go"), input = $("#answer"); go.disabled = true; input.disabled = true;
    const before = altitude(), slot = nextSlot();
    let r;
    try {
      r = mode === "practice" ? practicePick(slot, e.name) : await api.pick(day, slot, e.name);
    } catch (err) {
      busy = false; go.disabled = false; input.disabled = false;
      if (/already_finished|wrong_slot/.test(err.code || err.message)) return load();       // another device moved on: catch up
      if (/already_picked/.test(err.code || err.message)) { pending = null; return hint(`You've already climbed with ${e.name}. No pick used.`, "warn"); }
      return hint("Couldn't reach the mountain, so nothing was used. Check your connection and swing again.", "warn");
    }
    pending = null;
    picks.push({ slot, st: stageOf(slot), answer_id: r.answer_id, name: r.name, mask: r.mask, gain: r.gain });
    done = nextSlot() === null; const cleared = !done && stageOver(stage), pn = sp().length; saveLocal();
    if (mode === "daily") track("pick", { slot, gain: r.gain });
    const after = altitude(), newHolds = R.bits(r.fresh);
    // The climb: an axe swing per new hold, each landing with its hold lighting up; then up the face.
    render();
    { const i2 = $("#answer"), g2 = $("#go"); if (i2) { i2.disabled = true; i2.placeholder = "Climbing…"; } if (g2) g2.disabled = true; }
    const freshBits = []; for (let i = 0; i < 6; i++) if (r.fresh >> i & 1) freshBits.push(i);
    // Holds being secured now show as open until their strike lands.
    for (const i of freshBits) { const li = document.querySelector(`.hold[data-i="${i}"]`); if (li) { li.classList.remove("got"); li.querySelector(".mk").textContent = ""; } }
    if (scene.fallback) S.play(newHolds ? "strike" : "repeat");
    // Fold the card down to the signpost and the six conditions, so the climb itself is in view.
    const tier = tierOf(r.gain);
    card().classList.add("climbing"); fitScene();
    tierSign(tier, r.gain);
    let struck = 0;   // the scene numbers holds across the whole climb; count this pick's own
    await scene.climb(sceneAlt(before), sceneAlt(after), { holds: newHolds, speed: calmClimb ? 1 : 0.5, onHold: () => {
      const i = freshBits[struck++]; const li = i != null && document.querySelector(`.hold[data-i="${i}"]`);
      if (li) { li.style.setProperty("--tc", tier.color); li.classList.add("got", "flash"); li.querySelector(".mk").textContent = String(pn); }
      countUp(before + struck * perHold()); gauge(Math.min(after, before + struck * perHold()));
      if (scene.fallback) S.play("hold", { step: struck - 1 });
    } }).catch(() => {});
    card().classList.remove("climbing"); fitScene();
    for (const i of freshBits) { const li = document.querySelector(`.hold[data-i="${i}"]`); if (li && !li.classList.contains("got")) { li.style.setProperty("--tc", tier.color); li.classList.add("got"); li.querySelector(".mk").textContent = String(pn); } }
    gauge(after); countUp(after); S.ambience && S.ambience(after);
    busy = false;
    hint(r.gain ? `${r.name}: ${tier.rarity} ${tier.name}, +${m(r.gain)}${R.bits(r.mask & ~r.fresh) ? ` (and ${R.bits(r.mask & ~r.fresh)} already secured)` : ""}.` : `${r.name} met nothing new: a slip, +0 m.`, r.gain ? "good" : "warn");
    if (done) {
      if (after === maxAlt()) { if (scene.fallback) S.play("summit"); await scene.summit().catch(() => {}); }
      if (mode === "daily") track("finish", { holds: Math.round(after / perHold()), picks: picks.length });
      setTimeout(() => { phase = "result"; render(); showResult(); }, after === maxAlt() ? 300 : 900);
    } else if (cleared) {
      setTimeout(() => { phase = "stage"; render(); }, 900);
    } else {
      const i = $("#answer"); if (i) { i.disabled = false; i.value = ""; i.placeholder = `Name ${/^[aeiou]/i.test(puzzle.category) ? "an" : "a"} ${singular(puzzle.category)}…`; i.focus({ preventScroll: true }); }
      const g = $("#go"); if (g) g.disabled = false;
    }
  }
  // ---------- Timed camps ----------
  async function clockStart() {
    if (mode === "practice") { if (clock.running !== stage) { clock.running = stage; clock.deadline = Date.now() + budgetOf(stage); } return { done: false }; }
    const ck = await rpc("ascent_stage_start", { p_day: day, p_player: playerId }); applyClock(ck);
    if (!ck.done && ck.stage != null) setStage(ck.stage - 1);
    return ck;
  }
  async function clockEnd(k) {
    if (mode === "practice") { const left = clock.running === k ? msLeft() : 0; clock.banks[k] = left; clock.ran[k] = !left; clock.running = -1; return { done: k >= stages.length - 1 }; }
    const ck = await rpc("ascent_stage_end", { p_day: day, p_player: playerId, p_stage: k + 1 }); applyClock(ck);
    return ck;
  }
  async function beginCamp() {
    const b = $("#start") || $("#next-stage"); if (b) { b.disabled = true; b.textContent = "Roping up…"; }
    try { const ck = await clockStart(); if (ck.done) return load(); }
    catch { if (b) b.disabled = false; return toast("Couldn't reach the mountain. Check your connection and try again."); }
    if (clock.running !== stage) return load();
    leaving = false; startPlay(); startTick();
  }
  function startTick() { stopTick(); tick(); tickT = setInterval(tick, 200); }
  function stopTick() { if (tickT) clearInterval(tickT); tickT = null; }
  let lastBeep = null;
  function tick() {
    const ms = msLeft(), el = $("#timer");
    if (el) {
      el.querySelector("b").textContent = clockText(ms);
      el.querySelector("i").style.width = `${Math.min(100, 100 * ms / Math.max(budgetOf(stage), 1))}%`;
      el.classList.toggle("low", ms <= 10000);
    }
    const s5 = Math.ceil(ms / 1000); if (ms > 0 && s5 <= 5 && s5 !== lastBeep) { lastBeep = s5; S.play("click"); }
    if (ms <= 0 && phase === "play" && !leaving && !done) endCamp(stage);
  }
  function renderPlayTimed(c) {
    const input = h("input", { id: "answer", type: "text", autocomplete: "off", autocapitalize: "words", spellcheck: false, enterkeyhint: "go", maxLength: 60, placeholder: `Name ${/^[aeiou]/i.test(puzzle.category) ? "an" : "a"} ${singular(puzzle.category)}…`, "aria-label": "Your answer" });
    const form = h("form.entry", { onsubmit: e => { e.preventDefault(); submit(); } }, input, h("button.btn", { type: "submit", id: "go" }, "Go"));
    const leave = h("button.link.leave#leave", { type: "button", onclick: () => {
      if (leave.dataset.armed) { endCamp(stage); return; }
      leave.dataset.armed = "1"; leave.textContent = stage < stages.length - 1 ? `Tap again to head for ${STAGE_NAMES[stage + 1]}` : "Tap again to finish the expedition";
      setTimeout(() => { delete leave.dataset.armed; leave.textContent = leaveText(); }, 3000);
    } }, leaveText());
    add(c, h("div.timer#timer", { role: "timer", "aria-label": "Time left at this camp" }, h("span.tbar", h("i")), h("b", clockText(msLeft()))),
      signpost(`${multi() ? STAGE_NAMES[stage] + " · " : ""}Camp ${stage + 1} of ${stages.length}`),
      puzzle.category_rule ? h("p.rule.small", puzzle.category_rule) : null, holdsList(false), form, h("p.hint#hint", { role: "status" }),
      h("div.found#found", sp().map(chip)), h("div.row.center", leave));
    tick();
  }
  const leaveText = () => stage < stages.length - 1 ? `Stuck? Move on to ${STAGE_NAMES[stage + 1]} →` : "Stuck? Finish here →";
  const chip = p => { const n = h("span.chip", { title: `+${m(p.gain)}` }, p.name); n.style.setProperty("--tc", tierOf(p.gain).color); return n; };
  function shake(el) { if (!el || reduce) return; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }
  function submitTimed() {
    if (done || leaving || clock.running !== stage || phase !== "play") return;
    const input = $("#answer"), text = input.value.trim(); if (!text) return;
    const j = matcher.judge(text);
    if (j.status === "empty") return;
    if (j.status === "unknown") {
      if (mode === "daily") track("unknown", { len: text.length });
      shake(input); input.select();
      return hint(`“${text}” isn't in today's guide.`, "warn", h("button.link", { type: "button", onclick: () => suggest(text) }, "It should count"));
    }
    const e = j.entry, k = stage; input.value = ""; input.focus({ preventScroll: true });
    if (sp().some(p => p.answer_id === e.answer_id) || tried.has(k + ":" + e.answer_id)) { shake(input); return hint(`You've already tried ${e.canon || e.name}.`, "warn"); }
    tried.add(k + ":" + e.answer_id);
    chain = chain.then(() => pickTimed(e, k, j.status === "suggest"));
  }
  function practicePickTimed(name) {
    if (msLeft() <= 0) throw Object.assign(new Error("time_up"), { code: "time_up" });
    const r = practicePick(0, name), held2 = heldOf(stage) | r.mask;
    return { ...r, slot: picks.length + 1, stored: !!r.fresh, held: held2, stage_done: held2 === 63, done: held2 === 63 && stage === stages.length - 1 };
  }
  async function pickTimed(e, k, guessed) {
    if (k !== stage || done || leaving) return;
    let r;
    try { r = mode === "practice" ? practicePickTimed(e.name) : await api.pick(day, k + 1, e.name); }
    catch (err) {
      const code = String(err.code || err.message || "");
      if (/already_picked/.test(code)) return hint(`You've already tried ${e.name}.`, "warn");
      if (/time_up|wrong_stage|already_finished|not_started/.test(code)) return endCamp(k, true);
      tried.delete(k + ":" + e.answer_id); return hint(`Couldn't reach the mountain, so ${e.name} didn't count. Try it again.`, "warn");
    }
    if (k !== stage) return;
    if (!r.gain) { S.play("repeat"); if (mode === "daily") track("pick", { stage: k + 1, gain: 0 }); return hint(`${r.name}${guessed ? ` (for “${e.name}”)` : ""} doesn't fit an open hold.`, "warn"); }
    const before = altitude();
    picks.push({ slot: r.slot, st: k, answer_id: r.answer_id, name: r.name, mask: r.mask, gain: r.gain }); saveLocal();
    if (mode === "daily") track("pick", { stage: k + 1, gain: r.gain });
    const tier = tierOf(r.gain), after = altitude();
    for (let i = 0; i < 6; i++) if (r.fresh >> i & 1) { const li = document.querySelector(`.hold[data-i="${i}"]`); if (li) { li.style.setProperty("--tc", tier.color); li.classList.add("got", "flash"); li.querySelector(".mk").textContent = "✓"; } }
    const f = $("#found"); if (f) add(f, chip(picks[picks.length - 1]));
    hint(`${r.name}: ${R.bits(r.fresh) > 1 ? `${tier.rarity} ${tier.name}! ` : ""}+${m(r.gain)}`, "good");
    if (R.bits(r.fresh) > 1) tierSign(tier, r.gain);
    countUp(after); gauge(after);
    climbQ = climbQ.then(() => scene.climb(sceneAlt(before), sceneAlt(after), { holds: R.bits(r.fresh), speed: calmClimb ? 1 : 1.8 }).catch(() => {}));
    if (scene.fallback) S.play("strike");
    if (r.stage_done) {
      if (mode === "practice") await clockEnd(k); else if (r.clock) applyClock(r.clock);
      return finishCamp(k, !!r.done || k >= stages.length - 1, true);
    }
  }
  // A camp ends: the clock ran out, the player moved on, or all six holds are taken.
  async function endCamp(k, inChain) {
    if (leaving || done || k !== stage) return; leaving = true; stopTick(); lockInput();
    let ck = null; try { ck = await clockEnd(k); } catch { ck = null; }
    if (!ck) { leaving = false; return load(); }
    return finishCamp(k, !!ck.done || k >= stages.length - 1, inChain);
  }
  function lockInput() { const i = $("#answer"), g = $("#go"); if (i) { i.disabled = true; i.blur(); } if (g) g.disabled = true; }
  async function finishCamp(k, last, inChain) {
    leaving = true; stopTick(); lockInput();
    if (!inChain) await chain.catch(() => {});   // answers already sent (never wait on the answer that ended the camp)
    await climbQ;
    leaving = false;
    if (last) {
      done = true; if (mode === "daily" && clock.banks[stages.length - 1] != null) timeLeftFinal = clock.banks[stages.length - 1]; saveLocal();
      if (altitude() === maxAlt()) { if (scene.fallback) S.play("summit"); await scene.summit().catch(() => {}); }
      if (mode === "daily") track("finish", { holds: Math.round(altitude() / perHold()), picks: picks.length });
      phase = "result"; render(); showResult();
    } else { phase = "stage"; render(); }
  }
  function stageClearTimed() {
    document.querySelectorAll(".float-gain, .tier-pop").forEach(n => n.remove());
    const k = stage, got = R.bits(heldOf(k)), next = k + 1, bank = clock.banks[k] || 0, c = card(); c.textContent = ""; c.classList.remove("intro"); c.classList.add("results");
    add(c, h("p.eyebrow", `${STAGE_NAMES[k]} · camp ${k + 1} of ${stages.length}`),
      h("div.summit-head", h("h2", fmt(altitude()), h("small", "m"))),
      h("p.sub", got === 6 ? `All six holds at ${STAGE_NAMES[k]}: a clean sweep!` : `${got} of 6 holds at ${STAGE_NAMES[k]}.`),
      h("p.banked" + (bank ? "" : ".none"), bank ? `⏱ ${secs(bank)} s saved. They carry over to ${STAGE_NAMES[next]}.` : "⏱ The clock ran out here. Next camp starts with a fresh minute."),
      h("div.signpost", { style: "margin-top:12px" }, h("div.plaque", h("small", `Next · ${STAGE_NAMES[next]}`), h("h1", stages[next].puzzle.category))),
      stages[next].puzzle.category_rule ? h("p.rule", stages[next].puzzle.category_rule) : null,
      h("button.btn.wide#next-stage", { type: "button", onclick: () => { card().classList.remove("results"); setStage(next); beginCamp(); } }, `Start ${STAGE_NAMES[next]} · ${clockText(STAGE_MS + bank)}`));
    fitScene();
  }
  // Between stages: what this camp took, and the next climb.
  function stageClear() {
    document.querySelectorAll(".float-gain, .tier-pop").forEach(n => n.remove());
    const k = stage, got = R.bits(heldOf(k)), next = k + 1, c = card(); c.textContent = ""; c.classList.remove("intro"); c.classList.add("results");
    add(c, h("p.eyebrow", `${STAGE_NAMES[k]} reached · stage ${k + 1} of ${stages.length}`),
      h("div.summit-head", h("h2", fmt(altitude()), h("small", "m"))),
      h("p.sub", `${got} of 6 holds at ${STAGE_NAMES[k]}${got === 6 ? ", a clean sweep" : ""}. ${fmt(maxAlt() - altitude())} m still above you.`),
      h("div.signpost", { style: "margin-top:12px" }, h("div.plaque", h("small", `Next · ${STAGE_NAMES[next]}`), h("h1", stages[next].puzzle.category))),
      stages[next].puzzle.category_rule ? h("p.rule", stages[next].puzzle.category_rule) : null,
      h("button.btn.wide#next-stage", { type: "button", onclick: () => { card().classList.remove("results"); setStage(next); startPlay(); } }, `Climb on to ${STAGE_NAMES[next]}`));
    fitScene();
  }
  // The tier sign over the mountain, and the altitude readout counting up as each hold is set.
  function tierSign(t, gain) {
    document.querySelectorAll(".tier-pop").forEach(n => n.remove());
    const n = h("div.tier-pop", { role: "status" }, h("div", h("small", t.rarity === "Slip" ? "No new hold" : t.rarity), h("b", t.name)), h("span.gain", `+${m(gain)}`));
    n.style.setProperty("--tc", t.color); add(document.body, n); setTimeout(() => n.remove(), 2700);
  }
  function countUp(to) {
    const el = $("#alt-read"); if (!el) return; const from = +el.textContent.replace(/\D/g, "") || 0; if (to <= from) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), d = reduce ? 0 : 700;
    const step = now => { const k = d ? Math.min(1, (now - t0) / d) : 1; el.textContent = fmt(Math.round((from + (to - from) * k) / 10) * 10); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  function floatGain(gain) {
    const n = h("div.float-gain", gain ? `+${m(gain)}` : "+0 m"); n.style.left = "50%"; n.style.top = "38%"; if (!gain) n.style.color = "var(--muted)";
    add(document.body, n); setTimeout(() => n.remove(), 1500);
  }
  // Practice: scored in the browser from the past day's masks.
  function practicePick(slot, name) {
    const masks = practiceData.stages && practiceData.stages[stage] ? practiceData.stages[stage].masks : practiceData.masks;
    const x = masks[name] || masks[Match.norm(name)];
    const fresh = x[2] & ~held();
    return { slot, answer_id: x[0], name: x[1], mask: x[2], fresh, gain: R.bits(fresh) * perHold() };
  }

  // ---------- Results ----------
  function renderResultShell(c) { c.classList.remove("intro"); c.classList.add("results"); add(c, h("p", "…")); }
  async function showResult() {
    document.querySelectorAll(".float-gain, .tier-pop").forEach(n => n.remove());
    const c = card(); c.textContent = ""; c.classList.add("results");
    const alt = altitude(), max = maxAlt(), holds = Math.round(alt / perHold()), summit = alt === max, allHolds = 6 * stages.length;
    add(c, h("p.eyebrow", mode === "practice" ? `${adminRun ? "Admin run" : "Practice"} · expedition #${day}` : `Ascent #${String(day).padStart(3, "0")} · ${multi() ? `${stages.length}-stage expedition` : puzzle.category}`),
      h("div.summit-head", h("h2", fmt(alt), h("small", "m")), summit ? h("span.flag", picks.length < 3 * stages.length ? "Summit · alpine style" : "Summit") : null),
      timed ? h("p.sub", `${summit ? `All ${allHolds} holds` : `${holds} of ${allHolds} holds`}${finalLeft() ? ` · ${secs(finalLeft())} s to spare` : ""}${summit ? "" : ` · ${fmt(max - alt)} m short of the summit`}`) :
      h("p.sub", summit ? `All ${allHolds} holds with ${picks.length} pick${picks.length === 1 ? "" : "s"}.` : `${holds} of ${allHolds} holds · ${picks.length} picks used · ${fmt(max - alt)} m short of the summit`));
    // Each stage: its route (what each pick secured and repeated), what was missed, and what was within reach.
    const boxes = stages.map((st, k) => {
      const legs = h("div.legs"); let before = 0;
      sp(k).forEach((p, j) => {
        const ul = h("ul"); st.puzzle.conditions.forEach((cond, i) => { if (p.mask >> i & 1) add(ul, h(`li${before >> i & 1 ? ".again" : ""}`, { title: before >> i & 1 ? "already secured" : "" }, cond.text)); });
        const t = tierOf(p.gain), leg = h("div.leg", h("span.pn", `P${j + 1}`), h("span.t", p.name), h("span.alt", `+${m(p.gain)}`, h("em", t.rarity === "Slip" ? "Slip" : `${t.rarity} · ${t.name}`)),
          ul.childNodes.length ? ul : h("ul", h("li.again", "Met none of the conditions")));
        leg.style.setProperty("--tc", t.color); if (!p.gain) leg.classList.add("slip"); add(legs, leg);
        before |= p.mask;
      });
      const missed = st.puzzle.conditions.filter((_, i) => !(heldOf(k) >> i & 1));
      const near = h("div"), sols = h("div");
      add(c, h("h3", multi() ? `${STAGE_NAMES[k]} · ${st.puzzle.category} · ${R.bits(heldOf(k))}/6` : "Your route"), legs,
        missed.length ? h("div", h("h3", "Missed"), h("ul.missed-list", missed.map(x => h("li", x.text)))) : null, near, sols);
      return { near, sols };
    });
    const dist = h("div"), friends = h("div"), share = h("div");
    add(c, dist, friends, share, h("div.row", { style: "margin-top:14px" }, canReplay() ? h("button.btn.ghost" + (isAdmin ? ".admin-btn" : ""), { type: "button", onclick: openReplay }, isAdmin ? "Replay any day" : "Practice climbs") : null, h("a.btn.ghost", { href: CLASSIC_URL }, "Deeple Classic")),
      mode === "daily" ? h("p.fine", nextIn()) : null);
    // Community (real finished expeditions only).
    let st = null;
    if (mode === "daily") { try { st = await api.stats(day, alt); } catch { st = null; } }
    renderDist(dist, st, holds);
    renderShare(share, st);
    // The reveal per stage: solutions and what was within reach.
    try {
      const rv = mode === "practice" ? null : await api.reveal(day);
      boxes.forEach((bx, k) => {
        const src = mode === "practice" ? (practiceData.stages ? practiceData.stages[k] : practiceData) : rv && rv.stages && rv.stages[k] ? rv.stages[k] : rv;
        const answers = mode === "practice" ? stageAnswers(k) : (src && src.answers) || [];
        renderReveal(bx.near, bx.sols, { solutions: src && src.solutions, answers, combos: !multi() && rv ? rv.combos : [], popular: !multi() && rv ? rv.popular : [] }, k);
      });
    } catch { add(boxes[0].sols, h("p.fine", "Solutions appear here once you've finished.")); }
    if (mode === "daily" && !OFFLINE && A && A.signedIn) renderFriends(friends);
  }
  const finalLeft = () => { const b = clock.banks[stages.length - 1]; return b != null ? b : timeLeftFinal || 0; };
  function nextIn() { const now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now; const hh = Math.floor(t / 36e5), mm = Math.floor(t % 36e5 / 6e4); return `The next expedition opens in ${hh} h ${mm} min.`; }
  function renderDist(box, st, mine) {
    // Nothing until a day has enough real finished expeditions to say something; then the section appears.
    if (!st || !st.n || st.n < MIN_STATS) return;
    add(box, h("h3", "Today's climbers"));
    const below = st.below_pct || 0, tied = st.tied_pct || 0, max = Math.max(...st.hist, 1);
    const per = st.per_hold || perHold(), top = st.hist.length - 1;
    add(box, h("div.standing", h("b", `${Math.round(below)}%`), h("span", mine === 0 ? `of today's climbers also stayed at base camp.` : `You reached ${m(mine * per)} and outperformed ${Math.round(below)}% of today's players${tied > 0 ? ` (${Math.round(tied)}% reached the same height)` : ""}.`)));
    // One rung per altitude, summit at the top (drawn bottom-up, so the DOM runs 0 m to 6,000 m).
    const bars = h("div.dist", { role: "img", "aria-label": `Results of ${fmt(st.n)} expeditions: ` + st.hist.map((n, i) => `${i * per} m: ${n}`).join(", ") });
    st.hist.forEach((n, i) => { const b = h(`div.bar${i === mine ? ".me" : ""}`, { title: `${fmt(i * per)} m: ${fmt(n)} player${n === 1 ? "" : "s"}` }, h("span.lab", i === top ? "Summit" : i === 0 ? "Base" : fmt(i * per)), h("i"), h("span.pct", `${Math.round(100 * n / st.n)}%`)); b.querySelector("i").style.setProperty("--w", `${100 * n / max}%`); add(bars, b); });
    add(box, bars, h("table.register", h("tbody",
      h("tr", h("td", "Climbers who finished today"), h("td", fmt(st.n))), h("tr", h("td", "Average altitude"), h("td", m(st.mean || 0))),
      h("tr", h("td", "Median altitude"), h("td", m(st.median || 0))), h("tr", h("td", "Reached the summit"), h("td", `${st.summit_pct || 0}%`)))),
      h("p.fine", "Outperformed: the share of today's finished expeditions that ended lower than yours. Equal altitudes are ties."));
  }
  function stageAnswers(k) { const masks = practiceData.stages && practiceData.stages[k] ? practiceData.stages[k].masks : practiceData.masks; return stages[k].puzzle.names.filter(x => x.name === x.canon).map(x => [x.answer_id, x.name, (masks[x.name] || [0, 0, 0])[2]]); }
  // The near miss: one changed pick that would have climbed highest (most familiar answer first), and verified solutions.
  function renderReveal(nearBox, solBox, rv, sk = 0) {
    const answers = (rv && rv.answers) || [], mine = sp(sk), base = (sk === 0 ? 0 : 0);
    if (timed && answers.length && R.bits(heldOf(sk)) < 6) {
      const fam = new Set(((rv.solutions && (rv.solutions.familiar || rv.solutions.perfect && rv.solutions.perfect[0])) || []));
      const conds = stages[sk].puzzle.conditions, ul = h("ul.examples");
      conds.forEach((cond, i) => { if (heldOf(sk) >> i & 1) return;
        const fits = answers.filter(a => a[2] >> i & 1).sort((a, b) => (fam.has(b[1]) - fam.has(a[1])) || a[0] - b[0]).slice(0, 3).map(a => a[1]);
        if (fits.length) add(ul, h("li", h("span", shortCond(cond.text)), h("b", fits.join(", ")))); });
      if (ul.childNodes.length) add(nearBox, h("h3", "You could have said"), ul);
    }
    if (!timed && answers.length && R.bits(heldOf(sk)) < 6) {
      let best = null;
      mine.forEach((p, k) => {
        const others = mine.filter((_, j) => j !== k).reduce((t, q) => t | q.mask, 0);
        for (const [id, name, mask] of answers) {
          if (mine.some(q => q.answer_id === id)) continue;
          const got = R.bits(others | mask);
          if (!best || got > best.got) best = { k, name, got };
        }
      });
      if (best && best.got > R.bits(heldOf(sk))) add(nearBox, h("h3", "So close"), h("p.callout", `Replacing ${mine[best.k].name} with `, h("b", best.name), ` would have ${best.got === 6 ? (multi() ? `secured all six holds at ${STAGE_NAMES[sk]}` : "reached the summit") : multi() ? `secured ${best.got} of 6 holds` : `reached ${m(best.got * 1000)}`}.`));
    }
    const s = rv && rv.solutions;
    if (s && s.perfect && s.perfect.length) {
      add(solBox, h("h3", timed ? `Fastest routes up ${STAGE_NAMES[sk]} (three answers)` : multi() ? `Routes to the top of ${STAGE_NAMES[sk]}` : "Routes to the summit"));
      const fam = s.familiar || s.perfect[0];
      add(solBox, h("div.sol", h("b", fam.join(" + ")), s.familiar ? h("span", { style: "color:var(--muted)" }, " · familiar answers") : null));
      s.perfect.filter(x => x.join() !== fam.join()).slice(0, 2).forEach(x => add(solBox, h("div.sol", x.join(" + "))));
      if (!timed && s.minPicks === 2) add(solBox, h("p.fine", "All six holds can even be secured with just two picks."));
      if (s.count && !timed) add(solBox, h("p.fine", `${fmt(s.count)} different perfect combinations exist.`));
    }
    if (rv && rv.combos && rv.combos.length) { add(solBox, h("h3", "Players' summit routes")); rv.combos.slice(0, 3).forEach(x => add(solBox, h("div.sol", x.names.join(" + "), h("span", { style: "color:var(--muted)" }, ` · ${fmt(x.n)} player${x.n === 1 ? "" : "s"}`)))); }
    if (rv && rv.popular && rv.popular.length) add(solBox, h("h3", "Most popular picks"), h("div.sol", rv.popular.slice(0, 6).map(x => `${x.name} (${fmt(x.n)})`).join(" · ")));
  }
  async function renderFriends(box) {
    try {
      const list = await A.rpc("ascent_friends", { p_day: day });
      if (!list.length) return;
      add(box, h("h3", "Friends today"), h("div.friends", list.map(f => h("div.friend", h("span", h("b", f.username), h("span", { style: "color:var(--muted)" }, ` · ${f.names.join(", ")}`)), h("b", f.summit ? "Summit" : m(f.altitude))))));
    } catch { /* no friends or not finished */ }
  }

  // ---------- Sharing (spoiler-free) ----------
  function shareText(st) {
    if (timed) {
      const lines = [`ASCENT #${String(day).padStart(3, "0")} ⏱`, `${fmt(altitude())} / ${fmt(maxAlt())} m${altitude() === maxAlt() ? " ⛰ summit" : ""}${finalLeft() ? ` · ${secs(finalLeft())} s to spare` : ""}`];
      stages.forEach((_, k) => { const g = R.bits(heldOf(k)); lines.push(`${"🟦".repeat(g)}${"⬜".repeat(6 - g)} ${STAGE_NAMES[k]}`); });
      if (st && st.n >= MIN_STATS) lines.push(`Top ${Math.max(1, Math.round(100 - (st.below_pct || 0)))}% of players`);
      lines.push("deeplegame.com/ascent"); return lines.join("\n");
    }
    const lines = [`ASCENT #${String(day).padStart(3, "0")}`, `${fmt(altitude())} / ${fmt(maxAlt())} m${altitude() === maxAlt() ? " ⛰ summit" : ""}`];
    if (multi()) stages.forEach((_, k) => lines.push(`${STAGE_NAMES[k]}: ${sp(k).map(p => `+${fmt(p.gain)}`).join(" · ")}  (${R.bits(heldOf(k))}/6)`));
    else picks.forEach((p, k) => lines.push(`Pick ${k + 1}: +${fmt(p.gain)} m · ${tierOf(p.gain).name}`));
    if (st && st.n >= MIN_STATS) lines.push(`Top ${Math.max(1, Math.round(100 - (st.below_pct || 0)))}% of players`);
    lines.push("deeplegame.com/ascent");
    return lines.join("\n");
  }
  function renderShare(box, st) {
    if (mode !== "daily") return;
    const status = h("span.fine", { role: "status" });
    add(box, h("h3", "Share"), h("div.row",
      h("button.btn", { type: "button", onclick: async () => { const t = shareText(st); try { if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text: t }); else { await navigator.clipboard.writeText(t); status.textContent = "Copied"; } track("share", { how: "text" }); } catch { status.textContent = t; } } }, "Copy result"),
      h("button.btn.ghost", { type: "button", onclick: () => saveCard(st, status) }, "Save image"), status));
  }
  async function saveCard(st, status) {
    const W = 1200, H = 630, cv = document.createElement("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "#14284a"); sky.addColorStop(1, "#5d7fae"); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    if (window.AscentScene && window.AscentScene.drawCard) { try { window.AscentScene.drawCard(g, W, H, { altitude: sceneAlt(altitude()), gains: picks.map(p => p.gain * 1000 / perHold()), summit: altitude() === maxAlt() }); } catch (e) { console.error(e); } }
    g.fillStyle = "rgba(8,16,30,.55)"; g.fillRect(0, 0, 520, H);
    g.fillStyle = "#f4f8ff"; g.font = "600 34px 'Pixelify Sans', Inter, sans-serif"; g.fillText("Deeple", 56, 84);
    g.fillStyle = "#8fd3ff"; g.font = "800 22px Inter, sans-serif"; g.fillText(`ASCENT #${String(day).padStart(3, "0")}`, 56, 128);
    g.fillStyle = "#f4f8ff"; g.font = "900 76px Inter, sans-serif"; g.fillText(altitude() === maxAlt() ? "Summit" : m(altitude()), 56, 230);
    g.fillStyle = "#a8bad6"; g.font = "600 26px Inter, sans-serif"; g.fillText(`${fmt(altitude())} / ${fmt(maxAlt())} m`, 56, 272);
    if (multi()) stages.forEach((_, k) => { g.fillStyle = "#cfefff"; g.font = "800 28px Inter, sans-serif"; g.fillText(`${STAGE_NAMES[k]}: ${R.bits(heldOf(k))}/6 holds`, 56, 340 + k * 44); });
    else picks.forEach((p, k) => { const t = tierOf(p.gain); g.fillStyle = t.color; g.font = "800 28px Inter, sans-serif"; g.fillText(`Pick ${k + 1}: +${fmt(p.gain)} m · ${t.name}`, 56, 340 + k * 44); });
    if (st && st.n >= MIN_STATS) { g.fillStyle = "#7fe0b5"; g.font = "800 28px Inter, sans-serif"; g.fillText(`Top ${Math.max(1, Math.round(100 - (st.below_pct || 0)))}% of players`, 56, 500); }
    g.fillStyle = "#a8bad6"; g.font = "600 22px Inter, sans-serif"; g.fillText("deeplegame.com/ascent", 56, 580);
    try {
      const blob = await new Promise(r => cv.toBlob(r, "image/png")), name = `ascent-${day}.png`, file = new File([blob], name, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia("(pointer: coarse)").matches) await navigator.share({ files: [file] });
      else { const a = h("a", { href: URL.createObjectURL(blob), download: name }); add(document.body, a); a.click(); a.remove(); status.textContent = "Saved"; }
      track("share", { how: "image" });
    } catch { status.textContent = "Couldn't save the image here."; }
  }

  // ---------- Practice (past days, never future ones) ----------
  // Admins replay from the full list of expeditions in the menu; the offline copy keeps its practice list.
  async function openReplay() {
    if (!isAdmin) return openPractice();
    await openMenu(); const box = $("#admin-box");
    for (let i = 0; i < 40 && box && !box.querySelector(".admin-day"); i++) await new Promise(r => setTimeout(r, 100));
    if (box) box.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  async function openPractice() {
    const dlg = $("#menu-dlg"); dlg.textContent = "";
    add(dlg, h("h2", "Practice climbs"), h("p.rule", "Past expeditions, as many times as you like. They never count towards rankings or streaks, and future expeditions are never shown."));
    const list = h("div.legs"); add(dlg, list, h("div.row", { style: "margin-top:12px" }, h("button.btn.ghost", { type: "button", onclick: () => dlg.close() }, "Close")));
    dlg.showModal();
    let days = [];
    try { days = OFFLINE ? (window.ASCENT_PRACTICE_DAYS || []).map(d => ({ day: d.day, category: d.category })) : await api.practiceDays(); } catch { days = []; }
    if (!days.length) add(list, h("p.fine", "No past expeditions yet: the first practice climbs appear the day after Ascent opens."));
    for (const d of days) add(list, h("button.leg", { type: "button", style: "text-align:left;color:inherit", onclick: () => { dlg.close(); startPractice(d.day); } }, h("div.t", h("b", `#${d.day} · ${d.category}`), h("span", "Climb"))));
  }
  async function startPractice(n, asAdmin) {
    if (!canReplay()) return;
    try {
      const d = asAdmin ? await A.rpc("admin_ascent_day", { p_day: n }) : await api.practice(n); if (!d) throw new Error("none");
      adminRun = !!asAdmin; mode = "practice"; day = n; practiceData = d; picks = []; done = false;
      resetTimed(); timed = !!d.timed; STAGE_MS = d.stage_ms || 60000;
      stages = (d.stages && d.stages.length ? d.stages : [{ puzzle: d.puzzle }]).map(x => { const pz = unpack(x.puzzle); return { puzzle: pz, matcher: Match.create(pz.names) }; }); setStage(0);
      if (scene.setRoute) scene.setRoute([]); scene.setAltitude(0, { instant: true, summit: false }); gauge(0); track("practice", { day: n });
      phase = "intro"; render();
    } catch { toast("That practice climb isn't available."); }
  }

  // ---------- Tutorial (about 30 seconds, interactive) ----------
  const TUT = { cat: "Animals", conds: ["Starts with S", "Contains the letter Z", "Lives in water", "Can fly", "7 or more letters", "Ends with R"],
    steps: [{ name: "Swordfish", mask: 0b010101, text: "Swordfish meets three at once: S, water, and 7+ letters. Three holds in one swing is an Epic Ridge Run: +3,000 m." },
      { name: "Zebra", mask: 0b000010, text: "Zebra adds the Z. One new hold is a Foothold: +1,000 m." },
      { name: "Kingfisher", mask: 0b110000 | 0b001000, text: "Kingfisher flies and ends with R. It's 7+ letters too, but that hold is already yours: no extra metres. Two new holds is a Rare Anchor: +2,000 m, and the summit!" }] };
  function openTutorial() {
    const dlg = $("#tutorial"); let k = -1;
    const draw = () => {
      dlg.textContent = "";
      const heldNow = TUT.steps.slice(0, k + 1).reduce((t, s) => t | s.mask, 0);
      add(dlg, h("h2#tut-title", k < 0 ? "How to play Ascent" : k < 3 ? `${timed ? "Answer" : "Pick"} ${k + 1}: ${TUT.steps[k].name}` : "That's it"),
        k < 0 && timed ? h("p.rule", "Each day you climb three camps: Base Camp, High Camp and the Summit. Every camp gives you a category, six holds (simple conditions) and one minute. Type answers that fit any hold, as many as you like. Each hold counts once; every new hold is +500 m. Seconds you save carry over to the next camp.") :
        k < 0 ? h("p.rule", "Each expedition has up to three stages: Base Camp, High Camp and the Summit, each harder than the last. Every stage gives you a category and six conditions (holds), and three ice picks: three answers. An answer can meet several holds at once; each hold counts once. Every new hold is +1,000 m. All six is the summit.") : null,
        h("p.eyebrow", `Example · ${TUT.cat}`),
        h("ul.tut-holds", TUT.conds.map((c, i) => h(`li${heldNow >> i & 1 ? ".on" : ""}`, { "aria-label": `${c}: ${heldNow >> i & 1 ? "secured" : "open"}` }, h("i"), c))),
        h("p", { style: "min-height:3em" }, k < 0 ? "Watch a perfect climb:" : k < 3 ? (timed ? TUT.steps[k].text.replace(/ in one swing/g, " with one answer").replace(/\+3,000 m/, "triple metres").replace(/\+1,000 m/, "+500 m").replace(/\+2,000 m, and the summit!/, "and the camp is done!") : TUT.steps[k].text) : timed ? "Wrong guesses and answers that fit nothing new cost nothing but a second. Stuck on a hold? Move on: the seconds you keep carry up the mountain." : "Typing only checks the name. A pick is committed when you swing, and you see what it meets only then. Typos and unknown answers never use a pick; an answer that meets nothing new does."),
        h("div.row", k < 3 ? h("button.btn", { type: "button", onclick: () => { k++; if (k < 3) S.play && S.play(TUT.steps[k].mask ? "strike" : "repeat"); draw(); } }, k < 0 ? "Show me" : "Next pick") : h("button.btn", { type: "button", onclick: () => { dlg.close(); store.set("tutorial-seen", true); track("tutorial", {}); } }, "Start climbing"),
          k < 3 ? h("button.link", { type: "button", onclick: () => { dlg.close(); store.set("tutorial-seen", true); } }, "Skip") : null),
        h("div.steps", [0, 1, 2, 3, 4].map(i => h(`span${i === k + 1 ? ".on" : ""}`))));
    };
    draw(); if (!dlg.open) dlg.showModal();
  }

  // ---------- Menu: stats, rankings, account ----------
  function history() {
    const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); const mm = k && k.match(/^deeple:ascent:day:(\d+)$/); if (mm) { const v = store.get("day:" + mm[1], null); if (v && v.done) { const holds = R.bits(v.picks.reduce((t, p) => t | p.mask, 0)); out.push({ day: +mm[1], alt: v.alt != null ? v.alt : holds * 1000, max: v.max || 6000, picks: v.picks.length, category: v.category }); } } }
    return out.sort((a, b) => b.day - a.day);
  }
  function statsOf(list) {
    const top = x => x.alt >= x.max, n = list.length, summits = list.filter(top).length, avg = n ? Math.round(list.reduce((t, x) => t + x.alt, 0) / n) : 0, best = Math.max(0, ...list.map(x => x.alt));
    let streak = 0; const days = new Set(list.map(x => x.day)); for (let d = days.has(TODAY) ? TODAY : TODAY - 1; days.has(d); d--) streak++;
    const ach = [];
    if (summits) ach.push(["First summit", "Reached the top of an expedition"]);
    if (list.some(x => top(x) && x.picks < 3 * Math.round(x.max / 6000 * (x.max > 6000 ? 2 : 1)))) ach.push(["Alpine style", "A summit with picks to spare"]);
    if (streak >= 7 || bestStreak(days) >= 7) ach.push(["A week on the mountain", "Seven days in a row"]);
    if (summits >= 10) ach.push(["Ten summits", "Ten expeditions to the top"]);
    return { n, summits, avg, best, streak, perfectRate: n ? Math.round(100 * summits / n) : 0, ach };
  }
  const bestStreak = days => { let best = 0; for (const d of days) if (!days.has(d - 1)) { let k = 0; while (days.has(d + k)) k++; best = Math.max(best, k); } return best; };
  async function openMenu() {
    const dlg = $("#menu-dlg"); dlg.textContent = "";
    let list = history();
    if (!OFFLINE && A && A.signedIn) {
      try { const rows = await A.rpc("ascent_history", {}); const have = new Set(list.map(x => x.day)); for (const x of rows) if (!have.has(x.day)) list.push({ day: x.day, alt: x.altitude != null ? x.altitude : x.holds * 1000, max: x.max || 6000, picks: x.picks, category: x.category }); } catch { /* local only */ }
    }
    const s = statsOf(list);
    add(dlg, h("h2", "Your expeditions"),
      h("div.figs", h("div.fig", h("b", fmt(s.n)), "Expeditions"), h("div.fig", h("b", fmt(s.summits)), "Summits"), h("div.fig", h("b", m(s.avg)), "Average"), h("div.fig", h("b", m(s.best)), "Highest"),
        h("div.fig", h("b", `${s.streak}`), "Day streak"), h("div.fig", h("b", `${s.perfectRate}%`), "Perfect rate")),
      s.ach.length ? h("div", h("h3", { style: "font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:14px 0 6px" }, "Achievements"), h("div.legs", s.ach.map(([t, d]) => h("div.leg", h("div.t", h("b", t)), h("p.fine", { style: "margin:2px 0 0" }, d))))) : null,
      h("div.legs", { style: "margin-top:12px" }, list.slice(0, 7).map(x => h("div.leg", h("div.t", h("b", `#${x.day}${x.category ? " · " + x.category : ""}`), h("span", x.alt >= x.max ? "Summit" : m(x.alt)))))),
      h("div", { id: "rank-box" }), isAdmin ? h("div", { id: "admin-box" }) : null,
      h("div.row", { style: "margin-top:14px" },
        OFFLINE ? null : A && A.signedIn ? h("span.fine", `Signed in as ${A.profile.username}`) : h("button.btn.ghost", { type: "button", onclick: () => { dlg.close(); window.DeepleAccount && DeepleAccount.open(); } }, "Sign in to keep your stats"),
        h("button.btn.ghost", { type: "button", onclick: () => dlg.close() }, "Close")),
      h("label.row", { style: "margin-top:14px;gap:10px;font-size:14px" },
        h("input", { type: "checkbox", checked: calmClimb, onchange: e => { try { localStorage.setItem("deeple:ascent:reduce-motion", e.target.checked ? "1" : "0"); } catch { /* fine */ } location.reload(); } }),
        "Reduce motion (fade between heights instead of climbing)"),
      h("p.fine", "Ascent's statistics and rankings are separate from Deeple Classic's."));
    dlg.showModal();
    if (isAdmin) adminList($("#admin-box"), dlg);
    if (!OFFLINE) { try { const rk = await rpc("ascent_ranking", { p_day: TODAY, p_scope: "global" }); if (rk && rk.length) add($("#rank-box"), h("h3", { style: "font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:14px 0 6px" }, "Today's ranking"), h("div.legs", rk.slice(0, 10).map(x => h("div.leg", h("div.t", h("b", `${x.place}. ${x.username}`), h("span", m(x.altitude))))))); } catch { /* none yet */ } }
  }
  // Admins: every scheduled expedition, past, today and upcoming, playable as an unranked run.
  async function adminList(box, dlg) {
    if (!box) return;
    let days = []; try { days = await A.rpc("admin_ascent_days", {}); } catch { days = []; }
    add(box, h("h3.admin-h", "Admin · every expedition"), h("p.fine", { style: "margin:0 0 8px" }, "Play any day as an admin run. Unranked: nothing is saved, and rankings, statistics and streaks don't change."),
      h("div.admin-days", days.map(d => h("button.admin-day", { type: "button", onclick: () => { dlg.close(); startPractice(d.day, true); } },
        h("b", `#${d.day}`), h("span", d.category), h(`em.st-${d.state}`, d.state === "today" ? "Today" : d.state === "past" ? "Past" : "Upcoming")))));
  }
  function toast(t) { const n = $("#toast"); n.textContent = t; n.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { n.hidden = true; }, 2600); }

  // ---------- Sound toggle ----------
  const SPK = on => on ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function paintMute() { const b = $("#mute"), on = !S.muted; b.innerHTML = SPK(on); b.setAttribute("aria-pressed", String(!on)); b.setAttribute("aria-label", on ? "Sound on: turn off" : "Sound off: turn on"); }

  // ---------- Leaving mid-expedition (analytics only) ----------
  addEventListener("pagehide", () => { if (mode === "daily" && phase === "play" && !done && picks.length) track("abandon", { picks: picks.length }); });

  // ---------- Start ----------
  async function boot() {
    makeScene();
    $("#help").onclick = openTutorial; $("#menu").onclick = openMenu;
    $("#mute").onclick = () => { S.unlock(); S.setMuted(!S.muted); paintMute(); }; paintMute();
    document.addEventListener("pointerdown", () => S.unlock(), { once: true });
    if (A && !OFFLINE) {
      window.DEEPLE_BACKEND = BACKEND;
      await A.init(BACKEND).catch(() => {}); if (A.signedIn) rpc("ascent_claim", { p_player: playerId }).catch(() => {});
      if (window.DeepleAccount) {
        DeepleAccount.button($("#acct")); DeepleAccount.ready();
        const checkAdmin = async () => { isAdmin = false; if (A.state === "in" || A.state === "new") { try { isAdmin = !!(await A.rpc("studio_whoami", {})).admin; } catch { isAdmin = false; } } };
        await checkAdmin();
        // Signing in during a visit: learn whether this is an admin first, move this device's expedition to the account,
        // then show the account's day (so admin buttons appear without a reload).
        let was = A.signedIn;
        DeepleAccount.onChange(async () => {
          const before = isAdmin; await checkAdmin();
          if (A.signedIn !== was) { was = A.signedIn; if (A.signedIn) await rpc("ascent_claim", { p_player: playerId }).catch(() => {}); if (phase !== "play" || !busy) load(); }
          else if (isAdmin !== before && !(phase === "play" && busy)) render();
        });
      }
    } else { const b = $("#acct"); if (b) b.hidden = true; }
    track("open", {});
    if (PARAMS.get("practice") && canReplay()) return startPractice(+PARAMS.get("practice"));
    await load();
    if (location.hash === "#stats") { history.replaceState(null, "", location.pathname + location.search); openMenu(); }
  }
  window.Ascent = { get scene() { return scene; }, get state() { return { mode, day, phase, picks: picks.slice(), done, altitude: altitude(), held: held(), puzzle }; }, today: TODAY, playerId, shareText: () => shareText(null) };
  boot();
})();
