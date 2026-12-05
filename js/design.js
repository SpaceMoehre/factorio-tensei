// Designs each Sub-Block on its own (bottom-up): candidate layouts of its machines and belts,
// each built as a core and routed as a Module, ranked by Starvation, then Compactness.
import { planSubBlocks, beltRate, laneRate } from './plan.js';
import { buildFlows, taken } from './flows.js';
import { buildRoutes, coreLinks } from './routes.js';
import { namesOf } from './balancer.js';
import { balancerCore } from './layout/balancecore.js';
import { buildCore, LayoutError, ROTATIONS, routeItems, fluidSides, dropOf, oriented, orientationKey } from './layout/core.js';
import { N, S } from './layout/grid.js';
import { routeModule, RoutingError, PowerError } from './layout/module.js';
import { maxFlow } from './layout/compose.js';
import { pathFlow } from './layout/flow.js';

// How many of a Sub-Block's best cores are candidates.
const ROUTE_TRIES = 8;
const RANDOM_VARIANTS = 60;
// A Sub-Block with more machines than this may repeat one module instead; one with more than
// ONLY_COPIES is only ever built from repeated modules (routing it whole takes too long). Up to
// that, a whole module usually packs tighter: it is tried first.
const COPIES_FROM = 8;
// In a City Block, the room rows as long as it is wide leave beside them: for the links to and
// from their ends and the turns of a stack.
const CITY_SIDES = 12;
const ONLY_COPIES = 120;
// In a City Block, fewer machines may repeat a module too where their rows, as long as the
// busiest belt feeds, stand taller than most of its height (Py biomass powerplants: 7 of 15 × 15,
// each its own belt of biomass, 128 tall in 110).
const tallCores = (ctx, sb, shape) => !!ctx.site && sb.count >= 4
  && Math.ceil(sb.count / shape.rowCap) * (Math.max(shape.building.size.w, shape.building.size.h) + 3) > TALL * ctx.site.inner.h;
// Machines a column with belts beside them (Side and Head-on Belts) takes at most; in a City
// Block as many as stand in a column as tall as its room (a machine with a belt row above and
// below), where a machine that takes more than one face's inserters move can have nothing else
// (Maximize ends at the first Count whose designs all starve).
const SIDES_UP_TO = 8;
const sidesUpTo = (ctx, building) => (ctx.site ? Math.max(SIDES_UP_TO, Math.floor(ctx.site.inner.h / (Math.max(building.size.w, building.size.h) + 3))) : SIDES_UP_TO);

// Everything the layout search shares: the plan, its flows and routes, and the City Block it builds
// in (site, from city.js siteOf; null for a free-standing block).
export function context(entries, catalog, logistics, site = null) {
  if (!catalog.inserters || !catalog.fuels) throw new Error('catalog is missing inserter data — regenerate it');
  const inserters = { short: catalog.inserters[logistics.inserter], long: catalog.inserters[logistics.longInserter] };
  for (const [role, spec] of Object.entries(inserters)) {
    if (!spec) throw new Error(`choose a ${role === 'long' ? 'long-handed ' : ''}inserter`);
    if (spec.energy !== 'electric') throw new Error(`${spec.name} is not electric; only electric inserters are used`);
    if (spec.pickup.x !== 0) throw new Error(`${spec.name} does not reach straight ahead; only straight inserters are used`);
  }
  const plan = planSubBlocks(entries, catalog, logistics);
  const belt = catalog.belts[logistics.belt];
  // One Item a Belt (the user's rule, ADR 0066): where a byproduct would ride on the item's belt
  // into a Sub-Block (one taking it, not tapped off by a filter splitter after the producers; or
  // the train's, past those taking the item), each machine's products on belts of their own, its
  // output inserters filtered to them; not a machine putting them down itself (an Output Drop),
  // nor where the user keeps them on one (`mixedOutputs`). (A byproduct only the train takes,
  // with an item only the train takes, is sorted out after the producers: compose.js.)
  const mixed = buildFlows(plan, beltRate(catalog, logistics.belt));
  const solidBy = i => plan[i].outputs.filter(o => o.type === 'item' && o.name !== plan[i].item && o.rate > 1e-9);
  const apart = i => logistics.mixedOutputs !== true && !catalog.buildings[plan[i].building]?.drop && (
    mixed.internal.some(e => e.from === i && e.type === 'item' && e.item !== plan[i].item)
    || (mixed.internal.some(e => e.from === i && e.item === plan[i].item) && solidBy(i).some(o => taken(plan, mixed, i, o.name) < o.rate - 1e-6)));
  const lane = laneRate(catalog, logistics.belt);
  const flows = buildFlows(plan, beltRate(catalog, logistics.belt), apart);
  const routes = buildRoutes(plan, flows, lane, apart, { city: Boolean(site) });
  // (The machines' full speed kept: an Inserter Clock runs at it, ADR 0138.)
  plan.forEach((sb, i) => { sb.fullSpeed ??= sb.headroom; sb.headroom = spareSpeed(sb, i, routes, lane); });
  const env = {
    routes, inserters,
    // 90° inserters need custom vectors: the toggle, and a prototype that allows them.
    rightAngle: logistics.rightAngle !== false && inserters.short.customVectors,
    beltReach: belt.underground.maxDistance,
    pipeReach: catalog.pipes[logistics.pipe].maxDistance,
    laneCapacity: lane,
    // Items per swing: 1, more with inserter capacity research.
    handSize: Math.max(1, Math.floor(logistics.handSize ?? 1)),
    // Inserter Clocks in use: each inserter swings once a pulse of a clock at the machines' full speed, so it must
    // be fast enough for that, else it misses every second pulse (ADR 0138).
    clocked: logistics.clocked === true,
  };
  // (The room a belt balancer will stand in kept free east of the inner area, ADR 0092.)
  return { plan, flows, routes, catalog, logistics, env, site };
}

// How much faster than the plan a Sub-Block's machines can run (its headroom, from the Count
// rounding up): only as fast as their inputs keep up. Belts from the train bring all a belt (or,
// where two Side Inputs may merge, a lane) carries, and each takes as many machines as its plan
// rate fits, so they keep up as far as that leaves room; an Internal Path or a Side Input shared
// with other Sub-Blocks brings only what the plan needs.
function spareSpeed(sb, index, routes, lane) {
  const inputs = routes.filter(r => r.kind === 'belt' && r.consumers.includes(index));
  if (inputs.some(r => r.source !== 'side-input' || r.consumers.length > 1)) return 1;
  let most = sb.headroom ?? 1;
  for (const route of inputs) {
    for (const item of route.items) {
      const need = (sb.inputs.find(x => x.name === item.item)?.rate ?? 0) / sb.count;
      if (!(need > 0)) continue;
      for (const capacity of inputs.length > 1 ? [item.capacity, lane] : [item.capacity]) {
        const machines = Math.min(sb.count, Math.max(1, Math.floor(capacity / need + 1e-9)));
        most = Math.min(most, capacity / (machines * need));
      }
    }
  }
  return Math.max(1, most);
}

// A Sub-Block's design candidates, most promising first: each { estimate, build } — build()
// routes it and returns { kinds: [{ module, reverse?, count }], trouble, area }. Cores come from
// structured variants (one row, rows as long as the busiest belt allows, pairs of rows facing a
// shared belt, Side and Head-on Belts for single machines) and random ones; huge Sub-Blocks
// repeat a module instead. Only the first candidate that routes is built here (designOf builds
// the others when the search first tries them); while it starves, the next ones are built too,
// until the deadline. Throws LayoutError when nothing fits.
// machines: design a module of only that many of the Sub-Block's machines (a Breakout's share),
// its belts free to chain with the other modules' (as a Copy's are); with `rest`, the machines
// a Breakout leaves, cutting an Internal Path into as many parts as the whole would. only: rows
// only as long as `lengths` (no copies, no Side Belts).
// Where none routes, tried again with other random numbers (RETRIES times): routing one may
// fail by chance where the next does not (Py tpa's rectisols, 2 seeds in 5).
export function designStep(ctx, index, rng, options = {}) {
  for (let k = 0; ; k++) {
    try {
      return designOnce(ctx, index, k ? random(Math.floor(rng() * 2 ** 31)) : rng, options);
    } catch (e) {
      if (!(e instanceof LayoutError) || k >= RETRIES || (options.now ?? Date.now)() > (options.deadline ?? Infinity)) throw e;
    }
  }
}

const RETRIES = 3;

function designOnce(ctx, index, rng, { now = () => Date.now(), deadline = Infinity, machines = null, rest = false, draws = RANDOM_VARIANTS, lengths = [], only = false } = {}) {
  const whole = !machines || machines === ctx.plan[index].count;
  const sb = whole ? ctx.plan[index] : scaled(ctx.plan[index], machines);
  const building = ctx.catalog.buildings[sb.building];
  const links = coreLinks(sb, index, ctx.routes);
  if (building.balancer) return balancerCandidates(ctx, index, sb, links);
  const shape = shapeOf(ctx, sb, index, links, rest);
  /** @type {any[]} */
  const candidates = whole && (sb.count > COPIES_FROM || tallCores(ctx, sb, shape)) && !only ? copyCandidates(ctx, index, shape, rng) : [];
  const errors = new Map();
  if (sb.count <= ONLY_COPIES || !candidates.length) {
    const cores = new Map();
    // (A variant like one built before, field for field, builds the same core, or fails the same
    // way: built once. Structured variants often coincide: two row caps alike, middle rows in a
    // core of one row, pipe shifts with no pipe row to shift; most of them in Py molybdenum oxide.)
    const built = new Map();
    // Whether the variant builds a core that starves nothing (variants() asks, ADR 0058).
    const kept = keptCores(ctx, sb, links);
    const attempt = variant => {
      if (!variant) return false;
      const key = keyOf(variant);
      if (!built.has(key)) {
        try {
          const { core, signature } = kept(variant, key);
          core.pathShort = corePathShort(ctx, sb, core, whole);
          if (!cores.has(signature)) cores.set(signature, { variant, core });
          built.set(key, { clean: trouble(core) <= 1e-6 });
        } catch (e) {
          if (!(e instanceof LayoutError)) throw e;
          built.set(key, { reason: e.message, clean: false });
        }
      }
      const { reason, clean } = built.get(key);
      if (reason) errors.set(reason, (errors.get(reason) ?? 0) + 1);
      return clean;
    };
    // In a City Block, past 40 machines copies go first and a whole module seldom routes: its
    // structured variants only, fewer of them (each core of so many machines takes long to build,
    // and Maximize designs every Count it tries).
    const lean = !!ctx.site && candidates.length > 0 && sb.count > 40;
    const made = variants(shape, links, sb, rng, lean ? 0 : draws, ctx.site?.inner.w, lengths, lean, only);
    for (let next = made.next(); !next.done; next = made.next(attempt(next.value)));
    // Machines whose belts above and below cannot feed them take belts on their sides too; in a
    // City Block with Fixtures in its room, columns that narrow are candidates anyway (they fit
    // between Fixtures where rows of machines do not).
    const best = Math.min(...[...cores.values()].map(c => trouble(c.core)));
    if (!only && (!(best <= 1e-6) || ctx.site?.fixtures.length)) for (const variant of sideVariants(shape, links, sb, rng, sidesUpTo(ctx, building))) attempt(variant);
    // Fewer machines repeat a module too where every whole core starves: machines each taking or
    // making most of a belt (Py bolts, 600 sticks a minute in and 600 bolts out) want a belt or two
    // a copy, which no row of them shares.
    if (whole && !only && !candidates.length && sb.count >= 2 && !([...cores.values()].some(c => trouble(c.core) <= 1e-6))) candidates.push(...copyCandidates(ctx, index, shape, rng));
    // Stacked rows whose connections face the bands above and below but have no pipe rows rarely
    // route: their pipes must find their own way between the rows. Those come last. (Connections
    // on the machines' sides are reached through the gaps between them.)
    const stuck = ({ variant, core }) => (variant.rowLength < sb.count && !variant.pipes.length
      && core.ports.some(p => p.tiles.some(([, , d]) => d === N || d === S)) ? 1 : 0);
    // Side Belts route round their stack: of cores alike, those with fewer first.
    const sides = ({ variant }) => variant.sides?.length ?? 0;
    // Machines that drop their products themselves (Output Drop) rather than through inserters
    // come first, starving no more: the fewest output inserters at them. Then the cores whose
    // belts of an Internal Path sorting a byproduct out (no splitter evens them) take the least
    // more than an equal share of it.
    // (Each core's measures worked out once, not at every comparison.)
    const listed = mirrorsThatHelp([...cores.values()]);
    const measures = new Map(listed.map(c => [c, { stuck: stuck(c), trouble: trouble(c.core), uneven: uneven(ctx, sb, index, c.core), area: areaOf(c.core), sides: sides(c) }]));
    const ranked = listed.sort((a, b) => {
      const p = measures.get(a), q = measures.get(b);
      return p.stuck - q.stuck || p.trouble - q.trouble || a.core.supporting - b.core.supporting || p.uneven - q.uneven || p.area - q.area || p.sides - q.sides;
    });
    // The best of each kind first (row length, pipe rows, merged belts, side belts, Two-Way
    // Output), so a bigger
    // kind that routes where the smallest cannot still gets a turn.
    const kind = ({ variant }) => `${variant.rowLength}|${variant.pipes.length > 0}|${variant.belts.some(b => b.routeIds.length > 1)}|${(variant.sides?.length ?? 0) + (variant.heads?.length ?? 0) > 0}|${variant.belts.some(b => b.load)}`;
    const firstOfKind = new Map();
    for (const v of ranked) if (!firstOfKind.has(kind(v))) firstOfKind.set(kind(v), v);
    const leaders = new Set(firstOfKind.values());
    for (const { variant, core } of [...ranked.filter(v => leaders.has(v)), ...ranked.filter(v => !leaders.has(v))].slice(0, ROUTE_TRIES)) {
      const spec = { core, variant, machines: sb.count, whole };
      candidates.push({
        estimate: { trouble: trouble(core), area: areaOf(core), stuck: stuck({ variant, core }), supporting: core.supporting, uneven: uneven(ctx, sb, index, core), w: core.w, h: core.h }, variant,
        spec, build: () => buildSpec(ctx, index, spec, rng),
      });
    }
  }
  // Whole modules by their estimate, best first; repeated ones after the best whole one.
  const rank = (a, b) => (a.estimate.stuck ?? 0) - (b.estimate.stuck ?? 0) || a.estimate.trouble - b.estimate.trouble
    || (a.estimate.supporting ?? 0) - (b.estimate.supporting ?? 0) || (a.estimate.uneven ?? 0) - (b.estimate.uneven ?? 0) || a.estimate.area - b.estimate.area;
  const single = candidates.filter(c => !c.copies).sort(rank), repeated = candidates.filter(c => c.copies).sort(rank);
  // Past 40 machines a whole module takes long to route and seldom does: copies first.
  const first = sb.count > 40 ? [...repeated, ...single] : [...single.slice(0, 1), ...repeated, ...single.slice(1)];
  candidates.splice(0, candidates.length, ...first);
  if (!candidates.length) {
    const [reason] = [...errors].sort((a, b) => b[1] - a[1])[0] ?? ['no layout fits'];
    throw new LayoutError(`${sb.recipe}: ${reason}`);
  }
  // The first candidate that routes goes first; the ones before it that do not, go. Routing shows
  // how the lanes fill: while the best so far starves, the next ones are routed too, and the
  // one that starves least goes first.
  /** @type {any} */
  let failure = null;
  const routed = () => {
    while (candidates.length && !designOf(candidates[0])) failure = candidates.shift().failed;
  };
  routed();
  // Where no whole module routes though its core starved nothing, fewer machines repeat it after
  // all, the copies abreast (a column each), each copy's belts running on into the next, none
  // ending at a machine where a module without does (Py advanced circuits: two chipshooters take
  // eleven belts, more than two machines in a row or a column share, ADR 0113).
  if (!candidates.length && whole && !only && sb.count >= 2 && !first.some(c => c.copies)) {
    candidates.push(...copyCandidates(ctx, index, shape, rng, true).sort(rank));
    routed();
  }
  if (!candidates.length) throw new LayoutError(`${sb.recipe}: ${failure?.message ?? 'no layout routes'}`);
  for (let k = 1; k < candidates.length && candidates[0].design.trouble > 1e-6 && now() < deadline; k++) {
    // Routing only adds to what a core's estimate already starves (its lanes and curves decided).
    if (candidates[k].estimate.trouble >= candidates[0].design.trouble - 1e-6) continue;
    const d = designOf(candidates[k]);
    if (d && d.trouble < candidates[0].design.trouble - 1e-6) candidates.unshift(...candidates.splice(k, 1));
  }
  return candidates.filter(c => !c.failed);
}

// A belt balancer's candidates (ADR 0092): its network for as many in belts as the Sub-Block has
// out belts (the fewest, the least room), then for more, where its producers cannot bring theirs on
// so few.
function balancerCandidates(ctx, index, sb, links) {
  const { catalog, logistics } = ctx;
  const names = namesOf(catalog, logistics.belt);
  const perBelt = catalog.belts[logistics.belt].itemsPerSecond * 60;
  const out = [];
  // (As many in belts as its producers' Internal Path has.)
  for (const n of [pathBelts(ctx, ctx.routes[links.inputs[0]])]) {
    const found = balancerCore(sb, links, names, n, perBelt);
    if (!found) continue;
    const { core } = found;
    const variant = { balancer: n };
    const spec = { core, variant, machines: sb.count, whole: true };
    out.push({
      estimate: { trouble: 0, area: core.w * core.h, stuck: 0, supporting: 0, uneven: 0, w: core.w, h: core.h }, variant, spec,
      build: () => buildBalancer(ctx, index, spec),
    });
  }
  if (!out.length) throw new LayoutError(`${sb.item}: no belt balancer network fits`);
  return out;
}

// A belt balancer's module: its network routed as laid, never squeezed (its straight belts are
// the network's), each out belt fed as if by a machine of its own, both its lanes full: what its
// producer side of the Path Flow counts. (Also for a candidate come back from a worker, revive:
// routed as a core of machines, it was squeezed, its in belts' end tiles gone, ADR 0115.)
function buildBalancer(ctx, index, spec) {
  const sb = ctx.plan[index], { core, variant } = spec;
  const links = coreLinks(sb, index, ctx.routes);
  const routed = routeModule(core, { ...moduleOptions(ctx, links, { w: 1, e: 1, n: 0, s: 0 }, sb), squeeze: false });
  const lane = ctx.env.laneCapacity;
  const module = { ...routed, parts: routed.parts.map(p => (p.routeIds.includes(links.output) ? { ...p, drops: [{ machine: p.part, left: lane, right: lane, either: 0, share: 1 }] } : p)) };
  return { kinds: [{ module, count: 1 }], variant, trouble: 0, area: module.area.w * module.area.h };
}

// A variant's key, field for field. (A variant asked again, the same object, keeps its key: plain
// variants are made once, stackVariant.)
const variantKeys = new WeakMap();
function keyOf(variant) {
  let key = variantKeys.get(variant);
  if (key === undefined) variantKeys.set(variant, key = JSON.stringify(variant));
  return key;
}

// Cores built before in this process, by everything buildCore reads (the Sub-Block, its links
// and their routes, the logistics' env, the variant), the last CORES_KEPT: Maximize designs a
// Sub-Block of the same Count again and again (its tries, the Precheck and the design after it,
// Bands, Annexes), most of its variants the plain ones drawing no random numbers. Each taken as a
// copy of the core built (what the caller adds to it is its own), with its signature; a variant
// that failed fails again. Kept by catalog: the building is the catalog's. (Each context by a
// number of its own, CONTEXTS at most: a key of the whole context made and looked up for every
// variant took long.) Variants that failed apart, FAILED_KEPT of them: a failure is its message
// alone, and among the cores built they let go of cores asked again (Py anthraquinone: of 36,223
// cores built, 16,875 again, a third of its variants failing; ADR 0109).
const CORES_KEPT = 2000;
const FAILED_KEPT = 50000;
const CONTEXTS = 20000;
const coresKept = new WeakMap();
function keptCores(ctx, sb, links) {
  if (!coresKept.has(ctx.catalog)) coresKept.set(ctx.catalog, { cores: new Map(), failed: new Map(), contexts: new Map(), next: 0 });
  const store = coresKept.get(ctx.catalog);
  const { cores: kept, failed, contexts } = store;
  const building = ctx.catalog.buildings[sb.building];
  const ids = [...links.inputs, links.output, ...links.apart, ...links.fluids.map(f => f.routeId)];
  const { routes, ...env } = ctx.env;
  let context = null;
  return (variant, variantKey) => {
    if (context === null) {
      const whole = JSON.stringify([sb, links, ids.map(id => (id === null ? null : routes[id])), env]);
      if (!contexts.has(whole)) {
        // (Numbers never given twice: a design under way keeps its own.)
        if (contexts.size >= CONTEXTS) contexts.clear();
        contexts.set(whole, store.next++);
      }
      context = contexts.get(whole);
    }
    const key = `${context}\n${variantKey}`;
    const error = failed.get(key);
    if (error !== undefined) throw new LayoutError(error);
    let hit = kept.get(key);
    if (hit === undefined) {
      try {
        const core = buildCore(sb, building, links, variant, ctx.env);
        hit = { core, signature: signatureOf(core) };
      } catch (e) {
        if (!(e instanceof LayoutError)) throw e;
        failed.set(key, e.message);
        if (failed.size > FAILED_KEPT) failed.delete(failed.keys().next().value);
        throw new LayoutError(e.message);
      }
      kept.set(key, hit);
      if (kept.size > CORES_KEPT) kept.delete(kept.keys().next().value);
    } else {
      kept.delete(key);
      kept.set(key, hit);
    }
    return { core: { ...hit.core }, signature: hit.signature };
  };
}

// What makes two cores alike: their size, where each entity stands and faces, their belt rows
// and pipe rows and pole slots. (Joined by hand: JSON.stringify of each core took long; the same
// cores come out alike. A missing x or direction reads as null, as JSON has it.)
function signatureOf(core) {
  let s = `${core.w},${core.h}`;
  for (const e of core.entities) s += `;${e.x},${e.y},${e.name},${e.direction ?? null}`;
  s += '|';
  for (const r of core.rows) s += `;${r.routeIds.join(',')}/${r.part},${r.y},${r.x ?? null}`;
  s += '|';
  for (const r of core.pipeRows) s += `,${r.y}`;
  s += '|';
  for (const [x, y] of core.poleSlots) s += `;${x},${y}`;
  return s;
}

// Breakout: a Sub-Block's design with some of its machines broken out of it, so what is left
// packs smaller and the broken-out ones stand wherever the Compound Block has room, their belts
// linked to the rest's there. rest: designStep's candidates for the machines left; piece: those
// for one broken-out module (`count` of them stand apart). Null when either does not route.
export function breakoutDesign(rest, piece, count) {
  const first = list => {
    for (const c of list ?? []) {
      const d = designOf(c);
      if (d) return d;
    }
    return null;
  };
  const main = first(rest), out = first(piece);
  if (!main || !out) return null;
  return {
    kinds: [...main.kinds, { module: out.kinds[0].module, count, detached: true }],
    trouble: main.trouble + count * out.trouble, area: main.area + count * out.area,
  };
}

// Making Way: a design whose copies leave out the machines Fixtures stand on (holes: per copy in
// the order they stack, the machine numbers left out, or none), and as many machines standing
// apart instead, downstream of the stack like a Breakout's: `count` of `piece`, a design for
// all of them together or for one (none where the design has them already: grownDesign).
export function leaveOut(design, holes, piece, count) {
  const kinds = [];
  let j = 0;
  for (const kind of design.kinds.filter(k => !k.detached)) {
    for (let c = 0; c < kind.count; c++, j++) {
      const out = holes[j];
      const last = kinds.at(-1);
      if (out?.size) kinds.push({ ...kind, count: 1, module: without(kind.module, out), ...(kind.reverse ? { reverse: without(kind.reverse, out) } : {}) });
      else if (last?.of === kind) last.count++;
      else kinds.push({ ...kind, count: 1, of: kind });
    }
  }
  return {
    ...design,
    kinds: [...kinds.map(({ of, ...k }) => k), ...design.kinds.filter(k => k.detached), ...(piece?.kinds ?? []).map(k => ({ module: k.module, count: k.count * count, detached: true }))],
    trouble: design.trouble + count * (piece?.trouble ?? 0), area: design.area + count * (piece?.area ?? 0),
  };
}

// Making Way, the left-out machines added at the end: a core candidate's design with `more`
// machines, its last row taking them, every other machine standing where it did. Null where the
// last row has no room for them (the core would grow a row), or it does not route.
export function grownDesign(ctx, index, candidate, more) {
  const { spec } = candidate;
  if (!spec?.core || !spec.variant || spec.variant.counts) return null;
  const { variant, machines } = spec;
  if (Math.ceil((machines + more) / variant.rowLength) > Math.ceil(machines / variant.rowLength)) return null;
  const sb = scaled(ctx.plan[index], machines + more);
  try {
    const core = buildCore(sb, ctx.catalog.buildings[sb.building], coreLinks(sb, index, ctx.routes), variant, ctx.env);
    return buildSpec(ctx, index, { core, variant, machines: machines + more, whole: false }, null);
  } catch (e) {
    if (!(e instanceof LayoutError || e instanceof RoutingError || e instanceof PowerError)) throw e;
    return null;
  }
}

// A module without some of its machines (their numbers): their inserters go too, and with them
// what those moved and dropped, and the share of each belt's machines.
function without(module, out) {
  const rows = module.entities.filter(e => e.kind === 'building' && out.has(e.machine)).map(e => e.row);
  return {
    ...module,
    entities: module.entities.filter(e => !out.has(e.machine)),
    parts: module.parts.map(p => ({ ...p, machines: p.machines - rows.filter(r => p.rows.includes(r)).length, drops: p.drops.filter(d => !out.has(d.machine)) })),
    core: {
      ...module.core,
      supply: module.core.supply.map(s => ({ ...s, perMachine: s.perMachine.filter((_, k) => !out.has(s.machines[k])), machines: s.machines.filter(m => !out.has(m)) })),
    },
  };
}

// A repeated module's design with its leftover module, or else one copy, broken out: it stands
// apart from the stack. Null when the design has neither to spare.
export function detachCopy(design) {
  if (!design?.copies) return null;
  const kinds = design.kinds.map(k => ({ ...k }));
  if (kinds.length > 1) kinds[kinds.length - 1].detached = true;
  else if (kinds[0].count > 2) {
    kinds[0].count--;
    kinds.push({ module: kinds[0].module, count: 1, detached: true });
  } else return null;
  return { ...design, kinds };
}

// A candidate's design, routed the first time it is asked for; null when it does not route.
export function designOf(candidate) {
  if (!candidate.design && !candidate.failed) {
    try {
      candidate.design = candidate.build();
    } catch (e) {
      if (!(e instanceof LayoutError || e instanceof RoutingError || e instanceof PowerError)) throw e;
      candidate.failed = e;
    }
  }
  return candidate.design ?? null;
}

const trouble = c => c.shortfall + c.overload + (c.pathShort ?? 0);

// What a core's belts of an Internal Path in that sorts a byproduct out (route.sorted: no splitter
// evens them out) take beyond an equal share of what the path brings: its producer's belts each
// bring about as much.
function uneven(ctx, sb, index, core) {
  let over = 0;
  for (const route of ctx.routes) {
    if (!route.sorted || route.consumers[0] !== index) continue;
    const parts = core.parts.filter(p => p.routeIds.includes(route.id));
    if (parts.length < 2) continue;
    const need = route.items.reduce((sum, i) => sum + (sb.inputs.find(x => x.name === i.item)?.rate ?? 0), 0) / sb.count;
    const machines = parts.reduce((sum, p) => sum + p.machines, 0);
    for (const p of parts) over += Math.max(0, (p.machines - machines / parts.length) * need);
  }
  return over;
}

// How much of a City Block's height a narrow stack of copies may take (the rest for Fixtures and
// the belts crossing its column).
const TALL = 0.8;

// Huge Sub-Blocks repeat one module (ADR 0005): a pair of rows facing the belt between them, or
// one row, as long as its busiest belt can feed — one chain exhausting its belt, copied rather
// than routed again. Belts the module does not exhaust run through every copy: the copies
// alternate between the module and its reverse (those belts running east to west), so such a
// belt snakes down the stack. The machines left over make a smaller module at the bottom.
function copyCandidates(ctx, index, shape, rng, abreast = false) {
  const sb = ctx.plan[index];
  const out = [];
  const pair = Math.max(1, Math.floor(shape.rowCap / 2));
  // Rows as long as make the whole stack of copies about square, within what the busiest belt
  // can feed: a pair of rows facing it share it.
  const { w, h } = shape.building.size;
  const pitch = Math.min(w, h), depth = Math.max(w, h) + 3;
  const square = Math.max(1, Math.min(shape.rowCap, Math.round(Math.sqrt(sb.count * depth / pitch))));
  // Machines with an Output Drop also in rows as long as their drops fill a lane.
  const drops = dropRotations(shape).length ? Math.max(1, shape.belts.find(b => b.isOutput).dropLane) : 0;
  // In a City Block also rows as short as keep the stack within most of its height: narrow stacks
  // stand side by side in its columns (Layers) where square ones are too wide together.
  const tall = ctx.site ? Math.max(1, Math.min(shape.rowCap, Math.ceil(sb.count * depth / (TALL * ctx.site.inner.h)))) : 0;
  // In a City Block also rows as long as it is wide (less room for the links at their ends and the
  // belts turning beside the stack): wide stacks stand one above the other where columns side by
  // side leave room unused.
  const wide = ctx.site ? Math.max(1, Math.min(shape.rowCap, Math.floor((ctx.site.inner.w - CITY_SIDES - 4 * (maxSnaking(ctx) + 1)) / pitch))) : 0;
  // And as long as fit with no more beside them than one belt snaking through (a column and a
  // lane each side), a trunk per fluid and the module's margins: copies Fluids Between need little.
  const snug = ctx.site ? Math.max(1, Math.min(shape.rowCap, Math.floor((ctx.site.inner.w - 8 - 3 * shape.links.fluids.length - 4) / pitch))) : 0;
  // And as long as leave room, within its width, for all Placement stands beside a stack of
  // copies (place.js stackOf): each belt's lane to turn in on both sides, a trunk per fluid, a
  // Recipe Loop's taps. (`wide` reserves for so many belts as snake at most; a stack of copies
  // whose belts all snake came out a column too wide: Py trits reefs in 236², rows of 20, 229 in
  // 228, ADR 0111.)
  const taps = Math.max(0, ...(ctx.routes ?? []).filter(r => r.taps && r.source === index).map(r => r.taps.length * (r.items.length > 1 ? 2.5 : 1)));
  const sides = 2 * (2 * shape.belts.length + 2) + 3 * shape.links.fluids.length + (taps ? Math.ceil(3 + 2 * taps) : 0) + 2;
  const fit = ctx.site ? Math.max(1, Math.min(shape.rowCap, Math.floor((ctx.site.inner.w - sides) / pitch))) : 0;
  const sizes = [...(drops ? [[2, drops], [1, drops]] : []), [2, Math.max(1, Math.min(pair, square))], [2, square], [2, pair], [1, Math.min(shape.rowCap, square)],
    ...(tall ? [[1, tall], [2, tall]] : []), ...(wide ? [[1, wide], [2, wide]] : []), ...(snug > wide ? [[2, snug], [1, snug]] : []),
    ...(fit && fit < wide ? [[1, fit], [2, fit]] : []),
    // (Abreast, a machine a copy too: copies after no whole module routed, ADR 0113.)
    ...(abreast ? [[1, 1]] : [])];
  // Two-Way Copies: where whole machines cannot fill an Internal Path's belts evenly, a Copy of
  // as few machines as fill some of them whole, each machine dropping onto the belts either side
  // of it.
  const shared = twoWayCopy(ctx, index, shape).map(([rows, n]) => ({ rows, n, share: true }));
  const plain = sizes.filter((s, i) => sizes.findIndex(t => t[0] * t[1] === s[0] * s[1] && t[1] === s[1]) === i).map(([rows, n]) => ({ rows, n, share: false }));
  for (const { rows, n, share } of [...shared, ...plain]) {
    const m = rows * n;
    const count = Math.floor(sb.count / m);
    if (count < 2) continue;
    const rest = sb.count - count * m;
    // Estimated by the machines' footprint with a band per row; a squarer stack ranks first.
    const stack = { w: n * pitch, h: count * rows * depth };
    const aspect = Math.max(stack.w / stack.h, stack.h / stack.w);
    const spec = { copies: { m, n, count, rest, ...(share ? { share } : {}), ...(abreast ? { abreast } : {}) } };
    out.push({
      estimate: { trouble: 0, area: sb.count * pitch * depth * (1 + 0.1 * aspect), w: n * pitch, h: rows * depth, ...(ctx.site ? { sides } : {}) }, copies: count,
      spec, build: () => buildSpec(ctx, index, spec, rng),
    });
  }
  return out;
}

// A Sub-Block's design of copies of one module of `rows` rows of `n` machines (a reshape, ADR 0044):
// as many as fill its machines, the machines left over in a smaller module; null where it does not
// route.
export function copiesDesign(ctx, index, rows, n, rng) {
  const m = rows * n, count = Math.floor(ctx.plan[index].count / m), rest = ctx.plan[index].count - count * m;
  // (One module of them all: a whole module, not copies.)
  if (count < 1 || (count < 2 && !rest)) return null;
  try {
    return buildSpec(ctx, index, { copies: { m, n, count, rest } }, rng);
  } catch (e) {
    if (!(e instanceof LayoutError || e instanceof RoutingError || e instanceof PowerError)) throw e;
    return null;
  }
}

// A candidate's design from what it is (spec): a core routed as one module ({ core, whole }, the
// Sub-Block's own machines or a share of them, `machines`), or copies of a repeated module
// ({ copies: { m, n, count, rest } }). Throws RoutingError or PowerError where it does not route.
function buildSpec(ctx, index, spec, rng) {
  if (spec.copies) {
    const { m, n, count, rest, share = false, abreast = false } = spec.copies;
    const main = repeatable(ctx, index, m, n, rng, count + (rest ? 1 : 0), null, share, abreast);
    const kinds = [{ ...main, count }];
    if (rest) kinds.push({ ...repeatable(ctx, index, rest, share ? Math.min(n, rest) : n, rng, count + 1, main.chained, share), count: 1 });
    const area = kinds.reduce((sum, k) => sum + k.count * k.module.area.w * k.module.area.h, 0);
    const trouble = kinds.reduce((sum, k) => sum + k.count * k.trouble, 0) + copiesShortfall(ctx, index, kinds, abreast) + copiesUnfed(ctx, index, kinds, abreast);
    return { kinds, trouble, area, copies: count, ...(abreast ? { abreast } : {}) };
  }
  // (A belt balancer's its own, ADR 0092, ADR 0115.)
  if (spec.variant?.balancer !== undefined) return buildBalancer(ctx, index, spec);
  const { core, variant, machines, whole } = spec;
  const sb = whole ? ctx.plan[index] : scaled(ctx.plan[index], machines);
  const links = coreLinks(sb, index, ctx.routes);
  let failure = null;
  // Rows whose inserters in a band no pole can power (big machines leave no room beside them,
  // belts visiting several bands take the margins round them) try again with a tile per machine
  // kept free for a pole in that band, nearest the machines first; band by band where power
  // fails (a pole slot only where poles were what failed).
  const tries = [{ core, variant }];
  const tried = new Set();
  while (tries.length) {
    const { core: c, variant: v } = tries.shift();
    for (const margin of margins(c, v)) {
      try {
        const module = routeModule(c, moduleOptions(ctx, links, margin, sb));
        return { kinds: [{ module, count: 1 }], variant: v, trouble: c.shortfall + c.overload + laneShortfall(ctx, sb, module, whole), area: module.area.w * module.area.h };
      } catch (e) {
        if (!(e instanceof RoutingError || e instanceof PowerError)) throw e;
        failure = e;
      }
    }
    const band = failure instanceof PowerError && failure.at ? bandAt(c, failure.at.y) : null;
    if (band === null) continue;
    const slots = v.poleSlots ?? (v.poleSlot ? [v.poleSlot] : []);
    for (const row of [1, 2]) {
      if (slots.some(slot => slot.band === band && slot.row >= row)) continue;
      const poleSlots = [...slots.filter(slot => slot.band !== band), { band, row }];
      if (tried.has(JSON.stringify(poleSlots))) continue;
      tried.add(JSON.stringify(poleSlots));
      try {
        const next = { ...v, poleSlot: null, poleSlots };
        tries.push({ core: buildCore(sb, ctx.catalog.buildings[sb.building], links, next, ctx.env), variant: next });
      } catch (e) {
        if (!(e instanceof LayoutError)) throw e;
      }
    }
  }
  throw failure;
}

// The band of a core's tile row y: 0 above its first row of machines, k between rows k - 1 and
// k, the number of rows below the last; null within a row of machines.
function bandAt(core, y) {
  const rows = [];
  for (const e of core.entities.filter(e => e.kind === 'building')) {
    const r = rows[e.row] ??= { top: e.y, bottom: e.y + e.h - 1 };
    r.top = Math.min(r.top, e.y);
    r.bottom = Math.max(r.bottom, e.y + e.h - 1);
  }
  for (let band = 0; band <= rows.length; band++) {
    const above = rows[band - 1], below = rows[band];
    if ((!above || y > above.bottom) && (!below || y < below.top)) return band;
  }
  return null;
}

// Candidates come back from another worker (structured clone) without their build: each given
// back one from what it is, those built kept as they were.
export function revive(ctx, index, list, rng) {
  return list.map(c => ({ ...c, build: () => buildSpec(ctx, index, c.spec, rng) }));
}

// A module of `m` machines in rows of `n`, routed both ways. `copies` modules share each belt
// that runs through them all: a route is chained when every copy's share fits on one belt
// (`chained` fixes the set, for the leftover module). With `share` (Two-Way Copies), its
// Internal Path out runs on belts of its own, as many as its machines fill (shapeOf), each
// machine dropping onto the belts either side of it.
function repeatable(ctx, index, m, n, rng, copies, chained = null, share = false, through = false) {
  const full = ctx.plan[index];
  const sb = scaled(full, m);
  const building = ctx.catalog.buildings[sb.building];
  const links = coreLinks(full, index, ctx.routes);
  const shape = shapeOf(ctx, sb, index, links, false, share);
  // A Two-Way Copy's belts out: what each is wanted for.
  const wants = share ? shape.belts.find(b => b.isOutput)?.wants ?? null : null;
  const found = [];
  // (A variant like one built before, field for field, builds the same core or fails the same
  // way: built once, the core taken again.)
  const built = new Map();
  const kept = keptCores(ctx, sb, links);
  const attempt = variant => {
    if (!variant) return;
    const key = keyOf(variant);
    if (built.has(key)) {
      const core = built.get(key);
      if (core) found.push({ variant, core });
      return;
    }
    try {
      const { core } = kept(variant, key);
      core.pathShort = corePathShort(ctx, sb, core, false, wants);
      found.push({ variant, core });
      built.set(key, core);
    } catch (e) {
      if (!(e instanceof LayoutError)) throw e;
      built.set(key, null);
    }
  };
  // Output Drop: each row onto a belt of its own, or two rows onto one between them.
  for (const { rotation, mirror } of dropRotations(shape)) {
    for (const middle of n < m ? [1, 4, 5, 6] : [4]) {
      for (const pipes of links.fluids.length ? [true, false] : [false]) {
        for (const gap of [0, 1]) attempt(stackVariant(shape, { rotation, mirror, rowLength: n, flip: true, plain: true, pipes, middle, drop: true, gap }, rng));
      }
    }
  }
  // Fluids Between: a pair of rows facing each other across their pipe rows, the shared belts
  // between them or outside.
  if (links.fluids.length) {
    for (const { rotation, mirror } of rotationsFor(shape, links)) {
      for (const [between, middle] of /** @type {const} */ ([['inside', links.fluids.length + 1], ['outside', links.fluids.length]]).slice(0, n < m ? 2 : 1)) {
        attempt(stackVariant(shape, { rotation, mirror, rowLength: n, flip: true, plain: true, pipes: true, middle, between }, rng));
      }
    }
  }
  if (wants) {
    // Two-Way Copies: half rows on belts of their own or shared, straight on or the output's
    // bands first.
    for (const { rotation, mirror } of rotationsFor(shape, links)) {
      for (const middle of n < m ? [4, 5, 6] : [4]) {
        for (const pipes of links.fluids.length ? [true, false] : [false]) {
          for (const gap of [0, 1]) {
            for (const dual of /** @type {const} */ ([true, 'shared'])) {
              for (const outputFirst of [false, true]) attempt(stackVariant(shape, { rotation, mirror, rowLength: n, flip: true, plain: true, pipes, middle, dual, outputFirst, gap }, rng));
            }
          }
        }
      }
    }
  }
  for (const { rotation, mirror } of rotationsFor(shape, links)) {
    for (const merge of [false, true]) {
      for (const middle of n < m ? [4, 5, 6] : [4]) {
        for (const [pipes, dual] of (links.fluids.length ? [true, false] : [false]).flatMap(p => [[p, false], ...(merge || !twoWayLengths(shape, sb).length ? [] : [[p, true]])])) {
          attempt(stackVariant(shape, { rotation, mirror, rowLength: n, flip: true, plain: true, pipes, merge, middle, dual }, rng));
        }
      }
    }
  }
  // Single machines whose belts above and below cannot feed them take belts on their sides too
  // (Side and Head-on Belts), as a whole module's do.
  if (n === 1 && !(Math.min(...found.map(f => trouble(f.core))) <= 1e-6)) for (const variant of sideVariants(shape, links, sb, rng, m)) attempt(variant);
  // Stacked rows whose fluids have no pipe rows rarely route; those come after.
  const stuck = ({ variant, core }) => (variant.rowLength < m && !variant.pipes.length
    && core.ports.some(p => p.tiles.some(([, , d]) => d === N || d === S)) ? 1 : 0);
  // Connections above or below with no pipe rows get theirs once routed: a row per fluid.
  const routed = ({ variant, core }) => (variant.pipes.length || !core.ports.some(p => p.tiles.some(([, , d]) => d === N || d === S))
    ? areaOf(core) : core.w * (core.h + links.fluids.length));
  found.splice(0, found.length, ...mirrorsThatHelp(found));
  const heads = ({ variant }) => (through ? variant.heads?.length ?? 0 : 0);
  found.sort((a, b) => heads(a) - heads(b) || trouble(a.core) - trouble(b.core) || a.core.supporting - b.core.supporting || stuck(a) - stuck(b) || routed(a) - routed(b));
  let failure = null;
  // (A core taken again by a variant alike routes as it did: one that failed is not routed again.)
  const failed = new Map();
  for (const { variant, core } of found.slice(0, 8)) {
    if (failed.has(core)) {
      failure = failed.get(core);
      continue;
    }
    for (const margin of margins(core, variant)) {
      try {
        const module = routeModule(core, moduleOptions(ctx, links, margin, sb));
        let through = chained ?? chainedRoutes(ctx, index, module, copies, share);
        let keys = new Set(module.parts.filter(p => p.routeIds.every(id => through.has(id))).map(p => p.key));
        // Belts snaking through the copies turn beside the stack, each in a lane of its own; a
        // belt crossing to an outer lane dives under the inner ones (lanes two apart) in one hop.
        // More than fit: Internal Paths first, those whose other end has the fewest machines
        // first (a path has no more belts than the runs that end cuts it into: one water-barrel
        // machine feeds no stack of vrauks paddocks whose copies each want a belt of their own),
        // then outputs (Side Inputs fan out); every copy gets belts of its own for the rest.
        if (keys.size > maxSnaking(ctx)) {
          const rank = p => {
            const route = ctx.routes[p.routeIds[0]];
            return internalPath(route) ? [0, otherEnd(ctx, index, route)] : [route.source === index ? 1 : 2, 0];
          };
          const snaking = module.parts.filter(p => keys.has(p.key))
            .sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]).slice(0, maxSnaking(ctx));
          through = new Set(snaking.flatMap(p => p.routeIds));
          keys = new Set(snaking.map(p => p.key));
        }
        const reverse = keys.size ? routeModule(core, { ...moduleOptions(ctx, links, margin, sb), reverse: keys }) : null;
        return { module, reverse, chained: through, variant, trouble: core.shortfall + core.overload + laneShortfall(ctx, sb, module, false, wants) };
      } catch (e) {
        if (!(e instanceof RoutingError || e instanceof PowerError)) throw e;
        failure = e;
      }
    }
    failed.set(core, failure);
  }
  throw failure ?? new LayoutError(`${full.recipe}: no module of ${m} routes`);
}

// A belt route from one Sub-Block to others (not on to the train).
const internalPath = route => typeof route.source === 'number' && route.consumers.length > 0 && (route.sink !== 'side-output' || !!route.sorted);

// How many machines an Internal Path has at its other end, from Sub-Block `index`'s (the fewest of
// its consumers', from its producer).
const otherEnd = (ctx, index, route) => (route.source === index ? Math.min(...route.consumers.map(c => ctx.plan[c].count)) : ctx.plan[route.source].count);

// How many belts may snake through a stack of copies.
export function maxSnaking(ctx) {
  return Math.max(0, Math.floor((Math.min(ctx.env.beltReach, ctx.env.pipeReach) - 2) / 2));
}

// The routes whose belts run through the copies: an Internal Path, a Side Input or an output
// whose whole rate fits one belt (each item its lane, when merged), and an output only the train
// takes where two copies' share does — but not a Two-Way Copy's Internal Path out (`share`): each
// of its belts is one of the path's.
function chainedRoutes(ctx, index, module, copies, share = false) {
  const sb = ctx.plan[index];
  const lane = ctx.env.laneCapacity;
  const out = new Set();
  for (const part of module.parts) {
    const route = ctx.routes[part.routeIds[0]];
    if (part.kind === 'head' || (share && route.source === index)) continue;
    // An Internal Path's belts snake through runs of copies, as many runs as it has belts.
    if (internalPath(route)) {
      part.routeIds.forEach(id => out.add(id));
      continue;
    }
    if (route.source === index) {
      // (What its belt carries: the one product of a belt of its own, ADR 0066.)
      const perMachine = routeMade(sb, route) / sb.count;
      const drops = Array.from({ length: copies }, () => part.drops).flat();
      // An output only the train takes snakes through runs of copies where two copies' share
      // fits one belt (the copy routed the other way round fills the other lane, where this
      // one's lane is decided); otherwise every copy has a belt of its own.
      const mirrored = part.drops.map(d => ({ left: d.right, right: d.left, either: d.either, share: d.share }));
      const pair = !route.consumers.length && 2 * perMachine * part.machines <= maxFlow([...part.drops, ...mirrored], perMachine, lane) + 1e-6;
      if (pair || perMachine * sb.count <= maxFlow(drops, perMachine, lane) + 1e-6) part.routeIds.forEach(id => out.add(id));
      continue;
    }
    const merged = part.routeIds.length > 1 || route.items.length > 1;
    const fits = part.routeIds.every(id => ctx.routes[id].items.every(i => {
      const need = sb.inputs.find(x => x.name === i.item)?.rate ?? 0;
      return need <= (merged ? lane : 2 * lane) + 1e-6;
    }));
    // Several Sub-Blocks share a Side Input that is not split per consumer: it runs through all.
    if (fits || route.consumers.length > 1) part.routeIds.forEach(id => out.add(id));
  }
  return out;
}

// A Sub-Block cut down to `m` of its machines, every rate in proportion.
function scaled(sb, m) {
  const f = m / sb.count;
  const scale = list => list.map(x => ({ ...x, rate: x.rate * f }));
  return { ...sb, count: m, rate: sb.rate * f, inputs: scale(sb.inputs), outputs: scale(sb.outputs), byproducts: scale(sb.byproducts) };
}

// Output a module's belts cannot deliver, once routed (Path Flow): its inserters drop onto lanes,
// each lane holding half a belt (a drop along the belt may land on either lane). The parts of an
// Internal Path run on as many belts as the path has, each chaining a run of parts, as the
// Compound Block links them; in a whole module each brings its run of consumers what they take,
// in a copy its own parts' share — in a Two-Way Copy what each of its belts is wanted for
// (`share`, shapeOf's).
function laneShortfall(ctx, sb, module, whole = true, share = null) {
  const parts = module.parts.filter(p => p.drops.length && itemsBelt(ctx, sb, p));
  if (!parts.length) return 0;
  const route = ctx.routes[parts[0].routeIds[0]];
  const internal = isInternal(route);
  const groups = internal ? runs(parts, Math.min(parts.length, pathBelts(ctx, route))) : parts.map(p => [p]);
  const made = g => g.reduce((sum, p) => sum + p.machines, 0) * routeMade(sb, route) / sb.count;
  const wants = !internal ? null : whole ? pathWants(ctx, route, groups.length) : share?.length === groups.length ? share : groups.map(made);
  return pathShortfall(ctx, sb, groups.map(g => g.flatMap(p => p.drops)), wants, internal && !route.sorted, routeMade(sb, route));
}

// (A machine putting each product on a belt of its own, ADR 0066: its item's belt, what that
// carries; the others' judged by their overload, core.js.)
const itemsBelt = (ctx, sb, part) => {
  const route = ctx.routes[part.routeIds[0]];
  return !route.product || route.product === sb.item;
};
// (What sb's machines make onto a route: its products, or the one product of a belt of its own.)
const routeMade = (sb, route) => sb.outputs.filter(o => o.type === 'item' && (!route.product || o.name === route.product)).reduce((sum, o) => sum + o.rate, 0);

// A core's Internal Path, before it is routed (Path Flow on its pathDrops): in a whole module each
// part is one of the path's belts, bringing its run of consumers what they take; in a copy each
// part brings its own share (in a Two-Way Copy what it is wanted for: `share`).
// (Cores of one Sub-Block mostly drop alike: their shortfall is worked out once for the same
// drops and wants, by everything pathShortfall reads, the last PATH_SHORTS.)
const PATH_SHORTS = 2000;
const pathShorts = new Map();
function corePathShort(ctx, sb, core, whole, share = null) {
  if (!core.pathDrops) return 0;
  const { parts } = core.pathDrops;
  const route = ctx.routes[core.pathDrops.routeId];
  const wants = whole && parts.length === pathBelts(ctx, route) ? pathWants(ctx, route, parts.length)
    : share?.length === parts.length ? share : parts.map(p => p.made);
  const total = routeMade(sb, route);
  const belts = parts.map(p => p.drops);
  const key = `${JSON.stringify(belts)}|${wants?.join(',')}|${!route.sorted}|${total}|${sb.count}|${sb.headroom}|${ctx.env.laneCapacity}`;
  let short = pathShorts.get(key);
  if (short === undefined) {
    if (pathShorts.size >= PATH_SHORTS) pathShorts.clear();
    pathShorts.set(key, short = pathShortfall(ctx, sb, belts, wants, !route.sorted, total));
  }
  return short;
}

// What a Sub-Block's belts cannot deliver of its output (Path Flow): every machine at its full
// rate (its share of the plan's total at most), each belt bringing what it is wanted for (null:
// all it carries, to the train). belts: per belt, its drops (by `machine` key). With `join`
// (an Internal Path whose belts a splitter may join, compose.js pairUp), a belt short of what it
// is wanted for is paired with the one that makes the path deliver the most, while that helps.
function pathShortfall(ctx, sb, belts, wants, join = false, total = outputRate(sb)) {
  const full = total / sb.count * (sb.headroom ?? 1);
  const machines = new Map(belts.flatMap(drops => drops.map(d => [d.machine, full * (d.machines ?? 1)])));
  const want = wants ? wants.reduce((sum, w) => sum + w, 0) : total;
  const spec = { lane: ctx.env.laneCapacity, total, machines, belts: belts.map((drops, k) => ({ want: wants ? wants[k] : Infinity, drops })) };
  let flow = pathFlow(spec);
  if (join && wants && belts.length > 1) {
    const splitters = [], paired = new Set();
    for (;;) {
      const short = wants.map((w, j) => ({ j, s: w - flow.delivered[j] })).filter(x => x.s > 1e-6 && !paired.has(x.j)).sort((a, b) => b.s - a.s);
      let pick = null;
      for (const { j } of short) {
        for (let k = 0; k < belts.length; k++) {
          if (k === j || paired.has(k)) continue;
          const tried = pathFlow({ ...spec, splitters: [...splitters, { ins: [j, k], outs: [j, k] }] });
          if (tried.total > (pick?.flow.total ?? flow.total) + 1e-6) pick = { j, k, flow: tried };
        }
        if (pick) break;
      }
      if (!pick) break;
      splitters.push({ ins: [pick.j, pick.k], outs: [pick.j, pick.k] });
      paired.add(pick.j).add(pick.k);
      flow = pick.flow;
    }
  }
  return Math.max(0, Math.min(total, want) - flow.total);
}

// Copies chain their parts into the path's belts, a run of copies to each (as the Compound Block
// groups them): what those belts cannot bring their consumers. Copies alternate between a kind's
// module and its reverse (compose.js makeInstances, taken as one column): a belt snaking through
// them runs the other way in every second copy, so its machines drop onto the other lane there.
function copiesShortfall(ctx, index, kinds, abreast = false) {
  const sb = ctx.plan[index];
  let copy = 0;
  const moduleOf = k => (copy++ % 2 && k.reverse && !abreast ? k.reverse : k.module);
  const parts = kinds.flatMap((k, n) => Array.from({ length: k.count }, (_, c) => moduleOf(k).parts.filter(p => p.drops.length && itemsBelt(ctx, sb, p))
    .map(p => ({ ...p, drops: p.drops.map(d => ({ ...d, machine: `${n}.${c}:${d.machine}` })) }))).flat());
  if (!parts.length) return 0;
  const route = ctx.routes[parts[0].routeIds[0]];
  if (!isInternal(route)) return 0;
  const groups = runs(parts, Math.min(parts.length, pathBelts(ctx, route)));
  return pathShortfall(ctx, sb, groups.map(g => g.flatMap(p => p.drops)), pathWants(ctx, route, groups.length), !route.sorted, routeMade(sb, route));
}

// What copies take of an Internal Path into them that its belts cannot bring: each belt feeds a
// run of parts, no more machines than one belt carries for, and a part that does not snake
// through the copies (it runs the same way in a copy and its reverse) starts a run of its own in
// every copy. Where that takes more runs than the path has belts (pathBelts: as both ends cut
// it), the machines of the runs beyond them go short.
function copiesUnfed(ctx, index, kinds, abreast = false) {
  const sb = ctx.plan[index];
  let short = 0;
  for (const route of ctx.routes) {
    if (route.kind !== 'belt' || route.consumers[0] !== index || !isInternal(route)) continue;
    const each = route.items.reduce((sum, i) => sum + takenOff(route, sb, i.item), 0) / sb.count;
    const fed = Math.max(1, Math.floor(2 * route.items[0].capacity / each + 1e-9));
    let runs = 0;
    const on = module => module.parts.filter(q => q.routeIds.includes(route.id));
    if (kinds.every(k => on(k.module).length <= 1)) {
      // (One part a copy: the copies in the order the belt runs through them, a kind's module and
      // its reverse in turn as compose.js makeInstances stands them, the leftover module after the
      // rest. A run goes on into the next copy where its part runs the other way, the belt
      // snaking down the column, while it has machines left to feed; else a new run starts.)
      // (Copies abreast, ADR 0113: none reversed, a run going on into the next copy where its
      // part runs through the one before.)
      let copy = 0, dir = null, left = 0, through = false;
      for (const k of kinds) {
        for (let c = 0; c < k.count; c++) {
          const p = on(copy++ % 2 && k.reverse && !abreast ? k.reverse : k.module)[0];
          if (!p) continue;
          let machines = p.machines;
          if (dir === null || (abreast ? !through : p.dir === dir) || !left) {
            runs++;
            left = fed;
          }
          for (;;) {
            const fit = Math.min(left, machines);
            machines -= fit;
            left -= fit;
            if (machines <= 0) break;
            runs++;
            left = fed;
          }
          dir = p.dir;
          through = p.canExit && p.kind !== 'head';
        }
      }
    } else {
      for (const k of kinds) {
        for (const p of on(k.module)) {
          const snakes = k.count > 1 && k.reverse?.parts.find(q => q.key === p.key)?.dir !== p.dir;
          runs += snakes ? Math.ceil(k.count * p.machines / fed) : k.count * Math.ceil(p.machines / fed);
        }
      }
    }
    const belts = pathBelts(ctx, route);
    if (runs > belts) short += (runs - belts) * Math.min(fed, sb.count / runs) * each;
  }
  return short;
}

// What each of an Internal Path's n belts brings its consumer: a run of the consumer's machines
// each, the runs about equal (as the Compound Block cuts them). Counted as its producers' drops
// are, with what rides along up to where it leaves the belt (a byproduct sorted out, an item
// tapped off: Py's crushers' coal and coal dust with their crushed coal, ADR 0064).
function pathWants(ctx, route, n) {
  const consumer = ctx.plan[route.consumers[0]];
  // (A belt balancer takes whatever its belts bring, ADR 0092.)
  if (consumer.balancer) return null;
  const taken = route.items.reduce((sum, i) => sum + takenOff(route, consumer, i.item), 0);
  const rate = Math.max(taken, route.items.reduce((sum, i) => sum + i.rate, 0) * Math.min(1, taken / Math.max(1e-9, route.items.filter(i => consumer.inputs.some(x => x.name === i.item)).reduce((sum, i) => sum + i.rate, 0))));
  const cuts = exactCuts(Array(consumer.count).fill(1), n);
  if (!cuts) return Array(n).fill(rate / n);
  return cuts.map((last, k) => (last - (k ? cuts[k - 1] : -1)) * rate / consumer.count);
}

const isInternal = route => typeof route.source === 'number' && route.consumers.length === 1 && (route.sink !== 'side-output' || !!route.sorted);
// What a consumer takes of an item off a route: all of it, but its share where it takes it off
// several producers' belts (`portion`, ADR 0066).
const takenOff = (route, consumer, item) => {
  const rate = consumer.inputs.find(x => x.name === item)?.rate ?? 0;
  return route.portion ? Math.min(rate, route.items.find(i => i.item === item)?.rate ?? rate) : rate;
};
const outputRate = sb => sb.outputs.filter(o => o.type === 'item').reduce((sum, o) => sum + o.rate, 0);

// Parts in `count` runs of neighbours with about equal machines each.
function runs(parts, count) {
  const total = parts.reduce((sum, p) => sum + p.machines, 0);
  const out = [];
  let taken = 0;
  for (let j = 0, k = 0; j < count; j++) {
    const group = [];
    while (k < parts.length - (count - 1 - j) && (!group.length || taken + parts[k].machines / 2 <= total * (j + 1) / count)) {
      taken += parts[k].machines;
      group.push(parts[k++]);
    }
    out.push(group);
  }
  return out;
}

// sb: the Sub-Block the module is for, so its output lanes are chosen by what its machines make.
export function moduleOptions(ctx, links, margin, sb = null) {
  const { catalog, logistics } = ctx;
  const belt = catalog.belts[logistics.belt];
  return {
    margin, fluids: links.fluids,
    // A Recipe Loop's feedback comes from its producer, east of here: it enters from the east.
    west: new Set(ctx.routes.filter(r => r.loop).map(r => r.id)),
    belt: { belt: belt.name, underground: belt.underground.name, reach: belt.underground.maxDistance },
    pipe: { pipe: logistics.plainPipe ?? 'pipe', underground: logistics.pipe, reach: catalog.pipes[logistics.pipe].maxDistance },
    pole: catalog.poles[logistics.pole], inserters: catalog.inserters,
    electric: e => catalog.buildings[e.name]?.energy === 'electric',
    made: sb ? outputRate(sb) / sb.count : Infinity,
    // (Its item's belt: the others, its other products', ADR 0066.)
    output: links.output,
    full: sb ? outputRate(sb) / sb.count * (sb.headroom ?? 1) : Infinity,
    lane: ctx.env.laneCapacity, offsets: ctx.env.rightAngle,
  };
}

// Margins to route a core in (its variant's). A plain core (no fluids, no belt turning between rows) tries the
// tightest first: a column each side for the belts' ends. Others first get room for belts
// turning between rows, risers and the pipes leaving it (the Compound Block squeezes out what
// goes unused); then the other, then room all round.
function margins(core, variant) {
  const room = sideRoom(core);
  const fluid = core.ports.length ? 2 : 0;
  const tight = { w: 1, e: 1, n: 0, s: 0 };
  const roomy = { w: room.w + fluid, e: room.e + fluid, n: 1, s: 1 };
  const plain = !fluid && room.w <= 1 && room.e <= 1;
  // Fluids Between: every pipe and belt row of the pair's bands reaches the edges itself, the
  // fluids' stubs side by side there, each in its own row (in a margin one would take another's
  // way to the edge): none first. Pairs of rows join their pipe bands in risers, one each side,
  // and their belts pass outside them: two columns each side.
  const risers = new Set(core.pipeRows.map(p => p.routeId)).size < core.pipeRows.length;
  const between = variant?.reflect ? [risers ? { w: 2, e: 2, n: 0, s: 0 } : { w: 0, e: 0, n: 0, s: 0 }] : [];
  const list = [...between, ...(plain ? [tight, roomy] : [roomy, tight]), { w: room.w + fluid + 2, e: room.e + fluid + 2, n: 2, s: 2 }];
  return list.filter((m, i) => list.findIndex(o => JSON.stringify(o) === JSON.stringify(m)) === i);
}

const areaOf = core => core.w * core.h;

// The plainest variants first (one row, nearest belt rows, belts split between the faces, rows
// as long as the busiest belt allows, pairs of rows facing a shared belt), then random draws.
// room: in a City Block, how wide it is inside its Buffer. lean: every second row shifted a column at most.
// only: rows only as long as asked (`lengths`): those, Fluids Between and random draws.
function* variants(shape, links, sb, rng, draws = RANDOM_VARIANTS, room = null, lengths = [], lean = false, only = false) {
  const rotations = rotationsFor(shape, links);
  // A plain variant draws no random numbers: asked again (row caps alike, the same rows asked
  // twice, a design alike before), it is the one made before, not made again (stackVariant).
  const plainVariant = opts => stackVariant(shape, opts, rng);
  // Rows as long as asked (a part of a Sub-Block in Bands: as many as its gap takes) first.
  for (const rowLength of lengths) {
    for (const { rotation, mirror } of rotations) {
      for (const middle of [4, 5, 6]) {
        for (const pipes of links.fluids.length ? [false, true] : [false]) yield plainVariant({ rotation, mirror, rowLength, flip: true, plain: true, pipes, middle });
      }
    }
  }
  if (only) {
    for (const rowLength of lengths.filter(n => n < sb.count)) yield* betweenVariants(shape, links, rowLength, rotations, rng);
    for (let n = 0; n < (sb.count > 24 ? draws / 3 : draws); n++) {
      const variant = stackVariant(shape, { ...choose(rotations, rng), rowLength: choose(lengths, rng), flip: rng() < 0.5, pipes: links.fluids.length > 0 && rng() < 0.5, merge: rng() < 0.3 }, rng);
      if (variant && rng() < 0.5) /** @type {any} */ (variant).ports = links.fluids.map(() => Math.floor(rng() * 8));
      yield variant;
    }
    return;
  }
  // Output Drop first (machines that put their products on a belt themselves prefer to): rows as
  // long as their drops fill a lane (one machine where it alone makes more, its inserters taking
  // the rest), each dropping onto a belt of its own or two onto one between them.
  const dropping = dropRotations(shape);
  const out = shape.belts.find(b => b.isOutput);
  for (const { rotation, mirror } of dropping) {
    const rowLength = Math.min(sb.count, Math.max(1, out.dropLane));
    for (const middle of [1, 4, 5, 6]) {
      for (const pipes of links.fluids.length ? [false, true] : [false]) {
        // Connections on the machines' sides need a gap between them.
        for (const gap of [0, 1]) yield plainVariant({ rotation, mirror, rowLength, flip: true, plain: true, pipes, middle, drop: true, gap });
      }
    }
  }
  for (const { rotation, mirror } of rotations) {
    yield plainVariant({ rotation, mirror, rowLength: sb.count, plain: true });
    // Rows as long as the busiest belt allows, half that (pairs of rows facing a belt fill both
    // its lanes), as many as fill one output lane, and about square; in a City Block also as
    // long as its room is wide, less room for the links beside them.
    const outLane = Math.max(0, ...shape.belts.map(b => b.outLane));
    const wide = room ? Math.min(shape.rowCap, Math.floor((room - CITY_SIDES) / Math.min(shape.building.size.w, shape.building.size.h))) : 0;
    for (const { merge, cap } of [{ merge: false, cap: shape.rowCap }, { merge: true, cap: shape.mergeCap }, { merge: false, cap: Math.ceil(shape.rowCap / 2) }, { merge: false, cap: squareRow(shape, sb) }, { merge: false, cap: outLane }, { merge: false, cap: wide }]) {
      if (!cap) continue;
      if (cap >= sb.count || (merge && cap === shape.rowCap)) continue;
      for (const middle of [4, 5, 6]) {
        for (const pipes of links.fluids.length ? [false, true] : [false]) {
          // (Every second row shifted sideways only where the rows unshifted do not build without
          // Starvation, either way round: shifted, they stand wider and seldom rank above them.
          // Building every shift took most of a design's time in Py molybdenum oxide and titanium
          // plate, its cores almost never kept, ADR 0058.)
          for (const shift of pipes ? [0, -1, 1, -2, 2, -3, 3, -4, 4].slice(0, lean ? 3 : 9) : [0]) {
            const clean = yield plainVariant({ rotation, mirror, rowLength: cap, flip: true, plain: true, pipes, merge, middle, shift });
            const first = yield plainVariant({ rotation, mirror, rowLength: cap, flip: true, plain: true, pipes, merge, middle, shift, outputFirst: true });
            if (shift === 0 && clean && first) break;
          }
        }
      }
    }
  }
  // Fluids Between: two rows or about square.
  if (links.fluids.length && sb.count > 1) {
    for (const rowLength of new Set([Math.ceil(sb.count / 2), squareRow(shape, sb), shape.rowCap].filter(n => n >= 1 && n < sb.count))) {
      yield* betweenVariants(shape, links, rowLength, rotations, rng);
    }
  }
  // Two-Way Output: each row drops onto the belts either side of it, so belts take half rows.
  for (const length of twoWayLengths(shape, sb)) {
    for (const { rotation, mirror } of rotations) {
      for (const middle of [4, 5, 6]) {
        for (const pipes of links.fluids.length ? [false, true] : [false]) {
          for (const gap of [0, 1]) {
            for (const dual of /** @type {const} */ ([true, 'shared'])) {
              for (const outputFirst of [false, true]) yield plainVariant({ rotation, mirror, rowLength: length, flip: true, plain: true, pipes, middle, dual, outputFirst, gap });
            }
          }
        }
      }
    }
  }
  // Fewer random draws for big cores: each takes longer to build.
  for (let n = 0; n < (sb.count > 24 ? draws / 3 : draws); n++) {
    const merge = rng() < 0.3;
    const cap = merge ? shape.mergeCap : shape.rowCap;
    const lengths = [sb.count, Math.ceil(sb.count / 2), cap, Math.max(1, cap - 1), Math.ceil(cap / 2), squareRow(shape, sb), 1 + Math.floor(rng() * sb.count)];
    const drop = dropping.length > 0 && rng() < 0.5;
    const variant = stackVariant(shape, {
      ...choose(drop ? dropping : rotations, rng), rowLength: choose(drop ? [...lengths, Math.max(1, out.dropLane)] : lengths, rng), flip: rng() < 0.5,
      pipes: links.fluids.length > 0 && rng() < 0.5, merge, drop,
    }, rng);
    // Which connection each fluid uses, where its box has several.
    if (variant && rng() < 0.5) /** @type {any} */ (variant).ports = links.fluids.map(() => Math.floor(rng() * 8));
    yield variant;
  }
}

// Fluids Between in rows of rowLength: a row per fluid (or one more) and the belts outside, or
// the shared belts between the pipe rows (a row or two).
function* betweenVariants(shape, links, rowLength, rotations, rng) {
  if (!links.fluids.length) return;
  const nf = links.fluids.length;
  for (const { rotation, mirror } of rotations) {
    for (const [between, middle] of /** @type {const} */ ([['inside', nf + 1], ['outside', nf], ['inside', nf + 2], ['outside', nf + 1]])) {
      yield stackVariant(shape, { rotation, mirror, rowLength, flip: true, plain: true, pipes: true, middle, between }, rng);
    }
  }
}

// Row lengths for a Two-Way Output, where its machines fill a belt with half rows: the rows its
// path's belts cut into evenly, and half rows as big as one belt takes. None unless an Internal
// Path's belts cannot take a whole row each.
function twoWayLengths(shape, sb) {
  const out = shape.belts.find(b => b.isOutput && b.splittable);
  if (!out?.parts) return [];
  // A row is no longer than one of the other belts feeds.
  const most = Math.min(sb.count, ...shape.belts.filter(b => b !== out && b.splittable).map(b => b.perBelt));
  // Only where whole rows cannot share the path's belts evenly, a row to a belt.
  if (sb.count % out.parts === 0 && sb.count / out.parts <= most) return [];
  // A belt in every band (rows one fewer than belts), as many rows as belts, or a half row each.
  const list = [Math.ceil(sb.count / Math.max(1, out.parts - 1)), Math.ceil(sb.count / out.parts), Math.ceil(2 * sb.count / out.parts), 2 * out.perBelt];
  // Other belts cut into parts need a row each.
  const rows = Math.max(1, ...shape.belts.filter(b => b !== out && b.parts).map(b => b.parts));
  list.push(Math.floor(sb.count / rows));
  return [...new Set(list.map(n => Math.min(n, most)))].filter(n => n >= 1 && Math.ceil(sb.count / n) >= rows);
}

// The ways a machine stands: { rotation, mirror }. Machines without fluids look the same every
// half turn: two rotations do — but for an Output Drop, which turns with them: the rotations that
// put it on a face the bands run along come too. Mirrored (Factorio 2.0), a machine's fluid
// connections and drop point may lie where no rotation puts them: those ways come after.
function rotationsFor(shape, links) {
  const { w, h } = shape.building.size;
  const plain = links.fluids.length ? ROTATIONS : [...new Set([...(w === h ? [0] : [0, 4]), ...dropRotations(shape).filter(o => !o.mirror).map(o => o.rotation)])];
  return withMirrored(shape.building, plain, () => links.fluids.length > 0 || !!shape.building.drop);
}

// The ways a machine stands that put its Output Drop on its top or bottom face, where belt rows
// run past it (none without one, or without an item output).
function dropRotations(shape) {
  if (!shape.belts.some(b => b.isOutput)) return [];
  const faces = (b, r) => ['top', 'bottom'].includes(dropOf(b, r)?.side);
  return withMirrored(shape.building, ROTATIONS.filter(r => faces(shape.building, r)), faces);
}

// Mirrored cores only where they help: starving less or smaller than every unmirrored one that
// starves no more (else they only crowd out the other kinds of design).
function mirrorsThatHelp(list) {
  const plain = list.filter(c => !c.variant.mirror);
  return list.filter(c => !c.variant.mirror || !plain.some(u => trouble(u.core) <= trouble(c.core) + 1e-6 && areaOf(u.core) <= areaOf(c.core)));
}

// Rotations unmirrored, then mirrored where that puts the machine's connections and drop where
// none of them does (and `ok`).
function withMirrored(building, rotations, ok) {
  const out = rotations.map(rotation => ({ rotation, mirror: false }));
  const seen = new Set(ROTATIONS.map(r => orientationKey(building, r)));
  const mirrored = oriented(building, true);
  for (const rotation of ROTATIONS) {
    const k = orientationKey(mirrored, rotation);
    if (seen.has(k) || !ok(mirrored, rotation)) continue;
    seen.add(k);
    out.push({ rotation, mirror: true });
  }
  return out;
}

// The row length that makes a Sub-Block about square (rows stacked in pairs facing their belts),
// within what its busiest belt can feed: 4 rows of 5 rather than one of 20.
function squareRow(shape, sb) {
  const { w, h } = shape.building.size;
  const pitch = Math.min(w, h), depth = Math.max(w, h) + 3;
  return Math.max(1, Math.min(shape.rowCap, sb.count, Math.round(Math.sqrt(sb.count * depth / pitch))));
}

// One machine per row, belts on all four sides: each of a few routes moves from the bands above
// and below to a Side Belt (west or east, one or two tiles out) or a Head-on Belt (an input from
// the west, an output to the east). The busiest routes move first.
function* sideVariants(shape, links, sb, rng, upTo = SIDES_UP_TO) {
  // Past `upTo` machines only where a path already gives every machine a belt of its own (rows of
  // one).
  if (sb.count > upTo && !shape.belts.some(b => b.parts === sb.count)) return;
  const demand = b => b.items.reduce((sum, i) => sum + i.rate, 0);
  const routes = [...shape.belts].sort((a, b) => demand(b) - demand(a));
  // A Head-on Belt serves one machine and starts (an output) or ends (an input) its belt: only
  // where each machine's may be a belt of its own — as many as an Internal Path has, never on a
  // route that runs as one belt through several machines.
  const headOk = b => (b.parts ? sb.count === b.parts : !b.oneBelt || (sb.count === 1 && b.isOutput));
  // Up to three of the four busiest belts move, busiest first: to a Head-on Belt where it may
  // have one (or not), else to the next free Side Belt slot — west, east, then a tile further out.
  const slots = [{ face: 'W', slot: 1 }, { face: 'E', slot: 1 }, { face: 'W', slot: 2 }, { face: 'E', slot: 2 }];
  const busiest = routes.slice(0, 4);
  const subsets = [];
  const grow = (k, set) => {
    if (set.length) subsets.push([...set]);
    if (set.length >= 3) return;
    for (let j = k; j < busiest.length; j++) grow(j + 1, [...set, busiest[j]]);
  };
  grow(0, []);
  subsets.sort((a, b) => a.length - b.length);
  const choices = [];
  const seen = new Set();
  for (const subset of subsets) {
    for (const heads of [true, false]) {
      const moved = [];
      for (const belt of subset) {
        const head = heads && headOk(belt) ? (belt.isOutput ? 'E' : 'W') : null;
        // A machine side takes side belts or a head-on belt, not both.
        if (head && !moved.some(m => (m.option.head ?? m.option.face) === head)) {
          moved.push({ belt, option: { head } });
          continue;
        }
        const slot = slots.find(o => !moved.some(m => (m.option.head && m.option.head === o.face) || (m.option.face === o.face && m.option.slot === o.slot)));
        if (!slot) break;
        moved.push({ belt, option: slot });
      }
      const signature = moved.map(m => `${m.belt.routeIds.join('+')}:${m.option.head ?? m.option.face + m.option.slot}`).join();
      if (moved.length === subset.length && !seen.has(signature)) {
        seen.add(signature);
        choices.push(moved);
      }
    }
  }
  const rows = sb.count;
  for (const moved of choices) {
    const rest = { ...shape, belts: shape.belts.filter(b => !moved.some(m => m.belt === b)) };
    // An output left in the bands may drop onto both of them (Two-Way Output).
    const twoWay = rest.belts.some(b => b.isOutput) && twoWayLengths(shape, sb).includes(1);
    const flavors = twoWay ? [{ dual: true, deep: true }, { dual: true, deep: false }, { dual: false, deep: false }] : [{ dual: false, deep: false }];
    for (const { rotation, mirror, dual, deep } of rotationsFor(shape, links).flatMap(o => flavors.map(f => ({ ...o, ...f })))) {
      const base = rest.belts.length ? stackVariant(rest, { rotation, mirror, rowLength: 1, flip: true, plain: true, dual, deep }, rng) : {
        rotation, ...(mirror ? { mirror } : {}), rowLength: 1, flip: true, middle: rows > 1 ? 4 : 0, belts: [], pipes: [], shift: 0, gap: 0, columns: 'center', poleSlot: null,
      };
      if (!base) continue;
      const parts = new Map();
      const nextPart = ids => {
        const k = ids.join('+');
        const used = [...base.belts.filter(b => b.routeIds.join('+') === k).map(b => b.part), ...(parts.get(k) ?? [])];
        const p = used.length ? Math.max(...used) + 1 : 0;
        parts.set(k, [...(parts.get(k) ?? []), p]);
        return p;
      };
      // A Side Belt runs down as many machines as it can feed (an output: as fill what one row
      // beside it fills; a route that runs as one belt, down all of them); a Head-on Belt serves one.
      const sides = [], heads = [];
      for (const { belt, option } of moved) {
        const per = option.head ? 1 : belt.oneBelt ? rows : Math.max(1, belt.isOutput ? belt.oneSide : belt.perBelt);
        // An Internal Path's parts: exactly as many as the path has belts (never more than rows).
        const cuts = belt.parts ? exactCuts(Array(rows).fill(1), belt.parts) : null;
        for (let r = 0, j = 0; r < rows; j++) {
          const last = cuts ? cuts[j] : Math.min(rows, r + per) - 1;
          const serves = [...Array(last - r + 1).keys()].map(k => r + k);
          r = last + 1;
          const line = { routeIds: belt.routeIds, part: nextPart(belt.routeIds), serves };
          if (option.head) heads.push({ ...line, face: option.head, at: Math.floor((sbHeight(shape, rotation) - 1) / 2) });
          else sides.push({ ...line, face: option.face, slot: option.slot });
        }
      }
      yield { ...base, sides, heads };
    }
  }
}

const sbHeight = (shape, rotation) => (rotation === 4 || rotation === 12 ? shape.building.size.w : shape.building.size.h);

// What shapes a Sub-Block's layout: its belt routes, how many machines one belt of each can
// feed, which routes may split into parallel belts (a Side Input only it takes, an output
// nothing else takes, or an Internal Path between it and one other Sub-Block), and its fluids.
// rest: sb is the machines a Breakout leaves; they keep an Internal Path's parts, as many as the
// whole Sub-Block's where they have the machines, and each broken-out machine joins one.
// share: sb is a Two-Way Copy's machines; its Internal Path out runs on as many belts as they
// fill (pathShare).
export function shapeOf(ctx, sb, index, links, rest = false, share = false) {
  const belts = [...links.inputs, ...(links.output !== null ? [links.output] : []), ...(links.apart ?? [])].map(routeId => {
    const route = ctx.routes[routeId];
    const isOutput = routeId === links.output;
    // (Another of its products' belts, ADR 0066: as an input's, but of what it makes.)
    const apart = !!links.apart?.includes(routeId);
    const items = routeItems(sb, route, isOutput || apart);
    // (A byproduct sorted out of each of its belts leaves it an Internal Path.)
    const internal = isInternal(route);
    const splittable = internal || (isOutput || apart ? route.consumers.length === 0 : route.source === 'side-input' && route.consumers.length === 1);
    // A single-item Side Input that may split can share parallel belts with another: one lane each.
    const perLane = !isOutput && splittable && route.source === 'side-input' && !route.loop && items.length === 1
      ? Math.floor(ctx.env.laneCapacity / (items[0].rate / sb.count) + 1e-9) : 0;
    // Both ends of an Internal Path cut it into the same number of parallel belts, as many as its
    // producer's lanes need (and each end has machines for), so each belt links a part of the
    // producer to a part of the consumer: a whole module into exactly that many parts (its parts
    // never chain into each other), copies as their belts snake through them.
    const whole = sb.count === ctx.plan[index].count;
    if (internal) {
      const belts = pathBelts(ctx, route);
      const own = share && isOutput && !whole ? pathShare(ctx, sb, route) : null;
      return {
        routeIds: [routeId], perBelt: producerPart(sb.count, belts), parts: own?.length ?? (whole || (rest && sb.count >= belts) ? belts : null), splittable, perLane, isOutput, items,
        outLane: isOutput ? outputLane(ctx, sb) : 0, oneSide: isOutput ? oneSide(ctx, sb) : 0, oneBelt: false, dropLane: isOutput ? dropLane(ctx, sb) : 0,
        // What each belt brings its consumers (a Two-Way Output's belts are cut to match).
        wants: own ?? (whole && isOutput ? pathWants(ctx, route, belts) : null),
      };
    }
    const perBelt = isOutput
      ? outputBelt(ctx, sb)
      : Math.min(...items.map(i => route.items.find(x => x.item === i.name).capacity / (i.rate / sb.count)));
    return {
      routeIds: [routeId], perBelt: Math.max(1, Math.floor(perBelt + 1e-9)), parts: null, splittable, perLane, isOutput, items,
      outLane: isOutput ? outputLane(ctx, sb) : 0, oneSide: isOutput ? oneSide(ctx, sb) : 0, oneBelt: !splittable, dropLane: isOutput ? dropLane(ctx, sb) : 0,
    };
  });
  // A machine at most 2 tiles across takes no 90° inserter: the inserter and the belt tile beside
  // it fill its column pair, and its belt cannot pass the lone tile between two machines'
  // inserters (Py stone furnaces: no module of 18 routed, ADR 0116).
  const narrow = Math.max(ctx.catalog.buildings[sb.building].size.w, ctx.catalog.buildings[sb.building].size.h) <= 2;
  const depths = ctx.env.rightAngle && !narrow ? [1, 2, 3, 4] : [2, 3, 4];
  if (belts.length > 2 * depths.length + 4) {
    throw new LayoutError(`${sb.recipe} needs ${belts.length} belts; ${2 * depths.length + 4} fit around a machine`);
  }
  const rowCap = Math.min(sb.count, ...belts.filter(b => b.splittable).map(b => b.perBelt));
  // With merged pairs, rows as long as the busiest unmerged belt or merged lane allows.
  const mergeCap = Math.min(sb.count, ...pairUp(belts).filter(b => b.splittable).map(b => b.perBelt));
  return { sb, links, belts, depths, rowCap, mergeCap, building: ctx.catalog.buildings[sb.building], lane: ctx.env.laneCapacity };
}

// A Two-Way Copy's belts of an Internal Path out: as many as its machines fill at full speed,
// each wanting the most any of the path's belts brings its consumers (a Copy may stand anywhere
// in the path); null where they fill none.
function pathShare(ctx, sb, route) {
  const want = Math.min(2 * ctx.env.laneCapacity, Math.max(...pathWants(ctx, route, pathBelts(ctx, route))));
  const belts = Math.floor(outputRate(sb) * (sb.headroom ?? 1) / want + 1e-9);
  return belts >= 1 ? Array(belts).fill(want) : null;
}

// Two-Way Copies (copyCandidates): where a Sub-Block's machines cannot fill its Internal Path
// out's belts evenly (Two-Way Output: 21 bolts machines for 14 belts), the fewest machines whose
// Copies, a whole number of them and the leftover module, fill at least as many belts as the
// path has (3 bolts machines fill 2 belts at 900 a minute). Its sizes [rows, row length]: rows as
// long as the module's other belts feed, and a column; none where no Copy does (only the whole).
const TWO_WAY_COPY = 16;
function twoWayCopy(ctx, index, shape) {
  const sb = ctx.plan[index];
  const out = shape.belts.find(b => b.isOutput && b.parts && b.wants);
  if (!out || !twoWayLengths(shape, sb).length) return [];
  const links = coreLinks(sb, index, ctx.routes);
  for (let m = 2; m <= Math.min(TWO_WAY_COPY, sb.count / 2); m++) {
    const count = Math.floor(sb.count / m), rest = sb.count - count * m;
    const own = shapeOf(ctx, scaled(sb, m), index, links, false, true);
    const k = own.belts.find(b => b.isOutput).parts ?? 0;
    const left = rest ? pathShare(ctx, scaled(sb, rest), ctx.routes[out.routeIds[0]])?.length ?? 0 : 0;
    if (!k || count * k + left < out.parts) continue;
    // A row no longer than one of the other belts feeds.
    const most = Math.min(m, ...own.belts.filter(b => !b.isOutput && b.splittable).map(b => b.perBelt));
    const n = Math.max(...[...Array(most).keys()].map(j => j + 1).filter(j => m % j === 0));
    return n > 1 ? [[m / n, n], [m, 1]] : [[m, 1]];
  }
  return [];
}

// The most machines a producer's part may have so its `count` machines make at least `belts`
// parts.
function producerPart(count, belts) {
  let per = Math.max(1, Math.ceil(count / belts));
  while (per > 1 && Math.ceil(count / per) < belts) per--;
  return per;
}

// Machines whose output fits one lane (at least one).
function outputLane(ctx, sb) {
  const perMachine = sb.outputs.filter(o => o.type === 'item').reduce((sum, o) => sum + o.rate, 0) / sb.count;
  return Math.max(1, Math.floor(ctx.env.laneCapacity / perMachine + 1e-9));
}

// Machines whose Output Drops one lane takes, whatever comes down it first: as many as it
// carries for (none where one machine alone makes more than a lane).
function dropLane(ctx, sb) {
  const perMachine = sb.outputs.filter(o => o.type === 'item').reduce((sum, o) => sum + o.rate, 0) / sb.count;
  return Math.floor(ctx.env.laneCapacity / perMachine + 1e-9);
}

// Machines one output belt takes: as many as fit a lane on either side of it (a straight
// inserter drops a machine's whole output on one lane), or, where every drop picks its lane
// (Drop Offset), as fill both lanes from either side.
function outputBelt(ctx, sb) {
  if (!ctx.env.rightAngle) return 2 * outputLane(ctx, sb);
  const perMachine = sb.outputs.filter(o => o.type === 'item').reduce((sum, o) => sum + o.rate, 0) / sb.count;
  return Math.max(2 * outputLane(ctx, sb), Math.floor(2 * ctx.env.laneCapacity / perMachine + 1e-9));
}

// Machines one output belt beside a single row (a Side Belt) takes: a lane's worth, or a belt's
// where every drop picks its lane.
const oneSide = (ctx, sb) => (ctx.env.rightAngle ? outputBelt(ctx, sb) : outputLane(ctx, sb));

// Parallel belts an Internal Path runs on: its rate over a belt, at least as many as its
// producer's machines need (as many as one belt takes, outputBelt), and as many as
// its consumer's machines need when one belt feeds only as many as it carries for — but no more
// than either end has machines.
function pathBelts(ctx, route) {
  const producer = ctx.plan[route.source], consumer = ctx.plan[route.consumers[0]];
  const rate = route.items.reduce((sum, i) => sum + i.rate, 0);
  // Each belt feeds a run of whole consumer machines: no more of them than one belt carries for.
  const belt = 2 * route.items[0].capacity;
  // A belt balancer has no machines to feed: as many belts as its producers' machines need, each
  // putting as much on a belt as both its lanes carry (ADR 0092).
  if (consumer.balancer) {
    const perMachine = producer.outputs.filter(o => o.type === 'item').reduce((sum, o) => sum + o.rate, 0) / producer.count;
    const together = Math.max(1, Math.floor(belt / perMachine + 1e-9));
    return Math.min(producer.count, Math.max(1, Math.ceil(rate / belt - 1e-9), Math.ceil(producer.count / together - 1e-9)));
  }
  const each = route.items.reduce((sum, i) => sum + takenOff(route, consumer, i.item), 0) / consumer.count;
  const fed = Math.max(1, Math.floor(belt / each + 1e-9));
  // (A belt balancer takes as many belts as its producers bring: no machines of its own to feed.)
  const need = Math.max(1, Math.ceil(rate / belt - 1e-9), Math.ceil(producer.count / outputBelt(ctx, producer) - 1e-9), consumer.balancer ? 1 : Math.ceil(consumer.count / fed - 1e-9));
  // A consumer built only from copies takes its belts by whole copies, not machines: belts that
  // nearly fill leave no room for a run a copy longer than its share; one belt more does.
  const spare = consumer.count > ONLY_COPIES && rate > 0.85 * need * belt ? 1 : 0;
  const most = consumer.balancer ? producer.count : Math.min(producer.count, consumer.count);
  // Belts sorting a byproduct out run on alone (no splitter evens them out): as many as make the
  // fewest producers a belt has make what the most consumers it has take (12 ball mills to 8
  // agitators: 4 belts of 3 to 2, not 3 of 4 to 3).
  if (route.sorted) {
    const made = producer.outputs.find(o => o.name === producer.item).rate / producer.count;
    const taken = consumer.inputs.find(x => x.name === producer.item).rate / consumer.count;
    for (let k = need; k <= most; k++) if (Math.floor(producer.count / k) * made >= Math.ceil(consumer.count / k) * taken - 1e-6) return k;
  }
  return Math.min(need + spare, most);
}

// Rows cut into exactly `parts` runs of neighbours, about equal by machines: the last row of
// each, or null when there are fewer rows.
export function exactCuts(counts, parts) {
  if (counts.length < parts) return null;
  const total = counts.reduce((sum, c) => sum + c, 0);
  const out = [];
  let taken = 0;
  for (let j = 0, r = 0; j < parts; j++) {
    taken += counts[r++];
    while (r < counts.length - (parts - 1 - j) && taken + counts[r] / 2 <= total * (j + 1) / parts) taken += counts[r++];
    out.push(r - 1);
  }
  return out;
}

// Belt Merge per part: single-item inputs that may split pair up, those whose lanes feed the
// most machines together; a pair feeds as many machines as the weaker lane allows, as long as
// a row still gets at least one machine's worth.
function pairUp(belts) {
  const single = belts.filter(b => b.perLane >= 1).sort((a, b) => b.perLane - a.perLane);
  const out = belts.filter(b => !single.includes(b));
  for (let i = 0; i + 1 < single.length; i += 2) {
    out.push({
      routeIds: [...single[i].routeIds, ...single[i + 1].routeIds], perBelt: Math.min(single[i].perLane, single[i + 1].perLane), splittable: true, perLane: 0,
      isOutput: false, items: [...single[i].items, ...single[i + 1].items],
    });
  }
  if (single.length % 2) out.push(single.at(-1));
  return out;
}

// A stack of machine rows. Each route shares bands between pairs of rows — pairs start at row 0
// or row 1, alternating between routes so both bands around a row carry shared belts — and gets
// as few belts as its capacity allows: one belt visiting several shared bands in turn or, for a
// route that may split, one belt per group of rows it can feed. Belt rows go nearest the
// machines first (plain) or at random, a single row's belt into the emptier of its two bands.
// With `pipes`, each fluid first gets a pipe row beside its connections in every band they face.
// With `outputFirst`, the output takes the bands rows share first, so rows either side fill both
// its lanes. With `dual`, every row drops its output on both bands beside it (Two-Way Output): a
// belt row per half row, or ('shared') one per band where a belt takes both rows' halves; with
// `deep`, the half rows' belts lie two tiles out (straight inserters), clear of the inserter row.
// With `drop`, every row's output belt runs past its machines' drop tiles (Output Drop).
// With `between` (Fluids Between), pairs of rows face each other across a band of their fluids'
// pipe rows, every second row the first's mirror image so their connections meet column for
// column: 'outside', one pipe row per fluid side by side, the pair's belts outside it (shared with
// the next pair's row); 'inside', the pipe rows nearest the machines either side and the pair's
// shared belts between them.
// (A plain variant draws no random numbers: the same shape and options make the same variant.
// Each made once in the process, by its shape and options, and taken again: Maximize designs a
// Sub-Block of the same Count again and again, and a design asks for the same variant several
// times. Kept by building, the last PLAIN_SHAPES shapes. Variants are read, never changed.)
export function stackVariant(shape, opts, rng) {
  if (!opts.plain) return makeStack(shape, opts, rng);
  const made = plainMade(shape);
  const k = JSON.stringify(opts);
  let variant = made.get(k);
  if (variant === undefined) made.set(k, variant = makeStack(shape, opts, rng));
  return variant;
}

const PLAIN_SHAPES = 60;
const plainShapes = new WeakMap();
const plainOf = new WeakMap();
// The plain variants made for a shape alike this one (by everything stackVariant reads of it).
function plainMade(shape) {
  let made = plainOf.get(shape);
  if (made) return made;
  if (!plainShapes.has(shape.building)) plainShapes.set(shape.building, new Map());
  const kept = plainShapes.get(shape.building);
  const k = JSON.stringify([shape.sb, shape.links, shape.belts, shape.depths, shape.lane]);
  made = kept.get(k);
  if (made) kept.delete(k);
  else made = new Map();
  kept.set(k, made);
  if (kept.size > PLAIN_SHAPES) kept.delete(kept.keys().next().value);
  plainOf.set(shape, made);
  return made;
}

function makeStack(shape, { rotation, mirror = false, rowLength, flip = false, plain = false, pipes = false, merge = false, middle: height = null, shift = null, outputFirst = false, dual = /** @type {boolean | 'shared'} */ (false), deep = false, gap: wide = null, drop = false, between = /** @type {false | 'outside' | 'inside'} */ (false) }, rng) {
  const { sb, depths } = shape;
  const belts = merge ? pairUp(shape.belts) : shape.belts;
  const rows = Math.ceil(sb.count / rowLength);
  // How row r stands: every second one turned half round (flip), and mirrored back (between).
  const standing = r => ({ building: oriented(shape.building, mirror !== (!!between && r % 2 === 1)), rotation: flip && r % 2 ? (rotation + 8) % 16 : rotation });
  if (between) {
    // (One row only inside: its pipe rows either side of its belts, below it.)
    if ((rows < 2 && between !== 'inside') || !flip || !pipes) return null;
    const { building, rotation: r0 } = standing(0);
    if (![...fluidSides(sb, building, shape.links.fluids, r0).values()].every(side => side === 'bottom')) return null;
  }
  let counts = [...Array(rows).keys()].map(r => Math.min(rowLength, sb.count - r * rowLength));
  // Two-Way Output: the short row stands where every belt still gets its share — at the end of
  // the stack, else as near it as works (an end band has only one row to feed it).
  const twoWayPath = dual ? belts.find(b => b.isOutput && b.splittable && b.parts) : null;
  if (twoWayPath?.wants && rows > 2 && counts.at(-1) < rowLength) {
    const made = twoWayPath.items.reduce((sum, i) => sum + i.rate, 0) / sb.count;
    const moved = k => [...counts.slice(0, k), counts.at(-1), ...counts.slice(k, -1)];
    const at = [...Array(rows).keys()].reverse().find(k => flowCuts(moved(k), twoWayPath.wants, made * (sb.headroom ?? 1), shape.lane));
    // (none works: the stack as it is, its belts cut evenly by machines)
    if (at !== undefined) counts = moved(at);
  }
  // A middle band of 4 rows (5 without 90° inserters) has the most rows both machine rows reach.
  const middle = rows === 1 ? 0 : height ?? (plain ? (depths[0] === 1 ? 4 : 5) : 2 + Math.floor(rng() * 5));
  const ok = d => depths.includes(d);
  // Between, in more than two rows, the bands between pairs hold only their shared belts: a row
  // for each that both rows reach (outside), or none, the rows standing against each other
  // (inside: the belts lie in the pipe bands).
  const middles = between && rows > 2
    ? [...Array(rows + 1).keys()].map(band => (band === 0 || band === rows ? null : band % 2 ? middle : between === 'inside' ? 0 : belts.length + (ok(1) ? 0 : 1)))
    : null;
  const bandHeight = band => (band === 0 || band === rows ? 4 : middles?.[band] ?? middle);
  const used = new Map();
  // Belts each machine row already reaches through each of its faces (row * 1024 + band): a face's
  // inserters share one row of tiles, so a row's belts spread over both its faces.
  const faces = new Map();
  // Band rows taken (band * 1024 + row).
  const taken = new Set();
  // Where a belt serving `serves` may run: [band, row] options, nearest first.
  const options = serves => {
    const out = [];
    if (serves.length === 2) {
      const band = serves[1];
      for (let j = 1; j <= bandHeight(band); j++) if (ok(j) && ok(bandHeight(band) + 1 - j)) out.push([band, j]);
      return out;
    }
    const [r] = serves;
    const top = r === 0 ? depths.map(d => [0, d]) : [...Array(bandHeight(r)).keys()].map(j => [r, j + 1]).filter(([, j]) => ok(bandHeight(r) + 1 - j));
    const bottom = r === rows - 1 ? depths.map(d => [rows, d]) : [...Array(bandHeight(r + 1)).keys()].map(j => [r + 1, j + 1]).filter(([, j]) => ok(j));
    const depth = ([band, j]) => (band === r && band !== 0 ? bandHeight(band) + 1 - j : j);
    const load = ([band]) => (used.get(band) ?? 0) / bandHeight(band);
    const face = ([band]) => faces.get(r * 1024 + band) ?? 0;
    // A belt only one row needs takes the face of its row with fewer belts, then a band row only
    // one row reaches, leaving the rows both reach to shared belts.
    // (Each option's measures taken once, not at every comparison: the same order.)
    const all = [...top, ...bottom];
    const f = all.map(face), s = all.map(shareable), l = all.map(load), d = all.map(depth);
    return all.map((o, i) => i).sort((a, b) => f[a] - f[b] || s[a] - s[b] || l[a] - l[b] || d[a] - d[b]).map(i => all[i]);
  };
  const shareable = ([band, j]) => (band > 0 && band < rows && ok(j) && ok(bandHeight(band) + 1 - j) ? 1 : 0);
  // Rows grouped for one belt: pairs sharing a band, the odd row alone — beside drop belts, only
  // where the band has a row both reach left.
  const pairable = band => !drop || [...Array(bandHeight(band)).keys()].some(k => ok(k + 1) && ok(bandHeight(band) - k) && !taken.has(band * 1024 + k + 1));
  const groupsOf = (from, to, offset) => {
    const groups = [];
    for (let r = from; r <= to;) {
      const pair = r + 1 <= to && (r - offset) % 2 === 0 && pairable(r + 1);
      groups.push(pair ? [r, r + 1] : [r]);
      r += pair ? 2 : 1;
    }
    return groups;
  };
  const wanted = [];
  const lead = outputFirst ? [...belts.filter(b => b.isOutput), ...belts.filter(b => !b.isOutput)] : belts;
  // An Internal Path's belt in a whole module splits into exactly as many parts as the path has
  // belts.
  const twoWay = b => dual && b.isOutput && b.splittable;
  if (belts.some(b => b.parts && (twoWay(b) ? 2 : 1) * rows < b.parts)) return null;
  // Output Drop: each row's output belt runs past its drop tiles on the face they lie against —
  // a belt row of its own, or one two rows drop onto from either side (a middle band one row
  // high). One part per belt row where the route may split (an Internal Path's parts: runs of
  // them), else one part.
  const dropped = [];
  if (drop) {
    const out = belts.find(b => b.isOutput);
    if (!out) return null;
    const at = new Map();
    for (let r = 0; r < rows; r++) {
      const d = dropOf(standing(r).building, standing(r).rotation);
      if (d?.side !== 'top' && d?.side !== 'bottom') return null;
      const band = d.side === 'top' ? r : r + 1;
      const row = d.side === 'top' && r > 0 ? bandHeight(band) + 1 - d.depth : d.depth;
      if (row < 1 || row > bandHeight(band)) return null;
      at.set(`${band},${row}`, [...(at.get(`${band},${row}`) ?? []), r]);
    }
    const lines = [...at].map(([k, serves]) => ({ band: Number(k.split(',')[0]), row: Number(k.split(',')[1]), serves }));
    const cuts = out.parts ? exactCuts(lines.map(l => l.serves.reduce((sum, r) => sum + counts[r], 0)), out.parts) : null;
    if (out.parts && !cuts) return null;
    let part = 0;
    lines.forEach((l, k) => {
      taken.add(l.band * 1024 + l.row);
      used.set(l.band, (used.get(l.band) ?? 0) + 1);
      for (const r of l.serves) faces.set(r * 1024 + l.band, (faces.get(r * 1024 + l.band) ?? 0) + 1);
      dropped.push({ routeIds: out.routeIds, part, serves: l.serves, band: l.band, row: l.row });
      if (cuts ? cuts.includes(k) : out.splittable) part++;
    });
  }
  (plain ? lead : shuffle(belts, rng)).forEach((b, n) => {
    if (drop && b.isOutput) return;
    if (twoWay(b)) {
      const full = b.items.reduce((sum, i) => sum + i.rate, 0) / sb.count * (sb.headroom ?? 1);
      wanted.push(...twoWayParts(b, counts, { full, lane: shape.lane, shared: dual === 'shared', depth: deep ? 2 : undefined }));
      return;
    }
    const machinesPerPart = b.splittable ? b.perBelt : Infinity;
    // (Between, outside: rows pair across the belt bands, not the pipe bands.)
    const offset = rows < 2 ? 0 : between === 'outside' ? 1 : between === 'inside' ? 0 : plain ? n % 2 : Math.floor(rng() * 2);
    const cuts = b.parts ? exactCuts(counts, b.parts) : null;
    let part = 0;
    for (let first = 0; first < rows;) {
      // As many whole rows as one belt can feed.
      let last = first, machines = counts[first];
      if (cuts) last = cuts[part];
      else while (last + 1 < rows && machines + counts[last + 1] <= machinesPerPart) machines += counts[++last];
      // A part of a belt split into several pairs its own rows, so its belt gets both lanes.
      const split = first > 0 || last < rows - 1;
      // Between, the bands a belt runs in lie apart, pipe bands or pairs of rows between them: a
      // belt that may split takes a part per band rather than running round the rows from one to
      // the next.
      const apart = !!between && b.splittable && !cuts;
      for (const serves of groupsOf(first, last, split && last > first && !apart ? first : offset)) {
        wanted.push({ routeIds: b.routeIds, part, serves });
        if (apart) part++;
      }
      if (!apart) part++;
      first = last + 1;
    }
  });
  // Pipe rows first, beside the connections: fluids have nowhere else to go.
  const pipeRows = [];
  if (pipes) {
    for (let r = 0; r < rows; r++) {
      const sides = fluidSides(sb, standing(r).building, shape.links.fluids, standing(r).rotation);
      for (const [routeId, side] of sides) {
        if (side !== 'top' && side !== 'bottom') continue;
        const band = side === 'top' ? r : r + 1;
        if (pipeRows.some(p => p.routeId === routeId && p.band === band)) continue;
        // Outside the stack a pipe row goes beyond the rows inserters reach; between rows, nearest
        // the connections on a band row no shared belt could use.
        const alone = !!between && rows === 1;
        const outer = (band === 0 || band === rows) && !alone;
        const h = alone ? height ?? shape.links.fluids.length + 1 : bandHeight(band);
        // (Between, inside: from either end of the band in turn, nearest the machines.)
        const ends = [...Array(h).keys()].map(j => (j % 2 ? h - (j - 1) / 2 : 1 + j / 2));
        const fromPorts = outer ? [5, 7, 6, 8] : between === 'inside' ? ends : side === 'bottom' ? [...Array(h).keys()].map(j => j + 1) : [...Array(h).keys()].map(j => h - j);
        // Pipes of two fluids side by side would join, so pipe rows keep a row between them (but
        // between rows, where each dives under the other's connections).
        const row = fromPorts.filter(j => !taken.has(band * 1024 + j) && (between || !pipeRows.some(p => p.band === band && Math.abs(p.row - j) === 1)))
          .sort((a, b) => (between === 'inside' ? 0 : shareable([band, a]) - shareable([band, b])))[0];
        if (row === undefined) continue;
        taken.add(band * 1024 + row);
        used.set(band, (used.get(band) ?? 0) + 1);
        pipeRows.push({ routeId, band, row });
      }
    }
  }
  // Between, one row's belts lie between its pipe rows.
  if (between && rows === 1) for (const w of wanted) w.band = rows;
  // Shared belts first: they have the fewest rows to choose from.
  const placed = [];
  const order = (plain ? wanted : shuffle(wanted, rng)).sort((a, b) => b.serves.length - a.serves.length);
  for (const w of order) {
    const free = options(w.serves).filter(([band, j]) => !taken.has(band * 1024 + j) && (w.band === undefined || band === w.band));
    if (!free.length) return null;
    // Half rows of a deep Two-Way Output take straight inserters (depth 2) where they can: their
    // belt row runs clear of the inserter row, straight past its drops.
    const depthOf = ([band, j]) => (band === w.serves[0] && band !== 0 ? bandHeight(band) + 1 - j : j);
    if (w.depth) free.sort((a, b) => Math.abs(depthOf(a) - w.depth) - Math.abs(depthOf(b) - w.depth));
    const [band, row] = plain || rng() < 0.7 ? free[0] : choose(free, rng);
    taken.add(band * 1024 + row);
    used.set(band, (used.get(band) ?? 0) + 1);
    for (const r of w.serves) faces.set(r * 1024 + band, (faces.get(r * 1024 + band) ?? 0) + 1);
    // (Written out, not spread: a design draws thousands of variants. Its keys as `wanted` has
    // them, less band and depth.)
    placed.push('load' in w ? { routeIds: w.routeIds, part: w.part, serves: w.serves, load: w.load, band, row } : { routeIds: w.routeIds, part: w.part, serves: w.serves, band, row });
  }
  // Every second row may sit to the side, within the gap after each machine.
  const sideways = shift ?? (rows > 1 && !plain && rng() < 0.3 ? choose([-4, -3, -2, -1, 1, 2, 3, 4], rng) : 0);
  const gap = Math.max(Math.abs(sideways), wide ?? (plain || rng() < 0.6 ? 0 : 1 + Math.floor(rng() * 2)));
  return {
    rotation, ...(mirror ? { mirror } : {}), ...(between ? { reflect: true, interleave: true } : {}), rowLength, ...(twoWayPath ? { counts } : {}), flip, middle, ...(middles ? { middles } : {}), belts: [...dropped, ...placed], pipes: pipeRows, shift: sideways, gap,
    columns: plain ? 'center' : choose(['center', 'left', 'right'], rng),
    poleSlot: plain || rng() < 0.5 ? null : { band: Math.floor(rng() * (rows + 1)), row: 1 + Math.floor(rng() * 2) },
  };
}

// Two-Way Output: every machine row drops its output onto belts in both bands beside it, half
// each, so a part may take half a row (9 machines fill 6 belts in rows of 3). Each half row gets
// a belt row of its own, nearest its machines (fast inserters); a part holding the halves either
// side of a band visits both its rows. Parts are runs of half rows: exactly the path's belts, or
// as many half rows as one belt takes.
function twoWayParts(b, counts, { full, lane, shared = false, depth = undefined }) {
  const halves = counts.flatMap((c, r) => [{ r, band: r, machines: c / 2 }, { r, band: r + 1, machines: c / 2 }]);
  let cuts = null, loads = null;
  if (b.parts) {
    const flow = b.wants ? flowCuts(counts, b.wants, full, lane) : null;
    cuts = flow?.cuts ?? exactCuts(halves.map(h => h.machines), b.parts);
    loads = flow?.loads ?? null;
  } else {
    cuts = [];
    for (let k = 0, load = 0; k < halves.length; k++) {
      if (k > 0 && load + halves[k].machines > b.perBelt + 1e-9) { cuts.push(k - 1); load = 0; }
      load += halves[k].machines;
    }
    cuts.push(halves.length - 1);
  }
  const out = [];
  let first = 0;
  cuts.forEach((last, part) => {
    const mine = halves.map((h, k) => ({ ...h, load: loads?.[k] })).slice(first, last + 1);
    first = last + 1;
    // Each belt row carries what its rows put on it (load: items/min per row), so they get the
    // inserters for it; a deep one asks for straight inserters (depth).
    const entry = list => ({
      routeIds: b.routeIds, part, serves: list.map(h => h.r), band: list[0].band,
      ...(loads ? { load: Object.fromEntries(list.map(h => [h.r, h.load])) } : {}), ...(depth ? { depth } : {}),
    });
    for (const band of [...new Set(mine.map(h => h.band))]) {
      const list = mine.filter(h => h.band === band);
      // Shared: the halves of one band on one belt row both rows reach; else a belt row each.
      if (shared) out.push(entry(list));
      else for (const h of list) out.push(entry([h]));
    }
  });
  return out;
}

// Half rows cut into belts so each belt gets what it brings its consumers (targets; Path Flow on
// a chain): a row whose halves lie on two belts feeds the first what it lacks and the next what
// is left, each machine at its full rate. Exact by dynamic programming over the cuts, keeping the
// most left over at each. Returns the last half of each belt and what each half carries, or null
// when no cut gives every belt its share.
function flowCuts(counts, targets, full, lane) {
  const n = 2 * counts.length, parts = targets.length;
  const cap = r => counts[r] * full;
  // A belt of halves i..j - 1: what it can have, the row it shares with the next belt (or -1),
  // and the rows it has whole. A belt starting at a row's bottom half has what that row left.
  const span = (i, j, carry) => {
    const inside = [];
    for (let r = Math.ceil(i / 2); 2 * r + 1 < j; r++) inside.push(r);
    const bridge = j % 2 && j - 1 >= i ? (j - 1) / 2 : -1;
    const avail = (i % 2 ? carry : 0) + inside.reduce((sum, r) => sum + cap(r), 0) + (bridge >= 0 ? cap(bridge) : 0);
    return { avail, bridge, inside };
  };
  const best = Array.from({ length: parts + 1 }, () => new Float64Array(n + 1).fill(-1));
  const from = Array.from({ length: parts + 1 }, () => new Int32Array(n + 1).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k <= parts; k++) {
    for (let j = 1; j <= n; j++) {
      for (let i = k - 1; i < j; i++) {
        if (best[k - 1][i] < 0) continue;
        const { avail, bridge } = span(i, j, best[k - 1][i]);
        const target = Math.min(2 * lane, targets[k - 1]);
        if (avail < target - 1e-6) continue;
        const left = bridge >= 0 ? Math.min(avail - target, cap(bridge)) : 0;
        // A row shared with the next belt passes it something; one that would not, stays whole
        // with this belt (its output split between its two belt rows).
        if (bridge >= 0 && left < 1e-6) continue;
        if (left > best[k][j]) {
          best[k][j] = left;
          from[k][j] = i;
        }
      }
    }
  }
  if (best[parts][n] < 0) return null;
  const starts = [];
  for (let j = n, k = parts; k > 0; k--) {
    starts.unshift([from[k][j], j]);
    j = from[k][j];
  }
  // What each half carries: a belt takes what the shared row left first, then its own rows (half
  // on each of a row's belt rows), then the row it shares with the next belt.
  const loads = new Array(n).fill(0);
  let carry = 0;
  for (const [k, [i, j]] of starts.entries()) {
    const { bridge, inside } = span(i, j, carry);
    let need = Math.min(2 * lane, targets[k]);
    const take = (half, most) => {
      const use = Math.min(need, most);
      loads[half] += use;
      need -= use;
      return use;
    };
    if (i % 2) take(i, carry);
    for (const r of inside) {
      const use = Math.min(need, cap(r));
      loads[2 * r] += use / 2;
      loads[2 * r + 1] += use / 2;
      need -= use;
    }
    carry = bridge >= 0 ? cap(bridge) - take(2 * bridge, cap(bridge)) : 0;
  }
  return { cuts: starts.map(([, j]) => j - 1), loads };
}

// Columns beside a core that routing needs: belts visiting several rows turn between them beside
// it, alternately east and west, one lane for each turn that overlaps another; a fluid with pipe
// rows in several bands has a riser there, which belts cross underground; and a column at the edge.
export function sideRoom(core) {
  const parts = new Map();
  for (const row of core.rows.filter(r => r.axis !== 'v')) {
    const k = `${row.routeIds.join('+')}|${row.part}`;
    parts.set(k, [...(parts.get(k) ?? []), row.y]);
  }
  const turns = [[], []];
  for (const ys of parts.values()) {
    for (let i = 1; i < ys.length; i++) turns[i % 2].push([Math.min(ys[i - 1], ys[i]), Math.max(ys[i - 1], ys[i])]);
  }
  const lanes = turns.map(list => Math.max(0, ...list.map(([y]) => list.filter(([lo, hi]) => lo <= y && y < hi).length)));
  const fluids = [...new Set(core.pipeRows.map(p => p.routeId))].filter(id => core.pipeRows.filter(p => p.routeId === id).length > 1);
  const risers = [Math.floor(fluids.length / 2), Math.ceil(fluids.length / 2)];
  return { e: 1 + lanes[1] + 2 * risers[0], w: 1 + lanes[0] + 2 * risers[1] };
}

export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const choose = (list, rng) => list[Math.floor(rng() * list.length)];

export function shuffle(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
