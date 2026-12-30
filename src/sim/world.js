// The simulation. Pure and deterministic: no DOM, no Date, no Math.random.
import { WORLD_W as W, WORLD_H as H, MAX_CREATURES as MAX, SAVE_VERSION, TERRAIN as T, STATE as S,
  GENES, TRAITS, DISASTERS } from '../constants.js';
import { DEFAULT_PARAMS } from './params.js';
import { Rng } from './rng.js';
import { generateTerrain, mainland } from './terrain.js';
import { createStore, copyRow, encode, decode, COLUMNS, GRAVES, ANCESTORS, CAUSES, CAUSE, GENE_NAMES } from './store.js';

const N = W * H, HERB = 0, PRED = 1, TAU = Math.PI * 2;
const GS = 4, GW = W / GS, GH = H / GS; // neighbour grid
const X_MAX = Math.fround(W - 0.001), Y_MAX = Math.fround(H - 0.001);
const STRIPES = 8;                      // food regrows one eighth of the rows per tick
const DETOUR = 12;                      // ticks spent following an obstacle
const MILESTONES = [10, 25, 50, 100, 200, 300, 500, 750, 1000];
const PLURAL = ['Herbivores', 'Predators'];
const FOUNDERS = [
  { speed: 1, size: 1, vision: 6, metabolism: 1, hue: [100, 180] },
  { speed: 1.1, size: 1.15, vision: 8, metabolism: 1, hue: [5, 40] },
];
const MAX_EVENTS = 200;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const commas = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

class Grid {
  constructor() {
    this.start = new Int32Array(GW * GH + 1);
    this.items = new Int32Array(MAX);
    this.count = 0;
  }
  // Counting sort, so each row of cells is one contiguous run of items.
  build(c, n, species) {
    const { start, items } = this, { x, y } = c, sp = c.species;
    start.fill(0);
    for (let i = 0; i < n; i++) if (sp[i] === species) start[(y[i] >> 2) * GW + (x[i] >> 2)]++;
    let sum = 0;
    for (let k = 0; k <= GW * GH; k++) { sum += start[k]; start[k] = sum; }
    this.count = sum;
    for (let i = n - 1; i >= 0; i--) if (sp[i] === species) items[--start[(y[i] >> 2) * GW + (x[i] >> 2)]] = i;
  }
  // Creatures in the 3x3 cells (12x12 tiles) around a point.
  crowd(x, y) {
    const { start } = this, cx = x >> 2, cy = y >> 2;
    const x0 = Math.max(0, cx - 1), x1 = Math.min(GW - 1, cx + 1), y1 = Math.min(GH - 1, cy + 1);
    let sum = 0;
    for (let r = Math.max(0, cy - 1); r <= y1; r++) sum += start[r * GW + x1 + 1] - start[r * GW + x0];
    return sum;
  }
}

class World {
  constructor(seed, params) {
    this.seed = seed;
    this.params = params;
    this.tick = 0;
    this.n = 0;
    this.nextId = 1;
    this.rng = new Rng(`${seed}/life`);
    this.c = createStore();
    this.grids = [new Grid(), new Grid()];
    this.terrain = new Uint8Array(N);
    this.food = new Float32Array(N);
    this.terrainVersion = 1;
    this.terrainDirty = true;
    this.counts = [0, 0];
    this.droughtLeft = 0;
    this.drought = 0;
    // Boom/crash detector: extremes since the last logged swing. Milestone: index of the next one.
    this.swings = [0, 1].map(() => ({ low: 0, high: 0, last: 0 }));
    this.milestones = [0, 0];
    // Not part of the saved state: reporting only.
    this.events = [];
    this.births = [0, 0];
    this.deaths = [0, 0];
    this.pendingDead = false;
    this.graveNext = 0;
    this.watched = null;
    this.watchedDead = null;
    this.derive();
  }

  derive() {
    const p = this.params;
    this.sp = [
      { mature: p.matureHerbivore, lifespan: p.lifespanHerbivore, cooldown: p.cooldownHerbivore, breedEnergy: p.breedEnergyHerbivore,
        breedCost: p.breedCostHerbivore, litter: p.litterHerbivore, mateRange: p.mateRangeHerbivore, crowd: p.crowdHerbivore, speed: 1, burn: 1 },
      { mature: p.maturePredator, lifespan: p.lifespanPredator, cooldown: p.cooldownPredator, breedEnergy: p.breedEnergyPredator,
        breedCost: p.breedCostPredator, litter: p.litterPredator, mateRange: p.mateRangePredator, crowd: p.crowdPredator, speed: p.predatorSpeed, burn: p.predatorBurn },
    ];
    this.foodMax = [0, 0, p.grassMax, p.forestMax, 0].map((v) => clamp(v, 0, 255));
    this.foodGrowth = [0, 0, p.grassGrowth, p.forestGrowth, 0];
    this.terrainSpeed = [0, p.sandSpeed, 1, p.forestSpeed, p.rockSpeed];
  }

  populate() {
    const { rng, params: p, terrain, food } = this;
    terrain.set(generateTerrain(this.seed));
    for (let i = 0; i < N; i++) food[i] = this.foodMax[terrain[i]] * rng.range(0.45, 1);
    const land = mainland(terrain);
    const place = (species, count) => {
      for (let k = 0; k < count && this.n < MAX && land.length; k++) {
        const t = land[rng.int(land.length)];
        const i = this.founder(species, (t % W) + rng.next(), ((t / W) | 0) + rng.next());
        this.c.age[i] = rng.int(this.c.maxAge[i] * 0.6);
        this.c.cooldown[i] = rng.int(this.sp[species].cooldown + 1);
        this.c.energy[i] = this.cap(i) * rng.range(0.5, 0.9);
      }
    };
    place(HERB, p.founderHerbivores);
    place(PRED, p.founderPredators);
    this.log('info', 'A new island forms.');
  }

  // --- creatures ---

  body(i) { // juveniles are half grown at birth
    const c = this.c;
    return c.size[i] * (0.5 + 0.5 * Math.min(1, c.age[i] / Math.max(1, this.sp[c.species[i]].mature)));
  }
  cap(i) { return this.params.energyCap * this.body(i); }

  add(species, x, y) {
    const c = this.c, i = this.n++;
    c.id[i] = this.nextId++;
    c.species[i] = species;
    c.state[i] = S.WANDER;
    c.x[i] = clamp(x, 0, X_MAX); c.y[i] = clamp(y, 0, Y_MAX);
    c.heading[i] = this.rng.next() * TAU;
    c.age[i] = c.cooldown[i] = c.rest[i] = c.detour[i] = c.sick[i] = c.generation[i] = c.children[i] = 0;
    c.dead[i] = c.cause[i] = 0;
    this.counts[species]++;
    return i;
  }

  setLifespan(i) {
    const c = this.c;
    c.maxAge[i] = Math.max(1, Math.round(this.sp[c.species[i]].lifespan * this.rng.range(0.8, 1.2) / Math.sqrt(c.metabolism[i])));
  }

  founder(species, x, y) {
    const c = this.c, i = this.add(species, x, y), f = FOUNDERS[species], { rng } = this;
    for (const g of TRAITS) c[g][i] = clamp(f[g] * Math.exp(rng.gauss() * this.params.founderVariation), GENES[g].min, GENES[g].max);
    c.hue[i] = rng.range(f.hue[0], f.hue[1]);
    c.ancId.fill(0, i * ANCESTORS, (i + 1) * ANCESTORS);
    c.ancGeneration.fill(0, i * ANCESTORS, (i + 1) * ANCESTORS);
    c.ancGenes.fill(0, i * ANCESTORS * 5, (i + 1) * ANCESTORS * 5);
    this.setLifespan(i);
    return i;
  }

  ready(i) {
    const c = this.c, sp = this.sp[c.species[i]];
    return c.cooldown[i] === 0 && c.age[i] >= sp.mature && c.sick[i] <= 0 && !c.dead[i] && c.energy[i] >= sp.breedEnergy * this.cap(i) && c.energy[i] > this.breedCost(i);
  }

  breedCost(i) { return this.sp[this.c.species[i]].breedCost * this.params.energyCap * Math.pow(this.body(i), this.params.breedSizeExponent); }

  breed(a, b) {
    const { c, rng, params: p } = this, species = c.species[a], sp = this.sp[species];
    const costA = this.breedCost(a), costB = this.breedCost(b);
    c.energy[a] = Math.max(0, c.energy[a] - costA);
    c.energy[b] = Math.max(0, c.energy[b] - costB);
    // Fast metabolisms are ready again sooner.
    c.cooldown[a] = Math.round(sp.cooldown / c.metabolism[a] * rng.range(0.85, 1.15));
    c.cooldown[b] = Math.round(sp.cooldown / c.metabolism[b] * rng.range(0.85, 1.15));
    const litter = Math.max(1, Math.floor(sp.litter + rng.next()));
    for (let k = 0; k < litter && this.n < MAX; k++) {
      const i = this.add(species, c.x[a], c.y[a]);
      for (let g = 0; g < GENE_NAMES.length; g++) {
        const name = GENE_NAMES[g], col = c[name], v = col[rng.next() < 0.5 ? a : b];
        if (name === 'hue') col[i] = (((v + rng.gauss() * p.hueMutation) % 360) + 360) % 360;
        else col[i] = clamp(v * Math.exp(rng.gauss() * p.mutation), GENES[name].min, GENES[name].max);
      }
      this.setLifespan(i);
      c.generation[i] = Math.max(c.generation[a], c.generation[b]) + 1;
      c.energy[i] = Math.min(this.cap(i), (costA + costB) * 0.85 / litter);
      // Ancestry: one parent's line, newest first. Fixed size, so memory stays bounded.
      const to = i * ANCESTORS, from = a * ANCESTORS;
      c.ancId.copyWithin(to + 1, from, from + ANCESTORS - 1);
      c.ancGeneration.copyWithin(to + 1, from, from + ANCESTORS - 1);
      c.ancGenes.copyWithin((to + 1) * 5, from * 5, (from + ANCESTORS - 1) * 5);
      c.ancId[to] = c.id[a];
      c.ancGeneration[to] = c.generation[a];
      for (let g = 0; g < 5; g++) c.ancGenes[to * 5 + g] = c[GENE_NAMES[g]][a];
      c.children[a]++; c.children[b]++;
      this.births[species]++;
    }
  }

  kill(i, cause) {
    const c = this.c;
    if (c.dead[i]) return;
    c.dead[i] = 1;
    c.cause[i] = cause;
    this.pendingDead = true;
    this.deaths[c.species[i]]++;
    this.counts[c.species[i]]--;
    const g = MAX + this.graveNext;
    this.graveNext = (this.graveNext + 1) % GRAVES;
    copyRow(c, i, g);
    c.cause[g] = cause;
    if (c.id[i] === this.watched) this.watchedDead = this.describe(g, false);
  }

  sweep() { // remove the dead by moving the last live creature into each gap
    if (!this.pendingDead) return;
    const c = this.c;
    for (let i = 0; i < this.n;) {
      if (!c.dead[i]) { i++; continue; }
      const last = --this.n;
      if (i !== last) { copyRow(c, last, i); c.dead[i] = c.dead[last]; }
      c.dead[last] = 0;
    }
    this.pendingDead = false;
  }

  // --- one tick ---

  step() {
    this.tick++;
    this.stepDrought();
    this.growFood();
    const c = this.c, n = this.n;
    this.grids[HERB].build(c, n, HERB);
    this.grids[PRED].build(c, n, PRED);
    for (let i = 0; i < n; i++) if (!c.dead[i]) this.update(i);
    this.sweep();
    this.census();
  }

  stepDrought() {
    if (!this.droughtLeft && !this.drought) return;
    const ramp = 1 / Math.max(1, this.params.droughtRamp);
    if (this.droughtLeft) { this.droughtLeft--; this.drought = Math.min(1, this.drought + ramp); }
    else {
      this.drought = Math.max(0, this.drought - ramp);
      if (this.drought === 0) this.log('info', 'Rain returns. The drought is over.');
    }
  }

  growFood() {
    const { food, terrain, foodMax, foodGrowth, params: p } = this;
    const wet = STRIPES * (1 - this.drought * (1 - Math.min(1, p.droughtGrowth)));
    for (let y = this.tick % STRIPES; y < H; y += STRIPES) {
      for (let k = y * W, end = k + W; k < end; k++) {
        const max = foodMax[terrain[k]], f = food[k];
        if (f >= max) continue;
        const r = f / max;
        // Fastest at half cover: overgrazed ground recovers slowly.
        const g = f + wet * foodGrowth[terrain[k]] * (p.growthFloor + (1 - p.growthFloor) * 4 * r * (1 - r));
        food[k] = g > max ? max : g;
      }
    }
  }

  update(i) {
    const { c, params: p, rng } = this, species = c.species[i], sp = this.sp[species];
    if (++c.age[i] > c.maxAge[i]) { this.kill(i, CAUSE.AGE); return; }
    if (c.cooldown[i]) c.cooldown[i]--;
    const terrain = this.terrain[(c.y[i] | 0) * W + (c.x[i] | 0)];
    const size = this.body(i), cap = p.energyCap * size, speed = c.speed[i];
    const think = ((this.tick + c.id[i]) & 3) === 0;

    if (c.sick[i] > 0) {
      if (rng.next() < p.plagueMortality) { this.kill(i, CAUSE.DISEASE); return; }
      if (think) this.infectNear(i);
      if (--c.sick[i] === 0) c.sick[i] = -1;
    }
    if (terrain === T.WATER) { this.swim(i, cap); return; }

    let base = sp.burn, moved = 0;
    if (c.rest[i]) {
      c.rest[i]--;
      c.state[i] = S.REST;
      base *= p.restBurn;
    } else {
      // Decide, then act on the decision until the next one.
      if (species === HERB) { if (think) this.decideHerbivore(i, cap, terrain); }
      else if ((this.tick + c.id[i]) & 1) this.decidePredator(i, cap, terrain);
      if (c.dead[i]) return;
      const state = c.state[i];
      if (state === S.REST) base *= p.restBurn;
      else if (state === S.FORAGE && species === HERB && this.graze(i, size, cap)) moved = 0;
      else {
        const pace = state === S.FLEE || state === S.HUNT ? p.sprint : state === S.WANDER ? 0.55 : 0.85;
        moved = speed * sp.speed * pace * this.terrainSpeed[terrain] * (c.sick[i] > 0 ? 0.7 : 1);
        this.move(i, moved * p.moveScale);
      }
      if (species === PRED && state === S.WANDER) base *= p.scarceBurn;
    }
    const burn = base * (p.baseBurn * c.metabolism[i] * Math.pow(size, p.sizeExponent) + p.speedBurn * Math.pow(speed, p.speedExponent) * size + p.visionBurn * c.vision[i])
      + p.moveBurn * size * moved * moved;
    c.energy[i] = Math.max(0, c.energy[i] - burn);
    if (c.energy[i] <= 0) this.kill(i, CAUSE.STARVED);
  }

  graze(i, size, cap) {
    const { c, food, params: p } = this, k = (c.y[i] | 0) * W + (c.x[i] | 0), f = food[k];
    if (f < p.biteMin || c.energy[i] >= cap) return false;
    // Fast metabolisms eat faster, but burn more all the time.
    const bite = Math.min(f, p.biteRate * Math.sqrt(c.metabolism[i]) * size);
    food[k] = f - bite;
    c.energy[i] = Math.min(cap, c.energy[i] + bite * p.foodEnergy);
    return true;
  }

  decideHerbivore(i, cap, terrain) {
    const { c, rng, food, params: p } = this, x = c.x[i], y = c.y[i], vision = c.vision[i];
    const threat = this.nearestThreat(x, y, vision);
    if (threat >= 0) {
      if (c.state[i] !== S.FLEE || !c.detour[i]) c.heading[i] = Math.atan2(y - c.y[threat], x - c.x[threat]) + (rng.next() - 0.5) * 0.7;
      c.state[i] = S.FLEE;
      return;
    }
    if (c.detour[i]) { if (c.state[i] === S.FLEE || c.state[i] === S.REST) c.state[i] = S.WANDER; return; }
    const energy = c.energy[i] / cap;
    if (this.ready(i)) {
      const crowd = this.grids[HERB].crowd(x, y) / Math.max(1, this.sp[HERB].crowd);
      if (rng.next() > crowd && this.seekMate(i)) return;
    }
    if (energy > 0.93 || (c.state[i] === S.REST && energy > 0.75)) { c.state[i] = S.REST; return; }

    const here = (y | 0) * W + (x | 0);
    c.state[i] = S.FORAGE;
    if (food[here] >= p.biteMin && energy < 0.98) return;
    // Look at a few tiles ahead, then around, as far as this creature can see.
    const samples = 6 + (vision | 0);
    let best = 0, bx = 0, by = 0;
    for (let k = 0; k < samples; k++) {
      const r = k < 3 ? k + 1 : 1 + (vision - 1) * Math.sqrt(rng.next());
      const a = k < 3 ? c.heading[i] : rng.next() * TAU;
      const fx = x + Math.cos(a) * r, fy = y + Math.sin(a) * r;
      if (fx < 0 || fy < 0 || fx >= W || fy >= H) continue;
      const f = food[(fy | 0) * W + (fx | 0)];
      if (f < p.biteMin) continue;
      const score = f / (r + 3);
      if (score > best) { best = score; bx = fx; by = fy; }
    }
    if (best > 0) c.heading[i] = Math.atan2(by - y, bx - x);
    else { c.state[i] = S.WANDER; c.heading[i] += (rng.next() - 0.5) * 0.9; }
  }

  decidePredator(i, cap, terrain) {
    const { c, rng, params: p } = this, x = c.x[i], y = c.y[i];
    const energy = c.energy[i] / cap, detouring = c.detour[i] > 0;
    if (!detouring && this.ready(i)) {
      const rivals = this.grids[PRED].crowd(x, y);
      if (rivals < this.sp[PRED].crowd && this.grids[HERB].crowd(x, y) >= rivals * p.preyPerPredator && this.seekMate(i)) return;
    }
    if (energy < p.huntBelow || (c.state[i] === S.HUNT && energy < p.huntBelow + 0.1)) {
      const prey = this.nearestPrey(x, y, c.vision[i] * (terrain === T.FOREST ? 0.8 : 1));
      if (prey >= 0) {
        const dx = c.x[prey] - x, dy = c.y[prey] - y, reach = 0.5 + 0.25 * c.size[i];
        c.state[i] = S.HUNT;
        if (dx * dx + dy * dy < reach * reach) this.attack(i, prey, cap);
        else if (!detouring) c.heading[i] = Math.atan2(dy, dx);
        return;
      }
      c.state[i] = S.WANDER;
      if (detouring) return;
      // Nothing in sight: drift towards the scent of a herd, with some persistence.
      if (rng.next() < 0.08) {
        let best = 0;
        for (let k = 0; k < 6; k++) {
          const a = rng.next() * TAU, r = 6 + rng.next() * 18;
          const sx = clamp(x + Math.cos(a) * r, 0, X_MAX), sy = clamp(y + Math.sin(a) * r, 0, Y_MAX);
          const crowd = this.grids[HERB].crowd(sx, sy);
          if (crowd > best) { best = crowd; c.heading[i] = Math.atan2(sy - y, sx - x); }
        }
      }
      c.heading[i] += (rng.next() - 0.5) * 0.4;
      return;
    }
    c.state[i] = S.REST;
  }

  attack(i, prey, cap) {
    const { c, rng, params: p } = this;
    const local = this.grids[HERB].crowd(c.x[prey], c.y[prey]);
    const cover = this.terrain[(c.y[prey] | 0) * W + (c.x[prey] | 0)] === T.FOREST ? p.forestCatch : 1;
    // Big predators overpower small prey; scattered prey are hard to corner.
    const chance = p.catchChance * cover * Math.pow(this.body(i) / this.body(prey), p.sizeAdvantage) * local / (local + p.scarcePrey);
    if (rng.next() < chance) {
      c.energy[i] = Math.min(cap, c.energy[i] + p.meat * this.body(prey) + 0.5 * c.energy[prey]);
      c.rest[i] = Math.round(p.mealRest / Math.sqrt(c.metabolism[i]));
      this.kill(prey, CAUSE.PREDATION);
    } else c.rest[i] = Math.round(p.missRest);
  }

  nearestThreat(x, y, vision) {
    const { c, grids, params: p } = this, { start, items } = grids[PRED];
    if (!grids[PRED].count) return -1;
    const far = vision * p.fleeRange, near = vision * p.calmRange;
    const x0 = Math.max(0, x - far) >> 2, x1 = Math.min(X_MAX, x + far) >> 2, y1 = Math.min(Y_MAX, y + far) >> 2;
    let best = far * far, found = -1;
    for (let r = Math.max(0, y - far) >> 2; r <= y1; r++) {
      for (let k = start[r * GW + x0], end = start[r * GW + x1 + 1]; k < end; k++) {
        const j = items[k], dx = c.x[j] - x, dy = c.y[j] - y, d = dx * dx + dy * dy;
        if (d < best && (c.state[j] === S.HUNT || d < near * near) && !c.dead[j]) { best = d; found = j; }
      }
    }
    return found;
  }

  nearestPrey(x, y, vision) {
    const { c, terrain, params: p } = this, { start, items } = this.grids[HERB];
    const x0 = Math.max(0, x - vision) >> 2, x1 = Math.min(X_MAX, x + vision) >> 2, y1 = Math.min(Y_MAX, y + vision) >> 2;
    const hidden = (vision * p.forestCover) ** 2;
    let best = vision * vision, found = -1;
    for (let r = Math.max(0, y - vision) >> 2; r <= y1; r++) {
      for (let k = start[r * GW + x0], end = start[r * GW + x1 + 1]; k < end; k++) {
        const j = items[k], dx = c.x[j] - x, dy = c.y[j] - y, d = dx * dx + dy * dy;
        if (d >= best || c.dead[j]) continue;
        const t = terrain[(c.y[j] | 0) * W + (c.x[j] | 0)];
        if (t === T.WATER || (t === T.FOREST && d > hidden)) continue;
        best = d; found = j;
      }
    }
    return found;
  }

  // Heads for the nearest willing mate in calling range; breeds on contact. False if there is none.
  seekMate(i) {
    const { c } = this, species = c.species[i], { start, items } = this.grids[species];
    const x = c.x[i], y = c.y[i], range = this.sp[species].mateRange;
    const x0 = Math.max(0, x - range) >> 2, x1 = Math.min(X_MAX, x + range) >> 2, y1 = Math.min(Y_MAX, y + range) >> 2;
    let best = range * range, found = -1;
    for (let r = Math.max(0, y - range) >> 2; r <= y1; r++) {
      for (let k = start[r * GW + x0], end = start[r * GW + x1 + 1]; k < end; k++) {
        const j = items[k], dx = c.x[j] - x, dy = c.y[j] - y, d = dx * dx + dy * dy;
        if (d < best && j !== i && this.ready(j)) { best = d; found = j; }
      }
    }
    if (found < 0) return false;
    c.state[i] = S.MATE;
    if (best < 1.44) this.breed(i, found);
    else c.heading[i] = Math.atan2(c.y[found] - y, c.x[found] - x);
    return true;
  }

  infectNear(i) {
    const { c, rng, params: p } = this, x = c.x[i], y = c.y[i], range = Math.min(p.plagueContact, 16);
    const x0 = Math.max(0, x - range) >> 2, x1 = Math.min(X_MAX, x + range) >> 2, y1 = Math.min(Y_MAX, y + range) >> 2;
    for (let s = 0; s < 2; s++) {
      const { start, items } = this.grids[s];
      for (let r = Math.max(0, y - range) >> 2; r <= y1; r++) {
        for (let k = start[r * GW + x0], end = start[r * GW + x1 + 1]; k < end; k++) {
          const j = items[k], dx = c.x[j] - x, dy = c.y[j] - y;
          if (c.sick[j] === 0 && !c.dead[j] && dx * dx + dy * dy < range * range && rng.next() < p.plagueSpread) c.sick[j] = Math.round(p.plagueDuration);
        }
      }
    }
  }

  walkable(x, y) { return x >= 0 && y >= 0 && x <= X_MAX && y <= Y_MAX && this.terrain[(y | 0) * W + (x | 0)] !== T.WATER; }

  move(i, step) {
    const c = this.c, x = c.x[i], y = c.y[i];
    let h = c.heading[i], nx = x + Math.cos(h) * step, ny = y + Math.sin(h) * step;
    if (c.detour[i]) c.detour[i]--;
    if (!this.walkable(nx, ny)) {
      // Turn along the shore, towards the side this creature prefers, and keep to it for a while.
      const side = c.id[i] & 1 ? 1 : -1;
      let open = false;
      for (let k = 1; k <= 10 && !open; k++) {
        h = c.heading[i] + (k & 1 ? side : -side) * ((k + 1) >> 1) * 0.62;
        nx = x + Math.cos(h) * step; ny = y + Math.sin(h) * step;
        open = this.walkable(nx, ny);
      }
      c.detour[i] = DETOUR;
      if (!open) { c.heading[i] = this.rng.next() * TAU; return; }
    }
    c.heading[i] = h > Math.PI ? h - TAU : h < -Math.PI ? h + TAU : h;
    c.x[i] = nx; c.y[i] = ny;
  }

  // Only happens when water is painted under a creature: it makes for the nearest shore, tiring fast.
  swim(i, cap) {
    const { c, terrain, params: p } = this, x = c.x[i], y = c.y[i], R = 6;
    let best = Infinity, tx = 0, ty = 0;
    for (let yy = Math.max(0, (y | 0) - R); yy <= Math.min(H - 1, (y | 0) + R); yy++) {
      for (let xx = Math.max(0, (x | 0) - R); xx <= Math.min(W - 1, (x | 0) + R); xx++) {
        if (terrain[yy * W + xx] === T.WATER) continue;
        const d = (xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2;
        if (d < best) { best = d; tx = xx + 0.5; ty = yy + 0.5; }
      }
    }
    c.state[i] = S.FLEE;
    c.energy[i] = Math.max(0, c.energy[i] - cap * 0.002);
    if (c.energy[i] <= 0 || this.rng.next() < p.drownChance * (best === Infinity ? 4 : 1)) { this.kill(i, CAUSE.DROWNED); return; }
    if (best === Infinity) return;
    c.heading[i] = Math.atan2(ty - y, tx - x);
    c.x[i] = clamp(x + Math.cos(c.heading[i]) * p.swimSpeed, 0, X_MAX);
    c.y[i] = clamp(y + Math.sin(c.heading[i]) * p.swimSpeed, 0, Y_MAX);
  }

  // --- log ---

  log(kind, text, extra) {
    if (this.events.length >= MAX_EVENTS) this.events.shift();
    this.events.push({ tick: this.tick, kind, text, ...extra });
  }

  census() {
    const { tick, counts, params: p } = this;
    for (let s = 0; s < 2; s++) {
      const w = this.swings[s], n = counts[s];
      if (n === 0) {
        if (w.high > 0) { this.log('extinction', `${PLURAL[s]} are extinct.`); w.low = w.high = 0; w.last = tick; }
        continue;
      }
      if (w.high === 0) { w.low = w.high = n; w.last = tick; continue; }
      w.low = Math.min(w.low, n);
      w.high = Math.max(w.high, n);
      if (tick - w.last < p.swingInterval) continue;
      const floor = s === HERB ? 150 : 30; // ignore swings between tiny numbers
      const boom = n >= w.low * p.swingRatio && n >= floor, crash = n * p.swingRatio <= w.high && w.high >= floor;
      if (!boom && !crash) continue;
      if (boom) this.log('boom', `${PLURAL[s]} boom: ${commas(n)}, up from ${commas(w.low)}.`);
      else this.log('crash', `${PLURAL[s]} crash: ${commas(n)}, down from ${commas(w.high)}.`);
      w.low = w.high = n; w.last = tick;
    }
    if (tick % 50) return;
    for (let s = 0; s < 2; s++) {
      if (!counts[s] || this.milestones[s] >= MILESTONES.length) continue;
      const { species, generation } = this.c;
      let sum = 0;
      for (let i = 0; i < this.n; i++) if (species[i] === s) sum += generation[i];
      const next = MILESTONES[this.milestones[s]];
      if (sum / counts[s] >= next) { this.milestones[s]++; this.log('milestone', `${PLURAL[s]} reach generation ${commas(next)} on average.`); }
    }
  }

  // --- commands ---

  applyTool({ tool, x, y, radius, terrain: paint, species }) {
    if (!finite(x) || !finite(y)) throw new Error('That tool needs a position on the map.');
    if (tool === 'spawn') {
      if (species !== HERB && species !== PRED) throw new Error('Unknown species.');
      if (!this.walkable(x, y)) throw new Error('Creatures can only be placed on land.');
      if (this.n >= MAX) throw new Error(`The island is full (${commas(MAX)} creatures).`);
      const i = this.founder(species, x, y);
      this.c.age[i] = Math.min(this.sp[species].mature, this.c.maxAge[i] - 1);
      this.c.energy[i] = this.cap(i) * 0.8;
      return;
    }
    if (tool !== 'terrain' && tool !== 'food') throw new Error('Unknown tool.');
    if (tool === 'terrain' && !(Number.isInteger(paint) && paint >= 0 && paint <= 4)) throw new Error('Unknown terrain.');
    const r = clamp(finite(radius) ? radius : 0, 0.5, 64);
    let changed = false;
    this.disc(x, y, r, (k) => {
      if (tool === 'food') { if (this.foodMax[this.terrain[k]] > 0) this.food[k] = 255; }
      else if (this.terrain[k] !== paint) { this.setTerrain(k, paint); changed = true; }
    });
    if (changed) this.touchTerrain();
  }

  disc(x, y, r, each) {
    for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(H - 1, Math.floor(y + r)); yy++) {
      for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(W - 1, Math.floor(x + r)); xx++) {
        const d = Math.hypot(xx + 0.5 - x, yy + 0.5 - y);
        // The tile under the pointer always counts, however small the brush.
        if (d <= r || (xx === Math.floor(x) && yy === Math.floor(y))) each(yy * W + xx, d);
      }
    }
  }

  setTerrain(k, t) {
    const wasFertile = this.foodMax[this.terrain[k]] > 0, max = this.foodMax[t];
    this.terrain[k] = t;
    this.food[k] = max ? (wasFertile ? Math.min(max, this.food[k]) : max * 0.3) : 0;
  }

  touchTerrain() { this.terrainVersion++; this.terrainDirty = true; }

  disaster({ kind, x, y }) {
    if (!DISASTERS.includes(kind)) throw new Error('Unknown disaster.');
    const { c, rng, params: p } = this;
    if (kind === 'drought') {
      const again = this.drought > 0;
      this.droughtLeft = Math.round(p.droughtHold);
      this.log('disaster', again ? 'The drought drags on.' : 'A drought sets in. Plants regrow slowly.', { disaster: kind });
      return;
    }
    const aimed = finite(x) && finite(y);
    if (aimed) { x = clamp(x, 0, X_MAX); y = clamp(y, 0, Y_MAX); }
    else if (kind === 'plague' && this.n) { const i = rng.int(this.n); x = c.x[i]; y = c.y[i]; }
    else {
      x = W / 2; y = H / 2;
      for (let k = 0; k < 2000; k++) {
        const tx = rng.next() * W, ty = rng.next() * H;
        if (this.walkable(tx, ty)) { x = tx; y = ty; break; }
      }
    }
    if (kind === 'plague') {
      const radius = p.plagueRadius;
      let hosts = 0;
      for (let i = 0; i < this.n; i++) {
        if (c.sick[i] <= 0 && Math.hypot(c.x[i] - x, c.y[i] - y) <= radius) { c.sick[i] = Math.round(p.plagueDuration); hosts++; }
      }
      this.log('disaster', hosts ? `Plague breaks out: ${commas(hosts)} infected.` : 'Plague finds no hosts here.', { x, y, radius, disaster: kind });
      return;
    }
    const radius = p.meteorRadius * rng.range(0.8, 1.25);
    let killed = 0, scarred = false;
    for (let i = 0; i < this.n; i++) if (Math.hypot(c.x[i] - x, c.y[i] - y) <= radius) { this.kill(i, CAUSE.DISASTER); killed++; }
    this.sweep();
    this.disc(x, y, radius * 1.25, (k, d) => {
      const t = this.terrain[k];
      if (t === T.WATER) return;
      // Bare rock in the crater, burnt ground around it.
      if (d < radius * rng.range(0.4, 0.6)) { if (t !== T.ROCK) { this.setTerrain(k, T.ROCK); scarred = true; } }
      else {
        if (t === T.FOREST && d < radius) { this.setTerrain(k, T.GRASS); scarred = true; }
        this.food[k] = 0;
      }
    });
    if (scarred) this.touchTerrain();
    this.log('disaster', `A meteor strikes: ${commas(killed)} killed.`, { x, y, radius, disaster: kind });
  }

  // --- output ---

  snapshot({ full = false } = {}) {
    const c = this.c, n = this.n;
    const size = new Float32Array(n), energy = new Float32Array(n);
    const totals = [0, 1].map(() => ({ generation: 0, speed: 0, size: 0, vision: 0, metabolism: 0 }));
    for (let i = 0; i < n; i++) {
      size[i] = this.body(i);
      energy[i] = Math.min(1, c.energy[i] / (size[i] * this.params.energyCap));
      const t = totals[c.species[i]];
      t.generation += c.generation[i]; t.speed += c.speed[i]; t.size += c.size[i]; t.vision += c.vision[i]; t.metabolism += c.metabolism[i];
    }
    const stats = totals.map((t, s) => {
      const count = this.counts[s], d = count || 1;
      return { count, generation: t.generation / d, births: this.births[s], deaths: this.deaths[s],
        traits: { speed: t.speed / d, size: t.size / d, vision: t.vision / d, metabolism: t.metabolism / d } };
    });
    const out = {
      type: 'snapshot', tick: this.tick, count: n, tps: 0, drought: this.drought,
      creatures: { id: c.id.slice(0, n), species: c.species.slice(0, n), x: c.x.slice(0, n), y: c.y.slice(0, n),
        heading: c.heading.slice(0, n), size, energy, hue: c.hue.slice(0, n), state: c.state.slice(0, n) },
      food: Uint8Array.from(this.food),
      terrain: full || this.terrainDirty ? this.terrain.slice() : null, terrainVersion: this.terrainVersion,
      stats: { herbivore: stats[0], predator: stats[1] }, events: this.events,
    };
    this.events = [];
    this.births = [0, 0];
    this.deaths = [0, 0];
    this.terrainDirty = false;
    return out;
  }

  // Describes a creature, alive or recently dead. The last id asked for is remembered after it dies.
  inspect(id) {
    if (id !== this.watched) { this.watched = id; this.watchedDead = null; }
    const ids = this.c.id;
    for (let i = 0; i < this.n; i++) if (ids[i] === id) return this.describe(i, true);
    if (!this.watchedDead) for (let g = MAX; g < MAX + GRAVES; g++) if (ids[g] === id && id) this.watchedDead = this.describe(g, false);
    return this.watchedDead;
  }

  describe(i, alive) {
    const c = this.c, genes = {}, ancestors = [];
    for (const g of GENE_NAMES) genes[g] = c[g][i];
    for (let a = i * ANCESTORS; a < (i + 1) * ANCESTORS && c.ancId[a]; a++) {
      const old = {};
      GENE_NAMES.forEach((g, k) => { old[g] = c.ancGenes[a * 5 + k]; });
      ancestors.push({ id: c.ancId[a], generation: c.ancGeneration[a], genes: old });
    }
    return { id: c.id[i], species: c.species[i], alive, x: c.x[i], y: c.y[i], genes, energy: Math.min(1, c.energy[i] / this.cap(i)),
      age: c.age[i], maxAge: c.maxAge[i], state: c.state[i], generation: c.generation[i], children: c.children[i],
      causeOfDeath: alive ? null : CAUSES[c.cause[i]], ancestors };
  }

  serialize() {
    const params = { ...this.params }, creatures = {}; // all of them, so later balance changes leave saved islands alone
    for (const [name, , width] of COLUMNS) creatures[name] = encode(this.c[name].subarray(0, this.n * width));
    return {
      version: SAVE_VERSION, seed: this.seed, tick: this.tick, params, rng: this.rng.state, nextId: this.nextId,
      droughtLeft: this.droughtLeft, drought: this.drought, swings: this.swings.map((w) => ({ ...w })), milestones: [...this.milestones],
      terrainVersion: this.terrainVersion, terrain: encode(this.terrain), food: encode(this.food), count: this.n, creatures,
    };
  }
}

export function createWorld({ seed, params = {} }) {
  const w = new World(String(seed), { ...DEFAULT_PARAMS, ...params });
  w.populate();
  return w;
}

// Save files come from users, so nothing in them is trusted.
export function loadWorld(save) {
  const object = (v, what) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what} is missing or damaged.`); return v; };
  const number = (v, min, max, what, whole = true) => {
    if (!finite(v) || v < min || v > max || (whole && !Number.isInteger(v))) throw new Error(`Save file is damaged: ${what} is not valid.`);
    return v;
  };
  const list = (v, length, what) => { if (!Array.isArray(v) || v.length !== length) throw new Error(`Save file is damaged: ${what} is not valid.`); return v; };

  object(save, 'Save file');
  if (save.version !== SAVE_VERSION) throw new Error(`This save uses version ${String(save.version).slice(0, 20)}; this app reads version ${SAVE_VERSION}.`);
  if (typeof save.seed !== 'string' || save.seed.length > 200) throw new Error('Save file is damaged: seed is not valid.');
  const params = { ...DEFAULT_PARAMS }, given = object(save.params, 'Save file settings');
  for (const k of Object.keys(given)) {
    if (!Object.hasOwn(DEFAULT_PARAMS, k)) throw new Error(`Save file has an unknown setting: ${k.slice(0, 40)}.`);
    const limit = Math.max(1, Math.abs(DEFAULT_PARAMS[k])) * 100;
    params[k] = number(given[k], DEFAULT_PARAMS[k] < 0 ? -limit : 0, limit, k, false);
  }

  const w = new World(save.seed, params);
  w.tick = number(save.tick, 0, 1e12, 'tick');
  w.rng.state = list(save.rng, 4, 'random state').map((v) => number(v, -2147483648, 2147483647, 'random state'));
  w.nextId = number(save.nextId, 1, 4294967295, 'next id');
  w.droughtLeft = number(save.droughtLeft, 0, 1e9, 'drought');
  w.drought = number(save.drought, 0, 1, 'drought', false);
  w.swings = list(save.swings, 2, 'population history').map((s) => {
    object(s, 'Population history');
    return { low: number(s.low, 0, MAX, 'population history'), high: number(s.high, 0, MAX, 'population history'), last: number(s.last, 0, w.tick, 'population history') };
  });
  w.milestones = list(save.milestones, 2, 'milestones').map((v) => number(v, 0, MILESTONES.length, 'milestones'));
  w.terrainVersion = number(save.terrainVersion, 1, 1e12, 'terrain version');
  w.terrain.set(decode(save.terrain, Uint8Array, N, 'terrain', 0, 4));
  w.food.set(decode(save.food, Float32Array, N, 'food', 0, 255));

  const n = number(save.count, 0, MAX, 'creature count'), columns = object(save.creatures, 'Creature data'), ids = new Set();
  for (const [name, Type, width, min, max] of COLUMNS) w.c[name].set(decode(columns[name], Type, n * width, `creature ${name}`, min, max));
  for (let i = 0; i < n; i++) {
    const id = w.c.id[i];
    if (id >= w.nextId || ids.has(id)) throw new Error('Save file is damaged: creature ids are not valid.');
    ids.add(id);
    w.counts[w.c.species[i]]++;
  }
  w.n = n;
  return w;
}
