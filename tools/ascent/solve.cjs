// Ascent puzzle checker. For a puzzle (content/ascent/puzzles/<id>.json, or any file in that format) it proves what is
// possible with three picks and flags puzzles that are broken or dull:
//   - every condition can be met by some answer, and no two conditions are the same in disguise;
//   - the best score with three picks, whether the summit can be reached, and the fewest picks that reach it;
//   - how many different perfect combinations exist, and whether one uses only well-known answers;
//   - whether a single answer does too much (a puzzle one obvious answer solves is not a puzzle);
//   - whether the obvious greedy play (always take the answer that adds the most) reaches the top (if it always does,
//     there is no strategy), and representative optimal and near-optimal combinations.
// Each answer's coverage is a 6-bit mask, so all three-pick combinations of distinct coverages (at most 64^3) are
// checked exactly: no sampling, no guessing.
//   node tools/ascent/solve.cjs content/ascent/puzzles/*.json [--json]
const fs = require('fs'), path = require('path');
const W = require('./load.cjs')('rules.js', 'solver.js');
const { analyse, options } = W.AscentSolver, R = W.AscentRules;
module.exports = { analyse, options };


if (require.main === module) {
  const files = process.argv.slice(2).filter(f => !f.startsWith('--')), asJson = process.argv.includes('--json');
  const all = [];
  for (const f of files) { const p = JSON.parse(fs.readFileSync(f, 'utf8')); const r = analyse(p); all.push(r);
    if (asJson) continue;
    console.log(`\n${r.id} · ${r.category} · ${r.answers} answers (${r.names} names) · best ${r.best}/6 · summit ${r.summit ? `yes, fewest picks ${r.minPicks}, ${r.perfectCombos} perfect combinations` : 'NO'}`);
    r.conditions.forEach(c => console.log(`   ${c.i + 1}. ${c.text}: ${c.answers} answers (${c.common} familiar)`));
    if (r.commonPerfect) console.log('   familiar perfect:', r.commonPerfect.join(' + '));
    if (r.perfectExamples.length) console.log('   perfect e.g.:', r.perfectExamples.slice(0, 3).map(x => x.join(' + ')).join(' | '));
    console.log(`   greedy familiar play: ${r.greedy.picks.join(', ')} -> ${r.greedy.holds}/6; one answer covers at most ${r.singleBest}`);
    r.issues.forEach(x => console.log('   ISSUE: ' + x)); r.warnings.forEach(x => console.log('   note: ' + x));
  }
  if (asJson) console.log(JSON.stringify(all, null, 1));
  else console.log(`\n${all.filter(r => r.ok).length} of ${all.length} puzzles pass`);
}
