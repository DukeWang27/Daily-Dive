// Timed Ascent (supabase/0020) in a real browser against the local database: a minute per camp, any number of answers,
// combos still pay, wrong answers cost nothing, saved seconds carry over, moving on early, a reload mid-camp keeps the
// clock running, and a clock that runs out while the tab is closed ends that camp.
//   sh tests/db/setup.sh && node tests/db/ascent.cjs && (node tests/gateway.cjs &) && node tests/ascent-timed-ui.cjs
const { chromium, serve, audit, VPS } = require('./lib.cjs');
const R = []; let fails = 0;
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); if (!cond) fails++; };
const GW = 'http://localhost:8790', PORT = 8793;
const sql = (q, params) => fetch(`${GW}/__test/sql`, { method: 'POST', body: JSON.stringify({ sql: q, params }) }).then(r => r.text()).then(t => t ? JSON.parse(t) : null);

(async () => {
  const srv = serve(PORT), { anonKey } = await (await fetch(`${GW}/__test/key`)).json();
  // Day 6 (three camps of the example Animals puzzle, from tests/db/ascent.cjs) is today and timed.
  await sql(`update public.game_config set value = ((now() at time zone 'UTC')::date - 5)::text where key = 'ascent_launch'`);
  await sql(`update private.ascent_config set v = 6 where k = 'timed_from'`);
  // Its own day 6: three camps, each a copy of day 1's first stage (the example Animals puzzle).
  await sql(`delete from public.ascent_clock where day = 6`); await sql(`delete from public.ascent_picks where day = 6`); await sql(`delete from public.ascent_results where day = 6`);
  await sql(`delete from public.ascent_names where day = 6`); await sql(`delete from public.ascent_days where day = 6`);
  for (const st of [1, 2, 3]) {
    await sql(`insert into public.ascent_days (day, stage, puzzle_id, version, public, solutions) select 6, ${st}, puzzle_id, version, public, solutions from public.ascent_days where day = 1 and stage = 1`);
    await sql(`insert into public.ascent_names (day, stage, key, answer_id, name, mask, canon) select 6, ${st}, key, answer_id, name, mask, canon from public.ascent_names where day = 1 and stage = 1`);
  }
  const URL = `http://localhost:${PORT}/ascent.html?api=${encodeURIComponent(GW)}&key=${anonKey}&test&day=6&still`;
  const b = await chromium.launch();
  for (const vp of ['phone', 'desk']) {
    const ctx = await b.newContext({ viewport: VPS[vp], hasTouch: vp === 'phone' }), p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await p.goto(URL); await p.waitForSelector('#start');
    ok(`${vp}: the intro says a minute per camp`, /one minute each/.test(await p.textContent('#card')) && /1:00/.test(await p.textContent('#start')));
    await p.click('#start'); await p.waitForSelector('#timer');
    const t0 = await p.textContent('#timer b');
    ok(`${vp}: the clock starts at a minute`, /^(1:00|0:5\d)$/.test(t0), t0);
    const type = async t => { await p.fill('#answer', t); await p.press('#answer', 'Enter'); };
    const got = () => p.$$eval('.hold.got', n => n.length);
    await type('Xyzzy'); await p.waitForFunction(() => /isn't in today's guide/.test(document.querySelector('#hint').textContent));
    ok(`${vp}: an unknown answer just says so`, await got() === 0);
    await type('Swordfish'); await p.waitForFunction(() => document.querySelectorAll('.hold.got').length === 3);
    ok(`${vp}: one answer takes every hold it meets, no confirm step`, await p.$$eval('#found .chip', n => n.length) === 1);
    ok(`${vp}: the box stays open for the next answer`, await p.evaluate(() => !document.querySelector('#answer').disabled && document.querySelector('#answer').value === ''));
    await type('Shark'); await p.waitForFunction(() => /doesn't fit an open hold/.test(document.querySelector('#hint').textContent));
    ok(`${vp}: an answer that fits nothing new costs nothing`, await got() === 3 && await p.$$eval('#found .chip', n => n.length) === 1);
    ok(`${vp}: play screen layout`, (await audit(p, '.card')).length === 0, (await audit(p, '.card')).join('; '));
    if (vp === 'phone') await p.screenshot({ path: '/tmp/claude-0/-home-user/3b466325-d3fb-588e-a169-56fe963ea25f/scratchpad/timed-phone.png' });
    // Reload mid-camp: the clock kept running.
    await p.reload(); await p.waitForSelector('#start');
    ok(`${vp}: a reload offers to continue with the time left`, /Continue · (1:00|0:\d\d) left/.test(await p.textContent('#start')), await p.textContent('#start'));
    await p.click('#start'); await p.waitForSelector('#timer');
    await type('Zebra'); await p.waitForFunction(() => document.querySelectorAll('.hold.got').length === 4);
    await type('Kingfisher'); await p.waitForSelector('#next-stage', { timeout: 15000 });
    ok(`${vp}: six holds end the camp and bank the seconds`, /s saved/.test(await p.textContent('#card')) && /Start High Camp · (1:[3-5]\d|2:00)/.test(await p.textContent('#next-stage')), await p.textContent('#next-stage'));
    if (vp === 'desk') await p.screenshot({ path: '/tmp/claude-0/-home-user/3b466325-d3fb-588e-a169-56fe963ea25f/scratchpad/timed-camp.png' });
    await p.click('#next-stage'); await p.waitForSelector('#timer');
    ok(`${vp}: the next camp starts with the saved seconds added`, /^(1:[3-5]\d|2:00)$/.test(await p.textContent('#timer b')), await p.textContent('#timer b'));
    await type('Tiger'); await p.waitForFunction(() => /\+/.test(document.querySelector('#hint').textContent) || /fit/.test(document.querySelector('#hint').textContent));
    // Moving on early (two taps).
    await p.click('#leave'); ok(`${vp}: moving on asks for a second tap`, /Tap again/.test(await p.textContent('#leave')));
    await p.click('#leave'); await p.waitForSelector('#next-stage', { timeout: 15000 });
    ok(`${vp}: moving on early keeps the seconds left`, /s saved/.test(await p.textContent('#card')));
    // The Summit: start it, then let its clock run out while the tab is closed.
    await p.click('#next-stage'); await p.waitForSelector('#timer');
    const me = await p.evaluate(() => Ascent.playerId);
    await sql(`update public.ascent_clock set deadline = now() - interval '5 seconds' where day = 6 and player = $1 and stage = 3`, ['g:' + me]);
    await p.reload(); await p.waitForSelector('.card.results h2', { timeout: 15000 });
    await p.waitForFunction(() => /You could have said|Routes|Fastest/.test(document.querySelector('#card').textContent), null, { timeout: 15000 }).catch(() => {});
    const card = await p.textContent('#card');
    ok(`${vp}: a clock that ran out while away finishes the expedition`, /of 18 holds/.test(card), card.slice(0, 160));
    ok(`${vp}: results suggest answers for the holds missed`, /You could have said/.test(card));
    const share = await p.evaluate(() => Ascent.shareText());
    ok(`${vp}: the share text shows the clock and each camp`, /⏱/.test(share) && (share.match(/🟦|⬜/g) || []).length === 18, share);
    const res = (await sql(`select holds, altitude from public.ascent_results where day = 6 and player = $1`, ['g:' + me]))[0];
    ok(`${vp}: the server scored it (not the browser)`, res && res.holds >= 6 && res.altitude === res.holds * 500, JSON.stringify(res));
    ok(`${vp}: no page errors`, errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(R.join('\n')); console.log(`\n${R.length - fails} of ${R.length} passed`); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); console.log(R.join('\n')); process.exit(1); });
