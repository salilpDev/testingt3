// Draws the living chart. See docs/CONTRACT.md for the public surface.
import { WORLD_W as W, WORLD_H as H } from '../constants.js';
import { createCamera } from './camera.js';
import { createTerrain } from './terrain.js';
import { createVegetation } from './vegetation.js';
import { createCreatures } from './creatures.js';
import { createChart } from './chart.js';
import { createEffects } from './effects.js';

const MAX_DPR = 2;
const BUILD_BUDGET_MS = 9; // chunk repainting per frame; the rest shows its previous image meanwhile

export function createRenderer(canvas, app) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const css = getComputedStyle(document.documentElement);
  const token = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const theme = {
    ink: token('--ink', '#17303b'), ink2: token('--ink-2', '#4b636d'), paper: token('--surface', '#f7fafa'), desk: '#d3e0e5',
    accent: token('--accent', '#a8186b'), font: token('--font', 'system-ui, sans-serif'),
  };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  const cam = createCamera();
  const terrain = createTerrain(), vegetation = createVegetation(), creatures = createCreatures();
  const chart = createChart(theme), effects = createEffects(theme);
  let buildNow = true, dpr = 1, newWorld = true, last = 0, cursor = null, followId = null, inspected = null;
  const spot = { x: 0, y: 0 }, lastSeen = { id: null, x: 0, y: 0 };
  const cursorState = { x: 0, y: 0, radius: 0 };

  app.on('ready', () => {
    newWorld = true;
    creatures.reset(); effects.reset(); vegetation.reset();
    inspected = null; followId = null; lastSeen.id = null;
  });
  app.on('inspect', (m) => { inspected = m; });

  function resize() {
    const box = canvas.parentElement || canvas;
    canvas.style.display = 'block'; canvas.style.width = canvas.style.height = '100%';
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    if (cam.w !== w || cam.h !== h) cam.setViewport(w, h);
    if (terrain.ready()) frame(last); // setting the size cleared the canvas
  }

  function update(s) {
    const now = performance.now();
    if (s.terrain && terrain.setTerrain(s.terrain)) {
      chart.rebuild(terrain.shore, newWorld);
      if (newWorld) {
        const b = terrain.landBounds();
        cam.setFocus(Math.max(0, b.x0 - 5), Math.max(0, b.y0 - 5), Math.min(W, b.x1 + 5), Math.min(H, b.y1 + 5));
        cam.fit(true);
      }
    }
    vegetation.set(s.food, s.drought);
    creatures.update(s, now);
    if (s.events) for (const e of s.events) if (e.disaster) effects.add(e, now);
    if (newWorld) buildNow = true;
    newWorld = false;
  }

  function frame(now) {
    const dt = Math.min(200, Math.max(0, now - last));
    last = now;
    if (Math.min(MAX_DPR, window.devicePixelRatio || 1) !== dpr) { dpr = 0; resize(); return; }
    const still = calm.matches;
    if (followId != null) {
      const i = creatures.find(followId);
      if (i < 0) followId = null;
      else { creatures.locate(i, now, spot); cam.moveTo(spot.x, spot.y); }
    }
    cam.tick(dt, still);

    const cw = canvas.width, ch = canvas.height, ppt = cam.scale * dpr;
    const ox = (cam.w / 2 - cam.x * cam.scale) * dpr, oy = (cam.h / 2 - cam.y * cam.scale) * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (!terrain.ready()) { ctx.fillStyle = theme.paper; ctx.fillRect(0, 0, cw, ch); return; }

    vegetation.refresh(now, terrain.terrain);
    terrain.draw(ctx, ox, oy, ppt, dpr, cw, ch, cam.minScale * dpr, cam.settledFor > 90, buildNow ? Infinity : BUILD_BUDGET_MS);
    buildNow = false;
    vegetation.draw(ctx, ox, oy, ppt, dpr, cw, ch, terrain.terrain);
    chart.drawSea(ctx, ox, oy, ppt, dpr, cw, ch);
    effects.draw(ctx, ox, oy, ppt, dpr, now, still, true);

    // selection: vision under the creatures, ring above them
    const id = app.state.selectedId;
    let sel = -1, r = 0;
    if (id != null) {
      sel = creatures.find(id);
      const c = inspected && inspected.id === id ? inspected.creature : null;
      if (sel >= 0) {
        creatures.locate(sel, now, spot);
        lastSeen.id = id; lastSeen.x = spot.x; lastSeen.y = spot.y;
        r = creatures.length(sel, cam.scale) * dpr * 0.5;
        if (c && c.alive && c.genes) effects.vision(ctx, ox + spot.x * ppt, oy + spot.y * ppt, c.genes.vision * ppt, dpr);
      } else if (c && Number.isFinite(c.x)) { lastSeen.id = id; lastSeen.x = c.x; lastSeen.y = c.y; }
    }
    creatures.draw(ctx, ox, oy, ppt, dpr, cw, ch, now, still);
    creatures.drawMarks(ctx, ox, oy, ppt, dpr, now, still);
    effects.draw(ctx, ox, oy, ppt, dpr, now, still, false);
    if (id != null && lastSeen.id === id) {
      effects.selection(ctx, ox + lastSeen.x * ppt, oy + lastSeen.y * ppt, sel >= 0 ? r : 5 * dpr, dpr, now, still, sel >= 0);
    }
    if (cursor) effects.cursor(ctx, ox + cursor.x * ppt, oy + cursor.y * ppt, cursor.radius * ppt, dpr);
    chart.drawBorder(ctx, ox, oy, ppt, dpr, cw, ch, cam.margin);
  }

  function screenToWorld(clientX, clientY) {
    const b = canvas.getBoundingClientRect();
    return { x: cam.x + (clientX - b.left - cam.w / 2) / cam.scale, y: cam.y + (clientY - b.top - cam.h / 2) / cam.scale };
  }

  return {
    update, frame, resize, screenToWorld,
    pick(clientX, clientY) {
      const p = screenToWorld(clientX, clientY);
      return creatures.nearest(p.x, p.y, cam.scale, matchMedia('(pointer: coarse)').matches ? 20 : 11, performance.now());
    },
    panBy(dx, dy) { followId = null; cam.panBy(dx, dy); },
    zoomAt(clientX, clientY, factor) {
      if (followId != null) { cam.zoomAt(null, null, factor); return; }
      const b = canvas.getBoundingClientRect();
      cam.zoomAt(clientX - b.left, clientY - b.top, factor);
    },
    centerOn(x, y, close = false) { followId = null; if (close) cam.closeUp(); cam.moveTo(x, y); },
    fit() { followId = null; cam.fit(calm.matches); },
    setCursor(c) {
      if (!c) { cursor = null; return; }
      cursorState.x = c.x; cursorState.y = c.y; cursorState.radius = c.radius || 0; cursor = cursorState;
    },
    follow(id) { followId = id ?? null; if (followId !== null) cam.closeUp(); },
    // For tests and debugging only.
    debug: { cam, terrain, creatures, locate: (id) => { const i = creatures.find(id); return i < 0 ? null : creatures.locate(i, performance.now(), { x: 0, y: 0 }); } },
  };
}
