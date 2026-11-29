# Ascent and Deeple Studio

Ascent is Deeple's daily climbing puzzle. Deeple Studio is the private editor for Ascent and Deeple Classic.
Everything here lives on the `ascent` branch until the owner approves the launch.

## The game in one paragraph

Each day has a category (for example Animals) and six conditions ("holds"). The player has three ice picks: three
answers. An answer can meet several conditions at once; each condition counts once, the first time it is secured, and is
worth 1,000 m. All six is the summit (6,000 m). There is no timer and no time-based scoring.

## Rules that keep it fair

| Situation | What happens |
|---|---|
| A name the day's guide doesn't know | "Not in today's guide". No pick used. The player can report it ("It should count"), which goes to Studio → Disputes |
| A slip ("Swordfsh") | "Did you mean Swordfish?" The player must confirm it. No pick used until they swing |
| An answer already used today | Refused. No pick used |
| A recognised answer that secures nothing new | It uses the pick (+0 m). That's a strategic choice, not a typo |
| Typing an answer | Only says whether it is recognised, never which conditions it meets. Conditions are revealed only after the pick is committed, and a committed pick can't be changed |
| Closing the page mid-expedition | Picks are stored on the server as they're made. Coming back carries on from the same place |

Validation is deterministic. Letter conditions are computed from the exact name the player commits (the listed name or
one of its listed other names). Fact conditions ("lives in water") are ticks that an editor sets in the answer list from
sources. There is no AI judging in Ascent. An answer missing from the guide never costs a pick: it is reported, an
editor decides, and the change applies to days scheduled afterwards. A day that has begun is never re-scored.

## Scoring, statistics and percentiles

- Altitude is 1,000 m × conditions secured (0 to 6,000 m). Each pick shows exactly what it added.
- Community figures come only from real finished expeditions on the same day (`ascent_stats`). Below 20 finished
  expeditions the game says the statistics are still developing and shows none.
- Histogram: seven bars (0, 1,000 … 6,000 m), the player's own bar highlighted. It is discrete: no smoothing or curve.
- "Outperformed X%" is the share of that day's finished expeditions that ended strictly lower. Equal altitudes are ties,
  and the tied share is shown separately ("12% reached the same height"). The ranking uses shared places for ties
  (`rank()`), with no time tiebreak.
- Share text: "Top N%" with N = 100 − outperformed, only once 20+ results exist.

## Modes

- **Daily (ranked):** once per player per day. Guests play with a random device id; signing in later moves that day's
  result to the account (`ascent_claim`).
- **Practice:** past days only (a day that is still open anywhere in the world is never offered), replayable, scored in
  the browser, never stored, and no effect on rankings or streaks.

## For the owner: getting into Studio

Studio is at `/studio` (studio.html). It shows nothing to anyone who isn't an admin: every Studio action is checked on the
server (`private.require_admin()`), and the page holds no privileged key.

1. Sign in on Deeple with your account (any normal player account).
2. In the Supabase dashboard → SQL editor, run this once, with your own email:
   ```sql
   insert into private.admins (user_id) select id from auth.users where email = 'YOUR-EMAIL';
   ```
3. Open `/studio` and sign in. To remove an admin: `delete from private.admins where user_id = '…';`

## Creating, testing and scheduling a puzzle (no code)

1. **Ascent puzzles → New puzzle** (or **Import JSON**, or open an existing one and **Duplicate**).
2. Fill in an id (`asc-031`), the category, and "what counts" (the line players see under the category).
3. **Six conditions.** Choose a type for each: starts with, ends with, contains, length, double letter, word count,
   and so on, or **A fact about it**. For a fact, give it a short key (`water`) and the wording players see
   ("Lives in water"). Aim for at most three letter conditions.
4. **Answers.** Add every reasonable answer, including the obvious ones, with their other names (spellings,
   abbreviations), how familiar each one is, a tick for each fact it meets, and a source URL. "Add many at once"
   takes one per line: `Swordfish | swordfishes | water`. The **Meets** column shows the conditions each answer meets.
5. **Test an answer** (right-hand panel): type anything a player might, to see whether it's recognised and which
   conditions it meets, with the evidence for each.
6. **Preview a climb**: enter three picks to see the altitude and each pick's gain.
7. **Solvability** and **Checks before scheduling**: the summit must be reachable, no condition may be impossible or a
   duplicate of another, no answer may meet all six, and similar puzzles and unsourced facts are flagged. Warnings worth
   acting on: "the obvious greedy play reaches the summit" (too easy) and "every perfect solution needs a less familiar
   answer" (too hard).
8. **Save new version.** Every save is kept. Earlier versions are in the **Versions** menu; to restore one, load it and save.
9. **Ascent schedule**: choose a day, the puzzle and (optionally) a version, then **Schedule**. Days that have begun
   anywhere in the world can't be changed or replaced. You're asked to confirm before replacing an upcoming day or
   repeating a category within a week. The table shows the next 30 days and any gaps.

**Disputes** lists names players typed that weren't recognised, grouped, with counts. **Metrics** shows real results per
day and anonymous play analytics: completion, next-day and 7-day return, unrecognised answers per pick, shares,
practice, and abandonment. **Classic** edits future Classic days (a begun day is read-only) with version history and
restore. **Audit log** lists every Studio change.

Puzzle files can also be worked on outside Studio: `content/ascent/puzzles/*.json` (private, git-ignored),
`node tools/ascent/solve.cjs content/ascent/puzzles/*.json` (the same checks), `node tools/ascent/build.cjs` (builds the
days in `content/ascent/schedule.json` into SQL and offline day files), and `node tools/ascent/playtest.cjs <dir>`
(the private offline playtest).

## Launch, step by step (only after approval)

1. Back up the database (the GitHub Actions backup workflow → Run workflow).
2. In the Supabase SQL editor, run `supabase/0015_race_rejoin.sql`, then `supabase/0016_ascent.sql`. Both only add
   things and are safe to run twice. Nothing existing is changed except `log_event`, which accepts more event kinds.
3. Set the launch date in **two places that must match**:
   - `update public.game_config set value = 'YYYY-MM-DD' where key = 'ascent_launch';`
   - `LAUNCH` in `ascent/game.js` and `home.html` (currently `2026-11-29`, the date Ascent #001 went live).
4. Load the puzzles. Either run `content/ascent/build/sql/day_*.sql`, or schedule them in Studio.
5. Make yourself an admin (above).
6. Open a pull request from `ascent` to `main` and merge it. Vercel deploys: `/` becomes the Deeple home, with Ascent at
   `/ascent`, Classic at `/classic` (and still at `/index.html`), and Studio at `/studio`. Old links (sign-in and
   password emails, race invites, Classic's own pages) are forwarded to Classic automatically.
7. Check: the home page, play Ascent day 1 as a guest and signed in, Classic's daily game, a race, Studio.

## Rolling back

- **Website:** revert the merge commit on `main` (GitHub → the merged pull request → Revert). Vercel redeploys the
  previous site within a minute or two. Classic never depended on anything Ascent added.
- **Database:** usually leave it. Ascent's tables and functions are separate and harmless. To remove them completely
  (this deletes all Ascent data, the admin list and the audit log), run `supabase/rollback/0016_ascent_down.sql`
  after taking a backup. 0015 only adds two race functions and can stay.

## Costs

No new services and no new spending. Ascent runs on the existing Vercel and Supabase plans. Each expedition stores three
small pick rows and one result row (a few hundred bytes), so even 10,000 players a day is about 1–2 MB per day, well
within Supabase's free 500 MB for years. Ascent makes no AI calls.

## Known limitations

- Answers are only recognised if they are in the day's guide (with their other names, plurals and US/UK spellings, and
  one-letter slips). An answer that's valid but missing never costs a pick; it is reported for an editor. There is no AI
  fallback in Ascent by design: answers are verified from structured sources, not judged.
- The launch date is set in two places (database and client) that must be kept the same.
- Friends' comparison is a list after finishing; two climbers drawn on the same mountain is not built.
- Achievements and streaks are computed on the device (and from the account's history when signed in); there is no
  server-side achievement table yet.
- Statistics stay hidden until 20 results exist for a day, so the first days of a small audience show none.
