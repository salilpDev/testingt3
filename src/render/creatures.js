// Creatures: interpolated between snapshots by id, drawn from sprite sheets.
import { BODY, createSprites, drawBody, hueBucket } from './sprites.js';

const TAU = Math.PI * 2, TELEPORT = 14, GROW_MS = 350, MARKS = 256;

// Body scale in CSS px per tile: never vanishes when zoomed out, but shrinks on small screens to avoid crowding.
const minLength = (css) => Math.max(css, Math.sqrt(css * 7.8) * Math.min(1, 0.55 + 0.1 * css));

export function createCreatures() {
  const sprites = createSprites();
  let cap = 0, n = 0;
  let from, prev;                       // double-buffered per-creature state, indexed like the snapshot
  let toX, toY, species, size, hue;     // latest snapshot arrays
  let table = new Int32Array(0), keys = new Uint32Array(0), mask = 0, seen = new Uint8Array(0);
  let ids = null, start = 0, span = 50, lastArrival = 0, fresh = true, lastTick = -1;

  const buffers = (c) => ({
    x: new Float32Array(c), y: new Float32Array(c), h: new Float32Array(c), dh: new Float32Array(c),
    walk: new Float32Array(c), step: new Float32Array(c), born: new Float64Array(c), bucket: new Uint8Array(c),
  });
  function reserve(c) {
    if (c <= cap) return;
    const next = Math.max(4096, c * 1.5 | 0), a = buffers(next), b = buffers(next);
    if (from) for (const k in from) a[k].set(from[k]);
    from = a; prev = b; cap = next;
    seen = new Uint8Array(next);
    let t = 8192; while (t < next * 2.5) t *= 2;
    table = new Int32Array(t); keys = new Uint32Array(t); mask = t - 1;
    if (ids) index(ids, n);
  }
  function index(list, count) {
    table.fill(0);
    for (let i = 0; i < count; i++) {
      let p = Math.imul(list[i], 2654435761) >>> 12 & mask;
      while (table[p]) p = (p + 1) & mask;
      table[p] = i + 1; keys[p] = list[i];
    }
  }
  function find(id) {
    if (!n || id == null) return -1;
    let p = Math.imul(id, 2654435761) >>> 12 & mask;
    while (table[p]) { if (keys[p] === id >>> 0) return table[p] - 1; p = (p + 1) & mask; }
    return -1;
  }

  // Birth and death marks: a fixed ring buffer.
  const mx = new Float32Array(MARKS), my = new Float32Array(MARKS), mt = new Float64Array(MARKS).fill(-1e9), mk = new Uint8Array(MARKS);
  let mi = 0;
  const mark = (x, y, kind, now) => { mx[mi] = x; my[mi] = y; mt[mi] = now; mk[mi] = kind; mi = (mi + 1) % MARKS; };

  const progress = (now) => { const t = (now - start) / span; return t < 0 ? 0 : t > 1 ? 1 : t; };

  const api = {
    get count() { return n; },
    find,
    reset() { fresh = true; mt.fill(-1e9); },
    update(snap, now) {
      const c = snap.creatures, m = snap.count, first = fresh || snap.tick < lastTick;
      const t = progress(now), oldIds = ids, oldN = n;
      reserve(Math.max(m, n));
      const old = from, cur = prev, ox = toX, oy = toY;
      if (!first) seen.fill(0, 0, oldN);
      for (let i = 0; i < m; i++) {
        const nx = c.x[i], ny = c.y[i], nh = c.heading[i];
        cur.bucket[i] = hueBucket(c.hue[i]);
        const j = first ? -1 : find(c.id[i]);
        if (j < 0) {
          cur.x[i] = nx; cur.y[i] = ny; cur.h[i] = nh; cur.dh[i] = 0; cur.walk[i] = i * 0.37 % 1; cur.step[i] = 0;
          cur.born[i] = first ? -1e9 : now;
          if (!first) mark(nx, ny, 0, now);
          continue;
        }
        seen[j] = 1;
        let x = old.x[j] + (ox[j] - old.x[j]) * t, y = old.y[j] + (oy[j] - old.y[j]) * t;
        const h = old.h[j] + old.dh[j] * t;
        let d = Math.abs(nx - x) + Math.abs(ny - y);
        if (d > TELEPORT) { x = nx; y = ny; d = 0; }
        let dh = (nh - h) % TAU;
        if (dh > Math.PI) dh -= TAU; else if (dh < -Math.PI) dh += TAU;
        cur.x[i] = x; cur.y[i] = y; cur.h[i] = h; cur.dh[i] = dh;
        cur.walk[i] = (old.walk[j] + old.step[j] * t) % 1; cur.step[i] = Math.min(0.9, d * 0.9);
        cur.born[i] = old.born[j];
      }
      if (!first) for (let j = 0; j < oldN; j++) if (!seen[j]) {
        mark(old.x[j] + (ox[j] - old.x[j]) * t, old.y[j] + (oy[j] - old.y[j]) * t, 1, now);
      }
      prev = old; from = cur;
      n = m; ids = c.id; toX = c.x; toY = c.y; species = c.species; size = c.size; hue = c.hue;
      index(ids, n);
      // Track the arrival rate so motion fills the gap between snapshots exactly.
      const gap = now - lastArrival;
      if (gap > 12 && gap < 400) span += (Math.min(260, Math.max(33, gap * 1.08)) - span) * 0.25;
      lastArrival = now; start = now; lastTick = snap.tick; fresh = false;
    },
    // Displayed position; writes into out.
    locate(i, now, out) {
      const t = progress(now);
      out.x = from.x[i] + (toX[i] - from.x[i]) * t; out.y = from.y[i] + (toY[i] - from.y[i]) * t;
      return out;
    },
    // On-screen body length in CSS px. Never vanishes when zoomed out, true to scale up close.
    length: (i, css) => (0.5 + 0.6 * size[i]) * minLength(css),
    nearest(wx, wy, css, minPx, now) {
      const t = progress(now);
      let best = -1, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = (from.x[i] + (toX[i] - from.x[i]) * t - wx) * css, dy = (from.y[i] + (toY[i] - from.y[i]) * t - wy) * css;
        const d = dx * dx + dy * dy;
        if (d >= bd) continue;
        const r = Math.max(minPx, api.length(i, css) * 0.5 + 2);
        if (d <= r * r) { bd = d; best = i; }
      }
      return best < 0 ? null : ids[best];
    },
    draw(ctx, ox, oy, ppt, dpr, cw, ch, now, still) {
      const t = progress(now), css = ppt / dpr;
      const base = minLength(css) * dpr;
      ctx.imageSmoothingEnabled = true;
      for (let i = 0; i < n; i++) {
        const x = ox + (from.x[i] + (toX[i] - from.x[i]) * t) * ppt, y = oy + (from.y[i] + (toY[i] - from.y[i]) * t) * ppt;
        let len = (0.5 + 0.6 * size[i]) * base;
        if (x < -len || y < -len || x > cw + len || y > ch + len) continue;
        const age = now - from.born[i];
        if (age < GROW_MS && !still) len *= 0.35 + 0.65 * Math.max(0, age) / GROW_MS;
        const h = from.h[i] + from.dh[i] * t, co = Math.cos(h), si = Math.sin(h);
        const phase = still ? 0 : (from.walk[i] + from.step[i] * t) % 1;
        const level = sprites.levelFor(len);
        if (level < 0) {
          ctx.setTransform(co * len, si * len, -si * len, co * len, x, y);
          drawBody(ctx, species[i], from.bucket[i], len, phase);
          continue;
        }
        const s = sprites.get(level), cell = s.cell, k = len / (BODY * cell);
        ctx.setTransform(co * k, si * k, -si * k, co * k, x, y);
        ctx.drawImage(s.canvas, from.bucket[i] * cell, ((species[i] ? s.frames : 0) + (phase * s.frames | 0)) * cell,
          cell, cell, -cell / 2, -cell / 2, cell, cell);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
    drawMarks(ctx, ox, oy, ppt, dpr, now, still) {
      const css = ppt / dpr, r0 = Math.min(9, 2.2 + css * 0.35) * dpr;
      ctx.lineCap = 'round';
      for (let kind = 0; kind < 2; kind++) {
        const life = kind ? 1100 : 700;
        ctx.strokeStyle = kind ? '#4a2c22' : '#17765a';
        ctx.lineWidth = Math.max(1, 0.12 * r0 + 0.5) * (kind ? 1 : 0.9);
        for (let band = 0; band < 4; band++) { // batched by fade step
          let any = false;
          ctx.beginPath();
          for (let i = 0; i < MARKS; i++) {
            if (mk[i] !== kind) continue;
            const a = (now - mt[i]) / life;
            if (a < 0 || a >= 1 || (a * 4 | 0) !== band) continue;
            const x = ox + mx[i] * ppt, y = oy + my[i] * ppt;
            any = true;
            if (kind) {
              const r = r0 * 0.75;
              ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
            } else {
              const r = r0 * (still ? 1.6 : 1 + 1.5 * a);
              ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
            }
          }
          if (!any) continue;
          ctx.globalAlpha = 0.6 * (1 - band / 4);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    },
  };
  reserve(1);
  return api;
}
