// Top bar, tool rail, disasters, toasts and shortcut help.
// Adds two UI-only keys to app.state: `aim` (armed disaster or null) and `followId`.
import { confirmReplace } from './confirm.js';
import { SPEEDS, TICKS_PER_SECOND, TERRAIN_NAMES, SPECIES_NAMES, WORLD_W, WORLD_H } from '../constants.js';

export const COMPACT = '(max-width: 820px), (max-height: 500px)';
export const RADIUS = { min: 1, max: 12 };

const svg = (body, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${body}</svg>`;
export const ICONS = {
  play: svg('<path d="M6 3.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>'),
  pause: svg('<path d="M5 4h3.5v12H5zM11.5 4H15v12h-3.5z" fill="currentColor" stroke="none"/>'),
  step: svg('<path d="M4 4v12l8-6z" fill="currentColor" stroke="none"/><path d="M15 4v12" stroke-width="2.4"/>'),
  select: svg('<path d="M4.5 3l11 6.2-4.9 1.3-2.5 4.6z"/>'),
  terrain: svg('<path d="M2 15.5l5-8 3.2 4.6L12.500 9l5.500 6.500z"/><path d="M5.300 10.300l1.700 1.200 1.600-1.400"/>'),
  food: svg('<path d="M10 17V8.500"/><path d="M10 9C10 5.500 7.500 4 3.500 4 3.500 7.500 6 9 10 9z"/><path d="M10 12.500c0-3 2.300-4.500 6.500-4.500 0 3.300-2.500 4.500-6.500 4.500z"/>'),
  spawn: svg('<circle cx="8" cy="11" r="5"/><path d="M15.500 2.500v6M12.500 5.500h6"/>'),
  disasters: svg('<path d="M11 2L4.500 11.500H10L9 18l6.500-9.500H10z"/>'),
  drought: svg('<circle cx="10" cy="10" r="3.500"/><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.300 4.300l1.500 1.500M14.200 14.200l1.500 1.500M4.300 15.700l1.500-1.500M14.200 5.800l1.500-1.500"/>'),
  plague: svg('<circle cx="10" cy="10" r="4"/><path d="M10 2.500V6M10 14v3.500M2.500 10H6M14 10h3.500M4.700 4.700l2.500 2.500M12.800 12.800l2.500 2.500M4.700 15.300l2.500-2.500M12.800 7.200l2.500-2.500"/>'),
  meteor: svg('<circle cx="7" cy="13" r="4"/><path d="M10.500 9.500L17 3M7.500 7l3.500-3.500M13 12.500l3.500-3.500"/>'),
  details: svg('<path d="M3 5h14M3 10h14M3 15h8"/>'),
  dice: svg('<rect x="3.500" y="3.500" width="13" height="13" rx="2"/><g fill="currentColor" stroke="none"><circle cx="7.200" cy="7.200" r="1.200"/><circle cx="12.800" cy="7.200" r="1.200"/><circle cx="10" cy="10" r="1.200"/><circle cx="7.200" cy="12.800" r="1.200"/><circle cx="12.800" cy="12.800" r="1.200"/></g>'),
  plus: svg('<path d="M10 4v12M4 10h12"/>'),
  minus: svg('<path d="M4 10h12"/>'),
  fit: svg('<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/>'),
  help: svg('<path d="M7 7.500C7 5.500 8.300 4.500 10 4.500s3 1.100 3 2.700c0 2.100-3 2.300-3 4.600"/><circle cx="10" cy="15" r=".7" fill="currentColor"/>'),
  close: svg('<path d="M5 5l10 10M15 5L5 15"/>'),
  species: [
    svg('<circle cx="10" cy="10" r="6" fill="currentColor" stroke="none"/>', 'herbivore'),
    svg('<path d="M10 3l7.500 13.500h-15z" fill="currentColor" stroke="none"/>', 'predator'),
  ],
};

/** World time as m:ss (h:mm:ss) at normal speed. */
export function formatTime(ticks) {
  const s = Math.floor(ticks / TICKS_PER_SECOND), m = Math.floor(s / 60), h = Math.floor(m / 60);
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m % 60)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}
export const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

const resume = new WeakMap(); // app -> speed to return to after a pause
export function togglePlay(app) { app.set({ speed: app.state.speed ? 0 : resume.get(app) ?? 1 }); }
export function stepOnce(app) {
  if (app.state.speed) app.set({ speed: 0 });
  app.send({ type: 'step' });
}
export function selectTool(app, tool) { app.set({ aim: null, tool }); }
export function setRadius(app, r) { app.set({ radius: Math.min(RADIUS.max, Math.max(RADIUS.min, r)) }); }
export function strike(app, kind, at) {
  const where = at && at.x >= 0 && at.y >= 0 && at.x < WORLD_W && at.y < WORLD_H ? { x: at.x, y: at.y } : {};
  app.send({ type: 'disaster', kind, ...where });
  app.set({ aim: null });
}

const TOOLS = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'terrain', label: 'Terrain', key: 'T' },
  { id: 'food', label: 'Food', key: 'F' },
  { id: 'spawn', label: 'Spawn', key: 'S' },
];
const DISASTERS = [
  { id: 'drought', label: 'Drought', tip: 'Plants barely grow back for a while' },
  { id: 'plague', label: 'Plague', tip: 'Aim it at a crowd, or let it break out at random' },
  { id: 'meteor', label: 'Meteor', tip: 'Aim it, or let it fall at random' },
];
const SHORTCUTS = [
  ['Space', 'Play or pause'], ['.', 'Advance one step'], ['1 to 5', 'Speed 1x to 16x'],
  ['V  T  F  S', 'Select, terrain, food, spawn'], ['[  ]', 'Smaller or larger brush'],
  ['Arrow keys', 'Move the map (Shift for further)'], ['+  -  0', 'Zoom in, zoom out, whole island'],
  ['Enter', 'Use the tool at the center of the map'], ['Escape', 'Cancel aiming, or deselect'], ['?', 'Show this help'],
];
const GESTURES = [
  ['Drag', 'Move the map, or paint with a brush'], ['Space, right or middle drag', 'Move the map with any tool'],
  ['Wheel or pinch', 'Zoom'], ['Two fingers', 'Move the map on touch screens'],
];
const list = (rows, tag) => `<dl>${rows.map(([k, v]) => `<div><dt>${k.split('  ').map((x) => `<${tag}>${x}</${tag}>`).join(' ')}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

export function mountControls({ topbar, tools }, app, renderer) {
  const root = document.getElementById('app');
  const stage = document.getElementById('stage');
  const panel = document.getElementById('panel');
  const canvas = document.getElementById('map');
  const compact = matchMedia(COMPACT);
  app.state.aim ??= null;
  app.state.followId ??= null;
  // The renderer lets go of a followed creature when the view jumps elsewhere (the event log does
  // this), so keep the Follow button in step.
  const centerOn = renderer.centerOn;
  renderer.centerOn = (...at) => { app.set({ followId: null }); centerOn(...at); };

  // ---- Top bar
  topbar.innerHTML = `
    <h1>Terrarium</h1>
    <div class="transport" role="group" aria-label="Time">
      <button type="button" class="play primary"></button>
      <button type="button" class="step" aria-label="Advance one step" title="Advance one step (.)">${ICONS.step}</button>
      <div class="segmented speeds" role="group" aria-label="Speed">
        ${SPEEDS.slice(1).map((s, i) => `<button type="button" data-speed="${s}" title="Speed ${s}x (${i + 1})">${s}x</button>`).join('')}
      </div>
    </div>
    <div class="readout clock"><span class="value elapsed">0:00</span><span class="label status">Starting</span></div>
    <div class="population" role="group" aria-label="Population">
      ${['Herbivores', 'Predators'].map((n, i) => `<div class="readout">${ICONS.species[i]}<span class="value">0</span><span class="label">${n}</span></div>`).join('')}
    </div>
    <form class="seed" id="seed-form" autocomplete="off">
      <label for="seed">Seed</label>
      <input id="seed" name="seed" maxlength="40" spellcheck="false" autocapitalize="off">
      <button type="submit" title="Start over with this seed">Create</button>
      <button type="button" class="random" title="Start over with a random seed">${ICONS.dice}<span>Random</span></button>
    </form>
    <button type="button" class="new-world" aria-expanded="false" aria-controls="seed-form">New<span>world</span></button>
    <button type="button" class="icon-only help" aria-label="Shortcuts and help" title="Shortcuts and help (?)">${ICONS.help}</button>`;
  const $ = (s, el = topbar) => el.querySelector(s);
  const play = $('.play'), seed = $('#seed'), form = $('.seed'), newWorld = $('.new-world');
  const elapsed = $('.elapsed'), status = $('.status');
  const counts = [...topbar.querySelectorAll('.population .value')];
  const speeds = [...topbar.querySelectorAll('[data-speed]')];

  play.onclick = () => togglePlay(app);
  $('.step').onclick = () => stepOnce(app);
  speeds.forEach((b) => { b.onclick = () => app.set({ speed: +b.dataset.speed }); });
  const showSeed = (open) => { topbar.toggleAttribute('data-seed-open', open); newWorld.setAttribute('aria-expanded', open); };
  newWorld.onclick = () => { showSeed(!topbar.hasAttribute('data-seed-open')); };
  const create = async (value) => {
    if (!await confirmReplace(app, 'Create new island')) { seed.value = app.state.seed; return; }
    app.newWorld(value);
    showSeed(false);
    app.notify(`New island from seed ${value}.`);
  };
  const randomSeed = () => Math.random().toString(36).slice(2, 8);
  form.onsubmit = (e) => { e.preventDefault(); create(seed.value.trim() || randomSeed()); seed.blur(); };
  $('.random').onclick = () => create(randomSeed());
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    seed.value = app.state.seed; showSeed(false); canvas.focus({ preventScroll: true });
  });

  // ---- Tool rail
  tools.innerHTML = `
    <div class="tool-list" role="group" aria-label="Tools">
      ${TOOLS.map((t) => `<button type="button" data-tool="${t.id}" aria-keyshortcuts="${t.key}">${ICONS[t.id]}<span>${t.label}</span><kbd aria-hidden="true">${t.key}</kbd></button>`).join('')}
      <button type="button" class="compact-only tray-toggle" aria-expanded="false" aria-controls="disasters">${ICONS.disasters}<span>Disasters</span></button>
      <button type="button" class="compact-only sheet-toggle" aria-expanded="false" aria-controls="panel">${ICONS.details}<span>Details</span></button>
    </div>
    <div class="tool-options">
      <p data-pane="select">Click a creature to inspect it. Drag to move the map.</p>
      <div data-pane="terrain" class="swatches" role="group" aria-label="Terrain to paint">
        ${TERRAIN_NAMES.map((n, i) => `<button type="button" data-terrain="${i}"><i class="swatch t${i}"></i><span>${n}</span></button>`).join('')}
      </div>
      <p data-pane="food">Drag over grass or forest to grow food.</p>
      <div data-pane="spawn" class="swatches" role="group" aria-label="Species to add">
        ${SPECIES_NAMES.map((n, i) => `<button type="button" data-species="${i}">${ICONS.species[i]}<span>${n}</span></button>`).join('')}
        <p>Click to add one, or drag for a trail.</p>
      </div>
      <div class="radius" data-pane="radius">
        <label for="radius">Brush radius</label><output for="radius"></output>
        <input id="radius" type="range" min="${RADIUS.min}" max="${RADIUS.max}" step="1" title="Brush radius ([ and ])">
      </div>
    </div>
    <div class="disasters" id="disasters" role="group" aria-labelledby="disasters-title">
      <h2 id="disasters-title">Disasters</h2>
      ${DISASTERS.map((d) => `<button type="button" data-disaster="${d.id}" title="${d.tip}">${ICONS[d.id]}<span>${d.label}</span><small>${d.id === 'drought' ? '' : 'Aim'}</small></button>`).join('')}
    </div>`;
  const toolButtons = [...tools.querySelectorAll('[data-tool]')];
  const terrainButtons = [...tools.querySelectorAll('[data-terrain]')];
  const speciesButtons = [...tools.querySelectorAll('[data-species]')];
  const disasterButtons = [...tools.querySelectorAll('[data-disaster]')];
  const radius = $('#radius', tools), radiusOut = $('output', tools);
  const trayToggle = $('.tray-toggle', tools), sheetToggle = $('.sheet-toggle', tools);
  const droughtNote = $('[data-disaster=drought] small', tools);

  // Compact layouts show one tray (options or disasters) or the details sheet above the dock.
  const setTray = (tray) => {
    tools.dataset.tray = tray;
    trayToggle.setAttribute('aria-expanded', tray === 'disasters');
    if (tray) setSheet(false);
  };
  const setSheet = (open) => {
    root.toggleAttribute('data-sheet', open);
    sheetToggle.setAttribute('aria-expanded', open);
    if (open) setTray('');
  };
  toolButtons.forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.tool;
      const again = app.state.tool === id && !app.state.aim && tools.dataset.tray === 'options';
      selectTool(app, id);
      setTray(id === 'select' || again ? '' : 'options');
    };
  });
  trayToggle.onclick = () => setTray(tools.dataset.tray === 'disasters' ? '' : 'disasters');
  sheetToggle.onclick = () => setSheet(!root.hasAttribute('data-sheet'));
  terrainButtons.forEach((b) => { b.onclick = () => app.set({ terrain: +b.dataset.terrain }); });
  speciesButtons.forEach((b) => { b.onclick = () => app.set({ species: +b.dataset.species }); });
  radius.oninput = () => setRadius(app, +radius.value);

  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'sheet-grip compact-only';
  grip.innerHTML = `<span>Details</span>${ICONS.close}`;
  grip.setAttribute('aria-label', 'Close details');
  grip.onclick = () => { setSheet(false); sheetToggle.focus({ preventScroll: true }); };
  let gripY = null;
  grip.onpointerdown = (e) => { gripY = e.clientY; grip.setPointerCapture(e.pointerId); };
  grip.onpointermove = (e) => { if (gripY !== null && e.clientY - gripY > 40) { gripY = null; setSheet(false); } };
  grip.onpointerup = grip.onpointercancel = () => { gripY = null; };
  panel.prepend(grip);

  // ---- Map overlays: aiming banner, zoom, toasts
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="aim" hidden><p role="status"></p>
      <button type="button" class="aim-random">Random spot</button>
      <button type="button" class="icon-only aim-cancel" aria-label="Cancel" title="Cancel (Escape)">${ICONS.close}</button></div>
    <div class="zoom" role="group" aria-label="Map view">
      <button type="button" class="icon-only" data-zoom="1.5" aria-label="Zoom in" title="Zoom in (+)">${ICONS.plus}</button>
      <button type="button" class="icon-only" data-zoom="0.6667" aria-label="Zoom out" title="Zoom out (-)">${ICONS.minus}</button>
      <button type="button" class="icon-only fit" aria-label="Show whole island" title="Show whole island (0)">${ICONS.fit}</button></div>
    <div class="toasts" role="log" aria-live="polite" aria-label="Notifications"></div>`;
  stage.append(overlay);
  const aim = $('.aim', overlay), aimText = $('p', aim), toasts = $('.toasts', overlay);
  overlay.querySelectorAll('[data-zoom]').forEach((b) => {
    b.onclick = () => {
      const r = canvas.getBoundingClientRect();
      renderer.zoomAt(r.left + r.width / 2, r.top + r.height / 2, +b.dataset.zoom);
    };
  });
  $('.fit', overlay).onclick = () => { app.set({ followId: null }); renderer.fit(); };

  let aimOrigin = null; // where to return focus after keyboard aiming
  const endAim = (run) => (e) => {
    run();
    if (!e.detail) (aimOrigin?.offsetParent ? aimOrigin : canvas).focus({ preventScroll: true });
  };
  $('.aim-random', aim).onclick = endAim(() => strike(app, app.state.aim));
  $('.aim-cancel', aim).onclick = endAim(() => app.set({ aim: null }));
  disasterButtons.forEach((b) => {
    b.onclick = (e) => {
      const kind = b.dataset.disaster;
      if (kind === 'drought') strike(app, kind);
      else {
        app.set({ aim: app.state.aim === kind ? null : kind });
        aimOrigin = b;
        if (!e.detail && app.state.aim) $('.aim-random', aim).focus();
      }
      setTray('');
    };
  });

  const toast = ({ text, kind = 'info' }) => {
    const same = [...toasts.children].find((t) => t.dataset.text === text);
    if (same) same.remove();
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.dataset.text = text;
    const p = document.createElement('p');
    p.textContent = text;
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'icon-only'; close.innerHTML = ICONS.close;
    close.setAttribute('aria-label', 'Dismiss');
    close.onclick = () => el.remove();
    el.append(p, close);
    if (kind === 'error') el.setAttribute('role', 'alert');
    toasts.append(el);
    while (toasts.children.length > 3) toasts.firstChild.remove();
    let timer;
    const arm = () => { timer = setTimeout(() => el.remove(), kind === 'error' ? 10000 : 4000); };
    el.onpointerenter = () => clearTimeout(timer);
    el.onpointerleave = arm;
    arm();
  };
  app.on('notify', toast);

  // ---- Help
  const dialog = document.createElement('dialog');
  dialog.className = 'help-dialog';
  dialog.setAttribute('aria-labelledby', 'help-title');
  dialog.innerHTML = `<header><h2 id="help-title">Shortcuts and help</h2>
    <button type="button" class="icon-only" aria-label="Close help">${ICONS.close}</button></header>
    <h3>Keyboard</h3>${list(SHORTCUTS, 'kbd')}<h3>Mouse and touch</h3>${list(GESTURES, 'span')}`;
  document.body.append(dialog);
  $('button', dialog).onclick = () => dialog.close();
  dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };
  $('.help').onclick = () => dialog.showModal();

  // After a mouse click on a control, hand focus to the map so Space means play/pause again.
  // Keyboard clicks (detail 0) keep their focus.
  for (const area of [topbar, tools, overlay]) {
    area.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b && e.detail && !b.matches('.help, .new-world') && !compact.matches) canvas.focus({ preventScroll: true });
    });
  }

  // ---- State to DOM
  const press = (b, on) => { const v = String(!!on); if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); };
  let speedChanged = 0, tps = null;
  function render(changed = app.state) {
    const s = app.state;
    if ('speed' in changed) {
      if (s.speed) resume.set(app, s.speed);
      speedChanged = performance.now(); tps = null;
      const label = s.speed ? 'Pause' : 'Play';
      play.innerHTML = s.speed ? ICONS.pause : ICONS.play;
      play.setAttribute('aria-label', label);
      play.title = `${label} (Space)`;
      speeds.forEach((b) => {
        press(b, +b.dataset.speed === s.speed);
        b.toggleAttribute('data-resume', !s.speed && +b.dataset.speed === resume.get(app));
      });
      renderStatus();
    }
    if ('seed' in changed) seed.value = s.seed;
    if ('tool' in changed || 'aim' in changed) {
      toolButtons.forEach((b) => press(b, !s.aim && b.dataset.tool === s.tool));
      tools.dataset.tool = s.tool;
      disasterButtons.forEach((b) => { if (b.dataset.disaster !== 'drought') press(b, b.dataset.disaster === s.aim); });
      aim.hidden = !s.aim;
      if (s.aim) aimText.textContent = `${matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} the map to aim the ${s.aim}`;
    }
    if ('terrain' in changed) terrainButtons.forEach((b) => press(b, +b.dataset.terrain === s.terrain));
    if ('species' in changed) speciesButtons.forEach((b) => press(b, +b.dataset.species === s.species));
    if ('radius' in changed) { radius.value = s.radius; setText(radiusOut, `${s.radius} ${s.radius === 1 ? 'tile' : 'tiles'}`); }
    if ('followId' in changed) renderer.follow(s.followId);
    if (changed.selectedId != null && compact.matches) { setSheet(true); panel.scrollTop = 0; }
  }
  function renderStatus() {
    const { speed } = app.state;
    let text = speed ? 'Running' : 'Paused', slow = false;
    if (speed && tps !== null && performance.now() - speedChanged > 1500) {
      const reached = tps / TICKS_PER_SECOND;
      slow = reached < speed * 0.8;
      if (slow) text = `Slowed to ${reached < 3 ? reached.toFixed(1) : Math.round(reached)}x`;
    }
    setText(status, text);
    status.classList.toggle('slow', slow);
    const tip = slow ? `This device cannot keep up with ${speed}x` : '';
    if (status.title !== tip) status.title = tip;
  }
  app.on('state', render);
  app.on('ready', () => { seed.value = app.state.seed; app.set({ aim: null, followId: null }); tps = null; speedChanged = performance.now(); });
  app.on('snapshot', (s) => {
    setText(elapsed, formatTime(s.tick));
    setText(counts[0], s.stats.herbivore.count.toLocaleString());
    setText(counts[1], s.stats.predator.count.toLocaleString());
    if (app.state.speed && performance.now() - speedChanged > 700) tps = tps === null ? s.tps : tps * 0.9 + s.tps * 0.1;
    setText(droughtNote, s.drought > 0 ? `${Math.max(1, Math.round(s.drought * 100))}%` : '');
    renderStatus();
  });
  setTray('');
  render();
}
