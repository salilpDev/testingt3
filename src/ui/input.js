// Map pointer, wheel, touch and keyboard input.
import { SPEEDS, WORLD_W, WORLD_H } from '../constants.js';
import { DEFAULT_PARAMS } from '../sim/params.js';
import { togglePlay, stepOnce, selectTool, setRadius, strike } from './controls.js';

const AIM_RADIUS = { meteor: DEFAULT_PARAMS.meteorRadius, plague: DEFAULT_PARAMS.plagueRadius };
const FLUSH_MS = 30, FLUSH_MAX = 30;           // painting: at most 30 stamps every 30 ms
const DRAG_PX = { mouse: 4, pen: 5, touch: 9 };
const PAN_STEP = 60;
const TOOL_KEYS = { v: 'select', t: 'terrain', f: 'food', s: 'spawn' };

export function mountInput(canvas, app, renderer) {
  const pointers = new Map(); // id -> {x, y} for every pressed pointer
  let mode = null;            // null | 'pending' | 'pan' | 'paint' | 'gesture' | 'done'
  let start = null, last = null;
  let space = false, spaceUsed = false;
  let queue = [], tail = null, timer = null;
  let hover = null, hoverFrame = 0;

  const brushing = () => !app.state.aim && app.state.tool !== 'select';
  const inWorld = (p) => p.x >= 0 && p.y >= 0 && p.x < WORLD_W && p.y < WORLD_H;
  const center = () => { const r = canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

  // ---- Painting
  // Settings are read when the stroke is drawn, not when its stamps are sent.
  const enqueue = (p) => {
    const { tool, terrain, species, radius } = app.state;
    if (!brushing()) return;
    const msg = { type: 'tool', tool, x: p.x, y: p.y, radius };
    if (tool === 'terrain') msg.terrain = terrain;
    if (tool === 'spawn') msg.species = species;
    if (tool !== 'spawn' || inWorld(p)) queue.push(msg);
  };
  function flush() {
    timer = null;
    queue.splice(0, FLUSH_MAX).forEach((msg) => app.send(msg));
    if (queue.length) timer = setTimeout(flush, FLUSH_MS);
  }
  function strokeTo(clientX, clientY) {
    const p = renderer.screenToWorld(clientX, clientY);
    if (!tail) { enqueue(p); tail = p; }
    else {
      const gap = app.state.tool === 'spawn' ? 5 : Math.max(0.75, app.state.radius * 0.5);
      const dx = p.x - tail.x, dy = p.y - tail.y, dist = Math.hypot(dx, dy), n = Math.floor(dist / gap);
      const from = tail;
      for (let i = 1; i <= n; i++) {
        tail = { x: from.x + dx / dist * gap * i, y: from.y + dy / dist * gap * i };
        enqueue(tail);
      }
    }
    if (timer === null) flush();
  }

  app.on('replace', () => { queue = []; tail = null; if (mode === 'paint') mode = 'done'; });

  // ---- Cursor
  function showCursor(clientX, clientY) {
    const { aim, tool, radius } = app.state;
    if (!aim && tool === 'select') return renderer.setCursor(null);
    const p = renderer.screenToWorld(clientX, clientY);
    renderer.setCursor({ x: p.x, y: p.y, radius: aim ? AIM_RADIUS[aim] : tool === 'spawn' ? 1 : radius });
  }
  function updateHover() {
    hoverFrame = 0;
    const over = hover && !mode && !space && !app.state.aim && app.state.tool === 'select' && renderer.pick(hover.x, hover.y) !== null;
    canvas.dataset.cursor = mode === 'pan' ? 'grabbing' : space ? 'grab' : app.state.aim ? 'aim'
      : app.state.tool !== 'select' ? 'brush' : over ? 'pick' : 'grab';
    if (hover) showCursor(hover.x, hover.y);
  }
  const queueHover = () => { hoverFrame ||= requestAnimationFrame(updateHover); };

  function pan(dx, dy) {
    app.set({ followId: null }); // moving the map by hand lets go of the followed creature
    renderer.panBy(dx, dy);
  }
  function tap(x, y) {
    if (app.state.aim) {
      const p = renderer.screenToWorld(x, y);
      if (inWorld(p)) strike(app, app.state.aim, p);
    } else if (app.state.tool === 'select') app.set({ selectedId: renderer.pick(x, y) });
  }
  const gesture = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  // ---- Pointers
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events have no active pointer */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { // a second finger turns any stroke or drag into pan and zoom
      queue = []; tail = null;
      mode = 'gesture'; last = gesture();
      renderer.setCursor(null);
      return;
    }
    if (pointers.size > 2 || mode) return;
    start = last = { x: e.clientX, y: e.clientY };
    if (e.pointerType !== 'touch') hover = start;
    if (e.button === 1 || e.button === 2 || space) {
      mode = 'pan';
      spaceUsed = space;
    } else if (e.button === 0) {
      // Touch waits for movement so that a pinch does not leave a dab of paint.
      if (brushing() && e.pointerType !== 'touch') { mode = 'paint'; strokeTo(e.clientX, e.clientY); } else mode = 'pending';
    }
    queueHover();
  });

  canvas.addEventListener('pointermove', (e) => {
    const at = { x: e.clientX, y: e.clientY };
    if (e.pointerType !== 'touch') hover = at;
    if (!pointers.has(e.pointerId)) return queueHover();
    pointers.set(e.pointerId, at);
    if (mode === 'gesture') {
      if (pointers.size < 2) return;
      const g = gesture();
      pan(g.x - last.x, g.y - last.y);
      if (Math.abs(g.d - last.d) > 0.1) renderer.zoomAt(g.x, g.y, g.d / last.d);
      last = g;
      return;
    }
    if (mode === 'pending' && Math.hypot(at.x - start.x, at.y - start.y) > (DRAG_PX[e.pointerType] ?? 4)) {
      if (brushing()) { mode = 'paint'; strokeTo(start.x, start.y); } else mode = 'pan';
    }
    if (mode === 'pan') { pan(at.x - last.x, at.y - last.y); last = at; }
    if (mode === 'paint') {
      strokeTo(at.x, at.y);
      if (e.pointerType === 'touch') showCursor(at.x, at.y);
    }
    queueHover();
  });

  function release(e, cancelled) {
    if (!pointers.delete(e.pointerId)) return;
    if (mode === 'gesture') {
      if (pointers.size === 1) { mode = 'pan'; last = { ...pointers.values().next().value }; }
      else if (!pointers.size) mode = null;
      else last = gesture(); // a different pair of fingers now
      return;
    }
    if (pointers.size) return;
    if (mode === 'pending' && !cancelled) {
      if (brushing()) { strokeTo(e.clientX, e.clientY); } else tap(e.clientX, e.clientY);
    }
    mode = null; tail = null;
    if (e.pointerType === 'touch') { hover = null; renderer.setCursor(null); }
    queueHover();
  }
  canvas.addEventListener('pointerup', (e) => release(e, false));
  canvas.addEventListener('pointercancel', (e) => release(e, true));
  canvas.addEventListener('lostpointercapture', (e) => release(e, true));
  canvas.addEventListener('pointerleave', () => { if (!mode) { hover = null; renderer.setCursor(null); } });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1);
    renderer.zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-300, Math.min(300, px)) * (e.ctrlKey ? 0.01 : 0.0016)));
    queueHover();
  }, { passive: false });
  app.on('state', (s) => { if ('tool' in s || 'aim' in s || 'radius' in s) queueHover(); });

  // ---- Keyboard
  function useAtCenter() {
    const c = center();
    if (app.state.aim) return tap(c.x, c.y);
    if (brushing()) { strokeTo(c.x, c.y); tail = null; return showCursor(c.x, c.y); }
    const hit = renderer.pick(c.x, c.y);
    if (hit !== null) return app.set({ selectedId: hit });
    const p = renderer.screenToWorld(c.x, c.y), all = app.latest?.creatures;
    let best = null, bestD = Infinity;
    if (all) for (let i = 0; i < all.id.length; i++) {
      const d = Math.hypot(all.x[i] - p.x, all.y[i] - p.y);
      if (d < bestD) { bestD = d; best = all.id[i]; }
    }
    app.set({ selectedId: best });
  }
  const typing = (t) => t instanceof Element && (t.closest('textarea, select, [contenteditable=""], [contenteditable=true]')
    || (t.matches('input') && !['range', 'checkbox', 'radio', 'button', 'submit', 'file', 'color'].includes(t.type)));
  // Elements that use Space or Enter themselves.
  const interactive = (t) => t instanceof Element && t.closest('button, a[href], input, summary, [role=button], [role=tab]');

  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (typing(e.target) || document.querySelector('dialog[open]')) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const onMap = e.target === canvas || e.target === document.body;
    const { x, y } = center();
    let used = true;

    if (key === ' ') {
      // Decided on release: a tap plays or pauses, Space held during a drag pans.
      if (interactive(e.target)) return;
      if (!space) { space = true; spaceUsed = false; queueHover(); }
    } else if (key.startsWith('Arrow') && onMap) {
      const d = PAN_STEP * (e.shiftKey ? 4 : 1);
      pan(key === 'ArrowLeft' ? d : key === 'ArrowRight' ? -d : 0, key === 'ArrowUp' ? d : key === 'ArrowDown' ? -d : 0);
      showCursor(x, y);
    } else if (key === '+' || key === '=') renderer.zoomAt(x, y, 1.25);
    else if (key === '-' || key === '_') renderer.zoomAt(x, y, 0.8);
    else if (key === '[' || key === ']') setRadius(app, app.state.radius + (key === ']' ? 1 : -1));
    else if (e.repeat) used = key === '.' && (stepOnce(app), true);
    else if (key === '.') stepOnce(app);
    else if (key >= '1' && key <= '5' && key.length === 1) app.set({ speed: SPEEDS[+key] });
    else if (key === '0') { app.set({ followId: null }); renderer.fit(); }
    else if (TOOL_KEYS[key]) selectTool(app, TOOL_KEYS[key]);
    else if (key === 'Escape') { if (app.state.aim) app.set({ aim: null }); else app.set({ selectedId: null }); }
    else if (key === 'Enter' && e.target === canvas) useAtCenter();
    else if (key === '?') document.querySelector('#topbar .help')?.click();
    else used = false;
    if (used) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    if (e.key !== ' ' || !space) return;
    space = false;
    e.preventDefault();
    if (!spaceUsed) togglePlay(app);
    queueHover();
  });
  window.addEventListener('blur', () => { space = false; queueHover(); });
  updateHover();
}
