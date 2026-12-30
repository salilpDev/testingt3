# Terrarium

Terrarium is an evolving island ecosystem that runs in your browser. Herbivores graze, predators hunt them, and
children inherit their parents' genes with small random changes. Nothing tells the animals what to become. The ones
that find food, escape and breed pass their genes on, and you can watch the population change as they do.

You can leave an island alone, or step in: reshape the land, add food and creatures, or set off a disaster and see
who recovers.

## Run it

You need [uv](https://docs.astral.sh/uv/) or Python 3. There is nothing else to install or build.

```sh
uv run serve.py
```

Then open http://localhost:8000. With plain Python, use `python serve.py`.

## What you can do

- **Explore islands.** Every island grows from a seed. Add one to the address, such as `?seed=abc`, to visit a
  particular island: the same seed always gives the same starting world.
- **Follow a life.** Click a creature to see its genes, energy, age and ancestors, and how it compares with its species.
- **Change the world.** Paint water, sand, grass, forest or rock, grow food, and add herbivores or predators.
- **Test it.** Start a drought, or aim a plague or meteor.
- **Watch the trends.** Charts track both populations and their average traits, and a log records booms, crashes,
  disasters and extinctions.
- **Control time.** Pause, advance one step, or run at up to 16x.
- **Keep islands.** Save them in your browser, or export them to a file and import them again. Refreshing the page
  starts a new island, so save first.

Click `?` in the top bar for keyboard shortcuts.

## How evolution works

Each creature has five inherited genes. Four of them involve a tradeoff:

| Gene | Helps | Costs |
|---|---|---|
| Speed | Catching prey or escaping | Much more energy as it rises |
| Size | Stores more energy, and wins more hunts | Needs more food |
| Vision | Spots food, mates and danger sooner | A little energy all the time |
| Metabolism | Eats faster | Burns energy faster |
| Color | Nothing: it drifts, so you can see family lines | Nothing |

The land matters too. Forest hides prey, rock slows everyone down, and water splits populations apart. Predators stop
hunting when they are full, and herbivores stop breeding where it is crowded, which helps keep the two in balance.

## How it is built

Plain JavaScript modules, Canvas 2D and a Web Worker, with no dependencies and no build step. The simulation is
deterministic: a saved island carries on exactly as it would have without the save.

| Path | Contents |
|---|---|
| `src/sim/` | The simulation. Balance settings are in `params.js` |
| `src/worker.js` | Runs the simulation in the background, so the page stays smooth |
| `src/render/` | The map, creatures and camera |
| `src/ui/` | Controls, inspector, charts, event log and saves |
| `tests/` | Automated tests and a longer balance check |
| `tools/browser.py` | Headless browser driver used by the tests |
| `docs/CONTRACT.md` | How the modules fit together |

## Test it

```sh
uv run tests/run.py
```

This takes about 20 seconds and needs Windows with Edge or Chrome. To check population balance over many islands,
start the server and open http://localhost:8000/tests/balance.html.
