// Builds the private Ascent playtest: the real game page, running offline from the built days, with a small playtest
// bar to move between expeditions, replay one, and rate it. Nothing here is deployed to the site.
//   node tools/ascent/build.cjs && node tools/ascent/playtest.cjs <out-dir>
// Output: <out-dir>/index.html (Ascent), <out-dir>/home.html (the new Deeple home, for a look), ascent/*.js,
// ascent-days/<n>.json. Contains the puzzles and their answers: keep it private (it is git-ignored content).
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), OUT = process.argv[2];
if (!OUT) { console.error('usage: node tools/ascent/playtest.cjs <out-dir>'); process.exit(1); }
const daysDir = path.join(ROOT, 'content', 'ascent', 'build', 'days');
const days = fs.readdirSync(daysDir).filter(f => /^\d+\.json$/.test(f)).map(f => +f.replace('.json', '')).sort((a, b) => a - b);
fs.mkdirSync(path.join(OUT, 'ascent'), { recursive: true }); fs.mkdirSync(path.join(OUT, 'ascent-days'), { recursive: true });
for (const f of ['rules.js', 'match.js', 'solver.js', 'sound.js', 'climber.js', 'mountain.js', 'game.js']) if (fs.existsSync(path.join(ROOT, 'ascent', f))) fs.copyFileSync(path.join(ROOT, 'ascent', f), path.join(OUT, 'ascent', f));
const list = [];
for (const d of days) { const j = JSON.parse(fs.readFileSync(path.join(daysDir, `${d}.json`), 'utf8')); fs.writeFileSync(path.join(OUT, 'ascent-days', `${d}.json`), JSON.stringify(j)); list.push({ day: d, category: j.puzzle.category }); }

// The playtest bar and ratings. Ratings go to the artifact's own small database when the page runs as a claude.ai
// artifact (so the editor can read them), and stay on the device otherwise.
const bar = `
<script>
  window.ASCENT_OFFLINE = true; window.ASCENT_DAYS_PATH = "ascent-days/"; window.ASCENT_CLASSIC_URL = "home.html";
  window.ASCENT_PT_DAYS = ${JSON.stringify(list)};
  (function () { let d = 0; try { d = +localStorage.getItem("deeple:playtest:day"); } catch (e) {} window.ASCENT_DAY = window.ASCENT_PT_DAYS.some(x => x.day === d) ? d : window.ASCENT_PT_DAYS[0].day; })();
  window.ASCENT_PRACTICE_DAYS = window.ASCENT_PT_DAYS;
</script>`;
const ptCss = `
<style>
.pt { position: fixed; z-index: 30; left: 50%; transform: translateX(-50%); top: calc(env(safe-area-inset-top, 0px) + 58px); display: flex; gap: 6px; align-items: center; background: rgba(10, 20, 36, .9); border: 1px solid rgba(255, 207, 107, .5); border-radius: 999px; padding: 4px 6px 4px 12px; font: 600 12.5px/1 Inter, system-ui, sans-serif; color: #ffe2a3; max-width: calc(100vw - 24px); }
.pt select, .pt button { font: inherit; color: #f1f6ff; background: rgba(255, 255, 255, .1); border: 1px solid rgba(255, 255, 255, .18); border-radius: 999px; padding: 5px 9px; }
.pt select { max-width: 46vw; }
.pt-rate { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: rgba(4, 10, 20, .6); padding: 16px; }
.pt-rate form { background: #0f1f37; color: #f1f6ff; border: 1px solid rgba(200, 225, 255, .16); border-radius: 16px; padding: 18px; width: min(440px, 100%); font: 14px/1.45 Inter, system-ui, sans-serif; }
.pt-rate h2 { font-size: 18px; margin: 0 0 4px; } .pt-rate p { color: #a8bad6; margin: 0 0 10px; }
.pt-rate fieldset { border: 0; padding: 0; margin: 10px 0; } .pt-rate legend { font-weight: 700; margin-bottom: 6px; }
.pt-rate label { display: inline-flex; gap: 4px; align-items: center; margin: 0 10px 6px 0; }
.pt-rate textarea { width: 100%; min-height: 70px; border-radius: 10px; background: #0b1626; color: inherit; border: 1px solid rgba(200, 225, 255, .2); padding: 8px; font: inherit; }
.pt-rate .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 10px; }
.pt-rate button { font: 700 14px Inter, sans-serif; border-radius: 10px; padding: 9px 14px; border: 1px solid rgba(255, 255, 255, .2); background: rgba(255, 255, 255, .06); color: inherit; }
.pt-rate button.go { background: #f4f8ff; color: #0d1b2e; border: 0; }
</style>`;
const ptJs = `
<script>
(function () {
  const days = window.ASCENT_PT_DAYS, cur = window.ASCENT_DAY;
  const el = (t, a, ...k) => { const n = document.createElement(t); for (const [x, v] of Object.entries(a || {})) { if (x.startsWith("on")) n[x] = v; else n.setAttribute(x, v); } n.append(...k); return n; };
  const set = d => { try { localStorage.setItem("deeple:playtest:day", d); } catch (e) {} location.reload(); };
  const sel = el("select", { "aria-label": "Expedition", onchange: () => set(sel.value) }, ...days.map(d => { const o = el("option", { value: d.day }, "#" + d.day + " " + d.category); if (d.day === cur) o.selected = true; return o; }));
  const i = days.findIndex(d => d.day === cur);
  const bar = el("div", { class: "pt", role: "region", "aria-label": "Playtest" }, "Playtest",
    el("button", { type: "button", "aria-label": "Previous expedition", onclick: () => i > 0 && set(days[i - 1].day) }, "‹"), sel,
    el("button", { type: "button", "aria-label": "Next expedition", onclick: () => i < days.length - 1 && set(days[i + 1].day) }, "›"),
    el("button", { type: "button", onclick: e => { const b = e.currentTarget; if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Tap again to replay"; setTimeout(() => { delete b.dataset.armed; b.textContent = "Replay"; }, 3000); return; } try { localStorage.removeItem("deeple:ascent:day:" + cur); } catch (e2) {} location.reload(); } }, "Replay"),
    el("button", { type: "button", onclick: rate }, "Rate"));
  document.body.append(bar);
  let db = null, uid = "device";
  (async () => { try { if (window.claude && window.claude.use) { db = await window.claude.use("db"); const u = await window.claude.use("user"); if (u) uid = await u.id(); } } catch (e) { db = null; } })();
  function rate() {
    const st = window.Ascent ? window.Ascent.state : {};
    const radios = (name, opts) => el("fieldset", {}, el("legend", {}, name), ...opts.map(([v, t]) => el("label", {}, el("input", { type: "radio", name, value: v }), t)));
    const note = el("textarea", { placeholder: "Anything unclear, unfair, too easy, or a valid answer that wasn't recognised?" }), msg = el("p", {});
    const f = el("form", { onsubmit: async e => { e.preventDefault(); const fd = new FormData(f), r = { day: cur, category: (days.find(d => d.day === cur) || {}).category, fun: fd.get("Fun"), difficulty: fd.get("Difficulty"), clear: fd.get("Conditions clear?"), note: note.value.slice(0, 1000), altitude: st.altitude, picks: (st.picks || []).map(p => p.name), at: new Date().toISOString() };
        try { localStorage.setItem("deeple:playtest:rating:" + cur, JSON.stringify(r)); } catch (e2) {}
        if (db) { try { await db.collection("ratings").doc(uid + "-" + cur).set(r); msg.textContent = "Saved. Thank you!"; } catch (e3) { msg.textContent = "Saved on this device (couldn't reach the shared notes)."; } } else msg.textContent = "Saved on this device.";
        setTimeout(() => wrap.remove(), 900); } },
      el("h2", {}, "Rate expedition #" + cur), el("p", {}, "Your notes go to the editor. Answers you typed are included so problems can be found."),
      radios("Fun", [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"]]), radios("Difficulty", [["easy", "Too easy"], ["right", "About right"], ["hard", "Too hard"]]), radios("Conditions clear?", [["yes", "Yes"], ["no", "Not all"]]),
      note, msg, el("div", { class: "row" }, el("button", { type: "button", onclick: () => wrap.remove() }, "Close"), el("button", { type: "submit", class: "go" }, "Send")));
    const wrap = el("div", { class: "pt-rate" }, f); document.body.append(wrap);
  }
})();
</script>`;

let html = fs.readFileSync(path.join(ROOT, 'ascent.html'), 'utf8');
html = html.replace('<script src="account.js"></script>\n', '');                      // offline: no accounts
html = html.replace('<script src="ascent/rules.js"></script>', bar + '\n<script src="ascent/rules.js"></script>');
html = html.replace('</head>', ptCss + '\n</head>').replace(/<title>[^<]*<\/title>/, '<title>Ascent Playtest</title>');
html = html.replace(/<\/body>/, ptJs + '\n</body>');
html = html.replace(/href="index\.html[^"]*"/g, 'href="home.html"');
fs.writeFileSync(path.join(OUT, 'index.html'), html);
let home = fs.readFileSync(path.join(ROOT, 'home.html'), 'utf8').replace(/href="ascent\.html[^"]*"/g, 'href="index.html"').replace(/href="index\.html#[^"]*"/g, 'href="#"');
fs.writeFileSync(path.join(OUT, 'home.html'), home);
for (const f of ['favicon.svg', 'og/classic-card.png']) { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)); }
console.log(`playtest: ${days.length} expeditions -> ${OUT}`);
