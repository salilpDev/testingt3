// Creature storage: one typed array per field, live creatures packed in [0, n).
// Rows MAX_CREATURES.. are a ring of the recently dead, so a selected creature can still be inspected.
import { WORLD_W as W, WORLD_H as H, MAX_CREATURES as MAX, GENES } from '../constants.js';

export const GRAVES = 512;
export const ANCESTORS = 6;
export const CAUSES = [null, 'starvation', 'old age', 'predation', 'disease', 'disaster', 'drowning'];
export const CAUSE = { STARVED: 1, AGE: 2, PREDATION: 3, DISEASE: 4, DISASTER: 5, DROWNED: 6 };
export const GENE_NAMES = ['speed', 'size', 'vision', 'metabolism', 'hue'];

const I32 = 2147483647, U32 = 4294967295, BIG = 1e9;
const gene = (name) => [name, Float32Array, 1, Math.fround(GENES[name].min), Math.fround(GENES[name].max)];
// name, array type, values per creature, lowest and highest value accepted from a file
export const COLUMNS = [
  ['id', Uint32Array, 1, 1, U32 - 1],
  ['species', Uint8Array, 1, 0, 1],
  ['state', Uint8Array, 1, 0, 5],
  ['x', Float32Array, 1, 0, Math.fround(W - 0.001)],
  ['y', Float32Array, 1, 0, Math.fround(H - 0.001)],
  ['heading', Float32Array, 1, -1e3, 1e3],
  ['energy', Float32Array, 1, 0, 1e5],
  ['age', Int32Array, 1, 0, BIG],
  ['maxAge', Int32Array, 1, 1, BIG],
  ['cooldown', Int32Array, 1, 0, BIG],
  ['rest', Int32Array, 1, 0, BIG],
  ['detour', Int32Array, 1, 0, 1000],
  ['sick', Int32Array, 1, -1, BIG], // ticks left, 0 = susceptible, -1 = immune
  ['generation', Int32Array, 1, 0, I32 - 1],
  ['children', Int32Array, 1, 0, I32 - 1],
  ...GENE_NAMES.map(gene),
  ['ancId', Uint32Array, ANCESTORS, 0, U32 - 1], // 0 = none
  ['ancGeneration', Int32Array, ANCESTORS, 0, I32 - 1],
  ['ancGenes', Float32Array, ANCESTORS * GENE_NAMES.length, 0, 360],
];

export function createStore() {
  const s = { cause: new Uint8Array(MAX + GRAVES), dead: new Uint8Array(MAX) };
  for (const [name, Type, width] of COLUMNS) s[name] = new Type((MAX + GRAVES) * width);
  return s;
}

export function copyRow(s, from, to) {
  for (let k = 0; k < COLUMNS.length; k++) {
    const a = s[COLUMNS[k][0]], w = COLUMNS[k][2];
    if (w === 1) a[to] = a[from];
    else a.copyWithin(to * w, from * w, (from + 1) * w);
  }
}

// Typed arrays <-> base64, which keeps saves compact and exact.
export function encode(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(s);
}

export function decode(text, Type, length, label, min, max) {
  const byteLength = length * Type.BYTES_PER_ELEMENT;
  if (typeof text !== 'string' || text.length !== Math.ceil(byteLength / 3) * 4) throw new Error(`Save file is damaged: ${label} has the wrong length.`);
  let raw;
  try { raw = atob(text); } catch { throw new Error(`Save file is damaged: ${label} is not readable.`); }
  if (raw.length !== byteLength) throw new Error(`Save file is damaged: ${label} has the wrong length.`);
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) bytes[i] = raw.charCodeAt(i);
  const out = new Type(bytes.buffer);
  for (let i = 0; i < length; i++) if (!(out[i] >= min && out[i] <= max)) throw new Error(`Save file is damaged: ${label} has a value out of range.`);
  return out;
}
