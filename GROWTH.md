# Ascent: launch, name and what's next

## 1. The Reddit post

Post as yourself, the person who made it. Reddit rewards "I made this, tell me what you think" and punishes ads. Reply to every comment in the first two hours; that is what lifts a post.

**Title** (pick one)
- I made a daily puzzle where one answer can climb three ledges at once
- Ascent: a free daily climbing puzzle. Three picks, six conditions, one summit
- I built a daily word-and-trivia puzzle about climbing a mountain. Would love feedback

**Body**

> Hi! I've been building a daily puzzle game called **Ascent** and I'd love some honest feedback.
>
> Each day you climb a mountain in three stages: Base Camp, High Camp and the Summit. Each stage gives you a category (say, *Animals*) and six conditions (*starts with S*, *lives in water*, *can fly*, *has 7+ letters*…). You get three picks per stage, and the trick is that one answer can meet several conditions at once: *Swordfish* is an S, lives in water and has 7+ letters, so that's three holds in one swing.
>
> Every new condition you secure sends your climber up the mountain. Big swings get rarer tiers (Foothold → Anchor → Ridge Run → Summit Strike). There's no timer: it's about finding the clever route, not speed.
>
> It's free, it runs in the browser, and there's no sign-up needed: **deeplegame.com/ascent**
>
> A new expedition every day. I'm especially curious which stage felt too easy or too hard, and whether any answer you knew wasn't accepted (there's an "It should count" button for that).

Add one screenshot or a short screen recording of a climb (the climber, the tier sign, the results tiles). Posts with a visual do far better.

## 2. Where to post

Check each community's rules before posting: they change, and several allow self-promotion only on certain days or in a weekly thread. Space posts out over one to two weeks rather than posting everywhere on the same day.

| Community | Why | Notes |
|---|---|---|
| r/WebGames | Browser games are exactly the topic | Usually the best first stop. Link straight to the game |
| r/playmygame | Made for developers asking for feedback | Frame it as "feedback wanted" |
| r/IndieGaming, r/indiegames | Large audiences for small games | Lead with a GIF or video |
| r/wordle | People who play daily word games every day | Often strict: look for a weekly "other games" thread first |
| r/puzzles | Puzzle fans | Often limited to puzzles themselves; read the rules |
| r/trivia | Overlaps with the knowledge side | Same: check self-promotion rules |
| r/SideProject, r/InternetIsBeautiful | Makers and "cool sites" | r/InternetIsBeautiful is strict but can be big if accepted |
| r/gamedev | Developers | Only in its feedback threads |

Best times are usually weekday mornings US time. Before posting, play it yourself once on a phone: most Reddit traffic is mobile.

## 3. The name and the domain

You're right that "Deeple" (depth, the sea) with "Ascent" (height, mountains) is an odd pair. The options:

1. **Keep Deeple as the umbrella (recommended for now).** Deeple becomes the games brand, like "NYT Games" with Wordle and Connections inside it. deeplegame.com stays, Ascent is the flagship, and Classic can be retired whenever you like. This costs nothing and no link breaks. The mismatch matters less than it seems: players will mostly say "Ascent".
2. **Rebrand everything to the mountain.** Retire Classic, call the site Ascent, and buy a new domain (a .com typically costs around $10–20 a year; whether a good one is free I haven't checked). Point deeplegame.com at it so old links and players carry over. The catch: "Ascent" is a common word and an existing video game name, so it's hard to find in search and harder to own. If you go this way, consider a more distinctive name that still means climbing.
3. **Rename Deeple to something neutral** that fits both depth and height. The most work, and only worth it if you plan many more games.

**My recommendation:** launch on deeplegame.com as it is, post on Reddit, and watch what people respond to for two or three weeks. If Ascent clearly wins and you retire Classic, then pick a distinctive mountain name and move the domain once, with redirects. Don't spend money on a domain before you know which game people want.

## 4. What's next (in order)

1. **Watch the first days of three-stage play** (from #003): is Base Camp too easy, is Summit too hard? Studio → Metrics shows completion and summit rates; the rating and "It should count" reports show up under Disputes.
2. **Bring in the hand-written puzzles** from the three new batches (Base Camp asc-101–120, High Camp asc-121–140, Summit asc-141–160) for days #063 onward. Run `node tools/ascent/plan_year.cjs 63 305`, then `node tools/ascent/build.cjs 63 122`, and load. Generated puzzles fill the rest of the year.
3. **Load the next two months every month or so** (the database keeps about 60 days ahead; a full year would fill most of the free database). Loading can be automated with a monthly GitHub Action.
4. **Studio for stages:** its Schedule page still places one puzzle per day (Base Camp). Add a stage picker so you can swap any stage by hand.
5. **Review generated puzzles** as they come up: they're solver-checked and built only from verified facts, but they haven't had a human eye on the wording. Studio lists them; anything weak can be replaced.
6. **Reddit launch** (section 1), then the statistics curve once a day has 20+ real players.
7. **Decide on the name** (section 3) after two or three weeks of real players.
