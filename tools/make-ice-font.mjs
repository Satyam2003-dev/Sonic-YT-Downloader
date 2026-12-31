// Draws the app's frozen lettering and writes it as two fonts that stack:
//   client/fonts/frost.ttf        serif letters of ice, with snow on top and icicles below
//   client/fonts/frost-glass.ttf  the same letters, inset: the glassy middle
// Run: node tools/make-ice-font.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../client/fonts');
const T = 60, S = 27, X = 480, STEP = 4, UP = 800, DOWN = -330, INSET = 15; // thick, thin, height of small letters

// ── Letter parts ──
const L = (x1, y1, x2, y2, r = T, r2 = r) => ({ x1, y1, x2, y2, r, r2 });                      // bar, may taper
const A = (cx, cy, rx, ry, a0, a1, thick = T, slim = S) => {                                   // curve: thick at the sides, thin at top and bottom
  const n = 18, at = k => (a0 + (a1 - a0) * k / n) * Math.PI / 180;
  const p = k => [cx + rx * Math.cos(at(k)), cy + ry * Math.sin(at(k))], w = k => slim + (thick - slim) * Math.abs(Math.cos(at(k))) ** 1.2;
  return Array.from({ length: n }, (_, k) => ({ x1: p(k)[0], y1: p(k)[1], x2: p(k + 1)[0], y2: p(k + 1)[1], r: w(k), r2: w(k + 1), round: true }));
};
const F = (x, y, up, l = 100, r = l) => ({ foot: true, x, y, up, l, r });                       // flared foot: up = 1 on the baseline, -1 at the top
const I = (x, y0, y1, r = T) => [L(x, y0, x, y1, r), F(x, y0, 1), F(x, y1, -1)];               // stem with four feet
const M = (x, r = 54, flag = true) => [L(x, 0, x, X - 6, r), F(x, 0, 1, 88), ...(flag ? [L(x - 88, X - 62, x, X - 22, 9, 26)] : [])]; // small stem with a flag
const D = (x, y, r = 50) => ({ x1: x, y1: y, x2: x + 1, y2: y, r, r2: r, round: true });        // dot

const G = {
  A: [600, L(110, 0, 290, 700, S), L(480, 0, 310, 715, T + 4), L(170, 215, 420, 215, 24), F(105, 0, 1, 90), F(482, 0, 1, 105)],
  B: [530, I(120, 0, 700), L(120, 672, 280, 672, S), L(120, 372, 290, 372, 24), L(120, 28, 290, 28, S), A(275, 522, 122, 150, -90, 90), A(285, 200, 152, 172, -90, 90)],
  C: [560, A(300, 350, 225, 326, 52, 308), L(440, 690, 462, 480, 40, 7), L(425, 80, 505, 200, 32, 7)],
  D: [600, I(120, 0, 700), L(120, 672, 280, 672, S), L(120, 28, 280, 28, S), A(275, 350, 225, 322, -90, 90)],
  E: [510, I(120, 0, 700), L(120, 672, 430, 672, S), L(425, 700, 448, 530, 32, 6), L(120, 360, 330, 360, 24), L(330, 450, 330, 270, 8, 8), L(320, 360, 345, 360, 45, 60), L(120, 28, 420, 28, S), L(410, 10, 485, 200, 40, 6)],
  F: [480, I(120, 0, 700), L(120, 672, 420, 672, S), L(415, 700, 440, 520, 32, 6), L(120, 350, 320, 350, 24), L(310, 350, 335, 350, 45, 60)],
  G: [610, A(300, 350, 225, 326, 52, 300), L(440, 690, 462, 490, 40, 7), L(480, 20, 480, 290, 56), F(480, 300, -1, 105, 80), L(380, 45, 480, 90, 26)],
  H: [640, I(120, 0, 700), I(520, 0, 700), L(120, 360, 520, 360, 25)],
  I: [240, I(120, 0, 700)],
  J: [360, L(230, 120, 230, 700), F(230, 700, -1), A(130, 110, 100, 130, 270, 360), D(80, 20, 46)],
  K: [600, I(120, 0, 700), L(150, 330, 450, 690, 24), F(455, 700, -1, 85), L(235, 420, 480, 0, 62), F(490, 0, 1, 90, 95)],
  L: [490, I(120, 0, 700), L(120, 28, 410, 28, S), L(400, 10, 470, 220, 42, 6)],
  M: [780, L(115, 0, 135, 700, S), F(112, 0, 1, 85), F(130, 700, -1, 95, 20), L(150, 700, 385, 40, 58), L(385, 40, 615, 700, 25), L(655, 0, 640, 700), F(657, 0, 1), F(645, 700, -1, 20, 95)],
  N: [650, L(115, 0, 115, 700, 34), F(115, 0, 1, 85), F(120, 700, -1, 95, 40), L(150, 700, 500, 10, 66), L(530, 0, 530, 700, S), F(530, 700, -1, 85)],
  O: [630, A(315, 350, 235, 326, 0, 360)],
  P: [530, I(120, 0, 700), L(120, 672, 290, 672, S), L(120, 310, 290, 310, S), A(285, 491, 160, 181, -90, 90)],
  Q: [640, A(315, 350, 235, 326, 0, 360), L(320, 110, 590, -110, 44, 8)],
  R: [590, I(120, 0, 700), L(120, 672, 280, 672, S), L(120, 345, 290, 345, 25), A(275, 508, 145, 164, -90, 90), L(270, 345, 470, 0, 62), F(485, 0, 1, 80, 95)],
  S: [500, A(250, 520, 150, 155, 40, 200, 58, 30), L(118, 455, 385, 250, 56, 62), A(240, 183, 165, 158, -140, 25, 60, 30), L(362, 690, 388, 510, 36, 6), L(110, 20, 72, 210, 40, 6)],
  T: [560, L(280, 0, 280, 700), F(280, 0, 1, 115), L(50, 672, 510, 672, S), L(60, 700, 40, 510, 34, 6), L(500, 700, 520, 510, 34, 6)],
  U: [630, L(120, 230, 120, 700), F(120, 700, -1), L(510, 230, 510, 700, S), F(510, 700, -1, 85), A(315, 225, 195, 200, 180, 360, 50, 32)],
  V: [600, L(110, 700, 305, 0, 62, 50), F(110, 700, -1), L(490, 700, 310, 0, 25), F(490, 700, -1, 85)],
  W: [860, L(105, 700, 265, 0, 60, 46), F(105, 700, -1), L(425, 620, 270, 0, 24), L(420, 700, 580, 0, 60, 46), F(420, 700, -1, 90), L(755, 700, 590, 0, 25), F(755, 700, -1, 80)],
  X: [600, L(110, 700, 480, 0, 62), L(480, 700, 110, 0, 25), F(110, 700, -1), F(485, 0, 1), F(485, 700, -1, 85), F(110, 0, 1, 85)],
  Y: [580, L(290, 0, 290, 330), F(290, 0, 1, 110), L(105, 700, 285, 320, 60), F(105, 700, -1), L(475, 700, 300, 320, 25), F(475, 700, -1, 85)],
  Z: [520, L(70, 672, 450, 672, S), L(75, 700, 55, 520, 34, 6), L(60, 28, 455, 28, S), L(445, 10, 485, 200, 38, 6), L(415, 680, 100, 20, 60)],

  a: [450, L(320, 60, 320, 340, 52), A(215, 345, 105, 112, 0, 150, 52, 25), D(118, 375, 42), A(205, 135, 125, 118, 80, 330, 52, 24), L(200, 258, 320, 290, 22), L(330, 50, 425, 45, 34, 7)],
  b: [500, L(105, 20, 105, 740, 52), L(15, 690, 105, 730, 9, 24), A(255, 240, 160, 218, -115, 125, 54, 24)],
  c: [430, A(240, 240, 165, 218, 50, 310, 54, 25), D(355, 365, 44), L(350, 70, 405, 130, 26, 7)],
  d: [510, L(395, 0, 395, 740, 52), L(305, 690, 395, 730, 9, 24), L(395, 24, 490, 34, 24, 8), A(245, 240, 160, 218, 55, 295, 54, 24)],
  e: [450, A(235, 240, 165, 218, 0, 312, 54, 25), L(90, 268, 380, 268, 23), L(345, 70, 415, 150, 26, 7)],
  f: [340, L(125, 0, 125, 560, 54), F(125, 0, 1, 90, 105), A(235, 570, 112, 148, 65, 180, 54, 26), D(290, 672, 42), L(25, 450, 270, 450, 24)],
  g: [480, A(215, 300, 130, 158, 0, 360, 50, 24), L(290, 420, 440, 455, 14, 30), A(230, -65, 165, 105, 0, 360, 44, 26), L(120, 150, 130, 40, 26, 36), L(130, 45, 330, 30, 38)],
  h: [540, L(105, 0, 105, 740, 54), F(105, 0, 1, 88), L(15, 690, 105, 730, 9, 24), A(275, 310, 145, 145, 0, 155, 54, 25), L(420, 0, 420, 315, 54), F(420, 0, 1, 88)],
  i: [230, M(115), D(108, 630, 60)],
  j: [240, L(140, -60, 140, 474, 54), L(52, 418, 140, 458, 9, 26), A(50, -65, 90, 100, 270, 360, 54, 24), D(20, -130, 40), D(133, 630, 60)],
  k: [530, L(105, 0, 105, 740, 54), F(105, 0, 1, 88), L(15, 690, 105, 730, 9, 24), L(130, 220, 370, 470, 22), F(380, X, -1, 75), L(210, 300, 410, 0, 56), F(420, 0, 1, 75, 88)],
  l: [230, L(115, 0, 115, 740, 54), F(115, 0, 1, 88), L(25, 690, 115, 730, 9, 24)],
  m: [810, M(105), A(260, 310, 132, 145, 0, 155, 54, 25), L(392, 0, 392, 315, 54), F(392, 0, 1, 85), A(545, 310, 132, 145, 0, 155, 54, 25), L(677, 0, 677, 315, 54), F(677, 0, 1, 88)],
  n: [540, M(105), A(275, 310, 145, 145, 0, 155, 54, 25), L(420, 0, 420, 315, 54), F(420, 0, 1, 88)],
  o: [490, A(245, 240, 170, 218, 0, 360, 56, 25)],
  p: [510, L(105, -200, 105, 474, 54), F(105, -200, 1, 88), L(17, 418, 105, 458, 9, 26), A(260, 240, 160, 218, -125, 125, 54, 24)],
  q: [510, L(400, -200, 400, 480, 54), F(400, -200, 1, 88), A(245, 240, 160, 218, 55, 305, 54, 24)],
  r: [400, M(105), A(265, 300, 150, 150, 70, 155, 50, 34), D(325, 420, 48)],
  s: [390, A(195, 355, 108, 103, 45, 205, 46, 26), L(100, 312, 292, 172, 45, 48), A(190, 128, 118, 105, -140, 30, 48, 26), L(278, 472, 300, 345, 26, 6), L(88, 10, 62, 145, 28, 6)],
  t: [350, L(135, 110, 135, 600, 52, 14), A(235, 120, 100, 96, 180, 300, 52, 26), L(280, 38, 330, 90, 24, 8), L(30, 450, 300, 450, 25)],
  u: [540, L(105, 170, 105, 474, 54), L(17, 440, 105, 458, 9, 24), A(245, 165, 140, 140, 180, 325, 54, 27), L(405, 20, 405, 474, 54), L(317, 440, 405, 458, 9, 24), L(405, 24, 500, 34, 24, 8)],
  v: [510, L(95, X, 262, 0, 56, 42), F(95, X, -1, 88), L(415, X, 268, 0, 23), F(415, X, -1, 75)],
  w: [740, L(95, X, 230, 0, 54, 40), F(95, X, -1, 88), L(365, 440, 236, 0, 22), L(360, X, 500, 0, 54, 40), F(360, X, -1, 75), L(645, X, 508, 0, 23), F(645, X, -1, 75)],
  x: [520, L(100, X, 415, 0, 56), L(410, X, 100, 0, 23), F(100, X, -1, 85), F(415, 0, 1, 88), F(415, X, -1, 75), F(100, 0, 1, 75)],
  y: [510, L(95, X, 270, 20, 56, 44), F(95, X, -1, 88), L(420, X, 190, -150, 23, 28), F(420, X, -1, 75), L(200, -160, 90, -165, 30, 44)],
  z: [430, L(60, 454, 370, 454, 24), L(65, X, 48, 340, 28, 6), L(50, 26, 375, 26, 24), L(365, 10, 400, 150, 30, 6), L(335, 460, 90, 20, 52)],

  0: [540, A(270, 350, 190, 326, 0, 360)],
  1: [360, L(185, 0, 185, 700), F(185, 0, 1, 110), L(50, 580, 185, 670, 10, 30)],
  2: [500, A(235, 505, 155, 170, -10, 160, 60, 30), D(105, 545, 48), L(390, 480, 90, 50, 58, 30), L(70, 34, 420, 34, 34), L(410, 10, 455, 190, 36, 6)],
  3: [490, A(220, 520, 145, 155, -80, 150, 58, 30), D(105, 575, 46), A(215, 198, 175, 172, -150, 85, 62, 30), D(85, 120, 48)],
  4: [530, L(360, 0, 360, 700), F(360, 0, 1, 105), L(340, 690, 60, 215, 25), L(45, 205, 500, 205, 32)],
  5: [490, L(110, 655, 400, 665, 45, 38), L(115, 690, 95, 380, 24), A(220, 210, 180, 185, -150, 130, 62, 30), D(85, 115, 48)],
  6: [510, A(262, 215, 170, 190, 0, 360, 58, 28), A(330, 250, 240, 425, 98, 180, 60, 24)],
  7: [470, L(60, 655, 410, 655, 45), L(62, 700, 45, 510, 30, 6), L(405, 660, 190, 0, 30, 64)],
  8: [510, A(255, 525, 140, 150, 0, 360, 54, 27), A(255, 190, 170, 165, 0, 360, 60, 27)],
  9: [510, A(248, 485, 170, 190, 0, 360, 58, 28), A(180, 450, 240, 425, -82, 0, 60, 24)]
};

// ── Shape fields: negative inside ──
const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hash = (x, y, s) => { const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return (n - Math.floor(n)) * 2 - 1; };
const noise = (x, y, size, s) => {
  x /= size; y /= size; const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
  return (hash(i, j, s) * (1 - u) + hash(i + 1, j, s) * u) * (1 - v) + (hash(i, j + 1, s) * (1 - u) + hash(i + 1, j + 1, s) * u) * v;
};
const bar = (x, y, b) => {
  if (b.foot) {
    const dx = x - b.x, side = dx < 0 ? b.l : b.r, d = Math.abs(dx), h = 20 + 62 * Math.max(0, 1 - Math.max(0, d - 40) / (side - 40)) ** 2.2, v = (y - b.y) * b.up;
    return Math.max(d - side, (v - h) * .8, -v);
  }
  const dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = Math.hypot(dx, dy) || 1;
  const t = ((x - b.x1) * dx + (y - b.y1) * dy) / len, s = Math.abs((x - b.x1) * dy - (y - b.y1) * dx) / len;
  const r = b.r + (b.r2 - b.r) * Math.min(1, Math.max(0, t / len));
  if (b.round) return Math.hypot(Math.max(-t, t - len, 0), s) - r;
  const ex = Math.max(-t, t - len), ey = s - r;
  return Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0);
};
const spike = (x, y, c) => {
  const t = (c.y - y) / c.len; if (t < -.25 || t > 1) return 1e3;
  return Math.abs(x - c.x - c.lean * t + noise(0, y, 40, c.x) * 2) - c.w * Math.pow(1 - Math.max(t, 0), .8);
};

// The ice of a letter, its icicles, and the snow lying on every ledge
function field(bars, seed, width) {
  const body = (x, y) => Math.min(...bars.map(b => bar(x, y, b))) + noise(x, y, 44, seed) * 6 + noise(x, y, 15, seed + 9) * 5;
  const rand = rng(seed * 977 + 5), spikes = [], flakes = [];
  const edges = (x, down) => {
    const found = []; let inside = false;
    for (let y = down ? UP : DOWN; down ? y > DOWN : y < UP; y += down ? -STEP : STEP) { const now = body(x, y) < 0; if (inside && !now) found.push(y); inside = now; }
    return found;
  };
  for (let x = 12; x < width - 6; x += 40 + rand() * 62) {
    edges(x, true).reverse().forEach((y, n) => {      // lowest edge first
      const low = n === 0 && y < 120;
      if (!low && rand() < .55) return;
      const len = Math.min(low ? (rand() < .35 ? 130 + rand() * 90 : 45 + rand() * 65) : 30 + rand() * 60, y - DOWN - 12);
      spikes.push({ x, y: y + 8, len, w: 9 + len * .05, lean: (rand() - .5) * 8 });
    });
  }
  for (let x = 4; x < width; x += 15) {
    const tops = edges(x, false), y = tops.at(-1);
    if (y === undefined || (tops.length > 1 && y < 100)) continue;
    const near = edges(x + 15, false).at(-1) ?? -999, prev = edges(x - 15, false).at(-1) ?? -999;
    if (Math.min(near, prev) < y - 45 && Math.max(near, prev) > y + 45) continue;  // too steep for snow to lie
    flakes.push({ x, y: y - 6, r: 23 + rand() * 13 });
  }
  const snow = (x, y) => Math.min(1e3, ...flakes.map(c => Math.hypot(x - c.x, (y - c.y) * 1.15) - c.r));
  const ice = (x, y) => Math.min(body(x, y), ...spikes.map(c => spike(x, y, c)));
  return { all: (x, y) => Math.min(ice(x, y), snow(x, y)), glass: (x, y) => Math.max(ice(x, y) + INSET + noise(x, y, 26, seed + 3) * 5, 5 - snow(x, y)) };
}

// ── Trace the edge of a field into closed outlines ──
function trace(f, width, simplify) {
  const x0 = -60, nx = Math.ceil((width + 120) / STEP), ny = Math.ceil((UP - DOWN) / STEP);
  const v = Array.from({ length: ny + 1 }, (_, j) => Array.from({ length: nx + 1 }, (_, i) =>
    i && j && i < nx && j < ny ? f(x0 + i * STEP, DOWN + j * STEP) || 1e-6 : 1e3));
  const next = new Map(), at = new Map();
  const cut = (i, j, k, l) => {
    const key = i < k || j < l ? `${i},${j},${k},${l}` : `${k},${l},${i},${j}`, a = v[j][i], t = a / (a - v[l][k]);
    at.set(key, [x0 + (i + (k - i) * t) * STEP, DOWN + (j + (l - j) * t) * STEP]);
    return key;
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], on = c.map(([a, b]) => v[b][a] < 0), ins = [], outs = [];
    for (let e = 0; e < 4; e++) { const n = (e + 1) % 4; if (on[e] !== on[n]) (on[e] ? outs : ins).push(cut(...c[e], ...c[n])); }
    // walk with the ink on the right, as TrueType expects
    if (outs.length === 1) next.set(ins[0], outs[0]);
    else if (outs.length === 2) { if (on[0]) { const a = cut(...c[0], ...c[1]), b = cut(...c[3], ...c[0]), d = cut(...c[2], ...c[3]), g = cut(...c[1], ...c[2]); next.set(b, a); next.set(g, d); } else { const a = cut(...c[0], ...c[1]), b = cut(...c[1], ...c[2]), d = cut(...c[2], ...c[3]), g = cut(...c[3], ...c[0]); next.set(a, b); next.set(d, g); } }
  }
  const loops = [];
  while (next.size) {
    const start = next.keys().next().value, loop = [];
    for (let k = start; next.has(k);) { loop.push(at.get(k)); const n = next.get(k); next.delete(k); k = n; }
    const area = Math.abs(loop.reduce((s, p, n) => { const q = loop[(n + 1) % loop.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    if (area > 260) loops.push(thin(loop, simplify));
  }
  return loops.filter(l => l.length > 2);
}
function thin(pts, tol) {
  const keep = (a, b) => {
    let far = 0, at = -1; const [p, q] = [pts[a], pts[b % pts.length]], len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - p[0]) * (q[1] - p[1]) - (pts[i][1] - p[1]) * (q[0] - p[0])) / len; if (d > far) [far, at] = [d, i]; }
    return far > tol ? [...keep(a, at), ...keep(at, b)] : [a];
  };
  const half = pts.length >> 1;
  return [...keep(0, half), ...keep(half, pts.length)].map(i => pts[i].map(Math.round));
}

// ── Minimal TrueType writer ──
const u16 = (...n) => Buffer.from(n.flatMap(x => [x >> 8 & 255, x & 255]));
const u32 = (...n) => Buffer.concat(n.map(x => { const b = Buffer.alloc(4); b.writeUInt32BE(x >>> 0); return b; }));
const pad = b => Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]);
function writeFont(file, family, glyphs) {
  const box = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
  const glyf = [], loca = [0], hmtx = [], all = [];
  let maxP = 0, maxC = 0;
  for (const g of glyphs) {
    let data = Buffer.alloc(0), lsb = 0;
    if (g.loops.length) {
      const pts = g.loops.flat(), b = box(pts); all.push(...pts); lsb = b[0]; let end = -1, px = 0, py = 0;
      maxP = Math.max(maxP, pts.length); maxC = Math.max(maxC, g.loops.length);
      data = pad(Buffer.concat([u16(g.loops.length, ...b), u16(...g.loops.map(l => end += l.length)), u16(0), Buffer.alloc(pts.length, 1),
        u16(...pts.map(p => { const d = p[0] - px; px = p[0]; return d; })), u16(...pts.map(p => { const d = p[1] - py; py = p[1]; return d; }))]));
    }
    glyf.push(data); loca.push(loca.at(-1) + data.length); hmtx.push(u16(g.width, lsb));
  }
  const b = box(all), n = glyphs.length, wide = Math.max(...glyphs.map(g => g.width));
  const map = glyphs.flatMap((g, i) => (g.codes || []).map(c => [c, i])).sort((a, c) => a[0] - c[0]);
  const segs = [...map, [0xffff, 0]], pow = 2 ** Math.floor(Math.log2(segs.length));
  const sub = Buffer.concat([u16(segs.length * 2, pow * 2, Math.log2(pow), (segs.length - pow) * 2), u16(...segs.map(s => s[0])), u16(0), u16(...segs.map(s => s[0])),
    u16(...segs.map(s => s[0] === 0xffff ? 1 : s[1] - s[0])), u16(...segs.map(() => 0))]);
  const names = [[1, family], [2, 'Regular'], [3, family], [4, family], [5, 'Version 1.0'], [6, family.replace(/ /g, '')]].map(([id, t]) => [id, Buffer.from(t, 'utf16le').swap16()]);
  let off = 0;
  const tables = {
    'OS/2': Buffer.concat([u16(4, 500, 800, 5, 0, 650, 700, 0, 140, 650, 700, 0, 480, 50, 300, 0), Buffer.alloc(10), u32(1, 0, 0, 0), Buffer.from('SONC'), u16(64, 32, 122, UP, DOWN, 0, UP, -DOWN), u32(1, 0), u16(700, 700, 0, 32, 1)]),
    cmap: Buffer.concat([u16(0, 1, 3, 1), u32(12), u16(4, sub.length + 6, 0), sub]),
    glyf: Buffer.concat(glyf),
    head: Buffer.concat([u32(0x10000, 0x10000, 0, 0x5F0F3CF5), u16(3, 1000), Buffer.alloc(16), u16(...b, 0, 8, 2, 1, 0)]),
    hhea: Buffer.concat([u32(0x10000), u16(UP, DOWN, 0, wide, b[0], 0, b[2], 1, 0, 0, 0, 0, 0, 0, 0, n)]),
    hmtx: Buffer.concat(hmtx), loca: u32(...loca),
    maxp: Buffer.concat([u32(0x10000), u16(n, maxP, maxC, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)]),
    name: Buffer.concat([u16(0, names.length, 6 + 12 * names.length), ...names.map(([id, t]) => { const r = u16(3, 1, 0x409, id, t.length, off); off += t.length; return r; }), ...names.map(x => x[1])]),
    post: Buffer.concat([u32(0x30000, 0), u16(-100, 50), u32(0, 0, 0, 0, 0)])
  };
  const sum = d => { const p = pad(d); let s = 0; for (let i = 0; i < p.length; i += 4) s = (s + p.readUInt32BE(i)) >>> 0; return s; };
  const keys = Object.keys(tables), k = keys.length, p2 = 2 ** Math.floor(Math.log2(k));
  let pos = 12 + 16 * k; const dir = [u32(0x10000), u16(k, p2 * 16, Math.log2(p2), k * 16 - p2 * 16)]; let headAt = 0;
  for (const t of keys) { if (t === 'head') headAt = pos; dir.push(Buffer.from(t), u32(sum(tables[t]), pos, tables[t].length)); pos += pad(tables[t]).length; }
  const font = Buffer.concat([...dir, ...keys.map(t => pad(tables[t]))]);
  font.writeUInt32BE((0xB1B0AFBA - sum(font)) >>> 0, headAt + 8);
  writeFileSync(join(OUT, file), font);
  console.log(file, font.length, 'bytes');
}

const blank = [{ width: 400, loops: [] }, { width: 260, loops: [], codes: [32, 160] }];
const ice = [...blank], glass = [...blank];
for (const [ch, [width, ...parts]] of Object.entries(G)) {
  const seed = ch.charCodeAt(0), f = field(parts.flat(), seed, width), codes = [seed];
  ice.push({ width, codes, loops: trace(f.all, width, 1.6) });
  glass.push({ width, codes, loops: trace(f.glass, width, 1.6) });
}
writeFont('frost.ttf', 'Sonic Frost', ice);
writeFont('frost-glass.ttf', 'Sonic Frost Glass', glass);
