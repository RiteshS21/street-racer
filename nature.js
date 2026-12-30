// Weather and nature worked out by the graphics card: clouds, waves, puddles and grass.
import * as THREE from 'three';
import { look } from './conditions.js';

const { sin, cos, floor, min, max, sqrt, PI, hypot } = Math;
export const clock = { value: 0 }; // seconds, shared by everything that moves in the wind

// Draws one shader over a whole target. Nothing here needs depth.
const eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), sheet = new THREE.BufferGeometry();
sheet.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
export function screen(uniforms, fragmentShader) {
  const mat = new THREE.ShaderMaterial({ uniforms, fragmentShader, vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }', depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(sheet, mat);
  mesh.frustumCulled = false;
  return { uniforms, draw(renderer, target) { const before = renderer.getRenderTarget(); renderer.setRenderTarget(target); renderer.render(mesh, eye); renderer.setRenderTarget(before); }, dispose() { mat.dispose(); } };
}

// Puddles: the same formula for the picture and for the spray under the wheels.
export const PUDDLE = `float puddle(vec2 p, float wet) {
  float a = sin(p.x * 0.21 + 1.3 * sin(p.y * 0.13)) * sin(p.y * 0.19 + 1.7 * sin(p.x * 0.11)) + 0.12 * sin(p.x * 0.9 + 1.5 * sin(p.y * 0.7)) * sin(p.y * 0.8 + sin(p.x * 1.1));
  return smoothstep(0.74 - 0.42 * wet, 0.84 - 0.36 * wet, a); }`;
export const inPuddle = (x, z, wet = 0) => {
  const a = sin(x * 0.21 + 1.3 * sin(z * 0.13)) * sin(z * 0.19 + 1.7 * sin(x * 0.11)) + 0.12 * sin(x * 0.9 + 1.5 * sin(z * 0.7)) * sin(z * 0.8 + sin(x * 1.1));
  return a > 0.79 - 0.39 * wet;
};

/* ---------- noise ---------- */
// A cube of cloud-like noise that repeats without a seam: rounded lumps (Worley) in three sizes.
let cube;
export function noise3() {
  if (cube) return cube;
  const n = 32, px = new Uint8Array(n ** 3 * 2); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const layers = [4, 8, 16].map(cells => ({ cells, at: Array.from({ length: cells ** 3 }, () => [rnd(), rnd(), rnd()]) }));
  const lump = ({ cells, at }, x, y, z) => {
    const u = x / n * cells, v = y / n * cells, w = z / n * cells, i = floor(u), j = floor(v), k = floor(w); let best = 9;
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (let c = k - 1; c <= k + 1; c++) {
      const q = at[((a + cells) % cells * cells + (b + cells) % cells) * cells + (c + cells) % cells], dx = a + q[0] - u, dy = b + q[1] - v, dz = c + q[2] - w;
      best = min(best, dx * dx + dy * dy + dz * dz);
    }
    return 1 - min(1, sqrt(best));
  };
  for (let z = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const [a, b, c] = layers.map(l => lump(l, x, y, z));
    px[o++] = 255 * (a * 0.6 + b * 0.28 + c * 0.12); px[o++] = 255 * (b * 0.65 + c * 0.35);
  }
  cube = new THREE.Data3DTexture(px, n, n, n);
  Object.assign(cube, { format: THREE.RGFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, unpackAlignment: 1, needsUpdate: true });
  return cube;
}

/* ---------- clouds ---------- */
// Real volumes, followed step by step with the sunlight that reaches each step. That is too much work for every frame, and clouds
// change slowly, so a picture of the whole sky is made one tile at a time, and the sky fades from the last picture to the next.
export function makeClouds(sky, sunDir, small) {
  const W = small ? 1024 : 2048, H = W / 4, NX = 16, NY = 4, tiles = NX * NY;
  const targets = [0, 1, 2].map(() => { const t = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false }); t.texture.wrapS = THREE.RepeatWrapping; t.scissorTest = true; return t; });
  const pass = screen({ lumps: { value: noise3() }, sun: { value: sunDir }, day: look.day, sunny: look.sunny, time: { value: 0 } }, `
    precision highp sampler3D; varying vec2 vUv; uniform sampler3D lumps; uniform vec3 sun, day, sunny; uniform float time;
    float density(vec3 p, bool fine) {
      float h = (p.y - 900.0) / 1300.0; if (h < 0.0 || h > 1.0) return 0.0;
      p.x += time * 14.0;
      float where = texture(lumps, p.xzy * vec3(1.0, 1.0, 0.3) / 15000.0).r * 0.55 + texture(lumps, p / 5200.0 + 0.37).r * 0.45;
      float d = where - mix(0.50, 0.66, h) - 0.25 * smoothstep(0.12, 0.0, h);
      if (d < 0.0) return 0.0;
      if (fine) d -= 0.10 * (1.0 - texture(lumps, p / 1300.0).g) + 0.05 * (1.0 - texture(lumps, p / 420.0).g) - 0.05;
      return clamp(d * 7.0, 0.0, 1.0);
    }
    void main() {
      float y = vUv.y * vUv.y, a = (vUv.x - 0.5) * 6.2831853; vec3 dir = vec3(cos(a) * sqrt(1.0 - y * y), y, sin(a) * sqrt(1.0 - y * y));
      gl_FragColor = vec4(0.0); if (y < 0.03) return;
      float from = 900.0 / y, to = min(2200.0 / y, from + 9000.0), len = (to - from) / 64.0;
      float t = from + len * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), light = 1.0; vec3 sum = vec3(0.0);
      float c = dot(dir, sun), phase = 0.55 + 0.45 * min(3.5, 0.51 / pow(1.49 - 1.4 * c, 1.5)); // brighter towards the sun: the silver lining
      for (int i = 0; i < 64; i++, t += len) {
        vec3 p = dir * t; float d = density(p, true); if (d <= 0.0) continue;
        float shade = 0.0; for (int k = 1; k <= 4; k++) shade += density(p + sun * float(k * k) * 45.0, false) * float(2 * k - 1) * 45.0;
        float direct = exp(-shade * 0.012) + 0.22 * exp(-shade * 0.0025), take = exp(-d * min(len, 160.0) * 0.022);
        vec3 lit = sunny * vec3(2.5, 2.2, 1.85) * direct * phase + day * vec3(0.36, 0.45, 0.60) * (0.55 + 0.45 * (p.y - 900.0) / 1300.0);
        sum += light * (1.0 - take) * lit; light *= take; if (light < 0.02) break;
      }
      gl_FragColor = clamp(vec4(sum, 1.0 - light) * smoothstep(0.03, 0.10, y), 0.0, 20.0);
    }`);
  const u = sky.material.uniforms; Object.assign(u, look, { cloudA: { value: targets[0].texture }, cloudB: { value: targets[0].texture }, cloudMix: { value: 0 }, moon: { value: sunDir } });
  u.cloudCoverage.value = 0; // these replace the sky's own flat clouds
  sky.material.fragmentShader = sky.material.fragmentShader.replace('varying vec3 vWorldPosition;', 'varying vec3 vWorldPosition; uniform sampler2D cloudA, cloudB; uniform float cloudMix, veil, night; uniform vec3 haze, day, moon;')
    .replace('gl_FragColor = vec4( min(', `if (night > 0.0) { // a dark blue sky with stars and the moon
        vec3 cell = floor(direction * 190.0), at = fract(direction * 190.0) - 0.5; float pick = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453), m = dot(direction, moon);
        float star = step(0.9965, pick) * smoothstep(0.42, 0.0, length(at)) * (0.4 + 3.0 * fract(pick * 7919.0)) * smoothstep(0.0, 0.25, direction.y);
        texColor = texColor * (1.0 - night) + night * (day * mix(vec3(1.15), vec3(0.42, 0.45, 0.55), sqrt(max(direction.y, 0.0))) + showSunDisc * (vec3(0.8, 0.88, 1.0) * star * 0.5 + vec3(0.95, 0.97, 1.0) * (4.0 * smoothstep(0.99988, 0.99992, m) + 0.05 * pow(max(m, 0.0), 220.0)))); }
      if (direction.y > 0.0 && veil < 0.99) { vec2 at = vec2(atan(direction.z, direction.x) / 6.2831853 + 0.5, sqrt(direction.y)); vec4 c = vec4(0.0); // the average of a few points next to each other hides the grain
        if (cloudMix <= 0.0) { for (int i = 0; i < 5; i++) { vec2 o = at + (i == 0 ? vec2(0.0) : i == 1 ? vec2(1.5, 0.5) : i == 2 ? vec2(-0.5, 1.5) : i == 3 ? vec2(-1.5, -0.5) : vec2(0.5, -1.5)) / vec2(${W}.0, ${H}.0); c += 0.2 * texture2D(cloudA, o); } }
        else if (cloudMix >= 1.0) { for (int i = 0; i < 5; i++) { vec2 o = at + (i == 0 ? vec2(0.0) : i == 1 ? vec2(1.5, 0.5) : i == 2 ? vec2(-0.5, 1.5) : i == 3 ? vec2(-1.5, -0.5) : vec2(0.5, -1.5)) / vec2(${W}.0, ${H}.0); c += 0.2 * texture2D(cloudB, o); } }
        else { for (int i = 0; i < 5; i++) { vec2 o = at + (i == 0 ? vec2(0.0) : i == 1 ? vec2(1.5, 0.5) : i == 2 ? vec2(-0.5, 1.5) : i == 3 ? vec2(-1.5, -0.5) : vec2(0.5, -1.5)) / vec2(${W}.0, ${H}.0); c += 0.2 * mix(texture2D(cloudA, o), texture2D(cloudB, o), cloudMix); } }
        texColor = texColor * (1.0 - c.a) + c.rgb; }
      texColor = mix(texColor, haze * (1.0 + 0.35 * max(direction.y, 0.0)), veil); // a grey sky, the same grey as the distance
      gl_FragColor = vec4( min(`);
  let back = 1, shown = 0, before = 0, piece = 0, wait = 0, first = true, fading = false, started = false;
  return {
    renew() {
      first = !started; fading = false; piece = wait = 0;
    }, // rebuilds progressively into back target and crossfades without blanking the sky
    step(renderer) {
      if (look.veil.value >= 0.99 && started) return;
      if (fading) {
        u.cloudMix.value = min(1, u.cloudMix.value + 0.05);
        if (u.cloudMix.value >= 1) { fading = false; u.cloudA.value = u.cloudB.value; }
        return;
      }
      if (!first && wait++ % 4) return;
      const t = targets[back]; if (!piece) pass.uniforms.time.value = clock.value;
      t.scissor.set(piece % NX * W / NX, floor(piece / NX) * H / NY, W / NX, H / NY); pass.draw(renderer, t);
      piece++; if (!first && started) u.cloudMix.value = piece / tiles;
      if (piece < tiles) return;
      const wasFirst = first || !started;
      first = false; started = true; piece = 0; before = shown; shown = back; back = 3 - before - shown; if (back === before || back === shown) back = [0, 1, 2].find(i => i !== before && i !== shown);
      u.cloudA.value = targets[before].texture; u.cloudB.value = targets[shown].texture; u.cloudMix.value = 0;
      if (wasFirst) fading = true;
    },
  };
}

/* ---------- waves ---------- */
// 48 waves whose sizes follow the spectrum measured on real seas (JONSWAP), added up on a square that repeats without a seam.
export const SEA = 64; // metres
export function seaWaves(wind = 6, count = 48) {
  let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, G = 9.81, peak = 0.855 * G / wind, all = [];
  for (let i = -24; i <= 24; i++) for (let j = -24; j <= 24; j++) {
    if (i < 0 || (i === 0 && j <= 0)) continue; // the wind blows towards +x; skip conjugate duplicates
    const kx = i * 2 * PI / SEA, kz = j * 2 * PI / SEA, k = hypot(kx, kz);
    const w = sqrt(G * k), r = Math.exp(-((w - peak) ** 2) / (2 * (w > peak ? 0.09 : 0.07) ** 2 * peak * peak));
    const power = 0.0081 * G * G / w ** 5 * Math.exp(-1.25 * (peak / w) ** 4) * 3.3 ** r, spread = 2 / PI * (kx / k) ** 2;
    all.push([kx, kz, sqrt(2 * power * spread * (G / (2 * w)) / k * (2 * PI / SEA) ** 2), rnd() * 2 * PI]); // power per frequency, turned into the height of this wave
  }
  return all.sort((a, b) => b[2] * hypot(b[0], b[1]) - a[2] * hypot(a[0], a[1])).slice(0, count);
}
export function makeWaves() {
  const target = new THREE.WebGLRenderTarget(128, 128, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  const list = seaWaves(), pass = screen({ waves: { value: list.map(w => new THREE.Vector4(...w)) }, time: clock }, `
    varying vec2 vUv; uniform vec4 waves[${list.length}]; uniform float time;
    void main() { vec3 s = vec3(0.0); vec2 p = vUv * ${SEA.toFixed(1)};
      for (int i = 0; i < ${list.length}; i++) { vec4 w = waves[i]; float a = dot(w.xy, p) - sqrt(9.81 * length(w.xy)) * time + w.w; s += w.z * vec3(cos(a), -w.xy * sin(a)); }
      gl_FragColor = vec4(s, 1.0); }`);
  return { texture: target.texture, needed: false, away: Infinity, level: 0, step(renderer) { if (this.needed) pass.draw(renderer, target); this.needed = false; } };
}
export const WAVE_SLOPE = `vec3 waveAt(sampler2D sea, vec2 p) { vec3 a = texture2D(sea, p / ${SEA.toFixed(1)}).xyz, b = texture2D(sea, vec2(0.8 * p.x + 0.6 * p.y, 0.8 * p.y - 0.6 * p.x) / 9.0).xyz; return vec3(a.x + 0.1 * b.x, a.yz + 0.8 * vec2(0.8 * b.y - 0.6 * b.z, 0.6 * b.y + 0.8 * b.z)); }`;

/* ---------- grass ---------- */
// Tufts of grass around the camera only. Which ones grow where depends on the place alone, so the same tuft is there when you come back.
const PATCH = 3, TUFTS = 9;
export function makeGrass(reach) {
  const g = new THREE.InstancedBufferGeometry(), p = [], tip = [], idx = []; let seed = 5; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let b = 0; b < 9; b++) {
    const a = rnd() * 6.3, d = sqrt(rnd()) * 0.32, x = cos(a) * d, z = sin(a) * d, t = rnd() * 6.3, h = 0.16 + rnd() * 0.2, w = 0.014, lx = cos(a) * h * 0.4, lz = sin(a) * h * 0.4, n = p.length / 3;
    p.push(x - cos(t) * w, 0, z - sin(t) * w, x + cos(t) * w, 0, z + sin(t) * w, x + lx * 0.35 - cos(t) * w * 0.7, h * 0.6, z + lz * 0.35 - sin(t) * w * 0.7, x + lx * 0.35 + cos(t) * w * 0.7, h * 0.6, z + lz * 0.35 + sin(t) * w * 0.7, x + lx, h, z + lz);
    tip.push(0, 0, 0.6, 0.6, 1); idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2, n + 2, n + 3, n + 4);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1)); g.setIndex(idx);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); // lit like the ground it stands on
  const n = Math.ceil(reach / PATCH), most = (2 * n + 1) ** 2 * TUFTS, spots = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('spot', spots); g.instanceCount = 0;
  const material = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), middle = { value: new THREE.Vector2() };
  material.onBeforeCompile = s => {
    Object.assign(s.uniforms, { time: clock, middle, snow: look.snow });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 spot; attribute float tip; uniform float time; uniform vec2 middle; varying vec3 vLeaf;')
      .replace('#include <begin_vertex>', `float turn = fract(spot.x * 7.31 + spot.z * 3.77) * 6.28, cs = cos(turn), sn = sin(turn), size = spot.w * smoothstep(${reach.toFixed(1)}, ${(reach * 0.6).toFixed(1)}, distance(spot.xz, middle));
        vec3 transformed = vec3(cs * position.x - sn * position.z, position.y, sn * position.x + cs * position.z) * size;
        transformed.xz += tip * tip * (vec2(0.055, 0.03) + 0.05 * vec2(sin(time * 1.9 + spot.x * 0.6 + spot.z * 0.35), sin(time * 2.7 + spot.z))) * size;
        transformed += spot.xyz; vLeaf = mix(vec3(0.07, 0.10, 0.025), mix(vec3(0.24, 0.31, 0.08), vec3(0.42, 0.38, 0.15), fract(spot.z * 5.3)), tip);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float snow; varying vec3 vLeaf;').replace('#include <color_fragment>', 'diffuseColor.rgb = mix(vLeaf, vec3(0.78, 0.82, 0.88), snow * 0.85);')
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal), nonPerturbedNormal = normal;');
  };
  const mesh = new THREE.Mesh(g, material); mesh.frustumCulled = false; mesh.receiveShadow = true;
  let patches = new Map(), ci = NaN, cj = NaN, holes = false, tick = 0;
  // grows(x, z) gives the height of the ground, null where no grass can grow, or undefined while that place is not built yet
  return { mesh, update(x, z, grows) {
    middle.value.set(x, z);
    const i0 = floor(x / PATCH), j0 = floor(z / PATCH);
    if (i0 === ci && j0 === cj && (!holes || ++tick % 12)) return;
    ci = i0; cj = j0; holes = false;
    const kept = new Map(); let count = 0, fresh = 0;
    for (let i = i0 - n; i <= i0 + n; i++) for (let j = j0 - n; j <= j0 + n; j++) {
      if (hypot(i - i0, j - j0) > n) continue;
      const key = (i + 16384) * 32768 + (j + 16384); let some = patches.get(key);
      if (!some) {
        if (fresh === 60) { holes = true; continue; } // the rest in the next frames
        fresh++; some = [];
        let s = ((i * 73856093) ^ (j * 19349663)) >>> 0; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
        for (let k = 0; k < TUFTS && some; k++) {
          const a = (i + r()) * PATCH, b = (j + r()) * PATCH, size = 0.7 + r() * 0.8, y = grows(a, b);
          if (y === undefined) some = null; else if (y !== null) some.push(a, y - 0.02, b, size);
        }
        if (!some) { holes = true; continue; }
      }
      kept.set(key, some); spots.array.set(some, count * 4); count += some.length / 4;
    }
    patches = kept; g.instanceCount = count; mesh.visible = count > 0; spots.clearUpdateRanges(); spots.addUpdateRange(0, count * 4); spots.needsUpdate = true;
  } };
}

/* ---------- mountains ---------- */
const hash = (i, j) => { const s = Math.imul(i, 374761393) ^ Math.imul(j, 668265263), t = Math.imul(s ^ (s >>> 13), 1274126177); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
function smoothNoise(x, z) {
  const i = floor(x), j = floor(z), a = x - i, b = z - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}
// Ridged fractal: noise folded over at its middle makes sharp crests, and each finer layer is strongest on the crests of the last. From 0 to 1.
export function ridges(x, z) {
  let sum = 0, size = 0.5, weight = 1, total = 0;
  for (let k = 0, f = 1 / 1700; k < 5; k++, f *= 2.13) { const r = (1 - Math.abs(2 * smoothNoise(x * f + k * 17.3, z * f - k * 9.1) - 1)) ** 2 * weight; sum += r * size; total += size; weight = min(1, max(0, r * 2)); size *= 0.5; }
  return sum / total;
}
