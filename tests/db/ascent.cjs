// Ascent's server rules on a real PostgreSQL database, every call made as the game's public key would make it.
//   sh tests/db/setup.sh && node tests/db/ascent.cjs
// Covers: picks committed once and in order, scoring (each hold once), no preview of masks, finishing, the summit,
// statistics from real results with ties, reveal and friends only after finishing, practice never showing an open
// day, guest -> account claim, rankings with ties, and Deeple Studio refusing anyone who isn't an admin.
const { Client } = require('../node_modules/pg');
const fs = require('fs'), path = require('path');
const DB = process.env.ICEBERG_TEST_DB || 'icetest';
const R = []; let fails = 0;
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); if (!cond) fails++; };
const W = require('../../tools/ascent/load.cjs')('rules.js', 'solver.js');

(async () => {
  const db = new Client({ host: '/var/run/postgresql', user: 'postgres', database: DB }); await db.connect();
  const admin = (sql, p) => db.query(sql, p).then(r => r.rows);
  const as = async (who, sql, p = []) => {
    await db.query('begin');
    try { await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(who ? { sub: who, role: 'authenticated' } : { role: 'anon' })]); await db.query(`set local role ${who ? 'authenticated' : 'anon'}`);
      const r = await db.query(sql, p); await db.query('commit'); return r.rows; } catch (e) { await db.query('rollback'); throw e; }
  };
  const rpc = async (who, fn, args = {}) => { const k = Object.keys(args); const rows = await as(who, `select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) as v`, k.map(x => typeof args[x] === 'object' && args[x] !== null ? JSON.stringify(args[x]) : args[x])); return rows[0].v; };
  const fails_with = async (fn, want) => { try { await fn(); return false; } catch (e) { return new RegExp(want).test(e.message); } };
  const user = async name => { const [u] = await admin(`insert into auth.users (email) values ($1) returning id`, [name.toLowerCase() + '@ascent.test']); await rpc(u.id, 'claim_profile', { p_username: name }); return u.id; };
  // Ascent's calendar: make today (UTC) day n.
  const setDay = n => admin(`update public.game_config set value = ((now() at time zone 'UTC')::date - $1::int)::text where key = 'ascent_launch'`, [n - 1]);

  await admin(`truncate auth.users cascade`); await admin(`truncate public.ascent_picks, public.ascent_results, public.ascent_disputes, public.ascent_days, public.ascent_names, public.ascent_puzzles, private.admins, private.audit_log`);
  await admin(`truncate public.rate_log, public.username_holds`).catch(() => {});
  const [ann, bo, cat, dev] = [await user('Ann'), await user('Bo_'), await user('Cat'), await user('Dex')];
  await admin(`insert into public.friendships (a, b, status) values ($1, $2, 'accepted')`, ann < bo ? [ann, bo] : [bo, ann]).catch(async () => admin(`insert into public.friendships (a, b, status, requested_by) values ($1, $2, 'accepted', $1)`, ann < bo ? [ann, bo] : [bo, ann]));

  // ---------- Studio: only admins ----------
  const puzzle = JSON.parse(fs.readFileSync(path.join(__dirname, '../../content/ascent/puzzles/example-animals.json'), 'utf8'));
  ok('Studio: a visitor is refused', await fails_with(() => rpc(null, 'studio_ascent_save', { p_id: 'x-1', p_data: puzzle }), 'not_admin|permission denied'));
  ok('Studio: a signed-in player who is not an admin is refused', await fails_with(() => rpc(ann, 'studio_ascent_save', { p_id: 'x-1', p_data: puzzle }), 'not_admin'));
  ok('Studio: whoami says not an admin', (await rpc(ann, 'studio_whoami')).admin === false);
  await admin(`insert into private.admins (user_id) values ($1)`, [dev]);
  ok('Studio: whoami says admin for an admin', (await rpc(dev, 'studio_whoami')).admin === true);
  const v1 = await rpc(dev, 'studio_ascent_save', { p_id: 'example-animals', p_data: puzzle, p_note: 'first' });
  const v2 = await rpc(dev, 'studio_ascent_save', { p_id: 'example-animals', p_data: { ...puzzle, notes: 'edited' }, p_note: 'second' });
  ok('Studio: each save is a new version (nothing overwritten)', v1 === 1 && v2 === 2);
  ok('Studio: a puzzle needs six conditions', await fails_with(() => rpc(dev, 'studio_ascent_save', { p_id: 'bad', p_data: { ...puzzle, conditions: puzzle.conditions.slice(0, 5) } }), 'needs_six'));
  const got = await rpc(dev, 'studio_ascent_get', { p_id: 'example-animals' });
  ok('Studio: versions listed', (got.versions || []).length === 2);
  const pub = W.AscentSolver.publishable(puzzle);
  await admin(`update private.ascent_config set v = 100 where k = 'timed_from'`);   // the three-pick rules first; the timed rules at the end
  await setDay(1);
  ok('Studio: a day that has begun cannot be scheduled', await fails_with(() => rpc(dev, 'studio_ascent_schedule', { p_day: 1, p_id: 'example-animals', p_version: 1, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions }), 'day_already_begun'));
  await setDay(-5);   // launch is in the future: day 1 hasn't begun
  ok('Ascent before launch: no day is served', (await rpc(null, 'ascent_day', { p_day: 1 })) === null);
  await rpc(dev, 'studio_ascent_schedule', { p_day: 1, p_id: 'example-animals', p_version: 1, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions });
  await rpc(dev, 'studio_ascent_schedule', { p_day: 2, p_id: 'example-animals', p_version: 2, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions });
  ok('Studio: schedule list shows both days', (await rpc(dev, 'studio_ascent_schedule_list')).days.length === 2);
  ok('Studio: every change is in the audit log', (await rpc(dev, 'studio_audit', { p_limit: 50 })).length >= 4);
  ok('Studio: audit log refused to a player', await fails_with(() => rpc(ann, 'studio_audit', { p_limit: 5 }), 'not_admin'));
  ok('Tables: players cannot read the masks directly', await fails_with(() => as(ann, `select * from public.ascent_names limit 1`), 'permission denied'));
  ok('Tables: players cannot write results directly', await fails_with(() => as(ann, `insert into public.ascent_results (day, player, holds, altitude, picks_used, summit) values (1, $1, 6, 6000, 1, true)`, [ann]), 'permission denied'));

  // ---------- Playing ----------
  await setDay(1);
  const d = await rpc(null, 'ascent_day', { p_day: 1 });
  ok('Day 1 is served once it begins, without masks or facts', d && d.puzzle.conditions.length === 6 && !JSON.stringify(d).includes('"mask"') && !JSON.stringify(d).includes('facts'));
  ok('A future day is not served', (await rpc(null, 'ascent_day', { p_day: 3 })) === null);
  const G = 'guest-abc123';
  ok('Unknown name: refused, no pick used', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 1, p_name: 'Unicorn' }), 'unknown_name') && (await rpc(null, 'ascent_progress', { p_day: 1, p_player: G })).picks.length === 0);
  ok('Picks go in order', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 2, p_name: 'Zebra' }), 'wrong_slot'));
  let p = await rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 1, p_name: 'the swordfish' });
  ok('Pick 1 Swordfish: three holds, +3,000 m', p.gain === 3000 && p.fresh === p.mask && !p.done, JSON.stringify(p));
  ok('The same pick slot cannot be played twice (no take-backs)', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 1, p_name: 'Zebra' }), 'wrong_slot'));
  ok('The same answer cannot be used twice', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 2, p_name: 'SWORDFISH' }), 'already_picked'));
  p = await rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 2, p_name: 'Shark' });
  ok('Pick 2 Shark: only already-secured holds, +0 m, still uses the pick', p.gain === 0 && p.fresh === 0 && p.slot === 2);
  ok('Reveal refused before finishing', await fails_with(() => rpc(null, 'ascent_reveal', { p_day: 1, p_player: G }), 'finish_first'));
  p = await rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 3, p_name: 'Kingfisher' });
  ok('Pick 3 Kingfisher: +2,000 m (its 7+ letters already held), expedition done', p.gain === 2000 && p.done && p.held === (21 | 56));
  const prog = await rpc(null, 'ascent_progress', { p_day: 1, p_player: G });
  ok('Progress: three picks, done', prog.done && prog.picks.length === 3);
  ok('After finishing, no more picks', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 1, p_player: G, p_slot: 3, p_name: 'Zebra' }), 'already_finished'));
  const rv = await rpc(null, 'ascent_reveal', { p_day: 1, p_player: G });
  ok('Reveal after finishing: perfect solutions and every listed answer with its mask', rv.solutions.perfect.length > 0 && rv.answers.length === puzzle.answers.length);

  // Ann reaches the summit in two? Swordfish + Kingfisher = 5 holds; she uses Zebra for the summit in three.
  for (const [i, n] of ['Swordfish', 'Zebra', 'Kingfisher'].entries()) p = await rpc(ann, 'ascent_pick', { p_day: 1, p_player: 'ignored-for-accounts', p_slot: i + 1, p_name: n });
  ok('Summit: 6 holds, 6,000 m', p.held === 63 && p.done);
  // Bo: 4 holds; Cat: 5 holds, ends at 2 picks? No: only three picks or the summit end it.
  for (const [i, n] of ['Shark', 'Eagle', 'Tiger'].entries()) await rpc(bo, 'ascent_pick', { p_day: 1, p_player: 'x-x-x-x-x', p_slot: i + 1, p_name: n });
  const ra = await as(ann, `select altitude, summit from public.ascent_results where day = 1`);
  ok('A player can read only their own results row', ra.length === 1 && ra[0].summit === true);
  const st = await rpc(null, 'ascent_stats', { p_day: 1, p_altitude: 5000 });
  ok('Stats: from real finished expeditions (n = 3)', st.n === 3 && st.hist.reduce((a, b) => a + b, 0) === 3, JSON.stringify(st));
  ok('Stats: 5,000 m beats players strictly below it; ties reported separately', Math.round(st.below_pct) === 33 && Math.round(st.tied_pct) === 33);
  ok('Stats: summit share 33.3%', +st.summit_pct === 33.3);
  ok('Friends: refused before finishing', await fails_with(() => rpc(cat, 'ascent_friends', { p_day: 1 }), 'finish_first'));
  const fr = await rpc(ann, 'ascent_friends', { p_day: 1 });
  ok('Friends: after finishing, friends only', fr.length === 1 && fr[0].username === 'Bo_');
  const rk = await rpc(null, 'ascent_ranking', { p_day: 1, p_scope: 'global' });
  ok('Ranking: accounts only, highest first', rk.length === 2 && rk[0].username === 'Ann' && rk[0].place === 1);

  // Ties share a place.
  for (const [i, n] of ['Swordfish', 'Zebra', 'Kingfisher'].entries()) await rpc(cat, 'ascent_pick', { p_day: 1, p_player: 'x-x-x-x-x', p_slot: i + 1, p_name: n });
  const rk2 = await rpc(null, 'ascent_ranking', { p_day: 1, p_scope: 'global' });
  ok('Ranking: equal altitudes share a place (no time tiebreak)', rk2.filter(x => x.place === 1).length === 2);

  // Guest -> account.
  const G2 = 'guest-zzz999';
  for (const [i, n] of ['Otter', 'Sparrow', 'Tiger'].entries()) await rpc(null, 'ascent_pick', { p_day: 1, p_player: G2, p_slot: i + 1, p_name: n });
  const newbie = await user('Eve');
  ok('Claim: a guest expedition moves to the new account', (await rpc(newbie, 'ascent_claim', { p_player: G2 })) === 1 && (await rpc(newbie, 'ascent_progress', { p_day: 1, p_player: G2 })).done);
  ok('Claim: an account that already played keeps its own result (no double)', (await rpc(ann, 'ascent_claim', { p_player: G })) === 0);

  // Practice (replaying a day) is for admins only, and only days that have ended everywhere.
  const refused = async (who, fn, args) => { try { await rpc(who, fn, args); return false; } catch (e) { return true; } };
  ok('Practice: a guest cannot replay a day', await refused(null, 'ascent_practice', { p_day: 1 }) && await refused(null, 'ascent_practice_days'));
  ok('Practice: a signed-in player who is not an admin cannot replay a day', await refused(ann, 'ascent_practice', { p_day: 1 }) && await refused(ann, 'ascent_practice_days'));
  ok('Practice: an open day is not available', (await rpc(dev, 'ascent_practice', { p_day: 1 })) === null && (await rpc(dev, 'ascent_practice', { p_day: 2 })) === null);
  await setDay(3);
  const pr = await rpc(dev, 'ascent_practice', { p_day: 1 });
  ok('Practice: an admin can replay a past day, with masks', pr && Object.keys(pr.masks).length >= puzzle.answers.length);
  { const oldest = (await admin(`select private.ascent_oldest_open_day() v`))[0].v; ok('Practice: the list never includes an open day (by the server clock)', (await rpc(dev, 'ascent_practice_days')).every(x => x.day < oldest)); }
  ok('Reveal: an ended day is open to everyone', !!(await rpc(null, 'ascent_reveal', { p_day: 1, p_player: 'nobody-111' })));

  // Disputes.
  await rpc(null, 'ascent_dispute', { p_day: 3, p_player: G, p_text: 'Narwhal' });
  ok('Disputes: a missing answer is recorded for the editors', (await rpc(dev, 'studio_ascent_disputes', { p_status: 'open' })).some(x => x.text === 'Narwhal'));
  ok('Metrics: refused to players, available to admins', await fails_with(() => rpc(ann, 'studio_ascent_metrics'), 'not_admin') && !!(await rpc(dev, 'studio_ascent_metrics')));

  // Admins play any day, past or upcoming; nobody else can see an upcoming one.
  ok('Admin play: a guest is refused', await fails_with(() => rpc(null, 'admin_ascent_day', { p_day: 2 }), 'not_admin|permission denied'));
  ok('Admin play: a player who is not an admin is refused', await fails_with(() => rpc(ann, 'admin_ascent_day', { p_day: 2 }), 'not_admin'));
  await setDay(1);
  const up = await rpc(dev, 'admin_ascent_day', { p_day: 2 });
  ok('Admin play: an admin gets an upcoming day with its masks', up && up.day === 2 && Object.keys(up.masks).length >= 9);
  const list = await rpc(dev, 'admin_ascent_days');
  const latest = (await admin(`select private.ascent_latest_day() v`))[0].v, oldest = (await admin(`select private.ascent_oldest_open_day() v`))[0].v;
  const want = d => d < oldest ? 'past' : d <= latest ? 'today' : 'upcoming';
  ok('Admin play: the list marks each day past, today or upcoming (by the server clock)', list.length >= 2 && list.every(d => d.state === want(d.day)), JSON.stringify(list.map(d => d.day + ':' + d.state)));
  ok('Admin play: playing stores nothing (no results written)', (await admin(`select count(*)::int n from public.ascent_results where day = 2`))[0].n === 0);
  // Three-stage expeditions: Base Camp, High Camp, Summit on one day; three picks per stage; 500 m a hold.
  await setDay(-10);
  for (const st of [1, 2, 3]) await rpc(dev, 'studio_ascent_schedule_stage', { p_day: 5, p_stage: st, p_id: 'example-animals', p_version: 1, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions });
  await setDay(5);
  const d5 = await rpc(null, 'ascent_day', { p_day: 5 });
  ok('Stages: a day serves three stages in order', d5.stages.length === 3 && d5.stages.map(x => x.stage).join() === '1,2,3');
  const G3 = 'guest-stage3';
  ok('Stages: a pick from a later stage is refused', await fails_with(() => rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 4, p_name: 'Zebra' }), 'wrong_slot'));
  let s1 = await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 1, p_name: 'Swordfish' });
  ok('Stages: 500 m a hold on a three-stage day', s1.gain === 1500 && s1.stage === 1 && s1.next === 2);
  await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 2, p_name: 'Zebra' });
  s1 = await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 3, p_name: 'Kingfisher' });
  ok('Stages: Base Camp summit hands over to High Camp (pick 4)', s1.stage_done && s1.next === 4 && !s1.done);
  // High Camp summit in two picks? Not possible here; play three, then Summit stage.
  for (const [i, n] of ['Shark', 'Eagle', 'Tiger'].entries()) s1 = await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 4 + i, p_name: n });
  ok('Stages: after three High Camp picks the Summit stage opens (pick 7)', s1.next === 7 && !s1.done);
  ok('Stages: the same answer may be used again in a new stage', !!(await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 7, p_name: 'Swordfish' })));
  await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 8, p_name: 'Zebra' });
  s1 = await rpc(null, 'ascent_pick', { p_day: 5, p_player: G3, p_slot: 9, p_name: 'Kingfisher' });
  const r5 = (await admin(`select holds, altitude, picks_used, summit, stages from public.ascent_results where day = 5 and player = 'g:guest-stage3'`))[0];
  ok('Stages: the expedition ends after the Summit stage with the total altitude', s1.done && r5 && r5.holds === 6 + 4 + 6 && r5.altitude === 16 * 500 && r5.picks_used === 9 && r5.summit === false && r5.stages === 3, JSON.stringify(r5));
  const st5 = await rpc(null, 'ascent_stats', { p_day: 5, p_altitude: 7500 });
  ok('Stages: statistics cover 0-18 holds', st5.hist.length === 19 && st5.per_hold === 500);
  // Timed expeditions (0020): a clock per camp, any number of answers, seconds left carry over.
  await setDay(-10);
  for (const st of [1, 2, 3]) await rpc(dev, 'studio_ascent_schedule_stage', { p_day: 6, p_stage: st, p_id: 'example-animals', p_version: 1, p_public: pub.public, p_names: pub.names, p_solutions: pub.solutions });
  await admin(`update private.ascent_config set v = 6 where k = 'timed_from'`);
  await setDay(6);
  const T = 'guest-timed1', tp = (st, n) => rpc(null, 'ascent_pick', { p_day: 6, p_player: T, p_slot: st, p_name: n });
  ok('Timed: the day says it is timed, 60 s a camp', (await rpc(null, 'ascent_day', { p_day: 6 })).timed === true && (await rpc(null, 'ascent_day', { p_day: 6 })).stage_ms === 60000);
  ok('Timed: earlier days keep the three-pick rules', (await rpc(null, 'ascent_day', { p_day: 5 })).timed === false);
  ok('Timed: no answers before the clock starts', await fails_with(() => tp(1, 'Swordfish'), 'not_started'));
  let ck = await rpc(null, 'ascent_stage_start', { p_day: 6, p_player: T });
  ok('Timed: starting Base Camp gives a minute', ck.stage === 1 && ck.stages[0].left_ms > 58000 && ck.stages[0].left_ms <= 60000, JSON.stringify(ck));
  ok('Timed: starting again resumes the same clock (no fresh minute)', (await rpc(null, 'ascent_stage_start', { p_day: 6, p_player: T })).stages.length === 1);
  let t1 = await tp(1, 'Swordfish');
  ok('Timed: an answer takes every open hold it meets', t1.gain === 1500 && t1.stored === true && !t1.stage_done);
  t1 = await tp(1, 'Shark');
  ok('Timed: an answer that meets nothing open costs nothing and is not stored', t1.gain === 0 && t1.stored === false && (await admin(`select count(*)::int n from public.ascent_picks where day = 6 and player = 'g:guest-timed1'`))[0].n === 1);
  ok('Timed: the same answer twice in a camp is refused', await fails_with(() => tp(1, 'Swordfish'), 'already_picked'));
  ok('Timed: an answer for another camp is refused', await fails_with(() => tp(2, 'Zebra'), 'wrong_stage'));
  await tp(1, 'Zebra'); t1 = await tp(1, 'Kingfisher');
  ok('Timed: six holds end the camp with seconds banked', t1.stage_done && !t1.done && t1.clock.stage === 2 && t1.clock.stages[0].bank_ms > 50000, JSON.stringify(t1.clock));
  ck = await rpc(null, 'ascent_stage_start', { p_day: 6, p_player: T });
  ok('Timed: banked seconds carry over to the next camp', ck.stage === 2 && ck.stages[1].left_ms > 100000, JSON.stringify(ck.stages[1]));
  await tp(2, 'Zebra');
  await admin(`update public.ascent_clock set deadline = now() - interval '10 seconds' where day = 6 and player = 'g:guest-timed1' and stage = 2`);
  ok('Timed: no answers after the clock runs out', await fails_with(() => tp(2, 'Swordfish'), 'time_up|wrong_stage'));
  const pr6 = await rpc(null, 'ascent_progress', { p_day: 6, p_player: T });
  ok('Timed: a camp whose clock ran out is closed (nothing banked)', pr6.clock.stage === 3 && pr6.clock.stages[1].ended && pr6.clock.stages[1].bank_ms === 0 && !pr6.done, JSON.stringify(pr6.clock));
  ck = await rpc(null, 'ascent_stage_start', { p_day: 6, p_player: T });
  ok('Timed: after a camp ran out, the next gets a plain minute', ck.stage === 3 && ck.stages[2].left_ms > 58000 && ck.stages[2].left_ms <= 60000);
  const e6 = await rpc(null, 'ascent_stage_end', { p_day: 6, p_player: T, p_stage: 3 });
  const r6 = (await admin(`select holds, altitude, picks_used, summit, stages, time_left_ms from public.ascent_results where day = 6 and player = 'g:guest-timed1'`))[0];
  ok('Timed: moving on from the last camp finishes the expedition with seconds to spare', e6.done && r6 && r6.holds === 7 && r6.altitude === 3500 && r6.picks_used === 4 && r6.stages === 3 && r6.time_left_ms > 50000, JSON.stringify(r6));
  ok('Timed: no answers after the expedition', await fails_with(() => tp(3, 'Zebra'), 'already_finished|wrong_stage'));
  // A player who leaves mid-camp and never comes back: the clock still ends the expedition.
  const T2 = 'guest-timed2';
  await rpc(null, 'ascent_stage_start', { p_day: 6, p_player: T2 }); await rpc(null, 'ascent_pick', { p_day: 6, p_player: T2, p_slot: 1, p_name: 'Zebra' });
  await admin(`update public.ascent_clock set deadline = now() - interval '10 seconds' where day = 6 and player = 'g:guest-timed2'`);
  const p2 = await rpc(null, 'ascent_progress', { p_day: 6, p_player: T2 });
  ok('Timed: coming back after the clock ran out shows the next camp, not a lost game', p2.clock.stage === 2 && !p2.done && p2.picks.length === 1);
  // Signed in: the result belongs to the account even with no holds.
  await rpc(cat, 'ascent_stage_start', { p_day: 6, p_player: 'ignored-x' });
  for (const st of [1, 2, 3]) { if (st > 1) await rpc(cat, 'ascent_stage_start', { p_day: 6, p_player: 'ignored-x' }); await rpc(cat, 'ascent_stage_end', { p_day: 6, p_player: 'ignored-x', p_stage: st }); }
  ok('Timed: an account that took no holds still gets its result', (await admin(`select count(*)::int n from public.ascent_results where day = 6 and user_id = $1 and holds = 0`, [cat]))[0].n === 1);
  console.log(R.join('\n')); console.log(`\n${R.length - fails} of ${R.length} passed`); await db.end(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); console.log(R.join('\n')); process.exit(1); });
