// The real worker, spoken to only through the protocol in docs/CONTRACT.md.
import { test, ok, equal, same, between, wait, until } from './harness.js';
import { WORLD_W as W, WORLD_H as H, TICKS_PER_SECOND } from '../src/constants.js';
import { createWorld } from '../src/sim/world.js';

async function using(fn) {
  const worker = new Worker(new URL('../src/worker.js', import.meta.url), { type: 'module' });
  const log = [];
  worker.onmessage = ({ data }) => log.push({ ...data, at: performance.now() });
  worker.onerror = (e) => log.push({ type: 'crash', message: e.message });
  const client = {
    log, send: (m) => worker.postMessage(m),
    /** The next message of a type after `from`, by position in the log. */
    next: (type, from = log.length, match = () => true) => until(() => log.slice(from).find((m) => m.type === type && match(m)), `a "${type}" message`),
    async ask(message, type, match) { const from = log.length; worker.postMessage(message); return client.next(type, from, match); },
    snapshots: (from = 0) => log.slice(from).filter((m) => m.type === 'snapshot'),
  };
  try {
    await fn(client);
    const crash = log.find((m) => m.type === 'crash');
    ok(!crash, `the worker crashed: ${crash?.message}`);
  } finally { worker.terminate(); }
}
const paused = async (c, seed) => { c.send({ type: 'speed', speed: 0 }); c.send({ type: 'init', seed }); await c.next('snapshot', 0); await wait(80); };

test('Worker', 'ready comes first, then a complete snapshot', () => using(async (c) => {
  c.send({ type: 'speed', speed: 0 });
  c.send({ type: 'init', seed: 'hello' });
  const s = await c.next('snapshot', 0);
  equal(c.log[0].type, 'ready', 'first message'); equal(c.log[0].seed, 'hello', 'seed'); equal(c.log[0].tick, 0, 'tick');
  equal(s.tick, 0, 'snapshot tick');
  equal(s.terrain.length, W * H, 'terrain'); equal(s.food.length, W * H, 'food');
  ok(s.food instanceof Uint8Array && s.creatures.id instanceof Uint32Array && s.creatures.x instanceof Float32Array, 'array types');
  for (const [k, a] of Object.entries(s.creatures)) equal(a.length, s.count, k);
  same(s.creatures.id, createWorld({ seed: 'hello' }).snapshot().creatures.id, 'the same world as without a worker');
  await wait(250);
  equal(c.snapshots().at(-1).tick, 0, 'tick while paused');
}));
test('Worker', 'speed changes the pace, pause stops it, and snapshots stay under 20 a second', () => using(async (c) => {
  c.send({ type: 'init', seed: 'pace' });
  await c.next('snapshot', 0);
  for (const speed of [1, 4, 16]) {
    c.send({ type: 'speed', speed });
    await wait(700); // past the first rate measurement
    const from = c.log.length;
    await wait(1200);
    const list = c.snapshots(from), a = list[0], b = list.at(-1), seconds = (b.at - a.at) / 1000;
    // A busy computer may fall behind at 16x, which the app allows and reports.
    const least = speed === 16 ? 0.4 : 0.7;
    between((b.tick - a.tick) / seconds / TICKS_PER_SECOND, speed * least, speed * 1.3, `pace at ${speed}x`);
    between(b.tps, speed * 20 * (least - 0.1), speed * 20 * 1.4, `reported rate at ${speed}x`);
    between((list.length - 1) / seconds, 5, 23, `snapshots a second at ${speed}x`);
    ok(list.every((s) => s.terrain === null), 'terrain sent again without a change');
  }
  c.send({ type: 'speed', speed: 0 });
  await wait(200);
  const { tick, tps } = c.snapshots().at(-1);
  equal(tps, 0, 'rate when paused');
  await wait(300);
  equal(c.snapshots().at(-1).tick, tick, 'tick when paused');
}));
test('Worker', 'stepping, tools and disasters work while paused', () => using(async (c) => {
  await paused(c, 'still');
  equal((await c.ask({ type: 'step' }, 'snapshot')).tick, 1, 'one step');
  equal((await c.ask({ type: 'step', n: 25 }, 'snapshot')).tick, 26, '25 steps');
  const painted = await c.ask({ type: 'tool', tool: 'terrain', x: 96.5, y: 64.5, radius: 3, terrain: 2 }, 'snapshot', (s) => s.terrain);
  equal(painted.terrain[64 * W + 96], 2, 'painted tile'); equal(painted.tick, 26, 'tick');
  const fed = await c.ask({ type: 'tool', tool: 'food', x: 96.5, y: 64.5, radius: 2 }, 'snapshot');
  equal(fed.food[64 * W + 96], 255, 'food');
  const spawned = await c.ask({ type: 'tool', tool: 'spawn', x: 96.5, y: 64.5, species: 1 }, 'snapshot');
  equal(spawned.count, fed.count + 1, 'creatures after a spawn');
  const hit = await c.ask({ type: 'disaster', kind: 'meteor', x: 96, y: 64 }, 'snapshot');
  ok(hit.events.some((e) => e.disaster === 'meteor') && hit.count < spawned.count, 'the meteor did nothing');
  equal(hit.tick, 26, 'tick');
}));
test('Worker', 'speed is kept by init and load, and save answers with its request id', () => using(async (c) => {
  await paused(c, 'first');
  await c.ask({ type: 'step', n: 50 }, 'snapshot');
  const { save } = await c.ask({ type: 'save', requestId: 'r-7' }, 'save', (m) => m.requestId === 'r-7');
  equal(save.tick, 50, 'saved tick'); equal(save.seed, 'first', 'saved seed'); equal(save.version, 1, 'version');
  equal((await c.ask({ type: 'init', seed: 'second' }, 'ready')).seed, 'second', 'new seed');
  await wait(150);
  equal(c.snapshots().at(-1).tick, 0, 'still paused after init');
  const from = c.log.length;
  c.send({ type: 'load', save: JSON.parse(JSON.stringify(save)) });
  const s = await c.next('snapshot', from);
  const after = c.log.slice(from), ready = after.findIndex((m) => m.type === 'ready');
  ok(ready >= 0 && ready < after.findIndex((m) => m.type === 'snapshot'), 'ready did not come before the snapshot');
  equal(after[ready].tick, 50, 'ready tick'); equal(s.tick, 50, 'tick'); ok(s.terrain, 'no terrain after a load');
  const again = await c.ask({ type: 'save', requestId: 2 }, 'save');
  same(again.save, save, 'saved again');
}));
test('Worker', 'inspect answers now and with every later snapshot, also after death', () => using(async (c) => {
  await paused(c, 'eyes');
  const id = c.snapshots()[0].creatures.id[4];
  const first = await c.ask({ type: 'inspect', id }, 'inspect');
  equal(first.id, id, 'id'); equal(first.creature.id, id, 'creature');
  const next = await c.ask({ type: 'step' }, 'inspect');
  equal(next.creature.age, first.creature.age + 1, 'age');
  await c.ask({ type: 'disaster', kind: 'meteor', x: next.creature.x, y: next.creature.y }, 'inspect', (m) => m.creature?.alive === false && m.creature.causeOfDeath === 'disaster');
  equal((await c.ask({ type: 'inspect', id: null }, 'inspect')).creature, null, 'nothing selected');
  const from = c.log.length;
  await c.ask({ type: 'step' }, 'snapshot'); await wait(60);
  ok(!c.log.slice(from).some((m) => m.type === 'inspect'), 'inspect sent with nothing selected');
}));
test('Worker', 'bad messages give errors and the island carries on', () => using(async (c) => {
  const early = await c.ask({ type: 'step' }, 'error');
  ok(/no island/i.test(early.message), 'step before init'); equal(early.during, 'step', 'failed message type');
  await paused(c, 'tough');
  await c.ask({ type: 'step', n: 10 }, 'snapshot');
  for (const bad of [null, {}, { type: 'dance' }, { type: 'constructor' }, { type: 'speed', speed: 'fast' }, { type: 'speed', speed: -1 }, { type: 'tool', tool: 'food' },
    { type: 'disaster', kind: 'x' }, { type: 'load' }, { type: 'load', save: { version: 1 } }]) {
    const e = await c.ask(bad, 'error');
    ok(typeof e.message === 'string' && e.message.length > 5, `message for ${JSON.stringify(bad)}`);
    equal(e.during ?? undefined, bad?.type, 'failed message type');
  }
  equal((await c.ask({ type: 'step' }, 'snapshot')).tick, 11, 'the island after the errors');
}));
