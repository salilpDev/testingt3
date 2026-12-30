# Terrarium: module contract

An evolving island ecosystem. Plain JS ES modules, Canvas 2D, a module Web Worker. **No dependencies, no build step, no network requests, no Node.**
Read `src/constants.js`, `src/app.js`, `src/main.js`, `index.html`, `src/ui/tokens.css`. `src/mock.js` is a working example of the protocol.
Coordinates are tile units, floats: x in [0,192), y in [0,128), y down. Grids are row-major `y*W+x`. Heading is in radians.

## Ownership
| Area | Files |
|---|---|
| Integrator (do not edit) | index.html, serve.py, src/main.js, src/app.js, src/constants.js, src/mock.js, src/ui/tokens.css, src/ui/confirm.js, docs/CONTRACT.md |
| Simulation | src/sim/*, src/worker.js |
| Rendering | src/render/* |
| Interface | styles.css, src/ui/controls.js, src/ui/inspector.js, src/ui/input.js |
| Data | src/ui/data.css, src/ui/charts.js, src/ui/log.js, src/ui/files.js, src/storage.js |
| Testing | tests/* |

Edit only your files. If the contract blocks you, work around it and say so in your report.

## Main -> worker
- `{type:'init', seed:string}`; `{type:'load', save}`; `{type:'speed', speed}` (0 pauses; survives init/load); `{type:'step', n?}`
- `{type:'inspect', id|null}`: sends an `inspect` now and with every later snapshot until changed
- `{type:'tool', tool:'terrain'|'food'|'spawn', x, y, radius, terrain?, species?}`: works while paused and snapshots at once. Spawn adds one creature.
- `{type:'disaster', kind:'drought'|'plague'|'meteor', x?, y?}`: random land location if omitted
- `{type:'save', requestId}`

## Worker -> main
- `{type:'ready', seed, tick}`: after init/load, before its first snapshot
- `{type:'snapshot', ...}`: at most ~20 per second whatever the speed
  - `tick, count, tps` (achieved ticks/s), `drought` (0..1 severity)
  - `creatures: {id:Uint32Array, species:Uint8Array, x, y, heading, size, energy(0..1), hue: Float32Array, state:Uint8Array}`, each of length count
  - `food: Uint8Array(W*H)`, 0..255
  - `terrain: Uint8Array(W*H) | null`, non-null after init/load and whenever changed; `terrainVersion: int`
  - `stats: {herbivore, predator}`, each `{count, generation(avg), births, deaths (both since last snapshot), traits:{speed,size,vision,metabolism}(averages)}`
  - `events: [{tick, kind:'info'|'boom'|'crash'|'extinction'|'disaster'|'milestone', text, x?, y?, disaster?, radius?}]`, new since last snapshot
- `{type:'inspect', id, creature|null}`: creature is `{id, species, alive, x, y, genes, energy(0..1), age, maxAge, state, generation, children, causeOfDeath:string|null, ancestors:[{id,generation,genes}] nearest first, max 6}`. A selected creature that dies is still reported with alive:false.
- `{type:'save', requestId, save}`: JSON-safe plain object with `version, seed, tick`
- `{type:'error', message, during}`: `during` is the type of the message that failed, or null

## Module exports
- `src/sim/world.js` (pure, no DOM/worker/Math.random/Date):
  `createWorld({seed, params?})`, `loadWorld(save)` (throws a readable Error on invalid data). World: `tick, seed, step(), snapshot({full?}), applyTool(msg), disaster(msg), inspect(id), serialize()`.
  `src/sim/params.js` exports `DEFAULT_PARAMS`, every balance number in one place; `params` overrides them shallowly.
  Same seed + same commands at same ticks = identical worlds. Save at tick T, load, run N more = identical to never saving.
- `src/render/renderer.js`: `createRenderer(canvas, app)` returns `{update(snapshot), frame(now), resize(), screenToWorld(clientX, clientY)->{x,y}, pick(clientX, clientY)->id|null, panBy(dxCss, dyCss), zoomAt(clientX, clientY, factor), centerOn(x, y, close?), fit(), setCursor({x,y,radius}|null), follow(id|null)}`
- `src/ui/controls.js`: `mountControls({topbar, tools}, app, renderer)`
- `src/ui/inspector.js`: `mountInspector(el, app, renderer)`
- `src/ui/input.js`: `mountInput(canvas, app, renderer)`: pointer, wheel, touch, keyboard
- `src/ui/charts.js`: `mountCharts(el, app)`; `src/ui/log.js`: `mountLog(el, app, renderer)`; `src/ui/files.js`: `mountFiles(el, app)`

App events for `app.on`: `replace` (the island is about to be replaced), `ready`, `snapshot`, `inspect`, `save`, `error`, `state` (changed keys only), `notify` ({text, kind}; Interface shows the toast). Reset per-world UI on `ready`. Use `app.set`, `app.newWorld`, `app.loadWorld`, not raw messages for those.

## Look
A nautical chart brought to life: buff land, blue shoals with depth contours, magenta annotations. The map is the hero; the chrome is quiet, flat and compact. Use the tokens. Accent marks selection, focus and active controls only. Species: `--herbivore`, `--predator`, and also differ by shape. No gradients on chrome, no emoji, no shadows on every box. Sentence case. Tabular numerals for changing numbers. Visible focus, 40px touch targets on coarse pointers, respects prefers-reduced-motion. Must work at 1440x900 and 390x844.

## Running and checking
Use `uv run`, because plain `python` may be the Microsoft Store placeholder on Windows. `uv run serve.py PORT` then open `/?mock=1&seed=abc` (mock) or `/?seed=abc` (real). Use your assigned port. No Node: check with headless Edge through Bash:

```sh
uv run tools/browser.py "http://localhost:PORT/?mock=1&seed=abc" --size 1440x900 --wait 3 --eval "return terrarium.app.latest.count" --shot "C:/path/to/scratch/shot.png"
```

`--eval` is an async function body, repeatable, run in order with `--shot`. Add `--size 390x844 --mobile` for phones. It prints console output and page errors, and exits 1 on any page error. View screenshots with Read. Any scratch page can `import` modules directly. Save screenshots and scratch files in your scratchpad, not the repo; a temporary test page in the repo must be named `_tmp-<area>*.html` and deleted before you finish. Start servers in the background and stop your own when done.
