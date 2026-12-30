// The shape of the land: real heights, smoothed, with level ground across every street.
import * as S from './sim.js';

const ZOOM = 12, PX = 256, WORLD = 2 ** ZOOM * PX, STORE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
export const CELL = 5; // metres between the points of a section's ground
const { floor, max, min, PI } = Math;
// Hills are lower than in reality: the coarse data knows no walls, cuttings or bridges, which keep real streets on a steep slope level.
const RISE = 0.7;
const smooth = t => t * t * (3 - 2 * t);

let scratchCtx = null;
async function download(x, y) {
  const r = await fetch(`${STORE}${ZOOM}/${x}/${y}.png`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`land heights: ${r.status}`);
  const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    scratchCtx ??= new OffscreenCanvas(PX, PX).getContext('2d', { willReadFrequently: true });
    scratchCtx.clearRect(0, 0, PX, PX);
    scratchCtx.drawImage(image, 0, 0);
    const { data } = scratchCtx.getImageData(0, 0, PX, PX), heights = new Float32Array(PX * PX);
    // shortcut: land below sea level is raised to it, because the same data holds the sea floor; tell them apart when a polder or the Dead Sea matters.
    for (let i = 0; i < heights.length; i++) heights[i] = max(0, data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768);
    return heights;
  } finally {
    image.close();
  }
}

export function createLand(lat, lon, load = download) {
  const tiles = new Map(); let flat = false;
  // Where a point of the game's map is on the height picture, in pixels.
  const pixel = (x, z) => { const [la, lo] = S.unproject(x, z, lat, lon); return [(lo + 180) / 360 * WORLD - 0.5, (1 - Math.asinh(Math.tan(la * PI / 180)) / PI) / 2 * WORLD - 0.5]; };
  let patch = null, pi, pj; // the tile that was read last
  const at = (i, j) => { const t = tiles.get(floor(i / PX) + ',' + floor(j / PX)); return t?.heights ? t.heights[(j & 255) * PX + (i & 255)] : 0; };
  // Smooth curve through 16 neighbours: no kinks, and rough spots are averaged away.
  const raw = (x, z) => {
    if (flat) return 0;
    const [u, v] = pixel(x, z), i = floor(u), j = floor(v), w = t => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6], a = w(u - i), b = w(v - j);
    let h = 0; const ti = i - 1 >> 8, tj = j - 1 >> 8;
    if (i + 2 >> 8 === ti && j + 2 >> 8 === tj) { // all 16 on one tile, as nearly always
      if (!patch || ti !== pi || tj !== pj) { patch = tiles.get(ti + ',' + tj)?.heights; pi = ti; pj = tj; }
      if (patch) for (let n = 0, k = (j - 1 & 255) * PX + (i - 1 & 255); n < 4; n++, k += PX) h += b[n] * (a[0] * patch[k] + a[1] * patch[k + 1] + a[2] * patch[k + 2] + a[3] * patch[k + 3]);
      return h * RISE;
    }
    for (let n = 0; n < 4; n++) for (let m = 0; m < 4; m++) h += a[m] * b[n] * at(i + m - 1, j + n - 1);
    return h * RISE;
  };
  const around = (x, z, reach) => {
    const [a, b] = pixel(x - reach, z - reach), [c, d] = pixel(x + reach, z + reach), keys = [];
    for (let i = floor((a - 2) / PX); i <= floor((c + 2) / PX); i++) for (let j = floor((b - 2) / PX); j <= floor((d + 2) / PX); j++) keys.push([i, j]);
    return keys;
  };
  const get = ([i, j]) => {
    const key = i + ',' + j, old = tiles.get(key);
    if (old && !(old.failed && performance.now() > old.retry)) return old.done;
    const t = {}; tiles.set(key, t);
    t.done = load(i, j).then(h => { t.heights = h; land.version++; }, e => { console.warn(e); Object.assign(t, { failed: true, retry: performance.now() + 5000 }); });
    return t.done;
  };
  const land = {
    version: 0, raw,
    fetch: (x, z, reach) => { if (!flat) return Promise.all(around(x, z, reach).map(get)); },
    ready: (x, z, reach) => flat || around(x, z, reach).every(([i, j]) => tiles.get(i + ',' + j)?.heights),
    sea: (x, z, h) => !flat && h < 0.01 && land.ready(x, z, 1), // land lower than the sea counts too, see download()
    goFlat() { flat = true; },
  };
  return land;
}

// Cuts a convex shape, a list of [x, z, ...anything], along the edges of the ground's triangles, so that it can lie exactly on them.
export function cutToGround(shape, directions = 3) {
  let pieces = [shape];
  for (const line of [p => p[0] / CELL, p => p[1] / CELL, p => (p[0] + p[1]) / CELL].slice(0, directions)) {
    const out = [];
    for (let rest of pieces) {
      const at = rest.map(line), last = Math.ceil(max(...at) - 1e-6);
      for (let k = floor(min(...at) + 1e-6) + 1; k < last; k++) {
        const low = [], high = [];
        rest.forEach((p, i) => {
          const q = rest[(i + 1) % rest.length], a = line(p) - k, b = line(q) - k;
          if (a <= 0) low.push(p); if (a >= 0) high.push(p);
          if (a * b < 0) { const m = p.map((v, n) => v + (q[n] - v) * a / (a - b)); low.push(m); high.push(m); }
        });
        if (low.length > 2) out.push(low);
        rest = high;
      }
      if (rest.length > 2) out.push(rest);
    }
    pieces = out;
  }
  return pieces;
}

// The ground of one square section, `size` metres wide, as a grid of heights. It reaches a little further than the section, for streets that
// stick out. streets is a SegmentGrid that also knows the streets outside.
export const SKIRT = 15;
const SMOOTHING = 2, NEAR = 26; // passes; metres from a street where the ground starts to level out
// How much land around a section its shape depends on.
export const REACH = SKIRT + SMOOTHING * CELL + NEAR;
export function* shapeGround(land, streets, x0, z0, size) {
  const extra = SKIRT + SMOOTHING * CELL; x0 -= extra; z0 -= extra; size += 2 * extra;
  const n = size / CELL + 1, seen = new Set(); let heights = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL; let sum = 0, weight = 0, pull = 0;
      seen.clear();
      for (const s of streets.near(x, z, NEAR)) {
        if (seen.has(s)) continue; seen.add(s);
        // The ground beside a street takes the height of the middle of the street, so the street does not lean over.
        const dx = s.bx - s.ax, dz = s.bz - s.az, t = S.clamp(((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1), 0, 1), px = s.ax + dx * t, pz = s.az + dz * t;
        const d = Math.sqrt((x - px) ** 2 + (z - pz) ** 2), near = smooth(S.clamp((NEAR - d) / 10, 0, 1));
        if (!near) continue;
        // The street you are on decides, so that a neighbour higher up the slope tilts it little. A tunnel gives way to real streets.
        const edge = max(0, d - (s.w ?? 0) / 2), w = near / ((edge * edge + 0.3) ** 2 * (d * d + 2)) * (s.tunnel ? 0.02 : 1);
        sum += w * land.raw(px, pz); weight += w; pull = max(pull, near);
      }
      const h = pull < 1 ? land.raw(x, z) : 0;
      heights[j * n + i] = weight ? S.lerp(h, sum / weight, pull) : h;
    }
    yield;
  }
  // Streets side by side at different heights would leave a saw edge between them. Skip row edges so rows never wrap into each other.
  for (let pass = 0; pass < SMOOTHING; pass++) for (const step of [1, n]) {
    const from = heights; heights = from.slice();
    if (step === 1) {
      for (let j = 0; j < n; j++) { const row = j * n; for (let i = 1; i < n - 1; i++) { const k = row + i; heights[k] = (from[k - 1] + 2 * from[k] + from[k + 1]) / 4; } }
    } else {
      for (let j = 1; j < n - 1; j++) { const row = j * n; for (let i = 0; i < n; i++) { const k = row + i; heights[k] = (from[k - n] + 2 * from[k] + from[k + n]) / 4; } }
    }
    yield;
  }
  // The height exactly on the triangles that are drawn. Points outside take the slope of the nearest edge.
  const height = (x, z) => {
    const u = (x - x0) / CELL, v = (z - z0) / CELL, i = S.clamp(floor(u), 0, n - 2), j = S.clamp(floor(v), 0, n - 2), a = u - i, b = v - j, k = j * n + i;
    const h00 = heights[k], h10 = heights[k + 1], h01 = heights[k + n], h11 = heights[k + n + 1];
    return a + b < 1 ? h00 + (h10 - h00) * a + (h01 - h00) * b : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b);
  };
  return { height };
}
export const slopeOf = (height, x, z, d = 2.5) => [(height(x + d, z) - height(x - d, z)) / (2 * d), (height(x, z + d) - height(x, z - d)) / (2 * d)];
