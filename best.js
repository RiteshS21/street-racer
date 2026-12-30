// The best run on each course. A course is known by a hash of its two ends, so nobody can read from the list where the player lives.
import { unproject } from './sim.js';

export const MARK = 20, KEEP = 40; // metres between two times on the way; runs remembered
const hash = words => { let h = 2166136261; for (const c of words) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
export const spotOf = ([x, z], here) => hash(unproject(x, z, here.latitude, here.longitude).map(v => v.toFixed(5)).join());
export const courseOf = (route, net, here) => route.ends.map(id => spotOf(net.pos.get(id), here)).join('-');

// The list: [key, seconds, times at the marks], the latest race first. The key starts with the course.
export function readRuns(words) {
  try {
    const list = JSON.parse(words);
    if (!Array.isArray(list)) return [];
    return list.filter(r => Array.isArray(r) && typeof r[0] === 'string' && Number.isFinite(r[1]) && r[1] > 0 && Array.isArray(r[2]) && r[2].every((v, i, a) => Number.isFinite(v) && (i === 0 || v >= a[i - 1]))).slice(0, KEEP);
  } catch { return []; }
}
export function addRun(list, run) {
  const old = list.find(r => r[0] === run[0]);
  return [old && old[1] <= run[1] ? old : run, ...list.filter(r => r !== old)].slice(0, KEEP);
}
// The two ends of the course raced last on this map, or undefined.
export function lastEnds(list, net, here) {
  if (!list.length) return;
  const ids = new Map(net.ids.map(id => [spotOf(net.pos.get(id), here), id]));
  return list.map(([key]) => key.split('|')[0].split('-').map(h => ids.get(h))).find(ends => ends.length === 2 && ends[0] !== undefined && ends[1] !== undefined && ends[0] !== ends[1]);
}
export function ghostAt(marks, t) { // metres from the start
  if (!marks?.length || t <= marks[0]) return 0;
  const last = marks.length - 1;
  if (t >= marks[last]) return MARK * last;
  let i = last; while (i > 0 && marks[i] > t) i--;
  const next = marks[i + 1];
  return MARK * (i + (next > marks[i] ? (t - marks[i]) / (next - marks[i]) : 0));
}
