// Things the vehicles leave behind: soft shadows underneath, tyre marks, smoke and dust.
import * as THREE from 'three';
import { nearer } from './world.js';

const { min, max, floor, sin, cos, hypot } = Math;
const MARKS = 1200, PUFFS = 90;

// A soft round spot, drawn once and used for everything here.
function spot(power) {
  const n = 64, px = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { const d = hypot((i % n + 0.5) / n * 2 - 1, (floor(i / n) + 0.5) / n * 2 - 1); px.set([255, 255, 255, 255 * max(0, 1 - d) ** power], i * 4); }
  const t = new THREE.DataTexture(px, n, n); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
// Lies on the street like its markings: painted right after them and before the vehicles, see world.js.
const flat = o => { const m = new THREE.MeshBasicMaterial({ blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, ...o }); m.onBeforeCompile = nearer; m.customProgramCacheKey = () => 'flat'; return m; };

// ground(x, z) gives [height, slopeX, slopeZ]; most: how many vehicles can cast a shadow
export function makeEffects(most) {
  const group = new THREE.Group(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), r = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3();
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), flat({ color: 0, map: spot(0.8), opacity: 0.62 }), most);
  shade.renderOrder = -4; shade.frustumCulled = false; shade.count = 0;

  // Tyre marks: one mesh, whose oldest pieces are overwritten first.
  const marks = new THREE.BufferGeometry(), at = new Float32Array(MARKS * 12), dark = new Float32Array(MARKS * 16), idx = []; let next = 0;
  for (let i = 0; i < MARKS; i++) { const k = i * 4; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  marks.setAttribute('position', new THREE.BufferAttribute(at, 3).setUsage(THREE.DynamicDrawUsage)); marks.setAttribute('color', new THREE.BufferAttribute(dark, 4).setUsage(THREE.DynamicDrawUsage)); marks.setIndex(idx);
  const rubber = new THREE.Mesh(marks, flat({ vertexColors: true, side: THREE.DoubleSide })); rubber.renderOrder = -4.5; rubber.frustumCulled = false;
  function mark(track, x, z, yaw, width, strength, ground) { // track: remembers where this wheel's last piece ended
    if (strength < 0.05) { track.last = null; return; }
    const edge = side => { const ex = x + cos(yaw) * width / 2 * side, ez = z - sin(yaw) * width / 2 * side; return [ex, ground(ex, ez)[0] + 0.015, ez]; };
    if (track.last && hypot(track.last.x - x, track.last.z - z) < 0.35) return;
    const now = { x, z, a: edge(1), b: edge(-1), strength };
    if (track.last && hypot(track.last.x - x, track.last.z - z) < 4) {
      const { a, b, strength: before } = track.last;
      at.set([...a, ...b, ...now.a, ...now.b], next * 12); dark.fill(0.01, next * 16, next * 16 + 16);
      for (const [k, o] of [before, before, strength, strength].entries()) dark[next * 16 + k * 4 + 3] = min(0.7, o * 0.7);
      for (const [name, size] of [['position', 12], ['color', 16]]) { marks.attributes[name].addUpdateRange(next * size, size); marks.attributes[name].needsUpdate = true; }
      next = (next + 1) % MARKS;
    }
    track.last = now;
  }

  // Smoke and dust: soft puffs that turn to the camera, grow and fade.
  const cloud = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: spot(1.6), transparent: true, depthWrite: false }), PUFFS), puffs = [];
  // The brightness of an instance colour cannot fade it out, so its fourth number travels in its own attribute.
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1).setUsage(THREE.DynamicDrawUsage); cloud.geometry.setAttribute('fade', fade);
  cloud.material.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float fade; varying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  cloud.setColorAt(0, new THREE.Color()); cloud.renderOrder = 2; cloud.frustumCulled = false; cloud.count = 0;
  const SMOKE = new THREE.Color(0.36, 0.36, 0.38), DUST = new THREE.Color(0.27, 0.21, 0.14);
  function puff(x, y, z, vx, vz, dust, strength) {
    if (puffs.length === PUFFS) puffs.shift();
    puffs.push({ x: x + Math.random() * 0.3 - 0.15, y: y + 0.15, z: z + Math.random() * 0.3 - 0.15, vx: vx * 0.25 + Math.random() - 0.5, vz: vz * 0.25 + Math.random() - 0.5, age: 0, life: dust ? 1.1 : 1.5, dust, strength: min(1, strength), turn: Math.random() * 6 });
  }

  group.add(shade, rubber, cloud);
  return {
    group, mark, puff,
    clear() { dark.fill(0); marks.attributes.color.clearUpdateRanges(); marks.attributes.color.needsUpdate = true; puffs.length = 0; },
    draw(dt, vehicles, camera, ground) {
      shade.count = min(most, vehicles.length);
      for (let i = 0; i < shade.count; i++) {
        const v = vehicles[i], [h, sx, sz] = ground(v.x, v.z);
        q.setFromUnitVectors(up, normal.set(-sx, 1, -sz).normalize()).multiply(r.setFromAxisAngle(up, v.yaw));
        shade.setMatrixAt(i, m.compose(p.set(v.x, h + 0.02, v.z), q, s.set(v.spec.wide * 1.45, 1, v.spec.long * 1.22)));
      }
      shade.instanceMatrix.needsUpdate = true;
      for (let i = puffs.length - 1; i >= 0; i--) { const o = puffs[i]; o.age += dt; if (o.age > o.life) puffs.splice(i, 1); }
      puffs.forEach((o, i) => {
        const k = o.age / o.life, slow = Math.exp(-1.5 * dt); o.vx *= slow; o.vz *= slow; o.x += o.vx * dt; o.z += o.vz * dt; o.y += (o.dust ? 0.5 : 0.9) * dt;
        q.copy(camera.quaternion).multiply(r.setFromAxisAngle(p.set(0, 0, 1), o.turn + k * 0.6));
        cloud.setMatrixAt(i, m.compose(p.set(o.x, o.y + k * 0.3, o.z), q, s.setScalar(0.5 + 2.2 * Math.sqrt(k))));
        cloud.setColorAt(i, o.dust ? DUST : SMOKE); fade.array[i] = o.strength * 0.4 * min(1, k * 8) * (1 - k) ** 1.5;
      });
      cloud.count = puffs.length; cloud.visible = puffs.length > 0; cloud.instanceMatrix.needsUpdate = cloud.instanceColor.needsUpdate = fade.needsUpdate = true;
    },
  };
}
