// Saves: keep, load, delete, export and import islands. Names and file content are only ever set as text.
import { exportHistory, formatTime, queueHistory } from './charts.js';
import { confirmReplace } from './confirm.js';
import { loadWorld } from '../sim/world.js';
import { StorageError, deleteSave, getSave, listSaves, makeEnvelope, putSave, readImport } from '../storage.js';

const REPLY_MS = 15000;
const NOW = 'current'; // stands in for a save id when acting on the running island

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const dates = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const size = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

export function mountFiles(root, app) {
  let count = 0, busy = false;

  const name = el('input', { type: 'text', maxLength: 60, placeholder: 'Name (optional)', autocomplete: 'off' });
  name.setAttribute('aria-label', 'Name for this save');
  const save = el('button', { type: 'submit', textContent: 'Save' });
  const form = el('form', { className: 'files-form' }, name, save);
  const exportNow = el('button', { type: 'button', textContent: 'Export to file' });
  const importButton = el('button', { type: 'button', textContent: 'Import from file' });
  const picker = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const status = el('p', { className: 'data-empty' });
  const list = el('ul', { className: 'files-list' });
  const heading = el('h2', { textContent: 'Saved islands', tabIndex: -1 });
  root.replaceChildren(heading, form, el('div', { className: 'files-actions' }, exportNow, importButton, picker), status, list);

  /** Waits for the first message of one of `types` that `pick` accepts. */
  function reply(types, pick, ms, late) {
    return new Promise((resolve, reject) => {
      const offs = types.map((t) => app.on(t, (data) => {
        const got = pick(t, data);
        if (got) { done(); resolve(got); }
      }));
      const timer = setTimeout(() => { done(); reject(new StorageError(late)); }, ms);
      const done = () => { clearTimeout(timer); offs.forEach((off) => off()); };
    });
  }

  /** One action at a time; every failure ends up as a readable notice. */
  async function run(action) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    try { await action(); } catch (err) {
      if (!(err instanceof StorageError)) console.error(err);
      app.notify(err instanceof StorageError ? err.message : 'Something went wrong with that save.', 'error');
    } finally { busy = false; root.removeAttribute('aria-busy'); }
  }

  async function capture() {
    const requestId = `save-${Date.now().toString(36)}-${++count}`;
    let history;
    const answer = reply(['save'], (_, d) => {
      if (d.requestId !== requestId) return null;
      history = exportHistory(app); // taken now, before any later snapshot is recorded
      return d.save;
    }, REPLY_MS, 'The simulation did not answer in time, so nothing was saved. Try again.');
    app.send({ type: 'save', requestId });
    const data = await answer;
    return makeEnvelope({ name: name.value, save: data, history });
  }

  function download(envelope) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(envelope)], { type: 'application/json' }));
    const slug = envelope.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'island';
    const link = el('a', { href: url, download: `terrarium-${slug}-${envelope.tick}.json` });
    root.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function load(id) {
    const envelope = await getSave(id);
    if (!await confirmReplace(app, 'Load saved island')) return;
    const { seed, tick } = envelope.save;
    const answer = reply(['ready', 'error'], (type, d) => (type === 'error' ? d.during === 'load' && 'failed' : d.seed === seed && 'ok'), REPLY_MS, 'The simulation did not answer in time. The save may not have loaded.');
    queueHistory(app, envelope.history, { seed, tick });
    app.loadWorld(envelope.save);
    if (await answer === 'ok') app.notify(`Loaded ${envelope.name}`); // the app already reports worker errors
  }

  async function refresh() {
    try {
      const saves = await listSaves();
      list.replaceChildren(...saves.map(entry));
      status.textContent = 'No saves yet. They are kept in this browser.';
      status.hidden = saves.length > 0;
    } catch (err) {
      list.replaceChildren();
      status.textContent = err.message;
      status.hidden = false;
    }
  }

  function entry(meta) {
    const label = String(meta.name);
    const button = (text, onClick) => {
      const b = el('button', { type: 'button', textContent: text });
      b.setAttribute('aria-label', `${text} ${label}`);
      b.addEventListener('click', onClick);
      return b;
    };
    const actions = el('div', { className: 'files-actions' });
    const ask = button('Delete', () => {
      const yes = button('Delete', () => run(async () => {
        await deleteSave(meta.id);
        await refresh();
        heading.focus({ preventScroll: true });
        app.notify(`Deleted ${label}`);
      }));
      yes.className = 'files-danger';
      const no = button('Keep', () => { actions.replaceChildren(...usual); ask.focus(); });
      actions.replaceChildren(el('span', { textContent: 'Delete for good?' }), yes, no);
      no.focus();
    });
    const usual = [
      button('Load', () => run(() => load(meta.id))),
      button('Export', () => run(async () => download(await getSave(meta.id)))),
      ask,
    ];
    actions.append(...usual);
    const title = el('strong', { textContent: label, dir: 'auto' });
    const facts = el('span', { className: 'files-facts', textContent: `Seed ${meta.seed}, at ${formatTime(meta.tick)}` });
    const when = el('span', { className: 'files-facts', textContent: `${dates.format(meta.savedAt)}, ${size(meta.bytes)}` });
    return el('li', {}, title, facts, when, actions);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(async () => {
      const { edited } = app;
      app.edited = false; // edits made while saving count as new
      let envelope;
      try {
        envelope = await capture();
        await putSave(envelope);
      } catch (err) { app.edited ||= edited; throw err; }
      app.savedTick = envelope.tick;
      name.value = '';
      await refresh();
      app.notify(`Saved ${envelope.name}`);
    });
  });
  exportNow.addEventListener('click', () => run(async () => download(await capture())));
  importButton.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const [file] = picker.files;
    if (!file) return;
    run(async () => {
      try {
        const envelope = await readImport(file);
        try { loadWorld(envelope.save); } catch (err) { throw new StorageError(err.message); } // full check before keeping it
        await putSave(envelope);
        await refresh();
        app.notify(`Imported ${envelope.name}. Choose Load to open it.`);
      } finally { picker.value = ''; } // so the same file can be picked again
    });
  });
  refresh();
}
