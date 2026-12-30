// Saves: exact resuming, damaged data, and the file envelope.
import { test, ok, equal, same, throws } from './harness.js';
import { createWorld, loadWorld } from '../src/sim/world.js';
import { DEFAULT_PARAMS } from '../src/sim/params.js';
import { SAVE_VERSION } from '../src/constants.js';
import { makeEnvelope, parseEnvelope, readImport, MAX_IMPORT_BYTES } from '../src/storage.js';
import { script, steps } from './worlds.js';

const copy = (v) => JSON.parse(JSON.stringify(v));

test('Saves', 'saving, loading and carrying on equals never stopping', () => {
  // 610 is in the middle of a drought, a plague and the aftermath of a meteor.
  for (const at of [0, 333, 610]) {
    const straight = script(createWorld({ seed: 'resume' }), 0, 1500);
    const first = script(createWorld({ seed: 'resume' }), 0, at), text = JSON.stringify(first.serialize());
    const second = loadWorld(JSON.parse(text));
    equal(JSON.stringify(second.serialize()), text, `saved again at ${at}`);
    script(second, at, 1500);
    same(second.serialize(), straight.serialize(), `resumed from ${at}`);
  }
});
test('Saves', 'changed settings survive a save', () => {
  const params = { mutation: 0.1, grassGrowth: 0.3 }, a = steps(createWorld({ seed: 'settings', params }), 200);
  const b = loadWorld(copy(a.serialize()));
  same(steps(b, 300).serialize(), steps(a, 300).serialize());
});
test('Saves', 'every setting can be changed, saved and loaded', () => {
  const failed = [], changed = Object.fromEntries(Object.entries(DEFAULT_PARAMS).map(([k, v]) => [k, v * 0.9]));
  const save = copy(createWorld({ seed: 's', params: changed }).serialize());
  same(save.params, changed, 'settings in the save');
  for (const k in changed) {
    try { loadWorld({ ...save, params: { [k]: changed[k] } }); } catch (e) { failed.push(`${k} = ${changed[k]}: ${e.message}`); }
  }
  equal(failed.join(' '), '', 'refused');
});
test('Saves', 'empty and extinct islands can be saved', () => {
  const none = createWorld({ seed: 'none', params: { founderHerbivores: 0, founderPredators: 0 } });
  const back = loadWorld(copy(steps(none, 20).serialize()));
  equal(steps(back, 20).snapshot().count, 0, 'creatures');
});

const damage = [
  ['nothing', () => null], ['a number', () => 5], ['a list', () => []], ['text', () => 'save'], ['an empty object', () => ({})],
  ['wrong version', (s) => { s.version = 99; }], ['no version', (s) => { delete s.version; }],
  ['seed is a number', (s) => { s.seed = 5; }], ['seed too long', (s) => { s.seed = 'x'.repeat(201); }],
  ['negative tick', (s) => { s.tick = -1; }], ['fractional tick', (s) => { s.tick = 1.5; }], ['tick as text', (s) => { s.tick = '10'; }], ['tick is null', (s) => { s.tick = null; }],
  ['no settings', (s) => { delete s.params; }], ['unknown setting', (s) => { s.params.magic = 1; }], ['setting as text', (s) => { s.params.mutation = 'x'; }],
  ['negative setting', (s) => { s.params.mutation = -1; }], ['huge setting', (s) => { s.params.mutation = 1e9; }],
  ['short random state', (s) => { s.rng = [1, 2]; }], ['bad random state', (s) => { s.rng[2] = 1e20; }],
  ['id counter too low', (s) => { s.nextId = 1; }], ['drought out of range', (s) => { s.drought = 2; }], ['drought missing', (s) => { delete s.drought; }],
  ['history missing', (s) => { delete s.swings; }], ['history damaged', (s) => { s.swings[1] = null; }], ['milestones damaged', (s) => { s.milestones = [500, 0]; }],
  ['terrain missing', (s) => { delete s.terrain; }], ['terrain cut short', (s) => { s.terrain = s.terrain.slice(0, -8); }],
  ['terrain unknown', (s) => { s.terrain = `//${s.terrain.slice(2)}`; }], ['terrain not base64', (s) => { s.terrain = `!!!!${s.terrain.slice(4)}`; }],
  ['food not a number', (s) => { s.food = `AADAfwAA${s.food.slice(8)}`; }],
  ['count too high', (s) => { s.count = 4001; }], ['count off by one', (s) => { s.count -= 1; }], ['count negative', (s) => { s.count = -1; }],
  ['no creatures', (s) => { delete s.creatures; }], ['creature list', (s) => { s.creatures = []; }],
  ['repeated ids', (s) => { s.creatures.id = s.creatures.id.slice(16, 32) + s.creatures.id.slice(16); }],
  ...['id', 'species', 'state', 'x', 'y', 'heading', 'energy', 'maxAge', 'speed', 'size', 'vision', 'metabolism', 'hue'].map((k) => [`creature ${k} out of range`,
    (s) => { s.creatures[k] = '/'.repeat(8) + s.creatures[k].slice(8); }]),
  ...['age', 'sick', 'ancId', 'ancGenes'].map((k) => [`creature ${k} missing`, (s) => { delete s.creatures[k]; }]),
];
test('Saves', `${damage.length} kinds of damaged save are refused with a readable message`, async () => {
  const good = copy(steps(createWorld({ seed: 'damage' }), 100).serialize());
  loadWorld(copy(good));
  const accepted = [];
  for (const [name, change] of damage) {
    let bad = copy(good);
    const replaced = change(bad);
    if (replaced !== undefined) bad = replaced;
    try { loadWorld(bad); accepted.push(name); } catch (e) {
      ok(!(e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError), `${name}: crashed with ${e}`);
      ok(e.message.length > 10 && e.message.length < 200, `${name}: "${e.message}"`);
    }
  }
  same(accepted, [], 'accepted damaged saves');
});
test('Saves', 'randomly corrupted saves are refused or run without crashing', () => {
  const text = JSON.stringify(steps(createWorld({ seed: 'fuzz' }), 60).serialize());
  let seed = 12345, refused = 0, ran = 0;
  const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 4294967296 * n); };
  for (let i = 0; i < 60; i++) {
    let bad = text;
    for (let k = 0; k < 1 + i % 4; k++) { const at = next(bad.length); bad = bad.slice(0, at) + 'Az9/"0,{'[next(8)] + bad.slice(at + 1); }
    let world = null, parsed = null;
    try { parsed = JSON.parse(bad); } catch { refused++; continue; }
    try { world = loadWorld(parsed); } catch (e) { ok(!(e instanceof TypeError || e instanceof RangeError), `crashed: ${e}`); refused++; continue; }
    const s = steps(world, 10).snapshot();
    ok(s.creatures.x.every(Number.isFinite) && s.creatures.energy.every(Number.isFinite), 'a bad number got in');
    ran++;
  }
  ok(refused > 5 && ran > 5, `refused ${refused}, ran ${ran}`);
});

const small = () => ({ version: SAVE_VERSION, seed: 'env', tick: 42 });
test('Files', 'an envelope survives text and cleans its name', () => {
  const env = makeEnvelope({ name: '  My\u0000\n  island \u202e ', save: small(), history: { a: [1, 2] } });
  equal(env.name, 'My island', 'name');
  same(parseEnvelope(JSON.stringify(env)), env, 'envelope');
  equal(makeEnvelope({ name: '', save: small() }).name, 'Island env', 'default name');
  equal(makeEnvelope({ name: 'n'.repeat(500), save: small() }).name.length, 60, 'longest name');
  equal(parseEnvelope(`\uFEFF${JSON.stringify(small())}`).save.tick, 42, 'bare save with a byte order mark');
});
test('Files', 'bad files are refused with a readable message', async () => {
  const wrap = (change) => { const e = makeEnvelope({ name: 'x', save: small() }); change(e); return JSON.stringify(e); };
  for (const [name, text, pattern] of [
    ['not JSON', '{oops', /not valid JSON/], ['cut short', wrap(() => {}).slice(0, -5), /not valid JSON/], ['other JSON', '{"a":1}', /not a Terrarium save/], ['null', 'null', /not a Terrarium save/],
    ['list', '[]', /not a Terrarium save/], ['newer format', wrap((e) => { e.formatVersion = 2; }), /newer version/], ['no format version', wrap((e) => { delete e.formatVersion; }), /newer version/],
    ['no save', wrap((e) => { e.save = null; }), /not a Terrarium save/], ['newer save', wrap((e) => { e.save.version = 2; }), /newer version/], ['older save', wrap((e) => { e.save.version = 0; }), /no longer supported/],
    ['bad seed', wrap((e) => { e.save.seed = {}; }), /damaged/], ['bad tick', wrap((e) => { e.save.tick = -4; }), /damaged/],
  ]) await throws(() => parseEnvelope(text), pattern, name);
  await throws(() => readImport(new File([], 'a.json')), /empty/, 'empty file');
  await throws(() => readImport({ size: MAX_IMPORT_BYTES + 1, text: async () => '{}' }), /too large/, 'huge file');
  await throws(() => readImport({ size: 5, text: async () => { throw new DOMException('no'); } }), /could not be read/, 'unreadable file');
  equal((await readImport(new File([JSON.stringify(small())], 'a.json'))).seed, 'env', 'good file');
});
