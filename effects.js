// Things around the vehicles: soft shadows underneath, lamps, tyre marks, smoke and dust.
import * as THREE from 'three';
import { nearer } from './world.js';
import { look } from './conditions.js';

const { abs, min, max, floor, sin, cos, hypot } = Math;
const MARKS = 1200, PUFFS = 160, SPRAY = 480, SPARKS = 200;

// A soft round spot, drawn once and used for everything here.
function spot(power, black = false) { // black: fades to black instead of to nothing, for light that is added
  const n = 64, px = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { const d = hypot((i % n + 0.5) / n * 2 - 1, (floor(i / n) + 0.5) / n * 2 - 1); const v = 255 * max(0, 1 - d) ** power; px.set(black ? [v, v, v, 255] : [255, 255, 255, v], i * 4); }
  const t = new THREE.DataTexture(px, n, n); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
// Lies on the street like its markings: painted right after them and before the vehicles, see world.js.
const flat = (o, Kind = THREE.MeshBasicMaterial) => { const m = new Kind({ blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, ...o }); m.onBeforeCompile = nearer; m.customProgramCacheKey = () => 'flat'; return m; };

// Rubber blocks press dark grooves into the snow; the ridges between them stay light.
function treadPicture() {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 64; g.fillStyle = '#5b5b5b'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#e6e6e6'; g.lineWidth = 7;
  for (let y = -32; y <= 96; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(32, y + 18); g.lineTo(64, y); g.stroke(); } g.fillStyle = '#d8d8d8'; for (const x of [0, 30, 60]) g.fillRect(x, 0, 4, 64);
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 3.2); t.anisotropy = 8; return t;
}
// ground(x, z) gives [height, slopeX, slopeZ]; most: how many vehicles can cast a shadow
export function makeEffects(most) {
  const group = new THREE.Group(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), r = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3();
  const shadeMat = flat({ color: 0, map: spot(0.8), opacity: 0.62 });
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadeMat, most);
  shade.renderOrder = -4; shade.frustumCulled = false; shade.count = 0;

  // Tyre marks: one mesh, whose oldest pieces are overwritten first. grey: how light they are, most: how opaque, gap: metres between pieces
  function trail(material, order, grey, most, gap) {
    const marks = new THREE.BufferGeometry(), at = new Float32Array(MARKS * 12), dark = new Float32Array(MARKS * 16), along = new Float32Array(MARKS * 8), idx = []; let next = 0;
    for (let i = 0; i < MARKS; i++) { const k = i * 4; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    marks.setAttribute('position', new THREE.BufferAttribute(at, 3).setUsage(THREE.DynamicDrawUsage)); marks.setAttribute('color', new THREE.BufferAttribute(dark, 4).setUsage(THREE.DynamicDrawUsage)); marks.setAttribute('uv', new THREE.BufferAttribute(along, 2).setUsage(THREE.DynamicDrawUsage)); marks.setIndex(idx);
    const mesh = new THREE.Mesh(marks, material); mesh.renderOrder = order; mesh.frustumCulled = false;
    function mark(track, x, z, yaw, width, strength, ground) { // track: remembers where this wheel's last piece ended
      if (strength < 0.05) { track.last = null; return; }
      const dMove = track.last ? hypot(x - track.last.x, z - track.last.z) : 0;
      if (track.last && dMove < gap) return;
      // Orient ribbon perpendicular to motion vector so sideways drifts stay full width instead of pinching to zero.
      const dirYaw = dMove > 0.05 ? Math.atan2(x - track.last.x, z - track.last.z) : yaw;
      const edge = side => { const ex = x + cos(dirYaw) * width / 2 * side, ez = z - sin(dirYaw) * width / 2 * side; return [ex, ground(ex, ez)[0] + 0.015, ez]; };
      const now = { x, z, a: edge(1), b: edge(-1), strength, way: ((track.last?.way ?? 0) + dMove) % 60 };
      if (track.last && dMove < 4) {
        const { a, b, strength: before, way } = track.last, to = way + dMove; // `way` starts again now and then to stay exact
        at.set([...a, ...b, ...now.a, ...now.b], next * 12); dark.fill(grey, next * 16, next * 16 + 16); along.set([0, way, 1, way, 0, to, 1, to], next * 8);
        for (const [k, o] of [before, before, strength, strength].entries()) dark[next * 16 + k * 4 + 3] = min(most, o * most);
        for (const [name, size] of [['position', 12], ['color', 16], ['uv', 8]]) { marks.attributes[name].addUpdateRange(next * size, size); marks.attributes[name].needsUpdate = true; }
        next = (next + 1) % MARKS;
      }
      track.last = now;
    }
    return { mesh, mark, clear() { next = 0; dark.fill(0); marks.attributes.color.clearUpdateRanges(); marks.attributes.color.needsUpdate = true; } };
  }
  const rubber = trail(flat({ vertexColors: true, side: THREE.DoubleSide }), -4.5, 0.01, 0.7, 0.35);
  // In snow every wheel presses in its tread.
  const tread = treadPicture(), pressed = trail(flat({ vertexColors: true, side: THREE.DoubleSide, map: tread, bumpMap: tread, bumpScale: 6, roughness: 0.75, flatShading: true, color: 0xa9b6c6 }, THREE.MeshStandardMaterial), -4.6, 1, 0.8, 0.9);

  // Smoke and dust: soft puffs that turn to the camera, grow and fade.
  const cloud = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: spot(1.6), transparent: true, depthWrite: false }), PUFFS), puffs = [];
  // The brightness of an instance colour cannot fade it out, so its fourth number travels in its own attribute.
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1).setUsage(THREE.DynamicDrawUsage); cloud.geometry.setAttribute('fade', fade);
  cloud.material.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float fade; varying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  cloud.setColorAt(0, new THREE.Color()); cloud.renderOrder = 2; cloud.frustumCulled = false; cloud.count = 0;
  const SMOKE = new THREE.Color(0.36, 0.36, 0.38), DUST = new THREE.Color(0.27, 0.21, 0.14), WHITE = new THREE.Color(0.78, 0.83, 0.9);
  function puff(x, y, z, vx, vz, dust, strength, color = dust ? DUST : SMOKE) {
    if (puffs.length === PUFFS) puffs.shift();
    puffs.push({ x: x + Math.random() * 0.3 - 0.15, y: y + 0.15, z: z + Math.random() * 0.3 - 0.15, vx: vx * 0.25 + Math.random() - 0.5, vz: vz * 0.25 + Math.random() - 0.5, age: 0, life: dust ? 1.1 : 1.5, dust, color, strength: min(1, strength), turn: Math.random() * 6 });
  }

  // The glow of head and tail lamps. Light is added to the picture, so it shows by day only as much as real lamps do.
  const glowCap = most * 4;
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: spot(3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }), glowCap), tint = new THREE.Color(), away = new THREE.Vector3();
  glow.setColorAt(0, tint); glow.renderOrder = 3; glow.frustumCulled = false;
  const lamps = { front: 0.35 }; let blink = 0, wink = 0; // front: brighter in bad weather
  function shine(dt, vehicles, camera, ground) {
    let n = 0; blink = (blink + dt * 2.6) % 1; wink = (wink + dt * 1.4) % 1;
    for (const v of vehicles) {
      const distCam = hypot(v.x - camera.position.x, v.z - camera.position.z);
      if (v.beacon && distCam < 280 && n + 2 <= glowCap) {
        const [bh, bsx, bsz] = ground(v.x, v.z), bTop = v.spec.tall + 0.11;
        for (const side of [-1, 1]) { // police car red/blue roof lamps matching models.js ±0.30 spacing
          if ((blink * 4 | 0) % 2 || (blink < 0.5) !== (side < 0)) continue;
          const bx = cos(v.yaw) * side * 0.30, bz = -sin(v.yaw) * side * 0.30;
          p.set(v.x + bx, bh + bTop + bsx * bx + bsz * bz, v.z + bz);
          away.copy(camera.position).sub(p); const d = away.length(); if (d > 1e-4) p.addScaledVector(away, 0.15 / d);
          glow.setMatrixAt(n, m.compose(p, camera.quaternion, s.setScalar(1.4 * (1 + d / 70))));
          glow.setColorAt(n++, side < 0 ? tint.setRGB(7, 0.2, 0.2) : tint.setRGB(0.3, 0.7, 8));
        }
      }
      const speed = v.v ?? v.vx, slower = dt ? ((v.before ?? speed) - speed) / dt : 0; v.before = speed;
      v.brake = v.braking ?? (slower > 1.2 || abs(speed) < 0.2) ? 0.15 : max(0, (v.brake ?? 0) - dt); // a moment longer, so that it does not flicker
      if (n + 6 > glowCap || distCam > 260) continue;
      const [h, sx, sz] = ground(v.x, v.z), fx = sin(v.yaw), fz = cos(v.yaw), tip = v.tip ?? 0, amber = v.signal && (wink + v.look) % 1 < 0.5, reversing = speed < -0.5;
      v.spec.lamps.forEach(([x, y, z], back) => {
        for (const side of [...x ? [x, -x] : [0], ...amber ? [v.signal * max(0.2, x + 0.02)] : []]) {
          if (n >= glowCap) break;
          const lx = side * cos(tip) - y * sin(tip), ly = side * sin(tip) + y * cos(tip), dx = fz * lx + fx * z, dz = -fx * lx + fz * z;
          p.set(v.x + dx, h + 0.02 + ly + sx * dx + sz * dz, v.z + dz); away.copy(camera.position).sub(p); const d = away.length(); if (d < 1e-4) continue;
          const facing = (away.x * fx + away.z * fz) / d * (back ? -1 : 1); if (facing < 0.05) continue; // seen from the side or from behind
          const turns = amber && abs(side) !== x, on = turns ? 1 : back ? (reversing ? 0.9 : v.brake > 0 ? 1 : 0.12) : v.light ?? lamps.front;
          p.addScaledVector(away, min(0.12, d * 0.1) / d);
          glow.setMatrixAt(n, m.compose(p, camera.quaternion, s.setScalar((back ? 0.42 : 0.5) * (0.7 + 0.3 * on) * (1 + d / 60)))); // a lamp far away still catches the eye
          glow.setColorAt(n++, turns ? tint.setRGB(6 * facing, 1.9 * facing, 0.05 * facing) : back && reversing ? tint.setRGB(4.5 * facing, 4.4 * facing, 4 * facing) : back ? tint.setRGB(5 * on * facing, 0.12 * on * facing, 0.06 * on * facing) : tint.setRGB(3 * on * facing, 2.9 * on * facing, 2.5 * on * facing));
        }
      });
    }
    glow.count = n; glow.visible = n > 0;
    if (n > 0) glow.instanceMatrix.needsUpdate = glow.instanceColor.needsUpdate = true;
  }

  // Separate pools so heavy rain spray never wipes out collision sparks.
  const sparkBits = [], sprayBits = [];
  const sparkMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: spot(0.9), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, side: THREE.DoubleSide }), SPARKS);
  const sprayMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: spot(0.9), transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide }), SPRAY);
  const way = new THREE.Vector3(), side = new THREE.Vector3(), out = new THREE.Vector3();
  sparkMesh.setColorAt(0, tint); sparkMesh.renderOrder = 3; sparkMesh.frustumCulled = false; sparkMesh.count = 0;
  sprayMesh.setColorAt(0, tint); sprayMesh.renderOrder = 3; sprayMesh.frustumCulled = false; sprayMesh.count = 0;
  const any = n => (Math.random() * 2 - 1) * n;
  const pushBit = (list, cap, b) => { if (list.length === cap) list.shift(); list.push({ age: 0, ...b }); };
  function spray(x, y, z, vx, vz, away, yaw, snow = false) { // `away`: to which side of the car the water goes
    const v = hypot(vx, vz), s = Math.sign(away) * min(5, v * 0.22);
    for (let i = 0; i < 3; i++) pushBit(sprayBits, SPRAY, { x: x + any(0.15), y: y + 0.05, z: z + any(0.15), vx: vx * 0.35 + cos(yaw) * s * Math.random() * 1.4 + any(0.6), vy: 1 + Math.random() * min(3.4, v * 0.16), vz: vz * 0.35 - sin(yaw) * s * Math.random() * 1.4 + any(0.6), life: 0.75, snow });
    if (Math.random() < 0.3) puff(x, y, z, vx, vz, false, snow ? 0.6 : 0.25, snow ? WHITE : undefined);
  }
  function sparks(x, y, z, vx, vz, hard) {
    for (let i = 0; i < min(40, hard * 5); i++) pushBit(sparkBits, SPARKS, { x, y: y + any(0.25), z, vx: vx * 0.4 + any(4), vy: Math.random() * 4, vz: vz * 0.4 + any(4), life: 0.4 + Math.random() * 0.6, spark: true });
  }
  function stepPool(list, mesh, dt, camera, ground, isSpark) {
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i]; b.age += dt; if (b.age > b.life) { list.splice(i, 1); continue; }
      b.vy -= 9.81 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.vy < 0) { const h = ground(b.x, b.z)[0]; if (b.y < h) { if (!isSpark) { list.splice(i, 1); continue; } b.y = h; b.vy *= -0.4; b.vx *= 0.6; b.vz *= 0.6; } }
    }
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      way.set(b.vx, b.vy, b.vz); const v = way.length() || 1, k = 1 - b.age / b.life; way.divideScalar(v);
      out.copy(camera.position).sub(p.set(b.x, b.y, b.z)).normalize();
      side.crossVectors(out, way);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0).cross(way);
      side.normalize(); out.crossVectors(side, way);
      const wide = isSpark ? 0.02 : b.snow ? 0.05 : 0.03, long = b.snow ? 0.06 + v * 0.004 : min(0.45, 0.03 + v * (isSpark ? 0.03 : 0.018));
      mesh.setMatrixAt(i, m.makeBasis(side.multiplyScalar(wide), way.multiplyScalar(long), out).setPosition(p));
      mesh.setColorAt(i, isSpark ? tint.setRGB(14 * k, 5 * k * k, 1.2 * k * k) : tint.setRGB(0.55 * k, 0.6 * k, 0.66 * k).multiplyScalar(b.snow ? 1.5 : 0.9).multiply(look.day.value));
    }
    mesh.count = list.length; mesh.visible = list.length > 0;
    if (list.length > 0) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
  }
  function fly(dt, camera, ground) {
    stepPool(sparkBits, sparkMesh, dt, camera, ground, true);
    stepPool(sprayBits, sprayMesh, dt, camera, ground, false);
  }

  // The patch of road that the lamps of the other vehicles light up. The player's own lamps are real lights, see main.js.
  const lit = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), flat({ map: spot(1.2, true), fog: false, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }), most); lit.renderOrder = -4.1; lit.frustumCulled = false; lit.count = 0;

  group.add(shade, rubber.mesh, cloud, glow, sparkMesh, sprayMesh, pressed.mesh, lit);
  return {
    group, lamps, mark: rubber.mark, press: pressed.mark, puff, spray, sparks,
    clear() { rubber.clear(); pressed.clear(); puffs.length = sparkBits.length = sprayBits.length = 0; },
    draw(dt, vehicles, camera, ground) {
      const day = look.day.value;
      shadeMat.opacity = 0.25 + 0.37 * min(1, max(0, (day.r + day.g + day.b) / 3));
      shade.count = min(most, vehicles.length); let n = 0; const strong = 0.5 * min(1, max(0, lamps.front - 0.5)) * (1 + look.snow.value); lit.material.color.setRGB(strong, strong * 0.88, strong * 0.68);
      for (let i = 0; i < shade.count; i++) {
        const v = vehicles[i], [h, sx, sz] = ground(v.x, v.z);
        q.setFromUnitVectors(up, normal.set(-sx, 1, -sz).normalize()).multiply(r.setFromAxisAngle(up, v.yaw));
        shade.setMatrixAt(i, m.compose(p.set(v.x, h + 0.02, v.z), q, s.set(v.spec.wide * 1.45, 1, v.spec.long * 1.22)));
        if (strong && v.light === undefined) { const d = v.spec.long / 2 + 6, fx = sin(v.yaw) * d, fz = cos(v.yaw) * d; lit.setMatrixAt(n++, m.compose(p.set(v.x + fx, h + 0.02 + sx * fx + sz * fz, v.z + fz), q, s.set(6, 1, 14))); }
      }
      if (shade.count > 0) shade.instanceMatrix.needsUpdate = true;
      shade.visible = shade.count > 0;
      if (n > 0) lit.instanceMatrix.needsUpdate = true;
      lit.count = n; lit.visible = n > 0;
      shine(dt, vehicles, camera, ground); fly(dt, camera, ground);
      for (let i = puffs.length - 1; i >= 0; i--) { const o = puffs[i]; o.age += dt; if (o.age > o.life) puffs.splice(i, 1); }
      puffs.forEach((o, i) => {
        const k = o.age / o.life, slow = Math.exp(-1.5 * dt); o.vx *= slow; o.vz *= slow; o.x += o.vx * dt; o.z += o.vz * dt; o.y += (o.dust ? 0.5 : 0.9) * dt;
        q.copy(camera.quaternion).multiply(r.setFromAxisAngle(p.set(0, 0, 1), o.turn + k * 0.6));
        cloud.setMatrixAt(i, m.compose(p.set(o.x, o.y + k * 0.3, o.z), q, s.setScalar(0.5 + 2.2 * Math.sqrt(k))));
        cloud.setColorAt(i, tint.copy(o.color).multiply(look.day.value)); fade.array[i] = o.strength * 0.4 * min(1, k * 8) * (1 - k) ** 1.5;
      });
      cloud.count = puffs.length; cloud.visible = puffs.length > 0;
      if (puffs.length > 0) cloud.instanceMatrix.needsUpdate = cloud.instanceColor.needsUpdate = fade.needsUpdate = true;
    },
  };
}
