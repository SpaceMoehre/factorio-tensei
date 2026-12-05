import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { decodeBlueprint, readCityBlock, siteOf } from '../js/city.js';
import { search } from '../js/search.js';
import { maximize, planner, attempt } from '../js/maximize.js';
import { runTry, tryPool, drive } from '../js/parallel.js';
import { gapsOf, bands } from '../js/bands.js';
import { expandChain, recipeOptions } from '../js/chain.js';
import { encodeBlueprint } from '../js/blueprint.js';
import { simulate, throughput } from '../js/sim.js';
import { context, designStep, designOf, random } from '../js/design.js';
import { prepare, compose, RoutingError } from '../js/layout/compose.js';
import { placeBlocks } from '../js/layout/place.js';
import { finishBlock } from '../js/layout/compact.js';
import { riding } from '../js/layout/score.js';
import { setupOf } from '../js/setup.js';
import { catalog as vanilla, logistics, pyCatalog } from './fixtures/catalog.js';
import { assertValid } from './support/invariants.js';
import { slowest } from './support/slowest.js';

const catalog = { ...vanilla, poles: { ...vanilla.poles, substation: { name: 'substation', size: { w: 2, h: 2 }, supplyRadius: 9, wireReach: 18 } } };
const asm2 = (item, rate) => ({ goal: { item, rate }, selection: { recipe: item, building: 'assembling-machine-2' } });
const encode = json => '0' + deflateSync(Buffer.from(JSON.stringify(json))).toString('base64');
const decode = s => JSON.parse(inflateSync(Buffer.from(s.slice(1), 'base64')).toString());
const VERSION = 562949953421312;

// A 60 × 40 city block on a snap grid: a roboport in the middle, a radar in a corner, a
// substation in two others (joined by a wire) and a lamp turned east.
const cityBlueprint = {
  item: 'blueprint', label: 'City block', version: VERSION,
  'snap-to-grid': { x: 60, y: 40 }, 'absolute-snapping': true,
  entities: [
    { entity_number: 1, name: 'roboport', position: { x: 30, y: 20 } },
    { entity_number: 2, name: 'radar', position: { x: 1.5, y: 38.5 } },
    { entity_number: 3, name: 'substation', position: { x: 1, y: 1 } },
    { entity_number: 4, name: 'substation', position: { x: 59, y: 39 } },
    { entity_number: 5, name: 'small-lamp', position: { x: 20.5, y: 0.5 }, direction: 4 },
  ],
  wires: [[3, 5, 4, 5]],
  tiles: [{ name: 'refined-concrete', position: { x: 0, y: 0 } }],
};

// Every belt, pipe, machine and pole of the block lies inside the Buffer, none on a Fixture.
const assertInside = block => {
  const { inner, fixtures } = block.site;
  const taken = new Set(fixtures.flatMap(f => [...Array(f.w * f.h).keys()].map(i => `${f.x + (i % f.w)},${f.y + Math.floor(i / f.w)}`)));
  for (const e of block.entities) {
    assert.ok(e.x >= inner.x && e.y >= inner.y && e.x + e.w <= inner.x + inner.w && e.y + e.h <= inner.y + inner.h, `${e.name} at ${e.x},${e.y} outside`);
    for (let dx = 0; dx < e.w; dx++) for (let dy = 0; dy < e.h; dy++) assert.ok(!taken.has(`${e.x + dx},${e.y + dy}`), `${e.name} on a fixture`);
  }
};

const inBlock = (entries, site, candidates = 12, options = {}) => {
  let best = null;
  const run = search(entries, catalog, logistics, { seed: 1, maxCandidates: candidates, site, ...options });
  for (let step = run.next(); !step.done; step = run.next()) best = step.value.block;
  return best;
};

test('a city block blueprint string is read as its snap grid and the tiles its entities cover', async () => {
  const blueprint = await decodeBlueprint(encode({ blueprint: cityBlueprint }));
  const city = readCityBlock(blueprint, catalog);
  assert.deepEqual(city.area, { x: 0, y: 0, w: 60, h: 40 });
  assert.deepEqual(city.fixtures.map(f => [f.name, f.x, f.y, f.w, f.h]), [
    ['roboport', 28, 18, 4, 4], ['radar', 0, 37, 3, 3], ['substation', 0, 0, 2, 2], ['substation', 58, 38, 2, 2], ['small-lamp', 20, 0, 1, 1],
  ]);
  assert.deepEqual(city.unknown, []);
  // Inside a Buffer of 2.
  assert.deepEqual(siteOf(city, 2).inner, { x: 2, y: 2, w: 56, h: 36 });
});

// Poles shared with the neighbouring city blocks stand on the grid's border, half outside it.
test("a city block's snap grid holds it though poles shared with its neighbours straddle its border; a grid far smaller only aligns it", async () => {
  const shared = { entity_number: 6, name: 'substation', position: { x: 60, y: 20 } }, top = { entity_number: 7, name: 'substation', position: { x: 30, y: 0 } };
  const straddling = { ...cityBlueprint, entities: [...cityBlueprint.entities, shared, top] };
  assert.deepEqual(readCityBlock(await decodeBlueprint(encode({ blueprint: straddling })), catalog).area, { x: 0, y: 0, w: 60, h: 40 });
  // A 2 × 2 grid (rails): the extent of what it holds.
  const railGrid = { ...straddling, 'snap-to-grid': { x: 2, y: 2 } };
  assert.deepEqual(readCityBlock(await decodeBlueprint(encode({ blueprint: railGrid })), catalog).area, { x: 0, y: -1, w: 61, h: 41 });
});

test('a blueprint book gives the blueprint it shows; entities turned east swap their sides; unknown ones count as one tile', async () => {
  const machine = { entity_number: 1, name: 'decider-combinator', position: { x: 5, y: 3.5 }, direction: 4 };
  const odd = { entity_number: 2, name: 'mystery-box', position: { x: 0.5, y: 0.5 } };
  const book = { blueprint_book: { active_index: 1, blueprints: [
    { index: 0, blueprint: { ...cityBlueprint, label: 'other' } },
    { index: 1, blueprint: { item: 'blueprint', version: VERSION, entities: [machine, odd] } },
  ] } };
  const city = readCityBlock(await decodeBlueprint(encode(book)), catalog);
  assert.deepEqual(city.fixtures.map(f => [f.name, f.x, f.y, f.w, f.h]), [['decider-combinator', 4, 3, 2, 1], ['mystery-box', 0, 0, 1, 1]]);
  assert.deepEqual(city.unknown, ['mystery-box']);
  // Without a snap grid: the extent of what it holds.
  assert.deepEqual(city.area, { x: 0, y: 0, w: 6, h: 4 });
  await assert.rejects(decodeBlueprint('0garbage'), /not a blueprint string/);
  assert.throws(() => readCityBlock({ ...cityBlueprint, version: 281479278886912 }), /Factorio 1\.x/);
});

test('a block built in a city block stands inside its buffer, off its entities, its poles joining the city block\'s', async () => {
  const blueprint = await decodeBlueprint(encode({ blueprint: cityBlueprint }));
  const site = siteOf(readCityBlock(blueprint, catalog), 2);
  const block = inBlock([asm2('electronic-circuit', 300), asm2('copper-cable', 900)], site);
  assert.ok(block, 'a layout');
  assertValid(block, catalog, logistics);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
  // The train's belts enter on the buffer's west edge and leave on its east edge.
  for (const route of block.routes.filter(r => r.kind === 'belt')) {
    if (route.source === 'side-input') assert.equal(route.pieces[0].x, site.inner.x);
    if (route.sink === 'side-output') assert.equal(route.pieces.at(-1).x, site.inner.x + site.inner.w - 1);
  }
  // One network with the city block's substations: some wire reaches one of them.
  const fixtures = block.entities.length;
  assert.ok(block.wires.some(([a, b]) => a >= fixtures || b >= fixtures), 'a wire to a substation');

  // The blueprint is the city block's with the block added: its entities, wires and grid as they
  // were, numbered first.
  const { string } = await encodeBlueprint(block, catalog, blueprint);
  const out = decode(string).blueprint;
  assert.deepEqual(out['snap-to-grid'], { x: 60, y: 40 });
  assert.deepEqual(out.tiles, cityBlueprint.tiles);
  assert.deepEqual(out.entities.slice(0, 5), cityBlueprint.entities);
  assert.equal(out.entities.length, 5 + block.entities.length + out.entities.filter(e => e.name === 'display-panel').length);
  assert.deepEqual(out.wires[0], [3, 5, 4, 5]);
  const poles = new Set(out.entities.filter(e => e.name === 'medium-electric-pole').map(e => e.entity_number));
  assert.ok(out.wires.some(([a, , b]) => (a === 3 || a === 4 || b === 3 || b === 4) && (poles.has(a) || poles.has(b))), 'a wire from a pole to a substation');
});

test('poles of a long reach bridge to a far-off pole of the city block', () => {
  // One substation in the far corner; the block's own poles are substations too.
  const far = { name: 'substation', kind: 'fixture', number: 1, x: 96, y: 56, w: 2, h: 2 };
  const site = siteOf({ area: { x: 0, y: 0, w: 100, h: 60 }, fixtures: [far] }, 1);
  let block = null;
  const run = search([asm2('iron-gear-wheel', 120)], catalog, { ...logistics, pole: 'substation' }, { seed: 1, maxCandidates: 4, site });
  for (let step = run.next(); !step.done; step = run.next()) block = step.value.block;
  assertValid(block, catalog, { ...logistics, pole: 'substation' });
  assertInside(block);
  const fixtures = block.entities.length;
  assert.ok(block.wires.some(([a, b]) => a >= fixtures || b >= fixtures), 'a wire to the far substation');
});

test('poles of the city block power what they cover: a block under substations needs none of its own', () => {
  const substations = [];
  for (let x = 4; x < 60; x += 16) for (let y = 4; y < 40; y += 16) substations.push({ name: 'substation', kind: 'fixture', number: substations.length + 1, x, y, w: 2, h: 2 });
  const site = siteOf({ area: { x: 0, y: 0, w: 60, h: 40 }, fixtures: substations }, 1);
  const block = inBlock([asm2('iron-gear-wheel', 120)], site);
  assertValid(block, catalog, logistics);
  assertInside(block);
  assert.equal(block.entities.filter(e => e.kind === 'pole').length, 0);
});

// Eleven assembling machines 2 of gears: a row of five repeated twice, the one left over a module
// of its own below them, so the stack's box leaves a Nook beside it. Copper cable's two machines
// stand in that Nook: the two fit a City Block too narrow for them side by side and too low for
// one below the other, placed one by one or in columns. With the gears' copies in two columns, the
// Nook above the shorter one takes them.
test("in a City Block a Sub-Block stands in another's Nook: beside a narrower copy, above a shorter column", () => {
  const entries = [asm2('iron-gear-wheel', 960), asm2('copper-cable', 300)];
  const narrow = siteOf({ area: { x: 0, y: 0, w: 30, h: 24 }, fixtures: [] }, 1);
  const wide = siteOf({ area: { x: 0, y: 0, w: 60, h: 60 }, fixtures: [] }, 1);
  for (const { site, params, columns } of [{ site: narrow, params: {}, columns: [] }, { site: narrow, params: { layers: 2 }, columns: [] }, { site: wide, params: {}, columns: [2] }]) {
    const ctx = context(entries, catalog, logistics, site);
    const designs = ctx.plan.map((sb, i) => {
      const list = designStep(ctx, i, random(1), { draws: 0 });
      return designOf(sb.item === 'iron-gear-wheel' ? list.find(c => c.spec?.copies?.rest === 1) : list[0]);
    });
    const ready = prepare(ctx, designs, columns);
    const positions = placeBlocks(ctx, ready, params);
    const [gears, cable] = ['iron-gear-wheel', 'copper-cable'].map(item => positions.boxes[ctx.plan.findIndex(sb => sb.item === item)]);
    assert.ok(cable.x < gears.x + gears.w && gears.x < cable.x + cable.w && cable.y < gears.y + gears.h && gears.y < cable.y + cable.h,
      `cable ${JSON.stringify(cable)} in the gears' box ${JSON.stringify(gears)}`);
    const block = finishBlock(compose(ctx, ready, positions, { margin: { w: 0, e: 0, n: 1, s: 1 } }), catalog, logistics);
    assertValid(block, catalog, logistics);
    assertInside(block);
    assert.equal(simulate(block).starvation.length, 0);
  }
});

// Making Way: eleven assembling machines 2 of gears stand as two copies of a row of five and the
// one left over, the only design low enough for a City Block 19 tiles high inside its Buffer. A
// substation stands in the copies' row of machines wherever the stack goes: the machine it stands
// on is left out and built apart beside the stack, so all eleven still run.
test('in a City Block a Fixture standing where a machine would leaves that machine out; it is built apart', () => {
  const substation = { name: 'substation', kind: 'fixture', number: 1, x: 14, y: 3, w: 2, h: 2 };
  const site = siteOf({ area: { x: 0, y: 0, w: 37, h: 21 }, fixtures: [substation] }, 1);
  const block = inBlock([asm2('iron-gear-wheel', 960)], site, 1);
  assert.ok(block, 'a layout');
  assertValid(block, catalog, logistics);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
  assert.equal(block.entities.filter(e => e.kind === 'building').length, 11);
  const [gears] = block.subBlocks;
  assert.equal(gears.apart?.length, 1);
  // The substation stands among the stack's machines.
  assert.ok(substation.x >= gears.x && substation.x + substation.w <= gears.x + gears.w && substation.y >= gears.y && substation.y + substation.h <= gears.y + gears.h,
    `${JSON.stringify(gears)}`);
});

// Where a stack may stand is kept from one placement to the next (ADR 0095): the same stack placed
// again, prepared anew as another candidate does, stands where it stood, the same machine left
// out; placed with no machine left out (`solid`, a budget of none), it is asked anew.
test('in a City Block a stack placed again stands where it stood; with no machine to leave out, asked anew', () => {
  const substation = { name: 'substation', kind: 'fixture', number: 1, x: 14, y: 3, w: 2, h: 2 };
  const site = siteOf({ area: { x: 0, y: 0, w: 37, h: 21 }, fixtures: [substation] }, 1);
  const ctx = context([asm2('iron-gear-wheel', 960)], catalog, logistics, site);
  const designs = designStep(ctx, 0, random(1), { draws: 0 });
  const design = designOf(designs.find(c => c.spec?.copies) ?? designs[0]);
  const first = placeBlocks(ctx, prepare(ctx, [design]), {});
  assert.equal(first.holes.size, 1);
  const again = placeBlocks(ctx, prepare(ctx, [design]), {});
  assert.deepEqual(again.boxes, first.boxes);
  assert.deepEqual([...again.holes].map(([k, v]) => [k, [...v]]), [...first.holes].map(([k, v]) => [k, [...v]]));
  let solid = null;
  try {
    solid = placeBlocks(ctx, prepare(ctx, [design]), { solid: true });
  } catch (e) {
    assert.ok(e instanceof RoutingError);
  }
  if (solid) assert.equal(solid.holes.size, 0);
});

// Giving Way: the same, the gears giving way. The machines the substation stands on (it straddles
// two) are given up, none built apart: the block runs at the rate of those left, every rate scaled
// down by as much.
test('in a City Block the Sub-Block that gives way gives up the machine a Fixture stands on, the block running at the rate of those left', () => {
  const substation = { name: 'substation', kind: 'fixture', number: 1, x: 14, y: 3, w: 2, h: 2 };
  const site = siteOf({ area: { x: 0, y: 0, w: 37, h: 21 }, fixtures: [substation] }, 1);
  const block = inBlock([asm2('iron-gear-wheel', 960)], site, 1, { giving: 'iron-gear-wheel' });
  assert.ok(block, 'a layout');
  assertValid(block, catalog, logistics);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
  const [gears] = block.subBlocks;
  assert.equal(block.entities.filter(e => e.kind === 'building').length, 9);
  assert.equal(gears.count, 9);
  assert.equal(gears.apart, undefined);
  // (Eleven machines make 960/min: nine, nine elevenths of that.)
  assert.ok(Math.abs(gears.rate - 960 * 9 / 11) < 1e-6, String(gears.rate));
  assert.ok(Math.abs(block.routes.find(r => r.sink === 'side-output').items[0].rate - 960 * 9 / 11) < 1e-6);
  assert.equal(block.edit.giving, 0);
});

// Backtracking: ten assembling machines 2 of circuits and the fifteen of copper cable feeding them
// in a 44 × 44 City Block, two substations across it. Standing at the top between the
// substations, the circuits leave the cable no room; placed one by one, they try another spot.
test('in a City Block, where a Sub-Block finds no room, the ones placed before it try other spots', () => {
  const substations = [11, 33].map((x, n) => ({ name: 'substation', kind: 'fixture', number: n + 1, x, y: 10, w: 2, h: 2 }));
  const site = siteOf({ area: { x: 0, y: 0, w: 44, h: 44 }, fixtures: substations }, 1);
  const selections = Object.fromEntries(['electronic-circuit', 'copper-cable'].map(item => [item, { recipe: item, building: 'assembling-machine-2' }]));
  const { entries } = expandChain([{ item: 'electronic-circuit', rate: 900 }], catalog, { made: ['copper-cable'], selections });
  const ctx = context(entries, catalog, logistics, site);
  const ready = prepare(ctx, ctx.plan.map((_, i) => designOf(designStep(ctx, i, random(1), { draws: 0 })[0])));
  const [circuits, cable] = ['electronic-circuit', 'copper-cable'].map(item => ctx.plan.findIndex(sb => sb.item === item));
  assert.throws(() => placeBlocks(ctx, ready, { at: { [circuits]: { x: 16, y: 1 } } }), RoutingError);
  const { boxes } = placeBlocks(ctx, ready, {});
  // The cable west of the circuits it feeds.
  assert.ok(boxes[cable].x + boxes[cable].w <= boxes[circuits].x, JSON.stringify(boxes));
});

// Where each stack may stand among the Fixtures, kept across placements by what it is made of (ADR
// 0098): the same designs prepared again, as the next candidate does (copies of the same routed
// modules), stand where they stood, one by one and in columns.
test('in a City Block, the same designs prepared again stand where they stood', () => {
  const substations = [11, 33].map((x, n) => ({ name: 'substation', kind: 'fixture', number: n + 1, x, y: 10, w: 2, h: 2 }));
  const site = siteOf({ area: { x: 0, y: 0, w: 44, h: 44 }, fixtures: substations }, 1);
  const selections = Object.fromEntries(['electronic-circuit', 'copper-cable'].map(item => [item, { recipe: item, building: 'assembling-machine-2' }]));
  const { entries } = expandChain([{ item: 'electronic-circuit', rate: 900 }], catalog, { made: ['copper-cable'], selections });
  const ctx = context(entries, catalog, logistics, site);
  const candidates = ctx.plan.map((_, i) => designStep(ctx, i, random(1), { draws: 0 })[0]);
  const where = params => {
    try {
      return placeBlocks(ctx, prepare(ctx, candidates.map(designOf)), params).boxes.map(b => [b.x, b.y, b.w, b.h]);
    } catch (e) {
      if (!(e instanceof RoutingError)) throw e;
      return e.message;
    }
  };
  for (const params of [{}, { layers: 2 }]) {
    const first = where(params);
    assert.deepEqual(where(params), first);
  }
});

// The lowest number above the best that found no layout is tried again with other seeds once the
// climb ended (maximize.js, ADR 0090), RESEEDS (5) at most, until one fits; not in an Annex's room
// (reseed: false).
test('Maximize tries the lowest miss above the best again with other seeds, not where reseed is off', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [{ name: 'roboport', kind: 'fixture', number: 1, x: 18, y: 13, w: 4, h: 4 }] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const climb = reseed => {
    const run = maximize([{ item: 'electronic-circuit', rate: 60 }], catalog, logistics, { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000, annexes: false, bands: false, ...(reseed ? {} : { reseed: false }) });
    const tries = [];
    let best = 0;
    for (let step = run.next(); !step.done; step = run.next()) {
      const v = /** @type {any} */ (step.value);
      if (v.type === 'try' && !v.starving && !v.giving) tries.push(v.rate);
      if (v.type === 'best') best = Math.max(best, v.rate);
    }
    return { tries, best };
  };
  const plain = climb(false), reseeded = climb(true);
  const miss = Math.min(...plain.tries.filter(r => r > plain.best));
  const at = run => run.tries.filter(r => r === miss).length;
  // Each seed in turn until one fits (with Grown first, ADR 0094, one may).
  assert.ok(at(reseeded) > at(plain) && at(reseeded) <= at(plain) + 5, `${at(plain)} → ${at(reseeded)}`);
  if (at(reseeded) < at(plain) + 5) assert.ok(reseeded.best >= miss);
});

// Nor where the sorting phase kept fewer machines than fit (ADR 0105): Py coke in its 116 × 116
// City Block fits 5 coke ovens with a byproduct riding on alone, sorted out finds no room for 5, 4
// kept; every try above them, unsorted, could fit only with it riding on too. Before, five seeds
// at 5.3125 followed, the first fitting and passed over.
test('Maximize tries no other seed above a best the sorting phase kept below what fit: Py coke', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  // (Without clock signals: the sorting phase is what it is about, not the inserters of a clock, ADR 0138.)
  const setup = { ...JSON.parse(readFileSync(new URL('./fixtures/coke-116.json', import.meta.url), 'utf8')), clocks: {} };
  const { goals, choices, logistics: py } = setupOf(setup, shipped);
  const site = siteOf(readCityBlock(await decodeBlueprint(setup.city.blueprint), shipped), setup.city.buffer);
  const run = maximize(goals, shipped, py, { ...choices, site, seed: 1, maxCandidates: 20, budgetMs: 1e12, annexes: false, starving: false });
  const events = [];
  for (let step = run.next(); !step.done; step = run.next()) events.push(/** @type {any} */ (step.value));
  const bests = events.filter(v => v.type === 'best');
  const fewer = bests.findIndex((v, k) => k > 0 && v.machines < bests[k - 1].machines);
  assert.ok(fewer > 0, bests.map(v => v.machines).join());
  assert.equal(bests[fewer].score.riding, 0);
  const after = events.slice(events.indexOf(bests[fewer]) + 1).filter(v => v.type === 'try');
  assert.deepEqual(after, []);
});

// Nor more than a machine more than the machines that fit alone (ADR 0106): Py rayon in its 116 × 116
// City Block, its first try 11 machines finding no room, 6 at most fitting alone. Before, five
// seeds at 11 followed.
test('Maximize tries no other seed more than a machine more than fit alone: Py rayon', () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const setup = JSON.parse(readFileSync(new URL('./fixtures/rayon-116.json', import.meta.url), 'utf8'));
  const { goals, choices, logistics: py } = setupOf(setup, shipped);
  const site = siteOf({ area: { x: 0, y: 0, w: setup.city.w, h: setup.city.h }, fixtures: [] }, setup.city.buffer);
  const run = maximize(goals, shipped, py, { ...choices, site, seed: 1, maxCandidates: 20, budgetMs: 1e12, annexes: false, starving: false });
  const events = [];
  for (let step = run.next(); !step.done; step = run.next()) events.push(/** @type {any} */ (step.value));
  const first = events.findIndex(v => v.type === 'best');
  assert.ok(first > 0 && events.slice(0, first).some(v => v.type === 'try' && v.machines === 11));
  const most = Math.max(...events.filter(v => v.type === 'best').map(v => v.machines));
  assert.ok(most <= 6, String(most));
  assert.deepEqual(events.slice(first).filter(v => v.type === 'try' && v.machines > most + 1).map(v => v.machines), []);
});

// Copies in rows as long as leave room beside their stack for every belt turning in it, its
// fluids' trunks and its Recipe Loop's taps (design.js copyCandidates `fit`, `estimate.sides`),
// and that flattest design placed one by one among the first candidates (search.js sweep, ADR
// 0111): Py trits in a clear 236 × 236 City Block, 112 reefs in rows of 19 with their rcs above.
// Before, rows of 20 stood a column wider than the room, and at 20 candidates a try none fit.
test('the flattest copies fit the City Block width and are placed one by one early: Py trits 236², 112 reefs', () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const setup = JSON.parse(readFileSync(new URL('./fixtures/trits-236.json', import.meta.url), 'utf8'));
  const { goals, choices, logistics: py } = setupOf(setup, shipped);
  const site = siteOf({ area: { x: 0, y: 0, w: setup.city.w, h: setup.city.h }, fixtures: [] }, setup.city.buffer);
  const plan = planner(goals, shipped, py, { ...choices, site });
  const { block, failure } = attempt(plan, 112, { site, seed: 1, maxCandidates: 20, budgetMs: 1e12, unsorted: true });
  assert.ok(block, failure?.message);
  const reefs = block.subBlocks.find(sb => sb.item === 'trits');
  assert.ok(reefs.count >= 112);
  assertValid(block, shipped, py);
  assert.deepEqual(simulate(block).starvation, []);
});

// Grown (ADR 0094): a search given a fit of fewer machines (`near`: what the search yielded with it,
// `grown`) first lays that out again: each Sub-Block of the design it had, where it stood, its
// machines more apart (Breakout). Its first candidate fits.
test('Grown: a try above a fit lays the fit out again first, the machines more apart', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [{ name: 'roboport', kind: 'fixture', number: 1, x: 18, y: 13, w: 4, h: 4 }] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const plan = planner([{ item: 'electronic-circuit', rate: 60 }], catalog, logistics, { made: ['copper-cable'], selections, site });
  const fit = attempt(plan, 2, { site, maxCandidates: 12, budgetMs: 120000, unsorted: true });
  assert.ok(fit.block && fit.grown);
  const before = Object.fromEntries(fit.block.subBlocks.map(sb => [sb.item, sb]));
  const { entries } = plan.chainOf(plan.goalsFor(3), {});
  const grown = (options = {}) => {
    const run = search(entries, catalog, logistics, { seed: 1, site, perfect: true, unsorted: true, near: fit.grown, ...options });
    const step = run.next();
    return step.done ? { block: null, tried: step.value.tried } : { block: step.value.block, tried: step.value.tried };
  };
  const again = grown();
  // (The first candidate, not counted among the search's.)
  assert.ok(again.block);
  assert.equal(again.tried, 0);
  assertValid(again.block, catalog, logistics);
  assert.equal(simulate(again.block).starvation.length, 0);
  for (const sb of again.block.subBlocks) {
    const was = before[sb.item];
    if (sb.count > was.count) assert.equal(sb.apart?.length, 1, `${sb.item}: its ${sb.count - was.count} more apart`);
    else assert.deepEqual([sb.x, sb.y, sb.w, sb.h], [was.x, was.y, was.w, was.h], `${sb.item} where it stood`);
  }
  // At the fit's own machines (nothing more anywhere), the search's own first candidate: nothing
  // apart.
  const same = search(plan.chainOf(plan.goalsFor(2), {}).entries, catalog, logistics, { seed: 1, site, perfect: true, unsorted: true, near: fit.grown, maxCandidates: 1 }).next();
  assert.ok(same.done || !same.value.block.subBlocks.some(sb => sb.apart));
});

test('nothing fits a city block too small for the machines', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 12, h: 8 }, fixtures: [] }, 0);
  assert.equal(inBlock([asm2('electronic-circuit', 300), asm2('copper-cable', 900)], site, 4), null);
});

test('Maximize finds a higher rate that fits, each layout found valid, inside and starving nothing', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [{ name: 'roboport', kind: 'fixture', number: 1, x: 18, y: 13, w: 4, h: 4 }] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const run = maximize([{ item: 'electronic-circuit', rate: 60 }], catalog, logistics, { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000 });
  const found = [];
  const events = [];
  let step = run.next();
  for (; !step.done; step = run.next()) {
    const value = /** @type {any} */ (step.value);
    events.push(value);
    if (value.type !== 'best') continue;
    const { block, rate, machines } = value;
    assertValid(block, catalog, logistics);
    assertInside(block);
    assert.equal(simulate(block).starvation.length, 0);
    // (An Annex's machines too.)
    assert.equal(block.subBlocks.filter(sb => sb.item === 'electronic-circuit').reduce((sum, sb) => sum + sb.count, 0), machines);
    found.push(rate);
  }
  // 90/min a machine: whole machines, then a few rates between (the last machine slower), each
  // fit higher than the last.
  assert.ok(found.length >= 2);
  assert.ok(found.every((r, i) => i === 0 || r > found[i - 1]));
  assert.equal(step.value.rate, found.at(-1));
  assert.ok(step.value.rate > 180, `found ${step.value.rate}/min`);
  assert.equal(found[0] % 90, 0);
  // The Foretelling comes first, and the first try is the most machines it foretells to fit.
  assert.equal(events[0].type, 'foretell');
  assert.equal(events[1].type, 'try');
  assert.equal(events[1].machines, Math.max(1, events[0].machines));
});

// An Annex's belts of what the train brings come off the block's on a splitter (ADR 0061): fewer
// belts from the train than items its Sub-Blocks take from there, every layout valid.
test("Annexes' belts from the train fed from the block's: one belt from the west edge for both", () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [{ name: 'roboport', kind: 'fixture', number: 1, x: 18, y: 13, w: 4, h: 4 }] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const run = maximize([{ item: 'electronic-circuit', rate: 60 }], catalog, logistics, { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000 });
  let block = null;
  for (let step = run.next(); !step.done; step = run.next()) {
    const value = /** @type {any} */ (step.value);
    if (value.type !== 'best') continue;
    assertValid(value.block, catalog, logistics);
    block = value.block;
  }
  assert.ok(block.subBlocks.filter(sb => sb.item === 'electronic-circuit').length > 1, 'no Annex');
  const belts = block.routes.filter(r => r.kind === 'belt' && r.source === 'side-input');
  // (The Annex's Sub-Blocks from its electronic circuits on; the trunk the first layout's.)
  const annex = block.subBlocks.filter(sb => sb.item === 'electronic-circuit')[1].index;
  const shared = belts.filter(r => r.fedBy !== undefined && r.consumers.every(i => i >= annex) && block.routes[r.fedBy].consumers.every(i => i < annex));
  assert.ok(shared.length > 0, 'every Annex belt from the west edge');
  assert.equal(simulate(block).starvation.length, 0);
});

// Tries at once (ADR 0060): maximize hands its tries out ('start', 'wait', 'cancel'), here to a
// pool run in turn on this thread, finishing in the order they started. The same block fits as
// many machines as one try at a time finds, every fit valid and higher than the last.
test('Maximize with tries at once: as high a rate as one at a time, every fit valid and higher; with Annexes too', async () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [{ name: 'roboport', kind: 'fixture', number: 1, x: 18, y: 13, w: 4, h: 4 }] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const options = { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000, annexes: false };
  const goals = [{ item: 'electronic-circuit', rate: 60 }];
  const alone = maximize(goals, catalog, logistics, options);
  let step = alone.next();
  while (!step.done) step = alone.next();
  const started = [];
  const pool = tryPool(() => ({ run: job => { started.push(job.n); return Promise.resolve(runTry(job, catalog, logistics)); }, stop() {} }));
  const events = drive(maximize(goals, catalog, logistics, { ...options, parallel: 3 }), pool);
  const found = [];
  let next = await events.next();
  for (; !next.done; next = await events.next()) {
    const value = /** @type {any} */ (next.value);
    assert.ok(!['start', 'wait', 'cancel'].includes(value.type));
    if (value.type !== 'best') continue;
    assertValid(value.block, catalog, logistics);
    assert.equal(simulate(value.block).starvation.length, 0);
    found.push(value.rate);
  }
  assert.ok(new Set(started).size > 1);
  assert.ok(found.every((r, i) => i === 0 || r > found[i - 1]));
  assert.equal(next.value.rate, step.value.rate);
  // With Annexes, 4 at once (Annexes beside the roomiest fit too, where it is another): every
  // layout shown valid and delivering more than the last, and no less than one at a time makes.
  const annexing = { ...options, annexes: true };
  const one = maximize(goals, catalog, logistics, annexing);
  let last = one.next();
  while (!last.done) last = one.next();
  const shown = [];
  const run = drive(maximize(goals, catalog, logistics, { ...annexing, parallel: 4 }), tryPool(() => ({ run: job => Promise.resolve(runTry(job, catalog, logistics)), stop() {} })));
  let got = await run.next();
  for (; !got.done; got = await run.next()) {
    const value = /** @type {any} */ (got.value);
    if (value.type !== 'best') continue;
    assertValid(value.block, catalog, logistics);
    shown.push(value.rate);
  }
  assert.ok(shown.every((r, i) => i === 0 || r > shown[i - 1]));
  assert.equal(got.value.rate, shown.at(-1));
  assert.ok(got.value.rate >= last.value.rate * 0.75, `${got.value.rate} vs ${last.value.rate}`);
});

// With no Fixtures in the room, workers idle while the last tries for more machines run begin the
// Annexes beside the best; their layouts come once those tries are done (ADR 0060). Here a pool
// finishes each try the later the more machines it asks for: the same rate as one at a time,
// every layout shown valid and making more than the last.
test('Maximize with tries at once begins the Annexes early, while the last tries run: as high a rate', async () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 60, h: 40 }, fixtures: [] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const options = { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000 };
  const goals = [{ item: 'electronic-circuit', rate: 60 }];
  const alone = maximize(goals, catalog, logistics, options);
  let step = alone.next();
  while (!step.done) step = alone.next();
  const pool = tryPool(() => ({ run: job => new Promise(done => setTimeout(() => done(runTry(job, catalog, logistics)), job.n * 30)), stop() {} }));
  const events = drive(maximize(goals, catalog, logistics, { ...options, parallel: 4 }), pool);
  const seen = [];
  let next = await events.next();
  for (; !next.done; next = await events.next()) {
    const value = /** @type {any} */ (next.value);
    seen.push(value);
    if (value.type === 'best') assertValid(value.block, catalog, logistics);
  }
  const bests = seen.filter(v => v.type === 'best');
  assert.ok(bests.every((v, i) => i === 0 || v.rate > bests[i - 1].rate));
  assert.equal(next.value.rate, step.value.rate);
});

// The Annexes begun early with one worker left them, beside the last try for more machines: their
// tries go to the workers one at a time, none run in turn where Maximize runs while that try's
// outcome waits (ADR 0083). The same rate as one at a time.
test('Maximize with 2 tries at once hands an Annex begun early its tries to the workers, one at a time', async () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 40, h: 30 }, fixtures: [] }, 1);
  const selections = { 'electronic-circuit': { recipe: 'electronic-circuit', building: 'assembling-machine-2' }, 'copper-cable': { recipe: 'copper-cable', building: 'assembling-machine-2' } };
  const options = { made: ['copper-cable'], selections, site, maxCandidates: 12, budgetMs: 120000 };
  const goals = [{ item: 'electronic-circuit', rate: 60 }];
  const alone = maximize(goals, catalog, logistics, options);
  let step = alone.next();
  while (!step.done) step = alone.next();
  let started = 0;
  const pool = tryPool(() => ({ run: job => { if (!job.top) started++; return new Promise(done => setTimeout(() => done(runTry(job, catalog, logistics)), job.n * 30)); }, stop() {} }));
  const events = drive(maximize(goals, catalog, logistics, { ...options, parallel: 2 }), pool);
  let tries = 0;
  let next = await events.next();
  for (; !next.done; next = await events.next()) if (/** @type {any} */ (next.value).type === 'try') tries++;
  assert.equal(started, tries);
  assert.equal(next.value.rate, step.value.rate);
});

const pyItems = ['small-parts-01', 'bolts', 'iron-stick', 'copper-cable', 'iron-gear-wheel'];
const pySelections = Object.fromEntries(pyItems.map(i => [i, { recipe: i, building: 'automated-factory-mk01' }]));

test("the Foretelling: the first try is the most machines it foretells to fit; layouts found and tries that did not fit correct it; Filling tries more than it foretells", () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2);
  const options = { made: pyItems.slice(1), selections: pySelections, site };
  const plan = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, options);
  const first = plan.next();
  assert.equal(first, plan.foretold().machines);
  assert.ok(first > 1, `foretold ${first}`);
  assert.equal(plan.goalsFor(first)[0].rate, 600 * first);
  // More machines take more room: what 600/min takes is far less than all of it.
  assert.equal(plan.asked, 1);
  assert.ok(plan.span(1) < plan.span(first) && plan.span(first) < plan.room);

  // A layout that fits, its Sub-Blocks spanning all but a twentieth of the room: the Foretelling
  // says one machine more would span more than all of it, so it tries no more whole numbers.
  // Filling does: ten machines more, again while they fit, half as many after each that does
  // not, down to a quarter machine (the last machine slower). Here up to 6¼ more fit.
  const fit = n => plan.record(n, { block: {}, placed: Math.round(0.95 * plan.room), designed: null, tried: 1 });
  fit(first);
  assert.equal(plan.lo, first);
  assert.ok(plan.span(first + 1) > 1.05 * plan.room);
  assert.ok(plan.hi > first + 10);
  const more = [], same = [];
  for (let n = plan.next(); n !== null; n = plan.next()) {
    more.push(n - first);
    same.push(plan.same(n));
    if (n - first <= 6.25) fit(n);
    else plan.record(n, { block: null, starves: false, designed: null, tried: 12 });
  }
  assert.deepEqual(more.slice(0, 6), [10, 5, 7.5, 6.25, 6.875, 6.5625]);
  assert.equal(plan.lo, first + 6.25);
  // Faster (ADR 0093): then the machines of the highest that fit, run as fast as they may with
  // no machine more anywhere (a thousandth short of that), and where that does not fit, halfway
  // down, until the step is less than an eighth of Filling's last.
  const faster = more.slice(6);
  assert.equal(faster.length, 2);
  assert.ok(same.slice(6).every(Boolean) && !same.slice(0, 6).some(Boolean));
  assert.ok(faster[0] > 6.25 && faster[0] < 6.5625);
  assert.ok(Math.abs(faster[1] - (6.25 + faster[0]) / 2) < 1e-9);

  // A try that did not fit (for want of room): the Foretelling no longer says it fits, and the
  // next try is no more than halfway down.
  const again = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, options);
  const n = again.next();
  again.record(n, { block: null, starves: false, designed: null, tried: 12 });
  assert.equal(again.hi, n);
  assert.ok(again.foretold().machines < n);
  assert.ok(again.next() <= Math.ceil(n / 2));

  // Substations every 18 tiles break up the room: less is foretold to fit than in the empty block.
  const grid = [];
  for (let x = 7; x < 112; x += 18) for (let y = 7; y < 112; y += 18) grid.push({ name: 'substation', kind: 'fixture', number: grid.length + 1, x, y, w: 2, h: 2 });
  const broken = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { ...options, site: siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: grid }, 2) });
  assert.ok(broken.foretold().machines < first, `${broken.foretold().machines} of ${first}`);
});

// Among Fixtures (ADR 0104): a layout found whose box spans nearly all the room teaches the
// Foretelling nothing of how loosely the next packs (every layout spreads round them), so it still
// foretells more than fit; in the same City Block clear of them such a box means it is full.
test('the Foretelling among Fixtures learns nothing from a box spanning the room; a try that finds no room still teaches it', () => {
  const grid = [];
  for (let x = 7; x < 112; x += 18) for (let y = 7; y < 112; y += 18) grid.push({ name: 'substation', kind: 'fixture', number: grid.length + 1, x, y, w: 2, h: 2 });
  const options = { made: pyItems.slice(1), selections: pySelections };
  const crowded = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { ...options, site: siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: grid }, 2) });
  const clear = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { ...options, site: siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2) });
  // One machine fits, its box spanning all but a twentieth of the room.
  const before = crowded.foretold().machines;
  assert.ok(before > 1 && clear.foretold().machines > 1);
  for (const plan of [crowded, clear]) plan.record(1, { block: {}, placed: Math.round(0.95 * plan.room), designed: null, tried: 1 });
  assert.equal(crowded.foretold().machines, before);
  assert.equal(crowded.next(), before);
  assert.equal(clear.foretold().machines, 1);
  // No room at the one foretold next: the Foretelling no longer says it fits.
  const n = crowded.next();
  crowded.record(n, { block: null, starves: false, designed: null, tried: 12 });
  assert.ok(crowded.foretold().machines < n);
});

test('Maximize no higher than a cap: Filling stops at it, and once it fits nothing is left to try', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2);
  const plan = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { made: pyItems.slice(1), selections: pySelections, site });
  assert.equal(plan.wanted, 1);
  const first = plan.next();
  plan.cap(first + 3.5);
  plan.record(first, { block: {}, placed: Math.round(0.95 * plan.room), designed: null, tried: 1 });
  const tried = [];
  for (let n = plan.next(); n !== null; n = plan.next()) {
    tried.push(n - first);
    plan.record(n, { block: {}, placed: Math.round(0.95 * plan.room), designed: null, tried: 1 });
  }
  assert.deepEqual(tried, [3.5]);
});

test('Maximize passes a number whose designs starve: Starvation comes and goes with the Count', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2);
  const options = { made: pyItems.slice(1), selections: pySelections, site };
  const plan = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, options);
  const starve = n => plan.record(n, { block: null, starves: true, designed: null, tried: 0 });
  const fit = n => plan.record(n, { block: {}, placed: Math.round(plan.room / 2), designed: null, tried: 1 });
  const first = plan.next();
  assert.ok(first > 3, `foretold ${first}`);
  // The first try starves: the next is the number just below it, not halfway down.
  starve(first);
  assert.equal(plan.hi, first);
  assert.equal(plan.next(), first - 1);
  // That one fits: the number above the one that starved is tried next, once.
  fit(first - 1);
  assert.equal(plan.next(), first + 1);
  // It starves too: Filling, below the lowest that starved.
  starve(first + 1);
  const n = plan.next();
  assert.ok(n > first - 1 && n < first, `${n}`);

  // Two in a row that starve: then halfway down.
  const again = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, options);
  const a = again.next();
  again.record(a, { block: null, starves: true, designed: null, tried: 0 });
  const b = again.next();
  assert.equal(b, a - 1);
  again.record(b, { block: null, starves: true, designed: null, tried: 0 });
  assert.ok(again.next() <= Math.ceil(b / 2));

  // A try that ran out of time: halfway down at once, as after one that found no room — the
  // number just below it seldom routes in time either (ADR 0056). It bounds the tries no more
  // than one that starved.
  const late = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, options);
  const c = late.next();
  late.record(c, { block: null, starves: true, timedOut: true, designed: null, tried: 40 });
  assert.equal(late.hi, c);
  assert.ok(late.next() <= Math.ceil(c / 2));
});

// Py's solid separators make concentrated titanium for the foundries with nexelit ore and iron
// oxide, which no Sub-Block takes: two byproducts on one belt, which no filter splitter sorts out
// (one a belt). Maximize's sorting phase is for belts riding one alone (ADR 0056).
// Maximize tries the same Goals again (an Annex's first try in each Annex's room, those that may
// starve after those that may not): a search like one before it designs nothing again, and lays
// out the same, drawing on its random numbers from where the first one's designing left off.
test('a search like one before it takes its designs: the same layouts', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 120, h: 120 }, fixtures: [], unknown: [] }, 2);
  const entries = [asm2('electronic-circuit', 600), asm2('copper-cable', 1800)];
  const layouts = () => {
    const out = [];
    const run = search(entries, catalog, logistics, { seed: 1, maxCandidates: 40, site, perfect: true, unsorted: true });
    for (let step = run.next(); !step.done; step = run.next()) out.push([step.value.score, step.value.block.entities.map(e => [e.name, e.x, e.y, e.direction])]);
    return out;
  };
  const first = layouts();
  assert.ok(first.length);
  assert.deepEqual(layouts(), first);
});

// Layers stands every producer in a column west of all it feeds: a chain of Sub-Blocks as wide as
// the room together, with no corridor between them, fits no way of them, told before any is
// weighed (ADR 0058). One by one they still stand, one below the other.
test('Layers: Sub-Blocks wider in columns than the City Block fit none; one by one they stand', () => {
  const entries = [asm2('electronic-circuit', 600), asm2('copper-cable', 1800)];
  const ctx = context(entries, catalog, logistics, siteOf({ area: { x: 0, y: 0, w: 120, h: 120 }, fixtures: [], unknown: [] }, 2));
  const rng = random(1);
  const designs = [];
  for (const i of ctx.flows.order) designs[i] = designOf(designStep(ctx, i, rng)[0]);
  const { boxes } = placeBlocks(ctx, prepare(ctx, designs), { layers: 2 });
  const w = boxes[0].w + boxes[1].w;
  const narrow = { ...ctx, site: siteOf({ area: { x: 0, y: 0, w: w + 4, h: 120 }, fixtures: [], unknown: [] }, 2) };
  assert.throws(() => placeBlocks(narrow, prepare(narrow, designs), { layers: 2 }), (/** @type {any} */ e) => e.noColumns);
  assert.ok(placeBlocks(narrow, prepare(narrow, designs), {}).bounds.w <= w);
});

// The ways Layers weighs, kept (ADR 0097): the same Sub-Blocks, prepared anew as another candidate
// does, put in columns again stand where they stood; spread further west, they are weighed anew.
test('Layers: the same Sub-Blocks in columns again stand where they stood', () => {
  const entries = [asm2('electronic-circuit', 600), asm2('copper-cable', 1800)];
  const ctx = context(entries, catalog, logistics, siteOf({ area: { x: 0, y: 0, w: 120, h: 120 }, fixtures: [], unknown: [] }, 2));
  const rng = random(1);
  const designs = [];
  for (const i of ctx.flows.order) designs[i] = designOf(designStep(ctx, i, rng)[0]);
  const where = params => placeBlocks(ctx, prepare(ctx, designs), params).boxes.map(b => [b.x, b.y, b.w, b.h]);
  const first = where({ layers: 2 });
  assert.deepEqual(where({ layers: 2 }), first);
  assert.ok(where({ layers: 1 }).length === first.length);
});

test('byproducts riding on, by belt: two on one belt are told from one alone', () => {
  const belt = (id, items) => ({ id, kind: 'belt', source: 1, consumers: [0], items: items.map(item => ({ item })) });
  const block = {
    subBlocks: [{ inputs: [{ name: 'concentrated-ti' }] }, { inputs: [] }],
    routes: [
      belt(0, ['concentrated-ti', 'nexelit-ore', 'iron-oxide']),
      belt(1, ['concentrated-ti', 'stone']),
      belt(2, ['concentrated-ti', 'gravel']),
      // (The gravel filtered off belt 2 to the Sub-Block taking it: not riding.)
      { id: 3, kind: 'belt', source: 'side-input', consumers: [], loop: { from: 1, tapped: true }, fedBy: 2, items: [{ item: 'gravel' }] },
    ],
  };
  assert.deepEqual(riding(block), [{ route: 0, items: ['nexelit-ore', 'iron-oxide'] }, { route: 1, items: ['stone'] }]);
});

test('Maximize fills a 116 × 116 City Block with Py small parts: 3000/min and more, its Sub-Blocks in columns', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2);
  // (Each try's time generous: tests run side by side. No Annexes: the chain's own layout fills it.)
  const run = maximize([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { made: pyItems.slice(1), selections: pySelections, site, budgetMs: 120000, annexes: false });
  let step = run.next(), block = null;
  for (; !step.done; step = run.next()) if (/** @type {any} */ (step.value).type === 'best') block = /** @type {any} */ (step.value).block;
  // Placed one by one, from the Goals west, the iron sticks found no room at 3000/min (5 small
  // parts factories, 64 machines): it stopped at 2400/min.
  assert.ok(step.value.rate >= 3000, `${step.value.rate}/min`);
  assertValid(block, pyCatalog, logistics);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
});

// Py vrauks (the shipped catalog) in a 236 × 236 City Block with roboports and big poles in a
// grid, water barrels, cocoons and saps made here: 50 paddocks (35.79/min) fit, the Sub-Blocks'
// narrowest designs side by side in columns (paddocks, incubators and sap extractors in stacks of
// copies as tall as most of the room), the stacks parted round the Fixtures that would stand on
// their belts, the paddocks' copies snaking their Internal Paths. Before, Maximize stopped at 31
// paddocks: above them the paddocks stood in copies that each wanted a belt of water barrels, more
// than one barrel machine's belt splits into, and the squarer designs were too wide side by side.
test('a City Block of roboports: 50 vrauks paddocks fit, in narrow stacks side by side, parted round the Fixtures', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const blueprint = await decodeBlueprint(readFileSync(new URL('./fixtures/roboport-city-block.txt', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(blueprint, shipped), 4);
  const settings = { ...logistics, pipe: 'niobium-pipe-to-ground', plainPipe: 'niobium-pipe', handSize: 1 };
  const selections = {
    vrauks: { recipe: 'vrauks-1', building: 'vrauks-paddock-mk01', modules: [{ name: 'vrauks-mk02', count: 10 }] },
    cocoon: { recipe: 'vrauks-cocoon-1-no-water', building: 'rc-mk01', modules: [{ name: 'vrauks-mk02', count: 2 }] },
    saps: { recipe: 'sap-01', building: 'sap-extractor-mk01', modules: [{ name: 'sap-tree-mk02', count: 2 }] },
  };
  const plan = planner([{ item: 'vrauks', rate: 450 }], shipped, settings, { made: ['water-barrel', 'cocoon', 'saps'], selections, site });
  const { block, failure } = attempt(plan, 50, { site, budgetMs: 120000 });
  assert.ok(block, failure?.message);
  assert.equal(block.subBlocks.find(sb => sb.item === 'vrauks').count, 50);
  assertValid(block, shipped, settings);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
});

// Bands: the roboport City Block's west half (the Fixture column down its middle left east of
// it) has rows free of Fixtures in six runs between its Fixtures' rows: four of 22 to 25 (a row
// of paddocks each) and two of 56 (two rows of incubators each).
test('Bands: the rows free of Fixtures between them, in a column range of a City Block', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const blueprint = await decodeBlueprint(readFileSync(new URL('./fixtures/roboport-city-block.txt', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(blueprint, shipped), 4);
  assert.deepEqual(gapsOf(site, 8, 100), [{ y: 4, h: 22 }, { y: 31, h: 56 }, { y: 92, h: 22 }, { y: 119, h: 25 }, { y: 149, h: 56 }, { y: 210, h: 22 }]);
});

// Maximize in the roboport City Block starts from Bands: 78 paddocks (55.84/min) in parts, each a
// row or two in a gap between the Fixtures' rows (incubators in parts of eight in three of the
// tall gaps, each feeding paddock parts chosen together, one gap's row of seven two parts of four
// and three, the two lowest west rows eight long into the corridor), the sap extractors two rows
// below the paddocks' two in the last tall gap, where the search alone found 50. Every part takes
// native flora and moss merged on a belt of its own, sent off through a splitter on one of two
// belts from the west edge (Fan-out across Sub-Blocks: 698 a minute of each, not 13 belts).
test('Maximize in a City Block whose Fixtures stand in rows starts from Bands: 78 vrauks paddocks', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const blueprint = await decodeBlueprint(readFileSync(new URL('./fixtures/roboport-city-block.txt', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(blueprint, shipped), 4);
  const settings = { ...logistics, pipe: 'niobium-pipe-to-ground', plainPipe: 'niobium-pipe', handSize: 1 };
  const selections = {
    vrauks: { recipe: 'vrauks-1', building: 'vrauks-paddock-mk01', modules: [{ name: 'vrauks-mk02', count: 10 }] },
    cocoon: { recipe: 'vrauks-cocoon-1-no-water', building: 'rc-mk01', modules: [{ name: 'vrauks-mk02', count: 2 }] },
    saps: { recipe: 'sap-01', building: 'sap-extractor-mk01', modules: [{ name: 'sap-tree-mk02', count: 2 }] },
  };
  const run = maximize([{ item: 'vrauks', rate: 450 }], shipped, settings, { made: ['water-barrel', 'cocoon', 'saps'], selections, site, budgetMs: 120000 });
  /** @type {any} */
  let found = null;
  for (let step = run.next(); !step.done && !found; step = run.next()) if (/** @type {any} */ (step.value).type === 'best') found = step.value;
  assert.ok(found);
  assert.equal(found.machines, 78);
  const { block } = found;
  assert.equal(block.entities.filter(e => e.kind === 'building' && e.recipe === 'vrauks-1').length, 78);
  const flora = block.routes.filter(r => r.kind === 'belt' && r.source === 'side-input' && r.items.some(i => i.item === 'native-flora'));
  assert.equal(flora.length, 13);
  assert.equal(flora.filter(r => r.fedBy === undefined).length, 2, 'belts of native flora and moss from the west edge');
  for (const r of flora.filter(r => r.fedBy !== undefined)) {
    assert.equal(r.pieces[0].kind, 'splitter');
    assert.ok(block.routes[r.fedBy].pieces.includes(r.pieces[0]), 'sent off the belt from the west edge');
  }
  assertValid(block, shipped, settings);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
});

// With tries at once, Bands' top is worked out in a worker beside the first tries; once it says
// its parts hold FILL more than foretold, the search tries once at that top (ADR 0120), then,
// that finding no room, Bands goes, as one at a time they go first, and fitting so many, no try
// of the search is begun after it.
test('Maximize with tries at once among Fixture rows: the search once at Bands\' top, then Bands, 78 vrauks paddocks, no search try after', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const blueprint = await decodeBlueprint(readFileSync(new URL('./fixtures/roboport-city-block.txt', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(blueprint, shipped), 4);
  const settings = { ...logistics, pipe: 'niobium-pipe-to-ground', plainPipe: 'niobium-pipe', handSize: 1 };
  const selections = {
    vrauks: { recipe: 'vrauks-1', building: 'vrauks-paddock-mk01', modules: [{ name: 'vrauks-mk02', count: 10 }] },
    cocoon: { recipe: 'vrauks-cocoon-1-no-water', building: 'rc-mk01', modules: [{ name: 'vrauks-mk02', count: 2 }] },
    saps: { recipe: 'sap-01', building: 'sap-extractor-mk01', modules: [{ name: 'sap-tree-mk02', count: 2 }] },
  };
  const started = [];
  // (Bands' top first: the pool answers in the order the jobs began.)
  const pool = tryPool(() => ({ run: job => { if (!job.top) started.push(job.n); return Promise.resolve(runTry(job, shipped, settings)); }, stop() {} }));
  const events = drive(maximize([{ item: 'vrauks', rate: 450 }], shipped, settings, { made: ['water-barrel', 'cocoon', 'saps'], selections, site, budgetMs: 120000, maxCandidates: 1, annexes: false, starving: false, parallel: 2 }), pool);
  const found = [];
  let next = await events.next();
  for (; !next.done; next = await events.next()) if (/** @type {any} */ (next.value).type === 'best') found.push(next.value);
  assert.equal(found.at(-1).machines, 78);
  // (The two begun beside the top's worker before it came, and the one at the top.)
  assert.equal(started.length, 3, `search tries begun: ${started}`);
  assert.equal(started[2], 78, `search tries begun: ${started}`);
  assert.equal(next.value.machines, 78);
});

// Where the search's copies Make Way round a few Fixtures they may pack denser than Bands' Parts
// (ADR 0120): Py navens cultures (10 × 10) in the roboport City Block (236²), Bands' parts holding
// 153, the Foretelling 98. The search tries once at Bands' top first and fits there: Bands is not
// tried (before: Bands 125, its tries up to 1000 s each, the search nothing above it; 170 fit).
test('Maximize among Fixture rows tries the search at Bands\' top first, and fitting, no Bands: Py navens', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const setup = JSON.parse(readFileSync(new URL('./fixtures/navens-236.json', import.meta.url), 'utf8'));
  const { goals, choices, logistics: py } = setupOf(setup, shipped);
  const site = siteOf(readCityBlock(await decodeBlueprint(setup.city.blueprint), shipped), setup.city.buffer);
  // (153 fits at the search's 45th candidate.)
  const run = maximize(goals, shipped, py, { ...choices, site, seed: 1, maxCandidates: 50, budgetMs: 1e12, annexes: false, starving: false });
  const events = [];
  for (let step = run.next(); !step.done; step = run.next()) {
    events.push(/** @type {any} */ (step.value));
    if (step.value.type === 'best') break;
  }
  run.return(undefined);
  const tries = events.filter(v => v.type === 'try'), best = events.find(v => v.type === 'best');
  assert.equal(tries.length, 1, tries.map(v => v.machines).join());
  assert.ok(tries[0].machines >= 150, `${tries[0].machines}`);
  assert.equal(best.machines, tries[0].machines);
  assert.equal(best.block.subBlocks.filter(sb => sb.item === 'navens').length, 1, 'the search\'s one Sub-Block, not Bands\' parts');
  assertValid(best.block, shipped, py);
  assert.equal(simulate(best.block).starvation.length, 0);
});

// Py vrauks-2, its incubators by vrauks-cocoon-2: paddocks and incubators each take five items
// (saps and water barrels among them) and give back the empty barrels. In Bands the incubators
// stand in Parts of two rows (a design of two fits a tall Slot, a pole kept a tile in the bands
// outside its rows), the paddocks in Parts of one (none of two fits: two Parts one above the
// other in a tall Slot); the saps and water barrels come on lines past the Parts they feed
// (Fan-outs from producers), and the empty barrels the incubators give back leave through a
// filter splitter. Before, Bands found no design and the search stopped at 30 paddocks.
test('Bands: Py vrauks-2 fits 52 paddocks, lines from producers past their Parts', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const blueprint = await decodeBlueprint(readFileSync(new URL('./fixtures/roboport-city-block.txt', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(blueprint, shipped), 4);
  // (The cocoons' barrels on the cocoon belt, as before ADR 0066: on belts of their own the
  // cocoon Parts fit no gaps.)
  const settings = { ...logistics, pipe: 'niobium-pipe-to-ground', plainPipe: 'niobium-pipe', handSize: 1, mixedOutputs: true };
  const selections = {
    vrauks: { recipe: 'vrauks-2', building: 'vrauks-paddock-mk01', modules: [{ name: 'vrauks', count: 10 }] },
    cocoon: { recipe: 'vrauks-cocoon-2', building: 'rc-mk01', modules: [{ name: 'vrauks', count: 2 }] },
    saps: { recipe: 'sap-01', building: 'sap-extractor-mk01', modules: [{ name: 'sap-tree-mk02', count: 2 }] },
  };
  const plan = planner([{ item: 'vrauks', rate: 60 }], shipped, settings, { made: ['water-barrel', 'cocoon', 'saps'], selections, site });
  const out = bands(plan.chainOf(plan.goalsFor(52)).entries, shipped, settings, site);
  assert.ok(out?.block, out?.failure?.message);
  const { block } = out;
  assert.equal(block.entities.filter(e => e.kind === 'building' && e.recipe === 'vrauks-2').length, 52);
  // Incubators in Parts of two rows, paddocks of one.
  const rowsOf = sb => new Set(block.entities.filter(e => e.kind === 'building' && e.subBlock === sb.index).map(e => e.y)).size;
  assert.ok(block.subBlocks.filter(sb => sb.item === 'cocoon').every(sb => rowsOf(sb) === 2));
  assert.ok(block.subBlocks.filter(sb => sb.item === 'vrauks').every(sb => rowsOf(sb) === 1));
  // A line from producers feeds several Parts, each through a splitter on it.
  const fanned = block.routes.filter(r => r.fanOut);
  assert.ok(fanned.length, 'a Fan-out from producers');
  for (const trunk of fanned) {
    for (const id of trunk.fanOut) assert.equal(block.routes[id].pieces[0].kind, 'splitter');
  }
  assertValid(block, shipped, settings);
  assertInside(block);
  assert.equal(simulate(block).starvation.length, 0);
});

test('a search for a layout without Starvation ends as soon as a Sub-Block cannot be designed without', () => {
  // Inserters an eighth as fast: no small-parts factory gets its 900 bolts a minute.
  const slow = { ...pyCatalog, inserters: Object.fromEntries(Object.entries(pyCatalog.inserters).map(([k, v]) => [k, { ...v, rotationSpeed: v.rotationSpeed / 8 }])) };
  const { entries } = expandChain([{ item: 'small-parts-01', rate: 600 }], slow, { made: pyItems.slice(1), selections: pySelections });
  const site = siteOf({ area: { x: 0, y: 0, w: 80, h: 80 }, fixtures: [] }, 2);
  let designed = false;
  for (const precheck of [false, true]) {
    const step = search(entries, slow, logistics, { site, perfect: true, precheck, designed: () => { designed = true; } }).next();
    assert.equal(step.done, true);
    const value = /** @type {any} */ (step.value);
    assert.equal(value.starves, true);
    assert.equal(value.tried, 0);
    assert.match(value.failure.message, /every design starves/);
  }
  assert.equal(designed, false);
  // Without `perfect`, the search builds what it can.
  assert.equal(search(entries, slow, logistics, { site, maxCandidates: 1 }).next().done, false);
});

// The same slow inserters: no small-parts factory without Starvation, so Maximize lays out ones
// that starve and keeps the one that delivers most (each Sub-Block short of an input running as
// much slower), saying how much (ADR 0057).
// (Inserters 64 times slower: with 8 a tenth of a machine fit without Starvation once Filling went below a quarter, ADR 0135.)
test('Maximize where nothing fits without Starvation: the layout that starves and delivers most', () => {
  const slow = { ...pyCatalog, inserters: Object.fromEntries(Object.entries(pyCatalog.inserters).map(([k, v]) => [k, { ...v, rotationSpeed: v.rotationSpeed / 64 }])) };
  const site = siteOf({ area: { x: 0, y: 0, w: 80, h: 80 }, fixtures: [] }, 2);
  const run = maximize([{ item: 'small-parts-01', rate: 600 }], slow, logistics, { made: pyItems.slice(1), selections: pySelections, site, maxCandidates: 4, annexes: false });
  let step, found = null;
  for (step = run.next(); !step.done; step = run.next()) if (step.value.type === 'best') found = step.value;
  assert.ok(found, 'nothing laid out');
  const result = /** @type {any} */ (step.value);
  assert.ok(result.delivered > 0 && result.delivered < result.rate, `${result.delivered} of ${result.rate}`);
  assert.equal(found.delivered, result.delivered);
  assert.ok(simulate(found.block).starvation.length > 0);
  assert.ok(Math.abs(throughput(found.block).delivered('small-parts-01') - result.delivered) < 0.01);
  // Without: nothing.
  const strict = maximize([{ item: 'small-parts-01', rate: 600 }], slow, logistics, { made: pyItems.slice(1), selections: pySelections, site, maxCandidates: 4, annexes: false, starving: false });
  let last;
  for (last = strict.next(); !last.done; last = strict.next()) assert.notEqual(last.value.type, 'best');
  assert.equal(/** @type {any} */ (last.value).machines, 0);
});

test('the recipe index is built once per catalog', () => {
  assert.equal(recipeOptions(pyCatalog), recipeOptions(pyCatalog));
});

// In an Annex's City Block (ADR 0032) the room is where one of the first Goal's machines fits with
// a tile round it: of 20 x 20 inside the Buffer, built over all but a free 10 x 10 and a sliver 3
// wide, the 10 x 10 only.
test("An Annex's room: only the stretches one of its machines fits in with a tile round it", () => {
  const size = pyCatalog.buildings['automated-factory-mk01'].size;
  assert.ok(Math.max(size.w, size.h) + 2 <= 10 && Math.max(size.w, size.h) + 2 > 3);
  const built = [{ name: 'built', kind: 'fixture', x: 1, y: 11, w: 20, h: 10 }, { name: 'built', kind: 'fixture', x: 11, y: 1, w: 3, h: 10 }, { name: 'built', kind: 'fixture', x: 17, y: 1, w: 4, h: 10 }];
  const site = { ...siteOf({ area: { x: 0, y: 0, w: 22, h: 22 }, fixtures: built }, 1), annex: true };
  const plan = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { made: pyItems.slice(1), selections: pySelections, site });
  assert.equal(plan.room, 100);
});

// An Annex fills whole machines, one more at least (ADR 0032), but still up to its cap.
test('Filling in an Annex: one machine more at least, and the cap', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 116, h: 116 }, fixtures: [] }, 2);
  const tries = (least, cap) => {
    const plan = planner([{ item: 'small-parts-01', rate: 600 }], pyCatalog, logistics, { made: pyItems.slice(1), selections: pySelections, site, least });
    const first = plan.next();
    if (cap !== undefined) plan.cap(first + cap);
    plan.record(first, { block: {}, placed: Math.round(0.95 * plan.room), designed: null, tried: 1 });
    const tried = [];
    for (let n = plan.next(); n !== null; n = plan.next()) {
      tried.push(n - first);
      plan.record(n, { block: null, starves: false, designed: null, tried: 1 });
    }
    return tried;
  };
  assert.ok(tries(undefined).some(m => m < 1), JSON.stringify(tries(undefined)));
  assert.ok(tries(1).every(m => m >= 1 && Number.isInteger(m)), JSON.stringify(tries(1)));
  assert.deepEqual(tries(1, 0.5), [0.5]);
});

// Spare machines (ADR 0048): 8 Py washers making sand take 3600 soil a minute, 450 each, which
// 30 soil extractors make exactly; on 5 belts of 6 extractors each brings 720, which runs of
// washers taking 450 each never use up, so every design of the extractors starves. The try is
// made again with 2 extractors more, and fits.
test('Spare machines: a producer whose every design starves a little gets a few machines more', () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const site = siteOf({ area: { x: 0, y: 0, w: 100, h: 100 }, fixtures: [] }, 2);
  const selections = { sand: { recipe: 'soil-washing', building: 'washer' }, soil: { recipe: 'soil', building: 'soil-extractor-mk01' }, water: { recipe: 'offshore-water', building: 'offshore-pump' } };
  const plan = planner([{ item: 'sand', rate: 1200 }], shipped, logistics, { made: ['soil', 'water'], selections, site });
  const { block, failure } = attempt(plan, 8, { site, budgetMs: 60000, unsorted: true });
  assert.ok(block, failure?.message);
  const count = item => block.subBlocks.find(sb => sb.item === item).count;
  assert.equal(count('sand'), 8);
  assert.ok(count('soil') > 30 && count('soil') <= 33, String(count('soil')));
  assertValid(block, shipped, logistics);
  assert.deepEqual(simulate(block).starvation, []);
});

// Py titanium plate with its byproducts processed: 21 Sub-Blocks. Every way of them in columns,
// each up to two further west, is some 10^10: Layers weighed them all and never returned. It
// weighs at most 3^10 (ADR 0055).
test('Layers weighs a bounded number of ways: Py titanium plate\'s 21 Sub-Blocks in a 236 × 236 City Block', () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const { made, selections, uses } = JSON.parse(readFileSync(new URL('./fixtures/titanium-plate-uses.json', import.meta.url), 'utf8'));
  const site = siteOf({ area: { x: 0, y: 0, w: 236, h: 236 }, fixtures: [] }, 4);
  const py = { belt: 'transport-belt', pipe: 'niobium-pipe-to-ground', plainPipe: 'niobium-pipe', pole: 'medium-electric-pole', inserter: 'fast-inserter', longInserter: 'long-handed-inserter', fuel: 'coal', liquidFuel: 'natural-gas', rightAngle: true, handSize: 1, mixedOutputs: true };
  const plan = planner([{ item: 'titanium-plate', rate: 60 }], shipped, py, { ...slowest([{ item: 'titanium-plate', rate: 60 }], shipped, { made, selections, uses }), site });
  const started = Date.now();
  const { block, failure } = attempt(plan, 1, { site, budgetMs: 60000, unsorted: true });
  assert.ok(block, failure?.message);
  assert.ok(block.subBlocks.length >= 21);
  assert.ok(Date.now() - started < 120000);
  assertValid(block, shipped, py);
  assert.deepEqual(simulate(block).starvation, []);
});

// The Output Side (ADR 0069): the user chooses the edge the products leave across, up or down
// rather than right; the block runs west to east all the same, its belts to the train turning to
// that edge, the Goals standing against it (down: from the bottom up).
test('the Output Side: the belts to the train leave across the edge the user chose', () => {
  const site = siteOf({ area: { x: 0, y: 0, w: 60, h: 60 }, fixtures: [] }, 2);
  for (const [output, out] of /** @type {[string, number][]} */ ([['up', 0], ['down', 8]])) {
    let best = null;
    const run = search([asm2('electronic-circuit', 300), asm2('copper-cable', 900)], catalog, { ...logistics, output }, { seed: 1, maxCandidates: 12, site });
    for (let step = run.next(); !step.done; step = run.next()) best = step.value.block;
    assert.ok(best, output);
    assert.equal(best.out, out);
    for (const r of best.routes.filter(r => r.kind === 'belt' && r.sink === 'side-output')) {
      const last = r.pieces.at(-1);
      assert.equal(last.travel, out, `${output}: belt ${r.id} leaves heading ${last.travel}`);
      assert.equal(last.y, out === 0 ? best.bounds.y : best.bounds.y + best.bounds.h - 1);
    }
    assertValid(best, catalog, { ...logistics, output });
  }
});

// Py trits in a 118 × 118 City Block, four roboports and their big poles in it (ADR 0073): the
// setup as the page saved it, its planner and City Block.
async function tritsSetup() {
  const shipped = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  const setup = JSON.parse(readFileSync(new URL('./fixtures/trits-118.json', import.meta.url), 'utf8'));
  const site = siteOf(readCityBlock(await decodeBlueprint(setup.city.blueprint), shipped), setup.city.buffer);
  const { budget, ...py } = setup.logistics;
  const plan = planner(setup.goals, shipped, py, { made: setup.made, selections: setup.selections, uses: setup.uses, site });
  return { shipped, site, py, plan };
}

// Copies of 19 trits reefs (5 + 5 + 5 and a leftover copy of 4) on one trits-pup belt snaking
// through them all, the leftover copy too: each copy takes so little that one belt feeds every
// machine. Before, the leftover copy counted as a run of its own, and every design of copies
// starved 1.63/min (ADR 0073).
test('copies with a leftover copy chain on the belt snaking through them: Py trits reefs starve nothing', async () => {
  const { shipped, site, py, plan } = await tritsSetup();
  const ctx = context(plan.chainOf(plan.goalsFor(19)).entries, shipped, py, site);
  const reefs = ctx.plan.findIndex(sb => sb.item === 'trits');
  const copies = designStep(ctx, reefs, random(1), {}).map(designOf).filter(d => d?.copies);
  assert.ok(copies.length);
  for (const d of copies) assert.ok(d.trouble <= 1e-6, `${d.kinds.map(k => `${k.count} × ${k.module.area.w}×${k.module.area.h}`).join(' + ')} starves ${d.trouble}`);
});

// Bands with a fluid's Byproduct Use and a Recipe Loop (ADR 0073): 27 reefs in Parts in the three
// gaps between the roboports' rows, the four rcs making trits-pup a Part of one row sharing the
// tall gap with a Part of reefs below it (the rest of the Slot a Slot of its own), the wood-seeds
// factories beside that Part (the rest of its row the reefs'). The urea evaporator takes the
// waste-water of every Part (theirs joining the first one's pipe). (The trits the rcs take come
// by train: no choice of the reef Part feeding them closes the loop, Still in ADR 0073.)
test('Bands: Py trits at 27 reefs, trits-pup sharing a gap with reefs, waste-water to its Use', async () => {
  const { shipped, site, py, plan } = await tritsSetup();
  const out = bands(plan.chainOf(plan.goalsFor(27), {}, true).entries, shipped, py, site);
  assert.ok(out?.block, out?.failure?.message);
  const { block } = out;
  const reefs = block.subBlocks.filter(sb => sb.item === 'trits');
  assert.equal(reefs.reduce((sum, sb) => sum + sb.count, 0), 27);
  const pups = block.subBlocks.find(sb => sb.item === 'trits-pup');
  assert.ok(pups.part, 'trits-pup in a Part');
  const rowsOf = sb => block.entities.filter(e => e.kind === 'building' && e.subBlock === sb.index);
  const top = Math.min(...rowsOf(pups).map(e => e.y)), bottom = Math.max(...rowsOf(pups).map(e => e.y + e.h));
  assert.ok(reefs.some(sb => rowsOf(sb).every(e => e.y >= bottom && e.y - bottom < 30)), 'a Part of reefs right below the rcs');
  assert.ok(top >= 31 && bottom <= 87, 'the rcs in the tall gap');
  // Every Part's waste-water into the evaporator; nothing of it to the train.
  const urea = block.subBlocks.find(sb => sb.item === 'urea');
  const water = block.routes.filter(r => r.kind === 'pipe' && r.fluid === 'waste-water');
  assert.ok(water.some(r => r.consumers.includes(urea.index)));
  assert.ok(water.every(r => r.sink !== 'side-output'), 'no waste-water by train');
  assertValid(block, shipped, py);
  assert.deepEqual(simulate(block).starvation, []);
});
