// Pedestrians on town pavements and drivers/passengers inside vehicles.
// Pure procedural geometry drawn with InstancedMesh so hundreds of people take only a few draw calls.
import * as THREE from 'three';

const { abs, min, max, hypot, sin, cos, atan2, PI, floor } = Math;

const NEAR = 18, FAR = 175, GONE = 215; // metres from the player
const NO_WALK = /^(motorway|trunk|service)/;

const SKINS = [0xf2cfb3, 0xe8bc98, 0xd8a075, 0xbc8258, 0x945f3d, 0x674128].map(c => new THREE.Color(c));
const SHIRTS = [0x2b4560, 0x7c2d2d, 0x355c47, 0xd8d3c8, 0x5c4f42, 0x3a4a63, 0xb8643a, 0x26292e, 0x4e6782, 0x8f7a58, 0x6b3e52, 0xc7923e].map(c => new THREE.Color(c));
const PANTS = [0x262e3d, 0x1f2226, 0x3c4d63, 0x5b5246, 0x2f3b36, 0x44484f].map(c => new THREE.Color(c));
const HAIR = [0x1c1714, 0x3a281d, 0x5c3d28, 0x8a643d, 0x7f7c78, 0x2b2421, 0x6e2e20, 0x223650].map(c => new THREE.Color(c));
const UMBRELLAS = [0x1d232b, 0x7f1d1d, 0x1e3a5f, 0x234d37, 0xb8860b, 0x3c3744].map(c => new THREE.Color(c));

// Seat layouts in vehicle local metres (+Z forward, +Y up, +X left).
// role: 'driver' (mirrored when driving on the left), 'front' (opposite driver), 'pass' (fixed), 'pillion' (straddling legs).
export const SEATS = {
  sports: [
    { x: 0.35, y: 0.44, z: -0.18, s: 0.88, role: 'driver' },
    { x: -0.35, y: 0.44, z: -0.18, s: 0.88, role: 'front', p: 0.55 },
  ],
  hatchback: [
    { x: 0.33, y: 0.74, z: 0.14, s: 0.94, role: 'driver' },
    { x: -0.33, y: 0.74, z: 0.14, s: 0.94, role: 'front', p: 0.65 },
    { x: -0.30, y: 0.74, z: -0.68, s: 0.92, role: 'pass', p: 0.45 },
    { x: 0.30, y: 0.74, z: -0.68, s: 0.92, role: 'pass', p: 0.25 },
  ],
  sedan: [
    { x: 0.33, y: 0.60, z: 0.08, s: 0.90, role: 'driver' },
    { x: -0.33, y: 0.60, z: 0.08, s: 0.90, role: 'front', p: 0.65 },
    { x: -0.31, y: 0.60, z: -0.78, s: 0.88, role: 'pass', p: 0.45 },
    { x: 0.31, y: 0.60, z: -0.78, s: 0.88, role: 'pass', p: 0.30 },
  ],
  suv: [
    { x: 0.40, y: 0.78, z: 0.25, s: 0.96, role: 'driver' },
    { x: -0.40, y: 0.78, z: 0.25, s: 0.96, role: 'front', p: 0.70 },
    { x: -0.40, y: 0.78, z: -0.72, s: 0.94, role: 'pass', p: 0.50 },
    { x: 0.40, y: 0.78, z: -0.72, s: 0.94, role: 'pass', p: 0.35 },
  ],
  van: [
    { x: 0.33, y: 1.00, z: 0.78, s: 0.94, role: 'driver' },
    { x: -0.33, y: 1.00, z: 0.78, s: 0.94, role: 'front', p: 0.75 },
    { x: -0.32, y: 1.00, z: -0.18, s: 0.93, role: 'pass', p: 0.60 },
    { x: 0.32, y: 1.00, z: -0.18, s: 0.93, role: 'pass', p: 0.50 },
    { x: 0.0, y: 1.00, z: -0.95, s: 0.93, role: 'pass', p: 0.40 },
  ],
  // Rickshaw, scooter and motorcycle already have Rocketbox drivers in rider_*.glb.
  rickshaw: [
    { x: -0.27, y: 0.76, z: -0.68, s: 0.94, role: 'pillion', p: 0.85 },
    { x: 0.27, y: 0.76, z: -0.68, s: 0.94, role: 'pillion', p: 0.55 },
  ],
  scooter: [
    { x: 0, y: 0.77, z: -0.57, s: 0.92, role: 'pillion', p: 0.45 },
  ],
  motorcycle: [
    { x: 0, y: 0.80, z: -0.60, s: 0.92, role: 'pillion', p: 0.40 },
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

/* ---------- geometry helpers ---------- */
function mergeParts(list) {
  let verts = 0, indices = 0;
  const parts = list.map(([geo, tint = 1, mat]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (mat) g.applyMatrix4(mat);
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    verts += count; indices += count;
    return [g, tint];
  });
  const pos = new Float32Array(verts * 3), norm = new Float32Array(verts * 3), col = new Float32Array(verts * 3);
  let at = 0;
  for (const [g, tint] of parts) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = tint;
    pos.set(p, at * 3); norm.set(n, at * 3);
    for (let i = 0; i < p.length / 3; i++) {
      const k = (at + i) * 3;
      col[k] = col[k + 1] = col[k + 2] = c;
    }
    at += p.length / 3; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
const xform = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

let sharedGeos = null;
function getGeos() {
  if (sharedGeos) return sharedGeos;
  // Torso pivot at hip height (y = 0 in torso local space -> placed at 0.88 m standing).
  const torso = mergeParts([
    [new THREE.CylinderGeometry(0.195, 0.148, 0.44, 9), 1.0, xform(0, 0.28, 0, 0, 0, 0, 1.02, 1, 0.68)], // chest & waist
    [new THREE.CylinderGeometry(0.155, 0.165, 0.12, 9), 0.90, xform(0, 0.05, 0, 0, 0, 0, 0.98, 1, 0.68)], // jacket hem / pelvis
    [new THREE.SphereGeometry(0.19, 9, 6), 1.04, xform(0, 0.48, 0, 0, 0, 0, 1.05, 0.36, 0.68)], // shoulders
  ]);
  const head = mergeParts([
    [new THREE.CylinderGeometry(0.058, 0.066, 0.10, 7), 0.92, xform(0, 0.03, 0)], // neck
    [new THREE.SphereGeometry(0.108, 10, 8), 1.0, xform(0, 0.15, 0.005, 0, 0, 0, 0.92, 1.08, 1.0)], // cranium
    [new THREE.BoxGeometry(0.032, 0.042, 0.036), 0.96, xform(0, 0.14, 0.102)], // nose silhouette
  ]);
  const hair = mergeParts([
    [new THREE.SphereGeometry(0.114, 10, 7, 0, PI * 2, 0, PI * 0.62), 1.0, xform(0, 0.162, -0.008, -0.14, 0, 0, 0.96, 1.08, 1.06)],
  ]);
  const arm = mergeParts([
    [new THREE.SphereGeometry(0.062, 7, 5), 1.0, xform(0, -0.01, 0)], // shoulder cap
    [new THREE.CylinderGeometry(0.054, 0.044, 0.28, 7), 0.96, xform(0, -0.15, 0)], // upper arm
    [new THREE.CylinderGeometry(0.043, 0.034, 0.26, 7), 0.92, xform(0, -0.37, 0.045, -0.34, 0, 0)], // bent forearm
  ]);
  const leg = mergeParts([
    [new THREE.CylinderGeometry(0.076, 0.058, 0.42, 7), 1.0, xform(0, -0.21, 0)], // thigh
    [new THREE.CylinderGeometry(0.056, 0.046, 0.40, 7), 0.93, xform(0, -0.60, 0)], // calf
    [new THREE.BoxGeometry(0.095, 0.072, 0.22), 0.25, xform(0, -0.84, 0.048)], // dark shoe
  ]);
  const umbrella = mergeParts([
    [new THREE.CylinderGeometry(0.012, 0.012, 0.86, 5), 0.25, xform(0, -0.34, 0)], // shaft reaches down into hand
    [new THREE.SphereGeometry(0.56, 10, 6, 0, PI * 2, 0, PI * 0.42), 1.0, xform(0, -0.04, 0, 0, 0, 0, 1, 0.56, 1)], // dome
  ]);
  // Seated figure parts (pivot at seat cushion y = 0).
  const seatedTorso = mergeParts([
    [new THREE.CylinderGeometry(0.185, 0.148, 0.40, 8), 1.0, xform(0, 0.22, -0.02, -0.08, 0, 0, 1.02, 1, 0.68)], // upright back/chest
    [new THREE.SphereGeometry(0.185, 8, 5), 1.02, xform(0, 0.40, -0.03, 0, 0, 0, 1.04, 0.34, 0.68)], // shoulders
    [new THREE.CylinderGeometry(0.05, 0.04, 0.30, 6), 0.92, xform(0.19, 0.30, 0.11, -1.05, 0, 0.15)], // left arm reaching forward
    [new THREE.CylinderGeometry(0.05, 0.04, 0.30, 6), 0.92, xform(-0.19, 0.30, 0.11, -1.05, 0, -0.15)], // right arm reaching forward
  ]);
  const seatedLegs = mergeParts([
    [new THREE.CylinderGeometry(0.072, 0.058, 0.28, 6), 1.0, xform(0.135, 0.04, 0.11, 1.38, 0.14, 0)], // left thigh
    [new THREE.CylinderGeometry(0.072, 0.058, 0.28, 6), 1.0, xform(-0.135, 0.04, 0.11, 1.38, -0.14, 0)], // right thigh
    [new THREE.CylinderGeometry(0.056, 0.044, 0.34, 6), 0.92, xform(0.17, -0.15, 0.20, -0.18, 0, 0)], // left calf tucked to rear peg
    [new THREE.CylinderGeometry(0.056, 0.044, 0.34, 6), 0.92, xform(-0.17, -0.15, 0.20, -0.18, 0, 0)], // right calf tucked to rear peg
  ]);
  const helmet = mergeParts([
    [new THREE.SphereGeometry(0.124, 10, 8), 1.0, xform(0, 0, 0, 0, 0, 0, 0.96, 1.04, 1.08)],
    [new THREE.BoxGeometry(0.17, 0.062, 0.06), 0.12, xform(0, 0.012, 0.108)], // dark visor
  ]);
  sharedGeos = { torso, head, hair, arm, leg, umbrella, seatedTorso, seatedLegs, helmet };
  return sharedGeos;
}

const matCloth = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.02 });
const matSkin = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0 });
const matHair = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.04 });
const matUmbrella = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05, side: THREE.DoubleSide });

// Attaches sculpted driver + passengers directly onto a hero/rival/police vehicle group.
export function addOccupants(parent, spec, { left = false, police = false, racer = false, seed = 0.42 } = {}) {
  const layout = SEATS[spec.id]; if (!layout) return;
  const g = getGeos(), group = new THREE.Group();
  const flip = left ? -1 : 1;
  layout.forEach((seat, i) => {
    const isDriver = seat.role === 'driver';
    if (police && seat.role === 'pass') return; // two uniformed officers up front
    if (!isDriver && !police && racer && spec.id === 'sports' && i > 0) return; // solo driver in sports racer
    if (!isDriver && !police && seatSeed(seed, i) > (seat.p ?? 1) + (racer ? 0.1 : 0)) return;
    const x = seat.role === 'driver' || seat.role === 'front' ? seat.x * flip : seat.x;
    const holder = new THREE.Group(); holder.position.set(x, seat.y, seat.z); holder.scale.setScalar(seat.s ?? 1);
    const shirtCol = police ? 0x1a2c4d : racer && isDriver ? (seed < 0.5 ? 0xd9dee3 : 0x2b323d) : SHIRTS[floor(seatSeed(seed + 0.17, i) * SHIRTS.length)].getHex();
    const skinCol = SKINS[floor(seatSeed(seed + 0.31, i) * SKINS.length)].getHex();
    const hairCol = police ? 0x101c33 : racer && isDriver ? (i % 2 ? 0xd92626 : 0xf0f2f5) : HAIR[floor(seatSeed(seed + 0.53, i) * HAIR.length)].getHex();
    const sMat = matCloth(); sMat.color.setHex(shirtCol);
    const kMat = matSkin(); kMat.color.setHex(skinCol);
    const hMat = matHair(); hMat.color.setHex(hairCol);
    const torso = new THREE.Mesh(g.seatedTorso, sMat);
    const head = new THREE.Mesh(g.head, kMat); head.position.y = 0.42;
    const top = new THREE.Mesh(racer && isDriver ? g.helmet : g.hair, hMat);
    top.position.y = racer && isDriver ? 0.57 : 0.42;
    holder.add(torso, head, top);
    if (seat.role === 'pillion') {
      const pMat = matCloth(); pMat.color.setHex(PANTS[floor(seatSeed(seed + 0.71, i) * PANTS.length)].getHex());
      holder.add(new THREE.Mesh(g.seatedLegs, pMat));
    }
    group.add(holder);
  });
  parent.add(group);
  return group;
}

// Shared InstancedMesh renderer for drivers & passengers across the entire traffic fleet (4 draw calls total).
export function makeOccupantFleet(maxCount) {
  const g = getGeos(), group = new THREE.Group();
  const make = (geo, mat) => {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.frustumCulled = false; m.count = 0; m.setColorAt(0, new THREE.Color(0xffffff));
    group.add(m); return m;
  };
  const torso = make(g.seatedTorso, matCloth());
  const head = make(g.head, matSkin());
  const hair = make(g.hair, matHair());
  const legs = make(g.seatedLegs, matCloth());
  const tmp = new THREE.Matrix4(), local = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
  const reset = () => { torso.count = head.count = hair.count = legs.count = 0; };
  function addVehicle(baseMatrix, spec, look, left) {
    const layout = SEATS[spec.id]; if (!layout) return;
    const flip = left ? -1 : 1;
    for (let i = 0; i < layout.length; i++) {
      const seat = layout[i];
      if (seat.role !== 'driver' && seatSeed(look, i) > (seat.p ?? 1)) continue;
      if (torso.count >= maxCount) return;
      const sx = seat.role === 'driver' || seat.role === 'front' ? seat.x * flip : seat.x, sc = seat.s ?? 1;
      const k = torso.count++;
      local.compose(pos.set(sx, seat.y, seat.z), q, one.setScalar(sc));
      tmp.multiplyMatrices(baseMatrix, local);
      torso.setMatrixAt(k, tmp);
      torso.setColorAt(k, SHIRTS[floor(seatSeed(look + 0.13, i) * SHIRTS.length)]);
      if (seat.role === 'pillion' && legs.count < maxCount) {
        const l = legs.count++;
        legs.setMatrixAt(l, tmp);
        legs.setColorAt(l, PANTS[floor(seatSeed(look + 0.67, i) * PANTS.length)]);
      }
      local.compose(pos.set(sx, seat.y + 0.42 * sc, seat.z), q, one.setScalar(sc));
      tmp.multiplyMatrices(baseMatrix, local);
      head.setMatrixAt(k, tmp); head.setColorAt(k, SKINS[floor(seatSeed(look + 0.29, i) * SKINS.length)]);
      hair.setMatrixAt(k, tmp); hair.setColorAt(k, HAIR[floor(seatSeed(look + 0.47, i) * HAIR.length)]);
      head.count = hair.count = k + 1;
    }
    one.setScalar(1);
  }
  function commit() {
    for (const m of [torso, head, hair, legs]) {
      m.visible = m.count > 0;
      if (m.count > 0) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    }
  }
  return { group, reset, addVehicle, commit };
}

/* ---------- sidewalk pedestrians simulation ---------- */
const heading = (s, dir) => atan2((s.bx - s.ax) * dir, (s.bz - s.az) * dir);
const segLen = s => hypot(s.bx - s.ax, s.bz - s.az);
const wrap = a => ((a + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;

export function createPedestrians(roadGrid, walls, { count = 90, racing = false, route = null, rnd = Math.random } = {}) {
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
    return {
      skin: floor(rnd() * SKINS.length),
      shirt: floor(rnd() * SHIRTS.length),
      pants: floor(rnd() * PANTS.length),
      hair: floor(rnd() * HAIR.length),
      umbrella: rnd() < 0.68 ? floor(rnd() * UMBRELLAS.length) : -1,
      height: 0.90 + rnd() * 0.18,
    };
  }
  function spawnSpectator(me, immediate) {
    if (!route || route.pts.length < 10) return false;
    const idx = floor(rnd() * (route.pts.length - 4)) + 2;
    const [px, pz] = route.pts[idx], d = hypot(px - me.x, pz - me.z);
    if (d > FAR || (!immediate && d < NEAR)) return false;
    const yaw = route.yaw[idx], side = rnd() < 0.5 ? 1 : -1, o = side * (route.half[idx] + 0.8 + rnd() * 0.8);
    const x = px + cos(yaw) * o, z = pz - sin(yaw) * o;
    if (!clearWall(x, z, 0.42) || inRoad(x, z, 0.25)) return false;
    if (all.some(p => hypot(p.x - x, p.z - z) < 0.95)) return false;
    all.push({
      x, z, yaw: atan2(px - x, pz - z), speed: 0, baseSpeed: 0, phase: rnd() * PI * 2,
      mode: 'spectate', wait: 0, dodge: 0, side, shift: o, flee: 0, ...makeLook(),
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
    if (all.some(o => hypot(o.x - p.x, o.z - p.z) < 1.2)) return false;
    const baseSpeed = 1.05 + rnd() * 0.72;
    all.push({
      x: p.x, z: p.z, yaw: p.yaw, speed: baseSpeed, baseSpeed, phase: rnd() * PI * 2,
      mode: 'walk', wait: rnd() < 0.14 ? 1 + rnd() * 3.5 : 0, dodge: 0, side, shift, flee: 0, ...makeLook(),
      path: { s, dir, long: L, yaw: heading(s, dir) }, along,
    });
    return true;
  }
  function spawn(me, immediate) {
    if (racing && rnd() < 0.65 && spawnSpectator(me, immediate)) return;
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
  function fill(me) {
    for (let i = 0; i < count * 24 && all.length < count; i++) spawn(me, true);
  }
  function clear() { all.length = 0; }
  function step(dt, me, vehicles = []) {
    for (let i = all.length - 1; i >= 0; i--) {
      const p = all[i];
      if (hypot(p.x - me.x, p.z - me.z) > GONE || inRoad(p.x, p.z, 0.1)) all.splice(i, 1);
    }
    for (let i = 0; i < 6 && all.length < count; i++) spawn(me, false);
    for (const p of all) {
      let threat = null, threatD = 12;
      for (const v of vehicles) {
        const dx = p.x - v.x, dz = p.z - v.z;
        if (abs(dx) + abs(dz) > 16) continue;
        const d = hypot(dx, dz), spd = v.v ?? abs(v.vx ?? 0);
        if (d < threatD && (spd > 3 || v.beacon || v.horn || d < v.spec.r + 2.4)) { threatD = d; threat = v; }
        // Hard separation so cars never clip straight through a pedestrian.
        const minR = max(v.spec.r + 0.42, 0.9);
        if (d < minR) {
          const rx = cos(v.yaw), rz = -sin(v.yaw), side = dx * rx + dz * rz >= 0 ? 1 : -1;
          const push = minR - d + 0.15, nx = rx * side, nz = rz * side;
          if (clearWall(p.x + nx * push, p.z + nz * push, 0.25)) { p.x += nx * push; p.z += nz * push; }
          p.flee = 1.6;
        }
      }
      if (p.mode === 'spectate') {
        if (threat) p.yaw = wrap(p.yaw + clampStep(wrap(atan2(threat.x - p.x, threat.z - p.z) - p.yaw), 3.5 * dt));
        p.phase += dt * (threat && threatD < 10 ? 7.5 : 2.1);
        continue;
      }
      p.flee = max(0, p.flee - dt);
      if (threat && threatD < 8.5) {
        const spd = threat.v ?? abs(threat.vx ?? 0);
        if (spd > 4 || threat.beacon || threat.horn || threatD < threat.spec.r + 2.2) p.flee = max(p.flee, 1.0);
      }
      if (p.wait > 0 && p.flee <= 0) {
        p.wait -= dt; p.speed = 0; p.phase += dt * 0.6;
        continue;
      }
      const rate = p.flee > 0 ? p.baseSpeed * 2.15 : p.baseSpeed;
      p.speed = rate;
      p.along += rate * dt;
      if (p.along >= p.path.long) {
        p.along -= p.path.long;
        p.path = nextStreet(p);
        p.along = min(p.along, p.path.long * 0.5);
        if (p.flee <= 0 && rnd() < 0.22) p.wait = 1.2 + rnd() * 3.0;
      }
      const wantDodge = p.flee > 0 ? 0.52 : 0;
      p.dodge += (wantDodge - p.dodge) * min(1, dt * 6);
      const goal = sidePos(p.path.s, p.path.dir, p.along, p.side, p.shift + p.dodge);
      if (clearWall(goal.x, goal.z, 0.34) && !inRoad(goal.x, goal.z, 0.15)) {
        const dx = goal.x - p.x, dz = goal.z - p.z;
        p.x = goal.x; p.z = goal.z;
        if (hypot(dx, dz) > 0.001) p.yaw += wrap(atan2(dx, dz) - p.yaw) * min(1, dt * 10);
      } else {
        // Obstacle or crossing roadbed: reverse along the same sidewalk cleanly.
        p.side = -p.side;
        p.path = { s: p.path.s, dir: -p.path.dir, long: p.path.long, yaw: heading(p.path.s, -p.path.dir) };
        p.along = max(0.2, p.path.long - p.along);
        p.wait = 0.2;
      }
      p.phase += rate * dt * 4.4;
    }
  }
  return { all, fill, clear, step };
}
const clampStep = (v, lim) => max(-lim, min(lim, v));

// Instanced articulated renderer for all pedestrians (7 draw calls dry, 8 in rain).
export function makePedestrianView(maxCount) {
  const g = getGeos(), group = new THREE.Group();
  const make = (geo, mat, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = true; m.count = 0;
    m.setColorAt(0, new THREE.Color(0xffffff)); group.add(m); return m;
  };
  const torso = make(g.torso, matCloth(), true);
  const head = make(g.head, matSkin(), true);
  const hair = make(g.hair, matHair(), false);
  const armL = make(g.arm, matCloth(), false);
  const armR = make(g.arm, matCloth(), false);
  const legL = make(g.leg, matCloth(), true);
  const legR = make(g.leg, matCloth(), true);
  const umbrella = make(g.umbrella, matUmbrella(), false);

  const rootM = new THREE.Matrix4(), partM = new THREE.Matrix4(), outM = new THREE.Matrix4();
  const qRoot = new THREE.Quaternion(), qPart = new THREE.Quaternion(), ePart = new THREE.Euler();
  const p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), one = new THREE.Vector3(1, 1, 1);

  function draw(all, ground, eye, yaw, wet = 0) {
    torso.count = head.count = hair.count = armL.count = armR.count = legL.count = legR.count = umbrella.count = 0;
    const raining = wet > 0.25, fx = eye ? sin(yaw) : 0, fz = eye ? cos(yaw) : 1;
    let n = 0;
    for (const ped of all) {
      if (n >= maxCount) break;
      if (eye) {
        const dx = ped.x - eye.x, dz = ped.z - eye.z;
        if (dx * fx + dz * fz < -30 || dx * dx + dz * dz > 190 * 190) continue;
      }
      const [h] = ground(ped.x, ped.z), sc = ped.height, moving = ped.speed > 0.1;
      const swing = moving ? sin(ped.phase) * (ped.flee > 0 ? 0.56 : 0.40) : 0;
      const bob = moving ? abs(sin(ped.phase)) * 0.04 * sc : ped.mode === 'spectate' ? abs(sin(ped.phase)) * 0.055 * sc : 0;
      const lean = ped.flee > 0 ? 0.12 : moving ? 0.03 : 0;
      const holdUmb = raining && ped.umbrella >= 0;

      qRoot.setFromEuler(ePart.set(lean, ped.yaw, 0, 'YXZ'));
      rootM.compose(p.set(ped.x, h + bob, ped.z), qRoot, s.setScalar(sc));

      // Torso
      partM.compose(p.set(0, 0.88, 0), qPart.identity(), one);
      outM.multiplyMatrices(rootM, partM); torso.setMatrixAt(n, outM); torso.setColorAt(n, SHIRTS[ped.shirt]);
      // Head & hair
      partM.compose(p.set(0, 1.41, 0), qPart.setFromEuler(ePart.set(0, ped.mode === 'walk' && !moving ? sin(ped.phase) * 0.22 : 0, 0)), one);
      outM.multiplyMatrices(rootM, partM);
      head.setMatrixAt(n, outM); head.setColorAt(n, SKINS[ped.skin]);
      hair.setMatrixAt(n, outM); hair.setColorAt(n, HAIR[ped.hair]);
      // Arms
      const cheer = ped.mode === 'spectate' && sin(ped.phase * 1.4) > 0.45;
      partM.compose(p.set(0.225, 1.35, 0), qPart.setFromEuler(ePart.set(cheer ? -2.35 : -swing * 0.52, 0, cheer ? 0.25 : 0.05)), one);
      outM.multiplyMatrices(rootM, partM); armL.setMatrixAt(n, outM); armL.setColorAt(n, SHIRTS[ped.shirt]);
      partM.compose(p.set(-0.225, 1.35, 0), qPart.setFromEuler(ePart.set(holdUmb ? -0.48 : cheer ? -2.3 : swing * 0.52, 0, -0.05)), one);
      outM.multiplyMatrices(rootM, partM); armR.setMatrixAt(n, outM); armR.setColorAt(n, SHIRTS[ped.shirt]);
      // Legs
      partM.compose(p.set(0.092, 0.88, 0), qPart.setFromEuler(ePart.set(swing, 0, 0)), one);
      outM.multiplyMatrices(rootM, partM); legL.setMatrixAt(n, outM); legL.setColorAt(n, PANTS[ped.pants]);
      partM.compose(p.set(-0.092, 0.88, 0), qPart.setFromEuler(ePart.set(-swing, 0, 0)), one);
      outM.multiplyMatrices(rootM, partM); legR.setMatrixAt(n, outM); legR.setColorAt(n, PANTS[ped.pants]);
      // Umbrella in rain (shaft ends cleanly in right hand)
      if (holdUmb && umbrella.count < maxCount) {
        const u = umbrella.count++;
        partM.compose(p.set(-0.20, 1.84, 0.26), qPart.setFromEuler(ePart.set(0.04, 0, -0.04)), one);
        outM.multiplyMatrices(rootM, partM); umbrella.setMatrixAt(u, outM); umbrella.setColorAt(u, UMBRELLAS[ped.umbrella]);
      }
      n++;
    }
    torso.count = head.count = hair.count = armL.count = armR.count = legL.count = legR.count = n;
    for (const m of [torso, head, hair, armL, armR, legL, legR, umbrella]) {
      m.visible = m.count > 0;
      if (m.count > 0) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    }
  }
  return { group, draw };
}
