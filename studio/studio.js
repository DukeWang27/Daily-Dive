// Deeple Studio: the private editor for Ascent and Deeple Classic.
// Who may use it is decided by the server: every studio_* function begins with private.require_admin(), so a visitor
// who opens this page without being an admin sees only a sign-in box and a refusal. No privileged key is in this file.
// Ascent puzzles are checked here with the same code the game and the tests use (ascent/rules.js, ascent/solver.js),
// saved as new versions (never overwritten), and scheduled only for days that haven't begun anywhere.
(function () {
  "use strict";
  const R = window.AscentRules, Solver = window.AscentSolver, Match = window.AscentMatch, A = window.Account;
  const $ = s => document.querySelector(s);
  const h = (spec, attrs, ...kids) => {
    const [base, id] = spec.split("#"), [tag, ...cls] = base.split("."), n = document.createElement(tag || "div"); if (cls.length) n.className = cls.join(" "); if (id) n.id = id;
    if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith("on")) n[k] = v; else if (k === "text") n.textContent = v; else if (k in n && k !== "list" && k !== "type") n[k] = v; else n.setAttribute(k, v === true ? "" : v); }
    for (const k of kids.flat(9)) if (k != null && k !== false && k !== "") add(n, k);
    return n;
  };
  // Optional pieces (null, false, undefined) are skipped, so the page never shows the word "null".
  const real = kids => kids.flat(9).filter(k => k != null && k !== false && k !== "");
  const add = (el, ...kids) => el.append(...real(kids)), put = (el, ...kids) => el.replaceChildren(...real(kids));
  const PARAMS = new URLSearchParams(location.search);
  const BACKEND = { url: PARAMS.get("api") || "https://lrubyctrjrkzbbshlois.supabase.co", anonKey: PARAMS.get("key") || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxydWJ5Y3RyanJremJic2hsb2lzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1NDAzODMsImV4cCI6MjExMTExNjM4M30.fHMwQT9ioTTmlrrC9PZku2brxuqffvGQ8kv7JohTinY", providers: [] };
  const main = () => $("#main");
  const rpc = (fn, args) => A.rpc(fn, args || {});
  const SAY = { not_admin: "This account isn't a Studio admin.", day_already_begun: "That day has already begun somewhere in the world, so it can't be changed. (Competitive scoring never changes after play starts.)",
    needs_six_conditions: "A puzzle needs exactly six conditions.", needs_answers: "Add at least one answer.", bad_id: "Puzzle ids are lower-case letters, digits and dashes (up to 40).",
    no_such_puzzle: "That puzzle version doesn't exist.", needs_five_questions: "A Classic day needs exactly five questions.", not_found: "Not found." };
  const why = e => SAY[e && e.code] || SAY[(String(e && e.message).match(/[a-z_]+/) || [""])[0]] || (e && e.message) || "Something went wrong.";
  const status = (el, text, kind) => { el.textContent = text; el.className = "status " + (kind || ""); };
  const confirmAction = text => window.confirm(text);
  const ascentDayOf = date => { const L = (state.launch || "2026-12-01").split("-").map(Number); return Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(L[0], L[1] - 1, L[2])) / 864e5) + 1; };
  const dateOfDay = n => { const L = (state.launch || "2026-12-01").split("-").map(Number); const d = new Date(Date.UTC(L[0], L[1] - 1, L[2] + n - 1)); return d.toISOString().slice(0, 10); };

  const state = { tab: "puzzles", list: [], schedule: null, launch: null, puzzle: null, version: null, versions: [], dirty: false };

  // ---------- Sign-in and admin check ----------
  async function boot() {
    await A.init(BACKEND);
    A.onChange(() => paintWho());
    paintWho();
    if (A.state === "in" || A.state === "new") return gate();
    signInForm();
  }
  function paintWho() { $("#who").textContent = ""; if (A.state === "in" || A.state === "new") add($("#who"), `${A.profile ? A.profile.username : A.email} · `, h("button.b", { type: "button", onclick: async () => { await A.signOut(); location.reload(); } }, "Sign out")); }
  function signInForm() {
    $("#tabs").hidden = true;
    const email = h("input#email", { type: "email", autocomplete: "username" }), pw = h("input#password", { type: "password", autocomplete: "current-password" }), st = h("p.status");
    put(main(), h("form.panel.signin", { onsubmit: async e => { e.preventDefault(); status(st, "Signing in…"); try { await A.signIn(email.value.trim(), pw.value); await gate(); } catch (err) { status(st, why(err), "bad"); } } },
      h("h1", "Deeple Studio"), h("p.muted", "Sign in with your Deeple account. Only accounts made admins on the server can use Studio."),
      h("label", { for: "email" }, "Email"), email, h("label", { for: "password" }, "Password"), pw, h("div.row", { style: "margin-top:12px" }, h("button.b.primary", { type: "submit" }, "Sign in")), st));
  }
  async function gate() {
    let who = null; try { who = await rpc("studio_whoami"); } catch (e) { who = null; }
    if (!who || !who.admin) {
      $("#tabs").hidden = true;
      put(main(), h("div.panel.signin", h("h1", "Not a Studio admin"), h("p", "This account is signed in but isn't an admin, so Studio shows nothing. The server refuses every Studio action for it."),
        h("p.muted", "The site owner makes an account an admin once, in the Supabase SQL editor:"), h("pre.code", "insert into private.admins (user_id)\nselect id from auth.users where email = 'owner@example.com';"),
        h("button.b", { type: "button", onclick: () => location.reload() }, "Check again")));
      return;
    }
    $("#tabs").hidden = false;
    for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => go(b.dataset.tab);
    go(location.hash.replace("#", "") || "puzzles");
  }
  function go(tab) {
    if (state.dirty && tab !== state.tab && !confirmAction("Leave without saving your changes?")) return;
    state.dirty = false; state.tab = tab; history.replaceState(null, "", "#" + tab);
    for (const b of document.querySelectorAll("#tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    ({ puzzles: viewPuzzles, schedule: viewSchedule, disputes: viewDisputes, metrics: viewMetrics, classic: viewClassic, audit: viewAudit }[tab] || viewPuzzles)();
  }
  addEventListener("beforeunload", e => { if (state.dirty) { e.preventDefault(); e.returnValue = ""; } });

  // ---------- Ascent: puzzle list ----------
  async function loadList() { state.list = await rpc("studio_ascent_list"); const s = await rpc("studio_ascent_schedule_list"); state.schedule = s; state.launch = s.launch; }
  async function viewPuzzles() {
    put(main(), h("p.muted", "Loading…"));
    try { await loadList(); } catch (e) { return put(main(), h("p.bad", why(e))); }
    const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => { try { const p = JSON.parse(await file.files[0].text()); openEditor(Array.isArray(p) ? p[0] : p, null, true); } catch { alert("That file isn't a puzzle in JSON."); } } });
    const showArchived = h("input", { type: "checkbox", onchange: () => paint() });
    const tbody = h("tbody");
    const paint = () => { put(tbody, ...state.list.filter(p => showArchived.checked || !p.archived).map(p => h("tr", h("td", h("a", { href: "#puzzles", onclick: e => { e.preventDefault(); edit(p.id); } }, p.id)), h("td", p.category || ""), h("td", `v${p.version}`), h("td", (p.days || []).map(d => h("span.chip", `#${d}`))), h("td.muted", p.archived ? "archived" : ""), h("td.muted", p.saved_at ? new Date(p.saved_at).toLocaleString() : "")))); };
    paint();
    put(main(), h("div.panel", h("div.row", h("h1", { style: "margin:0" }, "Ascent puzzles"), h("span", { style: "flex:1" }),
      h("label.row", { style: "margin:0" }, showArchived, "Show archived"),
      h("button.b", { type: "button", onclick: () => file.click() }, "Import JSON"), file,
      h("button.b.primary", { type: "button", onclick: () => openEditor(blankPuzzle(), null, true) }, "New puzzle")),
      state.list.length ? h("table", h("thead", h("tr", ["Id", "Category", "Latest", "Scheduled days", "", "Saved"].map(t => h("th", t)))), tbody) : h("p.muted", "No puzzles yet. Create one, or import a puzzle file.")));
  }
  const blankPuzzle = () => ({ id: "", category: "", category_rule: "", difficulty: "medium", notes: "",
    conditions: [{ type: "starts_with", letters: "s" }, { type: "contains", letters: "z" }, { type: "fact", key: "f1", text: "" }, { type: "fact", key: "f2", text: "" }, { type: "length_min", n: 7 }, { type: "ends_with", letters: "r" }], answers: [] });
  async function edit(id, version) {
    try { const g = await rpc("studio_ascent_get", { p_id: id, p_version: version || null }); openEditor(g.data, g, false); } catch (e) { alert(why(e)); }
  }

  // Sources come either as a list of URLs or per fact ({ water: "Wikipedia: ..." }). Edited as text: "key: source | key: source" or URLs.
  const srcText = s => !s ? "" : Array.isArray(s) ? s.join(" ") : Object.entries(s).map(([k, v]) => `${k}: ${v}`).join(" | ");
  const srcParse = t => { t = t.trim(); if (!t) return undefined; if (/^[a-z0-9_]+: /i.test(t)) { const o = {}; for (const part of t.split(" | ")) { const m = part.match(/^([a-z0-9_]+):\s*(.*)$/i); if (m && m[2].trim()) o[m[1]] = m[2].trim(); } return o; } return t.split(/\s+/).filter(Boolean); };
  const srcFor = (a, key) => !a.sources ? "" : Array.isArray(a.sources) ? a.sources[0] || "" : a.sources[key] || "";
  const hasSrc = a => !!a.sources && (Array.isArray(a.sources) ? a.sources.length > 0 : Object.keys(a.sources).length > 0);
  // ---------- Ascent: the editor ----------
  function openEditor(puzzle, meta, isNew) {
    const p = JSON.parse(JSON.stringify(puzzle)); p.answers = p.answers || []; p.conditions = (p.conditions || []).slice(0, 6); while (p.conditions.length < 6) p.conditions.push({ type: "starts_with", letters: "a" });
    state.puzzle = p; state.version = meta ? meta.version : null; state.versions = meta ? meta.versions || [] : []; state.dirty = !!isNew && !!(p.answers.length);
    const touch = () => { state.dirty = true; refresh(); };
    const idIn = h("input#p-id", { value: p.id || "", placeholder: "asc-031", oninput: () => { p.id = idIn.value.trim(); touch(); } });
    const catIn = h("input#p-cat", { value: p.category || "", oninput: () => { p.category = catIn.value; touch(); } });
    const ruleIn = h("input#p-rule", { value: p.category_rule || "", oninput: () => { p.category_rule = ruleIn.value; touch(); } });
    const notesIn = h("textarea#p-notes", { value: p.notes || "", oninput: () => { p.notes = notesIn.value; state.dirty = true; } });
    const diffIn = h("select", { onchange: () => { p.difficulty = diffIn.value; state.dirty = true; } }, ["easy", "medium", "hard"].map(d => h("option", { value: d, selected: p.difficulty === d }, d)));
    const condBox = h("div"), answersBox = h("div"), analysisBox = h("div"), testBox = h("div"), checksBox = h("div"), saveSt = h("p.status");
    // Conditions
    function paintConds() {
      put(condBox, ...p.conditions.map((c, i) => {
        const type = h("select", { "aria-label": `Condition ${i + 1} type`, onchange: () => { const t = type.value; p.conditions[i] = { type: t, ...(t === "fact" ? { key: c.key || `f${i + 1}`, text: c.text || "" } : {}) }; for (const a of R.TYPES[t].args) if (!(a in p.conditions[i])) p.conditions[i][a] = a === "n" ? 7 : a === "key" ? `f${i + 1}` : "a"; paintConds(); paintAnswers(); touch(); } },
          Object.entries(R.TYPES).map(([k, t]) => h("option", { value: k, selected: c.type === k }, t.label)));
        const args = (R.TYPES[c.type] || { args: [] }).args;
        const arg = args.length ? h("input", { "aria-label": `Condition ${i + 1} ${args[0]}`, value: c[args[0]] ?? "", oninput: () => { c[args[0]] = args[0] === "n" ? +arg.value : arg.value.trim(); if (args[0] === "key") paintAnswers(); touch(); } }) : h("span.muted", "—");
        const text = h("input", { "aria-label": `Condition ${i + 1} wording`, value: c.text || "", placeholder: R.conditionText({ ...c, text: "" }) || "Wording players see", oninput: () => { c.text = text.value; if (!c.text && c.type !== "fact") delete c.text; touch(); } });
        return h("div.cond", h("b", String(i + 1)), type, arg, text);
      }));
    }
    // Answers
    const factKeys = () => p.conditions.filter(c => c.type === "fact").map(c => c.key);
    function paintAnswers() {
      const keys = factKeys();
      const rows = p.answers.map((a, k) => {
        const name = h("input", { value: a.name || "", "aria-label": "Answer name", oninput: () => { a.name = name.value; touch(); } });
        const al = h("input", { value: (a.aliases || []).join(", "), placeholder: "other names", "aria-label": "Other names", oninput: () => { a.aliases = al.value.split(",").map(x => x.trim()).filter(Boolean); touch(); } });
        const pop = h("select", { "aria-label": "Familiarity", onchange: () => { a.pop = +pop.value; touch(); } }, [[1, "familiar"], [2, "known"], [3, "obscure"]].map(([v, t]) => h("option", { value: v, selected: (a.pop || 2) === v }, t)));
        const facts = h("div.facts", keys.map(key => { const cb = h("input", { type: "checkbox", checked: !!(a.facts && a.facts[key]), onchange: () => { a.facts = a.facts || {}; if (cb.checked) a.facts[key] = true; else delete a.facts[key]; touch(); } }); return h("label", cb, condLabel(key)); }));
        const src = h("input", { value: srcText(a.sources), placeholder: "source URL(s), or fact: source | fact: source", "aria-label": "Sources", oninput: () => { a.sources = srcParse(src.value); state.dirty = true; } });
        const meets = h("td.meets");
        return h("tr", h("td", name), h("td", al), h("td", pop), h("td", facts), h("td", src), meets, h("td", h("button.b.danger", { type: "button", title: "Remove", onclick: () => { p.answers.splice(k, 1); paintAnswers(); touch(); } }, "×")));
      });
      const bulk = h("textarea", { placeholder: "Add several: one per line, e.g.\nSwordfish | swordfishes | water\nZebra" });
      put(answersBox, h("div.answers-wrap", h("table", h("thead", h("tr", ["Name", "Other names", "Familiarity", "Facts", "Sources", "Meets", ""].map(t => h("th", t)))), h("tbody", rows))),
        h("div.row", { style: "margin-top:8px" }, h("button.b", { type: "button", onclick: () => { p.answers.push({ name: "", pop: 2, facts: {} }); paintAnswers(); touch(); } }, "Add answer")),
        h("details", h("summary.muted", "Add many at once"), bulk, h("p.muted", "Each line: name | other names, comma separated | fact keys, comma separated (" + (factKeys().join(", ") || "none") + ")"),
          h("button.b", { type: "button", onclick: () => { for (const line of bulk.value.split("\n")) { const [n, al, fk] = line.split("|").map(x => (x || "").trim()); if (!n) continue; if (p.answers.some(a => Match.norm(a.name) === Match.norm(n))) continue; const facts = {}; for (const k of (fk || "").split(",").map(x => x.trim()).filter(Boolean)) facts[k] = true; p.answers.push({ name: n, aliases: (al || "").split(",").map(x => x.trim()).filter(Boolean), pop: 2, facts }); } bulk.value = ""; paintAnswers(); touch(); } }, "Add these")));
      paintMeets();
    }
    const condLabel = key => { const c = p.conditions.find(x => x.type === "fact" && x.key === key); return c && c.text ? c.text : key; };
    function paintMeets() { const tds = answersBox.querySelectorAll("td.meets"); p.answers.forEach((a, k) => { if (!tds[k]) return; const m = R.mask(p, a, a.name); put(tds[k], ...p.conditions.map((c, i) => m >> i & 1 ? h("span.chip.on", { title: R.conditionText(c) }, String(i + 1)) : null).filter(Boolean)); }); }
    // Analysis, checks and test
    function refresh() {
      paintMeets();
      let r; try { r = Solver.analyse(p); } catch (e) { put(analysisBox, h("p.bad", "Can't analyse yet: " + e.message)); return; }
      put(analysisBox, 
        h("p", h("b", r.summit ? h("span.ok", "Summit reachable") : h("span.bad", `No perfect solution (best ${r.best}/6)`)), r.summit ? ` · fewest picks ${r.minPicks} · ${r.perfectCombos} perfect combinations` : ""),
        h("table", h("tbody", r.conditions.map(c => h("tr", h("td", `${c.i + 1}. ${c.text}`), h("td", { class: c.answers < 3 ? "warn" : "" }, `${c.answers} answers`), h("td.muted", `${c.common} familiar`))))),
        r.commonPerfect ? h("p", "Familiar perfect route: ", h("b", r.commonPerfect.join(" + "))) : null,
        r.perfectExamples.length ? h("p.muted", "Other perfect routes: " + r.perfectExamples.slice(1, 4).map(x => x.join(" + ")).join(" · ")) : null,
        r.nearExamples.length ? h("p.muted", "Near misses (5/6): " + r.nearExamples.map(x => x.join(" + ")).join(" · ")) : null,
        h("p.muted", `Obvious greedy play: ${r.greedy.picks.join(", ") || "—"} → ${r.greedy.holds}/6. One answer alone meets at most ${r.singleBest}.`));
      put(checksBox, h("ul.checks", checks(p, r).map(([kind, t]) => h("li", { class: kind }, (kind === "ok" ? "✓ " : kind === "bad" ? "✗ " : "! ") + t))));
    }
    function checks(p, r) {
      const out = [];
      out.push(p.conditions.length === 6 && p.conditions.every(c => R.TYPES[c.type]) ? ["ok", "Six valid conditions"] : ["bad", "Needs six valid conditions"]);
      if (p.conditions.some(c => c.type === "fact" && !c.text)) out.push(["bad", "Every fact condition needs wording players see"]);
      if (!/^[a-z0-9-]{1,40}$/.test(p.id || "")) out.push(["bad", "Give the puzzle an id (lower case, digits, dashes)"]);
      if (!p.category) out.push(["bad", "Give the puzzle a category"]);
      out.push(r.summit ? ["ok", "A perfect three-pick solution exists"] : ["bad", "No perfect solution"]);
      for (const x of r.issues.filter(x => !/no perfect solution/.test(x))) out.push(["bad", x]);
      for (const x of r.warnings) out.push(["warn", x]);
      const keys = new Set(); for (const a of p.answers) { const k = Match.norm(a.name); if (keys.has(k)) out.push(["bad", `"${a.name}" is listed twice`]); keys.add(k); }
      const unsourced = p.answers.filter(a => Object.values(a.facts || {}).some(Boolean) && !hasSrc(a)).length;
      out.push(unsourced ? ["warn", `${unsourced} answer(s) have facts but no source`] : ["ok", "Every fact has a source"]);
      const mine = p.conditions.map(c => R.conditionText(c));
      for (const o of state.list) { if (o.id === p.id || !o.conditions) continue; const same = o.conditions.map(c => R.conditionText(c)).filter(t => mine.includes(t)).length; if (o.category === p.category && same >= 3) out.push(["warn", `Similar to ${o.id} (${o.category}, ${same} shared conditions)`]); }
      return out;
    }
    // Live test: type an answer, see whether it's recognised and which conditions it meets, with the evidence.
    const tIn = h("input#test-answer", { placeholder: "Type a test answer", "aria-label": "Test answer" }), tOut = h("div#test-out");
    tIn.oninput = () => {
      const names = []; p.answers.forEach((a, k) => { for (const n of [a.name, ...(a.aliases || [])]) if (n) names.push({ answer_id: k + 1, name: n, canon: a.name }); });
      const j = Match.create(names).judge(tIn.value);
      if (j.status === "empty") return put(tOut, );
      if (j.status === "unknown") return put(tOut, h("p.warn", "Not in this puzzle's guide: the player would be told it isn't recognised, and no pick is used. Add it as an answer if it should count."));
      const a = p.answers[j.entry.answer_id - 1], m = R.mask(p, a, j.entry.name);
      put(tOut, h("p", j.status === "suggest" ? "Suggested as " : "Recognised as ", h("b", j.entry.name), j.entry.name !== a.name ? ` (another name for ${a.name})` : "", ` · ${R.bits(m)} condition(s)`),
        h("ul.checks", p.conditions.map((c, i) => h("li", { class: m >> i & 1 ? "ok" : "muted" }, `${m >> i & 1 ? "✓" : "✗"} ${R.conditionText(c)} — `, h("span.muted", c.type === "fact" ? (a.facts && a.facts[c.key] ? `fact "${c.key}" set${srcFor(a, c.key) ? "; source: " + srcFor(a, c.key) : ""}` : `fact "${c.key}" not set`) : `letters judged on “${j.entry.name}”: ${R.letters(j.entry.name)}`)))));
    };
    // Preview: three picks, the climb and the score.
    const picks = [0, 1, 2].map(i => h("input", { placeholder: `Pick ${i + 1}`, "aria-label": `Preview pick ${i + 1}` })), climbOut = h("div");
    const runClimb = () => {
      const names = []; p.answers.forEach((a, k) => { for (const n of [a.name, ...(a.aliases || [])]) if (n) names.push({ answer_id: k + 1, name: n, canon: a.name }); });
      const M = Match.create(names), masks = [], labels = [];
      for (const x of picks) { const j = M.judge(x.value); if (j.status === "ok" || j.status === "suggest") { masks.push(R.mask(p, p.answers[j.entry.answer_id - 1], j.entry.name)); labels.push(j.entry.name); } }
      const c = R.climb(masks);
      put(climbOut, h("p", h("b", c.summit ? "Summit · 6,000 m" : `${c.altitude.toLocaleString()} m`), ` · ${c.holds}/6`), h("div.meter", h("i", { style: `width:${c.altitude / 60}%` })),
        h("ul.checks", c.steps.map((s, k) => h("li", `${labels[k]}: +${s.gain.toLocaleString()} m${R.bits(s.repeat) ? ` (${R.bits(s.repeat)} already secured)` : ""}`))));
    };
    picks.forEach(x => x.oninput = runClimb);
    // Saving, versions, scheduling
    const note = h("input", { placeholder: "What changed (for the history)" });
    const save = async () => {
      if (!/^[a-z0-9-]{1,40}$/.test(p.id || "")) return status(saveSt, SAY.bad_id, "bad");
      try { const v = await rpc("studio_ascent_save", { p_id: p.id, p_data: clean(p), p_note: note.value }); state.version = v; state.dirty = false; note.value = ""; status(saveSt, `Saved as version ${v}. Scheduled days keep the version they were scheduled with.`, "ok"); await loadList(); const g = await rpc("studio_ascent_get", { p_id: p.id }); state.versions = g.versions || []; paintVersions(); }
      catch (e) { status(saveSt, why(e), "bad"); }
    };
    const versionsSel = h("select", { "aria-label": "Version" });
    const paintVersions = () => put(versionsSel, h("option", { value: "" }, state.versions.length ? "Versions…" : "No saved versions"), ...state.versions.map(v => h("option", { value: v.version }, `v${v.version} · ${new Date(v.saved_at).toLocaleString()}${v.note ? " · " + v.note : ""}`)));
    versionsSel.onchange = () => { if (versionsSel.value && (!state.dirty || confirmAction("Load that version? Unsaved changes are lost."))) edit(p.id, +versionsSel.value); };
    paintVersions();
    const exportJson = () => { const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(clean(p), null, 1)], { type: "application/json" })), download: `${p.id || "puzzle"}.json` }); add(document.body, a); a.click(); a.remove(); };
    const archived = (state.list.find(x => x.id === p.id) || {}).archived;
    put(main(), 
      h("div.row", { style: "margin-bottom:10px" }, h("button.b", { type: "button", onclick: () => go("puzzles") }, "← All puzzles"), h("h1", { style: "margin:0" }, p.id ? `${p.id}${state.version ? ` · v${state.version}` : ""}` : "New puzzle"), h("span", { style: "flex:1" }),
        versionsSel, h("button.b", { type: "button", onclick: () => { const c = clean(p); c.id = (p.id || "puzzle") + "-copy"; openEditor(c, null, true); } }, "Duplicate"), h("button.b", { type: "button", onclick: exportJson }, "Export JSON"),
        p.id && state.version ? h("button.b", { type: "button", onclick: async () => { try { await rpc("studio_ascent_archive", { p_id: p.id, p_archived: !archived }); await loadList(); status(saveSt, archived ? "Restored from the archive." : "Archived (still kept, and scheduled days still play).", "ok"); } catch (e) { status(saveSt, why(e), "bad"); } } }, archived ? "Unarchive" : "Archive") : null),
      h("div.grid2",
        h("div",
          h("div.panel", h("h2", "Puzzle"), h("div.row", h("div", { style: "flex:1" }, h("label", { for: "p-id" }, "Id"), idIn), h("div", { style: "flex:2" }, h("label", { for: "p-cat" }, "Category"), catIn), h("div", h("label", "Difficulty"), diffIn)),
            h("label", { for: "p-rule" }, "What counts (shown to players)"), ruleIn, h("h3", "Six conditions"), h("p.muted", "Letter conditions are judged on the exact name a player commits. Fact conditions read the ticks in the answer list, which an editor verifies."), condBox),
          h("div.panel", h("h2", `Answers (${p.answers.length})`), h("p.muted", "Players can only commit names on this list (or their other names). Anything else is never a pick, and players can report it as missing (Disputes)."), answersBox),
          h("div.panel", h("h2", "Notes"), notesIn)),
        h("div",
          h("div.panel", h("h2", "Test an answer"), tIn, testBox, tOut),
          h("div.panel", h("h2", "Preview a climb"), h("div.climb", picks.map(x => h("div", x))), climbOut),
          h("div.panel", h("h2", "Solvability"), analysisBox),
          h("div.panel", h("h2", "Checks before scheduling"), checksBox),
          h("div.panel", h("h2", "Save"), note, h("div.row", { style: "margin-top:8px" }, h("button.b.primary", { type: "button", onclick: save }, "Save new version"), state.version ? h("button.b", { type: "button", onclick: () => go("schedule") }, "Schedule…") : null), saveSt))));
    paintConds(); paintAnswers(); refresh();
  }
  const clean = p => { const c = JSON.parse(JSON.stringify(p)); c.answers = c.answers.filter(a => a.name && a.name.trim()).map(a => { const o = { name: a.name.trim(), pop: a.pop || 2 }; if ((a.aliases || []).length) o.aliases = a.aliases; o.facts = a.facts || {}; if (hasSrc(a)) o.sources = a.sources; return o; }); return c; };

  // ---------- Ascent: the schedule ----------
  async function viewSchedule() {
    put(main(), h("p.muted", "Loading…"));
    try { await loadList(); } catch (e) { return put(main(), h("p.bad", why(e))); }
    const s = state.schedule, latest = s.latest, st = h("p.status");
    const dayIn = h("input", { type: "number", min: latest + 1, value: Math.max(latest + 1, ...s.days.map(d => d.day + 1), 1), "aria-label": "Day" });
    const pick = h("select", { "aria-label": "Puzzle" }, state.list.filter(p => !p.archived).map(p => h("option", { value: p.id }, `${p.id} · ${p.category} (v${p.version})`)));
    const verIn = h("input", { type: "number", min: 1, placeholder: "latest", "aria-label": "Version" });
    const STAGES = ["Base Camp", "High Camp", "Summit"];
    const stageIn = h("select", { "aria-label": "Stage" }, STAGES.map((n, i) => h("option", { value: i + 1 }, `${i + 1} · ${n}`)));
    const doSchedule = async () => {
      const day = +dayIn.value, id = pick.value, stage = +stageIn.value;
      if (day <= latest) return status(st, SAY.day_already_begun, "bad");
      try {
        const g = await rpc("studio_ascent_get", { p_id: id, p_version: verIn.value ? +verIn.value : null }); if (!g) return status(st, SAY.no_such_puzzle, "bad");
        const pub = Solver.publishable(g.data);
        if (!pub.analysis.ok) return status(st, "Can't schedule: " + pub.analysis.issues.join("; "), "bad");
        const near = s.days.filter(d => Math.abs(d.day - day) <= 7 && d.day !== day && d.category === g.data.category);
        if (near.length && !confirmAction(`${g.data.category} is also on day ${near.map(d => d.day).join(", ")} (within a week). Schedule anyway?`)) return;
        const existing = s.days.find(d => d.day === day && (d.stage || 1) === stage);
        if (existing && !confirmAction(`Day ${day}, ${STAGES[stage - 1]} already has ${existing.puzzle} v${existing.version}. Replace it?`)) return;
        await rpc("studio_ascent_schedule_stage", { p_day: day, p_stage: stage, p_id: id, p_version: g.version, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions });
        status(st, `Day ${day} (${dateOfDay(day)}), ${STAGES[stage - 1]}, is now ${id} v${g.version}.`, "ok"); setTimeout(viewSchedule, 600);
      } catch (e) { status(st, why(e), "bad"); }
    };
    put(main(), 
      h("div.panel", h("h1", "Ascent schedule"), h("p.muted", `Day 1 is ${s.launch}. Today's newest day anywhere in the world: ${latest < 1 ? "none yet (not launched)" : "#" + latest}. Days up to #${latest} have begun and can't be changed.`),
        h("div.row", h("div", h("label", "Day"), dayIn), h("div", h("label", "Stage"), stageIn), h("div", { style: "flex:2" }, h("label", "Puzzle"), pick), h("div", h("label", "Version"), verIn), h("div", h("label", " "), h("button.b.primary#do-schedule", { type: "button", onclick: doSchedule }, "Schedule"))), st),
      h("div.panel", s.days.length ? h("table", h("thead", h("tr", ["Day", "Stage", "Date", "Puzzle", "Category", "Players", "Summit", ""].map(t => h("th", t)))),
        h("tbody", s.days.slice().sort((a, b) => b.day - a.day || (a.stage || 1) - (b.stage || 1)).map(d => h("tr", h("td", `#${d.day}`), h("td", STAGES[(d.stage || 1) - 1]), h("td.muted", dateOfDay(d.day)), h("td", h("a", { href: "#puzzles", onclick: e => { e.preventDefault(); state.tab = "puzzles"; edit(d.puzzle, d.version); } }, `${d.puzzle} v${d.version}`)), h("td", d.category), h("td", String(d.players)), h("td", d.summit_pct == null ? "—" : d.summit_pct + "%"),
          h("td", d.day > latest ? h("button.b.danger", { type: "button", onclick: async () => { if (!confirmAction(`Remove ${d.puzzle} from day ${d.day}? The day will have no puzzle until you schedule another.`)) return; try { await rpc("studio_ascent_unschedule", { p_day: d.day }); viewSchedule(); } catch (e) { alert(why(e)); } } }, "Unschedule") : h("span.muted", "begun")))))) : h("p.muted", "Nothing scheduled yet.")));
    const gaps = []; for (let d = Math.max(1, latest + 1); d <= latest + 30; d++) if (!s.days.some(x => x.day === d)) gaps.push(d);
    if (gaps.length) add(main().firstChild, h("p.warn", `Unscheduled in the next 30 days: ${gaps.slice(0, 12).map(d => "#" + d).join(", ")}${gaps.length > 12 ? "…" : ""}`));
  }

  // ---------- Disputes ----------
  async function viewDisputes() {
    const which = h("select", { onchange: () => load() }, ["open", "accepted", "rejected"].map(s => h("option", { value: s }, s))), box = h("div");
    const load = async () => {
      put(box, h("p.muted", "Loading…"));
      let list = []; try { list = await rpc("studio_ascent_disputes", { p_status: which.value }); } catch (e) { return put(box, h("p.bad", why(e))); }
      const grouped = new Map(); for (const d of list) { const k = d.day + ":" + d.text.toLowerCase(); if (!grouped.has(k)) grouped.set(k, { ...d, ids: [], n: 0 }); const g = grouped.get(k); g.ids.push(d.id); g.n++; }
      put(box, list.length ? h("table", h("thead", h("tr", ["Day", "Typed", "Players", "Kind", "Note", ""].map(t => h("th", t)))), h("tbody", [...grouped.values()].sort((a, b) => b.n - a.n).map(d => h("tr", h("td", `#${d.day}`), h("td", h("b", d.text)), h("td", String(d.n)), h("td", d.kind), h("td.muted", d.note || ""),
        h("td", which.value === "open" ? h("div.row", h("button.b", { type: "button", onclick: () => setAll(d.ids, "accepted") }, "Accept"), h("button.b", { type: "button", onclick: () => setAll(d.ids, "rejected") }, "Reject")) : null)))))
        : h("p.muted", "Nothing here."));
    };
    const setAll = async (ids, s) => { try { for (const id of ids) await rpc("studio_dispute_set", { p_id: id, p_status: s }); load(); } catch (e) { alert(why(e)); } };
    put(main(), h("div.panel", h("div.row", h("h1", { style: "margin:0" }, "Answer disputes"), h("span", { style: "flex:1" }), which),
      h("p.muted", "Names players typed that the guide didn't recognise (they used no pick). Accepting records your decision; to make the answer count, add it to the puzzle and save. A day that has begun keeps its scoring: a change applies to days scheduled after it, never silently to a day already played."), box));
    load();
  }

  // ---------- Metrics ----------
  async function viewMetrics() {
    put(main(), h("p.muted", "Loading…"));
    let m = [], ev = null; try { m = await rpc("studio_ascent_metrics"); ev = await rpc("studio_ascent_events", { p_days: 30 }); } catch (e) { return put(main(), h("p.bad", why(e))); }
    const pct = v => v == null ? "—" : `${v}%`;
    put(main(), 
      h("div.panel", h("h1", "Ascent: results"), h("p.muted", "Real finished expeditions only. Nothing here is estimated or sampled."),
        m.length ? h("table", h("thead", h("tr", ["Day", "Players", "Average holds", "Summit", "Distribution (0–6 holds)"].map(t => h("th", t)))),
          h("tbody", m.map(d => { const max = Math.max(1, ...d.hist); return h("tr", h("td", `#${d.day}`), h("td", String(d.players)), h("td", String(d.mean_holds)), h("td", pct(d.summit_pct)), h("td", h("div.bars", { style: "height:36px;max-width:220px", title: d.hist.join(" · ") }, d.hist.map(n => h("i", { style: `height:${100 * n / max}%` }))))); })))
          : h("p.muted", "No finished expeditions yet.")),
      h("div.panel", h("h2", "Play analytics (last 30 days)"), h("p.muted", "From anonymous device events (no names, emails or answers). Rates are blank until there's enough to compute them."),
        ev ? h("table", h("tbody", [["Devices", ev.devices], ["First game completed", pct(ev.first_game_completion_pct)], ["Daily completion (started → finished)", pct(ev.daily_completion_pct)], ["Came back the next day", pct(ev.next_day_return_pct)], ["Came back within 7 days of their first", pct(ev.seven_day_return_pct)],
          ["Unrecognised answers per pick", ev.unknown_per_pick ?? "—"], ["Left mid-expedition", ev.abandon], ["Shares", ev.shares], ["Practice climbs", ev.practice], ["Events by kind", Object.entries(ev.by_kind || {}).map(([k, n]) => `${k} ${n}`).join(" · ") || "—"]].map(([k, v]) => h("tr", h("td", k), h("td", h("b", String(v)))))))
          : null));
  }

  // ---------- Classic ----------
  async function viewClassic() {
    const dayIn = h("input", { type: "number", min: 1, "aria-label": "Day", style: "max-width:120px" }), box = h("div"), flagsBox = h("div");
    put(main(), h("div.panel", h("div.row", h("h1", { style: "margin:0" }, "Deeple Classic"), h("span", { style: "flex:1" }), h("label", { style: "margin:0" }, "Day"), dayIn, h("button.b", { type: "button", onclick: () => loadDay(+dayIn.value) }, "Open")), box), h("div.panel", h("h2", "Reported answers (last two weeks)"), flagsBox));
    try { const f = await rpc("studio_classic_flags", { p_limit: 100 }); put(flagsBox, f.length ? h("table", h("thead", h("tr", ["Day", "Q", "Typed", "Kind", "Players"].map(t => h("th", t)))), h("tbody", f.map(x => h("tr", h("td", `#${x.day}`), h("td", String(x.round)), h("td", h("b", x.text)), h("td", x.kind), h("td", String(x.players)))))) : h("p.muted", "None.")); } catch (e) { put(flagsBox, h("p.bad", why(e))); }
    async function loadDay(n, msg) {
      if (!n) return;
      put(box, h("p.muted", "Loading…"));
      let d; try { d = await rpc("studio_classic_day", { p_day: n }); } catch (e) { return put(box, h("p.bad", why(e))); }
      const locked = n <= d.latest, payload = d.payload ? JSON.parse(JSON.stringify(d.payload)) : { v: 3, day: n, questions: [] }, st = h("p.status");
      if (msg) status(st, msg, "ok");
      while (payload.questions.length < 5) payload.questions.push({ key: `q${payload.questions.length + 1}`, title: "", prompt: "", hint: "", answers: [] });
      const qs = payload.questions.map((q, i) => {
        const title = h("input", { value: q.title || "", disabled: locked, oninput: () => { q.title = title.value; state.dirty = true; } });
        const prompt = h("input", { value: q.prompt || "", disabled: locked, oninput: () => { q.prompt = prompt.value; state.dirty = true; } });
        const hint = h("input", { value: q.hint || "", disabled: locked, oninput: () => { q.hint = hint.value; state.dirty = true; } });
        const ans = h("textarea", { disabled: locked, style: "min-height:160px", value: (q.answers || []).map(a => `${a.a} | ${a.s} | ${(a.al || []).join("; ")}`).join("\n"),
          oninput: () => { const prev = new Map((q.answers || []).map(x => [x.a, x])); q.answers = ans.value.split("\n").map(l => l.split("|").map(x => x.trim())).filter(x => x[0]).map(([a, s, al]) => { const o = { ...(prev.get(a) || {}), a, s: Math.max(0, Math.min(1, +s || 0)) }; delete o.al; const list = (al || "").split(";").map(x => x.trim()).filter(Boolean); if (list.length) o.al = list; return o; }); state.dirty = true; } });
        const test = h("input", { placeholder: "Test an answer" }), out = h("span.muted");
        test.oninput = () => { const k = Match.norm(test.value); if (!k) return out.textContent = ""; const hit = (q.answers || []).find(a => Match.norm(a.a) === k || (a.al || []).some(x => Match.norm(x) === k)); out.textContent = hit ? `✓ counts as “${hit.a}” (share ${hit.s})` : "✗ not on the list (the live game also tries spelling fixes and its wider word lists)"; out.className = hit ? "ok" : "warn"; };
        return h("details.panel", { open: i === 0 }, h("summary", h("b", `Question ${i + 1}: ${q.title || q.prompt || "untitled"}`), h("span.muted", ` · ${(q.answers || []).length} answers`)),
          h("label", "Title"), title, h("label", "Prompt (\"Name a …\")"), prompt, h("label", "Hint"), hint,
          h("label", "Answers: one per line, “answer | share of players (0–1, sets the rarity) | other names; separated; by semicolons”"), ans, h("div.row", { style: "margin-top:6px" }, test, out));
      });
      put(box, 
        h("p", locked ? h("span.warn", `Day ${n} has begun (newest day: #${d.latest}), so it's read-only. Past results are never changed.`) : h("span.ok", `Day ${n} hasn't begun: you can edit or replace it.`)),
        ...qs,
        locked ? null : h("div.row", h("button.b.primary", { type: "button", onclick: async () => { if (!confirmAction(`Save day ${n}? The previous version is kept in its history.`)) return; try { await rpc("studio_classic_save", { p_day: n, p_payload: payload }); state.dirty = false; loadDay(n, "Saved. The previous version is in the history below."); } catch (e) { status(st, why(e), "bad"); } } }, "Save day")),
        st,
        d.history.length ? h("div", h("h3", "History"), h("table", h("tbody", d.history.map(x => h("tr", h("td", new Date(x.saved_at).toLocaleString()), h("td", locked ? null : h("button.b", { type: "button", onclick: async () => { if (!confirmAction("Restore this version? The current one is kept in the history.")) return; try { await rpc("studio_classic_restore", { p_history: x.id }); loadDay(n, "Restored. The version it replaced is in the history."); } catch (e) { alert(why(e)); } } }, "Restore"))))))) : null);
    }
  }

  // ---------- Audit ----------
  async function viewAudit() {
    put(main(), h("p.muted", "Loading…"));
    let a = []; try { a = await rpc("studio_audit", { p_limit: 200 }); } catch (e) { return put(main(), h("p.bad", why(e))); }
    put(main(), h("div.panel", h("h1", "Audit log"), h("p.muted", "Every Studio change, who made it and when. It can't be edited from Studio."),
      a.length ? h("table", h("thead", h("tr", ["When", "Who", "Action", "Target", "Detail"].map(t => h("th", t)))), h("tbody", a.map(x => h("tr", h("td", new Date(x.at).toLocaleString()), h("td", x.who || ""), h("td", x.action), h("td", x.target || ""), h("td.muted", JSON.stringify(x.detail)))))) : h("p.muted", "Nothing yet.")));
  }

  window.Studio = { state };
  boot();
})();
