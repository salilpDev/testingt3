import { createApp } from './app.js';
import { createRenderer } from './render/renderer.js';
import { mountControls } from './ui/controls.js';
import { mountInspector } from './ui/inspector.js';
import { mountInput } from './ui/input.js';
import { mountCharts } from './ui/charts.js';
import { mountLog } from './ui/log.js';
import { mountFiles } from './ui/files.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);

async function start() {
  const worker = query.has('mock')
    ? (await import('./mock.js')).createMockWorker()
    : new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const app = createApp(worker);
  const renderer = createRenderer($('map'), app);

  mountControls({ topbar: $('topbar'), tools: $('tools') }, app, renderer);
  mountInspector($('inspector'), app, renderer);
  mountInput($('map'), app, renderer);
  mountCharts($('charts'), app);
  mountLog($('log'), app, renderer);
  mountFiles($('files'), app);

  app.on('snapshot', (s) => renderer.update(s));
  new ResizeObserver(() => renderer.resize()).observe($('stage'));
  renderer.resize();
  const frame = (now) => { renderer.frame(now); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);

  window.terrarium = { app, renderer }; // handy for debugging and tests
  app.newWorld(query.get('seed') || Math.random().toString(36).slice(2, 8));
}
start();
