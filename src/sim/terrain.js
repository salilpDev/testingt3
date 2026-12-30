import { WORLD_W as W, WORLD_H as H, TERRAIN as T } from '../constants.js';
import { Rng } from './rng.js';

const N = W * H;

function makeNoise(rng) {
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) { const j = rng.int(i + 1), t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  perm.copyWithin(256, 0, 256);
  const grad = (h, x, y) => {
    const a = (h & 15) * 0.39269908169872414;
    return Math.cos(a) * x + Math.sin(a) * y;
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const noise = (x, y) => {
    const xf = Math.floor(x), yf = Math.floor(y), dx = x - xf, dy = y - yf, X = xf & 255, Y = yf & 255;
    const u = fade(dx), v = fade(dy), A = perm[X] + Y, B = perm[X + 1] + Y;
    const p = grad(perm[A], dx, dy), q = grad(perm[B], dx - 1, dy);
    const r = grad(perm[A + 1], dx, dy - 1), s = grad(perm[B + 1], dx - 1, dy - 1);
    return (p + u * (q - p)) * (1 - v) + (r + u * (s - r)) * v;
  };
  return (x, y, octaves) => {
    let sum = 0, amp = 1, f = 1;
    for (let o = 0; o < octaves; o++) { sum += amp * noise(x * f + o * 17.3, y * f + o * 9.1); amp *= 0.5; f *= 2.03; }
    return sum;
  };
}

const quantile = (values, q) => {
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))];
};

// Labels 4-connected regions of tiles where mask is `want`; calls each(tiles) per region.
function regions(mask, want, each) {
  const seen = new Uint8Array(N), stack = [];
  for (let i = 0; i < N; i++) {
    if (seen[i] || mask[i] !== want) continue;
    const tiles = [];
    seen[i] = 1; stack.push(i);
    while (stack.length) {
      const c = stack.pop(), x = c % W;
      tiles.push(c);
      const push = (j) => { if (!seen[j] && mask[j] === want) { seen[j] = 1; stack.push(j); } };
      if (x > 0) push(c - 1);
      if (x < W - 1) push(c + 1);
      if (c >= W) push(c - W);
      if (c < N - W) push(c + W);
    }
    each(tiles);
  }
}

// Largest connected landmass, as a list of tile indices.
export function mainland(terrain) {
  const land = Uint8Array.from(terrain, (t) => (t === T.WATER ? 0 : 1));
  let best = [];
  regions(land, 1, (tiles) => { if (tiles.length > best.length) best = tiles; });
  return best;
}

export function generateTerrain(seed) {
  const rng = new Rng(`${seed}/terrain`);
  const shape = makeNoise(rng), detail = makeNoise(rng), moisture = makeNoise(rng), ridge = makeNoise(rng);

  // One dominant lobe plus a few smaller ones gives bays, capes and necks.
  const lobes = [{ x: W * rng.range(0.42, 0.58), y: H * rng.range(0.42, 0.58), rx: W * rng.range(0.32, 0.44), ry: H * rng.range(0.34, 0.46) }];
  for (let i = 1 + rng.int(4); i > 0; i--) {
    const a = rng.range(0, Math.PI * 2), d = rng.range(0.5, 0.95);
    lobes.push({ x: lobes[0].x + Math.cos(a) * d * W * 0.34, y: lobes[0].y + Math.sin(a) * d * H * 0.34,
      rx: W * rng.range(0.12, 0.24), ry: H * rng.range(0.16, 0.3) });
  }
  const rough = rng.range(0.55, 0.95), height = new Float64Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const wx = x + 9 * shape(x / 31, y / 31, 2), wy = y + 9 * shape(x / 31 + 40, y / 31 + 40, 2);
    let base = -1;
    for (const l of lobes) base = Math.max(base, 1 - Math.hypot((wx - l.x) / l.rx, (wy - l.y) / l.ry));
    const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
    height[y * W + x] = base + rough * detail(x / 26, y / 26, 5) - (edge < 12 ? ((12 - edge) / 12) ** 2 * 2 : 0);
  }

  // Sea level by quantile keeps the land area predictable; raise more land until one mass dominates.
  const land = new Uint8Array(N);
  let share = rng.range(0.42, 0.54);
  for (let attempt = 0; attempt < 6; attempt++, share += 0.03) {
    const sea = quantile(height, 1 - share);
    let total = 0, largest = 0;
    for (let i = 0; i < N; i++) {
      const x = i % W, y = (i / W) | 0;
      total += land[i] = height[i] > sea && Math.min(x, y, W - 1 - x, H - 1 - y) >= 3 ? 1 : 0;
    }
    regions(land, 1, (t) => { largest = Math.max(largest, t.length); });
    if (largest > total * 0.8) break;
  }
  regions(land, 1, (t) => { if (t.length < 14) for (const i of t) land[i] = 0; });
  regions(land, 0, (t) => { if (t.length < 8) for (const i of t) land[i] = 1; });

  // Distance from the coast, breadth first.
  const coast = new Int16Array(N).fill(-1), queue = new Int32Array(N);
  let head = 0, tail = 0;
  for (let i = 0; i < N; i++) if (!land[i]) { coast[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const c = queue[head++], x = c % W, d = coast[c] + 1;
    if (x > 0 && coast[c - 1] < 0) { coast[c - 1] = d; queue[tail++] = c - 1; }
    if (x < W - 1 && coast[c + 1] < 0) { coast[c + 1] = d; queue[tail++] = c + 1; }
    if (c >= W && coast[c - W] < 0) { coast[c - W] = d; queue[tail++] = c - W; }
    if (c < N - W && coast[c + W] < 0) { coast[c + W] = d; queue[tail++] = c + W; }
  }

  const rocky = new Float64Array(N), wet = new Float64Array(N), landRock = [], landWet = [];
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const x = i % W, y = (i / W) | 0;
    rocky[i] = 0.75 - Math.abs(ridge(x / 38, y / 38, 4)) * 1.6 + Math.min(coast[i], 16) * 0.035;
    wet[i] = moisture(x / 19, y / 19, 3);
    landRock.push(rocky[i]); landWet.push(wet[i]);
  }
  const rockLine = quantile(landRock, 1 - rng.range(0.06, 0.16));
  const forestLine = quantile(landWet, 1 - rng.range(0.28, 0.44));

  const terrain = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const x = i % W, y = (i / W) | 0;
    const beach = 1.8 + 3 * shape(x / 15 + 90, y / 15, 2);
    terrain[i] = coast[i] <= beach ? T.SAND : rocky[i] > rockLine ? T.ROCK : wet[i] > forestLine ? T.FOREST : T.GRASS;
  }
  return terrain;
}
