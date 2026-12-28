import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { loadArt, sea, setLamps, samples, buildWorld, buildSection, dropSection } from './world.js';
import { loadVehicles, makeView, makeFleet, makePolice } from './models.js';
import { makeAudio } from './audio.js';
import { makeEffects } from './effects.js';
import { clock, inPuddle, makeClouds, makeGrass } from './nature.js';
import { makeCinema } from './cinema.js';
import { VEHICLES, vehicle } from './vehicles.js';
import { busyness, createTraffic, drivesLeft, fetchFlow } from './traffic.js';
import { createStream, split, REGION, RIM, SECTION } from './stream.js';
import { fetchTown } from './overture.js';
import { createLand, REACH, slopeOf } from './land.js';
import { daylight, HOURS, look as air, makeFall, STYLES, sunAt, TRAFFIC, tuned, WEATHER } from './conditions.js';
import { createPolice, limitOf } from './police.js';
import { createLoose, makeLooseView } from './knock.js';
import { addRun, courseOf, ghostAt, lastEnds, MARK, readRuns } from './best.js';
import * as S from './sim.js';
import * as PICTURES from './pictures.js';

const { hypot, sin, cos, min, max, abs, PI, floor, ceil } = Math;
const $ = id => document.getElementById(id);
const RADIUS = 900, KNOWN = REGION, // the race stays within RADIUS of the start; the map is known this far before it starts
  DT = 1 / 120, PHONE = matchMedia('(pointer: coarse)').matches;
const MONACO = { latitude: 43.7347, longitude: 7.4213, accuracy: 0 };
// This mirror allows use by any project; the main overpass-api.de server asks apps not to use it.
const OVERPASS = 'https://overpass.private.coffee/api/interpreter';

/* ---------- renderer, sky, sun ---------- */
const flags = new URLSearchParams(location.search);
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true }); } catch (e) {
  $('status').textContent = 'This browser can’t show 3D graphics (WebGL). Turn on hardware acceleration in its settings, or try another browser.'; $('status').className = 'bad';
  throw e; // nothing below works without it
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6;
renderer.shadowMap.enabled = true; renderer.info.autoReset = false; // one frame is drawn in several steps
const scene = new THREE.Scene(); scene.matrixAutoUpdate = false; // else three.js works out the place of everything in it anew for every picture
scene.fog = new THREE.Fog(0xc3ccd6, 130, 720);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 6000);
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(62), THREE.MathUtils.degToRad(130));
const sun = new THREE.DirectionalLight(0xffdcb0, 5.5);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(2048);
Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 1, far: 500 });
sun.shadow.normalBias = 0.08;
// Soft shadows: sharp near what casts them, wider further away. Samples a little and much nearer to the sun tell how far that is.
const chunk = THREE.ShaderChunk.shadowmap_pars_fragment, soft = 'vec2 radius = shadowRadius * texelSize;';
if (!chunk.includes(soft)) console.warn('three.js changed its shadows: they stay equally sharp everywhere.');
THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(soft, `${soft}
  if ( shadowRadius > 1.5 ) {
    float turn = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, wide = 0.9;
    for ( int i = 0; i < 3; i ++ ) { float far = i == 0 ? 0.008 : i == 1 ? 0.03 : 0.09; wide += ( i == 0 ? 1.3 : i == 1 ? 2.2 : 3.0 ) * ( 1.0 - 0.5 * ( texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 6, turn ) * 6.0 * texelSize, shadowCoord.z - far ) ) + texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i + 3, 6, turn ) * 6.0 * texelSize, shadowCoord.z - far ) ) ) ); }
    shadow = 0.0; for ( int i = 0; i < 9; i ++ ) shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 9, turn ) * wide * texelSize, shadowCoord.z ) );
    return mix( 1.0, shadow / 9.0, shadowIntensity );
  }`);
// The player's headlights: one lamp for both. It is always there, so that switching it on needs no new shaders.
const sunRight = new THREE.Vector3(), sunUp = new THREE.Vector3(), lamps = { auto: false, beam: 0 }; // set by setWeather: headlights on at the start, how much the air shows them
const beam = new THREE.SpotLight(0xfff0d6, 0, 110, 0.56, 0.75, 1.25); scene.add(beam, beam.target);
scene.add(sun, sun.target);
const sky = new Sky();
// Rounding can push these out of range on some graphics cards, and one bad pixel here would turn all lighting black.
sky.material.fragmentShader = sky.material.fragmentShader.replace('acos( zenithAngleCos )', 'acos( clamp( zenithAngleCos, -1.0, 1.0 ) )')
  .replace('vec4( texColor, 1.0 )', 'vec4( min( max( texColor, vec3( 0.0 ) ), vec3( 60000.0 ) ), 1.0 )');
const clouds = makeClouds(sky, sunDir, PHONE);
sky.scale.setScalar(5000);
sky.material.uniforms.sunPosition.value.copy(sunDir);
scene.environmentIntensity = 0.36; // the sky shader outputs far more light than the sun lamp below expects
let measure, skyLight; // kept, or every change of the weather would leave textures on the graphics card
const lightFromSky = () => {
  sky.position.set(0, 0, 0); // the light is measured from the centre of the map
  sky.material.uniforms.showSunDisc.value = 0; // the disc would burn hot spots into the reflections
  skyLight?.dispose(); skyLight = (measure ??= new THREE.PMREMGenerator(renderer)).fromScene(sky); scene.environment = skyLight.texture;
  sky.material.uniforms.showSunDisc.value = 1;
};
sky.renderOrder = -20; // before the ground, which writes no depth
scene.add(sky);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

/* ---------- weather ---------- */
const fall = makeFall(PHONE ? 1100 : 2800); scene.add(fall.mesh);
let sky0 = '', hour = HOURS.now, fill = null; // what the light was last measured for, the time of day, the lamp of the plain picture
const realSun = new THREE.Vector3(), towards = (to, up, from) => to.set(cos(up * PI / 180) * sin(from * PI / 180), sin(up * PI / 180), -cos(up * PI / 180) * cos(from * PI / 180));
const picked = (id, from) => from[$(id).value];
function setWeather(w, time = hour) {
  hour = time; const { up, from } = time.up === undefined ? sunAt(town.here.latitude, town.here.longitude) : time, light = daylight(up);
  air.day.value.setRGB(...light.day); air.sunny.value.setRGB(...light.sunny); air.night.value = light.night; air.dark.value = light.dark;
  towards(realSun, up, from); if (up > -2) towards(sunDir, S.clamp(up, 4, 80), from); else towards(sunDir, 38, from + 150); // by night the moon lights the scene
  sky.material.uniforms.sunPosition.value.copy(realSun); sun.color.set(0xffdcb0).multiply(air.sunny.value); sunRight.set(0, 1, 0).cross(sunDir).normalize(); sunUp.copy(sunDir).cross(sunRight);
  air.wet.value = w.wet; air.snow.value = w.snow; air.veil.value = w.veil; air.haze.value.set(w.haze).multiply(air.day.value); if (town) setLamps();
  scene.fog.color.copy(air.haze.value); [scene.fog.near, scene.fog.far] = w.fog; sun.intensity = w.sun; scene.environmentIntensity = w.light * (1 + 2.5 * (1 - light.day[1])); renderer.toneMappingExposure = 0.6 * (1 + 0.9 * light.dark + 0.9 * max(0, 1 - abs(up - 3) / 14)); // eyes get used to the dark
  const front = max(w.lamps, light.dark * 1.4); lamps.auto = light.dark > 0.15 || w.lamps >= 0.9; lamps.beam = max(w.beam, 0.3 * light.dark);
  if (cinema) cinema.sunshine = 1 - w.veil; fall.set(w.fall); if (town) { town.effects.lamps.front = front; town.traffic.pace = w.pace; }
  if (scene.background) { scene.background.copy(air.haze.value); fill.color.set(0xcfe0f5).multiply(air.day.value); fill.groundColor.set(0x6b6458).multiply(air.day.value); } // the simple picture has no sky
  else { const key = [w.name, up.toFixed(1), from.toFixed(0)].join(); if (sky0 !== key) { sky0 = key; if (level < LEVELS.length - 1) clouds.renew(renderer); lightFromSky(); } }
}

/* ---------- picture quality ---------- */
// Chosen before the race, because changing it while driving makes the scene visibly rebuild itself.
const LEVELS = [{ ratio: 2, film: true, rich: true }, { ratio: 1.5, film: true, rich: true }, { ratio: 1.5, film: true }, { ratio: 1, film: true }, { ratio: 1 }, { ratio: 0.75, flat: true }], PLAIN = 4; // film: with the effects in cinema.js, rich: with the costly ones too
const cinema = makeCinema(renderer, sunDir, sea.texture); // `blur` is set from the menu
let softened = 0, level = 0, best = !cinema ? PLAIN : PHONE ? 2 : 0; // the best level this device may use
function setQuality(n) {
  level = min(n, LEVELS.length - 1);
  const { ratio, flat, rich } = LEVELS[level];
  sun.castShadow = !flat; sun.shadow.radius = rich ? 2 : 1; if (cinema) cinema.rich = !!rich;
  renderer.setPixelRatio(min(devicePixelRatio, ratio));
  resize();
}
setQuality(best);
const film = () => cinema && LEVELS[level].film;
function draw() {
  renderer.info.reset(); sea.step(renderer);
  // What mirrors: a lake or the sea nearby, else wet or icy streets around the car.
  if (cinema && race) { cinema.water = sea.away < 150 && !air.wet.value ? sea.level : air.wet.value || air.snow.value ? town.height(race.me.x, race.me.z) : null; cinema.hidden = [fall.mesh, town.grass.mesh, ...plain]; } sea.away = Infinity;
  if (level < LEVELS.length - 1) clouds.step(renderer);
  if (film()) cinema.draw(scene, camera); else renderer.render(scene, camera);
}
function chooseQuality() {
  setQuality(best); softened = 0;
  const gl = renderer.getContext(), timed = () => { const t = performance.now(); draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); return performance.now() - t; }; // reading a pixel waits for the graphics card
  while (true) {
    timed(); // the first frame also prepares the shaders
    if (level === LEVELS.length - 1) return;
    let took = Infinity; for (let i = 0; i < 6 && took >= 20 && !(i > 2 && took > 60); i++) took = min(took, timed()); // the computer may be busy for a moment
    if (took < 20) return; // waiting for the card makes this up to twice as long as a frame in the race
    const look = n => { const { ratio, ...rest } = LEVELS[n]; return JSON.stringify([min(devicePixelRatio, ratio), rest]); };
    let next = min(level + (took > 40 ? 2 : 1), LEVELS.length - 1); while (next < LEVELS.length - 1 && look(next) === look(level)) next++; // on an ordinary screen the first levels are the same
    setQuality(next);
  }
}
// A card that is overloaded or reset by the system loses everything, which shows as a black screen. Rebuild and carry on.
let lost = 0;
$('view').addEventListener('webglcontextlost', () => {
  renderer.setAnimationLoop(null);
  text('warn', 'Your graphics card stopped. Restarting the picture…');
  lost = setTimeout(() => text('warn', 'The picture could not be restarted. Reload the page to race again.'), 8000);
});
$('view').addEventListener('webglcontextrestored', () => {
  clearTimeout(lost); darkness = null; warmed = '';
  if (scene.environment) lightFromSky();
  setQuality(level + 1); best = level;
  if (race) { last = performance.now(); renderer.setAnimationLoop(frame); }
});

// Whatever the cause, never leave the player with a black picture: look at two rows of pixels now and then.
let nextLook = 0, black = 0, problem = '';
// Asks the graphics card whether two rows of the picture are all black. Reading pixels, even much later, holds the game up for
// 20-30 ms on Apple's cards. A query does not: it counts the pixels that are brighter than black.
let darkness = null;
function makeDarkness() {
  const gl = renderer.getContext(), program = gl.createProgram(), N = 512, texture = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); return t; };
  for (const [type, code] of [[gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'],
    [gl.FRAGMENT_SHADER, `precision highp float; uniform sampler2D rows; out vec4 color; void main() { vec4 c = texelFetch(rows, ivec2(int(gl_FragCoord.x) * textureSize(rows, 0).x / ${N}, int(gl_FragCoord.y)), 0); if (max(c.r, max(c.g, c.b)) < 0.011) discard; color = vec4(1.0); }`]]) {
    const s = gl.createShader(type); gl.shaderSource(s, '#version 300 es\n' + code); gl.compileShader(s); gl.attachShader(program, s);
  }
  gl.linkProgram(program); gl.activeTexture(gl.TEXTURE0);
  const query = gl.createQuery(), empty = gl.createVertexArray(), copy = texture(), target = texture(), frame = gl.createFramebuffer(); let asked = false, width = 0;
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, N, 2);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0); renderer.resetState();
  return {
    ask() { // right after drawing
      if (asked) return;
      const w = gl.drawingBufferWidth, kind = gl.getContextAttributes().alpha ? gl.RGBA : gl.RGB; asked = true;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, copy); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      if (w !== width) { width = w; gl.texImage2D(gl.TEXTURE_2D, 0, kind, w, 2, 0, kind, gl.UNSIGNED_BYTE, null); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); }
      [0.35, 0.7].forEach((y, i) => gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, i, 0, floor(gl.drawingBufferHeight * y), w, 1));
      for (const k of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.BLEND]) gl.disable(k);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.viewport(0, 0, N, 2); gl.useProgram(program); gl.bindSampler(0, null); gl.bindVertexArray(empty);
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, query); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.endQuery(gl.ANY_SAMPLES_PASSED);
      renderer.resetState();
    },
    answer() { // true, false, or undefined while the card is still busy
      if (!asked || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return undefined;
      asked = false; return !gl.getQueryParameter(query, gl.QUERY_RESULT);
    } };
}
function isBlack() {
  const gl = renderer.getContext(), w = gl.drawingBufferWidth, row = new Uint8Array(w * 4);
  return [0.35, 0.7].every(y => {
    gl.readPixels(0, floor(gl.drawingBufferHeight * y), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    return row.every((c, i) => i % 4 === 3 || c < 3);
  });
}
function plainPicture() { // no sky shader, reflections or shadows
  const card = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  problem = `The picture went black, so the game switched to simpler graphics. Please report: level ${level}, ${card ? renderer.getContext().getParameter(card.UNMASKED_RENDERER_WEBGL) : 'unknown card'}`;
  console.warn(problem); setTimeout(() => { problem = ''; }, 30000);
  scene.remove(sky); scene.environment = null; scene.background = new THREE.Color(0x9fc0e0);
  fill = new THREE.HemisphereLight(0xcfe0f5, 0x6b6458, 2.5); scene.add(fill); setWeather(picked('weather', WEATHER));
  setQuality(LEVELS.length - 1); best = level;
}
// First without the camera effects, then without the sky, reflections and shadows too.
function saferPicture() {
  if (film()) { console.warn('The picture went black: camera effects off.'); setQuality(PLAIN); best = level; black = 0; } else if (scene.environment) plainPicture();
}
function checkPicture(now) {
  darkness ??= makeDarkness();
  const dark = darkness.answer();
  if (dark !== undefined) {
    nextLook = now + (dark ? 200 : 2000);
    black = dark ? black + 1 : 0;
    if (black === 2) saferPicture();
  } else if (now > nextLook) darkness.ask();
}

/* ---------- cars ---------- */
const UP = new THREE.Vector3(0, 1, 0), spin = new THREE.Quaternion();
function placeCar(view, c, v, steer, dt) {
  const [sx, sz] = slopeOf(town.height, c.x, c.z);
  view.up.lerp(look.set(-sx, 1, -sz).normalize(), dt ? min(1, dt * 12) : 1).normalize(); // rounds off the edges between ground triangles
  view.root.position.set(c.x, town.height(c.x, c.z) + 0.02, c.z);
  view.root.quaternion.setFromUnitVectors(UP, view.up).multiply(spin.setFromAxisAngle(UP, c.yaw));
  view.spin += v * dt;
  for (const w of view.wheels) w.turn.rotation.set(view.spin / w.radius, w.front ? steer : 0, 0);
}

/* ---------- sound ---------- */
let audio;
function startAudio() {
  if (audio) return audio.ctx.resume();
  audio = makeAudio(new AudioContext());
}
function drivetrain(v, { gears, top, rpm: [idle, most] }) {
  const reach = g => top * 1.08 * ((g + 1.5) / (gears + 0.5)) ** 1.1; // top speed of each gear
  let g = 0; while (g < gears - 1 && v > reach(g) * 0.96) g++;
  return { gear: g + 1, rpm: idle + (most - idle) * min(1, v / reach(g)) };
}
function sound(dt, c, gas) {
  const { traffic } = town, hoots = traffic.hoots.splice(0);
  if (!audio) return;
  audio.honk(held.horn && race.time > -3 ? c.spec : null);
  audio.update(dt, c, gas, drivetrain(abs(c.vx), c.spec), !!race.street, [...traffic.all, ...race.rivals], camYaw);
  if (hoots.length) audio.horn(hoots[0], c, camYaw);
  const tick = race.time < 0 ? ceil(-race.time) : 0; // 3, 2, 1, go
  if (tick !== race.beeped) { if (race.beeped !== undefined && tick < 4) audio.count(!tick); race.beeped = tick; }
}
// Marks, smoke and dust of one vehicle. wheels: the ones that can slide, `slide` and `loose` how much (0 to 1).
function leave(c, slide, loose, v) {
  const soaked = air.wet.value === 1, snowy = air.snow.value > 0;
  const { spec } = c, half = spec.lean ? 0 : spec.wide * 0.4; c.tracks ??= [{}, {}, {}, {}];
  const spots = spec.lean ? [[0, -spec.b], [0, spec.a]] : [[half, -spec.b], [-half, -spec.b], [half, spec.a], [-half, spec.a]];
  spots.forEach(([side, on], i) => {
    const x = c.x + sin(c.yaw) * on + cos(c.yaw) * side, z = c.z + cos(c.yaw) * on - sin(c.yaw) * side, much = slide * (i < spots.length / 2 ? 1 : 0.6);
    if (snowy) { town.effects.press(c.tracks[i], x, z, c.yaw, spec.lean ? 0.12 : 0.24, i < spots.length / 2 ? 1 : 0, ground); if (abs(v) > 4 && Math.random() < abs(v) / 40 + much * 0.5) town.effects.spray(x, town.height(x, z), z, sin(c.yaw) * v, cos(c.yaw) * v, side || (i ? 0.1 : -0.1), c.yaw, true); return; } // the front wheels run in the same track
    town.effects.mark(c.tracks[i], x, z, c.yaw, spec.lean ? 0.1 : 0.2, loose ? 0 : much, ground);
    if (i < spots.length / 2 && Math.random() < (loose ? loose * 0.35 : (much - 0.35) * 0.8)) town.effects.puff(x, town.height(x, z), z, sin(c.yaw) * v, cos(c.yaw) * v, !!loose, loose || much);
    if (!loose && abs(v) > 3 && (inPuddle(x, z) || soaked && Math.random() < 0.3)) town.effects.spray(x, town.height(x, z), z, sin(c.yaw) * v, cos(c.yaw) * v, side || (i ? 0.1 : -0.1), c.yaw);
  });
  if (c.hit > 2 || c.hit && abs(v) > 8) { // also while it scrapes along a wall
    town.effects.sparks(c.hitX, town.height(c.x, c.z) + 0.5, c.hitZ, sin(c.yaw) * v, cos(c.yaw) * v, max(0.3, c.hit));
    for (let i = 5; i < min(16, c.hit); i++) town.effects.puff(c.hitX, town.height(c.x, c.z) + 0.3, c.hitZ, sin(c.yaw) * v, cos(c.yaw) * v, true, 1);
  }
}

/* ---------- input ---------- */
const KEYS = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand', KeyH: 'horn' };
const held = {};
addEventListener('keydown', e => {
  if (!race) return;
  if (e.repeat && e.target === $('again')) e.preventDefault(); // Space, still held from the handbrake at the finish, would press it
  if (KEYS[e.code] && !(e.target instanceof HTMLButtonElement)) { held[KEYS[e.code]] = true; e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === 'KeyR') putBack();
  if (e.code === 'Backspace' && !race.free && !$('hud').hidden && $('result').hidden) startRace();
  if (e.code === 'KeyL') switchLights();
  if (e.code === 'KeyC') nextView();
  if (e.code === 'KeyM' && audio) audio.master.gain.value = audio.master.gain.value ? 0 : 0.7;
});
addEventListener('keyup', e => { held[KEYS[e.code]] = false; });
addEventListener('blur', () => { for (const k in held) held[k] = false; });
document.querySelectorAll('[data-hold]').forEach(b => {
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); held[b.dataset.hold] = true; });
  for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => { held[b.dataset.hold] = false; });
  b.addEventListener('contextmenu', e => e.preventDefault());
});
// Phones: the steering follows the finger from Left (full lock) through the middle to Right, and a thumb can roll from Gas to Brake.
const [wheel, pedals] = $('pads').children;
for (const t of ['pointerdown', 'pointermove']) {
  wheel.addEventListener(t, e => { if (t === 'pointerdown') { e.preventDefault(); wheel.setPointerCapture(e.pointerId); } else if (!wheel.hasPointerCapture(e.pointerId)) return; const { x, width } = wheel.getBoundingClientRect(); held.turn = S.clamp((x + width / 2 - e.clientX) / (wheel.children[1].offsetLeft - wheel.children[0].offsetLeft) * 2, -1, 1); });
}
for (const t of ['pointerup', 'pointercancel']) wheel.addEventListener(t, () => { held.turn = 0; });
wheel.addEventListener('contextmenu', e => e.preventDefault());
pedals.addEventListener('pointermove', e => {
  if (!e.target.hasPointerCapture(e.pointerId)) return;
  const { x, width } = pedals.getBoundingClientRect(), b = pedals.children[+(e.clientX > x + width / 2)];
  if (b !== e.target) { held[e.target.dataset.hold] = false; b.setPointerCapture(e.pointerId); held[b.dataset.hold] = true; }
});
// Gamepad. shortcut: only controllers whose buttons the browser knows, add a mapping screen when someone has a racing wheel.
const PAD_HELD = { 0: 'hand', 1: 'horn', 14: 'left', 15: 'right' }, PAD_DO = { 3: () => nextView(), 8: () => putBack(), 9: () => { if (!$('result').hidden) $('again').click(); }, 12: () => switchLights() };
const stick = { turn: 0, gas: 0, brake: 0 }; let padDown = [];
function readPad() {
  let pads = []; try { pads = navigator.getGamepads(); } catch { /* not allowed on this page */ }
  const usable = [...pads].filter(p => p?.connected && p.mapping === 'standard'), pad = usable.find(p => p.buttons.some(b => b.pressed)) ?? usable.find(p => p.index === padDown.index) ?? usable[0]; if (!pad && !padDown.length) return;
  const down = pad ? pad.buttons.map(b => b.pressed) : [], x = pad?.axes[0] ?? 0, pull = i => { const v = pad?.buttons[i]?.value ?? 0; return v > 0.05 ? v : 0; }; down.index = pad?.index;
  stick.turn = -Math.sign(x) * S.clamp((abs(x) - 0.12) / 0.83, 0, 1) ** 1.4; stick.gas = pull(7); stick.brake = pull(6); // finer near the middle, full lock at the edge
  for (const i in PAD_HELD) if (!!down[i] !== !!padDown[i]) held[PAD_HELD[i]] = !!down[i];
  for (const i in PAD_DO) if (down[i] && !padDown[i]) PAD_DO[i]();
  padDown = down;
}
$('reset').addEventListener('click', () => { putBack(); $('reset').blur(); });
function switchLights() { race.lights = !race.lights; }
$('lights').addEventListener('click', () => { switchLights(); $('lights').blur(); });
$('eye').addEventListener('click', () => { nextView(); $('eye').blur(); });
document.addEventListener('visibilitychange', () => { if (audio) document.hidden ? audio.ctx.suspend() : audio.ctx.resume(); });

/* ---------- race ---------- */
let race, town, cars;
const COLORS = [0xb5121b, 0xf2b705, 0x1b4fa8, 0xe9ecef], NAMES = ['You', 'Yellow', 'Blue', 'White'];

// mode: 'race' on a closed course from start to finish, or 'free'.
// The physics engine is big, so it comes in its own file and nobody waits for it.
let engineJob = null;
const loadRapier = () => engineJob ??= new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src: 'rapier.js', onload: () => globalThis.RAPIER.init().then(() => ok(globalThis.RAPIER), no), onerror: () => no(new Error('rapier.js did not load')) })));
function startRace() {
  const freely = town.mode === 'free';
  const weather = picked('weather', WEATHER), crowd = picked('crowd', TRAFFIC), style = picked('style', STYLES), { route, traffic, police } = town;
  if (traffic.chosen !== crowd) { traffic.chosen = crowd; traffic.share = crowd.share ?? null; traffic.busy = crowd.busy ?? busyness(town.here.longitude); traffic.all.length = 0; }
  if (cinema) cinema.blur = $('blur').checked; save('blur', $('blur').checked ? 'on' : 'off');
  setWeather(weather, picked('hour', HOURS)); police.clear(); held.gas = false;
  const side = traffic.left ? 1.7 : -1.7, spec = tuned(cars.spec, style, weather), theirs = tuned(cars.spec, STYLES.normal, weather), p = S.routeAt(route, 2, side); // starts on the side people drive on
  race = {
    me: S.newCar(p.x, p.z, p.yaw, spec), s: 2, off: false, time: freely ? 0 : -3.5, finish: null,
    free: freely, rivals: freely ? [] : [0.51, 0.57, 0.63].map((skill, i) => S.newRival(9 + spec.long / 2 + (2 - i) * (spec.long / 2 + 4.7), i % 2 ? side : -side, skill, theirs)),
    limiter: freely && style.limiter, caught: false, marks: [], gap: null, chase: 0, note: '', bump: 0, lights: lamps.auto,
  };
  race.key = [town.course, spec.id, ...['weather', 'style', 'crowd'].map(id => $(id).value)].join('|'); race.best = freely ? undefined : readRuns(saved('best')).find(r => r[0] === race.key);
  race.street = S.roadAt(town.roadGrid, p.x, p.z);
  for (const a of race.rivals) S.stepRival(a, route, race.rivals, 0); // puts it in its place, and works out the racing line before the race is on
  const clear = freely ? 60 : 150; traffic.clear(p.x, p.z, clear); traffic.fill(racer(race.me), clear); // nobody drives into the starting grid during the countdown
  camPos.set(p.x - sin(p.yaw) * 7, 2.4, p.z - cos(p.yaw) * 7);
  camYaw = eyeYaw = p.yaw; town.effects.clear(); town.loose.reset();
  $('result').hidden = true; $('change').hidden = false; $('choose').append($('setup'));
  $('hud').hidden = false; cars.forEach((c, i) => { c.root.visible = !i || !freely; });
}
// The player as the traffic sees them: speed over the ground, as one number.
const racer = c => c.v === undefined ? { x: c.x, z: c.z, yaw: c.yaw, v: c.vx, spec: c.spec } : c;
function renew(p) { race.me = S.newCar(p.x, p.z, p.yaw, race.me.spec); camYaw = eyeYaw = p.yaw; town.traffic.clear(p.x, p.z, 12); }
function putBack() {
  if (!race || race.time < 0 || race.finish || race.caught) return;
  const p = race.free ? nearestStreet() : S.routeAt(town.route, race.s);
  renew(p);
  race.off = false;
}

function nearestStreet() {
  const { me } = race; let best = Infinity, spot = null;
  for (const reach of [60, 1000]) { // sections are loaded up to about 800 m away
    for (const s of town.roadGrid.near(me.x, me.z, reach)) {
      const d = S.distToSegment(me.x, me.z, s), yaw = Math.atan2(s.bx - s.ax, s.bz - s.az);
      if (d < best) { best = d; spot = { x: (s.ax + s.bx) / 2, z: (s.az + s.bz) / 2, yaw: cos(yaw - me.yaw) < 0 ? yaw + PI : yaw }; } // facing the way you were going
    }
    if (spot) return spot;
  }
  return S.routeAt(town.route, race.s); // out at sea, say
}

function tick(DT) {
  const { me, rivals } = race, { route, walls, roadGrid, traffic } = town;
  race.time += DT;
  race.street = S.roadAt(roadGrid, me.x, me.z);
  if (race.time < 0) return;
  const done = race.finish !== null || race.caught;
  const input = done ? { gas: 0, brake: me.vx > 0.6 ? 0.7 : 0, steer: 0, handbrake: false }
    : { gas: held.gas ? 1 : stick.gas, brake: held.brake ? 1 : stick.brake, steer: (held.left ? 1 : 0) - (held.right ? 1 : 0) || held.turn || stick.turn, handbrake: !!held.hand };
  if (race.limiter && race.street && me.vx * 3.6 > limitOf(race.street)) input.gas = 0;
  race.gas = input.gas; race.braking = input.brake > 0 || input.handbrake;
  if (!input.steer && !race.free) input.steer = S.followStreet(me, route, race.s);
  S.stepCar(me, input, !!race.street, DT, race.slope, race.side);
  S.collideWalls(me, walls, input.gas && !input.brake ? input.steer * 1.5 * DT : 0);
  const { hit } = me, quick = hypot(me.vx, me.vy) > 3; me.hit = 0; let other = null;
  for (const t of traffic.all) if (abs(t.x - me.x) + abs(t.z - me.z) < 18) { const was = me.hit; S.collideTraffic(me, t); if (me.hit > was) other = t; }
  const bump = quick && me.ownHit ? me.hit : 0; me.hit = max(hit, me.hit); // an accident is only the player's fault when they drove into the other
  const all = [...rivals, { s: race.s, v: me.vx, lat: lateral(route, me), spec: me.spec, me: true }, ...race.ahead];
  for (const a of rivals) {
    S.stepRival(a, route, all, DT, a.slope);
    S.collideRival(me, a);
    if (a.time === null && a.s >= route.line) { S.parkRival(a, route, rivals.filter(o => o.time !== null).length, traffic.left ? 1 : -1); a.time = race.time; if (done) showResult(); }
  }
  if (race.free) {
    const { police } = town; if (town.mode === 'free') police.step(DT, me, race.street, bump, traffic.all, other);
    if (police.level && !race.caught) race.chase += DT;
    if (race.chase && !police.level) { const most = +saved('escape') || 0, now = S.clock(race.chase); police.news = `You got away after ${now}${race.chase > most ? ', your longest escape' : `. Your longest escape: ${S.clock(most)}`}`; if (race.chase > most) save('escape', race.chase.toFixed(1)); race.chase = 0; }
    if (police.caught && !race.caught) { race.caught = true; race.note = `The chase lasted ${S.clock(race.chase)}.${+saved('escape') ? ` Your longest escape: ${S.clock(+saved('escape'))}.` : ''}`; showResult(); }
    return;
  }
  S.keepOnCourse(me, route, race.s, input.gas && !input.brake ? 1.5 * DT : 0, input.steer);
  ({ s: race.s, off: race.off } = S.advance(route, race.s, me.x, me.z));
  if (race.off) putBack(); // thrown clear of the course by a crash
  while (race.finish === null && race.s >= race.marks.length * MARK) { const then = race.marks.length ? race.best?.[2][race.marks.length] : undefined; race.marks.push(+race.time.toFixed(2)); race.gap = then === undefined ? race.gap : race.time - then; }
  if (race.finish === null && race.s >= route.line) { race.finish = race.time; remember(); audio?.finish(place() === 1); showResult(); }
}
function lateral(route, c) {
  const p = S.routeAt(route, race.s);
  return (c.x - p.x) * cos(p.yaw) - (c.z - p.z) * sin(p.yaw);
}
const place = () => 1 + race.rivals.filter(a => race.finish === null ? a.s > race.s : a.time !== null && a.time < race.finish).length;

function remember() {
  const { best, finish, key, marks } = race, off = best && `${abs(finish - best[1]).toFixed(1)} s`, was = best && S.clock(best[1]); race.gap = best ? finish - best[1] : null;
  race.note = !best ? 'Your first time on this course with this vehicle and these conditions. Beat it!' : finish < best[1] ? `New best! ${off} faster than ${was}.` : `${off} behind your best, ${was}.`;
  save('best', JSON.stringify(addRun(readRuns(saved('best')), [key, +finish.toFixed(2), marks])));
}
function showResult() {
  $('note').textContent = race.note;
  $('again').textContent = race.caught ? 'Drive on' : 'Race again'; $('new').textContent = race.caught ? 'Menu' : 'New race';
  if (race.caught) {
    $('place').textContent = 'Caught by the police';
    $('table').replaceChildren(...town.police.offences.map(o => Object.assign(document.createElement('li'), { textContent: o.words + (o.times > 1 ? `, ${o.times} times` : '') })));
    $('result').hidden = false; $('again').focus(); return;
  }
  const rows = [[race.finish, 0], ...race.rivals.map((a, i) => [a.time, i + 1])].sort((a, b) => (a[0] ?? Infinity) - (b[0] ?? Infinity));
  $('place').textContent = ['You won', 'Second place', 'Third place', 'Fourth place'][place() - 1];
  $('table').replaceChildren(...rows.map(([t, i]) => {
    const li = document.createElement('li'); li.textContent = `${NAMES[i]}  ${t === null ? 'still racing' : S.clock(t)}`;
    if (!i) li.className = 'you'; return li;
  }));
  $('result').hidden = false; $('again').focus();
}

/* ---------- camera and HUD ---------- */
const camPos = new THREE.Vector3(), look = new THREE.Vector3(); let camYaw = 0, eyeYaw = 0, camBack = 6, camRise = 1.95, aim = 0, jolt = 0; const still0 = matchMedia('(prefers-reduced-motion: reduce)');
let seat = 0, lead = 0; // seat: 0 behind the car, 1 further away, 2 from the driver's seat
function nextView() { seat = (seat + 1) % 3; save('seat', String(seat)); }
function moveCamera(dt) {
  const { me } = race, v = hypot(me.vx, me.vy);
  const heading = v > 3 && me.vx > 0 ? me.yaw + Math.atan2(me.vy, me.vx) * 0.6 : me.yaw;
  const turn = (from, to, quick) => from + S.clamp(S.wrap(to - from) * (1 - Math.exp(-quick * dt)), -2.5 * dt, 2.5 * dt); // a crash throws the car round, but not the view
  camYaw = turn(camYaw, heading, 6); eyeYaw = turn(eyeYaw, me.yaw, 20);
  lead = still0.matches ? 0 : S.lerp(lead, S.clamp(S.wrap(heading - camYaw) * 1.5, -0.2, 0.2), 1 - Math.exp(-4 * dt)); // looks into the bend, or a phone held upright shows little of it
  const { long, tall } = me.spec, far = seat === 1 ? 1 : 0, high = max(0, tall - 1.6) * 0.8 + far * 1.4;
  let back = long / 2 + 3.25 + high + far * 2.6 + v * 0.02;
  // Pull in when a building is between the camera and the car.
  for (let d = 2; d < back; d += 0.5) {
    let blocked = false;
    for (const s of town.walls.near(me.x - sin(camYaw) * d, me.z - cos(camYaw) * d, 0.5)) if (!s.low && (s.ax !== s.bx || s.az !== s.bz)) { blocked = true; break; }
    if (blocked) { back = d - 0.5; break; }
  }
  camBack = back < camBack ? back : S.lerp(camBack, back, 1 - Math.exp(-3 * dt)); // in at once, out gently
  camPos.set(me.x - sin(camYaw) * camBack, 0, me.z - cos(camYaw) * camBack);
  const here = town.height(me.x, me.z), behind = town.height(camPos.x, camPos.z), ahead = town.height(me.x + sin(camYaw) * 6, me.z + cos(camYaw) * 6);
  const rise = max((here + behind) / 2 + 1.95 + high, behind + 1.3) - here; // smoothed relative to the car, so it neither lags on a climb nor shakes
  camRise = dt ? S.lerp(camRise, rise, 1 - Math.exp(-6 * dt)) : rise; camPos.y = max(here + camRise, behind + 0.8);
  aim = dt ? S.lerp(aim, ahead - here, 1 - Math.exp(-6 * dt)) : ahead - here;
  const inside = seat === 2; cars[0].root.visible = !inside;
  if (inside) camPos.set(me.x + sin(me.yaw) * (long / 2 - 1.1), here + tall * 0.75, me.z + cos(me.yaw) * (long / 2 - 1.1));
  camera.position.copy(camPos);
  sky.position.copy(camPos); // or you could drive out of it, into black
  if (inside) camera.lookAt(look.set(camPos.x + sin(eyeYaw + lead) * 6, camPos.y + aim - 0.3, camPos.z + cos(eyeYaw + lead) * 6));
  else camera.lookAt(look.set(me.x + sin(camYaw + lead * 2) * 6, here + aim * 0.8 + 0.9 + high * 0.6, me.z + cos(camYaw + lead * 2) * 6));
  jolt = still0.matches ? 0 : max(jolt * Math.exp(-5 * dt), min(1, (me.hit - 1.5) / 12)); // a hit shakes the camera, the harder the more
  if (jolt > 0.02) { const t = race.time * 60; camera.position.y += sin(t * 1.3) * 0.16 * jolt; camera.rotateX(sin(t) * 0.022 * jolt); camera.rotateZ(sin(t * 0.7) * 0.03 * jolt); }
  const fov = (innerWidth < innerHeight ? 75 : 56) + (still0.matches ? 8 : min(22, v * 0.35));
  if (abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // Shadows cover the street ahead. Moving the lamp in whole shadow pixels keeps their edges from crawling.
  const grid = 190 / 2048, right = sunRight.dot(look.set(me.x + sin(camYaw) * 55, here, me.z + cos(camYaw) * 55)), up = sunUp.dot(look), depth = sunDir.dot(look);
  sun.target.position.set(0, 0, 0).addScaledVector(sunRight, Math.round(right / grid) * grid).addScaledVector(sunUp, Math.round(up / grid) * grid).addScaledVector(sunDir, depth);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 250);
}

function inWay(c) { // stands between the camera and the player, where it would hide everything
  const { me } = race, dx = me.x - camPos.x, dz = me.z - camPos.z, l = hypot(dx, dz), sx = sin(c.yaw), cx = cos(c.yaw); if (abs(c.x - me.x) + abs(c.z - me.z) > 24) return false;
  for (let d = -0.5; d < l - me.spec.long / 2; d += 0.5) { const x = camPos.x + dx * d / l - c.x, z = camPos.z + dz * d / l - c.z; if (abs(x * sx + z * cx) < c.spec.long / 2 + 0.3 && abs(x * cx - z * sx) < c.spec.wide / 2 + 0.3) return true; }
  return false;
}
const mini = $('map'), mg = mini.getContext('2d');
function drawMap() {
  const n = mini.width, { me } = race, k = n / 420;
  mg.setTransform(1, 0, 0, 1, 0, 0); mg.clearRect(0, 0, n, n);
  mg.translate(n / 2, n * 0.62); mg.scale(k, k); mg.rotate(me.yaw + PI); mg.translate(-me.x, -me.z);
  mg.lineCap = mg.lineJoin = 'round';
  mg.lineWidth = 9; mg.strokeStyle = 'rgba(255,255,255,.38)'; for (const s of town.stream.built.values()) if (hypot(s.x - me.x, s.z - me.z) < 520) mg.stroke(s.path);
  if (!race.free) { mg.lineWidth = 11; mg.strokeStyle = '#ffd400'; mg.stroke(town.routePath); }
  const dot = (x, z, r, c) => { mg.beginPath(); mg.arc(x, z, r, 0, 7); mg.fillStyle = c; mg.fill(); mg.lineWidth = 3; mg.strokeStyle = '#111'; mg.stroke(); };
  if (!race.free) dot(...town.route.pts[town.route.line / S.STEP | 0], 14, '#fff');
  if (race.best && race.time > 0 && race.finish === null) dot(...(({ x, z }) => [x, z])(S.routeAt(town.route, ghostAt(race.best[2], race.time))), 9, '#7ee08a'); // your best run
  for (const c of town.police.cars) dot(c.x, c.z, 12, town.police.seen ? '#2f6bff' : '#9fb2cc');
  race.rivals.forEach((a, i) => dot(a.x, a.z, 11, '#' + COLORS[i + 1].toString(16).padStart(6, '0')));
  dot(me.x, me.z, 14, '#e0202b');
}
let shownRevs = -1, shownNews = '', newsUntil = 0;
const text = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };
function drawHud() {
  const { me, time } = race, v = abs(me.vx);
  text('speed', String(Math.round(v * 3.6)));
  const { gear, rpm } = drivetrain(v, me.spec), revs = Math.round(rpm / me.spec.rpm[1] * 50) * 2;
  text('gear', me.vx < -0.5 ? 'R' : v < 0.5 ? 'N' : String(gear));
  if (revs !== shownRevs) { shownRevs = revs; $('revs').style.setProperty('--revs', revs + '%'); }
  text('pos', race.free ? '' : `${place()}/4`);
  text('time', race.free ? '' : S.clock(max(0, race.finish ?? time)));
  text('gap', race.gap !== null ? `${abs(race.gap).toFixed(1)} s ${race.gap < 0 ? 'ahead' : 'behind'}` : race.best ? `best ${S.clock(race.best[1])}` : ''); $('gap').classList.toggle('ahead', race.gap < 0);
  text('left', race.free ? 'Free ride' : `${max(0, Math.round(town.route.line - race.s))} m to go`);
  text('street', race.street?.name || (race.street ? 'Unnamed road' : 'Off road'));
  text('count', time < 0 ? String(min(3, ceil(-time))) : time < 1 ? 'Go' : '');
  const { police } = town, limit = race.free && race.street ? limitOf(race.street) : 0;
  $('limit').hidden = !limit; if (limit) { text('limit', String(limit)); $('limit').classList.toggle('over', v * 3.6 > limit + 10); }
  $('chase').hidden = race.caught || !police.level && !police.warning && !(police.news && newsUntil > performance.now()); if (police.news !== shownNews) { shownNews = police.news; newsUntil = performance.now() + 5000; }
  $('chase').classList.toggle('on', police.level > 0); $('chase').classList.toggle('lost', !police.seen); $('chase').style.setProperty('--part', `${Math.round((police.hidden || police.held) * 50) * 2}%`);
  text('chase', !police.level ? police.warning || police.news : !police.seen ? 'They lost sight of you. Stay hidden!' : police.held > 0.15 ? 'You are being caught. Drive on to get away!' : `${'★'.repeat(police.level)}${'☆'.repeat(3 - police.level)} Police! ${police.warning || police.news}. Take a side street out of their sight, or stop.`);
  text('flow', town.traffic.share !== null ? `Traffic: ${town.traffic.chosen.name.toLowerCase()}, simulated.` : town.traffic.flow?.lines ? 'Traffic: live speeds © TomTom, vehicles simulated.' : `Traffic: simulated${town.traffic.note ? ` (${town.traffic.note})` : ''}, not live.`);
  text('warn', problem || (!town.stream.ready(me.x, me.z) ? (mapDown ? 'The map ends here for now: the map server does not answer.' : 'Loading the streets ahead…') : ''));
  drawMap();
}

// If the race still runs slowly for seconds on end, soften the picture a little, twice at most.
// The computer may just have been busy, so it gets another try while the car stands still: after 1 minute, then 2, 4… while that does not help.
let slow = 0, still = 0, wait = 60, retry = wait;
function keepSmooth(dt) {
  still = race.time > 1 && abs(race.me.vx) < 0.5 ? still + dt : 0; retry -= dt;
  if (still > 2 && retry < 0 && (level > best || softened)) {
    const was = level; slow = 0; chooseQuality(); last = performance.now();
    retry = wait = level < was ? 60 : wait * 2; // a slow computer should not freeze for this every minute
  }
  slow = S.lerp(slow, dt, 0.01);
  if (race.time < 1 || slow < 1 / 35 || softened === 2) return;
  slow = 0; if (cinema?.rich) { cinema.rich = false; sun.shadow.radius = 1; return; } // the costly effects go first, and nobody waits for that
  softened++;
  renderer.setPixelRatio(renderer.getPixelRatio() * 0.8); resize();
}

let sight = 600, plain = []; // metres; what the reflections leave out
function streamMap(budget) {
  const { me } = race, ahead = 2, vx = sin(me.yaw) * me.vx, vz = cos(me.yaw) * me.vx; // aim at where the car is in 2 seconds
  town.land.fetch(me.x, me.z, 4000);
  town.follow(me.x, me.z, budget === Infinity ? Infinity : undefined);
  town.stream.update(me.x, me.z, me.x + vx * ahead, me.z + vz * ahead, budget);
  // Fast graphics cards show small things until the haze hides them, except in dense cities, where there is too much to draw.
  const { calls } = renderer.info.render;
  sight = level > 2 ? 300 : S.clamp(sight + (calls > 700 ? -3 : calls < 550 ? 1 : 0), 300, 600);
  plain.length = 0;
  for (const s of town.stream.built.values()) {
    const d = max(abs(s.x - me.x), abs(s.z - me.z));
    s.detail.visible = d < sight;
    s.trees.visible = d < 300; s.lightTrees.visible = !s.trees.visible; // tree shadows end before this
    if (s.detail.visible) plain.push(d < 200 ? s.lines : s.detail); // small things further away do not show in water
  }
}
// The next stretches of map are downloaded and decoded in a second thread. WORKER_CODE is worker.js, put in by build.mjs.
let helper, asked = 0, mapDown = false; const waiting = new Map();
function askRegion(lat, lon) {
  if (!helper) {
    helper = new Worker(URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' })));
    helper.onmessage = ({ data: { id, sections, error } }) => { const [ok, no] = waiting.get(id); waiting.delete(id); mapDown = !!error; if (error) no(new Error(error)); else ok(sections); };
  }
  return (x, z) => new Promise((ok, no) => { waiting.set(++asked, [ok, no]); helper.postMessage({ id: asked, lat, lon, x, z }); });
}

// Live speeds are asked for again every 3 minutes, or after 500 m.
let flowJob = null, flowNext = 0;
function followFlow(now) {
  const { traffic, here } = town, { me } = race; if (!key() || traffic.share !== null || flowJob || document.hidden) return;
  const gone = traffic.flow ? hypot(traffic.flow.x - me.x, traffic.flow.z - me.z) : 0;
  if (now < flowNext && !(gone > 500 && now > flowNext - 165e3)) return;
  const x = me.x, z = me.z, [lat, lon] = S.unproject(x, z, here.latitude, here.longitude); flowNext = now + 180e3;
  flowJob = fetchFlow(lat, lon, key(), AbortSignal.timeout(20000)).then(f => {
    traffic.flow = { ...f, x, z }; if (f.left !== null) traffic.left = f.left; if (!f.lines) traffic.note = 'no live data here'; else traffic.note = null;
  }, e => { console.warn(e); traffic.note = e.status === 401 || e.status === 403 ? 'TomTom refused the key' : e.status === 429 ? 'TomTom’s free limit is used up' : 'TomTom does not answer'; if (e.status === 401 || e.status === 403) flowNext = Infinity; }).finally(() => { flowJob = null; });
}
const ground = (x, z) => [town.height(x, z), ...slopeOf(town.height, x, z)];

let last = 0;
// The player's headlights, and the vehicles that cinema.js has to know about.
function shine(me, close) {
  const [, y, z] = me.spec.lamps[0], h = town.height(me.x, me.z) + y, fx = sin(me.yaw), fz = cos(me.yaw);
  beam.intensity = race.lights ? 240 * (0.15 + 0.85 * air.dark.value) : 0; beam.position.set(me.x + fx * z, h + 0.35, me.z + fz * z); beam.target.position.set(me.x + fx * (z + 14), h - 0.9 + race.slope * 14, me.z + fz * (z + 14));
  if ($('lights').ariaPressed !== String(race.lights)) $('lights').ariaPressed = race.lights;
  cinema?.near([me, ...close].slice(0, 4).map(c => ({ x: c.x, y: town.height(c.x, c.z), z: c.z, yaw: c.yaw, slope: slopeOf(town.height, c.x, c.z), spec: c.spec, light: lamps.beam * (c === me ? me.light : town.effects.lamps.front > 0.5 ? 1 : 0) })));
}
function frame(now) {
  const dt = S.clamp((now - last) / 1000, 0, 0.1); last = now; // the first frame can carry a time from before the start
  race.me.hit = 0; readPad();
  // Whole steps per frame: leftover time would make the car judder against the road.
  const [sx, sz] = slopeOf(town.height, race.me.x, race.me.z); race.slope = sx * sin(race.me.yaw) + sz * cos(race.me.yaw); race.side = sx * cos(race.me.yaw) - sz * sin(race.me.yaw);
  for (const a of race.rivals) { const [ax, az] = slopeOf(town.height, a.x, a.z); a.slope = ax * sin(a.yaw) + az * cos(a.yaw); }
  if (race.time > -3) town.traffic.step(dt, race.me, [{ ...racer(race.me), horn: held.horn }, ...race.rivals, ...town.police.cars]);
  race.ahead = S.onRoute(town.route, race.rivals, town.traffic.all);
  const steps = max(1, ceil(dt / DT - 0.01));
  for (let i = 0; i < steps; i++) tick(dt / steps);
  keepSmooth(dt);
  if (!Number.isFinite(race.me.x + race.me.z + race.me.yaw + race.me.vx)) { // a broken position would blank the picture and stop the game
    const p = S.routeAt(town.route, race.s); renew(p);
  }
  const { me } = race;
  placeCar(cars[0], me, me.vx, me.steer, dt);
  cars[0].tilt.rotation.z = S.lerp(cars[0].tilt.rotation.z, me.spec.lean ? -Math.atan(me.ay / S.G) * 0.75 : -me.ay * 0.0035, min(1, dt * 8));
  cars[0].tilt.rotation.x = S.lerp(cars[0].tilt.rotation.x, -me.ax * 0.0025, min(1, dt * 8));
  race.rivals.forEach((a, i) => {
    const view = cars[i + 1], turn = dt ? S.wrap(a.yaw - (view.yaw ?? a.yaw)) / dt : 0; view.yaw = a.yaw; view.steer = S.lerp(view.steer ?? 0, S.clamp(Math.atan((a.spec.a + a.spec.b) * turn / max(a.v, 2)), -0.5, 0.5), min(1, dt * 8)); placeCar(view, a, a.v, view.steer, dt);
    if (a.spec.lean) a.tip = view.tilt.rotation.z = S.lerp(view.tilt.rotation.z, -Math.atan(a.v * turn / S.G) * 0.75, min(1, dt * 6));
  });
  const drawn = c => !inWay(c), cops = town.police.cars.filter(drawn), crowd = town.traffic.all.filter(drawn);
  town.patrol.forEach((view, i) => { const c = cops[i]; view.root.visible = !!c; if (c) { placeCar(view, c, c.vx, c.steer, dt); view.tilt.rotation.z = -c.ay * 0.0035; } });
  const kg = town.loose.step(dt, town.stream.built.values(), [me, ...town.police.cars, ...race.rivals, ...town.traffic.all], me);
  if (kg) { audio?.knock(kg, abs(me.vx)); me.vx *= me.spec.mass / (me.spec.mass + kg); }
  town.looseView.draw(town.loose.known);
  town.fleet.draw(crowd, ground, camPos, camYaw); followFlow(now); clock.value += dt;
  town.grass.mesh.material.visible = !air.snow.value; town.grass.update(me.x + sin(camYaw) * 12, me.z + cos(camYaw) * 12, town.grows);
  const v = abs(me.vx), launch = race.gas && v > 0.5 && v < 7 && me.spec.power / me.spec.mass > 200 ? 0.8 : 0, loose = race.street ? 0 : min(1, v / 14);
  leave(me, max(launch, S.clamp((me.slip - 0.1) * 5, 0, 1)), loose > 0.15 ? loose : 0, me.vx);
  const others = [...town.police.cars, ...race.rivals, ...town.traffic.all], close = others.map(c => [hypot(c.x - me.x, c.z - me.z), c]).filter(([d]) => d < 70).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  if (air.wet.value || air.snow.value) for (const c of close.slice(0, 12)) leave(c, 0, 0, c.v ?? c.vx);
  me.light = race.lights ? max(1, town.effects.lamps.front) : 0; shine(me, close);
  me.tip = cars[0].tilt.rotation.z; me.braking = !!race.braking;
  town.effects.draw(dt, [me, ...cops, ...race.rivals, ...crowd], camera, ground);
  streamMap(race.time < 0 ? 12 : 4);
  moveCamera(dt); fall.update(camera, dt); drawHud(); sound(dt, me, race.gas ?? 0);
  audio?.rain(air.wet.value === 1 ? 1 : 0); audio?.siren(race.caught ? Infinity : min(Infinity, ...town.police.cars.map(c => hypot(c.x - me.x, c.z - me.z))));
  if (cinema) cinema.dt = dt;
  draw(); checkPicture(now); globalThis.game?.record(now);
}

/* ---------- start screen ---------- */
const say = (msg, bad = false) => { $('status').textContent = msg; $('status').classList.toggle('bad', bad); };
const locate = () => new Promise((ok, no) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(p => ok(p.coords), no, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 })
  : no({ code: 0 }));
const GEO_ERRORS = {
  0: 'This browser has no location support. You can race in Monaco instead.',
  1: 'Location access is blocked. Allow it in your browser’s site settings and try again, or race in Monaco.',
  2: 'Your device could not work out where it is. Check that location is switched on, or race in Monaco.',
  3: 'Finding your location took too long. Try again, or race in Monaco.',
};

// Backup only: this free map server is often busy for a few seconds, so ask up to four times.
async function fetchMap(query) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error(`map server: ${r.status}`);
      const osm = await r.json();
      if (osm.remark?.includes('error')) throw new Error(osm.remark); // timeouts arrive as a normal reply
      return osm;
    } catch (e) {
      console.warn(e);
      if (tries === 4) throw new Error('The map server is too busy or unreachable. Check your connection and try again in a minute.');
      say(`The map server is busy. Trying again in 10 seconds (${tries} of 3)…`);
      await new Promise(r => setTimeout(r, 10000));
    }
  }
}

// Makes the player's and the rivals' vehicles, all of the chosen type.
async function chooseCars() {
  const spec = vehicle(chosen());
  if (cars?.spec === spec) return;
  const made = await Promise.all(COLORS.map(c => makeView(spec, c)));
  for (const c of cars ?? []) scene.remove(c.root);
  cars = Object.assign(made, { spec }); scene.add(...cars.map(c => c.root));
}
// The choice of vehicle and the traffic key stay in this browser. It may refuse to store them, in private windows for example.
const saved = name => { try { return localStorage.getItem(name) ?? ''; } catch { return ''; } }, save = (name, v) => { try { if (v) localStorage.setItem(name, v); else localStorage.removeItem(name); } catch { /* not kept */ } };
const chosen = () => $('garage').querySelector(':checked').value, key = () => $('key').value.trim();
$('garage').append(...VEHICLES.map(v => {
  const label = document.createElement('label'), input = Object.assign(document.createElement('input'), { type: 'radio', name: 'vehicle', value: v.id, checked: v === vehicle(saved('vehicle')) }), pic = Object.assign(new Image(120, 80), { src: PICTURES[v.id], alt: '' });
  const name = document.createElement('b'), about = document.createElement('span'); name.textContent = v.name; about.textContent = `${v.about}. ${Math.round(v.top * 3.6)} km/h`;
  label.append(input, pic, name, about); return label;
}));
for (const [id, from] of [['weather', WEATHER], ['hour', HOURS], ['crowd', TRAFFIC], ['style', STYLES]]) {
  $(id).append(...Object.entries(from).map(([value, { name }]) => new Option(name, value))); $(id).value = saved(id) in from ? saved(id) : { weather: 'sunny', hour: 'now', crowd: 'auto', style: 'normal' }[id]; $(id).addEventListener('change', () => save(id, $(id).value));
}
$('blur').checked = saved('blur') ? saved('blur') === 'on' : !matchMedia('(prefers-reduced-motion: reduce)').matches;
for (const m of $('modes').querySelectorAll('input')) { m.checked = m.value === (saved('mode') || 'race'); m.addEventListener('change', () => save('mode', m.value)); }
$('garage').addEventListener('change', () => save('vehicle', chosen()));
seat = +saved('seat') % 3 || 0; $('key').value = saved('tomtom'); $('key').addEventListener('change', () => save('tomtom', key()));

// The player taps the start and the finish on a plan of the streets; both jump to the nearest street that can be raced on.
function pickRoute(map, net, suggested, land, last) {
  const plan = $('plan'), g = plan.getContext('2d'); $('pick').hidden = false; let ends = [], route = null;
  const trace = pts => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...p)); };
  function paint() {
    const size = plan.clientWidth, n = plan.width = plan.height = Math.round(size * min(devicePixelRatio, 2)), px = 2 * RADIUS / size; // metres in one pixel of the page
    g.setTransform(n / 2 / RADIUS, 0, 0, n / 2 / RADIUS, n / 2, n / 2); g.lineCap = g.lineJoin = 'round';
    g.fillStyle = '#9cc3dc'; for (const rings of map.sea) { g.beginPath(); for (const r of rings) { r.forEach(([x, z], i) => i ? g.lineTo(x, z) : g.moveTo(x, z)); g.closePath(); } g.fill('evenodd'); }
    if (!map.sea.length) for (let x = -RADIUS; x < RADIUS; x += 15) for (let z = -RADIUS; z < RADIUS; z += 15) if (land.sea(x + 7, z + 7, land.raw(x + 7, z + 7))) g.fillRect(x, z, 15.5, 15.5); // the backup map has no sea, so go by the height
    for (const a of map.areas) { trace(a.pts); g.fillStyle = a.water ? '#9cc3dc' : '#c3d6ae'; g.fill(); }
    g.fillStyle = '#cbc6bd'; for (const b of map.buildings) { trace(b.pts); g.fill(); }
    const open = r => r.type !== 'service' && !r.tunnel;
    for (const r of map.roads) if (open(r)) { trace(r.pts); g.lineWidth = max(r.w, 3.5 * px) + 1.5 * px; g.strokeStyle = '#8b8f94'; g.stroke(); }
    for (const r of map.roads) { trace(r.pts); g.lineWidth = open(r) ? max(r.w, 3.5 * px) : px; g.strokeStyle = '#fff'; g.stroke(); }
    if (route) { trace(route.pts.slice(0, (route.line / S.STEP | 0) + 1)); g.lineWidth = 6 * px; g.strokeStyle = '#d4000f'; g.stroke(); }
    // Street names, each once, on its longest straight in view; bigger streets first, and none across another.
    const best = new Map(), placed = [];
    for (const r of map.roads) if (r.name && open(r)) for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], x = (ax + bx) / 2, z = (az + bz) / 2, l = hypot(bx - ax, bz - az);
      if (max(abs(x), abs(z)) < RADIUS * 0.9 && !(best.get(r.name)?.l >= l)) best.set(r.name, { x, z, l, w: r.w, turn: Math.atan((bz - az) / (bx - ax || 1e-9)) });
    }
    g.font = `600 ${11 * px}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3 * px; g.strokeStyle = '#fff'; g.fillStyle = '#23272b';
    for (const [name, { x, z, turn }] of [...best].sort((a, b) => b[1].w - a[1].w || b[1].l - a[1].l)) {
      const half = g.measureText(name).width / 2, spots = []; for (let o = -half; o <= half; o += 8 * px) spots.push([x + cos(turn) * o, z + sin(turn) * o]);
      if (spots.some(([a, b]) => max(abs(a), abs(b)) > RADIUS || placed.some(p => hypot(p[0] - a, p[1] - b) < 13 * px))) continue;
      placed.push(...spots); g.save(); g.translate(x, z); g.rotate(turn); g.strokeText(name, 0, 0); g.fillText(name, 0, 0); g.restore();
    }
    const dot = ([x, z], r, color, label) => { g.beginPath(); g.arc(x, z, r * px, 0, 7); g.fillStyle = color; g.fill(); g.lineWidth = 2.5 * px; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.font = `700 ${13 * px}px Arial, sans-serif`; g.fillText(label, x, z + px); };
    dot([0, 0], 6, '#1a73e8', ''); if (ends[0]) dot(ends[0], 13, '#0a7d3c', 'S'); if (ends[1]) dot(ends[1], 13, '#d4000f', 'F');
  }
  function show(note = '') {
    $('ask').textContent = route ? 'Ready to race' : ends[0] ? 'Now tap the finish' : 'Tap the start of your race'; $('begin').disabled = !route;
    $('about').textContent = note || (route ? `${(route.line / 1000).toFixed(1)} km. Tap again to choose a new start.` : 'The blue dot is you. Races run on the wide streets, not on the thin ones.'); paint();
  }
  plan.onclick = e => {
    const at = v => (v / plan.clientWidth * 2 - 1) * RADIUS, id = S.nearestPoint(net, at(e.offsetX), at(e.offsetY)), spot = net.pos.get(id);
    if (!ends[0] || route) { ends = [spot]; ends.id = id; route = null; show(); return; }
    const found = S.routeBetween(net, ends.id, id);
    if (!found) { show(`That is too close. Pick a finish at least ${S.SHORTEST} m away along the streets.`); return; }
    route = found; ends[1] = route.pts[route.line / S.STEP | 0]; show(); $('begin').focus();
  };
  const take = r => { route = r; ends = [route.pts[0], route.pts[route.line / S.STEP | 0]]; show(); $('begin').focus(); };
  $('any').onclick = () => take(suggested); $('same').hidden = !last; $('same').onclick = () => take(last);
  addEventListener('resize', paint); show();
  return new Promise(ok => { $('begin').onclick = () => { removeEventListener('resize', paint); $('pick').hidden = true; ok(route); }; });
}

// Everything that does not depend on the place is made while the player is still choosing or the map is on its way: models, shaders, textures.
const pause = ms => new Promise(r => setTimeout(r, ms));
let gear = null, warmed; // warmed: which kind of picture the shaders were prepared for
const kind = () => [!!film(), sun.castShadow, !!scene.environment].join();
const makeGear = () => gear ??= (async () => {
  await Promise.all([loadArt(), loadVehicles()]);
  const made = { fleet: await makeFleet(PHONE ? 20 : 40), effects: makeEffects(PHONE ? 32 : 70), patrol: await Promise.all([0, 1, 2].map(() => makePolice(vehicle('suv')))), grass: makeGrass(PHONE ? 22 : 38), looseView: makeLooseView() };
  for (const { root } of made.patrol) { root.visible = false; scene.add(root); }
  scene.add(made.fleet.group, made.effects.group, made.grass.mesh, made.looseView.group); await chooseCars();
  lightFromSky(); await warmUp();
  return made;
})();
// All shaders go to the graphics card first, which works on many together. Drawing would ask for them one by one and wait for each.
// It happens in short pieces, so that the start screen stays quick.
async function warmUp() {
  const { all, textures, drop } = await samples(), todo = []; scene.add(all); warmed = kind();
  let since = performance.now(); const each = async (list, work) => { for (const x of list) { work(x); if (performance.now() - since > 10) { await pause(0); since = performance.now(); } } };
  try {
    scene.traverse(o => { if (o.isMesh) todo.push(o); });
    await each(textures, t => renderer.initTexture(t)); // before the shaders: this asks the card questions, and it does not answer while it is compiling
    await each(todo, o => { renderer.setRenderTarget(film() ? cinema.target : null); renderer.compile(o, camera, scene); renderer.setRenderTarget(null); });
    for (let i = 0; i < 300 && !renderer.info.programs.every(p => p.isReady()); i++) await pause(20); // a card that was reset meanwhile never answers
    await each([...renderer.info.programs], p => p.getUniforms());
    renderer.setSize(32, 18, false); draw(); // tiny, behind the start screen: this only makes the card take everything in
  } catch (e) { console.warn(e); } finally { drop(); resize(); } // the game runs without this too, only less smoothly at first
}

async function play(getPlace) {
  const buttons = document.querySelectorAll('#start button');
  buttons.forEach(b => { b.disabled = true; });
  startAudio();
  try {
    say('Finding where you are…');
    let here;
    try { here = await getPlace(); } catch (e) { throw new Error(GEO_ERRORS[e.code] ?? GEO_ERRORS[2]); }
    say(here.accuracy > 1000 ? `Your device only knows your location to within ${Math.round(here.accuracy / 1000)} km. Loading streets…` : 'Loading your streets…');
    const spot = [+here.latitude.toFixed(3), +here.longitude.toFixed(3), KNOWN + RIM + 60]; // rounded by up to 56 m: no server gets your exact position
    let osm, backup = false;
    try { osm = await fetchTown(...spot, AbortSignal.timeout(30000)); }
    catch (e) { console.warn(e); backup = true; osm = await fetchMap(S.overpassQuery(...spot)); }
    say('Building your neighbourhood…');
    const made = await makeGear(); await pause(50); // let the message paint before the heavy work
    const map = S.parseMap(osm, here.latitude, here.longitude), net = S.network(map.roads, RADIUS);
    let route = net && S.findRoute(net); const mode = $('modes').querySelector(':checked').value;
    if (!route) throw new Error('There are not enough connected streets here for a race. Try somewhere else, or race in Monaco.');
    const land = createLand(here.latitude, here.longitude);
    await land.fetch(0, 0, KNOWN);
    if (!land.ready(0, 0, KNOWN)) land.goFlat(); // no heights, so no hills this time
    if (mode === 'race') { const ends = lastEnds(readRuns(saved('best')), net, here); route = await pickRoute(map, net, route, land, ends && S.routeBetween(net, ...ends)); say('Building your race…'); await new Promise(r => setTimeout(r, 50)); }
    map.buildings = S.clearRoute(map.buildings, route);
    if (backup || S.inView(map.buildings, route).length < 100) map.buildings.push(...S.inventBuildings(map, route));
    const routePath = new Path2D();
    route.pts.forEach((p, i) => routePath[i ? 'lineTo' : 'moveTo'](...p));
    town = { mode, route, routePath, here, course: courseOf(route, net, here), ...await buildWorld(land), ...made };
    const sections = split(map, -KNOWN, -KNOWN, 2 * KNOWN), racing = mode === 'race'; S.widenRoute(route, sections.flatMap(s => s.roads), sections.flatMap(s => s.buildings));
    town.stream = createStream(sections, {
      ask: askRegion(here.latitude, here.longitude), build: s => buildSection(s, town, racing ? route : null), drop: s => dropSection(s, town),
      ready: s => land.ready((s.i + 0.5) * SECTION, (s.j + 0.5) * SECTION, SECTION / 2 + REACH) });
    town.traffic = createTraffic(town.roadGrid, { left: drivesLeft(here.latitude, here.longitude), count: racing ? 14 : PHONE ? 20 : 40, busy: busyness(here.longitude), bothWays: racing,
      open: s => !racing || [0, 0.5, 1].every(k => S.onCourse(route, S.lerp(s.ax, s.bx, k), S.lerp(s.az, s.bz, k), -2)) }); // a race closes the side streets
    town.loose = createLoose(town.height, town.walls);
    town.police = createPolice(town.walls, () => town.traffic.left, town.roadGrid);
    scene.add(town.world);
    await chooseCars();
    say('Matching the picture to your graphics card…');
    await new Promise(r => setTimeout(r, 50));
    startRace(); $('hud').hidden = true;
    streamMap(Infinity);
    town.traffic.fill(racer(race.me), race.free ? 60 : 150); town.fleet.draw(town.traffic.all, ground); // the streets exist only now
    race.rivals.forEach((a, i) => placeCar(cars[i + 1], a, 0, 0, 0)); placeCar(cars[0], race.me, 0, 0, 0); moveCamera(0); race.slope = 0; race.me.light = 0; shine(race.me, []);
    chooseQuality();
    for (let i = 0; i < 2 && isBlack(); i++) { saferPicture(); draw(); }
    if (warmed !== kind()) await warmUp(); // the picture is simpler than expected, which needs other shaders
    $('start').hidden = true; $('hud').hidden = false;
    loadRapier().then(r => town.loose.start(r)).catch(e => console.warn('Cones, bins and signs stay where they are:', e));
    last = performance.now();
    renderer.setAnimationLoop(frame);
  } catch (e) {
    console.error(e);
    say(e.message, true);
    buttons.forEach(b => { b.disabled = false; });
  }
}
// For finding faults on someone else's computer: add ?debug to the address, then read `game` in the browser console.
if (flags.has('debug')) {
  globalThis.game = { draw, frame, clouds, cinema, HOURS, renderer, scene, camera, sky, sun, isBlack, setQuality, setWeather, WEATHER, plainPicture, lost: 0, log: [], record, view: dt => { placeCar(cars[0], race.me, 0, 0, dt); moveCamera(dt); }, get race() { return race; }, get town() { return town; }, get cars() { return cars; }, startRace, get level() { return level; }, get seat() { return seat; } };
  $('view').addEventListener('webglcontextlost', () => { game.lost++; });
}
function record(now) { // average brightness of the drawn picture (0-255) every 5 seconds, for the last ten minutes. Each reading costs a slow frame.
  if (now < (game.next ?? 0)) return;
  game.next = now + 5000;
  const gl = renderer.getContext(), w = gl.drawingBufferWidth, row = new Uint8Array(w * 4); let sum = 0;
  for (const y of [0.2, 0.4, 0.6, 0.8]) { gl.readPixels(0, floor(gl.drawingBufferHeight * y), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row); for (let i = 0; i < row.length; i += 4) sum += max(row[i], row[i + 1], row[i + 2]); }
  game.log.push(Math.round(sum / w / 4)); if (game.log.length > 120) game.log.shift();
}
// Unpacked while the player is still choosing. If it fails, play() meets the same error and shows it.
setTimeout(() => makeGear().catch(console.warn), 100);
$('go').addEventListener('click', () => play(locate));
say(''); $('choose').hidden = false; for (const id of ['go', 'demo']) $(id).disabled = false; // until here the page was still arriving
$('demo').addEventListener('click', () => play(async () => MONACO));
$('again').addEventListener('click', async () => { $('again').disabled = true; try { const at = race.caught && race.me; await chooseCars(); startRace(); if (at) renew(at); } finally { $('again').disabled = false; } });
$('change').addEventListener('click', () => { $('change').hidden = true; $('swap').append($('setup')); $('garage').querySelector(':checked').focus(); });
// shortcut: loads the page afresh, which also takes down the old course. The browser still has the map in its cache.
for (const id of ['menu', 'new']) $(id).addEventListener('click', () => location.reload());
