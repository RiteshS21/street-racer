// Turns parsed map data into the 3D scene: ground, roads, buildings, trees, street furniture.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as S from './sim.js';
import { clock, makeWaves, PUDDLE, ridges, WAVE_SLOPE } from './nature.js';
import { look } from './conditions.js';
import { SECTION, clipArea } from './stream.js';
import { CELL, cutToGround, shapeGround, SKIRT, slopeOf } from './land.js';
import { isSignalRoad, signalAt, SIGNAL_CYCLE, SIGNAL_HALF, SIGNAL_AMBER, SIGNAL_ALL_RED } from './traffic.js';
const treesGlb = 'assets/trees.glb';
const bollardGlb = 'assets/props/bollard.glb';
const benchGlb = 'assets/props/bench.glb';
const busStopGlb = 'assets/props/bus_stop.glb';
const barrierGlb = 'assets/props/barrier.glb';
const asphalt = 'assets/asphalt.webp';
const asphaltN = 'assets/asphalt-n.webp';
const paving = 'assets/paving.webp';
const pavingN = 'assets/paving-n.webp';
const grass = 'assets/grass.webp';
const grassN = 'assets/grass-n.webp';
const slate = 'assets/slate.webp';
const slateN = 'assets/slate-n.webp';
const tiles = 'assets/tiles.webp';
const tilesN = 'assets/tiles-n.webp';
const concrete = 'assets/concrete.webp';
const plaster = 'assets/plaster.webp';
const plasterN = 'assets/plaster-n.webp';
const plasterM = 'assets/plaster-m.webp';
const brick = 'assets/brick.webp';
const brickN = 'assets/brick-n.webp';
const brickM = 'assets/brick-m.webp';
const block = 'assets/block.webp';
const blockN = 'assets/block-n.webp';
const blockM = 'assets/block-m.webp';
const door = 'assets/door.webp';
const manhole = 'assets/manhole.webp';

const { hypot, sin, cos, min, max, abs, PI, floor } = Math;

export const sea = makeWaves();
export const loadModel = async src => {
  const buf = typeof src === 'string'
    ? await fetch(src).then(r => { if (!r.ok) throw new Error(`Failed to load ${src}: ${r.status}`); return r.arrayBuffer(); })
    : src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, '')).scene;
};

const images = { asphalt, paving, grass, slate, tiles, concrete, plaster, brick, block, door, manhole };
const data = { asphaltN, pavingN, grassN, slateN, tilesN, plasterN, plasterM, brickN, brickM, blockN, blockM };
let art, artJob; // textures and models, loaded once
export const loadArt = () => artJob ??= readArt().catch(e => { artJob = null; throw e; });
async function readArt() {
  const loader = new THREE.TextureLoader();
  const load = async ([name, url]) => {
    const t = await loader.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (name in images) t.colorSpace = THREE.SRGBColorSpace;
    return [name, t];
  };
  const [textures, trees, bollard, bench, busStop, barrier] = await Promise.all([
    Promise.all(Object.entries({ ...images, ...data }).map(load)),
    loadModel(treesGlb), loadModel(bollardGlb), loadModel(benchGlb), loadModel(busStopGlb), loadModel(barrierGlb),
  ]);
  return { ...Object.fromEntries(textures), trees, bollard, bench, busStop, barrier };
}

/* ---------- geometry ---------- */
const dir = (a, b) => { const x = b[0] - a[0], z = b[1] - a[1], l = hypot(x, z); return l > 1e-4 ? [x / l, z / l] : null; };

// Collects triangles in plain arrays; one instance becomes one mesh.
class Soup {
  p = []; uv = []; c = []; n = []; idx = []; lift = 0;
  vert(x, y, z, u, v, col) { this.p.push(x, y + this.lift, z); this.uv.push(u, v); if (col) this.c.push(col.r, col.g, col.b); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  tint(hex) { const { r, g, b } = new THREE.Color(hex); for (let i = 0; i < this.p.length; i += 3) this.c.push(r, g, b); return this; }
  join(over) { const first = this.p.length / 3; for (const k of ['p', 'uv', 'c', 'n']) for (const v of over[k]) this[k].push(v); for (const i of over.idx) this.idx.push(i + first); return this; } // `over` is drawn on top
  mesh(mat, order) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.idx);
    if (this.n.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); else g.computeVertexNormals();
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
// Things that lie on the ground. They are cut to follow it exactly, or the ground would show through on every bump.
class Flat extends Soup {
  corners = [];
  constructor(height) { super(); this.height = height; }
  vert(x, y, z, u, v, col) { return this.corners.push([x, z, u, v, ...col ? [col.r, col.g, col.b] : []]) - 1; }
  tri(...abc) { this.face(abc.map(i => this.corners[i])); }
  face(shape) {
    if (this.isFlat(shape)) this.lay(shape);
    else for (const cell of cutToGround(shape, 2)) if (this.isFlat(cell)) this.lay(cell); else cutToGround(cell).forEach(p => this.lay(p));
  }
  lay(piece) {
    for (let i = 0, first, last; i < piece.length; i++) {
      const at = piece[i].point ??= this.point(piece[i]); // neighbouring triangles share it
      if (!i) first = at; else if (i > 1) this.idx.push(first, last, at);
      last = at;
    }
  }
  point([x, z, u, v, ...col]) {
    this.p.push(x, this.height(x, z), z); this.uv.push(u, v); if (col.length) this.c.push(...col); this.n.push(...normalOf(this.height, x, z));
    return this.p.length / 3 - 1;
  }
  // Is the ground under a shape close enough to a plane? The layers' depth offset hides 12 cm; this samples the sides and halfway in.
  isFlat(shape) {
    const n = shape.length, a = shape[0], b = shape[floor(n / 3)], c = shape[floor(2 * n / 3)], ha = this.height(a[0], a[1]), hb = this.height(b[0], b[1]) - ha, hc = this.height(c[0], c[1]) - ha;
    const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - a[0], vz = c[1] - a[1], size = ux * vz - uz * vx, near = (x, z) => abs(ha + (hb * ((x - a[0]) * vz - (z - a[1]) * vx) + hc * (ux * (z - a[1]) - uz * (x - a[0]))) / size - this.height(x, z)) < 0.08;
    if (abs(size) < 1e-6) return true;
    let mx = 0, mz = 0; for (const p of shape) { mx += p[0] / n; mz += p[1] / n; }
    if (!near(mx, mz)) return false;
    for (let i = 0; i < n; i++) { const p = shape[i], q = shape[(i + 1) % n]; if (!near(p[0], p[1]) || !near((p[0] + q[0]) / 2, (p[1] + q[1]) / 2) || !near((p[0] + mx) / 2, (p[1] + mz) / 2)) return false; }
    return true;
  }
  ribbon(pts, w, o) { super.ribbon(o?.colorAt ? pts : fine(pts), w, o); }
  disc(x, z, r) { this.face(Array.from({ length: 28 }, (_, i) => [x + cos(i / 14 * PI) * r, z - sin(i / 14 * PI) * r]).map(([a, b]) => [a, b, a, b])); }
}
const normalOf = (height, x, z) => { const [sx, sz] = slopeOf(height, x, z), l = Math.sqrt(sx * sx + 1 + sz * sz); return [-sx / l, 1 / l, -sz / l]; };
// Snow on whatever faces up.
function roofed(mat) {
  mat.onBeforeCompile = s => {
    s.uniforms.snow = look.snow; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = normal.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float snow; varying float vUp;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.82, 0.88), snow * smoothstep(0.35, 0.6, vUp));');
  };
  mat.customProgramCacheKey = () => 'roofed';
  return mat;
}
// Extra points along a line, 5 m apart.
const fine = pts => pts.flatMap((p, i) => {
  if (!i) return [p];
  const a = pts[i - 1], n = Math.ceil(hypot(p[0] - a[0], p[1] - a[1]) / CELL) || 1;
  return Array.from({ length: n }, (_, k) => [S.lerp(a[0], p[0], (k + 1) / n), S.lerp(a[1], p[1], (k + 1) / n)]);
});
// The point of a footprint's outline nearest to p.
function ontoOutline(pts, p) {
  let best, far = Infinity;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dz = b[1] - a[1];
    const c = between(a, b, S.clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1)), d = hypot(c[0] - p[0], c[1] - p[1]);
    if (d < far) { far = d; best = c; }
  });
  return best;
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
// Ground layers all follow the ground closely and are painted over it in renderOrder. Only the ground itself writes depth, which hides
// streets behind a hill. The layers are tested as if 6% nearer to the camera, so small differences in shape do not poke through.
const std = o => new THREE.MeshStandardMaterial({ roughness: 1, ...o });
export const nearer = s => { s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position = projectionMatrix * vec4(mvPosition.xyz * 0.94, 1.0);'); };
const layer = o => { const m = std({ depthWrite: false, side: THREE.DoubleSide, ...o }); m.onBeforeCompile = nearer; m.customProgramCacheKey = () => 'layer'; return m; };
// See-through layers. Custom blending keeps them in the same early drawing pass; `transparent` would move them to the end.
// The canvas itself must stay solid, or the page behind shines through as pale stripes.
const decal = o => layer({ blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, ...o });

// Large soft light and dark patches hide that a texture repeats.
// Snow lies on it too, less where `snowy` is small.
function patchy(mat, amount, snowy = 1) {
  const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = s => {
    before(s);
    s.uniforms.snow = look.snow;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vOn; varying float vLevel;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOn = position.xz; vLevel = smoothstep(0.955, 0.992, normal.y);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float snow; varying vec2 vOn; varying float vLevel; ${DRIFT}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.93, cover);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (cover > 0.0) normal = normalize(normal - (viewMatrix * vec4(drift(vOn + vec2(0.15, 0.0)) - heap, 0.0, drift(vOn + vec2(0.0, 0.15)) - heap, 0.0)).xyz * 4.0 * cover);')
      // Light that enters the snow comes out again further on: it glows towards the sun.
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += cover * directionalLights[0].color * vec3(0.55, 0.64, 0.80) * 0.10 * pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 3.0) * (0.3 + heap);
        #endif`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      float heap = 0.0, cover = 0.0;
      { vec3 a = texture2D(map, vMapUv * 0.043).rgb, b = texture2D(map, vMapUv.yx * 0.0137).rgb;
        diffuseColor.rgb *= clamp(1.0 + ${amount.toFixed(1)} * (dot(a + b, vec3(0.333)) - dot(textureLod(map, vMapUv, 20.0).rgb, vec3(0.667))), 0.55, 1.5);
        if (snow > 0.0) { heap = drift(vOn); cover = snow * clamp(${snowy.toFixed(2)} + 0.8 * (heap - 0.5) + 2.5 * (dot(a + b, vec3(0.333)) - dot(textureLod(map, vMapUv, 20.0).rgb, vec3(0.667))), 0.0, 1.0); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.82, 0.88) * (0.80 + 0.32 * heap), cover); } }`);
  };
  mat.customProgramCacheKey = () => 'patchy' + amount + '/' + snowy + key;
  return mat;
}
// Snow heaps up in uneven drifts.
const DRIFT = `float lump(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec4 h = fract(sin(vec4(dot(i, vec2(12.9898, 78.233)), dot(i + vec2(1.0, 0.0), vec2(12.9898, 78.233)), dot(i + vec2(0.0, 1.0), vec2(12.9898, 78.233)), dot(i + 1.0, vec2(12.9898, 78.233)))) * 43758.5453); return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
  float drift(vec2 p) { return 0.55 * lump(p * 0.13) + 0.3 * lump(p * 0.47 + 7.0) + 0.15 * lump(p * 1.9 + 3.0); }`;
// Rain water in the hollows of the street. Alpha tells cinema.js how much a point mirrors.
function puddled(mat) {
  const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = s => {
    before(s); s.uniforms.wet = look.wet;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float wet; ${PUDDLE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat ice = snow > 0.0 ? snow * vLevel * smoothstep(0.60, 0.70, drift(vOn * 0.7 + 40.0)) * (1.0 - 0.7 * cover) : 0.0, pool = max(puddle(vOn, wet) * smoothstep(0.0, 0.15, wet) * vLevel * (1.0 - snow), ice); diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.6 * pool) * (1.0 - 0.35 * wet), vec3(0.20, 0.29, 0.36), 0.7 * ice);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor * (1.0 - 0.5 * wet), 0.04, pool);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, pool));')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 1.0 - max(0.5 * pool, 0.16 * wet);');
  };
  mat.customProgramCacheKey = () => 'puddled' + key;
  return mat;
}
// Out at sea the usual grey haze would look like a wall, so water fades to the pale blue of the horizon instead.
const SEA_HAZE = far => `gl_FragColor.rgb = mix(gl_FragColor.rgb, day * mix(vec3(0.10, 0.20, 0.28), vec3(0.78, 0.92, 1.04), smoothstep(500.0, 5000.0, ${far})), smoothstep(200.0, 800.0, ${far})); gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, veil * smoothstep(fogNear, fogFar, ${far}));`; // bad weather hides it all
function wavy(mat) {
  const before = mat.onBeforeCompile;
  mat.onBeforeCompile = s => {
    before(s); Object.assign(s.uniforms, { sea: { value: sea.texture }, veil: look.veil, haze: look.haze, day: look.day }); s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', SEA_HAZE('vFogDepth'));
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vOn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOn = position.xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vOn; uniform float veil; uniform vec3 haze, day; uniform sampler2D sea; ${WAVE_SLOPE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 wave = waveAt(sea, vOn); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.27, 0.27), smoothstep(-0.1, 0.45, wave.x)); float foam = smoothstep(0.5, 0.95, wave.x + 0.3 * length(wave.yz)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75), foam * 0.6);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.6, foam) + 0.12 * smoothstep(40.0, 400.0, length(vViewPosition));')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(-wave.y, 1.0, -wave.z, 0.0)).xyz);')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = foam * 0.5;');
  };
  mat.customProgramCacheKey = () => 'wavy'; mat.onBeforeRender = (renderer, scene, camera, geometry) => {
    if (!camera.isPerspectiveCamera) return;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const bs = geometry.boundingSphere; if (!bs) return;
    sea.needed = true; const d = max(0, hypot(bs.center.x - camera.position.x, bs.center.z - camera.position.z) - bs.radius);
    if (d < sea.away) { sea.away = d; sea.level = bs.center.y; } // for mirroring
  };
  return mat;
}
// The far land keeps some of its own colour in the haze, or mountains would be flat paper shapes.
// High distant peaks (360 m+ above the starting city elevation) catch snow even on clear days.
function hazy(mat) {
  const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = s => {
    before(s); Object.assign(s.uniforms, { veil: look.veil, haze: look.haze, day: look.day });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float wet; varying float vWet; varying float vAlt; varying float vSlope;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWet = wet; vAlt = position.y; vSlope = normal.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWet; varying float vAlt; varying float vSlope; uniform float veil; uniform vec3 haze, day;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nfloat peak = smoothstep(1050.0, 1550.0, vAlt) * smoothstep(0.58, 0.85, vSlope) * (1.0 - smoothstep(0.2, 0.5, vWet)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.87, 0.92), peak * 0.85);')
      .replace('#include <fog_fragment>', `vec3 dry = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth) * mix(1.0, mix(0.78, 1.0, veil), smoothstep(1300.0, 2200.0, vFogDepth)));
      ${SEA_HAZE('vFogDepth')} gl_FragColor.rgb = mix(dry, gl_FragColor.rgb, smoothstep(0.4, 0.6, vWet));`);
  };
  mat.customProgramCacheKey = () => 'hazy' + key;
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
    s.uniforms.dark = look.dark; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float dark;').replace('#include <color_fragment>', `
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
      // Somebody is at home: these windows are lit after dark, some warm, some cold.
      totalEmissiveRadiance += dark * glass * step(0.62, fract(rnd * 7.77)) * mix(vec3(1.0, 0.55, 0.22), vec3(0.75, 0.85, 1.0), step(0.8, fract(rnd * 3.3))) * (0.25 + 0.9 * fract(rnd * 5.1)) * (0.6 + 0.6 * cell.y) * (1.0 - 0.55 * blind);
      // Dirt: splash at street level, streaks below each sill.
      float streak = texture2D(map, vec2(vMapUv.x * 1.7, vMapUv.y * 0.05)).r;
      diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, 0.7, vMapUv.y));
      diffuseColor.rgb *= 1.0 - mask.r * 0.16 * smoothstep(0.2, 0.0, cell.y) * smoothstep(0.32, 0.2, abs(cell.x - 0.5)) * (0.4 + streak);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= glass * (1.0 - blind);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(max(roughnessFactor, 0.6), 0.06, glass);')
      // Bumps too small to see from afar only shimmer.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, smoothstep(6.0, 30.0, length(vViewPosition))));');
  };
  return m;
}

/* ---------- scene ---------- */
let seed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same place looks the same every time

// Made once and shared by every section, so new sections need no new shaders.
const SHOP_BOARDS = [
  ['CAFÉ', '#3e2723', '#f5deb3'], ['BAKERY', '#7c3208', '#fff3dc'], ['PHARMACY', '#14532d', '#dcfce7'], ['MARKET', '#991b1b', '#fff4e0'],
  ['BOOKS', '#1e3a5f', '#f4e7c4'], ['FLOWERS', '#5b1b4e', '#ffd9ec'], ['OPTICS', '#0f4a55', '#e8fbff'], ['BARBER', '#18181b', '#e7e2d8'],
  ['BISTRO', '#7f1d1d', '#fde68a'], ['HOTEL', '#172554', '#facc15'], ['COFFEE', '#292524', '#f3d9ad'], ['PIZZA', '#b91c1c', '#fef3c7'],
  ['GROCER', '#365314', '#f7fee7'], ['MUSIC', '#312e81', '#e0e7ff'], ['TECH', '#1e293b', '#7dd3fc'], ['TEA', '#134e4a', '#fef9c3'],
];
const SHOP_COLS = 2, SHOP_ROWS = 8;
function makeShopAtlas() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d'), w = c.width / SHOP_COLS, h = c.height / SHOP_ROWS;
  SHOP_BOARDS.forEach(([label, bg, fg], i) => {
    const x = (i % SHOP_COLS) * w, y = floor(i / SHOP_COLS) * h;
    g.fillStyle = bg; g.fillRect(x, y, w, h);
    g.strokeStyle = fg; g.globalAlpha = 0.25; g.lineWidth = 3; g.strokeRect(x + 8, y + 6, w - 16, h - 12); g.globalAlpha = 1;
    g.fillStyle = fg; g.font = '800 38px Overpass, "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, x + w / 2, y + h / 2 + 2, w - 40);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function shopTileFor(b, pick, idx) {
  const s = (b.shop ?? '').toLowerCase();
  if (/cafe|coffee/.test(s)) return idx % 2 ? 0 : 10;
  if (/bak|pastry/.test(s)) return 1;
  if (/pharm|chem/.test(s)) return 2;
  if (/super|market|conven/.test(s)) return 3;
  if (/book|libr/.test(s)) return 4;
  if (/flor/.test(s)) return 5;
  if (/optic/.test(s)) return 6;
  if (/barber|hair|beauty|salon/.test(s)) return 7;
  if (/rest|bistro|pub/.test(s)) return 8;
  if (/hotel|guest/.test(s)) return 9;
  if (/pizza|fast/.test(s)) return 11;
  if (/tech|elect|phone/.test(s)) return 14;
  return pick % SHOP_BOARDS.length;
}
function makeSignalMat() {
  return new THREE.ShaderMaterial({
    uniforms: { time: clock, day: look.day },
    vertexShader: `attribute vec3 aSig; varying vec3 vSig;
      void main() { vSig = aSig; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float time; uniform vec3 day; varying vec3 vSig;
      void main() {
        float t = mod(mod(time + vSig.x, ${SIGNAL_CYCLE.toFixed(1)}) + ${SIGNAL_CYCLE.toFixed(1)}, ${SIGNAL_CYCLE.toFixed(1)});
        float loc = vSig.y > 0.5 ? mod(t + ${SIGNAL_HALF.toFixed(1)}, ${SIGNAL_CYCLE.toFixed(1)}) : t;
        float st = loc < ${(SIGNAL_HALF - SIGNAL_AMBER - SIGNAL_ALL_RED).toFixed(1)} ? 2.0 : (loc < ${(SIGNAL_HALF - SIGNAL_ALL_RED).toFixed(1)} ? 1.0 : 0.0);
        float lit = abs(vSig.z - st) < 0.25 ? 1.0 : 0.0;
        vec3 col = vSig.z < 0.5 ? vec3(1.0, 0.14, 0.08) : (vSig.z < 1.5 ? vec3(1.0, 0.68, 0.08) : vec3(0.08, 0.95, 0.42));
        float gain = lit > 0.5 ? mix(2.8, 1.7, clamp(day.g, 0.0, 1.0)) : 0.06;
        gl_FragColor = vec4(col * gain, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
  });
}

let mats, props;
function stripes() { // red and white, for the barriers
  const c = document.createElement('canvas'); c.width = 128; c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 128, 32); g.fillStyle = '#c8141c';
  for (const x of [-64, 0, 64, 128]) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 32, 0); g.lineTo(x + 64, 0); g.lineTo(x + 32, 32); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function prepare() {
  const grassLook = surface(art.grass, art.grassN, 5), paved = surface(art.asphalt, art.asphaltN, 2.6), slabs = surface(art.paving, art.pavingN, 1.6);
  const tar = () => patchy(layer({ ...paved, color: 0xb4b5ba, roughness: 0.86, normalScale: new THREE.Vector2(0.3, 0.3) }), 3, 0.55);
  const white = { ...paved, color: 0xffffff, emissive: 0x8c8a82, emissiveIntensity: 0.35 };
  const bars = document.createElement('canvas'); bars.width = bars.height = 128;
  const g = bars.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 9); g.fillRect(0, 112, 128, 7);
  for (let x = 4; x < 128; x += 16) g.fillRect(x, 0, 4, 128);
  const barTexture = new THREE.CanvasTexture(bars); barTexture.wrapS = THREE.RepeatWrapping; barTexture.anisotropy = 8;
  art.concrete.repeat.set(0.25, 0.25);
  for (const t of [art.tiles, art.tilesN]) t.repeat.set(1 / 2.2, 1 / 2.2);
  for (const t of [art.slate, art.slateN]) t.repeat.set(1 / 2.5, 1 / 2.5);
  const both = { side: THREE.DoubleSide }, stripeMap = stripes(), shopMap = makeShopAtlas(), tarMat = puddled(tar()), whiteMat = layer(white), paintMat = decal(white);
  mats = {
    base: patchy(std({ ...grassLook, color: 0xb9c296 }), 1.6),
    far: hazy(patchy(std({ ...grassLook, color: 0x98a088 }), 1.6)),
    town: patchy(std({ ...slabs, color: new THREE.Color(1.0, 0.96, 0.88) }), 2), // balanced paving between houses
    green: patchy(layer({ ...grassLook, color: 0xb4c48a }), 1.6), water: wavy(layer({ color: 0x12303c, roughness: 0.08 })),
    pave: patchy(layer({ ...slabs, color: 0xf2ebdf }), 1), kerb: layer({ vertexColors: true, roughness: 0.9 }),
    road: tarMat, edge: whiteMat, inner: tarMat, paint: paintMat, tracks: decal({ color: 0x0c0c0e, opacity: 0.16, roughness: 0.7 }),
    ...Object.fromEntries(FACADES.map(({ name }) => [name, facade(art[name], art[name + 'N'], art[name + 'M'])])),
    tiled: roofed(std({ map: art.tiles, normalMap: art.tilesN, vertexColors: true, roughness: 0.85, ...both })), slated: roofed(std({ map: art.slate, normalMap: art.slateN, color: 0xffffff, roughness: 0.7, ...both })),
    flat: roofed(std({ map: art.concrete, vertexColors: true, ...both })), slabs: std({ map: art.concrete, vertexColors: true, ...both }),
    guard: std({ color: 0x9aa0a4, roughness: 0.5, metalness: 0.5, ...both }), doors: std({ map: art.door, roughness: 0.55 }), rails: std({ color: 0x26282b, roughness: 0.5, metalness: 0.6, alphaMap: barTexture, alphaTest: 0.4, ...both }),
    barrier: std({ map: stripeMap, roughness: 0.6, ...both }), sign: std({ roughness: 0.5, ...both }),
    shopSign: std({ map: shopMap, roughness: 0.45, emissiveMap: shopMap, emissive: 0xffffff, emissiveIntensity: 0.18, ...both }),
    signalPost: std({ color: 0x262a2e, roughness: 0.55, metalness: 0.65, ...both }),
    signalLamp: makeSignalMat(),
    line: decal({ vertexColors: true, opacity: 0.5 }), pool: pool(), covers: decal({ map: art.manhole, roughness: 0.6, metalness: 0.4, color: 0xb0b0b0 }),
  };
  mats.covers.customProgramCacheKey = () => 'cover';
  mats.covers.onBeforeCompile = s => { nearer(s); s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nif (distance(vMapUv, vec2(0.5)) > 0.46) discard;'); };

  const trees = art.trees.children.map(tree => {
    const parts = partsOf(tree);
    for (const p of parts) if (p.material.alphaTest) {
      // Leaves glow a little when the sun is behind them.
      Object.assign(p.material, { roughness: 0.75, emissiveMap: p.material.map, side: THREE.DoubleSide }); p.material.emissive.set(0x2c3b0c); p.material.color.set(0xd6dfb8);
      // Hide leaves right in front of the camera, or a roadside tree blocks the view.
      p.material.onBeforeCompile = s => { s.uniforms.time = clock; s.uniforms.snow = look.snow; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float snow;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75), 0.55 * snow);').replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * mix(vec3(0.9, 1.0, 0.35), vec3(0.3), snow) * 0.45 * pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 3.0);
        #endif`); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float time;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xz += 0.014 * sin(time * vec2(1.7, 2.3) + position.zx * 0.13 + instanceMatrix[3].xz);'); s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nif (length(vViewPosition) < 6.5) discard;'); };
    }
    return parts;
  });
  // From afar a tree is a slender 8-sided trunk matched to real glTF bark proportions with sparser leaves.
  const lightTrees = trees.map((parts, idx) => parts.map(p => p.material.alphaTest ? { ...p, geometry: fewerLeaves(p.geometry) }
    : { ...p, geometry: new THREE.CylinderGeometry(idx ? 0.95 : 0.72, idx ? 1.85 : 1.38, idx ? 48 : 42, 8).translate(0, idx ? 24 : 21, 0), matrix: new THREE.Matrix4() }));
  const bushes = lightTrees.map(parts => parts.filter(p => p.material.alphaTest));
  const steel = std({ color: 0x3b4044, roughness: 0.5, metalness: 0.7 }), lens = std({ color: 0xf5efdc, roughness: 0.3, emissive: 0xffc27a }), still = new THREE.Matrix4();
  const lamp = [fuse([
    { geometry: new THREE.CylinderGeometry(0.06, 0.1, 7, 8).translate(0, 3.5, 0), material: steel, matrix: still },
    { geometry: new THREE.CylinderGeometry(0.04, 0.05, 1.8, 6).rotateX(PI / 2 - 0.12).translate(0, 7.05, 0.85), material: steel, matrix: still },
    { geometry: new THREE.BoxGeometry(0.26, 0.1, 0.7).translate(0, 7.18, 1.9), material: steel, matrix: still },
  ]),
    { geometry: new THREE.BoxGeometry(0.2, 0.03, 0.56).translate(0, 7.12, 1.9), material: lens, matrix: still, shaded: true },
  ];
  steel.dispose();
  const prepProp = (model, isBusStop = false) => partsOf(model).map(p => {
    if (isBusStop && p.material.transparent) {
      p.material.depthWrite = false; p.material.side = THREE.DoubleSide;
      return { ...p, shaded: true };
    }
    return p;
  });
  props = {
    trees, lightTrees, bushes, lamp,
    bollard: prepProp(art.bollard),
    bench: prepProp(art.bench),
    busStop: prepProp(art.busStop, true),
    barrier: prepProp(art.barrier),
  };
}
// Parts of one model that differ only in plain colour and gloss become one part: one drawing call instead of several.
function fuse(parts) {
  const temps = [];
  const geometry = mergeGeometries(parts.map(({ geometry: src, material: { color, roughness, metalness } }) => {
    const { index, attributes: { position, normal } } = src;
    const g = new THREE.BufferGeometry().setIndex(index).setAttribute('position', position).setAttribute('normal', normal), each = v => new THREE.Float32BufferAttribute(Array.from({ length: position.count }, () => v).flat(), v.length);
    temps.push(g, src);
    return g.setAttribute('color', each(color.toArray())).setAttribute('gloss', each([roughness, metalness]));
  })), material = std({ vertexColors: true });
  for (const t of temps) t.dispose();
  material.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 gloss; varying vec2 vGloss;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGloss = gloss;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGloss;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vGloss.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vGloss.y;');
  };
  material.customProgramCacheKey = () => 'fused';
  return { geometry, material, matrix: parts[0].matrix };
}
// The light of a street lamp on the ground, added to what is there.
function pool() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), fall = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 10; i++) { const v = 255 * (1 - i / 10) ** 1.7 | 0; fall.addColorStop(i / 10, `rgb(${v},${v},${v})`); } g.fillStyle = fall; g.fillRect(0, 0, 128, 128);
  const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, side: THREE.DoubleSide, visible: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  m.onBeforeCompile = s => { nearer(s); s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', 'gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);'); }; m.customProgramCacheKey = () => 'pool';
  return m;
}
// What shines by itself, or only pretends to by day, follows the time of day.
export function setLamps() {
  const by = look.day.value.g, on = look.dark.value;
  for (const m of [mats.edge, mats.paint]) m.emissiveIntensity = 0.35 * by;
  for (const parts of props.trees) for (const { material } of parts) if (material.alphaTest) material.emissiveIntensity = by;
  props.lamp.at(-1).material.emissiveIntensity = 9 * max(0, on * 1.4 - 0.4);
  if (mats.shopSign) mats.shopSign.emissiveIntensity = 0.04 + 0.34 * max(0, on * 1.3 - 0.3);
  mats.pool.visible = on > 0.3; mats.pool.color.setRGB(0.34, 0.215, 0.105).multiplyScalar(max(0, on * 1.4 - 0.4) * (1 + 1.5 * look.snow.value));
}
function fewerLeaves({ index, attributes: { position, normal, uv } }) { // a leaf is two triangles
  const p = [], n = [], t = [], v = new THREE.Vector3(), mid = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 24) {
    mid.set(0, 0, 0);
    for (let k = i; k < i + 6; k++) mid.add(v.fromBufferAttribute(position, index.getX(k)));
    mid.divideScalar(6);
    for (let k = i; k < i + 6; k++) {
      const j = index.getX(k);
      p.push(...v.fromBufferAttribute(position, j).multiplyScalar(2).sub(mid)); n.push(...v.fromBufferAttribute(normal, j)); t.push(uv.getX(j), uv.getY(j));
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', p, 3], ['normal', n, 3], ['uv', t, 2]]) g.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  return g;
}
// One of everything that streets are made of, for preparing shaders and textures, so that the first lake or lamp on the way does not cause a hitch.
export async function samples() {
  art ??= await loadArt();
  if (!mats) prepare();
  const all = new THREE.Group(), tri = new Soup(), white = new THREE.Color(1, 1, 1);
  tri.tri(tri.vert(0, 0, 0, 0, 0, white), tri.vert(1, 0, 0, 1, 0, white), tri.vert(0, 0, 1, 0, 1, white));
  for (const [k, m] of Object.entries(mats)) {
    const mesh = tri.mesh(m);
    if (k === 'signalLamp') mesh.geometry.setAttribute('aSig', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2, 0, 0, 2], 3));
    all.add(mesh);
  }
  for (const parts of [...props.trees, props.lamp, props.bollard, props.bench, props.busStop, props.barrier]) {
    const isTree = props.trees.includes(parts);
    scatter(all, parts, [{ x: 0, z: 0, yaw: 0, scale: isTree ? 0.1 : 1, color: white }]);
  }
  all.position.set(0, -5000, 0); all.updateMatrixWorld(true);
  for (const o of all.children) { o.frustumCulled = false; o.castShadow = true; }
  return { all, textures: Object.values(art).filter(t => t.isTexture), drop() { all.removeFromParent(); dispose(all); } };
}
// What is always there: the distant land. Sections of the real map are added with buildSection.
export async function buildWorld(land) {
  art ??= await loadArt();
  if (!mats) prepare();
  const world = new THREE.Group(); world.matrixAutoUpdate = false;
  const roadGrid = new S.SegmentGrid(), walls = new S.SegmentGrid(), grounds = new Map(), parked = new Map(), spots = new Map();
  // One wide sheet, fine in the middle and coarse far out. It dips under the detailed sections and shows as hills in the haze beyond.
  const N = 161, shape = new THREE.PlaneGeometry(1, 1, N - 1, N - 1).rotateX(-PI / 2), far = new THREE.Mesh(shape, mats.far);
  far.renderOrder = -11; far.frustumCulled = false; far.matrixAutoUpdate = false; world.add(far);
  shape.setAttribute('wet', new THREE.BufferAttribute(new Float32Array(N * N), 1));
  const steps = Float64Array.from({ length: N }, (_, i) => { const t = i / (N - 1) * 2 - 1; return Math.sign(t) * abs(t) ** 2.5 * 9000; });
  const pBuf = new Float32Array(N * N * 3), upBuf = new Float32Array(N * N * 3), uvBuf = new Float32Array(N * N * 2), wetBuf = new Float32Array(N * N);
  let cx, cz, version = -1, job = null;
  function* reshape(x, z) {
    for (let j = 0, k = 0; j < N; j++) {
      const sz = steps[j], pz = z + sz;
      for (let i = 0; i < N; i++, k++) {
        const sx = steps[i], px = x + sx, d = max(abs(sx), abs(sz));
        // Real heights near by; far out, invented mountains stand on real land, never on the sea.
        const real = land.raw(px, pz), wild = S.clamp((hypot(sx, sz) - 1500) / 1300, 0, 1);
        pBuf[k * 3] = px; pBuf[k * 3 + 1] = real + (real > 1 && wild ? 420 * wild * ridges(px, pz) : 0) - 0.5 - 20 * S.clamp((800 - d) / 250, 0, 1); pBuf[k * 3 + 2] = pz;
        uvBuf[k * 2] = px; uvBuf[k * 2 + 1] = -pz; wetBuf[k] = land.sea(px, pz, real) ? 1 : 0;
      }
      yield;
    }
    // Works out the normals a row at a time too: three.js would hold up the picture with all 26,000 points at once.
    for (let j = 0, k = 0; j < N; j++) {
      for (let i = 0; i < N; i++, k++) {
        const l = (i ? k - 1 : k) * 3, r = (i < N - 1 ? k + 1 : k) * 3, b = (j ? k - N : k) * 3, f = (j < N - 1 ? k + N : k) * 3;
        const sx = (pBuf[r + 1] - pBuf[l + 1]) / (pBuf[r] - pBuf[l] || 1), sz = (pBuf[f + 1] - pBuf[b + 1]) / (pBuf[f + 2] - pBuf[b + 2] || 1), n = Math.sqrt(sx * sx + 1 + sz * sz);
        upBuf[k * 3] = -sx / n; upBuf[k * 3 + 1] = 1 / n; upBuf[k * 3 + 2] = -sz / n;
      }
      if (j % 8 === 7) yield;
    }
    shape.attributes.position.array.set(pBuf); shape.attributes.normal.array.set(upBuf); shape.attributes.uv.array.set(uvBuf); shape.attributes.wet.array.set(wetBuf);
    shape.attributes.position.needsUpdate = shape.attributes.normal.needsUpdate = shape.attributes.uv.needsUpdate = shape.attributes.wet.needsUpdate = true;
  }
  const follow = (x, z, rows = 6) => {
    const nx = Math.round(x / 250) * 250, nz = Math.round(z / 250) * 250;
    if (!job && (nx !== cx || nz !== cz || version !== land.version)) { cx = nx; cz = nz; version = land.version; job = reshape(nx, nz); }
    for (let i = 0; job && i < rows; i++) if (job.next().done) job = null;
  };
  const height = (x, z) => (grounds.get(floor(x / SECTION) + ',' + floor(z / SECTION))?.height ?? land.raw)(x, z);
  // For makeGrass: the height where grass can grow, null where it cannot, undefined while that section is not built.
  const grows = (x, z) => {
    const ground = grounds.get(floor(x / SECTION) + ',' + floor(z / SECTION)); if (!ground) return undefined;
    for (const s of roadGrid.near(x, z, 9)) if (!s.tunnel && S.distToSegment(x, z, s) < s.w / 2 + 2.3) return null;
    for (const s of walls.near(x, z, 1)) if (S.distToSegment(x, z, s) < 0.5) return null;
    if (ground.inBuilding?.(x, z)) return null;
    return ground.grassy(x, z) ? ground.height(x, z) : null;
  };
  return { world, land, grounds, height, grows, follow, roadGrid, walls, parked, spots };
}
function dispose(group) { // materials, and the shapes that instances copy, are shared and stay
  const seenTex = new Set(), seenMat = new Set(), seenGeo = new Set();
  group.traverse(o => {
    if (o.userData.own) {
      const m = o.material;
      if (m?.map && !seenTex.has(m.map)) { seenTex.add(m.map); m.map.dispose(); }
      if (m && !seenMat.has(m)) { seenMat.add(m); m.dispose(); }
    }
    if (o.isInstancedMesh) o.dispose();
    else if (o.isMesh && o.geometry && !seenGeo.has(o.geometry)) { seenGeo.add(o.geometry); o.geometry.dispose(); }
  });
}

const GO = new THREE.Color(0x1fd07a), STOP = new THREE.Color(0xff3b1f);
// Cuts an area into 25 m squares, so that each is quick to lay on the ground.
function* squares(pts, x, z, size) {
  if (size === 25) { yield pts; return; }
  const n = size === SECTION ? 5 : 2, part = size / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const some = clipArea(pts, x + i * part, z + j * part, part); if (some) yield* squares(some, x + i * part, z + j * part, part); }
}
const SMALL = new Set(['barrier', 'guard', 'doors', 'slabs', 'rails', 'shopSign', 'signalPost', 'signalLamp']), LINES = new Set(['covers', 'paint', 'kerb', 'tracks']); // these, lamps and parked cars are only drawn nearby. LINES too, and they are not worth mirroring
// Builds one section of the map a little at a time: every `yield` is a chance to go and draw a frame.
// route: the race course, null in a free ride.
export function* buildSection(section, env, route) {
  const { world, land, grounds, roadGrid, walls, parked, spots } = env;
  seed = 1 + abs(section.i * 7919 + section.j * 104729) % 2147483646;
  const group = new THREE.Group(), detail = new THREE.Group(), trees = new THREE.Group(), lightTrees = new THREE.Group(), lines = new THREE.Group(), segments = [], path = new Path2D();
  const x0 = section.i * SECTION, z0 = section.j * SECTION, covered = section.buildings.reduce((sum, { pts }) => sum + abs(THREE.ShapeUtils.area(pts.map(([x, y]) => ({ x, y })))), 0) / SECTION ** 2;
  const urban = min(1, covered / 0.25); // dense towns are paved between buildings, suburbs and open country are grass
  const add = (to, meshes) => { for (const m of meshes) { m.matrixAutoUpdate = false; m.updateMatrix(); to.add(m); } };
  const put = (soup, name, order, courseOnly = false) => { if (!soup.idx.length) return; const m = soup.mesh(mats[name], order); if (order === undefined) m.castShadow = true; if (courseOnly) m.userData.course = true; add(LINES.has(name) ? lines : SMALL.has(name) ? detail : group, [m]); };
  // Streets here and just outside, for keeping things off them. Walls go into the shared grid that cars and neighbours use.
  const near = new S.SegmentGrid();
  const wall = (a, b, data) => { const seg = walls.add(a, b, data); segments.push([walls, seg]); return seg; };
  for (const r of section.around) for (let i = 1; i < r.pts.length; i++) near.add(r.pts[i - 1], r.pts[i], { w: r.w, tunnel: r.tunnel, id: r.id });
  const ground = yield* shapeGround(land, near, x0, z0, SECTION), { height } = ground, n = SECTION / CELL + 1;
  const earth = new Soup();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = x0 + i * CELL, z = z0 + j * CELL; earth.vert(x, height(x, z), z, x, -z); earth.n.push(...normalOf(height, x, z)); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const k = j * n + i; earth.tri(k, k + n, k + 1); earth.tri(k + 1, k + n, k + n + 1); }
  yield;
  put(earth, urban > 0.8 ? 'town' : 'base', -10);
  const lawns = section.areas.filter(a => !a.water), lakes = section.areas.filter(a => a.water), within = (list, x, z) => list.some(a => S.inside(a.pts, x, z));
  const bBoxes = section.buildings.map(b => {
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    for (const [bx, bz] of b.pts) { if (bx < xMin) xMin = bx; if (bx > xMax) xMax = bx; if (bz < zMin) zMin = bz; if (bz > zMax) zMax = bz; }
    return { pts: b.pts, xMin, xMax, zMin, zMax };
  });
  const inBuilding = (x, z) => bBoxes.some(b => x >= b.xMin && x <= b.xMax && z >= b.zMin && z <= b.zMax && S.inside(b.pts, x, z));
  ground.grassy = (x, z) => (urban <= 0.8 || within(lawns, x, z)) && !within(lakes, x, z);
  ground.inBuilding = inBuilding;
  grounds.set(section.key, ground);
  trees.visible = false; lightTrees.visible = false; // the game shows one of the two, depending on the distance
  detail.add(lines); group.add(detail, trees, lightTrees); for (const g of [group, detail, lines, trees, lightTrees]) g.matrixAutoUpdate = false; // nothing in here ever moves
  world.add(group);
  yield;

  const green = new Flat(height), water = new Flat(height);
  for (const a of section.areas) { for (const pts of squares(a.pts, x0, z0, SECTION)) { (a.water ? water : green).polygon(pts, 0); yield; } }
  put(green, 'green', -9); put(water, 'water', -8);
  yield;

  const kerb = new Flat(height), pave = new Flat(height), gutter = new Flat(height), road = new Flat(height), edge = new Flat(height), inner = new Flat(height), paint = new Flat(height), tracks = new Flat(height);
  for (const r of section.roads) {
    r.pts.forEach((p, i) => { path[i ? 'lineTo' : 'moveTo'](...p); if (i) segments.push([roadGrid, roadGrid.add(r.pts[i - 1], p, { w: r.w, name: r.name, type: r.type, oneway: r.oneway, tunnel: r.tunnel, limit: r.limit })]); });
    const strip = (soup, w) => { soup.ribbon(r.pts, w); soup.disc(...r.pts[0], w / 2); soup.disc(...r.pts.at(-1), w / 2); };
    const big = /motorway|trunk/.test(r.type);
    if (r.town && !big) { strip(pave, r.w + 4); yield; strip(kerb, r.w + 0.36); yield; } // no pavement in open country
    strip(gutter, r.w + 0.06); yield; strip(road, r.w - 0.3); yield;
    // A white edge line is a road painted white with a slightly narrower road on top, which keeps junctions clean.
    if (/motorway|trunk|primary|secondary/.test(r.type)) { strip(edge, r.w - 0.7); yield; }
    strip(inner, r.w - 0.95); yield;
    yield* fillGaps(inner, r, near);
    if (r.type !== 'service') for (const lane of [-r.w / 4, r.w / 4]) for (const wheel of [-0.78, 0.78]) tracks.ribbon(r.pts, 0.5, { shift: lane + wheel });
    yield;
  }
  // Dashed centre lines, left out wherever another street crosses.
  const streets = section.roads.filter(r => r.type !== 'service'); // access roads have no markings, lamps or trees
  for (const r of streets) {
    let next = 6;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      let t = next;
      for (; t + 3 < len; t += 8) {
        const p = [a[0] + d[0] * t, a[1] + d[1] * t], q = [p[0] + d[0] * 3, p[1] + d[1] * 3];
        if (clearOfOthers(near, r.id, p, 1) && clearOfOthers(near, r.id, q, 1)) for (const shift of /^(motorway|trunk)$/.test(r.type) ? [-r.w / 6, r.w / 6] : [0]) paint.ribbon([p, q], 0.14, { shift }); // big roads run one way in three lanes
      }
      next = max(0, t - len);
    }
    yield;
  }
  put(pave, 'pave', -7); yield; put(kerb.tint(0xa9a59c).join(gutter.tint(0x24242a)), 'kerb', -6); yield; put(road, 'road', -5.8); yield;
  put(edge, 'edge', -5.7); put(inner, 'inner', -5.6); yield; put(paint, 'paint', -5.5); put(tracks, 'tracks', -5.4); yield;

  // The part of the race course in this section. Nothing may stand on it.
  const here = { pts: [], half: [] }, course = (x, z, margin) => S.onCourse(here, x, z, margin);
  route?.pts.forEach(([x, z], k) => { if (x > x0 - 20 && x < x0 + SECTION + 20 && z > z0 - 20 && z < z0 + SECTION + 20) { here.pts.push([x, z]); here.half.push(route.half[k]); } });
  if (route && env.mode !== 'free') yield* addCourse(section, route, here, (s, n, o) => put(s, n, o, true), m => { m.userData.course = true; add(group, [m]); }, near, height);
  yield* addBuildings(section, put, m => add(detail, [m]), near, wall, height);
  yield* addTrees({ ...section, roads: streets }, m => add(trees, m), m => add(lightTrees, m), m => add(detail, m), near, walls, wall, urban, height, course, inBuilding);
  const parkedSpots = [], spotList = [];
  yield* addStreetFurniture({ ...section, roads: streets }, m => add(detail, m), put, course, near, walls, wall, urban, height, parkedSpots, spotList, inBuilding);
  parked?.set(section.key, parkedSpots);
  spots?.set(section.key, spotList);
  yield* addSignals(streets, put, m => add(detail, [m]), near, walls, wall, height, course, inBuilding);
  yield* addNameSigns(section, put, m => add(detail, [m]), near, walls, wall, height, course);
  yield* addGuardRails(section, put, near, wall, urban, height);
  const loose = findLoose(streets, near, walls, course, urban, inBuilding);
  return { key: section.key, i: section.i, j: section.j, loose, group, detail, lines, trees, lightTrees, segments, path, x: x0 + SECTION / 2, z: z0 + SECTION / 2 };
}
// What a race adds to the streets: the racing line, the finish, and barriers across the side streets.
function* addCourse({ i, j }, route, here, put, add, near, height) {
  // Racing line: green to accelerate, red where you should already be braking.
  const x0 = i * SECTION, z0 = j * SECTION, line = new Flat(height), inHere = ([x, z]) => x >= x0 && x < x0 + SECTION && z >= z0 && z < z0 + SECTION;
  for (let k = 1, from = null; k < route.pts.length; k++) {
    if (inHere(route.pts[k])) from ??= k - 1;
    if (from !== null && (!inHere(route.pts[k]) || k === route.pts.length - 1)) {
      const start = from; from = null;
      line.ribbon(route.pts.slice(start, k + 1), 0.35, { colorAt: n => GO.clone().lerp(STOP, S.clamp((route.speed[start + n] - route.speed[min(start + n + 6, route.speed.length - 1)]) / 4, 0, 1)) });
    }
  }
  put(line, 'line', -5.2);
  const end = S.routeAt(route, route.line);
  if (inHere([end.x, end.z])) {
    // The posts stand behind the edges, further out in a bend.
    const [left, right] = [1, -1].map(side => { let o = route.half[route.line / S.STEP | 0] + 0.5; while (o < 14 && S.onCourse(here, end.x + cos(end.yaw) * o * side, end.z - sin(end.yaw) * o * side, 0.4)) o += 0.5; return o * side; });
    add(finishArch(end, height(end.x, end.z), left, right));
  }

  yield;
  const last = route.pts.length - 1, boards = new Soup(), rail = new Soup(), post = (soup, [x, z], y, u, v) => { soup.lift = height(x, z); return soup.vert(x, y, z, u, v); };
  const plank = (soup, a, b, u, low, high) => { const long = hypot(b[0] - a[0], b[1] - a[1]) / 2; soup.quad(post(soup, a, low, u, 0), post(soup, b, low, u + long, 0), post(soup, b, high, u + long, 1), post(soup, a, high, u, 1)); };
  const board = (a, b, u) => plank(boards, a, b, u, 0.25, 1);
  const edge = (f, side) => { const { x, z, yaw } = S.routeAt(route, f * S.STEP), k = min(floor(f), last - 1), o = (S.lerp(route.half[k], route.half[k + 1], f - k) + 0.1) * side; return [x + cos(yaw) * o, z - sin(yaw) * o]; };
  // Short pieces round a sharp bend: one long one would cut across the course.
  for (const side of [-1, 1]) for (let k = 1; k <= last; k++) for (let n = Math.ceil(abs(S.wrap(route.yaw[k] - route.yaw[k - 1])) / 0.2) || 1, i = 0; i < n; i++) {
    const a = edge(k - 1 + i / n, side), b = edge(k - 1 + (i + 1) / n, side), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (!inHere(m)) continue;
    let street = false; for (const s of near.near(...m, 14)) if (!s.tunnel && S.distToSegment(...m, s) < s.w / 2 + 1) { street = true; break; }
    if (S.onCourse(here, ...m, -0.3)) continue;
    if (street) { board(a, b, k); continue; }
    // Everywhere else a steel rail shows where the course ends.
    plank(rail, a, b, 0, 0.4, 0.75); if (k % 2) plank(rail, a, [a[0] + (b[0] - a[0]) * 0.08, a[1] + (b[1] - a[1]) * 0.08], 0, 0, 0.75);
  }
  // Across the street at both ends.
  for (const [k, way] of [[0, -1], [last, 1]]) {
    const [ex, ez] = route.pts[k], h = route.half[k], yaw = route.yaw[k], over = o => [ex + sin(yaw) * h * way + cos(yaw) * o, ez + cos(yaw) * h * way - sin(yaw) * o];
    if (inHere([ex, ez])) for (let o = -h; o < h; o += 2) board(over(o), over(min(h, o + 2)), o / 2);
  }
  put(boards, 'barrier'); put(rail, 'guard');
}

// A sign with the street's name on every street that has one on the map: near both of its ends and every 130 m between.
function* addNameSigns({ roads }, put, add, near, walls, wall, height, course) {
  const spots = [], names = [], poles = new Soup();
  for (const r of roads) {
    if (!r.name || r.tunnel || /motorway/.test(r.type)) continue;
    let along = 0, next = 14;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      if (d) for (; next < along + len; next += 5) for (const side of [1, -1]) {
        const t = next - along, at = o => [a[0] + d[0] * t - d[1] * o * side, a[1] + d[1] * t + d[0] * o * side];
        let o = r.w / 2 + 1.5; while (o < r.w / 2 + 5 && course(...at(o), 0.5)) o += 0.4;
        const p = at(o), half = min(8, max(2.4, r.name.length * 0.3 + 0.6)) / 2; let blocked = course(...p, 0.4); // the board must not reach into a wall
        for (let k = -half; k < half + 0.5; k += 0.5) for (const s of walls.near(...at(o + k), 0.5)) if (!s.low) blocked = true;
        if (blocked || !clearOfOthers(near, r.id, p, 1.2, 0.8) || spots.some(s => hypot(s.p[0] - p[0], s.p[1] - p[1]) < (s.name === r.name ? 90 : 9))) continue;
        spots.push({ p, d, name: r.name }); if (!names.includes(r.name)) names.push(r.name);
        wall(p, p); next += 125; break;
      }
      along += len;
    }
  }
  if (!spots.length) return;
  yield;
  const ROW = 64, PER_COL = 64, cols = Math.ceil(names.length / PER_COL), rows = min(names.length, PER_COL);
  const c = document.createElement('canvas'); c.width = 512 * cols; c.height = ROW * rows;
  const g = c.getContext('2d'), wide = new Map(); g.font = '700 40px Overpass, "Arial Narrow", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  names.forEach((name, k) => {
    const col = floor(k / PER_COL), row = k % PER_COL, x0 = col * 512, y0 = row * ROW;
    const w = min(512, max(150, g.measureText(name).width + 44)); wide.set(name, w);
    g.fillStyle = '#fff'; g.fillRect(x0, y0, w, ROW); g.fillStyle = '#00539f'; g.fillRect(x0 + 4, y0 + 4, w - 8, ROW - 8); g.fillStyle = '#fff'; g.fillText(name, x0 + w / 2, y0 + ROW / 2 + 2, w - 30);
  });
  const map = new THREE.CanvasTexture(c), board = new Soup(); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  for (const { p, d, name } of spots) {
    const k = names.indexOf(name), col = floor(k / PER_COL), row = k % PER_COL, w = wide.get(name), half = w / ROW * 0.36; board.lift = poles.lift = height(...p);
    const u0 = col / cols, u1 = (col * 512 + w) / c.width, v0 = 1 - (row + 1) / rows, v1 = 1 - row / rows, along = (o, back) => [p[0] - d[1] * o + d[0] * back, p[1] + d[0] * o + d[1] * back];
    for (const face of [1, -1]) { // readable from both directions
      const [l, r] = [along(-half * face, -0.07 * face), along(half * face, -0.07 * face)];
      board.quad(board.vert(l[0], 3.1, l[1], u0, v0), board.vert(r[0], 3.1, r[1], u1, v0), board.vert(r[0], 3.82, r[1], u1, v1), board.vert(l[0], 3.82, l[1], u0, v1));
    }
    for (const [x, z] of [[0.05, 0], [0, 0.05]]) poles.quad(poles.vert(p[0] - x, 0, p[1] - z, 0, 0), poles.vert(p[0] + x, 0, p[1] + z, 0, 0), poles.vert(p[0] + x, 3.85, p[1] + z, 0, 0), poles.vert(p[0] - x, 3.85, p[1] - z, 0, 0));
  }
  const mat = mats.sign.clone(); mat.map = map; const m = board.mesh(mat); m.userData.own = true; add(m);
  put(poles, 'guard');
  yield;
}
export function dropSection({ key, group, segments }, { grounds, parked, spots }) {
  grounds.delete(key); parked?.delete(key); spots?.delete(key);
  group.removeFromParent(); dispose(group);
  for (const [grid, s] of segments) grid.remove(s);
}
// Where streets merge or run side by side, less than GAP metres between them is paved over: a kerb there would be a sliver or a tiny island.
const GAP = 2.6;
function* fillGaps(soup, r, near) {
  for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
    if (!d) continue;
    for (let t = 0; t < len; t++) for (const side of [-1, 1]) {
      const at = (along, o) => [a[0] + d[0] * along - d[1] * o * side, a[1] + d[1] * along + d[0] * o * side], from = r.w / 2, m = min(t + 0.5, len);
      const others = near.near(...at(m, from + GAP), 14), on = (o, margin) => others.some(s => (s.id === r.id || !s.tunnel) && S.distToSegment(...at(m, o), s) < s.w / 2 - margin);
      if (!others.length || on(from + 0.1, 0)) continue;
      let o = from + 0.4; while (o < from + GAP && !on(o, 0)) o += 0.4;
      const ends = [t - 0.1, min(t + 1, len) + 0.1], [e, f] = side > 0 ? ends : ends.reverse(); // face up on both sides
      if (o < from + GAP) soup.quad(...[[e, from - 0.6], [e, o + 0.9], [f, o + 0.9], [f, from - 0.6]].map(q => { const [x, z] = at(...q); return soup.vert(x, 0, z, x, z); }));
    }
    yield;
  }
}
// `own` is the margin to the street itself, which matters in sharp bends.
function clearOfOthers(roadGrid, id, p, margin, own = -Infinity) {
  const reach = max(14, 12 + margin);
  for (const s of roadGrid.near(...p, reach)) {
    if (s.tunnel && s.id !== id) continue;
    if (S.distToSegment(...p, s) < s.w / 2 + (s.id === id ? own : margin)) return false;
  }
  return true;
}

/* ---------- buildings ---------- */
const FACADES = [['plaster', '#e9dcc4 #dcc6a4 #d3ad86 #ece7dc #c9c4ba #d19d7c #e2d09a #cfd4d2'], ['brick', '#9c5a43 #84452f #a9705a #b98a6a #cfc3b3'], ['block', '#ffffff #e8dcc8 #d4cabb']]
  .map(([name, list]) => ({ name, tints: list.split(' ').map(c => new THREE.Color(c)) }));

const between = (p, q, t) => [S.lerp(p[0], q[0], t), S.lerp(p[1], q[1], t)]; // a point part of the way from p to q
function* addBuildings({ buildings }, put, addDetail, near, wall, height) {
  const sides = Object.fromEntries(FACADES.map(f => [f.name, new Soup()]));
  const tiled = new Soup(), slated = new Soup(), flat = new Soup(), doors = new Soup(), slabs = new Soup(), rails = new Soup(), shopBoard = new Soup();
  const plaques = [], plaqueTexts = [];
  const tileTints = ['#a5533a', '#8f4a37', '#b56a4a'].map(c => new THREE.Color(c)), stone = new THREE.Color('#b8b2a6'), dark = new THREE.Color('#77736c');
  for (const flatOne of buildings) {
    yield;
    // On a slope a house starts at its lowest corner and keeps its height above the highest one.
    const levels = fine([...flatOne.pts, flatOne.pts[0]]).map(p => height(...p)), low = min(...levels) - 0.2, b = { ...flatOne, h: flatOne.h + max(...levels) - low };
    const top = ([x, z]) => height(x, z) - low + 5.5; // a passage is this high, measured from the street in it
    const open = (x, z, margin) => b.passage?.some(s => S.distToSegment(x, z, s) < s.w / 2 + margin);
    for (const soup of [...Object.values(sides), tiled, slated, flat, slabs, rails, doors, shopBoard]) soup.lift = low;
    const n = b.pts.length, pick = k => floor(abs(sin(b.seed * 913 + k) * 4375.5) % 1 * 1000);
    const f = FACADES[b.h > 20 ? [0, 2, 2][pick(1) % 3] : [0, 0, 0, 1, 1][pick(1) % 5]], tint = f.tints[pick(2) % f.tints.length], side = sides[f.name];
    const floors = max(1, Math.round(b.h / 3.2)), fh = b.h / floors, balconies = b.h > 8 && pick(3) % 5 < 2;
    b.pts.forEach((p, i) => {
      const q = b.pts[(i + 1) % n], d = dir(p, q), len = hypot(q[0] - p[0], q[1] - p[1]);
      if (!d) return;
      const bays = len < 2 ? 0 : max(1, Math.round(len / 3.2)), u = bays || 0.12, step = len / max(1, bays), out = [d[1], -d[0]];
      const at = (soup, along, off, y, a, c, col) => soup.vert(p[0] + d[0] * along + out[0] * off, y, p[1] + d[1] * along + out[1] * off, a, c, col);
      const front = (from, to, y, y2 = y) => side.quad(at(side, from, 0, y, u * from / len, y / fh, tint), at(side, from, 0, b.h, u * from / len, floors, tint), at(side, to, 0, b.h, u * to / len, floors, tint), at(side, to, 0, y2, u * to / len, y2 / fh, tint));
      if (b.passage) { // open only where the street goes through
        const pieces = Math.ceil(len / 2), end = k => len * k / pieces, isOpen = k => open(...between(p, q, (k + 0.5) / pieces), 0.5);
        for (let from = 0, k = 1; k <= pieces; k++) {
          const gap = isOpen(from), c = between(p, q, from / pieces), d = between(p, q, k / pieces);
          if (k < pieces && !gap && !isOpen(k)) continue;
          if (gap) front(end(from), end(k), top(c), top(d)); else { front(end(from), end(k), 0); wall(c, d); }
          from = k;
        }
      } else { wall(p, q); front(0, len, 0); }
      let street = false;
      for (const _ of near.near((p[0] + q[0]) / 2 + out[0] * 6, (p[1] + q[1]) / 2 + out[1] * 6, 14)) { street = true; break; }
      if (!street || bays < 2 || b.passage) return;
      const mid = step * max(1, floor(bays / 2)); // between two windows
      doors.lift = height(p[0] + d[0] * mid, p[1] + d[1] * mid);
      doors.quad(at(doors, mid - 0.5, 0.05, 0, 0, 0), at(doors, mid - 0.5, 0.05, 2.25, 0, 1), at(doors, mid + 0.5, 0.05, 2.25, 1, 1), at(doors, mid + 0.5, 0.05, 0, 1, 0));
      if (b.house && plaqueTexts.length < 48) {
        const px = p[0] + d[0] * (mid + 0.85) + out[0] * 0.08, pz = p[1] + d[1] * (mid + 0.85) + out[1] * 0.08;
        const label = String(b.house).slice(0, 8), idx = plaqueTexts.push(label) - 1;
        plaques.push({ x: px, z: pz, y: doors.lift + 1.85, d, w: 0.44, h: 0.28, idx, bg: '#103f8c', fg: '#f8fafc' });
      }
      if (b.h > 6 && (b.shop || b.name || pick(7) % 5 < 2)) { // a shop: a sign board and a striped awning over the pavement
        const from = step * 0.15, to = min(len - from, from + step * 2.7), base = doors.lift - low + 2.35, colour = SHOPS[pick(8 + i) % SHOPS.length], n = Math.ceil((to - from) / 0.45);
        const named = b.name && plaqueTexts.length < 48, bw = named ? to - from : min(to - from, 4.9), bf = (from + to - bw) / 2, bt = bf + bw;
        const signBack = [[0, 0.95], [0.14, 0.95], [0.14, 1.56], [0, 1.56]].map(([o, y]) => [at(slabs, bf, o, base + y, 0, y, dark), at(slabs, bt, o, base + y, bw, y, dark)]);
        for (const k of [0, 2]) slabs.quad(signBack[k][0], signBack[k + 1][0], signBack[k + 1][1], signBack[k][1]);
        if (named) {
          const mx = p[0] + d[0] * ((bf + bt) / 2) + out[0] * 0.16, mz = p[1] + d[1] * ((bf + bt) / 2) + out[1] * 0.16;
          const idx = plaqueTexts.push(String(b.name).slice(0, 22)) - 1;
          plaques.push({ x: mx, z: mz, y: doors.lift + 2.35 + 1.255, d, w: bw, h: 0.61, idx, bg: '#' + colour.getHexString(), fg: '#fff8eb' });
        } else {
          const tile = shopTileFor(b, pick(12 + i), i), col = tile % SHOP_COLS, row = floor(tile / SHOP_COLS);
          const u0 = col / SHOP_COLS, u1 = (col + 1) / SHOP_COLS, v1 = 1 - row / SHOP_ROWS, v0 = 1 - (row + 1) / SHOP_ROWS;
          shopBoard.quad(at(shopBoard, bt, 0.15, base + 0.95, u0, v0), at(shopBoard, bf, 0.15, base + 0.95, u1, v0), at(shopBoard, bf, 0.15, base + 1.56, u1, v1), at(shopBoard, bt, 0.15, base + 1.56, u0, v1));
        }
        for (let k = 0; k < n; k++) { const [a, e] = [k, k + 1].map(t => from + (to - from) * t / n), c = k % 2 ? colour : CREAM; for (const [o1, y1, o2, y2] of [[0.05, 0.9, 1.15, 0.4], [1.15, 0.4, 1.15, 0.2]]) slabs.quad(at(slabs, a, o1, base + y1, 0, 0, c), at(slabs, a, o2, base + y2, 0, 1, c), at(slabs, e, o2, base + y2, 1, 1, c), at(slabs, e, o1, base + y1, 1, 0, c)); }
      }
      if (balconies) for (let fl = 1; fl < floors; fl++) for (let k = 0; k < bays; k++) {
        if ((k + pick(4)) % 2) continue;
        const a = step * (k + 0.5) - 1.05, e = a + 2.1, y = fl * fh + 0.12, r = 0.85;
        for (const y1 of [y, y - 0.14]) slabs.quad(at(slabs, a, 0, y1, 0, 0, stone), at(slabs, e, 0, y1, 2, 0, stone), at(slabs, e, r, y1, 2, 1, stone), at(slabs, a, r, y1, 0, 1, stone));
        slabs.quad(at(slabs, a, r, y - 0.14, 0, 0, stone), at(slabs, a, r, y, 0, 0.1, stone), at(slabs, e, r, y, 2, 0.1, stone), at(slabs, e, r, y - 0.14, 2, 0, stone));
        rails.quad(at(rails, a, r, y, 0, 0), at(rails, a, r, y + 1, 0, 1), at(rails, e, r, y + 1, 2.1, 1), at(rails, e, r, y, 2.1, 0));
        for (const x of [a, e]) rails.quad(at(rails, x, 0, y, 0, 0), at(rails, x, 0, y + 1, 0, 1), at(rails, x, r, y + 1, r, 1), at(rails, x, r, y, r, 0));
      }
    });
    if (b.passage) {
      for (const s of b.passage) { // a ceiling and walls along both sides of the street, inside the building
        const len = hypot(s.bx - s.ax, s.bz - s.az); if (len < 1e-4) continue;
        const pieces = Math.ceil(len), ox = (s.bz - s.az) / len * (s.w / 2 + 0.6), oz = (s.ax - s.bx) / len * (s.w / 2 + 0.6);
        for (let k = 0; k < pieces; k++) {
          for (let j = 0; j < 8; j++) { // in small pieces, pulled in to end at the outer walls
            const cell = [[k, j], [k + 1, j], [k + 1, j + 1], [k, j + 1]].map(([t, e]) => [S.lerp(s.ax, s.bx, t / pieces) + ox * (e / 4 - 1), S.lerp(s.az, s.bz, t / pieces) + oz * (e / 4 - 1)]);
            if (cell.some(c => S.inside(b.pts, ...c))) flat.quad(...cell.map(c => S.inside(b.pts, ...c) ? c : ontoOutline(b.pts, c)).map(c => flat.vert(c[0], top(c), c[1], c[0], c[1], dark)));
          }
        }
        for (let k = 0; k < pieces; k++) for (const e of [-1, 1]) {
          const [c, d] = [k / pieces, (k + 1) / pieces].map(t => [S.lerp(s.ax, s.bx, t) + ox * e, S.lerp(s.az, s.bz, t) + oz * e]), m = between(c, d, 0.5);
          if (!S.inside(b.pts, ...m) || open(...m, 0.4)) continue;
          wall(c, d);
          const from = k * len / pieces, to = (k + 1) * len / pieces;
          flat.quad(...[[c, from, 0], [c, from, top(c)], [d, to, top(d)], [d, to, 0]].map(([r, u, y]) => flat.vert(r[0], y, r[1], u, y, stone)));
        }
      }
    } else flat.band(b.pts, 0.05, 0, 0.45, dark);
    if (n === 4 && b.h < 14) {
      const clay = pick(5) % 3; // two roofs in three are clay tiles
      hipRoof(clay ? tiled : slated, { pts: grow(b.pts, 0.45), h: b.h - 0.05 }, clay ? tileTints[pick(6) % 3] : undefined);
      flat.band(b.pts, 0.43, b.h - 0.2, b.h - 0.04, stone);
    } else {
      flat.polygon(b.pts, b.h, stone); addRoofThings(flat, b, pick);
      flat.band(b.pts, 0.28, b.h - 0.3, b.h + 0.12, f.name === 'plaster' ? tint : stone);
    }
  }
  for (const [name, soup] of Object.entries({ ...sides, tiled, slated, flat, slabs, doors, rails, shopBoard: shopBoard })) { put(soup, name === 'shopBoard' ? 'shopSign' : name); yield; }
  if (plaques.length) {
    const ROW = 48, cols = 2, rows = Math.ceil(plaques.length / cols), c = document.createElement('canvas');
    c.width = 512; c.height = ROW * rows; const g = c.getContext('2d'), cw = 256;
    for (const pl of plaques) {
      const cx = (pl.idx % cols) * cw, cy = floor(pl.idx / cols) * ROW;
      g.fillStyle = pl.bg; g.fillRect(cx, cy, cw, ROW);
      g.strokeStyle = pl.fg; g.globalAlpha = 0.35; g.lineWidth = 2; g.strokeRect(cx + 3, cy + 3, cw - 6, ROW - 6); g.globalAlpha = 1;
      g.fillStyle = pl.fg; g.font = `700 ${pl.w < 1 ? 26 : 22}px Overpass, Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(plaqueTexts[pl.idx], cx + cw / 2, cy + ROW / 2 + 1, cw - 16);
    }
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    const soup = new Soup();
    for (const pl of plaques) {
      const u0 = (pl.idx % cols) / cols, u1 = u0 + 1 / cols, v1 = 1 - floor(pl.idx / cols) / rows, v0 = v1 - 1 / rows;
      const hx = pl.d[0] * pl.w / 2, hz = pl.d[1] * pl.w / 2;
      soup.quad(soup.vert(pl.x + hx, pl.y - pl.h / 2, pl.z + hz, u0, v0), soup.vert(pl.x - hx, pl.y - pl.h / 2, pl.z - hz, u1, v0), soup.vert(pl.x - hx, pl.y + pl.h / 2, pl.z - hz, u1, v1), soup.vert(pl.x + hx, pl.y + pl.h / 2, pl.z + hz, u0, v1));
    }
    const mat = mats.sign.clone(); mat.map = map; const m = soup.mesh(mat); m.userData.own = true; addDetail(m);
  }
}

const SHOPS = ['#a3231d', '#1f4f8a', '#1d6b45', '#c2801a', '#5b2a6b'].map(c => new THREE.Color(c)), CREAM = new THREE.Color('#e8e2d2'), TANK = new THREE.Color('#1b1c1e'), GREY = new THREE.Color('#a6aaac');
// An upright prism with `n` sides: a box or a round tank.
function prism(soup, x, z, y, rx, rz, h, turn, n, col) {
  const ring = Array.from({ length: n }, (_, k) => { const a = (k + 0.5) / n * 2 * PI, f = n === 4 ? Math.SQRT2 : 1, u = cos(a) * rx * f, v = sin(a) * rz * f; return [x + u * cos(turn) - v * sin(turn), z + u * sin(turn) + v * cos(turn)]; });
  ring.forEach((a, k) => { const b = ring[(k + 1) % n], w = hypot(b[0] - a[0], b[1] - a[1]); soup.quad(soup.vert(a[0], y, a[1], 0, 0, col), soup.vert(a[0], y + h, a[1], 0, h, col), soup.vert(b[0], y + h, b[1], w, h, col), soup.vert(b[0], y, b[1], w, 0, col)); });
  const top = ring.map(p => soup.vert(p[0], y + h, p[1], ...p, col)); for (let k = 2; k < n; k++) soup.tri(top[0], top[k], top[k - 1]);
}
// Flat roofs carry a stair room, water tanks and cooling units.
function addRoofThings(soup, b, pick) {
  const xs = b.pts.map(p => p[0]), zs = b.pts.map(p => p[1]), x0 = min(...xs), z0 = min(...zs), w = max(...xs) - x0, d = max(...zs) - z0, side = dir(b.pts[0], b.pts[1]); if (!side || w * d < 40) return;
  const turn = Math.atan2(side[1], side[0]);
  for (let k = 0, done = 0; k < 10 && done < 4; k++) {
    const x = x0 + w * (pick(20 + k) / 1000), z = z0 + d * (pick(40 + k) / 1000), r = done ? 1.1 : 1.9;
    if (![0, 1, 2, 3, 4, 5].every(a => S.inside(b.pts, x + cos(a * PI / 3) * (r + 1), z + sin(a * PI / 3) * (r + 1)))) continue;
    if (!done) prism(soup, x, z, b.h, 1.7, 1.4, 2.5, turn, 4, GREY);
    else if (done < 3) { prism(soup, x, z, b.h, 0.6, 0.6, 0.5, turn, 4, GREY); prism(soup, x, z, b.h + 0.5, 0.75, 0.75, 1.5, 0, 8, TANK); } else prism(soup, x, z, b.h, 0.55, 0.4, 0.8, turn, 4, CREAM);
    done++;
  }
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
const SQUARE = SECTION / 2;
// Copies `parts` to every spot, grouped into 125 m squares so that squares out of view cost nothing. Far things need neither squares nor shadows.
function scatter(group, parts, spots, far = false) {
  const squares = new Map(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), lean = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  for (const s of spots) { const k = far ? '' : floor(s.x / SQUARE) + ',' + floor(s.z / SQUARE); let list = squares.get(k); if (!list) squares.set(k, list = []); list.push(s); }
  for (const some of squares.values()) for (const part of parts) {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, some.length);
    for (let i = 0; i < some.length; i++) {
      const s = some[i];
      q.setFromAxisAngle(up, s.yaw); if (s.normal) q.premultiply(lean.setFromUnitVectors(up, s.normal));
      pos.set(s.x, s.y ?? 0, s.z); scl.setScalar(s.scale ?? 1);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m.multiply(part.matrix));
      if (part.tinted) mesh.setColorAt(i, s.color);
    }
    mesh.receiveShadow = !far; mesh.castShadow = !far && !part.shaded;
    group.add(mesh);
  }
}
function partsOf(model) {
  const parts = [];
  model.updateMatrixWorld(true);
  model.traverse(o => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld }); });
  return parts;
}

function* addTrees({ i, j, trees, roads, areas }, add, addLight, addBushes, near, walls, wall, urban, height, course, inBuilding) {
  const xMin = i * SECTION + 1.5, xMax = (i + 1) * SECTION - 1.5, zMin = j * SECTION + 1.5, zMax = (j + 1) * SECTION - 1.5;
  const spots = [...trees], free = (x, z) => {
    if (x < xMin || x > xMax || z < zMin || z > zMax) return false; // keep trees inside this section so neighbour walls see them
    if (course(x, z, 0.6)) return false;
    for (const s of near.near(x, z, 18)) if (!s.tunnel && S.distToSegment(x, z, s) < s.w / 2 + 2.6) return false;
    if (areas.some(a => a.water && S.inside(a.pts, x, z))) return false;
    for (const _ of walls.near(x, z, 3)) return false;
    return !inBuilding(x, z);
  };
  // Mapped trees are rare, so line some of the streets as well.
  for (const r of roads) if (!r.tunnel) for (let i = 1, along = 0, next = 6; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
    if (!d) continue;
    for (; next < along + len; next += 12) for (const side of [-1, 1]) {
      const t = next - along;
      if (rnd() > 0.65 - urban * 0.4) continue;
      const o = (r.w / 2 + 2.8 + (1 - urban) * rnd() * 6) * side;
      spots.push([a[0] + d[0] * t - d[1] * o, a[1] + d[1] * t + d[0] * o]);
    }
    along += len;
  }
  // Open country gets small woods and bushes.
  const bushes = [];
  if (urban < 0.25) for (let n = 0; n < 4; n++) {
    const x = (i + rnd()) * SECTION, z = (j + rnd()) * SECTION;
    const around = reach => { const a = rnd() * 6.3, d = Math.sqrt(rnd()) * reach; return [x + cos(a) * d, z + sin(a) * d]; };
    for (let k = 0; k < 7; k++) spots.push(around(22));
    for (let k = 0; k < 10; k++) { const [bx, bz] = around(45), scale = 0.03 + rnd() * 0.02; if (free(bx, bz)) bushes.push({ x: bx, y: height(bx, bz) - scale * 22, z: bz, yaw: rnd() * 6.3, scale }); }
  }
  for (let i = spots.length - 1; i > 0; i--) { const k = floor(rnd() * (i + 1)); [spots[i], spots[k]] = [spots[k], spots[i]]; }
  const good = [];
  for (const [x, z] of spots) {
    if (good.length === 45) break; // few enough for a phone
    if (free(x, z)) { good.push({ x, y: height(x, z) - 0.1, z, yaw: rnd() * 6.3, scale: 0.095 + rnd() * 0.055 }); wall([x, z], [x, z]); } // the models are about 75 units tall
    yield;
  }
  for (const [i, parts] of props.trees.entries()) {
    const mine = (_, k) => k % props.trees.length === i, some = good.filter(mine);
    yield* place(add, parts, some); yield* place(addLight, props.lightTrees[i], some, true); yield* place(addBushes, props.bushes[i], bushes.filter(mine));
  }
}
function* place(add, parts, spots, far) {
  const group = new THREE.Group(); scatter(group, parts, spots, far); yield;
  add(group.children.slice());
}

const PARKED_TYPES = ['hatchback', 'hatchback', 'sedan', 'sedan', 'suv', 'van', 'scooter', 'motorcycle'];
function* addStreetFurniture({ roads }, add, put, course, near, walls, wall, urban, height, parked = [], spotList = [], inBuilding) {
  const lamps = [], covers = new Flat(height), bollards = [], benches = [], busStops = [], barriers = [];
  const paints = ['#e9ecef', '#d0d4d8', '#7d848b', '#1e2125', '#8f1218', '#1c3f7a', '#5b4636', '#2f5d4a', '#b8b2a6', '#a8422b'].map(c => new THREE.Color(c));
  // Free of walls, buildings, and clear of the race course.
  const open = ([x, z], r) => { if (inBuilding(x, z)) return false; for (const _ of walls.near(x, z, r)) return false; return !course(x, z, r * 0.7); };
  for (const r of roads) {
    if (r.tunnel) continue;
    let along = 0, nextCar = 10, nextLamp = 14, nextCover = 25, nextBollard = 20, nextBench = 32, nextBus = 60, nextBarrier = 45, flip = 1;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      const at = (t, o) => [a[0] + d[0] * (t - along) - d[1] * o, a[1] + d[1] * (t - along) + d[0] * o];
      for (; nextCar < along + len; nextCar += 7.5) for (const side of [-1, 1]) {
        if (rnd() > 0.22 * urban || parked.length === 18 || !/residential|living|tertiary|unclassified/.test(r.type)) continue;
        const type = PARKED_TYPES[floor(rnd() * PARKED_TYPES.length)], bike = type === 'scooter' || type === 'motorcycle';
        // Cars hug the kerb; bikes park tucked onto the pavement with a slight kickstand lean.
        const p = at(nextCar, side * (r.w / 2 + (bike ? 1.12 : 0.72)));
        if (!clearOfOthers(near, r.id, p, 6, 0.55) || !open(p, bike ? 1.0 : 1.65) || course(...p, bike ? 0.6 : 1.1)) continue;
        const [sx, sz] = slopeOf(height, ...p), halfL = bike ? 0.85 : 2.0;
        const yaw = Math.atan2(d[0], d[1]) + (side > 0 ? PI : 0) + (bike ? (rnd() - 0.5) * 0.22 : 0);
        const wallSeg = wall([p[0] - d[0] * halfL, p[1] - d[1] * halfL], [p[0] + d[0] * halfL, p[1] + d[1] * halfL], { low: true });
        parked.push({
          type, x: p[0], y: height(...p), z: p[1],
          normal: new THREE.Vector3(-sx, 1, -sz).normalize(),
          yaw, roll: bike ? (rnd() < 0.5 ? 0.11 : -0.11) : 0,
          color: paints[floor(rnd() * paints.length)],
          wall: wallSeg,
        });
      }
      for (; nextLamp < along + len; nextLamp += 32, flip = -flip) {
        let o = r.w / 2 + 0.7; while (o < r.w / 2 + 5 && course(...at(nextLamp, flip * o), 0.5)) o += 0.4; // behind the edge of a race course
        const p = at(nextLamp, flip * o);
        if (urban < 0.25 || !clearOfOthers(near, r.id, p, 1, 0.4) || !open(p, 1.5)) continue; // keep poles clear of parked bumpers and trees
        lamps.push({ x: p[0], y: height(...p) - 0.1, z: p[1], yaw: Math.atan2(d[1] * flip, -d[0] * flip) }); // the arm reaches over the road
        wall(p, p);
      }
      for (; nextBollard < along + len; nextBollard += 28) {
        if (urban < 0.35 || bollards.length >= 24 || !/residential|living|tertiary|secondary/.test(r.type) || rnd() > 0.45) continue;
        const side = rnd() < 0.5 ? 1 : -1;
        for (let k = 0; k < 2 && bollards.length < 24; k++) {
          const p = at(nextBollard + k * 2.2, side * (r.w / 2 + 0.58));
          if (!clearOfOthers(near, r.id, p, 1.5, 0.4) || !open(p, 0.85) || course(...p, 1.0)) continue;
          bollards.push({ x: p[0], y: height(...p), z: p[1], yaw: 0 });
        }
      }
      for (; nextBench < along + len; nextBench += 54) {
        if (urban < 0.35 || benches.length >= 10 || !/residential|living|tertiary|secondary/.test(r.type) || rnd() > 0.42) continue;
        const side = rnd() < 0.5 ? 1 : -1, p = at(nextBench, side * (r.w / 2 + 2.0));
        if (!clearOfOthers(near, r.id, p, 2.5, 0.8) || !open(p, 1.35) || course(...p, 1.4)) continue;
        const [sx, sz] = slopeOf(height, ...p), yaw = Math.atan2(d[1] * side, -d[0] * side);
        benches.push({ x: p[0], y: height(...p), z: p[1], yaw, normal: new THREE.Vector3(-sx, 1, -sz).normalize() });
        spotList.push({ x: p[0], z: p[1], yaw, kind: 'bench' });
        wall([p[0] - d[0] * 0.8, p[1] - d[1] * 0.8], [p[0] + d[0] * 0.8, p[1] + d[1] * 0.8], { low: true });
      }
      for (; nextBus < along + len; nextBus += 155) {
        if (urban < 0.40 || busStops.length >= 3 || r.w < 6.5 || !/primary|secondary|tertiary/.test(r.type) || rnd() > 0.55) continue;
        const side = rnd() < 0.5 ? 1 : -1, p = at(nextBus, side * (r.w / 2 + 2.35));
        if (!clearOfOthers(near, r.id, p, 3.6, 1.4) || !open(p, 2.2) || course(...p, 2.1)) continue;
        const yaw = Math.atan2(d[1] * side, -d[0] * side);
        busStops.push({ x: p[0], y: height(...p), z: p[1], yaw });
        spotList.push({ x: p[0], z: p[1], yaw, kind: 'busStop' });
        wall([p[0] - d[0] * 1.6, p[1] - d[1] * 1.6], [p[0] + d[0] * 1.6, p[1] + d[1] * 1.6], { low: true });
      }
      for (; nextBarrier < along + len; nextBarrier += 98) {
        if (urban < 0.30 || barriers.length >= 8 || !/primary|secondary|tertiary/.test(r.type) || rnd() > 0.30) continue;
        const side = rnd() < 0.5 ? 1 : -1, p = at(nextBarrier, side * (r.w / 2 + 0.95));
        if (!clearOfOthers(near, r.id, p, 2.4, 0.7) || !open(p, 1.25) || course(...p, 1.3)) continue;
        const [sx, sz] = slopeOf(height, ...p), yaw = Math.atan2(d[1] * side, -d[0] * side);
        barriers.push({ x: p[0], y: height(...p), z: p[1], yaw, normal: new THREE.Vector3(-sx, 1, -sz).normalize() });
        wall([p[0] - d[0] * 0.95, p[1] - d[1] * 0.95], [p[0] + d[0] * 0.95, p[1] + d[1] * 0.95], { low: true });
      }
      for (; nextCover < along + len; nextCover += 45) {
        const [x, z] = at(nextCover, r.w * 0.2), q = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([u, v]) => covers.vert(x + u * 0.42, 0, z + v * 0.42, (u + 1) / 2, (v + 1) / 2));
        if (urban) covers.quad(...q);
      }
      along += len;
    }
    yield;
  }
  yield* place(add, props.lamp, lamps);
  if (bollards.length) yield* place(add, props.bollard, bollards);
  if (benches.length) yield* place(add, props.bench, benches);
  if (busStops.length) yield* place(add, props.busStop, busStops);
  if (barriers.length) yield* place(add, props.barrier, barriers);
  const pools = new Flat(height);
  for (const { x, z, yaw } of lamps) { const a = x + sin(yaw) * 1.9, b = z + cos(yaw) * 1.9; pools.face(Array.from({ length: 20 }, (_, i) => { const u = cos(i / 10 * PI), v = -sin(i / 10 * PI); return [a + u * 10, b + v * 10, 0.5 + u / 2, 0.5 + v / 2]; })); yield; }
  put(pools, 'pool', -4.2);
  put(covers, 'covers', -5.3);
  yield;
}

// GPU-synchronized traffic signals at major street crossings, matching traffic.js phase math exactly.
function* addSignals(roads, put, addDetail, near, walls, wall, height, course, inBuilding) {
  const posts = new Soup(), lampPos = [], lampIdx = [], lampSig = [], seen = [];
  const box = (x, y, z, rx, ry, rz, fx, fz) => {
    const sx = fz, sz = -fx;
    const pt = (u, v, w) => posts.vert(x + sx * u + fx * w, y + v, z + sz * u + fz * w, 0, 0);
    const f = [pt(-rx, -ry, rz), pt(rx, -ry, rz), pt(rx, ry, rz), pt(-rx, ry, rz)];
    const b = [pt(-rx, -ry, -rz), pt(rx, -ry, -rz), pt(rx, ry, -rz), pt(-rx, ry, -rz)];
    posts.quad(f[0], f[1], f[2], f[3]); posts.quad(b[1], b[0], b[3], b[2]);
    posts.quad(f[1], b[1], b[2], f[2]); posts.quad(b[0], f[0], f[3], b[3]);
    posts.quad(f[3], f[2], b[2], b[3]); posts.quad(b[0], b[1], f[1], f[0]);
  };
  for (const r of roads) {
    if (r.tunnel || !isSignalRoad(r.type) || seen.length >= 10) continue;
    for (const [end, prev] of [[r.pts.at(-1), r.pts.at(-2)], [r.pts[0], r.pts[1]]]) {
      if (!prev || seen.length >= 10) continue;
      const d = dir(prev, end); if (!d) continue;
      let cross = false;
      for (const o of near.near(end[0], end[1], 2)) {
        if (o.id === r.id || o.tunnel || o.w < 6 || o.type === 'service') continue;
        const od = dir([o.ax, o.az], [o.bx, o.bz]);
        if (od && abs(d[0] * od[1] - d[1] * od[0]) > 0.5) { cross = true; break; }
      }
      if (!cross || seen.some(s => hypot(s[0] - end[0], s[1] - end[1]) < 26)) continue;
      const px = end[0] - d[0] * 4.2 - d[1] * (r.w / 2 + 0.9), pz = end[1] - d[1] * 4.2 + d[0] * (r.w / 2 + 0.9);
      if (inBuilding(px, pz) || course(px, pz, 0.5)) continue;
      let blocked = false; for (const _ of walls.near(px, pz, 0.45)) { blocked = true; break; }
      if (blocked) continue;
      seen.push(end);
      const y0 = height(px, pz); posts.lift = y0;
      const yaw = Math.atan2(d[0], d[1]), sig = signalAt(end[0], end[1], yaw);
      box(px, 2.7, pz, 0.08, 2.7, 0.08, d[0], d[1]);
      box(px + d[1] * 1.15, 5.2, pz - d[0] * 1.15, 1.15, 0.07, 0.07, d[0], d[1]);
      const hx = px + d[1] * 2.15, hz = pz - d[0] * 2.15;
      box(hx, 4.95, hz, 0.22, 0.62, 0.16, d[0], d[1]);
      const sx = d[1], sz = -d[0], base = lampPos.length / 3;
      [0, 1, 2].forEach((kind, k) => { // 0 red top, 1 amber mid, 2 green bottom
        const ly = y0 + 5.29 - k * 0.34, lx = hx - d[0] * 0.18, lz = hz - d[1] * 0.18, rad = 0.115;
        const v0 = lampPos.length / 3;
        lampPos.push(lx - sx * rad, ly - rad, lz - sz * rad, lx + sx * rad, ly - rad, lz + sz * rad, lx + sx * rad, ly + rad, lz + sz * rad, lx - sx * rad, ly + rad, lz - sz * rad);
        for (let c = 0; c < 4; c++) lampSig.push(sig.late, sig.axis, kind);
        lampIdx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
      });
      if (base >= 0) wall([px, pz], [px, pz]);
    }
    yield;
  }
  put(posts, 'signalPost');
  if (lampIdx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3));
    g.setAttribute('aSig', new THREE.Float32BufferAttribute(lampSig, 3));
    g.setIndex(lampIdx);
    const m = new THREE.Mesh(g, mats.signalLamp);
    addDetail(m);
  }
  yield;
}

// Steel rails beside motorways, open wherever another road joins or crosses.
// Where cones, bins and signs stand; knock.js draws and moves them. Road works: a sign and a row of cones along the edge of the street.
function findLoose(roads, near, walls, course, urban, inBuilding) {
  const loose = [];
  for (const r of roads) if (!r.tunnel) {
    const total = r.pts.reduce((sum, p, i) => sum + (i ? hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0), 0), plan = [];
    for (let t = 15 + rnd() * 60; t + 26 < total; t += 90 + rnd() * 120) { const side = rnd() < 0.5 ? -1 : 1; plan.push([t, 'sign', side * (r.w / 2 + 0.35)], ...[6, 9, 12, 15, 18, 21].map(d => [t + d, 'cone', side * (r.w / 2 - 0.35)])); }
    for (let t = 8 + rnd() * 20; t < total; t += 14 + rnd() * 30) if (rnd() < urban) { const side = rnd() < 0.5 ? -1 : 1; for (let k = 0; k < 1 + floor(rnd() * 3); k++) plan.push([t + k * 0.75, 'bin', side * (r.w / 2 + 1.2)]); }
    plan.sort((a, b) => a[0] - b[0]); let along = 0;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]);
      while (d && plan.length && plan[0][0] <= along + len) {
        const [t, kind, o] = plan.shift(), p = [a[0] + d[0] * (t - along) - d[1] * o, a[1] + d[1] * (t - along) + d[0] * o];
        if (!clearOfOthers(near, r.id, p, 0.6) || walls.near(...p, 0.7).length || inBuilding(...p) || kind !== 'cone' && course(...p, 0.5)) continue;
        loose.push({ kind, x: p[0], z: p[1], yaw: Math.atan2(d[0], d[1]) + (kind === 'bin' ? Math.sign(o) * -PI / 2 : 0) + (rnd() - 0.5) * 0.3 });
      }
      along += len;
    }
  }
  return loose;
}
function* addGuardRails({ roads }, put, near, wall, urban, height) {
  const guard = new Soup(), post = (x, y, z, u, v) => { guard.lift = height(x, z); return guard.vert(x, y, z, u, v); };
  for (const r of roads) {
    if (!(/motorway/.test(r.type) || (/trunk/.test(r.type) && urban < 0.25)) || r.tunnel) continue;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], d = dir(a, b), len = hypot(b[0] - a[0], b[1] - a[1]), n = max(1, Math.round(len / 4));
      if (!d) continue;
      for (const side of [-1, 1]) for (let k = 0; k < n; k++) {
        const at = (t, o) => [a[0] + d[0] * t - d[1] * o * side, a[1] + d[1] * t + d[0] * o * side], from = k * len / n, to = (k + 1) * len / n, o = r.w / 2 + 0.8;
        const p = at(from, o), q = at(to, o);
        if (!clearOfOthers(near, r.id, p, 3, 0.3) || !clearOfOthers(near, r.id, q, 3, 0.3)) continue;
        // The rail bulges towards the road; each length has one post behind it.
        const rows = [[0.05, 0.45], [-0.03, 0.55], [0.03, 0.62], [-0.03, 0.69], [0.05, 0.79]];
        const v = rows.map(([out, y]) => [from, to].map(t => { const [x, z] = at(t, o + out); return post(x, y, z, t, y); }));
        for (let m = 1; m < v.length; m++) guard.quad(v[m - 1][0], v[m][0], v[m][1], v[m - 1][1]);
        guard.quad(...[[from, 0], [from, 0.7], [from + 0.12, 0.7], [from + 0.12, 0]].map(([t, y]) => { const [x, z] = at(t, o + 0.08); return post(x, y, z, t, y); }));
        wall(p, q, { low: true });
      }
    }
    yield;
  }
  put(guard, 'guard');
}

function finishArch(p, y, left, right) {
  const c = document.createElement('canvas'); c.width = 640; c.height = 64;
  const g = c.getContext('2d');
  for (let i = 0; i < 20; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5'; g.fillRect(i * 32, j * 32, 32, 32); }
  const check = new THREE.CanvasTexture(c); check.colorSpace = THREE.SRGBColorSpace;
  const arch = new THREE.Group(), steel = std({ color: 0x33373c, metalness: 0.7, roughness: 0.4 }), postGeo = new THREE.CylinderGeometry(0.16, 0.16, 6.2);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(left - right, 1.2, 0.3), std({ map: check, roughness: 0.6 }));
  banner.userData.own = true; banner.position.set((left + right) / 2, 5.6, 0); arch.add(banner);
  for (const x of [left, right]) { const post = new THREE.Mesh(postGeo, steel); post.userData.own = true; post.position.set(x, 3.1, 0); arch.add(post); }
  arch.traverse(o => { o.castShadow = true; });
  arch.position.set(p.x, y, p.z); arch.rotation.y = p.yaw;
  arch.updateMatrixWorld(true);
  return arch;
}
