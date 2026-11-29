// Ascent's sound. Everything is synthesised live with the Web Audio API, like the underwater game's audio.js: no
// files to download, nothing to license.
//
// The palette: steel, ice, snow and air. Four ingredients make almost every sound:
//   bell    an FM tone (a sine bent by a second sine whose depth falls away): struck steel, ringing ice
//   crunch  a handful of tiny filtered noise grains: crampons and boots in snow, ice breaking
//   wash    noise through a moving filter: wind, a skid, snow sliding
//   horn    a soft brass-like voice (filtered saw with a slow vibrato) for the summit's call
// They run through the mountain's air: a short bright room and an echo off rock walls a long way off.
//
// Signal path:  voices -> sfx bus ─┬────────────────────────────┐
//                                  ├-> room (reverb) ──────────┼─> master (mute) -> limiter -> speakers
//                                  └-> echo (delay, feedback) ─┘
//               wind bed -> amb bus ───────────────────────────┘
//
//   AscentSound.unlock()            call on the first user gesture; nothing ever plays before it
//   AscentSound.play(name, o)       strike ({ soft }), step, hold ({ i }: 0-5, rising), repeat, discover, summit, click
//   AscentSound.ambience(altitude)  wind and snow that grow with height (call as the camera moves; cheap)
//   AscentSound.setMuted(bool)      persisted in localStorage "deeple:ascent:muted"
//   AscentSound.muted               getter
// Everything fails silently: with audio unavailable or muted, the game behaves exactly the same.
(function () {
  "use strict";
  const KEY = "deeple:ascent:muted";
  let muted = (() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } })();
  let ctx = null, G = null, unlocked = false, ambAlt = 0, amb = null, gustTimer = 0;
  let holdRun = 0, lastHold = -1e9;
  let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const note = n => 440 * Math.pow(2, (n - 69) / 12);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- The graph ----------
  function noise(c, kind, seconds) {
    const len = Math.floor(c.sampleRate * seconds), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let s = kind === "pink" ? 5 : kind === "brown" ? 3 : 7, b = 0, p0 = 0, p1 = 0, p2 = 0;
    for (let i = 0; i < len; i++) {
      const w = (s = (s * 16807) % 2147483647) / 2147483647 * 2 - 1;
      if (kind === "brown") { b = (b + 0.02 * w) / 1.02; d[i] = b * 3.5; }
      else if (kind === "pink") { p0 = 0.997 * p0 + 0.029591 * w; p1 = 0.985 * p1 + 0.032534 * w; p2 = 0.95 * p2 + 0.048056 * w; d[i] = (p0 + p1 + p2 + 0.05 * w) * 2.2; }
      else d[i] = w;
    }
    const fade = Math.floor(c.sampleRate * 0.05); for (let i = 0; i < fade; i++) { const k = i / fade; d[len - fade + i] = d[len - fade + i] * (1 - k) + d[i] * k; }   // loops without a click
    return buf;
  }
  // Open mountain air: a short, bright early field, then a thin tail.
  function room(c) {
    const len = Math.floor(c.sampleRate * 1.8), buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let s = 11 + ch * 29, lp = 0;
      for (let i = 0; i < len; i++) { const t = i / len, w = (s = (s * 16807) % 2147483647) / 2147483647 * 2 - 1; lp += (w - lp) * (0.5 - 0.42 * t); d[i] = lp * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1); }
    }
    return buf;
  }
  function graph(c) {
    seed = 1;
    const g = { c, master: c.createGain(), sfx: c.createGain(), amb: c.createGain(), verb: c.createConvolver(), verbIn: c.createGain(), echoIn: c.createGain(), echo: c.createDelay(1.5), fb: c.createGain(), echoLp: c.createBiquadFilter(), lim: c.createDynamicsCompressor() };
    g.white = noise(c, "white", 2); g.pink = noise(c, "pink", 4); g.brown = noise(c, "brown", 5);
    g.verb.buffer = room(c); g.verbIn.gain.value = 0.55;
    g.echo.delayTime.value = 0.34; g.fb.gain.value = 0.26; g.echoLp.type = "lowpass"; g.echoLp.frequency.value = 2200; g.echoIn.gain.value = 0.22;
    g.lim.threshold.value = -10; g.lim.knee.value = 8; g.lim.ratio.value = 6; g.lim.attack.value = 0.003; g.lim.release.value = 0.2;
    g.sfx.gain.value = 0.9; g.amb.gain.value = 0.8;
    g.sfx.connect(g.master); g.sfx.connect(g.verbIn); g.sfx.connect(g.echoIn);
    g.verbIn.connect(g.verb); g.verb.connect(g.master);
    g.echoIn.connect(g.echo); g.echo.connect(g.echoLp); g.echoLp.connect(g.fb); g.fb.connect(g.echo); g.echoLp.connect(g.master);
    g.amb.connect(g.master); g.master.connect(g.lim); g.lim.connect(c.destination);
    return g;
  }
  function env(p, t, peak, attack, decay) { p.cancelScheduledValues(t); p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(Math.max(0.0002, peak), t + attack); p.exponentialRampToValueAtTime(0.0001, t + attack + decay); }
  function out(g, node, pan, dest) {
    let last = node;
    if (pan && g.c.createStereoPanner) { const p = g.c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); last.connect(p); last = p; }
    last.connect(dest || g.sfx);
  }

  // ---------- Ingredients ----------
  function tone(g, { type = "sine", f, f0, glide = 0.03, t, gain = 0.1, attack = 0.004, decay = 0.3, lp, pan, dest }) {
    const c = g.c, o = c.createOscillator(), a = c.createGain(); let last = a;
    o.type = type;
    if (f0) { o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f, t + glide); } else o.frequency.setValueAtTime(f, t);
    o.connect(a);
    if (lp) { const fl = c.createBiquadFilter(); fl.type = "lowpass"; fl.frequency.value = lp; a.connect(fl); last = fl; }
    out(g, last, pan, dest); env(a.gain, t, gain, attack, decay);
    o.start(t); o.stop(t + attack + decay + 0.05);
  }
  function bell(g, { f, t, gain = 0.08, decay = 0.8, ratio = 3.5, index = 2, pan, sparkle = 0.18 }) {
    const c = g.c, car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), a = c.createGain();
    car.frequency.value = f; mod.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(f * 0.02, t + Math.min(decay, 0.4));
    mod.connect(mg); mg.connect(car.frequency); car.connect(a); out(g, a, pan);
    env(a.gain, t, gain, 0.002, decay);
    car.start(t); mod.start(t); car.stop(t + decay + 0.1); mod.stop(t + decay + 0.1);
    if (sparkle) tone(g, { f: f * 2.005, t, gain: gain * sparkle, attack: 0.002, decay: decay * 0.4, pan });
  }
  function burst(g, { t, dur = 0.05, gain = 0.1, type = "bandpass", f = 2000, f1, q = 1, kind = "white", attack = 0.002, pan, dest }) {
    const c = g.c, s = c.createBufferSource(), fl = c.createBiquadFilter(), a = c.createGain();
    s.buffer = g[kind]; s.loop = true; fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
    s.connect(fl); fl.connect(a); out(g, a, pan, dest); env(a.gain, t, gain, attack, dur);
    s.start(t, rnd() * 1.5); s.stop(t + attack + dur + 0.05);
  }
  // Crunch: grains of noise, a little apart, each with its own colour: boots in snow, chips of ice.
  function crunch(g, { t, n = 6, spread = 0.06, lo = 1400, hi = 4200, gain = 0.06, q = 1.2, pan }) {
    for (let i = 0; i < n; i++) {
      const at = t + Math.pow(rnd(), 1.4) * spread, k = 1 - (at - t) / (spread + 0.001) * 0.6;
      burst(g, { t: at, dur: 0.008 + rnd() * 0.016, gain: gain * k * (0.5 + rnd() * 0.6), f: lo + rnd() * (hi - lo), q, pan: (pan || 0) + (rnd() - 0.5) * 0.3 });
    }
  }
  function horn(g, { f, t, dur = 0.6, gain = 0.06, pan }) {
    const c = g.c, o = c.createOscillator(), o2 = c.createOscillator(), fl = c.createBiquadFilter(), a = c.createGain(), vib = c.createOscillator(), vg = c.createGain();
    o.type = "sawtooth"; o2.type = "triangle"; o.frequency.value = f; o2.frequency.value = f * 0.5;
    vib.frequency.value = 5.2; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + dur * 0.6);
    vib.connect(vg); vg.connect(o.frequency); vg.connect(o2.frequency);
    fl.type = "lowpass"; fl.Q.value = 0.8; fl.frequency.setValueAtTime(f * 1.2, t); fl.frequency.linearRampToValueAtTime(f * 3.2, t + 0.12); fl.frequency.exponentialRampToValueAtTime(f * 1.6, t + dur);
    o.connect(fl); o2.connect(fl); fl.connect(a); out(g, a, pan);
    a.gain.setValueAtTime(0.0001, t); a.gain.linearRampToValueAtTime(gain, t + 0.07); a.gain.setValueAtTime(gain, t + dur * 0.7); a.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.5);
    [o, o2, vib].forEach(x => { x.start(t); x.stop(t + dur + 0.6); });
  }

  // ---------- The sound set ----------
  // Every sound is a function of (graph, startTime, options), so the self-test can render any of them offline.
  const SOUNDS = {
    click(g, t) { burst(g, { t, dur: 0.012, gain: 0.05, type: "highpass", f: 4000 }); bell(g, { f: note(88), t, gain: 0.03, decay: 0.1, index: 1, sparkle: 0 }); },
    // The axe biting into ice: a bright steel strike, the crack of ice, a dull thud through the shaft, chips tinkling.
    strike(g, t, o = {}) {
      const k = o.soft ? 0.42 : 1, pan = o.pan || 0;
      bell(g, { f: 2700 + rnd() * 300, t, gain: 0.07 * k, decay: o.soft ? 0.08 : 0.16, ratio: 1.41, index: 3.5, sparkle: 0, pan });
      burst(g, { t, dur: 0.045, gain: 0.16 * k, f: 3400, q: 0.9, pan });
      tone(g, { f: 85, f0: 150, glide: 0.06, t, gain: 0.16 * k, decay: 0.1, lp: 400, pan });
      crunch(g, { t: t + 0.005, n: o.soft ? 3 : 6, spread: 0.05, lo: 2200, hi: 5200, gain: 0.05 * k, pan });
      if (!o.soft) for (let i = 0; i < 3; i++) bell(g, { f: 4200 + rnd() * 2400, t: t + 0.04 + rnd() * 0.1, gain: 0.012, decay: 0.06, ratio: 2.7, index: 1.5, sparkle: 0, pan: pan + (rnd() - 0.5) * 0.6 });
    },
    // A boot kicking into snow: a soft thump and the squeak-crunch of front points going in.
    step(g, t, o = {}) {
      const pan = o.pan || 0;
      burst(g, { t, dur: 0.05, gain: 0.07, type: "lowpass", f: 420, kind: "brown", pan });
      crunch(g, { t, n: 7, spread: 0.07, lo: 1300, hi: 3600, gain: 0.035, q: 0.8, pan });
    },
    // A condition secured: a clear, satisfying tick, a step up a major pentatonic scale for each successive hold.
    hold(g, t, o = {}) {
      const i = clamp(o.i != null ? o.i : 0, 0, 7), steps = [0, 2, 4, 7, 9, 12, 14, 16], f = note(76 + steps[i]);
      bell(g, { f, t, gain: 0.085, decay: 0.9, ratio: 2, index: 1.6, sparkle: 0.25 });
      bell(g, { f: f * 1.5, t: t + 0.045, gain: 0.03, decay: 0.6, ratio: 2, index: 0.8, sparkle: 0 });
      tone(g, { f: f / 2, t, gain: 0.03, attack: 0.004, decay: 0.35, lp: 1200 });
      burst(g, { t, dur: 0.01, gain: 0.04, type: "highpass", f: 5000 });
    },
    // Nothing new: the pick glances off hard ice and skids. Dull, short, never a buzzer.
    repeat(g, t) {
      burst(g, { t, dur: 0.22, gain: 0.07, f: 2600, f1: 900, q: 5, attack: 0.01 });
      burst(g, { t: t + 0.02, dur: 0.3, gain: 0.06, type: "lowpass", f: 1400, f1: 300, kind: "pink", attack: 0.02 });
      tone(g, { f: 95, f0: 120, glide: 0.08, t, gain: 0.1, decay: 0.14, lp: 300 });
      crunch(g, { t: t + 0.18, n: 5, spread: 0.2, lo: 900, hi: 2400, gain: 0.02 });
    },
    // A rare find (the old summit register): a hush, then a slow rising figure of cold bells.
    discover(g, t) {
      burst(g, { t, dur: 1.2, gain: 0.03, type: "bandpass", f: 500, f1: 1800, q: 0.7, kind: "pink", attack: 0.6 });
      [76, 83, 88, 90, 95].forEach((n, i) => bell(g, { f: note(n), t: t + 0.25 + i * 0.13, gain: 0.04, decay: 1.8, ratio: 3.01, index: 1.2, pan: (i - 2) * 0.25 }));
    },
    // The summit: an alpine-horn call that rises a fifth and an octave, answered off the far peaks by the echo, under
    // a ringing chord and a deep boom. Distinctive, a little over three seconds.
    summit(g, t) {
      tone(g, { f: 49, f0: 70, glide: 0.25, t, gain: 0.22, attack: 0.01, decay: 1.6, lp: 220 });
      burst(g, { t, dur: 0.5, gain: 0.08, type: "lowpass", f: 600, f1: 120, kind: "brown" });
      horn(g, { f: note(62), t: t + 0.05, dur: 0.42, gain: 0.05 });
      horn(g, { f: note(69), t: t + 0.5, dur: 0.42, gain: 0.055 });
      horn(g, { f: note(74), t: t + 0.95, dur: 1.4, gain: 0.06 });
      [74, 78, 81, 86, 90].forEach((n, i) => bell(g, { f: note(n), t: t + 0.95 + i * 0.07, gain: 0.035, decay: 2.6, ratio: 2, index: 1.1, pan: (i - 2) * 0.3, sparkle: 0.3 }));
      burst(g, { t: t + 0.9, dur: 2.2, gain: 0.025, type: "highpass", f: 3000, f1: 9000, kind: "white", attack: 0.8 });
    },
  };

  // ---------- Wind (the ambience) ----------
  // Three layers: a broad low wind that grows and brightens with height, a whistle over the ridges up high, and the
  // hiss of blown snow. Gusts move them every second or so.
  function buildAmb(g) {
    const c = g.c, mk = (kind, type, f, q) => { const s = c.createBufferSource(), fl = c.createBiquadFilter(), a = c.createGain(); s.buffer = g[kind]; s.loop = true; fl.type = type; fl.frequency.value = f; fl.Q.value = q; a.gain.value = 0; s.connect(fl); fl.connect(a); a.connect(g.amb); s.start(0, rnd() * 3); return { s, fl, a }; };
    return { low: mk("brown", "lowpass", 300, 0.6), body: mk("pink", "bandpass", 500, 0.7), whistle: mk("white", "bandpass", 1500, 14), hiss: mk("white", "highpass", 6000, 0.5) };
  }
  function applyAmb(gust) {
    if (!amb || !ctx) return;
    const t = ctx.currentTime, a = clamp(ambAlt / 6000, 0, 1.1), k = 0.6;
    const hi = Math.max(0, (ambAlt - 3600) / 1900), top = ambAlt >= 5600 ? 0.55 : 1;   // calmer in the clear air at the top
    amb.low.a.gain.setTargetAtTime((0.05 + 0.07 * a) * (0.7 + 0.6 * gust) * top, t, k);
    amb.low.fl.frequency.setTargetAtTime(220 + 260 * a + 120 * gust, t, k);
    amb.body.a.gain.setTargetAtTime((0.012 + 0.05 * a * a) * (0.5 + gust) * top, t, k);
    amb.body.fl.frequency.setTargetAtTime(380 + 700 * a + 500 * gust, t, k);
    amb.whistle.a.gain.setTargetAtTime(0.012 * clamp(hi, 0, 1) * gust * gust * top, t, 0.9);
    amb.whistle.fl.frequency.setTargetAtTime(1200 + 900 * gust + 300 * a, t, 1.2);
    amb.hiss.a.gain.setTargetAtTime((0.002 + 0.007 * clamp(hi, 0, 1)) * (0.5 + gust) * top, t, k);
  }

  // ---------- Engine ----------
  function unlock() {
    if (unlocked && ctx) { if (ctx.state === "suspended") ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = new AC({ latencyHint: "interactive" }); G = graph(ctx); seed = (Date.now() % 100000) + 7;
      G.master.gain.value = muted ? 0 : 1;
      amb = buildAmb(G); applyAmb(0.5);
      gustTimer = setInterval(() => { if (ctx && ctx.state === "running") applyAmb(0.25 + rnd() * 0.9); }, 900);
      unlocked = true;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      document.addEventListener("visibilitychange", () => { if (!ctx) return; if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {}); });
    } catch { ctx = null; G = null; unlocked = false; }
  }
  function play(name, o = {}) {
    if (!unlocked || !ctx || !G || muted || !SOUNDS[name]) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    if (name === "hold" && o.i == null) { if (now - lastHold > 2.5) holdRun = 0; o = { ...o, i: holdRun++ }; lastHold = now; }
    try { SOUNDS[name](G, now + 0.005, o); } catch { /* never let sound break the game */ }
  }
  function ambience(m) { ambAlt = Math.max(0, +m || 0); applyAmb(0.6); }
  function setMuted(b) {
    muted = !!b; try { localStorage.setItem(KEY, muted ? "1" : "0"); } catch { /* private mode */ }
    if (ctx && G) G.master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
  }

  // ---------- Self-test: render a sound offline and measure it ----------
  async function renderTest(name, o = {}, seconds = 4) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const c = new OAC(2, Math.floor(44100 * seconds), 44100), g = graph(c);
    g.master.gain.value = 1; g.amb.gain.value = 0;
    SOUNDS[name](g, 0.01, o);
    const buf = await c.startRendering(), d = buf.getChannelData(0);
    let peak = 0, sum = 0, nan = false, lastLoud = 0;
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (Number.isNaN(d[i])) nan = true; if (v > peak) peak = v; sum += v * v; if (v > 0.001) lastLoud = i; }
    return { name, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), tail: +(lastLoud / 44100).toFixed(2), nan };
  }

  window.AscentSound = {
    unlock, play, ambience, setMuted,
    get muted() { return muted; },
    get ready() { return !!ctx && ctx.state === "running"; },
    names: Object.keys(SOUNDS), renderTest,
  };
})();
