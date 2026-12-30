// The endless map: cuts map data into square sections, and builds and removes them around the car as it drives.
import { cutToTile } from './overture.js';
import { REACH } from './land.js';
import * as S from './sim.js';

export const SECTION = 250, REGION = 1000; // metres; map data is fetched one region at a time
const BUILD = 600, REMOVE = 800, FETCH = 1300, FORGET = 3000; // distances from the car
export const RIM = REACH + 6; // sections also know the streets this far outside, to shape the ground and keep trees and cars off them
const { floor, hypot, max, min } = Math;

const cutToSquare = (pts, x, z, size) => cutToTile(pts.map(p => ({ x: p[0] - x, y: p[1] - z })), size).map(piece => piece.map(p => [p.x + x, p.y + z]));

// Cuts a filled outline to a square, one side at a time.
export function clipArea(pts, x, z, size) {
  for (const [axis, edge, keep] of [[0, x, 1], [0, x + size, -1], [1, z, 1], [1, z + size, -1]]) {
    const out = [], depth = p => (p[axis] - edge) * keep;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], a = depth(p), b = depth(q);
      if (a >= 0) out.push(p);
      if (a * b < 0) out.push([S.lerp(p[0], q[0], a / (a - b)), S.lerp(p[1], q[1], a / (a - b))]);
    });
    pts = out;
    if (pts.length < 3) return null;
  }
  return pts;
}

// Splits the map between (x0, z0) and (x0 + size, z0 + size) into sections. Every street metre and building lands in exactly one.
export function split(map, x0, z0, size) {
  const sections = [], at = new Map(), index = v => floor(v / SECTION);
  for (let i = index(x0); i < index(x0 + size); i++) for (let j = index(z0); j < index(z0 + size); j++) {
    const s = { key: i + ',' + j, i, j, roads: [], around: [], buildings: [], areas: [], trees: [] };
    sections.push(s); at.set(s.key, s);
  }
  const box = pts => pts.reduce(([a, b, c, d], [x, z]) => [min(a, x), min(b, z), max(c, x), max(d, z)], [Infinity, Infinity, -Infinity, -Infinity]);
  const touching = function* (pts, rim) {
    const [a, b, c, d] = box(pts);
    for (let i = index(a - rim); i <= index(c + rim); i++) for (let j = index(b - rim); j <= index(d + rim); j++) if (at.has(i + ',' + j)) yield at.get(i + ',' + j);
  };
  const grid = new S.SegmentGrid(), tunnels = new S.SegmentGrid();
  S.fitRoads(map.roads, map.buildings).forEach(({ pts, w, type, name, tunnel, town, oneway, limit }, id) => {
    for (let i = 1; i < pts.length; i++) (tunnel ? tunnels : grid).add(pts[i - 1], pts[i], { w });
    for (const s of touching(pts, RIM)) {
      const x = s.i * SECTION, z = s.j * SECTION;
      for (const piece of cutToSquare(pts, x, z, SECTION)) if (piece.length > 1) s.roads.push({ pts: piece, w, type, name, tunnel, town, oneway, limit, id });
      for (const piece of cutToSquare(pts, x - RIM, z - RIM, SECTION + 2 * RIM)) if (piece.length > 1) s.around.push({ pts: piece, w, tunnel, id });
    }
  });
  for (const a of map.areas) for (const s of touching(a.pts, 0)) {
    const pts = clipArea(a.pts, s.i * SECTION, s.j * SECTION, SECTION);
    if (pts) s.areas.push({ pts, water: a.water });
  }
  const home = p => at.get(index(p[0]) + ',' + index(p[1]));
  for (const t of map.trees) home(t)?.trees.push(t);
  for (const b of map.buildings) {
    const [bx0, bz0, bx1, bz1] = box(b.pts), cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2;
    const s = home([cx, cz]) ?? home(b.pts[0]);
    if (!s) continue;
    // Low buildings behind others are never seen, and dense cities have thousands.
    let seen = b.h > 14;
    if (!seen) {
      const checks = [[cx, cz], b.pts[0]];
      for (const p of checks) { for (const _ of grid.near(p[0], p[1], 45)) { seen = true; break; } if (seen) break; }
    }
    if (seen) s.buildings.push(b);
  }
  for (const s of sections) {
    s.buildings = S.clearLines(s.buildings, grid, 0.2); // whatever still stands on a street would block it
    // Tunnels run under the houses, so tall ones get a passage for each stretch of tunnel and low ones go.
    const clear = new Set(S.clearLines(s.buildings, tunnels, 0.2));
    s.buildings = s.buildings.filter(b => clear.has(b) || b.h > 9).map(b => {
      if (clear.has(b)) return b;
      const found = new Set();
      b.pts.forEach((p, i) => { const q = b.pts[(i + 1) % b.pts.length], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 5); for (let k = 0; k < n; k++) for (const t of tunnels.near(S.lerp(p[0], q[0], k / n), S.lerp(p[1], q[1], k / n), 14)) found.add(t); });
      return { ...b, passage: [...found] };
    });
  }
  return sections;
}

const gap = (x, z, i, j, size) => hypot(max(i * size - x, 0, x - (i + 1) * size), max(j * size - z, 0, z - (j + 1) * size));

// first: the sections known at the start, which are kept. ask(x, z) promises the sections of the region with that corner.
// ready(section) tells whether it can be built yet.
// build(section) is a generator, so the work can be spread over many frames; it returns what drop() takes away again.
export function createStream(first, { ask, build, drop, ready = () => true }) {
  const known = new Map(), built = new Map(), regions = new Map(); // region -> { i, j, state, sections, retry }
  const regionOf = s => [floor(s.i * SECTION / REGION), floor(s.j * SECTION / REGION)];
  for (const s of first) { known.set(s.key, s); const [ri, rj] = regionOf(s); regions.set(ri + ',' + rj, { i: ri, j: rj, state: 'start' }); }
  let job = null, asking = 0;

  function fetchAhead(x, z, now) {
    for (const [key, r] of regions) {
      if ((r.state === 'here' || r.state === 'failed') && gap(x, z, r.i, r.j, REGION) > FORGET) {
        if (r.sections) for (const s of r.sections) known.delete(s.key);
        regions.delete(key);
      }
    }
    let best = FETCH, next = null; const ci = floor(x / REGION), cj = floor(z / REGION);
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      const r = regions.get(i + ',' + j), d = gap(x, z, i, j, REGION);
      if (d < best && (!r || (r.state === 'failed' && now > r.retry))) { best = d; next = [i, j]; }
    }
    if (!next || asking >= 2) return;
    const key = next.join(), r = { i: next[0], j: next[1], state: 'asked' };
    regions.set(key, r); asking++;
    ask(next[0] * REGION, next[1] * REGION).then(
      sections => { Object.assign(r, { state: 'here', sections }); for (const s of sections) known.set(s.key, s); },
      e => { console.warn(e); Object.assign(r, { state: 'failed', retry: performance.now() + 5000 }); },
    ).finally(() => { asking--; });
  }
  function nearest(x, z, ax, az) {
    let best = Infinity, found = null; const ci = floor(x / SECTION), cj = floor(z / SECTION);
    for (let i = ci - 3; i <= ci + 3; i++) for (let j = cj - 3; j <= cj + 3; j++) {
      const s = known.get(i + ',' + j);
      if (!s || built.has(s.key) || gap(x, z, i, j, SECTION) > BUILD || !ready(s)) continue;
      const d = gap(x, z, i, j, SECTION) + gap(ax, az, i, j, SECTION);
      if (d < best) { best = d; found = s; }
    }
    return found;
  }
  return {
    built,
    ready: (x, z) => built.has(floor(x / SECTION) + ',' + floor(z / SECTION)),
    // (ax, az) is where the car will be shortly. Works for about `budget` milliseconds, then leaves the rest for the next frame.
    update(x, z, ax, az, budget) {
      const start = performance.now();
      fetchAhead(x, z, start);
      for (const [key, thing] of built) {
        const bi = thing && typeof thing === 'object' && thing.i !== undefined ? thing.i : +key.split(',')[0];
        const bj = thing && typeof thing === 'object' && thing.j !== undefined ? thing.j : +key.split(',')[1];
        if (gap(x, z, bi, bj, SECTION) > REMOVE) { drop(thing); built.delete(key); }
      }
      if (job && gap(x, z, job.i, job.j, SECTION) > REMOVE) { try { job.work.return?.(); } catch {} job = null; }
      do {
        if (!job) { const s = nearest(x, z, ax, az); if (!s) return; job = { key: s.key, i: s.i, j: s.j, work: build(s) }; }
        let step;
        try {
          step = job.work.next();
        } catch (e) {
          console.warn('section build failed:', job.key, e);
          known.delete(job.key);
          job = null;
          continue;
        }
        if (step.done) {
          if (step.value) { if (typeof step.value === 'object') { step.value.i ??= job.i; step.value.j ??= job.j; } built.set(job.key, step.value); }
          job = null;
        }
      } while (performance.now() - start < budget);
    },
  };
}
