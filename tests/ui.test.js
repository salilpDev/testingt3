// The real page, end to end, in an iframe. Only its own saves are touched, and they are deleted again.
import { test, ok, equal, same, between, wait, until } from './harness.js';
import { WORLD_W as W, TERRAIN as T } from '../src/constants.js';
import { makeEnvelope } from '../src/storage.js';
import { generateTerrain } from '../src/sim/terrain.js';

const NAME = 'Automated test island';
let win, doc, app, renderer, canvas;
const $ = (s) => { const el = doc.querySelector(s); if (!el) throw new Error(`"${s}" is not on the page`); return el; };
const byText = (scope, text) => [...$(scope).querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const visible = (el) => el.getClientRects().length > 0;

function key(k, target = canvas, extra = {}) {
  for (const type of ['keydown', 'keyup']) target.dispatchEvent(new win.KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...extra }));
}
function pointer(type, at, extra = {}) {
  canvas.dispatchEvent(new win.PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true,
    clientX: at.x, clientY: at.y, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra }));
}
const click = (at) => { pointer('pointerdown', at); pointer('pointerup', at); };
// World to screen, worked out from the renderer's own screenToWorld.
function screen(x, y) {
  const a = renderer.screenToWorld(0, 0), b = renderer.screenToWorld(100, 100);
  return { x: (x - a.x) / (b.x - a.x) * 100, y: (y - a.y) / (b.y - a.y) * 100 };
}
const pixelsPerTile = () => 100 / (renderer.screenToWorld(100, 0).x - renderer.screenToWorld(0, 0).x);
const next = (type, send, match = () => true) => new Promise((resolve, reject) => {
  const off = app.on(type, (m) => { if (match(m)) { clearTimeout(timer); off(); resolve(m); } });
  const timer = setTimeout(() => { off(); reject(new Error(`No "${type}" from the simulation`)); }, 6000);
  send?.();
});
let saves = 0;
const state = async () => { const requestId = `test-${++saves}`; return (await next('save', () => app.send({ type: 'save', requestId }), (m) => m.requestId === requestId)).save; };
const pause = async () => { app.set({ speed: 0 }); await wait(150); };
const toast = (text) => until(() => [...doc.querySelectorAll('.toast p')].some((p) => p.textContent.includes(text)), `the notice "${text}"`);
const clearToasts = () => doc.querySelectorAll('.toast button').forEach((b) => b.click());
/** A new island through the app itself, paused, whole island in view. */
async function fresh(seed) {
  app.set({ speed: 0, tool: 'select', aim: null, radius: 3 });
  await next('ready', () => app.newWorld(seed));
  await until(() => app.latest?.tick === 0 && app.latest.terrain, 'the new island');
  renderer.fit();
  await wait(60);
}
const age = (n) => { const to = app.latest.tick + n; return next('snapshot', () => app.send({ type: 'step', n }), (s) => s.tick === to); };

test('Page', 'opens the island named in the address and draws it', async () => {
  const frame = document.createElement('iframe');
  frame.src = '../index.html?seed=page-test';
  document.getElementById('frame').replaceChildren(frame);
  await until(() => frame.contentWindow.terrarium?.app.latest, 'the page to start', 15000);
  win = frame.contentWindow; doc = win.document; ({ app, renderer } = win.terrarium); canvas = $('#map');
  win.pageErrors = [];
  win.addEventListener('error', (e) => win.pageErrors.push(e.message));
  win.addEventListener('unhandledrejection', (e) => win.pageErrors.push(String(e.reason)));
  equal(app.state.seed, 'page-test', 'seed'); equal($('#seed').value, 'page-test', 'seed box');
  await until(() => app.latest.tick > 5, 'time to pass');
  equal($('.play').getAttribute('aria-label'), 'Pause', 'play button');
  await wait(200);
  const { width, height } = canvas, pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data, colors = new Set();
  for (let i = 0; i < pixels.length; i += 4 * 997) colors.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
  ok(colors.size > 20, `the map looks blank: ${colors.size} colors`);
});
test('Page', 'counts and time follow the simulation', async () => {
  await pause();
  const s = app.latest, shown = [...doc.querySelectorAll('.population .value')].map((e) => Number(e.textContent.replace(/\D/g, '')));
  same(shown, [s.stats.herbivore.count, s.stats.predator.count], 'population');
  await age(1000);
  await wait(30);
  equal($('.elapsed').textContent, `0:${String(Math.floor(app.latest.tick / 20)).padStart(2, '0')}`, 'clock');
});
test('Page', 'clicking a creature selects it, and Escape lets go', async () => {
  await fresh('select');
  const { creatures: c } = app.latest;
  renderer.centerOn(c.x[0], c.y[0]);
  for (let i = 0; i < 6; i++) key('+');
  await wait(400);
  const at = screen(c.x[0], c.y[0]);
  const id = renderer.pick(at.x, at.y);
  ok(id !== null, 'nothing to pick where a creature stands');
  click(at);
  equal(app.state.selectedId, id, 'selected');
  await until(() => $('#inspector h2:not(.empty h2)').textContent.endsWith(` ${id}`), 'the inspector to show it');
  ok(visible($('.creature')) && $('.vitals .energy').textContent.endsWith('%'), 'details are missing');
  $('.follow').click();
  equal(app.state.followId, id, 'followed');
  key('Escape');
  equal(app.state.selectedId, null, 'selected after Escape'); equal(app.state.followId, null, 'followed after Escape');
  ok(!visible($('.creature')), 'the inspector still shows it');
});
test('Page', 'a creature that dies while selected is reported as dead', async () => {
  await fresh('watch-death');
  $('[data-find="0"]').click();
  const id = app.state.selectedId;
  ok(id !== null, 'nothing selected');
  await until(() => pixelsPerTile() >= 13.9, 'the map to zoom in on it');
  const c = app.latest.creatures, i = c.id.indexOf(id);
  app.send({ type: 'disaster', kind: 'meteor', x: c.x[i], y: c.y[i] });
  await until(() => /Cause of death: disaster/.test($('.death').textContent), 'the cause of death');
  ok($('.follow').disabled, 'a dead creature can be followed');
});
test('Page', 'painting terrain with the mouse changes the land under the stroke', async () => {
  await fresh('paint');
  $('[data-tool="terrain"]').click();
  $(`[data-terrain="${T.ROCK}"]`).click();
  key(']');
  equal(app.state.radius, 4, 'brush radius');
  const terrain = next('snapshot', null, (s) => s.terrain && s.terrain[64 * W + 110] === T.ROCK && s.terrain[64 * W + 80] === T.ROCK);
  pointer('pointerdown', screen(80.5, 64.5));
  for (let x = 85; x <= 110; x += 5) pointer('pointermove', screen(x + 0.5, 64.5));
  pointer('pointerup', screen(110.5, 64.5));
  const s = await terrain;
  for (let x = 80; x <= 110; x++) equal(s.terrain[64 * W + x], T.ROCK, `tile ${x}`);
  equal(app.latest.tick, 0, 'tick');
});
test('Page', 'a long stroke keeps the settings it was drawn with', async () => {
  await fresh('long-stroke');
  app.set({ tool: 'terrain', terrain: T.ROCK, radius: 1 });
  pointer('pointerdown', screen(40.5, 64.5)); pointer('pointermove', screen(150.5, 64.5)); pointer('pointerup', screen(150.5, 64.5));
  app.set({ terrain: T.SAND, radius: 5, tool: 'food' }); // while most of the stroke is still waiting to be sent
  await wait(600);
  const { terrain } = (await next('snapshot', () => app.send({ type: 'tool', tool: 'terrain', x: 1, y: 1, radius: 1, terrain: T.SAND }), (s) => s.terrain));
  for (let x = 41; x <= 149; x++) equal(terrain[64 * W + x], T.ROCK, `tile ${x}`);
});
test('Page', 'a stroke does not carry over to a new island', async () => {
  await fresh('old-island');
  app.set({ tool: 'terrain', terrain: T.ROCK, radius: 1 });
  pointer('pointerdown', screen(40.5, 64.5)); pointer('pointermove', screen(150.5, 64.5));
  app.newWorld('new-island');
  pointer('pointermove', screen(60.5, 90.5)); pointer('pointerup', screen(60.5, 90.5));
  await wait(500);
  const { terrain } = (await next('snapshot', () => app.send({ type: 'tool', tool: 'terrain', x: 0, y: 0, radius: 0.5, terrain: T.SAND }), (s) => s.terrain));
  const expected = generateTerrain('new-island');
  expected[0] = T.SAND;
  same(terrain, expected, 'the new land');
});
test('Page', 'food and spawn tools work with a click', async () => {
  await fresh('spawn');
  app.send({ type: 'tool', tool: 'terrain', x: 96, y: 64, radius: 8, terrain: T.GRASS });
  await wait(120);
  key('f');
  await next('snapshot', () => click(screen(96.5, 64.5)), (s) => s.food[64 * W + 96] === 255);
  const { herbivore, predator } = app.latest.stats;
  key('s');
  $('[data-species="1"]').click();
  await next('snapshot', () => click(screen(96.5, 64.5)), (s) => s.stats.predator.count === predator.count + 1);
  $('[data-species="0"]').click();
  await next('snapshot', () => click(screen(96.5, 64.5)), (s) => s.stats.herbivore.count === herbivore.count + 1);
});
test('Page', 'disasters can be aimed, cancelled and logged', async () => {
  await fresh('aim');
  $('[data-disaster="meteor"]').click();
  equal(app.state.aim, 'meteor', 'aim');
  ok(visible($('.aim')), 'no aiming banner');
  key('Escape');
  equal(app.state.aim, null, 'aim after Escape');
  $('[data-disaster="meteor"]').click();
  const s = await next('snapshot', () => click(screen(90, 60)), (m) => m.events.some((e) => e.disaster === 'meteor'));
  const e = s.events.find((v) => v.disaster === 'meteor');
  between(Math.hypot(e.x - 90, e.y - 60), 0, 0.5, 'distance from the click');
  $('[data-disaster="drought"]').click();
  await until(() => /drought/i.test($('.log-list').textContent) && /meteor/i.test($('.log-list').textContent), 'both in the event log');
});
test('Page', 'speed buttons and shortcuts agree with the simulation', async () => {
  await fresh('speeds');
  for (const [k, speed] of [['1', 1], ['2', 2], ['3', 4], ['4', 8], ['5', 16]]) {
    key(k);
    equal(app.state.speed, speed, `key ${k}`);
    equal($(`[data-speed="${speed}"]`).getAttribute('aria-pressed'), 'true', `button ${speed}x`);
  }
  key(' ');
  equal(app.state.speed, 0, 'Space pauses');
  await wait(200);
  const { tick } = app.latest;
  key('.');
  await until(() => app.latest.tick === tick + 1, 'one step');
  await wait(150);
  equal(app.latest.tick, tick + 1, 'tick after one step');
  key(' ');
  equal(app.state.speed, 16, 'Space returns to the last speed');
  await until(() => app.latest.tick > tick + 40, 'time to run');
  $('[data-speed="2"]').click();
  equal(app.state.speed, 2, 'speed button');
  $('.play').click();
  equal(app.state.speed, 0, 'pause button');
  for (const [k, tool] of [['t', 'terrain'], ['f', 'food'], ['s', 'spawn'], ['v', 'select']]) { key(k); equal(app.state.tool, tool, `key ${k}`); }
  key('t', canvas, { ctrlKey: true });
  equal(app.state.tool, 'select', 'Ctrl+T is left to the browser');
});
test('Page', 'the map moves and zooms, and 0 shows the whole island', async () => {
  await fresh('move');
  const view = () => { const a = renderer.screenToWorld(0, 0), b = renderer.screenToWorld(100, 0); return { x: a.x, zoom: 100 / (b.x - a.x) }; };
  const start = view();
  for (let i = 0; i < 3; i++) key('+');
  await until(() => view().zoom > start.zoom * 1.5, 'zooming in');
  await wait(300);
  const zoomed = view();
  key('ArrowRight');
  await until(() => view().x > zoomed.x + 0.5, 'the map to move');
  key('0');
  await until(() => Math.abs(view().zoom - start.zoom) < 0.01 && Math.abs(view().x - start.x) < 0.1, 'the whole island');
});
test('Page', 'typing in a text box does not trigger shortcuts', async () => {
  await fresh('typing');
  for (const box of [$('#seed'), $('.files-form input')]) {
    box.focus();
    const before = JSON.stringify(app.state);
    for (const k of ['5', 't', 's', ' ', '.', '[', '0']) key(k, box);
    equal(JSON.stringify(app.state), before, 'state');
  }
  await wait(100);
  equal(app.latest.tick, 0, 'tick');
  canvas.focus();
  key('t');
  equal(app.state.tool, 'terrain', 'the same key on the map');
  $('.help').click();
  key('f', $('dialog[open]'));
  equal(app.state.tool, 'terrain', 'a shortcut while help is open');
  $('dialog[open]').close();
});
test('Page', 'replacing an island asks first, but only when it is worth keeping', async () => {
  await fresh('young');
  const create = (seed) => { $('#seed').value = seed; $('#seed-form').requestSubmit(); };
  await next('ready', () => create('second'), (m) => m.seed === 'second');
  await until(() => app.latest.tick === 0, 'the new island');
  ok(!doc.querySelector('.confirm-dialog[open]'), 'asked about a new island');
  await age(700);
  app.set({ speed: 4 });
  create('third');
  const dialog = await until(() => doc.querySelector('.confirm-dialog[open]'), 'the question');
  equal(app.state.speed, 0, 'speed while asking');
  byText('.confirm-dialog', 'Keep this island').click();
  await wait(150);
  equal(app.state.speed, 4, 'speed after answering');
  await pause();
  equal(app.state.seed, 'second', 'seed after keeping'); equal($('#seed').value, 'second', 'seed box after keeping'); ok(app.latest.tick >= 700, 'the island was replaced');
  create('third');
  await until(() => dialog.open, 'the question again');
  dialog.dispatchEvent(new win.Event('cancel')); dialog.close(); // what Escape does
  await wait(150);
  equal(app.state.seed, 'second', 'seed after Escape');
  create('third');
  await until(() => dialog.open, 'the question a third time');
  await next('ready', () => byText('.confirm-dialog', 'Create new island').click(), (m) => m.seed === 'third');
  equal(app.state.seed, 'third', 'seed after agreeing');
  equal(doc.activeElement, canvas, 'focus after agreeing');
  await until(() => app.latest.tick === 0, 'the third island');
  app.send({ type: 'disaster', kind: 'drought' });
  create('fourth');
  await until(() => dialog.open, 'the question about an edited island');
  byText('.confirm-dialog', 'Keep this island').click();
});

const entries = () => [...doc.querySelectorAll('.files-list li')].filter((li) => li.querySelector('strong').textContent === NAME);
async function removeSaves() {
  for (let li; (li = entries()[0]);) {
    const n = entries().length;
    li.querySelector('.files-actions button:last-child').click();
    li.querySelector('.files-danger').click();
    await until(() => entries().length < n, 'the save to be deleted');
    await until(() => !$('#files').hasAttribute('aria-busy'), 'deleting to finish');
  }
}
test('Page', 'save and load bring back exactly the same island', async () => {
  await fresh('round-trip');
  await until(() => !$('#files').hasAttribute('aria-busy'), 'saves to be ready');
  await removeSaves();
  await age(900);
  await wait(100);
  const before = await state();
  $('.files-form input').value = NAME;
  $('.files-form').requestSubmit();
  await until(() => entries().length === 1, 'the save in the list');
  try {
    await toast(`Saved ${NAME}`);
    $('#seed').value = 'after-saving';
    await next('ready', () => $('#seed-form').requestSubmit(), (m) => m.seed === 'after-saving'); // nothing unsaved, so no question
    await fresh('elsewhere');
    const loaded = next('ready', null, (m) => m.seed === 'round-trip');
    entries()[0].querySelector('.files-actions button').click();
    equal((await loaded).tick, 900, 'tick');
    await toast(`Loaded ${NAME}`);
    same(await state(), before, 'the loaded island');
    equal(app.state.seed, 'round-trip', 'seed'); equal(app.state.speed, 0, 'speed');
  } finally { await removeSaves(); }
  equal(entries().length, 0, 'saves left behind');
});
test('Page', 'files are imported, and bad ones are refused without harm', async () => {
  await fresh('import');
  clearToasts();
  const pick = (text) => {
    const box = $('#files input[type=file]'), data = new win.DataTransfer();
    data.items.add(new win.File([text], 'island.json', { type: 'application/json' }));
    box.files = data.files;
    box.dispatchEvent(new win.Event('change'));
  };
  const before = await state(), total = doc.querySelectorAll('.files-list li').length;
  pick('{ broken');
  await toast('not valid JSON');
  await until(() => !$('#files').hasAttribute('aria-busy'), 'the import to end');
  equal(doc.querySelectorAll('.files-list li').length, total, 'saves after a bad file');
  // The outside of this one is fine, so only the simulation's own check can refuse it.
  clearToasts();
  const inside = JSON.parse(JSON.stringify(before));
  inside.creatures.x = 'damaged';
  pick(JSON.stringify(makeEnvelope({ name: NAME, save: inside })));
  await toast('damaged');
  await until(() => !$('#files').hasAttribute('aria-busy'), 'the import to end');
  equal(doc.querySelectorAll('.files-list li').length, total, 'saves after a damaged file');
  same(await state(), before, 'the running island');
  pick(JSON.stringify(makeEnvelope({ name: NAME, save: before })));
  try {
    await until(() => entries().length === 1, 'the imported file');
    await until(() => !$('#files').hasAttribute('aria-busy'), 'the import to end');
    await fresh('import-elsewhere');
    const loaded = next('ready', null, (m) => m.seed === 'import');
    entries()[0].querySelector('.files-actions button').click();
    await loaded;
    same(await state(), before, 'the imported island');
  } finally { await until(() => !$('#files').hasAttribute('aria-busy'), 'loading to end'); await removeSaves(); }
});
test('Page', 'nothing went wrong in the background', () => { same(win.pageErrors, [], 'page errors'); });
