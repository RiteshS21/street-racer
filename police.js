// The police in free ride: notices broken traffic laws and sends cars after the player. The first follows the way the player really drove,
// the others take streets that lead to a place ahead of the player. All drive with the same physics as the player. Out of sight, they search.
import * as S from './sim.js';
import { vehicle } from './vehicles.js';

const { abs, min, max, hypot, sin, cos, atan2, sqrt, PI } = Math;
const USUAL = { motorway: 100, trunk: 80, primary: 60, secondary: 50, tertiary: 50, unclassified: 50, living_street: 20, service: 20 }; // km/h, where the map knows no limit; others 40
export const limitOf = s => s.limit || USUAL[s.type.replace('_link', '')] || 40;
const CRUMB = 3, SIGHT = 140, CAUGHT = 3, HIDE = [8, 10, 12], NERVE = [0.5, 0.58, 0.66]; // metres between two points of a way; metres they can see; seconds of standing still; by level: seconds out of sight to get away, share of the grip used in bends
const suv = vehicle('suv'), far = (a, b) => hypot(a.x - b.x, a.z - b.z);
// As strong as the player's own vehicle and the weather allow, so that a rickshaw has a chance too.
const patrol = me => {
  const base = me && me.power > 1000 && me.mass > 100 ? me : suv;
  const top = S.clamp(base.top * 1.05, 22, 70);
  const power = S.clamp(1.1 * base.power / base.mass, 50, 220) * suv.mass;
  return { ...suv, power, drag: power / (top ** 3), grip: min(2, base.grip * 1.05), top, quick: 6 };
};

export function createPolice(walls, left, grid = new S.SegmentGrid(), rnd = Math.random) {
  let trail = [], first = 0, known = 0, fast = 0, wrong = 0, against = 0, allowed = 0, calm = 0, crashCalm = 0, pushed = 0, risen = 0, wait = 0, long = 0, still = 0, gone = 0, alone = 0; // first: number of the oldest point kept, known: of the last one the police saw
  const police = { cars: [], level: 0, offences: [], caught: false, news: '', warning: '', seen: true, hidden: 0, held: 0, unit: 'km/h', step, report, clear, resetBust() { still = 0; police.held = 0; }, refreshSpecs(spec) { const p = patrol(spec); for (const c of police.cars) c.spec = p; } }; // hidden, held: 0 to 1, how close the player is to getting away or being caught
  const fmtSpeed = kmh => police.unit === 'mph' ? `${Math.round(kmh * 0.621371)} mph` : `${Math.round(kmh)} km/h`;
  function clear() { trail = []; first = known = fast = wrong = against = allowed = calm = crashCalm = pushed = risen = wait = long = still = gone = alone = 0; police.cars.length = 0; Object.assign(police, { level: 0, offences: [], caught: false, news: '', warning: '', seen: true, hidden: 0, held: 0 }); }
  function report(kind, words) {
    const again = police.offences.find(o => o.kind === kind);
    if (again && kind !== 'crash') return;
    if (again) again.times++; else police.offences.push({ kind, words, times: 1 });
    police.news = words; if (!police.level) { police.level = 1; wait = 2; risen = 12; gone = -15; /* time for the first one to arrive */ } else if (risen <= 0) { police.level = min(3, police.level + 1); risen = 12; }
  }

  function lawful(me) { // another street runs here too, where two meet or run side by side, and this direction is right there
    for (const s of grid.near(me.x, me.z, 12)) { const same = sin(me.yaw) * (s.bx - s.ax) + cos(me.yaw) * (s.bz - s.az); if (same * (s.oneway || same) > 0 && abs(same) > 0.8 * hypot(s.bx - s.ax, s.bz - s.az) && S.distToSegment(me.x, me.z, s) < s.w / 2 + 1) return true; }
    return false;
  }
  function judge(dt, me, street, bump, other) {
    if (me.isFoot) { fast = wrong = against = 0; police.warning = ''; return; }
    const v = hypot(me.vx, me.vy); calm = max(0, calm - dt); crashCalm = max(0, crashCalm - dt); pushed = max(0, pushed - dt); police.warning = '';
    const careful = other && other.v > 0.5 && abs(sin(other.yaw - me.yaw)) > 0.2 && !fast && !wrong && !against; // someone who comes across the way of a driver who keeps to the law is to blame
    if (bump > 4 && !careful && calm <= 0 && crashCalm <= 0 && !pushed) { report('crash', 'You hit another vehicle'); crashCalm = 5; }
    const limit = street ? limitOf(street) : 40;
    allowed = max(limit, allowed - 9 * dt); // behind a sign with a lower limit there is time to brake
    if (!street || calm > 0) { fast = wrong = against = 0; return; }
    const along = atan2(street.bx - street.ax, street.bz - street.az), same = cos(along - me.yaw), going = abs(me.vx) > 4 && abs(same) > 0.8;
    fast = v * 3.6 > allowed + 10 ? fast + dt : max(0, fast - 2 * dt);
    if (fast > 2.5) { report('fast', `Speeding: ${fmtSpeed(v * 3.6)} where ${fmtSpeed(limit)} is allowed`); fast = 0; }
    const dirSign = me.vx >= 0 ? 1 : -1;
    against = going && street.oneway && same * dirSign * street.oneway < 0 ? against + dt : 0;
    if (against > 0.8 && lawful(me)) against = 0;
    if (against > 3) { report('against', 'Wrong way in a one-way street'); against = 0; }
    // Which side of the middle; overtaking is allowed, staying there is not.
    const yaw = same > 0 ? along : along + PI, side = (me.x - street.ax) * cos(yaw) - (me.z - street.az) * sin(yaw), keep = left() ? 'left' : 'right';
    wrong = me.vx > 4 && abs(same) > 0.8 && !street.oneway && street.w >= 6 && (left() ? -side : side) > 1 ? wrong + dt : max(0, wrong - 2 * dt);
    if (wrong > 5) { report('side', `Driving on the wrong side: keep ${keep} here`); wrong = 0; }
    const due = kind => !police.offences.some(o => o.kind === kind); // during a chase only what would be a new offence
    police.warning = against > 0.8 && due('against') ? 'Wrong way: this is a one-way street' : wrong > 2 && due('side') ? `Keep ${keep}` : fast > 0.4 && due('fast') ? `Slow down: ${fmtSpeed(limit)} here` : '';
  }

  /* ---------- streets ---------- */
  function sees(a, b, reach = SIGHT) { // no wall in between
    const l = far(a, b); if (l < 1e-4) return true; if (l > reach) return false;
    const dx = (b.x - a.x) / l, dz = (b.z - a.z) / l, side = (px, pz, ux, uz, x, z) => ux * (z - pz) - uz * (x - px);
    for (let d = 0; d <= l; d = d === l ? l + 1 : min(l, d + 10)) for (const s of walls.near(a.x + dx * d, a.z + dz * d, 10)) {
      if (s.low || side(a.x, a.z, dx, dz, s.ax, s.az) * side(a.x, a.z, dx, dz, s.bx, s.bz) >= 0) continue;
      const ux = s.bx - s.ax, uz = s.bz - s.az; if (side(s.ax, s.az, ux, uz, a.x, a.z) * side(s.ax, s.az, ux, uz, b.x, b.z) < 0) return false;
    }
    return true;
  }
  const inView = (me, p) => { const d = far(me, p); return d < 20 || (p.x - me.x) * sin(me.yaw) + (p.z - me.z) * cos(me.yaw) > d * 0.45 && sees(me, p, 260); };
  function streetAt(p, reach = 30) { let best = reach, found = null; for (const s of grid.near(p.x, p.z, reach)) { const d = S.distToSegment(p.x, p.z, s); if (d < best && s.w >= 4.5) { best = d; found = s; } } return found; }
  const end = (s, dir) => dir > 0 ? { x: s.bx, z: s.bz } : { x: s.ax, z: s.az };
  const joins = { 1: new Map(), [-1]: new Map() }; let fresh = 0; // which streets meet at the end of one, kept for 10 seconds, because the map keeps loading
  function exits(s, dir) {
    let out = joins[dir].get(s); if (out) return out; const e = end(s, dir); joins[dir].set(s, out = []);
    for (const o of grid.near(e.x, e.z, 0.5)) if (o !== s && o.w >= 4.5) { const d = far(end(o, -1), e) < 0.5 ? 1 : far(end(o, 1), e) < 0.5 ? -1 : 0; if (d && !out.some(([a]) => a === o)) out.push([o, d]); }
    return out;
  }
  const turned = (s, dir, o, d) => abs(S.wrap(atan2((o.bx - o.ax) * d, (o.bz - o.az) * d) - atan2((s.bx - s.ax) * dir, (s.bz - s.az) * dir)));
  // The shortest way along the streets, as points CRUMB apart on the side people drive on.
  function route(from, to) {
    const a = streetAt(from), b = streetAt(to); if (!a || !b) return null;
    const open = [], done = { 1: new Set(), [-1]: new Set() }, add = (s, dir, back, cost) => { const e = end(s, dir); open.push({ s, dir, e, back, cost, guess: cost + far(e, to) }); }; let n = null;
    for (const dir of a === b ? [] : [1, -1]) add(a, dir, null, far(from, end(a, dir)) + (from.yaw !== undefined && sin(from.yaw) * (a.bx - a.ax) * dir + cos(from.yaw) * (a.bz - a.az) * dir < 0 ? 25 : 0)); // turning round takes time
    while (open.length && done[1].size + done[-1].size < 400) {
      let k = 0; for (let i = 1; i < open.length; i++) if (open[i].guess < open[k].guess) k = i;
      [n] = open.splice(k, 1); if (n.s === b) break; if (done[n.dir].has(n.s)) { n = null; continue; } done[n.dir].add(n.s);
      for (const [o, d] of exits(n.s, n.dir)) if (turned(n.s, n.dir, o, d) < 2.8) add(o, d, n, n.cost + hypot(o.bx - o.ax, o.bz - o.az)); n = null;
    }
    if (!n && a !== b) return null;
    const corners = [[to, b]]; for (let k = n?.back; k; k = k.back) corners.unshift([k.e, k.s]);
    const out = []; let p = from;
    for (const [q, s] of corners) { const l = far(p, q), yaw = atan2(q.x - p.x, q.z - p.z), o = s.oneway ? 0 : (left() ? 1 : -1) * min(1.5, s.w / 4); for (let d = CRUMB; d <= l || !out.length; d += CRUMB) out.push({ x: p.x + sin(yaw) * d + cos(yaw) * o, z: p.z + cos(yaw) * d - sin(yaw) * o }); p = q; }
    return out;
  }
  function ahead(me, street, metres) { // where the player will be if they keep going straight on
    if (!street) return me; let s = street, dir = sin(me.yaw) * (s.bx - s.ax) + cos(me.yaw) * (s.bz - s.az) > 0 ? 1 : -1, l = far(me, end(s, dir));
    while (l < metres) { let best = 1.2, way = null; for (const [o, d] of exits(s, dir)) { const t = turned(s, dir, o, d); if (t < best) { best = t; way = [o, d]; } } if (!way) break; [s, dir] = way; l += hypot(s.bx - s.ax, s.bz - s.az); }
    return end(s, dir);
  }

  /* ---------- cars ---------- */
  function follow(me) { // remembers the way the player drives
    const at = trail.at(-1), d = at ? far(me, at) : Infinity;
    if (d > 60 && at) { trail = []; first = known = 0; police.cars.length = 0; }
    if (d > CRUMB) trail.push({ x: me.x, z: me.z });
    if (trail.length > 260) { trail.shift(); first++; }
  }
  const crumb = n => trail[S.clamp(n - first, 0, trail.length - 1)];
  function spawn(me, street) { // never where the player can see it
    const role = [0, 1, 2].find(r => !police.cars.some(c => c.role === r)), last = first + trail.length - 1; let p = null, yaw = 0, way = null, at = 0; wait = 0.1;
    if (!role) for (at = last - 24; at > max(first, last - 60); at -= 6) if (far(crumb(at), me) > 45 && !inView(me, crumb(at))) { p = crumb(at); yaw = atan2(crumb(at + 2).x - p.x, crumb(at + 2).z - p.z); break; }
    for (let i = 0; i < 4 && !p; i++) {
      const a = me.yaw + (rnd() - 0.5) * (role ? 3.6 : 6.3), r = 90 + rnd() * 130, s = streetAt({ x: me.x + sin(a) * r, z: me.z + cos(a) * r }); if (!s || s.tunnel) continue;
      const q = { x: (s.ax + s.bx) / 2, z: (s.az + s.bz) / 2 }; if (far(q, me) < 70 || inView(me, q)) continue;
      way = route(q, role ? ahead(me, street, 40 + 4 * abs(me.vx)) : me); if (way?.length > 3 && way.length < 130) { [p] = way; yaw = atan2(way[2].x - p.x, way[2].z - p.z); at = 0; }
      break; // one search in a frame is enough
    }
    if (!p || police.cars.some(c => far(c, p) < 8)) return;
    police.cars.push(Object.assign(S.newCar(p.x, p.z, yaw, patrol(me.spec)), { vx: min(hypot(me.vx, me.vy), way ? 15 : 35), v: 0, kx: 0, kz: 0, kr: 0, at: at + 1, way, role, think: 1.5, look: 0, sight: false, stuck: 0, dodge: 0, beacon: true, slot: role % 2 ? 1 : -1 })); wait = 5;
  }
  function plan(c, dt, me, street) { // which way to go: `way`, or the player's own trail where that is null
    c.think -= dt; const arrived = c.way && c.at >= c.way.length - 2, take = way => { c.way = way; c.at = 0; c.think = 1.5; };
    if (police.seen && (c.sight && far(c, me) < 30 || !c.role && c.sight)) { if (c.way) { c.way = null; c.at = known; } return; }
    if (!police.seen) { // to where they last saw the player, then up and down the streets around it
      if (c.way ? arrived && c.think < 0 : c.at >= known - 2) { const p = crumb(known), a = rnd() * 6.3, r = 40 + rnd() * 90; take(route(c, { x: p.x + sin(a) * r, z: p.z + cos(a) * r }) ?? c.way); }
    } else if (c.think < 0 && (c.role || c.way)) take(route(c, c.role ? ahead(me, street, 40 + 4 * abs(me.vx)) : me) ?? c.way);
  }
  function drive(c, dt, me, traffic, street, ground) {
    const v = hypot(c.vx, c.vy), gap = far(me, c), mine = hypot(me.vx, me.vy), reach = 5 + v * 0.4, { level } = police; c.hit = 0;
    if ((c.look -= dt) < 0) { c.look = 0.15; c.sight = sees(c, me); }
    plan(c, dt, me, street);
    const at = c.way ? k => c.way[min(c.way.length - 1, k)] : crumb, last = c.way ? c.way.length - 1 : known;
    if (!c.way) c.at = max(c.at, first); while (c.at < last && far(at(c.at), c) < reach) c.at++;
    const room = me.spec.long / 2 + 8 + max(0, me.spec.tall - 1.6); // directly behind the player is where the camera is
    let goal = at(c.at), want = police.seen ? c.spec.top : 14, stop = false;
    if (police.seen && c.sight && gap < 25) { // close: comes up beside the player; from level 2 on, one gets in front and slows down
      const lead = (c.x - me.x) * sin(me.yaw) + (c.z - me.z) * cos(me.yaw), aside = (c.x - me.x) * cos(me.yaw) - (c.z - me.z) * sin(me.yaw), clear = lead > -me.spec.long / 2 || mine > 4 && abs(aside) > (me.spec.wide + c.spec.wide) / 2 + 0.1, front = c.role === 1 && level > 1, past = lead > (me.spec.long + c.spec.long) / 2 + 0.2, o = front && past ? 0 : c.slot * (me.spec.wide + c.spec.wide + 1) / 2, on = front ? 8 + mine * 0.5 : min(6, 1 + mine * 0.3);
      goal = { x: me.x + sin(me.yaw) * on + cos(me.yaw) * o, z: me.z + cos(me.yaw) * on - sin(me.yaw) * o };
      want = front && past ? mine * 0.7 : clear ? max(0, me.vx) + max(0, -lead - 1) * 1.4 + (front ? 5 : 0) : max(0, me.vx + (-lead - room) * 1.2);
    } else {
      for (let k = c.at; k < min(last - 4, c.at + 22); k += 2) { // slow enough for the bends ahead
        const [p, q, r] = [at(k), at(k + 2), at(k + 4)], turn = abs(S.wrap(atan2(r.x - q.x, r.z - q.z) - atan2(q.x - p.x, q.z - p.z))) / (2 * CRUMB);
        want = min(want, sqrt(NERVE[level - 1] * c.spec.grip * S.G / max(turn, 1e-3) + 2 * 7 * (k - c.at) * CRUMB));
      }
      stop = c.way && c.at >= last - 1; if (stop) want = 0; // there before the player: stands in the way
    }
    let dodge = 0;
    for (const t of traffic) { // round the vehicles in the way
      const dx = t.x - c.x, dz = t.z - c.z, before = dx * sin(c.yaw) + dz * cos(c.yaw), aside = dx * cos(c.yaw) - dz * sin(c.yaw);
      if (before > 0 && before < 8 + v * 0.9 && abs(aside) < (t.spec.wide + c.spec.wide) / 2 + 0.4) dodge = abs(aside) < 0.35 && c.dodge ? c.dodge : (aside > 0 ? -2.6 : 2.6);
    }
    c.dodge = dodge;
    const err = S.wrap(atan2(goal.x + cos(c.yaw) * dodge - c.x, goal.z - sin(c.yaw) * dodge - c.z) - c.yaw), back = c.stuck > 1.2 && c.stuck < 2.4;
    if (abs(err) > 1) want = min(want, 5);
    const g = ground ? ground(c) : null;
    S.stepCar(c, back ? { gas: 0, brake: 1, steer: -S.clamp(err * 3, -1, 1), handbrake: false } : { gas: c.vx < want ? 1 : 0, brake: c.vx > want + (want ? 1.5 : 0.3) ? 1 : 0, steer: S.clamp(err * 2.5, -1, 1), handbrake: false }, g ? g.onRoad : true, dt, g?.slope ?? 0, g?.side ?? 0);
    S.collideWalls(c, walls);
    c.stuck = v < 1.5 && gap > room + 3 && !stop && !back ? c.stuck + dt : 0;
    if (c.stuck > 5) { c.stuck = 0; if (!inView(me, c)) c.gone = true; } // another one comes
    if (![c.x, c.z, c.yaw, c.vx].every(Number.isFinite)) c.gone = true;
    return gap;
  }

  function bump(a, b) { // b is a police car: what collideTraffic does to its speed goes back into the physics
    b.v = b.vx; S.collideTraffic(a, b); if (!b.kx && !b.kz && !b.kr) return;
    b.vx += b.kx * sin(b.yaw) + b.kz * cos(b.yaw); b.vy += b.kx * cos(b.yaw) - b.kz * sin(b.yaw); b.r += b.kr; b.kx = b.kz = b.kr = 0;
  }

  // hit: how hard the player ran into someone in the traffic just now, in m/s, and who that was
  function step(dt, me, street, hit, traffic, other, ground) {
    if (police.caught) return;
    follow(me); judge(dt, me, street, hit, other);
    if (!police.level) return;
    let nearSeen = Infinity; const { cars } = police;
    for (const c of cars) { const gap = drive(c, dt, me, traffic, street, ground); if (c.sight) nearSeen = min(nearSeen, gap); }
    police.cars = cars.filter(c => !c.gone);
    police.cars.forEach((c, i) => {
      const was = me.hit, wasOwn = me.ownHit; me.hit = 0; bump(me, c);
      if (me.hit && !me.ownHit) pushed = 2;
      if (was > me.hit) { me.hit = was; me.ownHit = wasOwn; }
      for (const o of police.cars.slice(i + 1)) bump(c, o);
      for (const t of traffic) if (abs(t.x - c.x) + abs(t.z - c.z) < 18) S.collideTraffic(c, t);
      c.v = c.vx;
    });
    if ((fresh -= dt) < 0) { fresh = 10; joins[1].clear(); joins[-1].clear(); }
    wait -= dt; risen -= dt; gone = police.cars.some(c => c.sight) ? 0 : police.cars.length ? gone + dt : min(gone, 0);
    alone = !police.cars.length ? alone + dt : 0;
    if (alone > 15) { clear(); police.news = 'You got away'; calm = 6; return; }
    police.seen = gone < 1; if (police.seen) { known = first + trail.length - 1; if (police.cars.length) long += dt; } // for a moment they still know which way the player went
    if (long > 30) { long = 0; police.level = min(3, police.level + 1); }
    police.hidden = police.seen ? 0 : min(1, gone / HIDE[police.level - 1]);
    if (police.hidden === 1) { clear(); police.news = 'You got away'; calm = 6; return; }
    if (police.seen && police.cars.length < police.level && wait < 0) spawn(me, street);
    const bustDist = me.isFoot ? 5.5 : me.spec.long / 2 + 11 + max(0, me.spec.tall - 1.6);
    const bustSpeed = me.isFoot ? 1.0 : 3;
    still = nearSeen < bustDist && police.seen && hypot(me.vx, me.vy) < bustSpeed ? still + dt : 0; police.held = min(1, still / CAUGHT);
    if (still > CAUGHT) police.caught = true;
  }
  return police;
}
