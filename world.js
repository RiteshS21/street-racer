// Turns parsed map data into the 3D scene: ground, roads, buildings, trees, street furniture.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as S from './sim.js';
import treesGlb from './assets/trees.glb';
import parked1 from './assets/parked-car.glb';
import parked2 from './assets/parked-car_hatchback.glb';
import asphalt from './assets/asphalt.webp';
import asphaltN from './assets/asphalt-n.webp';
import paving from './assets/paving.webp';
import pavingN from './assets/paving-n.webp';
import grass from './assets/grass.webp';
import grassN from './assets/grass-n.webp';
import slate from './assets/slate.webp';
import slateN from './assets/slate-n.webp';
import tiles from './assets/tiles.webp';
import tilesN from './assets/tiles-n.webp';
import concrete from './assets/concrete.webp';
import plaster from './assets/plaster.webp';
import plasterN from './assets/plaster-n.webp';
import plasterM from './assets/plaster-m.webp';
import brick from './assets/brick.webp';
import brickN from './assets/brick-n.webp';
import brickM from './assets/brick-m.webp';
import block from './assets/block.webp';
import blockN from './assets/block-n.webp';
import blockM from './assets/block-m.webp';
import door from './assets/door.webp';
import manhole from './assets/manhole.webp';

const { hypot, sin, cos, min, max, abs, PI, floor } = Math;

export const loadModel = async bytes => (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')).scene;

const images = { asphalt, paving, grass, slate, tiles, concrete, plaster, brick, block, door, manhole };
const data = { asphaltN, pavingN, grassN, slateN, tilesN, plasterN, plasterM, brickN, brickM, blockN, blockM };
let art; // textures and models, loaded once
async function loadArt() {
  const loader = new THREE.TextureLoader();
  const load = async ([name, url]) => {
    const t = await loader.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (name in images) t.colorSpace = THREE.SRGBColorSpace;
    return [name, t];
  };
  const [textures, trees, ...parked] = await Promise.all([
    Promise.all(Object.entries({ ...images, ...data }).map(load)), loadModel(treesGlb), loadModel(parked1), loadModel(parked2)]);
  return { ...Object.fromEntries(textures), trees, parked };
}

/* ---------- geometry ---------- */
const dir = (a, b) => { const x = b[0] - a[0], z = b[1] - a[1], l = hypot(x, z); return l > 1e-4 ? [x / l, z / l] : null; };

// Collects triangles in plain arrays; one instance becomes one mesh.
class Soup {
  p = []; uv = []; c = []; idx = [];
  vert(x, y, z, u, v, col) { this.p.push(x, y, z); this.uv.push(u, v); if (col) this.c.push(col.r, col.g, col.b); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  mesh(mat, order) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    if (order !== undefined) m.renderOrder = order;
    return m;
  }
  // Flat strip along a line, `shift` metres to its side. Flat things use world metres as texture coordinates.
  ribbon(pts, w, { shift = 0, colorAt } = {}) {
    let last;
    pts.forEach(([x, z], i) => {
      const a = pts[max(0, i - 1)], b = pts[min(pts.length - 1, i + 1)];
      const d1 = dir(a, pts[i]) ?? dir(pts[i], b), d2 = dir(pts[i], b) ?? d1;
      if (!d1 || !d2) return;
      let nx = -(d1[1] + d2[1]), nz = d1[0] + d2[0]; const l = hypot(nx, nz) || 1;
      nx /= l; nz /= l;
      const k = 1 / max(0.5, abs(-d1[1] * nx + d1[0] * nz)), col = colorAt?.(i); // mitre joint
      const v = [shift + w / 2, shift - w / 2].map(o => { const px = x + nx * k * o, pz = z + nz * k * o; return this.vert(px, 0, pz, px, pz, col); });
      if (last) { this.tri(last[0], v[0], last[1]); this.tri(last[1], v[0], v[1]); }
      last = v;
    });
  }
  disc(x, z, r) {
    const o = this.vert(x, 0, z, x, z);
    for (let i = 0; i <= 12; i++) { const a = i / 6 * PI, px = x + cos(a) * r, pz = z + sin(a) * r, v = this.vert(px, 0, pz, px, pz); if (i) this.tri(o, v, v - 1); }
  }
  polygon(pts, y, col) {
    const v = pts.map(([x, z]) => this.vert(x, y, z, x, z, col));
    // Points are normalised so that this winding faces up.
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(...p)), [])) this.tri(v[a], v[c], v[b]);
  }
  // A band sticking out of a building's walls: plinths and cornices.
  band(pts, out, y0, y1, col) {
    const o = grow(pts, out);
    pts.forEach((p, i) => {
      const j = (i + 1) % pts.length, q = pts[j], a = o[i], b = o[j], len = hypot(b[0] - a[0], b[1] - a[1]);
      const put = (r, y, u, w) => this.vert(r[0], y, r[1], u, w, col), h = y1 - y0;
      this.quad(put(a, y0, 0, 0), put(a, y1, 0, h), put(b, y1, len, h), put(b, y0, len, 0));
      this.quad(put(a, y1, 0, 0), put(p, y1, 0, out), put(q, y1, len, out), put(b, y1, len, 0));
      if (y0 > 1) this.quad(put(p, y0, 0, out), put(a, y0, 0, 0), put(b, y0, len, 0), put(q, y0, len, out));
    });
  }
}
// Moves every wall of a footprint outwards by d.
function grow(pts, d) {
  return pts.map((p, i) => {
    const e1 = dir(pts.at(i - 1), p), e2 = dir(p, pts[(i + 1) % pts.length]);
    if (!e1 || !e2) return p;
    let nx = e1[1] + e2[1], nz = -e1[0] - e2[0]; const l = hypot(nx, nz);
    if (l < 0.2) return p;
    nx /= l; nz /= l;
    const k = d / max(0.4, nx * e1[1] - nz * e1[0]);
    return [p[0] + nx * k, p[1] + nz * k];
  });
}

/* ---------- materials ---------- */
// Ground layers all lie at y=0. They are painted in renderOrder right after the base ground, so they need no depth test.
const std = o => new THREE.MeshStandardMaterial({ roughness: 1, ...o });
const layer = o => std({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, ...o });
// See-through layers. Custom blending keeps them in the same early drawing pass; `transparent` would move them to the end.
const decal = o => layer({ blending: THREE.CustomBlending, ...o });

// Large soft light and dark patches hide that a texture repeats.
function patchy(mat, amount) {
  mat.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { vec3 a = texture2D(map, vMapUv * 0.043).rgb, b = texture2D(map, vMapUv.yx * 0.0137).rgb;
        diffuseColor.rgb *= clamp(1.0 + ${amount.toFixed(1)} * (dot(a + b, vec3(0.333)) - dot(textureLod(map, vMapUv, 20.0).rgb, vec3(0.667))), 0.55, 1.5); }`);
  };
  mat.customProgramCacheKey = () => 'patchy' + amount;
  return mat;
}
function surface(map, normalMap, metres, o) {
  for (const t of [map, normalMap]) t.repeat.set(1 / metres, 1 / metres);
  return { map, normalMap, ...o };
}

// One tile is one window on one floor. The mask's red channel marks bare wall, which takes the building's colour.
function facade(map, normalMap, mask) {
  const m = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: mask, metalnessMap: mask, metalness: 1, roughness: 1, vertexColors: true, envMapIntensity: 1.5 });
  m.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `
      vec3 mask = texture2D(roughnessMap, vRoughnessMapUv).rgb;
      float rnd = fract(sin(dot(floor(vMapUv) + floor(vColor.rg * 97.0), vec2(12.9898, 78.233))) * 43758.5453);
      vec2 cell = fract(vMapUv);
      float glass = smoothstep(0.5, 0.9, mask.b), frame = (1.0 - mask.r) * (1.0 - glass);
      diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb, mask.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(fract(vColor.b * 31.0) > 0.35 ? 0.62 : 0.07), frame);
      diffuseColor.rgb *= mix(1.0, 0.35 + 0.65 * rnd, glass);
      // Some windows have a blind pulled part of the way down.
      float blind = glass * step(0.55, rnd) * step(0.8 - fract(rnd * 17.0) * 0.55, cell.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.47, 0.41), blind);
      // Dirt: splash at street level, streaks below each sill.
      float streak = texture2D(map, vec2(vMapUv.x * 1.7, vMapUv.y * 0.05)).r;
      diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 0.7, vMapUv.y));
      diffuseColor.rgb *= 1.0 - mask.r * 0.16 * smoothstep(0.2, 0.0, cell.y) * smoothstep(0.32, 0.2, abs(cell.x - 0.5)) * (0.4 + streak);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - blind;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(max(roughnessFactor, 0.6), 0.06, glass);');
  };
  return m;
}

/* ---------- scene ---------- */
let seed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same town looks the same every time
export async function buildWorld(map, route) {
  art ??= await loadArt();
  seed = 1;
  const world = new THREE.Group(), roadGrid = new S.SegmentGrid(), walls = new S.SegmentGrid();
  const urban = min(1, map.buildings.length / 700); // dense towns are paved between buildings, open country is grass
  const grassLook = surface(art.grass, art.grassN, 5), paved = surface(art.asphalt, art.asphaltN, 2.6), slabs = surface(art.paving, art.pavingN, 1.6);

  const ground = new THREE.PlaneGeometry(9000, 9000).rotateX(-PI / 2);
  const base = new THREE.Mesh(ground, urban > 0.85 ? patchy(std({ ...paved, color: 0xd8d0c4, normalScale: new THREE.Vector2(0.4, 0.4) }), 2) : patchy(std({ ...grassLook, color: 0xb9c296 }), 1.6));
  base.receiveShadow = true; base.renderOrder = -10;
  world.add(base);

  const green = new Soup(), water = new Soup();
  for (const a of map.areas) (a.water ? water : green).polygon(a.pts, 0);
  world.add(green.mesh(patchy(layer({ ...grassLook, color: 0xb4c48a }), 1.6), -9), water.mesh(layer({ color: 0x1d3a48, roughness: 0.06 }), -8));

  const kerb = new Soup(), pave = new Soup(), gutter = new Soup(), road = new Soup(), edge = new Soup(), inner = new Soup(), paint = new Soup(), tracks = new Soup();
  map.roads.forEach((r, id) => {
    for (let i = 1; i < r.pts.length; i++) roadGrid.add(r.pts[i - 1], r.pts[i], { w: r.w, name: r.name, id });
    const strip = (soup, w) => { soup.ribbon(r.pts, w); soup.disc(...r.pts[0], w / 2); soup.disc(...r.pts.at(-1), w / 2); };
    strip(pave, r.w + 4); strip(kerb, r.w + 0.36); strip(gutter, r.w + 0.06); strip(road, r.w - 0.3);
    // A white edge line is a road painted white with a slightly narrower road on top, which keeps junctions clean.
    if (/motorway|trunk|primary|secondary/.test(r.type)) strip(edge, r.w - 0.7);
    strip(inner, r.w - 0.95);
    for (const lane of [-r.w / 4, r.w / 4]) for (const wheel of [-0.78, 0.78]) tracks.ribbon(r.pts, 0.5, { shift: lane + wheel });
  });
  // Dashed centre lines, left out wherever another street crosses.
  map.roads.forEach((r, id) => {
    let gap = 6;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      let t = gap;
      for (; t + 3 < len; t += 8) {
        const p = [a[0] + d[0] * t, a[1] + d[1] * t], q = [p[0] + d[0] * 3, p[1] + d[1] * 3];
        if (clearOfOthers(roadGrid, id, p, 1) && clearOfOthers(roadGrid, id, q, 1)) paint.ribbon([p, q], 0.14);
      }
      gap = max(0, t - len);
    }
  });
  const tar = () => patchy(layer({ ...paved, color: 0xb4b5ba, roughness: 0.86, normalScale: new THREE.Vector2(0.3, 0.3) }), 3);
  const white = { ...paved, color: 0xffffff, emissive: 0x8c8a82, emissiveIntensity: 0.35 };
  world.add(
    pave.mesh(patchy(layer({ ...slabs, color: 0xf2ebdf }), 1), -7), kerb.mesh(layer({ color: 0xa9a59c, roughness: 0.9 }), -6),
    gutter.mesh(layer({ color: 0x24242a }), -5.9), road.mesh(tar(), -5.8), edge.mesh(layer(white), -5.7), inner.mesh(tar(), -5.6),
    paint.mesh(layer(white), -5.5), tracks.mesh(decal({ color: 0x0c0c0e, opacity: 0.16, roughness: 0.7 }), -5.4));

  // Racing line: green to accelerate, red where you should already be braking.
  const line = new Soup(), go = new THREE.Color(0x1fd07a), stop = new THREE.Color(0xff3b1f);
  line.ribbon(route.pts, 0.35, { colorAt: i => go.clone().lerp(stop, S.clamp((route.speed[i] - route.speed[min(i + 6, route.speed.length - 1)]) / 4, 0, 1)) });
  world.add(line.mesh(decal({ vertexColors: true, opacity: 0.5 }), -5.2));

  addBuildings(world, map, roadGrid, walls);
  const near = nearRoute(route);
  addTrees(world, map, near, roadGrid, walls, urban);
  addStreetFurniture(world, map, route, near, roadGrid, walls);
  addFinish(world, route);
  world.traverse(o => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  // The ground moves along in 1 km steps, so its edge stays beyond the fog however far you drive. The texture stays put.
  let gx, gz;
  const moveGround = (x, z) => {
    const nx = Math.round(x / 1000) * 1000, nz = Math.round(z / 1000) * 1000, { position, uv } = ground.attributes;
    if (nx === gx && nz === gz) return;
    gx = nx; gz = nz;
    base.position.set(gx, 0, gz); base.updateMatrix();
    for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) + gx, -position.getZ(i) - gz);
    uv.needsUpdate = true;
  };
  moveGround(0, 0);
  return { world, roadGrid, walls, moveGround };
}
function clearOfOthers(roadGrid, id, p, margin) {
  for (const s of roadGrid.near(...p, 14)) if (s.id !== id && S.distToSegment(...p, s) < s.w / 2 + margin) return false;
  return true;
}
const nearRoute = route => ([x, z], d) => route.pts.some((p, i) => i % 10 === 0 && hypot(p[0] - x, p[1] - z) < d);

/* ---------- buildings ---------- */
const FACADES = [['plaster', '#e9dcc4 #dcc6a4 #d3ad86 #ece7dc #c9c4ba #d19d7c #e2d09a #cfd4d2'], ['brick', '#9c5a43 #84452f #a9705a #b98a6a #cfc3b3'], ['block', '#ffffff #e8dcc8 #d4cabb']]
  .map(([name, list]) => ({ name, tints: list.split(' ').map(c => new THREE.Color(c)) }));

function addBuildings(world, map, roadGrid, walls) {
  const sides = Object.fromEntries(FACADES.map(f => [f.name, new Soup()]));
  const tiled = new Soup(), slated = new Soup(), flat = new Soup(), trim = new Soup(), doors = new Soup(), slabs = new Soup(), rails = new Soup();
  const tileTints = ['#a5533a', '#8f4a37', '#b56a4a'].map(c => new THREE.Color(c)), stone = new THREE.Color('#b8b2a6'), dark = new THREE.Color('#77736c');
  for (const b of map.buildings) {
    const n = b.pts.length, pick = k => floor(abs(sin(b.seed * 913 + k) * 4375.5) % 1 * 1000);
    const f = FACADES[b.h > 20 ? [0, 2, 2][pick(1) % 3] : [0, 0, 0, 1, 1][pick(1) % 5]], tint = f.tints[pick(2) % f.tints.length], wall = sides[f.name];
    const floors = max(1, Math.round(b.h / 3.2)), fh = b.h / floors, balconies = b.h > 8 && pick(3) % 5 < 2;
    b.pts.forEach((p, i) => {
      const q = b.pts[(i + 1) % n], d = dir(p, q), len = hypot(q[0] - p[0], q[1] - p[1]);
      walls.add(p, q);
      if (!d) return;
      const bays = len < 2 ? 0 : max(1, Math.round(len / 3.2)), u = bays || 0.12, step = len / max(1, bays), out = [d[1], -d[0]];
      const put = (soup, along, off, y, a, c, col) => soup.vert(p[0] + d[0] * along + out[0] * off, y, p[1] + d[1] * along + out[1] * off, a, c, col);
      wall.quad(put(wall, 0, 0, 0, 0, 0, tint), put(wall, 0, 0, b.h, 0, floors, tint), put(wall, len, 0, b.h, u, floors, tint), put(wall, len, 0, 0, u, 0, tint));
      let street = false;
      for (const _ of roadGrid.near((p[0] + q[0]) / 2 + out[0] * 6, (p[1] + q[1]) / 2 + out[1] * 6, 14)) { street = true; break; }
      if (!street || bays < 2) return;
      const at = step * max(1, floor(bays / 2)); // between two windows
      doors.quad(put(doors, at - 0.5, 0.05, 0, 0, 0), put(doors, at - 0.5, 0.05, 2.25, 0, 1), put(doors, at + 0.5, 0.05, 2.25, 1, 1), put(doors, at + 0.5, 0.05, 0, 1, 0));
      if (balconies) for (let fl = 1; fl < floors; fl++) for (let k = 0; k < bays; k++) {
        if ((k + pick(4)) % 2) continue;
        const a = step * (k + 0.5) - 1.05, e = a + 2.1, y = fl * fh + 0.12, r = 0.85;
        for (const y1 of [y, y - 0.14]) slabs.quad(put(slabs, a, 0, y1, 0, 0, stone), put(slabs, e, 0, y1, 2, 0, stone), put(slabs, e, r, y1, 2, 1, stone), put(slabs, a, r, y1, 0, 1, stone));
        slabs.quad(put(slabs, a, r, y - 0.14, 0, 0, stone), put(slabs, a, r, y, 0, 0.1, stone), put(slabs, e, r, y, 2, 0.1, stone), put(slabs, e, r, y - 0.14, 2, 0, stone));
        rails.quad(put(rails, a, r, y, 0, 0), put(rails, a, r, y + 1, 0, 1), put(rails, e, r, y + 1, 2.1, 1), put(rails, e, r, y, 2.1, 0));
        for (const x of [a, e]) rails.quad(put(rails, x, 0, y, 0, 0), put(rails, x, 0, y + 1, 0, 1), put(rails, x, r, y + 1, r, 1), put(rails, x, r, y, r, 0));
      }
    });
    trim.band(b.pts, 0.05, 0, 0.45, dark);
    if (n === 4 && b.h < 14) {
      const clay = pick(5) % 3; // two roofs in three are clay tiles
      hipRoof(clay ? tiled : slated, { pts: grow(b.pts, 0.45), h: b.h - 0.05 }, clay ? tileTints[pick(6) % 3] : undefined);
      trim.band(b.pts, 0.43, b.h - 0.2, b.h - 0.04, stone);
    } else {
      flat.polygon(b.pts, b.h, stone);
      trim.band(b.pts, 0.28, b.h - 0.3, b.h + 0.12, f.name === 'plaster' ? tint : stone);
    }
  }
  const bars = document.createElement('canvas'); bars.width = bars.height = 128;
  const g = bars.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 9); g.fillRect(0, 112, 128, 7);
  for (let x = 4; x < 128; x += 16) g.fillRect(x, 0, 4, 128);
  const barTexture = new THREE.CanvasTexture(bars); barTexture.wrapS = THREE.RepeatWrapping; barTexture.anisotropy = 8;
  art.concrete.repeat.set(0.25, 0.25);
  for (const t of [art.tiles, art.tilesN]) t.repeat.set(1 / 2.2, 1 / 2.2);
  for (const t of [art.slate, art.slateN]) t.repeat.set(1 / 2.5, 1 / 2.5);
  const both = { side: THREE.DoubleSide };
  const meshes = [
    ...FACADES.map(({ name }) => sides[name].mesh(facade(art[name], art[name + 'N'], art[name + 'M']))),
    tiled.mesh(std({ map: art.tiles, normalMap: art.tilesN, vertexColors: true, roughness: 0.85, ...both })), slated.mesh(std({ map: art.slate, normalMap: art.slateN, color: 0xffffff, roughness: 0.7, ...both })),
    flat.mesh(std({ map: art.concrete, vertexColors: true })), trim.mesh(std({ map: art.concrete, vertexColors: true, roughness: 0.9, ...both })), slabs.mesh(std({ map: art.concrete, vertexColors: true, ...both })),
    doors.mesh(std({ map: art.door, roughness: 0.55 })), rails.mesh(std({ color: 0x26282b, roughness: 0.5, metalness: 0.6, alphaMap: barTexture, alphaTest: 0.4, ...both })),
  ];
  meshes.forEach(m => { m.castShadow = true; });
  world.add(...meshes.filter(m => m.geometry.index.count));
}

function hipRoof(roof, b, col) {
  let p = b.pts; const len = i => hypot(p[(i + 1) % 4][0] - p[i][0], p[(i + 1) % 4][1] - p[i][1]);
  if (len(0) < len(1)) p = [p[1], p[2], p[3], p[0]]; // the first edge is now a long one
  const mid = (a, c) => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], m1 = mid(p[1], p[2]), m2 = mid(p[3], p[0]);
  const pull = min(0.5, len(1) / 2 / max(len(0), 0.1)), top = b.h + min(4, len(1) * 0.3);
  const r1 = [S.lerp(m1[0], m2[0], pull), S.lerp(m1[1], m2[1], pull)], r2 = [S.lerp(m2[0], m1[0], pull), S.lerp(m2[1], m1[1], pull)];
  // Texture runs along the eaves (u) and up the slope (v).
  const face = (a, c, ...ridge) => {
    const d = dir(a, c); if (!d) return;
    const at = (q, y) => {
      const x = q[0] - a[0], z = q[1] - a[1], away = x * d[1] - z * d[0];
      return roof.vert(q[0], y, q[1], x * d[0] + z * d[1], hypot(away, y - b.h), col);
    };
    const v = [at(a, b.h), at(c, b.h), ...ridge.map(q => at(q, top))];
    if (v[3]) roof.quad(v[0], v[3], v[2], v[1]); else roof.tri(v[0], v[2], v[1]);
  };
  face(p[0], p[1], r1, r2); face(p[2], p[3], r2, r1); face(p[1], p[2], r1); face(p[3], p[0], r2);
}

/* ---------- repeated objects ---------- */
// Copies `parts` to every spot, grouped into 90 m squares so that squares out of view cost nothing.
function scatter(world, parts, spots) {
  const squares = new Map(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const s of spots) { const k = floor(s.x / 90) + ',' + floor(s.z / 90); squares.set(k, [...squares.get(k) ?? [], s]); }
  for (const group of squares.values()) for (const part of parts) {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, group.length);
    group.forEach((s, i) => {
      m.compose(new THREE.Vector3(s.x, 0, s.z), q.setFromAxisAngle(up, s.yaw), new THREE.Vector3().setScalar(s.scale ?? 1));
      mesh.setMatrixAt(i, m.multiply(part.matrix));
      if (part.tinted) mesh.setColorAt(i, s.color);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
  }
}
function partsOf(model) {
  const parts = [];
  model.updateMatrixWorld(true);
  model.traverse(o => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld }); });
  return parts;
}

function addTrees(world, map, near, roadGrid, walls, urban) {
  const spots = [...map.trees], free = (x, z) => {
    for (const s of roadGrid.near(x, z, 14)) if (S.distToSegment(x, z, s) < s.w / 2 + 1) return false;
    for (const _ of walls.near(x, z, 3)) return false;
    return !map.buildings.some(b => abs(b.pts[0][0] - x) < 80 && abs(b.pts[0][1] - z) < 80 && S.inside(b.pts, x, z));
  };
  // Mapped trees are rare, so line some of the streets as well.
  for (const r of map.roads) for (let i = 1, along = 0, next = 6; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
    if (!d) continue;
    for (; next < along + len; next += 12) for (const side of [-1, 1]) {
      const t = next - along;
      if (rnd() > 0.65 - urban * 0.4) continue;
      const o = (r.w / 2 + 1.5 + (1 - urban) * rnd() * 6) * side;
      spots.push([a[0] + d[0] * t - d[1] * o, a[1] + d[1] * t + d[0] * o]);
    }
    along += len;
  }
  // Only trees you can see from the race, and few enough for a phone.
  const good = spots.filter(p => near(p, 110) && free(...p)).sort(() => rnd() - 0.5).slice(0, 700)
    .map(([x, z]) => ({ x, z, yaw: rnd() * 6.3, scale: 0.095 + rnd() * 0.055 })); // the models are about 75 units tall
  for (const s of good) walls.add([s.x, s.z], [s.x, s.z]);
  art.trees.children.forEach((tree, i, all) => {
    const parts = partsOf(tree);
    for (const p of parts) if (p.material.alphaTest) {
      // Leaves glow a little when the sun is behind them.
      Object.assign(p.material, { roughness: 0.75, emissiveMap: p.material.map, side: THREE.DoubleSide }); p.material.emissive.set(0x3d5210); p.material.color.set(0xd6dfb8);
      // Hide leaves right in front of the camera, or a roadside tree blocks the view.
      p.material.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nif (length(vViewPosition) < 6.5) discard;'); };
    }
    scatter(world, parts, good.filter((_, k) => k % all.length === i));
  });
}

function addStreetFurniture(world, map, route, near, roadGrid, walls) {
  const parked = [], lamps = [], covers = new Soup();
  const paints = ['#d9dbdc', '#1a1c1f', '#7d8287', '#8e1f1c', '#23395c', '#b9b4a6', '#f1f1ee', '#3c4a3f'].map(c => new THREE.Color(c));
  // Free of walls, and clear of the line the rivals drive.
  const open = ([x, z], r) => { for (const _ of walls.near(x, z, r)) return false; return !route.pts.some(p => hypot(p[0] - x, p[1] - z) < 3 + r * 0.5); };
  map.roads.forEach((r, id) => {
    let along = 0, nextCar = 10, nextLamp = 14, nextCover = 25, flip = 1;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      const at = (t, o) => [a[0] + d[0] * (t - along) - d[1] * o, a[1] + d[1] * (t - along) + d[0] * o];
      for (; nextCar < along + len; nextCar += 7) for (const side of [-1, 1]) {
        // Half on the pavement, so the road stays wide enough to race.
        const p = at(nextCar, side * (r.w / 2 + 0.95));
        if (rnd() > 0.2 || !/residential|living|tertiary|unclassified/.test(r.type) || !near(p, 90) || !clearOfOthers(roadGrid, id, p, 6) || !open(p, 1.6)) continue;
        parked.push({ x: p[0], z: p[1], yaw: Math.atan2(d[0], d[1]) + (side > 0 ? PI : 0), color: paints[floor(rnd() * paints.length)] });
        walls.add([p[0] - d[0] * 1.6, p[1] - d[1] * 1.6], [p[0] + d[0] * 1.6, p[1] + d[1] * 1.6], { low: true });
      }
      for (; nextLamp < along + len; nextLamp += 32, flip = -flip) {
        const p = at(nextLamp, flip * (r.w / 2 + 0.7));
        if (!near(p, 110) || !clearOfOthers(roadGrid, id, p, 1) || !open(p, 0.8)) continue;
        lamps.push({ x: p[0], z: p[1], yaw: Math.atan2(d[1] * flip, -d[0] * flip) }); // the arm reaches over the road
        walls.add(p, p);
      }
      for (; nextCover < along + len; nextCover += 45) {
        const [x, z] = at(nextCover, r.w * 0.2), q = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([u, v]) => covers.vert(x + u * 0.42, 0, z + v * 0.42, (u + 1) / 2, (v + 1) / 2));
        covers.quad(...q);
      }
      along += len;
    }
  });
  art.parked.forEach((model, i) => {
    const parts = partsOf(model);
    for (const p of parts) {
      p.geometry = toCreasedNormals(p.geometry, 0.45); // crisp panel edges
      if (p.material.name === 'body') { p.tinted = true; p.material = new THREE.MeshPhysicalMaterial({ metalness: 0.35, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05 }); }
      if (p.material.name === 'windows') p.material = std({ color: 0x0a0d10, roughness: 0.05, metalness: 0.3 });
    }
    scatter(world, parts, parked.filter((_, k) => k % 2 === i));
  });

  const steel = std({ color: 0x3b4044, roughness: 0.5, metalness: 0.7 }), lens = std({ color: 0xf5efdc, roughness: 0.3 }), still = new THREE.Matrix4();
  scatter(world, [
    { geometry: new THREE.CylinderGeometry(0.06, 0.1, 7, 8).translate(0, 3.5, 0), material: steel, matrix: still },
    { geometry: new THREE.CylinderGeometry(0.04, 0.05, 1.8, 6).rotateX(PI / 2 - 0.12).translate(0, 7.05, 0.85), material: steel, matrix: still },
    { geometry: new THREE.BoxGeometry(0.26, 0.1, 0.7).translate(0, 7.18, 1.9), material: steel, matrix: still },
    { geometry: new THREE.BoxGeometry(0.2, 0.03, 0.56).translate(0, 7.12, 1.9), material: lens, matrix: still },
  ], lamps);

  const coverMat = decal({ map: art.manhole, roughness: 0.6, metalness: 0.4, color: 0xb0b0b0 });
  coverMat.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nif (distance(vMapUv, vec2(0.5)) > 0.46) discard;'); };
  world.add(covers.mesh(coverMat, -5.3));
}

function addFinish(world, route) {
  const c = document.createElement('canvas'); c.width = 640; c.height = 64;
  const g = c.getContext('2d');
  for (let i = 0; i < 20; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5'; g.fillRect(i * 32, j * 32, 32, 32); }
  const check = new THREE.CanvasTexture(c); check.colorSpace = THREE.SRGBColorSpace;
  const p = S.routeAt(route, route.length - 4), arch = new THREE.Group(), steel = std({ color: 0x33373c, metalness: 0.7, roughness: 0.4 });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(12, 1.2, 0.3), std({ map: check, roughness: 0.6 }));
  banner.position.y = 5.6; arch.add(banner);
  for (const x of [-6, 6]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 6.2), steel); post.position.set(x, 3.1, 0); arch.add(post); }
  arch.traverse(o => { o.castShadow = true; });
  arch.position.set(p.x, 0, p.z); arch.rotation.y = p.yaw;
  world.add(arch);
}
