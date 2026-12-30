// Fake simulation worker speaking the real protocol (?mock=1). For UI development only.
import { WORLD_W as W, WORLD_H as H, TERRAIN as T, TICKS_PER_SECOND } from './constants.js';

export function createMockWorker() {
  const w = { onmessage: null, onerror: null };
  let tick = 0, speed = 1, selected = null, seed = 'mock', nextId = 1, version = 0;
  let terrain, food, list = [], events = [];
  const emit = (data) => setTimeout(() => w.onmessage?.({ data }), 0);
  const add = (species, x, y) => list.push({
    id: nextId++, species, x, y, a: Math.random() * 6.28, energy: Math.random(), age: Math.random() * 900 | 0,
    genes: { speed: .6 + Math.random(), size: .7 + Math.random() * .8, vision: 4 + Math.random() * 6,
      metabolism: .7 + Math.random() * .6, hue: species ? 5 + Math.random() * 40 : 110 + Math.random() * 90 },
  });
  function init(s) {
    seed = s; tick = 0; version++; list = []; events = [{ tick: 0, kind: 'info', text: 'A new island forms.' }];
    terrain = new Uint8Array(W * H); food = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2));
      const v = 1 - d + .12 * Math.sin(x / 9) * Math.cos(y / 7) + .06 * Math.sin((x + y) / 4);
      const t = v < .2 ? T.WATER : v < .28 ? T.SAND : v < .55 ? T.GRASS : v < .85 ? T.FOREST : T.ROCK;
      terrain[y * W + x] = t; food[y * W + x] = t === T.GRASS || t === T.FOREST ? 80 + Math.random() * 175 : 0;
    }
    for (let i = 0; i < 500; i++) add(i % 6 ? 0 : 1, W * (.25 + Math.random() * .5), H * (.25 + Math.random() * .5));
    emit({ type: 'ready', seed, tick });
    snap(true);
  }
  function inspect() {
    if (selected == null) return;
    const c = list.find((c) => c.id === selected);
    emit({ type: 'inspect', id: selected, creature: c ? {
      id: c.id, species: c.species, alive: true, x: c.x, y: c.y, genes: c.genes, energy: c.energy, age: c.age,
      maxAge: 2400, state: 1, generation: 4, children: 2, causeOfDeath: null,
      ancestors: [{ id: 91, generation: 3, genes: c.genes }, { id: 40, generation: 2, genes: c.genes }] } : null });
  }
  function snap(full) {
    const n = list.length, col = (A, f) => A.from(list, f);
    const stats = [0, 1].map((sp) => {
      const g = list.filter((c) => c.species === sp), avg = (k) => g.length ? g.reduce((s, c) => s + c.genes[k], 0) / g.length : 0;
      return { count: Math.round(g.length * (1 + .4 * Math.sin(tick / 200 + sp))), generation: tick / 300,
        births: 3, deaths: 2, traits: { speed: avg('speed'), size: avg('size'), vision: avg('vision'), metabolism: avg('metabolism') } };
    });
    if (tick && tick % 400 < 2) events.push({ tick, kind: ['boom', 'crash', 'disaster'][Math.random() * 3 | 0], text: 'Something notable happened.', x: 90, y: 60 });
    emit({ type: 'snapshot', tick, count: n, creatures: {
      id: col(Uint32Array, (c) => c.id), species: col(Uint8Array, (c) => c.species), x: col(Float32Array, (c) => c.x),
      y: col(Float32Array, (c) => c.y), heading: col(Float32Array, (c) => c.a), size: col(Float32Array, (c) => c.genes.size),
      energy: col(Float32Array, (c) => c.energy), hue: col(Float32Array, (c) => c.genes.hue), state: new Uint8Array(n) },
      food: food.slice(), terrain: full ? terrain.slice() : null, terrainVersion: version,
      stats: { herbivore: stats[0], predator: stats[1] }, drought: 0, events, tps: speed * TICKS_PER_SECOND });
    events = [];
  }
  const step = (n) => {
    tick += n;
    for (const c of list) {
      c.a += (Math.random() - .5) * .5;
      c.x += Math.cos(c.a) * .05 * n; c.y += Math.sin(c.a) * .05 * n;
      if (Math.hypot((c.x - W / 2) / W, (c.y - H / 2) / H) > .33) c.a = Math.atan2(H / 2 - c.y, W / 2 - c.x);
    }
  };
  setInterval(() => { if (speed && terrain) { step(speed); snap(false); inspect(); } }, 1000 / TICKS_PER_SECOND);
  w.postMessage = (m) => {
    if (m.type === 'init') init(m.seed);
    else if (m.type === 'speed') speed = m.speed;
    else if (m.type === 'step') { step(m.n ?? 1); snap(false); inspect(); }
    else if (m.type === 'inspect') { selected = m.id; inspect(); }
    else if (m.type === 'disaster') events.push({ tick, kind: 'disaster', text: `${m.kind} strikes.`, x: 96, y: 64, disaster: m.kind, radius: 10 });
    else if (m.type === 'tool') {
      if (m.tool === 'spawn') add(m.species, m.x, m.y);
      else for (let y = Math.max(0, m.y - m.radius | 0); y < Math.min(H, m.y + m.radius); y++)
        for (let x = Math.max(0, m.x - m.radius | 0); x < Math.min(W, m.x + m.radius); x++)
          if (Math.hypot(x + .5 - m.x, y + .5 - m.y) <= m.radius) {
            if (m.tool === 'terrain') terrain[y * W + x] = m.terrain; else if (terrain[y * W + x]) food[y * W + x] = 255;
          }
      if (m.tool === 'terrain') version++;
      snap(m.tool === 'terrain');
    } else if (m.type === 'save') emit({ type: 'save', requestId: m.requestId, save: { version: 1, seed, tick, mock: true } });
    else if (m.type === 'load') init(m.save.seed);
  };
  return w;
}
