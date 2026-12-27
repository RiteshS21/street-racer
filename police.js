// The police in free ride: notices broken traffic laws and sends cars after the player. They follow the way the player really drove,
// so they always have a street, and drive with the same physics as the player.
import * as S from './sim.js';
import { vehicle } from './vehicles.js';

const { abs, min, max, hypot, sin, cos, atan2, sqrt, PI } = Math;
const USUAL = { motorway: 100, trunk: 80, primary: 60, secondary: 50, tertiary: 50, unclassified: 50, living_street: 20, service: 20 }; // km/h, where the map knows no limit; others 40
export const limitOf = s => s.limit || USUAL[s.type.replace('_link', '')] || 40;
export const LOST = 150;
const CRUMB = 3,  AWAY = 10, CAUGHT = 2.5; // metres between two points of the trail; metres and seconds to get away; seconds of standing still
const normal = vehicle('suv'), SPEC = { ...normal, power: normal.power * 1.7, grip: 2, top: 70, quick: 6 };

export function createPolice(walls, left) {
  let trail = [], first = 0, fast = 0, wrong = 0, against = 0, calm = 0, wait = 0, long = 0, still = 0, gone = 0; // first: number of the oldest point kept
  const police = { cars: [], level: 0, offences: [], caught: false, news: '', step, report, clear };
  function clear() { trail = []; first = fast = wrong = against = wait = long = still = gone = 0; calm = 0; police.cars.length = 0; police.level = 0; police.offences = []; police.caught = false; police.news = ''; }
  function report(kind, words) {
    const again = police.offences.find(o => o.kind === kind);
    if (again && kind !== 'crash') return;
    if (again) again.times++; else police.offences.push({ kind, words, times: 1 });
    police.level = min(3, police.level + 1); police.news = words; gone = 0;
  }

  function judge(dt, me, street, bump) {
    const v = hypot(me.vx, me.vy); calm = max(0, calm - dt);
    if (bump > 2.5 && calm < 3) { report('crash', 'You hit another vehicle'); calm = 5; }
    if (!street || calm > 0) { fast = wrong = against = 0; return; }
    const limit = limitOf(street), along = atan2(street.bx - street.ax, street.bz - street.az), same = cos(along - me.yaw), going = me.vx > 4 && abs(same) > 0.8;
    fast = v * 3.6 > limit + 10 ? fast + dt : max(0, fast - 2 * dt);
    if (fast > 1.5) { report('fast', `Speeding: ${Math.round(v * 3.6)} km/h where ${limit} is allowed`); fast = 0; }
    against = going && street.oneway && same * street.oneway < 0 ? against + dt : 0;
    if (against > 2) { report('against', 'Wrong way in a one-way street'); against = 0; }
    // Which side of the middle; overtaking is allowed, staying there is not.
    const yaw = same > 0 ? along : along + PI, side = (me.x - street.ax) * cos(yaw) - (me.z - street.az) * sin(yaw);
    wrong = going && !street.oneway && street.w >= 6 && (left() ? -side : side) > 1 ? wrong + dt : max(0, wrong - 2 * dt);
    if (wrong > 4) { report('side', `Driving on the wrong side: keep ${left() ? 'left' : 'right'} here`); wrong = 0; }
  }

  function follow(me) { // remembers the way the player drives
    const end = trail.at(-1), d = end ? hypot(me.x - end.x, me.z - end.z) : Infinity;
    if (d > 60 && end) { trail = []; first = 0; police.cars.length = 0; }
    if (d > CRUMB) trail.push({ x: me.x, z: me.z });
    if (trail.length > 260) { trail.shift(); first++; }
  }
  const crumb = n => trail[max(0, min(trail.length - 1, n - first))];
  function spawn(me) {
    const last = first + trail.length - 1, at = max(first, last - 34), p = crumb(at), q = crumb(at + 2);
    if (police.cars.some(c => hypot(c.x - p.x, c.z - p.z) < 8)) return;
    const c = S.newCar(p.x, p.z, atan2(q.x - p.x, q.z - p.z), SPEC); Object.assign(c, { vx: min(hypot(me.vx, me.vy), 18), v: 0, kx: 0, kz: 0, kr: 0, at: at + 1, stuck: 0, beacon: true, slot: police.cars.length % 2 ? 1 : -1 });
    police.cars.push(c); wait = 4;
  }

  function drive(c, dt, me, traffic) {
    const v = hypot(c.vx, c.vy), last = first + trail.length - 1, gap = hypot(me.x - c.x, me.z - c.z), mine = hypot(me.vx, me.vy), reach = 5 + v * 0.4;
    c.at = max(c.at, first); while (c.at < last && hypot(crumb(c.at).x - c.x, crumb(c.at).z - c.z) < reach) c.at++;
    let aim = crumb(c.at), want = SPEC.top;
    if (c.at >= last - 3 && gap < 25) { // close: comes up beside the player
      const o = c.slot * (me.spec.wide + c.spec.wide + 0.5) / 2, on = min(6, 1 + mine * 0.3); aim = { x: me.x + sin(me.yaw) * on + cos(me.yaw) * o, z: me.z + cos(me.yaw) * on - sin(me.yaw) * o };
      want = max(0, me.vx) + max(0, gap - 5) * 0.8;
    } else for (let k = c.at; k < min(last - 4, c.at + 22); k += 2) { // slow enough for the bends ahead
      const [p, q, r] = [crumb(k), crumb(k + 2), crumb(k + 4)], turn = abs(S.wrap(atan2(r.x - q.x, r.z - q.z) - atan2(q.x - p.x, q.z - p.z))) / (2 * CRUMB);
      want = min(want, sqrt(0.95 * S.G / max(turn, 1e-3) + 2 * 7 * (k - c.at) * CRUMB));
    }
    let dodge = 0;
    for (const t of traffic) { // round the vehicles in the way
      const dx = t.x - c.x, dz = t.z - c.z, ahead = dx * sin(c.yaw) + dz * cos(c.yaw), aside = dx * cos(c.yaw) - dz * sin(c.yaw);
      if (ahead > 0 && ahead < 8 + v * 0.9 && abs(aside) < (t.spec.wide + c.spec.wide) / 2 + 0.4) dodge = aside > 0 ? -2.6 : 2.6;
    }
    const err = S.wrap(atan2(aim.x + cos(c.yaw) * dodge - c.x, aim.z - sin(c.yaw) * dodge - c.z) - c.yaw), back = c.stuck > 1.2 && c.stuck < 2.4;
    if (abs(err) > 1) want = min(want, 5);
    S.stepCar(c, back ? { gas: 0, brake: 1, steer: -S.clamp(err * 3, -1, 1), handbrake: false } : { gas: c.vx < want ? 1 : 0, brake: c.vx > want + 1.5 ? 1 : 0, steer: S.clamp(err * 2.5, -1, 1), handbrake: false }, true, dt);
    S.collideWalls(c, walls);
    c.stuck = v < 1.5 && gap > 12 || back ? c.stuck + dt : 0;
    if (c.stuck > 5) { const p = crumb(c.at + 1), q = crumb(c.at + 3); Object.assign(c, { x: p.x, z: p.z, yaw: atan2(q.x - p.x, q.z - p.z), vx: 3, vy: 0, r: 0, stuck: 0 }); }
    if (![c.x, c.z, c.yaw, c.vx].every(Number.isFinite)) c.broken = true;
    return gap;
  }
  function bump(a, b) { // b is a police car: what collideTraffic does to its speed goes back into the physics
    b.v = b.vx; S.collideTraffic(a, b); if (!b.kx && !b.kz && !b.kr) return;
    b.vx += b.kx * sin(b.yaw) + b.kz * cos(b.yaw); b.vy += b.kx * cos(b.yaw) - b.kz * sin(b.yaw); b.r += b.kr; b.kx = b.kz = b.kr = 0;
  }

  // hit: how hard the player ran into someone in the traffic just now, in m/s
  function step(dt, me, street, hit, traffic) {
    if (police.caught) return;
    follow(me); judge(dt, me, street, hit);
    if (!police.level) return;
    let near = Infinity;
    for (const c of police.cars) near = min(near, drive(c, dt, me, traffic));
    police.cars = police.cars.filter(c => !c.broken);
    police.cars.forEach((c, i) => { bump(me, c); for (const o of police.cars.slice(i + 1)) bump(c, o); for (const t of traffic) if (abs(t.x - c.x) + abs(t.z - c.z) < 18) S.collideTraffic(c, t); c.v = c.vx; });
    long += dt; if (long > 45) { long = 0; police.level = min(3, police.level + 1); }
    // Out of reach for a while: they give up. As long as they are, no new ones come.
    wait -= dt; gone = police.cars.length && near > LOST ? gone + dt : 0;
    if (gone > AWAY) { clear(); police.news = 'You got away'; calm = 6; return; }
    if (!gone && police.cars.length < police.level && wait < 0 && trail.length > 5) spawn(me);
    still = near < 9 && hypot(me.vx, me.vy) < 1.5 ? still + dt : 0;
    if (still > CAUGHT) police.caught = true;
  }
  return police;
}
