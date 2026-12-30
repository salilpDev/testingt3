// Runs the simulation off the main thread and speaks the protocol in docs/CONTRACT.md.
import { TICKS_PER_SECOND } from './constants.js';
import { createWorld, loadWorld } from './sim/world.js';

const SLICE = 14;          // ms of simulation before yielding to messages
const SNAPSHOT_GAP = 50;   // ms, so at most 20 snapshots a second
const MAX_DEBT = 0.25;     // seconds of ticks to owe before giving up on them
const TPS_WINDOW = 500;    // ms between tick-rate measurements

let world = null, speed = 1, inspected = null;
let debt = 0, lastTime = 0, timer = 0;
let dirty = false, nextSnapshot = 0;
let tps = 0, tpsTime = 0, tpsTicks = 0;

const fail = (e, during = null) => postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e), during });

function sendSnapshot(full = false) {
  const now = performance.now(), s = world.snapshot({ full });
  s.tps = tps;
  const buffers = Object.values(s.creatures).map((a) => a.buffer);
  buffers.push(s.food.buffer);
  if (s.terrain) buffers.push(s.terrain.buffer);
  postMessage(s, buffers);
  dirty = false;
  nextSnapshot = Math.max(nextSnapshot + SNAPSHOT_GAP, now + SNAPSHOT_GAP / 2);
  if (inspected !== null) sendInspect();
}

const sendInspect = () => postMessage({ type: 'inspect', id: inspected, creature: inspected === null ? null : world?.inspect(inspected) ?? null });

function resetClock() {
  debt = 0; tpsTicks = 0;
  lastTime = tpsTime = performance.now();
  tps = 0;
}

function loop() {
  timer = 0;
  if (!world) return;
  const start = performance.now(), rate = speed * TICKS_PER_SECOND;
  try {
    if (rate > 0) {
      debt = Math.min(debt + (start - lastTime) / 1000 * rate, Math.max(1, rate * MAX_DEBT));
      while (debt >= 1) {
        world.step();
        debt--; tpsTicks++; dirty = true;
        if (performance.now() - start > SLICE) break;
      }
    }
    lastTime = start;
    const now = performance.now(), span = now - tpsTime;
    if (rate > 0 && span >= TPS_WINDOW) { tps = tpsTicks * 1000 / span; tpsTicks = 0; tpsTime = now; }
    if (dirty && now >= nextSnapshot - 5) sendSnapshot();
  } catch (e) {
    speed = 0;
    fail(new Error(`The simulation stopped: ${e.message}`));
  }
  schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = 0;
  const now = performance.now(), rate = speed * TICKS_PER_SECOND;
  let wait = Infinity;
  if (rate > 0) wait = (1 - debt) / rate * 1000 - (now - lastTime);
  if (dirty) wait = Math.min(wait, nextSnapshot - now);
  if (wait < Infinity) timer = setTimeout(loop, Math.max(0, wait));
}

function begin(next) {
  world = next;
  inspected = null;
  resetClock();
  postMessage({ type: 'ready', seed: world.seed, tick: world.tick });
  sendSnapshot(true);
}

const handlers = {
  init: (m) => begin(createWorld({ seed: String(m.seed ?? '').slice(0, 200) })),
  load: (m) => begin(loadWorld(m.save)), // on bad data the current world carries on
  speed(m) {
    if (!Number.isFinite(m.speed) || m.speed < 0) throw new Error('Speed must be zero or more.');
    speed = Math.min(m.speed, 64);
    resetClock();
    if (speed === 0) dirty = true; // so the interface learns that tps is now 0
  },
  step(m) {
    const n = Math.min(1000, Math.max(1, Math.floor(m.n ?? 1) || 1));
    for (let i = 0; i < n; i++) world.step();
    dirty = true;
  },
  inspect(m) {
    inspected = Number.isInteger(m.id) ? m.id : null;
    sendInspect();
  },
  // Snapshots at once, or as soon as the 20 per second limit allows during a brush stroke.
  tool(m) { world.applyTool(m); dirty = true; },
  disaster(m) { world.disaster(m); dirty = true; },
  save: (m) => postMessage({ type: 'save', requestId: m.requestId, save: world.serialize() }),
};
const NEEDS_WORLD = ['step', 'tool', 'disaster', 'save'];

onmessage = ({ data }) => {
  try {
    if (!data || !Object.hasOwn(handlers, data.type)) throw new Error('Unknown message.');
    if (!world && NEEDS_WORLD.includes(data.type)) throw new Error('There is no island yet.');
    handlers[data.type](data);
    if (world && dirty && performance.now() >= nextSnapshot) sendSnapshot();
  } catch (e) { fail(e, data?.type); }
  if (world) schedule();
};
