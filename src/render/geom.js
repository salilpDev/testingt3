// Field sampling and contour tracing for the terrain chunks, plus deterministic noise.
import { WORLD_W as W, WORLD_H as H } from '../constants.js';

export const CHUNK = 16;            // tiles per chunk side
const PAD = 2, S = 2;               // pad tiles, samples per tile
const N = (CHUNK + 2 * PAD) * S + 1; // samples per side
const P = CHUNK + 2 * PAD + 2;      // source tiles per side

export function hash(x, y, k = 0) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function valueNoise(x, y, k = 0) { // -1..1, smooth
  const ix = Math.floor(x), iy = Math.floor(y);
  let u = x - ix, v = y - iy;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash(ix, iy, k), b = hash(ix + 1, iy, k), c = hash(ix, iy + 1, k), d = hash(ix + 1, iy + 1, k);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

// Fine jitter so coastlines read as surveyed rather than computed. Shared by all classes,
// so nested boundaries still coincide exactly.
const NW = (W + 2 * PAD) * S + 1, NH = (H + 2 * PAD) * S + 1;
const jitter = new Float32Array(NW * NH);
for (let j = 0; j < NH; j++) for (let i = 0; i < NW; i++) {
  jitter[j * NW + i] = 0.09 * valueNoise(i * 0.43, j * 0.43, 7) + 0.05 * valueNoise(i * 0.9, j * 0.9, 8);
}

const rows = new Float32Array(N * P);
const field = new Float32Array(N * N);
const next = new Int32Array(N * N * 2);

// Quadratic B-spline of a tile grid around chunk tile (x0,y0): smooth, and one lone tile still shows.
function sample(grid, x0, y0, lut) {
  for (let r = 0; r < P; r++) {
    const ty = y0 - PAD - 1 + r, row = (ty < 0 ? 0 : ty >= H ? H - 1 : ty) * W;
    for (let i = 0; i < N; i++) {
      const t = x0 - PAD + (i >> 1);
      const b = t < 0 ? 0 : t >= W ? W - 1 : t, a = t < 1 ? 0 : t > W ? W - 1 : t - 1;
      let va = grid[row + a], vb = grid[row + b];
      if (lut) { va = lut[va]; vb = lut[vb]; }
      if (i & 1) {
        const c = t < -1 ? 0 : t >= W - 1 ? W - 1 : t + 1;
        let vc = grid[row + c];
        if (lut) vc = lut[vc];
        rows[r * N + i] = 0.125 * (va + vc) + 0.75 * vb;
      } else rows[r * N + i] = 0.5 * (va + vb);
    }
  }
  for (let j = 0; j < N; j++) {
    const r = (j >> 1) * N, o = j * N;
    if (j & 1) for (let i = 0; i < N; i++) field[o + i] = 0.125 * (rows[r + i] + rows[r + 2 * N + i]) + 0.75 * rows[r + N + i];
    else for (let i = 0; i < N; i++) field[o + i] = 0.5 * (rows[r + i] + rows[r + N + i]);
  }
}

// Region where mask (lut[grid]) dominates.
export function maskPath(grid, lut, x0, y0) {
  sample(grid, x0, y0, lut);
  for (let j = 0; j < N; j++) {
    const o = j * N, q = (y0 * S + j) * NW + x0 * S;
    for (let i = 0; i < N; i++) field[o + i] += jitter[q + i] - 0.47;
  }
  return trace(x0, y0);
}

export function sampleDistance(grid, x0, y0) { sample(grid, x0, y0, null); }
// Region where the last sampled distance is below `level`. Call with levels in any order.
export function belowPath(level, x0, y0) {
  for (let i = 0; i < field.length; i++) field[i] = level - field[i];
  const p = trace(x0, y0);
  for (let i = 0; i < field.length; i++) field[i] = level - field[i];
  return p;
}

const crossX = (e) => {
  const k = e >> 1, i = k % N;
  if (e & 1) return i;
  const a = field[k], b = field[k + 1];
  return i + a / (a - b);
};
const crossY = (e) => {
  const k = e >> 1, j = (k / N) | 0;
  if (!(e & 1)) return j;
  const a = field[k], b = field[k + N];
  return j + a / (a - b);
};

// Marching squares on field > 0, linked into closed loops, smoothed with midpoint quadratics.
// Returns null when empty. The rim is forced outside, so loops always close (off canvas).
const rim = new Float32Array(4 * N);
function trace(x0, y0) {
  for (let i = 0; i < N; i++) {
    const a = i, b = (N - 1) * N + i, c = i * N, d = i * N + N - 1;
    rim[i] = field[a]; rim[N + i] = field[b]; rim[2 * N + i] = field[c]; rim[3 * N + i] = field[d];
  }
  for (let i = 0; i < N; i++) field[i] = field[(N - 1) * N + i] = field[i * N] = field[i * N + N - 1] = -0.5;
  next.fill(-1);
  let any = false;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const k = j * N + i;
    const c = (field[k] > 0 ? 1 : 0) | (field[k + 1] > 0 ? 2 : 0) | (field[k + N + 1] > 0 ? 4 : 0) | (field[k + N] > 0 ? 8 : 0);
    if (c === 0 || c === 15) continue;
    any = true;
    const t = 2 * k, r = 2 * (k + 1) + 1, b = 2 * (k + N), l = 2 * k + 1;
    switch (c) { // directed so that each crossing has exactly one successor
      case 1: next[t] = l; break;
      case 2: next[r] = t; break;
      case 3: next[r] = l; break;
      case 4: next[b] = r; break;
      case 6: next[b] = t; break;
      case 7: next[b] = l; break;
      case 8: next[l] = b; break;
      case 9: next[t] = b; break;
      case 11: next[r] = b; break;
      case 12: next[l] = r; break;
      case 13: next[t] = r; break;
      case 14: next[l] = t; break;
      default: {
        const mid = field[k] + field[k + 1] + field[k + N] + field[k + N + 1] > 0;
        if (c === 5) { if (mid) { next[t] = r; next[b] = l; } else { next[t] = l; next[b] = r; } }
        else if (mid) { next[r] = b; next[l] = t; } else { next[r] = t; next[l] = b; }
      }
    }
  }
  let path = null;
  if (any) {
    path = new Path2D();
    const ox = x0 - PAD, oy = y0 - PAD;
    for (let s = 0; s < next.length; s++) {
      if (next[s] < 0) continue;
      let e = s, px = crossX(e), py = crossY(e), first = true, startX = 0, startY = 0;
      do {
        const n = next[e];
        next[e] = -1;
        const qx = crossX(n), qy = crossY(n), mx = ox + (px + qx) / 2 / S, my = oy + (py + qy) / 2 / S;
        if (first) { path.moveTo(mx, my); startX = mx; startY = my; first = false; }
        else path.quadraticCurveTo(ox + px / S, oy + py / S, mx, my);
        px = qx; py = qy; e = n;
      } while (e !== s);
      path.quadraticCurveTo(ox + px / S, oy + py / S, startX, startY);
      path.closePath();
    }
  }
  for (let i = 0; i < N; i++) { field[i] = rim[i]; field[(N - 1) * N + i] = rim[N + i]; }
  for (let i = 0; i < N; i++) { field[i * N] = rim[2 * N + i]; field[i * N + N - 1] = rim[3 * N + i]; }
  return path;
}

// Distance in tiles from every cell to the nearest cell where inside[terrain] is 1 (0 there), capped.
const cols = new Float32Array(W * H), tmp = new Float32Array(W * H);
export function distanceField(terrain, inside, cap, out) {
  for (let x = 0; x < W; x++) {
    let d = cap;
    for (let y = 0, k = x; y < H; y++, k += W) { d = inside[terrain[k]] ? 0 : Math.min(cap, d + 1); cols[k] = d; }
    d = cap;
    for (let y = H - 1, k = (H - 1) * W + x; y >= 0; y--, k -= W) { d = Math.min(cols[k], d + 1); cols[k] = d * d; }
  }
  // cols now holds squared vertical distances; search along rows
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) {
      let best = cols[o + x];
      for (let r = 1; r * r < best; r++) {
        const rr = r * r;
        if (x >= r && cols[o + x - r] + rr < best) best = cols[o + x - r] + rr;
        if (x + r < W && cols[o + x + r] + rr < best) best = cols[o + x + r] + rr;
      }
      out[o + x] = Math.sqrt(best);
    }
  }
}

export function blur(a, passes) {
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) for (let x = 0, k = y * W; x < W; x++, k++) {
      tmp[k] = (a[x ? k - 1 : k] + 2 * a[k] + a[x < W - 1 ? k + 1 : k]) / 4;
    }
    for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++, k++) {
      a[k] = (tmp[y ? k - W : k] + 2 * tmp[k] + tmp[y < H - 1 ? k + W : k]) / 4;
    }
  }
}
