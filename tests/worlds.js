// Helpers shared by the simulation and save tests.
import { WORLD_W as W, TERRAIN as T } from '../src/constants.js';
import { mainland } from '../src/sim/terrain.js';

export const steps = (world, n) => { for (let i = 0; i < n; i++) world.step(); return world; };
export const full = (world) => world.snapshot({ full: true });

// Every kind of command, at fixed ticks.
export function script(world, from, to) {
  const land = mainland(full(world).terrain), at = (k) => ({ x: land[k * 97 % land.length] % W + 0.5, y: Math.floor(land[k * 97 % land.length] / W) + 0.5 });
  const plan = {
    100: () => world.applyTool({ tool: 'terrain', x: 90, y: 60, radius: 5, terrain: T.WATER }),
    180: () => world.applyTool({ tool: 'terrain', x: 90, y: 60, radius: 8, terrain: T.FOREST }),
    220: () => world.applyTool({ tool: 'food', x: 100, y: 70, radius: 9 }),
    260: () => { try { world.applyTool({ tool: 'spawn', ...at(5), species: 1 }); } catch { /* water in this world */ } },
    300: () => world.disaster({ kind: 'plague' }),
    420: () => world.disaster({ kind: 'drought' }),
    560: () => world.disaster({ kind: 'meteor' }),
    700: () => world.disaster({ kind: 'plague', x: 80, y: 60 }),
  };
  while (world.tick < to) { if (world.tick >= from) plan[world.tick]?.(); world.step(); }
  return world;
}
