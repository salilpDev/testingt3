// The chart itself: seabed bands, coastlines and land texture, cached in 16x16-tile chunks that are
// redrawn at the exact screen resolution. Only chunks whose tiles or depths changed are redrawn.
import { WORLD_W as W, WORLD_H as H, TERRAIN as T } from '../constants.js';
import { CHUNK, hash, valueNoise, maskPath, sampleDistance, belowPath, distanceField, blur } from './geom.js';

const CX = W / CHUNK, CY = H / CHUNK;
const MAX_PX = 1152;          // largest chunk canvas side, device px
const DEPTH_CAP = 30;
const TAU = Math.PI * 2;

export const PALETTE = {
  deep: '#e9f3f5',
  shoals: [[13.5, '#d9ebf0'], [8, '#c4e0e9'], [4.4, '#a9d3e0'], [1.9, '#8cc3d5']], // outer to inner
  contour: '#4e93ad',
  coast: '#3b4a45',
  sand: '#f5ebc8', sandDot: '#b99c5e',
  grass: '#ecdfae', grassEdge: '#b3a36c',
  forest: '#d3d39b', forestEdge: '#8d9a5f', tree: '#a9b673', treeInk: '#62753f',
  rock: '#ddd0b5', rockInk: '#806c52',
};

const LAND = [0, 1, 1, 1, 1], GREEN = [0, 0, 1, 1, 1], WOODS = [0, 0, 0, 1, 1], ROCK = [0, 0, 0, 0, 1];
const NOT_ROCK = [1, 1, 1, 1, 0];

const seabed = new Float32Array(W * H); // stretches depth so contours wander like real soundings
for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < W; x++, k++) {
  seabed[k] = 1 + 0.34 * valueNoise(x / 13, y / 13, 3) + 0.16 * valueNoise(x / 5, y / 5, 4);
}

export function createTerrain() {
  const terrain = new Uint8Array(W * H);
  let depth = new Float32Array(W * H), depthNew = new Float32Array(W * H);
  const shore = new Float32Array(W * H);  // plain distance to land, for soundings and the rose
  let inner = new Float32Array(W * H), innerNew = new Float32Array(W * H); // distance into rock
  let has = false, hiCount = 0, clock = 0;
  const chunks = Array.from({ length: CX * CY }, () => ({
    lo: null, hi: null, loDirty: true, hiDirty: true, seen: 0,
  }));
  const pool = [];

  const api = {
    terrain, shore, version: 0, builds: 0, buildMs: 0,
    ready: () => has,
    setTerrain, draw,
    landBounds,
  };

  function markTiles(x, y, m) {
    const x0 = Math.max(0, (x - m) / CHUNK | 0), x1 = Math.min(CX - 1, (x + m) / CHUNK | 0);
    const y0 = Math.max(0, (y - m) / CHUNK | 0), y1 = Math.min(CY - 1, (y + m) / CHUNK | 0);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const c = chunks[j * CX + i];
      c.loDirty = c.hiDirty = true;
    }
  }

  function setTerrain(src) {
    let changed = false, landChanged = !has, rockChanged = !has;
    for (let k = 0; k < src.length; k++) {
      const a = terrain[k], b = src[k];
      if (a === b && has) continue;
      changed = true;
      if ((a > 0) !== (b > 0)) landChanged = true;
      if ((a === T.ROCK) !== (b === T.ROCK)) rockChanged = true;
      terrain[k] = b;
      if (has) markTiles(k % W, (k / W) | 0, 2);
    }
    if (!changed) return false;
    if (landChanged) {
      distanceField(terrain, LAND, DEPTH_CAP, shore);
      for (let k = 0; k < shore.length; k++) depthNew[k] = shore[k];
      blur(depthNew, 2);
      for (let k = 0; k < shore.length; k++) depthNew[k] *= seabed[k];
      if (has) markDiff(depth, depthNew, 15);
      [depth, depthNew] = [depthNew, depth];
    }
    if (rockChanged) {
      distanceField(terrain, NOT_ROCK, 10, innerNew);
      blur(innerNew, 1);
      if (has) markDiff(inner, innerNew, 99);
      [inner, innerNew] = [innerNew, inner];
    }
    if (!has) for (const c of chunks) c.loDirty = c.hiDirty = true;
    has = true;
    api.version++;
    return true;
  }
  function markDiff(a, b, limit) {
    for (let k = 0; k < a.length; k++) {
      if (Math.abs(a[k] - b[k]) > 0.03 && (a[k] < limit || b[k] < limit)) markTiles(k % W, (k / W) | 0, 2);
    }
  }

  function landBounds() {
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let k = 0; k < terrain.length; k++) if (terrain[k]) {
      const x = k % W, y = (k / W) | 0;
      if (x < x0) x0 = x; if (x + 1 > x1) x1 = x + 1; if (y < y0) y0 = y; if (y + 1 > y1) y1 = y + 1;
    }
    return x1 > x0 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: W, y1: H };
  }

  // --- painting one chunk -------------------------------------------------
  const gradX = (x, y) => (lerpAt(inner, x + 0.8, y) - lerpAt(inner, x - 0.8, y)) / 1.6;
  const gradY = (x, y) => (lerpAt(inner, x, y + 0.8) - lerpAt(inner, x, y - 0.8)) / 1.6;
  const at = (g, x, y) => g[(y < 0 ? 0 : y >= H ? H - 1 : y | 0) * W + (x < 0 ? 0 : x >= W ? W - 1 : x | 0)];

  const lerpAt = (g, x, y) => {
    x -= 0.5; y -= 0.5;
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    return (at(g, ix, iy) * (1 - u) + at(g, ix + 1, iy) * u) * (1 - v) + (at(g, ix, iy + 1) * (1 - u) + at(g, ix + 1, iy + 1) * u) * v;
  };

  function paint(canvas, i, j, w, h, dpr) {
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d', { alpha: false });
    const x0 = i * CHUNK, y0 = j * CHUNK, ppt = w / CHUNK, px = dpr / ppt; // px: one CSS px in tiles
    const css = ppt / dpr;
    g.setTransform(ppt, 0, 0, h / CHUNK, -x0 * ppt, -y0 * (h / CHUNK));
    g.lineJoin = g.lineCap = 'round';
    g.fillStyle = PALETTE.deep;
    g.fillRect(x0, y0, CHUNK, CHUNK);

    let land = 0, water = 0, sand = 0, green = 0, woods = 0, rock = 0;
    for (let y = Math.max(0, y0 - 2); y < Math.min(H, y0 + CHUNK + 2); y++) {
      for (let x = Math.max(0, x0 - 2); x < Math.min(W, x0 + CHUNK + 2); x++) {
        const t = terrain[y * W + x];
        if (!t) water++; else { land++; if (t === 1) sand++; else { green++; if (t === 3) woods++; if (t === 4) rock++; } }
      }
    }

    if (water) {
      sampleDistance(depth, x0, y0);
      for (let n = 0; n < PALETTE.shoals.length; n++) {
        const [level, color] = PALETTE.shoals[n];
        const p = belowPath(level, x0, y0);
        if (!p) continue;
        g.fillStyle = color; g.fill(p);
        g.strokeStyle = PALETTE.contour; g.lineWidth = 0.7 * px;
        g.globalAlpha = 0.34 + n * 0.09;
        g.stroke(p);
        g.globalAlpha = 1;
      }
    }
    if (!land) return;

    const coast = maskPath(terrain, LAND, x0, y0);
    if (!coast) return;
    g.fillStyle = PALETTE.sand; g.fill(coast);
    if (sand) {
      const r = Math.max(0.045, 0.42 * px), step = css > 11 ? 0.5 : 0.8;
      g.beginPath();
      scatter(x0, y0, step, 11, (x, y, h1) => {
        if (at(terrain, x, y) !== T.SAND || h1 > 0.62) return;
        g.moveTo(x + r, y); g.arc(x, y, r * (0.8 + h1 * 0.5), 0, TAU);
      });
      g.fillStyle = PALETTE.sandDot; g.globalAlpha = 0.7; g.fill(); g.globalAlpha = 1;
    }
    if (green) {
      const p = maskPath(terrain, GREEN, x0, y0);
      if (p) {
        g.fillStyle = PALETTE.grass; g.fill(p);
        g.strokeStyle = PALETTE.grassEdge; g.lineWidth = 0.6 * px; g.globalAlpha = 0.5; g.stroke(p); g.globalAlpha = 1;
      }
    }
    if (woods || rock) {
      const p = maskPath(terrain, WOODS, x0, y0);
      if (p && woods) {
        g.fillStyle = PALETTE.forest; g.fill(p);
        g.strokeStyle = PALETTE.forestEdge; g.lineWidth = 0.7 * px; g.globalAlpha = 0.55; g.stroke(p); g.globalAlpha = 1;
      }
    }
    if (rock) {
      const p = maskPath(terrain, ROCK, x0, y0);
      if (p) { g.fillStyle = PALETTE.rock; g.fill(p); hachures(g, x0, y0, px, css); }
    }
    if (woods) trees(g, x0, y0, px, css);

    // coastline: a soft inner edge, then the ink line
    g.save(); g.clip(coast);
    g.strokeStyle = '#a58c4d'; g.globalAlpha = 0.2; g.lineWidth = Math.min(0.9, 5 * px); g.stroke(coast);
    g.restore();
    g.strokeStyle = PALETTE.coast; g.lineWidth = Math.min(1.15, 0.85 + css * 0.012) * px; g.stroke(coast);
  }

  // Jittered grid in world space, so marks agree across chunk borders and zoom levels.
  function scatter(x0, y0, step, k, fn) {
    const a = Math.floor((x0 - 1) / step), b = Math.ceil((x0 + CHUNK + 1) / step);
    const c = Math.floor((y0 - 1) / step), d = Math.ceil((y0 + CHUNK + 1) / step);
    for (let v = c; v <= d; v++) for (let u = a; u <= b; u++) {
      const h1 = hash(u, v, k), h2 = hash(u, v, k + 1);
      const x = (u + 0.12 + 0.76 * h1) * step, y = (v + 0.12 + 0.76 * h2) * step;
      if (x >= 0 && y >= 0 && x < W && y < H) fn(x, y, hash(u, v, k + 2));
    }
  }

  function hachures(g, x0, y0, px, css) {
    g.beginPath();
    scatter(x0, y0, css > 11 ? 0.4 : 0.58, 21, (x, y, h1) => {
      if (at(terrain, x, y) !== T.ROCK) return;
      const d = lerpAt(inner, x, y), gx = gradX(x, y), gy = gradY(x, y), m = Math.hypot(gx, gy);
      if (m < 0.12) return;
      const phase = (d % 2.3) / 2.3; // tiers of strokes running downhill
      if (phase > 0.5) return;
      const l = (0.3 + 0.35 * h1) / m * 0.5;
      g.moveTo(x - gx * l, y - gy * l); g.lineTo(x + gx * l, y + gy * l);
    });
    g.strokeStyle = PALETTE.rockInk; g.lineWidth = Math.max(0.03, 0.6 * px); g.globalAlpha = 0.7; g.stroke();
    g.beginPath();
    scatter(x0, y0, 3.7, 31, (x, y, h1) => { // summits
      if (at(terrain, x, y) !== T.ROCK || at(inner, x, y) < 1.6) return;
      const s = 0.5 + h1 * 0.35;
      g.moveTo(x - s, y + s * 0.6); g.lineTo(x - s * 0.1, y - s * 0.7); g.lineTo(x + s * 0.8, y + s * 0.6);
      g.moveTo(x - s * 0.1, y - s * 0.7); g.lineTo(x + s * 0.12, y + s * 0.35);
    });
    g.globalAlpha = 1; g.lineWidth = Math.max(0.05, 0.8 * px); g.stroke();
  }

  function trees(g, x0, y0, px, css) {
    const draw = (step, k, size, keep) => {
      const crowns = new Path2D(), shade = new Path2D();
      let any = false;
      scatter(x0, y0, step, k, (x, y, h1) => {
        if (h1 > keep || at(terrain, x, y) !== T.FOREST) return;
        const r = size * (0.75 + 0.5 * h1 / keep);
        any = true;
        if (css <= 13) {
          crowns.moveTo(x + r, y); crowns.arc(x, y, r, 0, TAU);
          shade.moveTo(x + r * Math.cos(-0.7), y + r * Math.sin(-0.7)); shade.arc(x, y, r, -0.7, 2.5);
          return;
        }
        // close up, a lobed crown: bumps around the rim, inked on the shaded side
        const lobes = size > 0.3 ? 6 : 5, turn = h1 * 40, q = r * 0.86;
        for (let n = 0; n <= lobes; n++) {
          const a = turn + n * TAU / lobes, m = a - Math.PI / lobes, x1 = x + q * Math.cos(a), y1 = y + q * Math.sin(a);
          if (!n) { crowns.moveTo(x1, y1); continue; }
          const cx = x + r * 1.32 * Math.cos(m), cy = y + r * 1.32 * Math.sin(m);
          crowns.quadraticCurveTo(cx, cy, x1, y1);
          if (Math.cos(m - 0.9) > -0.25) {
            const b = a - TAU / lobes;
            shade.moveTo(x + q * Math.cos(b), y + q * Math.sin(b)); shade.quadraticCurveTo(cx, cy, x1, y1);
          }
        }
        shade.moveTo(x + r * 0.42, y + r * 0.05); shade.arc(x, y + r * 0.05, r * 0.42, 0, 1.7);
      });
      if (!any) return;
      g.fillStyle = PALETTE.tree; g.fill(crowns);
      g.strokeStyle = PALETTE.treeInk; g.lineWidth = Math.max(0.05, 0.65 * px); g.stroke(shade);
    };
    if (css > 11) draw(0.95, 51, 0.17, 0.5);
    draw(1.35, 41, 0.36, 0.8);
  }

  // --- drawing ------------------------------------------------------------
  function build(c, kind, i, j, w, h, dpr) {
    const t0 = performance.now();
    if (!c[kind]) {
      c[kind] = pool.pop() || document.createElement('canvas');
      if (kind === 'hi') hiCount++;
    }
    paint(c[kind], i, j, w, h, dpr);
    c[kind === 'hi' ? 'hiDirty' : 'loDirty'] = false;
    api.builds++;
    api.buildMs += performance.now() - t0;
  }

  // ox, oy: device px of the world origin; ppt: device px per tile; loPpt: the same at fit.
  function draw(ctx, ox, oy, ppt, dpr, cw, ch, loPpt, settled, budget) {
    if (!has) return;
    clock++;
    const kind = ppt <= loPpt * 1.3 ? 'lo' : 'hi', dirtyKey = kind + 'Dirty';
    const size = CHUNK * ppt, k = Math.min(1, MAX_PX / size);
    const i0 = Math.max(0, Math.floor(-ox / size)), i1 = Math.min(CX - 1, Math.floor((cw - ox) / size));
    const j0 = Math.max(0, Math.floor(-oy / size)), j1 = Math.min(CY - 1, Math.floor((ch - oy) / size));
    const start = performance.now();
    for (let pass = 0; pass < 2; pass++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = chunks[j * CX + i];
      c.seen = clock;
      const w = Math.round((Math.round(ox + (i + 1) * size) - Math.round(ox + i * size)) * k);
      const h = Math.round((Math.round(oy + (j + 1) * size) - Math.round(oy + j * size)) * k);
      const have = c[kind];
      let need = !have || c[dirtyKey];
      if (!need && pass) {
        const r = w / have.width;
        need = settled ? Math.abs(w - have.width) > 1 || Math.abs(h - have.height) > 1 : r > 1.7 || r < 0.55;
      }
      if (!need) continue;
      if (performance.now() - start > budget && (have || c.lo)) continue;
      build(c, kind, i, j, w, h, dpr);
    }
    ctx.imageSmoothingEnabled = true;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = chunks[j * CX + i], img = c[kind] || c.lo;
      const x = Math.round(ox + i * size), y = Math.round(oy + j * size);
      ctx.drawImage(img, x, y, Math.round(ox + (i + 1) * size) - x, Math.round(oy + (j + 1) * size) - y);
    }
    if (hiCount > 28) evict();
  }
  function evict() {
    for (const c of chunks) if (c.hi && c.seen < clock - 90) {
      if (pool.length < 8) pool.push(c.hi); else c.hi.width = c.hi.height = 0;
      c.hi = null; c.hiDirty = true;
      if (--hiCount <= 20) return;
    }
  }
  return api;
}
