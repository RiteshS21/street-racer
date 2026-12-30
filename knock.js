// Things in the street that fly when a vehicle hits them: cones, bins and signs. Rapier, a physics engine, moves them.
// It loads after the game has started. Until then, or if it never comes, they just stand there.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, slopeOf } from './land.js';
import { SECTION } from './stream.js';

const { abs, max, min, hypot, atan2, PI } = Math;
export const KINDS = { cone: { half: [0.2, 0.36, 0.2], mass: 3 }, bin: { half: [0.3, 0.55, 0.35], mass: 16 }, sign: { half: [0.45, 0.55, 0.2], mass: 9 } }; // half the size in metres, kg
const UP = new THREE.Vector3(0, 1, 0), DRAWN = 100, LET_GO = 180, REACH = 45, MOST = 400, GAP = 0.12; // GAP: under a vehicle
const CONE_HULL = new Float32Array([[-KINDS.cone.half[1], KINDS.cone.half[0]], [-KINDS.cone.half[1] + 0.04, KINDS.cone.half[0]], [KINDS.cone.half[1], 0.03]].flatMap(([y, r]) => [-r, y, -r, -r, y, r, r, y, -r, r, y, r]));

/* ---------- physics ---------- */
// height(x, z): the ground. Sections come from buildSection: { x, z, segments, loose: [{ kind, x, z, yaw }] }.
export function createLoose(height, walls) {
  const known = new Map(), drivers = new Map(), wallCols = new Map(), removedWalls = new WeakSet(), q = new THREE.Quaternion(), n = new THREE.Vector3(); let R = null, world = null, owed = 0; // owed: seconds that still have to be simulated
  const lean = (x, z, yaw) => { const [sx, sz] = slopeOf(height, x, z); return new THREE.Quaternion().setFromUnitVectors(UP, n.set(-sx, 1, -sz).normalize()).multiply(q.setFromAxisAngle(UP, yaw)); };
  function solid(s, entry) { // the ground, the walls and the loose things of one section
    const size = SECTION / CELL, heights = new Float32Array((size + 1) ** 2), body = entry.fixed = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(s.x, 0, s.z));
    for (let i = 0, k = 0; i <= size; i++) for (let j = 0; j <= size; j++) heights[k++] = height(min(s.x + SECTION / 2 - 0.01, s.x - SECTION / 2 + i * CELL), min(s.z + SECTION / 2 - 0.01, s.z - SECTION / 2 + j * CELL));
    world.createCollider(R.ColliderDesc.heightfield(size, size, heights, { x: SECTION, y: 1, z: SECTION }).setFriction(0.9), body);
    entry.walls = [];
    for (const [grid, seg] of s.segments) if (grid === walls && !removedWalls.has(seg)) {
      const { ax, az, bx, bz, low } = seg;
      const x = (ax + bx) / 2, z = (az + bz) / 2, tall = low ? 0.7 : 4, turn = q.setFromAxisAngle(UP, atan2(bx - ax, bz - az));
      const col = world.createCollider(R.ColliderDesc.cuboid(0.1, tall, hypot(bx - ax, bz - az) / 2 + 0.1).setTranslation(x - s.x, height(x, z) + tall - 0.2, z - s.z).setRotation(turn), body);
      wallCols.set(seg, col); entry.walls.push(seg);
    }
    for (const o of entry.items) {
      const { half: [w, h, d], mass } = KINDS[o.kind];
      o.body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(o.p.x, o.p.y, o.p.z).setRotation(o.q).setAngularDamping(1.5).setLinearDamping(0.1).setCcdEnabled(true).setSleeping(true)); o.awake = false;
      world.createCollider((o.kind === 'cone' ? R.ColliderDesc.convexHull(CONE_HULL) : R.ColliderDesc.cuboid(w, h, d)).setMass(mass).setFriction(0.7).setRestitution(0.25), o.body);
    }
  }
  function release(entry) {
    if (!entry.fixed) return;
    if (entry.walls) { for (const seg of entry.walls) wallCols.delete(seg); entry.walls = null; }
    world.removeRigidBody(entry.fixed); entry.fixed = null;
    for (const o of entry.items) { world.removeRigidBody(o.body); o.body = null; }
  }
  function drive(dt, vehicles, me) { // vehicles push, but nothing pushes them
    const near = new Set(vehicles.filter(v => hypot(v.x - me.x, v.z - me.z) < REACH));
    for (const [v, body] of drivers) if (!near.has(v)) { world.removeRigidBody(body); drivers.delete(v); }
    for (const v of near) {
      const h = (v.spec.tall - GAP) / 2, at = { x: v.x, y: height(v.x, v.z) + GAP + h, z: v.z }, turn = lean(v.x, v.z, v.yaw); let body = drivers.get(v);
      if (body && hypot(body.translation().x - v.x, body.translation().z - v.z) > max(3, 120 * dt)) { world.removeRigidBody(body); body = null; } // put somewhere else
      if (body) { body.setNextKinematicTranslation(at); body.setNextKinematicRotation(turn); continue; }
      body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y, at.z).setRotation(turn)); drivers.set(v, body);
      world.createCollider(R.ColliderDesc.cuboid(v.spec.wide / 2, h, v.spec.long / 2).setFriction(0.3), body);
    }
  }
  return {
    known,
    dropWall(seg) {
      if (!seg) return;
      removedWalls.add(seg);
      const col = wallCols.get(seg);
      if (col && world) { world.removeCollider(col, true); wallCols.delete(seg); }
    },
    start(rapier) {
      R = rapier; world = new R.World({ x: 0, y: -9.81, z: 0 });
      // The browser compiles the engine at its first steps, so those are done while loading: two bins and two cones that fall on a patch of ground, and a wall that moves into them.
      const s = { x: 0, z: 0, segments: [] }, items = ['bin', 'bin', 'cone', 'cone'].map((kind, i) => ({ kind, p: new THREE.Vector3(0, height(0, 0) + 0.6 + i * 0.7, 0), q: new THREE.Quaternion() })), trial = { fixed: null, items }, push = { x: -2, z: 0, yaw: 0, spec: { wide: 2, tall: 1.5, long: 4 } };
      solid(s, trial); for (const o of items) o.body.wakeUp(); world.timestep = 1 / 30; for (let i = 0; i < 20; i++) { push.x += 0.1; drive(1 / 30, [push], push); world.step(); }
      release(trial); drive(1, [], push);
    },
    reset() {
      owed = 0;
      if (world) { for (const body of drivers.values()) world.removeRigidBody(body); drivers.clear(); }
      for (const { items } of known.values()) for (const o of items) { o.p.copy(o.home.p); o.q.copy(o.home.q); o.awake = false; if (o.body) { o.body.setTranslation(o.p, false); o.body.setRotation(o.q, false); o.body.setLinvel({ x: 0, y: 0, z: 0 }, false); o.body.setAngvel({ x: 0, y: 0, z: 0 }, false); o.body.sleep(); } }
    },
    // sections: those of the map that are built. Returns the mass of what the player has just run into, in kg.
    step(dt, sections, vehicles, me) {
      const here = new Set(sections); let busy = false, hit = 0;
      for (const [s, entry] of known) if (!here.has(s)) { release(entry); known.delete(s); }
      for (const s of here) {
        let entry = known.get(s);
        if (!entry) known.set(s, entry = { fixed: null, items: s.loose.map(({ kind, x, z, yaw }) => { const turn = lean(x, z, yaw), p = new THREE.Vector3(0, KINDS[kind].half[1], 0).applyQuaternion(turn).add(new THREE.Vector3(x, height(x, z), z)); return { kind, p, q: turn, home: { p: p.clone(), q: turn.clone() }, body: null, awake: false }; }) });
        const away = max(abs(s.x - me.x), abs(s.z - me.z)) - SECTION / 2; entry.near = away < DRAWN;
        if (busy || !world) continue;
        if (away > LET_GO) { if (entry.fixed) { release(entry); busy = true; } }
        else if (entry.near && !entry.fixed) { busy = true; solid(s, entry); } // one per frame, so that the engine takes them in one by one
      }
      if (!world || !dt) return 0;
      owed = min(0.1, owed + dt); if (busy && owed < 0.05) return 0; // avoid freezing physics if sections churn
      drive(owed, vehicles, me); world.timestep = min(owed, 1 / 15); world.step(); owed = 0;
      for (const { fixed, items } of known.values()) if (fixed) for (const o of items) {
        if (o.body.isSleeping()) { o.awake = false; continue; }
        const { x, y, z } = o.body.translation(), low = height(x, z);
        let inside = false;
        for (const [s, e] of known) if (e.fixed && max(abs(x - s.x), abs(z - s.z)) <= SECTION / 2) { inside = true; break; }
        if (!inside) { o.body.setTranslation(o.p, false); o.body.setRotation(o.q, false); o.body.setLinvel({ x: 0, y: 0, z: 0 }, false); o.body.setAngvel({ x: 0, y: 0, z: 0 }, false); o.body.sleep(); o.awake = false; continue; } // it lies in the next section, whose ground is gone
        if (!o.awake) { o.awake = true; if (hypot(x - me.x, z - me.z) < me.spec.long / 2 + 1.5) hit += KINDS[o.kind].mass; }
        if (y < low - 0.3) { o.body.setTranslation({ x, y: low + 0.6, z }, true); o.body.setLinvel({ x: 0, y: 0, z: 0 }, true); } // squeezed into the ground
        o.p.copy(o.body.translation()); o.q.copy(o.body.rotation());
      }
      return hit;
    },
  };
}

/* ---------- picture ---------- */
const tinted = (g, color) => { const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const box = (w, h, d, x, y, z, color) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const mergeDispose = list => { const merged = mergeGeometries(list); for (const g of list) g.dispose(); return merged; };
function shapes() {
  const ring = (from, to, color) => { const r = y => 0.15 - 0.17 * y; return tinted(new THREE.CylinderGeometry(r(to), r(from), to - from, 20, 1, to < 0.3).translate(0, (from + to) / 2, 0), color); };
  const cone = mergeDispose([box(0.4, 0.04, 0.4, 0, -0.34, 0, 0x18191b), ring(-0.32, -0.14, 0xe8420c), ring(-0.14, 0, 0xf2f2ee), ring(0, 0.12, 0xe8420c), ring(0.12, 0.22, 0xf2f2ee), ring(0.22, 0.36, 0xe8420c)]);
  const tub = new THREE.BoxGeometry(0.58, 0.9, 0.66).translate(0, -0.02, 0), p = tub.attributes.position; // narrower at the bottom
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setXYZ(i, p.getX(i) * 0.82, p.getY(i), p.getZ(i) * 0.76);
  tub.computeVertexNormals();
  const wheel = x => tinted(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 14).rotateZ(PI / 2).translate(x, -0.45, -0.24), 0x141414);
  const bin = mergeDispose([tinted(tub, 0x2c4a3a), box(0.6, 0.06, 0.7, 0, 0.47, 0.01, 0x21382c), box(0.5, 0.04, 0.05, 0, 0.44, -0.37, 0x21382c), wheel(0.25), wheel(-0.25)]);
  const pole = (x, z, tip) => tinted(new THREE.CylinderGeometry(0.014, 0.014, 1.02, 6).rotateX(tip).translate(x, -0.04, z), 0x8b9094);
  return { cone, bin, sign: mergeDispose([pole(-0.3, 0.09, -0.16), pole(0.3, 0.09, -0.16), pole(-0.3, -0.09, 0.16), pole(0.3, -0.09, 0.16), box(0.62, 0.025, 0.025, 0, -0.3, 0.13, 0x8b9094), box(0.62, 0.025, 0.025, 0, -0.3, -0.13, 0x8b9094)]) };
}
function warning() { // the danger sign: a red triangle with an exclamation mark
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 256; c.height = 232; g.lineJoin = 'round';
  const triangle = (color, inset, line) => { g.fillStyle = g.strokeStyle = color; g.lineWidth = line; g.beginPath(); g.moveTo(128, 20 + inset * 2); g.lineTo(238 - inset * 1.7, 214 - inset); g.lineTo(18 + inset * 1.7, 214 - inset); g.closePath(); g.fill(); g.stroke(); };
  triangle('#c9101a', 0, 28); triangle('#f6f5ef', 26, 8); g.fillStyle = '#16181a'; g.beginPath(); g.moveTo(114, 92); g.lineTo(142, 92); g.lineTo(135, 156); g.lineTo(121, 156); g.fill(); g.beginPath(); g.arc(128, 173, 10, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
export function makeLooseView() {
  const group = new THREE.Group(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  const board = new THREE.PlaneGeometry(0.9, 0.82).translate(0, 0.16, 0.1), panel = mergeDispose([board, board.clone().rotateY(PI)]), parts = [...Object.entries(shapes()).map(([kind, g]) => [kind, g, plain]), ['sign', panel, new THREE.MeshStandardMaterial({ map: warning(), alphaTest: 0.5, roughness: 0.45 })]];
  const meshes = parts.map(([kind, g, material]) => { const mesh = new THREE.InstancedMesh(g, material, MOST); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; group.add(mesh); return { kind, mesh }; });
  return { group, draw(known) {
    for (const { kind, mesh } of meshes) {
      let n = 0; for (const { near, items } of known.values()) if (near) for (const o of items) if (o.kind === kind && n < MOST) mesh.setMatrixAt(n++, m.compose(o.p, o.q, one));
      mesh.count = n; mesh.visible = n > 0; mesh.instanceMatrix.needsUpdate = true;
    }
  } };
}
