// Selected-creature panel. Nodes are built once and updated in place (about 20 times a second).
import { GENES, TRAITS, SPECIES_NAMES, STATE_NAMES } from '../constants.js';
import { ICONS, formatTime, setText } from './controls.js';

const ROWS = 7; // the creature plus up to six ancestors
const SHORT = { speed: 'Speed', size: 'Size', vision: 'Vision', metabolism: 'Metab.' };
const RELATION = ['This one', 'Parent'];
const relation = (i) => RELATION[i] ?? `${i} back`;
const frac = (gene, v) => Math.min(1, Math.max(0, (v - GENES[gene].min) / (GENES[gene].max - GENES[gene].min)));
const fmt = (gene, v) => v.toFixed(gene === 'vision' ? 1 : 2);
const pct = (v) => { const n = Math.round(v * 100); return n > 0 ? `+${n}%` : n < 0 ? `\u2212${-n}%` : '0%'; };
// Gene hue to the palette hue used by src/render/sprites.js.
const KNOTS = [29, 108, 142, 195, 262, 328, 389];
const mapHue = (hue) => {
  const h = ((hue % 360) + 360) % 360 / 60, i = Math.floor(h);
  return (KNOTS[i] + (KNOTS[i + 1] - KNOTS[i]) * (h - i)).toFixed(1);
};

export function mountInspector(el, app, renderer) {
  el.innerHTML = `
    <div class="empty">
      <h2>Creatures</h2>
      <p>Click a creature on the map to see its genes, how it compares with its species, and who it came from.</p>
      <div class="show-one">
        <button type="button" data-find="0">${ICONS.species[0]}<span>Show a herbivore</span></button>
        <button type="button" data-find="1">${ICONS.species[1]}<span>Show a predator</span></button>
      </div>
      <p>Herbivores eat plants. Predators hunt herbivores. Children inherit genes with small changes, so watch what spreads.</p>
    </div>
    <div class="creature" hidden>
      <header>
        <span class="mark">${ICONS.species.join('')}</span>
        <div><h2></h2><p class="doing"></p></div>
        <button type="button" class="follow" aria-pressed="false">Follow</button>
        <button type="button" class="icon-only deselect" aria-label="Deselect" title="Deselect (Escape)">${ICONS.close}</button>
      </header>
      <p class="death" role="status"></p>
      <dl class="vitals">
        <div><dt>Energy</dt><dd class="energy"></dd><div class="bar"><i></i></div></div>
        <div><dt>Age</dt><dd class="age"></dd><div class="bar"><i></i></div></div>
        <div><dt>Generation</dt><dd class="generation"></dd></div>
        <div><dt>Children</dt><dd class="children"></dd></div>
      </dl>
      <div class="genes">
        <h3>Genes <span class="legend"><i></i>Species average</span></h3>
        ${TRAITS.map((g) => `<div class="gene" data-gene="${g}"><span>${GENES[g].label}</span>
          <div class="bar"><i></i><b></b></div><span class="num"></span><span class="num diff"></span></div>`).join('')}
        <div class="gene" data-gene="hue"><span>${GENES.hue.label}</span><div class="chip"></div><span class="num"></span><span></span></div>
      </div>
      <div class="ancestry">
        <h3>Ancestry</h3>
        <p class="founder">One of the first of its line, with no recorded parents.</p>
        <table>
          <thead><tr><td></td>${TRAITS.map((g) => `<th scope="col" title="${GENES[g].label}">${SHORT[g]}</th>`).join('')}</tr></thead>
          <tbody>${Array.from({ length: ROWS }, () => `<tr><th scope="row"><span></span><small></small></th>${TRAITS.map(() => '<td></td>').join('')}</tr>`).join('')}</tbody>
          <tfoot><tr><th scope="row">Total change</th>${TRAITS.map(() => '<td></td>').join('')}</tr></tfoot>
        </table>
      </div>
    </div>`;
  const $ = (s, from = el) => from.querySelector(s);
  const empty = $('.empty'), card = $('.creature');
  const title = $('h2', card), doing = $('.doing'), death = $('.death'), follow = $('.follow');
  const vital = Object.fromEntries(['energy', 'age', 'generation', 'children'].map((k) => [k, $(`.${k}`)]));
  const energyBar = $('.energy + .bar i'), ageBar = $('.age + .bar i');
  const genes = Object.fromEntries([...el.querySelectorAll('.gene')].map((row) => [row.dataset.gene,
    { fill: $('.bar i', row), avg: $('.bar b', row), num: $('.num', row), diff: $('.diff', row), chip: $('.chip', row) }]));
  const rows = [...el.querySelectorAll('tbody tr')].map((tr) => ({ tr, name: $('span', tr), gen: $('small', tr), cells: [...tr.querySelectorAll('td')] }));
  const totals = [...el.querySelectorAll('tfoot td')];
  const finders = [...el.querySelectorAll('[data-find]')];
  const scale = (node, v) => { const t = `scaleX(${v.toFixed(3)})`; if (node.style.transform !== t) node.style.transform = t; };
  const hide = (node, on) => { if (node.hidden !== on) node.hidden = on; };

  finders.forEach((b) => {
    b.onclick = () => {
      const c = app.latest?.creatures;
      const found = [];
      if (c) for (let i = 0; i < c.id.length; i++) if (c.species[i] === +b.dataset.find) found.push(i);
      if (!found.length) return app.notify(`No ${SPECIES_NAMES[b.dataset.find].toLowerCase()}s are alive. Use Spawn to add one.`);
      const i = found[Math.floor(Math.random() * found.length)];
      app.set({ selectedId: c.id[i] });
      renderer.centerOn(c.x[i], c.y[i], true);
      follow.focus({ preventScroll: true });
    };
  });
  follow.onclick = () => app.set({ followId: app.state.followId === null ? app.state.selectedId : null });
  $('.deselect').onclick = () => { app.set({ selectedId: null }); finders[0].focus({ preventScroll: true }); };

  let last = null; // last creature shown
  function show(c) {
    last = c;
    hide(empty, true); hide(card, false);
    const name = SPECIES_NAMES[c.species];
    setText(title, `${name} ${c.id}`);
    if (card.dataset.species !== String(c.species)) card.dataset.species = c.species;
    card.classList.toggle('dead', !c.alive);
    setText(doing, c.alive ? STATE_NAMES[c.state] ?? '' : 'Dead');
    setText(death, c.alive ? '' : `${c.causeOfDeath ? `Cause of death: ${c.causeOfDeath}` : 'Cause of death unknown'}. Lived ${formatTime(c.age)}.`);
    follow.disabled = !c.alive;
    if (!c.alive && app.state.followId === c.id) app.set({ followId: null });

    setText(vital.energy, `${Math.round(c.energy * 100)}%`);
    scale(energyBar, Math.min(1, Math.max(0, c.energy)));
    setText(vital.age, `${formatTime(c.age)} of ${formatTime(c.maxAge)}`);
    scale(ageBar, Math.min(1, c.age / c.maxAge || 0));
    setText(vital.generation, String(c.generation));
    setText(vital.children, String(c.children));

    const hue = Math.round(c.genes.hue);
    setText(genes.hue.num, `${hue}\u00b0`);
    const color = c.species ? `oklch(0.53 0.155 ${mapHue(hue)})` : `oklch(0.60 0.105 ${mapHue(hue)})`; // as drawn on the map
    if (genes.hue.chip.dataset.c !== color) genes.hue.chip.style.background = genes.hue.chip.dataset.c = color;
    for (const g of TRAITS) { setText(genes[g].num, fmt(g, c.genes[g])); scale(genes[g].fill, frac(g, c.genes[g])); }
    showAverage();

    const line = [{ id: c.id, generation: c.generation, genes: c.genes }, ...(c.ancestors ?? [])].slice(0, ROWS);
    hide($('.founder'), line.length > 1);
    hide($('table'), line.length < 2);
    rows.forEach((row, i) => {
      const it = line[i];
      hide(row.tr, !it);
      if (!it) return;
      setText(row.name, relation(i));
      setText(row.gen, `Gen ${it.generation}`);
      const older = line[i + 1];
      TRAITS.forEach((g, k) => {
        const d = older ? (it.genes[g] - older.genes[g]) / older.genes[g] : 0;
        const dir = d > 0.005 ? 'up' : d < -0.005 ? 'down' : '';
        const cell = row.cells[k];
        setText(cell, fmt(g, it.genes[g]));
        if (cell.className !== dir) {
          cell.className = dir;
          cell.title = dir === 'up' ? 'Higher than its parent' : dir === 'down' ? 'Lower than its parent' : '';
        }
      });
    });
    const first = line[line.length - 1];
    TRAITS.forEach((g, k) => setText(totals[k], pct((c.genes[g] - first.genes[g]) / first.genes[g])));
  }

  function showAverage() {
    if (!last || !app.latest) return;
    const stats = app.latest.stats[last.species ? 'predator' : 'herbivore'];
    for (const g of TRAITS) {
      const avg = stats.traits[g], known = stats.count > 0 && avg > 0;
      hide(genes[g].avg, !known);
      const left = `${(frac(g, avg || 0) * 100).toFixed(1)}%`;
      if (known && genes[g].avg.style.left !== left) genes[g].avg.style.left = left;
      setText(genes[g].diff, known ? pct(last.genes[g] / avg - 1) : '');
    }
  }
  function clear() { last = null; hide(card, true); hide(empty, false); }

  app.on('inspect', ({ id, creature }) => {
    if (id !== app.state.selectedId || id === null) return;
    if (creature) show(creature);
    else { app.set({ selectedId: null }); app.notify('That creature is no longer on the island.'); }
  });
  app.on('state', (s) => {
    if ('selectedId' in s) {
      if (s.selectedId === null) { clear(); app.set({ followId: null }); }
      else if (app.state.followId !== null) app.set({ followId: s.selectedId });
    }
    if ('followId' in s) {
      follow.setAttribute('aria-pressed', String(s.followId !== null));
      setText(follow, s.followId !== null ? 'Following' : 'Follow');
    }
  });
  app.on('ready', clear);
}
