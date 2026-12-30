// Vehicle models: detailed ones for the racers, light ones drawn in bulk for the traffic.
import * as THREE from 'three';
import { loadModel } from './world.js';
import { VEHICLES } from './vehicles.js';
import { addOccupants, makeOccupantFleet } from './people.js';
const FILES = {
  sports: 'assets/car.glb',
  hatchback: 'assets/vehicles/hatchback.glb',
  sedan: 'assets/vehicles/sedan.glb',
  suv: 'assets/vehicles/suv.glb',
  van: 'assets/vehicles/van.glb',
  rickshaw: 'assets/vehicles/rickshaw.glb',
  scooter: 'assets/vehicles/scooter.glb',
  motorcycle: 'assets/vehicles/motorcycle.glb',
  minitruck: 'assets/vehicles/minitruck.glb',
  truck: 'assets/vehicles/truck.glb',
  bus: 'assets/vehicles/bus.glb',
};
const RIDERS = {
  rickshaw: 'assets/vehicles/rider_rickshaw.glb',
  scooter: 'assets/vehicles/rider_scooter.glb',
  motorcycle: 'assets/vehicles/rider_motorcycle.glb',
};
const loaded = new Map();
const load = (key, url) => {
  if (!loaded.has(key)) {
    const job = loadModel(url).catch(e => { loaded.delete(key); throw e; });
    loaded.set(key, job);
  }
  return loaded.get(key);
};
export const loadVehicle = spec => Promise.all([load(spec.id, FILES[spec.id]), RIDERS[spec.id] && load('rider ' + spec.id, RIDERS[spec.id])]);
export const loadVehicles = () => Promise.all([...Object.entries(FILES), ...Object.entries(RIDERS).map(([k, v]) => ['rider ' + k, v])].map(f => load(...f)));
const paint = (color, map) => new THREE.MeshPhysicalMaterial({ color, map: map?.map ?? null, roughnessMap: map?.roughnessMap ?? null, metalness: map ? 0.3 : 0.5, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide });
// Clear tinted glass so drivers and passengers remain visible through windshields and side windows.
const clearGlass = mat => {
  const g = mat ? mat.clone() : new THREE.MeshPhysicalMaterial();
  g.color.setHex(0x16222e); g.metalness = 0.25; g.roughness = 0.05;
  g.transparent = true; g.opacity = 0.36; g.depthWrite = false;
  if ('clearcoat' in g) { g.clearcoat = 1; g.clearcoatRoughness = 0.03; }
  return g;
};
const flipped = wheels => wheels.every(w => w[4] === 0); // one wheel model for both sides: turned round on the right

// Dispose only geometries/materials/textures owned by a single view (never shared GLB source assets).
export function disposeView(view) {
  if (!view?.root) return;
  const mats = new Set(), texs = new Set(), geos = new Set();
  view.root.traverse(o => {
    if (o.userData?.ownGeo && o.geometry && !geos.has(o.geometry)) { geos.add(o.geometry); o.geometry.dispose(); }
    if (o.userData?.ownMat && o.material) {
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) {
        if (m.userData?.ownMap && m.map && !texs.has(m.map)) { texs.add(m.map); m.map.dispose(); }
        if (!mats.has(m)) { mats.add(m); m.dispose(); }
      }
    }
  });
}

// One racer: { root, tilt, wheels: [{ turn, radius, front }], occupants, rider }
export async function makeView(spec, color, opts = {}) {
  const root = new THREE.Group(), tilt = new THREE.Group(), wheels = [], source = await load(spec.id, FILES[spec.id]); root.add(tilt);
  let rider = null;
  if (spec.id === 'sports') {
    const model = source.clone(); tilt.add(model);
    const body = model.getObjectByName('body');
    if (body) { body.material = paint(color); body.userData.ownMat = true; }
    const glass = model.getObjectByName('glass');
    if (glass) {
      glass.material = clearGlass(new THREE.MeshPhysicalMaterial({ clearcoat: 1 }));
      glass.userData.ownMat = true;
      glass.renderOrder = 2;
    }
    model.traverse(o => { o.castShadow = /^(body|tire)/.test(o.name); o.receiveShadow = /^(body|tire|glass|main)/.test(o.name) || o.isMesh; });
    for (const n of ['fl', 'fr', 'rl', 'rr']) wheels.push({ turn: model.getObjectByName('wheel_' + n), radius: 0.384, front: n[0] === 'f' });
  } else {
    const add = (name, model = source) => { const o = model.getObjectByName(name)?.clone(); if (o) { o.castShadow = o.receiveShadow = true; tilt.add(o); } return o; };
    add('main');
    const glass = add('glass');
    if (glass) { glass.material = clearGlass(glass.material); glass.userData.ownMat = true; glass.castShadow = false; glass.renderOrder = 2; }
    const body = add('paint'); if (body) { body.material = paint(color, body.material); body.userData.ownMat = true; }
    if (RIDERS[spec.id] && opts.rider !== false) rider = add('rider', await load('rider ' + spec.id, RIDERS[spec.id]));
    const places = source.userData.wheels, turned = flipped(places);
    for (const [x, y, z, radius, i] of places) {
      const wheel = source.getObjectByName('wheel_' + i).clone(), turn = new THREE.Group(); wheel.castShadow = true;
      wheel.position.set(0, 0, 0); if (turned && x < 0) wheel.rotation.y = Math.PI;
      turn.add(wheel); turn.position.set(x, y, z); tilt.add(turn); wheels.push({ turn, radius, front: z > 0 && z > places[0][2] - 0.2 });
    }
  }
  const occupants = opts.empty ? null : addOccupants(tilt, spec, { left: !!opts.left, police: !!opts.police, driverOnly: !!opts.driverOnly, racer: opts.racer !== undefined ? !!opts.racer : !opts.police, seed: opts.seed ?? 0.42 });
  for (const w of wheels) w.turn.rotation.order = 'YXZ';
  return { root, tilt, wheels, occupants, rider, spin: 0, up: new THREE.Vector3(0, 1, 0) };
}

let policeAssets = null;
function getPoliceAssets() {
  if (policeAssets) return policeAssets;
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 512; c.height = 96;
  g.fillStyle = '#12326e'; g.fillRect(0, 0, 512, 96); g.fillStyle = '#fff'; g.font = '700 74px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('POLICE', 256, 52);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  policeAssets = {
    barGeo: new THREE.BoxGeometry(1.15, 0.05, 0.26),
    lampGeo: new THREE.BoxGeometry(0.5, 0.12, 0.22),
    decalGeo: new THREE.PlaneGeometry(1.7, 0.32),
    barMat: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 }),
    redMat: new THREE.MeshStandardMaterial({ color: 0xc80d14, emissive: 0xc80d14, emissiveIntensity: 0.6, roughness: 0.2 }),
    blueMat: new THREE.MeshStandardMaterial({ color: 0x1240d0, emissive: 0x1240d0, emissiveIntensity: 0.6, roughness: 0.2 }),
    decalMat: new THREE.MeshStandardMaterial({ map, roughness: 0.5 }),
  };
  return policeAssets;
}
// A police car: the SUV in white, with a lamp bar on the roof, lettering on both sides, and two uniformed officers inside.
export async function makePolice(spec, left = false) {
  const view = await makeView(spec, 0xf4f6f8, { police: true, left, seed: 0.1 }), a = getPoliceAssets();
  const put = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); view.tilt.add(o); return o; };
  put(a.barGeo, a.barMat, 0, spec.tall + 0.03, 0);
  const red = put(a.lampGeo, a.redMat, -0.3, spec.tall + 0.11, 0);
  const blue = put(a.lampGeo, a.blueMat, 0.3, spec.tall + 0.11, 0);
  for (const side of [-1, 1]) { const o = put(a.decalGeo, a.decalMat, side * (spec.wide / 2 - 0.035), spec.tall * 0.48, 0); o.rotation.y = side * Math.PI / 2; }
  view.barLights = { red, blue };
  return view;
}

const COLORS = [0xe9ecef, 0xe9ecef, 0xc3c8cd, 0xc3c8cd, 0x7d848b, 0x23262a, 0x8f1218, 0x1c3f7a, 0x5b4636, 0x2f5d4a].map(c => new THREE.Color(c)), ONLY = { rickshaw: [0xf0b400, 0x1c7a3e, 0xf0b400].map(c => new THREE.Color(c)), bus: [0x9c1b1b, 0x1f4c8f, 0xe4e6e8, 0x2f6b4c].map(c => new THREE.Color(c)) };
export const trafficColor = (spec, look = 0) => (ONLY[spec.id] ?? COLORS)[Math.floor(Math.max(0, Math.min(0.9999, look)) * (ONLY[spec.id] ?? COLORS).length)].getHex();
const NEAR = 4; // so many of each type, close to the camera, are drawn in full detail
const PARKED_IDS = ['hatchback', 'sedan', 'suv', 'van', 'scooter', 'motorcycle'];

function buildInstanced(source, rider, places, kind, room, group) {
  const parts = [], drawn = new Map(), turned = flipped(places), up = new THREE.Vector3(0, 1, 0);
  const frontZ = places.length ? Math.max(...places.map(w => w[2])) - 0.2 : 0;
  const add = (o, wheel) => {
    if (!o) return;
    const same = drawn.get(o); if (same) { parts.push({ ...same, wheel, at: same.of.n++ }); return; } // the wheels of a car are one drawing call
    const tinted = o.name.startsWith('paint'), isGlass = o.name.startsWith('glass');
    const mat = tinted ? paint(0xffffff, o.material) : isGlass ? clearGlass(o.material) : o.material;
    const mesh = new THREE.InstancedMesh(o.geometry, mat, wheel ? room * places.length : room), of = { n: 1 }, part = { mesh, matrix: wheel ? null : (o.updateMatrix(), o.matrix.clone()), wheel, tinted, at: 0, of };
    mesh.frustumCulled = false; mesh.castShadow = !isGlass; mesh.receiveShadow = true; mesh.count = 0;
    if (isGlass) mesh.renderOrder = 2;
    if (tinted) mesh.setColorAt(0, COLORS[0]);
    drawn.set(o, part); parts.push(part); group.add(mesh);
  };
  // Same for every wheel: a wheel's own model stores where its points are scaled from, so keep that and drop only the position.
  for (const n of ['main', 'glass', 'paint']) add(source.getObjectByName(n + kind));
  if (rider) add(rider.getObjectByName('rider' + kind));
  for (const [x, y, z, radius, i] of places) {
    const o = source.getObjectByName(`wheel_${i}${kind}`), own = new THREE.Matrix4().compose(new THREE.Vector3(), turned && x < 0 ? new THREE.Quaternion().setFromAxisAngle(up, Math.PI) : new THREE.Quaternion(), o.scale);
    add(o, { x, y, z, radius, own, front: z > 0 && z > frontZ });
  }
  return parts;
}

// The whole traffic: one draw per part of each vehicle type, however many there are.
export function makeFleet(most) {
  const group = new THREE.Group(), occupants = makeOccupantFleet(most * 8), types = new Map(), every = [], m = new THREE.Matrix4(), base = new THREE.Matrix4(), q = new THREE.Quaternion(), r = new THREE.Quaternion(), rSteer = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(1, 0, 0), front = new THREE.Vector3(0, 0, 1), normal = new THREE.Vector3();
  group.add(occupants.group);
  let loadJob = null;
  function loadAll() {
    return loadJob ??= Promise.all(VEHICLES.filter(v => v.id !== 'sports').map(async spec => {
      const source = await load(spec.id, FILES[spec.id]), rider = RIDERS[spec.id] && await load('rider ' + spec.id, RIDERS[spec.id]), places = source.userData.wheels;
      const entry = { light: buildInstanced(source, rider, places, '_lod', most, group), full: buildInstanced(source, rider, places, '', NEAR, group) };
      types.set(spec, entry);
      every.push(entry.light, entry.full);
    })).catch(e => { loadJob = null; throw e; });
  }
  // Puts the vehicles where they are now. ground(x, z) gives [height, slopeX, slopeZ].
  function draw(all, ground, eye, yaw, left = false) {
    if (!types.size) return;
    for (const parts of every) for (const { mesh } of parts) mesh.count = 0;
    occupants.reset();
    for (const t of all) {
      const entry = types.get(t.spec); if (!entry) continue;
      const dist = eye ? Math.hypot(t.x - eye.x, t.z - eye.z) : 0;
      if (eye && (t.x - eye.x) * Math.sin(yaw) + (t.z - eye.z) * Math.cos(yaw) < -60) continue; // so far behind the camera that not even its shadow shows
      const { light, full } = entry, [h, sx, sz] = ground(t.x, t.z), parts = eye && dist < 28 && full[0].mesh.count < NEAR ? full : light, n = parts[0].mesh.count; if (parts === light && n === most) continue;
      q.setFromUnitVectors(up, normal.set(-sx, 1, -sz).normalize()).multiply(r.setFromAxisAngle(up, t.yaw));
      if (t.spec.lean) {
        const goal = Math.max(-0.52, Math.min(0.52, -Math.atan((t.turn ?? 0) * t.v / 9.81)));
        t.tip = (t.tip ?? 0) + (goal - (t.tip ?? 0)) * 0.18;
        q.multiply(r.setFromAxisAngle(front, t.tip));
      }
      base.compose(p.set(t.x, h + 0.02, t.z), q, one);
      if (!eye || dist < 130) occupants.addVehicle(base, t.spec, t.look, left);
      const palette = ONLY[t.spec.id] ?? COLORS;
      for (const { mesh, matrix, wheel, tinted, at, of } of parts) {
        if (wheel) {
          r.setFromAxisAngle(right, t.spin / wheel.radius);
          if (wheel.front && t.steer) { rSteer.setFromAxisAngle(up, t.steer); r.premultiply(rSteer); }
          m.compose(p.set(wheel.x, wheel.y, wheel.z), r, one).multiply(wheel.own).premultiply(base);
        } else m.multiplyMatrices(base, matrix);
        mesh.setMatrixAt(n * of.n + at, m); if (tinted) mesh.setColorAt(n, palette[Math.floor(t.look * palette.length)]);
        mesh.count = (n + 1) * of.n;
      }
    }
    for (const parts of every) for (const { mesh, tinted } of parts) {
      mesh.visible = mesh.count > 0;
      if (mesh.count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (tinted) mesh.instanceColor.needsUpdate = true;
      }
    }
    occupants.commit();
  }
  return { group, load: loadAll, draw };
}

// Parked roadside cars and two-wheelers reusing the real vehicle GLBs (full detail nearby, _lod afar, no drivers or riders).
export function makeParkedFleet(most = 64) {
  const group = new THREE.Group(), types = new Map(), every = [], NEAR_PARKED = 6;
  const m = new THREE.Matrix4(), base = new THREE.Matrix4(), q = new THREE.Quaternion(), r = new THREE.Quaternion();
  const p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), front = new THREE.Vector3(0, 0, 1);
  let loadJob = null;
  function loadAll() {
    return loadJob ??= Promise.all(PARKED_IDS.map(async id => {
      const source = await load(id, FILES[id]), places = source.userData.wheels;
      const entry = { light: buildInstanced(source, null, places, '_lod', most, group), full: buildInstanced(source, null, places, '', NEAR_PARKED, group) };
      types.set(id, entry); every.push(entry.light, entry.full);
    })).catch(e => { loadJob = null; throw e; });
  }
  function draw(sections, eye, yaw) {
    if (!types.size) return;
    for (const parts of every) for (const { mesh } of parts) mesh.count = 0;
    const fx = eye ? Math.sin(yaw) : 0, fz = eye ? Math.cos(yaw) : 1;
    for (const list of sections.values()) for (const s of list) {
      const entry = types.get(s.type); if (!entry) continue;
      let dist = 0;
      if (eye) {
        const dx = s.x - eye.x, dz = s.z - eye.z;
        if (dx * fx + dz * fz < -35 || dx * dx + dz * dz > 195 * 195) continue;
        dist = Math.hypot(dx, dz);
      }
      const { light, full } = entry;
      const parts = eye && dist < 32 && full[0].mesh.count < NEAR_PARKED * full[0].of.n ? full : light;
      const n = Math.floor(parts[0].mesh.count / parts[0].of.n);
      if (parts === light && n >= most) continue;
      q.setFromUnitVectors(up, s.normal).multiply(r.setFromAxisAngle(up, s.yaw));
      if (s.roll) q.multiply(r.setFromAxisAngle(front, s.roll));
      base.compose(p.set(s.x, s.y + 0.01, s.z), q, one);
      for (const { mesh, matrix, wheel, tinted, at, of } of parts) {
        if (wheel) m.compose(p.set(wheel.x, wheel.y, wheel.z), r.identity(), one).multiply(wheel.own).premultiply(base);
        else m.multiplyMatrices(base, matrix);
        mesh.setMatrixAt(n * of.n + at, m);
        if (tinted) mesh.setColorAt(n, s.color);
        mesh.count = (n + 1) * of.n;
      }
    }
    for (const parts of every) for (const { mesh, tinted } of parts) {
      mesh.visible = mesh.count > 0;
      if (mesh.count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (tinted) mesh.instanceColor.needsUpdate = true;
      }
    }
  }
  return { group, load: loadAll, draw };
}
