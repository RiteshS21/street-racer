// node test.mjs [overpass.json lat lon]   With no arguments it uses a made-up grid town.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchTown, readRoads } from './overture.js';
import * as S from './sim.js';
import { addRun, courseOf, ghostAt, KEEP, lastEnds, readRuns } from './best.js';
import { VEHICLES } from './vehicles.js';
import { PbfWriter } from 'pbf';
import { createPacer, readPermalink, STYLES, tuned, WEATHER, writePermalink, daylight, sunAt } from './conditions.js';
import { createPolice, limitOf } from './police.js';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { createLoose, KINDS } from './knock.js';
import { createTraffic, drivesLeft, fetchFlow, flowAt, isSignalRoad, SIGNAL_CYCLE, signalAt, signalState } from './traffic.js';
import { createLand, cutToGround, shapeGround, slopeOf } from './land.js';
import { inPuddle, ridges, seaWaves } from './nature.js';
import { clipArea, createStream, split, REGION, SECTION } from './stream.js';
import * as THREE from 'three';
import {
  createPedestrians, SEATS, seatSeed,
  CHARACTER_FILES, classifyClip, indexCharacterClips, normalizeCharacterScene,
  loadCharacter, loadCharacters, clearCharacterCache, createCharacterInstance, makeCrowdGltfPool,
} from './people.js';

const [car] = VEHICLES, DT = 1 / 120, idle = { gas: 0, brake: 0, steer: 0, handbrake: false };
const run = (c, input, secs) => { for (let i = 0; i < secs * 120; i++) S.stepCar(c, { ...idle, ...input }, true, DT); return c; };

{ // straight line: quick, with stronger brakes and grip than a real car, because town streets are tight
  const c = S.newCar(0, 0, 0, car); let t = 0;
  while (c.vx < 100 / 3.6 && t < 20) { S.stepCar(c, { ...idle, gas: 1 }, true, DT); t += DT; }
  assert(t > 2.2 && t < 5, `0-100 took ${t}`);
  const z = c.z; while (c.vx > 0.5) S.stepCar(c, { ...idle, brake: 1 }, true, DT);
  assert(c.z - z > 15 && c.z - z < 30, `100-0 took ${c.z - z} m`);
  run(c, { brake: 1 }, 2); assert(c.vx < -3, 'reverses');
}
{ // cornering: turns the way you steer, within tyre grip, without spinning at full lock and full throttle
  const c = S.newCar(0, 0, 0, car); c.vx = 25; run(c, { gas: 1, steer: 1 }, 3);
  assert(c.r > 0.2 && Math.abs(c.ay) < 2.3 * S.G, `r ${c.r} ay ${c.ay}`);
  assert(Math.abs(c.vy / c.vx) < 0.35, 'no spin');
  const d = S.newCar(0, 0, 0, car); d.vx = 22; run(d, { steer: 1, handbrake: true }, 0.8);
  assert(Math.abs(Math.atan2(d.vy, d.vx)) > 0.3, 'handbrake slides');
}
{ // flat out with the turn key held, at 80 km/h, the car still gets round a street corner and does not slide
  const c = S.newCar(0, 0, 0, car); c.vx = 22; let t = 0, slide = 0;
  while (c.yaw < Math.PI / 2 && t < 3) { S.stepCar(c, { ...idle, gas: 1, steer: 1 }, true, DT); t += DT; slide = Math.max(slide, Math.abs(Math.atan2(c.vy - c.r * 1.3, c.vx))); }
  assert(t < 1.6 && c.z < 26 && slide < 0.09, `corner took ${t} s and ${c.z} m, slide ${slide}`);
}
for (const v of [14, 22, 32]) { // holding a turn settles near the grip limit without an early snap, and lets go promptly
  const c = S.newCar(0, 0, 0, car); c.vx = v; let peak = 0;
  for (let i = 0; i < 180; i++) { S.stepCar(c, { ...idle, steer: 1, gas: c.vx < v ? 1 : 0 }, true, DT); peak = Math.max(peak, c.r); }
  assert(c.r > 0.7 * 1.15 * S.G / v && peak < 1.35 * c.r, `at ${v} m/s: turn ${c.r}, peak ${peak}`);
  run(c, {}, 0.5); assert(Math.abs(c.r) < 0.05, `at ${v} m/s still turning at ${c.r}`);
}
{ // on a steep bank the car really moves at the speed on the dial, up as well as down
  for (const [slope, gas] of [[-1, 0], [0.61, 1]]) { const c = S.newCar(0, 0, 0, car); let z; for (let i = 0; i < 360; i++) { z = c.z; S.stepCar(c, { ...idle, gas }, false, DT, slope); } assert(c.vx > 1 && Math.abs((c.z - z) / DT - c.vx) < 0.2, `slope ${slope}: ${c.vx} m/s, really ${(c.z - z) / DT}`); }
}
assert.deepEqual([0, 59.94, 59.97, 119.96, 605].map(S.clock), ['0:00.0', '0:59.9', '1:00.0', '2:00.0', '10:05.0']);
{ // a 6 m/s wind raises a sea of about half a metre; mountains stay between flat and full height; some streets are wet, most are dry
  const high = 4 * Math.sqrt(seaWaves(6, 1e9).reduce((t, w) => t + w[2] ** 2 / 2, 0)); assert(high > 0.3 && high < 1.3, `waves of ${high} m`);
  let top = 0, wet = 0; for (let i = 0; i < 4000; i++) { const h = ridges(i * 37, i * -53); assert(h >= 0 && h <= 1); top = Math.max(top, h); wet += inPuddle(i * 3.7, i * 1.3); }
  assert(top > 0.5 && wet > 40 && wet < 800, `ridges to ${top}, ${wet} of 4000 wet`);
}
{ // walls stop the car
  const g = new S.SegmentGrid(); g.add([-50, 30], [50, 30]);
  const c = S.newCar(0, 0, 0, car);
  for (let i = 0; i < 1200; i++) { S.stepCar(c, { ...idle, gas: 1 }, true, DT); S.collideWalls(c, g); }
  assert(c.z < 30 && Number.isFinite(c.yaw));
}
for (const car of VEHICLES) { // with its nose square against a wall, gas and a steering key are enough to drive off along it
  const g = new S.SegmentGrid(); g.add([-90, 20], [90, 20]); const c = S.newCar(0, 0, 0, car); c.vx = 8; let t = 0;
  for (let i = 0; i < 360; i++) { S.stepCar(c, { ...idle, gas: 1 }, true, DT); S.collideWalls(c, g); }
  while (c.yaw < 1.2 && t < 5) { S.stepCar(c, { ...idle, gas: 1, steer: 1 }, true, DT); S.collideWalls(c, g, 1.5 * DT); t += DT; } assert(t < 2.5 && c.z < 20, `${car.id} needs ${t} s to turn away from a wall`);
  const d = S.newCar(0, 0, 0, car); d.vx = -8; t = 0; while (d.vx < 3 && t < 5) { S.stepCar(d, { ...idle, gas: 1 }, true, DT); t += DT; } assert(t < 1.3, `${car.id}: from reverse to forward in ${t} s`);
  const e = S.newCar(0, 0, 0, car); e.vx = 14; let slow = 99; while (Math.atan2(-e.vy, e.vx) < 0.9 && e.yaw < 1.6) S.stepCar(e, { ...idle, steer: 1, handbrake: true }, true, DT);
  const before = Math.hypot(e.vx, e.vy); for (let i = 0; i < 60; i++) { S.stepCar(e, { ...idle, gas: 1 }, true, DT); slow = Math.min(slow, Math.hypot(e.vx, e.vy)); } assert(slow > 0.7 * before && slow <= before + 0.2, `${car.id} leaves a handbrake turn at ${slow} of ${before} m/s`);
}
{ // a building with a courtyard arrives as a relation
  const g = [[0, 0], [0, 1e-4], [1e-4, 1e-4], [0, 0]].map(([lat, lon]) => ({ lat, lon }));
  assert.equal(S.parseMap({ elements: [{ type: 'relation', id: 1, tags: { building: 'yes' }, members: [{ ref: 2, role: 'outer', geometry: g }, { ref: 3, role: 'inner', geometry: g }] }] }, 0, 0).buildings.length, 1);
}
{ assert.equal(S.network([], 900), null); assert.deepEqual(S.parseMap({}, 0, 0).roads, []); }

{ // A quick tap only nudges the car, holding the key turns it properly, and with no key it lines up with the street.
  const turned = secs => { const c = S.newCar(0, 0, 0, car); c.vx = 25; run(c, { steer: 1 }, secs); run(c, {}, 0.5); return c.yaw; };
  assert(turned(0.1) < 0.05 && turned(0.8) > 0.25, `tap ${turned(0.1)}, hold ${turned(0.8)}`);
  const road = { length: 1000, pts: [], yaw: [], speed: [] }; for (let i = 0; i < 501; i++) { road.pts.push([0, i * S.STEP]); road.yaw.push(0); road.speed.push(30); }
  const c = S.newCar(0, 10, 0.2, car); c.vx = 20;
  for (let i = 0; i < 240; i++) S.stepCar(c, { ...idle, steer: S.followStreet(c, road, c.z) }, true, DT);
  assert(Math.abs(c.yaw) < 0.02, `still ${c.yaw} off the street`);
}
{ // Low buildings far from the route are dropped, tall ones stay on the skyline.
  const at = (x, h) => ({ h, pts: [[x, 0]] }), r = { pts: [[0, 0]] };
  assert.deepEqual(S.inView([at(50, 5), at(200, 5), at(200, 30), at(900, 30)], r).map(b => b.pts[0][0]), [50, 200]);
}
{ // One street crosses a tile edge and meets another mid-line: the pieces must join up.
  const street = (id, pts, joints, more) => ({ properties: { id, subtype: 'road', class: 'residential', connectors: JSON.stringify(joints.map(connector_id => ({ connector_id }))), ...more }, loadGeometry: () => [pts.map(([x, y]) => ({ x, y }))] });
  const layer = all => ({ length: all.length, feature: i => all[i] }), joint = (id, x, y) => ({ properties: { id }, loadGeometry: () => [[{ x, y }]] });
  const nodes = { next: 1, joints: new Map(), cuts: new Map() };
  const left = [...readRoads({ connector: layer([joint('j', 4000, 101)]), segment: layer([
    street('main', [[3900, 100], [4160, 100]], ['j']), street('side', [[4000, 101], [4000, 300]], ['j']),
    street('tube', [[0, 0], [9, 9]], [], { road_flags: '[{"values":["is_tunnel"]}]' })]) }, 0, 0, nodes)];
  const right = [...readRoads({ segment: layer([street('main', [[-64, 101], [200, 101]], ['j'])]) }, 1, 0, nodes)];
  assert.deepEqual(left.map(r => r.tags.tunnel), [undefined, undefined, 'yes'], 'tunnels are kept and marked');
  assert.deepEqual(left[0].pts.map(p => p.x), [3900, 4000, 4096]);
  assert.equal(left[0].ids[1], left[1].ids[0], 'side street joins the main one');
  assert.equal(left[0].ids[2], right[0].ids[0], 'street continues in the next tile');
  assert.equal(right[0].pts[0].x, 4096);
}
{ // Cutting the map into sections loses and repeats nothing.
  const long = pts => pts.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0);
  const size = pts => Math.abs(pts.reduce((sum, p, i) => { const q = pts[(i + 1) % pts.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const street = [[-900, -700], [130, 40], [130, 400], [980, 990]], lake = [[-600, -600], [600, -600], [0, 700]], house = [[300, 300], [310, 300], [310, 310]];
  const all = split({ roads: [{ pts: street, w: 7, type: 'residential', name: 'A' }], areas: [{ pts: lake, water: true }], trees: [[-1, -1], [0, 0]],
    buildings: [{ pts: house, h: 30 }, { pts: [[125, 200], [140, 200], [140, 210]], h: 9 }] }, -REGION, -REGION, 2 * REGION);
  assert.equal(all.length, (2 * REGION / SECTION) ** 2);
  const total = f => all.reduce((sum, s) => sum + f(s), 0);
  assert(Math.abs(total(s => s.roads.reduce((q, r) => q + long(r.pts), 0)) - long(street)) < 0.01, 'street length kept');
  assert(Math.abs(total(s => s.areas.reduce((q, a) => q + size(a.pts), 0)) - size(lake)) < 0.01, 'lake area kept');
  assert.equal(total(s => s.trees.length), 2);
  assert.equal(total(s => s.buildings.length), 1, 'the house stays, the one across the street goes');
  assert.equal(clipArea(lake, 5000, 5000, 100), null);
}
{ // A street narrows for a row of houses 4 m from its middle; the one house in its way goes, and so does one on a motorway.
  const house = (x, z) => ({ h: 5, pts: [[x, z], [x + 8, z], [x + 8, z + 8], [x, z + 8]] }), row = Array.from({ length: 20 }, (_, i) => house(4, 10 + i * 10));
  const one = (type, w, x, z, buildings) => split({ roads: [{ pts: [[x, z], [x, z + 200]], w, type, name: '' }], areas: [], trees: [], buildings }, 0, 0, REGION);
  const [town] = one('residential', 9.5, 0.01, 10, [...row, house(1, 100.5)]);
  assert(town.roads[0].w > 5.4 && town.roads[0].w < 8 && town.buildings.length === 20, `width ${town.roads[0].w}, ${town.buildings.length} houses`);
  const [far] = one('motorway', 14, 100, 10, [house(105, 50), house(110, 90)]);
  assert(far.roads[0].w === 14 && far.buildings.length === 1, `width ${far.roads[0].w}, ${far.buildings.length} houses`);
}
{ // A tunnel under a tall house leaves the house standing on a passage; a low one goes. The race never uses tunnels or access roads.
  const at = (x, h) => ({ h, pts: [[x, 40], [x + 20, 40], [x + 20, 60], [x, 60]] }), road = { pts: [[5, 50], [200, 50]], w: 7, type: 'primary', name: '', tunnel: true };
  const [s] = split({ roads: [road], areas: [], trees: [], buildings: [at(20, 20), at(100, 5), { h: 15, pts: [[150, 80], [160, 80], [160, 90]] }] }, 0, 0, REGION);
  assert.deepEqual(s.buildings.map(b => b.passage?.length), [1, undefined]);
  const long = { pts: [[0, 0], [400, 0]], ids: [1, 2], w: 7, type: 'residential' };
  assert(S.findRoute(S.network([long], 900)) && !S.network([{ ...long, type: 'service' }], 900) && !S.network([{ ...long, tunnel: true }], 900));
}
{ // The land: a plane rising to the east. Streets across the slope are level from side to side, neighbouring sections meet, missing data waits.
  const land = createLand(45, 7, async x => Float32Array.from({ length: 256 * 256 }, (_, i) => 4 * (x * 256 + (i & 255)) - 4 * 2127 * 256));
  assert(!land.ready(0, 0, 300)); await land.fetch(0, 0, 300); assert(land.ready(0, 0, 300));
  const natural = slopeOf(land.raw, 50, 50)[0]; assert(natural > 0.1 && natural < 0.2, `slope ${natural}`);
  const streets = new S.SegmentGrid(); streets.add([125, -50], [125, 300], { w: 7 }); streets.add([200, 249], [300, 249], { w: 7 });
  const make = (x, z) => { const g = shapeGround(land, streets, x, z, 250); let r; while (!(r = g.next()).done); return r.value.height; };
  const here = make(0, 0), next = make(250, 0);
  assert(Math.abs(here(128, 100) - here(122, 100)) < 0.08, 'street is level across'); assert(Math.abs(here(50, 100) - land.raw(50, 100)) < 0.01, 'open ground is untouched');
  for (let z = 0; z <= 250; z += 5) assert(Math.abs(here(250, z) - next(250, z)) < 1e-3, `step between sections at ${z}`);
  { // A wide street over rough ground: every piece lies on one ground triangle, and together they are as large as the street.
    const area = s => Math.abs(s.reduce((t, p, i) => { const q = s[(i + 1) % s.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    const rough = { raw: (x, z) => 9 * Math.sin(x / 9) * Math.cos(z / 7) }, g = shapeGround(rough, new S.SegmentGrid(), 0, 0, 250); let done; while (!(done = g.next()).done); const { height } = done.value;
    const shape = [[103, 41], [160, 90], [151, 100], [94, 51]], pieces = cutToGround(shape); assert(Math.abs(pieces.reduce((t, p) => t + area(p), 0) - area(shape)) < 1e-6);
    for (const p of pieces) { const mid = k => p.reduce((t, q) => t + (k === 2 ? height(q[0], q[1]) : q[k]), 0) / p.length; assert(Math.abs(mid(2) - height(mid(0), mid(1))) < 1e-3, 'road leaves the ground'); }
  }
  const broken = createLand(45, 7, async () => { throw new Error('test'); }), warn = console.warn; console.warn = () => {}; await broken.fetch(0, 0, 10); console.warn = warn;
  assert(!broken.ready(0, 0, 10)); broken.goFlat(); assert(broken.ready(0, 0, 10) && broken.raw(5, 5) === 0);
  const go = (slope, input, secs) => { const c = S.newCar(0, 0, 0, car); for (let i = 0; i < secs * 120; i++) S.stepCar(c, { ...idle, ...input }, true, DT, slope); return c.vx; };
  assert(go(0.3, { gas: 1 }, 3) < go(0, { gas: 1 }, 3) - 5 && go(0.3, { gas: 1 }, 3) > 5, 'climbs, but slower'); assert(Math.abs(go(0.3, {}, 3)) < 0.1, 'stays parked on a hill'); assert(go(0.5, { gas: 1 }, 4) > 3, 'gets up the steepest street');
  const left = (side, road) => { const c = S.newCar(0, 0, 0, car); for (let i = 0; i < 240; i++) S.stepCar(c, idle, road, DT, 0, side); return c.x; }; assert(left(1.2, false) < -3 && Math.abs(left(0.3, false)) < 1e-9 && Math.abs(left(1.2, true)) < 1e-9, 'slides off a bank, but not off a street');
}
{ // The grid finds exactly what is near, on both sides of zero, and forgets what is removed. Heights run on smoothly from one downloaded tile to the next.
  let n = 7; const rnd = () => (n = n * 16807 % 2147483647) / 2147483647, spot = () => [rnd() * 400 - 200, rnd() * 400 - 200], grid = new S.SegmentGrid(), all = Array.from({ length: 200 }, () => grid.add(spot(), spot())); for (const s of all.splice(0, 50)) grid.remove(s);
  for (let k = 0; k < 200; k++) { const [x, z] = spot(), r = rnd() * 40; assert.deepEqual(new Set(grid.near(x, z, r)), new Set(all.filter(s => S.distToSegment(x, z, s) < r))); }
  const land = createLand(45, 7, async (x, y) => Float32Array.from({ length: 65536 }, (_, i) => 100 + 80 * Math.sin((x * 256 + (i & 255)) / 5) * Math.cos((y * 256 + (i >> 8)) / 6))); await land.fetch(0, 0, 8000);
  for (const [dx, dz] of [[1, 0], [0, 1]]) for (let d = -7000, before = land.raw(-7000 * dx, -7000 * dz); d < 7000; d++) { const h = land.raw(d * dx, d * dz); assert(Math.abs(h - before) < 1, `a step of ${h - before} m in the land at ${d}`); before = h; }
}
{ // Driving 6 km in a straight line: there is always map under the car, old sections go, and a failed download is tried again.
  const empty = { roads: [], areas: [], trees: [], buildings: [] }, live = new Set(); let calls = 0, clock = 0;
  const real = performance.now; performance.now = () => clock;
  const stream = createStream(split(empty, -REGION, -REGION, 2 * REGION), {
    ask: async (x, z) => { if (++calls === 3) throw new Error('test: download fails once'); return split(empty, x, z, REGION); },
    build: function* (s) { yield; live.add(s.key); return s.key; }, drop: key => live.delete(key) });
  const warn = console.warn; console.warn = () => {};
  for (let z = 0; z < 6000; z += 10) { clock += 200; stream.update(10, z, 10, z + 100, 0); stream.update(10, z, 10, z + 100, Infinity); await new Promise(setImmediate); assert(stream.ready(10, z), `no map at ${z} m`); }
  console.warn = warn; performance.now = real;
  assert(calls > 10 && live.size === stream.built.size && live.size < 60 && !live.has('0,0'), `${live.size} sections loaded`);
}
for (const { id, long, wide, tall, lamps: [f, b] } of VEHICLES) assert([f, b].every(([x, y]) => x <= wide / 2 && y < tall) && f[2] > 0 && f[2] < long / 2 + 0.05 && b[2] < 0 && b[2] > -long / 2 - 0.05, `lamps of ${id}`);
for (const car of VEHICLES) { // every vehicle gets close to its top speed and no further, stops, turns without spinning or falling over its own wheels, and climbs
  const c = S.newCar(0, 0, 0, car); run(c, { gas: 1 }, 150); assert(c.vx > 0.93 * car.top && c.vx < 1.02 * car.top, `${car.id} reaches ${c.vx * 3.6} km/h`);
  const z = c.z; let t = 0; while (c.vx > 0.5 && t < 20) { S.stepCar(c, { ...idle, brake: 1 }, true, DT); t += DT; } assert(c.z - z < car.top ** 2 / (1.3 * car.grip * S.G), `${car.id} needs ${c.z - z} m to stop`);
  const d = S.newCar(0, 0, 0, car); d.vx = 11; run(d, { gas: 1, steer: 1 }, 2); assert(d.r > 0.25 && Math.abs(d.vy / d.vx) < 0.4 && Number.isFinite(d.x), `${car.id} turns at ${d.r}`);
  const e = S.newCar(0, 0, 0, car); for (let i = 0; i < 600; i++) S.stepCar(e, { ...idle, gas: 1 }, true, DT, 0.25); assert(e.vx > 2, `${car.id} climbs at ${e.vx}`);
  const w = new S.SegmentGrid(); w.add([-50, 40], [50, 40]); const f = S.newCar(0, 0, 0, car); f.vx = 12; for (let i = 0; i < 700; i++) { S.stepCar(f, { ...idle, gas: 1 }, true, DT); S.collideWalls(f, w); } assert(f.z < 40 - car.long / 2 + 1.2 && f.z > 15, `${car.id} is at ${f.z}`);
}
{ // a scooter that runs into a standing lorry stops; a lorry that runs into a scooter does not
  const crash = (a, b) => { const [p, q] = [a, b].map(id => VEHICLES.find(v => v.id === id)), c = S.newCar(0, 0, 0, p), t = { spec: q, x: 0.1, z: (p.long + q.long) / 2 + 1, yaw: 0, v: 0, kx: 0, kz: 0, kr: 0 }; c.vx = 10; for (let i = 0; i < 60; i++) { S.stepCar(c, idle, true, DT); S.collideTraffic(c, t); } return [c.vx, t.kz]; };
  const [scooter, still] = crash('scooter', 'truck'), [lorry, thrown] = crash('truck', 'scooter');
  assert(scooter < 1 && still < 0.4 && lorry > 8.5 && thrown > 8, `${[scooter, still, lorry, thrown]}`);
}
{ // traffic: keeps to its side and to one-way streets, slows with live speeds, stops for a parked player and drives on afterwards
  const grid = new S.SegmentGrid(), line = (a, b, more) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25), at = k => [S.lerp(a[0], b[0], k / n), S.lerp(a[1], b[1], k / n)]; for (let k = 0; k < n; k++) grid.add(at(k), at(k + 1), { w: 9, type: 'residential', oneway: 0, ...more }); };
  for (let i = -4; i <= 4; i++) { line([i * 100, -400], [i * 100, 400], { oneway: i === 1 ? 1 : 0 }); line([-400, i * 100], [400, i * 100]); }
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, me = { x: 50, z: 50, yaw: 0, v: 0, spec: car }, traffic = createTraffic(grid, { left: true, count: 40, busy: 1, rnd }); traffic.fill(me);
  assert(traffic.all.length > 30, `${traffic.all.length} vehicles`);
  const mean = secs => { let sum = 0, n = 0; for (let i = 0; i < secs * 30; i++) { traffic.step(1 / 30, me, [me]); for (const t of traffic.all) { sum += t.v; n++; } } return sum / n; };
  const free = mean(40); assert(free > 4, `free speed ${free}`); let side = 0, n = 0, wrong = 0, off = 0;
  for (let i = 0; i < 300; i++) { traffic.step(1 / 30, me, [me]); for (const t of traffic.all) { let d = 99; for (const s of grid.near(t.x, t.z, 15)) d = Math.min(d, S.distToSegment(t.x, t.z, s)); n++; off += d > 5; const mid = Math.abs(((t.x % 100) + 100) % 100 - 50) < 35 ? null : t; if (mid && Math.abs(Math.sin(t.yaw)) < 0.05) { const lane = (t.x - Math.round(t.x / 100) * 100) * Math.cos(t.yaw); if (Math.round(t.x / 100) === 1) wrong += Math.cos(t.yaw) < 0; else side += lane > 0 ? 1 : -1; } } }
  assert(off / n < 0.03 && wrong === 0 && side > 100, `off the street ${off / n}, wrong way ${wrong}, side ${side}`);
  const jam = new S.SegmentGrid(); for (let i = -5; i <= 5; i++) { jam.add([i * 100, -500], [i * 100, 500], { level: 0.2 }); jam.add([-500, i * 100], [500, i * 100], { level: 0.2 }); }
  traffic.flow = { grid: jam, x: 0, z: 0, lines: 22 }; for (const t of traffic.all) t.checked = null; const slow = mean(20); assert(slow < free * 0.5, `in a jam ${slow}, free ${free}`);
  traffic.flow = null; const t = traffic.all.find(t => Math.hypot(t.x, t.z) < 300), block = { x: t.x + Math.sin(t.yaw) * 14, z: t.z + Math.cos(t.yaw) * 14, yaw: t.yaw, v: 0, spec: car }; traffic.all.splice(0, 99, t); traffic.share = 0; t.checked = null; block.spec = { ...car, wide: 12 }; for (let i = 0; i < 300; i++) { traffic.step(1 / 30, block, [block]); } assert(traffic.hoots.length, 'nobody hoots'); assert(t.v < 0.3 && Math.hypot(t.x - block.x, t.z - block.z) > (t.spec.long + car.long) / 2 - 0.2, `ran into the player: ${t.v} m/s, ${Math.hypot(t.x - block.x, t.z - block.z)} m`);
  // Goes round a player who leaves room, makes way for the horn and for someone who comes at it, and two that meet at a crossing do not touch.
  const cross = w => { const road = new S.SegmentGrid(); for (let k = -30; k < 30; k++) for (const x of [0, 1]) road.add(x ? [k * 20, 0] : [0, k * 20], x ? [k * 20 + 20, 0] : [0, k * 20 + 20], { w, type: 'residential', oneway: 0 }); return road; }, wideRoad = cross(9);
  const meet = (racer, secs, others = [], road = wideRoad) => { const T = createTraffic(road, { left: true, count: 0, busy: 1, rnd: () => 0.5 }), put = (axis, z, id) => { const s = [...road.near(axis ? z + 5 : 0, axis ? 0 : z + 5, 1)][0], spec = VEHICLES.find(v => v.id === id); return { spec, side: 1, path: [{ s, dir: 1, long: 20, yaw: axis ? Math.PI / 2 : 0 }], along: 5, x: axis ? z + 5 : 2.2, z: axis ? -2.2 : z + 5, yaw: axis ? Math.PI / 2 : 0, v: 8, off: 0, lead: 0, kx: 0, kz: 0, kr: 0, spin: 0, stuck: 0, pass: 0, held: 0, tight: 0, bold: 1, look: 0.5 }; };
    const a = put(0, -200, 'sedan'), least = { d: 99, x: 0, a }; T.all.push(a, ...others.map(o => put(...o)));
    for (let i = 0; i < secs * 30; i++) { T.step(1 / 30, racer ?? me, racer ? [racer] : []); if (racer) { racer.z += racer.v * Math.cos(racer.yaw) / 30; if (racer.horn) racer.z = a.z - 12; } for (const o of racer ? [racer] : T.all.slice(1)) least.d = Math.min(least.d, Math.max(Math.abs(o.x - a.x) - (o.spec.wide + a.spec.wide) / 2, Math.abs(o.z - a.z) - (o.spec.long + a.spec.long) / 2)); least.x = Math.max(least.x, a.x); least.all = T.all; } return least; };
  const past = meet({ x: 2.2, z: -160, yaw: 0, v: 0, spec: car }, 15); assert(past.d > 0 && past.a.z > -150, `round the player: ${past.d} m, at ${past.a.z}`);
  const tight = meet({ x: 0, z: -160, yaw: 0, v: 0, spec: car }, 25, [], cross(5.5)); assert(tight.a.z > -150 && tight.d > -0.15, `held up in a narrow street: at ${tight.a.z}, ${tight.d} m`); // the boxes here do not turn with the car
  const horn = meet({ x: 2.2, z: -210, yaw: 0, v: 8, spec: car, horn: true }, 4); assert(horn.x > 3.2, `makes way to ${horn.x} m`); const quiet = meet({ x: 2.2, z: -210, yaw: 0, v: 8, spec: car }, 4); assert(quiet.x < 2.6, `keeps its lane at ${quiet.x} m`);
  const met = meet({ x: 1.2, z: -145, yaw: Math.PI, v: 12, spec: car }, 4); assert(met.d > 0, `touches one who comes at it: ${met.d} m`);
  const crossing = meet(null, 40, [[1, -200, 'suv']]), [p, q] = crossing.all; assert(Math.hypot(p.x, p.z) > 20 && Math.hypot(q.x, q.z) > 20 && crossing.d > -0.1, `at the crossing: ${crossing.d} m`);
  assert(drivesLeft(28.6, 77.2) && drivesLeft(12.9, 77.6) && drivesLeft(51.5, -0.1) && !drivesLeft(43.7, 7.4) && !drivesLeft(48.9, 2.3) && !drivesLeft(40.7, -74));
}
{ // a TomTom tile, written here byte by byte as their format describes: one slow street through the middle of the tile, driven on the left
  const lat = 25.45, lon = 81.84, n = 2 ** 14, x = Math.floor((lon + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n), zig = v => (v << 1) ^ (v >> 31), pbf = new PbfWriter();
  pbf.writeMessage(3, (_, p) => { p.writeVarintField(15, 2); p.writeStringField(1, 'Traffic flow');
    p.writeMessage(2, (_, f) => { f.writePackedVarint(2, [0, 0, 1, 1]); f.writeVarintField(3, 2); f.writePackedVarint(4, [9, zig(0), zig(2048), 10, zig(4096), zig(0)]); });
    p.writeStringField(3, 'traffic_level'); p.writeStringField(3, 'left_hand_traffic'); p.writeMessage(4, (_, v) => v.writeDoubleField(3, 0.25)); p.writeMessage(4, (_, v) => v.writeBooleanField(7, true)); p.writeVarintField(5, 4096); });
  const tile = pbf.finish(), real = globalThis.fetch, asked = []; globalThis.fetch = async url => { asked.push(url); return url.includes(`/${x}/${y}.pbf`) ? new Response(tile) : new Response(new Uint8Array()); };
  const flow = await fetchFlow(lat, lon, 'a&b'); globalThis.fetch = async () => new Response('', { status: 403 }); await assert.rejects(fetchFlow(lat, lon, 'x'), { status: 403 }); globalThis.fetch = real;
  const mid = 180 / Math.PI * Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))), found = flowAt({ ...flow, x: 0, z: 0 }, 0, (lat - mid) * 110540 + 3, Math.PI / 2);
  assert(flow.lines === 1 && flow.left === true && found?.level === 0.25 && !found.closed && asked[0].endsWith('key=a%26b'), JSON.stringify([flow.lines, found]));
}
if (process.argv[2] === 'live') {
  const town = S.parseMap(await fetchTown(43.735, 7.421, 900, AbortSignal.timeout(30000)), 43.735, 7.421), route = S.findRoute(S.network(town.roads, 900));
  assert(town.buildings.length > 1500 && town.areas.some(a => a.water) && town.trees.length > 50 && route?.length > 1500);
  console.log(`ok  live map: ${town.buildings.length} buildings, ${town.roads.length} streets, route ${route.length} m in Monaco`); process.exit();
}

let osm, lat = 50, lon = 8;
if (process.argv[2]) { osm = JSON.parse(readFileSync(process.argv[2])); lat = +process.argv[3]; lon = +process.argv[4]; }
else {
  const elements = [], at = (i, j) => ({ lat: lat + i * 0.001, lon: lon + j * 0.0015 });
  for (let i = -6; i <= 6; i++) for (const flip of [0, 1]) {
    const ks = [...Array(13).keys()].map(k => k - 6);
    elements.push({ type: 'way', id: i * 2 + flip, tags: { highway: 'residential', name: 'Test St' },
      nodes: ks.map(k => flip ? k * 100 + i : i * 100 + k), geometry: ks.map(k => flip ? at(k, i) : at(i, k)) });
  }
  osm = { elements };
}
const map = S.parseMap(osm, lat, lon), net = S.network(map.roads, 900), route = S.findRoute(net);
{ // best runs: the course is found again from another spot nearby, a slower run does not replace a better one, and the list stays short
  const here = { latitude: lat, longitude: lon }, there = { latitude: lat + 0.0003, longitude: lon - 0.0002 }, net2 = S.network(S.parseMap(osm, there.latitude, there.longitude).roads, 900), course = courseOf(route, net, here);
  const ends = lastEnds([['elsewhere-1|bus', 9, []], [`${course}|car`, 9, []]], net2, there); assert(ends, 'the course is not found again'); assert.equal(courseOf(S.routeBetween(net2, ...ends), net2, there), course);
  assert.equal(lastEnds([['1-2|car', 9, []]], net, here), undefined); assert(/^\w{1,7}-\w{1,7}$/.test(course), course);
  let list = addRun([['b', 5, []]], ['a', 60, [0]]); list = addRun(list, ['a', 70, [1]]); assert.deepEqual(list, [['a', 60, [0]], ['b', 5, []]]); assert.equal(addRun(list, ['b', 4, []])[0][1], 4);
  for (let i = 0; i < 99; i++) list = addRun(list, [`k${i}`, 1, []]); assert.equal(list.length, KEEP);
  assert.deepEqual([readRuns(''), readRuns('{'), readRuns('[1,null,["a"]]')], [[], [], []]); assert.deepEqual([0, 1.5, 9].map(t => ghostAt([0, 1, 2], t)), [0, 30, 40]);
}
assert(route && route.length > 250 && route.line <= 2602 && route.line <= route.length - 80);
const roads = new S.SegmentGrid(), walls = new S.SegmentGrid();
for (const r of map.roads) for (let i = 1; i < r.pts.length; i++) roads.add(r.pts[i - 1], r.pts[i], { w: r.w });
{ // a race between two chosen points: it starts and ends there, and nobody gets off the course
  const [a, b] = [route.pts[0], route.pts[route.line / S.STEP | 0]].map(p => S.nearestPoint(net, ...p)), chosen = S.routeBetween(net, b, a), away = (p, id) => Math.hypot(p[0] - net.pos.get(id)[0], p[1] - net.pos.get(id)[1]);
  assert(away(chosen.pts[0], b) < 3 && Math.abs(chosen.line - route.line) < 100 && (chosen.line < chosen.length - 81 || away(chosen.pts[chosen.line / S.STEP | 0], a) < 90) && S.routeBetween(net, a, a) === null);
  S.widenRoute(chosen, map.roads); assert(chosen.half.every(h => h > 4 && h < 14));
  // Gas held down and nothing else: runs wide in every bend, but never stays stuck at the edge.
  for (const car of VEHICLES) {
    const p = chosen.pts[0], c = S.newCar(...p, chosen.yaw[0], car); let at = 0, seen = 0, still = 0;
    for (let i = 0; at < chosen.line; i++) {
      S.stepCar(c, { gas: 1, brake: 0, steer: S.followStreet(c, chosen, at), handbrake: false }, true, DT); S.keepOnCourse(c, chosen, at, 1.5 * DT); at = S.advance(chosen, at, c.x, c.z).s;
      if (at > seen) { seen = at; still = i; }
      assert(i - still < 6 / DT, `${car.id} is stuck at ${at} m`);
    }
  }
  // With its nose square against the edge, gas and either steering key get a car moving again.
  let slowest = 0, stuck = 0, tries = 0;
  for (const car of VEHICLES) for (const at of [40, 150, 300]) for (const side of [-1, 1]) for (const steer of [-1, 0, 1]) {
    const p = S.routeAt(chosen, at), c = S.newCar(p.x, p.z, p.yaw + side * Math.PI / 2, car), step = (steer, turn) => { S.stepCar(c, { gas: 1, brake: 0, steer, handbrake: false }, true, DT); S.keepOnCourse(c, chosen, S.advance(chosen, at, c.x, c.z).s, turn, steer); };
    for (let i = 0; i < 360; i++) step(0, 0); let t = 0; while (Math.hypot(c.vx, c.vy) < 4 && t < 5) { step(steer, 1.5 * DT); t += DT; }
    slowest = Math.max(slowest, t); stuck += t > 3.5; tries++;
  }
  assert(!stuck, `${stuck} of ${tries} cars do not get away from the edge of the course within 3.5 s, slowest ${slowest} s`);
  for (const car of VEHICLES) for (const turn of [-1, 1]) {
    const p = S.routeAt(chosen, 60), c = S.newCar(p.x, p.z, p.yaw + turn * 1.2, car); let at = 60; c.vx = 25;
    for (let i = 0; i < 900; i++) {
      S.stepCar(c, { gas: 1, brake: 0, steer: 0, handbrake: false }, true, DT); S.keepOnCourse(c, chosen, at); const now = S.advance(chosen, at, c.x, c.z); at = now.s;
      assert(!now.off && S.onCourse(chosen, c.x, c.z, 0.5), `${car.id} left the course at ${at} m`);
    }
  }
}
// Weather and driving style change the vehicle: longer braking on snow, less power when calm, a tail that comes out when drifting.
{
  const brake = w => { const c = S.newCar(0, 0, 0, tuned(car, STYLES.normal, WEATHER[w])); c.vx = 25; while (c.vx > 0.5) S.stepCar(c, { gas: 0, brake: 1, steer: 0, handbrake: false }, true, DT); return c.z; };
  const [dry, wet, white] = ['sunny', 'rain', 'snow'].map(brake); assert(dry * 1.2 < wet && wet * 1.2 < white, `braking takes ${dry}, ${wet}, ${white} m`);
  const slide = style => { const c = S.newCar(0, 0, 0, tuned(car, STYLES[style], WEATHER.sunny)); let most = 0; c.vx = 16; for (let i = 0; i < 360; i++) { S.stepCar(c, { gas: 1, brake: 0, steer: 1, handbrake: false }, true, DT); most = Math.max(most, Math.abs(Math.atan2(c.vy, c.vx))); } assert(most < 1, `${style} spins: ${most}`); return most; };
  assert(slide('drift') > slide('normal') + 0.3, `drift ${slide('drift')}, normal ${slide('normal')}`);
  assert.equal(limitOf({ type: 'primary', limit: 0 }), 60); assert.equal(limitOf({ type: 'motorway_link', limit: 90 }), 90);
  const [mph] = S.parseMap({ elements: [{ type: 'way', tags: { highway: 'primary', maxspeed: '30 mph' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0.001, lon: 0 }] }] }, 0, 0).roads; assert.equal(mph.limit, 48);
}
// The police: what counts as an offence, and a chase along a real street that ends caught or away.
{
  const street = { ax: 0, az: 0, bx: 0, bz: 1000, w: 8, type: 'primary', limit: 50, oneway: 0 };
  const seen = (speed, x, yaw, road, secs = 6, hit = 0, other) => { const p = createPolice(new S.SegmentGrid(), () => false), me = S.newCar(x, 0, yaw, car); me.vx = speed; for (let t = 0; t < secs && !p.level; t += DT) { me.z += Math.cos(yaw) * speed * DT; p.step(DT, me, road, t ? 0 : hit, [], other); } return p.offences.map(o => o.kind).join(); };
  assert.equal(seen(13, -2, 0, street), '', 'right side, within the limit'); assert.equal(seen(20, -2, 0, street), 'fast'); assert.equal(seen(13, 2, 0, street), 'side');
  assert.equal(seen(13, 2, 0, { ...street, oneway: 1 }), '', 'either side of a one-way street'); assert.equal(seen(13, 2, Math.PI, { ...street, oneway: 1 }), 'against'); assert.equal(seen(13, -2, 0, street, 1, 5), 'crash');
  assert.equal(seen(13, -2, 0, street, 1, 5, { v: 8, yaw: Math.PI / 2 }), '', 'not to blame for one who drives across its way'); assert.equal(seen(13, -2, 0, street, 1, 5, { v: 8, yaw: 0 }), 'crash', 'but for running into the one in front');
  { const p = createPolice(new S.SegmentGrid(), () => false), me = S.newCar(-2, 0, 0, car), said = new Set(); me.vx = 20; p.report('crash', 'You hit another vehicle'); for (let t = 0; t < 12 && !p.offences.some(o => o.kind === 'fast'); t += DT) { p.step(DT, me, street, 0, []); said.add(p.warning); } assert([...said].some(w => w.startsWith('Slow down')), 'a chase warns before the next star too'); }
  const chase = (speed, stop) => {
    const p = createPolice(walls, () => false), me = S.newCar(...route.pts[0], route.yaw[0], car); let at = 0, t = 0, most = 0; p.report('fast', 'Speeding');
    for (; t < 90 && !p.caught && p.level; t += DT) {
      at = Math.min(at + (t < stop ? speed : 0) * DT, route.line); if (at >= route.line && !stop) break; const q = S.routeAt(route, at); Object.assign(me, { x: q.x, z: q.z, yaw: q.yaw, vx: t < stop && at < route.line ? speed : 0, vy: 0 });
      p.step(DT, me, null, 0, []); most = Math.max(most, p.cars.length); for (const c of p.cars) assert(Number.isFinite(c.x + c.z + c.vx));
    }
    return { p, t, most };
  };
  const slow = chase(14, 15); assert(slow.p.caught && slow.most > 0 && slow.t < 40, `not caught: ${slow.t} s, ${slow.most} cars`);
  const quick = chase(50, 90); assert(quick.p.caught || !quick.p.level, 'the chase must end'); console.log(`ok  police: caught ${(slow.t - 15).toFixed(1)} s after stopping; at 180 km/h: ${quick.p.news} after ${quick.t.toFixed(0)} s`);
  // Behind a sign with a lower limit there is time to brake, but not for ever. Beside an opposite one-way street nobody drives the wrong way.
  const sign = braking => { const p = createPolice(new S.SegmentGrid(), () => false), me = S.newCar(-2, 0, 0, car); me.vx = 90 / 3.6; for (let t = 0; t < 12 && !p.level; t += DT) { if (t > 2 && braking) me.vx = Math.max(50 / 3.6, me.vx - 3 * DT); p.step(DT, me, { ...street, limit: t < 1 ? 90 : 50 }, 0, []); } return p.level; };
  assert.equal(sign(true), 0); assert.equal(sign(false), 1);
  const twin = both => { const g = new S.SegmentGrid(), p = createPolice(new S.SegmentGrid(), () => false, g), s = g.add([0, 0], [0, 1000], { w: 11, type: 'primary', limit: 50, oneway: -1 }), me = S.newCar(4, 0, 0, car); if (both) g.add([7, 0], [7, 1000], { w: 11, type: 'primary', limit: 50, oneway: 1 }); me.vx = 13; for (let t = 0; t < 5; t += DT) { me.z += 13 * DT; p.step(DT, me, s, 0, []); } return p.level; };
  assert.equal(twin(true), 0); assert.equal(twin(false), 1);
  // Whoever drives into the other is to blame.
  const crash = (mine, theirs) => { const me = S.newCar(0, 0, 0, car), other = { x: 0, z: 4.4, yaw: Math.PI, v: theirs, kx: 0, kz: 0, kr: 0, spec: car }; me.vx = mine; S.collideTraffic(me, other); return [me.hit > 2, me.ownHit]; };
  assert.deepEqual(crash(12, 0), [true, true]); assert.deepEqual(crash(4, 12), [true, false]);
  // Three cars, none of which appears close by, come over a grid of streets; behind a wall the player gets away, and in the open does not.
  const g = new S.SegmentGrid(), fence = new S.SegmentGrid(); for (let i = -6; i <= 6; i++) for (let k = -6; k < 6; k++) { g.add([i * 80, k * 80], [i * 80, k * 80 + 80], { w: 8, type: 'residential', oneway: 0 }); g.add([k * 80, i * 80], [k * 80 + 80, i * 80], { w: 8, type: 'residential', oneway: 0 }); }
  for (const [a, b] of [[[-15, -15], [15, -15]], [[15, -15], [15, 15]], [[15, 15], [-15, 15]], [[-15, 15], [-15, -15]]]) fence.add([a[0] + 40, a[1] + 40], [b[0] + 40, b[1] + 40]);
  const p = createPolice(fence, () => false, g, () => { n = (n * 16807) % 2147483647; return n / 2147483647; }), me = S.newCar(0, -300, 0, car), roles = new Set(); let n = 7; p.report('fast', 'Speeding'); p.level = 3;
  for (let t = 0; t < 30 && roles.size < 3; t += DT) { const was = p.cars.length; me.vx = 8; me.z = -300 + 8 * t; p.step(DT, me, S.roadAt(g, me.x, me.z), 0, []); if (p.cars.length > was) { const c = p.cars.at(-1); roles.add(c.role); assert(Math.hypot(c.x - me.x, c.z - me.z) > 40, 'appears close by'); } }
  assert.equal(roles.size, 3); assert(p.seen); Object.assign(me, { vx: 0, x: 40, z: me.z < 0 ? me.z : 40 }); while (Math.abs(me.z - 40) > 40) { me.z += 40; p.step(DT, me, null, 0, []); } me.z = 40;
  for (let t = 0; t < 20 && p.level && !p.caught; t += DT) p.step(DT, me, null, 0, []); assert.equal(p.news, 'You got away');
}
// The sun: overhead places and times that can be looked up, and light that only grows as it climbs.
{
  const near = (a, b, by) => assert(Math.abs(a - b) < by, `${a} is not ${b}`), solstice = Date.UTC(2026, 5, 21, 11, 33);
  near(sunAt(43.7347, 7.4213, solstice).up, 90 - 43.7347 + 23.44, 0.1); near(Math.abs(sunAt(43.7347, 7.4213, solstice).from), 180, 1); near(sunAt(43.7347, 7.4213, solstice + 12 * 36e5).up, -(90 - 43.7347 - 23.44), 0.1);
  assert(sunAt(25.4, 81.8, Date.UTC(2026, 11, 21, 2)).from > 90, 'the sun rises in the south-east in winter'); assert(sunAt(-33.9, 151.2, Date.UTC(2026, 11, 21, 1)).up > 60, 'summer in Sydney');
  let last = 0; for (let up = -40; up <= 90; up += 0.5) { const { day, dark, night } = daylight(up); assert(day[1] >= last && day.every(v => v > 0 && v <= 1) && dark >= 0 && dark <= 1 && night >= 0 && night <= 1, `light at ${up}`); last = day[1]; }
  assert.deepEqual(daylight(28), { day: [1, 1, 1], sunny: [1, 1, 1], night: 0, dark: 0 });
  console.log('ok  sun and daylight');
}
// Loose things on a slope: a car throws what it hits, a wall stops it, everything comes to rest on the ground, and a new race puts it back.
{
  await RAPIER.init();
  const height = (x, z) => 0.06 * x + 0.02 * z, grid = new S.SegmentGrid(), wall = [grid, grid.add([-20, 60], [20, 60], {})], cones = [10, 13, 16, 19].map(z => ({ kind: 'cone', x: 0.6, z, yaw: 0 }));
  const section = { x: 0, z: 0, segments: [wall], loose: [...cones, { kind: 'bin', x: -0.5, z: 25, yaw: 0 }, { kind: 'sign', x: 0.3, z: 30, yaw: 0 }, { kind: 'bin', x: 8, z: 20, yaw: 1 }] };
  const loose = createLoose(height, grid), me = S.newCar(0, 0, 0, car); loose.step(DT * 2, [section], [me], me); loose.start(RAPIER);
  let hit = 0; const run = secs => { for (let t = 0; t < secs; t += DT * 2) { me.z += me.vx * DT * 2; hit += loose.step(DT * 2, [section], [me], me); } }, { items } = loose.known.get(section), moved = o => o.p.distanceTo(o.home.p);
  run(1); assert(items.every(o => moved(o) < 0.05), 'nothing moves by itself'); me.vx = 18; run(2.8); me.vx = 0; run(12);
  assert(items.slice(0, 6).every(o => moved(o) > 1), `not thrown: ${items.map(o => moved(o).toFixed(1))}`); assert(moved(items[6]) < 0.05, 'the bin at the side stays'); assert(hit >= 9 && hit <= 4 * 3 + 16 + 9, `hit ${hit} kg`);
  for (const o of items) { const up = o.p.y - height(o.p.x, o.p.z); assert(o.p.z < 60.5 || Math.abs(o.p.x) > 20, `${o.kind} went through the wall`); assert(up > 0.05 && up < 0.8 && !o.awake, `${o.kind} is ${up} m above the ground, awake ${o.awake}`); }
  loose.reset(); assert(items.every(o => moved(o) < 1e-6)); loose.step(DT, [], [me], me); assert.equal(loose.known.size, 0); assert(KINDS.bin.mass > KINDS.cone.mass);
  { // a bin knocked over the border rests there when the next section is unloaded
    const size = SECTION, one = { x: 0, z: 0, segments: [], loose: [{ kind: 'bin', x: size / 2 + 2, z: 0, yaw: 0 }] }, next = { x: size, z: 0, segments: [], loose: [] }, l = createLoose(() => 0, grid); l.start(RAPIER);
    for (let i = 0; i < 9; i++) l.step(1 / 30, [one, next], [me], me); const [bin] = l.known.get(one).items; bin.body.wakeUp();
    for (let i = 0; i < 90; i++) { l.step(1 / 30, [one], [me], me); assert(moved(bin) < 0.1, `it falls: ${moved(bin)} m`); } assert(!bin.awake);
  }
  console.log('ok  cones, bins and signs');
}
const kept = S.clearRoute(map.buildings, route), invented = S.inventBuildings({ ...map, buildings: kept }, route);
if (!process.argv[2]) assert(invented.length > 100, 'fills an unmapped town');
for (const b of invented) assert(b.pts.reduce((a, p, i) => a + p[0] * b.pts[(i + 1) % 4][1] - b.pts[(i + 1) % 4][0] * p[1], 0) > 0, 'walls face out');
for (const b of invented) for (const p of b.pts) for (const s of roads.near(...p, 12)) assert(S.distToSegment(...p, s) > s.w / 2 + 2, 'no invented building on a road');
kept.push(...invented);
for (const b of kept) b.pts.forEach((p, i) => walls.add(p, b.pts[(i + 1) % b.pts.length]));

// A simple driver must be able to finish the race against three rivals.
const c = S.newCar(route.pts[0][0], route.pts[0][1], route.yaw[0], car);
const rivals = [0.51, 0.57, 0.63].map((k, i) => S.newRival(20 - i * 6, i % 2 ? 1.6 : -1.6, k, car));
let s = 0, t = 0, onRoad = 0, n = 0, hits = 0; const done = [];
S.widenRoute(route, map.roads);
while ((s < route.line || rivals.some(a => a.v > 0 || a.time == null)) && t < 400) {
  const v = Math.hypot(c.vx, c.vy), look = S.routeAt(route, s + 5 + v * 0.35);
  const err = S.wrap(Math.atan2(look.x - c.x, look.z - c.z) - c.yaw), want = S.routeAt(route, s + v * 0.15).speed * 0.85;
  const road = !!S.roadAt(roads, c.x, c.z); onRoad += road; n++;
  c.hit = 0;
  S.stepCar(c, { gas: v < want && s < route.line ? 1 : 0, brake: v > want + 1.5 || (s >= route.line && v > 0.5) ? 1 : 0, steer: S.clamp(err * 3, -1, 1), handbrake: false }, road, DT);
  S.collideWalls(c, walls);
  const me = { s, lat: 0, v, spec: car, me: true };
  for (const a of rivals) { S.stepRival(a, route, [...rivals, me], DT); if (s < route.line) S.collideRival(c, a); if (a.s >= route.line && a.time == null) { S.parkRival(a, route, done.length, 1); done.push(a.time = t); } }
  if (c.hit > 3) hits++;
  s = S.advance(route, s, c.x, c.z).s; t += DT;
  assert(Number.isFinite(c.x + c.z + c.yaw + c.vx));
}
for (const [i, a] of rivals.entries()) for (const b of rivals.slice(i + 1)) assert(Math.abs(a.s - b.s) > a.spec.long && a.s > route.line && b.lat > 0.9, `rivals of ${rivals.map(a => [a.s, a.stop, a.v, a.lat])} parked at ${a.s} and ${b.s}`);
assert(s >= route.line, `driver stuck at ${s} of ${route.length}`);
console.log(`ok  route ${Math.round(route.line)} m, driver ${t.toFixed(1)} s, rivals ${done.map(x => x.toFixed(1))}, on road ${(100 * onRoad / n).toFixed(0)}%, hard hits ${hits}, buildings ${kept.length} (${invented.length} invented)`);
// Rivals: round a parked lorry and past one coming the other way, without touching anything, within the tyres' grip; a bump costs both sides speed.
{
  { const a = S.newRival(60, 0, 0.6, car), far = { s: 130, v: -5, lat: 0, spec: { ...car, wide: 5 } }; for (let i = 0; i < 3 / DT; i++, far.s += far.v * DT) S.stepRival(a, route, [a, far], DT); assert(a.s > 63, `does not set off because of something far away: at ${a.s}`); }
  const lorry = VEHICLES.find(v => v.id === 'truck'), pack = [0.5, 0.57, 0.64].map((k, i) => S.newRival(30 - i * 9, i % 2 ? 1.6 : -1.6, k, car)), wall = { s: 150, v: 0, lat: -1.8, spec: lorry }, coming = { s: 420, v: -9, lat: 1.8, spec: lorry };
  let t = 0, hard = 0, steps = 0;
  for (; pack.some(a => a.s < route.line) && t < 300; t += DT) {
    const others = [...pack, wall, coming]; coming.s += coming.v * DT;
    pack.forEach((a, i) => {
      const { yaw, v } = a; S.stepRival(a, route, others, DT); steps++; assert(a.v <= car.top && Number.isFinite(a.x + a.z + a.yaw));
      if (t > 0 && Math.abs(S.wrap(a.yaw - yaw)) / DT * v > car.grip * S.G) hard++;
      for (const o of others) assert(o === a || Math.abs(o.s - a.s) > (o.spec.long + car.long) / 2 - 0.5 || Math.abs(o.lat - a.lat) > (o.spec.wide + car.wide) / 2 - 0.2, `rival ${i} drives through something at ${a.s}, ${a.lat}`);
    });
  }
  assert(t < 300, `rivals stuck at ${pack.map(a => a.s)}`); assert(hard < steps * 0.02, `beyond the grip in ${hard} of ${steps} steps`);
  const a = S.newRival(100, 0, 0.6, car); S.stepRival(a, route, [a], 0); a.v = 10; const c = S.newCar(a.x - Math.sin(a.yaw) * 4, a.z - Math.cos(a.yaw) * 4, a.yaw, car); c.vx = 20; S.collideRival(c, a);
  assert(a.v > 14 && c.vx < 16, `a bump from behind: ${a.v}, ${c.vx}`);
  const seen = S.onRoute(route, [a], [{ x: a.x, z: a.z, yaw: a.yaw + Math.PI, v: 8, spec: car }]); assert(Math.abs(seen[0].s - 100) < 1.5 && seen[0].v < -7.9 && Math.abs(seen[0].lat) < 0.6, JSON.stringify(seen));
  // Knocked aside by a vehicle in the traffic it leaves neither that one nor the course, whichever side it is hit on.
  for (const side of [1, -1]) {
    const b = S.newRival(100, 0, 0.6, car), limit = route.half[50] - car.wide / 2 - 0.3; S.stepRival(b, route, [b], 0); b.lat = side * limit; b.v = 15; S.stepRival(b, route, [b], DT);
    const p = S.routeAt(route, b.s + 1, b.lat - side * 0.5), hit = { x: p.x, z: p.z, yaw: b.yaw + Math.PI, v: 8, kx: 0, kz: 0, kr: 0, spec: lorry };
    for (let i = 0; i < 60; i++) { S.stepRival(b, route, [b, ...S.onRoute(route, [b], [hit])], DT); assert(Math.abs(b.lat) < route.half[b.s / S.STEP | 0] - car.wide / 2 && b.v < 15, `knocked off the course: ${b.lat}, ${b.v}`); }
  }
  const off = S.newRival(20, 1.6, 0.6, car); while (off.s < 40) { S.stepRival(off, route, [off], DT); assert(off.lat === 1.6, `swerves off the grid: ${off.lat}`); }
  // Ahead of a slow player each rival eases off, the slowest most; level with the player or alone it does not.
  const after = (skill, me) => { const b = S.newRival(100, 0, skill, car); for (let i = 0; i < 1200; i++) S.stepRival(b, route, me == null ? [b] : [b, { s: b.s - me, lat: 9, v: b.v, spec: car, me: true }], DT); return b.s - 100; };
  const [slow, fast] = [0.51, 0.63].map(k => after(k, 100) / after(k)); assert(slow < fast && fast < 1 && slow > 0.75 && after(0.63, 100) > after(0.51, 100), `easing off: ${slow}, ${fast}`);
  console.log(`ok  rivals go round what is in the way, ${t.toFixed(0)} s`);
}
{ // Pedestrians stay on pavements (never teleporting across the road when reversing), dodge fast cars, and every vehicle has seated occupants.
  for (const v of VEHICLES) {
    const seats = SEATS[v.id]; assert(seats?.length >= 1, `${v.id} has seats`);
    if (!['rickshaw', 'scooter', 'motorcycle'].includes(v.id)) assert(seats.some(s => s.role === 'driver'), `${v.id} has a driver`);
    assert(seatSeed(0.37, 1) === seatSeed(0.37, 1) && seatSeed(0.37, 1) >= 0 && seatSeed(0.37, 1) < 1);
  }
  const pg = new S.SegmentGrid(), pw = new S.SegmentGrid();
  pg.add([0, -40], [0, 40], { w: 7, type: 'residential', tunnel: false });
  let rs = 12345; const rnd = () => ((rs = Math.imul(rs, 1664525) + 1013904223 >>> 0) / 4294967296);
  const peds = createPedestrians(pg, pw, { count: 16, rnd });
  const me = { x: 0, z: 0, yaw: 0, v: 0, spec: car };
  peds.fill(me); assert(peds.all.length >= 6, `spawned ${peds.all.length} pedestrians`);
  const signs = peds.all.map(p => Math.sign(p.x));
  for (let i = 0; i < 600; i++) peds.step(1 / 30, me, []);
  // Dead-end reversals must preserve which side of the road each pedestrian walks on.
  for (let i = 0; i < peds.all.length; i++) {
    assert(Math.abs(peds.all[i].x) > 4.0 && Math.abs(peds.all[i].x) < 6.0, `ped ${i} off pavement at x=${peds.all[i].x}`);
    assert.equal(Math.sign(peds.all[i].x), signs[i], `ped ${i} crossed road on reverse`);
  }
  // A fast car passing near a walker makes them flee/dodge outward.
  const target = peds.all[0], x0 = Math.abs(target.x);
  peds.step(0.2, { x: target.x, z: target.z - 2, yaw: 0, v: 18, spec: car }, [{ x: target.x, z: target.z - 2, yaw: 0, v: 18, spec: car }]);
  assert(target.flee > 0 && Math.abs(target.x) >= x0, `pedestrian dodges car: flee=${target.flee}, x=${target.x}`);
  // Race mode places spectators outside the course edge.
  const rpeds = createPedestrians(pg, pw, { count: 12, racing: true, route, rnd });
  rpeds.fill({ x: route.pts[10][0], z: route.pts[10][1], yaw: 0, v: 0, spec: car });
  assert(rpeds.all.some(p => p.mode === 'spectate'), 'race spawns spectators');
  console.log(`ok  pedestrians (${peds.all.length} walkers, ${rpeds.all.filter(p => p.mode === 'spectate').length} spectators) and vehicle seats`);
}
{ // Optional animated .glb character loader: clip classification, normalization, real skinned GLB parsing, transitions, crowd LOD pool, and fallback.
  for (const rel of [CHARACTER_FILES.animations, CHARACTER_FILES.player, CHARACTER_FILES.driver, CHARACTER_FILES.police, ...CHARACTER_FILES.crowd]) {
    assert(rel && readFileSync(rel).byteLength > 1000, `missing character asset: ${rel}`);
  }
  assert.equal(classifyClip('Armature|Idle'), 'idle');
  assert.equal(classifyClip('mixamo.com|Walk_Loop'), 'walk');
  assert.equal(classifyClip('Sprint'), 'run');
  assert.equal(classifyClip('Jump_Up'), 'jump');
  assert.equal(classifyClip('Hard_Landing'), 'land');
  assert.equal(classifyClip('Open_Door'), 'grab');
  assert.equal(classifyClip('Stumble_Hit'), 'stumble');
  assert.equal(classifyClip('Crowd_Cheer'), 'cheer');
  assert.equal(classifyClip('T-Pose'), null);
  assert.equal(classifyClip('BindPose'), null);

  const customClip = new THREE.AnimationClip('MyCustomStride', 1, []);
  const walkExact = new THREE.AnimationClip('Walk', 1, []);
  const walkSad = new THREE.AnimationClip('Walk_Sad', 1, []);
  const indexed = indexCharacterClips([walkSad, walkExact, customClip, new THREE.AnimationClip('T-Pose', 1, [])], { run: 'MyCustomStride' });
  assert.equal(indexed.walk, walkExact);
  assert.equal(indexed.run, customClip);
  assert.equal(indexed.idle, undefined);

  // Build a minimal valid binary glTF 2.0 (.glb) containing a 2-bone skinned triangle + Idle, Walk_Loop, Sprint, and T-Pose clips.
  const makeTestSkinnedGlb = () => {
    const pos = new Float32Array([-0.2, 0.5, 0, 0.2, 0.5, 0, 0, 2.5, 0]);
    const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const jnt = new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
    const wgt = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    const idx = new Uint16Array([0, 1, 2, 0]); // padded to 4-byte boundary
    const ibm = new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1,
    ]);
    const times = new Float32Array([0, 0.5, 1.0]);
    const qIdle = new Float32Array([0, 0, 0, 1, 0, 0, 0.02, 0.9998, 0, 0, 0, 1]);
    const qWalk = new Float32Array([0, 0, 0, 1, 0.2, 0, 0, 0.9798, 0, 0, 0, 1]);
    const qRun = new Float32Array([0, 0, 0, 1, 0.4, 0, 0, 0.9165, 0, 0, 0, 1]);
    const chunks = [pos, nrm, jnt, wgt, idx, ibm, times, qIdle, qWalk, qRun];
    let byteOffset = 0;
    const bufferViews = chunks.map(arr => {
      const view = { buffer: 0, byteOffset, byteLength: arr.byteLength };
      byteOffset += Math.ceil(arr.byteLength / 4) * 4;
      return view;
    });
    const bin = new Uint8Array(byteOffset);
    chunks.forEach((arr, i) => bin.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), bufferViews[i].byteOffset));
    const json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [
        { name: 'RootBone', children: [2], translation: [0, 0.5, 0] },
        { name: 'Body', mesh: 0, skin: 0 },
        { name: 'UpperBone', translation: [0, 1.0, 0] },
      ],
      skins: [{ joints: [0, 2], inverseBindMatrices: 5 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 4 }] }],
      animations: [
        { name: 'T-Pose', samplers: [{ input: 6, output: 7 }], channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] },
        { name: 'Armature|Idle', samplers: [{ input: 6, output: 7 }], channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] },
        { name: 'Walk_Loop', samplers: [{ input: 6, output: 8 }], channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] },
        { name: 'Sprint', samplers: [{ input: 6, output: 9 }], channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] },
      ],
      buffers: [{ byteLength: bin.byteLength }],
      bufferViews,
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.2, 0.5, 0], max: [0.2, 2.5, 0] },
        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 2, componentType: 5123, count: 3, type: 'VEC4' },
        { bufferView: 3, componentType: 5126, count: 3, type: 'VEC4' },
        { bufferView: 4, componentType: 5123, count: 3, type: 'SCALAR' },
        { bufferView: 5, componentType: 5126, count: 2, type: 'MAT4' },
        { bufferView: 6, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [1] },
        { bufferView: 7, componentType: 5126, count: 3, type: 'VEC4' },
        { bufferView: 8, componentType: 5126, count: 3, type: 'VEC4' },
        { bufferView: 9, componentType: 5126, count: 3, type: 'VEC4' },
      ],
    };
    const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
    const jsonPad = Math.ceil(jsonBytes.length / 4) * 4;
    const total = 12 + 8 + jsonPad + 8 + bin.byteLength;
    const out = new ArrayBuffer(total), dv = new DataView(out), u8 = new Uint8Array(out);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, jsonPad, true); dv.setUint32(16, 0x4E4F534A, true);
    u8.set(jsonBytes, 20); u8.fill(0x20, 20 + jsonBytes.length, 20 + jsonPad);
    dv.setUint32(20 + jsonPad, bin.byteLength, true); dv.setUint32(24 + jsonPad, 0x004E4942, true);
    u8.set(bin, 28 + jsonPad);
    return out;
  };

  const glb = makeTestSkinnedGlb();
  const asset = await loadCharacter(glb, { targetHeight: 1.75 });
  assert(Math.abs(asset.meta.height - 1.75) < 0.01, `normalized height ${asset.meta.height}`);
  const box = new THREE.Box3().setFromObject(asset.template);
  assert(Math.abs(box.min.y) < 0.02, `feet grounded at min.y=${box.min.y}`);
  assert(Math.abs((box.max.y - box.min.y) - 1.75) < 0.02, 'height matches targetHeight');
  let skinnedCount = 0;
  asset.template.traverse(o => { if (o.isSkinnedMesh) { skinnedCount++; assert.equal(o.frustumCulled, false); assert.equal(o.castShadow, true); } });
  assert.equal(skinnedCount, 1);
  assert.equal(asset.clips.idle.name, 'Armature|Idle');
  assert.equal(asset.clips.walk.name, 'Walk_Loop');
  assert.equal(asset.clips.run.name, 'Sprint');

  const inst = createCharacterInstance(asset);
  inst.update('idle', 0.05, 0);
  assert.equal(inst.activeKey, 'idle');
  assert.equal(inst.activeClip, 'Armature|Idle');
  inst.update('walk', 0.05, 2.0);
  assert.equal(inst.activeKey, 'walk');
  inst.update('run', 0.05, 4.5);
  assert.equal(inst.activeKey, 'run');
  inst.update('jump', 0.05, 0); // falls back to run when no jump clip exists
  assert.equal(inst.activeKey, 'run');
  inst.update('cheer', 0.05, 0); // falls back to idle when no cheer clip exists
  assert.equal(inst.activeKey, 'idle');
  inst.dispose();

  // Crowd LOD pool: chooses nearest non-umbrella pedestrians within nearDist up to nearLimit.
  const pool = makeCrowdGltfPool({ nearLimit: 2, nearDist: 30 });
  pool.setAssets([asset]);
  const flat = () => [0, 0, 0];
  const samplePeds = [
    { x: 0, z: 5, yaw: 0, speed: 1.4, phase: 0.4, umbrella: 1, height: 1, shirt: 0, skin: 0, build: 0 },
    { x: 0, z: 10, yaw: 0.2, speed: 0, mode: 'spectate', phase: 1.0, umbrella: -1, height: 1, shirt: 1, skin: 0, build: 0 },
    { x: 0, z: 14, yaw: 0, speed: 3.2, activity: 'jog', phase: 0.2, umbrella: -1, height: 1, shirt: 2, skin: 0, build: 0 },
    { x: 0, z: 50, yaw: 0, speed: 1.2, phase: 0.8, umbrella: -1, height: 1, shirt: 3, skin: 0, build: 0 },
  ];
  const drySlots = pool.update(samplePeds, flat, { x: 0, z: 0 }, 0, 0, 0.05);
  assert.equal(drySlots.size, 2);
  assert(drySlots.has(samplePeds[0]) && drySlots.has(samplePeds[1]) && !drySlots.has(samplePeds[3]));
  const wetSlots = pool.update(samplePeds, flat, { x: 0, z: 0 }, 0, 0.8, 0.05);
  assert.equal(wetSlots.size, 2);
  assert(!wetSlots.has(samplePeds[0]) && wetSlots.has(samplePeds[1]) && wetSlots.has(samplePeds[2]), 'rain keeps umbrella carrier on procedural rig');
  pool.dispose();

  // Bad URLs/buffers fail cleanly without poisoning the cache; loadCharacters resolves gracefully with fallback info.
  await assert.rejects(() => loadCharacter(new Uint8Array([1, 2, 3, 4])));
  const realFetch = globalThis.fetch, realWarn = console.warn;
  try {
    console.warn = () => {};
    globalThis.fetch = async url => (String(url).includes('ok.glb')
      ? new Response(glb, { status: 200 })
      : new Response('', { status: 404 }));
    const res = await loadCharacters({ player: 'https://test.invalid/ok.glb', driver: 'https://test.invalid/missing.glb', crowd: ['https://test.invalid/ok.glb'] });
    assert.equal(res.loaded.length, 2);
    assert.equal(res.failed.length, 1);
    assert(res.player && res.crowd.length === 1 && !res.driver);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    clearCharacterCache({ resetLoaded: true });
  }
  console.log('ok  GLB animated character loader, normalization, clip mapping, crowd pool, and fallback');
}

{ // Adaptive resolution pacer, URL permalinks, synchronized traffic signals, OSM building tags, and bench/bus-stop NPCs
  // 1) Pacer ignores isolated spikes, steps down on sustained slow frames, and recovers once fast.
  const pacer = createPacer({ most: () => 2, least: () => 0.75 });
  let t = 0, changed = 0;
  for (let i = 0; i < 60; i++) { t += i === 20 ? 120 : 16; if (pacer.step(t)) changed++; }
  assert.equal(changed, 0, 'single spike must not drop resolution');
  assert.equal(pacer.share, 1);
  // GPU-bound drop: 40 ms -> drops, then speeds up to 16 ms so pacer accepts the step.
  let dropped = false;
  for (let i = 0; i < 40; i++) { t += 40; if (pacer.step(t)) dropped = true; }
  assert(dropped && pacer.share < 1, `expected resolution step-down, got ${pacer.share}`);
  const lowShare = pacer.share;
  for (let i = 0; i < 80; i++) { t += 16; pacer.step(t); }
  assert(pacer.share >= lowShare, 'stays at least as sharp while fast');
  // Advance past retry backoff to verify sharpness recovery trial.
  t += 25000;
  let recovered = false;
  for (let i = 0; i < 80; i++) { t += 16; if (pacer.step(t)) recovered = true; }
  assert(recovered && pacer.share > lowShare, `expected sharpness recovery, got ${pacer.share} vs ${lowShare}`);
  // CPU-bound bailout: frame time stays 40 ms despite 2 drops -> reverts to 1 and pauses.
  pacer.reset(); t = 0;
  for (let step = 0; step < 3; step++) for (let i = 0; i < 40; i++) { t += 40; pacer.step(t); }
  assert.equal(pacer.share, 1, 'CPU-bound stall should revert pixel ratio instead of blurring endlessly');

  // 2) Permalinks round-trip cleanly and reject invalid coordinates.
  const hash = writePermalink({ lat: 43.7347, lon: 7.4213, mode: 'free', weather: 'rain', hour: 'night', vehicle: 'sedan' });
  assert.equal(hash, '#43.73470,7.42130,free,rain,night,sedan');
  const parsed = readPermalink(hash.replaceAll(',', '%2C'), VEHICLES.map(v => v.id));
  assert.deepEqual(parsed, { lat: 43.7347, lon: 7.4213, mode: 'free', weather: 'rain', hour: 'night', vehicle: 'sedan' });
  assert.equal(readPermalink('#99,200,free').lat, null);
  assert.equal(readPermalink('#43.7,7.4,bogus,unknown').mode, null);

  // 3) Synchronized traffic signals: perpendicular axes never share green simultaneously; 480 m cells agree.
  assert(isSignalRoad('primary') && isSignalRoad('tertiary_link') && !isSignalRoad('residential'));
  const ns = signalAt(120, 120, 0), ew = signalAt(120, 120, Math.PI / 2);
  assert.equal(ns.late, ew.late);
  assert.notEqual(ns.axis, ew.axis);
  const seenStates = new Set();
  for (let sec = 0; sec < SIGNAL_CYCLE; sec++) {
    const a = signalState(ns, sec), b = signalState(ew, sec);
    seenStates.add(a);
    assert(!(a === 'green' && b === 'green'), `both axes green at t=${sec}`);
  }
  assert.deepEqual([...seenStates].sort(), ['amber', 'green', 'red']);

  // 4) Traffic stops cleanly at red lights on primary arterial intersections without hooting.
  const sigGrid = new S.SegmentGrid();
  const nsSeg = sigGrid.add([0, -60], [0, 0], { w: 11, type: 'primary', oneway: 0 });
  sigGrid.add([0, 0], [0, 60], { w: 11, type: 'primary', oneway: 0 });
  sigGrid.add([-40, 0], [40, 0], { w: 11, type: 'primary', oneway: 0 });
  const redT = createTraffic(sigGrid, { left: true, count: 0, busy: 1, rnd: () => 0.5 });
  const spec = VEHICLES.find(v => v.id === 'sedan');
  const carA = { spec, side: 1, path: [{ s: nsSeg, dir: 1, long: 60, yaw: 0 }], along: 25, x: 2.2, z: -35, yaw: 0, v: 9, off: 0, lead: 0, kx: 0, kz: 0, kr: 0, spin: 0, stuck: 0, pass: 0, held: 0, tight: 0, bold: 1, look: 0.5 };
  redT.all.push(carA);
  // Jump to when NS axis (0,0,yaw=0) is firmly red.
  const sig0 = signalAt(0, 0, 0);
  let redTime = 0;
  for (let s = 0; s < SIGNAL_CYCLE; s++) if (signalState(sig0, s) === 'red') { redTime = s; break; }
  redT.time = redTime;
  const farMe = { x: 200, z: 200, yaw: 0, v: 0, spec };
  for (let i = 0; i < 150; i++) redT.step(1 / 30, farMe, [farMe]);
  assert(carA.v < 0.4 && carA.z < -2, `expected stop before red intersection, got v=${carA.v.toFixed(2)} z=${carA.z.toFixed(2)}`);
  assert.equal(redT.hoots.length, 0, 'waiting at red light should not trigger impatient hooting');

  // 5) OSM building metadata pass-through in parseMap.
  const [bldg] = S.parseMap({
    elements: [{ type: 'way', id: 42, tags: { building: 'yes', name: 'Corner Cafe', shop: 'cafe', 'addr:housenumber': '12A' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.0001 }, { lat: 0.0001, lon: 0.0001 }, { lat: 0.0001, lon: 0 }, { lat: 0, lon: 0 }] }],
  }, 0, 0).buildings;
  assert.equal(bldg.name, 'Corner Cafe');
  assert.equal(bldg.shop, 'cafe');
  assert.equal(bldg.house, '12A');

  // 6) Pedestrians sit on benches when dry, stand up/clear when wet or snowy, and wait at bus stops.
  const sg = new S.SegmentGrid(), sw = new S.SegmentGrid();
  sg.add([-50, 0], [50, 0], { w: 8, type: 'residential', oneway: 0 });
  const spots = new Map([['0,0', [{ x: 10, z: 6, yaw: 0, kind: 'bench' }, { x: -10, z: 6, yaw: 0, kind: 'busStop' }]]]);
  let rs = 9; const rr = () => (rs = rs * 16807 % 2147483647) / 2147483647;
  const spotPeds = createPedestrians(sg, sw, { count: 24, racing: false, spots, rnd: rr });
  spotPeds.fill({ x: 0, z: 0, yaw: 0 }, { wet: 0, snow: 0 });
  assert(spotPeds.all.some(p => p.mode === 'sit'), 'expected bench-sitting pedestrian in dry weather');
  assert(spotPeds.all.some(p => p.mode === 'wait'), 'expected bus-stop waiting pedestrian');
  spotPeds.step(0.1, { x: 0, z: 0, yaw: 0 }, [], { wet: 1, snow: 0 });
  assert(!spotPeds.all.some(p => p.mode === 'sit'), 'seated pedestrians should clear when raining');
  console.log('ok  adaptive pacer, permalinks, traffic signals, OSM tags, and bench/bus-stop NPCs');
}
