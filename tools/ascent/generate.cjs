// Generates Ascent puzzles from the verified facts already in the hand-made puzzles.
// For each category it merges the facts of every puzzle on that category's answer list (keeping only answers present
// in all of them, so no fact is guessed), then tries combinations of 3-4 facts and 2-3 letter conditions. Each
// candidate goes through the same solver as the hand-made puzzles; only those that pass every quality rule are kept,
// sorted into easy (Base Camp), medium (High Camp) and hard (Summit). Generated puzzles say so in their notes, and an
// editor can review, edit or replace any of them in Deeple Studio.
//   node tools/ascent/generate.cjs
const fs = require('fs'), path = require('path');
const W = require('./load.cjs')('rules.js', 'solver.js');
const { analyse } = W.AscentSolver, R = W.AscentRules;
const DIR = path.join(__dirname, '..', '..', 'content', 'ascent', 'puzzles');
const CAPS = { easy: 35, medium: 40, hard: 80 };   // per category
const SKIP = new Set(['English words']);              // banks of ~22,000 names: too large to schedule hundreds of
const norm = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pickN = (arr, n) => { const a = arr.slice(), out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; };

const hand = fs.readdirSync(DIR).filter(f => /^asc-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
const byCat = new Map(); for (const p of hand) { if (SKIP.has(p.category)) continue; if (!byCat.has(p.category)) byCat.set(p.category, []); byCat.get(p.category).push(p); }
const existing = new Set(hand.map(p => p.conditions.map(c => JSON.stringify(c)).sort().join('|')));

const LETTERS = [
  ...'SCBMPTADRGLKH'.split('').map(l => ({ type: 'starts_with', letters: l.toLowerCase() })),
  ...'AENRSYOT'.split('').map(l => ({ type: 'ends_with', letters: l.toLowerCase() })),
  ...'ZXJKVWQ'.split('').map(l => ({ type: 'contains', letters: l.toLowerCase() })),
  ...[7, 8, 9, 10].map(n => ({ type: 'length_min', n })), ...[4, 5, 6].map(n => ({ type: 'length_max', n })),
  { type: 'double_letter' }, { type: 'words_min', n: 2 }, { type: 'vowels_min', n: 4 }, { type: 'same_ends' }, { type: 'lacks', letters: 'e' }, { type: 'lacks', letters: 'a' },
];

const out = { easy: [], medium: [], hard: [] };
for (const [cat, ps] of byCat) {
  // The answers every puzzle of this category shares (by name), with every fact from every puzzle, namespaced by puzzle.
  const keyed = ps.map(p => new Map(p.answers.map(a => [norm(a.name), a])));
  const common = [...keyed[0].keys()].filter(k => keyed.every(m => m.has(k)));
  const facts = []; ps.forEach(p => p.conditions.forEach(c => { if (c.type === 'fact') facts.push({ src: p.id, key: c.key, text: c.text }); }));
  const answers = common.map(k => {
    const base = keyed[0].get(k), merged = { name: base.name, pop: base.pop || 2, facts: {}, sources: {} };
    const aliases = new Set(); keyed.forEach(m => (m.get(k).aliases || []).forEach(x => aliases.add(x))); if (aliases.size) merged.aliases = [...aliases];
    ps.forEach((p, i) => { const a = keyed[i].get(k); for (const f of facts.filter(f => f.src === p.id)) { if (a.facts && a.facts[f.key] === true) { merged.facts[`${p.id}:${f.key}`] = true; const s = a.sources && !Array.isArray(a.sources) ? a.sources[f.key] : Array.isArray(a.sources) ? a.sources[0] : null; if (s) merged.sources[`${p.id}:${f.key}`] = s; } } });
    if (!Object.keys(merged.sources).length) delete merged.sources;
    return merged;
  });
  const usable = facts.filter(f => answers.filter(a => a.facts[`${f.src}:${f.key}`]).length >= 6);
  if (usable.length < 3 || answers.length < 30) { console.log(`${cat}: skipped (${usable.length} usable facts, ${answers.length} shared answers)`); continue; }
  const got = { easy: 0, medium: 0, hard: 0 }, seen = new Set();
  for (let t = 0; t < 30000 && (got.easy < CAPS.easy || got.medium < CAPS.medium || got.hard < CAPS.hard); t++) {
    const nf = usable.length >= 4 && rnd() < .5 ? 4 : 3, fs4 = pickN(usable, nf), ls = pickN(LETTERS, 6 - nf);
    if (new Set(ls.map(l => l.type)).size < ls.length && ls.filter(l => l.type === 'starts_with').length > 1) continue;
    const conditions = [...fs4.map(f => ({ type: 'fact', key: `${f.src}:${f.key}`, text: f.text })), ...ls].sort(() => rnd() - .5);
    const sig = conditions.map(c => JSON.stringify(c)).sort().join('|'); if (seen.has(sig) || existing.has(sig)) continue; seen.add(sig);
    const p = { id: 'x', category: cat, category_rule: ps[0].category_rule, conditions, answers };
    const r = analyse(p);
    if (!r.ok || r.minPicks !== 3 || r.singleBest > 3 || !r.commonPerfect || r.conditions.some(c => c.answers < 6)) continue;
    const famCount = r.perfectExamples.length;
    let diff = null;
    if (r.greedy.holds === 6 && r.perfectCombos >= 120) diff = 'easy';
    else if (r.greedy.holds <= 5 && r.perfectCombos >= 100 && r.perfectCombos <= 2500) diff = 'medium';
    else if (r.greedy.holds <= 5 && r.perfectCombos < 100) diff = 'hard';
    if (!diff || got[diff] >= CAPS[diff] || !famCount) continue;
    got[diff]++;
    out[diff].push({ ...p, difficulty: diff, notes: `Generated by tools/ascent/generate.cjs from the verified facts of ${ps.map(x => x.id).join(', ')}. Solver: ${r.perfectCombos} perfect combinations; familiar route ${r.commonPerfect.join(' + ')}; greedy familiar play ${r.greedy.holds}/6. Review in Deeple Studio before it runs if you can.` });
  }
  console.log(`${cat}: easy ${got.easy}, medium ${got.medium}, hard ${got.hard}`);
}
// Write them: gen-<difficulty>-NNNN.json.
for (const f of fs.readdirSync(DIR).filter(f => /^gen-/.test(f))) fs.unlinkSync(path.join(DIR, f));
let n = 0;
for (const [diff, list] of Object.entries(out)) list.forEach((p, i) => { const id = `gen-${diff}-${String(i + 1).padStart(4, '0')}`; fs.writeFileSync(path.join(DIR, id + '.json'), JSON.stringify({ ...p, id })); n++; });
console.log(`\n${n} generated puzzles: easy ${out.easy.length}, medium ${out.medium.length}, hard ${out.hard.length}`);
