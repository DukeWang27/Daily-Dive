// "Did you mean ...?" for a description instead of a name (clue words from tools/content/clues.py): one fitting answer
// is asked about, several are suggested (best known first), wrong answers that only share a word are never offered.
//   node tests/answers/clues.cjs        (needs the private clue file for e-slow-build; skips without it)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), QF = path.join(ROOT, 'content', 'questions', 'e-slow-build.json'), KF = path.join(ROOT, 'content', 'curated', 'clues', 'e-slow-build.json');
if (!fs.existsSync(QF) || !fs.existsSync(KF)) { console.log('no private clue data here: skipped'); process.exit(0); }
global.window = {}; global.localStorage = { getItem: () => null, setItem: () => {} };
require('../../validate.js'); const V = window.IcebergValidate; V.setRealWords(fs.readFileSync(path.join(ROOT, 'realwords.txt'), 'utf8'));
const q = JSON.parse(fs.readFileSync(QF)), K = JSON.parse(fs.readFileSync(KF));
const P = V.prepare({ key: q.id, prompt: q.prompt, answers: q.answers.map(a => ({ a: a.a, al: a.al || [], s: a.p, k: K[a.a] })), notIn: q.notIn || [] });
let pass = 0, fail = 0; const ok = (n, c, x) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (x ? '  [' + x + ']' : '')); } };
const j = t => V.judge(t, P, null);
for (const [t, a] of [['gaudi', 'Sagrada Família'], ['the one designed by gaudi', 'Sagrada Família'], ['the cathedral in cologne', 'Cologne Cathedral'], ['the one in paris', 'Notre-Dame de Paris'], ['michelangelo', "St Peter's Basilica"], ['chinese wall', 'Great Wall of China']])
  { const r = j(t); ok(`"${t}" asks: did you mean ${a}?`, r.status === 'confirm' && r.row.a === a, `${r.status} ${r.row && r.row.a}`); }
{ const r = j('spanish'); ok('"spanish" suggests the best-known Spanish answers, Sagrada Família first', r.status === 'pending' && r.suggest && r.suggest[0] === 'Sagrada Família' && r.suggest.length <= 3, JSON.stringify(r.suggest)); }
{ const r = j('that church in barcelona'); ok('"that church in barcelona" suggests the Barcelona answers', r.suggest && r.suggest.includes('Sagrada Família'), JSON.stringify(r.suggest)); }
for (const t of ['banana', 'big building', 'old building', 'red panda'])
  { const r = j(t); ok(`"${t}" offers nothing`, r.status !== 'confirm' && r.status !== 'ok' && !r.suggest, `${r.status} ${r.suggest}`); }
{ const r = j('sagrada'); ok('a real name still counts at once', r.status === 'ok' && r.row.a === 'Sagrada Família'); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
