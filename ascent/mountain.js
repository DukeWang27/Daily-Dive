// Ascent: the mountain. One continuous vertical world from base camp (0 m) to the summit (6,000 m), drawn as pixel
// art at a whole-number scale so pixels stay square and crisp, with the mountaineer (climber.js) climbing it.
//
// How it is put together:
//   The world is in art pixels: PXM pixels to the metre, 0 m at the foot of the climbing face, 6,000 m at the summit.
//   Everything that never moves is painted once when the scene is created, into a few canvases:
//     face     the buttress the route climbs, the base camp at its foot, and every zone's features
//     mid      the neighbouring mountains either side (parallax 0.6): forests, ridges, glaciers, their summits
//     peaks    the far ranges and the great peaks seen from the top (parallax ~0.1-0.25)
//     clouds   the sea of cloud the upper mountain rises out of, and loose cloud banks
//   Every frame the scene composes those into one small canvas the size of the view in art pixels (sky, sun, layers,
//   then the live things: goats, flags, smoke, the rope, the climber, particles, snow), and copies it to the screen
//   at the pixel scale. The camera moves by sub-pixels, so scrolling is smooth while the art stays crisp.
//
//   AscentScene.create(canvas, { reducedMotion, low, sound, onDiscover })   -> scene (see the API at the bottom)
//   AscentScene.drawCard(ctx, w, h, { altitude, gains, summit, x, y })      a miniature mountain for the share image
//   AscentScene.ZONES, zoneAt(m)
(function () {
  "use strict";
  const CL = window.AscentClimber;
  const TAU = Math.PI * 2;

  // ---------- World geometry (art pixels) ----------
  const PXM = 0.15;                       // art pixels per metre: 1,000 m is 150 pixels, about 60% of a phone screen
  const MAX_M = 6000;
  const TOPM = 200;                       // y of 6,000 m
  const Y0 = TOPM + MAX_M * PXM;          // y of 0 m
  const HIP_OFF = 8;                      // the climber's hips sit this far below the altitude line
  const GY = Y0 + HIP_OFF + CL.FOOT[0][1];  // the snow at the foot of the face, where the boots are at 0 m
  const WW = 800, WH = GY + 110, CX = WW / 2;
  const yOf = m => Y0 - m * PXM, altOf = y => (Y0 - y) / PXM;
  const hipY = m => yOf(m) + HIP_OFF;
  const TY = hipY(MAX_M) + CL.HAND[0][1];   // the summit's snow, where the hands grip at 6,000 m
  // Mid-ground (the neighbouring mountains) and its own geometry.
  const MP = 0.35, MW = 1000, MCX = MW / 2, MT = 150, MY0 = MT + MAX_M * PXM * MP, MH = Math.round(MY0 + 230);
  const myOf = m => MY0 - m * PXM * MP;

  // Timing of a scored climb: each hold strike, and each 1,000 m of climbing. A +3,000 m pick (three holds) takes
  // 3 x (0.3 + 0.8) + 0.2 (re-planting the trailing axe) = 3.5 s; the summit celebration about 3.2 s.
  const PACE = { strike: 0.3, pitch: 0.78 };
  const ZONES = [
    { id: "base", name: "Base Camp", from: 0 },
    { id: "lower", name: "Lower Mountain", from: 1000 },
    { id: "middle", name: "Middle Mountain", from: 2500 },
    { id: "upper", name: "Upper Mountain", from: 4000 },
    { id: "near", name: "Near the Summit", from: 5500 },
    { id: "summit", name: "Summit", from: 6000 },
  ];
  const zoneAt = m => { const z = ZONES.reduce((r, x) => (m >= x.from ? x : r), ZONES[0]); return { id: z.id, name: z.name }; };

  // ---------- Small maths ----------
  const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const easeIn = t => t * t * t;
  const sub = (u, a, b) => clamp((u - a) / (b - a));
  // Piecewise-linear table lookup: [[x, v], ...].
  const table = (T, x) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) return lerp(T[i - 1][1], T[i][1], (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0])); return T[T.length - 1][1]; };
  // Repeatable noise, so the mountain is the same on every visit.
  function hash(x, y, s) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s, o = 3) { let t = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { t += a * vnoise(x * f, y * f, s + i * 31); n += a; a *= 0.5; f *= 2.03; } return t / n; }
  const rng = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const bayer = (x, y) => (B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const css = c => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
  const mixh = (a, b, t) => css(mixc(hex(a), hex(b), t));
  const pack = c => 0xff000000 | (clamp(Math.round(c[2]), 0, 255) << 16) | (clamp(Math.round(c[1]), 0, 255) << 8) | clamp(Math.round(c[0]), 0, 255);
  const ramp = list => list.map(hex);
  // Pick a shade from a ramp with ordered dither, so gradients read smooth without losing the pixel look.
  const shade = (R, v, x, y) => R[clamp(Math.floor(v * (R.length - 1) + bayer(x, y)), 0, R.length - 1)];

  // ---------- Drawing helpers (no anti-aliasing) ----------
  const rect = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };
  const px = (g, x, y, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), 1, 1); };
  function poly(g, pts, c) {
    g.fillStyle = c;
    const ys = pts.map(p => p[1]), y0 = Math.ceil(Math.min(...ys) - 0.5), y1 = Math.floor(Math.max(...ys) - 0.5);
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length]; if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + (yc - ay) / (by - ay) * (bx - ax)); }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) { const xa = Math.round(xs[k]), xb = Math.round(xs[k + 1]); if (xb > xa) g.fillRect(xa, y, xb - xa, 1); }
    }
  }
  function ell(g, cx, cy, rx, ry, c) {
    g.fillStyle = c;
    for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) { const k = 1 - ((y + 0.5 - cy) / ry) ** 2; if (k <= 0) continue; const h = rx * Math.sqrt(k), a = Math.round(cx - h), b = Math.round(cx + h); if (b > a) g.fillRect(a, y, b - a, 1); }
  }
  // The top half of an ellipse standing on yb (domes, mounds).
  function half(g, cx, yb, rx, ry, c) {
    g.fillStyle = c;
    for (let y = Math.ceil(yb - ry); y < yb; y++) { const k = 1 - ((y + 0.5 - yb) / ry) ** 2; if (k <= 0) continue; const h = rx * Math.sqrt(k), a = Math.round(cx - h), b = Math.round(cx + h); if (b > a) g.fillRect(a, y, b - a, 1); }
  }
  function line(g, x0, y0, x1, y1, c, w = 1) {
    g.fillStyle = c; x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let err = dx + dy;
    for (let n = 0; n < 2000; n++) { g.fillRect(x0, y0, w, w); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
  }
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

  // ---------- The route and the buttress ----------
  // The line up the mountain: an ice gully that wanders a little either side of centre and runs straight to the top.
  const routeX = m => CX + (10 * Math.sin(m / 800 + 0.6) + 6 * Math.sin(m / 310 + 2.1) - 10 * Math.sin(0.6)) * (1 - smooth(5300, 6000, m)) * smooth(-400, 300, m) + (m < 0 ? 0 : 0);
  // Half-width of the buttress by altitude: a broad snow apron at the foot, a pillar, a narrowing summit ridge.
  const HW = [[-300, 420], [0, 210], [120, 132], [350, 98], [1000, 84], [2500, 76], [4000, 68], [5000, 62], [5500, 56], [5800, 40], [5950, 25], [6000, 17]];
  const EL = new Float32Array(WH), ER = new Float32Array(WH);
  (() => {
    for (let y = 0; y < WH; y++) {
      if (y < TY) { EL[y] = ER[y] = NaN; continue; }
      const m = altOf(y);
      let hw = m > MAX_M ? 3 + 14 * clamp((y - TY) / (yOf(MAX_M) - TY)) : table(HW, m);
      const k = clamp(hw / 40), j = clamp((y - TY) / 30);
      const jl = ((fbm(y * 0.022, 3.1, 41, 3) - 0.5) * hw * 0.55 + (vnoise(y * 0.16, 0.5, 42) - 0.5) * 3.5) * k * j;
      const jr = ((fbm(y * 0.022, 7.7, 43, 3) - 0.5) * hw * 0.5 + (vnoise(y * 0.16, 9.5, 44) - 0.5) * 3.5) * k * j;
      const c = routeX(m) * 0.35 + CX * 0.65;
      EL[y] = c - hw * 1.04 - jl; ER[y] = c + hw + jr;
    }
  })();
  const groundY = x => GY + 1 + Math.round(2 * Math.sin(x * 0.021) + 1.5 * Math.sin(x * 0.057 + 1) + (x < CX - 140 || x > CX + 140 ? -Math.min(14, (Math.abs(x - CX) - 140) * 0.06) : 0));
  const faceAt = y => { const yy = Math.round(clamp(y, 0, WH - 1)); return [EL[yy], ER[yy]]; };

  // ---------- Palettes ----------
  const P = {
    rockCool: ramp(["#1b2133", "#283048", "#3a4560", "#52607c", "#71809b", "#95a3b9"]),
    rockWarm: ramp(["#241f2b", "#3a323d", "#544954", "#71646a", "#90817f", "#b0a199"]),
    snow: ramp(["#7489b2", "#90a6cc", "#afc3e0", "#cddcef", "#e7f0fa", "#ffffff"]),
    ice: ramp(["#173f68", "#245d8e", "#3a7fb4", "#5ba3d4", "#8bc8e9", "#c6ecfa", "#f0fbff"]),
    mRock: ramp(["#3c4a6c", "#4b5b7e", "#5e6f92", "#7586a6", "#8e9db9"]),
    mSnow: ramp(["#8ca0c6", "#a6b9da", "#c1d1ea", "#d9e5f4", "#eef4fb"]),
    mForest: ramp(["#16303c", "#1f3f4b", "#2a515b", "#3a6670"]),
  };
  const WARM = hex("#ffcf8e"), VIOLET = hex("#4a3d86"), COOL = hex("#7c9ad0");

  // Snow and ice cover by altitude: the zones' character comes mostly from this.
  const SNOW_COVER = [[0, 0.95], [250, 0.85], [700, 0.6], [1000, 0.46], [2500, 0.42], [3000, 0.36], [4000, 0.5], [4400, 0.68], [5500, 0.6], [6000, 0.64]];
  const ICE_COVER = [[0, 0.05], [1000, 0.22], [2400, 0.34], [2700, 0.62], [3900, 0.6], [4300, 0.34], [5500, 0.26], [6000, 0.3]];
  const WARM_ROCK = [[0, 0.7], [2300, 0.75], [2800, 0.15], [4000, 0.1], [5400, 0.5], [6000, 0.7]];

  // ---------- Painting the face ----------
  // Rock is built from facets: a skewed cellular pattern (each cell a block of rock with its own tilt to the light),
  // cracks along the cell borders, and snow lying on the upper part of the cells that hold it, cut off flat like a
  // ledge. That gives the chunky, blocky look of a real granite face rather than noise.
  const CWc = 15, CHc = 9;
  function cell(x, y, s) {
    const gx = (x + y * 0.42) / CWc, gy = y / CHc, ix = Math.floor(gx), iy = Math.floor(gy);
    let d1 = 1e9, d2 = 1e9, id = 0, ox = 0, oy = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j, sx = cx + 0.15 + 0.7 * hash(cx, cy, s), sy = cy + 0.15 + 0.7 * hash(cx, cy, s + 1);
      const dx = (gx - sx) * CWc, dy = (gy - sy) * CHc, d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; id = cx * 7919 + cy * 104729; ox = dx; oy = dy; } else if (d < d2) d2 = d;
    }
    return { edge: Math.sqrt(d2) - Math.sqrt(d1), id, ox, oy };
  }
  function paintFace() {
    const cv = canvas(WW, WH), g = cv.getContext("2d"), img = g.createImageData(WW, WH), d = new Uint32Array(img.data.buffer);
    const gTop = new Int16Array(WW); for (let x = 0; x < WW; x++) gTop[x] = groundY(x);
    for (let y = TY; y < WH; y++) {
      const m = altOf(y), L = EL[y], R = ER[y], rx = routeX(m), cover = table(SNOW_COVER, m), iceC = table(ICE_COVER, m), wr = table(WARM_ROCK, m);
      const warm = smooth(3600, 6100, m), cool = 1 - smooth(0, 2600, m), gw = 2.2 + 2.6 * vnoise(y * 0.035, 0, 15), gSnow = false;
      for (let x = 0; x < WW; x++) {
        const ground = y >= gTop[x];
        if (!ground && !(x >= L && x <= R)) continue;
        let col;
        if (ground) {
          // The valley floor: wind-packed snow with soft sastrugi, in the face's morning shadow near its foot.
          const n = fbm(x * 0.03, y * 0.09, 5, 3), sast = Math.sin(x * 0.11 + y * 0.7 + n * 5) * 0.05;
          const near = Math.exp(-Math.max(0, y - GY) / 22);
          let v = 0.66 + (n - 0.5) * 0.22 + sast - near * 0.2 + clamp((y - GY - 40) / 60) * 0.1;
          if (y === gTop[x]) v += 0.16;
          col = mixc(shade(P.snow, clamp(v), x, y), COOL, 0.1);
          d[y * WW + x] = pack(col); continue;
        }
        const u = (x - L) / Math.max(1, R - L), n2 = vnoise(x * 0.3, y * 0.22, 12);
        const c = cell(x, y, 21), cr = hash(c.id, 1, 5), cr2 = hash(c.id, 2, 6), cr3 = hash(c.id, 3, 7);
        const dg = Math.abs(x - rx);
        const icy = fbm(x * 0.075, y * 0.012, 14, 3) + iceC;
        const cap = -CHc * (0.05 + 0.42 * cr3) + (vnoise(x * 0.35, y * 0.1, 23) - 0.5) * 1.6;
        const snowCell = cr2 < cover || m < 160, fullSnow = cr2 < cover - 0.42 || m < 160;
        let R0, v;
        if (dg < gw * smooth(520, 820, m) * (1 - smooth(5700, 5930, m))) {
          // The gully: a runnel of water ice, streaked, with old snow lodged in it here and there.
          if (gSnow) { R0 = P.snow; v = 0.5 + 0.3 * u; }
          else { R0 = P.ice; v = 0.4 + 0.25 * u + (1 - dg / gw) * 0.18 + (fbm(x * 0.5, y * 0.03, 16, 2) - 0.5) * 0.5 + (m > 4000 ? 0.08 : 0); }
        } else if (icy > 1.03 && m > 500) {
          R0 = P.ice; v = 0.22 + 0.45 * u + (fbm(x * 0.25, y * 0.02, 17, 2) - 0.5) * 0.55 + (c.edge < 1 ? -0.07 : 0);
        } else if (snowCell && (fullSnow || c.oy < cap)) {
          R0 = P.snow;
          v = 0.36 + 0.55 * Math.pow(u, 0.75) + (cr - 0.5) * 0.18 + (n2 - 0.5) * 0.08;
          if (!fullSnow && c.oy > cap - 1.2) v += 0.18;                 // the ledge's lit lip
          if (c.edge < 1 && fullSnow) v -= 0.12;
        } else {
          R0 = cr3 < wr ? P.rockWarm : P.rockCool;
          // Calmer close to the route, so the climber reads clearly against it.
          const calm = 1 - 0.55 * (1 - smooth(6, 30, dg));
          v = 0.14 + 0.58 * Math.pow(u, 0.85) + ((cr - 0.5) * 0.42 + c.ox * 0.013 - c.oy * 0.022 + (n2 - 0.5) * 0.1) * calm;
          if (snowCell && c.oy < cap + 1.6) v -= 0.3 * calm;             // shadow under the snow's edge
          if (c.edge < 1.3) v = c.oy > 0 ? v - 0.34 * calm : v + 0.1 * calm;   // cracks: dark below a block, a lit top edge
        }
        // The buttress's edges: a dark outline on the shadow side, a sunlit rim on the other.
        if (x - L < 1.2) v = Math.min(v, 0.05);
        if (R - x < 1.4) v += 0.4;
        col = shade(R0, clamp(v), x, y);
        // Light by altitude: cool morning shade low down, warm sun and violet shadow towards the summit.
        if (cool > 0) col = mixc(col, COOL, cool * 0.15 * (1 - u * 0.6));
        if (warm > 0) { col = mixc(col, WARM, warm * 0.34 * clamp(u * 1.2 + (R - x < 3 ? 0.6 : 0))); col = mixc(col, VIOLET, warm * 0.24 * (1 - u)); }
        d[y * WW + x] = pack(col);
      }
    }
    g.putImageData(img, 0, 0);
    paintFeatures(g);
    return cv;
  }

  // ---------- Features of each zone (painted onto the face) ----------
  function pine(g, x, yb, h, pal) {
    const [dark, mid, light, snow] = pal;
    const tiers = Math.max(2, Math.round(h / 4.5)), th = h / tiers;
    for (let t = 0; t < tiers; t++) {
      const top = yb - h + t * th * 0.82, hh = th * 1.35, maxHalf = 1 + (t + 1) / tiers * h * 0.3;
      for (let r = 0; r < hh; r++) {
        const y = Math.round(top + r), half = Math.max(0, Math.round(r / hh * maxHalf));
        rect(g, x - half, y, half * 2 + 1, 1, mid);
        px(g, x - half, y, dark); if (half > 1) rect(g, x - half, y, Math.ceil(half * 0.6), 1, dark);
        if (half > 0) px(g, x + half, y, light);
        if (r === Math.round(hh) - 1 && half > 1) { rect(g, x - half + 1, y, half, 1, snow); px(g, x + half - 1, y, snow); }
        else if (r < 2 && t === 0) px(g, x, y, snow);
      }
      // Snow resting on the tier's upper surface.
      const sy = Math.round(top + hh * 0.55), sh = Math.round(hh * 0.55 / hh * maxHalf);
      rect(g, x - Math.max(0, sh - 1), sy, Math.max(1, sh), 1, snow);
    }
    rect(g, x, yb, 1, 2, "#3b2b26");
  }
  const PINE = ["#0f2a2c", "#1b3f3e", "#2c5a52", "#e4eef8"];
  const PINE_FAR = ["#1b3a46", "#25505a", "#356670", "#d4e2f0"];

  function dome(g, x, yb, w, h, cols, o = {}) {
    // A dome tent: body, a shaded left side, a light right side, pole seams, a dark door, snow banked against it.
    const [sh, body, light] = cols;
    half(g, x, yb, w / 2, h, sh);
    half(g, x + 1, yb, w / 2 - 1, h - 1, body);
    for (let y = Math.ceil(yb - h + 1); y < yb; y++) { const k = 1 - ((y + 0.5 - yb) / (h - 1)) ** 2; if (k <= 0) continue; const half = (w / 2 - 1) * Math.sqrt(k); px(g, x + 1 + half - 1, y, light); }
    line(g, x - w / 2 + 2, yb - 1, x, yb - h + 1, sh); line(g, x + w / 2 - 2, yb - 1, x + 1, yb - h + 1, sh);
    if (!o.noDoor) { half(g, x + 1, yb, Math.max(1.5, w / 6), h * 0.6, o.glow ? "#ffbf5a" : "#2a1c1a"); if (o.glow) half(g, x + 1, yb, Math.max(1, w / 10), h * 0.4, "#fff0b0"); }
    rect(g, x - w / 2 - 1, yb, w + 3, 1, "#c9d8ec"); px(g, x - w / 2 - 2, yb, "#e8f0fa");
    rect(g, x - w / 4, Math.round(yb - h), Math.round(w / 2), 1, "#f2f7fd");    // snow on the roof
    line(g, x - w / 2 - 1, yb - 2, x - w / 2 - 4, yb, "#9aa8bc"); line(g, x + w / 2 + 1, yb - 2, x + w / 2 + 4, yb, "#9aa8bc");   // guy lines
  }

  function paintFeatures(g) {
    const r = rng(77);
    // ===== Base camp (0-999 m) =====
    // Pines on the valley floor and up the apron's edges, thinning with height.
    for (let i = 0; i < 70; i++) {
      const side = i % 2 ? 1 : -1, d = 96 + r() * 300, x = Math.round(CX + side * d), yb = groundY(x) + Math.round(r() * 30) - 4;
      if (Math.abs(x - CX) < 92) continue;
      pine(g, x, yb, 9 + Math.round(r() * 9), r() < 0.5 ? PINE : PINE_FAR);
    }
    for (let i = 0; i < 46; i++) {
      // On the apron: small trees climbing the lower slopes either side of the route.
      const m = 60 + Math.pow(r(), 1.6) * 650, y = yOf(m), [L, R] = faceAt(y), side = r() < 0.5 ? -1 : 1;
      const x = Math.round(side < 0 ? L + 4 + r() * 30 : R - 4 - r() * 30);
      if (Math.abs(x - routeX(m)) < 24 || x < L + 2 || x > R - 2) continue;
      pine(g, x, Math.round(y), 5 + Math.round(r() * 6 * (1 - m / 900)), PINE);
    }
    // A few trees right by the foot of the route, so even the narrowest view has the forest in it.
    for (const [dx, m, h] of [[-46, 60, 12], [-38, 20, 9], [44, 40, 13], [53, 90, 10], [-55, 120, 8], [36, 150, 7]]) pine(g, Math.round(CX + dx), Math.round(yOf(m)) + 4, h, PINE);
    // Footprints from the tents to the start of the route.
    for (let k = 0; k < 26; k++) { const x = CX - 40 + k * 3 + (k % 2), y = GY + 10 - Math.round(Math.sin(k * 0.25) * 3) - (k > 14 ? (k - 14) : 0); px(g, x, y, "#9db0d1"); }
    // Tents, gear and the stove.
    const gy = x => groundY(x) + 6;
    dome(g, CX - 64, gy(CX - 64), 15, 7, ["#a84612", "#e7752a", "#ffab5e"], { glow: true });
    dome(g, CX - 42, gy(CX - 42) + 3, 12, 6, ["#a88316", "#e9c33a", "#ffe58a"]);
    dome(g, CX + 50, gy(CX + 50) + 2, 14, 7, ["#8f1e1c", "#d23a2e", "#ff7a5e"]);
    dome(g, CX - 104, gy(CX - 104) + 8, 13, 6, ["#1c4c7a", "#2f78b7", "#68b0e6"]);
    dome(g, CX + 122, gy(CX + 122) + 10, 13, 6, ["#a84612", "#e7752a", "#ffab5e"]);
    // The mess tent: a larger ridge tent, green, with a lit doorway.
    { const x = CX + 82, yb = gy(x) + 4; poly(g, [[x - 13, yb], [x - 9, yb - 9], [x + 9, yb - 9], [x + 13, yb]], "#2f5a3c"); poly(g, [[x - 2, yb], [x + 1, yb - 9], [x + 9, yb - 9], [x + 13, yb]], "#40784f"); rect(g, x - 9, yb - 10, 18, 1, "#f1f6fc"); rect(g, x - 2, yb - 5, 4, 5, "#ffc76a"); rect(g, x - 1, yb - 4, 2, 4, "#fff0b8"); rect(g, x - 14, yb, 29, 1, "#c9d8ec"); }
    // Crates, barrels, a sled, skis stood in the snow.
    { const x = CX - 26, y = gy(x) + 1; rect(g, x, y - 4, 5, 4, "#7b5536"); rect(g, x, y - 4, 5, 1, "#e9f1fa"); px(g, x + 2, y - 2, "#4b3322"); rect(g, x + 5, y - 3, 4, 3, "#8e6440"); rect(g, x + 5, y - 3, 4, 1, "#e9f1fa"); }
    { const x = CX + 26, y = gy(x) + 2; for (const dx of [0, 4]) { rect(g, x + dx, y - 5, 3, 5, "#2a5d9a"); px(g, x + dx + 2, y - 4, "#5d95d6"); rect(g, x + dx, y - 5, 3, 1, "#eef4fb"); } }
    { const x = CX + 62, y = gy(x) + 12; rect(g, x, y - 1, 8, 1, "#c23a26"); rect(g, x + 1, y, 7, 1, "#4a2a20"); px(g, x + 8, y - 2, "#c23a26"); }
    { const x = CX - 82, y = gy(x) + 2; line(g, x, y, x - 1, y - 10, "#d9473a"); line(g, x + 2, y, x + 2, y - 10, "#d9473a"); line(g, x + 5, y, x + 5, y - 9, "#d8dee6"); }
    // The stove's windbreak of snow blocks (the smoke is live).
    { const x = CX + 36, y = gy(x) + 8; for (let k = 0; k < 4; k++) rect(g, x - 4 + k * 3, y - 2 - (k % 2), 3, 2, k % 2 ? "#dfe9f6" : "#c3d3ea"); rect(g, x, y - 3, 2, 2, "#3a3f4a"); }
    // The belay stake the rope runs down to.
    rect(g, CX + 3, GY - 2, 1, 4, "#c9d2dc"); px(g, CX + 3, GY - 3, "#ff8c26");

    // ===== Lower mountain (1,000-2,499 m) =====
    // Snowy cliff bands with icicle fringes; the route goes through a notch in each.
    const bands = [[1560, 0.9], [2280, 0.8], [3740, 1], [4880, 0.7]];
    for (const [m, k] of bands) {
      const y0 = Math.round(yOf(m)); const [L, R] = faceAt(y0);
      for (let x = Math.ceil(L) + 1; x < R - 1; x++) {
        if (Math.abs(x - routeX(m)) < 6) continue;
        const wob = Math.round(Math.sin(x * 0.13 + m) * 1.5 + Math.sin(x * 0.041 + m * 0.3) * 4);
        const y = y0 + wob;
        rect(g, x, y, 1, 2, "#f2f7fd"); px(g, x, y - 1, (x * 13) % 7 ? "#ffffff" : "#d5e2f2");
        rect(g, x, y + 2, 1, 3, x < CX ? "#1c2234" : "#2a324a"); px(g, x, y + 2, "#5a6a88");
        const ic = hash(x, m, 3); if (ic < 0.55 * k) { const L2 = 1 + Math.round(ic * 8); for (let j = 0; j < L2; j++) px(g, x, y + 5 + j, j === L2 - 1 ? "#ffffff" : j > L2 / 2 ? "#cdeefa" : "#8bc8e9"); }
      }
    }
    // Frozen streams: ribbons of pale ice winding down the gullies to the route.
    const stream = (m0, x0, m1, x1, seed, w) => {
      let pr = null;
      for (let k = 0; k <= 1; k += 0.006) {
        const m = lerp(m0, m1, k), y = yOf(m), x = lerp(x0, x1, k) + Math.sin(k * 9 + seed) * 6 + Math.sin(k * 23 + seed) * 2;
        const [L, R] = faceAt(y); if (x < L + 2 || x > R - 2) { pr = null; continue; }
        const ww = w + (vnoise(k * 40, seed, 5) > 0.6 ? 1 : 0) + (vnoise(k * 90, seed, 6) > 0.8 ? 1 : 0);
        rect(g, x - ww, y, ww * 2 + 1, 1, "#5ba3d4"); px(g, x - ww, y, "#2c6a9a"); px(g, x + ww, y, "#c6ecfa"); px(g, x + ww - 1, y, "#8bc8e9");
        if (hash(Math.round(x), Math.round(y), seed) > 0.7) px(g, x, y, "#f0fbff"); else px(g, x + 1, y, "#8bc8e9");
        pr = [x, y];
      }
    };
    stream(2240, CX - 58, 1180, routeX(1180) - 5, 1, 1.5);
    stream(2140, CX + 60, 1600, routeX(1600) + 5, 4, 1.5);
    // Ledges the mountain goats stand on (the goats are live).
    for (const gt of GOATS) {
      // Each goat stands on a narrow ledge, a dark band of rock under a lip of snow.
      const y = Math.round(yOf(gt.m)) + 1, x = Math.round(routeX(gt.m) + gt.dx);
      poly(g, [[x - 12, y], [x + 12, y], [x + 9, y + 4], [x - 8, y + 5]], "#262a39");
      line(g, x - 12, y, x + 12, y, "#eef4fb"); line(g, x - 10, y + 1, x + 10, y + 1, "#5d6680");
    }

    // ===== Middle mountain (2,500-3,999 m) =====
    // The great frozen waterfall to the right of the route: hanging columns of blue ice from the cliff lip at 3,740 m.
    const fall = (mTop, mBot, xa, xb, seed) => {
      const y0 = Math.round(yOf(mTop)) + 5, y1 = Math.round(yOf(mBot));
      for (let x = Math.round(xa); x <= xb; x++) {
        const col = hash(x, seed, 1), len = (y1 - y0) * (0.55 + 0.45 * vnoise(x * 0.25, seed, 2));
        for (let y = y0; y < y0 + len; y++) {
          const [L, R] = faceAt(y); if (x < L + 2 || x > R - 2) continue;
          const k = (y - y0) / len, edge = Math.min(x - xa, xb - x);
          const v = 0.45 + 0.35 * Math.sin(x * 0.9 + col * 6) * 0.5 + 0.25 * (1 - k) + (fbm(x * 0.4, y * 0.05, seed, 2) - 0.5) * 0.6 + (edge < 2 ? -0.25 : 0);
          px(g, x, y, css(shade(P.ice, clamp(v), x, y)));
        }
        // Bulges and drips where the flow froze in steps.
        if (col > 0.6) { const by = y0 + Math.round(len * (0.3 + col * 0.5)); ell(g, x, by, 1.5, 3, "#c6ecfa"); px(g, x, by - 2, "#f0fbff"); }
        const tipY = Math.round(y0 + len); for (let j = 0; j < 3; j++) px(g, x, tipY + j, j < 2 ? "#8bc8e9" : "#c6ecfa");
      }
    };
    fall(3740, 2760, routeX(3200) + 13, routeX(3200) + 44, 21);
    fall(3060, 2620, routeX(2850) - 46, routeX(2850) - 26, 22);
    // The abandoned expedition camp, on a ledge left of the route at 3,330 m.
    {
      const m = CAMP.m, y = Math.round(yOf(m)), x0 = Math.round(routeX(m) + CAMP.dx);
      rect(g, x0 - 22, y, 40, 3, "#e3ecf7"); rect(g, x0 - 22, y, 40, 1, "#ffffff"); rect(g, x0 - 20, y + 3, 36, 2, "#2b3247"); rect(g, x0 - 18, y + 5, 30, 1, "#1b2133");
      for (let k = 0; k < 9; k++) px(g, x0 - 19 + k * 4, y + 6 + (k % 3), "#8bc8e9");
      // A collapsed, faded tent: one pole snapped, half drifted over.
      poly(g, [[x0 - 14, y], [x0 - 9, y - 6], [x0 - 3, y - 4], [x0 + 1, y]], "#9b8a4a");
      poly(g, [[x0 - 9, y - 6], [x0 - 3, y - 4], [x0 + 1, y], [x0 - 6, y]], "#c9b46a");
      px(g, x0 - 7, y - 3, "#2e2a22"); px(g, x0 - 6, y - 3, "#2e2a22"); px(g, x0 - 6, y - 2, "#2e2a22");
      line(g, x0 - 9, y - 6, x0 - 11, y - 9, "#8a9099");
      rect(g, x0 - 15, y - 1, 8, 1, "#f2f7fd"); rect(g, x0 - 4, y - 1, 6, 1, "#f2f7fd");
      // An oxygen bottle, a half-buried pack, a coil of old rope, an axe left standing.
      rect(g, x0 + 5, y - 4, 2, 4, "#d86a24"); px(g, x0 + 5, y - 5, "#8a9099"); px(g, x0 + 6, y - 4, "#f29a54");
      rect(g, x0 + 8, y - 3, 4, 3, "#3b4b6b"); rect(g, x0 + 8, y - 1, 5, 1, "#eef4fb");
      ell(g, x0 + 15, y - 1, 2, 1.2, "#a8453a"); px(g, x0 + 15, y - 1, "#e3ecf7");
      rect(g, x0 - 18, y - 6, 1, 6, "#5a6878"); rect(g, x0 - 20, y - 7, 4, 1, "#cdd6e0");
    }

    // ===== Upper mountain (4,000-5,499 m) =====
    // A hanging glacier on the right: seracs, and crevasses that drop into blue darkness.
    const glacier = (m0, m1, side, seed) => {
      // A hanging glacier clinging to one side of the buttress: a snow-capped shelf of ice broken into serac blocks,
      // split by a few deep crevasses, ending in an ice cliff hung with icicles.
      const ya = Math.round(yOf(m1)), yb = Math.round(yOf(m0)), rr = rng(seed);
      const cracks = [0.3, 0.62].map(k => ({ y: lerp(ya, yb, k) + (rr() - 0.5) * 4, tilt: (rr() - 0.5) * 0.35 }));
      for (let y = ya; y <= yb; y++) {
        const [L, R] = faceAt(y), rx = routeX(altOf(y)), k = (y - ya) / (yb - ya);
        const inner = side > 0 ? rx + 13 + Math.round((1 - Math.sin(k * Math.PI)) * 10) : rx - 13 - Math.round((1 - Math.sin(k * Math.PI)) * 10);
        const xa = side > 0 ? inner : Math.ceil(L) + 1, xb = side > 0 ? Math.floor(R) - 1 : inner;
        for (let x = xa; x <= xb; x++) {
          const u = (x - L) / Math.max(1, R - L), col = Math.floor((x + Math.floor(y / 9) * 3) / 6), cb = hash(col, Math.floor(y / 9), seed);
          const topCap = (y - ya) < 3 + vnoise(x * 0.2, 0, seed) * 3;
          let R0 = P.ice, v = 0.5 + 0.4 * u + (cb - 0.5) * 0.3 + (fbm(x * 0.3, y * 0.05, seed, 2) - 0.5) * 0.3;
          if (topCap || (y % 9 === 0 && cb > 0.4)) { R0 = P.snow; v = 0.6 + 0.4 * u; }        // snow on the shelf and on each block
          if ((x + Math.floor(y / 9) * 3) % 6 === 0) v -= 0.25;                               // the joints between blocks
          for (const c of cracks) {
            const cy = c.y + (x - xa) * c.tilt, d = y - cy, w = 2.5 + 1.5 * Math.sin((x - xa) / Math.max(1, xb - xa) * Math.PI);
            if (d >= -1 && d < 0) { R0 = P.snow; v = 1; }                                       // the crevasse's lit lip
            else if (d >= 0 && d < w) { R0 = P.ice; v = d < 1 ? 0.35 : 0.02 + (w - d) * 0.04; } // blue walls into darkness
          }
          px(g, x, y, css(shade(R0, clamp(v), x, y)));
        }
        if (y === yb) for (let x = xa; x <= xb; x++) { const L2 = 1 + Math.round(hash(x, seed, 4) * 6); for (let j = 1; j <= L2; j++) px(g, x, y + j, j === L2 ? "#ffffff" : j > L2 / 2 ? "#c6ecfa" : "#5ba3d4"); }
      }
    };
    glacier(4300, 4680, 1, 51);
    glacier(4960, 5230, -1, 52);

    // ===== Near the summit (5,500-5,999 m) =====
    // The old summit register: a stone cairn on a ledge, a rusted tin, and a string of prayer flags frozen stiff.
    {
      const m = CAIRN.m, y = Math.round(yOf(m)), x = Math.round(routeX(m) + CAIRN.dx);
      rect(g, x - 7, y, 18, 2, "#f2f7fd"); rect(g, x - 6, y + 2, 16, 1, "#3a4258");
      const stones = [[-4, -2, 4], [0, -2, 3], [3, -2, 3], [-3, -4, 3], [0, -4, 4], [-2, -6, 3], [1, -6, 3], [-1, -8, 3], [0, -10, 2]];
      for (const [dx, dy, w] of stones) { rect(g, x + dx, y + dy, w, 2, "#6c6f7c"); px(g, x + dx + w - 1, y + dy, "#a9a3a0"); px(g, x + dx, y + dy + 1, "#3e404c"); }
      px(g, x - 3, y - 4, "#ffffff"); px(g, x + 2, y - 6, "#ffffff");
      rect(g, x + 1, y - 17, 1, 8, "#6b4a32");                        // a weathered pole
      rect(g, x + 5, y - 3, 4, 3, "#8a3b22"); rect(g, x + 5, y - 3, 4, 1, "#c4652f"); px(g, x + 8, y - 2, "#5a2414");   // the register tin
      // Prayer flags: faded blue, white, red, green, yellow, rimed with ice, draping to a rock spike.
      const fc = ["#5a78a8", "#d8dde4", "#b0544a", "#5a8a64", "#c8a84a"];
      const x1 = x + 22, y1 = y + 4;
      rect(g, x1, y1 - 2, 2, 5, "#4a4e5c"); px(g, x1 + 1, y1 - 2, "#ffffff");
      for (let k = 0; k <= 20; k++) {
        const t = k / 20, lx = lerp(x + 1, x1, t), ly = lerp(y - 16, y1 - 2, t) + Math.sin(t * Math.PI) * 4;
        px(g, lx, ly, "#9aa2ad");
        if (k % 3 === 1 && k < 20) { const c = fc[(k / 3 | 0) % 5]; rect(g, lx, ly + 1, 2, 3, c); px(g, lx, ly + 3, "#e8f4fb"); }
      }
    }
    // The summit: a crest of hard snow catching the sun.
    for (let y = TY; y < TY + 10; y++) {
      const [L, R] = faceAt(y); if (!(R > L)) continue;
      for (let x = Math.ceil(L); x <= R; x++) { const u = (x - L) / (R - L); px(g, x, y, css(mixc(shade(P.snow, clamp(0.45 + u * 0.6 - (y - TY) * 0.02), x, y), WARM, 0.3 * u))); }
    }
    rect(g, Math.round(EL[TY]) + 1, TY, Math.round(ER[TY] - EL[TY]) - 1, 1, "#fff4dc");
  }
  // Live things placed in the world: their altitude and offset from the route.
  const GOATS = [{ m: 1330, dx: -34, dir: 1, ph: 0.3 }, { m: 1880, dx: 30, dir: -1, ph: 2.1 }, { m: 2290, dx: -40, dir: 1, ph: 4.4, lie: true }];
  const CAMP = { m: 3330, dx: -36 };
  const CAIRN = { m: 5790, dx: 14 };
  const FLAGS_BASE = { x0: CX - 58, x1: CX - 18 };

  // ---------- The neighbouring mountains (mid-ground) ----------
  // Peaks either side of the buttress (x in mid-ground pixels from its centre, altitude, slope in metres per pixel).
  const MPEAKS = [
    { x: -300, a: 2900, k: 22 }, { x: -170, a: 2300, k: 26 }, { x: -440, a: 2500, k: 20 }, { x: -70, a: 1500, k: 16 },
    { x: 230, a: 3200, k: 21 }, { x: 390, a: 2600, k: 24 }, { x: 90, a: 1700, k: 18 }, { x: 520, a: 2800, k: 20 },
  ];
  const ridgeAt = mx => { let best = -1e9; for (let i = 0; i < MPEAKS.length; i++) { const p = MPEAKS[i], a = p.a - Math.abs(mx - p.x) * p.k; if (a > best) best = a; } return best + (fbm(mx * 0.045, 0, 62, 4) - 0.5) * 520 + (vnoise(mx * 0.35, 1, 63) - 0.5) * 50; };
  function paintMid() {
    const cv = canvas(MW, MH), g = cv.getContext("2d"), img = g.createImageData(MW, MH), d = new Uint32Array(img.data.buffer);
    const HAZE = hex("#b3cbe8"), ridge = new Float32Array(MW + 4);
    for (let i = 0; i < MW + 4; i++) ridge[i] = ridgeAt(i - 2 - MCX);
    for (let mx = 0; mx < MW; mx++) {
      const top = ridge[mx + 2], slope = ridge[mx + 4] - ridge[mx], yTop = Math.round(myOf(top));
      for (let y = Math.max(0, yTop); y < MH; y++) {
        const m = (MY0 - y) / (PXM * MP), depth = top - m;
        const n = fbm(mx * 0.06, y * 0.05, 63, 2), streak = fbm(mx * 0.11, y * 0.045, 64, 2), n2 = vnoise(mx * 0.3, y * 0.2, 65);
        // Which way this bit of slope faces: down to the right faces the sun. Couloirs (streaks) break it up.
        const lit = slope < -4 ? 1 : slope > 4 ? 0 : 0.5, face = clamp(lit + (streak - 0.5) * 0.8);
        const tree = 650 + (n - 0.5) * 500, snowL = 1300 + (n - 0.5) * 700;
        let R0, v;
        if (m < 70 + (n - 0.5) * 80) {
          // The valley floor far below: snow under a morning haze.
          R0 = P.mSnow; v = 0.62 + (fbm(mx * 0.02, y * 0.15, 66, 2) - 0.5) * 0.25;
        } else if (m < tree) {
          const tip = ((y + Math.floor(hash(mx, 0, 65) * 4)) % 4) < 4 - Math.abs((mx % 4) - 2) * 2;
          R0 = P.mForest; v = 0.25 + face * 0.4 + (tip ? 0.12 : -0.1);
          if (n2 > 0.86 || m < 40) { R0 = P.mSnow; v = 0.5 + face * 0.3; }
        } else if (m > snowL ? streak < 0.66 : streak < 0.3) {
          R0 = P.mSnow; v = 0.2 + face * 0.62 + (n - 0.5) * 0.2 + (depth < 30 ? 0.1 : 0);
        } else {
          R0 = P.mRock; v = 0.15 + face * 0.55 + (n - 0.5) * 0.3;
        }
        if (y - yTop < 2 && lit > 0.5) v += 0.35;
        let col = shade(R0, clamp(v), mx, y);
        col = mixc(col, HAZE, 0.3 + 0.35 * (1 - smooth(0, 900, m)));
        d[y * MW + mx] = pack(col);
      }
    }
    g.putImageData(img, 0, 0);
    // Pines along the valley floor and up the lower slopes, for definition.
    const r = rng(91);
    for (let i = 0; i < 140; i++) {
      const mx = Math.round(r() * MW), m = Math.pow(r(), 1.5) * 550, y = Math.round(myOf(m));
      if (m > ridge[mx + 2] - 120) continue;
      pine(g, mx, y, 3 + Math.round(r() * 3), ["#1e3c48", "#284b55", "#365f68", "#d2e0ee"]);
    }
    return cv;
  }

  // ---------- Far ranges, the great peaks, the sea of cloud ----------
  const FW = 1400, FH = 130;
  function paintRange(seed, base, amp, cols, peaksN, sharp) {
    const cv = canvas(FW, FH), g = cv.getContext("2d"), img = g.createImageData(FW, FH), d = new Uint32Array(img.data.buffer);
    const r = rng(seed), pk = Array.from({ length: peaksN }, (_, i) => ({ x: (i + 0.3 + r() * 0.4) / peaksN * FW, h: amp * (0.4 + r() * 0.6), k: 0.55 + r() * 0.5 }));
    // Wraps around, so the strip tiles: the noise is sampled on a circle.
    const wrapN = (x, f, s, o) => { const a = x / FW * TAU, R = FW * f / TAU; return fbm(Math.cos(a) * R + 500, Math.sin(a) * R + 500, s, o); };
    const H = new Float32Array(FW);
    for (let x = 0; x < FW; x++) { let h = 0; for (const p of pk) for (const o of [-FW, 0, FW]) h = Math.max(h, p.h - Math.abs(x - p.x - o) * p.k * sharp); H[x] = h + (wrapN(x, 0.05, seed, 4) - 0.5) * amp * 0.45 + (wrapN(x, 0.4, seed + 9, 2) - 0.5) * 6; }
    const [dark, mid, light, snow, haze] = cols.map(hex);
    for (let x = 0; x < FW; x++) {
      const h = H[x], sl = H[(x + 2) % FW] - H[(x + FW - 2) % FW], top = Math.round(base - h);
      for (let y = Math.max(0, top); y < FH; y++) {
        const k = (y - top) / Math.max(1, FH - top), streak = fbm(x * 0.12, y * 0.09, seed + 4, 3);
        const litSide = sl + (streak - 0.5) * 2.5 < 0;
        const snowy = (base - y) > amp * 0.3 + (streak - 0.5) * amp * 0.7 || y - top < 3;
        let c = snowy ? (litSide ? snow : light) : litSide ? mid : dark;
        if (litSide && y - top < 2) c = mixc(c, [255, 250, 240], 0.5);
        c = mixc(c, haze, clamp(k * 1.25) * 0.8);
        d[y * FW + x] = pack(c);
      }
    }
    g.putImageData(img, 0, 0);
    return cv;
  }
  const CW = 1200, CH = 140;
  function paintCloudSea() {
    const cv = canvas(CW, CH), g = cv.getContext("2d"), img = g.createImageData(CW, CH), d = new Uint32Array(img.data.buffer);
    const r = rng(33);
    // Rows of billows, small and hazy at the horizon, bigger and brighter nearer. Each row overlaps the one behind it.
    const rows = [[6, 2.5, 4], [12, 4, 6], [21, 6, 9], [34, 9, 13], [52, 13, 18], [76, 17, 24]];
    const lit = ramp(["#7f7aa8", "#9e95bd", "#c2b2c9", "#e5ccc4", "#fbe2c4", "#fff3df", "#ffffff"]);
    const owner = new Int8Array(CW * CH).fill(-1), dist = new Float32Array(CW * CH);
    rows.forEach(([base, r0, r1], ri) => {
      let x = 0;
      while (x < CW) {
        // Billows are wide and low: flattened domes, varied in size, some heaped up on others.
        const rad = (r0 + r() * (r1 - r0)) * (r() < 0.15 ? 1.6 : 1), rx = rad * (1.6 + r() * 0.8), cx = x + rx * 0.7, cy = base + (r() - 0.5) * rad * 0.5;
        for (let dx = -Math.ceil(rx); dx <= rx; dx++) {
          const xx = ((Math.round(cx + dx) % CW) + CW) % CW, h = rad * Math.sqrt(Math.max(0, 1 - (dx / rx) ** 2)), top = Math.round(cy - h);
          for (let y = Math.max(0, top); y < CH; y++) { const i = y * CW + xx; owner[i] = ri; dist[i] = (y - top) / (rad * 2.4 + 4) + (ri < 2 ? 0.3 : 0); }
        }
        x += rx * (0.9 + r() * 0.7);
      }
    });
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const i = y * CW + x; if (owner[i] < 0) continue;
      const far = 1 - owner[i] / (rows.length - 1);
      let v = 1 - dist[i] * 0.75 - (fbm(x * 0.05, y * 0.08, 34, 2) - 0.5) * 0.25 - far * 0.1;
      d[i] = pack(mixc(shade(lit, clamp(v), x, y), hex("#e6cfd2"), far * 0.45));
    }
    g.putImageData(img, 0, 0);
    return cv;
  }
  // A loose bank of cloud, drifting past the upper mountain: billows on a flat base, lit from above.
  function paintBank(seed, w, h, warm) {
    const cv = canvas(w, h), g = cv.getContext("2d"), img = g.createImageData(w, h), d = new Uint32Array(img.data.buffer), r = rng(seed);
    const baseY = h * 0.82, puffs = Array.from({ length: 9 }, (_, i) => { const k = (i + 0.5) / 9; return { x: w * (0.1 + 0.8 * k), y: baseY - 2, r: Math.min(w * (0.5 - Math.abs(k - 0.5)) / 1.9, h * (0.2 + 0.6 * Math.sin(k * Math.PI) * (0.6 + r() * 0.4))) }; });
    const cols = ramp(warm ? ["#a99abf", "#cdb9c9", "#f0d8c8", "#fff2e2"] : ["#9aa9c8", "#bac7de", "#d8e2ef", "#f4f8fc"]);
    for (let y = 0; y < Math.ceil(baseY); y++) for (let x = 0; x < w; x++) {
      let top = 1e9;
      for (const p of puffs) { const dx = (x - p.x) / 1.9; if (Math.abs(dx) < p.r) top = Math.min(top, p.y - Math.sqrt(p.r * p.r - dx * dx) * 0.8); }
      if (y < top) continue;
      const v = clamp(0.95 - (y - top) * 0.06 - (y / baseY) * 0.45 + (fbm(x * 0.1, y * 0.1, seed, 2) - 0.5) * 0.3);
      d[y * w + x] = pack(shade(cols, v, x, y));
    }
    g.putImageData(img, 0, 0);
    return cv;
  }

  // Wind and snow by altitude: gentle at base camp, hard on the upper mountain, still and clear at the top.
  const WIND = [[0, 0.12], [1000, 0.25], [2500, 0.32], [3800, 0.45], [4200, 0.85], [5300, 0.85], [5600, 0.5], [6000, 0.35], [6500, 0.3]];
  const SNOWFALL = [[0, 0.55], [900, 0.45], [1200, 0.3], [2500, 0.4], [3900, 0.5], [4200, 1], [5300, 1], [5600, 0.35], [6000, 0.12], [6500, 0.1]];
  // Sky by the camera's altitude: top, middle, horizon. Morning blue at the base, golden at the top.
  const SKY = [
    [0, "#3a6aae", "#7ea6d8", "#c7def0"], [1500, "#3767b0", "#7aa7dc", "#d2e4f1"], [3000, "#2d58a6", "#7199d6", "#e2e3e6"],
    [4500, "#26489c", "#7d8ccb", "#f2d6b4"], [5600, "#1f3786", "#8e7dbd", "#ffcd92"], [6600, "#1a2c72", "#9d7bb2", "#ffbe72"],
  ];
  function skyAt(a) {
    for (let i = 1; i < SKY.length; i++) if (a <= SKY[i][0] || i === SKY.length - 1) { const [m0, ...c0] = SKY[i - 1], [m1, ...c1] = SKY[i], t = clamp((a - m0) / (m1 - m0)); return c0.map((c, j) => css(mixc(hex(c), hex(c1[j]), t))); }
  }

  // ---------- The scene ----------
  function create(cv, opts = {}) {
    const reduce = !!opts.reducedMotion, low = !!opts.low, sound = opts.sound || null;
    const ctx = cv.getContext("2d");
    cv.style.display = "block"; cv.style.width = "100%"; cv.style.height = "100%";
    // Painted once.
    const t0p = performance.now();
    // The face is needed for the first frame; the layers behind it are painted in separate short tasks just after,
    // so creating the scene never blocks the page for long. Until each is ready the sky shows through.
    const face = paintFace();
    let paintMs = performance.now() - t0p, mid = null, far = null, peaks = null, sea = null, banks = null;
    const jobs = [
      () => { mid = paintMid(); },
      () => { far = paintRange(5, 120, 70, ["#6f82b4", "#8b9cc6", "#b4c2de", "#dbe4f2", "#c7d6ec"], 9, 0.55); },
      () => { peaks = paintRange(8, 128, 112, ["#4f5d92", "#7d87b6", "#a3a9cc", "#f6e6d6", "#c9bfd6"], 6, 0.9); },
      () => { sea = paintCloudSea(); },
      () => { banks = [paintBank(3, 110, 36, false), paintBank(4, 150, 44, false), paintBank(6, 90, 30, true)]; },
    ];
    const nextJob = () => { if (destroyed || !jobs.length) return; const t = performance.now(); jobs.shift()(); paintMs += performance.now() - t; wake(); setTimeout(nextJob, 16); };
    setTimeout(nextJob, 30);
    const view = canvas(8, 8), g = view.getContext("2d");
    const snap = canvas(8, 8), sg = snap.getContext("2d");

    let inset = { top: 0, bottom: 0 }, dpr = 1, rush = 1;
    let Wd = 1, Hd = 1, PS = 3, vw = 8, vh = 8, raf = 0, last = 0, clock = 0, destroyed = false;
    const rig = CL.rig(routeX(0), hipY(0));
    let alt = 0;                 // where the climber is, in metres (the hips' altitude line)
    let cam = { x: routeX(0), y: hipY(0), vx: 0, vy: 0 }, camMode = "follow", camOff = 0.1, shake = 0;
    let fade = 0, fadeDur = 0.6, flag = null, summited = false, discovered = false, idleOn = true, golden = 0, goldenT = 0;
    const holds = [], marks = [], parts = [], tweens = [];
    let lastLead = 1, holdCount = 0, nextLook = 2, lookTo = 0, busy = 0;
    const perf = { n: 0, sum: 0, max: 0, frames: [] };
    const flakes = Array.from({ length: low ? 90 : 240 }, (_, i) => ({ x: Math.random(), y: Math.random(), z: 0.25 + Math.random() * 1.1, ph: Math.random() * TAU, k: Math.random() }));
    const streaks = Array.from({ length: low ? 4 : 10 }, () => ({ x: Math.random(), y: Math.random(), l: 6 + Math.random() * 14, v: 0.6 + Math.random() * 0.8 }));
    const birds = [{ m: 5150, dx: -30, r: 26, ph: 0 }, { m: 5230, dx: -12, r: 18, ph: 2.5 }, { m: 5720, dx: 34, r: 22, ph: 1.2 }];
    const smoke = [];
    const glints = []; { const r = rng(12); for (let i = 0; i < 26; i++) glints.push({ m: lerp(2780, 3700, r()), dx: 13 + r() * 31, ph: r() * 10 }); for (let i = 0; i < 10; i++) glints.push({ m: lerp(1200, 2350, r()), dx: (r() - 0.5) * 110, ph: r() * 10 }); }

    // ----- Size and pixel scale -----
    function resize() {
      const host = cv.parentElement || cv; dpr = Math.min(3, window.devicePixelRatio || 1);
      const w = Math.max(1, host.clientWidth || cv.clientWidth || 300), h = Math.max(1, host.clientHeight || cv.clientHeight || 300);
      Wd = Math.round(w * dpr); Hd = Math.round(h * dpr);
      cv.width = Wd; cv.height = Hd;
      // About 255 art pixels from top to bottom, and never wider than the world.
      PS = Math.max(2, Math.round(Hd / 255)); PS = Math.max(PS, Math.ceil(Wd / (WW - 40)));
      vw = Math.ceil(Wd / PS) + 2; vh = Math.ceil(Hd / PS) + 2;
      view.width = vw; view.height = vh; snap.width = vw; snap.height = vh;
      ctx.imageSmoothingEnabled = false; g.imageSmoothingEnabled = false;
      if (!raf) frame(performance.now());
    }

    // ----- Camera -----
    // The game covers part of the screen with its own UI (setInset): the camera frames the climber in the band that
    // is left uncovered. bandTop/bandBot: art pixels covered at the top and bottom; bandC: the band's middle row.
    const bandTop = () => Math.min(vh * 0.6, inset.top * dpr / PS), bandBot = () => Math.min(vh * 0.7, inset.bottom * dpr / PS);
    const bandC = () => (bandTop() + vh - bandBot()) / 2;
    const camTarget = () => {
      const panoK = camMode === "pano" ? 1 : 0, t = bandTop(), b = bandBot(), band = Math.max(40, vh - t - b);
      // The hips sit 60% down an uncovered picture, about 42% down a band between UI (so the head is near its upper
      // third); lower still for the summit's panorama, so the sky opens above.
      const f = (t || b ? 0.42 : 0.6) + 0.06 * panoK, sy = t + band * f;
      // Keep the valley floor from filling the bottom of the band at base camp.
      return { x: clamp(rig.hip[0], vw / 2 - 20, WW - vw / 2 + 20), y: Math.min(rig.hip[1] - (sy - vh / 2), GY + 46 - (vh - b) + vh / 2) };
    };
    const camAlt = () => altOf(cam.y + bandC() - vh / 2);
    function stepCamera(dt) {
      const T = camTarget();
      if (reduce || camMode === "snap") { cam.x = T.x; cam.y = T.y; cam.vx = cam.vy = 0; return; }
      if (rush > 1) { const k = Math.min(1, dt * 14); cam.x += (T.x - cam.x) * k; cam.y += (T.y - cam.y) * k; cam.vx = cam.vy = 0; return; }
      const w = camMode === "pano" ? 2.2 : busy ? 10 : 5.5;
      for (const k of ["x", "y"]) { const v = k === "x" ? "vx" : "vy"; const a = w * w * (T[k] - cam[k]) - 2 * w * cam[v]; cam[v] += a * dt; cam[k] += cam[v] * dt; }
    }

    // ----- Tweens on the scene's own clock -----
    const tween = (dur, fn) => new Promise(res => { if (dur <= 0) { fn(1); res(); return; } tweens.push({ t0: clock, dur, fn, res }); wake(); });
    const wait = s => tween(s, () => {});
    function runTweens() {
      for (let i = 0; i < tweens.length; i++) { const tw = tweens[i], u = clamp((clock - tw.t0) / tw.dur); tw.fn(u); if (u >= 1) { tweens.splice(i--, 1); tw.res(); } }
    }

    // ----- Effects -----
    function burst(x, y, n, o = {}) {
      if (low) n = Math.ceil(n / 2);
      for (let i = 0; i < n; i++) {
        const a = (o.dir != null ? o.dir : -Math.PI / 2) + (Math.random() - 0.5) * (o.spread || 2.6), v = (o.v || 30) * (0.4 + Math.random() * 0.8);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: (o.life || 0.45) * (0.6 + Math.random() * 0.6), c: o.cols ? o.cols[i % o.cols.length] : "#ffffff", gr: o.gr != null ? o.gr : 90, kind: o.kind || "chip" });
      }
    }
    const CHIPS = ["#ffffff", "#c6ecfa", "#8bc8e9", "#f0fbff"];
    const PUFF = ["#ffffff", "#e7f0fa", "#cddcef"];
    function snd(name, o) { if (rush > 1 && (name === "step" || (name === "strike" && o && o.soft))) return; if (sound && sound.play) try { sound.play(name, o); } catch { /* sound never breaks the scene */ } }

    // ----- The climbing moves -----
    const S = i => i ? 1 : -1;
    const axeTip = i => { const a = rig.axes[i].a * Math.PI / 180; return [rig.hands[i][0] + Math.cos(a) * rig.axes[i].len, rig.hands[i][1] + Math.sin(a) * rig.axes[i].len]; };
    // Axe angles, right hand: planted points up and slightly out; cocked points down and out behind the shoulder.
    // The left hand mirrors them (180 - angle), so both swing through the outside.
    const PLANT = -82, COCK = 58;
    const angFor = (i, aRight) => i ? aRight : 180 - aRight;

    // One move up the wall: the lead hand pulls its axe, swings it in higher; hips rise; one foot then the other kicks
    // in above. T seconds; the hips end at (x1, y1).
    function move(i, x1, y1, T, o = {}) {
      if (T < 0.24) return quick(i, x1, y1, T, o);
      const s = S(i), H0 = rig.hands[i].slice(), hip0 = rig.hip.slice(), F0 = rig.feet.map(f => f.slice());
      const HT = [x1 + s * 5, y1 - 18], FT = [[x1 - 5, y1 + 11], [x1 + 5, y1 + 11]], ax = rig.axes[i];
      let struck = false; const kicked = [false, false];
      const fw = i ? [[0.62, 0.86], [0.4, 0.64]] : [[0.4, 0.64], [0.62, 0.86]];
      return tween(T, u => {
        // The lead hand: pull the axe out (it tips back, foreshortened), carry it up past the helmet, swing it in.
        if (u < 0.42) {
          const k = u / 0.42, e = ease(clamp(k / 0.82));
          const hx = lerp(H0[0], HT[0], e) + s * 2.5 * Math.sin(Math.PI * e), hy = lerp(H0[1], HT[1] - 3, e) + (k > 0.82 ? 3 * easeIn((k - 0.82) / 0.18) : 0);
          rig.hands[i][0] = hx; rig.hands[i][1] = hy;
          if (k < 0.3) { const q = k / 0.3; ax.a = angFor(i, lerp(PLANT, COCK, ease(q))); ax.len = lerp(7, 4, q); }
          else if (k < 0.8) { ax.a = angFor(i, COCK + 8 * Math.sin((k - 0.3) / 0.5 * Math.PI)); ax.len = 4; }
          else { const q = (k - 0.8) / 0.2; ax.a = angFor(i, lerp(COCK, PLANT, easeIn(q))); ax.len = lerp(4, 7, q); }
        } else { rig.hands[i][0] = HT[0]; rig.hands[i][1] = HT[1]; ax.a = angFor(i, PLANT); ax.len = 7; }
        if (!struck && u >= 0.42) { struck = true; const tp = axeTip(i); burst(tp[0], tp[1], o.quiet ? 3 : 5, { cols: CHIPS, v: 26, life: 0.35 }); snd("strike", { soft: true, pan: s * 0.3 }); }
        // Hips: up and over, leaning a little towards the new axe.
        const kh = ease(sub(u, 0.36, 0.86));
        rig.hip[0] = lerp(hip0[0], x1, kh); rig.hip[1] = lerp(hip0[1], y1, kh); rig.lean = s * Math.sin(Math.PI * kh) * 1.2;
        alt = altOf(rig.hip[1] - HIP_OFF);
        // Feet: lift out, up, and kick the front points in.
        for (let f = 0; f < 2; f++) {
          const [a, b] = fw[f], k = sub(u, a, b);
          if (k <= 0) continue;
          const e = ease(k), fs = S(f);
          rig.feet[f][0] = lerp(F0[f][0], FT[f][0], e) + fs * 2.2 * Math.sin(Math.PI * e);
          rig.feet[f][1] = lerp(F0[f][1], FT[f][1], e) - 2 * Math.sin(Math.PI * e);
          if (k >= 1 && !kicked[f]) { kicked[f] = true; burst(FT[f][0], FT[f][1] + 2, 3, { cols: PUFF, v: 14, life: 0.4, gr: 30, kind: "puff" }); snd("step", { pan: fs * 0.3 }); }
        }
      });
    }

    // The quick move, for the pace of a scored climb: the body travels steadily (hips move through the whole move, so
    // one move runs into the next), the lead axe flicks up and bites, the feet follow one after the other.
    function quick(i, x1, y1, T, o = {}) {
      const s = S(i), H0 = rig.hands[i].slice(), hip0 = rig.hip.slice(), F0 = rig.feet.map(f => f.slice());
      const HT = [x1 + s * 5, y1 - 18], FT = [[x1 - 5, y1 + 8], [x1 + 5, y1 + 8]], ax = rig.axes[i];
      let struck = false; const kicked = [false, false];
      // The feet step a little ahead of the hips (knees stay bent), one then the other.
      const fw = i ? [[0.45, 0.82], [0.08, 0.45]] : [[0.08, 0.45], [0.45, 0.82]];
      return tween(T, u => {
        if (u < 0.55) {
          const k = u / 0.55, e = ease(k);
          rig.hands[i][0] = lerp(H0[0], HT[0], e) + s * 2.5 * Math.sin(Math.PI * e); rig.hands[i][1] = lerp(H0[1], HT[1], e) - 2.5 * Math.sin(Math.PI * e);
          ax.a = angFor(i, k < 0.75 ? lerp(PLANT, COCK - 20, Math.sin(Math.PI * k / 1.5)) : lerp(COCK - 20, PLANT, (k - 0.75) / 0.25)); ax.len = lerp(7, 4.5, Math.sin(Math.PI * k));
        } else { rig.hands[i][0] = HT[0]; rig.hands[i][1] = HT[1]; ax.a = angFor(i, PLANT); ax.len = 7; }
        if (!struck && u >= 0.55) { struck = true; const tp = axeTip(i); burst(tp[0], tp[1], 3, { cols: CHIPS, v: 24, life: 0.3 }); if (o.k % 2 === 0) snd("strike", { soft: true, pan: s * 0.3 }); }
        rig.hip[0] = lerp(hip0[0], x1, u); rig.hip[1] = lerp(hip0[1], y1, u); rig.lean = s * Math.sin(Math.PI * u) * 1.2;
        alt = altOf(rig.hip[1] - HIP_OFF);
        for (let f = 0; f < 2; f++) {
          const [a, b] = fw[f], k = sub(u, a, b);
          if (k <= 0) continue;
          const e = ease(k), fs = S(f);
          rig.feet[f][0] = lerp(F0[f][0], FT[f][0], e) + fs * 2.5 * Math.sin(Math.PI * e);
          rig.feet[f][1] = lerp(F0[f][1], FT[f][1], e) - 2.5 * Math.sin(Math.PI * e);
          if (k >= 1 && !kicked[f]) { kicked[f] = true; burst(FT[f][0], FT[f][1] + 2, 2, { cols: PUFF, v: 12, life: 0.35, gr: 30, kind: "puff" }); if (f === i) snd("step", { pan: fs * 0.3 }); }
        }
      });
    }

    // A full strike: wind up big and drive the axe in. kind: "hold" sets a hold where it bites; "skid" glances off.
    function strike(i, kind, idx, onHold) {
      const s = S(i), hip = rig.hip, H0 = rig.hands[i].slice(), ax = rig.axes[i];
      const HT = [hip[0] + s * 5, hip[1] - 19];
      let hit = false, skidY = 0;
      return tween(kind === "skid" ? 0.6 : PACE.strike, u => {
        const U = kind === "skid" ? u / 0.58 : u;
        if (U < 0.62) {
          // Pull out and wind up: the hand rises high over the shoulder, the axe cocked right back; the climber leans
          // away and looks up at the placement.
          const k = U / 0.62, e = ease(k);
          rig.hands[i][0] = lerp(H0[0], hip[0] + s * 3.5, e) + s * 3 * Math.sin(Math.PI * e);
          rig.hands[i][1] = lerp(H0[1], hip[1] - 22, e);
          ax.a = angFor(i, lerp(PLANT, COCK + 22, ease(clamp(k * 1.4)))); ax.len = lerp(7, 3.5, clamp(k * 2));
          rig.lean = -s * e * 1.4; rig.look = s * (k > 0.4 ? 1 : 0);
        } else if (U < 0.72) {
          const k = (U - 0.62) / 0.1, e = easeIn(k);
          rig.hands[i][0] = lerp(hip[0] + s * 3.5, HT[0], e); rig.hands[i][1] = lerp(hip[1] - 22, HT[1], e);
          ax.a = angFor(i, lerp(COCK + 22, PLANT, e)); ax.len = lerp(3.5, 7, e); rig.lean = -s * 1.4 * (1 - e);
        } else if (kind !== "skid") {
          rig.hands[i][0] = HT[0]; rig.hands[i][1] = HT[1]; ax.a = angFor(i, PLANT); ax.len = 7;
          rig.bob = -Math.sin(sub(U, 0.72, 1) * Math.PI) * 1; rig.lean = 0; rig.look = U > 0.9 ? 0 : rig.look;
        }
        if (!hit && U >= 0.72) {
          hit = true;
          const tp = axeTip(i);
          if (kind === "skid") {
            burst(tp[0], tp[1], 5, { cols: ["#ffffff", "#ffe9a8", "#c6ecfa"], v: 34, life: 0.3, kind: "spark" });
            snd("repeat"); shake = reduce ? 0 : 0.6;
          } else {
            burst(tp[0], tp[1], 14, { cols: CHIPS, v: 48, life: 0.55, spread: 3.2 });
            burst(tp[0], tp[1], 6, { cols: ["#ffffff", "#fff6d8"], v: 70, life: 0.22, gr: 0, kind: "spark" });
            const hd = { x: tp[0] - s * 1, y: tp[1] + 2, born: clock, i: idx };
            holds.push(hd);
            snd("strike", { pan: s * 0.3 }); snd("hold", { i: idx });
            shake = reduce ? 0 : 1;
            try { onHold && onHold(idx); } catch (e) { setTimeout(() => { throw e; }); }
          }
        }
        if (kind === "skid" && u >= 0.42) {
          // The pick skates down the hard ice, leaving a white scratch, and the climber pulls it back and re-plants.
          const k = sub(u, 0.42, 0.7), back = sub(u, 0.74, 1);
          const sy = 5 * easeOut(k);
          if (k > 0 && k < 1 && Math.random() < 0.5) { const tp = axeTip(i); burst(tp[0], tp[1], 1, { cols: PUFF, v: 10, life: 0.5, gr: 20, kind: "puff" }); }
          if (k > 0 && sy - skidY > 0.5) { const tp = axeTip(i); marks.push({ x: tp[0], y: tp[1], born: clock }); skidY = sy; }
          rig.hands[i][0] = lerp(HT[0], hip[0] + s * 5, back) + s * 0.8 * (1 - back) * k;
          rig.hands[i][1] = lerp(HT[1] + sy, hip[1] - 17, ease(back));
          ax.a = angFor(i, PLANT + 12 * k * (1 - back)); ax.len = 7;
          rig.look = back > 0.6 ? 0 : s; rig.lean = s * 0.8 * k * (1 - back);
          if (u > 0.7 && u < 0.74 && !strike._puff) { strike._puff = true; burst(rig.hands[i][0], rig.hands[i][1] - 7, 6, { cols: PUFF, v: 18, life: 0.6, gr: 25, kind: "puff" }); }
          if (u >= 1) strike._puff = false;
        }
      });
    }

    // Bring the trailing hand back up level with the other: a short tap, so the climber always rests with both axes high.
    function settle() {
      const i = rig.hands[0][1] > rig.hands[1][1] ? 0 : 1, s = S(i), H0 = rig.hands[i].slice(), ax = rig.axes[i];
      const HT = [rig.hip[0] + s * 5, rig.hip[1] - 17], F0 = rig.feet.map(f => f.slice()), FT = [[rig.hip[0] - 5, rig.hip[1] + 11], [rig.hip[0] + 5, rig.hip[1] + 11]];
      if (Math.hypot(H0[0] - HT[0], H0[1] - HT[1]) < 2) return Promise.resolve();
      let hit = false;
      return tween(0.2, u => {
        const e = ease(u);
        for (let f = 0; f < 2; f++) { rig.feet[f][0] = lerp(F0[f][0], FT[f][0], e); rig.feet[f][1] = lerp(F0[f][1], FT[f][1], e); }
        rig.hands[i][0] = lerp(H0[0], HT[0], e) + s * 2 * Math.sin(Math.PI * e); rig.hands[i][1] = lerp(H0[1], HT[1], e) - 2 * Math.sin(Math.PI * e);
        ax.a = angFor(i, u < 0.75 ? lerp(PLANT, COCK, Math.sin(Math.PI * u / 0.75)) : PLANT); ax.len = u < 0.75 ? lerp(7, 4.5, Math.sin(Math.PI * u / 0.75)) : 7;
        rig.lean *= 0.9;
        if (!hit && u > 0.8) { hit = true; const tp = axeTip(i); burst(tp[0], tp[1], 3, { cols: CHIPS, v: 20, life: 0.3 }); snd("strike", { soft: true }); }
      }).then(() => { rig.lean = 0; lastLead = i; });
    }

    // Climb from the climber's altitude to m: moves of about 20 pixels, spread over T seconds.
    async function pitch(m, T) {
      const y0 = rig.hip[1], y1 = hipY(m), n = Math.max(1, Math.round((y0 - y1) / 21)), dt = T / n, a0 = alt;
      // Gentle ease over the whole pitch: the first and last moves are short, the middle ones long.
      const P = k => { const t = k / n; return n < 3 ? t : t * t * (3 - 2 * t) * 0.6 + t * 0.4; };
      for (let k = 1; k <= n; k++) {
        const a = lerp(a0, m, P(k)), lead = 1 - lastLead;
        await move(lead, routeX(a), hipY(a), dt, { k });
        lastLead = lead;
        checkDiscover();
      }
      alt = m;
    }
    function checkDiscover() {
      if (!discovered && alt >= CAIRN.m - 140) {
        discovered = true;
        const x = routeX(CAIRN.m) + CAIRN.dx + 6, y = yOf(CAIRN.m) - 3;
        for (let k = 0; k < 3; k++) setTimeout(() => !destroyed && burst(x, y, 4, { cols: ["#fff6d8", "#ffffff"], v: 16, life: 0.6, gr: -6, kind: "spark" }), k * 160);
        snd("discover");
        try { opts.onDiscover && opts.onDiscover(); } catch (e) { setTimeout(() => { throw e; }); }
      }
    }

    // Reduced motion: no long camera moves. Take a still of the picture, make the change, and fade the still away.
    function crossfade(dur = 0.6) { sg.clearRect(0, 0, vw, vh); sg.drawImage(view, 0, 0); fade = 1; fadeDur = dur; camMode = "snap"; stepCamera(0); return wait(dur).then(() => { camMode = "follow"; }); }
    function placeAt(m, o = {}) {
      m = clamp(m, 0, MAX_M); alt = m;
      tweens.length = 0;
      flag = null; summited = false; golden = 0; camMode = "follow";
      CL.rest(rig, routeX(m), hipY(m));
      if (m >= MAX_M && o.summit !== false) toSummitState();
      if (alt < CAIRN.m - 140) discovered = false;
      for (let i = holds.length - 1; i >= 0; i--) if (altOf(holds[i].y) > m + 220) holds.splice(i, 1);
      const T = camTarget(); cam.x = T.x; cam.y = T.y; cam.vx = cam.vy = 0;
    }
    function toSummitState() {
      const x = routeX(MAX_M);
      CL.rest(rig, x, TY - 13, { stand: true });
      flag = { x: x + 9, y: TY, born: -10, unfurl: 1 };
      summited = true; golden = 1; camMode = "pano"; discovered = true;
    }

    // ----- The frame -----
    function wake() { if (!raf && !destroyed) { last = performance.now(); raf = requestAnimationFrame(frame); } }
    function frame(now) {
      raf = 0; if (destroyed) return;
      let dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      if (document.hidden) dt = 0;
      clock += dt * rush;
      const t1 = performance.now();
      runTweens();
      idle(dt);
      stepCamera(dt);
      render(dt);
      const ms = performance.now() - t1;
      perf.n++; perf.sum += ms; perf.max = Math.max(perf.max, ms); if (perf.frames.length > 600) perf.frames.shift(); perf.frames.push(ms);
      if (sound && sound.ambience && (perf.n % 15 === 0)) try { sound.ambience(camAlt()); } catch { /* ignore */ }
      if (!document.hidden) raf = requestAnimationFrame(frame);
    }
    document.addEventListener("visibilitychange", onVis);
    function onVis() { if (!document.hidden) wake(); }

    // Idle life: breathing, looking about, the odd shrug against the wind.
    function idle(dt) {
      const t = clock;
      rig.bob = tweens.length && !summited ? rig.bob * 0.8 : (Math.sin(t * 2.2) > 0.35 ? 1 : 0);
      if (tweens.length) return;
      nextLook -= dt;
      if (nextLook <= 0) { lookTo = lookTo ? 0 : (Math.random() < 0.5 ? -1 : 1); nextLook = lookTo ? 1.2 + Math.random() * 1.2 : 2.5 + Math.random() * 3; }
      rig.look = lookTo;
      if (!summited) rig.lean = Math.sin(t * 0.7) * 0.4;
    }

    function windAt(a, t) { const base = table(WIND, a); const gust = 0.55 + 0.45 * Math.sin(t * 0.37 + 1) * Math.sin(t * 0.21) + 0.2 * Math.sin(t * 1.7); return clamp(base * (0.6 + 0.7 * gust), 0, 1.2); }

    function render(dt) {
      const t = reduce ? clock * 0.5 : clock;
      const ca = camAlt(), wind = windAt(ca, t);
      // Camera: the view's top-left in world pixels, whole pixels for drawing, the remainder for a smooth copy.
      let sx = 0, sy = 0;
      if (shake > 0) { sx = (Math.random() - 0.5) * shake * 1.6; sy = (Math.random() - 0.5) * shake * 1.6; shake = Math.max(0, shake - dt * 6); }
      const left = cam.x - vw / 2 + sx, top = cam.y - vh / 2 + sy, ix = Math.floor(left), iy = Math.floor(top), fx = left - ix, fy = top - iy;
      const ox = -ix, oy = -iy;
      const cy = bandC();

      // ----- Sky -----
      const [cTop, cMid, cHor] = skyAt(ca + (camMode === "pano" ? 300 : 0));
      const hy = Math.round(cy + vh * 0.12 + (ca / MAX_M) * vh * 0.12);
      const grd = g.createLinearGradient(0, 0, 0, vh), hk = clamp(hy / vh, 0.2, 0.98);
      grd.addColorStop(0, cTop); grd.addColorStop(hk * 0.55, cMid); grd.addColorStop(hk, cHor); grd.addColorStop(1, cHor);
      g.fillStyle = grd; g.fillRect(0, 0, vw, vh);

      // ----- The sun: low to the east, hidden behind the ridges at base camp, rising clear of them as you climb -----
      const sunX = Math.round(vw * 0.78 - (cam.x - CX) * 0.02), sunY = Math.round(cy + (6500 - ca) * -0.0 + (ca < 6000 ? (5600 - ca) * -0.018 : 0) - 18 + (ca > 5600 ? (ca - 5600) * 0.01 : 0));
      const sunWarm = smooth(3000, 6000, ca);
      {
        const glow = g.createRadialGradient(sunX, sunY, 2, sunX, sunY, 90 + 60 * sunWarm);
        glow.addColorStop(0, `rgba(255,${Math.round(244 - 40 * sunWarm)},${Math.round(214 - 90 * sunWarm)},${0.55 + 0.3 * sunWarm})`);
        glow.addColorStop(0.25, `rgba(255,${Math.round(225 - 40 * sunWarm)},${Math.round(180 - 70 * sunWarm)},${0.22 + 0.2 * sunWarm})`);
        glow.addColorStop(1, "rgba(255,210,150,0)");
        g.fillStyle = glow; g.fillRect(0, 0, vw, vh);
        ell(g, sunX, sunY, 7, 7, `rgb(255,${Math.round(236 - 30 * sunWarm)},${Math.round(190 - 70 * sunWarm)})`);
        ell(g, sunX, sunY, 5, 5, "#fffaf0");
      }
      // Sun rays at the summit, slowly turning.
      if (golden > 0.01 && !low) {
        g.save(); g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.05 * golden;
        for (let k = 0; k < 7; k++) { const a = k / 7 * TAU + t * 0.03, b = a + 0.07; poly(g, [[sunX, sunY], [sunX + Math.cos(a) * 400, sunY + Math.sin(a) * 400], [sunX + Math.cos(b) * 400, sunY + Math.sin(b) * 400]], "#ffd9a0"); }
        g.restore();
      }

      // ----- Far ranges and great peaks -----
      const tile = (img, x, y) => { const w = img.width; let xx = ((x % w) + w) % w - w; for (; xx < vw; xx += w) g.drawImage(img, Math.round(xx), Math.round(y)); };
      // Below each strip its own haze carries on down, so no bare sky shows beneath the ranges.
      const farY = Math.round(cy + (ca - 2600) * 0.011 - FH + 72), peakY = Math.round(cy + (ca - 3300) * 0.028 - FH + 122);
      if (far) { tile(far, -(cam.x - CX) * 0.08 - 300, farY); g.fillStyle = "#c3d0e8"; g.fillRect(0, farY + FH - 1, vw, vh); }
      if (peaks) { tile(peaks, -(cam.x - CX) * 0.15 - 520, peakY); g.fillStyle = "#c6bdd5"; g.fillRect(0, peakY + FH - 1, vw, vh); }
      // ----- The sea of cloud: it rises into view on the upper mountain and lies far below at the top -----
      const seaK = smooth(4200, 4900, ca);
      if (seaK > 0.01 && sea) {
        // It rises into view from below rather than fading in, so the billows never show through each other.
        const syy = Math.round(cy + (ca - 5150) * 0.05 + 34 + (1 - seaK) * vh * 0.6), drift = reduce ? 0 : t * 1.6;
        tile(sea, -(cam.x - CX) * 0.3 - drift, syy); g.fillStyle = "#857fae"; g.fillRect(0, syy + CH - 1, vw, vh);
      }

      // ----- The neighbouring mountains -----
      const mxo = Math.round(vw / 2 - MCX - (cam.x - CX) * MP), myo = Math.round(cy - (MY0 - (Y0 - cam.y) * MP * 0 - ((Y0 - cam.y)) * MP) - 0) ;
      // Mid canvas row for altitude a is myOf(a); the camera's centre altitude ca sits at the view's centre.
      const midTop = Math.round(cy - myOf(ca));
      if (mid) { g.drawImage(mid, mxo, midTop); if (midTop + MH < vh) { g.fillStyle = "#c5d3e6"; g.fillRect(0, midTop + MH, vw, vh); } }
      // ----- The face -----
      g.drawImage(face, ox, oy);
      // Beyond the world's edges: the valley floor carries on.
      const gyS = GY + oy + 4; if (ox > 0) { g.fillStyle = "#c3d1e8"; g.fillRect(0, gyS, ox, vh); } if (ox + WW < vw) { g.fillStyle = "#c3d1e8"; g.fillRect(ox + WW, gyS, vw, vh); }
      if (WH + oy < vh) { g.fillStyle = "#d6e2f2"; g.fillRect(0, WH + oy, vw, vh); }

      // ----- Live things in the world -----
      const vis = (y, pad = 40) => y + oy > -pad && y + oy < vh + pad;
      // Base camp: prayer flags on their line, the stove's smoke, the warm tent flickering.
      if (vis(GY)) {
        const x0 = FLAGS_BASE.x0, x1 = FLAGS_BASE.x1, y0 = GY - 12, y1 = GY - 8;
        line(g, x0 + ox, y0 + oy, x0 + ox, GY + 6 + oy, "#6b4a32"); line(g, x1 + ox, y1 + oy, x1 + ox, GY + 7 + oy, "#6b4a32");
        const fc = ["#2f6fc0", "#f4f6f8", "#d8382e", "#3a9a56", "#f1c232"];
        for (let k = 0; k <= 22; k++) {
          const u = k / 22, x = lerp(x0, x1, u), y = lerp(y0, y1, u) + Math.sin(u * Math.PI) * 4;
          px(g, x + ox, y + oy, "#8a8f99");
          if (k % 2 === 1 && k < 22) { const c = fc[((k - 1) / 2) % 5], fl = Math.sin(t * (4 + wind * 6) + k) * (0.5 + wind); rect(g, x + ox, y + oy + 1, 2, 2, c); px(g, x + ox + (fl > 0.3 ? 1 : 0), y + oy + 3, c); }
        }
        const sx0 = CX + 37, sy0 = GY + 8 + 6;
        if (!reduce && Math.random() < dt * 9) smoke.push({ x: sx0, y: sy0 - 4, life: 0, max: 2.6 + Math.random(), ph: Math.random() * TAU });
        for (let i = smoke.length - 1; i >= 0; i--) {
          const s = smoke[i]; s.life += dt; if (s.life > s.max) { smoke.splice(i, 1); continue; }
          const k = s.life / s.max; s.y -= dt * 9; s.x += dt * (3 + wind * 14) * k + Math.sin(t * 2 + s.ph) * dt * 2;
          g.globalAlpha = 0.45 * (1 - k); rect(g, s.x + ox, s.y + oy, k > 0.4 ? 2 : 1, k > 0.4 ? 2 : 1, "#d7dde6"); g.globalAlpha = 1;
        }
        if (Math.sin(t * 7) + Math.sin(t * 11.3) > 1.2) { const x = CX - 63 + ox, y = groundY(CX - 64) + 6 + oy; px(g, x, y - 2, "#fff6c8"); }
      }
      // Mountain goats on their ledges: grazing, looking up, a flick of the tail.
      for (const gt of GOATS) { const y = yOf(gt.m); if (!vis(y)) continue; drawGoat(g, routeX(gt.m) + gt.dx + ox, y + oy, gt, t); }
      // Glints of light in the frozen waterfall and the streams.
      for (const gl of glints) { const y = yOf(gl.m); if (!vis(y, 4)) continue; const k = Math.sin(t * 1.3 + gl.ph * 7); if (k > 0.96) { const x = Math.round(routeX(gl.m) + gl.dx + ox), yy = Math.round(y + oy); px(g, x, yy, "#ffffff"); if (k > 0.985) { px(g, x - 1, yy, "#c6ecfa"); px(g, x + 1, yy, "#c6ecfa"); px(g, x, yy - 1, "#c6ecfa"); px(g, x, yy + 1, "#c6ecfa"); } } }
      // The abandoned camp's torn fly, worrying at the wind.
      { const y = yOf(CAMP.m); if (vis(y)) { const x = routeX(CAMP.m) + CAMP.dx - 3 + ox, yy = y - 4 + oy; for (let k = 1; k <= 4; k++) px(g, x + k, yy + Math.round(Math.sin(t * (8 + wind * 6) - k) * (0.4 + 0.3 * k)), k % 2 ? "#c9b46a" : "#9b8a4a"); } }
      // The register on the cairn: the frozen flags tremble; a glint off the tin.
      { const y = yOf(CAIRN.m); if (vis(y)) { const x = routeX(CAIRN.m) + CAIRN.dx + ox; if (Math.sin(t * 0.9) > 0.97 || (discovered && Math.sin(t * 2.4) > 0.9)) { const gx = Math.round(x + 7), gy = Math.round(y - 3 + oy); px(g, gx, gy, "#ffffff"); px(g, gx - 1, gy, "#fff0c0"); px(g, gx + 1, gy, "#fff0c0"); px(g, gx, gy - 1, "#fff0c0"); px(g, gx, gy + 1, "#fff0c0"); } } }
      // Alpine choughs, wheeling on the updraught.
      for (const b of birds) {
        const y = yOf(b.m); if (!vis(y, 60)) continue;
        const a = t * 0.5 + b.ph, bx = routeX(b.m) + b.dx + Math.cos(a) * b.r + ox, by = y + Math.sin(a) * b.r * 0.35 + oy, fl = Math.sin(t * 9 + b.ph) > 0;
        px(g, bx, by, "#14161c"); px(g, bx + 1, by, "#14161c"); px(g, bx - 1, by - (fl ? 1 : 0), "#14161c"); px(g, bx + 2, by - (fl ? 1 : 0), "#14161c"); if (fl) { px(g, bx - 2, by - 1, "#14161c"); px(g, bx + 3, by - 1, "#14161c"); } else { px(g, bx - 2, by + 1, "#14161c"); px(g, bx + 3, by + 1, "#14161c"); }
      }
      // Spindrift: snow streaming off the buttress's edges in the wind on the upper mountain.
      if (!low && !reduce && ca > 3600 && Math.random() < dt * 30 * smooth(3600, 4300, ca) * (1 - smooth(5700, 6100, ca))) {
        const y = cam.y + (Math.random() - 0.5) * vh, [L, R] = faceAt(y);
        if (R > L) parts.push({ x: R, y, vx: 30 + wind * 60, vy: -4 + Math.random() * 8, life: 0, max: 0.9 + Math.random() * 0.8, c: Math.random() < 0.5 ? "#ffffff" : "#dfe9f6", gr: 4, kind: "drift" });
      }

      // ----- The route: anchors and the rope running down through them -----
      drawRoute(ox, oy, t, wind);
      // Scratches the axe left glancing off (they fade).
      for (let i = marks.length - 1; i >= 0; i--) { const mk = marks[i], k = (clock - mk.born) / 3; if (k > 1) { marks.splice(i, 1); continue; } g.globalAlpha = 1 - k; px(g, mk.x + ox, mk.y + oy, "#f0fbff"); g.globalAlpha = 1; }

      // ----- The summit flag, the climber -----
      if (flag) CL.drawFlag(g, flag.x, flag.y, ox, oy, { t, wind, unfurl: flag.unfurl });
      CL.draw(g, rig, ox, oy, { t, wind });

      // ----- Particles: ice chips, sparks, puffs, spindrift -----
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]; p.life += dt; if (p.life > p.max) { parts.splice(i, 1); continue; }
        p.vy += p.gr * dt; p.vx += (p.kind === "puff" ? wind * 10 : 0) * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.kind === "puff" || p.kind === "drift") { p.vx *= 1 - dt * 2; p.vy *= 1 - dt * 2; }
        const k = p.life / p.max; g.globalAlpha = p.kind === "spark" ? 1 - k : p.kind === "puff" ? 0.8 * (1 - k) : p.kind === "drift" ? 0.7 * (1 - k) : 1 - k * k;
        px(g, p.x + ox, p.y + oy, p.c); if (p.kind === "puff" && k < 0.5) px(g, p.x + ox + 1, p.y + oy, p.c);
        g.globalAlpha = 1;
      }

      // ----- Weather in front: falling snow, wind streaks, cloud banks drifting across -----
      const fall = table(SNOWFALL, ca), n = Math.round(flakes.length * fall);
      const dCamY = (cam.y - (render.lastY == null ? cam.y : render.lastY)), dCamX = (cam.x - (render.lastX == null ? cam.x : render.lastX)); render.lastY = cam.y; render.lastX = cam.x;
      for (let i = 0; i < n; i++) {
        const f = flakes[i], sp = reduce ? 0.35 : 1;
        f.y += (dt * (0.035 + 0.05 * f.z) * sp * (1 + wind * 0.5)) - dCamY * f.z / vh;
        f.x += (dt * (wind * 0.12 * f.z + Math.sin(t * 1.3 + f.ph) * 0.004) * sp) - dCamX * f.z / vw;
        f.y = ((f.y % 1) + 1) % 1; f.x = ((f.x % 1) + 1) % 1;
        const x = Math.round(f.x * vw), y = Math.round(f.y * vh);
        g.globalAlpha = f.z > 1 ? 0.95 : 0.35 + f.z * 0.45; g.fillStyle = f.k < 0.2 ? "#dfe9f6" : "#ffffff";
        g.fillRect(x, y, f.z > 1.05 ? 2 : 1, f.z > 1.05 ? 2 : 1);
        if (wind > 0.6 && f.z > 0.7 && !reduce) { g.globalAlpha *= 0.5; g.fillRect(x - 1, y, 1, 1); g.fillRect(x - 2, y, 1, 1); }
      }
      g.globalAlpha = 1;
      if (!reduce && wind > 0.55) {
        const k = clamp((wind - 0.55) * 1.6);
        for (const s of streaks) {
          s.x += dt * s.v * (0.8 + wind); if (s.x > 1.3) { s.x = -0.3; s.y = Math.random(); }
          g.globalAlpha = 0.18 * k; g.fillStyle = "#ffffff"; g.fillRect(Math.round(s.x * vw), Math.round(s.y * vh), Math.round(s.l * (0.6 + wind)), 1); g.globalAlpha = 1;
        }
      }
      const mist = smooth(4100, 4600, ca) * (1 - smooth(4900, 5400, ca));
      if (mist > 0.02 && !low && banks) {
        const b = banks[1], bx = ((t * 9) % (vw + b.width * 2)) - b.width;
        g.globalAlpha = 0.5 * mist; g.drawImage(b, Math.round(reduce ? vw * 0.1 : bx), Math.round(cy + 30)); g.globalAlpha = 0.4 * mist; g.drawImage(banks[0], Math.round(reduce ? vw * 0.6 : vw - bx * 0.7), Math.round(cy - 80)); g.globalAlpha = 1;
      }
      // Golden light washing over everything at the top.
      if (golden > 0.01) { g.save(); g.globalCompositeOperation = "soft-light"; g.globalAlpha = 0.35 * golden; g.fillStyle = "#ffb85c"; g.fillRect(0, 0, vw, vh); g.restore(); }

      // ----- A fading still (reduced motion's way of moving) -----
      if (fade > 0) { g.globalAlpha = ease(fade); g.drawImage(snap, 0, 0); g.globalAlpha = 1; fade = Math.max(0, fade - dt / fadeDur); }

      // ----- To the screen -----
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(view, 0, 0, vw, vh, Math.round(-fx * PS), Math.round(-fy * PS), vw * PS, vh * PS);
    }

    // The route: each hold an ice screw with an orange quickdraw, the rope from the climber's harness down through
    // every one of them to the belay stake at base camp.
    function drawRoute(ox, oy, t, wind) {
      const pts = [[rig.hip[0], rig.hip[1] + 3]];
      for (let i = holds.length - 1; i >= 0; i--) pts.push([holds[i].x, holds[i].y + 2]);
      pts.push([CX + 3, GY - 2]);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
        if (Math.max(ay, by) + oy < -10 || Math.min(ay, by) + oy > vh + 10) continue;
        const len = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.round(len * 1.2)), sag = Math.min(5, len * 0.05);
        let lx = null, ly = null;
        for (let k = 0; k <= n; k++) {
          const u = k / n, x = lerp(ax, bx, u) + Math.sin(u * Math.PI) * (sag * 0.6 + Math.sin(t * 1.4 + i) * wind * 1.2), y = lerp(ay, by, u) + Math.sin(u * Math.PI) * sag * 0.3;
          const X = Math.round(x + ox), Y = Math.round(y + oy);
          if (X === lx && Y === ly) continue; lx = X; ly = Y;
          g.fillStyle = "#2aa594"; g.fillRect(X, Y, 1, 1);
        }
      }
      for (const h of holds) {
        const X = Math.round(h.x + ox), Y = Math.round(h.y + oy); if (Y < -12 || Y > vh + 12) continue;
        const age = clock - h.born;
        // A ring of light where the hold has just been set.
        if (age < 0.6) { const k = age / 0.6, r = 2 + k * 9; g.globalAlpha = 1 - k; for (let a = 0; a < 16; a++) { const an = a / 16 * TAU; px(g, X + Math.cos(an) * r, Y + Math.sin(an) * r, "#fff3c4"); } g.globalAlpha = 1; }
        rect(g, X - 1, Y - 1, 3, 1, "#8b96a6"); px(g, X, Y - 1, "#f4f8fb");        // the screw's hanger
        rect(g, X, Y, 1, 2, "#ff8c26"); px(g, X, Y + 2, "#ffb15e");               // the quickdraw's sling
        px(g, X - 1, Y + 3, "#cfd7e0"); px(g, X + 1, Y + 3, "#cfd7e0"); px(g, X, Y + 4, "#cfd7e0");   // carabiner
        // Now and then a hold catches the light, so the line reads from far off.
        if (Math.sin(t * 0.8 + h.i * 1.7) > 0.95) { px(g, X, Y - 2, "#ffffff"); px(g, X - 2, Y - 1, "#fff3c4"); px(g, X + 2, Y - 1, "#fff3c4"); }
      }
    }

    // ----- The public API -----
    const api = {
      resize,
      zoneAt,
      setAltitude(m, o = {}) {
        m = clamp(+m || 0, 0, MAX_M);
        if (o.instant || (!o.glide && Math.abs(m - alt) < 1)) { placeAt(m, o); wake(); return Promise.resolve(); }
        if (reduce || m < alt || summited) { const p = crossfade(0.5); placeAt(m, o); return p; }
        // A short glide up: the climber scrambles there, quicker than a scored climb.
        busy++;
        return pitch(m, clamp((m - alt) / 1000 * 0.6, 0.3, 1.2)).then(settle).then(() => { if (--busy <= 0) rush = 1; });
      },
      setRoute(list) {
        holds.length = 0;
        (list || []).forEach((m, i) => { const a = clamp(+m, 0, MAX_M), s = i % 2 ? 1 : -1; holds.push({ x: routeX(a + 120) + s * 6, y: yOf(a) - 14, born: -10, i }); });
        holdCount = holds.length; wake();
      },
      async climb(fromM, toM, o = {}) {
        fromM = clamp(+fromM || 0, 0, MAX_M); toM = clamp(+toM || 0, 0, MAX_M);
        const n = clamp(Math.round(o.holds || 0), 0, 6), onHold = o.onHold, speed = o.speed || 1;
        if (Math.abs(alt - fromM) > 1) placeAt(fromM, { summit: false });
        if (summited) placeAt(fromM, { summit: false });
        busy++;
        try {
          if (n === 0 && toM <= fromM + 1) { await strike(1 - lastLead, "skid", holdCount); return; }
          if (reduce) {
            for (let k = 0; k < n; k++) { await strike(1 - lastLead, "hold", holdCount++, onHold); lastLead = 1 - lastLead; }
            const p = crossfade(0.7); CL.rest(rig, routeX(toM), hipY(toM)); alt = toM; checkDiscover(); await p; return;
          }
          const legs = Math.max(1, n), d = (toM - fromM) / legs;
          for (let k = 0; k < legs; k++) {
            if (k < n) { await strike(1 - lastLead, "hold", holdCount++, onHold); lastLead = 1 - lastLead; }
            if (d > 0) await pitch(fromM + d * (k + 1), PACE.pitch * d / 1000 / speed);
          }
          await settle();
          alt = toM;
        } finally { if (--busy <= 0) rush = 1; }
      },
      async summit() {
        if (summited) return;
        busy++;
        try {
          if (alt < MAX_M - 1) await api.climb(alt, MAX_M, { holds: 0 });
          if (reduce) {
            const p = crossfade(0.9); toSummitState(); flag.born = clock; snd("summit"); await p; await wait(0.6); return;
          }
          // The final pull-up: arms press down on the summit snow, a knee comes over, the climber stands.
          const x = routeX(MAX_M), hip0 = rig.hip.slice(), H0 = rig.hands.map(h => h.slice()), F0 = rig.feet.map(f => f.slice());
          await tween(0.9, u => {
            const a = ease(sub(u, 0, 0.5)), b = ease(sub(u, 0.4, 1));
            rig.hip[0] = lerp(hip0[0], x, b); rig.hip[1] = lerp(hip0[1], TY - 3, a) + (TY - 13 - (TY - 3)) * b;
            rig.lean = Math.sin(a * Math.PI) * -1.2;
            for (let i = 0; i < 2; i++) {
              const s = S(i);
              // Hands stay on the snow while the body comes up past them, then drop to the sides.
              rig.hands[i][0] = lerp(H0[i][0], x + s * 5, b); rig.hands[i][1] = lerp(H0[i][1] + 4 * a, TY - 14, b);
              if (u < 0.12) { rig.hands[i][1] = H0[i][1] + 4 * easeOut(u / 0.12) * 0; }
              rig.axes[i].a = angFor(i, lerp(PLANT, 80, b)); rig.axes[i].len = lerp(7, 6, b);
            }
            // The left knee over the edge first, then the right foot follows.
            const k1 = ease(sub(u, 0.25, 0.6)), k2 = ease(sub(u, 0.55, 0.92));
            rig.feet[0][0] = lerp(F0[0][0], x - 2, k1) - Math.sin(k1 * Math.PI) * 3; rig.feet[0][1] = lerp(F0[0][1], TY, k1) - Math.sin(k1 * Math.PI) * 4;
            rig.feet[1][0] = lerp(F0[1][0], x + 2, k2) + Math.sin(k2 * Math.PI) * 3; rig.feet[1][1] = lerp(F0[1][1], TY, k2) - Math.sin(k2 * Math.PI) * 4;
            rig.stand = u > 0.7 ? 1 : 0;
            alt = MAX_M;
          });
          burst(x + 2, TY, 5, { cols: PUFF, v: 16, life: 0.5, gr: 20, kind: "puff" }); snd("step");
          CL.rest(rig, x, TY - 13, { stand: true }); summited = true;
          // The flag: drawn from the pack, raised, driven into the snow; it unfurls in the wind.
          const R0 = rig.hands[1].slice(); let planted = false;
          await tween(0.85, u => {
            const a = ease(sub(u, 0, 0.25)), b = ease(sub(u, 0.25, 0.5)), c = easeIn(sub(u, 0.5, 0.62)), d = ease(sub(u, 0.7, 1));
            rig.axes[1].len = u < 0.15 ? 6 : 0;
            if (u < 0.25) { rig.hands[1][0] = lerp(R0[0], x + 3, a); rig.hands[1][1] = lerp(R0[1], TY - 24, a); rig.look = 1; }
            else if (u < 0.5) { rig.hands[1][0] = lerp(x + 3, x + 8, b); rig.hands[1][1] = lerp(TY - 24, TY - 30, b); rig.flagPole = { hand: 1, len: lerp(4, 14, b), a: -95 }; }
            else if (u < 0.7) { rig.hands[1][0] = lerp(x + 8, x + 9, c); rig.hands[1][1] = lerp(TY - 30, TY - 20, c); rig.flagPole = { hand: 1, len: 14, a: 92 }; }
            if (!planted && u >= 0.62) { planted = true; rig.flagPole = null; flag = { x: x + 9, y: TY, born: clock, unfurl: 0 }; burst(x + 9, TY, 9, { cols: PUFF, v: 22, life: 0.6, gr: 20, kind: "puff" }); shake = 0.7; snd("summit"); golden = 0.001; }
            if (u >= 0.7) { rig.hands[1][0] = lerp(x + 9, x + 5, d); rig.hands[1][1] = lerp(TY - 20, TY - 14, d); rig.look = 0; }
            if (flag) flag.unfurl = easeOut(sub(u, 0.62, 1));
          });
          rig.axes[1].len = 6; rig.axes[1].a = 80;
          // Arms up, the panorama opens: the camera lifts away, the light turns gold.
          camMode = "pano";
          await tween(1.4, u => {
            const up = ease(sub(u, 0, 0.25)), down = ease(sub(u, 0.75, 1));
            const k = up * (1 - down);
            rig.hands[0][0] = x - lerp(5, 7, k); rig.hands[0][1] = lerp(TY - 14, TY - 31, k);
            rig.hands[1][0] = x + lerp(5, 7, k); rig.hands[1][1] = lerp(TY - 14, TY - 31, k);
            rig.axes[0].a = lerp(100, 180 + 60, k); rig.axes[1].a = lerp(80, -60, k);
            golden = Math.max(golden, ease(u));
          });
          CL.rest(rig, x, TY - 13, { stand: true });
          golden = 1;
        } finally { if (--busy <= 0) rush = 1; }
      },
      // The UI covers top/bottom CSS pixels of the canvas: frame the climber in the band between.
      setInset(o = {}) { inset = { top: Math.max(0, +o.top || 0), bottom: Math.max(0, +o.bottom || 0) }; if (!busy) { const T = camTarget(); cam.x = T.x; cam.y = T.y; cam.vx = cam.vy = 0; } wake(); },
      // Finish whatever climb()/summit() is running in about 0.3 s: the scene's clock runs 20 times faster until it
      // resolves. Every onHold still fires, in order.
      hurry() { if (busy > 0) rush = 20; },
      get altitude() { return alt; },
      get busy() { return busy > 0; },
      perf() { const f = perf.frames.slice().sort((a, b) => a - b); return { frames: perf.n, avg: +(perf.sum / Math.max(1, perf.n)).toFixed(3), p95: +(f[Math.floor(f.length * 0.95)] || 0).toFixed(3), max: +perf.max.toFixed(3), paintMs: +paintMs.toFixed(1), scale: PS, view: [vw, vh] }; },
      resetPerf() { perf.n = 0; perf.sum = 0; perf.max = 0; perf.frames.length = 0; },
      destroy() { destroyed = true; cancelAnimationFrame(raf); raf = 0; document.removeEventListener("visibilitychange", onVis); window.removeEventListener("resize", onWin); tweens.forEach(t => t.res()); tweens.length = 0; },
    };
    const onWin = () => resize();
    if (opts.autoResize) window.addEventListener("resize", onWin);
    resize();
    placeAt(0);
    wake();
    return api;
  }

  // A mountain goat (Oreamnos americanus): shaggy white coat, black horns and hooves, a beard. Faces dir.
  // Sprites (facing right): W coat, S shaded coat, k horn/hoof, o muzzle, s beard. Each gets a dark outline so it
  // reads against snow as well as rock.
  const GOAT = {
    stand: ["...........k..", "..........kk..", ".........WWW..", ".........WWWo.", "..WWW...WWWW..", ".WWWWWWWWWW...", "WWWWWWWWWWW...", "SWWWWWWWWWSs..", ".SSWWWWWSS.s..", ".S.S...S.S....", ".k.k...k.k...."],
    graze: ["..............", "..............", "..............", "..............", "..WWW.........", ".WWWWWWWWW....", "WWWWWWWWWWWk..", "SWWWWWWWWWWWk.", ".SSWWWWWSSWWW.", ".S.S...S.SsWo.", ".k.k...k.k...."],
    lie: ["..............", "..............", "..............", "..............", "..............", "..........k...", ".........kk...", "........WWW...", "..WWWWWWWWWWo.", ".WWWWWWWWWWs..", "SSSSSSSSSSS..."],
  };
  const GOAT_C = { W: "#f6f4ec", S: "#c9c3b4", k: "#17161a", o: "#5a5552", s: "#ddd8cc" };
  function goatSprite(rows) {
    const h = rows.length, w = rows[0].length, c = canvas(w + 2, h + 2), g = c.getContext("2d"), f = canvas(w + 2, h + 2), fg = f.getContext("2d");
    const on = (x, y) => y >= 0 && y < h && x >= 0 && x < w && rows[y][x] !== ".";
    for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) {
      if (on(x, y)) { g.fillStyle = GOAT_C[rows[y][x]]; g.fillRect(x + 1, y + 1, 1, 1); }
      else if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) { g.fillStyle = "rgba(40,38,48,0.85)"; g.fillRect(x + 1, y + 1, 1, 1); }
    }
    fg.translate(w + 2, 0); fg.scale(-1, 1); fg.drawImage(c, 0, 0);
    return { r: c, l: f, w: w + 2, h: h + 2 };
  }
  let GS = null;
  function drawGoat(g, x, y, gt, t) {
    if (!GS) GS = { stand: goatSprite(GOAT.stand), graze: goatSprite(GOAT.graze), lie: goatSprite(GOAT.lie) };
    const ph = t * 0.6 + gt.ph, graze = Math.sin(ph) > 0.25, flick = Math.sin(t * 3.3 + gt.ph * 5) > 0.93;
    const sp = gt.lie ? GS.lie : graze ? GS.graze : GS.stand, X = Math.round(x - sp.w / 2), Y = Math.round(y - sp.h + 1);
    g.drawImage(gt.dir > 0 ? sp.r : sp.l, X, Y);
    if (flick && !gt.lie) { g.fillStyle = GOAT_C.W; g.fillRect(gt.dir > 0 ? X + 1 : X + sp.w - 2, Y + 4, 1, 1); }
    if (gt.lie && Math.sin(ph * 0.7) > 0.6) { g.fillStyle = GOAT_C.W; g.fillRect(gt.dir > 0 ? X + 10 : X + sp.w - 11, Y + 7, 1, 1); }
  }

  // ---------- The share card: a miniature of the day's climb ----------
  // The mountain in profile, the route as three marked holds (one per pick; a pick that gained nothing is a small
  // grey cross), the climber where they finished, the flag if they summited. Pixel art, scaled to fit w x h.
  function drawCard(ctx, w, h, o = {}) {
    const ox = o.x || 0, oy = o.y || 0, gains = o.gains || [], summit = !!o.summit;
    const total = gains.reduce((a, b) => a + (+b || 0), 0), altitude = clamp(o.altitude != null ? +o.altitude : total, 0, MAX_M);
    const s = Math.max(2, Math.round(Math.min(w, h) / 120)), aw = Math.ceil(w / s), ah = Math.ceil(h / s);
    const c = canvas(aw, ah), g = c.getContext("2d");
    const ca = summit ? 6400 : Math.max(2500, altitude);
    const [cTop, cMid, cHor] = skyAt(ca);
    const grd = g.createLinearGradient(0, 0, 0, ah); grd.addColorStop(0, cTop); grd.addColorStop(0.6, cMid); grd.addColorStop(1, cHor);
    g.fillStyle = grd; g.fillRect(0, 0, aw, ah);
    // Sun and far peaks.
    const sx = Math.round(aw * 0.8), sy = Math.round(ah * 0.3);
    const glow = g.createRadialGradient(sx, sy, 1, sx, sy, ah * 0.5); glow.addColorStop(0, "rgba(255,226,170,.7)"); glow.addColorStop(1, "rgba(255,210,150,0)"); g.fillStyle = glow; g.fillRect(0, 0, aw, ah);
    ell(g, sx, sy, 3.5, 3.5, "#fff4dc");
    const base = ah * 0.92, top = ah * 0.12, yA = m => base - (base - top) * (m / MAX_M), cx = aw * 0.5;
    const r = rng(19);
    for (let k = 0; k < 6; k++) { const px0 = r() * aw, ph = ah * (0.25 + r() * 0.2), pw = ah * (0.3 + r() * 0.2); poly(g, [[px0 - pw, ah * 0.75], [px0, ah * 0.75 - ph], [px0 + pw, ah * 0.75]], "#8d98c4"); poly(g, [[px0, ah * 0.75 - ph], [px0 + pw * 0.35, ah * 0.75 - ph * 0.65], [px0 + pw * 0.1, ah * 0.75 - ph * 0.6]], "#f3e6dc"); }
    // Clouds lying in the valleys.
    g.fillStyle = "#e9dcd6"; for (let x = 0; x < aw; x++) { const yy = Math.round(ah * 0.72 + Math.sin(x * 0.2) * 1.5 + Math.sin(x * 0.07) * 2); g.fillRect(x, yy, 1, ah); }
    // The mountain: a peak with a ridge down its middle, the sunlit face to the right and the violet shadow side to
    // the left, snow lying on its ledges and a snowcap at the top.
    const peakY = top - 2, footY = base + 4, halfW = (footY - peakY) * 0.5;
    const ridgeX = y => cx + Math.sin((y - peakY) * 0.09) * 2 + (y - peakY) * 0.08;
    for (let y = Math.ceil(peakY); y < ah; y++) {
      const k = (y - peakY) / (footY - peakY), hw = halfW * Math.pow(Math.max(0, k), 0.92) * (1 + (k > 1 ? (k - 1) * 3 : 0));
      if (hw <= 0.4) continue;
      const L = Math.round(cx - hw * 1.05 + (vnoise(y * 0.25, 1, 7) - 0.5) * 3 * k), R = Math.round(cx + hw + (vnoise(y * 0.25, 4, 7) - 0.5) * 3 * k), rx = ridgeX(y);
      const m = (base - y) / (base - top) * MAX_M;
      for (let x = L; x <= R; x++) {
        const lit = x > rx, u = lit ? (x - rx) / Math.max(1, R - rx) : (x - L) / Math.max(1, rx - L);
        const ledge = fbm(x * 0.09, y * 0.45, 9, 3) + (k < 0.14 ? 0.5 : 0) + (k > 0.92 ? 0.6 : 0) + table(SNOW_COVER, m) * 0.35;
        const snowy = ledge > 0.84;
        let v = lit ? 0.42 + 0.3 * (1 - u) : 0.1 + 0.18 * u;
        v += (fbm(x * 0.2, y * 0.1, 10, 2) - 0.5) * 0.25;
        if (Math.abs(x - rx) < 0.8) v = lit ? 1 : 0.9;                   // the ridge catches the light
        let col = shade(snowy ? P.snow : lit ? P.rockWarm : P.rockCool, clamp(v + (snowy ? 0.2 : 0)), x, y);
        const w = smooth(2000, 6200, m) * 0.6 + 0.2;
        col = lit ? mixc(col, WARM, 0.3 * w) : mixc(col, VIOLET, 0.3 * w);
        g.fillStyle = css(col); g.fillRect(x, y, 1, 1);
      }
    }
    // A little cloud lying round the mountain's feet.
    g.fillStyle = "#efe2dc"; for (let x = 0; x < aw; x++) { const yy = Math.round(ah * 0.95 + Math.sin(x * 0.25) * 1.5 + Math.sin(x * 0.09) * 2); g.fillRect(x, yy, 1, ah); }
    // The route: the rope from the foot to where the climber reached, through a hold at the end of each pick.
    const rxC = m => cx + (routeX(m) - CX) * (ah / 240) * 0.5 + (m / MAX_M) * 0 + Math.sin(m / 700) * 2;
    g.fillStyle = "#2aa594";
    for (let m = 0; m <= altitude; m += 20) g.fillRect(Math.round(rxC(m)), Math.round(yA(m)), 1, 1);
    let acc = 0;
    gains.forEach((gn, i) => {
      gn = +gn || 0; acc = Math.min(MAX_M, acc + gn);
      const X = Math.round(rxC(acc)) + (i % 2 ? 2 : -2), Y = Math.round(yA(acc));
      if (gn > 0) { rect(g, X - 1, Y - 1, 3, 3, "#ff8c26"); px(g, X, Y, "#fff3c4"); rect(g, X - 2, Y - 1, 1, 3, "#fff3c4"); }
      else { const c = "#e3e8f0"; px(g, X - 1, Y - 1, c); px(g, X + 1, Y + 1, c); px(g, X + 1, Y - 1, c); px(g, X - 1, Y + 1, c); px(g, X, Y, c); }
    });
    // The climber: a tiny figure, yellow helmet, red jacket, navy pack; the flag on the top if they made it.
    const X = Math.round(rxC(altitude)), Y = Math.round(summit ? yA(MAX_M) - 1 : yA(altitude));
    if (summit) { rect(g, X + 3, Y - 8, 1, 8, "#e7eef6"); rect(g, X + 4, Y - 8, 4, 3, "#1f6597"); px(g, X + 5, Y - 7, "#f4f8fb"); }
    rect(g, X - 1, Y - 6, 3, 1, "#efbe3a"); rect(g, X - 1, Y - 5, 3, 3, "#e8582a"); px(g, X, Y - 4, "#253a62"); rect(g, X - 1, Y - 2, 1, 2, "#2a3150"); rect(g, X + 1, Y - 2, 1, 2, "#2a3150");
    if (!summit) { px(g, X - 2, Y - 7, "#d8e0ea"); px(g, X + 2, Y - 7, "#d8e0ea"); } else { px(g, X - 2, Y - 7, "#d8e0ea"); px(g, X - 2, Y - 6, "#e8582a"); }
    const sm = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false;
    ctx.drawImage(c, 0, 0, aw, ah, ox, oy, aw * s, ah * s);
    ctx.imageSmoothingEnabled = sm;
  }

  window.AscentScene = { create, drawCard, zoneAt, ZONES: ZONES.map(z => ({ ...z })), MAX_M, PXM };
})();
