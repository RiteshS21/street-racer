// The town around you from Overture Maps: OpenStreetMap plus Microsoft's and Google's satellite-traced buildings.
// Everything comes back as OpenStreetMap-style elements, so parseMap reads it like a reply from the backup server.
import { FetchSource, PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const STORE = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/', UNITS = 4096; // coordinate steps across one tile
const ROADS = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)$/;
const PRIVATE = /driveway|parking_aisle|drive_through/;
const GREEN = /^(park|garden|pitch|golf_course|grass|meadow|forest|wood|grassland)$/;
const size = ring => Math.abs(ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + (p.x - ring[0].x) * (q.y - ring[0].y) - (q.x - ring[0].x) * (p.y - ring[0].y); }, 0));

// Remembers what is already downloaded: driving on asks for the same few map tiles again and again.
const memory = new Map();
function remember(key, get) {
  const hit = memory.get(key) ?? get();
  memory.delete(key); memory.set(key, hit); // newest last
  hit.catch(() => { if (memory.get(key) === hit) memory.delete(key); }); // so that a failure can be retried
  if (memory.size > 40) memory.delete(memory.keys().next().value);
  return hit;
}
// PMTiles takes no signal for its first request, so a stalled one would hold up the game for ever.
const until = (signal, work) => {
  signal.throwIfAborted();
  let onAbort;
  return Promise.race([
    work,
    new Promise((_, fail) => { onAbort = () => fail(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); }),
  ]).finally(() => { if (onAbort) signal.removeEventListener('abort', onAbort); });
};
const parseArray = raw => { if (!raw) return []; try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; } };
async function findRelease(signal) {
  const list = await fetch(STORE + '?list-type=2&prefix=tiles/&delimiter=/', { signal });
  if (!list.ok) throw new Error(`Overture Maps: ${list.status}`);
  const newest = (await list.text()).match(/tiles\/\d{4}-\d\d-\d\d\.\d+\//g)?.sort().at(-1); // only the last two monthly releases are kept
  if (!newest) throw new Error('Overture Maps: no release found');
  return newest;
}

export async function fetchTown(lat, lon, radius, signal) {
  const newest = await remember('release', () => findRelease(signal));
  const dLat = radius / 110540, dLon = radius / (111320 * Math.cos(lat * Math.PI / 180));

  // Calls read(layers, tileX, tileY, toMap) for every tile of a theme that touches the area.
  async function theme(name, read) {
    const { tiles, zoom } = await remember(name, async () => {
      // Chromium can serve truncated/corrupt bytes from concurrent 206 Range responses in its HTTP cache; pmtiles only disables it on Windows by default.
      const source = new FetchSource(STORE + newest + name + '.pmtiles');
      if (/Chrome|Chromium|Edg|OPR|Brave/.test(globalThis.navigator?.userAgent ?? '')) source.chromeWindowsNoCache = true;
      const tiles = new PMTiles(source);
      return { tiles, zoom: (await until(signal, tiles.getHeader())).maxZoom };
    }), n = 2 ** zoom;
    const col = v => Math.floor((v + 180) / 360 * n), row = v => Math.floor((1 - Math.asinh(Math.tan(v * Math.PI / 180)) / Math.PI) / 2 * n);
    const jobs = [];
    for (let x = col(lon - dLon); x <= col(lon + dLon); x++) for (let y = row(lat + dLat); y <= row(lat - dLat); y++)
      jobs.push(remember([name, x, y].join(), () => tiles.getZxy(zoom, x, y, signal).then(t => t && new VectorTile(new PbfReader(new Uint8Array(t.data))).layers)).then(layers => layers && [layers, x, y]));
    const toMap = p => ({ lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * p.y / UNITS / n))) * 180 / Math.PI, lon: p.x / UNITS / n * 360 - 180 });
    for (const tile of await Promise.all(jobs)) if (tile) read(...tile, toMap);
  }
  const nearby = g => {
    if (!g.length) return false;
    let minLa = Infinity, maxLa = -Infinity, minLo = Infinity, maxLo = -Infinity;
    for (let i = 0; i < g.length; i++) {
      const p = g[i];
      if (p.lat < minLa) minLa = p.lat; if (p.lat > maxLa) maxLa = p.lat;
      if (p.lon < minLo) minLo = p.lon; if (p.lon > maxLo) maxLo = p.lon;
    }
    return minLa < lat + dLat && maxLa > lat - dLat && minLo < lon + dLon && maxLo > lon - dLon;
  };
  const elements = [], buildings = new Map(), nodes = { next: 1, joints: new Map(), cuts: new Map() };
  await Promise.all([
    theme('transportation', (layers, x, y, toMap) => {
      for (const { tags, ids, pts } of readRoads(layers, x, y, nodes)) {
        const geometry = pts.map(toMap);
        if (nearby(geometry)) elements.push({ type: 'way', tags, nodes: ids, geometry });
      }
    }),
    theme('buildings', (layers, x, y, toMap) => {
      for (const [f, rings] of shapes(layers.building, x, y)) {
        if (!rings[0]?.length) continue;
        const p = f.properties, geometry = rings[0].map(toMap), area = size(rings[0]), key = p.id + ',' + rings.part;
        // A building on a tile edge comes twice and one copy may be cut off: keep the larger.
        if (p.is_underground || !nearby(geometry) || buildings.get(key)?.area >= area) continue;
        buildings.set(key, { area, type: 'way', geometry, id: parseInt(p.id, 16) || 1, // the first 8 hex digits, only used to vary the look
          tags: { building: p.class === 'roof' ? 'roof' : 'yes', height: p.height, 'building:levels': p.num_floors } });
      }
    }),
    theme('base', (layers, x, y, toMap) => {
      for (const name of ['land_use', 'land', 'water']) for (const [f, rings] of shapes(layers[name], x, y)) {
        if (!rings[0]?.length) continue;
        const water = name === 'water', c = f.properties.class;
        if (c === 'ocean' && rings.length > 1) elements.push({ type: 'sea', rings: rings.map(r => r.map(toMap)) });
        // shortcut: only outer edges are drawn, so water around islands is left out; cut the holes when islands matter.
        if (water ? c === 'swimming_pool' || c === 'fountain' || rings.length > 1 : !GREEN.test(c)) continue;
        const geometry = rings[0].map(toMap);
        if (nearby(geometry)) elements.push({ type: 'way', tags: { natural: water ? 'water' : 'wood' }, geometry });
      }
      for (let i = 0; i < (layers.land?.length ?? 0); i++) {
        const f = layers.land.feature(i);
        if (f.type !== 1 || f.properties.class !== 'tree') continue;
        for (const [p] of f.loadGeometry()) if (p && p.x >= 0 && p.x < UNITS && p.y >= 0 && p.y < UNITS) { // the rim is repeated in the next tile
          const spot = toMap({ x: x * UNITS + p.x, y: y * UNITS + p.y });
          if (nearby([spot])) elements.push({ type: 'node', tags: { natural: 'tree' }, ...spot });
        }
      }
    }),
  ]);
  return { elements: elements.concat(...buildings.values()) };
}

// Every polygon in a layer as [feature, rings], outer ring first, in world steps.
function* shapes(layer, x, y) {
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    const polygons = [];
    for (const raw of f.loadGeometry()) {
      if (raw.length < 3) continue;
      let turn = 0;
      raw.forEach((p, k) => { const q = raw[(k + 1) % raw.length]; turn += p.x * q.y - q.x * p.y; });
      const ring = raw.map(p => ({ x: x * UNITS + p.x, y: y * UNITS + p.y }));
      if (turn > 0 || !polygons.length) polygons.push([ring]); else polygons.at(-1).push(ring); // holes run the other way round
    }
    for (const [part, rings] of polygons.entries()) yield [f, Object.assign(rings, { part })];
  }
}

// Overture lists the direction that is closed to everybody.
function oneWay(rules) {
  const closed = parseArray(rules).filter(r => r?.access_type === 'denied' && r.when?.heading && Object.keys(r.when).length === 1).map(r => r.when.heading);
  return closed.length !== 1 ? undefined : closed[0] === 'backward' ? 'yes' : '-1';
}

// The highest limit posted along this street, in the words of OpenStreetMap. Limits for some vehicles or times only are left out.
function speedLimit(rules) {
  const kmh = s => s.value * (s.unit === 'mph' ? 1.60934 : 1);
  const all = parseArray(rules).filter(r => r?.max_speed && !r.when && Number.isFinite(r.max_speed.value)).map(r => r.max_speed).sort((a, b) => kmh(b) - kmh(a));
  return all.length ? `${all[0].value}${all[0].unit === 'mph' ? ' mph' : ''}` : undefined;
}

// Streets, cut at the tile edge and given node ids that match wherever two pieces really join.
export function* readRoads(layers, x, y, nodes) {
  const joints = new Map(), roads = layers.segment;
  for (let i = 0; i < (layers.connector?.length ?? 0); i++) {
    const f = layers.connector.feature(i), pt = f.loadGeometry()[0]?.[0];
    if (pt) joints.set(f.properties.id, pt);
  }
  for (let i = 0; i < (roads?.length ?? 0); i++) {
    const f = roads.feature(i), p = f.properties;
    if (p.subtype !== 'road' || !ROADS.test(p.class) || PRIVATE.test(p.subclass)) continue;
    const tunnel = parseArray(p.road_flags).filter(r => r?.values?.includes?.('is_tunnel')).reduce((sum, r) => {
      const [a, b] = Array.isArray(r.between) && r.between.length >= 2 ? r.between : [0, 1];
      return sum + (b - a);
    }, 0);
    // shortcut: tunnels are drawn as open streets on the surface, dig them when the land can have holes
    const tags = { highway: p.class + (p.subclass === 'link' ? '_link' : ''), name: p['@name'], tunnel: tunnel > 0.5 ? 'yes' : undefined, oneway: oneWay(p.access_restrictions), maxspeed: speedLimit(p.speed_limits) };
    for (const line of f.loadGeometry()) {
      const pts = line.map(q => ({ x: q.x, y: q.y }));
      for (const item of parseArray(p.connectors)) if (item?.connector_id && joints.has(item.connector_id)) addJoint(pts, joints.get(item.connector_id), item.connector_id);
      for (const piece of cutToTile(pts)) {
        const ids = piece.map(q => {
          if (q.joint) { if (!nodes.joints.has(q.joint)) nodes.joints.set(q.joint, nodes.next++); return nodes.joints.get(q.joint); }
          if (!q.cut) return nodes.next++;
          // The next tile cuts the same street here too, but may round the spot differently.
          const cuts = nodes.cuts.get(p.id) ?? [], cx = x * UNITS + q.x, cy = y * UNITS + q.y;
          let same = cuts.find(c => Math.hypot(c.cx - cx, c.cy - cy) < 6);
          if (!same) { same = { cx, cy, id: nodes.next++ }; nodes.cuts.set(p.id, [...cuts, same]); }
          return same.id;
        });
        yield { tags, ids, pts: piece.map(q => ({ x: x * UNITS + q.x, y: y * UNITS + q.y })) };
      }
    }
  }
}

// Marks the junction's vertex on the line, adding one where the tile simplified it away.
function addJoint(pts, { x, y }, joint) {
  let best = 3, at = -1, along = 0; // further than 3 steps (about 2 m): the junction is on another piece of this street
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], dx = pts[i].x - a.x, dy = pts[i].y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
    if (d < best) { best = d; at = i; along = t; }
  }
  if (at < 0) return;
  const end = pts[along < 0.5 ? at - 1 : at];
  if (!end.joint && Math.hypot(end.x - x, end.y - y) < 0.5) end.joint = joint; else pts.splice(at, 0, { x, y, joint });
}

export function cutToTile(pts, size = UNITS) {
  const pieces = []; let piece = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y; let from = 0, to = 1;
    for (const [v, d] of [[a.x, dx], [a.y, dy]]) {
      if (!d) { if (v < 0 || v > size) to = -1; continue; }
      const t0 = -v / d, t1 = (size - v) / d;
      from = Math.max(from, Math.min(t0, t1)); to = Math.min(to, Math.max(t0, t1));
    }
    if (from > to || (from === to && (dx || dy))) { piece = null; continue; }
    const cut = t => ({ x: a.x + dx * t, y: a.y + dy * t, cut: true });
    if (!piece || from > 0) pieces.push(piece = [from > 0 ? cut(from) : a]);
    piece.push(to < 1 ? cut(to) : b);
    if (to < 1) piece = null;
  }
  return pieces;
}
