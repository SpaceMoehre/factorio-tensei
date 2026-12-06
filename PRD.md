---
name: factorio-factory-block-blueprint-tool
description: Factorio factory block blueprint generator with dynamic sub-blocks, belt/pipe routing, simulation, and browser-tested UI.
metadata:
  type: project
  status: v2 (dynamic layout search) implemented
---

# Factorio Factory Block Blueprint Tool — PRD

## Goal
Create a web-based support tool that generates compact Factorio blueprints for complete factory blocks from a user-programmed recipe list (like FactoryPlanner).

See `CONTEXT.md` for the domain glossary (Goal, Sub-Block, Compound Block, Tunnel, Starvation, etc.) and `docs/adr/` for the non-obvious design decisions below.

## Requirements (from /grilling agreement, revised via /grill-with-docs)
- Predefined Factorio recipe catalog. Custom/mod entity definitions (user-defined recipes/buildings merged into the catalog) are **deferred to a later iteration** — v1 uses the predefined catalog only.
- Dynamic 2D packing of Sub-Blocks by real computed footprint (not a fixed-size grid cell), ordered via a dependency graph (topological sort on item overlap) — Sub-Blocks with no dependency relation pack independently.
- Assembler `count` per Sub-Block derived from real recipe/building throughput: `ceil(targetRate / ((building.craftingSpeed / recipe.time) * recipe.outputs[item] * 60))`. Multi-output recipes produce untracked Byproducts on other outputs.
- Internal/Side Input/Side Output belt & pipe paths carry the actual items implied by the configured Goals and Recipe Selections (not hardcoded item lists); solid vs. fluid chosen per item.
- Auto tunnel placement: reactive (crossing an occupied tile) and proactive (compaction — inserter placed directly against its assembler, pole on the same line, belt tunnels underneath). v1 makes every hop use the underground entity's maximum reach (ADR 0002); v2 lets the search choose the hop length (ADR 0003).
- Belt merging: only for items that already share a route (same edge), one item per Lane, when each item's real flow rate fits within one Lane.
- Minimal electricity pole placement: fewest poles (preferring largest-coverage type) that cover every building's footprint and stay wire-connected, computed from real footprint + real pole data — not a fixed step/canvas size. Scales to huge (modded) buildings.
- Client-side JS simulation that detects Starvation per edge, walking consumers in belt order so a downstream Sub-Block can starve even when aggregate capacity looks sufficient (see ADR 0001).
- Factorio blueprint export: real importable blueprint string (`"0" + base64(zlib_deflate(JSON))`), with the underlying raw JSON also available.
- Pan/zoom map-style preview of the Compound Block (not a static fixed-size SVG) — renders real per-Sub-Block dimensions and positions.
- Side input path (train) and output path (to train), per the Side Input/Output glossary definitions.


## v2: dynamic layout search (implemented)
v1 stamps a fixed template per Sub-Block. v2 replaces that with a search over layout variants that keeps the most compact valid Compound Block (ADR 0004). Where v2 differs from the requirements above, v2 wins.

- **Search:** an anytime search in a background worker. The default budget is about 10 s, the user can change it, and a Stop button keeps the best layout so far. The map shows the best layout found so far and its area.
- **Objective:** minimise Compactness (v5: a score — the strip beyond a square, plus empty tiles, plus the bends of belts and pipes; ADR 0010), entity count as tie-break. A candidate counts only if it passes every validity rule the v1 tests check: no overlaps, connected belts and pipe networks, no fluid mixing or fused networks, and powered, connected poles.
- **Per Sub-Block, the search chooses:**
  - machine rotation;
  - one machine row or several stacked rows (chains), each row as long as its belts can feed; the band between two rows is shared, so both rows reach its belts;
  - parallel belts for a heavy item: a Side Input only this Sub-Block takes, or an output nothing else takes, may split into parts, each a belt from (or to) the train serving some of the rows; an Internal Path between two Sub-Blocks splits into as many belts as its rate needs, each linking a group of the producer's rows to a group of the consumer's; a Side Input one belt cannot carry to all its consumers comes to each on belts of its own;
  - which rows share a belt: rows facing a belt from both sides fill both its lanes (an output belt fed from one side carries half a belt), so a split part pairs its rows;
  - Belt Merge per part: two single-item Side Inputs may share the parts of one belt, one per Lane, when each fits its Lane for the rows that belt feeds;
  - pipe rows: a band row kept for a fluid, joining every connection of that fluid in the band. A connection elsewhere in the band dives under the belts to a tap just before the row and joins it on a tile that takes a plain pipe. Pipe rows of two fluids never touch; every second machine row may shift sideways within the gap, so facing rows' connections do not interleave;
  - which inputs and outputs go on which side;
  - gaps between machines;
  - how many inserters each item needs, from real inserter throughput.
- **Up to 4 belts per side**, as options the search can use (distance measured from the machine):

  ```
  d=4  B4 =================================  long inserter standing in row 2 (drops 2 tiles, into the machine)
  d=3  B3 =================================  long inserter in row 1
  d=2  B2 ===U   L2  P   u=================  B2 dives under row 2's inserters and poles
  d=1  B1 =U  F  i  L   u==================  B1 against the machine, dives under row 1's inserters;
                                             F = 90° inserter: picks from B1 beside it, drops into the machine
  d=0  ###############  machine
  ```
- **Per Compound Block, the search chooses:**
  - Sub-Block positions and gap widths, down to none where no path must pass;
  - neighbours sharing a belt when one's output is the other's input;
  - the order routes are laid out in.

  Dependency Order becomes a preference the search usually follows, not a rule.
- **Tunnels:** each hop may be any length up to the underground entity's maximum reach (ADR 0003, superseding ADR 0002).
- **Inserters:** the search uses fast and long-handed inserters, straight or at 90°.
  - The inserter tier is a logistics setting, like the belt tier. Only electric inserters are offered.
  - 90° inserters sit behind a toggle, on by default, because blueprints using them need the Inserter_Config mod.
  - Py cranes are out of scope for now.
- **Inserter throughput:** Starvation also reports machines whose inserters cannot keep up. Rates come from each inserter's real swing speed in the catalog times the hand size (items per swing, a logistics setting for inserter capacity research, default 1); this is an approximation.
- **Fuel:** burner machines take Fuel as one more input, at the rate their power draw needs. A Fuel item's Burnt Result (Py's ash), one for each item burnt, is a byproduct of theirs. The Fuel item is a logistics setting (default: coal) and flows like any Side Input, including Belt Merge. Burner inserters are never used.
- **Blueprint:** includes custom pickup/drop vectors for 90° inserters, each machine's modules as item requests (one per slot, so robots bring Py farms' plants and animals along), and a display panel just outside the block where each Side Input enters and each Side Output leaves, showing its item's icon and name with the rate.
- **Modules:** every step of the Production Chain chooses its building's modules — the ones its categories, effects and recipe allow, up to its slots. They set the machine's speed (and so the Count), productivity (where the recipe allows it) and power draw (burner Fuel). A building that cannot run without modules starts full of its lowest-tier plant or animal: a Py farm, -100% base speed in Py for Factorio 2.1; in Py for Factorio 2.0 no base effect, but its slots take nothing but its plants or animals and Py's script stops it while they are empty.
- **Unchanged:** planning (Count, Byproducts), flows, Belt Merge rules, the Side Input and Side Output definitions, and the blueprint encoding.

## v3: bottom-up layout (implemented)
v2 routed every belt of every Sub-Block for every candidate, so a big chain took minutes per candidate and the search often kept a starving layout. v3 designs each Sub-Block on its own first and only links them in the Compound Block (ADR 0005). Where v3 differs from v2, v3 wins.

- **Bottom-up:** every Sub-Block, from the leaves of the Production Chain up to the Goals, gets candidate designs: cores from v2's variants (rows, shared bands, parallel belts, Belt Merge, pipe rows) plus Side and Head-on Belts, each routed once as a **Module** in its own coordinates — every belt enters on its west edge and leaves on its east edge, every fluid reaches its west edge (input) or east edge (output). Only a Sub-Block's most promising design is routed before the first layout; the others when the search first tries them.
- **Huge Sub-Blocks repeat a Module:** more than 8 machines may, more than 40 must, be built as **Copies** of one Module — a pair of rows facing the belt between them (or one row), each row as long as makes the stack of Copies about square within what its busiest belt can feed (4 chains of 5 rather than one of 20). The machines left over make a smaller Module. Copies alternate with the Module routed the other way round: a belt it does not use up (paragen, flasks, …) snakes from Copy to Copy, turning beside the stack; one it uses up (moss) comes to each Copy on its own belt; an output to the train, and an Internal Path, snake through runs of Copies, as many Copies a belt as its lanes take.
- **All four sides of a machine:** a machine alone in its row may take belts on its west and east sides too — **Side Belts** one or two tiles out with straight inserters against the machine (machines stand apart to make room), and **Head-on Belts** meeting the machine square on, with 90° fast inserters either side of the end tile and long-handed ones beside the next tile (picking up or dropping on the adjacent tile, Inserter_Config vectors). A head-on output fills both lanes; a head-on input ends against the machine.
- **Lanes counted exactly:** once a Module is routed, every output inserter's lane is known from where it drops relative to the belt's travel. A 90° inserter dropping along its belt (from beside it in the belt's row) gets a drop point a quarter tile to one side, on the lane with less so far (custom vectors), so one row of machines fills both lanes; a Copy routed the other way round fills the other lane first, so a belt snaking through Copies gets both. What a run of machines can put on one belt is a max flow through its two lanes. Designs rank by Starvation including lanes, then area.
- **Internal Paths pair parts:** both ends of an Internal Path split it into the same number of parallel belts, worked out from the plan alone — as many as its rate and its producer's lanes need, at most as many as either end has machines — so modules designed on their own link up: a whole Module splits into exactly that many parts (its parts never chain into each other), Copies' belts snake through runs of Copies. Each belt links a run of producer parts to a run of consumer parts; the consumers' runs are about equal by machines and the producers' runs make about what each takes. A Head-on input ends its belt, so it serves only where each machine gets a belt of its own. Designs whose belts cannot chain are dropped before they are placed.
- **Side Belts run down several machines:** one part feeds as many machines of a stack as one belt can (an output: as fill one lane), crossing the bands between them underground.
- **Placement:** Goals east, then by depth (consumers first; a producer of 5 belts or more to them, more than twice those behind the next by depth, placed before it), each Sub-Block west of the ones it feeds and level with the entries it feeds, as far east as its consumers allow, sliding west, up or down around the ones placed already (the cost: area grown, link length, rows of others' Side Inputs it would block). Copies stack, a row apart where their edges would join different pipes; beside a stack stay a column for each belt turning between Copies and room for each fluid's trunk. The search varies corridors, gaps, the order and lift of Sub-Blocks, and each Sub-Block's design.
- **Links:** only the belts and pipes between Modules are routed in the Compound Block: from the west edge to each Copy's entry, from one Copy's exit to the next Copy's entry (straight on east, or turning beside a stack), on to the east edge; pipes join every Copy's stub of a fluid into one network. The tile in front of each entry and after each exit belongs to its link.
- **Squeeze and power:** rows and columns holding only straight belts or pipes and empty tiles are taken out (belts and tunnels get shorter), then poles are placed over the result.
- **Speed:** the router dives only where the tile ahead is blocked, keeps tiles in typed arrays, caps a leg's search by its distance and gives up early when a flood shows no way; pole placement keeps gains in buckets, joins components through a union-find from the smallest outward, and prunes with articulation points and a local check of whether a pole's neighbours stay connected without it; validity checks index inserters, tunnels and poles. Side Belt variants are a few canonical moves of the four busiest belts. The test suite runs in about 55 s instead of 270 s. Py small parts at 600/min with its four intermediates (14 automated factories, hand size 1): first valid layout in about 1 s, no Starvation, 1,540–1,660 tiles (67×23 in the app) after 10 s (v2: 1,568 tiles, starving the Side Output and bolts). 9000 moss/min (1,875 moss farms, the test fixture's modules): a valid, starvation-free, about square block (324×397) in about 8 s, its moss leaving on 18 belts snaking through pairs of Copies.
- **Default modules:** a Recipe Selection that names no modules plans with the step's default ones (a Py farm full of its first plant or animal), as the app starts it.
- **Unchanged:** planning, flows, routes and Belt Merge rules, validity rules, the simulation (lane capacities now come from the routed Modules), blueprint encoding, the map.

## v124: A fluid topped up by a second maker (implemented)

A valved fluid the biggest maker covers short is topped up by another step making the rest, through a top-up valve, instead of an import by train while that step's byproduct leaves by train (chain.js `topUpOf`; Py nuclear sample, purex concentrate 1; ADR 0139).

## v123: Inserters fast enough for their clock (implemented)

With a signal chosen for any Inserter Clock, a belt's inserters are counted for the machines' full speed, the speed the clock runs at, so none misses a pulse still turning (setup.js clocked, design.js fullSpeed, core.js slots; ADR 0138).

## v122: Router starts without scans (implemented)

A void's start spots from the block's free tiles summed once; the least of a belt tree's starts in a loop, not as arguments (router.js voidStarts, leastOf; Py mechanical parts 2, 236²; ADR 0137).

## v121: A Goal beside its consumers in parts (implemented)

A Goal step with consumers, more than a belt together, is parted by consumer, the Goal keeping its own output (plan.js partByConsumer; Py stone/brick/gravel/sand 116² yellow belts: 205.71 → 218.57/min; ADR 0136).

## v120: Filling below a quarter machine (implemented)

Where no Count fits yet, Filling goes down to a fortieth of a machine, not a quarter (maximize.js planner; Py oleochemicals 116²: none fit → 656.25/min; ADR 0135).

## v119: A byproduct of a recipe on the way (implemented)

An item made by the recipe a step on the way here runs is that step's byproduct, not a second step; a solid a General Use takes all of, from Goals' steps, goes first to a step that would bring it by train, the Use the rest; a belt tapped before its consumers is planned to bring the tap's too. Py coal dust + gasified coke: no layout → 415.97/min, valid, starving 0 (ADR 0134).

## v118: Uses a step is fed already (implemented)

A chain no rates balance leaves out a General Use of a solid by a recipe a step runs, which that step is fed all it takes of without it (Py u-238 back into uranium fuel cells: 720/min by train instead of an error), saying so with a button removing it. The balance error has a button removing each Use it balances without. ADR 0133.

## v117: Tapped belts end in a taker (implemented)

A belt every product of which is tapped off, nothing left for the train, goes into one of its takers itself (its share of what that takes, out of the Dependency Order), the others filtered off before it, instead of running on to the train empty with the items split off shown on it; not into a ring. Py tin plate: 6 → 4 splitters, tin belts to the train 3 → 1; Py advanced circuits in 116²: 60 → 69.37/min. ADR 0132.

## v116: Steps a Use covers (implemented)

A step all of whose item a Byproduct Use's product covers is not made here: the item is a Recycled Byproduct from the Use, only what is left over leaving by train, the step and its own steps gone. Py tin plate: the gravel's sand for the sand casting, no soil washing; 7.5 → 5.12 sand/min by train. ADR 0131.

## v115: Uses of a recipe a step runs (implemented)

A General Use of a fluid by a recipe a step (or another Use) of the chain runs already is not a second step of it: the fluid is fed back to that one, the train bringing the rest. Py pu-238 + fuel rods with the oxidation's byproducts processed (purex antimony void taking sb phosphate 2 and purex concentrate, the phosphoric acid back to antimony phosphate): no rates balanced → 3.59/min each in 116², valid, starving 0. An item made by the recipe a step runs already, which that step makes, is that step's byproduct, not a second step: with the purex concentrate made by antimony phosphate too, 4.72/min each. ADR 0130.

## v114: Buildings by default (implemented)

A step whose building is not chosen runs in a building the user chose for another recipe that runs it too (the one chosen for the most recipes, then the fastest), else in the fastest building the chosen Science Packs research, not the slowest. Py: the automated factory mk01 chosen for the small parts makes the gears, cable and bolts too; with every pack, a Py step runs in its mk04. The suite's setups and the tests' fixtures keep the buildings they were laid out with (written into their selections). ADR 0129.

## v113: Steps' byproducts supplied (implemented)

A step's solid byproduct that another step of the chain makes as its item joins that step's (a Supplied Item, as a Byproduct Use's product does), the step making that much less, instead of leaving by train while a step makes it (one the step takes itself through the steps before it tapped off into those taking it, a loop), not where the step would then make none. Py antimony oxide at 60/min: the grade 1 screeners' grade 2 joins the jaw crushers', the grade 3 screeners' and the sb-dust's grade 4 the secondary crushers': jaw crushers 2678.57 → 222.12/min, ore by train 2678.57 → 222.12/min, no grade by train; the layout builds valid, starving nothing. Py advanced circuits in 116²: 44.96 → 60/min. ADR 0128.

## v112: Byproducts joined in a loop (implemented)

Where byproducts' belts form a loop (Py's plutonium shuffles: each isotope made by up to three Sub-Blocks and taken by two, in a ring), each maker's is tapped off its own belt into each taker, its share (as few belts as makers and takers less one), instead of joining another's belt that runs on into a loop: no join comes after its takers, and none of those belts is a step of the Dependency Order. A belt every product of which is tapped off runs on to the train, so it can be tapped. Py pu-238 processed, 116² among 32 poles: no layout without starvation → 4.79/min, valid, starving nothing (the same block without the shuffles makes 13.05/min, from 72× the plutonium oxide). ADR 0127.

## v111: Byproducts processed into the Goal (implemented)

The chain's *Process into …* button (beside "Leaves by train", and below the error where Byproduct Uses do not balance) adds the Byproduct Uses that turn the byproducts into as much of the first Goal as they can: a linear program over the recipes taking them (three deep, those leading to the Goal), each byproduct taken no faster than made. A Use may take a share of its item (`share`); a byproduct another Use takes a share of comes off that Use's belt to the steps taking it as another ingredient. A chain whose Recipe Loops or Uses feed back more than they take is an error naming the Use without which it balances, not "Add a goal" and a crash. Py pu-238 at 60/min: the user's four shuffles did not balance; processed, the separation makes 0.83/min, not 60, with nothing by train. Its layout builds since v112. ADR 0126.

## v110: The game's names from the mods' locale (implemented)

Items, fluids, buildings and recipes are named as the game names them, not made of their prototype names: Py's reo is "Rare earth oxides", not "Reo"; the TURD upgrades and choices by their technologies' names ("Intentional colony collapse", "C.A.G.S."). With no `factorio --dump-prototype-locale` at hand, scripts/mod-locale.mjs makes the same names from the mods' English locale files and the dump's `localised_name`s. The game's own locale dump (`<type>-locale.json` beside the data dump) comes first where present, the mods' names filling what it lacks (TURD choices): every item and fluid a recipe makes is named. ADR 0125.

## v109: The Research dialog (implemented)

The science packs and TURD upgrades the user has are chosen in a dialog of their own, "Research" in the header beside Saved (its badge: packs held, TURD choices made), no longer in Logistics: Science packs, a tile each with its icon and name, All and None (none: only what is on at start); TURD upgrades, "I choose my TURD upgrades", then every upgrade the packs research with its choices, each saying what it does (its effect on the buildings it affects, TURD machines, recipes unlocked and replaced), searchable, and those needing more packs after, with the packs they need. ADR 0124.

## v108: TURD choices' effects (implemented)

A chosen TURD choice's effect on the buildings it affects (its hidden module, in Py a hidden beacon on each: speed, productivity, power) adds to their modules' in every rate, Count and Inserter Clock, and the step's speed says "with modules and TURD"; a choice replacing buildings offers its TURD buildings instead (bio-reactors, compost plants, fish farms, wood processing units), placed by the item of the building they replace. Machines heated by their fluid's temperature are built: Py's compost plant TURD on sweet syrup at 10° (6/min a busy plant). Py compost upgrade, humus, 1200/min biomass from used comb: failure ("heated by its fluid's temperature, which is not supported") → 2 TURD compost plants, valid, starving nothing. ADR 0123.

## v107: TURD upgrades chosen (implemented)

Optionally (Research, "TURD upgrades"), the user chooses a choice for each of Py's TURD upgrades the packs research: only the chosen choices' recipes (and the buildings they make) are offered, the recipes they replace no longer. The upgrades and their recipes come from the Py source (`node scripts/py-turds.mjs <pyalienlife folder>` → `data/py-turds.json`, read by `build-catalog`): the game's dump does not say what each choice unlocks. Py, every pack: none chosen 6220 recipes offered, of 6843. ADR 0122.

## v106: Science Packs (implemented)

The user ticks the science packs they research with (Research, "Science packs", all by default): the Goals' items, each step's recipes and buildings and the Byproduct Uses offered are only those on at start or researched with them, prerequisites' packs counted; a recipe no research unlocks (a mod's script: Py's TURD upgrades) only with every pack ticked. The chain, the Foretelling and every try take the same offer; a Recipe Selection the packs do not unlock gives way to one they do. Py, automation packs only: 1258 of 6843 recipes. ADR 0121.

## v105: The search at Bands' top first (implemented)

Where Bands would go first in a City Block (its Parts holding many more machines than foretold), Maximize first tries the search once at the most Bands' Parts hold; fitting there, Bands is not tried and the search climbs on, its copies Making Way round the Fixtures. Not fitting, Bands goes as before. Py navens 60/min in the 236² roboport City Block, page-like with 3 tries at once: 145 cultures (365.37/min) at 3561 s → 171 (430.91/min) at 1075 s. Vrauks and trits pay one try finding no room. ADR 0120.

## v104: Output inserters share only their own products (implemented)

A machine's output inserters share what they move with those moving the same products, not with every output inserter of the machine: a product on a belt of its own (ADR 0066) is its inserters' alone. Py's evaporator (6 iron oxide and 10 ree concentrate in 8 s, a hand of 2): its clocks 3 and 5 swings in 16 s → 3 and 5 in 8 s. Layouts unchanged. ADR 0119.

## v103: Belts to the train of one item merged (implemented)

In the layout shown, belts to the train of one item go on as one through a splitter while neither lane carries more than half a belt, each lane as its producers' drops fill it; belts of different items stay apart. A belt carrying an item on past a byproduct's filter splitter is no longer taken for the byproduct's. Py reo, cobalt extract and tinned cable 116², input and output left and up: 12 belts to the train → 10 (stone 90 + 240 on one, iron oxide 72 + 216 on one), the same rate. ADR 0118.

## v102: Input Spacing (implemented)

The belts from the train come in evenly along their Input Side: each, in its order along the side, gets the middle of its equal stretch, its first stretch routed again from there on the layout shown (nothing else moves; the search ranks and Maximize builds on layouts as routed). With several Input Sides each line from the train gets a side of its own, shared so each brings about as much (by rate, belts and pipes apart), the nearer side where that keeps them even. Py iron plate 900/min in 150 stone furnaces: its 17 belts from the train 1 to 11 rows apart (six side by side) → 2 to 4, the same layout otherwise. Headless (Node worker threads), a try stopped before its worker took it no longer ends the whole Maximize. ADR 0117.

## v101: Narrow machines take no 90° inserter (implemented)

A machine at most 2 tiles across (stone furnaces) takes its belts a row off, an ordinary inserter between, even with 90° inserters on: the inserter and the belt tile beside it fill its two columns, and the belt cannot pass between two machines' inserters. A search whose candidates are all like ones tried before (10,000 in a row) ends rather than run out its budget. Py iron plate 900/min in 150 stone furnaces: failure ("no module of 18 routes") → 900/min, 81 × 46, valid, starving nothing, done at 34 s. ADR 0116.

## v100: A balancer built as made (implemented)

A balancer's design come back from a design worker is built as the balancer it is, not as a core of machines (squeezed, its in belts' end tiles gone: the page failed at once, "p is undefined"); a balancer starves only where its belts bring less in all than it gives, not where one brings less than an even share. Py tinned cable 1800/min into a 3–2 balancer: failure → 1800/min, 65 × 50, valid, starving nothing. ADR 0115.

## v99: Input and Output Sides (implemented)

The user chooses the edges the train brings the inputs across ("Input sides", left by default) and those the products leave across ("Output sides", right by default), one or several each, all four if they like: each belt and pipe to or from the train takes whichever of its sides it reaches soonest. The block still runs west to east. Py advanced circuits, 2 chipshooters, all four sides: the train's belts and pipes 3230 → 1556 tiles, every belt and pipe 5695 → 3906. ADR 0114.

## v98: Copies abreast (implemented)

Where no whole module of a Sub-Block routes though its core starves nothing, it repeats a module of fewer machines, one a copy too, the copies abreast (a column each, none reversed, the module with the fewest Head-on Belts): each belt runs through one copy straight into the next. Py advanced circuits among roboports, 116², out to the right: two chipshooters take eleven belts and no design of two routed; 60 → 159.85/min (1 → 2.66 machines), best at 1001 s; suite at 20 candidates a try 60 → 159.85/min (3 machines: 2.66); every other suite layout the same. ADR 0113.

## v97: Side Inputs each on its own (implemented)

In a City Block where three Side Inputs or more would each be chained from one Sub-Block taking it to the next, every Sub-Block takes each on its own, their belts sharing a line from the west edge through splitters (Fan-out). Py advanced circuits among roboports, 116² (29 Sub-Blocks, 30 Side Input belts): 19.47 → 46.87/min, best at 2127 → 1269 s; trits 236² 125 → 133 reefs; every other suite layout the same. ADR 0112.

## v96: Copies as wide as fit (implemented)

Copies of a module also come in rows as long as leave room for all that stands beside their stack (each belt's lane on both sides, a trunk per fluid, a Recipe Loop's taps), and where such a stack spans most of the City Block, its flattest designs are placed one by one right after the first candidate once those in columns fit none. Py trits in a clear 236² City Block: at 20 candidates a try 91 → 125 reefs; on the page 124 → 127 (31.87 → 32.48/min), best at 717 → 571 s. ADR 0111.

## v95: Two-row Parts designed once a Part (implemented)

Bands' check whether a Sub-Block's machines stand two rows to a Part in a Slot designs that Part once for every Count it is the same Part at (its machines and row), not once a Count. Vrauks 51.5 → 31.5 s, trits 105.6 → 92.9 s; every suite rate the same at three seeds. ADR 0110.

## v94: Failed variants kept apart (implemented)

The same layouts in less time. A Sub-Block variant whose core failed is kept apart from the cores kept, so failures no longer push out cores asked again: full tier −1.3% as pairs, anthraquinone and silicon −4%, peak memory lower. ADR 0109.

## v93: Pipes flood nearest first (implemented)

The same layouts in less time. A pipe leg that has searched long asks whether it could reach its tree at all; that flood now goes nearest the tree first, as the belt's does, and meets it after a few tiles: titanium plate's 670 asks 30.5 → 0.2 s, full tier −1.6% as pairs. ADR 0108.

## v92: Failures kept longer (implemented)

The same layouts in less time. A module routing that failed is kept apart, by a hash of its core, long after its core is let go from the cores kept: it fails again at once. Full tier −1.5% as pairs, Py hot air −10 to −13%; peak memory as before. ADR 0107.

## v91: Other seeds only a machine above (implemented)

Maximize tries other seeds only for a miss no more than a machine more than the machines that fit alone: every seed that fit in the suite, at three seeds, was the next machine. Py rayon: five tries at 11 alone, where 6 fit, gone, 134 → 116 s at 20 candidates a try, the same layout. Every suite layout the same, at seeds 2 and 3 too. ADR 0106.

## v90: No other seed above what sorting gave up (implemented)

Maximize no longer tries other seeds above a best the sorting phase kept below what fit: unsorted, any layout there fits only with its byproduct riding on alone, and is passed over. Py coke 116²: five tries at 5.3125 gone, 247 → 193 s at 20 candidates a try, the same layout. Every suite layout the same, at seeds 2 and 3 too. ADR 0105.

## v89: Boxes spanning the block teach nothing (implemented)

Among Fixtures, the Foretelling no longer learns how loosely a City Block packs from a layout whose box spans nearly all its room (every layout spreads round the Fixtures): it foretells on, and a try that finds no room still corrects it. Py kicalk among roboports climbs 67 → 87 in one try where it climbed a machine a try: 41 → 22 tries, 302 → 160 s at 20 candidates a try; on the page 73 → 59 tries. Every suite layout and rate the same, at seeds 2 and 3 too. ADR 0104.

## v88: Columns that stand nowhere (implemented)

The same layouts in less time. Layers remembers, across candidates, the columns where a stack lands on no row or parts round the Fixtures on none, and stands a Sub-Block alone in its column on the nearest row it lands on, found among that column's rows kept once. Kicalk among roboports 387 → 346 s, vrauks 49 → 43 s, as pairs; every suite layout the same. ADR 0103.

## v87: Held tiles read when asked (implemented)

The same layouts in less time. A link reads the tiles held for its route's other links into numbers only once it has asked of them as often as they are many: titanium plate standing on its own, its links many and short, no longer spends 3% of its run reading them. ADR 0102.

## v86: Routing asked by numbers (implemented)

The same layouts in less time. A tunnel's line is looked up by a numeric key, a row's part once for all the tiles it reserves, waypoints by their coordinates, a pole spot's consumers in an array, and routing errors carry no stack trace. 300 module routings of molybdenum oxide 9–20% faster; full tier every layout the same, perylene 167 → 154 s, molybdenum oxide 709 → 680 s side by side. ADR 0101.

## v85: Cores built leaner (implemented)

The same layouts in less time. Building a core finds whether a tile lies on a machine by the machine's row and period, makes each slot's lists, mark and key once for all its inserters, finds each fluid's port by its route, and reads a belt row's tiles in one look each. 400 cores of a nexelit run built 28% faster (those of 44–50 machines); nexelit 116 → 99 s, silicon 212 → 200 s side by side; every suite layout the same. ADR 0100.

## v84: Spots walked where they lie (implemented)

The same layouts in less time. Placing one Sub-Block at a time, the City Block's spots are walked where they lie rather than listed anew at every ask, a column that runs back of the consumers (or lies in the room kept for the feeds) is passed over once rather than at every row, and each spot is asked of by its numbers. Full tier side by side 4221 → 4135 s, every layout the same; anthraquinone 116² 290 → 267 s, hot air 118² 134 → 116 s. ADR 0099.

## v83: Rows asked of as numbers (implemented)

The same layouts in less time. Layers stands its columns asking of each row by its corner's numbers, a stack's answers among the Fixtures found once a scan and Parting's rows with no list made; a link asks of the tiles held for its route's other links by their coordinates; where a stack may stand is kept by what the stack is made of, not gathered again at every placement. Full tier side by side 4846 → 4660 s, every layout the same; kicalk among roboports 695 → 592 s, vrauks 120 → 101 s. ADR 0098.

## v82: Asked again, asked lean (implemented)

The same layouts in less time. Bridging two pole networks passes over the spots it reached already before measuring any, by the squares of the distance; Layers keeps the ways of the columns that fit across a try's candidates and weighs each way in typed arrays; Parting works out a stack's copies once a placement; a machine broken out of its Sub-Block finds the room spanned once; Placement passes a spot over before making its box. Py titanium plate standing on its own 238 → 168 s, titanium plate 236² 392 → 337 s, kicalk among roboports 417 → 374 s, side by side; every suite layout the same. ADR 0097.

## v81: Links running back, turned round (implemented)

Once Maximize ends, a Sub-Block at either end of a belt link running back (the producer's east end east of its consumer's west end: its belt leaves east and comes back the whole way) is laid out again turned half round where it stands, as the user's turn does, the one running furthest back first; kept where the block ranks better, is valid and delivers as much. Py wood 116² among roboports: the wood seedlings' belt to the log farms (255 tiles: east, back west over their stack and round two others) goes straight down the west side; 1157.14/min the same, 2023 → 2012 entities. Every other suite layout the same. ADR 0096.

## v80: Where a stack stands, kept (implemented)

The same layouts in less time. Placement in a City Block keeps where each stack may stand among the Fixtures across a try's candidates (five in six of its asks were alike one before), weighs a spot against every Sub-Block placed with one sum where the spots are many, and a failing variant's error captures no stack trace. Full tier side by side 4620 → 4414 s, every layout the same; Py titanium plate 236² 201.6 → 177 s (+24 MB peak). ADR 0095.

## v79: Grown (implemented)

A Maximize try above the highest that fit lays that fit out again first: each Sub-Block of the design it had, where it stood, the few machines it gains apart in a gap (Breakout); then searches as before, its own candidates untouched (Grown is not counted among them, draws its own random numbers, and its retries wait behind them). Only where some Sub-Block gains machines and none more than three (or a tenth). Where its belts starve by a few of a producer's machines, the spare machines retry runs it again. Py wood 116² among roboports: 1068.14 → 1157.14/min (3.692 → 4 wood processors), 787 → 626 s; suite titanium plate 236² 4992.18 → 5424.49/min (14 → 15 casting units), the rest the same rates. ADR 0094.

## v78: Faster (implemented)

Once Filling has no step left, Maximize tries the machines of the highest that fit running faster: the highest Count needing no machine more in any Sub-Block, a thousandth short of it, else halfway down. Py wood 116² among roboports: 1048.66 → 1068.14/min (3.625 → 3.692 wood processors, the same Sub-Blocks), one try more; suite silicon 675 → 687.56/min, the same layout. ADR 0093.

## v77: A belt balancer, a Sub-Block (implemented)

A Goal's "balancer" box: its item goes by Internal Path (as few belts as its producers' lanes carry) into a belt balancer Sub-Block (splitters, belts merged down first where part filled), as many belts coming out as the rate fills (8 belts of 4000/min on yellow: 8-5). The search places and links it like any Sub-Block; no Annexes with it. ADR 0092.

## v76: Bands tried with other seeds (implemented)

A Count that finds no layout in Bands is tried again with two other seeds before it counts as missed. Suite: Py vrauks seed 2 37.93 → 52.97/min, seed 3 43.66 → 52.97, seed 1 unchanged; the other setups the same layouts. ADR 0091.

## v75: Another seed above the total (implemented)

After the Annexes, the lowest Count above everything found that found no layout is tried again with five other seeds (no byproduct riding alone), the Annexes laid out beside a fit again; not in an Annex's room. Suite (seed 1): Py hot air 8437.5 → 18000/min and anthraquinone 9000 → 9937.5, the 14 others the same layouts; seeds 2 and 3: gains in anthraquinone, perylene and silicon, no loss. ADR 0090.

## v74: An Annex turns what finds no room (implemented)

An Annex's try that found no room is made again with its Sub-Blocks turned a quarter where they find no room (the room left between what stands runs in strips); a copy's pipe beside a built pipe of its own fluid in another network fails as placed. Suite: Py silicon 555 → 675/min (its second Annex's soil extractors turned), the 15 others the same layouts; on the page silicon makes the same 795/min either way (ADR 0089).

## v73: Annexes that fit, kept (implemented)

An Annex whose try the Precheck ended (its structured designs starving where the search's own do not) is tried as designed; a copy whose pipe, routed with its module apart from the room, would join a pipe built before of another fluid fails as placed, so the search goes on to one that does not. Suite: Py molybdenum oxide 799.99 → 999.98/min (an Annex of 1), coke 1800 → 2520 (5 → 7 towers), the 14 others the same layouts; molybdenum oxide on the page 799.99 → 999.98 (ADR 0088).

## v72: The last layout straightened (implemented)

Once Maximize ends, its last layout's belts are straightened once more with a turn weighing a tile, as Compactness weighs it (routing weighs a fifth of one), and shown at the same rate where the block stays valid and starves no more: belts stepping out of their row and back, or down twice where once does, straighten or dive. Only the last layout: an Annex is found beside a layout as it was laid out (ADR 0085). Every suite rate the same; Py trits 123 → 89 turns, 42 → 21 jogs, 227 belts fewer; perylene 48 → 39 jogs; small parts 2 62 → 55 (ADR 0087).

## v71: A byproduct's own belt snakes by its own rate (implemented)

A stack of copies lets a byproduct on a belt of its own (One Item a Belt) snake through its copies by what that belt carries, the byproduct alone, not all its machines make. Py molybdenum oxide on the page: the same 799.99/min, its stone 12 belts across the City Block (2156 tiles) → 2 (305 tiles), best at 741 → 649 s; Py rayon in the suite 487.5 → 496.87/min (ADR 0086).

## v70: An Annex's own fluid only where drawing it failed (implemented)

An Annex whose room draws a fluid from a built pipe makes that fluid itself only where a try failed drawing it (the Precheck only after a starved try was tried too, and reverted: it shortened the tries' candidates). Every suite setup makes what it made; the same layouts 2961 → 2621 s (Py coke 474 → 316 s); Py molybdenum oxide on the page done at 563 → 470 s (ADR 0084).

## v69: An early Annex's tries on the workers (implemented)

With tries at once, an Annex begun beside the last try for more machines hands its tries to the workers even when one is left for it, rather than running them in turn in the thread driving Maximize while that try's outcome waits; once the tries end it takes every worker. Py titanium plate on the page, 2 at once, an hour: 16 machines (5976.56/min) before this session's speed-ups, 24 (8859.37/min) after, where master had shown 13 with its Annex's layouts held back (ADR 0083).

## v68: Modules routed once (implemented)

The same layouts in less time: a core routed into a module before (copies of it alike) taken again, plain stacks made once, Path Flows worked out once. The fast tier 773 → 741 s (Py nexelit 68 → 56 s, silicon 136 → 120 s); titanium plate's peak memory 1186 → 1290 MB (ADR 0082).

## v67: No search above a Bands fit (implemented)

Where Bands goes first and fits FILL more than the Foretelling foretold, Maximize tries nothing above it (its Placement packs looser than Bands' Parts: every such try found no room); with tries at once, Bands runs as soon as its top is known rather than after every try. Py vrauks among roboports on the page with 2 tries at once: the same 78 paddocks at 55 s, not 503 s; one at a time, done at 116 s, not 233 s (ADR 0081).

## v66: Designing without work done twice (implemented)

The same layouts in less time: a plain variant asked again taken as made, a repeated module's core built once, cores kept between designs (the last 2000, by everything a core is built from), `buildCore` without string keys or scans done again. The fast tier, every layout the same: 1289 → 1095 s (Py nexelit 131 → 79 s, silicon 254 → 190 s); on the page, Py molybdenum oxide among roboports the same 799.99/min, best at 1487 → 579 s against the code before v64 (ADR 0080).

## v65: Routing and placement written for the hot loop (implemented)

The same layouts in less time again: the router's search states of one shape, pieces made only for the leg found, a pipe tree's distance field grown rather than made afresh, tiles asked by coordinates rather than keys, snapshots copying only tiles outside the area; placement's clashes summed over full masks and where a Sub-Block lands read from a typed array. The fast tier, every layout the same: 2232 → 1658 s (Py hot air 163 → 87 s, perylene 337 → 226 s) (ADR 0079).

## v64: Hot paths written out (implemented)

The same layouts in less time: the router's moves and `buildCore` without object spreads, a tile's own checks once a search step, placement's memos keyed by small integers. The suite's fast tier, every layout the same: 3312 → 2097 s (Py hot air 394 → 216 s, trits 865 → 501 s). Runs with no time limit (suite-one.mjs, maxdet.mjs) end past `TIMEOUT` seconds; `npm test` gives each test 30 minutes (ADR 0078).

## v63: Burnt Results as byproducts (implemented)

A Fuel item's Burnt Result (Py's coal, coke and coal dust leave ash) is a byproduct of the step whose machines burn it, one for each item burnt (no productivity adds to it): in the Production Chain (by train, to a Byproduct Use, or a Recycled Byproduct) and in the Sub-Block's outputs, its machines' output inserters taking it out. Py coke at 60/min: its BOFs leave 9 ash a minute, which nothing took out of them before (in the game they stop once full); Py coke in 116² among 32 poles, the page's Maximize: 2520 → 2632.5/min (ADR 0076).

## v62: Placement takes a producer of many belts next (implemented)

Sub-Blocks are placed by depth, consumers first, but one whose consumers all stand with 5 belts or more to them, more than twice those of any step behind the next by depth, goes next, beside the step it feeds (by depth alone, all of a Goal's producers came before any of theirs, and a heavy producer of theirs found the room beside it taken). Py small parts 2 in 116² among 32 poles: 1496.23 → 1619.98/min, the bolts' iron sticks 35 → 15 tiles from the bolts, the first layout's links 1584 → 1081 belt tiles; the suite's 15 others the same layout (ADR 0075).

## v61: Parted by Consumer; copies of few machines that starve whole (implemented)

A step whose item, more than a belt carries, goes to several Sub-Blocks is laid out as a Sub-Block for each, making what that one takes, its belts an Internal Path of their own on parallel belts (a belt to several consumers is one belt). A Sub-Block of 2 machines or more gets copy candidates too where every whole Module of it starves. Py small parts 2 in 116² among 32 poles: 1139.95/min delivered (7 factories, 420 starving) → 1496.23/min (9) (ADR 0074).

## v60: Bands with a fluid's Use; Shared Slots; the regression suite (implemented)

Bands takes a chain with a Byproduct Use of a fluid: the Use takes it from its source's first Part, the other Parts' pipes joining that one's. A producer all of whose machines one Part takes, in a Slot holding more, takes them whole and leaves the rest of the Slot to others, below it or beside it, whichever holds the most of the Goal's machines; each producer's first Part is tried in several Slots; a Sub-Block left out of the Parts with no rows deep enough for it fails the packing; Sub-Blocks with a spot are placed first. Copies count their leftover copy on the belt snaking through them. Py trits in 118² among 4 roboports: 4.45/min (18 reefs) → 6.94/min (27). The regression suite (`npm run suite`): 15 tuned setups laid out the same on any host, each against its recorded result (ADR 0073).

## v59: Whole machines on two lanes; retries behind; Filling a tenth (implemented)

Where every output drop picks its lane, an inserter carries its share of what its machine makes, so where whole machines leave a lane over, a row's machines get an inserter onto the other lane too. A failing candidate's retries past the first 24 wait behind the structured candidates. Filling goes down to a tenth of the machines that fit where that is less than a quarter machine. Py hot air in 118²: 11812.5/min (1.3125 RHEs) → 13218.75/min; Py small parts in 100²: 2775 → 3375/min (ADR 0072).

## v58: Few big machines in copies; pairings of the biggest; spare machines keeping a loop (implemented)

In a City Block, a few big machines that would stand taller than its room in one column (a belt each) repeat a Module; where every pairing of the Sub-Blocks' designs is too many to try, the biggest Sub-Blocks' designs of other sizes are paired; spare machines are not added where the train would then bring an item it did not (a Recipe Loop broken); Throughput counts spare machines' belts as bringing all that is taken. Py hot air in 118²: 9000/min (1 RHE) → 11812.5/min (ADR 0071).

## v57: Closed loops; a burner's own fuel (implemented)

A fluid fed back round a loop that gives back all it takes (Py's molten salt) is only filled by the train, no overflow letting a spare off to the train. A burner that cannot burn the Fuel burns one of its own category, chosen beside it ("Biomass fuel"). Py hot air with its hot molten salt made: no build before ("burns biomass fuel, not coal"), valid at 6000/min after (ADR 0070).

## v56: The Output Side (implemented)

The user chooses the edge the products leave across: right (as before), up or down ("Output side"). The train brings the inputs from the left; the block runs west to east, its belts and pipes to the train turning to the chosen edge, the Goals standing against it (ADR 0069).

## v55: The biggest placed first; a Supplied Item on its own belt; room to sort (implemented)

A Sub-Block that finds no room is tried placed first; a Supplied Item more than a lane goes into its takers on a belt of its own (it went by train, and the chain grew without bound); a Sub-Block sorting a byproduct out of its belt to the train keeps room east of it for the splitter. Py coke with One Item a Belt: one chain of 6 towers (2160/min) → 7 (2520/min), nothing riding; small parts 2775 → 3000/min (ADR 0068).

## v54: Fluid temperatures (implemented)

A fluid a recipe takes at a minimum or maximum temperature comes only from a step making it at a temperature it takes (a fluid fed back included), else by train; pipes of a fluid at two temperatures never join. The catalog records them. Py hot air: the coke oven gas goes round its loop of temperatures (500°, 250°, 100°), 505/min by train instead of 16842 (ADR 0067).

## v53: One Item a Belt (implemented)

Every belt carries one item (the user's rule, ADR 0066): a Sub-Block whose byproduct would ride on its item's belt into a Sub-Block puts each product on a belt of its own (filtered output inserters); a byproduct only the train takes is sorted off after the producers by a filter splitter. A step taking an item off several producers' belts takes its share off each. On by default ("One item a belt"); off keeps the products on one belt. It costs rate where room is tight: Py coke 3352.5 → 2160/min (one chain of 6), molybdenum oxide 600 → 387.5/min.

## v52: A belt tapped off each producer; loops taking all (implemented)

- **A belt tapped off each producer:** a step taking more of a byproduct than a belt carries from several steps takes it on a belt tapped off each (filter splitters after their producers), every machine from either, rather than one belt they all join. Copies in columns chain across them; a sorted-out path's belts carry what rides along. Py coke in 116²: 2520/min in three chains (3 + 3 + 1) → 2880/min in two (5 + 3) (ADR 0064).
- **A loop taking all its producer makes:** its belt ends at its splitters; a train's pipe goes only to steps taking it by train. Py hot air: nothing ("fluid connections collide") → 6000/min (ADR 0065).

## v51: Fuel as an ingredient (implemented)

A machine's fuel (the Fuel item or Liquid Fuel) is one more ingredient of its recipe in the Production Chain: made in the block where the user makes it, the step making it sized for it, else by train, its Train Input counting it. Py coke at 60/min, whose BOFs burn the coal the chain makes: nothing fit (every layout starved 9/min) → 60/min (ADR 0063).

## v50: Fluids fed back through valves; leaving by train too; destroyed (implemented)
Where v50 differs from v49, v50 wins.
- **Fed-back Fluids:** a fluid a step makes besides its item that the chain also takes goes to the steps taking it first; what makes it makes only the rest, through a top-up valve, and its spare leaves through an overflow valve (ADR 0062). Py coalbed gas's water: one offshore pump, not two.
- **Leaving by train too:** a step made here may also leave by train: what its consumers leave, through a splitter giving them priority (an overflow valve for a fluid).
- **Destroyed:** a fluid leaving by train may be destroyed instead, in the building the game has for it (sinkhole, gas vent).
- **The catalog** records the valves one can build and each fluid's void.

## v49: An Annex's belts from the train come off the block's (implemented)
Where v49 differs from v48, v49 wins.
- **One belt from the train for both:** an Annex's belt of an item the train brings, where the first layout's belt of it carries it alone with room for both, comes off that belt through a splitter rather than from the west edge (ADR 0061). The room its own belt took is left for more Annexes.

## v48: Tries at once (implemented)
Where v48 differs from v47, v48 wins.
- **Tries at once:** Maximize runs several tries side by side, a worker each: as many as the machine has cores but one, and no more than one per gigabyte of its memory. Beside the try the bounds call for come the ones they would call for next were the tries under way not to fit, or were the fewest of them to fit; each outcome closes the bounds as it comes, and a try that can no longer tell anything is stopped. Annexes, Giving Way, the tries sorting byproducts out and those that may starve run their tries at once too; Bands' first look runs beside them. With 4 at once or more, Annexes run beside two first layouts (most machines; most machines and Annex room together), the more they make kept; with no Fixtures in the room, idle workers begin the Annexes while the last tries for more machines run (ADR 0060).
- **The page** names the tries under way beside the one it reports.

## v47: A splitter with no room fails the layout at once (implemented)
Where v47 differs from v46, v47 wins.
- **Fail fast:** in a Maximize try, two belts that a splitter evens out and that starve without it fail the layout as soon as the splitter finds no room: routed again with them first, else room round them. Such layouts are no longer routed in full only to starve (ADR 0059).
- **Candidates keep their time:** a try's candidates get its budget and never less than twice as long as designing took, now that designing is faster (Py molybdenum oxide's 10 s tries find 3 furnaces again).

## v46: Work no layout used (implemented)
Where v46 differs from v45, v46 wins.
- **The same layouts, sooner:** the layout search no longer works out what no layout uses: design variants alike are built once and rows shifted sideways only where unshifted ones starve; a try like one before it takes its designs; ways of columns, Fixture checks and spots are not weighed again; layouts that starve as routed are not finished; fallbacks that cannot fit are not tried. Maximize lays out as before in less time (ADR 0058).

## v45: Starving for more output (implemented)
Where v45 differs from v44, v45 wins.
- **Starving accepted where it gives more:** once nothing more fits without Starvation, Maximize lays out layouts that starve and keeps one where it delivers more of the first Goal (Throughput: each Sub-Block short of an input runs as much slower, and those it feeds too). In a City Block with Annexes, one more Annex in the room left; where no Annex follows, or nothing fits without, more machines above the best (ADR 0057).
- **The page** says what such a layout delivers and what it was laid out for, with its starvation listed as before.

## v44: Tries that run out of time go halfway down (implemented)
Where v44 differs from v43, v44 wins.
- **Out of time:** a Maximize try whose search ran out of time is not made again with spare machines, and the next try is no more than halfway down, not the number just below it (ADR 0056). Py titanium plate's first fit comes after one long try, not three.
- **Sorting only what can be sorted:** the sorting phase after the best fit runs only where a belt rides one byproduct alone; two on one belt (Py's solid separators' nexelit ore and iron oxide) ride on whatever the layout. Py titanium plate reaches its Annexes: 8226.56/min within an hour, not nothing.

## v43: Supplied Items carried in full, Layers bounded (implemented)
Where v43 differs from v42, v43 wins.
- **Supplied Items carried:** a belt carrying a Use's Supplied Item is planned for it too, up to the filter splitter sending it off, so its consumers get all they take. A Use's belt of two Supplied Items and nothing else sends the first off and ends side-loading the second onto its belt (Py titanium plate with every byproduct processed, ADR 0055).
- **Layers bounded:** of many Sub-Blocks, Layers weighs only so many ways (all of ten Sub-Blocks'), each as far east as it may first, and none further down a way already too wide or tall. Where the first candidates in columns all fit none, those placed one by one go first.

## v42: Byproducts filtered off to the step taking them (implemented)
Where v42 differs from v41, v42 wins.
- **Filtered off:** a byproduct taken by a step that takes nothing else off its producer's belt, while that belt goes on to other steps, leaves the belt right after the producers through a filter splitter onto a belt of its own into that step (Py's pyrite from p2s5 to its General Use). It no longer rides on to where the belt ends and clogs it. Where another step's byproduct joins that belt, it rides on as before (ADR 0054).
- **Maximize:** a layout whose splitter for it finds no room is passed over (it would come by train and ride on), with room round the producer and the step taking it next.

## v41: Machines with pipes on both sides keep a column between them (implemented)
Where v41 differs from v40, v41 wins.
- **A column between side pipes:** in a row of machines with connections on their west and east sides carrying other fluids (Py's agitators), the machines stand a column further apart, so one's east pipe and the next one's west pipe do not join. Their plain rows and Copies route (ADR 0053).
- **Precheck:** a Sub-Block making the Side Output that no structured variant routes no longer ends a Maximize try; it is designed with the rest, random draws and all.

## v40: Byproducts sorted out every time, their belts merged (implemented)
Where v40 differs from v39, v40 wins.
- **Sorted out every time:** where no layout at the highest count that fits sorts its byproducts out, Maximize tries up to 2 fewer machines sorted out and keeps the first that does, in Annexes too. An Extension that would let byproducts ride where they did not is not taken. A layout falling short as routed tries again with spare machines (ADR 0052).
- **Byproduct belts merged:** once routed, a sorted-out byproduct's belt goes on with another carrying it, through a splitter beside it, where each lane then carries half a belt at most and the way is shorter.

## v39: Belts take the short way (implemented)
Where v39 differs from v38, v39 wins.
- **Belts straightened:** once pipes are buried, each belt's stretches between its splitters and the tiles inserters reach are routed again, and kept where they are shorter (tiles, turns, tunnels). A belt no longer loops round pipes that went underground (ADR 0051).
- **Fan-out splitters:** the first few spots for each entry are tried in the order of the belt they send off, so a splitter whose side faces a Fixture no longer comes first.

## v38: Pipes in squares thin out (implemented)
Where v38 differs from v37, v38 wins.
- **Pipe bands:** a plain pipe in a square of four goes before burying, where everything beside it still joins without it and no machine connects to it. Bands two wide thin to a line, which can then go underground (ADR 0050).

## v37: Annex tries return (implemented)
Where v37 differs from v36, v37 wins.
- **Placement in a crowded room:** a spot whose box holds more Fixture tiles than tiles a Fixture may stand on is turned away at once (an integral image), and each spot is checked once per Placement. Backtracking stops when the try is out of time. No more than 24 candidates queued again by failing ones count beyond a try's patience. An Annex try that took 274 s takes 47 s (ADR 0049).

## v36: Spare Machines, copies of one machine (implemented)
Where v36 differs from v35, v36 wins.
- **Spare Machines:** a Maximize try whose producer Sub-Block starves its consumers by a little (every design, or the layouts passed over) is made again with a few more of its machines (ADR 0048).
- **Copies:**
  - Copies' belts out are judged lane by lane as they are built, every second copy reversed. Their belts in are checked against the path's belts.
  - A run of copies' belts may end at a reversed copy, and start at one entered from the east, where nothing else chains.
  - Consumers are cut into runs that take what each producer belt brings.
- **Stacks:**
  - Belts turning beside a stack share lanes where they turn beside different copies.
  - A one-column stack with no room is tried in two.
- **Giving Way:** it tries no more than a third above the lowest number that did not fit.

## v35: Giving Way (implemented)
Where v35 differs from v34, v35 wins.
- **Giving Way:** in a City Block with Fixtures in its room, once Maximize has the highest that fits, it tries more of the first Goal's machines, their copies closer together. The machines a Fixture stands on are given up (a quarter at most), not built elsewhere, and the layout runs at the rate of the machines it has. It is kept where more machines stand than before, then Annexes fill the room left. The status says "Giving way: trying …" (ADR 0047).

## v34: Turning Sub-Blocks, pulling them together (implemented)
Sub-Blocks turned, and the layout pulled together (ADR 0045); where v34 differs from v33, v34 wins.
- **Turning:** a Sub-Block's menu (Turn clockwise, anticlockwise), its Inspector (↺ ↻), or R while dragging it (Shift+R the other way) turns its stack a quarter as a blueprint turns, where it stood; its belts enter and leave on the sides they turned to, every link is routed again, and it makes room as a move does.
- **Its sorting splitter:** the filter splitter sorting a byproduct out after a Sub-Block's producers faces the way their belt leaves them, so it turns with them. Where it finds no way, the byproduct rides on through its consumers, as the search lays it, but only where nothing that sorts it out routes (ADR 0046).
- **Pull together:** the map's toolbar slides every Sub-Block, as it is, toward the block's middle as far as its links still find their way and the block gets no worse, keeping each slide that beats the block; Stop pulling keeps what it pulled, Undo goes back.

## v33: Reshaping Sub-Blocks (implemented)
Sub-Blocks made squarer or longer (ADR 0044); where v33 differs from v32, v33 wins.
- **Squarer, longer:** a right click on a Sub-Block (or its Inspector) makes it squarer or longer where it stands: its stack of copies a column more or fewer at a time, else rows of other lengths, copies of a smaller module, or another of its designs, no more than twice its box. Longer keeps the way it lies. Its design starves no more than its own, and its links are laid as a move's (a little further where they find no way, else what stands in its way pushed off).
- **What a layout carries:** its designs, the columns of each stack, the routes chained and the entries it was laid out for; a Maximize's layout is moved at the rate that fit.

## v32: Moving Sub-Blocks (implemented)
Sub-Blocks dragged on the map once a layout is shown (ADR 0043); where v32 differs from v31, v32 wins.
- **Dragging:** press and hold a Sub-Block, or drag it once selected, and put it down elsewhere. It follows the pointer tile by tile, faint where it stood. Its box turns red where it would stand on another or on a Fixture. A machine a Breakout stood apart moves on its own. The Inspector's arrows move a Sub-Block a tile at a time.
- **Laid again:** every belt and pipe between Modules is routed again and the poles are placed again, with every other Sub-Block where it stands on the map. The block is not squeezed again.
- **Making room:** where its links find no way, or the block would starve more than before, the Sub-Block goes a little further, the least way first, up to 6 tiles. Where none of those works, the Sub-Blocks in its way are pushed off, as little as leaves a gap round it.
- **Undo:** *Undo* (Ctrl+Z) shows the layout before the last move. A move stops a search still running. An Annex's layout and Bands are not moved.

## v31: Byproducts processed (implemented)
The byproducts listed once and processed by one step (ADR 0042); where v31 differs from v30, v31 wins.
- **Leaves by train:** the byproducts that leave by train are listed once each after what comes by train, with their rate in all and the steps making them. *Add a step processing it* adds a step of a recipe taking it. That step takes all of it from every step making it: from the one making most, the others' belts or pipes of it joining that one's on the way. Py titanium: one recrusher takes the rejects of the grade 3 screeners and the ti-enriched dust.
- **Uses as steps:** every step, those processing byproducts included, stands at the top level of the Production Chain.

## v30: General Uses and Supplied Items (implemented)
Byproducts used at every step, what their Uses make used by the chain (ADR 0041); where v30 differs from v29, v30 wins.
- **General Uses:** a byproduct's Use can be for every step making it, not one step: each step and Use making it gets a Use of that recipe, a Sub-Block of its own, unless a Use names that step for it. A Use's row turns it on or off, and *By train* on a General Use removes it everywhere.
- **Supplied Items:** what a Use makes of an item a step makes joins that step's on its way to the steps taking it, and the step makes that much less. The Use's belt side-loads onto the step's belt before the first consumer taking it (from a filter splitter after its producers, where the rest goes on), and its pipe joins the step's network. A solid only where one lane of the belt carries all the Use makes. Py titanium: the recrushed rejects' grade 3 joins the grade 3 screeners', and the pans' MIBC joins the mixers'.
- **Use products instead of the train:** an ingredient that would come by train comes from a Use making at least as much of it (Py titanium: the recrushed gravel to the sand). The lane rule for solid Recycled Byproducts now holds only where they are fed back into a loop.

## v29: Extensions (implemented)
Annexes grow built Sub-Blocks before building small ones of their own (ADR 0038), and Py aramid builds (ADR 0039); where v29 differs from v28, v29 wins.
- **Extensions:** an Annex may make a fluid made here in a Sub-Block of its own while a layout before it makes that fluid too. If so, that layout's Sub-Block of the fluid is grown to make as much more as the Annex takes, with the steps feeding it grown to match. The layouts after it are laid out again, and the Annex draws the fluid from the grown Sub-Block's pipe; it no longer makes the fluid, nor what fed only that. This is kept only where all of it fits without Starvation and the Annex has fewer Sub-Blocks. A solid's Sub-Block is not extended.
- **Designs tried again:** a Sub-Block none of whose candidates routes is designed again with other random numbers, up to 3 more times (ADR 0039).
- **Belts carrying what rides along:** an Internal Path's belt also brings a Recycled Byproduct riding along to its feedback.
- **Gatherers:** a Goal's step feeds its Recycled Byproduct back at any rate. Each of its output belts without a tap filters the byproduct off through a splitter of its own onto a belt that side-loads it onto the feedback belt; where one finds no way, the byproduct comes by train (ADR 0040).
- **The map on phones and the Inspector:** pinch to zoom, a double tap zooms in (on a Sub-Block, anywhere on it, it selects the whole Sub-Block). A tap or click selects what is there (else the Sub-Block whose box it is in), outlined with its belt's or pipe's whole route. A panel shows it in detail: a machine's recipe and what each machine takes and makes, a belt's or pipe's items with how full they run, where they come from and go, an inserter's load and clock, a Sub-Block's totals and any shortfall. Names of Sub-Blocks in it select them. On a phone it is a sheet from the bottom, and the map pans what it shows above it.
- **Recycled Byproducts within a lane:** a solid is fed back only where one lane of the chosen belt carries all the solids its step makes; otherwise it comes by train as before.

## v28: Offshore pumps, Recycled Byproducts, Belt Merge built (implemented)
Water from the sea, byproducts fed back where a step takes them, and merged belts built (ADR 0035, ADR 0036, ADR 0037); where v28 differs from v27, v28 wins.
- **Offshore pumps:** water made here comes from an offshore pump by default (`offshore-water`, 1200/s a pump, no power). It takes 3 × 3 tiles: the pump in the middle of the south row, its pipe leaving south, and 3 × 2 tiles of shallow water before it, which the blueprint lays (`water-shallow`, placed with Py's shallow safefill).
- **Recycled Byproducts:** an ingredient that would come by train, though a step makes at least as much of it besides its item, comes from that step instead (Py sodium hydroxide at 60/min: its 30 limestone a minute to the lime, no limestone by train). The step taking it says so in the Production Chain; what the step makes beyond leaves by train. On a belt carrying more than the item, the feedback's splitter sends only it (filter); with more than the loop takes, a second splitter gives the loop priority and side-loads the rest back onto the belt to the train. A fluid fed back comes by train, as a Recipe Loop's does, and so does a Recycled Byproduct in Bands (Py vrauks' empty barrels).
- **Belt Merge built:** a Side Input belt carrying two items, a lane each, starts a tile west of the block in the blueprint, each item coming in on a belt of its own from the north and south, meeting head-on, so each lands on its own lane; its display panel says which comes from where (↑ north, ↓ south). The train brings each item on a belt of its own. Not where another Side Input comes in beside it, or a City Block's Buffer has no room.

## v27: A friendlier page (implemented)
- **Pictures everywhere:** Goals are picked from a chooser of icons by the game's item groups (its crafting menu's tabs) with a search; recipes are shown and chosen as their ingredients → products with amounts; buildings, belts, pipes, inserters and modules as icon toggles; fuels and other long lists in the chooser; Train in/out lines with icons. Names read as words ("Iron pulp 01"), the game's name beside them.
- **Sections** numbered in order (what to make, how it's made, logistics, city block, build), each headed by a technology picture; an empty map that says what to do; Factorio's font (Titillium Web) and colours.
- **Leveled items:** an icon of several layers (Py's leveled plants and animals: the plant and a red, blue or purple mark for its level, as Py's prototypes on GitHub draw them) is the icon dump's picture of it whole (`layered/<name>.png`, kept on the site), not its first layer; and every leveled item or building wears a badge of its level (2 red, 3 blue, 4 purple; `tiers`, from the icon's level mark, else its name's -mk02…).
- **Catalog:** the item groups with their items in the game's order (`groups`) and the technology pictures the page shows (`art`); `npm run build-sprites -- --dump` fills in their pictures too.

## v26: Byproduct Uses (implemented)
Byproducts shown and processed in the block (ADR 0034); where v26 differs from v25, v26 wins.
- **Byproducts shown:** under each step of the Production Chain, the byproducts it sends away by train, with their rates.
- **Byproduct Uses:** a byproduct can go to a recipe that takes it. That step takes all of the byproduct, and its products go by train or to Uses of their own. Py iron pulp 600/min: its slime goes to unslimed iron, then to molten iron, 38 × 14.

## v25: Pipes of one fluid join (implemented)
Pipe Networks (ADR 0033); where v25 differs from v24, v25 wins.
- **One network per fluid:** a fluid's pipe routes join (those to the east edge together, the others together, never a Sub-Block's input with its output); joined, a route to the east edge goes there through the other's pipe. Py slaughterhouses' blood from two Sub-Blocks: one pipe to the east edge, 47 × 28 (was 38 × 42).
- **Across Annexes:** an Annex's pipe joins the built network of its fluid first (Py moss: the Annex's muddy sludge joins the first layout's).

## v24: Annexes draw (implemented)
Annexes using what is built, and finding out fast what fits (ADR 0032); where v24 differs from v23, v24 wins.
- **Draws:** an Annex's Side Input of a fluid joins a pipe built before it: one of the train's fluids, or one made here whose producers make enough more than their consumers take (else the Annex makes it itself). Py moss in 116 × 116: the first greenhouses' spare carbon dioxide feeds the first Annex's 20 farms, with no greenhouse of its own; Maximize reaches 806.4/min in 695 s (was 777.3/min in 801 s, run side by side).
- **Probe:** an Annex tries one of the first Goal's machines first; none fitting, annexing ends. Its Filling stops at one machine more (or its cap).
- **An Annex's room:** only the stretches one of the first Goal's machines fits in with a tile round it.
- **The sorting try** only where a byproduct rides on.

## v23: Annexes (implemented)
The chain again in the room a City Block's layout leaves (ADR 0031); where v23 differs from v22, v23 wins.
- **Annexes:** once Maximize has its highest rate, the whole chain is maximized again in the room left, everything built so far a Fixture (its belts, pipes and tunnels as such, its poles joined), each Sub-Block of the Annex its own; the two layouts are joined, checked and simulated together, and again while an Annex fits. Py moss with its carbon dioxide, muddy sludge and soil in 116 × 116: 777.3/min (was 648/min).
- **Fixed rates fill up to the rate:** a fixed rate a City Block is foretold not to fit, or that a build finds no layout for, is a Maximize no higher than the Goals' own rates, then Annexes until they are reached. Py moss 750/min in 116 × 116: 749.99/min in three.

## v22: Byproducts on parallel belts (implemented)
Byproducts more than one belt carries, and Maximize's budget (ADR 0030); where v22 differs from v21, v22 wins.
- **Byproducts on parallel belts:** a producer's route to its one consumer Sub-Block, with one item left over for the train that its consumer does not take, and more than one belt's worth, is an Internal Path: parallel belts, each sorting the byproduct out after its producers with a filter splitter (or, where that finds no way, running on through its consumers to the east edge). No splitter joins those belts, so they are as many as divide producers and consumers evenly. Side Belts keep a route that runs as one belt in one.
- **Budget after designing:** a Maximize try's candidates get its budget once the Sub-Blocks are designed; only a try that ran out of time while routing bounds the next as one that starves.
- **Above 200/min:** a design counts on a splitter joining two of an Internal Path's belts cut unevenly at both ends (as the Compound Block joins them); looking for a layout without Starvation, a Sub-Block's designs are routed past one that starves; belts sorting a byproduct out that would starve their consumers are joined as any Internal Path's, the byproduct riding on to the east edge; a try's candidates get no less time than designing took. Py molybdenum oxide in 236 × 236: 599.99/min (was 199.99).
- **Sorted out by splitters where they fit:** each run of producers sorts its byproduct out, its line past the entries of as many runs of consumers as it brings what they take; a filter splitter that finds no way lets only its own run ride on; Maximize lets byproducts ride while it looks for the highest rate, then tries that rate once more, at least 2 minutes, with them sorted out.
- **Byproduct belts merged:** a byproduct's belt after its filter splitter joins one carrying the same byproduct to the east edge, side-loading onto a lane with room for it, else goes there itself.
- **Bands' two-row check:** designed once per Sub-Block and row, from rows that long only, each Slot checked against the sizes. Py molybdenum oxide in 236 × 236 among roboports: Maximize 199.99/min (none before), the check 34 s (272 s).

## v21: Fluids Between (implemented)
Smaller Sub-Blocks of machines taking several fluids on one face (ADR 0029); where v21 differs from v20, v21 wins.
- **Fluids Between:** two rows of machines face each other across a band of their fluids' pipe rows, the second row the first's mirror image, so each fluid's connections meet column for column. Their belts lie outside the pair (a pipe row per fluid side by side, each diving under the other's connections), or between the pipe rows nearest the machines. Routed with no margin first: the fluids come in straight along their rows, their stubs side by side at the west edge. Pairs stack, the band between two of them only as tall as their shared belts (none: they stand against each other), their pipe bands joined by risers beside the stack; repeated modules stand so too. Py moss: 24 × 15 at 35/min (was 28 × 21), 40 × 30 at 100/min (45 × 42), 92 × 71 at 600/min (93 × 94).
- **Inserters beside another fluid's connection:** a pipe row dives under both; only beside its own fluid's connection does it keep the tiles free.
- **Filling a City Block:** stacks of copies are also tried in rows as long as fit beside one snaking belt, the fluids' trunks and the module's margins; one row may stand Fluids Between too (its pipe rows either side of its belt), and a module's cores rank by the rows their pipes take once routed; past 40 machines a Sub-Block's whole module takes only its structured variants; a Maximize try out of time does not bound the next as one without room does. Py moss in 116 × 116: 1152/min (240 farms), was 940.8/min (196).
- **Bridging poles inside:** of the shortest links between the poles' networks, one through spots inside the block wins over one through the strips north and south of it.

## v20: Liquid Fuel, machines joined through, mirrored machines, byproducts sorted out (implemented)
Machines burning fluids, and smaller Sub-Blocks (ADR 0028); where v20 differs from v19, v20 wins.
- **Liquid Fuel:** a machine burning a fluid (Py's glassworks, smelters) takes it as one more fluid input, at the rate its power draw needs, by train into its energy source's box: the Liquid Fuel chosen (natural gas by default), or the one fluid its energy source takes. The Fuel and Liquid Fuel settings show only where a machine of the chain burns one.
- **Machines joined through:** where a fluid's box has connections on a machine's west and east sides letting it through both ways, the machines of a row stand against each other and their boxes join; the row takes the fluid once, east of its last machine.
- **Mirrored machines:** a machine may stand mirrored (its fluid connections and drop point flipped east to west), where that puts them where no rotation does; the blueprint marks it.
- **Byproducts:** an item of a producer's belt none of its consumers takes, leaving by train (Py's stone from crushing quartz), leaves through a filter splitter right after the producers to the east edge, the rest going on to the consumers; else the belt chains through them as before, and such a layout ranks below one that sorts it out.

## v19: Bands for busy recipes (implemented)
Bands for recipes taking many items and giving back barrels (ADR 0027); where v19 differs from v18, v19 wins.
- **Designs:** a design whose inserters in a band find no pole is built again with a tile per machine kept free for one in that band, band by band (before, only the band between two rows).
- **Parts of one row:** a Sub-Block's Parts take two rows only where a design of two fits the Slot (checked once per recipe and Slot shape); else one, and a tall Slot holds two Parts of one row, one above the other, where each half takes a row. A Part's design is the narrowest by its core that routes and fits, tried narrowest first.
- **Fan-outs from producers:** an item made in one Sub-Block and taken by Parts of several runs on one line from the producers past every consumer Part's entry, a splitter before each; its entries in columns from the nearest, else round the others, else each nearest the last, else two lines from a splitter right after the producers. A line's tries share one budget of spots and each leg gives up after a few thousand states; in a City Block it keeps off the west edge's column. A small producer only Parts take from stands at the top of the corridor west of the Fixture column where its line fans out.
- **Byproducts:** an item of a Part's output none of its consumers takes (Py's empty barrels) leaves through a filter splitter right after its producers, on its own side to the east edge; the blueprint's splitter carries the filter and its output priority.
- **Layouts tried in turn**, the fewest belts from the west edge first: the Side Inputs' lines first, each producers' line that finds no way chained (one by one, else all, the Side Inputs' lines then laid after the links as before); the Side Inputs' lines past three Parts at most; laid after the producers'; each Part's Side Input on its own.
- **Maximize:** Bands at the most its Parts hold and one fewer, then halfway between the highest known to fit (the Foretelling) and the lowest above it that did not, then once two above the best and halfway on from there; each Bands try stops at the search's time budget.
- **Result:** Py vrauks-2 (incubators by vrauks-cocoon-2) in the 236 × 236 City Block of roboports: 60 paddocks (55.4/min) instead of 30 (27.3/min). Py vrauks-1 keeps 78, native flora and moss on two belts.

## v18: Fan-out across Sub-Blocks (implemented)
A Side Input's belts into several Sub-Blocks share belts from the west edge (ADR 0026); where v18 differs from v17, v18 wins.
- **Lines across Sub-Blocks:** where a Side Input comes as its own route to each consumer (Parts in Bands, or one belt cannot carry it to them all), the belts carrying the same items (one item, or the same two merged) share lines once placed: their entries in columns (each within 16 columns of the one west of it), down the first, up the next; cut into runs like a column's Fan-out (the fewest belts from the west edge, then the fewest splitters), then the shortest lines.
- **Splitter spots:** across Sub-Blocks, besides those right before an entry, any splitter up to 8 columns west of it and 4 rows above or below it, facing any way, sending the belt off from either side, the shortest belts first (a copies' run keeps the old spots: mostly failing, it would try them all in vain); a splitter whose line has no way on is given up at once.
- **Routing:** where Fan-outs take a link's room, again with them last, then without those across Sub-Blocks (each its own belts from the west edge); the search then without splitters as before.
- **Result:** Py vrauks in the 236 × 236 City Block of roboports, 78 paddocks: native flora and moss come in on 2 belts instead of 13 (11 splitters); Maximize finds them in about 10 s.

## v17: Bands (implemented)
In a City Block whose Fixtures stand in rows, the Production Chain stands in Parts, each a row or two of machines in a gap between them (ADR 0025); where v17 differs from v16, v17 wins.
- **Slots:** the City Block whole or cut at one of its Fixture columns (whichever packs), each range into the runs of rows no Fixture stands in across it, from 4 columns in from the west edge to 3 short of the east edge, 16 west of the column cut at for the links between ranges and 2 east of it; where the Goal's Parts do not fit, the lowest Slots west of that corridor lend the Goal's Part in them its columns but 7, one more each try.
- **Parts:** every Sub-Block whose machines fill a row of a Slot is split into Parts, a Part to a Slot, as many machines as its rows take (two rows at most): the Sub-Blocks with the tallest rows first, the Goal last. A producer's Parts hold 15% more than its consumers need (else 5%, else none) and fill their Slots; each consumer Part takes each item from one producer Part with room for it, chosen for all together, the shortest links first (three ways tried in turn), and where no way divides them a Goal's Part of one row is split in two side by side in its Slot; a Sub-Block's Parts are taken in the order they stand, so a belt chaining several runs on to the next gap down. Small Sub-Blocks stand where Placement finds room, and first so do those whose machines are under half as deep as the Goal's, leaving their gaps to the Goal: in the rows a Part's Slot has to spare (below it, their flattest design that fits), else as a column a machine or two wide (their narrowest design). Each Part's design is the narrowest with rows as long as its Slot was given (two rows also from random variants); it stands against its Slot's east end, in the middle of its rows.
- **Maximize** tries Bands first where its Parts hold ten machines more than the Foretelling foretells: from the most they hold (a binary search over the packing) down to eight fewer, until one routes; then the search tries above. Elsewhere Bands comes after the search, where its Parts hold more than the search found.
- **Besides:** pole pruning repeats its pass while it removes any pole; plan entries may be Parts of one Sub-Block (`part`), take an item from a named producer Part (`from`) and ask for at least so many machines (`machines`); Internal Paths to several consumers run on parallel belts, forking through splitters; a Side Input comes to each Part on its own; copies also come as wide as the City Block, and the search tries every Sub-Block's flattest design together; Parting works in Placement one by one too, its wasted rows costed; a two-row design no pole could power in its middle band is routed again with a pole slot there.
- **Result:** Py vrauks in the 236 × 236 City Block of roboports: Maximize 55.84/min (78 paddocks) instead of 35.8/min (50); the sap extractors stand below the paddocks in a tall gap, the paddocks fill every gap the incubators leave, the two lowest west rows eight long.

## v16: A City Block of roboports fills (implemented)
Copies snake their Internal Paths first, stacks come narrow, and a stack parts round Fixtures (ADR 0024); where v16 differs from v15, v16 wins.
- **Snaking, Internal Paths first:** where more of a copy's belts would snake through its stack than fit beside it (three on Py's yellow belts), an Internal Path's do first, those whose other end has the fewest machines first, then outputs; the rest get a belt per copy (Side Inputs fan out). Before, none snaked: Py vrauks paddocks in copies of six each wanted their own belt of water barrels from the one barrel machine, every try above 31 paddocks failed to chain them, and Maximize took that for no room.
- **Narrow stacks:** in a City Block, copies also come in rows as short as keep the stack within 80% of its height, and the search also tries every Sub-Block's narrowest design that routes and stands no taller than the room, all together: side by side in Layers they fit where the squarer best designs are too wide together (changing one Sub-Block's design at a time never reached them).
- **Parting:** in Layers, where no spot of its column keeps the Fixtures off a stack's belts, the stack parts round them: from the top, each copy moves down as few rows as keep the Fixtures off its belts (its own height and six at most), the copies below with it, so the Fixtures stand in the gaps; machines a Fixture stands on make way as before. A parted stack keeps no Nooks and must fit the room; only stacks in one column part.
- **Result:** Py vrauks in a 236 × 236 City Block with roboports and big poles in a grid (Buffer 4, yellow belts, water barrels, cocoons and saps made here), five minutes a try: Maximize 35.8/min (50 paddocks) instead of 22.2/min (31). The same City Block without its Fixtures fits 70 paddocks (50.1/min).

## v15: Busy City Blocks fill (implemented)
Maximize steps past Counts that starve, busy Sub-Blocks repeat Two-Way Copies, and Layers keeps a corridor for the belts crossing a column (ADR 0023); where v15 differs from v14, v15 wins.
- **Starvation comes and goes:** whether a Sub-Block starves depends on how its machines cut into its Internal Paths' belts, not on how many there are (14 bolts factories starved where 13 and 15 did not). A number of machines whose designs starve, or none of whose designs without Starvation fits the City Block, no longer ends Maximize: once the whole numbers below it are done, the one above it is tried, once. Right after a number that starved the next try is the number just below it; after two in a row, halfway down. A try that finds no room still bounds every number above it. The result names the lowest rate above the highest that fit that did not.
- **Two-Way Copies:** where whole machines cannot fill an Internal Path's belts evenly, a huge Sub-Block also repeats a Copy of the fewest machines that fill some of them whole, each machine dropping onto the belts either side of it (3 bolts factories fill 2 belts; 5 iron stick factories the belts of 2 bolts factories; 15 copper cable factories 4); with the leftover Module they fill at least as many belts as the path has. Each of a Copy's belts out is one of the path's, wanted for the most any of them brings, and runs on to its consumers rather than through the other Copies. Copies of single machines take Side and Head-on Belts where belts above and below cannot feed them.
- **Corridors across Layers:** a column of several Sub-Blocks keeps a row across it for every belt crossing it, above, between or below them, nearest where those belts arrive (12 belts of bolts used to squeeze between the gears and the copper cable through one row).
- **Result:** Py small parts in 230 × 230 (yellow belts, fast inserters, hand size 1), five minutes a try: Maximize 7200/min (12 small parts factories) instead of 5175/min; the 12-factory try finds its layout after 3 candidates, where it took 79.

## v14: Output Drops (implemented)
Machines that put their products on a belt themselves do so (ADR 0022); where v14 differs from v13, v14 wins.
- **Catalog:** a building's drop point (`vector_to_place_result`) where it lies beside the machine: Py's soil, sand and clay extractors, washers (wpu), classifiers, ground borers, casting units and sap extractors (not their legacy twins).
- **Drop belts:** a machine row's output belt runs straight past the row's drop tiles and takes what the machines drop on the lane nearer them, with no output inserter: as many machines to a row as their drops fill a lane whatever the belt passes first (three Py soil extractors on a yellow belt), or two rows facing a band one tile high, each dropping on its own lane of the one belt between them (six). Designs try first the rotations that put the drop on a machine's top or bottom face, and a gap between machines whose connections are on their sides.
- **Support:** where a row's drops may fill their lane before a machine's turn — a machine making more than a lane on its own, a casting unit's 900 plates a minute on a yellow belt — 90° inserters in the belt's row take what its drop surely cannot onto the other lane (two fast inserters for 450/min). Without 90° inserters nothing reaches a belt against the machine, and that much starves.
- **Drop tiles kept clear:** only its own output's belt may lie on a machine's drop tile (another belt would get its products): belts dive under a drop tile no belt of its output takes, the Module and the Compound Block hold it, the squeeze keeps it beside its machine, and `validateBlock` checks it. A machine that drops onto its output's belt needs no inserter for it.
- **Preferred:** a Sub-Block's designs with the fewest output inserters at such machines come first (after Starvation), and the search ranks layouts the same way (after Starvation and Recipe Loops, before Compactness).
- **Clocks:** inserters supporting a drop clock what the drop leaves them (a casting unit's two: 15 plates in 4 s each).
- **Map:** a yellow arrow out of each such machine onto its drop tile; hovering the machine says whether it drops onto a belt.
- **Result:** Py soil, 12 extractors (1440/min): two pairs of rows of three, each pair dropping onto one belt between them, no inserter at all (before: an output inserter each); 50 extractors likewise.

## v13: One pipe material, straight runs underground (implemented)
Pipes keep to one material and run underground where they go straight (ADR 0021); where v13 differs from v12, v13 wins.
- **One pipe setting:** plain pipes and pipe-to-grounds of different materials do not connect, so Logistics has one Pipe setting: a material (pipe, niobium-pipe, ht-pipes, vessel…), its plain pipe and its pipe-to-ground (`<pipe>-to-ground`) taken together.
- **Straight runs underground:** once the block is routed and squeezed, before its poles, three plain pipes or more in a straight line, each joining only the pipe (or machine connection) before and after it, become a pipe-to-ground at each end facing out, and nothing between; a run longer than the reach takes as many tunnels as it needs, of even lengths. A run with a branch or a machine connection beside it is cut there; a run that another network's tunnel crosses along its line stays above ground. The tiles freed are there for the poles.

## v12: Inserter Clocks (implemented)
An inserter may work only while a clock signal is above 0 (ADR 0020); where v12 differs from v11, v12 wins.
- **Clocks:** an inserter's clock is what it moves while its machine runs at full speed (crafting speed, modules, productivity, a burner's Fuel): into the machine, every item on its belt the machine takes, added up (1 iron and 2 copper in 3 s: 3 in 3 s); out of it, the machine's products. Inserters on one belt into a machine, or out of one machine, share it evenly (two: half each). Counted in swings, a swing moving a hand (Inserter hand size): what it moves over the hand size, whole swings in whole seconds, in lowest terms: 3 in 3 s with a hand of 1 is a swing in 1 s, two inserters on it a swing in 2 s each; with a hand of 2, a swing in 2 s, and in 4 s each. A clock pulse enables one swing.
- **Shown:** under a result, every clock ("1 swing in 2 s"), fastest first, with the items its inserters move (hovered: how many a minute each) and how many inserters run on it; hovering an inserter on the map gives its clock.
- **Signals:** a clock's button opens a modal of signal icons: virtual signals (letters, digits, colours, check, info, dot), the block's items and fluids, then every item and fluid, with a filter and None. A clock keeps its signal from one build to the next (and in Copy setup).
- **Blueprint:** an inserter whose clock has a signal works while that signal is above 0 (`circuit_enabled`, `circuit_condition`); one whose clock has none runs freely. Without Circuit Wires the list says the inserters need wiring.
- **Catalog:** records every virtual signal a condition may name (not the wildcards, hidden or parameter ones), in the game's order, and its icon; the modal lists them all. A catalog without them (and the site, whose icons come from the Py zips) offers letters, digits, colours, check, info and dot, drawn by the page.

## v11: Making Way (implemented)
In a City Block a Fixture may stand where a machine would (ADR 0017); where v11 differs from v10, v11 wins.
- **Making Way:** Placement tells a copy's machines and their inserters from the rest of its tiles. A Fixture may stand on those, never on a belt, a pipe or anything else of the copy. Each machine it stands on is left out, at most a tenth of a Sub-Block's machines, and each costs a spot four machines' room.
- **Built apart:** the search builds such a layout again with those machines left out of their copies and as many single machines standing apart, downstream of the stack like a Breakout's, every Sub-Block where it stood; the belts are worked out for the machines that are there. Where that fails, the same candidate is tried with every Fixture kept off the machines.
- **Backtracking (ADR 0018):** where a Sub-Block finds no room, those placed before it try other spots, up to three each, the cheapest first and far apart (24 in all), so one placed early does not take the room a later one needs.
- **City Block area:** the blueprint's snap grid, even where poles shared with the neighbouring city blocks straddle its border (one entity outside the grid used to make the area the blueprint's extent, so the block could stand in the neighbours' rows).
- **Filling (ADR 0019):** a link keeps off the tiles held for its route's other links; the tile where a copy's pipes leave it is held for them from the start; machines built apart keep two columns from any box; a Sub-Block fed by other Sub-Blocks keeps a column west of it for each such link (through the slide west too); cores are also tried in rows as long as the City Block is wide; with few Sub-Blocks every pairing of their best designs is tried; machines left out go on the end of their core's last row where it has room, else stand apart together, else each apart, like machines apart taking their spots in the order their belt visits them.
- **Result:** Py nexelit plates in a 118 × 118 City Block with a roboport and a big pole in each quarter: Maximize 1458/min (81 foundries, 73 washers) instead of 797/min. Py small parts in 116 × 116 with a substation every 18 tiles: 1575/min instead of 1387/min. Empty City Blocks place as before; a try that used to fail at once may now route until its time runs out.

## v10: Nooks (implemented)
In a City Block a Sub-Block may stand in the room another's box leaves (ADR 0016); where v10 differs from v9, v10 wins.
- **Nooks:** the part of a Sub-Block's box that neither its copies nor the room their links need take: beside a copy narrower than the widest, and above or below a column of copies shorter than the stack. Placement keeps Sub-Blocks a gap apart by the tiles they need, as it keeps them off Fixtures, not by their boxes. It also tries the corners of every Nook, and spots where a placed Sub-Block stands in a corner of the new one's.
- **Layers:** a column's Sub-Blocks stand one below the other as before; a column too tall for that stacks in its Nooks, the tallest at the top.
- **Making Room:** a Sub-Block the search made room round has no Nook and stands in none, so a link that finds no way round a Sub-Block in a Nook spaces them apart again.
- **Shown:** a Maximize shows each rate that fits as soon as it is found. Before, a higher rate's layout was kept back when it scored worse than a lower one's, and the page could report a lower rate than the search found.
- **Result:** Py kicalk in 230 × 230 (clay, steam and seeds made here, 10 s a try): 206/min (132 plantations) instead of 187/min (120), the nurseries and clay pits in the Nook beside the plantations left over; in 260 × 260, 254/min instead of 231/min; in 200 × 200, 155/min as before. At 170/min the block takes 226 × 199 tiles instead of 226 × 207. Py small parts, whose Sub-Blocks leave no Nooks, places as before.

## v9: Filling (implemented)
Maximize goes on past where the Foretelling stops (ADR 0015); where v9 differs from v8, v9 wins.
- **Filling:** once the Foretelling has no whole number left to try, Maximize tries ten more of the first Goal's machines than the highest that fit, again while they fit, and half as many more after each that does not (a number no smaller than the lowest that did not fit is not tried), down to a quarter machine, the last machine slower. It replaces the two rates between whole machines.
- **Shown:** the status says when it is filling up, and how many machines more than fit it tries.
- **Result:** Py small parts in 116 × 116: 3375/min instead of 3150/min, in 47 s instead of 16 s.

## v8: Strategies side by side (implemented)
Builds run more than one layout search at once (ADR 0013); where v8 differs from v7, v8 wins.
- **Designs in parallel:** each Sub-Block is designed in a web worker of its own, all at once. A design candidate is plain data (what it is: a core or copies of a module), so the candidates pass to the searches, and a search builds any not built yet itself.
- **Strategies in parallel:** a build runs Search (tight placements first) and Spread (a wide buffer first, then tighter, then the smaller Sub-Blocks packed beside the biggest, then slides and Breakouts) side by side, each in a worker of its own. The best layout either finds is shown; the search time counts from the start, designing included. Maximize stays one worker.
- **Placement:** takes where a Sub-Block's box stands (`at`) and says where each stood.
- **Room for every belt (ADR 0014):** a link that cannot be connected spaces the blocks out: routing names the Sub-Blocks it runs between (a machine no pole can power: those about it), and the same candidate is tried next with 4 tiles more on every side of them, then 8, then 16, then every corridor and gap 4 tiles wider each time as well (six times at most). Py kicalk: Spread's pack below the plantations, which found no tile for a pole, now routes (385 × 498 instead of 507 × 436).
- **Faster squeeze:** every removable line of a pass taken out in one sweep. Py kicalk at 900/min (563 13 × 13 plantations, with clay, steam and seeds made here, only water by train): first layout after 10 s instead of 20 s; squeezing and poles on its 574 × 440 block 2.8 s instead of 9.6 s.
- **Internal Paths into copies:** a consumer built only from copies takes its belts by whole copies; where its belts would nearly fill, the path gets one belt more (kicalk seeds: five belts, not four that starved 139/min).

## v7: Recipe Loops (implemented)
A chain may take an item it makes back into itself (ADR 0012); where v7 differs from v6, v7 wins.
- **Sizing:** a step's item that a step it feeds (or the step itself) takes again is a Recipe Loop: every step's rate is its Goal rate plus all its consumers take, solved as one system, so the Goal leaves on the train and the loop is fed besides. Py arqads (caged arqads ← nests ← maggots ← eggs ← arqads): 6 made for every 1 that leaves. A machine's productivity counts. Loops that take more than they make, and fluids, come by train as before; the chain says why.
- **Shown:** the step making a loop's item says how much goes back, and into what.
- **Layout:** the loop's last link is its feedback: a belt of its own into the Sub-Block taking it back, entering its band from the east (it comes from its producer, further east), fed from a splitter on the producer's output belt whose output priority is the feedback's side, so the loop never runs short and the rest goes on to the train. The producer gets room east of it for the splitters, the Sub-Block fed back room east of it for the feedback to come down; a block standing on its own keeps a row along its top for each feedback to run back west on. Where the splitter finds no room, the feedback comes by train, and the layout ranks below one that feeds itself (Compactness ranks after that). The blueprint's splitter carries its output priority.
- **Maximize:** a try's machines are the first Goal's, each adding what it makes less what goes back into its loop.

## v6: Fan-out, Circuit Wires (implemented)
A Side Input's belts share belts from the train (ADR 0011); where v6 differs from v5, v6 wins.
- **Fan-out:** a Side Input's belts into the copies of one column are cut into runs: each run one line from the west edge past their entries, a splitter before each sending a belt off into it, ending in the last. Where the line carries less than the next entry takes, another belt from the west edge joins it through that entry's splitter, so a run needs no more belts than its copies' take fills. The cut takes the fewest belts, then the fewest splitters. A splitter faces along the line (the line runs on straight) or east; a few spots are tried for each. A run that does not route is cut into runs no belt joins, then halved, down to belts on their own; a layout whose other links then find no room is routed again with the runs after the other Side Inputs, then without splitters.
- **Shown:** splitters on the map; the Side Input list counts belts from the west edge; the blueprint's display panels stand at those, each with what it brings.
- **Circuit Wires:** a Logistics setting, none, red, green or both: every pole and inserter of the block on one circuit network, the shortest wires that join them within reach (an inserter's 9 tiles, a pole's wire reach; a City Block's poles may carry it across). On the map and in the blueprint.
- **Result:** Py fertilizer in agitators, 67 in 116 × 116 on yellow belts: 47 belts from the west edge instead of 59 (bones 7, urea 7, biomass 21), in about the same time; on express belts 19 instead of 28; 60 agitators on express belts, 13 (bones 2, urea 2, ash 3, biomass 6: the fewest that carry the rate).

## v5: Compactness as a score (implemented)
The layout search ranks valid layouts by a score in tiles instead of their bounding-box area (ADR 0010); where v5 differs from v4, v5 wins.
- **Square first:** the strip a block has beyond a square, |width − height| × the shorter side, counts in full; standing on its own, Placement grows a block toward a square too (the strip of the box it would grow to adds to each spot's cost). In a City Block, whose shape is given, it does not count.
- **Empty tiles second:** the tiles of the bounding box no machine, inserter or pole stands on. A belt or pipe fills nothing: a block whose belts run round it is no more compact for them.
- **Straight belts and pipes:** 4 for every bend — a belt turning, a pipe meeting its own pipes on both axes.
- **Shown:** the map's caption gives the score and its parts. Py small parts free-standing: 1200/min 62 × 55 (was 111 × 27), 2400/min 92 × 77 (was 117 × 58), 3000/min 111 × 97 (was 115 × 97), fewer bends each; areas a few percent larger at most.

## v4: City Blocks (implemented)
A Compound Block can be built inside a city block, around what is already there, and the search can look for the highest rate that fits (ADR 0007). Where v4 differs from v3, v4 wins.

- **City Block:** the user pastes the city block's blueprint string (or JSON, or a blueprint book: the blueprint it shows) or loads it from a file, or gives a size for an empty one. Its area is the blueprint's snap grid when everything lies on it, else the extent of its entities and tiles. Factorio 1.x blueprints are refused (import and export them in 2.0 first).
- **Fixtures:** every entity of the blueprint stays where it is, as the tiles it covers: catalog footprints (a catalog rebuilt from the data dump lists every entity's), else a built-in table of vanilla and Space Age entities; elevated rails take no ground tiles; unknown entities count as one tile and the page names them. No machine, inserter, belt or pipe stands on a Fixture; a Fixture may stand in a Module's empty tiles, and belts and pipes go round or under it.
- **Buffer:** tiles kept free inside the border on every side (default 2). The Side Input enters on the Buffer's west edge, the Side Output leaves on its east edge; display panels mark them inside the Buffer.
- **Placement:** inside the Buffer, the Goals against its east edge; Sub-Blocks also beside Fixtures and against the edges, else anywhere they fit (large City Blocks scanned in steps); then the whole block slides west as far as it fits, so only the outputs cross the City Block. Refinement slides and Breakouts keep inside and off the Fixtures. Side Inputs that would cross empty room are routed in two legs (from the column just west of the block, then from the west edge).
- **No Squeeze:** Fixtures cannot move with the lines taken out.
- **Power:** what a Fixture pole powers needs no pole of the block's; the block's poles stand inside the Buffer and join the Fixture poles' network (taken as one network already), bridged toward it best first; two poles wire within the shorter reach of the two.
- **Blueprint:** the City Block's blueprint — entities, tiles, wires, snap grid and the rest as they were — with the Compound Block added, its poles wired to the City Block's.
- **Maximize:** a checkbox in the City Block section. The Goals scale together, the first Goal's machines at full speed; each try is a whole number of them and ends at the first layout without Starvation (ADR 0008). Designs and layouts that starve are passed over unbuilt; a try ends as soon as a Sub-Block cannot be designed without Starvation (above the highest number designed without, the Side Output's Sub-Blocks are checked first), and a few candidates after its structured ones when none fits. The first try is the most machines the Foretelling says fit (bounded by the machines' own footprint against the free room); each layout found teaches it; a number it then says would span more than all the room is not tried (only with no Fixtures in the room); after a try that did not fit, the next is no more than halfway down. The map shows each layout that fits; the result can be applied to the Goals ("Use this rate").
- **Foretelling:** under the City Block settings, the page tells about how high a rate of the first Goal fits and how many tiles the Goals' own rates take (and the square block that would hold them), before any search; while Maximize runs, the status says what it now foretells.
- **Fixtures in the way:** where a Sub-Block's best design fits few spots between the Fixtures, the search starts from its design, starving no more, that fits the most (a narrow stack of machines between the columns of a substation grid). A plain build that finds no room for a layout among its structured candidates gives up early and says what the Foretelling says fits.
- **Layers (ADR 0009):** every candidate in a City Block is also tried with its Sub-Blocks in columns — producers west of what they feed, each column's Sub-Blocks stacked, the columns chosen together so the block fits the City Block's width and height (a row kept for every belt crossing a column, corridors widening with the links turning in them); a column standing on a Fixture moves up, down or west. Maximize tries those first. Py small parts in 116 × 116: 3000/min instead of 2400/min.
- **Powering a dense Module:** a pole too big for any gap of a Module (a 4 × 4 nexelit substation beside a 66-tile stack of small parts factories), and out of reach from the strips north and south of it, may prove it can be powered from beside it, west or east; the Compound Block places its poles itself. Small parts at 6 factories then design without Starvation (3600/min fits 150 × 150 and 200 × 200).
- **Designs too big:** looking for a layout without Starvation, a try ends once a Sub-Block has no design without Starvation that fits inside the City Block at all, designs too big for it are passed over before they are routed, and routing gives up when the try's time is out.
- **Shapes for a City Block:** a stack of copies taller than the City Block stands in as many columns as it needs; a column of machines with belts beside them (Side and Head-on Belts) may hold as many machines as a column as tall as the City Block, not 8 (a machine that takes more than one face's inserters can move — iron gears in assembling machines — has nothing else), and with Fixtures in the room such narrow columns are candidates even where rows would do.
- **Rates between whole machines:** once the whole numbers meet, Maximize tries two rates between the highest that fit and the next, halving the gap, the last machine slower: the other Sub-Blocks need fewer machines, and machines that starve at full speed may not a little slower; a single machine its inserters cannot keep at full speed still gives a rate. The result says why the next rate up does not fit (what sank its try, or that it is foretold to take more room than the City Block has).
- **Speed and results:** a 116 × 116 Maximize of Py small parts at 600/min (bolts, sticks, cable and gears made here): 3150/min in under 10 s, where it was 2400/min in 14 s (24 s from 3600/min); with substations along its borders and roboports inside, 2850/min (not 1800); with roboports and substations in the room, 2700/min; with a substation grid every 18 tiles, 1350/min instead of 600/min; 150 × 150 and 200 × 200, 4050/min (half a minute). Iron gears in assembling machines in 100 × 100: 48 machines, not 8. Inserter columns are not searched for targets a row has too few tiles for, and a band laid out once is replayed in every variant that has it (both give the same cores). The recipe index is built once per catalog (1.6 s for the full Py catalog, now 0.1 s). Bridging toward far-off Fixture poles is a best-first search (a breadth-first one with long-reach poles swept the whole City Block), poles of a long reach (a nexelit substation's 60 tiles) hopping between spots a few tiles apart; every wave of the breadth-first one is checked before it spreads. Placement in a City Block takes what stands placed once per Sub-Block, not once per spot, and finds the Fixtures near a box from a coarse grid.
- **Unchanged without a City Block:** the same layouts, candidate for candidate.

## Catalog
`data/catalog.json` is generated from the game's own data dump (`factorio --dump-data`, Factorio 2.0.77 with the Pyanodons modset): recipes (each fluid's `fluidbox_index`), buildings with crafting speeds, fluid boxes (their connections, whether each lets fluid through both ways, and filters) and power draw (burners with effectivity and fuel categories; machines burning a fluid with their energy source's box, effectivity and filter), poles, belt tiers and underground reaches, inserters (vectors, rotation and extension speed, energy type, `allow_custom_vectors`), fuel items and Liquid Fuels (fluids) with their fuel value, plain pipe types, the Science Packs and the sets of them researching each recipe and the recipes making each building (ADR 0121), Py's TURD upgrades from `data/py-turds.json` (ADR 0122), virtual signals, the drop points of machines that put their products on a belt themselves (Output Drop), and modules (module items with category and effect; each building's slots, allowed effects and categories and base effect; each recipe's module limits). A catalog built before modules were recorded offers none, and names each plain pipe after its pipe-to-ground. `scripts/py-farms.mjs` fills in the Py farms from the Pyanodons source instead (clone pyalienlife and the other Py mods side by side — `git clone https://github.com/pyanodon/<mod>` for pyalienlife, pyhightech, pypetroleumhandling, pyalternativeenergy, pycoalprocessing, pyindustry, pyfusionenergy, pyrawores — then `node scripts/py-farms.mjs <pyalienlife folder>`): it runs the mods' building, item and module-restriction prototypes and Alien Life's updates to the other Py mods (which turn the moondrop greenhouse, guar gum plantation and others into farms) in a Lua VM (fengari) with the data stage stubbed out, and writes every plant and animal module (category, tier, effect) and every farm's module slots, allowed module categories, base effect (-100% speed) and crafting speed (`py.farm_speed`, so a farm full of its first-tier plant or animal runs at its intended speed) into the catalog. pyalienlife master is Py for Factorio 2.1 (-100% base speed); the committed catalog is the game's own dump, Py for Factorio 2.0, where a farm has no base effect, counts as one plant or animal of its own (`py.farm_speed`: full speed / (slots + 1)) and is stopped by Py's script while its slots are empty. Regenerate after changing mods, and once for v2 (a catalog built before v2 has no inserter or fuel data and the app asks for a regenerated one):

```
factorio --dump-data --dump-icon-sprites
npm run build-catalog -- ~/.factorio/script-output/data-raw-dump.json
npm run build-sprites -- <Factorio install folder, the one holding data/> [~/.factorio/mods]
npm run build-sprites -- --dump ~/.factorio/script-output
```

Py's TURD upgrades (ADR 0122) come from the Py source, before `build-catalog`: `git clone https://github.com/pyanodon/pyalienlife`, then `node scripts/py-turds.mjs <pyalienlife folder>` (writes `data/py-turds.json`).

`build-sprites` extracts every item and fluid icon the catalog names — base-game ones from the install, mod ones from the newest zip of each mod — into `sprites/`. With `--dump` it needs no install: it fills in the icons `sprites/` lacks from the game's icon dump (`--dump-icon-sprites` draws every item, fluid, virtual signal… into `script-output/<type>/<name>.png`), each where the catalog names it. The catalog writes icon paths with single slashes (Py names some `graphics/icons//…`).

## Hosting
`.github/workflows/pages.yml` publishes the planner to GitHub Pages (https://spacemoehre.github.io/factorio-tensei/) on every push to master by force-pushing the built site to the `gh-pages` branch, which Pages serves; pushes to `claude/` branches build the site without publishing it. The site is `index.html`, `js/`, `data/` and `sprites/`, plus icons: the workflow downloads the zips attached to every Pyanodons repository's latest release and `scripts/site-sprites.mjs` extracts from them the icons the catalog names by path (else keeps the copied `sprites/` file: base-game icons, those filled in from an icon dump), finding the rest by name (`graphics/icons/**/<item>.png`). It rewrites only the published copy of the catalog.

## Implementation
- `index.html` + `js/app.js`: City Block section (blueprint string or file, size, Buffer, Maximize, "Use this rate"), Goals (item + rate) and the Production Chain overview: every step with its rate, machine count and Recipe Selection (recipe + building, filtered to buildings that can run the recipe), and every Train Input with its rate. A Goal's ingredients come by train; "Make here" on a Train Input makes it a step (its own ingredients then come by train), and "By train" turns a step back into a Train Input; each step's modules (a row per module type with its count) and the machine's speed with them (Py farms: their plants and animals), with what one machine makes a minute; logistics settings (belt, pipe — a material: its plain pipe and pipe-to-ground —, pole, inserter and long-handed inserter — electric only —, Fuel, the 90° inserters toggle, Circuit Wires, search time), the Research dialog (Science Packs, TURD upgrades), build and Stop, starvation report, Side Input/Output lists, blueprint string and JSON, and Copy setup: the saved state (Goals, items made here, Recipe Selections, logistics, City Block), the Production Chain it gives, the catalog's fingerprint (SHA-256, first 12 digits) and what the last build said, as JSON to paste when describing a problem; Saved blueprints (`js/library.js`): Save beside a City Block's blueprint or a built block's keeps it in the browser's storage (apart from the setup, the same string once) with a name (the blueprint's label or the City Block's size; the Goals' items and rates), the button then reads ✓ Saved (showing it in the library) over "Saved as … · Rename"; the library is a dialog (from the header's Saved, or the City Block's Saved…) of City blocks and Factory blocks, each with a picture of what it holds, searched, by folders that fold and are renamed (into another merges them), an entry used (a City Block's) or copied, its ⋯ menu renaming it (or a double click), moving it to a folder (one in use, none, or a new one) and deleting it on a second click. The map redraws with every better layout and shows its area.
- `js/render.js`: pan/zoom canvas map (drag, wheel, fit) with hover details, item icons on machines, belts and pipes, and the copper wires between poles (`js/layout/wires.js`, shared with the blueprint); Sub-Blocks picked up and carried to where they are moved.
- `js/setup.js`: the saved state (or a tune-layout setup) read as a build takes it, the page's defaults filled in: the Goals, the Chain Choices, the logistics, the budget and the City Block. `js/session.js`: a build, the page's and a run's without it alike (ADR 0077): the mode (build, Maximize, or filling up to the Goals), each Sub-Block designed in a worker of its own, every strategy side by side from those designs, the best layout any finds kept, a City Block a build finds no layout in filled up to the Goals. `js/jobs.js`: what a worker runs (a search, a Maximize, a design, a try, a move), its events as they come; `js/runners.js`: where (a module Web Worker each, `js/worker.js`; a worker thread, `js/node-runner.js`; in-process). Stop ends the build's workers and the page keeps the best layout.
- `js/city.js`: blueprint strings (and books) decoded, the City Block and its Fixtures read from a blueprint, entity footprints, the Buffer. `js/maximize.js`: Maximize, its tries and the Foretelling (`planner`, also used by the page). `js/layout/place.js`: Placement, Layers (`inLayers`), Parting (`part`: a stack of copies parted round Fixtures), Nooks (`nooksOf`), Making Way (`holes`: the machines Fixtures stand on) and how much of a City Block a design fits (`roomFor`).
- `js/search.js`: the anytime layout search, bottom-up (ADR 0004, 0005). It designs every Sub-Block in Dependency Order (leaves first), then tries Compound Blocks: first each Sub-Block's best design with a few placements (in a City Block, also every Sub-Block's narrowest design together), then each Sub-Block's other designs, then random changes to the best so far (a Sub-Block's design, corridor, gap, link-length weight, a Sub-Block's lift or order). Each candidate is placed, then linked, squeezed, powered and checked (`js/layout/lay.js` `layOut`, as Bands and the user's moves lay theirs out); the best by Starvation, then Recipe Loops fed by train, then output inserters at machines with an Output Drop, then Compactness (`js/layout/score.js`), then entity count is kept. Deterministic for a seed and candidate count.
- `js/design.js`: a Sub-Block's design candidates — v2's variants of its core (rows, shared bands, parallel belts sized by lanes, Belt Merge, pipe rows, outputs given the shared band first), Side and Head-on Belts for single machines, and for huge Sub-Blocks repeated Modules sized about square — ranked by Starvation (inserters, belts, lanes) and area, each routed as a Module when first needed; Breakout's designs, and Making Way's (`leaveOut`: copies without the machines Fixtures stand on, as many standing apart).
- `js/solve.js`: `solve()` runs the search for a candidate or time budget and returns the best Compound Block. `js/bands.js`: Bands — a City Block's Slots (`slotsOf`, `gapsOf`), the chain in Parts packed into them, designed, placed, linked and checked (`bands`).
- `js/chain.js`: Goals + the items chosen to be made here + Recipe Selections → the Production Chain (every step's rate, and the Train Inputs it needs), and the recipe and building options for each item.
- `js/plan.js`: Goals → Sub-Blocks (Count, rates, Byproducts, Fuel, modules). `js/modules.js`: which modules fit a building and recipe, the default ones, and their effect on speed, productivity and power. `js/fluidboxes.js`: which of a building's fluid boxes each fluid of a recipe takes, as the game assigns them — a fluid with a `fluidbox_index` that box alone, the others sharing every input (output) box in recipe order, the first ones a box more where they do not divide evenly (a research center takes arqad honey for py-science-pack-2 at two inputs, flavonoids at the third); a pipe may meet any connection of its fluid's boxes, and a building whose boxes cannot take a recipe's fluids is not offered for it. `js/flows.js`: Dependency Order, Internal Paths, Side Input, Side Output. `js/routes.js`: routes with Belt Merge.
- `js/layout/core.js`: one Sub-Block (or Module) from a variant — rotation, stacked machine rows with shared bands between them, which band and row each belt part and pipe row takes (up to 4 belts per face), Side and Head-on Belts beside single machines, row shift, gaps, pole slots, taps, Output Drops (`dropOf`: a machine's drop tile once rotated; an output belt past them takes them, 90° inserters supporting where the lane may be full, other drop tiles kept clear). A small depth-first search picks inserter columns for one machine period (repeated for every machine) so every machine gets its share of each belt and every belt row stays passable.
- `js/layout/module.js`: routes a core on its own as a Module (west to east, or with chosen parts east to west for alternate Copies), with risers for fluids in several bands, poles to prove it powers, each output inserter's lane (a machine's Output Drop counted like an inserter fixed on its lane), and where a Copy may drop its belt's head or tail.
- `js/layout/edit.js`: the user's moves (ADR 0043), reshapes (ADR 0044) and turns (ADR 0045): what a layout needs to be laid out again (`editOf`), its copies as the map shows them (`standing`), a move with the room it makes (`moveCopies`), the shapes a Sub-Block may take (`shapesOf`, `shapesToward`) and a reshape (`reshapeCopies`), a turn (`turnCopies`), and pulling the block together (`compactCopies`). `js/layout/turn.js`: a module turned as a blueprint turns (`turnModule`, `turnDesign`).
- `js/layout/compose.js`: Copies of every Module and the global routes (parts chained into belts by capacity and lanes, Internal Paths balanced, pipes one network per route), then links and pipes routed between placed Copies (rip-up and reroute on failure). `js/layout/place.js`: the Placement. `js/layout/compact.js`: the Squeeze, straight pipe runs underground (`buryPipes`), then poles.
- `js/layout/router.js`: A* belts through waypoints and pipe trees; tunnels of any hop length up to the reach (ADR 0003), never interleaved on a line; a waypoint may hold a belt, a tunnel entrance or exit (an exit only where the belt can go on). A pipe tunnel never ends on or passes under a tile that must take a plain pipe (a connection on its pipe row, or where a tap joins it).
- `js/layout/poles.js` (Minimal Pole Placement; poles may stand just north or south of the block), `grid.js`, `validity.js` (the rules every candidate and every test checks, among them only a machine's own output belt on its drop tile).
- `js/inserters.js`: approximate inserter throughput. Hand-size items per swing: a swing turns the hand 180° (90° for a 90° inserter) at the prototype's rotation speed while it extends between its pickup and drop distances; the slower of the two sets its time. Pickup and drop are ignored, so real rates run a few percent lower (fast 2.4/s estimated vs 2.31/s measured).
- `js/sim.js`: Starvation per route in belt order, plus machines whose inserters cannot move their share.
- `js/blueprint.js`: importable blueprint string + JSON, with pole wires, `pickup_position` / `drop_position` vectors on 90° inserters, module requests on machines, display panels marking the train routes and the enable condition of every inserter whose clock has a signal.
- `js/clocks.js`: each inserter's Inserter Clock, from what `js/layout/core.js` records it moves (`role`, `moves`, `sharing`), and every clock of a block.
- `js/catalog-builder.js` + `scripts/build-catalog.mjs`: data dump → catalog. `scripts/py-farms.mjs`: Py farm modules and speeds from the pyalienlife source into the catalog. `scripts/measure.mjs`: samples recipes from the catalog and reports how many solve.
- `scripts/build-sprites.mjs` + `scripts/sprites.mjs`: extract the catalog's icons from the game and the mod zips into `sprites/`, or fill in those it lacks from an icon dump (`--dump`). `scripts/site-sprites.mjs`: the Pages site's icons.

## Testing
- `npm test`: Node test suite at the agreed seams — `expandChain`, `planSubBlocks` (incl. Fuel, Liquid Fuel into the fuel box, modules and their defaults: farms by -100% base speed, or by slots taking only plants or animals), the fluid boxes each fluid takes (shared, by `fluidbox_index`, filters; py-science-pack-2's pipes at the research centers' own honey and flavonoids inputs; Py's agitators in a row a column apart, so vpulp1's Copies route; a Byproduct Use's and a General Use's solid filtered off its producers' belt to it; a belt with a Supplied Item bringing its consumers all they take, a belt of two Supplied Items sending one off and joining with the other; Py titanium plate's 21 Sub-Blocks in Layers; a try that ran out of time followed by one no more than halfway down; byproducts riding on told by belt; Throughput of a layout that starves (down the chain, backed-up byproducts); Maximize keeping a starving layout where nothing fits without; a search like one before it laying out the same from its designs; Maximize with tries at once as high as one at a time; Layers telling at once that Sub-Blocks wider in columns than the City Block fit none), `buildFlows`, `solve` (every layout passes `validateBlock`: no overlaps, belt chains with tunnels within reach at their nearest partner, feeding and draining inserters, connected pipe networks, no fluid mixing, separate networks, powered and connected poles, no custom vectors when 90° inserters are off), City Blocks (blueprint strings and books read, snap grid, footprints turned with their entities, unknown entities; a block inside the Buffer, off its Fixtures, Side Input and Side Output on the Buffer's edges, its poles wired to the City Block's substations, the exported blueprint keeping the City Block's entities, tiles, wires and grid; no poles of its own under substations; long-reach poles bridging to a far-off substation; nothing fits a block too small; Maximize finding higher rates, each fitting layout valid, its first try the most machines foretold to fit; Maximize filling 116 × 116 with Py small parts at 3000/min in columns; Py hot air in 118 × 118: 7 biomass powerplants (a belt of biomass each) in copies that fit its height, 15 RHEs' warmer bricks onto both lanes of one belt, Filling trying 1.46875 RHEs; 50 Py vrauks paddocks in a 236 × 236 City Block with roboports in a grid, narrow stacks side by side and parted round the Fixtures, the paddocks' copies snaking water barrels from one barrel machine; Bands: that City Block's gaps between Fixture rows, and Maximize starting from Bands at 78 paddocks, their native flora and moss on two belts from the west edge, each Part's belt sent off through a splitter; Py vrauks-2 in Bands at 52 paddocks, incubators in Parts of two rows and paddocks of one, lines from producers past their Parts; Parts taking an item from a named producer Part; a Sub-Block standing in another's Nook, beside a narrower copy and above a shorter column, placed one by one and in columns, where side by side and one below the other do not fit; a substation standing where a machine would, the machine built apart and all of them running; Backtracking: circuits placed where they leave their copper cable no room, and placed again so the cable fits west of them; the snap grid holding a city block whose shared poles straddle its border, a rail grid only aligning it; the Foretelling corrected by a layout found and by a try that did not fit; Filling ten machines more at a time, halving after each that does not fit, then Faster (the same machines, a thousandth short of the top, halfway down); Grown (a try above a fit laying it out again first, the machines more apart); a number whose designs starve passed (the one below it next, the one above it once, halfway down after two in a row); a search for a layout without Starvation ending before the rest is designed; the recipe index built once; Science Packs: only recipes and buildings they research offered, a selection giving way; TURD upgrades: a choice's recipes only where chosen, those it replaces gone), Liquid Fuel (glassworks in rows against each other joined through their fuel boxes, each row fed once; a mirrored machine's connections and its blueprint flag; the stone from quartz crushers sorted out by a filter splitter after them), the search's capabilities (Py science pack 2 at 450/min: 75 research centres in stacked rows with pipe rows and moss on 13 parallel yellow belts, no Starvation; Py small parts at 600/min with hand size 1, no Starvation; Py small parts at 1200/min, its Internal Paths paired part to part; 21 bolts factories in a City Block as Two-Way Copies of 3, each filling 2 belts, none starving; 500 moss farms as Copies of one Module, about square, no Starvation; a Fan-out (Py fertilizer copies sharing their belts of bones and urea, two copies each; belts joining a run where its line falls short), Spread (its widest first layout routes, every layout valid), a link that finds no room spacing its Sub-Blocks out (then every corridor and gap), placement standing a Sub-Block where the search moves it, designs handed over from elsewhere and built further by the search, Recipe Loops (sized for the Goal and the loop; the feedback a link of its own, no part of the Dependency Order; fed through a splitter giving it priority, nothing of the item by train, the blueprint's splitter carrying its output priority), a 5-belt Py recipe, Py nitrogen-mustard at 4 machines, inserter counts that scale with throughput, burner Fuel, Compactness never worse than v1 on fixed scenarios (by area), blocks of two or three Sub-Blocks about square, determinism under a seed), Modules (pole slots kept free in several bands, belts on all four sides of a machine, a Head-on output filling both lanes, every belt entering west and leaving east and trimmed per Copy, a Side Belt down several machines, 90° drops choosing their lane, lanes as a max flow), the router, poles and their wires, sprite extraction from mod zips and from an icon dump, the Py farms read from the pyalienlife source, `simulate` (incl. inserter throughput), `inserterRate`, Inserter Clocks (items on a belt added up, in lowest terms, shared by the inserters on a belt; a burner's fuel; a block's inserters sharing their machines' full-speed flows), straight pipe runs going underground (two pipes and pipes a machine connects to staying, a long run taking even tunnels within reach, a run another network's tunnel crosses staying), Output Drops (drop points turning with their machines; a belt past the drop tiles taking them without inserters on the lane nearer the machines; two rows onto one belt, a lane each; a casting unit's supporting 90° inserters, none without 90° inserters; inserters for a row whose drops may fill their lane; only a machine's own belt on its drop tile; the squeeze keeping a drop tile beside its machine; the search building soil extractors without inserters, and clocking a casting unit's supporting inserters), `encodeBlueprint` (incl. a display panel per belt from the west edge, a byproduct's splitter carrying its filter and output priority, Circuit Wires red, green or both joining every pole and inserter, signal > 0 on clocked inserters only), `buildCatalog`.
- Moves and reshapes (`tests/move.test.js`, ADR 0043, ADR 0044): the search's layouts carry what a move needs, their copies standing where the map shows them; a Sub-Block moved stands where it was put, its links routed again and every other Sub-Block where it stood; put down on another, it goes to the nearest room, or (no room close by) what stands in its way moves off; in a City Block it stays inside the Buffer and off the Fixtures, and a move out of it is refused; a machine stood apart moves on its own; an Annex's layout carries nothing to move; a stack of copies made squarer and longer, every machine fed, every other Sub-Block where it stood, carrying its new design; a reshape's own stack a column at a time first, longer along the side it lies along, nothing squarer where it is about square, no other design more than twice its box; a module turned four quarters is itself again, its machines, belts and drops turned with it; a Sub-Block turned a quarter, half round and three quarters, valid, every machine fed, its machines turned, every other Sub-Block where it stood, turned again from there; a block spread out by moves pulled back together, Compactness and box smaller, every Sub-Block as it was.
- `npm run typecheck`: `tsc --checkJs` over all modules.
- `npm run suite [-- --tier full]`: the regression suite (ADR 0073): every setup tuned so far (`.claude/skills/tune-layout/suite.json`), Maximize or a build with K candidates a try (the same layouts on any host), against the result recorded for each; exits 1 on a loss. The fast tier takes some 15 minutes three at a time, the full one some two hours.
- `node scripts/measure.mjs [samples] [seed] [budgetMs]`: success rate, failure reasons and time on sampled catalog recipes at 2–4 machines.
- UI checked in headless Chromium (Playwright): Production Chain (small-parts-01: its ingredients by train, then bolts made here and back), recipe and building per step, a build with a made step, build, progressive map updates with area, icons, pole wires, Stop, settings (inserters, Fuel and Liquid Fuel shown only where a machine of the chain burns one, 90° toggle, search time), modules per step and the machine speed they give (a moss farm starting on 15 moss: 1, 125 farms; on 5: 0.375, 334 farms; on 15 moss-mk04: 3.81, 33 farms), blueprint vectors, Copy setup (before and after a build, the clipboard holding what the page shows), Inserter Clocks (the list, the signal modal and its filter, Escape, a pick reaching the blueprint), persistence, phone width, moving Sub-Blocks (dragged once selected; pressed and held on a phone; the Inspector's arrows; pushed neighbours; Undo; refused outside a City Block), reshaping them (the right-click menu, its Squarer and Longer; a square one refused), turning them (the menu's Turn clockwise; R twice while dragging, the preview turned), Pull together, Saved blueprints (saved twice once, renamed from the note, moved to a new folder from the menu, Escape closing the menu and not the dialog, a City Block's back in use, phone width).

## Known limitations
Measured with `scripts/measure.mjs` (300 sampled Pyanodons recipes at 2–4 machines with their default modules, 3 s search each, vanilla inserter data standing in until the catalog is regenerated): 92.7% solve, 2.8 s a recipe on average (v2: 90.7%, v1: 79.3%). Of the rest, 15 of 22 have more belts than fit around a small machine or no room for their inserters, 4 burn a fuel other than coal, 3 fail on fluids.
- A row of machines reaches at most 4 belts per face; a machine alone in its row also takes Side and Head-on Belts (up to 12 belts around it). Recipes needing more after Belt Merge are rejected with an error, and small machines (3×3 assemblers) with many ingredients often have no room for the inserters their belts need. Py cranes are not used.
- About 1% fail on fluids: a connection boxed in by the machine's other connections and belts that the pipe cannot leave, or a pipe that cannot reach the rest of its network.
- Every machine in a row uses the same inserter columns (one period repeated); a layout that would need different columns per machine is not found.
- Inserter throughput ignores pickup and drop time; the hand size is a setting.
- Output Drops are used on a machine's top and bottom faces (the rotations that put them there): never by a belt along its side. A row's supporting inserters are sized for the machine its belt passes last, so a row whose drops do not fit their lane gets an inserter at every machine; without 90° inserters a machine making more than a lane starves the rest.
- Straight output inserters fill only the far lane, and a drop onto a belt's curve counts on the worse lane. A machine making more than one lane holds (bolts at 600/min on yellow belts) needs a Head-on output or rows facing its belt from both sides; where the pairing of an Internal Path allows neither, it starves.
- An Internal Path feeds each consumer machine from one belt, and each belt from a run of producer machines: when the machines do not split evenly (13 iron-stick machines into 5 belts), some belts bring less than their consumers take. Py small parts at 1200/min with hand size 1 on yellow belts lays out in about 4 s but runs some 1,200/min short (bolts and iron sticks beyond a lane); at 2000/min, about 1,800/min short. Faster belts or a higher hand size make such blocks far easier.
- Splitters are not used: a Head-on input ends its belt, so it serves only where a machine gets a belt of its own; Side Belts serve the machines that share one.
- A Fan-out feeds copies in one column, or Sub-Blocks each taking a Side Input on a route of its own whose belts carry the same items (copies in several columns do not share), and its splitters stand within 8 tiles of the entries they feed (across Sub-Blocks, 8 columns west of them and 4 rows above or below): beside a column of copies against the west edge (its fluids' trunk right before the entries, every belt bound further east passing there) there is often no room, and those copies keep a belt each from the west edge. Placement leaves no room for a Fan-out of its own. On yellow belts, items a copy's band takes 80% of a belt of (Py fertilizer's ash and biomass) save a belt only through joining belts, which rarely route; faster belts take a block far closer to the fewest belts that carry its rate.
- The search is a randomised local search: it finds good layouts, not proven optimal ones, and harder blocks need more search time. Py science pack 2 at 450/min: a starvation-free layout of some 18,900 tiles in about 12 s.
- Belts snaking through the Copies of a stack turn beside it, each in a lane of its own, at most (min(belt reach, pipe reach) − 2) / 2 of them per stack (one on vanilla yellow belts); beyond that the Internal Paths snake first, then outputs, and every Copy gets its own belts for the rest. Copies may stand in several columns, but each column needs its own turning room, so one column usually wins.
- A Py farm for Factorio 2.0 whose modules are all removed is planned at its own speed, though Py's script stops it.
- Machines heated by their fluid's temperature (Py's TURD compost plants) are not supported. Machines join through their fluid boxes only along a row. One byproduct per belt is sorted out.
- Fluids Between in more than two rows joins each fluid's pipe bands in a riser beside the stack, not by a stub of its own per band at the west edge.
- A Recipe Loop's feedback is tapped only off belts its producer's items leave on (to the train or the Sub-Blocks it feeds) that no splitter pair joins; standing on its own the block keeps a row along its top for each feedback, in a City Block it finds its way between the rest, and where it finds none the loop's item comes by train (the layout ranks below one that feeds itself). Fluids in a loop, byproducts a recipe takes back (Py's queens: 1 in, 0.999 out), byproducts a step makes less of than the chain takes and loops taking more than they make come by train.
- Icons with several layers (tinted, overlaid) show only their first layer.
- Pole placement is locally minimal (no pole can be removed), not a proven global minimum.
- Custom/mod entity definitions are deferred (see Requirements).
- Bands cuts a City Block at one Fixture column at most and gives each Part one or two rows of a whole design, one Part to a Slot (two of one row one above the other, or two of the Goal side by side; a Slot's rows a Part leaves stay empty); its producer Parts fill their Slots (spare machines run slower); whether its layout routes comes and goes with the Count, so Maximize bisects below the most its Parts hold and tries once two above the best, and may miss a Count that routes. Lines from producers and the Side Inputs' lines share the four columns between the west edge and the west Parts: at 60 Py vrauks-2 paddocks the Side Inputs come in on a belt per Part (15 from the west edge, where four would carry them). The outputs leave on a belt per Part. The search alone has no Fan-outs from producers.
- In a City Block the Side Input always enters on the west, the Side Output leaves on the east; the block is not squeezed, so it packs looser than one standing on its own; a Sub-Block stands in another's Nook only whole (Copies of one Sub-Block are not spread over several Nooks), in Layers only where its column does not fit otherwise, and the Nooks of a block standing on its own are left empty; Sub-Blocks never bend round a Fixture, though a Fixture may stand where a few of their machines would (Making Way: a tenth of a Sub-Block's at most, each built apart; never on a belt or pipe; in Layers a stack of copies in one column parts round them, Parting), so a dense grid of Fixtures (substations every 18 tiles) leaves room mostly for designs that fit between them (Py small parts in 116 × 116: 1575/min there, 3375/min in an empty block): a Sub-Block's machines in one row cannot split its output onto several belts, and copies of a smaller Module cut an Internal Path into belts unevenly where no Two-Way Copy fills them (the Count rounded up leaves machines too slow to fill a belt and a half each), so a busy Sub-Block may have no design narrow and short enough. Large City Blocks of busy machines are limited by their belts: every Py small parts factory takes two and a third yellow belts, and where many belts cross columns of Layers their links take long to route or find no way (Py small parts in 230 × 230: 7200/min, the 14-factory layouts' links from the bolts round the gears and cable to the small parts factories finding none). Maximize passes one number whose designs starve, not two in a row. A City Block's poles are assumed to be one network already. Maximize gives the highest rate the search finds a layout for, not a proven maximum: Filling stops below a quarter machine (then Faster runs the same machines faster, ADR 0093), and a try that runs out of time counts as not fitting. The Foretelling knows of Fixtures only the tiles they take and how much of the room they break up, and nothing of designs that starve; it learns how loosely a City Block packs from the box round a layout's Sub-Blocks, which in Layers spans nearly all of it, so Maximize may climb a machine a try (Py vrauks among roboports: 31 to 50 paddocks, some 30 s each).
