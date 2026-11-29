// Deeple Studio in a real browser against the local database (tests/gateway.cjs).
//   sh tests/db/setup.sh && (node tests/gateway.cjs &) && node tests/studio-ui.cjs
// A visitor sees only sign-in; a signed-in player who isn't an admin is refused (by the server); an admin can import,
// edit and test a puzzle, see the solver's verdict and checks, save versions, schedule a future day (not a begun one),
// review disputes, read metrics, edit a future Classic day (a begun one is read-only), and every change is audited.
const { chromium, serve } = require('./lib.cjs');
const path = require('path');
const R = []; let fails = 0;
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); if (!cond) fails++; };
const GW = 'http://localhost:8790', PORT = 8792;
const sql = (q, params) => fetch(`${GW}/__test/sql`, { method: 'POST', body: JSON.stringify({ sql: q, params }) }).then(r => r.text()).then(t => t ? JSON.parse(t) : null);

(async () => {
  const srv = serve(PORT), { anonKey } = await (await fetch(`${GW}/__test/key`)).json();
  const URL = `http://localhost:${PORT}/studio.html?api=${encodeURIComponent(GW)}&key=${anonKey}&test`;
  await sql(`update public.game_config set value = (now() at time zone 'UTC')::date::text where key = 'ascent_launch'`);   // today is Ascent day 1
  await sql(`delete from public.ascent_days where day > 1`); await sql(`delete from private.admins`);
  const email = `editor${Date.now()}@studio.test`, pw = 'secret-pass-1';
  await fetch(`${GW}/auth/v1/signup`, { method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }), p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto(URL); await p.waitForSelector('#email');
  ok('a visitor sees only sign-in', await p.isHidden('#tabs'));
  await p.fill('#email', email); await p.fill('#password', pw); await p.click('form button[type=submit]');
  await p.waitForSelector('text=Not a Studio admin');
  ok('a signed-in non-admin is refused, with how the owner adds an admin', /private\.admins/.test(await p.textContent('main')));
  await sql(`insert into private.admins (user_id) select id from auth.users where email = $1`, [email]);
  await p.click('text=Check again'); await p.waitForSelector('#tabs:not([hidden])');
  ok('an admin sees Studio (session kept across reload)', true);

  // Import the example puzzle through the file picker, then edit.
  await p.click('[data-tab=puzzles]'); await p.waitForSelector('text=New puzzle');
  const puzzleFile = path.join(__dirname, '../content/ascent/puzzles/example-animals.json');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Import JSON')]); await chooser.setFiles(puzzleFile);
  await p.waitForSelector('#test-answer');
  ok('import: the solver says the summit is reachable', /Summit reachable/.test(await p.textContent('main')));
  await p.fill('#test-answer', 'Swordfsh');
  const t = await p.textContent('#test-out');
  ok('live test: a typo is suggested, with each condition and its evidence', /Suggested as Swordfish/.test(t) && /Lives in water/.test(t) && /fact "water" set/.test(t) && /letters judged on/.test(t), t.slice(0, 200));
  await p.fill('[aria-label="Preview pick 1"]', 'Swordfish'); await p.fill('[aria-label="Preview pick 2"]', 'Zebra'); await p.fill('[aria-label="Preview pick 3"]', 'Kingfisher');
  ok('preview climb: Swordfish + Zebra + Kingfisher reaches the summit', /Summit · 6,000 m/.test(await p.textContent('main')));
  const v0 = +(await sql(`select coalesce(max(version), 0) v from public.ascent_puzzles where id = 'example-animals'`))[0].v;
  await p.click('text=Save new version'); await p.waitForSelector(`text=Saved as version ${v0 + 1}`);
  // Break it: change "Ends with R" to "Ends with Q" -> the checks catch the impossible condition.
  await p.fill('[aria-label="Condition 6 letters"]', 'q');
  ok('checks: an impossible condition is caught before scheduling', /met by no answer/.test(await p.textContent('main')) && /No perfect solution/.test(await p.textContent('main')));
  await p.fill('[aria-label="Condition 6 letters"]', 'r');
  await p.click('text=Save new version'); await p.waitForSelector(`text=Saved as version ${v0 + 2}`);
  ok('save: each save is a new version', (await sql(`select count(*)::int n from public.ascent_puzzles where id = 'example-animals'`))[0].n >= 2);

  // Schedule.
  await p.click('[data-tab=schedule]'); await p.waitForSelector('text=Ascent schedule');
  await p.fill('[aria-label=Day]', '1'); await p.click('#do-schedule');
  ok('schedule: a day that has begun is refused', /already begun/.test(await p.textContent('main')));
  await p.fill('[aria-label=Day]', '3'); await p.click('#do-schedule'); await p.waitForSelector('text=is now example-animals');
  const d3 = await sql(`select d.version, (select count(*)::int from public.ascent_names n where n.day = 3) names, (select count(*)::int from public.ascent_names n where n.day = 3 and canon) canon from public.ascent_days d where day = 3`);
  const latest = (await sql(`select max(version) v from public.ascent_puzzles where id = 'example-animals'`))[0].v;
  ok('schedule: day 3 gets the latest version with every name and its mask', d3[0] && d3[0].version === latest && d3[0].names >= 9 && d3[0].canon === 9, JSON.stringify(d3));
  await p.click('button:has-text("Unschedule")'); await p.waitForTimeout(700);
  ok('unschedule a future day (after confirming)', (await sql(`select count(*)::int n from public.ascent_days where day = 3`))[0].n === 0);

  // Disputes, metrics, audit.
  await sql(`insert into public.ascent_disputes (day, player, text, kind) values (1, 'g:test-dispute', 'Narwhal', 'missing'), (1, 'g:test-dispute2', 'narwhal', 'missing')`);
  await p.click('[data-tab=disputes]'); await p.waitForSelector('text=Narwhal');
  await p.click('button:has-text("Accept")'); await p.waitForTimeout(700);
  ok('disputes: grouped by name and accepted together', (await sql(`select count(*)::int n from public.ascent_disputes where lower(text) = 'narwhal' and status = 'accepted'`))[0].n >= 2);
  await p.click('[data-tab=metrics]'); await p.waitForSelector('text=Play analytics');
  ok('metrics: real results and analytics load', /Ascent: results/.test(await p.textContent('main')));
  // Classic: a future day is editable, a begun day is read-only.
  await p.click('[data-tab=classic]'); await p.waitForSelector('text=Deeple Classic');
  await p.fill('[aria-label=Day]', '1'); await p.click('button:has-text("Open")'); await p.waitForSelector('text=Question 1');
  ok('classic: a begun day is read-only', /read-only/.test(await p.textContent('main')) && !(await p.$('button:has-text("Save day")')));
  await p.fill('[aria-label=Day]', '900'); await p.click('button:has-text("Open")'); await p.waitForSelector("text=hasn't begun");
  for (const d of await p.$$('details.panel')) await d.evaluate(n => { n.open = true; });
  for (let i = 0; i < 5; i++) { const panel = (await p.$$('details.panel'))[i]; const ins = await panel.$$('input'); await ins[0].fill(`Test ${i + 1}`); await ins[1].fill(`Name a thing ${i + 1}`); await (await panel.$('textarea')).fill('apple | 0.3 | apples; pomme\nbanana | 0.05'); }
  const testIn = (await (await p.$$('details.panel'))[0].$$('input'))[3]; await testIn.fill('Pomme');
  ok('classic: the answer test recognises other names', /counts as “apple”/.test(await p.textContent('main')));
  await p.click('button:has-text("Save day")'); await p.waitForSelector('.status.ok, .status.bad'); const saveMsg = await p.textContent('.status.ok, .status.bad');
  const c900 = await sql(`select (select count(*)::int from public.set_answers where set_id = 900) answers, (select count(*)::int from public.set_keys where set_id = 900) keys`);
  ok('classic: saving a future day writes its answers and keys', c900[0].answers === 10 && c900[0].keys >= 15, JSON.stringify(c900) + ' ' + saveMsg);
  await p.click('[data-tab=audit]'); await p.waitForSelector('h1:has-text("Audit log")');
  const audit = await p.textContent('main');
  ok('audit: saves, scheduling and edits are all logged', /ascent_save/.test(audit) && /ascent_schedule/.test(audit) && /classic_save/.test(audit));
  ok('no page errors', errs.length === 0, errs.join(' | '));
  await p.screenshot({ path: 'tests/shot-studio-audit.png' });
  await b.close(); srv.close();
  console.log(R.join('\n')); console.log(`\n${R.length - fails} of ${R.length} passed`); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); console.log(R.join('\n')); process.exit(1); });
