// The simulation on its own: determinism, life, tools, disasters and ancestry.
import { test, ok, equal, same, between, throws } from './harness.js';
import { WORLD_W as W, WORLD_H as H, MAX_CREATURES, TERRAIN as T, GENES, TRAITS, STATE } from '../src/constants.js';
import { Rng } from '../src/sim/rng.js';
import { generateTerrain, mainland } from '../src/sim/terrain.js';
import { DEFAULT_PARAMS } from '../src/sim/params.js';
import { createWorld } from '../src/sim/world.js';
import { full, script, steps } from './worlds.js';

const tileOf = (x, y) => Math.floor(y) * W + Math.floor(x);
const empty = (params = {}) => createWorld({ seed: 'empty', params: { founderHerbivores: 0, founderPredators: 0, ...params } });
// The middle of a clear area of one terrain, painted so that tests do not depend on the island.
function field(world, terrain = T.GRASS, radius = 12) {
  world.applyTool({ tool: 'terrain', x: 96, y: 64, radius: 30, terrain: T.GRASS });
  if (terrain !== T.GRASS) world.applyTool({ tool: 'terrain', x: 96, y: 64, radius, terrain });
  return { x: 96, y: 64 };
}

test('Randomness and terrain', 'the generator repeats, differs by seed and stays in range', () => {
  const draw = (seed) => { const r = new Rng(seed); return Array.from({ length: 2000 }, () => r.next()); };
  const a = draw('abc');
  same(draw('abc'), a, 'same seed');
  ok(draw('abd').some((v, i) => v !== a[i]), 'another seed gave the same numbers');
  ok(a.every((v) => v >= 0 && v < 1), 'a number was outside 0 to 1');
  between(a.reduce((x, y) => x + y) / a.length, 0.46, 0.54, 'mean');
});
test('Randomness and terrain', 'the generator continues exactly from a saved state', () => {
  const a = new Rng('state'), b = new Rng('other');
  for (let i = 0; i < 100; i++) a.next();
  b.state = JSON.parse(JSON.stringify(a.state));
  for (let i = 0; i < 500; i++) equal(b.next(), a.next(), `draw ${i}`);
});
test('Randomness and terrain', 'islands repeat, differ by seed and are usable', () => {
  const seen = new Set();
  for (const seed of ['one', 'two', '3', '', 'Ünïcode 島']) {
    const t = generateTerrain(seed);
    same(generateTerrain(seed), t, `terrain for "${seed}"`);
    seen.add(t.join(''));
    equal(t.length, W * H, 'size');
    const share = t.filter((v) => v !== T.WATER).length / t.length;
    between(share, 0.35, 0.75, `land share for "${seed}"`);
    between(mainland(t).length / (share * t.length), 0.7, 1, `main landmass for "${seed}"`);
    for (const kind of Object.values(T)) ok(t.includes(kind), `"${seed}" has no terrain ${kind}`);
    for (let x = 0; x < W; x++) ok(t[x] === T.WATER && t[(H - 1) * W + x] === T.WATER, 'land touches the top or bottom edge');
    for (let y = 0; y < H; y++) ok(t[y * W] === T.WATER && t[y * W + W - 1] === T.WATER, 'land touches the left or right edge');
  }
  equal(seen.size, 5, 'different islands');
});

test('Determinism', 'the same seed and commands give identical worlds', () => {
  const a = script(createWorld({ seed: 'repeat' }), 0, 900), b = script(createWorld({ seed: 'repeat' }), 0, 900);
  same(b.serialize(), a.serialize(), 'saved state');
  same(full(b), full(a), 'snapshot');
  const plain = steps(createWorld({ seed: 'repeat' }), 900);
  ok(JSON.stringify(plain.serialize()) !== JSON.stringify(a.serialize()), 'the commands had no effect');
});
test('Determinism', 'looking at a world does not change it', () => {
  const a = createWorld({ seed: 'watch' }), b = createWorld({ seed: 'watch' });
  for (let i = 0; i < 400; i++) { a.step(); b.step(); b.snapshot({ full: i % 2 === 0 }); b.inspect(1 + i % 300); if (i % 50 === 0) b.serialize(); }
  same(b.serialize(), a.serialize());
});

test('Life', 'populations, positions and genes stay valid, and nothing walks on water', () => {
  for (const seed of ['shore-1', 'shore-2']) {
    const world = createWorld({ seed });
    const { terrain } = full(world);
    for (let t = 0; t < 1500; t++) {
      world.step();
      if (t % 10) continue;
      const s = world.snapshot(), c = s.creatures, ids = new Set(c.id);
      equal(ids.size, s.count, 'unique ids');
      equal(s.stats.herbivore.count + s.stats.predator.count, s.count, 'species counts');
      ok(s.count <= MAX_CREATURES, 'too many creatures');
      for (let i = 0; i < s.count; i++) {
        ok(c.x[i] >= 0 && c.x[i] < W && c.y[i] >= 0 && c.y[i] < H, `creature ${c.id[i]} left the map at tick ${s.tick}`);
        if (terrain[tileOf(c.x[i], c.y[i])] === T.WATER) throw new Error(`creature ${c.id[i]} is on water at tick ${s.tick}, seed ${seed}`);
        ok(c.energy[i] >= 0 && c.energy[i] <= 1 && c.size[i] > 0 && Number.isFinite(c.heading[i]), `creature ${c.id[i]} has a bad value`);
      }
    }
  }
});
test('Life', 'births and deaths add up to the change in numbers', () => {
  const world = createWorld({ seed: 'ledger' });
  let before = world.snapshot().stats, births = 0, deaths = 0;
  for (let i = 0; i < 60; i++) {
    const now = steps(world, 20).snapshot().stats;
    for (const k of ['herbivore', 'predator']) {
      equal(now[k].count, before[k].count + now[k].births - now[k].deaths, `${k} count at tick ${world.tick}`);
      births += now[k].births; deaths += now[k].deaths;
    }
    before = now;
  }
  ok(births > 100 && deaths > 100, 'hardly anything was born or died');
});
test('Life', 'children take each gene from a parent with a small mutation', () => {
  const world = createWorld({ seed: 'genes' });
  const changes = [], line = [];
  let checked = 0;
  for (let t = 0; t < 1400; t += 100) {
    steps(world, 100);
    for (const id of world.snapshot().creatures.id) {
      const c = world.inspect(id);
      for (const g in GENES) between(c.genes[g], GENES[g].min - 1e-6, GENES[g].max + 1e-6, `${g} of ${id}`);
      if (!c.ancestors.length) { equal(c.generation, 0, 'generation of a founder'); continue; }
      const mother = c.ancestors[0];
      ok(c.generation > mother.generation, 'a child is not a later generation than its parent');
      TRAITS.forEach((g) => changes.push(Math.log(c.genes[g] / mother.genes[g])));
      line.push(c.genes.hue !== mother.genes.hue);
      checked++;
    }
  }
  ok(checked > 1000, 'too few children to judge');
  // About half the genes come from the recorded parent, so half of all changes are pure mutation.
  const small = changes.filter((d) => Math.abs(d) < DEFAULT_PARAMS.mutation * 3).length / changes.length;
  between(small, 0.5, 0.98, 'share of small changes');
  ok(changes.filter((d) => d !== 0).length / changes.length > 0.98, 'children are exact copies');
  ok(line.filter(Boolean).length > line.length * 0.95, 'color never mutates');
});
test('Life', 'with no mutation, every child gene is exactly one of the parents\' genes', () => {
  const world = createWorld({ seed: 'copy', params: { mutation: 0, hueMutation: 0 } });
  const pool = Object.fromEntries(Object.keys(GENES).map((g) => [g, new Set()]));
  for (const id of world.snapshot().creatures.id) for (const g in GENES) pool[g].add(world.inspect(id).genes[g]);
  steps(world, 900);
  const alive = [...world.snapshot().creatures.id].map((id) => world.inspect(id)).filter((c) => c.generation > 0);
  ok(alive.length > 100, 'no children');
  for (const c of alive) for (const g in GENES) {
    // Hue passes through a modulo in double precision, so allow for rounding there.
    ok(pool[g].has(c.genes[g]) || (g === 'hue' && [...pool.hue].some((v) => Math.abs(v - c.genes.hue) < 1e-3)), `${g} of ${c.id} came from nowhere`);
  }
});
test('Life', 'extreme mutation never leaves the gene ranges', () => {
  const world = steps(createWorld({ seed: 'wild', params: { mutation: 3, hueMutation: 500 } }), 700);
  let edge = 0;
  for (const id of world.snapshot().creatures.id) {
    const { genes } = world.inspect(id);
    for (const g in GENES) { between(genes[g], GENES[g].min - 1e-6, GENES[g].max + 1e-6, g); if (Math.abs(genes[g] - GENES[g].max) < 1e-5) edge++; }
  }
  ok(edge > 10, 'the test never reached a limit');
});
test('Life', 'creatures burn energy and starve without food', () => {
  const world = empty(), { x, y } = field(world, T.SAND, 40);
  world.applyTool({ tool: 'terrain', x: 96, y: 64, radius: 64, terrain: T.SAND });
  world.applyTool({ tool: 'spawn', x, y, species: 0 });
  const id = world.snapshot().creatures.id[0];
  let energy = world.inspect(id).energy;
  between(energy, 0.75, 0.85, 'starting energy');
  for (let i = 0; i < 20; i++) { steps(world, 10); const now = world.inspect(id).energy; ok(now < energy, 'energy did not fall'); energy = now; }
  for (let i = 0; i < 3000 && world.inspect(id).alive; i++) world.step();
  const end = world.inspect(id);
  equal(end.alive, false, 'alive');
  equal(end.causeOfDeath, 'starvation', 'cause of death');
  ok(end.age < end.maxAge, 'it died of age');
});
test('Life', 'grazing gives energy and uses up food', () => {
  const world = empty(), { x, y } = field(world);
  world.applyTool({ tool: 'food', x, y, radius: 6 });
  world.applyTool({ tool: 'spawn', x, y, species: 0 });
  const id = world.snapshot().creatures.id[0], before = world.inspect(id).energy, food = world.snapshot().food;
  steps(world, 12);
  ok(world.inspect(id).energy > before, 'eating gave no energy');
  const after = world.snapshot().food;
  ok(food.some((v, k) => after[k] < v - 20), 'no tile was grazed');
});
test('Life', 'creatures die of old age, and predators kill prey', () => {
  const old = empty({ lifespanHerbivore: 400, matureHerbivore: 10 }), { x, y } = field(old);
  old.applyTool({ tool: 'spawn', x, y, species: 0 });
  const id = old.snapshot().creatures.id[0];
  equal(steps(old, 900).inspect(id).causeOfDeath, 'old age', 'cause of death');
  const world = createWorld({ seed: 'hunt' }), first = [...world.snapshot().creatures.id];
  const causes = new Set();
  for (let t = 0; t < 300; t += 10) { steps(world, 10); for (const i of first.slice(0, 700)) { const c = world.inspect(i); if (c && !c.alive) causes.add(c.causeOfDeath); } }
  ok(causes.has('predation'), `no herbivore was hunted: ${[...causes]}`);
});

test('Tools', 'terrain painting changes exactly the brushed tiles', () => {
  const world = createWorld({ seed: 'paint' }), before = full(world);
  world.applyTool({ tool: 'terrain', x: 50.5, y: 40.5, radius: 4, terrain: T.ROCK });
  const after = world.snapshot();
  ok(after.terrain, 'the changed terrain was not sent');
  ok(after.terrainVersion > before.terrainVersion, 'the version did not change');
  for (let k = 0; k < W * H; k++) {
    const d = Math.hypot(k % W - 50, Math.floor(k / W) - 40);
    equal(after.terrain[k], d <= 4 ? T.ROCK : before.terrain[k], `tile ${k}`);
    if (d <= 4) equal(after.food[k], 0, 'food on rock');
  }
  equal(world.snapshot().terrain, null, 'terrain is only sent when it changes');
  world.applyTool({ tool: 'terrain', x: 0, y: 0, radius: 3, terrain: T.GRASS }); // corners must not wrap round
  const corner = world.snapshot().terrain;
  equal(corner[0], T.GRASS, 'corner');
  equal(corner[W - 1], before.terrain[W - 1], 'opposite edge');
});
test('Tools', 'food grows on grass and forest only, and spawn adds one adult on land', () => {
  const world = empty(), { x, y } = field(world);
  const patches = [[5, 0, T.WATER], [-5, 0, T.SAND], [0, 5, T.ROCK], [0, -5, T.FOREST]];
  for (const [dx, dy, terrain] of patches) world.applyTool({ tool: 'terrain', x: x + dx, y: y + dy, radius: 1, terrain });
  world.applyTool({ tool: 'food', x, y, radius: 7 });
  const s = full(world);
  equal(s.food[tileOf(x, y)], 255, 'food on grass');
  for (const [dx, dy, terrain] of patches) equal(s.food[tileOf(x + dx, y + dy)], terrain === T.FOREST ? 255 : 0, `food on terrain ${terrain}`);
  for (const species of [0, 1]) {
    world.applyTool({ tool: 'spawn', x, y, species });
    const c = world.snapshot().creatures;
    equal(c.id.length, species + 1, 'creature count');
    equal(c.species[species], species, 'species');
    between(Math.hypot(c.x[species] - x, c.y[species] - y), 0, 0.01, 'distance from the pointer');
  }
});
test('Tools', 'bad commands are refused with a message and change nothing', async () => {
  const world = createWorld({ seed: 'refuse' }), before = JSON.stringify(world.serialize());
  const water = full(world).terrain.indexOf(T.WATER), at = { x: water % W + 0.5, y: Math.floor(water / W) + 0.5 };
  await throws(() => world.applyTool({ tool: 'spawn', species: 0, ...at }), /land/, 'spawn on water');
  await throws(() => world.applyTool({ tool: 'spawn', species: 2, x: 90, y: 60 }), /species/i, 'unknown species');
  await throws(() => world.applyTool({ tool: 'terrain', terrain: 9, x: 90, y: 60, radius: 2 }), /terrain/i, 'unknown terrain');
  await throws(() => world.applyTool({ tool: 'laser', x: 90, y: 60, radius: 2 }), /tool/i, 'unknown tool');
  await throws(() => world.applyTool({ tool: 'food', x: NaN, y: 60, radius: 2 }), /position/, 'no position');
  await throws(() => world.disaster({ kind: 'flood' }), /disaster/i, 'unknown disaster');
  equal(JSON.stringify(world.serialize()), before, 'state');
});
test('Tools', 'the creature limit holds', async () => {
  const world = createWorld({ seed: 'full', params: { founderHerbivores: MAX_CREATURES + 500 } });
  equal(world.snapshot().count, MAX_CREATURES, 'founders');
  const c = world.snapshot().creatures;
  await throws(() => world.applyTool({ tool: 'spawn', species: 0, x: c.x[0], y: c.y[0] }), /full/, 'spawn when full');
  for (let i = 0; i < 100; i++) ok(world.step() === undefined && world.snapshot().count <= MAX_CREATURES, 'limit passed');
});
test('Tools', 'creatures caught by painted water swim ashore or drown', () => {
  const world = createWorld({ seed: 'flood' });
  const c = world.snapshot().creatures, x = c.x[0], y = c.y[0];
  world.applyTool({ tool: 'terrain', x, y, radius: 5, terrain: T.WATER });
  const count = () => { const s = full(world); let n = 0; for (let i = 0; i < s.count; i++) if (s.terrain[tileOf(s.creatures.x[i], s.creatures.y[i])] === T.WATER) n++; return n; };
  ok(count() > 0, 'nobody was in the water');
  steps(world, 900);
  equal(count(), 0, 'still swimming');
});

test('Disasters', 'drought slows regrowth, lasts and ends', () => {
  const params = { droughtHold: 300, droughtRamp: 50 }, dry = empty(params), wet = empty(params);
  for (const w of [dry, wet]) w.applyTool({ tool: 'terrain', x: 96, y: 64, radius: 60, terrain: T.SAND }), w.applyTool({ tool: 'terrain', x: 96, y: 64, radius: 60, terrain: T.GRASS });
  dry.disaster({ kind: 'drought' });
  ok(dry.snapshot().events.some((e) => e.kind === 'disaster' && e.disaster === 'drought'), 'no event');
  steps(dry, 250); steps(wet, 250);
  const total = (w) => w.snapshot().food.reduce((a, b) => a + b, 0);
  equal(dry.snapshot().drought, 1, 'severity');
  ok(total(dry) < total(wet) * 0.95, 'plants grew as fast as without a drought');
  steps(dry, 110);
  const s = dry.snapshot();
  equal(s.drought, 0, 'severity afterwards');
  ok(s.events.some((e) => /over/i.test(e.text)), 'the end was not reported');
});
test('Disasters', 'plague infects nearby creatures, spreads and kills', () => {
  const params = { plagueMortality: 0.02 }, world = createWorld({ seed: 'sick', params });
  const c = world.snapshot().creatures, x = c.x[3], y = c.y[3];
  world.disaster({ kind: 'plague', x, y });
  const e = world.snapshot().events.find((v) => v.disaster === 'plague');
  equal(e.kind, 'disaster', 'event kind');
  between(Math.hypot(e.x - x, e.y - y), 0, 0.01, 'event place');
  const hosts = Number(e.text.match(/([\d,]+) infected/)?.[1].replace(',', ''));
  const expected = [...c.id].filter((_, i) => Math.hypot(c.x[i] - x, c.y[i] - y) <= DEFAULT_PARAMS.plagueRadius).length;
  equal(hosts, expected, 'infected');
  let sick = 0;
  for (let t = 0; t < 400; t += 5) { steps(world, 5); sick = Math.max(sick, [...c.id].filter((id) => world.inspect(id)?.causeOfDeath === 'disease').length); }
  ok(sick > 0, 'nobody died of disease');
});
test('Disasters', 'a meteor kills everything in its radius and leaves a crater', () => {
  const world = createWorld({ seed: 'impact' }), before = world.snapshot().creatures, x = before.x[10], y = before.y[10];
  world.disaster({ kind: 'meteor', x, y });
  const s = full(world), e = s.events.find((v) => v.disaster === 'meteor');
  between(e.radius, DEFAULT_PARAMS.meteorRadius * 0.8 - 1e-9, DEFAULT_PARAMS.meteorRadius * 1.25, 'radius');
  const left = new Set(s.creatures.id);
  for (let i = 0; i < before.id.length; i++) equal(left.has(before.id[i]), Math.hypot(before.x[i] - x, before.y[i] - y) > e.radius, `survival of ${before.id[i]}`);
  equal(s.terrain[tileOf(x, y)], T.ROCK, 'crater');
  equal(s.food[tileOf(x, y)], 0, 'food in the crater');
  equal(world.inspect(before.id[10]).causeOfDeath, 'disaster', 'cause of death');
});
test('Disasters', 'without a target, disasters land on the island', () => {
  const world = createWorld({ seed: 'random-place' });
  for (let i = 0; i < 12; i++) {
    const { terrain } = full(world), kind = i % 2 ? 'meteor' : 'plague';
    world.disaster({ kind });
    const e = world.snapshot().events.at(-1);
    ok(terrain[tileOf(e.x, e.y)] !== T.WATER, `${kind} at sea`);
  }
});

test('Inspecting', 'a living creature is described fully, and unknown ids give null', () => {
  const world = steps(createWorld({ seed: 'look' }), 200), c = world.snapshot().creatures;
  const d = world.inspect(c.id[5]);
  same(Object.keys(d).sort(), ['age', 'alive', 'ancestors', 'causeOfDeath', 'children', 'energy', 'generation', 'genes', 'id', 'maxAge', 'species', 'state', 'x', 'y'], 'fields');
  equal(d.id, c.id[5], 'id'); equal(d.alive, true, 'alive'); equal(d.causeOfDeath, null, 'cause of death');
  equal(d.x, c.x[5], 'x'); equal(d.species, c.species[5], 'species');
  ok(Object.values(STATE).includes(d.state), 'state');
  equal(world.inspect(999999), null, 'unknown id');
  equal(world.inspect(null), null, 'no id');
});
test('Inspecting', 'ancestors are recorded nearest first, at most six, and match the real parents', () => {
  const world = createWorld({ seed: 'family' }), seen = new Map();
  let longest = 0, matched = 0;
  for (let t = 0; t < 4500; t += 50) {
    steps(world, 50);
    for (const id of world.snapshot().creatures.id) {
      if (seen.has(id)) continue;
      const c = world.inspect(id);
      seen.set(id, { genes: c.genes, generation: c.generation });
      ok(c.ancestors.length <= 6, 'more than six ancestors');
      longest = Math.max(longest, c.ancestors.length);
      let younger = c;
      for (const a of c.ancestors) {
        ok(a.id < younger.id && a.generation < younger.generation, `ancestors of ${id} are out of order`);
        const known = seen.get(a.id);
        if (known) { same(a.genes, known.genes, `genes of ancestor ${a.id}`); equal(a.generation, known.generation, 'generation'); matched++; }
        younger = a;
      }
    }
  }
  equal(longest, 6, 'longest line');
  ok(matched > 1000, 'too few ancestors to compare');
});
test('Inspecting', 'a watched creature is still reported long after it dies', () => {
  const world = createWorld({ seed: 'grave' }), id = world.snapshot().creatures.id[0];
  world.inspect(id);
  steps(world, 3500);
  const d = world.inspect(id);
  equal(d?.alive, false, 'alive');
  ok(typeof d.causeOfDeath === 'string', 'no cause of death');
});
