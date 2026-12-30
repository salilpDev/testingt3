// Named saves in IndexedDB, plus the export/import file format. No DOM.
// Envelope: { format, formatVersion, name, seed, tick, savedAt, save, history }
// `save` is the simulation's own object, untouched; `history` belongs to the charts.
import { SAVE_VERSION } from './constants.js';

const DB = 'terrarium', META = 'meta', DATA = 'data';
const FORMAT = 'terrarium-save', FORMAT_VERSION = 1;
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

/** An error whose message can be shown to the user as is. */
export class StorageError extends Error {}

function readable(err) {
  if (err instanceof StorageError) return err;
  if (err?.name === 'QuotaExceededError') {
    return new StorageError('This browser is out of storage space. Delete a save, or export to a file instead.');
  }
  return new StorageError('Saves are not available in this browser. You can still export to a file.');
}

let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1); // throws or rejects when storage is blocked
    req.onupgradeneeded = () => {
      req.result.createObjectStore(META, { keyPath: 'id', autoIncrement: true });
      req.result.createObjectStore(DATA);
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); opening = null; };
      db.onclose = () => { opening = null; };
      resolve(db);
    };
  }).catch((err) => { opening = null; throw readable(err); });
  return opening;
}

/** Runs work(tx) in one transaction; resolves with the result of the request it returns, once committed. */
async function transact(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    let request;
    const fail = (err) => reject(readable(err));
    try {
      const tx = db.transaction(stores, mode);
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => fail(tx.error);
      request = work(tx);
    } catch (err) { fail(err); }
  });
}

/** Newest first: { id, name, seed, tick, savedAt, bytes }. Does not read the saves themselves. */
export async function listSaves() {
  const rows = await transact([META], 'readonly', (tx) => tx.objectStore(META).getAll());
  return rows.sort((a, b) => b.savedAt - a.savedAt || b.id - a.id);
}

export async function putSave(envelope) {
  const text = JSON.stringify(envelope);
  const { name, seed, tick, savedAt } = envelope;
  return transact([META, DATA], 'readwrite', (tx) => {
    const added = tx.objectStore(META).add({ name, seed, tick, savedAt, bytes: text.length });
    added.onsuccess = () => tx.objectStore(DATA).put(text, added.result);
    return added;
  });
}

export async function getSave(id) {
  const text = await transact([DATA], 'readonly', (tx) => tx.objectStore(DATA).get(id));
  if (text === undefined) throw new StorageError('That save no longer exists.');
  return parseEnvelope(text);
}

export function deleteSave(id) {
  return transact([META, DATA], 'readwrite', (tx) => {
    tx.objectStore(DATA).delete(id);
    tx.objectStore(META).delete(id);
  });
}

const cleanName = (value) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '');

export function makeEnvelope({ name, save, history }) {
  return {
    format: FORMAT, formatVersion: FORMAT_VERSION, name: cleanName(name) || `Island ${save.seed}`.slice(0, 60),
    seed: String(save.seed), tick: save.tick, savedAt: Date.now(), save, history: history ?? null,
  };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parses and checks our own text. The simulation checks the inside of `save` when it loads. */
export function parseEnvelope(text) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new StorageError('This file is not valid JSON. It may be damaged or incomplete.'); }
  const wrapped = isObject(data) && data.format === FORMAT;
  if (wrapped && !(data.formatVersion <= FORMAT_VERSION)) {
    throw new StorageError('This save file was made by a newer version of Terrarium.');
  }
  const save = wrapped ? data.save : data; // a bare simulation save is accepted too
  if (!isObject(save) || !('version' in save) || !('seed' in save) || !('tick' in save)) {
    throw new StorageError('This is not a Terrarium save.');
  }
  if (save.version !== SAVE_VERSION) {
    throw new StorageError(save.version > SAVE_VERSION
      ? 'This save was made by a newer version of Terrarium.'
      : 'This save was made by a version of Terrarium that is no longer supported.');
  }
  if (typeof save.seed !== 'string' || save.seed.length > 200 || !Number.isSafeInteger(save.tick) || save.tick < 0) {
    throw new StorageError('This save is damaged: its seed or time is invalid.');
  }
  const env = makeEnvelope({ name: wrapped ? data.name : '', save, history: wrapped ? data.history : null });
  if (wrapped && Number.isFinite(data.savedAt) && Math.abs(data.savedAt) < 8.64e15) env.savedAt = data.savedAt;
  return env;
}

export async function readImport(file) {
  if (!file.size) throw new StorageError('This file is empty.');
  if (file.size > MAX_IMPORT_BYTES) throw new StorageError('This file is too large to be a Terrarium save (limit 64 MB).');
  let text;
  try { text = await file.text(); } catch { throw new StorageError('This file could not be read.'); }
  return parseEnvelope(text);
}
