// Everyday traffic on the streets around the player. The vehicles are simulated; how fast and how dense they run comes from
// live road speeds (TomTom) when the player has given a key, and from the time of day otherwise. No service shares the positions of real cars.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { VEHICLES } from './vehicles.js';
import * as S from './sim.js';

const { abs, min, max, hypot, sin, cos, atan2, sqrt, exp, floor, PI } = Math;
const NEAR = 170, FAR = 380, GONE = 450; // metres from the player: vehicles appear between NEAR and FAR
const FREE = { motorway: 28, trunk: 22, primary: 15, secondary: 13, tertiary: 11.5, service: 5, living_street: 5 }; // m/s on an empty street; others 9.5
const SHARE = { hatchback: 5, sedan: 4, suv: 4, van: 2, rickshaw: 5, scooter: 5, motorcycle: 5, minitruck: 2, truck: 1.5, bus: 1.5 };
const kind = s => s.type.replace('_link', '');

// Where people drive on the left: [south, north, west, east].
// shortcut: rough boxes, so towns near such a border may get the wrong side; use country outlines if that matters. Live data corrects it.
const LEFT = [[5, 28.5, 68, 92.5], [28.5, 37, 70, 81], [24, 31.5, 61.5, 70], [22, 29.4, 92.5, 97], [49.9, 61, -10.7, 1.8], [30, 41, 129.7, 142], [41, 45.6, 139.3, 146], [24, 30, 122.9, 131],
  [5.6, 15.5, 98, 102.4], [15, 20.4, 97.4, 101], [15, 17.8, 101, 104.8], [-11, 5.6, 95, 141], [4, 7.4, 113, 119.3], [-48, -10, 112, 180], [-35, -17, 11.7, 41], [-18, -8.2, 22, 41], [-12, 4.6, 29.6, 41.9],
  [34.5, 35.8, 32.2, 34.7], [35.7, 36.2, 14.1, 14.7], [17.6, 18.6, -78.5, -76.1], [22.15, 22.55, 113.82, 114.45]];
export const drivesLeft = (lat, lon) => LEFT.some(([s, n, w, e]) => lat > s && lat < n && lon > w && lon < e);
// 0 (deep night) to 1 (rush hour), by the sun's time at that place.
export function busyness(lon, now = Date.now()) {
  const h = (now / 3600e3 + lon / 15 + 24) % 24, bump = (at, wide) => exp(-(((h - at) / wide) ** 2));
  return min(1, 0.12 + 0.75 * bump(9.5, 1.8) + 0.45 * bump(13.5, 3) + 0.85 * bump(18.5, 2.2));
}

// Real speeds from TomTom, as a grid of lines { level, closed, left }. level: 0 standstill, 1 free road.
export async function fetchFlow(lat, lon, key, signal, reach = 900) {
  const zoom = 14, n = 2 ** zoom, dLat = reach / 110540, dLon = reach / (111320 * cos(lat * PI / 180)), grid = new S.SegmentGrid(); let lines = 0, left = 0;
  const col = v => floor((v + 180) / 360 * n), row = v => floor((1 - Math.asinh(Math.tan(v * PI / 180)) / PI) / 2 * n), jobs = [];
  for (let x = col(lon - dLon); x <= col(lon + dLon); x++) for (let y = row(lat + dLat); y <= row(lat - dLat); y++) jobs.push((async () => {
    const r = await fetch(`https://api.tomtom.com/traffic/map/4/tile/flow/relative/${zoom}/${x}/${y}.pbf?key=${encodeURIComponent(key)}`, { signal });
    if (!r.ok) throw Object.assign(new Error(`TomTom: ${r.status}`), { status: r.status });
    const layer = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))).layers['Traffic flow'];
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i), p = f.properties;
      if (p.traffic_level === undefined && !p.road_closure) continue;
      if (p.left_hand_traffic) left++; lines++;
      for (const line of f.loadGeometry()) {
        const pts = line.map(q => [(x + q.x / f.extent) / n * 360 - 180, Math.atan(Math.sinh(PI * (1 - 2 * (y + q.y / f.extent) / n))) * 180 / PI]).map(([lo, la]) => [(lo - lon) * 111320 * cos(lat * PI / 180), (lat - la) * 110540]);
        for (let k = 1; k < pts.length; k++) grid.add(pts[k - 1], pts[k], { level: p.traffic_level ?? 0, closed: !!p.road_closure });
      }
    }
  })());
  await Promise.all(jobs);
  return { grid, lines, left: lines ? left > lines / 2 : null };
}
// The measured line that fits this street best: close by and pointing the way we drive.
export function flowAt(flow, x, z, yaw) {
  let best = 14, found = null;
  for (const s of flow?.grid.near(x - flow.x, z - flow.z, 14) ?? []) {
    const turn = cos(atan2(s.bx - s.ax, s.bz - s.az) - yaw), score = S.distToSegment(x - flow.x, z - flow.z, s) + (turn > 0.7 ? 0 : turn < -0.7 ? 6 : 20);
    if (score < best) { best = score; found = s; }
  }
  return found;
}

const heading = (s, dir) => atan2((s.bx - s.ax) * dir, (s.bz - s.az) * dir);
const long = s => hypot(s.bx - s.ax, s.bz - s.az);

// Deterministic traffic signals shared between traffic.js and world.js GPU lamp shaders.
// Neighbouring crossings inside one 480 m cell share the same phase so divided boulevards stay synchronized.
export const SIGNAL_CYCLE = 56, SIGNAL_HALF = 28, SIGNAL_AMBER = 4, SIGNAL_ALL_RED = 2, SIGNAL_CELL = 480;
export const isSignalRoad = type => /^(trunk|primary|secondary|tertiary)(_link)?$/.test(type ?? '');
export function signalAt(x, z, yaw) {
  const i = floor(x / SIGNAL_CELL), j = floor(z / SIGNAL_CELL);
  const late = ((((i * 37 + j * 61) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE);
  return { late, axis: abs(sin(yaw)) > Math.SQRT1_2 ? 1 : 0 };
}
export function signalState(sig, time) {
  const t = (((time + sig.late) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  const local = sig.axis ? (t + SIGNAL_HALF) % SIGNAL_CYCLE : t;
  if (local < SIGNAL_HALF - SIGNAL_AMBER - SIGNAL_ALL_RED) return 'green';
  if (local < SIGNAL_HALF - SIGNAL_ALL_RED) return 'amber';
  return 'red';
}

// open(street): may the traffic use it? During a race the side streets are closed. bothWays: ignore one-way signs, or a race
// that runs against them would meet all of the traffic head-on.
export function createTraffic(grid, { left, count, busy, open = () => true, bothWays = false, rnd = Math.random }) {
  const all = [], types = VEHICLES.filter(v => SHARE[v.id]), total = types.reduce((n, v) => n + SHARE[v.id], 0);
  const signalCache = new Map();
  const pick = () => { let k = rnd() * total; return types.find(v => (k -= SHARE[v.id]) < 0) ?? types[0]; };
  const traffic = { all, left, flow: null, hoots: [], busy, share: null, pace: 1, bothWays, time: 0, step, fill, clear }; // share: chosen by the player instead of the time of day; pace: slower in bad weather

  const hasSignalAt = (s, dir) => {
    if (traffic.bothWays || !isSignalRoad(s.type)) return null;
    const ex = dir > 0 ? s.bx : s.ax, ez = dir > 0 ? s.bz : s.az;
    const key = `${Math.round(ex * 0.5)},${Math.round(ez * 0.5)}`;
    if (signalCache.has(key)) return signalCache.get(key);
    const yaw0 = heading(s, dir); let countCross = 0;
    for (const o of grid.near(ex, ez, 2)) {
      if (o === s || o.tunnel || o.w < 6 || kind(o) === 'service') continue;
      if (abs(sin(heading(o, 1) - yaw0)) > 0.5) countCross++;
    }
    const found = countCross > 0 ? { x: ex, z: ez } : null;
    if (signalCache.size > 1200) signalCache.clear();
    signalCache.set(key, found);
    return found;
  };

  const allowed = (s, dir) => traffic.bothWays || (!(s.oneway && s.oneway !== dir) && !(s.type.startsWith('motorway') && s.oneway !== dir));
  // How far left of the street's middle to drive.
  const lane = (t, s) => { const o = min(max(1.1, s.w / 4), s.w / 2 - 0.4); return s.oneway && !traffic.bothWays ? o * t.side : traffic.left ? o : -o; };
  function next(t, s, dir) { // the streets joined to the end of this one; prefers to go straight on and to stay on big roads
    const x = dir > 0 ? s.bx : s.ax, z = dir > 0 ? s.bz : s.az, yaw = heading(s, dir), seen = new Set(), ways = []; let sum = 0;
    for (const o of grid.near(x, z, 0.5)) {
      if (o === s || seen.has(o)) continue; seen.add(o);
      const d = hypot(o.ax - x, o.az - z) < 0.5 ? 1 : hypot(o.bx - x, o.bz - z) < 0.5 ? -1 : 0;
      if (!d || !allowed(o, d) || o.w < min(5, t.spec.road) || !open(o)) continue;
      const turn = abs(S.wrap(heading(o, d) - yaw)); if (turn > 2.6) continue;
      const weight = (turn < 0.5 ? 4 : 1) * o.w * (kind(o) === 'service' ? 0.05 : 1) * (o.w < t.spec.road ? 1e-3 : 1); // too narrow for a lorry, but better than standing there for ever
      ways.push([o, d, weight, S.wrap(heading(o, d) - yaw)]); sum += weight;
    }
    let k = rnd() * sum; const way = ways.find(w => (k -= w[2]) < 0); if (way && (ways.length < 2 || abs(way[3]) < 0.5)) way[3] = 0; return way; // a bend is no turning
  }
  function plan(t) { // keeps the route known for 45 m ahead
    let far = -t.along; for (const p of t.path) far += p.long;
    while (far < 45 && !t.end) {
      const { s, dir } = t.path.at(-1), way = next(t, s, dir);
      if (!way) { t.end = true; break; }
      const p = { s: way[0], dir: way[1], long: long(way[0]), yaw: heading(way[0], way[1]), turning: way[3] };
      t.path.push(p); far += p.long;
    }
  }
  function lanePoint(t, d) { // d metres on from the last point used
    let i = 0, along = t.along + d;
    while (i < t.path.length - 1 && along > t.path[i].long) along -= t.path[i++].long;
    const p = t.path[i], k = min(along, p.long) * p.dir, sx = p.dir > 0 ? p.s.ax : p.s.bx, sz = p.dir > 0 ? p.s.az : p.s.bz, mid = lane(t, p.s), edge = max(abs(mid), p.s.w / 2 - t.spec.wide / 2 + 0.2 + t.tight), o = S.clamp(mid + t.off, -edge, edge);
    const inv = p.long > 1e-6 ? 1 / p.long : 0;
    return { i, along: min(along, p.long), x: sx + (p.s.bx - p.s.ax) * inv * k + cos(p.yaw) * o, z: sz + (p.s.bz - p.s.az) * inv * k - sin(p.yaw) * o, yaw: p.yaw, o, mid, edge };
  }
  function spawn(me, near, now) {
    const a = rnd() * 2 * PI, r = near + rnd() * (FAR - near), x = me.x + sin(a) * r, z = me.z + cos(a) * r; let s = null, best = 25;
    if (now === undefined && r < 320 && cos(a - me.yaw) > 0.5) return; // not where the player would see it appear
    for (const o of grid.near(x, z, 25)) { const d = S.distToSegment(x, z, o) - (kind(o) === 'service' ? -20 : o.w); if (d < best) { best = d; s = o; } } // big roads carry more
    if (!s || long(s) < 0.5) return;
    const spec = pick(), dir = (!traffic.bothWays && s.oneway) || (rnd() < 0.5 ? 1 : -1);
    if (s.w < spec.road || !allowed(s, dir) || !open(s)) return;
    const flow = live(x, z, heading(s, dir)), crowd = flow ? 1.3 - flow.level : 0.8;
    if (flow?.closed || rnd() > crowd) return; // slow streets are full streets
    const t = { spec, side: rnd() < 0.5 ? 1 : -1, path: [{ s, dir, long: long(s), yaw: heading(s, dir) }], along: rnd() * long(s), v: 0, off: 0, lead: 0, kx: 0, kz: 0, kr: 0, spin: 0, steer: 0, stuck: 0, pass: 0, held: 0, tight: 0, bold: 0.85 + rnd() * 0.3, look: rnd() * 0.99, at: now, flowCd: 0 };
    Object.assign(t, lanePoint(t, 0));
    const blockList = traffic.avoid?.length ? [me, ...all, ...traffic.avoid] : [me, ...all];
    if (blockList.some(o => hypot(o.x - t.x, o.z - t.z) < 6 + ((o.spec?.long ?? 4) + spec.long) / 2)) return;
    t.v = speed(t); all.push(t);
  }
  const live = (...at) => traffic.share === null ? flowAt(traffic.flow, ...at) : null;
  function speed(t) {
    const { s, yaw } = t.path[0], lim = s.limit ? s.limit / 3.6 : (FREE[kind(s)] ?? 9.5), free = lim * t.bold;
    if (t.checked !== s || t.checkedFlow !== traffic.flow) {
      if (t.flowCd > 0 && t.checkedFlow === traffic.flow && t.checked !== null) t.flowCd--;
      else { t.checked = s; t.checkedFlow = traffic.flow; t.flow = live(t.x, t.z, yaw); t.flowCd = 15; }
    }
    return min(t.spec.top * 0.8, traffic.pace * free * (t.flow ? max(0.12, t.flow.level) : max(0.3, 1.05 - 0.4 * traffic.busy)));
  }
  function fill(me, near = 45) { for (let i = 0; i < count * 30 && all.length < count * wanted(); i++) spawn(me, near, 0); }
  function clear(x, z, r) { all.splice(0, all.length, ...all.filter(t => hypot(t.x - x, t.z - z) > r)); signalCache.clear(); }
  const wanted = () => traffic.share ?? 0.3 + 0.7 * traffic.busy;

  // Moves aside within its street: for a horn or a siren behind it, for someone who comes at it, and round someone who stands in its way.
  function dodge(t, dt, racers) {
    let goal = 0, quick = 2, bestAhead = Infinity; const round = t.round, gap = 0.4 - t.tight / 2; t.round = t.clear = null; t.calm = 99; t.tight = t.held > 3 || round && t.tight ? 0.5 : 0; // after a while it squeezes past, with two wheels on the kerb
    const list = t.stuck > 2 + t.look * 3 && t.behind ? [...racers, t.behind] : racers;
    const scan = traffic.avoid?.length ? [...list, ...traffic.avoid] : list;
    for (const o of scan) {
      const dx = o.x - t.x, dz = o.z - t.z; if (abs(dx) + abs(dz) > 70) continue;
      const ahead = dx * sin(t.yaw) + dz * cos(t.yaw), same = cos(o.yaw - t.yaw), wide = (t.spec.wide + abs(same) * o.spec.wide + (1 - abs(same)) * o.spec.long) / 2, close = (t.spec.long + o.spec.long) / 2;
      if (ahead < 0 && !(round && ahead > -close - 1 && abs(o.v) < 1)) { // still beside the one it goes round: stays out
        if ((o.horn || o.beacon) && ahead > (o.beacon ? -45 : -30) && same > 0.7 && abs(dx * cos(t.yaw) - dz * sin(t.yaw)) < 3.5) { const at = lanePoint(t, 0); goal = Math.sign(at.mid) * at.edge - at.mid; t.calm = max(3, speed(t) * 0.6); bestAhead = 0; }
        continue;
      }
      if (ahead > 45 || ahead >= bestAhead) continue;
      const at = lanePoint(t, max(0, ahead - t.lead)), turn = cos(at.yaw), left = dx - (at.x - t.x), aside = left * turn - (dz - (at.z - t.z)) * sin(at.yaw), there = at.o + aside; // there: how far left of the street's middle it is
      if (o.isFoot) { // yield cleanly to pedestrians without swerving onto pavements
        if (abs(there - at.mid) < wide + 0.6 && ahead < 24 + t.v * 1.4) { t.calm = min(t.calm, max(0, sqrt(6 * max(0, ahead - t.spec.long / 2 - 2.5)))); bestAhead = ahead; }
        continue;
      }
      if (cos(o.yaw - at.yaw) < -0.6 && o.v > 4) {
        if (ahead > close + (t.v + o.v) * 2 || abs(there - at.mid) > wide + 0.5) continue;
        goal = (abs(there - at.mid) < 0.5 ? Math.sign(at.mid) : Math.sign(at.mid - there)) * at.edge - at.mid; t.calm = 4; quick = 5; bestAhead = ahead; if (!(t.waits < 0)) { t.waits = -4; traffic.hoots.push(t); }
      } else if (abs(o.v) < 1 && ahead < 30) { // the nearest way past it that is free
        if (abs(there - at.mid) >= wide + 0.3) { t.clear = o; continue; } // in a bend it may stand before its nose and yet not on its way
        const ways = [there + wide + gap, there - wide - gap].filter(w => abs(w) <= at.edge).sort((a, b) => abs(a - at.mid) - abs(b - at.mid));
        const way = ways.find(w => w * at.mid > 0 || round || !all.some(c => { const x = c.x - t.x, z = c.z - t.z, far = x * sin(t.yaw) + z * cos(t.yaw); return c !== t && c !== o && (c.v > 0.5 || c.look > t.look) && far > 0 && far < ahead + 15 + c.v * 4 && cos(c.yaw - t.yaw) < -0.5 && abs(x * cos(t.yaw) - z * sin(t.yaw)) < 7; }));
        if (way !== undefined) { goal = way - at.mid; t.round = o; t.calm = 4; bestAhead = ahead; }
      }
    }
    t.off += S.clamp(goal - t.off, -quick * dt, quick * dt);
  }

  // racers: the player and the rivals, { x, z, yaw, v, spec }; horn: it hoots, beacon: it has a siren
  function step(dt, me, racers) {
    traffic.time += dt;
    for (let i = all.length - 1; i >= 0; i--) { const d = hypot(all[i].x - me.x, all[i].z - me.z); if (d > GONE || (all[i].lost && d > 60)) all.splice(i, 1); }
    for (let i = 0; i < 6 && all.length < count * wanted(); i++) spawn(me, NEAR);
    for (const t of all) {
      plan(t); dodge(t, dt, racers);
      const reach = (3 + t.spec.long * 0.35 + t.v * 0.45) * (1 - t.tight), to = lanePoint(t, 0);
      // Slide the point it steers for along the lane, so that it stays `reach` ahead.
      let gap = hypot(to.x - t.x, to.z - t.z), aim = to;
      for (let k = 0; k < 40 && gap < reach; k++) {
        aim = lanePoint(t, 0.5);
        while (aim.i-- > 0) t.path.shift(); t.along = aim.along; plan(t);
        gap = hypot(aim.x - t.x, aim.z - t.z);
        if (t.end && t.path.length === 1 && t.along >= t.path[0].long) break;
      }
      t.lead = gap; // the point it steers for is so far ahead of it
      const bend = S.wrap(atan2(aim.x - t.x, aim.z - t.z) - t.yaw), last = t.path[0];
      let want = min(t.calm, t.pass > 0 ? min(4, speed(t)) : speed(t)); t.behind = null;
      want = min(want, 2.5 + 3.2 / max(0.1, abs(bend)));
      t.signal = t.round ? Math.sign(t.off) : last.turning && t.along < gap + 3 ? Math.sign(last.turning) : 0; // the side it indicates to: 1 left, -1 right
      let d = last.long - t.along + gap; // slow down in time for the corners ahead
      for (let k = 1; k < t.path.length; k++) {
        const turn = abs(S.wrap(t.path[k].yaw - t.path[k - 1].yaw));
        if (turn > 0.15) want = min(want, sqrt((2.5 + 2.5 / turn) ** 2 + 5 * max(0, d - reach)));
        if (!t.signal && t.path[k].turning && d - reach < 30) t.signal = Math.sign(t.path[k].turning);
        d += t.path[k].long;
      }
      if (t.end) want = min(want, sqrt(5 * max(0, d - reach)));
      // Yield to deterministic red/amber traffic lights at major urban intersections (unless unable to stop safely).
      let atRed = false;
      const sigNode = hasSignalAt(last.s, last.dir);
      if (sigNode) {
        const stopGap = last.long - t.along - t.spec.long / 2 - 4.5;
        if (stopGap > -1.5 && stopGap < 48) {
          const st = signalState(signalAt(sigNode.x, sigNode.z, last.yaw), traffic.time);
          if (st !== 'green' && stopGap >= (t.v * t.v) / 9 - 1) {
            want = min(want, stopGap <= 0.3 ? 0 : sqrt(6 * stopGap));
            if (stopGap < 3) atRed = true;
          }
        }
      }
      // A dead end: turn round where the street stops.
      if (t.end && d - reach < 1.5 && t.v < 1.5) {
        const p = t.path.at(-1);
        if (allowed(p.s, -p.dir)) { t.path = [{ ...p, dir: -p.dir, yaw: heading(p.s, -p.dir) }]; t.along = min(p.long, 0.1); t.end = false; } else t.lost = true;
      }
      const blocked = (way, gap) => { // gap: metres it leaves when it stops
        const f = [sin(t.yaw), cos(t.yaw)], view = min(70, 25 + t.v * 4);
        for (const o of way) {
          if (o === t || o === t.round || o === t.clear) continue;
          const dx = o.x - t.x, dz = o.z - t.z; if (abs(dx) + abs(dz) > view) continue;
          const ahead = dx * f[0] + dz * f[1], aside = abs(dx * f[1] - dz * f[0]), same = cos(o.yaw - t.yaw), room = ahead - t.spec.long / 2 - (abs(same) * o.spec.long + (1 - abs(same)) * o.spec.wide) / 2;
          const cut = sin(t.yaw - o.yaw); // at a crossing: whoever gets there first goes first, and a racer always does
          if (abs(cut) > 0.5 && !o.isFoot) {
            const mine = (dx * cos(o.yaw) - dz * sin(o.yaw)) / cut, its = (dx * f[1] - dz * f[0]) / cut, stop = mine - (o.spec.wide + t.spec.long) / 2 - 1, when = mine / max(2, t.v), then = its / max(0.1, o.v);
            if (stop > 0 && its > 0 && abs(when - then) < 1 + (t.spec.long + o.spec.long) / 2 / max(3, t.v) && (then < when || way !== all)) want = min(want, sqrt(6 * stop));
          }
          if (ahead < 0.5 || aside > (t.spec.wide + abs(same) * o.spec.wide + (1 - abs(same)) * o.spec.long) / 2 + 0.25) continue;
          if (room > 4 + t.v * 1.2 + t.v * t.v / 8) continue;
          const most = max(0, o.v * same * 0.95) + sqrt(6 * max(0, room - gap)); if (most < want) { want = most; t.behind = o; }
        }
      };
      if (t.round && t.tight) want = min(want, 1.8); // squeezes past at walking pace
      const freely = want; blocked(racers, 5); const alone = want; t.held = !atRed && freely > 1 && alone < 0.5 && t.v < 1 ? t.held + dt : 0;
      const footBlocker = t.behind?.isFoot;
      t.waits = !atRed && (t.waits < 0 || (!footBlocker && freely > 2 && alone < 0.5 && t.v < 1)) ? (t.waits ?? 0) + dt : 0; // a racer is in the way: it hoots
      if (!atRed && !footBlocker && t.waits > 1.5 + t.look * 2) { t.waits = -4; traffic.hoots.push(t); }
      if (t.pass <= 0) { blocked(all, 1.6); if (traffic.avoid?.length) blocked(traffic.avoid, 2.0); }
      // Two that wait for each other would wait for ever, so after a while one edges past.
      t.stuck = !atRed && t.v < 0.4 && alone > 1 ? t.stuck + dt : 0;
      if (t.stuck > 3 + t.look * 4 && !(t.behind?.pass > 0)) { t.pass = 2.5; t.stuck = 0; } else t.pass = max(0, t.pass - dt);
      const hitMag = hypot(t.kx, t.kz);
      t.dazed = max(0, (t.dazed ?? 0) - dt);
      if (hitMag > 1.5) { if (!t.dazed) t.v *= 0.7; t.dazed = 2.5; }
      if (t.dazed) want = 0;

      t.v = max(0, t.v + S.clamp(want - t.v, -7 * dt, min(2.6, t.spec.power * 0.5 / t.spec.mass / max(2, t.v)) * dt));
      const curv = S.clamp(2 * sin(S.clamp(bend, -1.5, 1.5)) / max(gap, 0.5), -1 / (t.spec.long * 0.95), 1 / (t.spec.long * 0.95));
      t.turn = curv * t.v;
      t.steer = S.clamp(curv * t.spec.long * 0.8, -0.5, 0.5);
      t.yaw += (t.turn + t.kr) * dt;
      t.x += (sin(t.yaw) * t.v + t.kx) * dt; t.z += (cos(t.yaw) * t.v + t.kz) * dt; t.spin += t.v * dt;
      const fade = exp(-2.2 * dt); t.kx *= fade; t.kz *= fade; t.kr *= fade;
      t.braking = want < t.v - 0.6 || (atRed && t.v < 0.8);
    }
  }
  return traffic;
}
