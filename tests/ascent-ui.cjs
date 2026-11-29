// Ascent in a real browser against the local database (tests/gateway.cjs + tests/db/setup.sh), plus the offline build.
//   sh tests/db/setup.sh && node tests/db/ascent.cjs && (node tests/gateway.cjs &) && node tests/ascent-ui.cjs
// Online: a guest plays the daily expedition; typos and unknown names use no pick; a reload mid-expedition resumes
// exactly where it was (the server holds the picks); finishing shows the route, the reveal and, below 20 finished
// expeditions, an honest "still developing" note instead of statistics; with 20+ real rows, the histogram and percentile.
// The ranked expedition can't be played twice. Layout is audited at phone and desktop sizes.
const { chromium, serve, audit, VPS } = require('./lib.cjs');
const R = []; let fails = 0;
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); if (!cond) fails++; };
const GW = 'http://localhost:8790', PORT = 8791;
const sql = (q, params) => fetch(`${GW}/__test/sql`, { method: 'POST', body: JSON.stringify({ sql: q, params }) }).then(r => r.text()).then(t => t ? JSON.parse(t) : null);

(async () => {
  const srv = serve(PORT), { anonKey } = await (await fetch(`${GW}/__test/key`)).json();
  // Today is Ascent day 1 (UTC launch = today); clean play tables.
  await sql(`update public.game_config set value = (now() at time zone 'UTC')::date::text where key = 'ascent_launch'`);
  await sql(`delete from public.ascent_picks; delete from public.ascent_results`);
  const URL = `http://localhost:${PORT}/ascent.html?api=${encodeURIComponent(GW)}&key=${anonKey}&test&day=1&still`;
  const b = await chromium.launch();
  for (const vp of ['phone', 'desk']) {
    const ctx = await b.newContext({ viewport: VPS[vp], hasTouch: vp === 'phone' }), p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await p.goto(URL); await p.waitForSelector('#start');
    ok(`${vp}: intro shows the category and the start button`, /Animals/.test(await p.textContent('#card')));
    await p.click('#start');
    const type = async t => { await p.fill('#answer', t); await p.click('#go'); return p.textContent('#hint'); };
    const picks = () => p.evaluate(() => Ascent.state.picks.length);
    ok(`${vp}: an unknown answer uses no pick`, /isn't in today's guide/.test(await type('Unicorn')) && await picks() === 0);
    ok(`${vp}: a typo is offered as a correction, not committed`, /Did you mean/.test(await type('Kingfishr')) && await picks() === 0);
    ok(`${vp}: typing never shows which conditions an answer meets`, await p.$$eval('.hold.got', n => n.length) === 0);
    await p.click('#go'); await p.waitForFunction(() => Ascent.state.picks.length === 1 && !document.querySelector('#answer').disabled);
    ok(`${vp}: pick 1 committed on the server`, (await sql(`select count(*)::int n from public.ascent_picks`))[0].n === (vp === 'phone' ? 1 : 3 + 1));
    ok(`${vp}: Kingfisher secures its holds (fly, 7+ letters, ends with R)`, await p.$$eval('.hold.got', n => n.length) === 3);
    await p.reload(); await p.waitForSelector('#start');
    ok(`${vp}: a reload resumes the expedition, picks kept`, /Continue the climb · 2 picks left/.test(await p.textContent('#start')));
    await p.click('#start');
    ok(`${vp}: repeating an answer uses no pick`, /already climbed/.test(await type('kingfisher')) && await picks() === 1);
    await type('Tiger'); await p.click('#go'); await p.waitForFunction(() => Ascent.state.picks.length === 2 && !document.querySelector('#answer').disabled);
    ok(`${vp}: an answer meeting nothing new still uses a pick, +0 m`, await p.evaluate(() => Ascent.state.picks[1].gain) === 0);
    ok(`${vp}: play screen layout`, (await audit(p, '.card')).length === 0, (await audit(p, '.card')).join('; '));
    await type('Swordfish'); await p.click('#go');
    await p.waitForFunction(() => Ascent.state.phase === 'result' && document.querySelector('.legs') && document.querySelector('.sol'), null, { timeout: 15000 });
    const txt = await p.textContent('#card');
    ok(`${vp}: result 5,000 m with route, missed hold and a reveal`, /5,000 ?m/.test(txt) && /Missed/.test(txt) && /Contains the letter Z/.test(txt) && /Routes to the summit/.test(txt));
    ok(`${vp}: near miss names a replacement that would have reached the summit`, /would have reached the summit/.test(txt));
    ok(`${vp}: under 20 finished expeditions, no invented statistics`, /still developing/.test(txt) && !(await p.$('.dist')));
    ok(`${vp}: result layout`, (await audit(p, '.card')).length === 0, (await audit(p, '.card')).join('; '));
    await p.reload(); await p.waitForFunction(() => Ascent.state.phase === 'result');
    ok(`${vp}: the ranked expedition can't be replayed (reload shows the result)`, await p.evaluate(() => Ascent.state.done && Ascent.state.picks.length === 3));
    ok(`${vp}: no page errors`, errs.length === 0, errs.join(' | '));
    await p.screenshot({ path: `tests/shot-ascent-${vp}-result.png` });
    await ctx.close();
  }
  // With 20+ real finished expeditions: the histogram and percentile (rows here are test data in the local database).
  await sql(`insert into public.ascent_results (day, player, holds, altitude, picks_used, gains, masks, names, summit)
    select 1, 'g:test-' || g, h, h * 1000, 3, '{}', '{}', '{}', h = 6 from generate_series(1, 24) g, lateral (select (array[2,3,3,4,4,4,5,5,6])[1 + g % 9] h) x`);
  const ctx = await b.newContext({ viewport: VPS.phone }), p = await ctx.newPage();
  await p.goto(URL); await p.waitForSelector('#start'); await p.click('#start');
  for (const n of ['Swordfish', 'Zebra', 'Kingfisher']) { await p.fill('#answer', n); await p.click('#go'); await p.click('#go'); await p.waitForFunction(k => Ascent.state.picks.length === k && (Ascent.state.done || !document.querySelector('#answer').disabled), ['Swordfish', 'Zebra', 'Kingfisher'].indexOf(n) + 1); }
  await p.waitForSelector('.dist', { timeout: 15000 });
  const t = await p.textContent('#card'), st = (await sql(`select public.ascent_stats(1, 6000) v`))[0].v;
  ok('20+ results: histogram of seven bars, player highlighted at the summit', await p.$$eval('.dist .bar', n => n.length) === 7 && await p.$eval('.dist .bar:last-child', n => n.classList.contains('me')));
  ok('20+ results: percentile matches the database', t.includes(`outperformed ${Math.round(st.below_pct)}%`) && t.includes(`${st.n}`), `below ${st.below_pct}, n ${st.n}`);
  ok('Share text: spoiler-free (no answers), real percentile', await p.evaluate(() => { const s = Ascent.shareText(); return !/Swordfish|Zebra|Kingfisher/.test(s) && /6,000 \/ 6,000 m/.test(s); }));
  await p.screenshot({ path: 'tests/shot-ascent-phone-stats.png', fullPage: true });
  await b.close(); srv.close();
  console.log(R.join('\n')); console.log(`\n${R.length - fails} of ${R.length} passed`); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); console.log(R.join('\n')); process.exit(1); });
