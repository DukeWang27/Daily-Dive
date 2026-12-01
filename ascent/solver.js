// Ascent puzzle analysis, shared by Deeple Studio (browser) and tools/ascent/solve.cjs (Node). See that file for what
// it checks. Needs window.AscentRules.
(function (root) {
  "use strict";
  const R = root.AscentRules;
const FULL = (1 << R.HOLDS) - 1;
  
  function options(p) {
    // Every name a player can commit: the listed name and each listed other name (letter conditions read the name typed).
    const out = [];
    p.answers.forEach((a, ai) => { for (const n of [a.name, ...(a.aliases || [])]) out.push({ ai, name: n, canon: a.name, pop: a.pop || 2, mask: R.mask(p, a, n) }); });
    return out;
  }
  function analyse(p) {
    const issues = [], warn = [];
    if (!Array.isArray(p.conditions) || p.conditions.length !== R.HOLDS) issues.push(`needs exactly ${R.HOLDS} conditions (has ${p.conditions ? p.conditions.length : 0})`);
    for (const c of p.conditions || []) if (!R.TYPES[c.type]) issues.push(`unknown condition type "${c.type}"`);
    const opts = options(p);
    // Per condition: how many answers meet it, and with which other conditions it always coincides.
    const per = (p.conditions || []).map((c, i) => ({ i, text: R.conditionText(c), answers: new Set(opts.filter(o => o.mask >> i & 1).map(o => o.ai)).size, common: new Set(opts.filter(o => o.mask >> i & 1 && o.pop === 1).map(o => o.ai)).size }));
    per.forEach(x => { if (!x.answers) issues.push(`condition ${x.i + 1} (“${x.text}”) is met by no answer`); else if (x.answers < 3) warn.push(`condition ${x.i + 1} (“${x.text}”) is met by only ${x.answers} answer(s)`); });
    for (let i = 0; i < R.HOLDS; i++) for (let j = i + 1; j < R.HOLDS; j++) {
      const a = opts.filter(o => o.mask >> i & 1).map(o => o.ai + ':' + o.name).sort().join('|'), b = opts.filter(o => o.mask >> j & 1).map(o => o.ai + ':' + o.name).sort().join('|');
      if (a && a === b) issues.push(`conditions ${i + 1} and ${j + 1} are met by exactly the same answers (one is redundant)`);
    }
    // Best option per coverage: the most familiar answer with it.
    const byMask = new Map();
    for (const o of opts) { const cur = byMask.get(o.mask); if (!cur || o.pop < cur.pop) byMask.set(o.mask, o); }
    const masks = [...byMask.keys()];
    // Counts of distinct answers per coverage (an answer counted once per coverage even with several names).
    const answersWith = new Map(); for (const o of opts) { if (!answersWith.has(o.mask)) answersWith.set(o.mask, new Set()); answersWith.get(o.mask).add(o.ai); }
    let best = 0, perfect = [], near = [], minPicks = Infinity;
    for (const m of masks) { if (m === FULL) minPicks = 1; }
    for (let x = 0; x < masks.length; x++) for (let y = x; y < masks.length; y++) {
      const m2 = masks[x] | masks[y]; if (m2 === FULL && minPicks > 2) minPicks = 2;
      for (let z = y; z < masks.length; z++) {
        const m3 = m2 | masks[z], b = R.bits(m3); if (b > best) best = b;
        if (m3 === FULL) { if (minPicks > 3) minPicks = 3; perfect.push([masks[x], masks[y], masks[z]]); }
        else if (b === R.HOLDS - 1) near.push([masks[x], masks[y], masks[z]]);
      }
    }
    const show = combo => combo.map(m => byMask.get(m)).map(o => `${o.name}${o.name !== o.canon ? ` (${o.canon})` : ''}`);
    const famil = combo => combo.reduce((t, m) => t + byMask.get(m).pop, 0);
    perfect.sort((a, b) => famil(a) - famil(b)); near.sort((a, b) => famil(a) - famil(b));
    // Distinct perfect solutions counted by answers, not coverages (approximate: product of answers per coverage).
    const perfectCount = perfect.reduce((t, c) => t + c.reduce((u, m) => u * answersWith.get(m).size, 1), 0);
    const commonPerfect = perfect.find(c => c.every(m => [...opts].some(o => o.mask === m && o.pop === 1)));
    const singleBest = Math.max(0, ...masks.map(R.bits));
    // The obvious play: always the familiar answer adding the most new holds.
    let held = 0; const greedy = [];
    const familiar = opts.filter(o => o.pop === 1);
    for (let k = 0; k < R.PICKS; k++) { const pick = familiar.filter(o => !greedy.includes(o.canon)).sort((a, b) => R.bits(b.mask & ~held) - R.bits(a.mask & ~held) || a.pop - b.pop)[0]; if (!pick) break; greedy.push(pick.canon); held |= pick.mask; }
    const greedyScore = R.bits(held);
    if (best < R.HOLDS) issues.push(`no perfect solution: the best possible is ${best} of ${R.HOLDS}`);
    if (minPicks === 1) issues.push('a single answer meets all six conditions');
    if (singleBest >= 5) warn.push(`one answer meets ${singleBest} conditions on its own: may be too easy`);
    if (minPicks === 2) warn.push('two answers can reach the summit (fine as a bonus achievement; check it isn’t the obvious play)');
    if (best === R.HOLDS && !commonPerfect) warn.push('every perfect solution needs at least one less familiar answer');
    if (greedyScore === R.HOLDS) warn.push('the obvious greedy play with familiar answers reaches the summit: little strategy');
    if ((p.answers || []).length < 40) warn.push(`small answer bank (${(p.answers || []).length}): valid answers may be missing`);
    return {
      id: p.id, category: p.category, conditions: per, answers: (p.answers || []).length, names: opts.length,
      best, summit: best === R.HOLDS, minPicks: minPicks === Infinity ? null : minPicks, perfectCombos: perfectCount,
      perfectExamples: perfect.slice(0, 5).map(show), nearExamples: near.slice(0, 3).map(show), commonPerfect: commonPerfect ? show(commonPerfect) : null,
      singleBest, greedy: { picks: greedy, holds: greedyScore }, issues, warnings: warn, ok: !issues.length,
    };
  }
  
  // What a scheduled day needs, from a puzzle: the public part the game is sent (category, rule, condition wording and
  // every name it can recognise, numbered most familiar first, with no masks), every name with its mask (kept on the
  // server, revealed one committed pick at a time), and the verified solutions for the reveal.
  // A bare word people use for more than one answer ("Hockey" is ice hockey to many players and field hockey to
  // others): it gets credit for every reading, judged on the facts of each reading and the letters of the word typed.
  const AMBIGUOUS = { hockey: ["Ice hockey", "Field hockey"], congo: ["Democratic Republic of the Congo", "Republic of the Congo"], climbing: ["Sport climbing", "Rock climbing"] };
  function ambiguous(p, n) {
    const readings = AMBIGUOUS[String(n).toLowerCase()]; if (!readings) return 0;
    return readings.reduce((t, c) => { const o = p.answers.find(x => x.name === c); return o ? t | R.mask(p, o, n) : t; }, 0);
  }
  function publishable(p) {
    const order = p.answers.map((a, i) => ({ a, i })).sort((x, y) => (x.a.pop || 2) - (y.a.pop || 2) || String(x.a.name).localeCompare(String(y.a.name)));
    const names = [], pub = [];
    order.forEach(({ a }, k) => { const id = k + 1; for (const n of [a.name, ...(a.aliases || [])]) { names.push({ answer_id: id, name: n, canon: a.name, mask: R.mask(p, a, n) | ambiguous(p, n) }); pub.push(n === a.name ? [id, n] : [id, n, a.name]); /* compact: [answer_id, name, canonical name if different] */ } });
    const r = analyse(p);
    return {
      public: { category: p.category, category_rule: p.category_rule || "", conditions: p.conditions.map(c => ({ text: R.conditionText(c) })), names: pub, title: p.title || p.category },
      names, analysis: r,
      solutions: { perfect: r.perfectExamples, near: r.nearExamples, familiar: r.commonPerfect, minPicks: r.minPicks, count: r.perfectCombos, best: r.best },
    };
  }
  root.AscentSolver = { analyse, options, publishable };
})(typeof window !== "undefined" ? window : globalThis);
