// Shared by every module. Owned by the integrator; do not change without coordination.
export const WORLD_W = 192;
export const WORLD_H = 128;
export const TICKS_PER_SECOND = 20; // at 1x
export const SPEEDS = [0, 1, 2, 4, 8, 16];
export const MAX_CREATURES = 4000;
export const SAVE_VERSION = 1;

export const TERRAIN = Object.freeze({ WATER: 0, SAND: 1, GRASS: 2, FOREST: 3, ROCK: 4 });
export const TERRAIN_NAMES = ['Water', 'Sand', 'Grass', 'Forest', 'Rock'];
export const SPECIES = Object.freeze({ HERBIVORE: 0, PREDATOR: 1 });
export const SPECIES_NAMES = ['Herbivore', 'Predator'];
export const STATE = Object.freeze({ WANDER: 0, FORAGE: 1, HUNT: 2, FLEE: 3, MATE: 4, REST: 5 });
export const STATE_NAMES = ['Wandering', 'Looking for food', 'Hunting', 'Fleeing', 'Seeking a mate', 'Resting'];
export const DISASTERS = ['drought', 'plague', 'meteor'];

// Gene ranges. All genes are plain numbers.
export const GENES = Object.freeze({
  speed: { min: 0.3, max: 3, label: 'Speed' },
  size: { min: 0.4, max: 2.5, label: 'Size' },
  vision: { min: 2, max: 16, label: 'Vision' },
  metabolism: { min: 0.4, max: 2, label: 'Metabolism' },
  hue: { min: 0, max: 360, label: 'Color' },
});
export const TRAITS = ['speed', 'size', 'vision', 'metabolism']; // charted
