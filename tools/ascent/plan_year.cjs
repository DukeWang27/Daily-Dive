// Plans a year of Ascent expeditions into content/ascent/schedule.json.
// Every day from the first day that hasn't been scheduled as a one-stage day (default 3) gets three stages:
// Base Camp (easiest), High Camp (middle) and Summit (hardest), measured by the solver (fewer perfect combinations and a
// failing greedy play = harder). Hand-made puzzles go first, generated ones after. No category twice in a day, and not
// the same category at the same stage on consecutive days when it can be avoided. Days before the first are kept.
//   node tools/ascent/plan_year.cjs [first-day=3] [days=365]
const fs = require('fs'), path = require('path');
const W = require('./load.cjs')('rules.js', 'solver.js');
const C = path.join(__dirname, '..', '..', 'content', 'ascent'), DIR = path.join(C, 'puzzles');
const FIRST = +process.argv[2] || 3, DAYS = +process.argv[3] || 365;
const sched = JSON.parse(fs.readFileSync(path.join(C, 'schedule.json'), 'utf8'));
const keep = {}; for (const [d, v] of Object.entries(sched.days)) if (+d < FIRST) keep[d] = v;
const used = new Set(Object.values(keep).flat());
const all = fs.readdirSync(DIR).filter(f => /^(asc|gen)-[\w-]+\.json$/.test(f)).map(f => f.replace('.json', '')).filter(id => !used.has(id));
const info = all.map(id => {
  const p = JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8')), r = W.AscentSolver.analyse(p);
  // Hardness: fewer perfect combinations is harder; a greedy play that reaches the top is easier.
  const hard = -Math.log10(Math.max(1, r.perfectCombos)) - (r.greedy.holds === 6 ? 1.5 : 0) + (p.difficulty === 'hard' ? .8 : p.difficulty === 'easy' ? -.8 : 0);
  return { id, cat: p.category, hand: id.startsWith('asc-'), ok: r.ok && r.summit, hard };
}).filter(x => x.ok);
info.sort((a, b) => a.hard - b.hard);
const n = info.length, third = Math.floor(n / 3);
const pools = { base: info.slice(0, third), high: info.slice(third, n - third), summit: info.slice(n - third) };
// Hand-made puzzles first within each pool, then generated; otherwise keep the order shuffled by category.
for (const k of Object.keys(pools)) pools[k].sort((a, b) => (b.hand - a.hand) || (rot(a.cat) - rot(b.cat)));
function rot(c) { let h = 0; for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) % 997; return h; }
const days = { ...keep }, prev = { base: null, high: null, summit: null };
let made = 0;
for (let d = FIRST; d < FIRST + DAYS; d++) {
  const today = [], cats = new Set();
  for (const k of ['base', 'high', 'summit']) {
    const pool = pools[k];
    let i = pool.findIndex(x => !cats.has(x.cat) && x.cat !== prev[k]);
    if (i < 0) i = pool.findIndex(x => !cats.has(x.cat));
    if (i < 0) i = 0;
    if (!pool.length) break;
    const x = pool.splice(i, 1)[0]; today.push(x.id); cats.add(x.cat); prev[k] = x.cat;
  }
  if (today.length < 3) { console.log(`ran out of puzzles at day ${d}`); break; }
  days[d] = today; made++;
}
fs.writeFileSync(path.join(C, 'schedule.json'), JSON.stringify({ days }, null, 1));
const last = Math.max(...Object.keys(days).map(Number));
console.log(`planned ${made} three-stage days (${FIRST}-${last}); left over: base ${pools.base.length}, high ${pools.high.length}, summit ${pools.summit.length}`);
