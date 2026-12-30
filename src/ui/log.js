// Event log: newest first, bounded. Events with a place are buttons that center the map there.
import { formatTime, glyph } from './charts.js';

const MAX_ITEMS = 150;
const ANNOUNCE_MS = 10000; // screen readers hear at most one summary per interval
// Each kind has its own outline as well as a word, so color is never needed.
const KINDS = {
  info: ['Note', 'M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9ZM6 5.5V8.5M6 3.5V3.9'],
  boom: ['Boom', 'M1 10L4.5 6L7 8L11 2M7.5 2H11V5.5'],
  crash: ['Crash', 'M1 2L4.5 6L7 4L11 10M7.5 10H11V6.5'],
  extinction: ['Extinction', 'M2 2L10 10M10 2L2 10'],
  disaster: ['Disaster', 'M6 1L11 6L6 11L1 6Z'],
  milestone: ['Milestone', 'M3 11V1.5H10L8 4L10 6.5H3'],
};
const LOUD = new Set(['extinction', 'disaster', 'milestone']);

export function mountLog(root, app, renderer) {
  const heading = document.createElement('h2');
  heading.textContent = 'Events';
  const empty = document.createElement('p');
  empty.className = 'data-empty';
  const list = document.createElement('ol');
  list.className = 'log-list';
  list.setAttribute('aria-label', 'Events, newest first');
  const live = document.createElement('p');
  live.className = 'data-sr';
  live.setAttribute('aria-live', 'polite');
  root.replaceChildren(heading, empty, list, live);

  let unsaid = [], timer = 0, saidAt = -Infinity;
  function announce() {
    timer = 0;
    if (!unsaid.length) return;
    const newest = unsaid.at(-1);
    live.textContent = unsaid.length > 1 ? `${newest.text} And ${unsaid.length - 1} more in the event log.` : newest.text;
    unsaid = [];
    saidAt = performance.now();
  }

  function item(e) {
    const kind = Object.hasOwn(KINDS, e.kind) ? e.kind : 'info';
    const [label, path] = KINDS[kind];
    const placed = Number.isFinite(e.x) && Number.isFinite(e.y);
    const li = document.createElement('li');
    const row = document.createElement(placed ? 'button' : 'div');
    row.className = `log-row log-${kind}`;
    const text = document.createElement('span'), meta = document.createElement('span');
    text.className = 'log-text';
    text.textContent = e.text;
    meta.className = 'log-meta';
    meta.textContent = `${formatTime(e.tick)}  ${label}`;
    row.append(glyph(`log-${kind}`, path), text, meta);
    if (placed) {
      row.type = 'button';
      row.title = 'Show on map';
      const go = document.createElement('span');
      go.className = 'log-go';
      go.textContent = 'Show on map';
      meta.append(go);
      row.addEventListener('click', () => renderer.centerOn(e.x, e.y));
    }
    li.append(row);
    return li;
  }

  function sync() { empty.hidden = list.childElementCount > 0; }
  app.on('ready', ({ tick }) => {
    list.replaceChildren();
    unsaid = []; live.textContent = '';
    clearTimeout(timer); timer = 0;
    empty.textContent = tick ? `Continued from ${formatTime(tick)}. Earlier events are not kept.` : 'Nothing has happened yet.';
    sync();
  });
  app.on('snapshot', ({ events }) => {
    if (!events.length) return;
    list.prepend(...events.slice(-MAX_ITEMS).map(item).reverse());
    while (list.childElementCount > MAX_ITEMS) list.lastElementChild.remove();
    sync();
    unsaid.push(...events.filter((e) => LOUD.has(e.kind)));
    if (unsaid.length && !timer) timer = setTimeout(announce, Math.max(300, ANNOUNCE_MS - (performance.now() - saidAt)));
  });
  empty.textContent = 'Nothing has happened yet.';
}
