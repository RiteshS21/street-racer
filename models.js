// Vehicle models: detailed ones for the racers, light ones drawn in bulk for the traffic.
import * as THREE from 'three';
import { loadModel } from './world.js';
import { VEHICLES } from './vehicles.js';
import sports from './assets/car.glb';
import hatchback from './assets/vehicles/hatchback.glb';
import sedan from './assets/vehicles/sedan.glb';
import suv from './assets/vehicles/suv.glb';
import van from './assets/vehicles/van.glb';
import rickshaw from './assets/vehicles/rickshaw.glb';
import scooter from './assets/vehicles/scooter.glb';
import motorcycle from './assets/vehicles/motorcycle.glb';
import minitruck from './assets/vehicles/minitruck.glb';
import truck from './assets/vehicles/truck.glb';
import bus from './assets/vehicles/bus.glb';
import riderRickshaw from './assets/vehicles/rider_rickshaw.glb';
import riderScooter from './assets/vehicles/rider_scooter.glb';
import riderMotorcycle from './assets/vehicles/rider_motorcycle.glb';

const FILES = { sports, hatchback, sedan, suv, van, rickshaw, scooter, motorcycle, minitruck, truck, bus }, RIDERS = { rickshaw: riderRickshaw, scooter: riderScooter, motorcycle: riderMotorcycle };
const loaded = new Map();
const load = (key, bytes) => { if (!loaded.has(key)) loaded.set(key, loadModel(bytes)); return loaded.get(key); };
export const loadVehicles = () => Promise.all([...Object.entries(FILES), ...Object.entries(RIDERS).map(([k, v]) => ['rider ' + k, v])].map(f => load(...f)));
const paint = (color, map) => new THREE.MeshPhysicalMaterial({ color, map: map?.map ?? null, roughnessMap: map?.roughnessMap ?? null, metalness: map ? 0.3 : 0.5, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide });
const flipped = wheels => wheels.every(w => w[4] === 0); // one wheel model for both sides: turned round on the right

// One racer: { root, tilt, wheels: [{ turn, radius, front }] }
export async function makeView(spec, color) {
  const root = new THREE.Group(), tilt = new THREE.Group(), wheels = [], source = await load(spec.id, FILES[spec.id]); root.add(tilt);
  if (spec.id === 'sports') {
    const model = source.clone(); tilt.add(model);
    model.getObjectByName('body').material = paint(color);
    model.getObjectByName('glass').material = new THREE.MeshPhysicalMaterial({ color: 0x0b0f12, metalness: 0.2, roughness: 0.02, transparent: true, opacity: 0.78 });
    model.traverse(o => { o.castShadow = /^(body|tire|glass)/.test(o.name); }); // the rest is hidden inside that outline
    for (const n of ['fl', 'fr', 'rl', 'rr']) wheels.push({ turn: model.getObjectByName('wheel_' + n), radius: 0.384, front: n[0] === 'f' });
  } else {
    const add = (name, model = source) => { const o = model.getObjectByName(name)?.clone(); if (o) { o.castShadow = o.receiveShadow = true; tilt.add(o); } return o; };
    add('main'); add('glass'); const body = add('paint'); if (body) body.material = paint(color, body.material);
    if (RIDERS[spec.id]) add('rider', await load('rider ' + spec.id, RIDERS[spec.id]));
    const places = source.userData.wheels, turned = flipped(places);
    for (const [x, y, z, radius, i] of places) {
      const wheel = source.getObjectByName('wheel_' + i).clone(), turn = new THREE.Group(); wheel.castShadow = true;
      wheel.position.set(0, 0, 0); if (turned && x < 0) wheel.rotation.y = Math.PI;
      turn.add(wheel); turn.position.set(x, y, z); tilt.add(turn); wheels.push({ turn, radius, front: z > 0 && z > places[0][2] - 0.2 });
    }
  }
  for (const w of wheels) w.turn.rotation.order = 'YXZ';
  return { root, tilt, wheels, spin: 0, up: new THREE.Vector3(0, 1, 0) };
}

// A police car: the SUV in white, with a lamp bar on the roof and lettering on both sides.
export async function makePolice(spec) {
  const view = await makeView(spec, 0xf4f6f8), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 512; c.height = 96;
  g.fillStyle = '#12326e'; g.fillRect(0, 0, 512, 96); g.fillStyle = '#fff'; g.font = '700 74px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('POLICE', 256, 52);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const box = (w, h, d, material, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); o.position.set(x, y, z); view.tilt.add(o); return o; };
  const lamp = color => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5, roughness: 0.2 });
  box(1.15, 0.05, 0.26, new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 }), 0, spec.tall + 0.03, 0); box(0.5, 0.12, 0.22, lamp(0xc80d14), -0.3, spec.tall + 0.11, 0); box(0.5, 0.12, 0.22, lamp(0x1240d0), 0.3, spec.tall + 0.11, 0);
  for (const side of [-1, 1]) { const o = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.32), new THREE.MeshStandardMaterial({ map, roughness: 0.5 })); o.position.set(side * (spec.wide / 2 + 0.012), spec.tall * 0.48, 0); o.rotation.y = side * Math.PI / 2; view.tilt.add(o); }
  return view;
}

const COLORS = [0xe9ecef, 0xe9ecef, 0xc3c8cd, 0xc3c8cd, 0x7d848b, 0x23262a, 0x8f1218, 0x1c3f7a, 0x5b4636, 0x2f5d4a].map(c => new THREE.Color(c)), ONLY = { rickshaw: [0xf0b400, 0x1c7a3e, 0xf0b400].map(c => new THREE.Color(c)), bus: [0x9c1b1b, 0x1f4c8f, 0xe4e6e8, 0x2f6b4c].map(c => new THREE.Color(c)) };
const NEAR = 4; // so many of each type, close to the camera, are drawn in full detail
// The whole traffic: one draw per part of each vehicle type, however many there are.
export async function makeFleet(most) {
  const group = new THREE.Group(), types = new Map(), m = new THREE.Matrix4(), base = new THREE.Matrix4(), q = new THREE.Quaternion(), r = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(1, 0, 0), front = new THREE.Vector3(0, 0, 1), normal = new THREE.Vector3();
  await Promise.all(VEHICLES.filter(v => v.id !== 'sports').map(async spec => {
    const source = await load(spec.id, FILES[spec.id]), rider = RIDERS[spec.id] && await load('rider ' + spec.id, RIDERS[spec.id]), places = source.userData.wheels, turned = flipped(places);
    const make = (kind, room) => {
      const parts = [], drawn = new Map(), add = (o, wheel) => {
        if (!o) return;
        const same = drawn.get(o); if (same) { parts.push({ ...same, wheel, at: same.of.n++ }); return; } // the wheels of a car are one drawing call
        const tinted = o.name.startsWith('paint'), mesh = new THREE.InstancedMesh(o.geometry, tinted ? paint(0xffffff, o.material) : o.material, wheel ? room * places.length : room), of = { n: 1 }, part = { mesh, matrix: wheel ? null : (o.updateMatrix(), o.matrix.clone()), wheel, tinted, at: 0, of };
        mesh.frustumCulled = false; mesh.castShadow = !o.name.startsWith('glass'); mesh.count = 0; if (tinted) mesh.setColorAt(0, COLORS[0]);
        drawn.set(o, part); parts.push(part); group.add(mesh);
      };
      // Same for every wheel: a wheel's own model stores where its points are scaled from, so keep that and drop only the position.
      for (const n of ['main', 'glass', 'paint']) add(source.getObjectByName(n + kind));
      add(rider?.getObjectByName('rider' + kind));
      for (const [x, y, z, radius, i] of places) {
        const o = source.getObjectByName(`wheel_${i}${kind}`), own = new THREE.Matrix4().compose(new THREE.Vector3(), turned && x < 0 ? new THREE.Quaternion().setFromAxisAngle(up, Math.PI) : new THREE.Quaternion(), o.scale);
        add(o, { x, y, z, radius, own });
      }
      return parts;
    };
    types.set(spec, { light: make('_lod', most), full: make('', NEAR) });
  }));
  // Puts the vehicles where they are now. ground(x, z) gives [height, slopeX, slopeZ].
  function draw(all, ground, eye, yaw) {
    const every = [...types.values()].flatMap(t => [t.light, t.full]);
    for (const parts of every) for (const { mesh } of parts) mesh.count = 0;
    for (const t of all) {
      if (eye && (t.x - eye.x) * Math.sin(yaw) + (t.z - eye.z) * Math.cos(yaw) < -60) continue; // so far behind the camera that not even its shadow shows
      const { light, full } = types.get(t.spec), [h, sx, sz] = ground(t.x, t.z), parts = eye && Math.hypot(t.x - eye.x, t.z - eye.z) < 28 && full[0].mesh.count < NEAR ? full : light, n = parts[0].mesh.count; if (parts === light && n === most) continue;
      q.setFromUnitVectors(up, normal.set(-sx, 1, -sz).normalize()).multiply(r.setFromAxisAngle(up, t.yaw));
      if (t.spec.lean) { t.tip = -Math.atan((t.turn ?? 0) * t.v / 9.81); q.multiply(r.setFromAxisAngle(front, t.tip)); }
      base.compose(p.set(t.x, h + 0.02, t.z), q, one);
      const palette = ONLY[t.spec.id] ?? COLORS;
      for (const { mesh, matrix, wheel, tinted, at, of } of parts) {
        if (wheel) m.compose(p.set(wheel.x, wheel.y, wheel.z), r.setFromAxisAngle(right, t.spin / wheel.radius), one).multiply(wheel.own).premultiply(base); else m.multiplyMatrices(base, matrix);
        mesh.setMatrixAt(n * of.n + at, m); if (tinted) { mesh.setColorAt(n, palette[Math.floor(t.look * palette.length)]); mesh.instanceColor.needsUpdate = true; }
        mesh.count = (n + 1) * of.n; mesh.instanceMatrix.needsUpdate = true;
      }
    }
    for (const parts of every) for (const { mesh } of parts) mesh.visible = mesh.count > 0;
  }
  return { group, draw };
}
