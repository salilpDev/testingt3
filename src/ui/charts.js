// Population and trait charts. History is bounded: the whole run is kept in at most CAP buckets that
// double in width as the run grows, and the last few minutes are kept separately in finer ones.
// Every bucket keeps min, max and last of each channel, so peaks survive any amount of merging.
import { GENES, TRAITS, TICKS_PER_SECOND } from '../constants.js';

const KINDS = [
  { key: 'herbivore', name: 'Herbivores', one: 'Herbivore' },
  { key: 'predator', name: 'Predators', one: 'Predator' },
];
const CAP = 1024;
const RECENT_TICKS = 6000, RECENT_WIDTH = 6;
const REDRAW_MS = 220, TABLE_MS = 2000, TABLE_ROWS = 12;
const MAX_MARKS = 300;
const PER_MINUTE = TICKS_PER_SECOND * 60;

// Channels: count per species, then each trait per species. NaN means "no value".
const CHANNELS = KINDS.length * (1 + TRAITS.length);
const countOf = (s) => s;
const traitOf = (t, s) => KINDS.length * (1 + t) + s;
// Columns: first tick, last tick, (min, max, last) per channel, (births, deaths) per species.
const FLOWS = 2 + CHANNELS * 3;
const COLS = FLOWS + KINDS.length * 2;
const MIN = 0, MAX = 1, LAST = 2;

/** Simulation time at 1x, as m:ss or h:mm:ss. */
export function formatTime(tick) {
  const s = Math.floor(tick / TICKS_PER_SECOND), h = Math.floor(s / 3600);
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Folds bucket b into bucket a of the same array. */
function fold(d, a, b) {
  d[a + 1] = d[b + 1];
  for (let c = 0; c < CHANNELS; c++) {
    const i = a + 2 + c * 3, j = b + 2 + c * 3;
    if (!(d[i + MIN] <= d[j + MIN])) d[i + MIN] = Number.isNaN(d[j + MIN]) ? d[i + MIN] : d[j + MIN];
    if (!(d[i + MAX] >= d[j + MAX])) d[i + MAX] = Number.isNaN(d[j + MAX]) ? d[i + MAX] : d[j + MAX];
    d[i + LAST] = d[j + LAST];
  }
  for (let k = FLOWS; k < COLS; k++) d[a + k] += d[b + k];
}

export class Series {
  /** With `span`, keeps only the last span ticks at a fixed width; otherwise keeps everything, coarser over time. */
  constructor(width = 1, span = 0) {
    this.width = width; this.span = span;
    this.rows = CAP * 2;
    this.d = new Float64Array(this.rows * COLS);
    this.n = 0;
  }
  at(i, col) { return this.d[i * COLS + col]; }
  value(i, channel, stat) { return this.d[i * COLS + 2 + channel * 3 + stat]; }

  push(row) {
    const at = this.n * COLS;
    if (this.n && row[0] < this.d[at - COLS + 1]) return; // never runs backwards
    this.d.set(row, at);
    if (this.n && Math.floor(this.d[at - COLS] / this.width) === Math.floor(row[0] / this.width)) fold(this.d, at - COLS, at);
    else this.n++;
    if (this.span) { if (this.n >= this.rows - 1) this.trim(); } else while (this.n > CAP) this.halve();
  }
  halve() {
    this.width *= 2;
    let out = 0;
    for (let i = 1; i < this.n; i++) {
      const a = out * COLS, b = i * COLS;
      if (Math.floor(this.d[a] / this.width) === Math.floor(this.d[b] / this.width)) fold(this.d, a, b);
      else { out++; if (out !== i) this.d.copyWithin(out * COLS, b, b + COLS); }
    }
    this.n = out + 1;
  }
  trim() {
    const from = this.start();
    this.d.copyWithin(0, from * COLS, this.n * COLS);
    this.n -= from;
  }
  /** First bucket inside the window. */
  start() {
    if (!this.span || !this.n) return 0;
    const t = this.at(this.n - 1, 1) - this.span;
    return this.find(t);
  }
  /** First bucket whose last tick is >= tick. */
  find(tick) {
    let lo = 0, hi = this.n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.at(m, 1) < tick) lo = m + 1; else hi = m; }
    return Math.max(0, lo);
  }
  /** Bucket whose last tick is closest to tick. */
  nearest(tick) {
    const i = this.find(tick);
    return i > 0 && tick - this.at(i - 1, 1) < this.at(i, 1) - tick ? i - 1 : i;
  }
  /** Births and deaths per minute of simulation time, over about a minute up to bucket i. */
  rates(i, s) {
    let j = i, births = 0, deaths = 0;
    const end = this.at(i, 1);
    for (; j >= 0; j--) {
      births += this.at(j, FLOWS + s * 2); deaths += this.at(j, FLOWS + s * 2 + 1);
      if (end - this.at(j, 0) >= PER_MINUTE) break;
    }
    const since = j > 0 ? this.at(j - 1, 1) : this.at(0, 0);
    const scale = end - since >= PER_MINUTE / 12 ? PER_MINUTE / (end - since) : 0;
    return [Math.round(births * scale), Math.round(deaths * scale)];
  }

  toJSON() {
    const rows = [];
    for (let i = this.start(); i < this.n; i++) {
      rows.push(Array.from(this.d.subarray(i * COLS, (i + 1) * COLS), (v) => (Number.isNaN(v) ? null : Math.round(v * 1000) / 1000)));
    }
    return { width: this.width, rows };
  }
  /** Rebuilds from untrusted data; throws if it does not make sense. */
  static from(json, span = 0) {
    const width = json?.width, rows = json?.rows;
    if (!(Number.isSafeInteger(width) && width > 0) || !Array.isArray(rows) || rows.length > CAP * 2 - 2) throw new Error('bad history');
    const s = new Series(width, span);
    let last = -1;
    rows.forEach((row, i) => {
      const flat = Array.isArray(row) && row.length === COLS
        && row.every((v, c) => (v === null ? c >= 2 && c < FLOWS : typeof v === 'number' && v >= 0 && v <= (c < 2 ? 1e12 : 1e6)));
      if (!flat || row[0] < last || row[1] < row[0]) throw new Error('bad history');
      last = row[1];
      s.d.set(row.map((v) => v ?? NaN), i * COLS);
      s.n++;
    });
    return s;
  }
}

/* ---- Saving and restoring, used by files.js ---- */

const mounted = new WeakMap(); // app -> { save, restore }
/** JSON-safe chart history of the current world. Call it as the 'save' reply arrives. */
export const exportHistory = (app) => mounted.get(app)?.save() ?? null;
/** Hands over history for the world about to load; it is applied on the matching 'ready', which otherwise clears the charts. */
export const queueHistory = (app, history, { seed, tick }) => mounted.get(app)?.queue({ history, seed, tick });

/* ---- View ---- */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false) node.setAttribute(k, v === true ? '' : v);
  node.append(...children);
  return node;
}
const SVG = 'http://www.w3.org/2000/svg';
const PATHS = {
  herbivore: 'M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z',
  predator: 'M6 1L11 10.5H1Z',
  disaster: 'M6 1L11 6L6 11L1 6Z',
  extinction: 'M2 2L10 10M10 2L2 10',
};
export function glyph(name, d = PATHS[name]) {
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('class', `glyph glyph-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** Round axis limits: at most three gridlines that a reader can hold in mind. */
function ticksFor(lo, hi) {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / 2, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * mag).find((s) => s >= raw * 0.999);
  const from = Math.floor(lo / step + 1e-9) * step, out = [];
  for (let v = from; ; v += step) { out.push(v); if (v >= hi - step * 1e-6 || out.length > 20) return out; }
}

const GUTTER = 36, RIGHT = 10, TOP = 12, BOTTOM = 4, AXIS = 18;

export function mountCharts(root, app) {
  let whole = new Series(), recent = new Series(RECENT_WIDTH, RECENT_TICKS), marks = [];
  let pending = null, range = 'whole', trait = 0;
  let cursor = null; // { tick } for keyboard and touch, plus { x } while a mouse hovers
  let last = null, timer = 0, drawnAt = -1e9, tableAt = -1e9, view = null, colors = null;
  const row = new Float64Array(COLS);

  /* -- structure -- */
  const rangeGroup = segmented('Time shown', [['whole', 'Whole run'], ['recent', `Last ${RECENT_TICKS / PER_MINUTE} min`]], range, (v) => { range = v; clearCursor(); render(); });
  const traitGroup = segmented('Trait', TRAITS.map((t, i) => [String(i), GENES[t].label]), '0', (v) => { trait = Number(v); render(); });
  const readout = el('p', { class: 'chart-when' });
  const pops = KINDS.map((k, s) => {
    const value = el('strong'), detail = el('span', { class: 'chart-detail' });
    const canvas = el('canvas', { 'aria-hidden': 'true' });
    return { value, detail, plot: plotBox(canvas), canvas, box: null, axis: s === 1, channels: [[countOf(s), s]],
      head: el('p', { class: 'chart-head' }, glyph(k.key), el('span', {}, k.name), value, detail) };
  });
  const traitValues = KINDS.map(() => el('strong'));
  const traitCanvas = el('canvas', { 'aria-hidden': 'true' });
  const traitView = { canvas: traitCanvas, plot: plotBox(traitCanvas), axis: true, channels: null, box: null };
  const plots = [...pops, traitView];
  const popFigure = el('div', { class: 'chart-figure' }, ...pops.flatMap((p) => [p.head, p.plot.el]));
  const traitFigure = el('div', { class: 'chart-figure' }, traitView.plot.el);
  const key = el('p', { class: 'chart-key' },
    el('span', {}, glyph('disaster'), 'Disaster'), el('span', {}, glyph('extinction'), 'Extinction'));
  key.hidden = true;
  const table = el('table'), details = el('details', { class: 'chart-table' }, el('summary', {}, 'Show values as a table'), table);

  root.replaceChildren(
    el('div', { class: 'data-title' }, el('h2', {}, 'Population'), rangeGroup),
    readout, popFigure, key,
    el('div', { class: 'data-title' }, el('h2', {}, 'Average traits')),
    traitGroup,
    el('p', { class: 'chart-head chart-legend' }, ...KINDS.flatMap((k, s) => [el('span', {}, glyph(k.key), k.name, traitValues[s])])),
    traitFigure, details,
  );

  function plotBox(canvas) {
    const line = el('i', { class: 'chart-cursor' }), empty = el('span', { class: 'chart-empty' });
    line.hidden = true; empty.hidden = true;
    return { line, empty, el: el('div', { class: 'chart-plot' }, canvas, line, empty) };
  }
  function segmented(label, options, selected, onPick) {
    const group = el('div', { class: 'data-segments', role: 'group', 'aria-label': label });
    for (const [value, text] of options) {
      const b = el('button', { type: 'button', 'aria-pressed': String(value === selected) }, text);
      b.addEventListener('click', () => {
        for (const other of group.children) other.setAttribute('aria-pressed', String(other === b));
        onPick(value);
      });
      group.append(b);
    }
    return group;
  }

  /* -- data -- */
  function reset() { whole = new Series(); recent = new Series(RECENT_WIDTH, RECENT_TICKS); marks = []; last = null; }
  function record(s) {
    row.fill(0); row[0] = row[1] = s.tick;
    KINDS.forEach(({ key: k }, sp) => {
      const st = s.stats[k];
      const put = (c, v) => row.fill(v, 2 + c * 3, 5 + c * 3);
      put(countOf(sp), st.count);
      TRAITS.forEach((t, i) => put(traitOf(i, sp), st.count ? st.traits[t] : NaN));
      row[FLOWS + sp * 2] = st.births; row[FLOWS + sp * 2 + 1] = st.deaths;
    });
    whole.push(row); recent.push(row);
    for (const e of s.events) {
      if (e.kind === 'disaster' || e.kind === 'extinction') addMark({ tick: e.tick, kind: e.kind, text: String(e.text).slice(0, 200) });
    }
    last = s;
  }
  function addMark(m) {
    marks.push(m);
    if (marks.length <= MAX_MARKS) return;
    // Over the limit: drop the disaster that sits closest after another mark, so the overall pattern stays.
    let drop = 1, gap = Infinity;
    for (let i = 1; i < marks.length - 1; i++) {
      const g = marks[i].tick - marks[i - 1].tick + (marks[i].kind === 'extinction' ? 1e12 : 0);
      if (g < gap) { gap = g; drop = i; }
    }
    marks.splice(drop, 1);
  }
  mounted.set(app, {
    save: () => ({ version: 1, whole: whole.toJSON(), recent: recent.toJSON(), marks: marks.slice() }),
    queue: (p) => { pending = p; },
  });
  function restore(h) {
    const a = Series.from(h.whole), b = Series.from(h.recent, RECENT_TICKS);
    if (h.version !== 1 || a.n > CAP || b.width !== RECENT_WIDTH || !Array.isArray(h.marks) || h.marks.length > MAX_MARKS) throw new Error('bad history');
    const m = h.marks.map((x) => {
      if (!Number.isSafeInteger(x?.tick) || !['disaster', 'extinction'].includes(x.kind) || typeof x.text !== 'string') throw new Error('bad history');
      return { tick: x.tick, kind: x.kind, text: x.text.slice(0, 200) };
    });
    whole = a; recent = b; marks = m;
  }

  app.on('ready', ({ seed, tick }) => {
    reset(); cursor = null;
    if (pending && pending.seed === seed && pending.tick === tick) {
      const { history } = pending;
      pending = null;
      if (history) try { restore(history); } catch { reset(); app.notify('The chart history in this save could not be read. The island itself loaded.', 'error'); }
    }
    drawnAt = tableAt = -1e9;
    render();
  });
  app.on('error', (e) => { if (e.during === 'load') pending = null; });
  app.on('snapshot', (s) => { record(s); schedule(); });

  /* -- drawing -- */
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = 0; render(); }, Math.max(0, REDRAW_MS - (performance.now() - drawnAt)));
  }
  function render() {
    if (document.hidden || !root.clientWidth || !root.checkVisibility?.()) return; // drawn when shown again
    drawnAt = performance.now();
    const css = getComputedStyle(root), get = (n) => css.getPropertyValue(n).trim();
    colors = { ink: get('--ink'), ink2: get('--ink-2'), rule: get('--rule'), surface: get('--surface'), species: [get('--herbivore'), get('--predator')], font: css.fontFamily };
    const series = range === 'whole' ? whole : recent;
    const from = series.start(), n = series.n;
    const t0 = n ? Math.max(series.at(from, 0), series.span ? series.at(n - 1, 1) - series.span : 0) : 0;
    view = { series, from, n, t0, t1: n ? Math.max(series.at(n - 1, 1), t0 + 1) : 1, marks: marks.filter((m) => m.tick >= t0) };
    traitView.channels = KINDS.map((_, s) => [traitOf(trait, s), s]);
    key.hidden = !view.marks.length;
    for (const p of plots) draw(p);
    showCursor();
    if (details.open && drawnAt - tableAt >= TABLE_MS) fillTable();
  }
  const xOf = (tick, w) => GUTTER + (tick - view.t0) / (view.t1 - view.t0) * (w - GUTTER - RIGHT);
  const tickOf = (x, w) => view.t0 + (x - GUTTER) / (w - GUTTER - RIGHT) * (view.t1 - view.t0);

  function draw(p) {
    const { series, from, n } = view, isTrait = p === traitView;
    const w = p.plot.el.clientWidth, h = p.plot.el.clientHeight, dpr = window.devicePixelRatio || 1;
    const { canvas } = p, W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    let lo = Infinity, hi = -Infinity;
    for (const [c] of p.channels) for (let i = from; i < n; i++) {
      const a = series.value(i, c, MIN), b = series.value(i, c, MAX);
      if (a < lo) lo = a; if (b > hi) hi = b;
    }
    const any = hi >= lo;
    p.plot.empty.hidden = n - from >= 2 && any;
    p.plot.empty.textContent = n - from < 2 ? (p === pops[1] ? '' : 'The chart starts when time runs.') : 'No creatures to measure in this period.';
    if (!any) { p.box = null; return; }
    if (isTrait) { // zoomed in to show evolution, but never so far that noise looks like a trend
      const gene = GENES[TRAITS[trait]], least = (gene.max - gene.min) * 0.12, pad = Math.max(0, least - (hi - lo)) / 2;
      lo = Math.max(0, lo - pad); hi += pad;
    } else { lo = 0; hi = Math.max(4, hi); }
    const ys = ticksFor(lo, hi), y0 = ys[0], y1 = ys.at(-1);
    const bottom = h - (isTrait ? AXIS + 14 : p.axis ? AXIS : BOTTOM), yOf = (v) => bottom - (v - y0) / (y1 - y0) * (bottom - TOP);
    p.box = { w, yOf };

    g.font = `11px ${colors.font}`; g.lineWidth = 1; g.textBaseline = 'middle'; g.textAlign = 'right';
    const digits = Math.max(0, Math.min(3, -Math.floor(Math.log10(ys[1] - ys[0]) + 1e-9) + (/[^0]5$/.test((ys[1] - ys[0]).toPrecision(2)) ? 1 : 0)));
    for (const v of ys) {
      const y = Math.round(yOf(v)) + 0.5;
      g.strokeStyle = colors.rule; g.globalAlpha = v === y0 ? 1 : 0.55;
      g.beginPath(); g.moveTo(GUTTER, y); g.lineTo(w - RIGHT, y); g.stroke();
      g.globalAlpha = 1; g.fillStyle = colors.ink2;
      g.fillText(isTrait ? v.toFixed(digits) : v.toLocaleString('en'), GUTTER - 6, y);
    }
    if (p.axis) {
      const y = h - 6;
      g.textAlign = 'left'; g.fillText(formatTime(view.t0), GUTTER, y);
      g.textAlign = 'right'; g.fillText(formatTime(view.t1), w - RIGHT, y);
      if (view.t1 - view.t0 >= 4 * TICKS_PER_SECOND) { g.textAlign = 'center'; g.fillText(formatTime((view.t0 + view.t1) / 2), (GUTTER + w - RIGHT) / 2, y); }
    }
    drawMarks(g, w, bottom);

    const ends = [], inked = []; // inked: [x, top, bottom] of the lines near the right edge, where labels go
    for (const [c, s] of p.channels) {
      g.strokeStyle = g.fillStyle = colors.species[s];
      g.lineWidth = 1.75; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      let pen = false, px = -1, first = 0, min = 0, max = 0, end = 0, x = 0, lone = 0;
      const flush = () => { // one pixel column: enter, both extremes, leave
        if (px < 0) return;
        if (pen) { g.lineTo(x, yOf(first)); lone++; } else { g.moveTo(x, yOf(first)); pen = true; lone = 0; }
        if (max > min) {
          const rising = end >= first;
          g.lineTo(x, yOf(rising ? min : max)); g.lineTo(x, yOf(rising ? max : min)); g.lineTo(x, yOf(end)); lone++;
        }
        if (isTrait && x > w - 90) inked.push([x, yOf(max), yOf(min)]);
        px = -1;
      };
      for (let i = from; i < n; i++) {
        const v = series.value(i, c, LAST), a = series.value(i, c, MIN), b = series.value(i, c, MAX);
        const at = xOf(Math.max(series.at(i, 1), view.t0), w), col = Math.round(at);
        if (Number.isNaN(a)) { flush(); if (pen && !lone) dot(g, x, yOf(end)); pen = false; continue; }
        if (col !== px) { flush(); px = col; x = at; first = Number.isNaN(v) ? b : v; min = a; max = b; end = first; } else {
          if (a < min) min = a; if (b > max) max = b; if (!Number.isNaN(v)) end = v;
        }
      }
      flush();
      if (pen && !lone) dot(g, x, yOf(end));
      g.stroke();
      const v = series.value(n - 1, c, LAST);
      if (!Number.isNaN(v)) ends.push({ s, v, x: xOf(series.at(n - 1, 1), w), y: yOf(v) });
    }
    for (const e of ends) shape(g, e.s, e.x, e.y);
    if (isTrait && n - from >= 2) labelEnds(g, ends, inked, h - AXIS);
  }
  function dot(g, x, y) { g.fillRect(x - 1, y - 1, 2, 2); }
  function shape(g, s, x, y) {
    g.beginPath();
    if (s) { g.moveTo(x, y - 5); g.lineTo(x + 4.8, y + 3.6); g.lineTo(x - 4.8, y + 3.6); g.closePath(); } else g.arc(x, y, 3.8, 0, 7);
    g.lineWidth = 3; g.strokeStyle = colors.surface; g.stroke(); g.fillStyle = colors.species[s]; g.fill();
  }
  /** Names each line beside its end, only where that covers no data; the legend above always names both. */
  function labelEnds(g, ends, inked, floor) {
    const placed = [];
    g.textAlign = 'right'; g.fillStyle = colors.ink;
    for (const e of [...ends].sort((a, b) => a.y - b.y)) {
      const text = KINDS[e.s].one, right = e.x + 5, left = right - g.measureText(text).width - 3;
      const free = (y) => y >= 17 && y <= floor
        && !inked.some(([x, top, low]) => x >= left && low > y - 7 && top < y + 7)
        && !ends.some((o) => Math.abs(o.y - y) < 11) && !placed.some((o) => Math.abs(o - y) < 13);
      const y = (placed.length ? [e.y + 13, e.y - 12] : [e.y - 12, e.y + 13]).find(free);
      if (y === undefined) continue;
      g.fillText(text, right, y);
      placed.push(y);
    }
  }
  function drawMarks(g, w, bottom) {
    let lastX = { disaster: -99, extinction: -99 };
    for (const m of view.marks) {
      const x = xOf(m.tick, w);
      if (x - lastX[m.kind] < 7) continue; // the table and readout still list it
      lastX[m.kind] = x;
      const px = Math.round(x) + 0.5;
      g.strokeStyle = colors.ink2; g.lineWidth = 1; g.globalAlpha = 0.45;
      g.beginPath(); g.moveTo(px, 11); g.lineTo(px, bottom); g.stroke(); g.globalAlpha = 1;
      g.beginPath();
      if (m.kind === 'disaster') { g.moveTo(px, 1); g.lineTo(px + 4.5, 5.5); g.lineTo(px, 10); g.lineTo(px - 4.5, 5.5); g.closePath(); g.fillStyle = colors.ink2; g.fill(); } else {
        g.lineWidth = 2; g.strokeStyle = colors.ink;
        g.moveTo(px - 3.5, 2); g.lineTo(px + 3.5, 9); g.moveTo(px + 3.5, 2); g.lineTo(px - 3.5, 9); g.stroke();
      }
    }
  }

  /* -- readout and crosshair: plain DOM, so moving it never redraws a chart -- */
  const fmt = (v) => v.toLocaleString('en');
  const fmtTrait = (v) => (Number.isNaN(v) ? 'none' : v.toFixed(2));
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function showCursor() {
    if (!view) return;
    const { series, from, n } = view;
    const on = cursor && n - from >= 2;
    if (on && cursor.x != null) cursor.tick = tickOf(cursor.x, pops[0].plot.el.clientWidth);
    const i = !n ? -1 : on ? Math.max(from, series.nearest(cursor.tick)) : n - 1;
    const tick = i < 0 ? 0 : series.at(i, 1);
    const near = on ? view.marks.filter((m) => Math.abs(xOf(m.tick, 340) - xOf(tick, 340)) <= 4) : [];
    setText(readout, i < 0 ? 'Now' : on ? `At ${formatTime(tick)}${near.length ? `: ${near.at(-1).text}${near.length > 1 ? ` (+${near.length - 1} more)` : ''}` : ''}` : `Now, ${formatTime(tick)}`);
    readout.classList.toggle('is-past', !!on);
    const said = [formatTime(tick)];
    pops.forEach((p, s) => {
      if (i < 0) { setText(p.value, '0'); setText(p.detail, ''); return; }
      const a = series.value(i, countOf(s), MIN), b = series.value(i, countOf(s), MAX), v = series.value(i, countOf(s), LAST);
      const [born, died] = series.rates(i, s);
      setText(p.value, on && b - a > Math.max(2, b * 0.02) ? `${fmt(a)}\u2013${fmt(b)}` : fmt(v)); // a wide bucket is a range, so say so
      setText(p.detail, series.at(i, 1) - series.at(0, 0) < PER_MINUTE / 12 ? '' : `${fmt(born)} born, ${fmt(died)} died per min`);
      said.push(`${p.value.textContent} ${KINDS[s].name.toLowerCase()}`);
    });
    const traits = KINDS.map((_, s) => (i < 0 ? 'none' : fmtTrait(series.value(i, traitOf(trait, s), LAST))));
    traits.forEach((t, s) => setText(traitValues[s], t));
    const name = GENES[TRAITS[trait]].label.toLowerCase();
    const events = near.map((m) => m.text).slice(-2);
    popSlider(popFigure, 'Population over time', [...said, ...events].join(', '), tick);
    popSlider(traitFigure, `Average ${name} over time`, [said[0], ...KINDS.map((k, s) => `${k.name.toLowerCase()} ${traits[s]}`), ...events].join(', '), tick);
    for (const p of plots) {
      p.plot.line.hidden = !on || !p.box;
      if (on && p.box) p.plot.line.style.transform = `translateX(${xOf(Math.max(tick, view.t0), p.box.w)}px)`;
    }
  }
  function popSlider(node, label, text, tick) {
    const set = (k, v) => { if (node.getAttribute(k) !== String(v)) node.setAttribute(k, v); };
    set('aria-label', label);
    // A focused slider speaks on every change, so while it only follows the live run its value is left alone.
    if (document.activeElement === node && !cursor && node.hasAttribute('aria-valuetext')) return;
    set('aria-valuemin', Math.floor(view.t0)); set('aria-valuemax', Math.floor(view.t1)); set('aria-valuenow', Math.floor(tick)); set('aria-valuetext', text);
  }
  function clearCursor() { if (cursor) { cursor = null; showCursor(); } }

  for (const figure of [popFigure, traitFigure]) {
    figure.tabIndex = 0;
    figure.setAttribute('role', 'slider');
    figure.setAttribute('aria-label', 'Chart');
    const move = (e) => {
      if (!view) return;
      const box = figure.querySelector('.chart-plot').getBoundingClientRect();
      const x = Math.min(box.width - RIGHT, Math.max(GUTTER, e.clientX - box.left));
      cursor = e.pointerType === 'mouse' ? { x } : { tick: tickOf(x, box.width) }; // a tap stays on its moment
      showCursor();
    };
    figure.addEventListener('pointerdown', move);
    figure.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) move(e); });
    figure.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') clearCursor(); });
    figure.addEventListener('blur', clearCursor);
    figure.addEventListener('keydown', (e) => {
      if (!view || view.n - view.from < 2 || e.ctrlKey || e.metaKey || e.altKey) return;
      const { series, from, n } = view, step = Math.max(1, Math.round((n - from) / 100)) * (e.shiftKey ? 10 : 1);
      const i = cursor ? Math.max(from, series.nearest(cursor.tick)) : n - 1;
      const to = { ArrowLeft: i - step, ArrowDown: i - step, ArrowRight: i + step, ArrowUp: i + step, PageDown: i - step * 10, PageUp: i + step * 10, Home: from, End: n - 1 }[e.key];
      if (e.key === 'Escape' && cursor) clearCursor();
      else if (to === undefined) return;
      else { cursor = { tick: series.at(Math.min(n - 1, Math.max(from, to)), 1) }; showCursor(); }
      e.preventDefault(); e.stopPropagation(); // the map also listens for arrows
    });
  }
  document.addEventListener('pointerdown', (e) => { if (cursor && !popFigure.contains(e.target) && !traitFigure.contains(e.target)) clearCursor(); });

  /* -- table: the same numbers as text -- */
  function fillTable() {
    if (!view) return;
    tableAt = performance.now();
    const { series, from, n } = view, name = GENES[TRAITS[trait]].label.toLowerCase();
    const th = (t, scope) => el('th', { scope }, t);
    const rows = [];
    const count = Math.min(TABLE_ROWS, n - from);
    for (let k = 0; k < count; k++) {
      const i = count < 2 ? n - 1 : Math.round(n - 1 - k * (n - 1 - from) / (count - 1)); // newest first
      rows.push(el('tr', {}, th(formatTime(series.at(i, 1)), 'row'),
        ...KINDS.map((_, s) => el('td', {}, fmt(series.value(i, countOf(s), LAST)))),
        ...KINDS.map((_, s) => el('td', {}, fmtTrait(series.value(i, traitOf(trait, s), LAST))))));
    }
    const peak = (s) => { let m = 0; for (let i = from; i < n; i++) m = Math.max(m, series.value(i, countOf(s), MAX)); return m; };
    table.replaceChildren(
      el('caption', {}, `Peak: ${KINDS.map((k, s) => `${fmt(peak(s))} ${k.name.toLowerCase()}`).join(', ')}. ${view.marks.length ? `Events: ${view.marks.slice(-6).map((m) => `${formatTime(m.tick)} ${m.text}`).join(' ')}` : 'No disasters or extinctions.'}`),
      el('thead', {}, el('tr', {}, th('Time', 'col'), ...KINDS.map((k) => th(k.name, 'col')), ...KINDS.map((k) => th(`${k.one} ${name}`, 'col')))),
      el('tbody', {}, ...rows));
  }
  details.addEventListener('toggle', () => { if (details.open) fillTable(); });
  traitGroup.addEventListener('click', () => { if (details.open) fillTable(); });
  rangeGroup.addEventListener('click', () => { if (details.open) fillTable(); });

  new ResizeObserver(() => render()).observe(root);
  document.addEventListener('visibilitychange', render);
}
