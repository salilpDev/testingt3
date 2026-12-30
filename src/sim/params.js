// Every balance number lives here. Species pairs are [herbivore, predator].
// Rates are per tick (20 ticks = 1 second at 1x). Distances are tiles.
export const DEFAULT_PARAMS = Object.freeze({
  // Founders
  founderHerbivores: 700,
  founderPredators: 70,
  founderVariation: 0.18, // relative spread of founder genes

  // Vegetation (food is 0..255 per tile)
  grassMax: 240,
  forestMax: 150,
  grassGrowth: 0.23,
  forestGrowth: 0.1,
  growthFloor: 0.22,       // regrowth of a bare tile, relative to a half-grown one
  foodEnergy: 0.09,        // energy per unit of food eaten
  biteRate: 5,             // food eaten per tick by a size 1, metabolism 1 herbivore
  biteMin: 22,             // stop grazing a tile below this

  // Movement: tiles per tick for speed gene 1
  moveScale: 0.055,
  sandSpeed: 0.85,
  forestSpeed: 0.8,
  rockSpeed: 0.45,
  sprint: 1.45,
  predatorSpeed: 1.3,     // predators are built to run

  // Energy. Capacity is energyCap * body size.
  energyCap: 100,
  baseBurn: 0.026,         // * metabolism * size^sizeExponent
  sizeExponent: 0.6,       // below 1, large bodies are cheaper to run per unit of size
  moveBurn: 0.03,          // * size * (tiles moved / moveScale)^2
  speedBurn: 0.008,        // muscle upkeep, * speed^speedExponent * size
  speedExponent: 4,        // steep, so speed settles instead of creeping to its limit
  visionBurn: 0.0016,      // * vision
  restBurn: 0.6,           // base burn multiplier while resting
  predatorBurn: 0.95,
  scarceBurn: 0.35,         // predators that see no prey idle at this multiplier

  // Life history
  matureHerbivore: 260,
  maturePredator: 380,
  lifespanHerbivore: 2300,
  lifespanPredator: 3400,
  cooldownHerbivore: 240,
  cooldownPredator: 300,
  breedEnergyHerbivore: 0.62, // fraction of capacity needed to breed
  breedEnergyPredator: 0.6,
  breedCostHerbivore: 0.22,   // each parent spends this * energyCap * size^breedSizeExponent
  breedCostPredator: 0.3,
  breedSizeExponent: -0.3,    // negative: offspring cost small parents more
  litterHerbivore: 1.7,       // mean litter
  litterPredator: 1.5,
  mateRangeHerbivore: 14,     // calls carry further than sight
  mateRangePredator: 70,
  crowdHerbivore: 20,         // neighbours in a 12x12 area at which breeding stops
  crowdPredator: 9,
  preyPerPredator: 3,         // predators breed only where local prey outnumber them this much
  mutation: 0.045,            // relative standard deviation per birth
  hueMutation: 1.6,           // degrees

  // Predation
  huntBelow: 0.72,         // satiated predators do not hunt
  fleeRange: 0.7,          // fraction of vision at which prey react to a hunter
  calmRange: 0.25,         // ... and to a predator that is not hunting
  forestCover: 0.4,       // prey in forest are visible at this fraction of vision
  forestCatch: 0.55,       // and are harder to catch
  catchChance: 0.9,
  sizeAdvantage: 0.8,      // exponent of predator/prey size ratio in the catch chance
  scarcePrey: 16,           // catch chance is scaled by d / (d + scarcePrey), d = local prey
  missRest: 26,            // recovery after a failed attack
  mealRest: 90,            // handling time after a kill
  meat: 90,                // energy per unit of prey body size

  // Water
  swimSpeed: 0.035,
  drownChance: 0.006,

  // Disasters
  droughtHold: 2000,       // ticks until the rain returns
  droughtRamp: 800,        // ticks from 0 to full, and back
  droughtGrowth: 0.45,     // regrowth multiplier at full severity
  plagueRadius: 9,
  plagueSpread: 0.16,      // chance per contact check (every 4 ticks)
  plagueContact: 1.8,
  plagueDuration: 420,
  plagueMortality: 0.0016, // chance of death per tick while sick
  meteorRadius: 8,

  // Event log
  swingRatio: 2,           // boom or crash when a count doubles or halves
  swingInterval: 1500,     // minimum ticks between them, per species
});
