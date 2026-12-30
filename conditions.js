// What the player can set besides the vehicle: the weather, how full the streets are and how the vehicle handles.
import * as THREE from 'three';
import { clock } from './nature.js';

// day and sunny: colour of the sky's light and of the sun's (or moon's), both 1 at noon. night: how much the stars show, dark: how much lamps and windows do.
// Shared by all ground and sky shaders. wet: rain on the street, snow: how white, veil: how far the grey hides sky and distance.
export const look = { wet: { value: 0 }, snow: { value: 0 }, veil: { value: 0 }, haze: { value: new THREE.Color(0xc3ccd6) },
  day: { value: new THREE.Color(1, 1, 1) }, sunny: { value: new THREE.Color(1, 1, 1) }, night: { value: 0 }, dark: { value: 0 } };

// grip: share of the dry grip, pace: how fast the traffic dares to drive, sun and light: lamp and sky brightness, fog: from and to in metres, beam: how clearly the air shows headlight beams
export const WEATHER = {
  sunny: { name: 'Sunny', grip: 1, pace: 1, sun: 5.5, light: 0.36, fog: [130, 720], haze: 0xc3ccd6, veil: 0, wet: 0, snow: 0, fall: null, lamps: 0.35, beam: 0.15 },
  cloudy: { name: 'Cloudy', grip: 1, pace: 1, sun: 1.5, light: 0.95, fog: [110, 680], haze: 0xb4bcc4, veil: 0.8, wet: 0, snow: 0, fall: null, lamps: 0.45, beam: 0.2 },
  rain: { name: 'Rain', grip: 0.74, pace: 0.85, sun: 0.35, light: 0.85, fog: [25, 430], haze: 0x959ea6, veil: 1, wet: 1, snow: 0, fall: 'rain', lamps: 1, beam: 0.5 },
  fog: { name: 'Fog', grip: 0.92, pace: 0.65, sun: 0.5, light: 0.95, fog: [4, 120], haze: 0xb9bfc3, veil: 1, wet: 0.25, snow: 0, fall: null, lamps: 1.3, beam: 1 },
  snow: { name: 'Snow', grip: 0.55, pace: 0.65, sun: 0.7, light: 0.95, fog: [25, 380], haze: 0xc6ccd2, veil: 1, wet: 0, snow: 1, fall: 'snow', lamps: 0.9, beam: 0.6 },
  frost: { name: 'Sunny after snow', grip: 0.55, pace: 0.65, sun: 5, light: 0.36, fog: [130, 720], haze: 0xc6d0dc, veil: 0, wet: 0, snow: 1, fall: null, lamps: 0.35, beam: 0.25 },
};
// up: how high the sun stands, from: where it stands, clockwise from north; both in degrees. now: worked out from the clock and the place
export const HOURS = {
  now: { name: 'As it is now' }, sunrise: { name: 'Sunrise', up: 5, from: 85 }, day: { name: 'Day', up: 28, from: 50 }, noon: { name: 'Noon', up: 62, from: 170 },
  evening: { name: 'Evening', up: 6, from: 285 }, night: { name: 'Night', up: -12, from: 300 }, midnight: { name: 'Midnight', up: -35, from: 0 },
};
const { sin, cos, asin, atan2, PI } = Math, RAD = PI / 180;
// Where the sun stands, good to about a hundredth of a degree (the Astronomical Almanac's short formula).
export function sunAt(lat, lon, now = Date.now()) {
  const d = now / 864e5 - 10957.5, g = (357.529 + 0.98560028 * d) * RAD, l = (280.459 + 0.98564736 * d + 1.915 * sin(g) + 0.02 * sin(2 * g)) * RAD, tilt = 23.439 * RAD;
  const high = asin(sin(tilt) * sin(l)), hour = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * RAD - atan2(cos(tilt) * sin(l), cos(l)), a = lat * RAD;
  return { up: asin(sin(a) * sin(high) + cos(a) * cos(high) * cos(hour)) / RAD, from: atan2(-sin(hour), Math.tan(high) * cos(a) - sin(a) * cos(hour)) / RAD };
}
// Colour of the sky's and the sun's light by the height of the sun. Below -2 degrees the moon takes over.
const LIGHT = [[-35, [0.020, 0.028, 0.052], [0.030, 0.042, 0.072]], [-12, [0.034, 0.047, 0.085], [0.048, 0.064, 0.105]], [-4, [0.17, 0.18, 0.28], [0.03, 0.035, 0.05]], [1, [0.52, 0.44, 0.48], [0.62, 0.27, 0.13]], [7, [0.80, 0.68, 0.68], [1.0, 0.60, 0.34]], [22, [1, 1, 1], [1, 1, 1]]];
export function daylight(up) {
  const i = LIGHT.findIndex(([e]) => e >= up), b = LIGHT[i < 0 ? LIGHT.length - 1 : i], a = LIGHT[Math.max(0, (i < 0 ? LIGHT.length : i) - 1)], k = b === a ? 1 : Math.min(1, (up - a[0]) / (b[0] - a[0])), mix = n => a[n].map((v, j) => v + (b[n][j] - v) * k), share = v => Math.min(1, Math.max(0, v));
  return { day: mix(1), sunny: mix(2), night: share((-1 - up) / 7), dark: share((8 - up) / 10) };
}
// share: of the most vehicles the game can show, busy: 0 flows freely, 1 rush hour, above that it crawls. auto: the time of day, or live speeds with a key
export const TRAFFIC = {
  auto: { name: 'As it is now' }, none: { name: 'Empty streets', share: 0, busy: 0 }, light: { name: 'Light', share: 0.35, busy: 0.1 },
  heavy: { name: 'Rush hour', share: 1.1, busy: 0.95 }, jam: { name: 'Traffic jam', share: 1.5, busy: 1.8 },
};
// power, grip and quick (how fast the steering answers) multiply the vehicle's own; loose: how easily the tail comes out
export const STYLES = {
  calm: { name: 'Calm: gentle, keeps to the speed limit', power: 0.65, grip: 1, quick: 0.75, loose: 0, limiter: true },
  normal: { name: 'Normal', power: 1, grip: 1, quick: 1, loose: 0 },
  sporty: { name: 'Sporty: sharper and stronger', power: 1.2, grip: 1.08, quick: 1.4, loose: 0 },
  drift: { name: 'Drift: the tail slides out', power: 1.2, grip: 1, quick: 1.4, loose: 1 },
};
export const tuned = (spec, style, weather) => ({ ...spec, power: spec.power * style.power, grip: spec.grip * style.grip * weather.grip, quick: spec.quick * style.quick, loose: style.loose });

// Rain or snow in a box around the camera. A drop that leaves the box on one side comes in again on the other.
export function makeFall(count) {
  const g = new THREE.InstancedBufferGeometry(), seeds = Float32Array.from({ length: count * 3 }, Math.random), moved = new THREE.Vector3(), before = new THREE.Vector3(); g.instanceCount = count;
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)); g.setIndex([0, 1, 2, 1, 3, 2]); g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 3));
  const uniforms = { time: clock, day: look.day, middle: { value: new THREE.Vector3() }, speed: { value: new THREE.Vector3() }, flake: { value: 0 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `attribute vec3 seed; uniform vec3 middle, speed; uniform float time, flake; varying vec2 vAt; varying float vFade;
      void main() {
        vec3 box = vec3(34.0, 17.0, 34.0), fall = flake > 0.5 ? vec3(1.1, -1.6, 0.5) : vec3(1.2, -11.0, 0.6), p = seed * box + fall * time * (0.8 + 0.4 * fract(seed.x * 37.0));
        if (flake > 0.5) p.xz += 0.5 * vec2(sin(time * 1.1 + seed.y * 40.0), cos(time * 0.9 + seed.x * 40.0));
        p = mod(p - middle, box) - box * 0.5 + middle; vec3 to = p - cameraPosition; float d = length(to);
        vec3 way = fall - speed; float v = length(way); way /= max(v, 0.01); // the drop is drawn along the way it moves past the camera
        vec3 side = normalize(cross(way, to) + vec3(1e-5)); float wide = flake > 0.5 ? 0.022 : 0.007 + d * 0.0006, tall = flake > 0.5 ? 0.022 + v * 0.002 : 0.05 + min(v * 0.011, 0.45);
        vAt = position.xy; vFade = smoothstep(0.8, 2.5, d) * smoothstep(17.0, 9.0, d);
        gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * wide + way * position.y * tall, 1.0);
      }`,
    fragmentShader: `uniform float flake; uniform vec3 day; varying vec2 vAt; varying float vFade;
      void main() {
        float a = flake > 0.5 ? 0.85 * smoothstep(1.0, 0.4, length(vAt)) : 0.34 * (1.0 - abs(vAt.x)) * (1.0 - vAt.y * vAt.y);
        gl_FragColor = vec4((flake > 0.5 ? vec3(0.95) : vec3(0.72, 0.77, 0.83)) * (0.15 + 0.85 * day), a * vFade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` }));
  mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.visible = false;
  return { mesh, set(kind) { mesh.visible = !!kind; uniforms.flake.value = kind === 'snow' ? 1 : 0; g.instanceCount = kind === 'snow' ? count * 0.6 | 0 : count; },
    update(camera, dt) {
      moved.copy(camera.position).sub(before); before.copy(camera.position);
      if (dt > 0 && moved.lengthSq() / (dt * dt) < 10000) uniforms.speed.value.lerp(moved.divideScalar(dt), Math.min(1, dt * 8));
      camera.getWorldDirection(uniforms.middle.value).multiplyScalar(11).add(camera.position);
    } };
}
