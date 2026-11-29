// The account dialog on Ascent and the home page (account-ui.js), against the local database (tests/gateway.cjs):
// create an account and choose a username without leaving Ascent, the session carries to Classic, sign out and back in
// from the home page, the reset-password form, and Classic's way back to the home page and to Ascent.
//   sh tests/db/setup.sh && (node tests/gateway.cjs &) && node tests/account-ui.cjs
const { chromium, serve } = require('./lib.cjs');
const R = []; let fails = 0;
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); if (!cond) fails++; };
const GW = 'http://localhost:8790', PORT = 8802;

(async () => {
  const srv = serve(PORT), { anonKey } = await (await fetch(`${GW}/__test/key`)).json();
  const q = `api=${encodeURIComponent(GW)}&key=${anonKey}&test`;
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }), p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  // Ascent: create an account in the dialog.
  await p.goto(`http://localhost:${PORT}/ascent.html?${q}&day=1`); await p.waitForSelector('#start');
  ok('Ascent shows a Sign in button', (await p.textContent('#acct')).trim() === 'Sign in');
  await p.click('#acct'); await p.waitForSelector('.da-dlg[open]');
  await p.click('.da-tabs button:has-text("Create account")');
  const email = `climber${Date.now()}@ascent.test`;
  await p.fill('#da-email', email); await p.fill('#da-pw', 'secret-pass-1'); await p.click('.da-go');
  await p.waitForSelector('#da-user'); await p.fill('#da-user', 'Summiter' + String(Date.now()).slice(-5)); await p.click('.da-go');
  await p.waitForSelector('.da-dlg h2:has-text("Signed in as")');
  ok('create account and choose a username without leaving Ascent', p.url().includes('/ascent.html'));
  await p.click('.da-close');
  ok('a signed-in player who is not an admin is not offered a replay', !(await p.$('button:has-text("Replay any day"), button:has-text("Practice")')));
  await p.waitForFunction(() => /^Summiter/.test(document.querySelector('#acct').textContent));
  ok('the button shows the username', /^Summiter/.test(await p.textContent('#acct')));
  // The same session in Classic.
  await p.goto(`http://localhost:${PORT}/index.html?${q}`); await p.waitForSelector('#play');
  await p.waitForFunction(() => window.Account && Account.signedIn, null, { timeout: 15000 }).catch(() => {});
  ok('the session carries to Deeple Classic', await p.evaluate(() => !!(window.Account && Account.signedIn)));
  ok('Classic has an Ascent tab', await p.$eval('#modes a[href="/ascent"]', n => n.textContent.trim() === 'Ascent'));
  await p.click('#brand'); await p.waitForURL(/home\.html/);
  ok("Classic's logo goes back to the Deeple home page", /home\.html/.test(p.url()));
  // Home page: sign out and back in.
  await p.goto(`http://localhost:${PORT}/home.html?${q}`);
  await p.waitForFunction(() => /^Summiter/.test(document.querySelector('#acct').textContent), null, { timeout: 15000 });
  ok('the home page shows the signed-in username', true);
  await p.click('#acct'); await p.click('.da-go:has-text("Sign out")');
  await p.waitForFunction(() => document.querySelector('#acct').textContent === 'Sign in');
  ok('sign out from the home page', true);
  await p.click('#acct'); await p.waitForSelector('.da-dlg[open] #da-email'); await p.fill('#da-email', email); await p.fill('#da-pw', 'wrong-password'); await p.click('.da-go');
  await p.waitForSelector('.da-msg.bad');
  ok('a wrong password shows a plain-language error', /don't match/.test(await p.textContent('.da-msg')));
  await p.fill('#da-pw', 'secret-pass-1'); await p.click('.da-go'); await p.waitForSelector('.da-dlg h2:has-text("Signed in as")');
  ok('sign back in from the home page', true);
  await p.click('.da-go:has-text("Sign out")'); await p.waitForFunction(() => document.querySelector('#acct').textContent === 'Sign in');
  await p.click('#acct'); await p.click('text=Forgot your password?'); await p.fill('#da-email', email); await p.click('.da-go'); await p.waitForSelector('.da-msg.good');
  ok('forgot password sends a reset link (without saying whether the email exists)', /If that email has an account/.test(await p.textContent('.da-msg')));
  // Admins: a red badge, and every expedition (past, today, upcoming) playable from the Ascent menu.
  await fetch(`${GW}/__test/sql`, { method: 'POST', body: JSON.stringify({ sql: `insert into private.admins (user_id) select id from auth.users where email = $1 on conflict do nothing`, params: [email] }) });
  // A far-future day, so the admin list always has an upcoming expedition whatever the time of day.
  for (const q of [`delete from public.ascent_days where day = 900`, `insert into public.ascent_days (day, stage, puzzle_id, version, public, solutions) select 900, stage, puzzle_id, version, public, solutions from public.ascent_days where day = 1`,
    `insert into public.ascent_names (day, stage, key, answer_id, name, mask, canon) select 900, stage, key, answer_id, name, mask, canon from public.ascent_names where day = 1`])
    await fetch(`${GW}/__test/sql`, { method: 'POST', body: JSON.stringify({ sql: q }) });
  await p.click('.da-close');
  await p.click('#acct'); await p.click('text=Back to sign in').catch(() => {}); await p.waitForSelector('.da-dlg[open] #da-email'); await p.fill('#da-email', email); await p.fill('#da-pw', 'secret-pass-1'); await p.click('.da-go'); await p.waitForSelector('.da-dlg h2:has-text("Signed in as")');
  await p.goto(`http://localhost:${PORT}/ascent.html?${q}&day=1`); await p.waitForSelector('#start');
  await p.waitForSelector('#acct .da-admin', { timeout: 15000 });
  ok('an admin sees a red Admin badge', /Admin/.test(await p.textContent('#acct')));
  await p.waitForSelector('button.admin-link:has-text("Replay any day")', { timeout: 15000 });
  ok('an admin sees a red "Replay any day" button on the page', true);
  await p.click('button.admin-link'); await p.waitForSelector('.admin-day', { timeout: 15000 });
  const states = await p.$$eval('.admin-day em', n => n.map(x => x.textContent));
  ok('the admin menu lists every expedition with past, today and upcoming', states.includes('Today') && states.includes('Upcoming'), states.join(','));
  await p.click('.admin-day:has(em.st-upcoming)'); await p.waitForFunction(() => /Admin #/.test(document.querySelector('#meta').textContent), null, { timeout: 15000 }).catch(() => {});
  ok('an admin can play an upcoming day as an unranked run', /Admin run/.test(await p.textContent('#card')) && /Admin #/.test(await p.textContent('#meta')));
  ok('no page errors', errs.length === 0, errs.join(' | '));
  await b.close(); srv.close();
  console.log(R.join('\n')); console.log(`\n${R.length - fails} of ${R.length} passed`); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); console.log(R.join('\n')); process.exit(1); });
