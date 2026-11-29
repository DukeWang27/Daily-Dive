// The mountaineer. Drawn fresh every frame, pixel by pixel, at the scene's own pixel size, so every limb can move
// freely: nothing here is a sprite.
//
// Seen from behind, on the wall, as the player follows them up the mountain: a yellow helmet, a red-orange down jacket,
// a navy pack with the rope coiled on its lid, dark trousers, black boots with crampon points, gloves, a harness with
// quickdraws racked on it, and a technical ice axe in each hand. About 27 art pixels tall: at the scene's pixel size
// that is 60-80 screen pixels, readable on a phone.
//
// The body is a rig: hips, two hands and two feet, each placed in the world by the scene. Elbows and knees are worked
// out (two-bone IK), always bending away from the body, the way an ice climber's frog stance looks from behind.
//
//   AscentClimber.rig(x, y)                a rig in the rest stance, hips at (x, y) in world art pixels
//   AscentClimber.rest(rig, x, y, o)       hands, feet and axes put back in the rest stance around those hips
//   AscentClimber.draw(g, rig, ox, oy, o)  draw it into a 2D context; ox, oy: the world-to-canvas offset
//                                          o: { t, wind (0-1), low }
//   AscentClimber.ARM, LEG, HAND, FOOT     the proportions the scene's animation is built around
(function () {
  "use strict";
  const TAU = Math.PI * 2;
  // Proportions (art pixels, y down, from the hips).
  const ARM = [5.6, 5.6], LEG = [6.2, 6.2];
  const SHOULDER = [[-4, -8], [4, -8]], HIP = [[-2, 2], [2, 2]];
  const HAND = [[-5, -17], [5, -17]];    // rest stance: both axes planted high
  const FOOT = [[-5, 11], [5, 11]];      // crampons kicked in, knees out
  const AXE = 7;                         // shaft length, grip to head

  // The palette. Each material has a shadow, a body and a light tone; the sun is to the right.
  const C = {
    helmet: ["#b07f1c", "#efbe3a", "#ffe58a"], strap: "#1d2029", lamp: "#ff4b3a",
    jacket: ["#7d2213", "#bf3a1c", "#e8582a", "#ff8a50"],
    pack: ["#172540", "#253a62", "#3a5688"], lid: "#2f4a7a",
    rope: ["#13665d", "#2aa594", "#7fe0d0"],
    pants: ["#191d2e", "#2a3150", "#3c4670"],
    boot: ["#0f1015", "#2b2d36"], crampon: "#d9e2ea",
    glove: ["#121318", "#30333d"],
    shaft: ["#283040", "#46536a"], grip: "#ff8c26", head: ["#7d8b9d", "#d8e0ea", "#ffffff"],
    harness: "#2a2f3c", buckle: "#cfd7e0", sling: "#a8e25a", skin: "#e0a47e", lens: "#ffb84a",
    flag: ["#164f7a", "#1f6597", "#2d82bd"], flagMark: "#f4f8fb", pole: "#c9d2dc",
  };

  // ---------- Pixel drawing ----------
  const px = (g, x, y, c) => { g.fillStyle = c; g.fillRect(x, y, 1, 1); };
  const rect = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  // A line drawn with a square brush (w = 1 or 2), for limbs and shafts.
  function seg(g, x0, y0, x1, y1, c, w = 1) {
    g.fillStyle = c;
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 200; n++) {
      g.fillRect(x0, y0, w, w);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  // Two-bone IK: the joint between a root and a target, bending away from the body (side -1 left, +1 right).
  // A target out of reach is pulled in along the line, so a foot coming up leaves the wall rather than stretching.
  function ik(sx, sy, tx, ty, l1, l2, side) {
    let dx = tx - sx, dy = ty - sy, d = Math.hypot(dx, dy) || 0.001;
    const ux = dx / d, uy = dy / d, max = l1 + l2 - 0.05;
    if (d > max) { d = max; tx = sx + ux * d; ty = sy + uy * d; }
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const mx = sx + ux * a, my = sy + uy * a;
    const e1 = [mx - uy * h, my + ux * h], e2 = [mx + uy * h, my - ux * h];
    const s1 = side * e1[0] + 0.25 * e1[1], s2 = side * e2[0] + 0.25 * e2[1];
    return { joint: s1 >= s2 ? e1 : e2, end: [tx, ty] };
  }

  // ---------- The rig ----------
  function rig(x, y) {
    const r = {
      hip: [x, y], hands: [[0, 0], [0, 0]], feet: [[0, 0], [0, 0]],
      axes: [{ a: -98, len: AXE }, { a: -82, len: AXE }],   // shaft angle in degrees (y down: -90 is straight up)
      stand: 0,          // 0 on the wall, 1 standing upright (the summit)
      bob: 0,            // breathing: torso, pack and head lift by up to a pixel
      look: 0,           // -1 looking left, 0 at the wall, +1 looking right
      lean: 0,           // the torso's sideways shift over the hips
      flagPole: null,    // { hand, len, a }: the summit flag carried in a hand
      shiver: 0,
    };
    rest(r, x, y);
    return r;
  }
  function rest(r, x, y, o = {}) {
    r.hip[0] = x; r.hip[1] = y;
    for (let i = 0; i < 2; i++) {
      r.hands[i][0] = x + HAND[i][0]; r.hands[i][1] = y + HAND[i][1];
      r.feet[i][0] = x + FOOT[i][0]; r.feet[i][1] = y + FOOT[i][1];
      r.axes[i].a = i ? -82 : -98; r.axes[i].len = AXE;
    }
    if (o.stand) {
      r.stand = 1;
      r.hands[0] = [x - 5, y - 1]; r.hands[1] = [x + 5, y - 1];
      r.feet[0] = [x - 2, y + 13]; r.feet[1] = [x + 2, y + 13];
      r.axes[0].a = 100; r.axes[1].a = 80; r.axes[0].len = r.axes[1].len = 6;
    } else r.stand = 0;
    return r;
  }

  // ---------- Drawing ----------
  function drawAxe(g, hx, hy, ax, side) {
    const a = ax.a * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), L = ax.len;
    const ex = hx + dx * L, ey = hy + dy * L;
    // Shaft: dark with a lit edge, an orange grip by the glove.
    seg(g, hx, hy, ex, ey, C.shaft[0], 1);
    seg(g, hx + (dy > 0.3 ? 0 : 1) * (Math.abs(dx) < 0.5 ? 1 : 0), hy, ex + (Math.abs(dx) < 0.5 ? 1 : 0), ey, C.shaft[1], 1);
    px(g, Math.round(hx + dx * 1.6), Math.round(hy + dy * 1.6), C.grip);
    // Head: a T across the shaft's end: the pick curving down on the outside, the adze on the inside.
    const pxv = -dy, pyv = dx;   // perpendicular
    const sgn = side;            // pick to the outside
    const hxp = Math.round(ex), hyp = Math.round(ey);
    for (let k = -2; k <= 2; k++) {
      const x = Math.round(ex + pxv * k * sgn), y = Math.round(ey + pyv * k * sgn);
      px(g, x, y, k === 0 ? C.head[2] : C.head[1]);
    }
    // The pick's droop and the adze's square end, shaded.
    px(g, Math.round(ex + pxv * 3 * sgn - dx), Math.round(ey + pyv * 3 * sgn - dy), C.head[0]);
    px(g, Math.round(ex - pxv * 2 * sgn - dx * 0.8), Math.round(ey - pyv * 2 * sgn - dy * 0.8), C.head[0]);
    px(g, hxp, hyp, C.head[2]);
    return [ex + pxv * 3 * sgn, ey + pyv * 3 * sgn];
  }

  function drawLimb(g, root, j, end, c0, c1, w) {
    seg(g, root[0], root[1], j[0], j[1], c1, w);
    seg(g, j[0], j[1], end[0], end[1], c1, w);
    // A shadow line along the lower edge gives the limb some roundness.
    seg(g, root[0], root[1] + w - 1, j[0], j[1] + w - 1, c0, 1);
    seg(g, j[0], j[1] + w - 1, end[0], end[1] + w - 1, c0, 1);
  }

  function draw(g, r, ox, oy, o = {}) {
    const t = o.t || 0, wind = o.wind || 0;
    const hx = Math.round(r.hip[0] + ox), hy = Math.round(r.hip[1] + oy);
    const bob = Math.round(r.bob), lean = Math.round(r.lean);
    const W = (x, y) => [x + ox, y + oy];
    const stand = r.stand > 0.5;

    // ----- Legs: thighs and shins in dark trousers, black boots with crampon points -----
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, root = [hx + HIP[i][0], hy + HIP[i][1]], f = W(r.feet[i][0], r.feet[i][1]);
      const k = ik(root[0], root[1], f[0], f[1], LEG[0], LEG[1], s);
      if (stand) { k.end = [f[0], f[1]]; k.joint = [(root[0] + f[0]) / 2 + s * 0.4, (root[1] + f[1]) / 2]; }   // standing: legs straight
      drawLimb(g, root, k.joint, k.end, C.pants[0], C.pants[1], 2);
      px(g, Math.round(k.joint[0]) + (s > 0 ? 1 : 0), Math.round(k.joint[1]), C.pants[2]);   // knee catches the light
      const bx = Math.round(k.end[0]), by = Math.round(k.end[1]);
      // Boot: a chunky black block with a lit toe, a red gaiter cuff above.
      rect(g, bx - 1, by, 3, 2, C.boot[0]); px(g, bx + (s > 0 ? 1 : -1), by, C.boot[1]);
      rect(g, bx - 1, by - 1, 3, 1, C.jacket[1]);
      // Crampons: bright points under the sole.
      px(g, bx - 1, by + 2, C.crampon); px(g, bx + 1, by + 2, C.crampon);
      if (!stand) px(g, bx, by + 2, "#9aa6b3");
    }

    // ----- Rope tie-in: from between the legs (the scene draws the rope's run below) -----
    rect(g, hx, hy + 2, 1, 2, C.rope[1]);

    // ----- Axes, then arms and gloves -----
    const sh = [[hx - 4 + lean, hy - 8 - bob], [hx + 4 + lean, hy - 8 - bob]];
    const tips = [];
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, h = W(r.hands[i][0], r.hands[i][1]);
      const k = ik(sh[i][0], sh[i][1], h[0], h[1], ARM[0], ARM[1], s);
      const hand = k.end;
      if (r.flagPole && r.flagPole.hand === i) {
        const fp = r.flagPole, a = fp.a * Math.PI / 180;
        seg(g, hand[0], hand[1] + 2, hand[0] + Math.cos(a) * fp.len, hand[1] + Math.sin(a) * fp.len, C.pole, 1);
        // The furled flag, a blue roll at the top of the pole.
        const fx = hand[0] + Math.cos(a) * (fp.len - 2), fy = hand[1] + Math.sin(a) * (fp.len - 2);
        rect(g, Math.round(fx), Math.round(fy), 2, 3, C.flag[1]);
      }
      if (r.axes[i].len > 0.5) tips[i] = drawAxe(g, hand[0], hand[1], r.axes[i], s);
      // Arm: jacket sleeve, a darker underside, then the glove.
      drawLimb(g, sh[i], k.joint, hand, C.jacket[0], C.jacket[2], 2);
      const gx = Math.round(hand[0]) - (s < 0 ? 1 : 0), gy = Math.round(hand[1]) - 1;
      rect(g, gx, gy, 2, 2, C.glove[0]); px(g, gx + (s > 0 ? 1 : 0), gy, C.glove[1]);
    }

    // ----- Torso: the down jacket, puffy, with baffles, lit from the right -----
    const ty = hy - bob, tx = hx + lean;
    for (let y = -9; y <= 0; y++) {
      const half = y < -7 ? 4 : y < -2 ? 4 : 3;
      const x0 = tx - half, x1 = tx + half;
      rect(g, x0, ty + y, x1 - x0 + 1, 1, C.jacket[2]);
      px(g, x0, ty + y, C.jacket[1]); px(g, x1, ty + y, C.jacket[3]);
      if (y === -5 || y === -1) rect(g, x0 + 1, ty + y, x1 - x0 - 1, 1, C.jacket[1]);   // baffle seams
    }
    // Jacket hem flapping on the downwind side.
    const flap = Math.sin(t * (9 + wind * 8)) * (0.6 + wind);
    if (wind > 0.15 && flap > 0.2) px(g, tx + 4, ty + 0, C.jacket[2]);
    if (wind > 0.45 && flap > 0.7) px(g, tx + 5, ty - 1, C.jacket[3]);
    // Harness: a dark belt with a bright buckle, quickdraws racked on the gear loops.
    rect(g, hx - 3, hy + 1, 7, 1, C.harness);
    px(g, hx - 3, hy + 2, C.sling); px(g, hx + 3, hy + 2, C.sling); px(g, hx - 2, hy + 2, C.buckle); px(g, hx + 2, hy + 2, C.buckle);

    // ----- Pack: navy, a lighter lid, a compression strap, the rope coiled on top -----
    const py = ty - 10, pxl = tx - 3;
    rect(g, pxl, py, 7, 8, C.pack[1]);
    rect(g, pxl, py, 1, 8, C.pack[0]); rect(g, pxl + 6, py, 1, 8, C.pack[2]);
    rect(g, pxl + 1, py + 7, 5, 1, C.pack[0]);
    rect(g, pxl, py - 1, 7, 2, C.lid); px(g, pxl, py - 1, C.pack[0]); px(g, pxl + 6, py - 1, C.pack[2]);
    rect(g, pxl + 1, py + 4, 5, 1, C.pack[0]);                    // strap
    px(g, pxl + 3, py + 4, C.buckle);
    // Rope coil across the lid: a teal loop.
    rect(g, pxl + 1, py - 2, 5, 1, C.rope[1]); px(g, pxl + 1, py - 1, C.rope[0]); px(g, pxl + 5, py - 1, C.rope[2]);
    // A loose strap streaming downwind.
    if (wind > 0.1) {
      const len = 2 + Math.round(wind * 2), wav = Math.sin(t * 11) > 0 ? 1 : 0;
      for (let k = 1; k <= len; k++) px(g, pxl + 6 + k, py + 6 + ((k + wav) % 2), C.pack[0]);
    }

    // ----- Head: hood collar, the helmet with its headlamp strap and rear light -----
    const look = Math.round(r.look), hdx = tx + look, hdy = ty - 11;
    rect(g, tx - 2, hdy, 5, 1, C.jacket[1]);                     // hood collar
    if (look) { px(g, hdx + look * 2, hdy - 1, C.skin); px(g, hdx + look * 3, hdy - 2, C.lens); px(g, hdx + look * 2, hdy - 2, C.strap); }
    rect(g, hdx - 2, hdy - 3, 5, 3, C.helmet[1]);
    rect(g, hdx - 1, hdy - 4, 3, 1, C.helmet[1]);
    px(g, hdx - 2, hdy - 3, C.helmet[0]); px(g, hdx - 2, hdy - 2, C.helmet[0]); px(g, hdx - 2, hdy - 1, C.helmet[0]);
    px(g, hdx + 1, hdy - 4, C.helmet[2]); px(g, hdx + 2, hdy - 3, C.helmet[2]);
    rect(g, hdx - 2, hdy - 2, 5, 1, C.strap);                    // headlamp strap
    if (Math.sin(t * 3.1) > 0.82) px(g, hdx, hdy - 2, C.lamp); else px(g, hdx, hdy - 2, "#7a2a24");
    return tips;
  }

  // The summit flag, planted: a pole and a blue flag with a white peak, rippling in the wind.
  // unfurl: 0 furled to 1 flying.
  function drawFlag(g, x, y, ox, oy, o = {}) {
    const t = o.t || 0, wind = 0.4 + (o.wind || 0) * 0.8, u = o.unfurl == null ? 1 : o.unfurl, h = o.h || 17;
    const bx = Math.round(x + ox), by = Math.round(y + oy);
    rect(g, bx, by - h, 1, h, C.pole); px(g, bx, by - h - 1, C.head[2]);
    px(g, bx - 1, by - 1, "#e7eef6"); px(g, bx + 1, by - 1, "#e7eef6");   // snow heaped at the foot
    const fw = Math.max(2, Math.round(10 * u)), fh = 7;
    for (let i = 1; i <= fw; i++) {
      const k = i / fw, dy = Math.round(Math.sin(t * (5 + wind * 4) - i * 0.75) * (0.4 + 1.4 * k) * u);
      const col = (i + dy) % 3 === 0 ? C.flag[0] : (Math.sin(t * 6 - i * 0.75) > 0.3 ? C.flag[2] : C.flag[1]);
      g.fillStyle = col; g.fillRect(bx + i, by - h + dy, 1, fh - (u < 0.5 ? 2 : 0));
      // The mark: a white peak, drawn into the flag's middle columns.
      if (u > 0.8) {
        const m = i - Math.round(fw / 2);
        if (m >= -2 && m <= 2) { const top = 2 + Math.abs(m); g.fillStyle = C.flagMark; g.fillRect(bx + i, by - h + dy + top, 1, Math.max(1, 5 - top)); }
      }
    }
  }

  window.AscentClimber = { rig, rest, draw, drawFlag, ik, ARM, LEG, HAND, FOOT, AXE, SHOULDER, HIP, COLORS: C };
})();
