// Builds Ascent days from the private puzzles (content/ascent/puzzles) and schedule (content/ascent/schedule.json:
// { "days": { "1": "asc-007", ... } }):
//   content/ascent/build/days/<n>.json   the whole day (public part, names with masks, solutions) for the offline and
//                                        playtest builds, which score in the browser
//   content/ascent/build/sql/day_<n>.sql loads the puzzle version and schedules the day in the database (same effect as
//                                        Deeple Studio's Schedule button)
//   node tools/ascent/build.cjs
const fs = require('fs'), path = require('path');
const W = require('./load.cjs')('rules.js', 'solver.js');
const ROOT = path.join(__dirname, '..', '..'), C = path.join(ROOT, 'content', 'ascent');
const sched = JSON.parse(fs.readFileSync(path.join(C, 'schedule.json'), 'utf8')).days;
const outD = path.join(C, 'build', 'days'), outS = path.join(C, 'build', 'sql');
fs.mkdirSync(outD, { recursive: true }); fs.mkdirSync(outS, { recursive: true });
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
// A schedule entry is one puzzle id (a one-stage day) or a list of up to three (Base Camp, High Camp, Summit).
// Optional: node tools/ascent/build.cjs <first-day> <last-day> builds only that range (the database keeps ~60 days ahead).
const [from, to] = [+process.argv[2] || 1, +process.argv[3] || Infinity];
let n = 0;
for (const [day, entry] of Object.entries(sched)) {
  if (+day < from || +day > to) continue;
  const ids = Array.isArray(entry) ? entry : [entry];
  const parts = ids.map(id => { const p = JSON.parse(fs.readFileSync(path.join(C, 'puzzles', id + '.json'), 'utf8')); return { id, p, pub: W.AscentSolver.publishable(p) }; });
  if (parts.some(x => !x.pub.analysis.summit)) { console.log(`day ${day}: a stage is NOT SOLVABLE, skipped`); continue; }
  const stagesJson = parts.map((x, k) => ({ stage: k + 1, puzzle: x.pub.public, masks: Object.fromEntries(x.pub.names.map(y => [y.name, [y.answer_id, y.name, y.mask]])), solutions: x.pub.solutions }));
  fs.writeFileSync(path.join(outD, `${day}.json`), JSON.stringify({ day: +day, puzzle: stagesJson[0].puzzle, masks: stagesJson[0].masks, solutions: stagesJson[0].solutions, stages: stagesJson }));
  const sql = [`-- Ascent day ${day}: ${ids.join(', ')} (${parts.map(x => x.p.category).join(' / ')}). Built by tools/ascent/build.cjs. Safe to run again.`, 'begin;',
    `do $$ begin if ${day} <= private.ascent_latest_day() then raise exception 'day ${day} has already begun: not changed'; end if; end $$;`,
    `delete from public.ascent_days where day = ${day};`];
  parts.forEach(({ id, p, pub }, k) => {
    const stage = k + 1;
    sql.push(`insert into public.ascent_puzzles (id, version, data, note) select ${q(id)}, coalesce(max(version), 0) + 1, ${q(JSON.stringify(p))}::jsonb, 'loaded by build.cjs' from public.ascent_puzzles where id = ${q(id)} having not exists (select 1 from public.ascent_puzzles where id = ${q(id)} and data = ${q(JSON.stringify(p))}::jsonb);`,
      `insert into public.ascent_days (day, stage, puzzle_id, version, public, solutions) select ${day}, ${stage}, ${q(id)}, max(version), ${q(JSON.stringify(pub.public))}::jsonb, ${q(JSON.stringify(pub.solutions))}::jsonb from public.ascent_puzzles where id = ${q(id)};`,
      `insert into public.ascent_names (day, stage, key, answer_id, name, mask, canon) select ${day}, ${stage}, private.norm(x->>0), (x->>1)::int, x->>0, (x->>2)::int, (x->>3)::boolean from jsonb_array_elements(${q(JSON.stringify(pub.names.map(x => [x.name, x.answer_id, x.mask, x.name === x.canon])))}::jsonb) x where private.norm(x->>0) <> '' on conflict (day, stage, key) do nothing;`);
  });
  sql.push('commit;');
  fs.writeFileSync(path.join(outS, `day_${String(day).padStart(3, '0')}.sql`), sql.join('\n') + '\n'); n++;
}
console.log(`built ${n} Ascent days into content/ascent/build`);
