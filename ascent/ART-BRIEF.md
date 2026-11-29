# Brief: Ascent mountain, mountaineer and sound

Ascent is Deeple's new flagship daily puzzle ("three ice picks, six holds"). The puzzle UI is built separately; you
build the world it sits in: one continuous snowy mountain, a mountaineer who climbs it with ice axes, and the sound.
The quality bar is the existing underwater game in this repo (iceberg.js, wildlife.js, colossal.js, sea.js, audio.js):
canvas-drawn, cohesive, atmospheric, no emojis or clip art, no external image files (everything drawn in code, as there).
Read those files first for the code style and the level of craft expected.

## What to build

Plain browser scripts (no modules, no build step), each defining one global, like the existing game:

- `ascent/mountain.js` → `window.AscentScene`
- `ascent/climber.js` (may live inside mountain.js if you prefer) → the mountaineer
- `ascent/sound.js` → `window.AscentSound` (Web Audio, synthesised like audio.js; no audio files)
- `ascent/preview.html`: a standalone page that shows the scene with buttons to climb +1,000 / +2,000 / +3,000 m, a
  "repeat" pick (no new hold), the summit, reduced motion and phone size, for review.

### API (the game will call exactly this)

```js
const scene = AscentScene.create(canvas, { reducedMotion, low });   // canvas fills its container; scene handles DPR
scene.resize();                        // call on container resize
scene.setAltitude(m, { instant });     // 0..6000: put climber + camera there (instant, or a short glide)
await scene.climb(fromM, toM, { holds });   // the climbing animation: the climber swings an ice axe and sets a hold
                                       // for each new hold (holds = number of new conditions, 0-6), then climbs up
                                       // physically to toM. holds = 0 (a pick that secured nothing new): one swing,
                                       // the axe skids/the climber stays put, a small puff of snow. Resolve when done.
await scene.summit();                  // the summit sequence: final pull-up, flag planted, panorama above the clouds
scene.zoneAt(m)                        // -> { id, name } for the altitude (see zones below), for UI labels
scene.destroy();
AscentScene.drawCard(ctx, w, h, { altitude, gains: [3000, 1000, 1000], summit })  // a miniature mountain for the
                                       // share image: the route as three marked holds, the climber's final position.
```

Animation budget: a 1,000 m climb about 1.6 s, plus ~0.35 s per axe swing; the summit sequence 3–4 s. The game shows
the score as each hold is set, so expose an `onHold(i)` callback option in `climb` (called as each axe strike lands).
Must hold 60 fps on a mid-range phone; respect `reducedMotion` (no camera sweeps, gentle fades, no shaking).

### The mountaineer

Recognisable at phone size: a red/orange winter jacket, backpack, climbing boots with crampons, gloves, helmet or hood,
harness and rope, an ice axe in each hand. Convincing climbing motion: reach, swing, strike (axe bites into ice with a
chip burst), pull up, kick in crampons, the other arm next. Idle: breathing, looking around, wind tugging the jacket.
Never teleport.

### The mountain (one continuous vertical world, 0 at the bottom, 6,000 m at the top)

| Zone | Altitude | Contents |
|---|---|---|
| Base camp | 0–999 | tents, pine trees, snow-covered ground, expedition gear, gentle snowfall |
| Lower mountain | 1,000–2,499 | rocky ridges, frozen streams, mountain goats, snowy cliffs |
| Middle mountain | 2,500–3,999 | frozen waterfalls, blue ice walls, an abandoned expedition camp, steeper terrain |
| Upper mountain | 4,000–5,499 | heavier snow, strong wind, crevasses, dramatic clouds, exposed faces |
| Near the summit | 5,500–5,999 | clouds below, dramatic light, isolation, a rare discovery (e.g. an old summit register, a frozen prayer flag) |
| Summit | 6,000 | panorama above a sea of clouds, other peaks, sun; flag planting; a memorable visual payoff |

Parallax layers, subtle constant motion (snow particles, drifting cloud, wind gusts, light changing with altitude:
morning-blue at the base to golden at the summit). Every zone should be worth seeing: a player who only reaches 1,000 m
should still see something lovely. Draw the climbing face so holds the climber sets stay visible (the route), forming
the player's line up the mountain.

### Sound (`window.AscentSound`)

`unlock()` (call on first user gesture), `play(name)` for: `strike` (axe into ice), `step` (boot in snow), `hold` (a
condition secured: a satisfying, musical tick, rising in pitch for successive holds), `repeat` (a dull skid: nothing
new), `discover`, `summit` (distinctive, memorable), `click`; `ambience(altitude)` (wind and snow that grow with
height); `setMuted(bool)` persisted in localStorage key `deeple:ascent:muted`; `muted` getter. Never play before
`unlock()`. The game must be fully enjoyable muted.

## Deliver

The files above, working in `ascent/preview.html` (open it with any static server from the repo root). Test at 390×844
and 1280×800, reduced motion on and off. Keep it self-contained: don't edit other files in the repo, don't commit or
push. Report what you built and anything the game author should know (the exact API as implemented).
