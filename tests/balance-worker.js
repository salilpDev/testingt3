// Runs one island per message for tests/balance.html and measures it through snapshots only.
import { createWorld } from '../src/sim/world.js';
import { GENES, TRAITS } from '../src/constants.js';

const SAMPLE = 50;      // ticks between samples
const OPENING = 4000;   // ticks counted as the opening boom and crash
const NAMES = ['herbivore', 'predator'];
const round = (v, d = 2) => Number(v.toFixed(d));

function measure({ seed, ticks, params, traitEvery }) {
  const started = performance.now(), world = createWorld({ seed, params });
  const counts = [[], []], extinct = [null, null], series = [];
  let snap = world.snapshot();
  const record = () => {
    NAMES.forEach((name, s) => {
      const n = snap.stats[name].count;
      counts[s].push(n);
      if (!n && extinct[s] === null) extinct[s] = snap.tick;
    });
    if (snap.tick % traitEvery === 0) {
      series.push({ tick: snap.tick, traits: NAMES.map((name) => TRAITS.map((g) => round(snap.stats[name].traits[g]))) });
    }
  };
  record();
  while (world.tick < ticks) {
    for (let i = 0; i < SAMPLE && world.tick < ticks; i++) world.step();
    snap = world.snapshot();
    record();
    if (!counts[0].at(-1) && !counts[1].at(-1)) break;
  }
  const split = Math.floor(OPENING / SAMPLE);
  const species = NAMES.map((name, s) => {
    const all = counts[s], opening = all.slice(0, split + 1), later = all.slice(Math.min(split, all.length - 1));
    const peak = Math.max(...opening), top = opening.indexOf(peak);
    const mean = later.reduce((a, b) => a + b, 0) / later.length;
    const deviation = Math.sqrt(later.reduce((a, b) => a + (b - mean) ** 2, 0) / later.length);
    return { extinct: extinct[s], start: all[0], peak, trough: Math.min(...opening.slice(top)),
      min: Math.min(...later), max: Math.max(...later), mean: Math.round(mean), cv: round(deviation / Math.max(1, mean)),
      generation: Math.round(snap.stats[name].generation), traits: series.at(-1).traits[s] };
  });
  // Share of living creatures within 2% of a gene's limits, by species.
  const genes = [[], []];
  for (const id of snap.creatures.id) { const c = world.inspect(id); genes[c.species].push(c.genes); }
  genes.forEach((list, s) => {
    species[s].atMax = TRAITS.map((g) => round(list.filter((v) => v[g] >= GENES[g].max * 0.98).length / Math.max(1, list.length)));
    species[s].atMin = TRAITS.map((g) => round(list.filter((v) => v[g] <= GENES[g].min * 1.02).length / Math.max(1, list.length)));
  });
  return { seed, ticks: world.tick, seconds: round((performance.now() - started) / 1000, 1), species, series };
}

onmessage = ({ data }) => {
  try { postMessage(measure(data)); } catch (e) { postMessage({ seed: data.seed, error: e.message }); }
};
