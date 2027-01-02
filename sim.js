// Map parsing, route finding, vehicle physics. No rendering here, so test.mjs can run it in Node.
// World axes: metres, x = east, z = south, y = up. yaw 0 faces +z; positive yaw turns left.
const { hypot, sin, cos, atan, atan2, min, max, abs, sign, sqrt, PI } = Math;
export const clamp = (v, lo, hi) => max(lo, min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export const G = 9.81;
const WIDTH = { motorway: 14, trunk: 12, primary: 11, secondary: 9.5, tertiary: 8.5, service: 5.5 };

export function overpassQuery(lat, lon, radius) {
  const dLat = radius / 110540, dLon = radius / (111320 * cos(lat * PI / 180));
  const box = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map(v => v.toFixed(4)).join(',');
  return `[out:json][timeout:25][bbox:${box}];(` +
    'way[highway~"^((motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street)$"];way[highway=service][service!~"driveway|parking_aisle|drive-through"];' +
    'way[building];rel[building];way[leisure~"^(park|garden|pitch|golf_course)$"];way[landuse~"^(grass|forest|meadow)$"];' +
    'way[natural~"^(water|wood)$"];node[natural=tree];);out geom qt;';
}

// shortcut: bridges and tunnels follow the surface of the land and courtyards inside buildings are filled in, add elevation when it matters.
// The place on Earth of a point on the game's map. shortcut: one flat map for the whole drive, streets are 1% off about 100 km north or south of the start.
export const unproject = (x, z, lat0, lon0) => [lat0 - z / 110540, lon0 + x / (111320 * cos(lat0 * PI / 180))];

export function parseMap(osm, lat0, lon0) {
  const kx = 111320 * cos(lat0 * PI / 180);
  const project = p => [(p.lon - lon0) * kx, (lat0 - p.lat) * 110540];
  const roads = [], buildings = [], areas = [], trees = [], sea = [];
  const elements = (osm.elements ?? []).flatMap(e => e.type !== 'relation' ? e : (e.members ?? [])
    .filter(m => m.role === 'outer' && m.geometry?.length > 3 && m.geometry[0].lat === m.geometry.at(-1).lat && m.geometry[0].lon === m.geometry.at(-1).lon)
    .map(m => ({ id: m.ref, tags: e.tags, geometry: m.geometry })));
  for (const e of elements) {
    const t = e.tags ?? {};
    if (e.type === 'sea') { sea.push(e.rings.map(r => r.map(project))); continue; }
    if (e.type === 'node') { trees.push(project(e)); continue; }
    if (!e.geometry || e.geometry.length < 2) continue;
    const pts = e.geometry.map(project);
    if (t.highway) {
      const w = max(WIDTH[t.highway.replace('_link', '')] ?? 7, min(parseInt(t.lanes) || 0, 6) * 3.2);
      roads.push({ pts, ids: e.nodes, w, type: t.highway, name: t.name ?? '', limit: Math.round((parseFloat(t.maxspeed) || 0) * (/mph/.test(t.maxspeed) ? 1.609 : 1)), tunnel: !!t.tunnel && t.tunnel !== 'no',
        oneway: t.oneway === '-1' ? -1 : t.oneway === 'yes' || t.junction === 'roundabout' || t.highway === 'motorway' ? 1 : 0 }); // 1: only in the direction it is drawn
      continue;
    }
    pts.pop(); // closed ways repeat their first point
    if (pts.length < 3) continue;
    let area = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; });
    if (area < 0) pts.reverse();
    if (!t.building) { areas.push({ pts, water: t.natural === 'water' }); continue; }
    if (t.building === 'roof' || t.building === 'no') continue;
    const seed = abs(sin(e.id * 12.9898) * 43758.5453) % 1;
    const h = parseFloat(t.height) || (parseFloat(t['building:levels']) || (abs(area) < 80 ? 1 : 2 + seed * 3 | 0)) * 3.2;
    const b = { pts, h: clamp(h, 2.8, 400), seed };
    if (t.name) b.name = t.name;
    if (t.shop || t.amenity) b.shop = t.shop || t.amenity;
    if (t['addr:housenumber']) b.house = t['addr:housenumber'];
    buildings.push(b);
  }
  return { roads, buildings, areas, trees, sea }; // sea: [outer edge, ...holes], only for the plan
}

export function distToSegment(x, z, s) {
  const dx = s.bx - s.ax, dz = s.bz - s.az;
  const t = clamp(((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  const ox = x - s.ax - dx * t, oz = z - s.az - dz * t; return sqrt(ox * ox + oz * oz); // hypot is several times slower, and this runs millions of times
}

// Uniform grid of line segments, for "what is near this point" queries.
export class SegmentGrid {
  cells = new Map();
  add([ax, az], [bx, bz], data) {
    const s = { ax, az, bx, bz, ...data };
    for (const k of this.keys(s)) {
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k).push(s);
    }
    return s;
  }
  key(i, j) { return i << 16 ^ j & 0xffff; } // a number is found much faster than a text. It repeats after 1300 km, where near() sees the distance
  *keys({ ax, az, bx, bz }) {
    const c = v => Math.floor(v / 20);
    for (let i = c(min(ax, bx)); i <= c(max(ax, bx)); i++) for (let j = c(min(az, bz)); j <= c(max(az, bz)); j++) yield this.key(i, j);
  }
  remove(s) {
    for (const k of this.keys(s)) {
      const cell = this.cells.get(k); if (!cell) continue;
      const left = cell.filter(o => o !== s);
      if (left.length) this.cells.set(k, left); else this.cells.delete(k);
    }
  }
  // Every segment within r of the point. May repeat a segment that spans cells.
  near(x, z, r) {
    const found = [], i1 = Math.floor((x + r) / 20), j0 = Math.floor((z - r) / 20), j1 = Math.floor((z + r) / 20);
    for (let i = Math.floor((x - r) / 20); i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const cell = this.cells.get(this.key(i, j));
      if (cell) for (const s of cell) if (distToSegment(x, z, s) < r) found.push(s);
    }
    return found;
  }
}

// The 2 m of pavement on each side counts: it is paved, so it should grip.
export function roadAt(grid, x, z) {
  let found = null, best = Infinity;
  for (const s of grid.near(x, z, 12)) {
    const d = distToSegment(x, z, s), rank = d + (s.tunnel ? 50 : 0); // the street on top, not the tunnel below it
    if (d < s.w / 2 + 2 && rank < best) { best = rank; found = s; }
  }
  return found;
}

// The streets a race can use: points at most 20 m apart, joined where the streets join. Only the biggest connected network,
// not an isolated scrap next door.
export function network(roads, radius) {
  const pos = new Map(), adj = new Map();
  const link = (a, b, d) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, d]); };
  for (const { pts, ids, type, tunnel } of roads) {
    if (type === 'service' || tunnel) continue; // fine to explore, but not to race on
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], d = hypot(bx - ax, bz - az), n = Math.ceil(d / 20) || 1;
      if (max(hypot(ax, az), hypot(bx, bz)) > radius) continue;
      pos.set(ids[i - 1], pts[i - 1]);
      for (let k = 1, last = ids[i - 1]; k <= n; k++) {
        const id = k === n ? ids[i] : `${ids[i - 1]},${ids[i]},${k}`;
        pos.set(id, [lerp(ax, bx, k / n), lerp(az, bz, k / n)]); link(last, id, d / n); link(id, last, d / n); last = id;
      }
    }
  }
  const seen = new Set(); let biggest = [];
  for (const id of adj.keys()) {
    if (seen.has(id)) continue;
    const group = [id]; seen.add(id);
    for (const a of group) for (const [b] of adj.get(a)) if (!seen.has(b)) { seen.add(b); group.push(b); }
    if (group.length > biggest.length) biggest = group;
  }
  return biggest.length ? { pos, adj, ids: biggest } : null;
}
export function nearestPoint({ pos, ids }, x, z) {
  const away = id => hypot(pos.get(id)[0] - x, pos.get(id)[1] - z);
  return ids.reduce((a, b) => away(b) < away(a) ? b : a);
}
function shortest({ adj }, start) {
  const dist = new Map([[start, 0]]), prev = new Map(), queue = [start];
  for (const a of queue) for (const [b, d] of adj.get(a)) {
    const nd = dist.get(a) + d;
    if (nd < (dist.get(b) ?? Infinity) - 1e-6) { dist.set(b, nd); prev.set(b, a); queue.push(b); }
  }
  return { dist, prev };
}
export const SHORTEST = 250; // metres; a shorter race has no room for four vehicles to get going
const RUNOUT = 80; // metres behind the finish line, to brake and park
// route.line is where the finish is. The route goes on behind it; where the street ends there, the line moves back.
function routeTo({ pos, adj }, { dist, prev }, end) {
  if (!(dist.get(end) >= SHORTEST)) return null;
  const ids = [];
  for (let id = end; id !== undefined; id = prev.get(id)) ids.unshift(id);
  const yaw = (a, b) => atan2(pos.get(b)[0] - pos.get(a)[0], pos.get(b)[1] - pos.get(a)[1]);
  for (let more = 0; more < RUNOUT;) {
    const at = ids.at(-1), from = yaw(ids.at(-2), at); let next = null, least = 1.1;
    for (const [b, d] of adj.get(at)) { const turn = abs(wrap(yaw(at, b) - from)); if (turn < least && !ids.includes(b)) { least = turn; next = [b, d]; } }
    if (!next) break;
    ids.push(next[0]); more += next[1];
  }
  const route = buildRoute(ids.map(id => pos.get(id)));
  route.line = min(dist.get(end), route.length - RUNOUT); route.ends = [ids[0], end];
  return route;
}
// The shortest way along the streets between two points of the network, or null if that is too short for a race.
export const routeBetween = (net, start, end) => routeTo(net, shortest(net, start), end);
// Without a choice: the longest of all shortest ways from the street nearest to you, capped at maxLength.
export function findRoute(net, maxLength = 2600) {
  const start = nearestPoint(net, 0, 0), found = shortest(net, start); let end = start;
  for (const [id, d] of found.dist) if (d <= maxLength && d > found.dist.get(end)) end = id;
  return routeTo(net, found, end);
}

export const STEP = 2; // metres between route samples
function buildRoute(line) {
  const raw = []; let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], d = hypot(bx - ax, bz - az);
    for (; carry < d; carry += STEP) raw.push([lerp(ax, bx, carry / d), lerp(az, bz, carry / d)]);
    carry -= d;
  }
  const n = raw.length;
  // Moving average rounds the map's sharp corners into a line a car can follow.
  const pts = raw.map((_, i) => {
    const k = min(4, i, n - 1 - i); let x = 0, z = 0;
    for (let j = i - k; j <= i + k; j++) { x += raw[j][0]; z += raw[j][1]; }
    return [x / (2 * k + 1), z / (2 * k + 1)];
  });
  const yaw = pts.map((_, i) => {
    const a = pts[max(0, i - 1)], b = pts[min(n - 1, i + 1)];
    return atan2(b[0] - a[0], b[1] - a[1]);
  });
  const speed = yaw.map((_, i) => {
    const turn = abs(wrap(yaw[min(n - 1, i + 2)] - yaw[max(0, i - 2)])) / (4 * STEP);
    return min(75, sqrt(1.15 * G / max(turn, 1e-4)));
  });
  for (let i = n - 2; i >= 0; i--) speed[i] = min(speed[i], sqrt(speed[i + 1] ** 2 + 2 * 8 * STEP));
  speed[0] = min(speed[0], 14);
  for (let i = 1; i < n; i++) speed[i] = min(speed[i], sqrt(speed[i - 1] ** 2 + 2 * 6 * STEP));
  return { pts, yaw, speed, length: (n - 1) * STEP };
}
export const clock = t => { const tenths = Math.round(t * 10); return `${Math.floor(tenths / 600)}:${(tenths % 600 / 10).toFixed(1).padStart(4, '0')}`; };
export const wrap = a => atan2(sin(a), cos(a));

export function routeAt(route, s, lateral = 0) {
  const f = clamp(s / STEP, 0, route.pts.length - 1.001), i = f | 0, t = f - i;
  const [ax, az] = route.pts[i], [bx, bz] = route.pts[i + 1];
  const yaw = route.yaw[i] + wrap(route.yaw[i + 1] - route.yaw[i]) * t;
  return { x: lerp(ax, bx, t) + cos(yaw) * lateral, z: lerp(az, bz, t) - sin(yaw) * lateral, yaw, speed: route.speed[i] };
}

// Progress only moves to samples close by, so cutting across the map does not count.
export function advance(route, s, x, z) {
  const i0 = s / STEP | 0; let best = 25, at = s;
  for (let i = max(0, i0 - 10); i <= min(route.pts.length - 1, i0 + 20); i++) {
    const d = hypot(route.pts[i][0] - x, route.pts[i][1] - z);
    if (d < best) { best = d; at = i * STEP; }
  }
  return { s: at, off: best >= 25 };
}

// How far from the middle of the route the race course reaches at each sample: the street and its pavement, but not into a house. roads: { pts, w }
export function widenRoute(route, roads, buildings = []) {
  const grid = new SegmentGrid(), walls = new SegmentGrid();
  for (const b of buildings) b.pts.forEach((p, i) => walls.add(p, b.pts[(i + 1) % b.pts.length]));
  for (const { pts, w } of roads) for (let i = 1; i < pts.length; i++) grid.add(pts[i - 1], pts[i], { w });
  const own = route.pts.map(([x, z], i) => {
    let best = 6, w = 7;
    for (const s of grid.near(x, z, 6)) {
      const d = distToSegment(x, z, s) + 5 * abs(sin(atan2(s.bx - s.ax, s.bz - s.az) - route.yaw[i])); // the street along the route, not one that crosses it
      if (d < best) { best = d; w = s.w; }
    }
    return w / 2 + 2;
  });
  route.half = own.map((_, i) => {
    let half = max(...own.slice(max(0, i - 4), i + 5));
    for (const s of walls.near(...route.pts[i], half + 0.3)) half = min(half, distToSegment(...route.pts[i], s) - 0.3);
    return max(half, 3);
  });
}
// Is this point on the race course, give or take `margin`?
export const onCourse = (route, x, z, margin = 0) => route.pts.some((p, i) => abs(p[0] - x) < 25 && hypot(p[0] - x, p[1] - z) < route.half[i] + margin);
// A race stays on its course: the edges are as solid as walls.
export function keepOnCourse(c, route, s, turn = 0, steer = 0) { // turn: how far (rad) the edge may turn the car, back along the course or the way the player steers
  const { hull, r } = c.spec, i0 = s / STEP | 0, slow = hypot(c.vx, c.vy) < 3, along = wrap(routeAt(route, s + 4).yaw - c.yaw); let touches = false, nose = false;
  for (const o of hull) {
    const x = c.x + sin(c.yaw) * o, z = c.z + cos(c.yaw) * o; let over = Infinity, nx = 0, nz = 0;
    for (let i = max(1, i0 - 15); i <= min(route.pts.length - 1, i0 + 25); i++) {
      const [ax, az] = route.pts[i - 1], [bx, bz] = route.pts[i], t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (STEP * STEP), 0, 1);
      const dx = lerp(ax, bx, t) - x, dz = lerp(az, bz, t) - z, d = hypot(dx, dz), out = d + r - route.half[i];
      if (out < over && d > 1e-6) { over = out; nx = dx / d; nz = dz / d; }
    }
    if (over > 0 && over < Infinity) { resolve(c, o, nx, nz, over); touches = true; }
    if (slow && over > -0.1 && over < Infinity) { touches = true; if (o > 0 && nx * sin(c.yaw) + nz * cos(c.yaw) < -0.25) nose = true; } // it trembles against the edge: near counts as touching
  }
  // Without this a car that runs wide stands with its nose against the edge for ever.
  if (nose && steer) c.yaw += steer * turn; else if (touches && !(steer && abs(along) > PI / 2)) c.yaw += clamp(along, -turn, turn);
}

// Buildings mapped on top of the route (arches, passages) would block the race.
// Low buildings several streets away are hidden behind nearer ones, and dense cities have thousands of them.
export const inView = (buildings, route) => buildings.filter(b =>
  route.pts.some((p, i) => i % 15 === 0 && hypot(p[0] - b.pts[0][0], p[1] - b.pts[0][1]) < (b.h > 20 ? 400 : 110)));

export function clearRoute(buildings, route) {
  const grid = new SegmentGrid();
  for (let i = 1; i < route.pts.length; i++) grid.add(route.pts[i - 1], route.pts[i]);
  return clearLines(buildings, grid, 4);
}
// Street widths are guesses from the type of street, so narrow a street that real houses stand close to. `town` marks streets lined with houses.
export function fitRoads(roads, buildings) {
  const walls = new SegmentGrid();
  for (const b of buildings) b.pts.forEach((p, i) => walls.add(p, b.pts[(i + 1) % b.pts.length]));
  return roads.map(r => {
    if (r.tunnel) return r;
    const room = []; let lined = 0;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], n = Math.ceil(hypot(bx - ax, bz - az) / 5);
      for (let k = 0; k < n; k++) {
        const x = lerp(ax, bx, k / n), z = lerp(az, bz, k / n); let d = r.w / 2 + 0.5;
        for (const s of walls.near(x, z, d)) d = min(d, distToSegment(x, z, s));
        room.push(d);
        for (const s of walls.near(x, z, 20)) if (distToSegment(x, z, s) < 20) { lined++; break; }
      }
    }
    room.sort((a, b) => a - b); // a few houses that stick out further are removed instead
    return { ...r, town: lined > room.length * 0.3, w: clamp(2 * (room[room.length * 0.1 | 0] ?? r.w) - 1, min(r.w, 5.5), r.w) };
  });
}
// The buildings whose walls stay clear of every line in the grid: `margin` metres from the line, or from the edge of a street with a width.
export function clearLines(buildings, grid, margin) {
  return buildings.filter(b => !b.pts.some((p, i) => {
    const q = b.pts[(i + 1) % b.pts.length], n = Math.ceil(hypot(q[0] - p[0], q[1] - p[1])) + 1;
    for (let k = 0; k < n; k++) {
      const x = lerp(p[0], q[0], k / n), z = lerp(p[1], q[1], k / n);
      for (const s of grid.near(x, z, margin + 10)) if (distToSegment(x, z, s) < margin + (s.w ?? 0) / 2) return true;
    }
    return false;
  }));
}

// Many places have streets but no buildings on the map. Line those streets with invented ones.
export function inventBuildings(map, route) {
  const cell = (x, z) => Math.floor(x / 100) + ',' + Math.floor(z / 100);
  const mapped = new Map(), roads = new SegmentGrid(), walls = new SegmentGrid(), out = [];
  const addWalls = pts => pts.forEach((p, i) => walls.add(p, pts[(i + 1) % pts.length]));
  for (const b of map.buildings) { const k = cell(...b.pts[0]); mapped.set(k, (mapped.get(k) ?? 0) + 1); addWalls(b.pts); }
  for (const r of map.roads) for (let i = 1; i < r.pts.length; i++) roads.add(r.pts[i - 1], r.pts[i], { w: r.w });
  let n = 1; const rnd = () => abs(sin(n++ * 12.9898) * 43758.5453) % 1; // same place, same town
  for (const r of map.roads) {
    const homes = /residential|living/.test(r.type), next = [0, 0]; let along = 0;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], len = hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (const side of [0, 1]) for (; next[side] < along + len; next[side] += 4) {
        const t = next[side] - along, x = ax + dx * t, z = az + dz * t, sg = side ? 1 : -1;
        const front = 8 + rnd() * 9, depth = 8 + rnd() * 5, gap = r.w / 2 + 3.2 + rnd() * (homes ? 3 : 1.5);
        if (rnd() > (homes ? 0.85 : 0.5)) { next[side] += 10; continue; }
        const at = (f, o) => [x + dx * f - dz * o * sg, z + dz * f + dx * o * sg];
        const pts = [at(-front / 2, gap), at(front / 2, gap), at(front / 2, gap + depth), at(-front / 2, gap + depth)];
        const c = at(0, gap + depth / 2);
        if ((mapped.get(cell(...c)) ?? 0) > 2 || !route.pts.some((p, j) => j % 15 === 0 && hypot(p[0] - c[0], p[1] - c[1]) < 140)) continue;
        if (map.areas.some(a => inside(a.pts, ...c))) continue;
        const reach = hypot(front, depth) / 2;
        let ok = true;
        for (const s of roads.near(...c, 24)) if (distToSegment(...c, s) < reach + s.w / 2 + 2.5 && [...pts, at(0, gap), at(0, gap + depth), c].some(p => distToSegment(...p, s) < s.w / 2 + 2.5)) { ok = false; break; }
        if (ok) for (const _ of walls.near(...c, reach + 0.5)) { ok = false; break; }
        if (!ok) continue;
        if (!side) pts.reverse(); // same winding as parsed buildings
        out.push({ pts, h: (homes ? 1 + (rnd() * 2.6 | 0) : 2 + (rnd() * 3 | 0)) * 3.2, seed: rnd() });
        addWalls(pts);
        next[side] += front;
      }
      along += len;
    }
  }
  return out;
}

export function inside(pts, x, z) {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > z) !== (pts[j][1] > z) && x < (pts[j][0] - pts[i][0]) * (z - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0]) r = !r;
  return r;
}

/* ---------- vehicle: bicycle model with load transfer, saturating tyres and a friction circle ---------- */
const EASE = 7, STIFF = 24, TIP = 0.17; // TIP: height of the centre of mass over the wheelbase
const tyre = alpha => sin(1.4 * atan(STIFF * alpha));

// spec: one of VEHICLES in vehicles.js
export const newCar = (x, z, yaw, spec) => ({ spec, x, z, yaw, vx: 0, vy: 0, r: 0, steer: 0, ax: 0, ay: 0, slip: 0, hit: 0, heat: 0, abs: false, absT: 0 });

// With no steering key held, gently line the car up with the street ahead, as a driver's hands would.
export function followStreet(c, route, s) {
  const v = hypot(c.vx, c.vy), off = wrap(routeAt(route, s + v * 0.35).yaw - c.yaw);
  return c.vx < 4 || abs(off) > 0.6 ? 0 : clamp(off * 4, -0.5, 0.5);
}

// slope, side: how steeply the ground rises ahead of the car and to its left, 0.1 is 10%.
// input: { gas 0..1, brake 0..1, steer -1..1 (left positive), handbrake bool }
export function stepCar(c, input, onRoad, dt, slope = 0, side = 0) {
  const { mass: M, inertia: IZ, a: A, b: B, power: POWER, drag: DRAG, grip, quick, loose = 0, down: aero = 0 } = c.spec, L = A + B, light = 0.034 * M * G;
  const v = hypot(c.vx, c.vy), mu = onRoad ? grip : grip * 0.65;
  // Steering lock shrinks with speed to roughly what the front tyres can use.
  const lock = min(0.6, atan(L * mu * G / max(v * v, 1)) + 0.02), goal = input.steer * lock;
  // A key is all or nothing, so the wheel turns in gradually: a tap is a nudge, holding builds up to full lock. It straightens fast.
  const rate = lock * (abs(goal) < abs(c.steer) || goal * c.steer < 0 ? 8 : quick) * dt;
  c.steer += clamp(goal - c.steer, -rate, rate);

  const shift = M * c.ax * TIP, df = aero * v * v, h = c.heat ?? 0;
  const slopeNorm = hypot(1, slope, side), cosSlope = 1 / slopeNorm;
  const warm = 1 + 0.03 * min(h, 0.35) / 0.35 - 0.13 * max(0, h - 0.35) / 0.65; // slight peak when warm, falloff when overheated
  const gf = mu * warm * max(M * G * cosSlope * B / L - shift + 0.42 * df, light), gr = mu * warm * 1.06 * max(M * G * cosSlope * A / L + shift + 0.58 * df, light);
  const u = max(abs(c.vx), 2), dir = c.vx < -0.5 ? -1 : 1;
  const af = dir * c.steer - atan2(c.vy + A * c.r, u), ar = -atan2(c.vy - B * c.r, u);
  let fyf = gf * tyre(af), fyr = gr * tyre(ar);
  // The drift style: on the gas the rear tyres hold less and nothing straightens the car, until it slides at an angle that would end in a spin.
  const tail = input.brake ? 0 : loose * (c.spec.lean ? 0.5 : 1) * input.gas * clamp((v - 5) / 4, 0, 1) * clamp((0.75 - abs(atan2(c.vy, u))) / 0.35, 0, 1);
  fyr *= 1 - 0.3 * tail;
  // Traction control and ABS: pedals only get the grip that cornering leaves over.
  const spare = (g, fy) => g * sqrt(max(0.04, 1 - (fy / g) ** 2));

  let fxf = 0, fxr = 0;
  const reversing = input.brake > 0 && c.vx < 0.5;
  if (input.gas > 0 && c.vx < -0.5 && !input.handbrake) { fxf += input.gas * spare(gf, fyf); fxr += input.gas * 0.9 * spare(gr, fyr); } // rolling backwards: the brakes first
  else if (input.gas > 0 && !input.handbrake) fxr += input.gas * min(POWER / max(v, 6), 0.65 * M * G, 0.92 * spare(gr, fyr));
  if (reversing) { fxr -= c.vx > -9 ? input.brake * 3.4 * M : 0; c.abs = false; c.absT = 0; }
  else if (input.brake > 0) {
    let bf = -input.brake * spare(gf, fyf), br = -input.brake * 0.9 * spare(gr, fyr);
    if (input.brake > 0.5 && !input.handbrake && v > 3 && (mu < 1.6 || !onRoad)) {
      const period = 2 * PI / 52;
      c.abs = true; c.absT = ((c.absT ?? 0) + dt) % period;
      const pulse = 0.88 + 0.12 * sin(c.absT * 52); bf *= pulse; br *= pulse;
    } else { c.abs = false; c.absT = 0; }
    fxf += bf; fxr += br;
  } else { c.abs = false; c.absT = 0; }
  if (input.handbrake) { fxr -= sign(c.vx) * min(1, abs(c.vx)) * gr * 0.7; fyr *= 0.4; }
  const roll = (onRoad ? 0.015 : 0.08) * M * G * cosSlope * clamp(c.vx, -1, 1) + (!onRoad ? 0.006 * M * c.vx : 0) + (!input.gas && !input.brake && !input.handbrake && c.vx > 1.5 ? 0.03 * M * G * clamp((c.vx - 1.5) / 10, 0, 1) : 0);

  // Holding a turn at a speed the tyres cannot manage makes the car slow itself until it can, instead of ploughing wide.
  c.held = abs(c.steer) > 0.9 * lock ? (c.held ?? 0) + dt : 0;
  const pushing = input.handbrake || reversing ? 0 : clamp((c.held - 0.1) / 0.25, 0, 1) * clamp((v - 11) / 6, 0, 1);
  fxr = lerp(fxr, min(fxr, -EASE * M), pushing);

  c.ax = (fxf * cos(c.steer) - fyf * sin(c.steer) + fxr - DRAG * c.vx * abs(c.vx) - roll) / M;
  c.ay = (fyf * cos(c.steer) + fyr) / M;
  const steep = hypot(slope, side), bank = !onRoad && steep > 0.6; // too steep to hold on to: the car slides down
  const parked = v < 0.6 && !input.gas && !input.brake && !bank; // the handbrake of a car left standing
  c.vx += (c.ax + c.r * c.vy - (parked ? 0 : G * slope / slopeNorm)) * dt;
  c.vy += (c.ay - c.r * c.vx - (parked ? 0 : G * side / slopeNorm)) * dt;
  c.r += (A * fyf * cos(c.steer) - B * fyr) / IZ * dt;
  // Stability control: steer the rotation towards what the wheels ask for and the tyres can hold. Off while drifting.
  const hold = 0.95 * mu * G / max(v, 3);
  if (!input.handbrake) c.r += (clamp(c.vx * Math.tan(c.steer) / L, -hold, hold) - c.r) * min(1, (7 - 4.5 * tail) * dt);
  // Keep the car pointing where it goes, so it corners instead of sliding. The handbrake is for sliding.
  const across = c.vy;
  if (!input.handbrake) c.vy += (c.r * B - c.vy) * min(1, (8 - 7.2 * tail) * dt);
  // On the gas out of a handbrake turn, most of the slide becomes speed ahead; without this the car nearly stops.
  c.swing = input.handbrake ? 1 : max(0, (c.swing ?? 0) - 1.5 * dt);
  if (c.swing && input.gas && c.vx > 0) c.vx = sqrt(c.vx ** 2 + 0.7 * max(0, across ** 2 - c.vy ** 2));
  // Slip angles are meaningless near standstill, so blend to pure rolling geometry there.
  const t = clamp((v - 1) / 4, 0, 1);
  c.r = lerp(c.vx * Math.tan(c.steer) / L, c.r, t);
  c.vy = lerp(c.r * B, c.vy, t);
  if (v < 0.3 && !input.gas && !input.brake) c.vx *= Math.exp(-6 * dt);
  c.slip = v > 4 ? max(abs(ar), abs(af) - 0.05, input.handbrake ? 0.3 : 0) : 0;
  c.heat = clamp(h + (c.slip > 0.25 ? 0.18 * c.slip : -0.12) * dt, 0, 1);

  c.slide = bank ? min(12, (c.slide ?? 0) + G * (steep - 0.5) * dt) : max(0, (c.slide ?? 0) - 15 * dt);
  // Only sideways: along the car, gravity is already in vx.
  const down = c.slide * dt / (steep || 1), dy = -side * down;
  c.yaw += c.r * dt;
  c.x += sin(c.yaw) * c.vx * dt + cos(c.yaw) * (c.vy * dt + dy);
  c.z += cos(c.yaw) * c.vx * dt - sin(c.yaw) * (c.vy * dt + dy);
}

// Pushes the car out along (nx,nz) and applies the impulse at offset `o` ahead of the centre. `other`: the mass of what it hit; returns the impulse.
function resolve(c, o, nx, nz, depth, wallVx = 0, wallVz = 0, other = Infinity) {
  const { mass: M, inertia: IZ } = c.spec;
  c.x += nx * depth; c.z += nz * depth;
  const fx = sin(c.yaw), fz = cos(c.yaw); // forward; left is (fz, -fx)
  const nl = nx * fx + nz * fz, nt = nx * fz - nz * fx; // normal in the car's frame
  const wl = wallVx * fx + wallVz * fz, wt = wallVx * fz - wallVz * fx;
  const vn = (c.vx - wl) * nl + (c.vy + c.r * o - wt) * nt;
  if (vn >= 0) return 0;
  const hard = -vn * min(1, other / M);
  if (hard > c.hit) { c.hit = hard; c.hitX = c.x + fx * o - nx * c.spec.r; c.hitZ = c.z + fz * o - nz * c.spec.r; c.ownHit = (o > 0 || c.vx < -2) && c.vx * nl + (c.vy + c.r * o) * nt < vn / 2; } // ownHit: this one drove into the other
  const j = -1.25 * vn / (1 / M + 1 / other + (o * nt) ** 2 / IZ);
  c.vx += j * nl / M; c.vy += j * nt / M; c.r += j * nt * o / IZ;
  const scrape = max(0, 1 - 0.25 * j / M / max(3, abs(c.vx)));
  c.vx *= scrape;
  return j;
}

export function collideWalls(c, walls, turn = 0) { // turn: how far (rad) a car standing with its nose against a wall may swing round
  const { hull, r } = c.spec, fx = sin(c.yaw), fz = cos(c.yaw); let nose = false, tail = false;
  for (const o of hull) {
    const x = c.x + sin(c.yaw) * o, z = c.z + cos(c.yaw) * o;
    for (const s of walls.near(x, z, r + 0.1)) {
      const px = c.x + sin(c.yaw) * o, pz = c.z + cos(c.yaw) * o; // may have moved since the last push
      const dx = s.bx - s.ax, dz = s.bz - s.az;
      const t = clamp(((px - s.ax) * dx + (pz - s.az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const nx = px - s.ax - dx * t, nz = pz - s.az - dz * t, d = hypot(nx, nz);
      if (d < r && d > 1e-6) resolve(c, o, nx / d, nz / d, r - d);
      if (d < r + 0.1) { if (o <= 0) tail = true; else if (nx * fx + nz * fz < -0.25 * d) nose = true; } // it trembles against the wall: near counts as touching
    }
  }
  if (nose && !tail && hypot(c.vx, c.vy) < 3) c.yaw += turn; // never while the tail touches: it would be pressed through the wall behind
}
// The deepest contact between two vehicles: normal from b to a, depth, and where along each it is.
function contact(a, b) {
  const near = a.spec.r + b.spec.r; let best = null;
  if (hypot(a.x - b.x, a.z - b.z) > (a.spec.long + b.spec.long) / 2) return null;
  for (const o of a.spec.hull) for (const p of b.spec.hull) {
    const nx = a.x + sin(a.yaw) * o - b.x - sin(b.yaw) * p, nz = a.z + cos(a.yaw) * o - b.z - cos(b.yaw) * p, d = hypot(nx, nz);
    if (d < near && d > 1e-6 && !(best && best.depth > near - d)) best = { nx: nx / d, nz: nz / d, depth: near - d, o, p };
  }
  return best;
}
// The player against a vehicle in the traffic: both are thrown by their weight. kx, kz, kr: how fast that vehicle is being knocked away and spun.
export function collideTraffic(c, t) {
  const hit = contact(c, t);
  if (!hit) return;
  const { nx, nz, depth, o, p } = hit, share = t.spec.mass / (t.spec.mass + c.spec.mass);
  const j = resolve(c, o, nx, nz, depth * share, sin(t.yaw) * t.v + (t.kx ?? 0), cos(t.yaw) * t.v + (t.kz ?? 0), t.spec.mass);
  t.x -= nx * depth * (1 - share); t.z -= nz * depth * (1 - share);
  t.kx = (t.kx ?? 0) - nx * j / t.spec.mass; t.kz = (t.kz ?? 0) - nz * j / t.spec.mass;
  t.kr = clamp((t.kr ?? 0) - (nx * cos(t.yaw) - nz * sin(t.yaw)) * p * j / t.spec.inertia, -3, 3);
}

/* ---------- rivals: drive the racing line on the same tyres and engine as the player, go round what is in the way ---------- */
// The smoothest line that stays on the street, for a vehicle this wide. lat: metres left of the middle, bend: 1/radius, left positive,
// pace: the speed at each sample for tyres that hold 1 m/s², so that it brakes in time for the corners ahead; it grows with the root of the grip.
function racingLine(route, wide) {
  const { pts, yaw } = route, n = pts.length, lat = new Float64Array(n), c = yaw.map(cos), d = yaw.map(sin), room = route.half.map(h => max(0, h - 2 - wide / 2));
  // Not so far to the inside of a tight corner that the line would turn on the spot.
  const tight = yaw.map((_, i) => wrap(yaw[min(n - 1, i + 1)] - yaw[max(0, i - 1)]) / hypot(pts[min(n - 1, i + 1)][0] - pts[max(0, i - 1)][0], pts[min(n - 1, i + 1)][1] - pts[max(0, i - 1)][1]) || 0);
  const at = (i, axis) => { i = clamp(i, 0, n - 1); return pts[i][axis] + lat[i] * (axis ? -d[i] : c[i]); };
  // Each point moves to where the line through its neighbours bends least, first far neighbours, then near ones.
  for (const k of [8, 4, 2, 1]) for (let turn = 0; turn < 15; turn++) for (let i = 0; i < n; i++) {
    const off = axis => (4 * (at(i - k, axis) + at(i + k, axis)) - at(i - 2 * k, axis) - at(i + 2 * k, axis)) / 6 - pts[i][axis];
    lat[i] = clamp(off(0) * c[i] - off(1) * d[i], -min(room[i], 0.1 / max(-tight[i], 1e-3)), min(room[i], 0.1 / max(tight[i], 1e-3)));
  }
  const way = lat.map((_, i) => atan2(at(i + 1, 0) - at(i - 1, 0), at(i + 1, 1) - at(i - 1, 1)));
  const bend = lat.map((_, i) => { const p = max(0, i - 2), q = min(n - 1, i + 2); return wrap(way[q] - way[p]) / hypot(at(q, 0) - at(p, 0), at(q, 1) - at(p, 1)) || 0; });
  const pace = bend.map(b => sqrt(1 / max(abs(b), 1e-4)));
  for (let i = n - 2; i >= 0; i--) pace[i] = min(pace[i], sqrt(pace[i + 1] ** 2 + 2 * 0.8 * STEP));
  return { wide, lat, bend, pace };
}
const along = (list, s) => { const f = clamp(s / STEP, 0, list.length - 1.001), i = f | 0; return lerp(list[i], list[i + 1], f - i); };

// skill: the share of the possible speed it dares to use, 0 to 1
// x and z come with the first step; until then it touches nothing.
export const newRival = (s, lane, skill, spec) => ({ spec, s, from: s, lat: lane, lane, goal: lane, skill, v: 0, aside: 0, x: NaN, z: NaN, yaw: 0, time: null, slip: 0, shut: 0, back: 0, tries: 0, jam: 0, far: s, idle: 0, next: s + 150 + Math.random() * 400 });

// others: { s, v, lat, spec } along the route; v is negative for something coming the other way, `me` marks the player
export function stepRival(a, route, others, dt, slope = 0) {
  const { mass, power, drag, grip, top, long, wide } = a.spec, hold = grip * G;
  if (route.best?.wide !== wide) route.best = racingLine(route, wide);
  const { lat, bend, pace } = route.best, turn = along(bend, a.s), edge = max(0, along(route.half, a.s) - wide / 2 - 0.3), me = others.find(o => o.me);
  // Everyone gets a corner a little wrong now and then: it runs wide and loses some speed.
  if (a.s > a.next && abs(turn) > 0.02) { a.slip = 1; a.next = a.s + 200 + Math.random() * 500; }
  a.slip = max(0, a.slip - dt / 2);
  // Behind the player it takes up to 4% more risk. Ahead of the player it eases off, more with every metre and the slowest rival most, so that
  // somebody stays in sight of a slow player while the fastest still races for the win, but never by more than 22%: that would look like waiting.
  const ahead = me && !a.stop ? a.s - me.s : 0, ease = ahead > 0 ? clamp(1.24 - 2 * a.skill, 0.06, 0.22) * ahead / (ahead + 20) : max(-0.04, ahead / 600);
  const nerve = a.skill * (1 - ease) * (1 - 0.1 * a.slip), swing = clamp(min(0.6, 2.6 / long) * abs(a.v), 0.4, 2.8); // a long vehicle's tail swings out
  const near = [], clear = o => (wide + o.spec.wide) / 2 + 0.35 + min(1.2, abs(turn) * long * long / 8), brake = 0.6 * hold; let lo = -edge, hi = edge;
  for (const o of others) {
    const way = abs(o.s - a.s), gap = (way < 3 * long && o.x !== undefined ? min(way, hypot(o.x - a.x, o.z - a.z) || way) : way) - (long + o.spec.long) / 2; if (o === a) continue; // straight across a hairpin it is nearer than along the street
    if (gap < 0.6 && abs(o.lat - a.lat) > (wide + o.spec.wide) / 2 - 0.1) { if (o.lat > a.lat) hi = min(hi, o.lat - clear(o)); else lo = max(lo, o.lat + clear(o)); } // side by side: leave it room
    if (o.s > a.s && (o.v < -1 || gap < 10 + a.v * a.v / (2 * brake))) near.push([o, gap, max(a.v, 3) / (max(a.v, 3) - min(0, o.v))]); // of the gap to something oncoming only this share is left; one that stands counts as slow, or it would never set off
  }
  if (lo > hi) lo = hi = (lo + hi) / 2;
  const fast = min(top, nerve * sqrt(hold) * along(pace, a.s + a.v * 0.1));
  // The speed that is left on the way over to `goal`, with what it would catch up with before it gets there.
  // moved: what that side is worth once it is there. Something slower is a reason to leave it long before it has to brake.
  const speed = (goal, moved) => {
    let v = fast;
    for (const [o, gap, share] of near) {
      const t = max(0, gap) / max(a.v - o.v, 1), there = moved ? goal : a.lat + clamp(goal - a.lat, -swing * t, swing * t);
      const off = abs(o.lat + (o.aside ?? 0) * min(t, 1) - there) - clear(o) + 0.1; if (off < 0) { const its = max(0, o.v), left = max(0, gap * share - (a.stop ? 1.5 : o.v > 1 ? 2 : 4.5 + long * 0.4)); v = min(v, max(off > -0.2 && !a.stop ? 4 : 0, its + (moved ? max(0, fast - its) * left / (40 + 5 * long) : sqrt(2 * brake * 0.8 * left)))); } // a tight gap: past at walking pace
    }
    return v;
  };
  const run = a.s - a.from - 25, line = a.stop ? a.lane : lerp(a.lane, along(lat, a.s + a.v * 0.5) - sign(turn) * a.slip * 1.2, clamp(run / 60, 0, 1)); // off the grid straight ahead, then over to the racing line
  let target = 0, best = -Infinity, to = a.lat;
  for (const want of [line, a.goal, ...a.stop || run < 0 ? [] : near.flatMap(([o]) => [o.lat + clear(o) + 0.2, o.lat - clear(o) - 0.2])]) {
    const goal = clamp(want, lo, hi), v = speed(goal), score = v + 0.5 * speed(goal, true) - 0.5 * abs(goal - line) - 0.4 * abs(goal - a.goal);
    if (score > best) { best = score; target = v; to = goal; }
  }
  a.goal = to;
  // Shut in: it backs up until there is room to steer round. After the third try it pushes through, or a jam would end its race.
  const stands = near.some(([o, gap]) => gap < 5 + long * 0.45 && abs(o.v) < 1); // nobody backs up from something that drives on
  a.shut = abs(a.v) < 0.5 && target < 0.5 && !a.stop && stands ? a.shut + dt : 0; if (a.s > a.jam + long + 5) a.tries = 0; // only new ground counts, not the way it backed up
  const boxed = others.some(o => o !== a && o.s < a.s && a.s - o.s - (long + o.spec.long) / 2 < 1.5 && abs(o.lat - a.lat) < clear(o));
  if (a.shut > 0.6 && !a.back) { a.back = boxed ? 0 : 2.5; a.shut = 0; if (!a.tries++) a.jam = a.s; } // nobody waits for a way back that is blocked too
  // Wedged against something it saw no need to brake for: the same, after 3 s without getting any further.
  if (a.s > a.far + 1 || a.stop) { a.far = a.s; a.idle = 0; } else a.idle += dt;
  if (a.idle > 3 && !a.back) { a.idle = -3; a.far = a.s; a.back = boxed ? 0 : 2.5; if (a.tries > 2) a.tries = 0; else if (!a.tries++) a.jam = a.s; }
  a.back = stands && target < 1.5 ? max(0, a.back - dt) : 0;
  if (a.tries > 2) target = max(target, 4); else if (a.back) target = boxed ? 0 : -2.5;
  if (a.stop) target = min(target, sqrt(2 * a.slowing * max(0, a.stop - a.s)));
  if (a.s >= route.length - 3) target = 0;
  const spare = sqrt(max(0.1, 1 - (a.v * a.v * turn / hold) ** 2)); // what cornering leaves of the grip
  const push = min(power / max(a.v, 6) / mass, 0.65 * G, 0.5 * hold) * spare * min(1, 1 - ease) - drag * a.v ** 2 / mass - 0.015 * G - G * slope; // the player's engine
  const stopRate = max(1, (a.stop ? a.slowing * 1.3 : 0.9 * hold) + G * slope);
  a.v = max(-2.5, a.v + clamp(target - a.v, -stopRate * dt, max(0.5, push) * dt));
  a.aside += clamp(clamp((a.goal - a.lat) * 2, -swing, swing) - a.aside, -min(8, hold / 2) * dt, min(8, hold / 2) * dt);
  a.lat += a.aside * dt; a.lat = clamp(a.lat + (clamp(a.lat, -edge, edge) - a.lat) * min(1, 10 * dt), -edge - 0.3, edge + 0.3); // the player may have pushed it off the street, but never off the course
  a.s = clamp(a.s + a.v * dt / max(0.5, 1 - a.lat * turn), 0, route.length); // the inside of a bend is shorter
  Object.assign(a, (({ x, z, yaw }) => ({ x, z, yaw: yaw + atan(a.aside / max(a.v, 3)) }))(routeAt(route, a.s, a.lat)));
  if (dt) for (const o of others) if (o !== a && !o.me && (o.car ?? o).spec.hull) bumpRival(a, o.car, o, route, edge);
}
// What a rival did not manage to avoid: it and the other one knock each other away, like the player would.
function bumpRival(a, traffic, rival, route, edge) { // edge: how far from the middle the course lets it go
  if (!contact(a, traffic ?? rival)) return;
  const c = { spec: a.spec, x: a.x, z: a.z, yaw: a.yaw, vx: a.v, vy: a.aside, r: 0, hit: 0 };
  if (traffic) collideTraffic(c, traffic); else { collideRival(c, rival); rival.lat = clamp(rival.lat, -edge, edge); }
  const dx = c.x - a.x, dz = c.z - a.z, ry = routeAt(route, a.s).yaw; a.v = max(-2.5, c.vx); a.aside = clamp(c.vy, -4, 4);
  a.s = clamp(a.s + dx * sin(ry) + dz * cos(ry), 0, route.length); a.lat = clamp(a.lat + dx * cos(ry) - dz * sin(ry), -edge, edge);
  const { x, z } = routeAt(route, a.s, a.lat); a.x = x; a.z = z;
}

// Behind the finish the rivals park at the kerb, one behind the other: nth is how many are there already, side is 1 (left) or -1.
export function parkRival(a, route, nth, side) {
  a.stop = route.length - 4 - nth * (a.spec.long + 2);
  a.slowing = max(6, a.v ** 2 / 2 / max(5, a.stop - a.s)); // as hard as it takes: braking before the line would cost it the race
  a.lane = side * max(1, along(route.half, a.stop) - 2.3 - a.spec.wide / 2);
}

// The traffic that the rivals will meet, as places along the route.
export function onRoute(route, rivals, traffic) {
  const found = [];
  for (const t of traffic) {
    const close = rivals.filter(a => abs(a.x - t.x) + abs(a.z - t.z) < 90).map(a => a.s / STEP | 0); if (!close.length) continue;
    let best = 9, at = -1;
    for (let i = max(0, min(...close) - 10); i < min(route.pts.length, max(...close) + 45); i++) { const d = hypot(route.pts[i][0] - t.x, route.pts[i][1] - t.z); if (d < best) { best = d; at = i; } }
    if (at < 0) continue;
    const [x, z] = route.pts[at], yaw = route.yaw[at], dx = t.x - x, dz = t.z - z, turn = cos(t.yaw - yaw), side = abs(turn), perp = abs(sin(t.yaw - yaw));
    found.push({ car: t, x: t.x, z: t.z, s: at * STEP + dx * sin(yaw) + dz * cos(yaw), v: t.v * turn, aside: t.v * sin(t.yaw - yaw), lat: dx * cos(yaw) - dz * sin(yaw), spec: { long: side * t.spec.long + perp * t.spec.wide, wide: side * t.spec.wide + perp * t.spec.long } });
  }
  return found;
}

export function collideRival(c, a) {
  const hit = contact(c, a);
  if (!hit) return;
  const { nx, nz, depth, o } = hit, ahead = nx * sin(a.yaw) + nz * cos(a.yaw), left = nx * cos(a.yaw) - nz * sin(a.yaw);
  const push = resolve(c, o, nx, nz, depth / 2, sin(a.yaw) * a.v, cos(a.yaw) * a.v, a.spec.mass) / a.spec.mass; // both give way the same
  a.v = max(-2.5, a.v - ahead * push); a.aside = clamp(a.aside - left * push, -4, 4);
  a.s = max(0, a.s - ahead * depth / 2); a.lat -= left * depth / 2;
}
