// Pedestrians on town pavements, race spectators, and drivers/passengers inside vehicles.
// Supports optional rigged/animated .glb characters (e.g. MPFB2 + Mesh2Motion) with automatic
// fallback to sculpted anatomical lofted geometry + procedural PBR textures + FK InstancedMesh.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const { abs, min, max, hypot, sin, cos, atan2, sqrt, PI, floor } = Math;

const NEAR = 18, FAR = 175, GONE = 215; // metres from the player
const NO_WALK = /^(motorway|trunk|service)/;

// Curated natural global palettes (skin tones, clothing dyes, denim/chinos, hair, umbrellas, flags).
const SKINS = [0xf1d0b5, 0xe7bc98, 0xd9a176, 0xc38a5e, 0xa26b46, 0x7b5034, 0x5c3b27, 0xdfb18c].map(c => new THREE.Color(c));
const SHIRTS = [
  0x2b425c, 0x7a2f32, 0x365544, 0xd7d2c8, 0x5b5046, 0x3a4859,
  0xb5643d, 0x26292e, 0x4f687e, 0x8d795b, 0x653f52, 0xbe8d41,
  0xc9c1b2, 0x4a5d49, 0x735244, 0x2f3b4f, 0x993e3a, 0x385e6b,
].map(c => new THREE.Color(c));
const PANTS = [0x242c3a, 0x1e2126, 0x3b4d63, 0x5d5346, 0x2d3a34, 0x43474d, 0x6d6253, 0x2c3645].map(c => new THREE.Color(c));
const HAIR = [0x1b1613, 0x35251c, 0x563925, 0x825e39, 0x777470, 0x27211e, 0x6b2f21, 0x1e2d42].map(c => new THREE.Color(c));
const SHOES = [0x1e2024, 0x2f251e, 0x3c3f45, 0x4a3122, 0xd4d0c7, 0x26354a].map(c => new THREE.Color(c));
const UMBRELLAS = [0x1a2028, 0x751f22, 0x1c3657, 0x214835, 0x9e741f, 0x393442].map(c => new THREE.Color(c));
const BAGS = [0x23262b, 0x4a3a2d, 0x2f3f36, 0x5c3032, 0x334155].map(c => new THREE.Color(c));
const FLAGS = [0xc81e24, 0x1d4ed8, 0xd99b0a, 0xf2f4f7].map(c => new THREE.Color(c));

// Seat layouts in vehicle local metres (+Z forward, +Y up, +X left).
// role: 'driver' (mirrored when driving on the left), 'front' (opposite driver), 'pass' (fixed), 'pillion' (straddling legs).
export const SEATS = {
  sports: [
    // Positioned forward inside the low canopy so helmeted driver is visible behind the wheel (not buried in headrest).
    { x: 0.36, y: 0.48, z: 0.06, s: 0.88, role: 'driver' },
    { x: -0.36, y: 0.48, z: 0.06, s: 0.88, role: 'front', p: 0.50 },
  ],
  hatchback: [
    { x: 0.33, y: 0.72, z: 0.16, s: 0.94, role: 'driver' },
    { x: -0.33, y: 0.72, z: 0.16, s: 0.94, role: 'front', p: 0.65 },
    { x: -0.30, y: 0.72, z: -0.66, s: 0.92, role: 'pass', p: 0.45 },
    { x: 0.30, y: 0.72, z: -0.66, s: 0.92, role: 'pass', p: 0.25 },
  ],
  sedan: [
    { x: 0.33, y: 0.60, z: 0.10, s: 0.90, role: 'driver' },
    { x: -0.33, y: 0.60, z: 0.10, s: 0.90, role: 'front', p: 0.65 },
    { x: -0.31, y: 0.60, z: -0.76, s: 0.88, role: 'pass', p: 0.45 },
    { x: 0.31, y: 0.60, z: -0.76, s: 0.88, role: 'pass', p: 0.30 },
  ],
  suv: [
    { x: 0.40, y: 0.79, z: 0.28, s: 0.96, role: 'driver' },
    { x: -0.40, y: 0.79, z: 0.28, s: 0.96, role: 'front', p: 0.70 },
    { x: -0.40, y: 0.79, z: -0.70, s: 0.94, role: 'pass', p: 0.50 },
    { x: 0.40, y: 0.79, z: -0.70, s: 0.94, role: 'pass', p: 0.35 },
  ],
  van: [
    { x: 0.34, y: 0.98, z: 0.80, s: 0.94, role: 'driver' },
    { x: -0.34, y: 0.98, z: 0.80, s: 0.94, role: 'front', p: 0.75 },
    { x: -0.32, y: 0.98, z: -0.16, s: 0.93, role: 'pass', p: 0.60 },
    { x: 0.32, y: 0.98, z: -0.16, s: 0.93, role: 'pass', p: 0.50 },
    { x: 0.0, y: 0.98, z: -0.94, s: 0.93, role: 'pass', p: 0.40 },
  ],
  // Rickshaw, scooter and motorcycle already have Rocketbox drivers in rider_*.glb.
  rickshaw: [
    { x: -0.27, y: 0.76, z: -0.68, s: 0.93, role: 'pass', p: 0.85 },
    { x: 0.27, y: 0.76, z: -0.68, s: 0.93, role: 'pass', p: 0.58 },
  ],
  scooter: [
    { x: 0, y: 0.76, z: -0.49, s: 0.92, role: 'pillion', p: 0.55 },
  ],
  motorcycle: [
    { x: 0, y: 0.78, z: -0.50, s: 0.92, role: 'pillion', p: 0.50 },
  ],
  minitruck: [
    { x: 0.36, y: 1.12, z: 0.92, s: 0.96, role: 'driver' },
    { x: -0.36, y: 1.12, z: 0.92, s: 0.96, role: 'front', p: 0.55 },
  ],
  truck: [
    { x: 0.58, y: 1.94, z: 3.15, s: 0.98, role: 'driver' },
    { x: -0.58, y: 1.94, z: 3.15, s: 0.98, role: 'front', p: 0.50 },
  ],
  bus: [
    { x: 0.62, y: 1.56, z: 4.95, s: 1.04, role: 'driver' },
    { x: 0.78, y: 1.58, z: 3.10, s: 1.0, role: 'pass', p: 0.90 },
    { x: -0.78, y: 1.58, z: 3.10, s: 1.0, role: 'pass', p: 0.75 },
    { x: 0.78, y: 1.58, z: 1.40, s: 1.0, role: 'pass', p: 0.80 },
    { x: -0.78, y: 1.58, z: 1.40, s: 1.0, role: 'pass', p: 0.65 },
    { x: 0.78, y: 1.58, z: -0.30, s: 1.0, role: 'pass', p: 0.70 },
    { x: -0.78, y: 1.58, z: -0.30, s: 1.0, role: 'pass', p: 0.85 },
    { x: 0.78, y: 1.58, z: -2.00, s: 1.0, role: 'pass', p: 0.60 },
    { x: -0.78, y: 1.58, z: -2.00, s: 1.0, role: 'pass', p: 0.50 },
    { x: 0.78, y: 1.58, z: -3.70, s: 1.0, role: 'pass', p: 0.65 },
    { x: -0.78, y: 1.58, z: -3.70, s: 1.0, role: 'pass', p: 0.45 },
  ],
};

// Deterministic per-seat occupancy hash so a vehicle keeps the same passengers every frame.
export const seatSeed = (seed, i) => {
  let h = (Math.floor(seed * 100000) ^ (i * 2654435761)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/* ---------- organic anatomical loft & geometry builders ---------- */
function xform(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
}

// Smooth anatomical profile builder with vertex AO, seamless back seam (-Z -> u=0/1, +Z front -> u=0.5),
// optional chest/back/chin/superellipse sculpting and clean vertex normals.
function buildProfile(rings, segs = 14, { capBottom = false, capTop = false, sculpt = null, physicalV = false } = {}) {
  // Always extrude rings bottom-to-top (+Y) so verified CCW triangle winding produces OUTWARD normals on limbs too!
  const list = rings.length > 1 && rings[rings.length - 1].y < rings[0].y ? [...rings].reverse() : rings;
  const nR = list.length, stride = segs + 1;
  const yMin = list[0].y, ySpan = max(1e-5, list[nR - 1].y - yMin);
  const pos = [], uv = [], col = [], idx = [];
  for (let i = 0; i < nR; i++) {
    const r = list[i];
    const v = r.v !== undefined ? r.v : physicalV ? (r.y - yMin) / ySpan : i / max(1, nR - 1);
    const rx = r.rx, rz = r.rz, y0 = r.y, ox = r.ox ?? 0, oz = r.oz ?? 0;
    const sq = r.sq ?? 0, ao = r.ao ?? 1;
    const tr = Array.isArray(r.rgb) ? r.rgb[0] : 1, tg = Array.isArray(r.rgb) ? r.rgb[1] : 1, tb = Array.isArray(r.rgb) ? r.rgb[2] : 1;
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const ang = u * PI * 2 - PI; // -Z at u=0/1, -X at 0.25, +Z front at 0.5, +X at 0.75
      let sx = sin(ang), cz = cos(ang);
      if (sq) {
        const sgnX = sx < 0 ? -1 : 1, sgnZ = cz < 0 ? -1 : 1;
        const p = 1 - sq * 0.45;
        sx = sgnX * Math.pow(abs(sx), p);
        cz = sgnZ * Math.pow(abs(cz), p);
      }
      let x = sx * rx + ox, y = y0, z = cz * rz + oz, shade = ao;
      if (r.chest && cz > 0) z += r.chest * cz * cz * (1 - 0.35 * sx * sx);
      if (r.back && cz < 0) z -= r.back * cz * cz * (0.4 + 0.6 * abs(sx));
      if (r.spine && cz < -0.6) { const k = (-cz - 0.6) / 0.4; z += r.spine * k * k; shade *= 1 - 0.14 * k; }
      if (r.pinch && abs(sx) > 0.7) { y += r.pinch * (abs(sx) - 0.7); }
      if (r.fold) { z += sin(ang * 5 + y0 * 14) * r.fold; shade *= 1 - abs(sin(ang * 5 + y0 * 14)) * 0.08; }
      if (sculpt) {
        const d = sculpt(x, y, z, ang, v, shade);
        if (d) { x = d[0]; y = d[1]; z = d[2]; if (d[3] !== undefined) shade = d[3]; }
      }
      pos.push(x, y, z);
      uv.push(u, v);
      col.push(shade * tr, shade * tg, shade * tb);
    }
  }
  for (let i = 0; i < nR - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * stride + j, b = a + 1, c = (i + 1) * stride + j, d = c + 1;
      idx.push(a, b, c, b, d, c); // verified CCW outward normals for +Y ring order
    }
  }
  const addCap = (ringIdx, up) => {
    const r = list[ringIdx], base = pos.length / 3;
    const ao = (r.ao ?? 1) * (up ? 0.99 : 0.94);
    const tr = Array.isArray(r.rgb) ? r.rgb[0] : 1, tg = Array.isArray(r.rgb) ? r.rgb[1] : 1, tb = Array.isArray(r.rgb) ? r.rgb[2] : 1;
    pos.push(r.ox ?? 0, r.y, r.oz ?? 0);
    uv.push(0.5, up ? 1 : 0);
    col.push(ao * tr, ao * tg, ao * tb);
    for (let j = 0; j < segs; j++) {
      const a = ringIdx * stride + j, b = a + 1;
      if (up) idx.push(a, b, base); else idx.push(b, a, base);
    }
  };
  if (capBottom) addCap(0, false);
  if (capTop) addCap(nR - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Weld -Z seam normals (j=0 and j=segs) so cylinder backs shade seamlessly.
  const nArr = g.attributes.normal.array;
  for (let i = 0; i < nR; i++) {
    const a = (i * stride) * 3, b = (i * stride + segs) * 3;
    const nx = nArr[a] + nArr[b], ny = nArr[a + 1] + nArr[b + 1], nz = nArr[a + 2] + nArr[b + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nArr[a] = nArr[b] = nx / len; nArr[a + 1] = nArr[b + 1] = ny / len; nArr[a + 2] = nArr[b + 2] = nz / len;
  }
  return g;
}
const WHITE_COL = new THREE.Color(0xffffff);

// Merge geometries preserving vertex colors (or solid RGB override per part) & UVs.
function mergeParts(list) {
  let verts = 0;
  const prepared = list.map(([geo, tint = 1, mat = null]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (mat) g.applyMatrix4(mat);
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    verts += count;
    return [g, tint];
  });
  const pos = new Float32Array(verts * 3), norm = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2), col = new Float32Array(verts * 3);
  let at = 0;
  for (const [g, tint] of prepared) {
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    const u = g.attributes.uv?.array, c = g.attributes.color?.array;
    const count = p.length / 3;
    pos.set(p, at * 3); norm.set(n, at * 3);
    if (u) uv.set(u, at * 2);
    const isArr = Array.isArray(tint);
    const tr = isArr ? tint[0] : tint, tg = isArr ? tint[1] : tint, tb = isArr ? tint[2] : tint;
    for (let i = 0; i < count; i++) {
      const k = (at + i) * 3, j = i * 3;
      const cr = c ? c[j] : 1, cg = c ? c[j + 1] : 1, cb = c ? c[j + 2] : 1;
      col[k] = cr * tr; col[k + 1] = cg * tg; col[k + 2] = cb * tb;
    }
    at += count; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

/* ---------- procedural PBR canvas textures (lazy, browser-only) ---------- */
let sharedMats = null;
function makeFaceCanvas() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  // Base warm neutral white (multiplied by instanceColor = real diverse skin tones!)
  g.fillStyle = '#f8f3ef'; g.fillRect(0, 0, 256, 256);

  // Subtle vertical anatomical lighting gradient aligned to physicalV head (0.0 = neck base -0.025, 1.0 = crown 0.275)
  const bg = g.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0.00, '#eae0d8'); // crown under hair
  bg.addColorStop(0.20, '#fcf7f3'); // forehead
  bg.addColorStop(0.42, '#fffaf6'); // eyes / cheekbones
  bg.addColorStop(0.60, '#f7ece5'); // lower cheek
  bg.addColorStop(0.73, '#dfd0c7'); // jaw underside shadow
  bg.addColorStop(0.81, '#cab7ab'); // chin-neck crease AO
  bg.addColorStop(0.92, '#e4d7cd'); // neck
  bg.addColorStop(1.00, '#d0c2b8'); // collar edge
  g.fillStyle = bg; g.fillRect(0, 0, 256, 256);

  // Soft cheek blush & temple contour (centered at u = 0.5 -> x = 128)
  for (const sx of [-1, 1]) {
    const cx = 128 + sx * 22;
    const blush = g.createRadialGradient(cx, 126, 1, cx, 126, 17);
    blush.addColorStop(0, 'rgba(195, 118, 108, 0.20)');
    blush.addColorStop(1, 'rgba(195, 118, 108, 0)');
    g.fillStyle = blush; g.fillRect(cx - 19, 108, 38, 36);
    // Soft cheek hollow / jaw contour
    const jaw = g.createRadialGradient(128 + sx * 36, 134, 2, 128 + sx * 36, 134, 22);
    jaw.addColorStop(0, 'rgba(110, 82, 68, 0.12)');
    jaw.addColorStop(1, 'rgba(110, 82, 68, 0)');
    g.fillStyle = jaw; g.fillRect(128 + sx * 36 - 24, 110, 48, 48);
  }
  // Back-of-neck softening near seam u=0 / u=1
  for (const ex of [0, 256]) {
    const bk = g.createLinearGradient(ex, 0, ex === 0 ? 48 : 208, 0);
    bk.addColorStop(0, 'rgba(85, 65, 55, 0.18)');
    bk.addColorStop(1, 'rgba(85, 65, 55, 0)');
    g.fillStyle = bk; g.fillRect(ex === 0 ? 0 : 208, 0, 48, 256);
  }

  // Nose bridge highlight & subtle nostril shadows
  const nH = g.createLinearGradient(124, 92, 132, 92);
  nH.addColorStop(0, 'rgba(130, 95, 78, 0.12)');
  nH.addColorStop(0.5, 'rgba(255, 252, 248, 0.28)');
  nH.addColorStop(1, 'rgba(130, 95, 78, 0.12)');
  g.fillStyle = nH; g.fillRect(124, 92, 8, 30);
  g.fillStyle = 'rgba(80, 50, 38, 0.34)';
  g.beginPath(); g.ellipse(124.2, 122.5, 2.3, 1.3, 0.2, 0, PI * 2); g.fill();
  g.beginPath(); g.ellipse(131.8, 122.5, 2.3, 1.3, -0.2, 0, PI * 2); g.fill();
  g.fillStyle = 'rgba(105, 68, 52, 0.18)';
  g.beginPath(); g.ellipse(128, 125.0, 6.2, 2.4, 0, 0, PI * 2); g.fill();

  // Natural eyes (orbital AO, wider natural spacing ±14.8, crisp sclera/iris/catchlight) & tapered brows
  for (const sx of [-1, 1]) {
    const ex = 128 + sx * 14.8, ey = 99.0;
    const orb = g.createRadialGradient(ex, ey, 2, ex, ey, 11.5);
    orb.addColorStop(0, 'rgba(92, 64, 52, 0.22)');
    orb.addColorStop(1, 'rgba(92, 64, 52, 0)');
    g.fillStyle = orb; g.fillRect(ex - 12, ey - 10, 24, 20);
    // Natural tapered eyebrow
    g.strokeStyle = 'rgba(42, 30, 22, 0.68)';
    g.lineCap = 'round';
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(ex - sx * 7.2, ey - 8.4);
    g.quadraticCurveTo(ex + sx * 0.4, ey - 11.2, ex + sx * 8.4, ey - 7.4);
    g.stroke();
    // Sclera (warm off-white)
    g.fillStyle = '#ddd7d1';
    g.beginPath(); g.ellipse(ex, ey, 5.8, 2.9, sx * -0.04, 0, PI * 2); g.fill();
    // Iris + pupil
    g.fillStyle = '#2d2018';
    g.beginPath(); g.arc(ex, ey + 0.1, 2.65, 0, PI * 2); g.fill();
    g.fillStyle = '#110d0b';
    g.beginPath(); g.arc(ex, ey + 0.1, 1.35, 0, PI * 2); g.fill();
    // Subtle catchlight
    g.fillStyle = 'rgba(255,255,255,0.68)';
    g.beginPath(); g.arc(ex - 0.85, ey - 0.85, 0.72, 0, PI * 2); g.fill();
    // Upper lash crease
    g.strokeStyle = 'rgba(24, 16, 12, 0.80)';
    g.lineWidth = 1.7;
    g.beginPath();
    g.moveTo(ex - sx * 6.0, ey + 0.3);
    g.quadraticCurveTo(ex, ey - 3.8, ex + sx * 6.2, ey + 0.2);
    g.stroke();
    // Soft lower lid
    g.strokeStyle = 'rgba(85, 58, 46, 0.28)';
    g.lineWidth = 0.85;
    g.beginPath();
    g.moveTo(ex - sx * 4.8, ey + 2.0);
    g.quadraticCurveTo(ex, ey + 3.6, ex + sx * 4.9, ey + 1.8);
    g.stroke();
  }

  // Philtrum & subtle natural lips
  g.fillStyle = 'rgba(105, 70, 56, 0.14)';
  g.fillRect(126.4, 128, 3.2, 6);
  g.fillStyle = 'rgba(148, 86, 78, 0.38)';
  g.beginPath(); g.moveTo(118.2, 139.0); g.quadraticCurveTo(125, 135.5, 128, 137.0); g.quadraticCurveTo(131, 135.5, 137.8, 139.0); g.quadraticCurveTo(128, 140.4, 118.2, 139.0); g.fill();
  g.fillStyle = 'rgba(166, 98, 90, 0.34)';
  g.beginPath(); g.moveTo(119.2, 139.5); g.quadraticCurveTo(128, 145.0, 136.8, 139.5); g.quadraticCurveTo(128, 140.2, 119.2, 139.5); g.fill();
  g.strokeStyle = 'rgba(72, 38, 32, 0.48)';
  g.lineWidth = 1.0;
  g.beginPath(); g.moveTo(118.0, 139.2); g.quadraticCurveTo(128, 140.8, 138.0, 139.2); g.stroke();
  // Chin dimple shadow
  g.fillStyle = 'rgba(95, 65, 54, 0.16)';
  g.beginPath(); g.ellipse(128, 148, 6, 1.8, 0, 0, PI * 2); g.fill();

  // Inner ear crease shading at sides (u=0.25 -> x=64, u=0.75 -> x=192)
  for (const ex of [64, 192]) {
    const ear = g.createRadialGradient(ex, 108, 1, ex, 108, 10);
    ear.addColorStop(0, 'rgba(95, 64, 52, 0.32)');
    ear.addColorStop(1, 'rgba(95, 64, 52, 0)');
    g.fillStyle = ear; g.fillRect(ex - 11, 96, 22, 24);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeClothMaps() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#efefef'; g.fillRect(0, 0, 128, 128);
  // Subtle matte cotton/linen micro-grain (no harsh diagonal zebra stripes)
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      const warp = ((x & 2) === 0 ? 2 : -2) + ((y & 2) === 0 ? -1 : 1);
      const grain = ((x * 73 + y * 139) % 7) - 3;
      const v = 242 + warp + grain;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, 2, 2);
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(6, 6);
  return map;
}

function makeHairTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x++) {
    const k = 192 + Math.floor(sin(x * 1.1) * 18 + sin(x * 2.9 + 1.2) * 12 + ((x * 53) % 17));
    g.fillStyle = `rgb(${k},${k},${k})`;
    g.fillRect(x, 0, 1, 128);
  }
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.24)');
  grad.addColorStop(0.65, 'rgba(128,128,128,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function makeShadowTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0.0, 'rgba(6,8,12,0.44)');
  grad.addColorStop(0.45, 'rgba(6,8,12,0.22)');
  grad.addColorStop(0.80, 'rgba(6,8,12,0.06)');
  grad.addColorStop(1.0, 'rgba(6,8,12,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function makeFlagTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 48;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 64, 48);
  g.fillStyle = 'rgba(255,255,255,0.65)'; g.fillRect(0, 16, 64, 16);
  // Subtle motorsport check band along hoist edge
  for (let y = 0; y < 48; y += 8) for (let x = 0; x < 16; x += 8) {
    if (((x + y) & 8) === 0) { g.fillStyle = 'rgba(18,22,28,0.55)'; g.fillRect(x, y, 8, 8); }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getMats() {
  if (sharedMats) return sharedMats;
  const clothMap = makeClothMaps(), faceMap = makeFaceCanvas(), hairMap = makeHairTex();
  const shadowMap = makeShadowTex(), flagMap = makeFlagTex();
  sharedMats = {
    cloth: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, map: clothMap, bumpMap: clothMap, bumpScale: 0.003, roughness: 0.88, metalness: 0.01, sheen: 0.20, sheenRoughness: 0.88, sheenColor: new THREE.Color(0xf0f0f0) }),
    skin: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.60, metalness: 0.0, sheen: 0.14, sheenRoughness: 0.72, sheenColor: new THREE.Color(0xffd2b8) }),
    face: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, map: faceMap, roughness: 0.56, metalness: 0.0, sheen: 0.16, sheenRoughness: 0.75, sheenColor: new THREE.Color(0xffd2b8) }),
    hair: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, map: hairMap, bumpMap: hairMap, bumpScale: 0.006, roughness: 0.54, metalness: 0.05, sheen: 0.42, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xffffff) }),
    shoe: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.04, clearcoat: 0.22, clearcoatRoughness: 0.45 }),
    umbrella: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.05, clearcoat: 0.65, clearcoatRoughness: 0.18, side: THREE.DoubleSide }),
    helmet: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, metalness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.04 }),
    visor: () => new THREE.MeshPhysicalMaterial({ color: 0x0b121b, roughness: 0.06, metalness: 0.68, clearcoat: 1.0, clearcoatRoughness: 0.02 }),
    shadow: () => new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    metal: () => new THREE.MeshStandardMaterial({ color: 0xd0d5dc, metalness: 0.85, roughness: 0.22 }),
    phone: () => new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.25, metalness: 0.45, emissive: 0x1e3a5f, emissiveIntensity: 0.45 }),
    glasses: () => new THREE.MeshPhysicalMaterial({ color: 0x101418, roughness: 0.08, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.04 }),
    flag: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, map: flagMap, roughness: 0.72, metalness: 0.0, side: THREE.DoubleSide }),
    solid: color => new THREE.MeshPhysicalMaterial({ color, roughness: 0.68, metalness: 0.04, sheen: 0.22, sheenRoughness: 0.75 }),
  };
  return sharedMats;
}

/* ---------- sculpted human part geometries ---------- */
let sharedGeos = null;
function makeTorsoGeo(female) {
  // Pivot at hip joint (y = 0 -> world ~0.92 m standing). Shirt/jacket ends cleanly at the belt (y = 0.036)!
  const sh = female ? 0.184 : 0.210, wst = female ? 0.128 : 0.150, hip = female ? 0.158 : 0.154;
  const chestD = female ? 0.118 : 0.122, wstD = female ? 0.096 : 0.106, hipD = female ? 0.110 : 0.108;
  return buildProfile([
    { y: 0.026, rx: hip * 1.035, rz: hipD * 1.035, sq: 0.36, ao: 0.78 }, // clean flared hem over jeans
    { y: 0.040, rx: hip * 1.038, rz: hipD * 1.038, sq: 0.38, ao: 0.44 }, // crisp belt band
    { y: 0.064, rx: hip * 1.030, rz: hipD * 1.030, sq: 0.38, ao: 0.44 },
    { y: 0.078, rx: wst * 1.03, rz: wstD * 1.03, sq: 0.38, ao: 0.92 }, // shirt blouse above belt
    { y: 0.18, rx: wst, rz: wstD, sq: 0.36, ao: 0.97, fold: 0.004, spine: 0.012 }, // waist
    { y: 0.31, rx: (wst + sh) * 0.50, rz: chestD * 0.98, sq: 0.42, ao: 1.0, chest: female ? 0.030 : 0.018, spine: 0.015 }, // chest
    { y: 0.405, rx: sh * 0.99, rz: chestD, sq: 0.44, ao: 1.02, chest: female ? 0.022 : 0.014, back: 0.010, spine: 0.012 }, // upper chest
    { y: 0.458, rx: sh * 0.95, rz: chestD * 0.86, sq: 0.38, ao: 1.01, pinch: -0.010 }, // smooth broad shoulder cap
    { y: 0.492, rx: 0.130, rz: 0.090, sq: 0.22, ao: 0.97 }, // trapezius
    { y: 0.514, rx: 0.074, rz: 0.071, ao: 0.90 }, // collar base
    { y: 0.528, rx: 0.068, rz: 0.067, ao: 0.86 }, // collar rim
  ], 16, { capBottom: true, capTop: true });
}

function makePelvisGeo(female) {
  // Dedicated trouser/jeans pelvis rendered in pantsCol: bridges thighs seamlessly up into the belt with zero hem clipping!
  const hip = female ? 0.162 : 0.154, hipD = female ? 0.112 : 0.107;
  return buildProfile([
    { y: -0.095, rx: hip * 0.78, rz: hipD * 0.80, ao: 0.84 }, // crotch base
    { y: -0.045, rx: hip * 0.96, rz: hipD * 0.96, sq: 0.35, ao: 0.94 }, // lower seat/hips
    { y: 0.012, rx: hip * 0.96, rz: hipD * 0.95, sq: 0.36, ao: 0.96 }, // upper trousers cleanly below hem
    { y: 0.044, rx: hip * 0.89, rz: hipD * 0.88, sq: 0.36, ao: 0.78 }, // tucked neatly inside belt
  ], 14, { capBottom: true, capTop: true });
}

function makeHeadGeo() {
  // Natural shorter neck + physicalV UV mapping so canvas eyes/nose/mouth stay locked to sculpted anatomy!
  const head = buildProfile([
    { y: -0.025, rx: 0.062, rz: 0.062, ao: 0.84 }, // neck inside collar
    { y: 0.020, rx: 0.058, rz: 0.059, oz: 0.003, ao: 0.92 }, // short natural neck
    { y: 0.052, rx: 0.060, rz: 0.064, oz: 0.008, ao: 0.88 }, // chin-neck transition
    { y: 0.074, rx: 0.054, rz: 0.074, oz: 0.025, sq: 0.15, ao: 0.96 }, // chin tip
    { y: 0.106, rx: 0.076, rz: 0.090, oz: 0.018, sq: 0.18, ao: 0.99 }, // jawline / lower cheeks
    { y: 0.140, rx: 0.088, rz: 0.100, oz: 0.012, sq: 0.14, ao: 1.0 }, // cheekbones
    { y: 0.172, rx: 0.092, rz: 0.103, oz: 0.008, sq: 0.12, ao: 1.0 }, // eyes / temples
    { y: 0.210, rx: 0.091, rz: 0.104, oz: -0.003, ao: 1.0 }, // forehead
    { y: 0.244, rx: 0.076, rz: 0.089, oz: -0.008, ao: 0.98 }, // upper cranium
    { y: 0.268, rx: 0.042, rz: 0.049, oz: -0.008, ao: 0.96 },
    { y: 0.278, rx: 0.006, rz: 0.006, oz: -0.008, ao: 0.96 }, // crown
  ], 18, {
    capBottom: true, capTop: true, physicalV: true,
    sculpt(x, y, z, ang, v, shade) {
      const faceFront = max(0, cos(ang));
      // Subtle sculpted nose bridge & tip (+Z)
      if (faceFront > 0.72 && y >= 0.098 && y <= 0.180) {
        const k = Math.pow((faceFront - 0.72) / 0.28, 1.8);
        const ny = (y - 0.098) / 0.082;
        const profile = sin(ny * PI) * (ny < 0.35 ? 1.2 : 0.85);
        z += 0.020 * k * profile;
        if (ny < 0.2) shade *= 0.90;
      }
      if (faceFront > 0.5 && y > 0.162 && y < 0.188) {
        z += 0.005 * faceFront * sin(((y - 0.162) / 0.026) * PI);
      }
      if (abs(ang) > 0.14 && abs(ang) < 0.44 && y > 0.142 && y < 0.168) {
        z -= 0.005 * sin(((y - 0.142) / 0.026) * PI);
      }
      if (cos(ang) < -0.2 && y > 0.09 && y < 0.17) z -= 0.012 * (-cos(ang) - 0.2);
      return [x, y, z, shade];
    },
  });
  const earGeo = new THREE.SphereGeometry(0.022, 8, 6);
  const earL = xform(0.087, 0.148, -0.006, 0.1, -0.18, 0.1, 0.46, 1.12, 0.78);
  const earR = xform(-0.087, 0.148, -0.006, 0.1, 0.18, -0.1, 0.46, 1.12, 0.78);
  return mergeParts([[head, 1.0], [earGeo, 0.92, earL], [earGeo, 0.92, earR]]);
}

function makeHairGeos() {
  // 0: Short cropped / side-swept natural hair (matches lowered crown 0.278)
  const shortHair = buildProfile([
    { y: 0.094, rx: 0.082, rz: 0.095, oz: -0.022, ao: 0.76 },
    { y: 0.142, rx: 0.094, rz: 0.105, oz: -0.013, ao: 0.90 },
    { y: 0.188, rx: 0.098, rz: 0.110, oz: -0.006, ao: 1.00 },
    { y: 0.228, rx: 0.095, rz: 0.108, oz: -0.006, ao: 1.04 },
    { y: 0.262, rx: 0.072, rz: 0.084, oz: -0.006, ao: 1.06 },
    { y: 0.284, rx: 0.024, rz: 0.032, oz: -0.004, ao: 1.06 },
  ], 16, {
    capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      const f = max(0, cos(ang));
      if (f > 0.30 && y < 0.212) y = max(y, 0.182 + f * 0.022 + sin(ang * 2.2) * 0.007);
      if (f > 0.65 && y < 0.222) z -= 0.006 * f;
      if (y > 0.242) y += 0.006 * sin(ang * 3 + 0.6);
      return [x, y, z, shade];
    },
  });

  // 1: Shoulder-length wavy bob / layered hair
  const longHair = buildProfile([
    { y: 0.018, rx: 0.112, rz: 0.116, oz: -0.022, ao: 0.76, fold: 0.006 },
    { y: 0.076, rx: 0.105, rz: 0.113, oz: -0.016, ao: 0.88, fold: 0.005 },
    { y: 0.138, rx: 0.103, rz: 0.113, oz: -0.011, ao: 0.96, fold: 0.004 },
    { y: 0.194, rx: 0.100, rz: 0.112, oz: -0.005, ao: 1.02 },
    { y: 0.238, rx: 0.094, rz: 0.107, oz: -0.005, ao: 1.05 },
    { y: 0.270, rx: 0.066, rz: 0.078, oz: -0.006, ao: 1.06 },
    { y: 0.286, rx: 0.015, rz: 0.018, oz: -0.006, ao: 1.06 },
  ], 16, {
    capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      const f = max(0, cos(ang));
      if (f > 0.42 && y < 0.222) {
        const push = (f - 0.42) / 0.58;
        z -= 0.056 * push * (1 - max(0, (y - 0.184) / 0.045));
        if (y < 0.180) x += (x >= 0 ? 1 : -1) * 0.046 * push;
        y = max(y, y < 0.172 ? y : 0.188 + push * 0.020);
      }
      return [x, y, z, shade];
    },
  });

  // 2: Swept-back hair with tied bun at occiput
  const bunBase = buildProfile([
    { y: 0.100, rx: 0.087, rz: 0.097, oz: -0.018, ao: 0.80 },
    { y: 0.155, rx: 0.095, rz: 0.107, oz: -0.010, ao: 0.94 },
    { y: 0.205, rx: 0.097, rz: 0.110, oz: -0.005, ao: 1.00 },
    { y: 0.248, rx: 0.087, rz: 0.099, oz: -0.005, ao: 1.05 },
    { y: 0.280, rx: 0.032, rz: 0.036, oz: -0.005, ao: 1.06 },
  ], 14, {
    capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      const f = max(0, cos(ang));
      if (f > 0.35 && y < 0.212) y = max(y, 0.186 + f * 0.022);
      return [x, y, z, shade];
    },
  });
  const bunKnot = new THREE.SphereGeometry(0.050, 10, 8);
  const bunHair = mergeParts([[bunBase, 1.0], [bunKnot, 0.92, xform(0, 0.165, -0.122, -0.25, 0, 0, 0.95, 0.92, 1.08)]]);

  // 3: Sculpted baseball cap seated above the eyebrows so eyes are 100% visible
  const capCrown = buildProfile([
    { y: 0.194, rx: 0.096, rz: 0.107, oz: -0.004, ao: 0.88 },
    { y: 0.228, rx: 0.098, rz: 0.109, oz: -0.006, ao: 1.00 },
    { y: 0.262, rx: 0.086, rz: 0.097, oz: -0.007, ao: 1.04 },
    { y: 0.286, rx: 0.054, rz: 0.062, oz: -0.007, ao: 1.05 },
    { y: 0.296, rx: 0.012, rz: 0.012, oz: -0.007, ao: 1.06 },
  ], 16, { capTop: true });
  const brim = new THREE.CylinderGeometry(0.088, 0.092, 0.010, 14, 1, false, -PI * 0.40, PI * 0.80);
  const brimBend = brim.clone();
  {
    const pa = brimBend.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const bx = pa.getX(i), bz = pa.getZ(i), by = pa.getY(i);
      pa.setY(i, by - bx * bx * 1.15 - max(0, bz) * 0.08);
    }
    brimBend.computeVertexNormals();
  }
  const hatCap = mergeParts([
    [capCrown, 1.0],
    [brimBend, 0.84, xform(0, 0.208, 0.078, 0.06, 0, 0, 0.94, 1.0, 1.04)],
    [new THREE.SphereGeometry(0.010, 6, 5), 0.85, xform(0, 0.298, -0.007)],
  ]);
  brim.dispose(); brimBend.dispose();
  return { shortHair, longHair, bunHair, hatCap };
}

function makeLimbGeos() {
  // Smooth seamless joint caps (AO 0.96-1.00) with tapered deltoid cap that blends seamlessly into torso shoulder!
  const upperArm = buildProfile([
    { y: 0.042, rx: 0.018, rz: 0.018, ao: 0.98 },
    { y: 0.022, rx: 0.044, rz: 0.046, ao: 0.99 },
    { y: -0.004, rx: 0.052, rz: 0.054, ao: 1.00 }, // smooth deltoid slope (no football pad bump)
    { y: -0.075, rx: 0.050, rz: 0.052, ao: 1.00 },
    { y: -0.165, rx: 0.046, rz: 0.048, ao: 0.99 }, // bicep
    { y: -0.255, rx: 0.042, rz: 0.043, ao: 0.98 },
    { y: -0.292, rx: 0.038, rz: 0.039, ao: 0.96 },
    { y: -0.305, rx: 0.018, rz: 0.018, ao: 0.95 },
  ], 10, { capTop: true, capBottom: true });

  const forearm = buildProfile([
    { y: 0.030, rx: 0.022, rz: 0.022, ao: 0.97 }, // rounded elbow head
    { y: 0.010, rx: 0.041, rz: 0.042, ao: 0.98 },
    { y: -0.060, rx: 0.044, rz: 0.044, ao: 1.00 }, // forearm fullness
    { y: -0.155, rx: 0.036, rz: 0.035, ao: 0.99 },
    { y: -0.245, rx: 0.029, rz: 0.025, ao: 0.97 }, // wrist
    { y: -0.268, rx: 0.023, rz: 0.020, ao: 0.96 },
  ], 10, { capTop: true, capBottom: true });

  const palm = buildProfile([
    { y: 0.012, rx: 0.024, rz: 0.020, ao: 0.96 },
    { y: -0.032, rx: 0.033, rz: 0.017, sq: 0.35, ao: 1.00 },
    { y: -0.075, rx: 0.031, rz: 0.014, sq: 0.4, ao: 0.97 },
    { y: -0.104, rx: 0.018, rz: 0.009, ao: 0.94 },
  ], 10, { capTop: true, capBottom: true });
  const thumb = new THREE.CapsuleGeometry(0.010, 0.024, 4, 6);
  const hand = mergeParts([[palm, 1.0], [thumb, 0.98, xform(0.025, -0.040, 0.010, -0.45, 0, -0.52)]]);
  const handR = mergeParts([[palm, 1.0], [thumb, 0.98, xform(-0.025, -0.040, 0.010, -0.45, 0, 0.52)]]);
  thumb.dispose();

  const thigh = buildProfile([
    { y: 0.068, rx: 0.044, rz: 0.046, ao: 0.96 }, // rounded hip head inside pelvis
    { y: 0.030, rx: 0.076, rz: 0.080, ao: 0.97 },
    { y: -0.05, rx: 0.084, rz: 0.088, ao: 0.99 },
    { y: -0.19, rx: 0.076, rz: 0.080, ao: 1.00 },
    { y: -0.34, rx: 0.062, rz: 0.065, ao: 0.99 },
    { y: -0.405, rx: 0.055, rz: 0.058, oz: 0.005, ao: 0.98 }, // knee cap
    { y: -0.425, rx: 0.026, rz: 0.028, oz: 0.004, ao: 0.96 },
  ], 10, { capTop: true, capBottom: true });

  const shin = buildProfile([
    { y: 0.038, rx: 0.032, rz: 0.034, oz: 0.003, ao: 0.97 }, // rounded knee overlap
    { y: 0.012, rx: 0.055, rz: 0.058, oz: 0.004, ao: 0.99 },
    { y: -0.08, rx: 0.059, rz: 0.064, oz: -0.006, ao: 1.00 }, // calf
    { y: -0.16, rx: 0.060, rz: 0.065, oz: -0.009, ao: 1.00 },
    { y: -0.29, rx: 0.046, rz: 0.049, oz: -0.003, ao: 0.98 },
    { y: -0.39, rx: 0.039, rz: 0.043, ao: 0.95 }, // ankle
    { y: -0.428, rx: 0.036, rz: 0.040, ao: 0.92 },
  ], 10, { capTop: true, capBottom: true });

  const shoeUpper = buildProfile([
    { y: -0.088, rx: 0.052, rz: 0.130, oz: 0.052, sq: 0.55, ao: 0.94 },
    { y: -0.068, rx: 0.050, rz: 0.126, oz: 0.050, sq: 0.52, ao: 1.00 },
    { y: -0.040, rx: 0.044, rz: 0.102, oz: 0.034, sq: 0.32, ao: 1.00 },
    { y: -0.008, rx: 0.040, rz: 0.052, oz: -0.006, ao: 0.96 },
  ], 12, {
    capBottom: true, capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      if (z > 0.12 && y > -0.065) y -= (z - 0.12) * 0.42;
      if (z < -0.045) z -= 0.008;
      return [x, y, z, shade];
    },
  });
  const soleRim = buildProfile([
    { y: -0.090, rx: 0.055, rz: 0.134, oz: 0.052, sq: 0.56, ao: 0.78 },
    { y: -0.072, rx: 0.054, rz: 0.132, oz: 0.051, sq: 0.56, ao: 0.96 },
  ], 12, { capBottom: true });
  const shoe = mergeParts([[shoeUpper, 1.0], [soleRim, [0.92, 0.92, 0.92]]]);
  return { upperArm, forearm, hand, handR, thigh, shin, shoe };
}

function makePropGeos() {
  // 8-rib scalloped umbrella dome: handle base sits at (0, 0, 0) so anchoring to hand world pos puts canopy right overhead!
  const canopy = buildProfile([
    { y: 0.62, rx: 0.58, rz: 0.58, ao: 0.80 },
    { y: 0.70, rx: 0.52, rz: 0.52, ao: 0.94 },
    { y: 0.79, rx: 0.38, rz: 0.38, ao: 1.00 },
    { y: 0.85, rx: 0.18, rz: 0.18, ao: 1.04 },
    { y: 0.88, rx: 0.014, rz: 0.014, ao: 1.06 },
  ], 16, {
    capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      const scallop = abs(cos(ang * 4));
      if (v < 0.75) {
        y -= (1 - scallop) * 0.036 * (1 - v);
        shade *= 0.90 + 0.12 * scallop;
      }
      return [x, y, z, shade];
    },
  });
  const shaft = new THREE.CylinderGeometry(0.011, 0.011, 0.90, 7);
  const ferrule = new THREE.CylinderGeometry(0.008, 0.013, 0.10, 7);
  const jHook = new THREE.TorusGeometry(0.038, 0.013, 6, 10, PI);
  const ribs = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    const rg = new THREE.CylinderGeometry(0.004, 0.004, 0.42, 4);
    // Tucked completely beneath the dome interior connecting shaft hub (y=0.60) to rib midpoints
    ribs.push([rg, 0.22, xform(sin(a) * 0.20, 0.65, cos(a) * 0.20, cos(a) * 1.32, 0, -sin(a) * 1.32)]);
  }
  const umbrella = mergeParts([
    [canopy, 1.0],
    [shaft, 0.20, xform(0, 0.44, 0)],
    [ferrule, 0.24, xform(0, 0.91, 0)],
    [jHook, 0.28, xform(0, -0.02, -0.038, 0, PI / 2, PI)],
    ...ribs,
  ]);
  for (const [rg] of ribs) rg.dispose();
  shaft.dispose(); ferrule.dispose(); jHook.dispose();

  const packMain = new THREE.SphereGeometry(0.155, 10, 8);
  const packPocket = new THREE.SphereGeometry(0.105, 8, 6);
  const bag = mergeParts([
    [packMain, 1.0, xform(0, 0.27, -0.16, 0.06, 0, 0, 0.94, 1.24, 0.54)],
    [packPocket, 0.86, xform(0, 0.18, -0.22, 0.05, 0, 0, 0.96, 0.72, 0.40)],
  ]);
  packMain.dispose(); packPocket.dispose();

  // Pennant flag (handle at y=0, pole points up +Y, cloth waves +X)
  const pole = new THREE.CylinderGeometry(0.009, 0.011, 0.72, 6);
  const cloth = new THREE.PlaneGeometry(0.38, 0.24, 6, 2);
  {
    const pa = cloth.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const fx = pa.getX(i) + 0.19, fy = pa.getY(i);
      pa.setX(i, fx);
      pa.setY(i, fy * (1 - fx * 0.50));
      pa.setZ(i, sin(fx * 11) * 0.024);
    }
    cloth.computeVertexNormals();
  }
  const flag = mergeParts([[pole, 0.28, xform(0, 0.34, 0)], [cloth, 1.0, xform(0.01, 0.58, 0)]]);
  pole.dispose(); cloth.dispose();

  const phone = new THREE.BoxGeometry(0.072, 0.145, 0.010);

  // Sunglasses aligned cleanly in front of eye height (head front z = 0.111 -> lenses at z = 0.118)
  const gLens = new THREE.BoxGeometry(0.044, 0.024, 0.010);
  const gBridge = new THREE.BoxGeometry(0.022, 0.007, 0.009);
  const gStem = new THREE.BoxGeometry(0.006, 0.007, 0.120);
  const glasses = mergeParts([
    [gLens, 1.0, xform(0.032, 0.160, 0.118, 0.04, -0.10, 0)],
    [gLens, 1.0, xform(-0.032, 0.160, 0.118, 0.04, 0.10, 0)],
    [gBridge, 0.9, xform(0, 0.164, 0.122)],
    [gStem, 0.85, xform(0.068, 0.160, 0.060, 0.08, -0.20, 0)],
    [gStem, 0.85, xform(-0.068, 0.160, 0.060, 0.08, 0.20, 0)],
  ]);
  gLens.dispose(); gBridge.dispose(); gStem.dispose();

  const shadow = new THREE.PlaneGeometry(0.68, 0.62);
  shadow.rotateX(-PI / 2);

  return { umbrella, bag, flag, phone, glasses, shadow };
}

function makeHelmetGeos() {
  // Smooth aerodynamic full-face motorsport helmet shell + recessed flush curved visor!
  const shell = buildProfile([
    { y: -0.090, rx: 0.102, rz: 0.118, oz: 0.006, ao: 0.80 },
    { y: -0.052, rx: 0.118, rz: 0.138, oz: 0.018, ao: 0.94 },
    { y: -0.006, rx: 0.125, rz: 0.142, oz: 0.012, ao: 1.00 },
    { y: 0.044, rx: 0.126, rz: 0.137, oz: 0.002, ao: 1.02 },
    { y: 0.090, rx: 0.112, rz: 0.126, oz: -0.008, ao: 1.05 },
    { y: 0.124, rx: 0.072, rz: 0.088, oz: -0.012, ao: 1.08 },
    { y: 0.136, rx: 0.014, rz: 0.018, oz: -0.012, ao: 1.08 },
  ], 18, {
    capBottom: true, capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      if (cos(ang) < -0.55 && y > 0.02 && y < 0.09) z -= 0.024 * (-cos(ang) - 0.55);
      if (cos(ang) > 0.72 && y < -0.015) z += 0.010 * cos(ang);
      return [x, y, z, shade];
    },
  });
  // Flush curved tinted polycarbonate visor wrapping neatly over viewport
  const visor = new THREE.CylinderGeometry(0.127, 0.125, 0.068, 16, 1, true, -PI * 0.34, PI * 0.68);
  visor.scale(1.01, 1.0, 1.18);
  visor.translate(0, 0.016, 0.013);

  // Open-face scooter/motorcycle passenger helmet
  const openShell = buildProfile([
    { y: -0.036, rx: 0.112, rz: 0.120, oz: -0.014, ao: 0.84 },
    { y: 0.018, rx: 0.119, rz: 0.126, oz: -0.006, ao: 0.99 },
    { y: 0.070, rx: 0.112, rz: 0.120, oz: -0.008, ao: 1.04 },
    { y: 0.110, rx: 0.076, rz: 0.086, oz: -0.010, ao: 1.06 },
    { y: 0.126, rx: 0.015, rz: 0.018, oz: -0.010, ao: 1.06 },
  ], 16, {
    capTop: true,
    sculpt(x, y, z, ang, v, shade) {
      if (cos(ang) > 0.48 && y < 0.042) y = max(y, 0.038 + cos(ang) * 0.012);
      return [x, y, z, shade];
    },
  });
  const openVisor = new THREE.CylinderGeometry(0.121, 0.118, 0.052, 14, 1, true, -PI * 0.30, PI * 0.60);
  openVisor.scale(1.01, 1.0, 1.10);
  openVisor.translate(0, 0.020, 0.009);

  // Police peaked cap calibrated to lowered head height (crown top ~0.278)
  const capBand = buildProfile([
    { y: 0.184, rx: 0.095, rz: 0.105, oz: -0.002, ao: 0.58 },
    { y: 0.214, rx: 0.099, rz: 0.109, oz: -0.002, ao: 0.66 },
    { y: 0.244, rx: 0.116, rz: 0.124, oz: -0.004, sq: 0.2, ao: 1.02 },
    { y: 0.264, rx: 0.110, rz: 0.118, oz: -0.004, sq: 0.2, ao: 1.06 },
    { y: 0.272, rx: 0.020, rz: 0.022, oz: -0.004, ao: 1.06 },
  ], 14, { capTop: true });
  const pBrim = new THREE.CylinderGeometry(0.094, 0.100, 0.011, 14, 1, false, -PI * 0.42, PI * 0.84);
  const policeCap = mergeParts([[capBand, 1.0], [pBrim, 0.18, xform(0, 0.185, 0.086, 0.24, 0, 0, 0.95, 1.0, 1.10)]]);
  pBrim.dispose();
  const policeBadge = new THREE.CylinderGeometry(0.017, 0.012, 0.008, 6);
  policeBadge.rotateX(PI / 2);

  return { shell, visor, openShell, openVisor, policeCap, policeBadge };
}

function makeSeatedGeos() {
  // Sculpted reclined torso for seated drivers/passengers (pivot at seat cushion y = 0).
  const torso = buildProfile([
    { y: -0.02, rx: 0.156, rz: 0.120, oz: -0.02, sq: 0.35, ao: 0.84 },
    { y: 0.10, rx: 0.152, rz: 0.110, oz: -0.03, sq: 0.36, ao: 0.94 },
    { y: 0.24, rx: 0.170, rz: 0.118, oz: -0.045, sq: 0.42, ao: 1.00, chest: 0.018 },
    { y: 0.37, rx: 0.190, rz: 0.118, oz: -0.058, sq: 0.44, ao: 1.02, chest: 0.014, pinch: -0.010 },
    { y: 0.42, rx: 0.138, rz: 0.092, oz: -0.054, ao: 0.96 },
    { y: 0.445, rx: 0.070, rz: 0.068, oz: -0.046, ao: 0.86 },
  ], 14, { capBottom: true, capTop: true });
  // Smooth diagonal seatbelt strap cleanly raised off chest
  const seatedTorsoPlain = torso.clone();
  const beltStrap = new THREE.BoxGeometry(0.044, 0.44, 0.016);
  const seatedTorso = mergeParts([[torso, 1.0], [beltStrap, 0.24, xform(0.01, 0.23, 0.076, -0.10, 0, -0.60)]]);
  beltStrap.dispose();

  // Pillion legs straddling scooter/motorcycle seat + sneakers tucked onto rear pegs (rx=-1.28 forward +Z, rx=+0.34 down-back -Z)
  const thighG = buildProfile([
    { y: 0.0, rx: 0.074, rz: 0.078, ao: 0.96 },
    { y: -0.14, rx: 0.068, rz: 0.072, ao: 1.00 },
    { y: -0.29, rx: 0.056, rz: 0.060, ao: 0.97 },
  ], 10, { capTop: true, capBottom: true });
  const calfG = buildProfile([
    { y: 0.0, rx: 0.056, rz: 0.060, ao: 0.97 },
    { y: -0.17, rx: 0.052, rz: 0.055, ao: 1.00 },
    { y: -0.34, rx: 0.039, rz: 0.042, ao: 0.93 },
  ], 10, { capTop: true, capBottom: true });
  const sShoe = new THREE.SphereGeometry(0.050, 10, 7);
  const seatedLegs = mergeParts([
    [thighG, 1.0, xform(0.135, 0.04, -0.02, -1.28, 0.16, 0)],
    [thighG, 1.0, xform(-0.135, 0.04, -0.02, -1.28, -0.16, 0)],
    [calfG, 0.96, xform(0.180, -0.03, 0.245, 0.34, 0, 0)],
    [calfG, 0.96, xform(-0.180, -0.03, 0.245, 0.34, 0, 0)],
    [sShoe, 0.26, xform(0.190, -0.365, 0.175, 0, 0.08, 0, 0.94, 0.72, 2.0)],
    [sShoe, 0.26, xform(-0.190, -0.365, 0.175, 0, -0.08, 0, 0.94, 0.72, 2.0)],
  ]);
  thighG.dispose(); calfG.dispose(); sShoe.dispose();
  return { seatedTorso, seatedTorsoPlain, seatedLegs };
}

function getGeos() {
  if (sharedGeos) return sharedGeos;
  const torsoM = makeTorsoGeo(false), torsoF = makeTorsoGeo(true);
  const pelvisM = makePelvisGeo(false), pelvisF = makePelvisGeo(true);
  const head = makeHeadGeo();
  const hair = makeHairGeos();
  const limbs = makeLimbGeos();
  const props = makePropGeos();
  const helmets = makeHelmetGeos();
  const seated = makeSeatedGeos();
  sharedGeos = { torsoM, torsoF, pelvisM, pelvisF, head, ...hair, ...limbs, ...props, ...helmets, ...seated };
  return sharedGeos;
}

/* ---------- hero, rival & police vehicle occupants ---------- */
function addSeatedArm(parent, side, pose, sleeveMat, skinMat, g) {
  // pose: 'wheel' (reaching forward to steering wheel), 'lap' (relaxed on lap/armrest), 'radio' (police passenger), 'pillion' (holding rider/grab bar)
  const sh = new THREE.Group();
  sh.position.set(side * 0.176, 0.355, -0.052);
  const ua = new THREE.Mesh(g.upperArm, sleeveMat);
  const el = new THREE.Group(); el.position.set(0, -0.27, 0);
  const fa = new THREE.Mesh(g.forearm, sleeveMat);
  const ha = new THREE.Mesh(side === -1 ? g.handR : g.hand, skinMat); ha.position.set(0, -0.255, 0);
  el.add(fa, ha); sh.add(ua, el);
  if (pose === 'wheel') {
    sh.rotation.set(-0.98, 0, side * 0.14);
    el.rotation.set(-0.62, side * -0.18, 0);
  } else if (pose === 'pillion') {
    sh.rotation.set(-0.84, side * -0.20, side * 0.14);
    el.rotation.set(-0.78, 0, 0);
  } else if (pose === 'radio') {
    sh.rotation.set(-0.72, 0, side * 0.10);
    el.rotation.set(-1.35, side * -0.32, 0);
  } else {
    sh.rotation.set(-0.42, 0, side * 0.10);
    el.rotation.set(-1.05, side * -0.25, 0);
  }
  parent.add(sh);
}

// Attaches sculpted driver + passengers directly onto a hero/rival/police vehicle group.
export function addOccupants(parent, spec, { left = false, police = false, racer = false, driverOnly = false, seed = 0.42 } = {}) {
  const layout = SEATS[spec.id]; if (!layout) return;
  const g = getGeos(), m = getMats(), group = new THREE.Group();
  const flip = left ? -1 : 1;
  layout.forEach((seat, i) => {
    const isDriver = seat.role === 'driver';
    if (driverOnly && !isDriver) return;
    if (police && seat.role === 'pass') return; // two uniformed officers up front
    if (!isDriver && !police && racer && spec.id === 'sports' && i > 0) return; // solo driver in sports racer
    if (!isDriver && !police && seatSeed(seed, i) > (seat.p ?? 1) + (racer ? 0.1 : 0)) return;
    const x = seat.role === 'driver' || seat.role === 'front' ? seat.x * flip : seat.x;
    const holder = new THREE.Group(); holder.position.set(x, seat.y, seat.z); holder.scale.setScalar(seat.s ?? 1);

    const shirtCol = police ? 0x1a2c4a : racer && isDriver ? (seed < 0.5 ? 0xd8dde3 : 0x242a34) : SHIRTS[floor(seatSeed(seed + 0.17, i) * SHIRTS.length)].getHex();
    const skinCol = SKINS[floor(seatSeed(seed + 0.31, i) * SKINS.length)].getHex();
    const hairCol = police ? 0x122038 : racer && isDriver ? (i % 2 ? 0xc42024 : 0xf0f2f5) : HAIR[floor(seatSeed(seed + 0.53, i) * HAIR.length)].getHex();
    const sMat = m.cloth(); sMat.color.setHex(shirtCol);
    const kMat = m.skin(); kMat.color.setHex(skinCol);
    const fMat = m.face(); fMat.color.setHex(skinCol);
    const hMat = m.hair(); hMat.color.setHex(hairCol);
    const gloveMat = racer && isDriver ? (() => { const gm = m.shoe(); gm.color.setHex(0x1f2226); return gm; })() : kMat;

    const torso = new THREE.Mesh((racer && isDriver) || seat.role === 'pillion' ? g.seatedTorsoPlain : g.seatedTorso, sMat);
    const head = new THREE.Mesh(g.head, fMat); head.position.set(0, 0.42, -0.045);
    if (!isDriver) head.rotation.y = (seatSeed(seed + 0.89, i) - 0.5) * 0.24;
    holder.add(torso, head);

    const armPose = isDriver ? 'wheel' : seat.role === 'pillion' ? 'pillion' : police && i === 1 ? 'radio' : 'lap';
    addSeatedArm(holder, 1, armPose, sMat, gloveMat, g);
    addSeatedArm(holder, -1, armPose === 'radio' ? 'lap' : armPose, sMat, gloveMat, g);

    if (police) {
      const epMat = m.solid(0x9fb4cc);
      const tieMat = m.solid(0x12151a);
      const whiteMat = m.solid(0xebeef2);
      const metalMat = m.metal();
      for (const sd of [-1, 1]) {
        const ep = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.018, 0.050), epMat);
        ep.position.set(sd * 0.138, 0.404, -0.054); ep.rotation.z = sd * -0.18;
        holder.add(ep);
      }
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.22, 0.014), tieMat);
      tie.position.set(0, 0.30, 0.082); tie.rotation.x = -0.12;
      const collarW = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.044, 0.022), whiteMat);
      collarW.position.set(0, 0.408, 0.072); collarW.rotation.x = -0.18;
      const badge = new THREE.Mesh(g.policeBadge, metalMat);
      badge.position.set(0.080, 0.335, 0.084); badge.rotation.x = -0.14;
      const cap = new THREE.Mesh(g.policeCap, sMat); cap.position.set(0, 0.42, -0.045);
      const capB = new THREE.Mesh(g.policeBadge, metalMat);
      capB.position.set(0, 0.658, 0.074); capB.rotation.x = -0.14;
      holder.add(tie, collarW, badge, cap, capB);
    } else if (racer && isDriver) {
      const hm = m.helmet(); hm.color.setHex(hairCol);
      const shell = new THREE.Mesh(g.shell, hm); shell.position.set(0, 0.575, -0.035);
      const visor = new THREE.Mesh(g.visor, m.visor()); visor.position.set(0, 0.575, -0.035);
      holder.add(shell, visor);
      const stripeMat = m.solid(seed < 0.5 ? 0xc81e24 : 0x2272c3);
      for (const sd of [-1, 1]) {
        const harness = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.35, 0.018), stripeMat);
        harness.position.set(sd * 0.090, 0.24, 0.070); harness.rotation.x = -0.12;
        holder.add(harness);
      }
    } else if (seat.role === 'pillion') {
      const hm = m.helmet(); hm.color.setHex(SHIRTS[floor(seatSeed(seed + 0.61, i) * SHIRTS.length)].getHex());
      const shell = new THREE.Mesh(g.openShell, hm); shell.position.set(0, 0.555, -0.035);
      const visor = new THREE.Mesh(g.openVisor, m.visor()); visor.position.set(0, 0.555, -0.035);
      const pMat = m.cloth(); pMat.color.setHex(PANTS[floor(seatSeed(seed + 0.71, i) * PANTS.length)].getHex());
      holder.add(shell, visor, new THREE.Mesh(g.seatedLegs, pMat));
    } else {
      const style = floor(seatSeed(seed + 0.81, i) * 3);
      const hGeo = style === 1 ? g.longHair : style === 2 ? g.bunHair : g.shortHair;
      const top = new THREE.Mesh(hGeo, hMat); top.position.set(0, 0.42, -0.045);
      holder.add(top);
    }
    group.add(holder);
  });
  parent.add(group);
  return group;
}

// Shared InstancedMesh renderer for drivers & passengers across the entire traffic fleet.
export function makeOccupantFleet(maxCount) {
  const g = getGeos(), m = getMats(), group = new THREE.Group();
  const make = (geo, mat, room = maxCount) => {
    const mesh = new THREE.InstancedMesh(geo, mat, room);
    mesh.frustumCulled = false; mesh.count = 0; mesh.setColorAt(0, WHITE_COL);
    group.add(mesh); return mesh;
  };
  const torso = make(g.seatedTorso, m.cloth());
  const torsoPlain = make(g.seatedTorsoPlain, m.cloth());
  const head = make(g.head, m.face());
  const hairS = make(g.shortHair, m.hair());
  const hairL = make(g.longHair, m.hair());
  const openH = make(g.openShell, m.helmet());
  const openV = make(g.openVisor, m.visor());
  const upperArm = make(g.upperArm, m.cloth(), maxCount * 2);
  const forearm = make(g.forearm, m.cloth(), maxCount * 2);
  const hand = make(g.hand, m.skin(), maxCount);
  const handR = make(g.handR, m.skin(), maxCount);
  const legs = make(g.seatedLegs, m.cloth());

  const seatRoot = new THREE.Matrix4(), tmp = new THREE.Matrix4(), local = new THREE.Matrix4(), armM = new THREE.Matrix4(), faM = new THREE.Matrix4(), hM = new THREE.Matrix4();
  const q = new THREE.Quaternion(), qArm = new THREE.Quaternion(), e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
  const allMeshes = [torso, torsoPlain, head, hairS, hairL, openH, openV, upperArm, forearm, hand, handR, legs];
  const reset = () => {
    for (const mesh of allMeshes) mesh.count = 0;
  };
  function pushArm(root, side, pose, sleeveCol, skinCol) {
    if (upperArm.count >= maxCount * 2) return;
    const ua = upperArm.count++;
    const shRx = pose === 'wheel' ? -0.98 : pose === 'pillion' ? -0.84 : -0.44;
    const shRy = pose === 'pillion' ? side * -0.20 : 0;
    const shRz = pose === 'wheel' ? side * 0.14 : pose === 'pillion' ? side * 0.14 : side * 0.10;
    const elRx = pose === 'wheel' ? -0.62 : pose === 'pillion' ? -0.78 : -1.02;
    const elRy = pose === 'wheel' ? side * -0.18 : side * -0.24;
    local.compose(pos.set(side * 0.176, 0.355, -0.052), qArm.setFromEuler(e.set(shRx, shRy, shRz)), one);
    armM.multiplyMatrices(root, local);
    upperArm.setMatrixAt(ua, armM); upperArm.setColorAt(ua, sleeveCol);

    local.compose(pos.set(0, -0.27, 0), qArm.setFromEuler(e.set(elRx, elRy, 0)), one);
    faM.multiplyMatrices(armM, local);
    forearm.setMatrixAt(ua, faM); forearm.setColorAt(ua, sleeveCol);
    forearm.count = ua + 1;

    local.compose(pos.set(0, -0.255, 0), qArm.identity(), one);
    hM.multiplyMatrices(faM, local);
    const hm = side === -1 ? handR : hand;
    if (hm.count < maxCount) {
      const hi = hm.count++;
      hm.setMatrixAt(hi, hM); hm.setColorAt(hi, skinCol);
    }
  }
  function addVehicle(baseMatrix, spec, look, left) {
    const layout = SEATS[spec.id]; if (!layout) return;
    const flip = left ? -1 : 1;
    for (let i = 0; i < layout.length; i++) {
      const seat = layout[i];
      const isDriver = seat.role === 'driver';
      if (!isDriver && seatSeed(look, i) > (seat.p ?? 1)) continue;
      if (head.count >= maxCount) return;
      const sx = isDriver || seat.role === 'front' ? seat.x * flip : seat.x, sc = seat.s ?? 1;
      const shirtCol = SHIRTS[floor(seatSeed(look + 0.13, i) * SHIRTS.length)];
      const skinCol = SKINS[floor(seatSeed(look + 0.29, i) * SKINS.length)];
      const hairCol = HAIR[floor(seatSeed(look + 0.47, i) * HAIR.length)];
      const shortSleeve = seatSeed(look + 0.61, i) < 0.4;
      const k = head.count++;
      local.compose(pos.set(sx, seat.y, seat.z), q.identity(), one.setScalar(sc));
      seatRoot.multiplyMatrices(baseMatrix, local);
      one.setScalar(1);

      const tMesh = seat.role === 'pillion' ? torsoPlain : torso;
      if (tMesh.count < maxCount) {
        const ti = tMesh.count++;
        tMesh.setMatrixAt(ti, seatRoot); tMesh.setColorAt(ti, shirtCol);
      }
      const pose = isDriver ? 'wheel' : seat.role === 'pillion' ? 'pillion' : 'lap';
      pushArm(seatRoot, 1, pose, shortSleeve ? skinCol : shirtCol, skinCol);
      pushArm(seatRoot, -1, pose, shortSleeve ? skinCol : shirtCol, skinCol);

      if (seat.role === 'pillion' && legs.count < maxCount) {
        const l = legs.count++;
        legs.setMatrixAt(l, seatRoot);
        legs.setColorAt(l, PANTS[floor(seatSeed(look + 0.67, i) * PANTS.length)]);
      }
      const headYaw = isDriver ? 0 : (seatSeed(look + 0.77, i) - 0.5) * 0.28;
      local.compose(pos.set(0, 0.42, -0.045), q.setFromEuler(e.set(0, headYaw, 0)), one);
      tmp.multiplyMatrices(seatRoot, local);
      head.setMatrixAt(k, tmp); head.setColorAt(k, skinCol);

      if (seat.role === 'pillion' && openH.count < maxCount) {
        const oh = openH.count++;
        local.compose(pos.set(0, 0.555, -0.035), q.setFromEuler(e.set(0, headYaw, 0)), one);
        tmp.multiplyMatrices(seatRoot, local);
        openH.setMatrixAt(oh, tmp); openH.setColorAt(oh, SHIRTS[floor(seatSeed(look + 0.83, i) * SHIRTS.length)]);
        openV.setMatrixAt(oh, tmp); openV.setColorAt(oh, WHITE_COL);
        openV.count = oh + 1;
      } else if (seatSeed(look + 0.91, i) < 0.35 && hairL.count < maxCount) {
        const hl = hairL.count++;
        hairL.setMatrixAt(hl, tmp); hairL.setColorAt(hl, hairCol);
      } else if (hairS.count < maxCount) {
        const hs = hairS.count++;
        hairS.setMatrixAt(hs, tmp); hairS.setColorAt(hs, hairCol);
      }
    }
  }
  function commit() {
    for (const mesh of allMeshes) {
      mesh.visible = mesh.count > 0;
      if (mesh.count > 0) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
    }
  }
  return { group, reset, addVehicle, commit };
}

/* ---------- optional rigged & animated .glb character loader ---------- */
// Configured CC0 character GLBs (Mesh2Motion) sharing a single animation bank.
// Swap in MPFB2/Mesh2Motion or custom exports anytime; procedural rigs remain the fallback.
export const CHARACTER_FILES = {
  animations: 'assets/characters/animations.glb',
  player: 'assets/characters/player.glb',
  driver: 'assets/characters/npc_0.glb',
  police: 'assets/characters/police.glb',
  crowd: [
    'assets/characters/npc_0.glb',
    'assets/characters/npc_1.glb',
    'assets/characters/npc_2.glb',
    'assets/characters/npc_3.glb',
  ],
};

export const CHARACTER_DEFAULTS = {
  targetHeight: 1.72,
  walkSpeed: 1.35,
  runSpeed: 4.2,
  nearLimit: 10,
  nearDist: 28,
};

const CLIP_ALIASES = [
  ['jump', ['jump', 'leap', 'vault', 'hop', 'air', 'jump_up', 'jump_start']],
  ['land', ['land', 'landing', 'crouch_land', 'roll', 'impact']],
  ['grab', ['grab', 'pull', 'open_door', 'door', 'reach', 'yank', 'interact', 'enter', 'shove', 'push']],
  ['stumble', ['stumble', 'knockback', 'knock', 'flinch', 'hit', 'trip', 'stun', 'react', 'fall']],
  ['cheer', ['cheer', 'clap', 'applause', 'wave', 'celebrate', 'fist_pump', 'excited', 'victory']],
  ['phone', ['phone', 'text', 'texting', 'call', 'mobile']],
  ['sit', ['sit', 'sitting', 'seated', 'drive', 'driving']],
  ['run', ['run', 'running', 'sprint', 'sprinting', 'jog', 'jogging', 'fast_run']],
  ['walk', ['walk', 'walking', 'walk_forward', 'walk_loop', 'stride', 'locomotion_walk', 'human_walk']],
  ['idle', ['idle', 'standing', 'stand', 'breathe', 'breathing', 'neutral']],
];
const IGNORE_CLIPS = /(^|[^a-z])(t\s*[-_]?pose|a\s*[-_]?pose|bind\s*[-_]?pose|rest\s*[-_]?pose)([^a-z]|$)/i;
const CLIP_FALLBACKS = {
  idle: ['idle', 'walk'],
  walk: ['walk', 'run', 'idle'],
  run: ['run', 'walk', 'idle'],
  jump: ['jump', 'run', 'walk', 'idle'],
  land: ['land', 'idle', 'walk'],
  grab: ['grab', 'walk', 'idle'],
  stumble: ['stumble', 'land', 'run', 'walk', 'idle'],
  cheer: ['cheer', 'idle'],
  phone: ['phone', 'idle', 'walk'],
  sit: ['sit', 'idle'],
};
const ONE_SHOT_CLIPS = new Set(['jump', 'land', 'grab', 'stumble']);

const cleanClipName = name => String(name ?? '')
  .split(/[|/:]/).pop()
  .trim().toLowerCase()
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '');

export function classifyClip(name) {
  const raw = String(name ?? '');
  if (!raw || IGNORE_CLIPS.test(raw)) return null;
  const norm = cleanClipName(raw);
  if (!norm) return null;
  const tokens = new Set(norm.split('_'));
  for (const [key, aliases] of CLIP_ALIASES) {
    if (aliases.includes(norm)) return key;
  }
  for (const [key, aliases] of CLIP_ALIASES) {
    if (aliases.some(a => tokens.has(a) || (a.includes('_') && norm.includes(a)))) return key;
  }
  for (const [key, aliases] of CLIP_ALIASES) {
    if (aliases.some(a => norm.includes(a))) return key;
  }
  return null;
}

export function indexCharacterClips(animations = [], overrides = {}) {
  const out = {}, exact = {};
  for (const clip of animations) {
    if (!clip?.name) continue;
    const norm = cleanClipName(clip.name);
    for (const [key, targetName] of Object.entries(overrides ?? {})) {
      if (targetName && (clip.name === targetName || norm === cleanClipName(targetName))) {
        out[key] = clip; exact[key] = true;
      }
    }
  }
  for (const clip of animations) {
    if (!clip?.name) continue;
    const key = classifyClip(clip.name);
    if (!key) continue;
    const isExact = cleanClipName(clip.name) === key;
    if (!out[key] || (isExact && !exact[key])) {
      out[key] = clip;
      if (isExact) exact[key] = true;
    }
  }
  return out;
}

export function normalizeCharacterScene(source, opts = {}) {
  const root = new THREE.Group(), inner = new THREE.Group();
  root.add(inner); inner.add(source);
  source.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(source);
  const size = new THREE.Vector3(), center = new THREE.Vector3();
  box.getSize(size); box.getCenter(center);
  const valid = Number.isFinite(size.y) && size.y > 0.05;
  const targetHeight = opts.targetHeight ?? CHARACTER_DEFAULTS.targetHeight;
  const scale = opts.scale ?? (valid ? targetHeight / size.y : 1);
  if (valid && Number.isFinite(scale) && scale > 0) {
    source.scale.multiplyScalar(scale);
    const ox = opts.centerXZ === false ? 0 : -center.x * scale;
    const oz = opts.centerXZ === false ? 0 : -center.z * scale;
    source.position.set(source.position.x + ox, source.position.y - box.min.y * scale, source.position.z + oz);
  }
  if (opts.yawOffset) inner.rotation.y = opts.yawOffset;
  source.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  root.updateMatrixWorld(true);
  return { root, height: valid ? size.y * scale : targetHeight, rawHeight: valid ? size.y : 0, scale };
}

const characterCache = new Map();
const loadedChars = { player: null, driver: null, police: null, crowd: [] };
const charListeners = new Set();
const notifyCharacters = () => { for (const fn of charListeners) fn(loadedChars); };
export function onCharactersLoaded(fn) {
  charListeners.add(fn);
  return () => charListeners.delete(fn);
}
export const getLoadedCharacter = key => loadedChars[key] ?? null;
export const getLoadedCrowd = () => loadedChars.crowd;

async function parseCharacterGltf(src) {
  let buf, path = '';
  if (typeof src === 'string') {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`Failed to load character ${src}: ${res.status}`);
    buf = await res.arrayBuffer();
    const slash = src.lastIndexOf('/');
    path = slash >= 0 ? src.slice(0, slash + 1) : '';
  } else if (src instanceof ArrayBuffer) {
    buf = src.slice(0);
  } else if (ArrayBuffer.isView(src)) {
    buf = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
  } else {
    throw new TypeError('Character source must be a URL string, ArrayBuffer, or TypedArray');
  }
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, path);
}

export async function loadCharacter(src, opts = {}) {
  const isUrl = typeof src === 'string';
  const cacheKey = isUrl
    ? `${src}|h=${opts.targetHeight ?? CHARACTER_DEFAULTS.targetHeight}|y=${opts.yawOffset ?? 0}|s=${opts.scale ?? ''}|a=${opts.animations?.length ?? 0}|c=${JSON.stringify(opts.clips ?? {})}`
    : null;
  if (cacheKey && characterCache.has(cacheKey)) return characterCache.get(cacheKey);
  const job = (async () => {
    const gltf = await parseCharacterGltf(src);
    const meta = normalizeCharacterScene(gltf.scene, opts);
    const embedded = gltf.animations ?? [];
    const animations = embedded.length ? embedded : (opts.animations ?? []);
    const clips = indexCharacterClips(animations, opts.clips);
    return {
      src: isUrl ? src : '(buffer)',
      template: meta.root,
      raw: gltf.scene,
      animations,
      clips,
      meta: { height: meta.height, rawHeight: meta.rawHeight, scale: meta.scale },
      walkSpeed: opts.walkSpeed ?? CHARACTER_DEFAULTS.walkSpeed,
      runSpeed: opts.runSpeed ?? CHARACTER_DEFAULTS.runSpeed,
    };
  })();
  if (cacheKey) {
    characterCache.set(cacheKey, job);
    job.catch(() => { characterCache.delete(cacheKey); });
  }
  return job;
}

export async function loadCharacters(manifest = CHARACTER_FILES, opts = {}) {
  const tasks = [], loaded = [], failed = [];
  let sharedAnimations = opts.animations ?? null;
  if (!sharedAnimations && manifest?.animations) {
    try {
      const animGltf = await parseCharacterGltf(manifest.animations);
      sharedAnimations = animGltf.animations ?? [];
      loaded.push(manifest.animations);
    } catch (error) {
      failed.push({ slot: 'animations', src: manifest.animations, error });
      console.warn(`Could not load shared character animations: ${manifest.animations}`, error);
    }
  }
  const loadOpts = sharedAnimations ? { ...opts, animations: sharedAnimations } : opts;
  const queue = (slot, src, isCrowd = false) => {
    if (!src) return;
    tasks.push(
      loadCharacter(src, loadOpts).then(
        asset => ({ slot, src, isCrowd, ok: true, asset }),
        error => ({ slot, src, isCrowd, ok: false, error }),
      ),
    );
  };
  queue('player', manifest?.player);
  queue('driver', manifest?.driver);
  queue('police', manifest?.police);
  const crowdList = Array.isArray(manifest?.crowd) ? manifest.crowd : [];
  for (const src of crowdList) queue('crowd', src, true);
  if (!tasks.length) return { ...loadedChars, loaded, failed };
  const results = await Promise.all(tasks);
  const nextCrowd = [];
  for (const r of results) {
    if (r.ok) {
      loaded.push(r.src);
      if (r.isCrowd) nextCrowd.push(r.asset);
      else loadedChars[r.slot] = r.asset;
    } else {
      failed.push({ slot: r.slot, src: r.src, error: r.error });
      console.warn(`Could not load character (${r.slot}): ${r.src}`, r.error);
    }
  }
  if (crowdList.length) loadedChars.crowd = nextCrowd;
  if (loaded.length) notifyCharacters();
  return { ...loadedChars, loaded, failed };
}

export function clearCharacterCache({ resetLoaded = false } = {}) {
  characterCache.clear();
  if (resetLoaded) {
    loadedChars.player = null; loadedChars.driver = null; loadedChars.police = null; loadedChars.crowd = [];
    notifyCharacters();
  }
}

export function createCharacterInstance(asset, opts = {}) {
  const model = cloneSkinned(asset.template);
  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map();
  let currentKey = null, currentAction = null, activeClip = null;
  let phaseSeed = opts.phaseSeed ?? 0;

  const resolveClip = poseKey => {
    const order = CLIP_FALLBACKS[poseKey] ?? [poseKey, 'idle', 'walk'];
    for (const k of order) if (asset.clips?.[k]) return [k, asset.clips[k]];
    const first = asset.animations?.[0];
    return first ? ['default', first] : [null, null];
  };
  const getAction = (key, clip) => {
    if (actions.has(key)) return actions.get(key);
    const a = mixer.clipAction(clip);
    actions.set(key, a);
    return a;
  };
  function setPose(poseKey) {
    const [resolved, clip] = resolveClip(poseKey);
    if (!clip) return;
    if (resolved === currentKey && currentAction) return;
    const next = getAction(resolved, clip);
    const oneShot = ONE_SHOT_CLIPS.has(poseKey) || ONE_SHOT_CLIPS.has(resolved);
    next.setLoop(oneShot ? THREE.LoopOnce : THREE.LoopRepeat, oneShot ? 1 : Infinity);
    next.clampWhenFinished = oneShot;
    const fade = oneShot ? 0.10 : 0.18;
    if (currentAction && currentAction !== next) {
      next.reset();
      if (!oneShot && phaseSeed && clip.duration > 0) next.time = (phaseSeed % 1) * clip.duration;
      next.fadeIn(fade).play();
      currentAction.fadeOut(fade);
    } else {
      next.reset();
      if (!oneShot && phaseSeed && clip.duration > 0) next.time = (phaseSeed % 1) * clip.duration;
      next.play();
    }
    phaseSeed = 0;
    currentKey = resolved;
    currentAction = next;
    activeClip = clip.name;
  }
  function update(poseKey, dt = 0, speed = 0) {
    setPose(poseKey);
    if (currentAction) {
      if (currentKey === 'walk' && speed > 0.05) {
        currentAction.timeScale = max(0.55, min(1.85, speed / (asset.walkSpeed || CHARACTER_DEFAULTS.walkSpeed)));
      } else if (currentKey === 'run' && speed > 0.05) {
        currentAction.timeScale = max(0.6, min(1.85, speed / (asset.runSpeed || CHARACTER_DEFAULTS.runSpeed)));
      } else {
        currentAction.timeScale = 1;
      }
    }
    if (dt > 0) mixer.update(min(0.1, dt));
  }
  function dispose() {
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    actions.clear();
    currentAction = null; currentKey = null; activeClip = null;
  }
  return {
    model, mixer, asset, update, setPose, dispose,
    get activeClip() { return activeClip; },
    get activeKey() { return currentKey; },
  };
}

/* ---------- sidewalk pedestrians & spectators simulation ---------- */
const heading = (s, dir) => atan2((s.bx - s.ax) * dir, (s.bz - s.az) * dir);
const segLen = s => hypot(s.bx - s.ax, s.bz - s.az);
const wrap = a => ((a + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;
const clampStep = (v, lim) => max(-lim, min(lim, v));

export function createPedestrians(roadGrid, walls, { count = 90, racing = false, route = null, spots = null, rnd = Math.random } = {}) {
  const all = [];
  const clearWall = (x, z, r = 0.45) => {
    for (const w of walls.near(x, z, r)) {
      if (w.low) {
        if (hypot((w.ax + w.bx) / 2 - x, (w.az + w.bz) / 2 - z) < 1.9 + r) return false;
      } else {
        const dx = w.bx - w.ax, dz = w.bz - w.az, l2 = dx * dx + dz * dz;
        const t = l2 > 1e-6 ? max(0, min(1, ((x - w.ax) * dx + (z - w.az) * dz) / l2)) : 0;
        if (hypot(w.ax + dx * t - x, w.az + dz * t - z) < r) return false;
      }
    }
    return true;
  };
  const inRoad = (x, z, pad = 0.25) => {
    for (const o of roadGrid.near(x, z, 18)) {
      const L = segLen(o); if (L < 0.1) continue;
      const dx = o.bx - o.ax, dz = o.bz - o.az;
      const t = max(0, min(1, ((x - o.ax) * dx + (z - o.az) * dz) / (L * L)));
      if (hypot(o.ax + dx * t - x, o.az + dz * t - z) < o.w / 2 + pad) return true;
    }
    return false;
  };
  const onCourse = (x, z, pad = 0.5) => route && route.pts.some((p, i) => abs(p[0] - x) < 25 && hypot(p[0] - x, p[1] - z) < route.half[i] + pad);
  const sidePos = (s, dir, along, side, shift) => {
    const L = segLen(s) || 1, inv = 1 / L, yaw = heading(s, dir);
    const sx = dir > 0 ? s.ax : s.bx, sz = dir > 0 ? s.az : s.bz;
    const o = side * (s.w / 2 + shift);
    return { x: sx + (s.bx - s.ax) * inv * along * dir + cos(yaw) * o, z: sz + (s.bz - s.az) * inv * along * dir - sin(yaw) * o, yaw };
  };
  function makeLook() {
    const build = rnd() < 0.45 ? 1 : 0; // 0 = broad/athletic, 1 = slim/female
    const rH = rnd();
    const hairStyle = build === 1 ? (rH < 0.42 ? 1 : rH < 0.72 ? 2 : rH < 0.88 ? 0 : 3) : (rH < 0.76 ? 0 : rH < 0.94 ? 3 : 2);
    return {
      skin: floor(rnd() * SKINS.length),
      shirt: floor(rnd() * SHIRTS.length),
      pants: floor(rnd() * PANTS.length),
      hair: floor(rnd() * HAIR.length),
      shoe: floor(rnd() * SHOES.length),
      bagCol: floor(rnd() * BAGS.length),
      flagCol: floor(rnd() * FLAGS.length),
      umbrella: rnd() < 0.72 ? floor(rnd() * UMBRELLAS.length) : -1,
      height: (build === 1 ? 0.89 : 0.95) + rnd() * 0.13,
      build,
      sleeve: rnd() < 0.48 ? 0 : 1, // 0 = short-sleeve (bare skin forearms!), 1 = long sleeve/jacket
      hairStyle,
      bag: rnd() < 0.28,
      glasses: rnd() < 0.22,
      headBias: (rnd() - 0.5) * 0.18,
    };
  }
  function spawnSpectatorCluster(me, immediate) {
    if (!route || route.pts.length < 10) return false;
    const idx = floor(rnd() * (route.pts.length - 4)) + 2;
    const [px, pz] = route.pts[idx], d = hypot(px - me.x, pz - me.z);
    if (d > FAR || (!immediate && d < NEAR)) return false;
    const yaw = route.yaw[idx], side = rnd() < 0.5 ? 1 : -1;
    const cluster = 1 + (rnd() < 0.65 ? floor(rnd() * 3) : 0); // organic groups of 1-3 people
    let added = 0;
    for (let c = 0; c < cluster && all.length < count; c++) {
      const alongOff = (c - (cluster - 1) * 0.5) * (0.68 + rnd() * 0.28);
      const o = side * (route.half[idx] + 0.85 + (c === 2 ? 0.65 : 0) + rnd() * 0.65);
      const x = px + cos(yaw) * o + sin(yaw) * alongOff;
      const z = pz - sin(yaw) * o + cos(yaw) * alongOff;
      if (!clearWall(x, z, 0.40) || inRoad(x, z, 0.25)) continue;
      if (all.some(p => hypot(p.x - x, p.z - z) < 0.68)) continue;
      all.push({
        x, z, yaw: atan2(px - x, pz - z) + (rnd() - 0.5) * 0.22,
        speed: 0, baseSpeed: 0, phase: rnd() * PI * 2,
        mode: 'spectate', activity: 'spectate', cheerKind: floor(rnd() * 5),
        wait: 0, dodge: 0, side, shift: o, flee: 0, ...makeLook(),
        path: null, along: 0,
      });
      added++;
    }
    return added > 0;
  }
  function spawnAtSpot(me, immediate, dry) {
    if (!spots?.size) return false;
    const list = [];
    for (const arr of spots.values()) for (const sp of arr) {
      if (sp.kind === 'bench' && !dry) continue;
      const d = hypot(sp.x - me.x, sp.z - me.z);
      if (d <= FAR && (immediate || d >= NEAR)) list.push(sp);
    }
    if (!list.length) return false;
    const sp = list[floor(rnd() * list.length)];
    const lat = sp.kind === 'bench' ? (rnd() < 0.5 ? -0.35 : 0.35) : (rnd() - 0.5) * 1.6;
    const fwd = sp.kind === 'bench' ? 0.02 : 0.55 + rnd() * 0.55;
    const x = sp.x + cos(sp.yaw) * lat + sin(sp.yaw) * fwd;
    const z = sp.z - sin(sp.yaw) * lat + cos(sp.yaw) * fwd;
    if (all.some(p => hypot(p.x - x, p.z - z) < 0.72)) return false;
    const isSit = sp.kind === 'bench';
    all.push({
      x, z, yaw: sp.yaw + (isSit ? 0 : (rnd() - 0.5) * 0.7),
      speed: 0, baseSpeed: 0, phase: rnd() * PI * 2,
      mode: isSit ? 'sit' : 'wait',
      activity: rnd() < 0.45 ? 'phone' : 'idle',
      wait: 0, dodge: 0, side: 1, shift: 0, flee: 0, ...makeLook(),
      bag: isSit ? false : rnd() < 0.35,
      path: null, along: 0,
    });
    return true;
  }
  function spawnWalker(me, immediate) {
    const a = rnd() * 2 * PI, r = (immediate ? 10 : NEAR) + rnd() * (FAR - (immediate ? 10 : NEAR));
    if (!immediate && r < 55 && cos(a - me.yaw) > 0.6) return false;
    const x0 = me.x + sin(a) * r, z0 = me.z + cos(a) * r;
    let s = null, best = 24;
    for (const o of roadGrid.near(x0, z0, 24)) {
      if (NO_WALK.test(o.type) || o.tunnel || o.w < 4) continue;
      const L = segLen(o); if (L < 4) continue;
      const dx = o.bx - o.ax, dz = o.bz - o.az, t = max(0, min(1, ((x0 - o.ax) * dx + (z0 - o.az) * dz) / (L * L)));
      const d = hypot(o.ax + dx * t - x0, o.az + dz * t - z0);
      if (d < best) { best = d; s = o; }
    }
    if (!s) return false;
    const L = segLen(s), dir = rnd() < 0.5 ? 1 : -1, side = rnd() < 0.5 ? 1 : -1, shift = 1.15 + rnd() * 0.55;
    const along = rnd() * L, p = sidePos(s, dir, along, side, shift);
    if (racing && onCourse(p.x, p.z, 0.25)) return false;
    if (!clearWall(p.x, p.z, 0.45) || inRoad(p.x, p.z, 0.35)) return false;
    if (all.some(o => hypot(o.x - p.x, o.z - p.z) < 1.1)) return false;
    const rAct = rnd();
    const activity = rAct < 0.09 ? 'jog' : rAct < 0.24 ? 'phone' : 'walk';
    const baseSpeed = activity === 'jog' ? 2.45 + rnd() * 0.55 : activity === 'phone' ? 0.92 + rnd() * 0.28 : 1.08 + rnd() * 0.56;
    const makeWalkerAt = (sh, al, waitT, ph) => {
      const pos = sidePos(s, dir, al, side, sh);
      if (!clearWall(pos.x, pos.z, 0.42) || inRoad(pos.x, pos.z, 0.32)) return false;
      all.push({
        x: pos.x, z: pos.z, yaw: pos.yaw, speed: waitT > 0 ? 0 : baseSpeed, baseSpeed, phase: ph,
        mode: 'walk', activity, wait: waitT, dodge: 0, side, shift: sh, flee: 0, ...makeLook(),
        path: { s, dir, long: L, yaw: heading(s, dir) }, along: al,
      });
      return true;
    };
    const waitT = activity === 'walk' && rnd() < 0.14 ? 1 + rnd() * 3.5 : 0;
    const ph = rnd() * PI * 2;
    if (!makeWalkerAt(shift, along, waitT, ph)) return false;
    // Occasional friend walking side-by-side in natural cadence offset
    if (rnd() < 0.20 && all.length < count && shift + 0.68 < 2.35) {
      makeWalkerAt(shift + 0.68, min(L - 0.5, max(0.5, along + (rnd() - 0.5) * 0.25)), waitT, ph + 1.8);
    }
    return true;
  }
  function spawn(me, immediate, dry = true) {
    if (racing && rnd() < 0.70 && spawnSpectatorCluster(me, immediate)) return;
    if (!racing && rnd() < 0.16 && spawnAtSpot(me, immediate, dry)) return;
    spawnWalker(me, immediate);
  }
  function nextStreet(p) {
    const { s, dir } = p.path, ex = dir > 0 ? s.bx : s.ax, ez = dir > 0 ? s.bz : s.az, yaw = p.path.yaw;
    const options = [];
    for (const o of roadGrid.near(ex, ez, 0.6)) {
      if (o === s || NO_WALK.test(o.type) || o.tunnel || o.w < 4) continue;
      const d = hypot(o.ax - ex, o.az - ez) < 0.6 ? 1 : hypot(o.bx - ex, o.bz - ez) < 0.6 ? -1 : 0;
      const L = segLen(o); if (!d || L < 2) continue;
      const turn = abs(wrap(heading(o, d) - yaw));
      options.push({ s: o, dir: d, long: L, yaw: heading(o, d), w: turn < 0.6 ? 3 : turn < 2.2 ? 1.2 : 0.2 });
    }
    if (!options.length) {
      p.side = -p.side;
      return { s, dir: -dir, long: segLen(s), yaw: heading(s, -dir) };
    }
    const total = options.reduce((n, o) => n + o.w, 0);
    let k = rnd() * total;
    const pick = options.find(o => (k -= o.w) < 0) ?? options[0];
    if (cos(pick.yaw - yaw) < 0) p.side = -p.side;
    return pick;
  }
  function fill(me, env = {}) {
    const dry = (env.wet ?? 0) <= 0.25 && (env.snow ?? 0) <= 0.25;
    for (let i = 0; i < count * 24 && all.length < count; i++) spawn(me, true, dry);
  }
  function clear() { all.length = 0; }
  function step(dt, me, vehicles = [], env = {}) {
    const dry = (env.wet ?? 0) <= 0.25 && (env.snow ?? 0) <= 0.25;
    const k6 = 1 - Math.exp(-6 * dt), k10 = 1 - Math.exp(-10 * dt);
    for (let i = all.length - 1; i >= 0; i--) {
      const p = all[i];
      if (hypot(p.x - me.x, p.z - me.z) > GONE || (p.mode === 'sit' && !dry) || (p.mode !== 'sit' && p.mode !== 'wait' && inRoad(p.x, p.z, 0.1))) all.splice(i, 1);
    }
    for (let i = 0; i < 6 && all.length < count; i++) spawn(me, false, dry);
    for (const p of all) {
      let threat = null, threatD = 12;
      for (const v of vehicles) {
        const dx = p.x - v.x, dz = p.z - v.z;
        if (abs(dx) + abs(dz) > 16) continue;
        const d = hypot(dx, dz), spd = v.v ?? abs(v.vx ?? 0);
        if (d < threatD && (spd > 3 || v.beacon || v.horn || d < v.spec.r + 2.4)) { threatD = d; threat = v; }
        if (p.mode === 'sit') continue;
        const minR = max(v.spec.r + 0.42, 0.9);
        if (d < minR) {
          const rx = cos(v.yaw), rz = -sin(v.yaw), side = dx * rx + dz * rz >= 0 ? 1 : -1;
          const push = minR - d + 0.15, nx = rx * side, nz = rz * side;
          if (clearWall(p.x + nx * push, p.z + nz * push, 0.25)) { p.x += nx * push; p.z += nz * push; }
          p.flee = 1.6;
        }
      }
      if (p.mode === 'sit' || p.mode === 'wait') {
        if (threat) p.headTarget = clampStep(wrap(atan2(threat.x - p.x, threat.z - p.z) - p.yaw), 0.72);
        else p.headTarget = p.headBias ?? 0;
        p.headYaw = (p.headYaw ?? 0) + (p.headTarget - (p.headYaw ?? 0)) * k6;
        p.phase += dt * 1.15;
        continue;
      }
      if (p.mode === 'spectate') {
        if (threat) p.headTarget = clampStep(wrap(atan2(threat.x - p.x, threat.z - p.z) - p.yaw), 0.72);
        else p.headTarget = p.headBias ?? 0;
        p.headYaw = (p.headYaw ?? 0) + (p.headTarget - (p.headYaw ?? 0)) * k6;
        p.phase += dt * (threat && threatD < 14 ? 6.5 : 2.3);
        continue;
      }
      p.flee = max(0, p.flee - dt);
      if (threat && threatD < 8.5) {
        const spd = threat.v ?? abs(threat.vx ?? 0);
        if (spd > 4 || threat.beacon || threat.horn || threatD < threat.spec.r + 2.2) p.flee = max(p.flee, 1.0);
      }
      if (p.wait > 0 && p.flee <= 0) {
        p.wait -= dt; p.speed = 0; p.phase += dt * 1.1;
        continue;
      }
      const rate = p.flee > 0 ? max(p.baseSpeed, 1.3) * 2.05 : p.baseSpeed;
      p.speed = rate;
      p.along += rate * dt;
      if (p.along >= p.path.long) {
        p.along -= p.path.long;
        p.path = nextStreet(p);
        p.along = min(p.along, p.path.long * 0.5);
        if (p.flee <= 0 && p.activity === 'walk' && rnd() < 0.20) p.wait = 1.2 + rnd() * 3.0;
      }
      const wantDodge = p.flee > 0 ? 0.52 : 0;
      p.dodge += (wantDodge - p.dodge) * k6;
      const goal = sidePos(p.path.s, p.path.dir, p.along, p.side, p.shift + p.dodge);
      if (clearWall(goal.x, goal.z, 0.34) && !inRoad(goal.x, goal.z, 0.15)) {
        const dx = goal.x - p.x, dz = goal.z - p.z;
        p.x = goal.x; p.z = goal.z;
        if (hypot(dx, dz) > 0.001) p.yaw += wrap(atan2(dx, dz) - p.yaw) * k10;
      } else {
        p.side = -p.side;
        p.path = { s: p.path.s, dir: -p.path.dir, long: p.path.long, yaw: heading(p.path.s, -p.path.dir) };
        p.along = max(0.2, p.path.long - p.along);
        p.wait = 0.2;
      }
      p.phase += rate * dt * 3.6;
    }
  }
  return { all, fill, clear, step };
}

export function makeCrowdGltfPool({ nearLimit = CHARACTER_DEFAULTS.nearLimit, nearDist = CHARACTER_DEFAULTS.nearDist } = {}) {
  const group = new THREE.Group();
  let assets = [], pool = [];
  const pedToSlot = new Map();
  let lastNow = 0;

  const dropSlot = slot => {
    group.remove(slot.inst.model);
    slot.inst.dispose();
  };
  function setAssets(list = []) {
    const next = Array.isArray(list) ? list.filter(Boolean) : [];
    const same = next.length === assets.length && next.every((a, i) => a === assets[i]);
    if (same) return;
    for (const slot of pool) dropSlot(slot);
    pool = [];
    pedToSlot.clear();
    assets = next;
  }
  function clearActive() {
    for (const slot of pool) {
      slot.inUse = false;
      slot.ped = null;
      slot.inst.model.visible = false;
    }
    pedToSlot.clear();
  }
  function poseFor(ped) {
    if ((ped.speed ?? 0) > 0.1) return ped.activity === 'jog' || ped.flee > 0 ? 'run' : 'walk';
    if (ped.mode === 'spectate') return 'cheer';
    if (ped.activity === 'phone') return 'phone';
    return 'idle';
  }
  function variantFor(ped) {
    return ((ped.shirt ?? 0) + (ped.skin ?? 0) + (ped.build ?? 0)) % assets.length;
  }
  function takeSlot(ped, idx) {
    let slot = pool.find(s => !s.inUse && s.assetIdx === idx);
    if (!slot) {
      if (pool.length < nearLimit) {
        const inst = createCharacterInstance(assets[idx], { phaseSeed: ((ped.phase ?? 0) / (PI * 2)) % 1 });
        group.add(inst.model);
        slot = { inst, assetIdx: idx, inUse: false, ped: null };
        pool.push(slot);
      } else {
        slot = pool.find(s => !s.inUse);
        if (!slot) return null;
        if (slot.assetIdx !== idx) {
          dropSlot(slot);
          const inst = createCharacterInstance(assets[idx], { phaseSeed: ((ped.phase ?? 0) / (PI * 2)) % 1 });
          group.add(inst.model);
          slot.inst = inst;
          slot.assetIdx = idx;
        }
      }
    }
    slot.inUse = true;
    slot.ped = ped;
    slot.inst.model.visible = true;
    pedToSlot.set(ped, slot);
    return slot;
  }
  function update(all, ground, eye, yaw, wet = 0, dt = 0, maxCount = Infinity) {
    if (!assets.length || nearLimit <= 0) {
      if (pedToSlot.size) clearActive();
      return pedToSlot;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const stepDt = dt > 0 ? min(0.1, dt) : (lastNow ? max(0, min(0.1, (now - lastNow) / 1000)) : 0);
    if (now) lastNow = now;
    const raining = wet > 0.25, fx = eye ? sin(yaw) : 0, fz = eye ? cos(yaw) : 1;
    const dist2Max = nearDist * nearDist, limit = min(nearLimit, maxCount);
    const chosen = [];
    for (const ped of all) {
      if (ped.mode === 'sit') continue; // procedural rig articulates seated legs cleanly; bundled animations.glb has no sit clip
      if (raining && (ped.umbrella ?? -1) >= 0) continue; // keep umbrellas on procedural hand alignment
      let d2 = 0;
      if (eye) {
        const dx = ped.x - eye.x, dz = ped.z - eye.z;
        if (dx * fx + dz * fz < -30) continue;
        d2 = dx * dx + dz * dz;
        if (d2 > dist2Max) continue;
      }
      chosen.push([d2, ped]);
    }
    chosen.sort((a, b) => a[0] - b[0]);
    if (chosen.length > limit) chosen.length = limit;
    const keep = new Set(chosen.map(c => c[1]));
    for (const slot of pool) {
      if (slot.inUse && !keep.has(slot.ped)) {
        pedToSlot.delete(slot.ped);
        slot.inUse = false;
        slot.ped = null;
        slot.inst.model.visible = false;
      }
    }
    for (const [, ped] of chosen) {
      const slot = pedToSlot.get(ped) ?? takeSlot(ped, variantFor(ped));
      if (!slot) continue;
      const [h] = ground(ped.x, ped.z), sc = ped.height ?? 1;
      slot.inst.model.position.set(ped.x, h, ped.z);
      slot.inst.model.rotation.set(0, ped.yaw ?? 0, 0);
      slot.inst.model.scale.setScalar(sc);
      slot.inst.update(poseFor(ped), stepDt, ped.speed ?? 0);
    }
    return pedToSlot;
  }
  function dispose() {
    for (const slot of pool) dropSlot(slot);
    pool = [];
    pedToSlot.clear();
  }
  return {
    group, setAssets, clearActive, update, dispose,
    get activeCount() { return pedToSlot.size; },
    get poolSize() { return pool.length; },
    get assetCount() { return assets.length; },
  };
}

/* ---------- articulated hierarchical FK instanced renderer ---------- */
// 17 draw calls dry / 18 in rain for up to 110 pedestrians combined; optionally upgrades nearby
// pedestrians to rigged/animated .glb characters while keeping InstancedMesh for distant crowds.
export function makePedestrianView(maxCount, opts = {}) {
  const g = getGeos(), m = getMats(), group = new THREE.Group();
  const make = (geo, mat, room = maxCount, shadow = true) => {
    const mesh = new THREE.InstancedMesh(geo, mat, room);
    mesh.frustumCulled = false; mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.count = 0;
    mesh.setColorAt(0, new THREE.Color(0xffffff)); group.add(mesh); return mesh;
  };
  const shadowM = make(g.shadow, m.shadow(), maxCount, false); shadowM.receiveShadow = false; shadowM.renderOrder = -2;
  const torsoM = make(g.torsoM, m.cloth(), maxCount, true);
  const torsoF = make(g.torsoF, m.cloth(), maxCount, true);
  const pelvisM = make(g.pelvisM, m.cloth(), maxCount, true);
  const pelvisF = make(g.pelvisF, m.cloth(), maxCount, true);
  const head = make(g.head, m.face(), maxCount, true);
  const hairS = make(g.shortHair, m.hair(), maxCount, false);
  const hairL = make(g.longHair, m.hair(), maxCount, false);
  const hairB = make(g.bunHair, m.hair(), maxCount, false);
  const hatCap = make(g.hatCap, m.cloth(), maxCount, false);
  const upperArm = make(g.upperArm, m.cloth(), maxCount * 2, false);
  const forearm = make(g.forearm, m.cloth(), maxCount * 2, false);
  const hand = make(g.hand, m.skin(), maxCount, false);
  const handR = make(g.handR, m.skin(), maxCount, false);
  const thigh = make(g.thigh, m.cloth(), maxCount * 2, true);
  const shin = make(g.shin, m.cloth(), maxCount * 2, true);
  const shoe = make(g.shoe, m.shoe(), maxCount * 2, true);
  const bag = make(g.bag, m.cloth(), maxCount, false);
  const phone = make(g.phone, m.phone(), maxCount, false);
  const flag = make(g.flag, m.flag(), maxCount, false);
  const glasses = make(g.glasses, m.glasses(), maxCount, false);
  const umbrella = make(g.umbrella, m.umbrella(), maxCount, false);

  const gltfPool = makeCrowdGltfPool({ nearLimit: opts.nearLimit, nearDist: opts.nearDist });
  group.add(gltfPool.group);
  let manualCrowd = Array.isArray(opts.characters);
  gltfPool.setAssets(manualCrowd ? opts.characters : loadedChars.crowd);
  const unsubscribe = onCharactersLoaded(chars => {
    if (!manualCrowd) gltfPool.setAssets(chars.crowd);
  });

  const rootM = new THREE.Matrix4(), bodyM = new THREE.Matrix4(), localM = new THREE.Matrix4(), uM = new THREE.Matrix4(), lM = new THREE.Matrix4(), eM = new THREE.Matrix4();
  const qRoot = new THREE.Quaternion(), qL = new THREE.Quaternion(), qTilt = new THREE.Quaternion(), eL = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), one = new THREE.Vector3(1, 1, 1), nrm = new THREE.Vector3(), upV = new THREE.Vector3(0, 1, 0);

  const footDrop = (hRx, kRx) => 0.41 * cos(hRx) + 0.42 * cos(hRx + kRx) + 0.09;
  const allMeshes = [shadowM, torsoM, torsoF, pelvisM, pelvisF, head, hairS, hairL, hairB, hatCap, upperArm, forearm, hand, handR, thigh, shin, shoe, bag, phone, flag, glasses, umbrella];
  const reset = () => { for (const mesh of allMeshes) mesh.count = 0; };
  function setCharacters(list) {
    if (list == null) { manualCrowd = false; gltfPool.setAssets(loadedChars.crowd); return; }
    manualCrowd = true;
    gltfPool.setAssets(Array.isArray(list) ? list : [list]);
  }
  async function loadCrowdCharacters(urls, loadOpts = {}) {
    const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
    const settled = await Promise.allSettled(list.map(u => loadCharacter(u, loadOpts)));
    const ok = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') ok.push(r.value);
      else console.warn('Could not load crowd character:', r.reason);
    }
    setCharacters(ok);
    return ok;
  }
  function draw(all, ground, eye, yaw, wet = 0, dt = 0) {
    reset();
    const raining = wet > 0.25, fx = eye ? sin(yaw) : 0, fz = eye ? cos(yaw) : 1;
    const visible = [];
    for (const ped of all) {
      if (visible.length >= maxCount) break;
      if (eye) {
        const dx = ped.x - eye.x, dz = ped.z - eye.z;
        if (dx * fx + dz * fz < -30 || dx * dx + dz * dz > 190 * 190) continue;
      }
      visible.push(ped);
    }
    const gltfActive = gltfPool.update(visible, ground, eye, yaw, wet, dt, maxCount);
    for (const ped of visible) {
      const [h, sx = 0, sz = 0] = ground(ped.x, ped.z), sc = ped.height ?? 1, isF = ped.build === 1;
      const moving = ped.speed > 0.1, jog = ped.activity === 'jog' || ped.flee > 0;

      // Ground contact shadow pinned neatly and aligned to pavement slope (shared by both GLB and procedural)
      const shK = shadowM.count++;
      nrm.set(-sx, 1, -sz).normalize();
      qL.setFromUnitVectors(upV, nrm).multiply(qTilt.setFromEuler(eL.set(0, ped.yaw, 0)));
      localM.compose(p.set(ped.x, h + 0.015, ped.z), qL, s.set(sc * (jog ? 1.15 : 1.0), 1, sc * (moving ? 1.2 : 1.0)));
      shadowM.setMatrixAt(shK, localM); shadowM.setColorAt(shK, WHITE_COL);
      if (gltfActive.has(ped)) continue;

      const shirtCol = SHIRTS[ped.shirt % SHIRTS.length], pantsCol = PANTS[ped.pants % PANTS.length];
      const skinCol = SKINS[ped.skin % SKINS.length], hairCol = HAIR[ped.hair % HAIR.length];
      const shoeCol = SHOES[(ped.shoe ?? 0) % SHOES.length];
      const specMode = ped.mode === 'spectate', sitMode = ped.mode === 'sit';
      const holdUmb = raining && (ped.umbrella ?? -1) >= 0 && !sitMode;
      const phoneWalk = ped.activity === 'phone' && !jog && !specMode && !holdUmb;
      const ph = ped.phase ?? 0;

      // Real articulated gait angles (hip swing, knee flexion, ankle roll, elbow bend, spine twist)
      let lHip = 0, rHip = 0, lKnee = 0.04, rKnee = 0.04, lAnk = 0, rAnk = 0;
      let lShX = 0, rShX = 0, lShZ = 0.07, rShZ = -0.07, lEl = -0.22, rEl = -0.22;
      let hipTwist = 0, torsoTwist = 0, torsoLean = 0, headPitch = 0, headYaw = ped.headYaw ?? (ped.headBias ?? 0);
      let breath = sin(ph * 0.8) * 0.006, stanceShift = 0;

      if (moving) {
        const amp = jog ? 0.62 : phoneWalk ? 0.28 : 0.42;
        const sA = sin(ph), cA = cos(ph);
        lHip = -sA * amp; rHip = sA * amp;
        // Knee bends sharply on swing leg forward recovery and cushions mid-stance
        lKnee = max(0.05, (cA > 0 ? cA * (jog ? 1.18 : 0.72) : -cA * 0.14) + (jog ? 0.22 : 0.03));
        rKnee = max(0.05, (-cA > 0 ? -cA * (jog ? 1.18 : 0.72) : cA * 0.14) + (jog ? 0.22 : 0.03));
        lAnk = clampStep(-lHip * 0.35 - lKnee * 0.32, 0.32);
        rAnk = clampStep(-rHip * 0.35 - rKnee * 0.32, 0.32);
        // Counter-swing arms & bent elbows
        const armAmp = jog ? 0.68 : 0.38;
        lShX = sA * armAmp; rShX = -sA * armAmp;
        lEl = jog ? -1.25 - max(0, sA) * 0.25 : -0.34 - max(0, -sA) * 0.28;
        rEl = jog ? -1.25 - max(0, -sA) * 0.25 : -0.34 - max(0, sA) * 0.28;
        hipTwist = sA * (jog ? 0.16 : 0.09);
        torsoTwist = -sA * (jog ? 0.20 : 0.11);
        torsoLean = jog ? 0.14 : phoneWalk ? 0.08 : 0.035;
        stanceShift = cA * 0.014;
      } else if (sitMode) {
        lHip = -1.48; rHip = -1.48; lKnee = 1.48; rKnee = 1.48; lAnk = -0.02; rAnk = -0.02;
        torsoLean = -0.06; lShX = -0.30; rShX = -0.30; lEl = -1.06; rEl = -1.06;
        headYaw = ped.headYaw ?? sin(ph * 0.35) * 0.22;
      } else if (specMode) {
        // Natural relaxed staggered stance + 5 distinct spectator animations!
        lHip = -0.06; rHip = 0.07; lKnee = 0.07; rKnee = 0.05;
        const ck = ped.cheerKind ?? 0;
        if (ck === 0) { // Clapping enthusiastically in front of chest
          const clap = abs(sin(ph * 2.2));
          lShX = -0.78; rShX = -0.78; lShZ = 0.24 - clap * 0.12; rShZ = -0.24 + clap * 0.12;
          lEl = -1.15; rEl = -1.15; torsoLean = 0.04;
        } else if (ck === 1) { // Single-arm fist pump / wave
          const pump = sin(ph * 1.9) * 0.38;
          lShX = -2.35 + pump; lShZ = 0.22; lEl = -0.52 - max(0, pump) * 0.4;
          rShX = -0.10; rShZ = -0.18; rEl = -0.55;
        } else if (ck === 2) { // Waving race pennant flag
          const wave = sin(ph * 2.4) * 0.32;
          rShX = -1.65; rShZ = -0.22 + wave; rEl = -0.45 + wave * 0.35;
          lShX = -0.05; lEl = -0.28;
        } else if (ck === 3) { // Filming / taking photo on smartphone
          rShX = -1.16; rShZ = -0.06; rEl = -0.96;
          lShX = -1.04; lShZ = 0.06; lEl = -1.02;
          headPitch = -0.06;
        } else { // Relaxed watching arms loosely folded near chest/waist
          lShX = -0.26; rShX = -0.26; lShZ = 0.06; rShZ = -0.06; lEl = -1.48; rEl = -1.48;
        }
        torsoTwist = sin(ph * 0.5) * 0.08 + headYaw * 0.25;
      } else {
        // Natural standing idle (weight shifted slightly onto one hip, gentle head scan & breathing)
        lHip = -0.04; rHip = 0.05; lKnee = 0.05; rKnee = 0.03;
        headYaw = ped.headYaw ?? sin(ph * 0.45) * 0.22;
        lShX = 0.04; rShX = -0.04; lEl = -0.26; rEl = -0.30;
        stanceShift = 0.025;
      }

      if (phoneWalk) {
        rShX = -0.60; rShZ = 0.08; rEl = -1.28;
        headPitch = 0.24;
      }
      if (holdUmb) {
        // Forearm tucked closer in front of right shoulder so canopy centers cleanly over the person
        rShX = -0.50; rShZ = 0.02; rEl = -1.20;
      }

      // Compute exact grounded hip elevation so stance shoe rests flush on pavement (or hips rest on bench seat)!
      const drop = sitMode ? 0.57 : max(footDrop(lHip, lKnee), footDrop(rHip, rKnee));
      qRoot.setFromEuler(eL.set(0, ped.yaw + hipTwist, 0, 'YXZ'));
      rootM.compose(p.set(ped.x, h + (sitMode ? 0.57 : (drop - 0.002) * sc), ped.z), qRoot, s.setScalar(sc));

      // Upper body root (pivots at hips with lean, twist, slight side shift)
      localM.compose(p.set(stanceShift, 0, 0), qL.setFromEuler(eL.set(torsoLean, torsoTwist, 0, 'YXZ')), one);
      bodyM.multiplyMatrices(rootM, localM);

      // Torso (male/broad vs female/slim sculpted geometry!) + dedicated trouser pelvis
      const tMesh = isF ? torsoF : torsoM;
      const tK = tMesh.count++;
      tMesh.setMatrixAt(tK, bodyM); tMesh.setColorAt(tK, shirtCol);

      const pMesh = isF ? pelvisF : pelvisM;
      const pK = pMesh.count++;
      pMesh.setMatrixAt(pK, rootM); pMesh.setColorAt(pK, pantsCol);

      // Backpack / shoulder bag
      if (ped.bag && bag.count < maxCount) {
        const bK = bag.count++;
        bag.setMatrixAt(bK, bodyM); bag.setColorAt(bK, BAGS[(ped.bagCol ?? 0) % BAGS.length]);
      }

      // Head + face texture + hair/cap + sunglasses (short natural neck!)
      const headK = head.count++;
      localM.compose(p.set(0, 0.495 + breath, 0), qL.setFromEuler(eL.set(headPitch, headYaw, 0, 'YXZ')), one);
      uM.multiplyMatrices(bodyM, localM);
      head.setMatrixAt(headK, uM); head.setColorAt(headK, skinCol);

      const hs = ped.hairStyle ?? 0;
      const hTarget = hs === 1 ? hairL : hs === 2 ? hairB : hs === 3 ? hatCap : hairS;
      const hK = hTarget.count++;
      hTarget.setMatrixAt(hK, uM);
      hTarget.setColorAt(hK, hs === 3 ? SHIRTS[(ped.shirt + 5) % SHIRTS.length] : hairCol);

      if (ped.glasses && !raining && glasses.count < maxCount) {
        const glK = glasses.count++;
        glasses.setMatrixAt(glK, uM); glasses.setColorAt(glK, WHITE_COL);
      }

      // Hierarchical articulated arms tucked smoothly below torso shoulder slope
      const shX = isF ? 0.162 : 0.186, shY = 0.422 + breath;
      const sleeveCol = ped.sleeve === 0 ? skinCol : shirtCol;
      const elIn = specMode && (ped.cheerKind ?? 0) === 4 ? 0.48 : holdUmb ? 0.22 : phoneWalk ? 0.28 : specMode && (ped.cheerKind ?? 0) === 0 ? 0.30 : specMode && (ped.cheerKind ?? 0) === 3 ? 0.24 : 0;
      const drawArm = (side, ax, az, elRx, elRy = 0) => {
        const aK = upperArm.count++;
        localM.compose(p.set(side * shX, shY, 0), qL.setFromEuler(eL.set(ax, 0, az, 'YXZ')), one);
        uM.multiplyMatrices(bodyM, localM);
        upperArm.setMatrixAt(aK, uM); upperArm.setColorAt(aK, shirtCol);

        localM.compose(p.set(0, -0.272, 0), qL.setFromEuler(eL.set(elRx, elRy, 0, 'YXZ')), one);
        lM.multiplyMatrices(uM, localM);
        forearm.setMatrixAt(aK, lM); forearm.setColorAt(aK, sleeveCol);
        forearm.count = aK + 1;

        localM.compose(p.set(0, -0.252, 0), qL.identity(), one);
        eM.multiplyMatrices(lM, localM);
        const hm = side === -1 ? handR : hand;
        const hi = hm.count++;
        hm.setMatrixAt(hi, eM); hm.setColorAt(hi, skinCol);
        return eM;
      };
      drawArm(1, lShX, lShZ, lEl, specMode && ((ped.cheerKind ?? 0) === 0 || (ped.cheerKind ?? 0) === 3 || (ped.cheerKind ?? 0) === 4) ? -elIn : 0);
      const rHandM = drawArm(-1, rShX, rShZ, rEl, elIn);

      // Hand-held props snapped directly into the right hand matrix!
      if (!holdUmb && (phoneWalk || (specMode && ped.cheerKind === 3)) && phone.count < maxCount) {
        const phK = phone.count++;
        localM.compose(p.set(0, -0.045, 0.03), qL.setFromEuler(eL.set(-0.95, 0, 0)), one);
        uM.multiplyMatrices(rHandM, localM);
        phone.setMatrixAt(phK, uM); phone.setColorAt(phK, WHITE_COL);
      } else if (!holdUmb && specMode && ped.cheerKind === 2 && flag.count < maxCount) {
        const flK = flag.count++;
        p.setFromMatrixPosition(rHandM);
        localM.compose(p, qL.setFromEuler(eL.set(0.10, ped.yaw + 0.25, -0.22 + sin(ph * 2.4) * 0.24, 'YXZ')), s.setScalar(sc));
        flag.setMatrixAt(flK, localM); flag.setColorAt(flK, FLAGS[(ped.flagCol ?? 0) % FLAGS.length]);
      }
      if (holdUmb && umbrella.count < maxCount) {
        const uK = umbrella.count++;
        p.setFromMatrixPosition(rHandM);
        p.y -= 0.02 * sc;
        localM.compose(p, qL.setFromEuler(eL.set(0.06, ped.yaw, -0.04, 'YXZ')), s.setScalar(sc));
        umbrella.setMatrixAt(uK, localM); umbrella.setColorAt(uK, UMBRELLAS[ped.umbrella % UMBRELLAS.length]);
      }

      // Hierarchical articulated legs (hip -> thigh -> knee -> shin -> ankle -> shoe)
      const hipX = isF ? 0.088 : 0.094;
      const drawLeg = (side, hx, kx, ax) => {
        const legK = thigh.count++;
        localM.compose(p.set(side * hipX, -0.02, 0), qL.setFromEuler(eL.set(hx, 0, side * 0.01)), one);
        uM.multiplyMatrices(rootM, localM);
        thigh.setMatrixAt(legK, uM); thigh.setColorAt(legK, pantsCol);

        localM.compose(p.set(0, -0.40, 0), qL.setFromEuler(eL.set(kx, 0, 0)), one);
        lM.multiplyMatrices(uM, localM);
        shin.setMatrixAt(legK, lM); shin.setColorAt(legK, pantsCol);

        localM.compose(p.set(0, -0.415, 0), qL.setFromEuler(eL.set(ax, side * 0.06, 0)), one);
        eM.multiplyMatrices(lM, localM);
        shoe.setMatrixAt(legK, eM); shoe.setColorAt(legK, shoeCol);
        shin.count = shoe.count = legK + 1;
      };
      drawLeg(1, lHip, lKnee, lAnk);
      drawLeg(-1, rHip, rKnee, rAnk);
    }
    for (const mesh of allMeshes) {
      mesh.visible = mesh.count > 0;
      if (mesh.count > 0) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
    }
  }
  function dispose() {
    unsubscribe();
    gltfPool.dispose();
  }
  return {
    group, draw, setCharacters, loadCharacters: loadCrowdCharacters, dispose,
    get activeGltfCount() { return gltfPool.activeCount; },
  };
}

function buildHumanRig(opts = {}) {
  const g = getGeos(), m = getMats(), group = new THREE.Group();
  group.visible = false;
  const jacket = m.cloth(); jacket.color.setHex(opts.shirt ?? 0x2e3542);
  const jeans = m.cloth(); jeans.color.setHex(opts.pants ?? 0x2a3b52);
  const skin = m.skin(); skin.color.setHex(opts.skin ?? 0xdca57c);
  const face = m.face(); face.color.setHex(opts.skin ?? 0xdca57c);
  const hair = m.hair(); hair.color.setHex(opts.hair ?? 0x1f1814);
  const shoeMat = m.shoe(); shoeMat.color.setHex(0x202328);

  const shadow = new THREE.Mesh(g.shadow, m.shadow());
  shadow.position.y = 0.016; shadow.renderOrder = -2;
  const rig = new THREE.Group();
  const body = new THREE.Group();
  const torso = new THREE.Mesh(g.torsoM, jacket); torso.castShadow = torso.receiveShadow = true;
  const pelvis = new THREE.Mesh(g.pelvisM, jeans); pelvis.castShadow = pelvis.receiveShadow = true;

  const headPivot = new THREE.Group(); headPivot.position.set(0, 0.495, 0);
  const head = new THREE.Mesh(g.head, face); head.castShadow = head.receiveShadow = true;
  const topHair = new THREE.Mesh(g.shortHair, hair);
  headPivot.add(head, topHair);
  body.add(torso, headPivot);

  let policeCap = null, policeBadge = null, collarW = null, tie = null;
  if (opts.playerTrim) {
    const trim = m.solid(0xc81e24), white = m.solid(0xe4e8ee), beltMat = m.solid(0x1b1e23), zipMat = m.metal();
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.34, 0.022), trim);
    stripe.position.set(0.095, 0.285, 0.130); stripe.rotation.x = -0.07;
    const stripeW = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.34, 0.022), white);
    stripeW.position.set(0.119, 0.285, 0.128); stripeW.rotation.x = -0.07;
    const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.41, 0.022), zipMat);
    zipper.position.set(0, 0.275, 0.134); zipper.rotation.x = -0.07;
    const stripeB = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.35, 0.022), trim);
    stripeB.position.set(0.095, 0.285, -0.118); stripeB.rotation.x = 0.05;
    const backYoke = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.036, 0.024), trim);
    backYoke.position.set(0, 0.398, -0.122);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.088, 0.046, 14, 1, true), trim);
    collar.position.set(0, 0.514, 0);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.158, 0.034, 14), beltMat);
    belt.position.set(0, 0.048, 0); belt.scale.set(1.04, 1, 0.72);
    body.add(stripe, stripeW, zipper, stripeB, backYoke, collar);
    rig.add(belt);
  } else {
    const whiteMat = m.solid(0xebeef2), tieMat = m.solid(0x12151a), metalMat = m.metal();
    collarW = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.042, 0.024), whiteMat);
    collarW.position.set(0, 0.495, 0.084); collarW.visible = false;
    tie = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.22, 0.018), tieMat);
    tie.position.set(0, 0.37, 0.136); tie.rotation.x = -0.07; tie.visible = false;
    policeCap = new THREE.Mesh(g.policeCap, jacket); policeCap.visible = false;
    policeBadge = new THREE.Mesh(g.policeBadge, metalMat);
    policeBadge.position.set(0, 0.24, 0.118); policeBadge.rotation.x = -0.14; policeBadge.visible = false;
    headPivot.add(policeCap, policeBadge);
    body.add(collarW, tie);
  }

  const makeArm = side => {
    const sh = new THREE.Group(); sh.position.set(side * 0.186, 0.422, 0);
    const ua = new THREE.Mesh(g.upperArm, jacket); ua.castShadow = true;
    const el = new THREE.Group(); el.position.set(0, -0.272, 0);
    const fa = new THREE.Mesh(g.forearm, jacket); fa.castShadow = true;
    const ha = new THREE.Mesh(side === -1 ? g.handR : g.hand, skin); ha.position.set(0, -0.252, 0);
    el.add(fa, ha); sh.add(ua, el); body.add(sh);
    return { sh, el };
  };
  const makeLeg = side => {
    const hip = new THREE.Group(); hip.position.set(side * 0.094, -0.02, 0);
    const th = new THREE.Mesh(g.thigh, jeans); th.castShadow = th.receiveShadow = true;
    const kn = new THREE.Group(); kn.position.set(0, -0.40, 0);
    const sh = new THREE.Mesh(g.shin, jeans); sh.castShadow = sh.receiveShadow = true;
    const ak = new THREE.Group(); ak.position.set(0, -0.415, 0);
    const so = new THREE.Mesh(g.shoe, shoeMat); so.castShadow = so.receiveShadow = true;
    ak.add(so); kn.add(sh, ak); th.add(kn); hip.add(th); rig.add(hip);
    return { hip, kn, ak };
  };
  const armL = makeArm(1), armR = makeArm(-1);
  const legL = makeLeg(1), legR = makeLeg(-1);
  rig.add(pelvis, body);
  group.add(shadow, rig);

  const footDrop = (hRx, kRx) => 0.41 * cos(hRx) + 0.42 * cos(hRx + kRx) + 0.09;
  const roleKey = opts.role ?? (opts.playerTrim ? 'player' : 'driver');
  let activeGltf = null, manualAsset = false, lastPolice = false, lastNow = 0;

  const attachAsset = asset => {
    if (activeGltf && activeGltf.asset === asset) return;
    if (activeGltf) {
      group.remove(activeGltf.model);
      activeGltf.dispose();
      activeGltf = null;
    }
    if (!asset) {
      rig.visible = true;
      return;
    }
    activeGltf = createCharacterInstance(asset);
    group.add(activeGltf.model);
    rig.visible = false;
  };
  const syncAutoAsset = () => {
    if (manualAsset) return;
    const desired = roleKey === 'driver' && lastPolice
      ? (loadedChars.police ?? loadedChars.driver)
      : roleKey === 'police'
        ? (loadedChars.police ?? loadedChars.driver)
        : loadedChars[roleKey];
    attachAsset(desired ?? null);
  };
  if (opts.character) {
    manualAsset = true;
    attachAsset(opts.character);
  } else {
    syncAutoAsset();
  }
  const unsubscribe = onCharactersLoaded(() => syncAutoAsset());

  function setCharacter(asset) {
    if (asset === undefined) { manualAsset = false; syncAutoAsset(); return; }
    manualAsset = true;
    attachAsset(asset ?? null);
  }
  async function loadRigCharacter(src, loadOpts = {}) {
    const asset = await loadCharacter(src, loadOpts);
    setCharacter(asset);
    return asset;
  }
  function setLook({ shirt, pants, skinCol, hairCol, police = false }) {
    jacket.color.setHex(shirt); jeans.color.setHex(pants);
    skin.color.setHex(skinCol); face.color.setHex(skinCol); hair.color.setHex(hairCol);
    topHair.visible = !police;
    if (policeCap) policeCap.visible = policeBadge.visible = collarW.visible = tie.visible = police;
    lastPolice = !!police;
    syncAutoAsset();
  }
  function update(st, yGround, dt = 0) {
    if (!st) { group.visible = false; lastNow = 0; return; }
    group.visible = true;
    const pose = st.pose ?? 'walk', amt = max(0, min(1, st.poseAmt ?? 0));
    const yOff = st.yOffset ?? 0, sc = st.scale ?? 1;
    const spd = st.speed ?? 0, moving = spd > 0.12, sprint = st.sprinting && moving;
    const ph = st.phase ?? 0, sA = sin(ph), cA = cos(ph);

    group.position.set(st.x, yGround + yOff, st.z);
    group.rotation.set(0, st.yaw, 0);
    shadow.position.y = -yOff + 0.016;
    const airScale = max(0.45, 1 - yOff * 0.42);
    shadow.scale.set((sprint ? 1.18 : 1.0) * airScale, 1, (moving ? 1.2 : 1.0) * airScale);

    if (activeGltf) {
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      const stepDt = dt > 0 ? min(0.1, dt) : (lastNow ? max(0, min(0.1, (now - lastNow) / 1000)) : 0);
      if (now) lastNow = now;
      const key = (pose === 'jump' || pose === 'land' || pose === 'grab' || pose === 'stumble')
        ? pose
        : moving ? (sprint ? 'run' : 'walk') : 'idle';
      activeGltf.model.position.set(0, 0, 0);
      activeGltf.model.rotation.set(st.tiltX ?? 0, 0, st.tiltZ ?? 0);
      activeGltf.model.scale.setScalar(sc);
      activeGltf.update(key, stepDt, spd);
      return;
    }

    let lHip, rHip, lKnee, rKnee, lAnk, rAnk;
    let alShX, alShZ, alElX, arShX, arShZ, arElX;
    let bodyX = 0, bodyY = 0, bodyZ = 0, headY = 0, dropAdj = 0;

    if (pose === 'jump') {
      // Airborne tuck-and-balance pose when leaping out of or vaulting into a vehicle.
      lHip = -0.62; rHip = -0.96; lKnee = 0.96; rKnee = 1.24; lAnk = 0.24; rAnk = 0.26;
      alShX = -1.18; alShZ = 0.56; alElX = -0.58;
      arShX = -0.78; arShZ = -0.56; arElX = -0.62;
      bodyX = 0.28; bodyY = -0.10;
      dropAdj = -0.06;
    } else if (pose === 'land') {
      // Athletic crouch absorbing landing impact (amt: 0 -> 1 -> 0).
      lHip = -0.64 * amt; rHip = -0.58 * amt;
      lKnee = 0.06 + 1.08 * amt; rKnee = 0.06 + 1.02 * amt;
      lAnk = -0.32 * amt; rAnk = -0.30 * amt;
      alShX = -0.72 * amt; alShZ = 0.12 + 0.34 * amt; alElX = -0.52 * amt;
      arShX = -0.64 * amt; arShZ = -0.12 - 0.34 * amt; arElX = -0.52 * amt;
      bodyX = 0.42 * amt;
      dropAdj = -0.03;
    } else if (pose === 'grab') {
      // Reaches in to yank the door/driver, twists shoulders back forcefully (mirrored for left-hand traffic).
      const side = st.side ?? 1, pull = sin(amt * PI);
      lHip = -0.26; rHip = 0.24; lKnee = 0.34; rKnee = 0.16; lAnk = -0.08; rAnk = -0.06;
      const leadX = -1.48 + amt * 0.58, leadEl = -0.18 - amt * 1.05;
      const trailX = -0.95 + pull * 0.35, trailEl = -0.45 - pull * 0.5;
      if (side >= 0) {
        alShX = leadX; alShZ = 0.18; alElX = leadEl;
        arShX = trailX; arShZ = -0.32; arElX = trailEl;
      } else {
        arShX = leadX; arShZ = -0.18; arElX = leadEl;
        alShX = trailX; alShZ = 0.32; alElX = trailEl;
      }
      bodyX = 0.24; bodyY = (0.36 - amt * 0.78) * side;
      headY = -bodyY * 0.45;
    } else if (pose === 'stumble') {
      // Pulled-out driver flailing sideways and catching their balance.
      const fl = sin(ph * 2.2) * (1 - amt * 0.5);
      lHip = -0.38 - fl * 0.35; rHip = 0.26 + fl * 0.35;
      lKnee = 0.58 + max(0, -fl) * 0.45; rKnee = 0.42 + max(0, fl) * 0.45;
      lAnk = 0.08; rAnk = 0.06;
      alShX = -1.65 + fl * 0.45; alShZ = 0.58; alElX = -0.42;
      arShX = -1.45 - fl * 0.45; arShZ = -0.58; arElX = -0.48;
      bodyX = -0.26 + amt * 0.48; bodyZ = fl * 0.20;
    } else {
      const amp = sprint ? 0.64 : moving ? 0.44 : 0;
      lHip = -sA * amp; rHip = sA * amp;
      lKnee = moving ? max(0.05, (cA > 0 ? cA * (sprint ? 1.15 : 0.72) : -cA * 0.14) + (sprint ? 0.22 : 0.04)) : 0.05;
      rKnee = moving ? max(0.05, (-cA > 0 ? -cA * (sprint ? 1.15 : 0.72) : cA * 0.14) + (sprint ? 0.22 : 0.04)) : 0.04;
      lAnk = moving ? clampStep(-lHip * 0.35 - lKnee * 0.32, 0.32) : 0;
      rAnk = moving ? clampStep(-rHip * 0.35 - rKnee * 0.32, 0.32) : 0;
      const armAmp = sprint ? 0.72 : moving ? 0.40 : 0;
      alShX = sA * armAmp; alShZ = 0.07; alElX = sprint ? -1.25 - max(0, sA) * 0.25 : moving ? -0.34 - max(0, -sA) * 0.26 : -0.26;
      arShX = -sA * armAmp; arShZ = -0.07; arElX = sprint ? -1.25 - max(0, -sA) * 0.25 : moving ? -0.34 - max(0, sA) * 0.26 : -0.28;
      bodyX = sprint ? 0.16 : moving ? 0.04 : 0;
      bodyY = moving ? -sA * (sprint ? 0.18 : 0.10) : 0;
      headY = moving ? 0 : sin(ph * 0.5) * 0.16;
    }

    legL.hip.rotation.set(lHip, 0, 0.01); legL.kn.rotation.set(lKnee, 0, 0); legL.ak.rotation.set(lAnk, 0.05, 0);
    legR.hip.rotation.set(rHip, 0, -0.01); legR.kn.rotation.set(rKnee, 0, 0); legR.ak.rotation.set(rAnk, -0.05, 0);
    armL.sh.rotation.set(alShX, 0, alShZ); armL.el.rotation.set(alElX, 0, 0);
    armR.sh.rotation.set(arShX, 0, arShZ); armR.el.rotation.set(arElX, 0, 0);

    const drop = max(footDrop(lHip, lKnee), footDrop(rHip, rKnee));
    rig.scale.setScalar(sc);
    rig.position.y = (drop + dropAdj - 0.002) * sc;
    rig.rotation.set(st.tiltX ?? 0, 0, st.tiltZ ?? 0);
    body.rotation.set(bodyX, bodyY, bodyZ);
    headPivot.rotation.set(0, headY, 0);
  }
  function dispose() {
    unsubscribe();
    attachAsset(null);
  }
  return {
    group, update, setLook, setCharacter, loadCharacter: loadRigCharacter, dispose,
    get usingGltf() { return !!activeGltf; },
    get activeClip() { return activeGltf?.activeClip ?? null; },
  };
}

// Single articulated street-racer avatar for deboarding, jumping, walking/sprinting, and snatching vehicles.
export const makePlayerAvatar = (opts = {}) => buildHumanRig({ playerTrim: true, role: 'player', ...opts });
// Reusable articulated NPC driver pulled onto the street during vehicle snatching.
export const makeEjectedDriver = (opts = {}) => buildHumanRig({ playerTrim: false, role: 'driver', shirt: 0x4c6078, pants: 0x2a2f38, ...opts });
export function driverLook(seed = 0.42, police = false) {
  return {
    shirt: police ? 0x1a2c4a : SHIRTS[floor(seatSeed(seed + 0.17, 0) * SHIRTS.length)].getHex(),
    pants: police ? 0x142033 : PANTS[floor(seatSeed(seed + 0.41, 0) * PANTS.length)].getHex(),
    skinCol: SKINS[floor(seatSeed(seed + 0.31, 0) * SKINS.length)].getHex(),
    hairCol: police ? 0x122038 : HAIR[floor(seatSeed(seed + 0.53, 0) * HAIR.length)].getHex(),
    police: !!police,
  };
}
