# Factorio Factory Block Blueprint Tool

A web tool that turns a list of item-rate goals into a packed, belt/pipe-routed, simulated Factorio blueprint.

## Language

**Goal**:
An item and a target production rate (items/minute), independent of how it is produced.
_Avoid_: recipe rate, item goal (when a recipe is implied)

**Recipe Selection**:
The recipe (and building tier) currently chosen to make an item of the Production Chain — a Goal or an ingredient made in the block. Re-choosable without changing the Goal itself — each step has exactly one active Recipe Selection at a time. Multiple recipes may be able to produce the same item; picking among them is a separate concern from stating the Goal. A step whose building is not chosen runs in a building the user chose for another recipe that runs it too (the one chosen for most), else in the fastest one the Science Packs research (ADR 0129).
_Avoid_: baking a fixed recipe into Goal identity

**Production Chain**:
The Goals plus a Sub-Block for every ingredient the user chose to make in the block, each with its Recipe Selection. By default a Goal's ingredients are Train Inputs; making one here adds its step, and its own ingredients become Train Inputs in turn. Each step's rate is its Goal rate (if any) plus what its consumers take, a Recipe Loop's included; a machine's productivity counts.
_Avoid_: recipe tree (it is not always a tree: steps share ingredients, and loop)

**Recipe Loop**:
A step's item that a step it feeds — or the step itself — takes again (arqads for arqad eggs that make arqads). The chain sizes every step of the loop so the Goal still leaves on the train and the loop is fed besides (a loop giving back five of every six arqads makes six times its Goal). Its last link, back into the loop, is its feedback: a belt of its own from the producer's output, through a splitter whose output priority is the feedback's side, so the loop never runs short while the rest goes on. A loop that takes more than it makes, or one of fluids, comes by train instead.
_Avoid_: cycle (the chain's word for what comes by train)

**Chain Choices**:
What the user chose about the Production Chain beside its Goals: the items made in the block, each step's Recipe Selection, the Byproduct and General Uses, what leaves by train too, the Destroyed Fluids, the Science Packs and the TURD Upgrades. They stay as chosen while Maximize scales the Goals.
_Avoid_: options (the chain's other settings), state (the page's whole saved state)

**Science Packs**:
The packs the user researches with. Only recipes and buildings on at start, or unlocked by a technology they research (its prerequisites' packs counted), are offered; one no research unlocks (a mod's script: Py's TURD upgrades) is not. None chosen (every pack ticked), every one (ADR 0121).
_Avoid_: research, tech level

**TURD Upgrades**:
Py's technology upgrades: researching one (kicalk upgrade) the player chooses one of its choices (wire netting), which unlocks recipes and replaces others. Optionally chosen beside the Science Packs: then only the chosen choices' recipes are offered, those they replace no longer (ADR 0122); a choice's buildings replace those it names, and the buildings it affects take its effect on speed, productivity and power, as Py's hidden beacon gives it (ADR 0123).
_Avoid_: sub-tech (Py's word for a choice)

**Train Input**:
An item the Production Chain does not make but receives by train: an ingredient of a step that the user has not chosen to make here (the default), one no recipe makes, or a Recipe Loop's that cannot feed itself (a fluid, or one taking more than it makes). Train Inputs are what the Side Input carries.
_Avoid_: raw material (a Train Input can be any intermediate)

**Count**:
The number of assembler buildings a Sub-Block needs to meet its Goal's target rate: `ceil(targetRate / ((building.craftingSpeed / recipe.time) * recipe.outputs[item] * 60))`. Rounded up, it leaves headroom: the machines could run a little faster than the plan needs, and do so where one of them cannot get its output away — as far as their inputs keep up (belts from the train with room to spare do, an Internal Path brings only what the plan needs).
_Avoid_: assembler count as a user input (it's derived, not entered)

**Byproduct**:
An output of a Recipe Selection's recipe other than the Goal's target item, produced incidentally by multi-output recipes (e.g. oil-processing). Not tracked as fulfilling other Goals in v1 — unconsumed overflow, leaving by train unless a Byproduct Use takes it. Where it shares a belt with an item consumers take, a filter splitter right after its producers sorts it out on to the east edge (Splitter). It is always sorted out where any layout does, even with fewer machines; sorted-out belts of one byproduct merge through a splitter while each lane carries half a belt at most (ADR 0052).
_Avoid_: treating byproducts as satisfying other Goals automatically

**Recycled Byproduct**:
An ingredient a step would bring by train that another step of the chain makes at least as much of as a byproduct, or a Byproduct Use as one of its products: it comes from that step instead (fed back through a splitter where that closes a loop), what is left over leaving by train (Py's sodium hydroxide gives its lime the limestone it takes, ADR 0035; Py titanium's recrushed rejects give the sand its gravel, ADR 0041). Fed back, a solid only where one lane of the chosen belt carries all the solids its step makes, or from a Goal's step: then each of its output belts without a tap gathers its share onto the feedback belt (a Gatherer: a filter splitter and a belt side-loading onto the feedback; ADR 0039, ADR 0040). Where the catalog has valves one can build, a fluid too, though it closes a loop or covers only part of what is taken, the train bringing the rest: a Fed-back Fluid (ADR 0062).

**Fed-back Fluid**:
A fluid a step makes besides its item that the chain also takes: it goes to the steps taking it first, through its pipe to them, and the step making it (or the train) makes only the rest, through a top-up valve into that pipe; its spare leaves through an overflow valve on a pipe of its own, to the train or destroyed. Where it covers all they take, what makes the rest still makes a hundredth of it, so a loop starts (Py coalbed gas: its extractors' water back into its vacuum pumps, one offshore pump). Only where the catalog has valves one can build (ADR 0062). A loop given back just as much as it takes, a Closed Loop (Py's molten salt, from the heat exchangers back into the powerplants heating it), has no spare: the train only fills it, no overflow valve (ADR 0070). Where the step making most covers it short, another step making at least the rest tops it up through the same valve, and none comes by train (Py purex concentrate 1: the antimony phosphate step's and the sb-oxide Use's, ADR 0139).
_Avoid_: recycling a fluid without valves (its producers stall or its consumers starve as pressures settle)

**Leaving by Train Too**:
An item made here that the user wants on the output side besides: what its consumers leave goes on to the east edge — an item through a splitter cut into its belt that gives the consumers' side priority, a fluid through an overflow valve off its pipe (ADR 0062).

**Destroyed Fluid**:
A fluid leaving by train that the user sends to the building the game destroys it in instead (Py's sinkhole for liquids, gas vent for gases): its pipe ends there rather than at the east edge (ADR 0062).

**Byproduct Use**:
A step the user adds for a byproduct of a step — a recipe taking it — that takes all of it, sized by what that step makes (Py's iron slime from the hydroclassifiers making iron pulp, to unslimed iron). What it makes goes to a Byproduct Use of its own, else to the steps taking it (a Supplied Item, or a Recycled Byproduct where it would come by train), else leaves by train. Its item may also be made by a step of the chain: they are two Sub-Blocks (ADR 0034, ADR 0041). A solid it takes off a belt carrying items on to other Sub-Blocks is filtered off to it right after the producers, as a Recipe Loop's feedback is, never riding on to where that belt ends; where another step's of it joins that belt (a Supplied Item), it rides on as before (ADR 0054). It may take a share of its item only (`share`), the rest leaving by train or, a General Use's, taken off its belt by steps taking it as another ingredient (ADR 0126).

**Byproducts Processed into the Goal**:
The Byproduct Uses the chain's *Process into …* button adds: the recipes, and how much of each, that turn the chain's byproducts into the most of its first Goal (a linear program; Py's plutonium shuffles, the separation 60 → 0.83/min for 60 pu-238). Each recipe a Use of a byproduct only it pins, its share of what is made; those several take come off the pinning Use's belt. The user's Uses of the Goal's byproducts give way to it (ADR 0126). Where the byproducts' belts form a loop (each isotope made by several shuffles and taken by others), each maker's is tapped off its own belt into each taker, its share, never joining another's belt (ADR 0127). A belt all of whose products are tapped off, none for the train, ends in one of its takers itself, its share, the rest filtered off before it; not where that taker leads back to it (ADR 0132).
_Avoid_: byproduct recipe (it is a step of the chain), sharing a byproduct among Uses

**General Use**:
A Byproduct Use the user adds for an item rather than a step's byproduct, from the byproducts leaving by train: one step of its recipe takes all of the item every step (and Use) makes besides its own, but where a Use names that step for it. It takes it from the step making the most, the others' belts or pipes of it joining that one's on its way (Py's ti rejects from the grade 3 screeners and the ti-enriched dust, one recrusher; ADR 0041, ADR 0042). Where it takes more of a solid than a belt carries, it takes it on a belt tapped off each step's instead, every machine from either (Py's BOFs taking coal from the crushers and the screeners; ADR 0064). One of a fluid by a recipe a step or another Use runs already is that one's, not a step: the fluid is fed back to it (Py's purex antimony void taking sb phosphate 2 and purex concentrate both; ADR 0130). Likewise an item made by the recipe a step runs already, and made by it, is that step's byproduct, not a step of its own (ADR 0130). A solid one takes all of, from Goals' steps, that a step would bring by train goes to that step first, the Use the rest (Py's coke fuelling the redhot coke, the rest gasified; ADR 0134).

**Supplied Item**:
What a Byproduct Use makes of an item a step of the chain makes, or a step makes besides its own item (a solid; one it takes itself through the steps before it tapped off into the steps taking it, ADR 0127): it joins that step's on its way to the steps taking it, and the step makes that much less (Py titanium: the recrushers' grade 3 titanium joins the grade 3 screeners'; Py antimony: the grade 1 screeners' grade 2 joins the jaw crushers', ADR 0128). The Use's belt side-loads onto the step's belt ahead of the first consumer taking it — from a filter splitter after its producers where the rest goes on — and its pipe joins the step's network. A solid only where one lane of the chosen belt carries all the solids the Use makes; none where the step would then make none: then that step is not made here, its item a Recycled Byproduct from the Use, what is left over by train (Py tin: the gravel's sand, no soil washing; ADR 0131). Where its belt or pipe finds no way there, it goes to the train and that consumer starves (ADR 0041). The Use's belt is planned for it too, up to the splitter sending it off; a belt of two Supplied Items and nothing else sends the first off and ends side-loading the second (ADR 0055).
_Avoid_: feeding a consumer from two belts (one belt into it, the Use's joining it)

**Output Side**:
An edge of the block the products leave across to the train, as the user chooses them: right (east, by default), up, down or left, one or several; each belt or pipe to the train leaves across whichever it reaches soonest (ADR 0069, ADR 0114).

**Input Side**:
An edge of the block the train brings what it takes across, as the user chooses them: left (west, by default), up, right or down, one or several; each Side Input comes in across whichever is nearest where it goes (ADR 0114), with several shared so each takes about as much (Input Spacing, ADR 0117).

**Input Spacing**:
How the belts and pipes from the train stand along the Input Sides (ADR 0117). Across several Input Sides each line has a side of its own, the largest first onto the side taking least so far (by rate, belts and pipes apart), lines swapping sides where the loads stay as even and their ways in are shorter. On the layout shown each belt from the train, in its order along its side, gets its place, the middle of its equal stretch of the side: its first stretch is routed again from there, or as near as a way is free; nothing else moves (the search ranks, and Maximize builds on, layouts as routed).
_Avoid_: Slot (a Part's room in Bands)

**Fluid Temperature**:
What a recipe takes a fluid at (a minimum, a maximum) and makes it at; a fluid with none comes at its default. A step taking a fluid at a temperature only takes it from a step making it so, and pipes of a fluid at two temperatures stay apart (ADR 0067).

**One Item a Belt**:
The user's rule: every belt carries one item. A Sub-Block whose byproduct would ride on its item's belt into a Sub-Block puts each product on a belt of its own, its output inserters filtered to it; a byproduct only the train takes is sorted out after the producers by a filter splitter. A step taking an item off several producers' belts takes its share off each. Off ("mixed outputs"), the products share one belt (ADR 0066).
_Avoid_: sorting belts, filtered outputs

**Fuel**:
The item a burner machine burns, treated as one more ingredient of its recipe, at the rate its power draw requires: made in the block where the user makes it (the chain sizing its step for it), else by train (ADR 0063). Only machines take fuel; inserters are always electric. Chosen only where a machine of the chain burns an item. A burner that cannot burn it (Py's biomass powerplant) burns the one chosen for its own fuel category ("Biomass fuel"), by default that category's of most energy (ADR 0070). A Fuel item with a Burnt Result (Py's coal and coke leave ash) leaves one for each item burnt: a Byproduct of the step burning it, by train, to a Use, or taken back, as any other (ADR 0076).
_Avoid_: fuel for inserters (burner inserters are never used)

**Liquid Fuel**:
The fluid a machine burning one burns (Py's glassworks and smelters): one more fluid ingredient of its recipe, at the rate its power draw requires, made in the block where the user makes it, else by train, on a pipe of its own into its energy source's box. The user's choice, unless the machine burns one fluid only; chosen only where a machine of the chain burns a fluid. A machine heated by its fluid (Py's compost plant TURD) takes its heat instead: the fluid comes at the machine's top temperature, each unit giving the heat above its default (ADR 0123).

**Joined Through**:
Machines of a row standing against each other whose box for a fluid has connections on their west and east sides that let it through both ways: their boxes join without a pipe, and the row takes the fluid by one connection, east of its last machine. Machines whose west and east connections carry other fluids (Py's agitators) keep a column between them instead: two pipes side by side would join (ADR 0053).

**Mirrored**:
A machine standing mirrored (Factorio 2.0): its fluid connections and drop point flipped east to west before it turns. Tried where that puts them where no rotation does, and every second row of Fluids Between.

**Modules**:
The modules a step's buildings hold — speed, productivity and efficiency modules, and for Py farms the plants and animals that make them work. Chosen per step of the Production Chain; they set its Count and power draw, and the blueprint asks for them in every one of its machines.
_Avoid_: beacons (not modelled)

**Sub-Block**:
The unit of `count` assemblers (plus internal belts/inserters) built to satisfy one Goal's Recipe Selection. Its machines may stand in one or more rows; facing rows can share the belts between them. It is built from one Module, or from Copies of one Module (and a smaller Module for the machines left over), standing as one rectangle — but for machines a Breakout stands apart, and in Bands, where it stands in Parts. The layout search chooses the arrangement.
_Avoid_: block (ambiguous with Compound Block)

**Module**:
A Sub-Block's machines — all of them, or a share that is repeated — with their inserters, belts and pipes, laid out and routed on their own: every belt enters on its west edge and leaves on its east edge, every fluid reaches its west edge (an input) or its east edge (an output). Each Sub-Block is designed as Modules first, from the leaves of the Production Chain up; the Compound Block only places them and links them. A huge Sub-Block repeats one Module, sized so its busiest belt is used up and the stack of its Copies comes out about square: pairs of short rows facing the belt between them rather than one long row. In a City Block, a few big machines whose rows (as long as their busiest belt feeds) would stand taller than most of its height repeat one too (Py biomass powerplants, a belt of biomass each: ADR 0071). So do fewer machines where every whole Module of them starves: machines each taking or making most of a belt want a belt a Copy, which no row of them shares (Py bolts, 600 sticks a minute in and 600 bolts out: Copies of one, ADR 0074).
_Avoid_: chunk, tile (a tile is one grid square)

**Copy**:
One placement of a Module in the Compound Block. A Sub-Block's Copies stack; every second one is the Module routed the other way round, so a belt the Module does not use up snakes from Copy to Copy, turning beside the stack. Beside a stack there is room for as many snaking belts as the belt and pipe reach allow (three on Py's yellow belts); where more would snake, an Internal Path's do first, those whose other end has the fewest machines first (one water-barrel machine's belt cannot split into one for every Copy of vrauks paddocks), then outputs, and the rest get a belt per Copy (a Side Input fans out). A Copy drops the belt it does not need: before its first inserter where nothing feeds it, after its last where nothing takes it on. A Two-Way Copy holds the fewest machines that fill some of an Internal Path's belts whole, each dropping onto the belts either side of it (Two-Way Output: 3 bolts factories fill 2 belts for small parts factories): each of its belts out is one of the path's, wanted for the most any of them brings, and runs on to its consumers, not through the other Copies. Where no whole Module of a Sub-Block routes though its core starves nothing (two chipshooters take eleven belts, more than two machines in a row or a column share), it repeats a Module of fewer machines, one a Copy too, the Copies abreast: a column each, none reversed, the Module with the fewest Head-on Belts, each belt running through one Copy straight into the next (ADR 0113).
_Avoid_: instance (code word), clone

**Link**:
A belt (or pipe) routed in the Compound Block between Modules: from a Copy's exit to the next Copy's entry along one route, from the train's edge to a Copy, or from a Copy to the train. Only Links are routed when Modules are placed.
_Avoid_: connector, wire (wires join poles)

**Side Belt**:
A belt along the west or east side of a machine standing alone in its row, one or two tiles out, its inserters against the machine; one Side Belt runs down as many machines of a stack as it can feed, crossing the bands between them underground. Machines whose belts above and below cannot bring them enough take more from Side Belts; the machine stands apart from the next to make room.
_Avoid_: side input (that is the train's)

**Head-on Belt**:
A belt meeting a machine's west or east side square on: an input arrives from the west and ends against the machine, an output starts against it and leaves east. 90° fast inserters stand either side of its end tile and long-handed ones beside the next tile, reaching the machine two tiles away and the belt beside them, so an output fills both lanes. Since it ends (or starts) its belt, a machine has one only where it gets a belt of its own.
_Avoid_: dead-end belt

**Compound Block**:
The full packed layout combining every Sub-Block for the current set of Goals, plus poles, inter-block belts/pipes, and side input/output paths.
_Avoid_: factory, blueprint (Blueprint is the exported artifact, not the layout)

**City Block**:
The area a Compound Block may be built in instead of standing on its own: the blueprint of a city block — its snap grid (entities shared with the neighbouring city blocks may straddle its border), else the extent of its entities and tiles — or a size given. Its entities are Fixtures. The Compound Block stands inside its Buffer, its Side Input entering on the Buffer's west edge and its Side Output leaving on its east edge, slid as far west as it fits so the Side Input's many belts come in short and only its outputs cross the City Block. It is not squeezed: the Fixtures stay where they are, and so does everything else.
_Avoid_: site (code word), block on its own (ambiguous with Compound Block)

**Fixture**:
An entity of a City Block's blueprint — a pole, roboport, radar, lamp, rail… It stays where it is: nothing of the Compound Block stands on it, though it may stand in a Module's empty tiles or where a machine would (Making Way), and belts and pipes pass round or under it. A Fixture pole powers what lies in its supply area; a City Block's poles are taken as one network already (its blueprint wires them), and the Compound Block's own poles join it. An entity whose footprint the catalog does not know counts as one tile, and the page names it.
_Avoid_: obstacle

**Buffer**:
The tiles kept free inside a City Block's border, on every side, for the belts the user lays to the Side Input and from the Side Output.
_Avoid_: margin (the Compound Block's own rows around it)

**Maximize**:
Finding the highest rate of the Goals whose Compound Block fits the City Block without Starvation, the Recipe Selections, modules and items made here as chosen. The Goals scale together, so the first Goal's machines run at full speed: each try asks for a number of them and runs the layout search until it finds a layout that starves nothing. A try ends at once when a Sub-Block cannot be designed without Starvation, and soon after its structured candidates when none of them fits (one whose first layouts do not fit seldom finds one later). The first try is the most machines the Foretelling says fit; then the bounds close in — after a try that found no room or ran out of time, or the second in a row whose designs starved, no more than halfway down; right after one that starved, the number just below it (a try that ran out of time gets no retry with spare machines; the highest that fit is tried again with byproducts sorted out only where a belt rides one alone, ADR 0056). Once nothing more fits without Starvation, layouts that starve are taken where they deliver more (Throughput): one more Annex in the room left, or where no Annex follows, more machines above the highest that fit (ADR 0057) — and, with no Fixtures in its room, a number whose layout the Foretelling, taught by a layout found, says would span more than the City Block's whole room is not tried. Starvation comes and goes with the Count (how its machines cut into the belts of its Internal Paths), so a number whose designs starve, or none of whose designs without Starvation fits the City Block, bounds the tries only until the whole numbers below it are done: then the one above it is tried, once. Then Filling: from the highest that fit, ten machines more, again while they fit, half as many after each that does not (a number no smaller than the lowest that did not fit counts as not fitting), down to a quarter machine, or a tenth of those that fit where that is less (1.3125 RHEs: 1.46875 tried) — never held back by the Foretelling. Each try above the highest that fit lays that one out again first where its Sub-Blocks gain only a few machines (Grown). Then Faster: the machines of the highest that fit, run faster. A fractional number runs all the machines but the last at full speed (the other Sub-Blocks need fewer machines than the next whole number's, and machines that starve at full speed may not a little slower). Then, with Fixtures in its room, Giving Way. Then Annexes in the room left, while one fits. On a machine with several cores, several tries run at once, a worker each (Tries at once).
_Avoid_: optimize (the layout search optimizes Compactness)

**Faster**:
Maximize's last step up, after Filling: the machines of the highest that fit run as fast as they may without a machine more in any Sub-Block (each Sub-Block's Count is rounded up, so 3.625 wood processors need the Sub-Blocks 3.696 do), a thousandth short of that (at the top one machine runs at full speed, and a layout of it seldom stands without Starvation); where that does not fit, halfway down, while the step is an eighth of Filling's last. The same machines need the same room: it most often fits, often the same layout. A miss of it says nothing of more machines: no reseed, starving try or "does not fit" takes it (ADR 0093). Not in an Annex (whole machines).
_Avoid_: Filling (Filling adds machines)

**Grown**:
A Maximize try above the highest that fit, its first candidate: that fit laid out again, each Sub-Block of the design it had there (its machines then, the shape matched among this try's designs), placed first where it stood, the machines it gains apart together in a gap (Breakout). Only where some Sub-Block gains machines and none more than a few (three, or a tenth). Not counted among the search's candidates, its designs drawn from a random source of their own, its retries behind the search's own: where it does not fit, the try goes on as without it. Where its belts starve by a few of a producer's machines, the spare machines retry runs it again. The search placing every Sub-Block anew packs another way each Count, and the next machine often finds no room where the fit's room would hold it (ADR 0094).
_Avoid_: incremental layout (the rest of the try searches as before)

**Tries at once**:
Maximize running several tries side by side, each in a worker of its own (on the page, as many as the machine has cores but one, a gigabyte of its memory each). Beside the try the bounds call for come those they would call for next: were the tries under way all not to fit (no more than halfway down from the fewest of them), and were the fewest of them to fit (halfway between it and the next): a bisection. Every outcome closes the bounds as it comes; a try that can no longer tell anything is stopped (at no more machines than fit, at more than found no room, or begun on the hope that one which did not fit would). Annexes' tries too; with 4 at once or more, Annexes run beside two first layouts side by side (the one with most machines, and the one with most machines and Annex room together), the more they make kept. The tries sorting byproducts out, and those that may starve, run ahead of their turn and are taken in turn. Starvation and routing come and go with the Count, so a try above one that ran out of time may fit: one at a time, the bounds seldom reach it (ADR 0060).
_Avoid_: threads (they are workers, each with its own catalog and search), parallel search (the layout search itself is one candidate at a time)

**Annex**:
A second Compound Block of the same chain, smaller, in the room a City Block's layout leaves once the chain grows no further there: each of its Sub-Blocks a Sub-Block of its own (its own dependents too), linked only to its own, its Side Inputs from the west edge (a belt of one item off a splitter on the layout's belt of it, where one belt carries both: ADR 0061) and Side Output to the east edge. Laid out with everything built before it as Fixtures (their belts, pipes and tunnels as such, its poles joining theirs), maximized there (one of the first Goal's machines first: none fitting, annexing ends; its room only the stretches one of them fits in with a tile round it; Filling down to one machine, or the cap), and added to the layout; again while one fits. A fluid a built pipe has enough to spare of comes from there (Draw). A fixed rate a City Block does not fit fills up to it so: the highest that fits up to it, then Annexes.
_Avoid_: spill-over, second factory, Part (a Part is one Sub-Block's piece in Bands, linked to the others)

**Draw**:
An Annex's Side Input of a fluid joining a pipe built before it rather than coming from the west edge: a pipe of the train's fluid (from there or the west edge, whichever is nearer), or of one made here whose producers make enough more at full speed than their consumers take (from there only; with too little, the Annex makes it itself). The Annex's pipe becomes part of the route it draws from.
_Avoid_: tap (a Recipe Loop's feedback is tapped off its producers' belt)

**Extension**:
A built Sub-Block of a fluid made here grown, rather than an Annex making that fluid in a small Sub-Block of its own. The last layout with a Sub-Block of the fluid is laid out again, making as much more of it as the Annex takes, with the steps feeding it grown to match. That extra stays on its pipe and does not leave by train. The layouts after it are laid out again as they were, then the Annex, which now draws the fluid from that pipe. This is kept only where all of it fits and the Annex needs fewer Sub-Blocks.
_Avoid_: growing (Filling grows the first Goal's machines)

**Foretelling**:
How much room a Compound Block in a City Block takes, told before it is laid out: each Sub-Block's machines take so many tiles each (at first their building with a band of belts above and below and a column beside it, then what that Sub-Block's last design took), spread out by how loosely the City Block packs them (at first a guess, then what a layout found spans — among Fixtures not one whose box spans nearly all the room, which says only that it fit; a try that finds no room teaches it still, ADR 0104), against the City Block's room (inside the Buffer, less its Fixtures — and the more of its stretches as big as a few machines' Modules its Fixtures break, the less room, since a grid of substations leaves room only for what fits between them). The page tells it with the City Block — about how high a rate fits, and how many tiles the Goals' own rates take — and Maximize tries by it. It knows nothing of designs that starve; only a try tells.
_Avoid_: estimate (says nothing of what it is for), prediction

**Dependency Order**:
The order of Sub-Blocks derived by topologically sorting on item overlap (Sub-Block A precedes B if A's recipe output is one of B's recipe inputs): the order they are designed in (the leaves of the Production Chain first) and the order a belt visits its consumers in. Placement follows the same direction — producers west of what they feed — so belts flow one way.
_Avoid_: input order, list order

**Compactness**:
What the layout search minimizes when comparing valid Compound Blocks, a score in tiles: the strip its bounding box has beyond a square (|width − height| × the shorter side; none in a City Block, whose shape is given), plus its empty tiles (those no machine, inserter or pole stands on: a belt or pipe fills nothing, so belts running round the block never make it look compact), plus 4 for every bend of a belt or pipe (where a belt turns, or a pipe meets its own pipes on both axes); the number of entities breaks ties. Placement grows a block standing on its own toward a square. A layout whose machines get their full inserter throughput always ranks above one whose inserters fall short, whatever its Compactness, then one feeding its Recipe Loops itself above one taking their feedback by train, then one with fewer output inserters at machines with an Output Drop. Its belts' Path Flow and its inserters set the least it can starve before it is placed: a candidate that would starve more than the best is not placed at all.
_Avoid_: size, footprint (ambiguous between area and entity count)

**Band**:
The rows of belts beside a row of machines, counted outward from the machines' face (row 1 against the machines). Inserters stand in rows 1 and 2 and reach belts up to row 4. A long-handed inserter reaches no further than it must (custom vectors): its belt, and the machine's nearest tile. Two facing machine rows share the band between them: both reach its belts. A machine row's belts spread over both its faces first: all of one face's inserters stand in one row of tiles (90° ones with their belt tiles beside them), so two busy belts on one face starve where one on each face does not.
_Avoid_: lane (a Lane is one side of a belt), belt row index without saying which face it counts from

**Placement**:
Arranging the Copies of every Module into the Compound Block. Belts run west to east through Modules, so each Sub-Block stands west of the ones it feeds, the Goals furthest east; Sub-Blocks are placed consumers first, by depth, but one whose consumers all stand with 5 belts or more to them, more than twice those of any step behind the next by depth, goes next, so a step taking far more of what reaches a placed one stands beside it before a lighter one takes that room; each sits level with the entries it feeds, as far east as its consumers allow, sliding west, up or down around those already placed, keeping clear of the rows other Sub-Blocks' Side Inputs arrive on. Beside a stack of Copies stays room for the belts turning between them and the pipes joining them. Machines a Breakout stands apart are placed last, in the gaps. The layout search chooses the corridors and gaps. In a City Block everything stands inside the Buffer, the Goals against its east edge, no belt or pipe on a Fixture and a machine only where it makes way (Making Way; also beside them, against the edges, or anywhere it fits), and a Sub-Block fed by other Sub-Blocks keeping a column west of it for each such link, and a Sub-Block may stand in another's Nook (also in the corners of each Nook, or with one placed already in a corner of its own); where one finds no room, those placed before it try other spots, a few each and far apart (Backtracking); then the whole block slides west as far as it fits. Where a Sub-Block's best design fits few spots between the Fixtures (a grid of substations leaves gaps a Module must fit), the search starts from its design, starving no more, that fits the most. In a City Block the search also tries Layers, and every Sub-Block's narrowest design that routes and stands no taller than the room, all together (stacks of Copies as narrow as keep them within most of its height): side by side in columns they fit where the best designs, squarer, are too wide together.
_Avoid_: grid layout (implies uniform cells), fixed margins

**Layers**:
Placement in a City Block by columns: every Sub-Block in a column, the Goals easternmost and every producer in a column west of all it feeds (up to two columns further west than it must), each column's Sub-Blocks stacked top to bottom (where that is too tall, in each other's Nooks), a column of several keeping a corridor across it for the belts that cross it (a row each, above, between or below them, nearest where those belts arrive), the columns side by side a corridor apart that widens with the belts turning in it. Of the ways to put the Sub-Blocks in columns, the one is taken that fits the City Block — no column taller than its room with a row for every belt crossing it — and spans least; with Fixtures, a column moves on west to where its Sub-Blocks stand clear of them, and where no spot does, its stacks part round them (Parting). Placing Sub-Blocks one by one, from the Goals west, can leave no room for one placed late where columns fit them all. Of many Sub-Blocks only so many ways are weighed (every way of ten), each as far east as it may first, none further of a way already too wide or tall; where the first candidates in columns all fit none, those placed one by one go first (ADR 0055).
_Avoid_: columns of copies (a Sub-Block's own stack may stand in several columns: compose.js decides)

**Bands**:
In a City Block whose Fixtures stand in rows, the Production Chain in Parts, each a row or two of machines in a Slot: a run of rows no Fixture stands in across a range of the City Block (it whole, or cut at one of its Fixture columns). The Sub-Blocks with the tallest rows take the tallest Slots first, the Goal fills what is left; small Sub-Blocks stand in the rows a Part's Slot has to spare, or where Placement finds room. Maximize tries it first where its Parts hold many more machines than the Foretelling foretells, but first the search once at the most they hold: where the search's copies Make Way round a few Fixtures they may pack denser, and fitting there, Bands is not tried.
_Avoid_: grid layout, template

**Part**:
One of the pieces a Sub-Block stands in, in Bands: a row or two of its machines in one Slot (two only where a design of two rows fits the Slot; a Slot holds one Part, two of the Goal side by side where whole Parts would not divide among their producers, or two of one row one above the other where its height takes two rows but no design of two fits), designed, placed and linked like a Sub-Block of its own; its Side Input comes on a belt of its own, sent off a line it shares with other Parts (Fan-out). A consumer's Part takes each item from one of its producer's Parts with room for it, the Parts chosen together, those whose links are shortest first; a producer's Parts hold a little more than their consumers need, but a producer all of whose machines one Part takes, in a Slot holding more, takes them whole and leaves the rest of the Slot as a Slot of its own (Shared Slot). Each producer's first Part is tried in several Slots in turn, the first way the Goal's Parts then fit wins. A Byproduct Use of a fluid takes it from its source's first Part, the other Parts' pipes joining that one's.
_Avoid_: Copy (a Part is designed on its own, not repeated), Breakout

**Slot**:
In Bands, a run of rows no Fixture stands in across a range of the City Block, less the room kept for links beside it (the lowest west of the corridor may lend the Goal's Part most of the corridor's columns, where the Goal does not fit): what one Part stands in.
_Avoid_: cell, gap (any room between things)

**Shared Slot**:
In Bands, a Slot a producer's Part takes only some of: the rest a Slot of its own, below the Part (the two one above the other in the gap, Py trits' rcs above a row of reefs) or east of it (the wood seeds' four factories beside a row of reefs), whichever holds the most of the Goal's machines.
_Avoid_: split Slot

**Parting**:
In a City Block, in Layers: a stack of Copies whose belts a Fixture would stand on wherever its column lets it stand parts round the Fixtures. From the top, each Copy moves down as few rows as keep the Fixtures off its belts (no more than its own height and six), the Copies below it with it, so the Fixtures stand in the gaps between Copies; a machine a Fixture stands on makes way as before (Making Way). The stack grows by its gaps and leaves no Nooks; where it then runs past the room, it does not stand there. Only stacks in one column part.
_Avoid_: split stack, gap (the room between Copies, kept as it was elsewhere)

**Nook**:
The room a Sub-Block's box leaves another: beside a Copy narrower than the widest (from a column past its edge, where its Links meet it), above or below a column of Copies shorter than the stack. The rest of the box the Sub-Block needs: its Copies, the room beside them where belts turn and trunks run, the corridors between its columns, the room for a Recipe Loop's splitters. In a City Block another Sub-Block may stand in a Nook: Sub-Blocks are kept a gap apart by the tiles they need, not by their boxes. One the search made room round (Making Room) has no Nook and stands in none.
_Avoid_: hole, gap (a gap is the room Placement keeps between Sub-Blocks)

**Squeeze**:
Taking out a row or column of the routed Compound Block that holds nothing but belts or pipes running straight across it and empty tiles; everything beyond moves in by one, belts and tunnels get shorter. Placement leaves room generously; squeezing takes back what the Links did not use. Poles are placed after. A block in a City Block is not squeezed (its Fixtures cannot move with it).
_Avoid_: compaction (ambiguous with Compactness)

**Parted by Consumer**:
A step whose item, more than one belt carries, goes to several Sub-Blocks, laid out as a Sub-Block for each of them (its parts), each making what that one takes: each part's belts are an Internal Path to its one consumer, as many in parallel as carry it (Py iron sticks for bolts and small parts 2: 4200 and 1260 a minute where one belt to both carried 900). Not a Goal (the train takes it too), a step with byproducts, a Recipe Loop's, a Byproduct Use or one a Use joins, nor a chain in Bands' Parts already. Done once before designing, so a build, Maximize's tries, Annexes and the user's moves see the same Sub-Blocks.
_Avoid_: Part (a Part is Bands', a Sub-Block cut by Slots), Breakout

**Internal Path**:
A belt or pipe between two Sub-Blocks A→B, carrying whichever item(s) A's Recipe Selection outputs that B's Recipe Selection also needs as input. Items travel on belts, fluids in pipes. When several Sub-Blocks consume A's output, one path visits them in Dependency Order, on one belt: where that is more than a belt carries, A is Parted by Consumer instead. Between two Sub-Blocks it runs on as many Parallel Belts as both ends split into, decided from the plan alone: each belt links a run of A's machines to a run of B's.
_Avoid_: hardcoded path items unrelated to the configured Goals

**Side Input**:
The train-fed path carrying every item some Sub-Block needs but no Sub-Block in the Compound Block produces (raw materials/imports). It enters on the Compound Block's west edge (in a City Block, the Buffer's).
_Avoid_: hardcoded raw item list

**Side Output**:
The train-bound path carrying every Goal's target item not consumed internally by another Sub-Block, plus unconsumed Byproducts (the Compound Block's final products). It leaves on the Compound Block's east edge (in a City Block, the Buffer's). In the layout shown, belts of one item to the train merge through a splitter while neither lane carries more than half a belt, each lane as its drops fill it (Output Merge, ADR 0118).
_Avoid_: hardcoded output item list

**Pipe Network**:
The pipe routes of one fluid joined into one: those carrying it to the east edge together, the others (the train's, and those between Sub-Blocks) together, never a Sub-Block's input of it with its output. A route's pipes join one of its network's routed before it (an Annex's, one built before it) where they find a short way; joined, a route to the east edge goes there through theirs.
_Avoid_: a pipe to the train joined with pipes feeding consumers (it would draw off what they take)

**Tunnel**:
An underground belt (or pipe-to-ground) segment, used (1) reactively, whenever a path's straight route would cross a tile occupied by something it isn't connecting to, and (2) proactively as a compaction primitive — an inserter can sit directly adjacent to its assembler with a pole on the same line, because the feeding belt or pipe tunnels underneath both. Each hop's length, up to the underground entity's maximum reach, is chosen by the layout search for compactness. (3) Once the block is routed, three plain pipes or more in a straight line go underground: a pipe-to-ground at each end, nothing between. Plain pipes and pipe-to-grounds are of one material: those of different materials do not connect.
_Avoid_: tunnel as purely a crossing-avoidance fallback (it's also a compaction tool); a fixed hop length; a plain pipe of one material with a pipe-to-ground of another

**Lane**:
One of a belt's two sides, each carrying half the belt's throughput. The game puts a dropped item on the lane on the side of the belt's centre line its drop point lies (right on the line: the right lane, as the belt sees it; on an underground belt's hood: its belt). Straight inserters without custom vectors drop onto the lane farther from them, so a machine fills one lane and a belt fed from one side carries at most half a belt: as many machines as fit a lane on each side of it (five machines making 180/min each cannot fill one 900/min belt — three of them share a lane). With custom vectors (90° inserters switched on) every output inserter's lane is its Drop Offset's, so one row of machines, a Side Belt and a Head-on Belt fill both lanes, and a belt takes as many machines as fill it — each inserter carrying its share of its machine's output, so an odd machine out gets an inserter onto each lane (15 RHEs making 58.75 a minute: 8 onto one lane would be 470 of 450).
_Avoid_: treating a belt as one undivided stream

**Drop Offset**:
Where in its target tile an inserter drops: Inserter_Config sets it on a 3×3 grid, and it decides the drop's Lane. The module sets every output inserter's: a quarter tile off a straight belt's centre line, or a quarter tile toward a curve's inner corner (inner lane) or outer corner (outer lane) — the middle of a curve has no predictable lane. On a single-item belt the drops go left and right in turn — the lane its inserters fill less so far — unless one lane lets the belt carry more of what its machines make at full speed (each machine its share of its output: a Two-Way Output's row splits between its two belts as far as its inserters on each allow); then any drop moves over that lets the belt carry more. A lane fills by whole inserters, so a belt gets enough of them to split onto its two lanes and carry what its rows make: seven straight fast inserters move 1008/min, but four on one lane fill it (450) and three leave the other at 432; a full 900/min belt takes eight.

**Output Drop**:
Where a machine puts its products itself: a point just beside it that turns with it (the building's `vector_to_place_result`: Py's soil and sand extractors, casting units…), on its drop tile. A belt there takes them on the lane nearer the machine, so its row's output belt runs straight past the drop tiles of its face, with no output inserter: as many machines to a row as their drops fill a lane, whichever the belt passes first — or two rows facing one belt between them, a lane each. Where a row's drops may fill their lane before a machine's turn (one machine making more than a lane: a casting unit's 900 plates a minute on a yellow belt), 90° inserters in the belt's row support it, taking what its drop surely cannot onto the other lane. Nothing but its own output's belt may lie on a drop tile: another belt there would get its products. Designs and layouts with the fewest output inserters at such machines win, starving no more.
_Avoid_: output field, direct insertion (an inserter's is the Drop Offset)

**Output Merge**:
Two belts to the train of one item going on as one: the stretch of one past the last that puts anything on it routed again to beside the other's, the two through a splitter there going on only on the other's side, so each lane keeps its own. Made only where neither lane then carries more than half a belt (each belt's lanes from where its inserters and machines drop). Byproducts sorted out merge as the block is finished, where shorter (ADR 0052); every belt of one item on the layout shown, however long (ADR 0118). Belts of different items stay apart.
_Avoid_: Belt Merge (two items, a lane each, on a Side Input)

**Belt Merge**:
Putting two items on one belt, one per Lane. Eligible only when both items already travel the same route (the same Side Input path feeding the same Sub-Blocks in the same order) — not any two unrelated belts — and only when each item's rate fits within one Lane. Parallel belts are judged per part: two single-item Side Inputs of one Sub-Block, each split into parallel belts, may share each part's belt when each item fits its Lane for the rows that belt feeds. The blueprint builds a merged Side Input's belt itself, a tile west of the block: each item comes in on a belt of its own from the north and the south, the two meeting head-on, so each lands on its own Lane (ADR 0037).
_Avoid_: merging belts that don't share a route

**Parallel Belts**:
One item on several belts, each serving some of a Sub-Block's machine rows with its share of the rate — when one belt cannot carry it all. A Side Input taken by one Sub-Block and an output nothing else takes split between the train and that Sub-Block, one belt chaining as many Copies' parts as it can carry; an Internal Path from one Sub-Block to one other runs on as many belts as its rate, its producer's lanes and its consumer's machines need (a belt feeds no more consumer machines than it carries for; no more belts than either end has machines), each taking a run of the producer's parts to a run of the consumer's: the consumer's runs about equal by machines, the producer's making about what each takes. A Side Input one belt cannot carry to all its consumers comes as its own route to each (their belts still share belts from the west edge: Fan-out); so, in a City Block, does every Side Input taken by several Sub-Blocks where three or more would otherwise be chained from one Sub-Block to the next (ADR 0112).
Two belts of one Internal Path that bring their consumers too little and too much pass through a Splitter on the way; where no pairing does, the producers' end may have one belt more (two merge into one) or one fewer (one forks into two) than the consumers' end.
_Avoid_: merging parts on one belt (a part's belt carries one run of producers)

**Splitter**:
Two belts of one Internal Path side by side through a splitter between the producers and the consumers, lane to lane: 2 to 2, each consumer run gets what it takes from both belts' supply, so a belt of three producers' parts and a belt of one no longer starve the run fed by the one (paired greedily, the belt short the most with the partner that makes the Path Flow deliver the most); 2 to 1, a second producers' belt ends in it and both carry on as one; 1 to 2, one producers' belt feeds two consumer runs, shared by what each takes. Where no splitter fits, the belts go straight on. A splitter right after a Sub-Block's producers (or a Part's) filters off a byproduct (an item none of its consumers takes: Py's empty barrels, the stone from quartz crushers): that item goes out of its priority side on to the east edge, the rest on to the consumers. It faces the way the producers' belt leaves them, so it turns with their Sub-Block (a Turn, ADR 0046). Where the byproduct and the rest take more than one belt, each of the Internal Path's belts has a filter splitter of its own, and no splitter joins them; their byproduct belts join one another (side-loading onto a lane with room) on the way to the east edge.
_Avoid_: balancer (only pairs are joined)

**Belt Balancer**:
A Sub-Block of the factory taking a Goal's item from the step making it, by an Internal Path of as few belts as its machines' lanes carry (each only that item), and giving back as many belts as the rate fills, rounded up (8 belts of 4000/min on yellow belts: 8-5), each carrying about the same. Its Module has no machines: a network of splitters on a power of two of lanes (the bitonic merge's pairs), belts merged down first where part filled, laid out in rows and channels, its belts against its west side and from its east side as a Head-on Belt's. Exactly even only where the out belts are a power of two. Placed and linked by the search like any other Sub-Block; where it asks for one, no Annex is built.
_Avoid_: Splitter (a pair of belts of one Internal Path); sorting belts (Byproducts are sorted out by a filter splitter)

**Fan-out**:
A Side Input's belts into the copies of one column, or into several Sub-Blocks that each take it on a route of their own (Parts in Bands, or where one belt cannot carry it to them all) carrying the same items, coming from the west edge on as few belts as carry them all: one line runs past their entries in turn (across Sub-Blocks, the entries in columns: down the first, up the next), a splitter before each sending a belt off into it, and ends in the last; where the line carries less than the next entry takes, another belt from the west edge joins it through that entry's splitter. A splitter stands as near its entry as there is room, facing along the line or east, else (across Sub-Blocks) anywhere a few tiles from it, facing any way. Where no splitter finds room, belts come from the west edge on their own. An Internal Path into Parts of several Sub-Blocks fans out the same way from its producers: one line from where their belt leaves them past every consumer Part's entry, the last taking the line's end; where one line finds no way, a splitter right after the producers starts two, one each way; where neither does, one belt chains them as before.
_Avoid_: balancer; a belt of its own from the train for every copy that takes a fraction of one

**Circuit Wires**:
Red or green wires (or both) putting every pole and inserter of the block on one circuit network, the shortest that join them within reach (an inserter's 9 tiles, a pole's wire reach). A City Block's poles may carry it across. Only the blueprint and the map have them; the layout is the same.

**Inserter Clock**:
How often an inserter swings while its machine runs at full speed, as whole swings in whole seconds, in lowest terms: what it moves a second over its hand size (a swing moves a hand of one item; a clock pulse enables one swing). What it moves: into a machine, every item on its belt the machine takes, added up (1 iron and 2 copper in 3 s: 1 a second, a swing in 1 s with a hand of 1, in 2 s with a hand of 2); out of one, the products it moves. Inserters on one belt into a machine, or out of one machine moving the same products, share it evenly (two of them: 1 in 2 s each); a product on a belt of its own is its inserters' alone (Py's evaporator, 6 iron oxide and 10 ree concentrate in 8 s, a hand of 2: 3 swings in 8 s and 5 in 8 s, ADR 0119); those supporting an Output Drop share what the drop leaves them. The user gives a clock a signal; its inserters then work while that signal is above 0, a clock circuit outside the block driving it over the Circuit Wires. A clock without a signal leaves its inserters running freely.
_Avoid_: a clock per item (items on one belt add up); items rather than swings (a hand of 2 moves 2 a pulse); the plan's rate (the Count is rounded up, so machines run below full speed)

**Two-Way Output**:
A machine row dropping its output onto belts in both bands beside it, so a belt may take part of a row: nine machines fill six belts in rows of one, a belt taking a machine's whole output and half the next one's. The split is not fixed: an output inserter whose lane is full waits, so the machine's output goes to whichever belt has room (Path Flow). Rows are cut into belts so each belt can bring its consumers what they take, each row planned to give each of its belts a share (its load), its inserters sized for it; the short row stands where that works. A band between two rows holds a belt row for each row's half, or one both rows reach. Tried only where an Internal Path's belts cannot take a whole row each; a Sub-Block too big for one Module of them repeats Two-Way Copies. Machines standing alone in their rows may also put the half rows two tiles out (straight inserters), clear of the inserter row, so each belt runs straight past its drops.
_Avoid_: splitting one machine's output with a splitter

**Path Flow**:
What an Internal Path's belts deliver, as a max-flow: each producer machine makes up to its full rate (the Count's headroom, as far as its inputs keep up; together no more than the plan), its output inserters put up to their rate on the lanes their drops reach (a Drop Offset the module still sets, either; a drop onto the middle of a curve, the worse lane), each lane carries half a belt, Splitters join belts lane to lane, and each belt brings its run of consumers what they take. In the game backpressure settles on this: an inserter waits while its lane is full, a machine waits while its output is stuck, so items go wherever there is room. Designs are ranked by it before routing (from where their inserters drop) and after (from the lanes the routed belts give), and the Compound Block groups producers into belts, pairs them through Splitters and sets each belt's supply by it.
_Avoid_: fixed shares per machine; summing what each belt carries on its own

**Making Room**:
What the search does when a belt cannot be connected: the same candidate is tried again with the Sub-Blocks the link runs between spaced out (padding round each, doubling), then every corridor and gap widened too, until it connects or no longer fits.
_Avoid_: giving a candidate up because one link found no way

**Making Way**:
In a City Block, a Fixture standing where a machine of a Sub-Block would: that machine and its inserters are left out of their Copy, and as many machines are added elsewhere, so the Sub-Block keeps its Count — on the end of its core's last row where that has room, else standing apart, downstream of the stack as a Breakout's do (together, else each on its own, in the order their belt visits them); the Copy's belts run on past the gap. Never where the Fixture would stand on a belt, a pipe or anything else of the Copy, and for no more than a tenth of a Sub-Block's machines. Placement weighs each machine left out as the room of four; the layout is then built again with those machines left out, every Sub-Block where it stood, and where it fails, tried with every Fixture kept off the machines.
_Avoid_: building round a Fixture (what Placement did before), hole

**Giving Way**:
In a City Block, the first Goal's Sub-Block giving up the machines Fixtures stand on (up to a quarter of them) instead of building them elsewhere, so its Copies stand closer together, a Fixture on a machine rather than between Copies. The layout then runs at the rate of the machines it has: every Sub-Block's rates scale down by as much, the others running below full speed. Maximize tries it after the highest that fits, from there ten machines more at a time, keeping each layout with more machines than before.
_Avoid_: sacrificing (the machines are never built), Making Way (that builds them elsewhere)

**Spare Machines**:
A few more machines of a Sub-Block than its Count, where a Maximize try found its every design, or the layouts it passed over, short because of that Sub-Block's belts alone (whole machines cut into belts that bring less than the runs of consumers they feed take). No more than a few of its machines make, 2 or a tenth of its Count; the try is made again with them, and they run below full speed.
_Avoid_: headroom (what rounding the Count up leaves), Extension (that grows a built Sub-Block for an Annex)

**Strategy**:
How the layout search picks its candidates. Search places the Sub-Blocks tightly from the start and varies that. Spread places them a wide buffer apart first, so their links find room, then ever tighter, then packs the smaller Sub-Blocks beside the biggest. A build runs every strategy at once, each in a web worker of its own, from the same designs (each Sub-Block designed in a worker of its own first), and keeps the best layout any finds.
_Avoid_: algorithm, mode

**Refinement**:
Once a layout stands, each Sub-Block is slid 8, 4, 2 or 1 tiles every way, its box free to reach into a neighbour's empty corner (its entities never landing on another's), the Links routed again; a slide that shrinks the Compound Block is the new best, refined in turn. Breakouts take turns with the slides, and the machines they stand apart take their next best spots or slide on their own. The search keeps trying other designs and placements after.
_Avoid_: compaction (that is Squeeze)

**Move**:
The user's drag of a Sub-Block (its stack of Copies, or a machine a Breakout stood apart) to another spot of the shown Compound Block. Every other Copy stays where the map shows it, every Link is routed again and the poles placed again, and the block is not squeezed again. Where its Links find no way, or it would starve more than before, it goes a little further, the least way first; with no room close by, the Sub-Blocks in its way move off instead (ADR 0043).
_Avoid_: Refinement (the search's own slides), relayout (the whole search again)

**Reshape**:
The user's making a Sub-Block squarer or longer where it stands (a right click on it): its stack of Copies a column more or fewer at a time, else its machines in rows of other lengths, Copies of a smaller Module, or another of its designs, never starving more than its own design. Its Links are laid as a Move's: every other Copy where it stands (ADR 0044).
_Avoid_: resize (its machines stay as many)

**Turn**:
The user's turning a Sub-Block's stack a quarter (clockwise or not) where it stands, as a blueprint turns in the game: its machines, inserters, belts and pipes turn with it, its belts entering and leaving on the sides they turned to, the filter splitter sorting its byproduct out turned with it, every Link routed again as a Move's (ADR 0045, ADR 0046). Maximize's last layout turns a Sub-Block half round itself where a belt Link of it runs back (its producer's east end past its consumer's west end) and the block ranks better turned (ADR 0096).
_Avoid_: rotation (the design's own variants turn machines: `rotation`)

**Pull together**:
Sliding every Sub-Block of a layout the user is happy with toward its middle, each as it is (its design, its shape, its Turn), as far as its Links still find their way and the block gets no worse: each slide kept only where the block's Compactness beats what it was (ADR 0045).
_Avoid_: Squeeze (that takes out empty lines; pulling together moves Sub-Blocks), Refinement (the search's slides)

**Breakout**:
Some of a Sub-Block's machines taken out of its rectangle, so the rest packs smaller, each standing apart in a gap of the Compound Block: one machine (of repeated Modules, the one for the machines left over, else one Copy), and where that packs no looser before routing, two or three together or each alone. Its machines left and those broken out are Modules of their own, designed like any other (the rest cutting an Internal Path into as many parts as the whole Sub-Block would, each broken-out machine joining one); they stand apart last in Placement, where they grow the block least and their Links run shortest, clear of the corridors other Links take, with a corridor and a column per belt between them and what they link to. Their belts chain like a neighbour's, downstream of the rest: a belt runs on from the rest through them, never back. Tried on every new best, one Sub-Block at a time, a trial after every two slides (never for a lone Sub-Block, which has no gaps); a trial is routed only where it packs no looser than the best before routing.
_Avoid_: detach (code word), split (Parallel Belts split a route)

**Pipe Row**:
A row of a Band kept for one fluid's pipe, joining every connection of that fluid in the Band. A connection elsewhere in the Band dives under the belts to a tap just before the Pipe Row. Pipe Rows of one fluid in different Bands join in a riser beside the Sub-Block. Pipe Rows of two fluids keep a row between them, except Between, where each dives under the other's connections.
_Avoid_: pipe lane (a Lane is one side of a belt)

**Fluids Between**:
Two rows of machines facing each other across a Band of their fluids' Pipe Rows, the second row the first's mirror image (turned half round and Mirrored), so each fluid's connections meet column for column. Their belts lie outside the pair (one Pipe Row per fluid, side by side), or between the Pipe Rows nearest the machines on either side. Pairs stack, the Band between two of them only as tall as their shared belts (none: they stand against each other). One row may stand so too, its Pipe Rows either side of its belts. Routed with no margin first: each fluid comes in straight along its row.
_Avoid_: sandwich, back to back

**Service Row**:
A row of a Band with no belt in it, left open so pipes can run between machines; long-handed inserters reach over it. The layout search leaves one wherever that is more compact.
_Avoid_: gap, spacer

**Minimal Pole Placement**:
The fewest poles of the chosen pole type (by default the one with the largest supply area) that fully cover every building's footprint and stay wire-connected as one network — computed from the Compound Block's real footprint and the pole's real supply/wire-reach, not a fixed step size or fixed canvas bounds. Scales to huge (modded) buildings because it's footprint-driven, not hardcoded. In a City Block, what its Fixture poles power needs no pole, the poles stand inside the Buffer, and they join the Fixture poles' network (two poles wire within the shorter reach of the two).
_Avoid_: fixed-step pole grid

**Starvation**:
A Sub-Block's demand isn't met because, walking an edge's consumers in belt order (closest to source first), remaining Lane throughput — or the producer's output, if lower — drops below that Sub-Block's demand before reaching it, even if the edge's total capacity ≥ total demand summed naively. Checked per edge (Internal Path / Side Input / Side Output, including Belt Merge lanes), not as one global demand-vs-supply sum. What a producer can put on a belt is counted per lane: each machine drops on the lanes its inserters reach, each lane carries half a belt (Path Flow). A machine also starves when its inserters for an item cannot move as much as it needs.
_Avoid_: aggregate demand ≤ aggregate supply (ignores belt order and per-edge capacity)

**Throughput**:
What a layout that starves makes: each Sub-Block short of an input runs as much slower as it is short, so takes that much less of its other inputs and makes that much less for those it feeds, down the chain; a Sub-Block makes no more of an item than those it feeds take where none goes on to the train (a byproduct its Use takes less of stops its producer). What it delivers of the Goal is what Maximize weighs a layout that starves by (ADR 0057).
_Avoid_: output as the planned rate of a layout that starves

**Blueprint**:
The exported artifact for a Compound Block, provided two ways: the real importable Factorio string (`"0" + base64(zlib_deflate(JSON))`, paste-ready in-game) as the primary output, and the underlying raw JSON available alongside it for inspection/debugging. Built in a City Block from its blueprint, it is that blueprint — entities, tiles, wires, snap grid — with the Compound Block added.
_Avoid_: JSON-only export (not usable in-game)
