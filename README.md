<img src="assets/icon.svg" width="64" height="64" alt="">

# Terrarium

An island ecosystem that evolves in your browser. Herbivores graze, predators hunt, and children inherit
their parents' genes with small changes. Watch what spreads, or step in with terrain, food and disasters.

## Run it

You need [uv](https://docs.astral.sh/uv/) or Python 3. There is nothing else to install or build.

```sh
uv run serve.py
```

Then open http://localhost:8000. With plain Python, use `python serve.py`. Add `?seed=abc` to the address to
open a particular island: the same seed always gives the same one.

## What you can do

- Click a creature to see its genes, energy, age and ancestors, and follow it around.
- Paint terrain, drop food and spawn creatures.
- Trigger a drought, plague or meteor.
- Follow populations and average traits in the charts, and events in the log.
- Run at up to 16x, and save, load, export or import islands. Saves stay in your browser.

Click `?` in the top bar for keyboard shortcuts.

## How it is built

Plain JavaScript modules, Canvas 2D and a Web Worker, with no dependencies.

| Folder | Contents |
|---|---|
| `src/sim/` | The simulation: deterministic, no browser code. Balance settings are in `params.js` |
| `src/worker.js` | Runs the simulation off the main thread |
| `src/render/` | The map, creatures and camera |
| `src/ui/` | Controls, inspector, charts, event log and saves |
| `docs/CONTRACT.md` | How the modules fit together |
| `tools/browser.py` | Headless browser checks (Windows) |
| `tests/` | Automated tests and a longer balance check |

## Test it

```sh
uv run tests/run.py
```

This takes about 20 seconds and needs Windows with Edge or Chrome. For population balance over many islands, start
the server and open http://localhost:8000/tests/balance.html.

Created in [T3 Code](https://t3.codes).
