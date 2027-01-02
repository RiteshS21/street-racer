import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { loadArt, sea, setLamps, samples, buildWorld, buildSection, dropSection } from './world.js';
import { makeView, makeFleet, makeParkedFleet, makePolice, loadVehicle, trafficColor, disposeView } from './models.js';
import { makeAudio } from './audio.js';
import { makeEffects } from './effects.js';
import { clock, inPuddle, makeClouds, makeGrass } from './nature.js';
import { makeCinema } from './cinema.js';
import { VEHICLES, vehicle } from './vehicles.js';
import { busyness, createTraffic, drivesLeft, fetchFlow } from './traffic.js';
import { createStream, split, REGION, RIM, SECTION } from './stream.js';
import { fetchTown } from './overture.js';
import { createLand, REACH, slopeOf } from './land.js';
import { createPacer, daylight, HOURS, look as air, makeFall, readPermalink, STYLES, sunAt, TRAFFIC, tuned, WEATHER, writePermalink } from './conditions.js';
import { createPolice, limitOf } from './police.js';
import { createLoose, makeLooseView } from './knock.js';
import { addRun, courseOf, ghostAt, lastEnds, MARK, readRuns } from './best.js';
import { createPedestrians, makePedestrianView, makePlayerAvatar, makeEjectedDriver, driverLook, loadCharacter, loadCharacters } from './people.js';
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
// antialias is off on the default canvas because cinema.js already renders to a 4x MSAA offscreen target.
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false }); } catch (e) {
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
const QUALITY = { auto: { name: 'Auto' }, low: { name: 'Low' }, medium: { name: 'Medium' }, high: { name: 'High' } };
const cinema = makeCinema(renderer, sunDir, sea.texture); // `blur` is set from the menu
const glCtx = renderer.getContext(), glDebug = glCtx.getExtension('WEBGL_debug_renderer_info');
const glName = glDebug ? String(glCtx.getParameter(glDebug.UNMASKED_RENDERER_WEBGL)) : '';
const SOFTWARE = /SwiftShader|llvmpipe|Software/i.test(glName);
const autoBest = () => !cinema || SOFTWARE ? PLAIN : PHONE ? 2 : 0;
let softened = 0, level = 0, best = autoBest(), qualityMode = 'auto'; // best: the cap for the current mode/hardware
const qualityLevel = (mode = qualityMode) => mode === 'low' ? LEVELS.length - 1 : mode === 'medium' ? (cinema ? 2 : PLAIN) : mode === 'high' ? (cinema ? 0 : PLAIN) : autoBest();
const pacer = createPacer({ most: () => min(devicePixelRatio || 1, LEVELS[level].ratio), least: () => 0.65 });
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
let probing = null;
function startQualityProbe() {
  probing = qualityMode === 'auto' && level < LEVELS.length - 1 ? { skip: 1, samples: [] } : null;
}
function chooseQuality() {
  best = qualityLevel(qualityMode);
  pacer.reset();
  setQuality(best); softened = 0;
  startQualityProbe();
}
function probeQuality(rawDt) {
  if (!probing) return;
  if (probing.skip > 0) { probing.skip--; return; }
  if (rawDt > 0.2 && level < LEVELS.length - 1) {
    setQuality(rawDt > 0.45 ? LEVELS.length - 1 : min(PLAIN, level + 2));
    if (warmed !== kind()) warmUp().catch(console.warn);
    probing = level < LEVELS.length - 1 ? { skip: 1, samples: [] } : null;
    return;
  }
  probing.samples.push(rawDt);
  if (probing.samples.length < 6) return;
  const sorted = probing.samples.sort((a, b) => a - b), mid = sorted[floor(sorted.length / 2)];
  if (mid > 0.035 && level < LEVELS.length - 1) {
    const sig = n => { const { ratio, ...rest } = LEVELS[n]; return JSON.stringify([min(devicePixelRatio, ratio), rest]); };
    let next = min(level + (mid > 0.07 ? 2 : 1), LEVELS.length - 1);
    while (next < LEVELS.length - 1 && sig(next) === sig(level)) next++;
    setQuality(next);
    if (warmed !== kind()) warmUp().catch(console.warn);
    probing = next < LEVELS.length - 1 ? { skip: 1, samples: [] } : null;
  } else {
    probing = null;
  }
}
// A card that is overloaded or reset by the system loses everything, which shows as a black screen. Rebuild and carry on.
let lost = 0;
$('view').addEventListener('webglcontextlost', e => {
  e.preventDefault();
  clearTimeout(lost);
  renderer.setAnimationLoop(null);
  text('warn', 'Your graphics card stopped. Restarting the picture…');
  lost = setTimeout(() => text('warn', 'The picture could not be restarted. Reload the page to race again.'), 8000);
});
$('view').addEventListener('webglcontextrestored', () => {
  clearTimeout(lost); darkness = null; meter = null; warmed = ''; sky0 = '';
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
const resumeAudio = () => { audio?.ctx.resume().catch(() => {}); };
function startAudio() {
  if (audio) { resumeAudio(); return; }
  try {
    audio = makeAudio(new AudioContext());
    audio.master.gain.value = muteState ? 0 : prefs.vol;
  } catch (e) { console.warn('Audio unavailable:', e); }
}
let manualGear = 0; // 0: automatic, 1..gears: manual
function drivetrain(v, { gears, top, rpm: [idle, most] }) {
  const reach = g => top * 1.08 * ((g + 1.5) / (gears + 0.5)) ** 1.1; // top speed of each gear
  let g = 0;
  if (manualGear > 0 && gears > 1) g = S.clamp(manualGear - 1, 0, gears - 1);
  else while (g < gears - 1 && v > reach(g) * 0.96) g++;
  return { gear: g + 1, rpm: idle + (most - idle) * min(1, v / reach(g)) };
}
function sound(dt, c, gas) {
  const { traffic } = town, hoots = traffic.hoots.splice(0);
  if (!audio) return;
  audio.honk(!c.isFoot && held.horn && race.time > -3 ? c.spec : null);
  audio.update(dt, c, c.isFoot ? 0 : gas, drivetrain(c.isFoot ? 0 : abs(c.vx), c.spec), !!race.street, [...traffic.all, ...race.rivals], camYaw, air.wet.value);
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
    if (!loose && abs(v) > 3 && (air.wet.value > 0 && inPuddle(x, z, air.wet.value) || soaked && Math.random() < 0.3)) town.effects.spray(x, town.height(x, z), z, sin(c.yaw) * v, cos(c.yaw) * v, side || (i ? 0.1 : -0.1), c.yaw);
  });
  if (c.hit > 2 || c.hit && abs(v) > 8) { // also while it scrapes along a wall
    town.effects.sparks(c.hitX, town.height(c.x, c.z) + 0.5, c.hitZ, sin(c.yaw) * v, cos(c.yaw) * v, max(0.3, c.hit));
    for (let i = 5; i < min(16, c.hit); i++) town.effects.puff(c.hitX, town.height(c.x, c.z) + 0.3, c.hitZ, sin(c.yaw) * v, cos(c.yaw) * v, true, 1);
  }
}

/* ---------- input & prefs ---------- */
const KEYS = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand', KeyH: 'horn', ShiftLeft: 'sprint', ShiftRight: 'sprint' };
const held = {};
let restartTimer = 0, restartNote = '', paused = false, muteState = false, pauseBack = null, resultBack = null;
const prefs = { unit: 'kmh', cb: false, vol: 0.7, hudScale: 1, hudAlpha: 0.65 };
const spdFactor = () => prefs.unit === 'mph' ? 2.23694 : 3.6;
const spdUnit = () => prefs.unit === 'mph' ? 'mph' : 'km/h';
function applyPrefs() {
  document.documentElement.classList.toggle('cb', !!prefs.cb);
  document.documentElement.style.setProperty('--hud-scale', String(prefs.hudScale));
  document.documentElement.style.setProperty('--hud-alpha', String(prefs.hudAlpha));
  if (audio) audio.master.gain.value = muteState ? 0 : prefs.vol;
  if (town?.police) town.police.unit = prefs.unit === 'mph' ? 'mph' : 'km/h';
  if ($('mute')) $('mute').ariaPressed = String(muteState);
  if ($('unit')) text('unit', spdUnit());
  if ($('eye-tag')) text('eye-tag', `C${seat + 1}`);
  if ($('q-unit')) $('q-unit').value = prefs.unit;
  if ($('q-cb')) $('q-cb').checked = !!prefs.cb;
  if ($('q-vol')) $('q-vol').value = String(prefs.vol);
  if ($('q-scale')) $('q-scale').value = String(prefs.hudScale);
  if ($('q-alpha')) $('q-alpha').value = String(prefs.hudAlpha);
}
function toggleMute() { muteState = !muteState; save('mute', muteState ? 'on' : ''); applyPrefs(); }
function shiftManual(dir) {
  if (!race || onFoot || race.me.spec.gears <= 1) return;
  const cur = manualGear || drivetrain(abs(race.me.vx), race.me.spec).gear;
  manualGear = S.clamp(cur + dir, 1, race.me.spec.gears);
}
function toggleAuto() { if (!onFoot) manualGear = 0; }
function syncQuickSettings() {
  for (const id of ['weather', 'hour', 'crowd', 'style', 'quality']) $('q-' + id).value = $(id).value;
  $('q-blur').checked = $('blur').checked;
  if ($('q-trans')) $('q-trans').value = manualGear > 0 ? 'man' : 'auto';
  applyPrefs();
}
function applyQuality(mode) {
  const next = mode in QUALITY ? mode : 'auto';
  const wasLow = level === LEVELS.length - 1;
  qualityMode = next;
  save('quality', next);
  if ($('quality')) $('quality').value = next;
  if ($('q-quality')) $('q-quality').value = next;
  chooseQuality();
  if (town && (wasLow || level === LEVELS.length - 1)) {
    sky0 = '';
    setWeather(picked('weather', WEATHER), picked('hour', HOURS));
  }
  if (race && warmed !== kind()) warmUp().catch(console.warn);
}
function syncHash() {
  if (!town?.here) return;
  const hash = writePermalink({ lat: town.here.latitude, lon: town.here.longitude, mode: town.mode, weather: $('weather').value, hour: $('hour').value, vehicle: chosen() });
  if (hash && location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
}
function applyLiveSettings() {
  if (!race || !town) return;
  const weather = picked('weather', WEATHER), crowd = picked('crowd', TRAFFIC), style = picked('style', STYLES);
  if (town.traffic.chosen !== crowd) { town.traffic.chosen = crowd; town.traffic.share = crowd.share ?? null; town.traffic.busy = crowd.busy ?? busyness(town.here.longitude); town.traffic.all.length = 0; }
  if (crowd !== TRAFFIC.none) town.fleet.load().catch(console.warn);
  if (cinema) cinema.blur = $('blur').checked; save('blur', $('blur').checked ? 'on' : 'off');
  setWeather(weather, picked('hour', HOURS));
  race.me.spec = tuned(cars.spec, style, weather);
  race.limiter = race.free && style.limiter;
  town.police.refreshSpecs?.(cars.spec);
  const theirs = tuned(cars.spec, STYLES.normal, weather);
  for (const a of race.rivals) a.spec = theirs;
  syncHash();
}
function trapFocus(box, e) {
  if (e.key !== 'Tab') return;
  const items = [...box.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], lastEl = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
  else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
}
function setPaused(on) {
  if (!race || !$('result').hidden && on) return;
  paused = !!on;
  $('pause').hidden = !paused;
  $('hud').inert = paused || !$('result').hidden;
  cancelRestart();
  for (const k in held) held[k] = false;
  clearPressed();
  if (paused) {
    pauseBack = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    syncQuickSettings(); audio?.ctx.suspend().catch(() => {}); $('p-resume').focus();
  } else {
    last = performance.now(); resumeAudio();
    if (pauseBack && document.contains(pauseBack) && !pauseBack.hidden) pauseBack.focus();
    pauseBack = null;
  }
}
const cancelRestart = () => { if (restartTimer) { clearTimeout(restartTimer); restartTimer = 0; } restartNote = ''; };
addEventListener('keydown', e => {
  if (paused && !$('pause').hidden) {
    if (e.code === 'Escape') { e.preventDefault(); setPaused(false); return; }
    trapFocus($('pause'), e);
    return;
  }
  if (!$('result').hidden) {
    if (e.code === 'Space') { e.preventDefault(); return; } // Space still held from handbrake must not trigger Replay
    trapFocus($('result'), e);
    return;
  }
  if (!$('pick').hidden) { trapFocus($('pick'), e); return; }
  if (!race) return;
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
  if (typing) return;
  const racing = !$('hud').hidden && $('result').hidden;
  if (e.code === 'Escape' && $('pick').hidden && $('start').hidden && racing) { setPaused(true); return; }
  if (e.repeat && e.target === $('again')) e.preventDefault();
  if (racing && KEYS[e.code] && !(e.target instanceof HTMLButtonElement)) { held[KEYS[e.code]] = true; e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === 'KeyM' && racing) toggleMute();
  if (!racing) return;
  if (e.code === 'KeyF') interactVehicle();
  if (e.code === 'KeyR') putBack();
  if (e.code === 'Backspace' && !race.free && !restartTimer) {
    restartNote = 'Hold Backspace to restart the race…';
    restartTimer = setTimeout(() => { restartTimer = 0; restartNote = ''; startRace(); }, 700);
  }
  if (e.code === 'KeyL') switchLights();
  if (e.code === 'KeyC') nextView();
  if (!onFoot && !(e.target instanceof HTMLButtonElement) && race.me.spec.gears > 1) {
    if (e.code === 'KeyE') shiftManual(1);
    if (e.code === 'KeyQ') shiftManual(-1);
    if (e.code === 'KeyT') toggleAuto();
  }
});
addEventListener('keyup', e => {
  if (KEYS[e.code]) held[KEYS[e.code]] = false;
  if (e.code === 'Backspace') cancelRestart();
});
const clearPressed = () => document.querySelectorAll('.pressed').forEach(el => el.classList.remove('pressed'));
const pedalPtrs = new Map(); let wheelPtr = null;
addEventListener('blur', () => { for (const k in held) held[k] = false; wheelPtr = null; pedalPtrs.clear(); clearPressed(); cancelRestart(); });
document.querySelectorAll('[data-hold]').forEach(b => {
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); resumeAudio(); b.setPointerCapture(e.pointerId);
    held[b.dataset.hold] = true; b.classList.add('pressed');
    if (b.parentElement === pedals) pedalPtrs.set(e.pointerId, b);
  });
  for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, e => {
    const cur = b.parentElement === pedals ? pedalPtrs.get(e.pointerId) : b;
    if (b.parentElement === pedals) pedalPtrs.delete(e.pointerId);
    if (cur) { cur.classList.remove('pressed'); held[cur.dataset.hold] = [...pedalPtrs.values()].includes(cur); }
    else { held[b.dataset.hold] = false; b.classList.remove('pressed'); }
  });
  b.addEventListener('contextmenu', e => e.preventDefault());
});
// Phones: the steering follows the finger from Left (full lock) through the middle to Right, and a thumb can roll from Gas to Brake.
const [wheel, pedals] = $('pads').children;
const setTouchTurn = v => { held.turn = v; wheel.style.setProperty('--steer-pct', String(-v)); wheel.children[0].classList.toggle('pressed', v > 0.15); wheel.children[1].classList.toggle('pressed', v < -0.15); };
for (const t of ['pointerdown', 'pointermove']) {
  wheel.addEventListener(t, e => {
    if (t === 'pointerdown') { if (wheelPtr !== null) return; e.preventDefault(); resumeAudio(); wheelPtr = e.pointerId; wheel.setPointerCapture(e.pointerId); }
    else if (e.pointerId !== wheelPtr) return;
    const { x, width } = wheel.getBoundingClientRect();
    const span = max(1, wheel.children[1].offsetLeft - wheel.children[0].offsetLeft);
    setTouchTurn(S.clamp((x + width / 2 - e.clientX) / span * 2, -1, 1));
  });
}
for (const t of ['pointerup', 'pointercancel']) wheel.addEventListener(t, e => { if (e.pointerId === wheelPtr) { wheelPtr = null; setTouchTurn(0); } });
wheel.addEventListener('contextmenu', e => e.preventDefault());
pedals.addEventListener('pointermove', e => {
  const from = pedalPtrs.get(e.pointerId);
  if (!from || !from.dataset.hold) return;
  const { x, width } = pedals.getBoundingClientRect(), b = pedals.children[+(e.clientX > x + width / 2)];
  if (b && b !== from && b.dataset.hold) {
    from.classList.remove('pressed');
    b.classList.add('pressed');
    pedalPtrs.set(e.pointerId, b);
    held[from.dataset.hold] = [...pedalPtrs.values()].includes(from);
    held[b.dataset.hold] = true;
  }
});
$('shift-dn').addEventListener('click', () => { shiftManual(-1); $('shift-dn').blur(); });
$('shift-up').addEventListener('click', () => { shiftManual(1); $('shift-up').blur(); });
$('gear-btn').addEventListener('click', () => { if (manualGear) toggleAuto(); else if (race?.me.spec.gears > 1) manualGear = drivetrain(abs(race.me.vx), race.me.spec).gear; $('gear-btn').blur(); });
// Gamepad. Standard mapping: stick steer, triggers gas/brake, A handbrake/sprint, B horn (or Exit/Snatch on foot), X auto, Y view, LB/RB shift, Back reset, Start pause, L3 Exit/Snatch, Up lights, Down mute.
const PAD_HELD = { 0: 'hand', 14: 'left', 15: 'right' }, PAD_DO = { 2: () => toggleAuto(), 3: () => nextView(), 4: () => shiftManual(-1), 5: () => shiftManual(1), 8: () => putBack(), 10: () => interactVehicle(), 12: () => switchLights(), 13: () => toggleMute() };
const stick = { turn: 0, gas: 0, brake: 0 }; let padDown = [], nextRumble = 0;
function rumblePad(pad, weak, strong, ms = 120) {
  const now = performance.now();
  if (!pad?.vibrationActuator?.playEffect || now < nextRumble) return;
  nextRumble = now + ms;
  pad.vibrationActuator.playEffect('dual-rumble', { duration: ms, weakMagnitude: S.clamp(weak, 0, 1), strongMagnitude: S.clamp(strong, 0, 1) }).catch(() => {});
}
function readPad() {
  let pads = []; try { pads = navigator.getGamepads(); } catch { /* not allowed on this page */ }
  const usable = [...pads].filter(p => p?.connected && p.mapping === 'standard'), pad = usable.find(p => p.buttons.some(b => b.pressed)) ?? usable.find(p => p.index === padDown.index) ?? usable[0]; if (!pad && !padDown.length) return;
  const down = pad ? pad.buttons.map(b => b.pressed) : [], x = pad?.axes[0] ?? 0, pull = i => { const v = pad?.buttons[i]?.value ?? 0; return v > 0.05 ? v : 0; }; down.index = pad?.index;
  stick.turn = -Math.sign(x) * S.clamp((abs(x) - 0.12) / 0.83, 0, 1) ** 1.4; stick.gas = pull(7); stick.brake = pull(6); // finer near the middle, full lock at the edge
  for (const i in PAD_HELD) if (!!down[i] !== !!padDown[i]) held[PAD_HELD[i]] = !!down[i];
  if (!!down[1] !== !!padDown[1]) {
    if (onFoot) { held.horn = false; if (down[1] && !paused && !$('hud').hidden && $('result').hidden) interactVehicle(); }
    else held.horn = !!down[1];
  }
  if (down[9] && !padDown[9]) { if (!$('result').hidden) $('again').click(); else if (!$('hud').hidden) setPaused(!paused); }
  if (!paused && !$('hud').hidden && $('result').hidden) {
    for (const i in PAD_DO) if (down[i] && !padDown[i]) PAD_DO[i]();
    if (race && !onFoot) {
      if (race.me.hit > 3) rumblePad(pad, 0.5, min(1, race.me.hit / 12), 180);
      else if (race.me.abs) rumblePad(pad, 0.35, 0.15, 90);
      else if (!race.street && abs(race.me.vx) > 8) rumblePad(pad, 0.12, 0.05, 110);
    }
  }
  padDown = down;
}
$('reset').addEventListener('click', () => { putBack(); $('reset').blur(); });
function switchLights() { if (!onFoot && race) race.lights = !race.lights; }
$('lights').addEventListener('click', () => { switchLights(); $('lights').blur(); });
$('eye').addEventListener('click', () => { nextView(); $('eye').blur(); });
$('mute').addEventListener('click', () => { toggleMute(); $('mute').blur(); });
$('act-btn').addEventListener('click', () => { interactVehicle(); $('act-btn').blur(); });
$('p-resume').addEventListener('click', () => setPaused(false));
$('p-restart').addEventListener('click', async () => {
  $('p-restart').disabled = true;
  try { await chooseCars(); setPaused(false); startRace(); } catch (e) { console.warn(e); setPaused(false); }
  finally { $('p-restart').disabled = false; }
});
$('p-share').addEventListener('click', () => {
  syncHash();
  const btn = $('p-share'), done = () => { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1600); };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(location.href).then(done, () => { btn.textContent = 'Link in URL bar'; setTimeout(() => { btn.textContent = 'Copy link'; }, 2000); });
  else { btn.textContent = 'Link in URL bar'; setTimeout(() => { btn.textContent = 'Copy link'; }, 2000); }
});
$('p-exit').addEventListener('click', () => location.reload());
document.addEventListener('visibilitychange', () => {
  for (const k in held) held[k] = false;
  wheelPtr = null; pedalPtrs.clear(); clearPressed(); cancelRestart();
  last = performance.now();
  if (document.hidden && race && !paused && !$('hud').hidden && $('result').hidden) setPaused(true);
  if (audio) document.hidden || paused ? audio.ctx.suspend().catch(() => {}) : resumeAudio();
});

/* ---------- race ---------- */
let race, town, cars;
const FOOT_SPEC = { id: 'foot', name: 'On foot', long: 0.6, wide: 0.6, tall: 1.75, r: 0.42, hull: [0], a: 0.25, b: 0.25, mass: 90, inertia: 60, power: 9000, grip: 1.7, top: 45, rpm: [900, 6500], cylinders: 4, gears: 1, lamps: [[0, 1, 0.5], [0, 1, -0.5]] };
let onFoot = null, leftVehicles = [], avatar = null, ejectedNpc = null, ejected = null, action = null, vehicleKick = 0, swapping = false, actNote = '', actNoteUntil = 0, nearVeh = null;
const COLORS = [0xb5121b, 0xf2b705, 0x1b4fa8, 0xe9ecef], NAMES = ['You', 'Yellow', 'Blue', 'White'];

// mode: 'race' on a closed course from start to finish, or 'free'.
// The physics engine is big, so it comes in its own file and nobody waits for it.
let engineJob = null;
const loadRapier = () => engineJob ??= new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src: 'rapier.js', onload: () => globalThis.RAPIER.init().then(() => ok(globalThis.RAPIER), no), onerror: () => no(new Error('rapier.js did not load')) })));
function makeGhost() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x7ee08a, transparent: true, opacity: 0.32, depthWrite: false });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 4.1), mat); body.position.y = 0.52; body.renderOrder = 2;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.52, 2.0), mat); cab.position.set(0, 1.04, -0.2); cab.renderOrder = 2;
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }));
  edge.position.copy(body.position); edge.renderOrder = 2;
  g.add(body, cab, edge); g.visible = false;
  return Object.assign(g, { mat });
}
const ghostMesh = makeGhost(); scene.add(ghostMesh);
let comboUntil = 0, comboCount = 0, driftTime = 0, hitCool = 0; const nearCool = new WeakMap();
function showCombo(msg) { text('combo', msg); $('combo').classList.add('show'); comboUntil = performance.now() + 2200; }
function updateCombos(dt, me, traffic) {
  hitCool = max(0, hitCool - dt);
  if (me.hit > 2.5 && hitCool <= 0) { race.stats.hits++; hitCool = 0.8; comboCount = 0; driftTime = 0; }
  const v = abs(me.vx);
  if (!race.free) return;
  if (me.slip > 0.28 && v > 9) driftTime += dt;
  else {
    if (driftTime > 0.8) showCombo(`DRIFT +${Math.round(driftTime * 150)}`);
    driftTime = 0;
  }
  if (v > 14 && me.hit === 0) {
    const now = performance.now(), fx = sin(me.yaw), fz = cos(me.yaw), rx = cos(me.yaw), rz = -sin(me.yaw);
    for (const t of traffic) {
      if (now < (nearCool.get(t) ?? 0)) continue;
      const dx = t.x - me.x, dz = t.z - me.z, ahead = dx * fx + dz * fz, aside = abs(dx * rx + dz * rz);
      const minW = (me.spec.wide + t.spec.wide) / 2;
      if (abs(ahead) < 3.5 && aside > minW && aside < minW + 1.8) {
        nearCool.set(t, now + 4000);
        comboCount = min(comboCount + 1, 5);
        showCombo(`NEAR MISS ×${comboCount} +${comboCount * 100}`);
      }
    }
  }
}

function startRace() {
  cancelRestart(); clearFootState(); manualGear = 0; paused = false; $('pause').hidden = true;
  comboCount = 0; driftTime = 0; comboUntil = 0; hitCool = 0;
  $('combo').classList.remove('show');
  const freely = town.mode === 'free';
  const weather = picked('weather', WEATHER), crowd = picked('crowd', TRAFFIC), style = picked('style', STYLES), { route, traffic, police } = town;
  if (traffic.chosen !== crowd) { traffic.chosen = crowd; traffic.share = crowd.share ?? null; traffic.busy = crowd.busy ?? busyness(town.here.longitude); traffic.all.length = 0; }
  if (crowd !== TRAFFIC.none) town.fleet.load().catch(console.warn);
  if (freely) ensurePatrol(town).catch(console.warn);
  if (cinema) cinema.blur = $('blur').checked; save('blur', $('blur').checked ? 'on' : 'off');
  setWeather(weather, picked('hour', HOURS)); police.clear(); held.gas = false;
  const side = traffic.left ? 1.7 : -1.7, spec = tuned(cars.spec, style, weather), theirs = tuned(cars.spec, STYLES.normal, weather), p = S.routeAt(route, 2, side); // starts on the side people drive on
  race = {
    me: S.newCar(p.x, p.z, p.yaw, spec), s: 2, off: false, time: freely ? 0 : -3.5, finish: null,
    free: freely, rivals: freely ? [] : [0.51, 0.57, 0.63].map((skill, i) => S.newRival(9 + spec.long / 2 + (2 - i) * (spec.long / 2 + 4.7), i % 2 ? side : -side, skill, theirs)),
    limiter: freely && style.limiter, caught: false, marks: [], gap: null, chase: 0, note: '', bump: 0, lights: lamps.auto,
    stats: { topSpeed: 0, speedSum: 0, speedCount: 0, hits: 0, maxHeat: 0 },
  };
  race.key = [town.course, spec.id, ...['weather', 'style', 'crowd'].map(id => $(id).value)].join('|'); race.best = freely ? undefined : readRuns(saved('best')).find(r => r[0] === race.key);
  race.street = S.roadAt(town.roadGrid, p.x, p.z);
  for (const a of race.rivals) S.stepRival(a, route, race.rivals, 0); // puts it in its place, and works out the racing line before the race is on
  const clear = freely ? 60 : 150; traffic.clear(p.x, p.z, clear); traffic.fill(racer(race.me), clear); // nobody drives into the starting grid during the countdown
  if (town.peds) { town.peds.clear(); town.peds.fill(racer(race.me)); }
  camPos.set(p.x - sin(p.yaw) * 7, 2.4, p.z - cos(p.yaw) * 7);
  camYaw = eyeYaw = p.yaw; town.effects.clear(); town.loose.reset(); ghostMesh.visible = false;
  $('result').hidden = true; $('change').hidden = false; $('choose').append($('setup'));
  $('hud').hidden = false; $('hud').inert = false; cars.forEach((c, i) => { c.root.visible = !i || !freely; });
  applyPrefs();
}
// The player as the traffic sees them: speed over the ground, as one number.
const racer = c => c.v === undefined ? { x: c.x, z: c.z, yaw: c.yaw, v: c.vx, spec: c.spec } : c;
function renew(p) { race.me = S.newCar(p.x, p.z, p.yaw, race.me.spec); camYaw = eyeYaw = p.yaw; town.traffic.clear(p.x, p.z, 12); }
function putBack() {
  if (!race || race.time < 0 || race.finish || race.caught || action) return;
  if (onFoot) {
    const p = nearestStreet(onFoot);
    onFoot.x = p.x; onFoot.z = p.z; onFoot.yaw = p.yaw; onFoot.speed = onFoot.vx = 0;
    camYaw = eyeYaw = p.yaw;
    return;
  }
  const p = race.free ? nearestStreet() : S.routeAt(town.route, race.s);
  renew(p);
  race.off = false;
}

function nearestStreet(at = race.me) {
  let best = Infinity, spot = null;
  for (const reach of [60, 1000]) { // sections are loaded up to about 800 m away
    for (const s of town.roadGrid.near(at.x, at.z, reach)) {
      const d = S.distToSegment(at.x, at.z, s), yaw = Math.atan2(s.bx - s.ax, s.bz - s.az);
      if (d < best) { best = d; spot = { x: (s.ax + s.bx) / 2, z: (s.az + s.bz) / 2, yaw: cos(yaw - at.yaw) < 0 ? yaw + PI : yaw }; } // facing the way you were going
    }
    if (spot) return spot;
  }
  return S.routeAt(town.route, race.s); // out at sea, say
}

/* ---------- on foot & snatching vehicles ---------- */
const easeOut = t => 1 - (1 - t) * (1 - t);
const lerpAng = (a, b, t) => a + S.wrap(b - a) * t;
function spawnDust(x, z, n = 4, spread = 1.8) {
  const y = town.height(x, z) + 0.08;
  for (let i = 0; i < n; i++) town.effects.puff(x + (Math.random() - 0.5) * 0.45, y, z + (Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, true, 0.72);
}
function ensureAvatar() {
  if (!avatar) { avatar = makePlayerAvatar(); scene.add(avatar.group); }
  if (!ejectedNpc) { ejectedNpc = makeEjectedDriver(); scene.add(ejectedNpc.group); }
  return avatar;
}
let footGen = 0;
function updateFootPads(foot) {
  const [lBtn, rBtn] = wheel.children, [bBtn, gBtn] = pedals.children, extra = $('pad-extra');
  if (lBtn) { lBtn.textContent = foot ? 'Turn L' : 'Left'; lBtn.setAttribute('aria-label', foot ? 'Turn left' : 'Steer left'); }
  if (rBtn) { rBtn.textContent = foot ? 'Turn R' : 'Right'; rBtn.setAttribute('aria-label', foot ? 'Turn right' : 'Steer right'); }
  if (bBtn) { bBtn.textContent = foot ? 'Back' : 'Brake'; bBtn.setAttribute('aria-label', foot ? 'Walk backward' : 'Brake'); }
  if (gBtn) { gBtn.textContent = foot ? 'Fwd' : 'Gas'; gBtn.setAttribute('aria-label', foot ? 'Walk forward' : 'Gas'); }
  const hb = extra?.querySelector('[data-hold="hand"]');
  if (hb) { hb.textContent = foot ? 'RUN' : 'HB'; hb.setAttribute('aria-label', foot ? 'Sprint' : 'Handbrake'); }
  const horn = extra?.querySelector('[data-hold="horn"]');
  if (horn) horn.hidden = !!foot;
  if (foot) { $('shift-dn').hidden = $('shift-up').hidden = true; }
}
function clearFootState() {
  footGen++;
  onFoot = null; nearVeh = null; action = null; ejected = null; vehicleKick = 0; swapping = false; actNote = ''; actNoteUntil = 0;
  avatar?.update(null, 0);
  ejectedNpc?.update(null, 0);
  if (cars?.[0]?.occupants) cars[0].occupants.visible = true;
  if (cars?.[0]?.rider) cars[0].rider.visible = true;
  for (const lv of leftVehicles) { scene.remove(lv.view.root); disposeView(lv.view); }
  leftVehicles.length = 0;
  updateFootPads(false);
  $('act-btn').hidden = true;
}
function wallFree(x, z, r = 0.36) {
  for (const s of town.walls.near(x, z, r + 0.5)) if (S.distToSegment(x, z, s) < r) return false;
  return true;
}
function gapToVehicle(px, pz, vx, vz, vyaw, spec) {
  const fx = sin(vyaw), fz = cos(vyaw); let best = Infinity;
  for (const o of spec.hull) {
    const d = hypot(px - (vx + fx * o), pz - (vz + fz * o)) - spec.r;
    if (d < best) best = d;
  }
  return best;
}
function doorAnchor(vx, vz, vyaw, spec, side = town.traffic.left ? -1 : 1) {
  const fx = sin(vyaw), fz = cos(vyaw), rx = cos(vyaw), rz = -sin(vyaw);
  return {
    side, fx, fz, rx, rz,
    seatX: vx + rx * side * spec.wide * 0.22,
    seatZ: vz + rz * side * spec.wide * 0.22,
    doorX: vx + rx * side * (spec.wide / 2 + 0.64),
    doorZ: vz + rz * side * (spec.wide / 2 + 0.64),
  };
}
function findNearbyVehicle() {
  if (!onFoot || !race || !town || action) return null;
  const reach = 2.6, { x, z } = onFoot;
  let best = null, bestScore = Infinity;
  const consider = (cand, vx, vz, vyaw, spec, bias = 0) => {
    const gap = gapToVehicle(x, z, vx, vz, vyaw, spec);
    if (gap <= reach && gap + bias < bestScore) { bestScore = gap + bias; best = { ...cand, gap, spec, x: vx, z: vz, yaw: vyaw }; }
  };
  consider({ kind: 'own', label: `Enter ${cars.spec.name}` }, race.me.x, race.me.z, race.me.yaw, cars.spec, -0.35);
  for (const lv of leftVehicles) consider({ kind: 'left', lv, label: `Enter ${lv.spec.name}` }, lv.x, lv.z, lv.yaw, lv.spec, -0.25);
  for (const c of town.police.cars) consider({ kind: 'police', car: c, label: 'Snatch Police SUV' }, c.x, c.z, c.yaw, c.spec, -0.05);
  for (const t of town.traffic.all) consider({ kind: 'traffic', car: t, label: `Snatch ${t.spec.name}` }, t.x, t.z, t.yaw, t.spec, 0);
  for (const list of town.parked.values()) {
    for (const entry of list) {
      const spec = vehicle(entry.type);
      consider({ kind: 'parked', entry, list, label: `Snatch ${spec.name}` }, entry.x, entry.z, entry.yaw, spec, 0);
    }
  }
  return best;
}
function exitVehicle() {
  if (!race || !race.free || race.caught || onFoot || action) return;
  footGen++;
  const { me } = race, spec = cars.spec;
  const exitSpeed = S.clamp(me.vx, -6, 20), moving = abs(exitSpeed) > 3;
  me.vy = 0; me.r = 0; me.ax = 0; me.ay = 0; me.slip = 0;
  if (!moving) me.vx = 0;
  race.gas = 0; race.braking = false; held.gas = held.brake = held.hand = false;
  const d = doorAnchor(me.x, me.z, me.yaw, spec), carry = moving ? S.clamp(exitSpeed * 0.42, -1.2, 4.2) : 0;
  const spots = [
    [me.x + d.rx * d.side * (spec.wide / 2 + 1.48) + d.fx * carry, me.z + d.rz * d.side * (spec.wide / 2 + 1.48) + d.fz * carry, d.side],
    [me.x + d.rx * d.side * (spec.wide / 2 + 0.90) + d.fx * (carry * 0.5), me.z + d.rz * d.side * (spec.wide / 2 + 0.90) + d.fz * (carry * 0.5), d.side],
    [me.x - d.rx * d.side * (spec.wide / 2 + 1.45) + d.fx * carry, me.z - d.rz * d.side * (spec.wide / 2 + 1.45) + d.fz * carry, -d.side],
    [me.x - d.fx * (spec.long / 2 + 1.15), me.z - d.fz * (spec.long / 2 + 1.15), d.side],
    [me.x + d.fx * (spec.long / 2 + 1.15), me.z + d.fz * (spec.long / 2 + 1.15), d.side],
  ];
  let chosenSpot = spots.find(([px, pz]) => wallFree(px, pz, 0.36));
  if (!chosenSpot) {
    const rad = max(spec.wide, spec.long) / 2 + 1.0;
    for (let i = 0; i < 8; i++) {
      const a = me.yaw + i * PI / 4, px = me.x + sin(a) * rad, pz = me.z + cos(a) * rad;
      if (wallFree(px, pz, 0.36)) { chosenSpot = [px, pz, d.side]; break; }
    }
  }
  const [x1, z1, side] = chosenSpot ?? [me.x, me.z, d.side];
  const x0 = me.x + d.rx * side * (spec.wide * 0.25), z0 = me.z + d.rz * side * (spec.wide * 0.25);
  const y0 = max(0.24, spec.tall * 0.28), doorYaw = Math.atan2(x1 - x0, z1 - z0);
  onFoot = { x: x0, z: z0, yaw: doorYaw, vx: 0, vy: 0, speed: 0, phase: 0, sprinting: false, yOffset: y0, pose: 'jump', poseAmt: 0, scale: 1, tiltX: 0, tiltZ: 0 };
  action = {
    type: 'exit', t: 0, dur: moving ? 0.68 : 0.56,
    x0, z0, y0, x1, z1, side, doorYaw, landYaw: me.yaw,
    peak: moving ? 0.48 : 0.36, moving, landed: false,
  };
  nearVeh = null;
  cars[0].root.visible = true;
  if (cars[0].occupants) cars[0].occupants.visible = false;
  if (cars[0].rider) cars[0].rider.visible = false;
  town.police.resetBust?.();
  updateFootPads(true);
  vehicleKick = still0.matches ? 0 : side * 0.055;
  audio?.door?.(true);
  ensureAvatar().update(onFoot, town.height(x0, z0));
  camYaw = eyeYaw = me.yaw;
}
function finishEnterOrSnatch(act) {
  const { target, newView, newSpec, isPolice, carX, carZ, carYaw, side } = act;
  if (target.kind === 'own') {
    onFoot = null; nearVeh = null; action = null; avatar?.update(null, 0);
    camYaw = eyeYaw = race.me.yaw; cars[0].root.visible = true;
    if (cars[0].occupants) cars[0].occupants.visible = true;
    if (cars[0].rider) cars[0].rider.visible = true;
    town.police.resetBust?.();
    updateFootPads(false);
    vehicleKick = still0.matches ? 0 : side * 0.048;
    audio?.door?.(false); audio?.resetVehicle?.(race.me.spec, !!race.street);
    if (!still0.matches) jolt = max(jolt, 0.14);
    return;
  }
  if (target.kind === 'left') {
    const i = leftVehicles.indexOf(target.lv); if (i >= 0) leftVehicles.splice(i, 1);
  } else if (target.kind === 'police') {
    const i = town.police.cars.indexOf(target.car); if (i >= 0) town.police.cars.splice(i, 1);
  } else if (target.kind === 'traffic') {
    const i = town.traffic.all.indexOf(target.car); if (i >= 0) town.traffic.all.splice(i, 1);
  } else if (target.kind === 'parked') {
    const i = target.list.indexOf(target.entry); if (i >= 0) target.list.splice(i, 1);
    if (target.entry.wall) { town.walls.remove(target.entry.wall); town.loose?.dropWall?.(target.entry.wall); }
  }
  placeCar(cars[0], race.me, 0, 0, 0);
  if (cars[0].occupants) cars[0].occupants.visible = false;
  if (cars[0].rider) cars[0].rider.visible = false;
  leftVehicles.push({ view: cars[0], x: race.me.x, z: race.me.z, yaw: race.me.yaw, spec: cars.spec, isPolice: !!cars.isPolice });
  while (leftVehicles.length > 4) { const old = leftVehicles.shift(); scene.remove(old.view.root); disposeView(old.view); }
  cars[0] = newView; cars.spec = newSpec; cars.isPolice = isPolice; cars.snatched = true;
  newView.root.visible = true;
  if (newView.occupants) newView.occupants.visible = true;
  if (newView.rider) newView.rider.visible = true;
  scene.add(newView.root);
  race.me = S.newCar(carX, carZ, carYaw, tuned(newSpec, picked('style', STYLES), picked('weather', WEATHER)));
  manualGear = 0; onFoot = null; nearVeh = null; action = null; avatar?.update(null, 0);
  camYaw = eyeYaw = carYaw;
  town.police.resetBust?.();
  updateFootPads(false);
  placeCar(cars[0], race.me, 0, 0, 0);
  vehicleKick = still0.matches ? 0 : side * (act.type === 'snatch' ? 0.088 : 0.048);
  audio?.door?.(false); audio?.resetVehicle?.(race.me.spec, !!race.street);
  if (act.type === 'snatch') spawnDust(act.doorX, act.doorZ, 4, 1.4);
  if (!still0.matches) jolt = max(jolt, act.type === 'snatch' ? 0.34 : 0.14);
  if (target.kind !== 'left') town.police.report('hijack', isPolice ? 'You stole a police SUV' : `You snatched a ${newSpec.name.toLowerCase()}`);
}
async function enterOrSnatch(target) {
  if (swapping || action || !race || !onFoot || !town || town.mode !== 'free' || race.caught) return;
  const spd = target.kind === 'traffic' ? abs(target.car.v) : target.kind === 'police' ? hypot(target.car.vx, target.car.vy) : 0;
  if (spd > 8) { actNote = 'Too fast to snatch'; actNoteUntil = performance.now() + 2000; return; }
  const isOwn = target.kind === 'own' || target.kind === 'left';
  const hasDriver = target.kind === 'traffic' || target.kind === 'police';
  const gen = footGen;
  let newView = null, newSpec = target.spec, isPolice = false, seed = 0.42, fresh = false;
  if (target.kind === 'own') {
    newView = cars[0]; newSpec = cars.spec; isPolice = !!cars.isPolice;
  } else {
    swapping = true;
    try {
      if (target.kind === 'left') {
        newView = target.lv.view; newSpec = target.lv.spec; isPolice = !!target.lv.isPolice;
      } else if (target.kind === 'police') {
        newSpec = vehicle('suv'); isPolice = true; seed = 0.1;
        await loadVehicle(newSpec);
        newView = await makePolice(newSpec, town.traffic.left); fresh = true;
      } else if (target.kind === 'traffic') {
        newSpec = target.car.spec; seed = target.car.look;
        await loadVehicle(newSpec);
        newView = await makeView(newSpec, trafficColor(newSpec, target.car.look), { left: town.traffic.left, racer: false, seed }); fresh = true;
      } else {
        newSpec = vehicle(target.entry.type); seed = Math.abs((target.entry.x * 0.13 + target.entry.z * 0.07) % 1);
        await loadVehicle(newSpec);
        newView = await makeView(newSpec, target.entry.color.getHex(), { left: town.traffic.left, racer: false, seed }); fresh = true;
      }
    } finally {
      swapping = false;
    }
  }
  const alive = target.kind === 'own' ? true
    : target.kind === 'left' ? leftVehicles.includes(target.lv)
    : target.kind === 'police' ? town.police.cars.includes(target.car)
    : target.kind === 'traffic' ? town.traffic.all.includes(target.car)
    : target.list.includes(target.entry);
  const pose = target.kind === 'own' ? race.me : target.kind === 'left' ? target.lv : target.kind === 'parked' ? target.entry : target.car;
  if (gen !== footGen || paused || !race || !onFoot || action || town.mode !== 'free' || race.caught || !alive || gapToVehicle(onFoot.x, onFoot.z, pose.x, pose.z, pose.yaw, newSpec) > 3.6) {
    if (fresh && newView) disposeView(newView);
    return;
  }
  const carX = pose.x, carZ = pose.z, carYaw = pose.yaw;
  if (target.kind === 'traffic') { target.car.v = 0; }
  else if (target.kind === 'police') { target.car.vx = 0; target.car.vy = 0; target.car.r = 0; }
  const d = doorAnchor(carX, carZ, carYaw, newSpec);
  const doorYaw = Math.atan2(carX - d.doorX, carZ - d.doorZ);
  held.gas = held.brake = held.hand = held.sprint = false;
  action = {
    type: isOwn ? 'enter' : 'snatch', target, newView, newSpec, isPolice, hasDriver, seed,
    t: 0, dur: isOwn ? 0.46 : hasDriver ? 0.92 : 0.56,
    pGrab: hasDriver ? 0.28 : 0.38, pVault: hasDriver ? 0.62 : 0.38,
    startX: onFoot.x, startZ: onFoot.z, startYaw: onFoot.yaw,
    carX, carZ, carYaw, side: d.side, rx: d.rx, rz: d.rz, fx: d.fx, fz: d.fz,
    doorX: d.doorX, doorZ: d.doorZ, seatX: d.seatX, seatZ: d.seatZ, doorYaw, yanked: false,
  };
  nearVeh = null;
}
function stepAction(dt) {
  if (!action || !onFoot) return;
  race.time += dt;
  const act = action; act.t += dt;
  const u = S.clamp(act.t / act.dur, 0, 1);
  if (act.type === 'exit') {
    const { me } = race;
    if (act.moving) {
      me.vx *= Math.exp(-3.6 * dt);
      me.x += sin(me.yaw) * me.vx * dt; me.z += cos(me.yaw) * me.vx * dt;
      S.collideWalls(me, town.walls);
      for (const t of town.traffic.all) if (abs(t.x - me.x) + abs(t.z - me.z) < 18) S.collideTraffic(me, t);
    }
    if (u < 0.70) {
      const a = u / 0.70, k = easeOut(a);
      const nx = S.lerp(act.x0, act.x1, k), nz = S.lerp(act.z0, act.z1, k);
      if (wallFree(nx, nz, 0.34)) { onFoot.x = nx; onFoot.z = nz; }
      onFoot.yOffset = S.lerp(act.y0, 0, a) + 4 * a * (1 - a) * act.peak;
      onFoot.yaw = lerpAng(act.doorYaw, act.landYaw, S.clamp(a * 1.15, 0, 1));
      onFoot.pose = 'jump'; onFoot.poseAmt = a; onFoot.scale = 1;
      onFoot.tiltX = sin(a * PI) * (act.moving ? 0.52 : 0.20);
      onFoot.tiltZ = -act.side * sin(a * PI) * 0.26;
      onFoot.speed = act.moving ? 4 : 2; onFoot.sprinting = false;
    } else {
      if (!act.landed) {
        act.landed = true;
        spawnDust(onFoot.x, onFoot.z, 5, 2.0);
        audio?.slam(0.50);
        if (!still0.matches) jolt = max(jolt, act.moving ? 0.28 : 0.16);
      }
      const b = (u - 0.70) / 0.30;
      onFoot.yOffset = 0; onFoot.yaw = act.landYaw; onFoot.tiltX = 0; onFoot.tiltZ = 0;
      onFoot.pose = 'land'; onFoot.poseAmt = sin(b * PI); onFoot.speed = 0;
    }
    onFoot.vx = onFoot.speed; onFoot.vy = 0;
    if (u >= 1) {
      Object.assign(onFoot, { yOffset: 0, pose: 'walk', poseAmt: 0, scale: 1, tiltX: 0, tiltZ: 0, speed: 0, vx: 0 });
      action = null;
      nearVeh = findNearbyVehicle();
    }
  } else {
    // Keep moving traffic/police vehicle halted under the avatar's hand during snatch.
    if (act.target.kind === 'traffic') {
      act.target.car.x = act.carX; act.target.car.z = act.carZ; act.target.car.yaw = act.carYaw; act.target.car.v = 0;
    } else if (act.target.kind === 'police') {
      Object.assign(act.target.car, { x: act.carX, z: act.carZ, yaw: act.carYaw, vx: 0, vy: 0, r: 0 });
    }
    if (u < act.pGrab) {
      const a = u / act.pGrab, k = easeOut(a);
      onFoot.x = S.lerp(act.startX, act.doorX, k);
      onFoot.z = S.lerp(act.startZ, act.doorZ, k);
      const moveYaw = hypot(act.doorX - act.startX, act.doorZ - act.startZ) > 0.15 ? Math.atan2(act.doorX - act.startX, act.doorZ - act.startZ) : act.doorYaw;
      onFoot.yaw = lerpAng(act.startYaw, moveYaw, S.clamp(a * 1.4, 0, 1));
      onFoot.pose = 'walk'; onFoot.sprinting = true; onFoot.speed = 5.2; onFoot.phase += dt * 11;
      onFoot.yOffset = 0; onFoot.scale = 1; onFoot.tiltX = onFoot.tiltZ = 0;
    } else if (act.hasDriver && u < act.pVault) {
      if (!act.yanked) {
        act.yanked = true;
        audio?.door?.(true);
        if (!still0.matches) jolt = max(jolt, 0.28);
        spawnDust(act.doorX, act.doorZ, 3, 1.3);
        const look = driverLook(act.seed, act.isPolice);
        ensureAvatar();
        ejectedNpc.setLook(look);
        ejected = {
          x: act.doorX + act.rx * act.side * 0.28, z: act.doorZ + act.rz * act.side * 0.28,
          vx: act.rx * act.side * 3.4 - act.fx * 0.6, vz: act.rz * act.side * 3.4 - act.fz * 0.6,
          yaw: Math.atan2(act.rx * act.side, act.rz * act.side), t: 0, dur: 2.3, phase: 0, landed: false,
          yOffset: 0.08, pose: 'stumble', poseAmt: 0, scale: 1, tiltX: 0, tiltZ: 0, speed: 3.4, sprinting: false,
        };
      }
      const a = (u - act.pGrab) / (act.pVault - act.pGrab);
      onFoot.x = act.doorX; onFoot.z = act.doorZ;
      onFoot.yaw = act.doorYaw;
      onFoot.pose = 'grab'; onFoot.poseAmt = a; onFoot.side = act.side;
      onFoot.yOffset = 0; onFoot.scale = 1; onFoot.speed = 0; onFoot.tiltX = onFoot.tiltZ = 0;
    } else {
      const a = (u - act.pVault) / max(0.01, 1 - act.pVault);
      onFoot.x = S.lerp(act.doorX, act.seatX, easeOut(a));
      onFoot.z = S.lerp(act.doorZ, act.seatZ, easeOut(a));
      onFoot.yOffset = sin(a * PI) * (act.type === 'snatch' ? 0.40 : 0.32);
      onFoot.yaw = lerpAng(act.doorYaw, act.carYaw, a);
      onFoot.pose = 'jump'; onFoot.poseAmt = a;
      onFoot.scale = 1 - Math.pow(a, 2.2) * 0.48;
      onFoot.tiltX = sin(a * PI) * 0.28; onFoot.tiltZ = 0; onFoot.speed = 0;
    }
    onFoot.vx = onFoot.speed; onFoot.vy = 0;
    if (u >= 1) { finishEnterOrSnatch(act); return; }
  }
  if (town.mode === 'free' && onFoot) {
    const footActor = { x: onFoot.x, z: onFoot.z, yaw: onFoot.yaw, vx: onFoot.speed, vy: 0, r: 0, hit: 0, spec: FOOT_SPEC, isFoot: true };
    town.police.step(dt, footActor, race.street, 0, town.traffic.all, null);
    if (town.police.level && !race.caught) race.chase += dt;
  }
}
function stepEjected(dt) {
  if (!ejected || !ejectedNpc) return;
  ejected.t += dt;
  if (ejected.t >= ejected.dur) { ejected = null; ejectedNpc.update(null, 0); return; }
  if (ejected.t < 0.62) {
    const a = S.clamp(ejected.t / 0.44, 0, 1);
    const nx = ejected.x + ejected.vx * dt, nz = ejected.z + ejected.vz * dt;
    if (wallFree(nx, nz, 0.34)) { ejected.x = nx; ejected.z = nz; }
    ejected.vx *= Math.exp(-3.2 * dt); ejected.vz *= Math.exp(-3.2 * dt);
    ejected.yOffset = S.lerp(0.08, 0, a) + sin(a * PI) * 0.24;
    if (ejected.t >= 0.44 && !ejected.landed) { ejected.landed = true; spawnDust(ejected.x, ejected.z, 3, 1.4); }
    ejected.pose = 'stumble'; ejected.poseAmt = ejected.t / 0.62; ejected.phase += dt * 7;
    ejected.tiltX = -sin(a * PI) * 0.36;
  } else {
    const fleeSpeed = 3.8, nx = ejected.x + sin(ejected.yaw) * fleeSpeed * dt, nz = ejected.z + cos(ejected.yaw) * fleeSpeed * dt;
    if (wallFree(nx, nz, 0.34)) { ejected.x = nx; ejected.z = nz; }
    else ejected.yaw += 2.2 * dt;
    ejected.yOffset = 0; ejected.tiltX = 0;
    ejected.pose = 'walk'; ejected.sprinting = true; ejected.speed = fleeSpeed; ejected.phase += dt * 9.5;
    if (ejected.t > ejected.dur - 0.30) ejected.scale = max(0.35, 1 - (ejected.t - (ejected.dur - 0.30)) / 0.30 * 0.65);
  }
  ejectedNpc.update(ejected, town.height(ejected.x, ejected.z), dt);
}
function interactVehicle() {
  if (!race || paused || !$('result').hidden || $('hud').hidden || race.caught || swapping || action) return;
  if (!race.free) { actNote = 'Step out & snatch works in Free roam'; actNoteUntil = performance.now() + 2500; return; }
  if (!onFoot) { exitVehicle(); return; }
  const target = findNearbyVehicle();
  if (!target) { actNote = 'No vehicle nearby'; actNoteUntil = performance.now() + 1800; return; }
  enterOrSnatch(target).catch(e => { console.warn(e); actNote = 'Could not load that vehicle'; actNoteUntil = performance.now() + 2500; });
}
function pushOutOfVehicles(foot) {
  const check = (vx, vz, vyaw, spec) => {
    const fx = sin(vyaw), fz = cos(vyaw), minD = spec.r + 0.36;
    for (const o of spec.hull) {
      const cx = vx + fx * o, cz = vz + fz * o, dx = foot.x - cx, dz = foot.z - cz, d = hypot(dx, dz);
      if (d < minD && d > 1e-4) {
        const nx = cx + dx / d * minD, nz = cz + dz / d * minD;
        if (wallFree(nx, nz, 0.32)) { foot.x = nx; foot.z = nz; }
      }
    }
  };
  check(race.me.x, race.me.z, race.me.yaw, cars.spec);
  for (const lv of leftVehicles) check(lv.x, lv.z, lv.yaw, lv.spec);
  for (const c of town.police.cars) if (abs(c.x - foot.x) + abs(c.z - foot.z) < 12) check(c.x, c.z, c.yaw, c.spec);
  for (const t of town.traffic.all) if (abs(t.x - foot.x) + abs(t.z - foot.z) < 14) check(t.x, t.z, t.yaw, t.spec);
}
function stepOnFoot(dt) {
  race.time += dt;
  const done = race.caught;
  const fwd = done ? 0 : (held.gas ? 1 : stick.gas) - (held.brake ? 1 : stick.brake);
  const turn = done ? 0 : (held.left ? 1 : 0) - (held.right ? 1 : 0) || held.turn || stick.turn;
  const sprint = !done && !!(held.sprint || held.hand);
  onFoot.yaw += turn * 2.6 * dt;
  const want = fwd > 0 ? fwd * (sprint ? 6.8 : 3.2) : fwd * 2.0;
  onFoot.speed = S.lerp(onFoot.speed, want, min(1, dt * 12));
  const dx = sin(onFoot.yaw) * onFoot.speed * dt, dz = cos(onFoot.yaw) * onFoot.speed * dt;
  if (wallFree(onFoot.x + dx, onFoot.z + dz, 0.36)) { onFoot.x += dx; onFoot.z += dz; }
  else if (wallFree(onFoot.x + dx, onFoot.z, 0.36)) { onFoot.x += dx; onFoot.speed *= 0.65; }
  else if (wallFree(onFoot.x, onFoot.z + dz, 0.36)) { onFoot.z += dz; onFoot.speed *= 0.65; }
  else onFoot.speed = 0;
  pushOutOfVehicles(onFoot);
  onFoot.vx = onFoot.speed; onFoot.vy = 0;
  onFoot.sprinting = sprint && abs(onFoot.speed) > 3.6;
  const prevStep = floor(onFoot.phase / PI);
  onFoot.phase += abs(onFoot.speed) > 0.12 ? onFoot.speed * dt * (onFoot.sprinting ? 2.1 : 3.2) : dt * 1.4;
  if (abs(onFoot.speed) > 0.45 && floor(onFoot.phase / PI) !== prevStep) audio?.footstep?.(!!race.street, onFoot.sprinting, air.wet.value);
  race.street = S.roadAt(town.roadGrid, onFoot.x, onFoot.z);
  const footActor = { x: onFoot.x, z: onFoot.z, yaw: onFoot.yaw, vx: onFoot.speed, vy: 0, r: 0, hit: 0, spec: FOOT_SPEC, isFoot: true };
  const { police } = town;
  if (town.mode === 'free') {
    police.step(dt, footActor, race.street, 0, town.traffic.all, null);
    if (Number.isFinite(footActor.x + footActor.z) && wallFree(footActor.x, footActor.z, 0.32)) { onFoot.x = footActor.x; onFoot.z = footActor.z; }
  }
  if (police.level && !race.caught) race.chase += dt;
  if (race.chase && !police.level) { const most = +saved('escape') || 0, now = S.clock(race.chase); police.news = `You got away after ${now}${race.chase > most ? ', your longest escape' : `. Your longest escape: ${S.clock(most)}`}`; if (race.chase > most) save('escape', race.chase.toFixed(1)); race.chase = 0; }
  if (police.caught && !race.caught) { race.caught = true; race.note = `The chase lasted ${S.clock(race.chase)}.${+saved('escape') ? ` Your longest escape: ${S.clock(+saved('escape'))}.` : ''}`; showResult(); }
  nearVeh = findNearbyVehicle();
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
  if (me.spec.gears > 1 && manualGear > 0 && manualGear < me.spec.gears && me.vx > 0 && drivetrain(abs(me.vx), me.spec).rpm >= me.spec.rpm[1] * 0.995) input.gas = 0;
  race.gas = input.gas; race.braking = input.brake > 0 || input.handbrake;
  if (!input.steer && !race.free) input.steer = S.followStreet(me, route, race.s);
  S.stepCar(me, input, !!race.street, DT, race.slope, race.side);
  S.collideWalls(me, walls, input.gas && !input.brake ? input.steer * 1.5 * DT : 0);
  const { hit } = me, quick = hypot(me.vx, me.vy) > 3; me.hit = 0; let other = null;
  for (const t of traffic.all) if (abs(t.x - me.x) + abs(t.z - me.z) < 18) { const was = me.hit; S.collideTraffic(me, t); if (me.hit > was) other = t; }
  const bump = quick && me.ownHit ? me.hit : 0; me.hit = max(hit, me.hit); // an accident is only the player's fault when they drove into the other
  if (!done) {
    const vAbs = abs(me.vx);
    if (vAbs > race.stats.topSpeed) race.stats.topSpeed = vAbs;
    race.stats.speedSum += vAbs; race.stats.speedCount++;
    if ((me.heat ?? 0) > race.stats.maxHeat) race.stats.maxHeat = me.heat ?? 0;
    updateCombos(DT, me, traffic.all);
  }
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
  cancelRestart();
  for (const k in held) held[k] = false;
  clearPressed();
  $('note').textContent = race.note;
  const st = race.stats, k = spdFactor(), u = spdUnit(), avg = st.speedCount ? st.speedSum / st.speedCount : 0;
  const statItem = (label, val) => { const d = document.createElement('div'), b = document.createElement('b'); b.textContent = val; d.append(b, label); return d; };
  $('stats').hidden = false;
  $('stats').replaceChildren(
    statItem('Top speed', `${Math.round(st.topSpeed * k)} ${u}`),
    statItem('Avg speed', `${Math.round(avg * k)} ${u}`),
    statItem('Hits', String(st.hits)),
    statItem('Peak heat', `${Math.round(st.maxHeat * 100)}%`),
  );
  $('again').textContent = race.caught ? 'Drive on' : 'Race again'; $('new').textContent = race.caught ? 'Menu' : 'New race';
  $('roam').hidden = race.caught;
  $('hud').inert = true;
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
function continueRoaming() {
  if (!race || race.caught) return;
  clearFootState();
  town.mode = 'free';
  race.free = true; race.finish = null; race.off = false; race.rivals = []; race.gap = null; race.best = undefined; race.chase = 0;
  race.limiter = picked('style', STYLES).limiter;
  cars.forEach((c, i) => { c.root.visible = !i; });
  ghostMesh.visible = false;
  town.world.traverse(o => { if (o.userData.course) o.visible = false; });
  town.traffic.bothWays = false;
  town.police.clear();
  ensurePatrol(town).catch(console.warn);
  if (picked('crowd', TRAFFIC) !== TRAFFIC.none) town.fleet.load().catch(console.warn);
  town.peds = createPedestrians(town.roadGrid, town.walls, { count: PHONE ? 56 : 110, racing: false, route: null, spots: town.spots });
  town.peds.fill(racer(race.me), { wet: air.wet.value, snow: air.snow.value });
  syncHash();
  $('result').hidden = true; $('change').hidden = false; $('choose').append($('setup')); $('hud').hidden = false; $('hud').inert = false;
  text('pos', ''); text('time', ''); text('gap', ''); text('count', ''); text('left', 'Free roam');
  $('roam').hidden = true;
}

/* ---------- camera and HUD ---------- */
const camPos = new THREE.Vector3(), look = new THREE.Vector3(); let camYaw = 0, eyeYaw = 0, camBack = 6, camRise = 1.95, aim = 0, jolt = 0, camFov = 56, camRoll = 0, camPitch = 0; const still0 = matchMedia('(prefers-reduced-motion: reduce)');
let camLookYaw = 0, camLookPitch = 0, camLookUntil = 0, lookPtr = null, lookX = 0, lookY = 0;
$('view').addEventListener('pointerdown', e => {
  if (!race || paused || lookPtr !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
  lookPtr = e.pointerId; lookX = e.clientX; lookY = e.clientY;
  $('view').setPointerCapture?.(e.pointerId);
});
$('view').addEventListener('pointermove', e => {
  if (e.pointerId !== lookPtr) return;
  camLookYaw = S.clamp(camLookYaw - (e.clientX - lookX) * 0.0055, -2.4, 2.4);
  camLookPitch = S.clamp(camLookPitch + (e.clientY - lookY) * 0.004, -0.35, 0.5);
  lookX = e.clientX; lookY = e.clientY;
  camLookUntil = performance.now() + 1400;
});
for (const ev of ['pointerup', 'pointercancel']) $('view').addEventListener(ev, e => { if (e.pointerId === lookPtr) { lookPtr = null; camLookUntil = performance.now() + 1400; } });
const relaxLook = (dt, moving) => {
  if (lookPtr !== null || !moving || performance.now() < camLookUntil) return;
  const k = Math.exp(-4.5 * dt);
  camLookYaw = abs(camLookYaw * k) < 1e-3 ? 0 : camLookYaw * k;
  camLookPitch = abs(camLookPitch * k) < 1e-3 ? 0 : camLookPitch * k;
};
let seat = 0, lead = 0; // seat: 0 behind the car, 1 further away, 2 cockpit, 3 hood/bumper
function nextView() { seat = (seat + 1) % 4; save('seat', String(seat)); text('eye-tag', `C${seat + 1}`); }
function moveFootCamera(dt) {
  cars[0].root.visible = true;
  const far = seat % 2 === 1, turn = (from, to, quick) => from + S.clamp(S.wrap(to - from) * (1 - Math.exp(-quick * dt)), -4.5 * dt, 4.5 * dt);
  const snatchCam = action?.type === 'snatch' && !still0.matches;
  const enterCam = action?.type === 'enter' && !still0.matches;
  const exitCam = action?.type === 'exit' && !still0.matches;
  const wantYaw = snatchCam ? action.carYaw - action.side * 1.25 : enterCam ? action.carYaw : exitCam ? action.landYaw : onFoot.yaw;
  relaxLook(dt, onFoot.speed > 0.2);
  camYaw = dt ? turn(camYaw, wantYaw, snatchCam ? 8 : enterCam ? 5 : 7) : wantYaw;
  const orbitYaw = camYaw + camLookYaw;
  eyeYaw = orbitYaw;
  let back = snatchCam ? 4.35 : exitCam ? 4.85 : far ? 6.0 : 3.9;
  const fx = snatchCam ? action.doorX : onFoot.x, fz = snatchCam ? action.doorZ : onFoot.z;
  for (let d = 1.2; d < back; d += 0.4) {
    let blocked = false;
    for (const s of town.walls.near(fx - sin(orbitYaw) * d, fz - cos(orbitYaw) * d, 0.45)) if (!s.low && (s.ax !== s.bx || s.az !== s.bz)) { blocked = true; break; }
    if (blocked) { back = max(1.1, d - 0.4); break; }
  }
  camBack = back < camBack ? back : dt ? S.lerp(camBack, back, 1 - Math.exp(-5 * dt)) : back;
  const here = town.height(fx, fz);
  camPos.set(fx - sin(orbitYaw) * camBack, 0, fz - cos(orbitYaw) * camBack);
  const behind = town.height(camPos.x, camPos.z);
  const rise = max((here + behind) / 2 + (snatchCam ? 1.62 : exitCam ? 2.15 : far ? 2.4 : 1.85) + camLookPitch * 1.8, behind + 1.15) - here;
  camRise = dt ? S.lerp(camRise, rise, 1 - Math.exp(-7 * dt)) : rise;
  camPos.y = max(here + camRise, behind + 0.75);
  camera.position.copy(camPos);
  sky.position.copy(camPos);
  if (snatchCam) camera.lookAt(look.set(action.doorX, here + 1.05, action.doorZ));
  else camera.lookAt(look.set(onFoot.x + sin(orbitYaw) * 2.4, here + 1.28 + (exitCam ? (onFoot.yOffset ?? 0) * 0.35 : 0) - camLookPitch * 1.2, onFoot.z + cos(orbitYaw) * 2.4));
  camPitch = camRoll = 0;
  jolt = still0.matches ? 0 : jolt * Math.exp(-5 * dt);
  if (jolt > 0.02) { const t = race.time * 60; camera.position.y += sin(t * 1.3) * 0.14 * jolt; camera.rotateX(sin(t) * 0.018 * jolt); camera.rotateZ(sin(t * 0.7) * 0.022 * jolt); }
  const targetFov = innerWidth < innerHeight ? 68 : 56;
  camFov = dt ? S.lerp(camFov, targetFov, 1 - Math.exp(-5 * dt)) : targetFov;
  if (abs(camera.fov - camFov) > 0.05) { camera.fov = camFov; camera.updateProjectionMatrix(); }
  const grid = 190 / 2048, right = sunRight.dot(look.set(fx + sin(orbitYaw) * 45, here, fz + cos(orbitYaw) * 45)), up = sunUp.dot(look), depth = sunDir.dot(look);
  sun.target.position.set(0, 0, 0).addScaledVector(sunRight, Math.round(right / grid) * grid).addScaledVector(sunUp, Math.round(up / grid) * grid).addScaledVector(sunDir, depth);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 250);
}
function moveCamera(dt) {
  if (onFoot) { moveFootCamera(dt); return; }
  const { me } = race, v = hypot(me.vx, me.vy);
  relaxLook(dt, v > 1.2);
  const heading = v > 3 && me.vx > 0 ? me.yaw + Math.atan2(me.vy, me.vx) * 0.6 : me.yaw;
  const turn = (from, to, quick) => from + S.clamp(S.wrap(to - from) * (1 - Math.exp(-quick * dt)), -2.5 * dt, 2.5 * dt); // a crash throws the car round, but not the view
  camYaw = turn(camYaw, heading, 6); eyeYaw = turn(eyeYaw, me.yaw, 20);
  const orbitYaw = camYaw + camLookYaw;
  lead = still0.matches ? 0 : S.lerp(lead, S.clamp(S.wrap(heading - camYaw) * 1.5, -0.2, 0.2), 1 - Math.exp(-4 * dt)); // looks into the bend, or a phone held upright shows little of it
  const { long, tall } = me.spec, far = seat === 1 ? 1 : 0, high = max(0, tall - 1.6) * 0.8 + far * 1.4;
  let back = long / 2 + 3.25 + high + far * 2.6 + v * 0.02;
  // Pull in when a building is between the camera and the car.
  for (let d = 2; d < back; d += 0.5) {
    let blocked = false;
    for (const s of town.walls.near(me.x - sin(orbitYaw) * d, me.z - cos(orbitYaw) * d, 0.5)) if (!s.low && (s.ax !== s.bx || s.az !== s.bz)) { blocked = true; break; }
    if (blocked) { back = d - 0.5; break; }
  }
  camBack = back < camBack ? back : S.lerp(camBack, back, 1 - Math.exp(-3 * dt)); // in at once, out gently
  camPos.set(me.x - sin(orbitYaw) * camBack, 0, me.z - cos(orbitYaw) * camBack);
  const here = town.height(me.x, me.z), behind = town.height(camPos.x, camPos.z), ahead = town.height(me.x + sin(orbitYaw) * 6, me.z + cos(orbitYaw) * 6);
  const rise = max((here + behind) / 2 + 1.95 + high + camLookPitch * 2.2, behind + 1.3) - here; // smoothed relative to the car, so it neither lags on a climb nor shakes
  camRise = dt ? S.lerp(camRise, rise, 1 - Math.exp(-6 * dt)) : rise; camPos.y = max(here + camRise, behind + 0.8);
  aim = dt ? S.lerp(aim, ahead - here, 1 - Math.exp(-6 * dt)) : ahead - here;
  const inside = seat === 2, hood = seat === 3, first = inside || hood; cars[0].root.visible = !first;
  const buzz = still0.matches ? 0 : (race.street ? 0.008 : 0.032) * min(1, v / 22);
  const vibY = buzz * (sin(race.time * 37) * 0.6 + sin(race.time * 61) * 0.4);
  const wantPitch = still0.matches ? 0 : S.clamp(-me.ax * (first ? 0.008 : 0.0025), -0.09, 0.07);
  camPitch = dt ? S.lerp(camPitch, wantPitch, 1 - Math.exp(-8 * dt)) : wantPitch;
  const wantRoll = still0.matches ? 0 : me.spec.lean ? cars[0].tilt.rotation.z * (first ? 0.55 : 0.3) : S.clamp(-me.ay * (first ? 0.0022 : 0.0012), -0.045, 0.045);
  camRoll = dt ? S.lerp(camRoll, wantRoll, 1 - Math.exp(-7 * dt)) : wantRoll;
  if (inside) camPos.set(me.x + sin(me.yaw) * (long / 2 - 1.1), here + tall * 0.75 + vibY, me.z + cos(me.yaw) * (long / 2 - 1.1));
  else if (hood) camPos.set(me.x + sin(me.yaw) * (long / 2 - 0.55), here + tall * 0.62 + vibY, me.z + cos(me.yaw) * (long / 2 - 0.55));
  else if (buzz > 0.015) camPos.y += vibY * 0.6;
  camera.position.copy(camPos);
  sky.position.copy(camPos); // or you could drive out of it, into black
  if (first) camera.lookAt(look.set(camPos.x + sin(eyeYaw + lead + camLookYaw * 0.6) * 6, camPos.y + aim - (hood ? 0.15 : 0.3) - (camPitch + camLookPitch * 0.4) * 6, camPos.z + cos(eyeYaw + lead + camLookYaw * 0.6) * 6));
  else camera.lookAt(look.set(me.x + sin(orbitYaw + lead * 2) * 6, here + aim * 0.8 + 0.9 + high * 0.6 - (camPitch + camLookPitch * 0.3) * 4, me.z + cos(orbitYaw + lead * 2) * 6));
  if (abs(camRoll) > 1e-4) camera.rotateZ(camRoll);
  jolt = still0.matches ? 0 : max(jolt * Math.exp(-5 * dt), min(1, (me.hit - 1.5) / 12)); // a hit shakes the camera, the harder the more
  if (jolt > 0.02) { const t = race.time * 60; camera.position.y += sin(t * 1.3) * 0.16 * jolt; camera.rotateX(sin(t) * 0.022 * jolt); camera.rotateZ(sin(t * 0.7) * 0.03 * jolt); }
  const targetFov = (innerWidth < innerHeight ? 75 : hood ? 62 : 56) + (still0.matches ? 8 : min(22, v * 0.35));
  camFov = dt ? S.lerp(camFov, targetFov, 1 - Math.exp(-5 * dt)) : targetFov;
  if (abs(camera.fov - camFov) > 0.05) { camera.fov = camFov; camera.updateProjectionMatrix(); }
  // Shadows cover the street ahead. Moving the lamp in whole shadow pixels keeps their edges from crawling.
  const grid = 190 / 2048, right = sunRight.dot(look.set(me.x + sin(orbitYaw) * 55, here, me.z + cos(orbitYaw) * 55)), up = sunUp.dot(look), depth = sunDir.dot(look);
  sun.target.position.set(0, 0, 0).addScaledVector(sunRight, Math.round(right / grid) * grid).addScaledVector(sunUp, Math.round(up / grid) * grid).addScaledVector(sunDir, depth);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 250);
}

function inWay(c) { // stands between the camera and the player, where it would hide everything
  const me = onFoot ?? race.me, long = onFoot ? FOOT_SPEC.long : me.spec.long, dx = me.x - camPos.x, dz = me.z - camPos.z, l = hypot(dx, dz), sx = sin(c.yaw), cx = cos(c.yaw); if (abs(c.x - me.x) + abs(c.z - me.z) > 24) return false;
  for (let d = -0.5; d < l - long / 2; d += 0.5) { const x = camPos.x + dx * d / l - c.x, z = camPos.z + dz * d / l - c.z; if (abs(x * sx + z * cx) < c.spec.long / 2 + 0.3 && abs(x * cx - z * sx) < c.spec.wide / 2 + 0.3) return true; }
  return false;
}
const mini = $('map'), mg = mini.getContext('2d'), mir = $('mirror'), mrg = mir.getContext('2d');
function drawMirror() {
  const show = !onFoot && seat === 2 && $('result').hidden && !paused;
  const { me } = race, fx = sin(me.yaw), fz = cos(me.yaw), rx = cos(me.yaw), rz = -sin(me.yaw);
  const behind = [];
  if (show) {
    const push = (list, kind) => { for (const c of list) { const dx = c.x - me.x, dz = c.z - me.z, along = dx * fx + dz * fz, aside = dx * rx + dz * rz; if (along < -1.5 && along > -90 && abs(aside) < 16) behind.push({ d: -along, aside, kind }); } };
    push(town.police.cars, 'cop'); push(race.rivals, 'rival'); push(town.traffic.all, 'car');
  }
  const active = show && (town.police.level > 0 || behind.length > 0);
  mir.hidden = !active;
  if (!active) return;
  const w = mir.width, h = mir.height; mrg.clearRect(0, 0, w, h);
  mrg.fillStyle = '#0f1620'; mrg.fillRect(0, 0, w, h * 0.48);
  mrg.fillStyle = '#262b33'; mrg.fillRect(0, h * 0.48, w, h * 0.52);
  mrg.strokeStyle = '#ffffff44'; mrg.lineWidth = 1.5; mrg.beginPath(); mrg.moveTo(w * 0.5, h * 0.48); mrg.lineTo(w * 0.2, h); mrg.moveTo(w * 0.5, h * 0.48); mrg.lineTo(w * 0.8, h); mrg.stroke();
  behind.sort((a, b) => b.d - a.d);
  const flash = still0.matches ? 0 : Math.floor(performance.now() / 500) % 2;
  for (const b of behind) {
    const p = S.clamp(1 - b.d / 90, 0.08, 1), cw = 8 + p * 28, ch = 5 + p * 16;
    const x = w * 0.5 - b.aside * (2.6 + p * 4.2), y = h * 0.48 + p * h * 0.36;
    mrg.fillStyle = b.kind === 'cop' ? '#1c2430' : b.kind === 'rival' ? '#f2b705' : '#9aa4b2';
    mrg.fillRect(x - cw / 2, y - ch, cw, ch);
    mrg.fillStyle = '#fff9'; mrg.fillRect(x - cw * 0.42, y - ch * 0.45, cw * 0.22, ch * 0.24); mrg.fillRect(x + cw * 0.2, y - ch * 0.45, cw * 0.22, ch * 0.24);
    if (b.kind === 'cop') {
      mrg.fillStyle = flash ? (prefs.cb ? '#e69f00' : '#ff2e2e') : (prefs.cb ? '#56b4e9' : '#2f6bff');
      mrg.fillRect(x - cw * 0.3, y - ch - 3, cw * 0.28, 3);
      mrg.fillStyle = flash ? (prefs.cb ? '#56b4e9' : '#2f6bff') : (prefs.cb ? '#e69f00' : '#ff2e2e');
      mrg.fillRect(x + cw * 0.02, y - ch - 3, cw * 0.28, 3);
    }
  }
}
function drawMap() {
  const n = mini.width, me = onFoot ?? race.me, v = abs(me.vx);
  const viewRange = onFoot ? 140 : S.lerp(185, 360, S.clamp(v / 60, 0, 1)), k = n / (viewRange * 2);
  mg.setTransform(1, 0, 0, 1, 0, 0); mg.clearRect(0, 0, n, n);
  mg.translate(n / 2, n * 0.6); mg.scale(k, k); mg.rotate(me.yaw + PI); mg.translate(-me.x, -me.z);
  mg.lineCap = mg.lineJoin = 'round';
  mg.lineWidth = 9; mg.strokeStyle = 'rgba(255,255,255,.38)'; for (const s of town.stream.built.values()) if (hypot(s.x - me.x, s.z - me.z) < viewRange + 260) mg.stroke(s.path);
  if (!race.free) { mg.lineWidth = 11; mg.strokeStyle = '#ffd400'; mg.stroke(town.routePath); }
  const dot = (x, z, r, c) => { mg.beginPath(); mg.arc(x, z, r, 0, 7); mg.fillStyle = c; mg.fill(); mg.lineWidth = 3; mg.strokeStyle = '#111'; mg.stroke(); };
  if (race.free) {
    const carMark = (x, z, yaw, fill, glow = false) => {
      mg.save(); mg.translate(x, z); mg.rotate(-yaw);
      mg.fillStyle = fill; mg.strokeStyle = glow ? (prefs.cb ? '#56b4e9' : '#7ee08a') : '#111'; mg.lineWidth = glow ? 4 : 2;
      mg.fillRect(-5, -8, 10, 16); mg.strokeRect(-5, -8, 10, 16); mg.restore();
    };
    for (const lv of leftVehicles) carMark(lv.x, lv.z, lv.yaw, '#c9d1d9', nearVeh?.lv === lv);
    if (onFoot) carMark(race.me.x, race.me.z, race.me.yaw, '#ffe250', nearVeh?.kind === 'own');
    if (nearVeh && nearVeh.kind !== 'own' && nearVeh.kind !== 'left') carMark(nearVeh.x, nearVeh.z, nearVeh.yaw, '#fff', true);
  }
  if (!race.free) {
    const fi = town.route.line / S.STEP | 0, [fx, fz] = town.route.pts[fi], fy = town.route.yaw[fi] ?? 0;
    mg.save(); mg.translate(fx, fz); mg.rotate(-fy);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
      mg.fillStyle = (r + c) % 2 ? '#111' : '#fff';
      mg.fillRect(-16 + c * 8, -8 + r * 8, 8, 8);
    }
    mg.strokeStyle = '#111'; mg.lineWidth = 2; mg.strokeRect(-16, -8, 32, 16); mg.restore();
  }
  if (race.best && race.time > 0 && race.finish === null) dot(...(({ x, z }) => [x, z])(S.routeAt(town.route, ghostAt(race.best[2], race.time))), 9, prefs.cb ? '#56b4e9' : '#7ee08a');
  for (const c of town.police.cars) {
    mg.save(); mg.translate(c.x, c.z); mg.rotate(-c.yaw);
    mg.beginPath(); mg.moveTo(0, 0); mg.lineTo(-42, 110); mg.lineTo(42, 110); mg.closePath();
    mg.fillStyle = c.sight ? (prefs.cb ? 'rgba(230,159,0,.28)' : 'rgba(255,59,48,.26)') : 'rgba(159,178,204,.16)';
    mg.fill(); mg.restore();
    dot(c.x, c.z, 12, town.police.seen ? (prefs.cb ? '#56b4e9' : '#2f6bff') : '#9fb2cc');
  }
  const rivalHex = prefs.cb ? ['#f0e442', '#56b4e9', '#ffffff'] : COLORS.slice(1).map(c => '#' + c.toString(16).padStart(6, '0'));
  race.rivals.forEach((a, i) => dot(a.x, a.z, 11, rivalHex[i] ?? '#fff'));
  // Directional player chevron in screen-space so heading is unmistakable at any zoom.
  mg.setTransform(1, 0, 0, 1, n / 2, n * 0.6);
  mg.beginPath(); mg.moveTo(0, -17); mg.lineTo(13, 14); mg.lineTo(0, 6); mg.lineTo(-13, 14); mg.closePath();
  mg.fillStyle = prefs.cb ? '#e69f00' : '#e0202b'; mg.fill(); mg.lineWidth = 3; mg.strokeStyle = '#fff'; mg.stroke();
  // Finish direction rim chevron when outside viewRange.
  if (!race.free) {
    const fin = town.route.pts[town.route.line / S.STEP | 0], dx = fin[0] - me.x, dz = fin[1] - me.z, dist = hypot(dx, dz);
    if (dist > viewRange * 0.85) {
      const ang = Math.atan2(dx, dz) - me.yaw;
      mg.setTransform(1, 0, 0, 1, n / 2, n / 2); mg.rotate(-ang);
      mg.beginPath(); mg.moveTo(0, -n * 0.45); mg.lineTo(9, -n * 0.39); mg.lineTo(-9, -n * 0.39); mg.closePath();
      mg.fillStyle = '#ffd400'; mg.fill(); mg.lineWidth = 2; mg.strokeStyle = '#111'; mg.stroke();
    }
  }
  // Orbiting North compass badge on the minimap rim (-Z is North in world coords).
  const nw = $('map-wrap').clientWidth || 162, rad = nw * 0.5 - 3, na = me.yaw;
  $('compass').style.transform = `translate(${(-sin(na) * rad).toFixed(1)}px, ${(cos(na) * rad).toFixed(1)}px)`;
}
const LED_AT = [52, 64, 76, 86, 94], LED_CLS = ['g', 'g', 'y', 'r', 'r'];
const carLeds = [...document.querySelectorAll('#cockpit-car .led')], bikeLeds = [...document.querySelectorAll('#cockpit-bike .led')];
let shownRevs = -1, shownHeat = -1, shownNews = '', newsUntil = 0, shownLed = -1, shownSteer = '';
const text = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };
function drawHud() {
  const { time } = race, me = onFoot ?? race.me, v = abs(me.vx), k = spdFactor();
  text('speed', String(Math.round(v * k)));
  if (onFoot) {
    text('gear', action ? (action.type === 'exit' ? 'JUMP' : action.type === 'snatch' ? 'SNATCH' : 'ENTER') : (onFoot.sprinting ? 'RUN' : 'WALK'));
    $('gear-btn').hidden = true; $('shift-dn').hidden = $('shift-up').hidden = true; $('abs').hidden = true;
    $('heat').hidden = true;
    const revs = Math.round(S.clamp(v / 6.8, 0, 1) * 50) * 2;
    if (revs !== shownRevs) { shownRevs = revs; $('revs').style.setProperty('--revs', revs + '%'); $('revs').classList.remove('redline'); }
    if (shownHeat !== 0) { shownHeat = 0; $('heat').style.setProperty('--heat', '0%'); }
    $('cockpit').hidden = true;
  } else {
    const { gear, rpm } = drivetrain(v, me.spec), revs = Math.round(rpm / me.spec.rpm[1] * 50) * 2;
    const heat = Math.round((me.heat ?? 0) * 50) * 2;
    const man = manualGear > 0 && me.spec.gears > 1;
    text('gear', me.vx < -0.5 ? 'R' : v < 0.5 ? 'N' : String(gear));
    $('gear-btn').hidden = me.spec.gears <= 1;
    $('heat').hidden = false;
    text('gear-btn', man ? 'MAN' : 'AUTO'); $('gear-btn').classList.toggle('man', man);
    $('shift-dn').hidden = $('shift-up').hidden = me.spec.gears <= 1;
    $('abs').hidden = !me.abs;
    if (revs !== shownRevs) { shownRevs = revs; $('revs').style.setProperty('--revs', revs + '%'); $('revs').classList.toggle('redline', revs >= 90 && gear < me.spec.gears); }
    if (heat !== shownHeat) { shownHeat = heat; $('heat').style.setProperty('--heat', heat + '%'); }
    const showPit = seat === 2 && $('result').hidden && !paused;
    $('cockpit').hidden = !showPit;
    if (showPit) {
      const bike = !!me.spec.lean, deg = (-me.steer * (bike ? 52 : 200)).toFixed(1), key = `${bike}:${deg}`, leds = bike ? bikeLeds : carLeds;
      $('cockpit').classList.toggle('bike', bike);
      $('cockpit-car').toggleAttribute('hidden', bike); $('cockpit-bike').toggleAttribute('hidden', !bike);
      if (key !== shownSteer) { shownSteer = key; $(bike ? 'bars-spin' : 'wheel-spin').setAttribute('transform', `rotate(${deg})`); }
      const mask = LED_AT.reduce((m, at, i) => revs >= at ? m | (1 << i) : m, 0) | (bike ? 32 : 0);
      if (mask !== shownLed) { shownLed = mask; leds.forEach((el, i) => el.setAttribute('class', revs >= LED_AT[i] ? `led ${LED_CLS[i]}` : 'led')); }
    }
  }
  text('pos', race.free ? '' : `${place()}/4`);
  text('time', race.free ? '' : S.clock(max(0, race.finish ?? time)));
  text('gap', race.gap !== null ? `${abs(race.gap).toFixed(1)} s ${race.gap < 0 ? 'ahead' : 'behind'}` : race.best ? `best ${S.clock(race.best[1])}` : ''); $('gap').classList.toggle('ahead', race.gap < 0);
  text('left', race.free ? (onFoot ? 'On foot' : 'Free roam') : `${max(0, Math.round(town.route.line - race.s))} m to go`);
  text('street', race.street?.name || (race.street ? 'Unnamed road' : 'Off road'));
  text('count', race.free ? '' : time < 0 ? String(min(3, ceil(-time))) : time < 1 ? 'Go' : '');
  const { police } = town, limit = !onFoot && race.free && race.street ? limitOf(race.street) : 0;
  $('limit').hidden = !limit; if (limit) { text('limit', String(prefs.unit === 'mph' ? Math.round(limit * 0.621371 / 5) * 5 : limit)); $('limit').classList.toggle('over', v * 3.6 > limit + 10); }
  if (police.news !== shownNews) { shownNews = police.news; newsUntil = performance.now() + 5000; }
  $('chase').hidden = race.caught || !police.level && !police.warning && !(police.news && newsUntil > performance.now());
  $('chase').classList.toggle('on', police.level > 0); $('chase').classList.toggle('lost', !police.seen); $('chase').style.setProperty('--part', `${Math.round((police.hidden || police.held) * 50) * 2}%`);
  const stars = `${'★'.repeat(police.level)}${'☆'.repeat(3 - police.level)}`;
  text('chase', !police.level ? police.warning || police.news : !police.seen ? `${stars} Police · HIDE` : police.held > 0.15 ? `${stars} Police · BUSTED` : `${stars} Police${police.warning ? ' · ' + police.warning : ''}`);
  const actBtn = $('act-btn'), showAct = race.free && !race.caught && !paused && !action && $('result').hidden && !$('hud').hidden && (!onFoot || !!nearVeh);
  actBtn.hidden = !showAct;
  if (showAct) {
    actBtn.classList.toggle('near', !!(onFoot && nearVeh));
    text('act-text', onFoot ? nearVeh.label : 'Exit');
  }
  const activeNote = actNoteUntil > performance.now() ? actNote : '';
  if (comboUntil && performance.now() > comboUntil) { comboUntil = 0; $('combo').classList.remove('show'); }
  text('flow', town.traffic.share !== null ? `Traffic: ${town.traffic.chosen.name.toLowerCase()}, simulated.` : town.traffic.flow?.lines ? 'Traffic: live speeds © TomTom, vehicles simulated.' : `Traffic: simulated${town.traffic.note ? ` (${town.traffic.note})` : ''}, not live.`);
  text('warn', problem || restartNote || activeNote || (!town.stream.ready(me.x, me.z) ? (failedRegions.size > 0 ? 'The map ends here for now: the map server does not answer.' : 'Loading the streets ahead…') : ''));
  drawMap(); drawMirror();
}

// Interquartile-mean adaptive resolution pacing (via createPacer): reacts within ~1 s to sustained slow frames,
// ignores section-build spikes, restores sharpness with backoff even while moving, and bails out if CPU-bound.
function keepSmooth(dt, rawDt = dt, now = performance.now()) {
  if (qualityMode !== 'auto') return;
  if (document.hidden) { pacer.rest(); return; }
  probeQuality(rawDt);
  if (race.time < 1 || probing) return;
  if (pacer.step(now)) {
    const nextRatio = pacer.ratio;
    if (cinema?.rich && pacer.share < 0.85) { cinema.rich = false; sun.shadow.radius = 1; softened = 1; }
    else if (cinema && !cinema.rich && pacer.share >= 0.99 && LEVELS[level].rich) { cinema.rich = true; sun.shadow.radius = 2; softened = 0; }
    if (abs(renderer.getPixelRatio() - nextRatio) > 0.02) {
      renderer.setPixelRatio(nextRatio);
      resize();
    }
  }
}

let sight = 600, plain = []; // metres; what the reflections leave out
function streamMap(budget) {
  const me = onFoot ?? race.me, ahead = 2, vx = sin(me.yaw) * me.vx, vz = cos(me.yaw) * me.vx; // aim at where the player is in 2 seconds
  town.land.fetch(me.x, me.z, 4000);
  town.follow(me.x, me.z, budget === Infinity ? Infinity : undefined);
  town.stream.update(me.x, me.z, me.x + vx * ahead, me.z + vz * ahead, budget);
  // Fast graphics cards show small things until the haze hides them, except in dense cities, where there is too much to draw.
  const { calls } = renderer.info.render;
  sight = level > 2 ? 300 : S.clamp(sight + (calls > 700 ? -3 : calls < 550 ? 1 : 0), 300, 600);
  plain.length = 0;
  for (const s of town.stream.built.values()) {
    if (town.mode === 'free' && !s.courseOff) { s.group.traverse(o => { if (o.userData.course) o.visible = false; }); s.courseOff = true; }
    const d = max(abs(s.x - me.x), abs(s.z - me.z));
    s.detail.visible = d < sight;
    s.trees.visible = d < 300; s.lightTrees.visible = !s.trees.visible; // tree shadows end before this
    if (s.detail.visible) plain.push(d < 200 ? s.lines : s.detail); // small things further away do not show in water
  }
}
async function warmStream(me) {
  town.land.fetch(me.x, me.z, 4000);
  const cx = floor(me.x / SECTION), cz = floor(me.z / SECTION);
  const wanted = [];
  for (let i = cx - 2; i <= cx + 2; i++) for (let j = cz - 2; j <= cz + 2; j++) {
    const d = hypot(max(i * SECTION - me.x, 0, me.x - (i + 1) * SECTION), max(j * SECTION - me.z, 0, me.z - (j + 1) * SECTION));
    if (d <= 400) wanted.push(`${i},${j}`);
  }
  const have = () => wanted.filter(k => town.stream.built.has(k)).length;
  for (let tries = 0; tries < 200; tries++) {
    streamMap(14);
    const done = have();
    say(`Building streets… ${done}/${wanted.length}`);
    if (town.stream.ready(me.x, me.z) && done >= wanted.length) break;
    await pause(0);
  }
}
// The next stretches of map are downloaded and decoded in a second thread. WORKER_CODE is worker.js, put in by build.mjs.
let helper, asked = 0; const waiting = new Map(), failedRegions = new Set();
function getHelper() {
  if (!helper) {
    const url = URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' }));
    helper = new Worker(url);
    URL.revokeObjectURL(url);
    helper.onmessage = ({ data: { id, sections, error } }) => {
      const entry = waiting.get(id); if (!entry) return;
      const [ok, no, regionKey] = entry; waiting.delete(id);
      if (regionKey) { if (error) failedRegions.add(regionKey); else failedRegions.delete(regionKey); }
      if (error) no(new Error(error)); else ok(sections);
    };
    helper.onmessageerror = () => {
      const err = new Error('Map worker message failed');
      for (const [, no, regionKey] of waiting.values()) { if (regionKey) failedRegions.add(regionKey); no(err); }
      waiting.clear(); helper?.terminate(); helper = null;
    };
    helper.onerror = e => {
      const err = new Error(e.message || 'Map worker failed');
      for (const [, no, regionKey] of waiting.values()) { if (regionKey) failedRegions.add(regionKey); no(err); }
      waiting.clear(); helper?.terminate(); helper = null;
    };
  }
  return helper;
}
function askRegion(lat, lon) {
  const w = getHelper();
  return (x, z) => new Promise((ok, no) => { waiting.set(++asked, [ok, no, `${x},${z}`]); w.postMessage({ id: asked, lat, lon, x, z }); });
}
async function splitInWorker(map, x, z, size) {
  try {
    const w = getHelper();
    return await new Promise((ok, no) => { waiting.set(++asked, [ok, no, null]); w.postMessage({ id: asked, map, x, z, size }); });
  } catch (e) {
    console.warn('Worker split failed, running on main thread:', e);
    return split(map, x, z, size);
  }
}

// Live speeds are asked for again every 3 minutes, or after 500 m.
let flowJob = null, flowNext = 0;
function followFlow(now) {
  const { traffic, here } = town, me = onFoot ?? race.me; if (!key() || traffic.share !== null || flowJob || document.hidden) return;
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
  beam.intensity = race.lights ? 240 * (0.15 + 0.85 * air.dark.value) : 0; beam.position.set(me.x + fx * z, h + 0.35, me.z + fz * z); beam.target.position.set(me.x + fx * (z + 14), h - 0.9 + (race.slope - (cars[0]?.tilt.rotation.x ?? 0)) * 14, me.z + fz * (z + 14));
  if ($('lights').ariaPressed !== String(race.lights)) $('lights').ariaPressed = race.lights;
  cinema?.near([me, ...close].slice(0, 4).map(c => ({ x: c.x, y: town.height(c.x, c.z), z: c.z, yaw: c.yaw, slope: slopeOf(town.height, c.x, c.z), spec: c.spec, light: lamps.beam * (c === me ? me.light : town.effects.lamps.front > 0.5 ? 1 : 0) })));
}
function frame(now) {
  const rawDt = max(0, (now - last) / 1000), dt = S.clamp(rawDt, 0, 0.1); last = now; // the first frame can carry a time from before the start
  readPad();
  if (paused) { drawHud(); return; }
  let { me } = race;
  me.hit = 0;
  // Whole steps per frame: leftover time would make the car judder against the road.
  const [sx, sz] = slopeOf(town.height, me.x, me.z); race.slope = sx * sin(me.yaw) + sz * cos(me.yaw); race.side = sx * cos(me.yaw) - sz * sin(me.yaw);
  for (const a of race.rivals) { const [ax, az] = slopeOf(town.height, a.x, a.z); a.slope = ax * sin(a.yaw) + az * cos(a.yaw); }
  const focus0 = onFoot ?? me;
  for (let i = leftVehicles.length - 1; i >= 0; i--) {
    const lv = leftVehicles[i];
    if (hypot(lv.x - focus0.x, lv.z - focus0.z) > 450) { scene.remove(lv.view.root); disposeView(lv.view); leftVehicles.splice(i, 1); }
  }
  const actor = onFoot ? { x: onFoot.x, z: onFoot.z, yaw: onFoot.yaw, vx: onFoot.speed, vy: 0, v: onFoot.speed, spec: FOOT_SPEC, isFoot: true, hit: 0, slip: 0, light: 0 } : me;
  const parkedBlock = leftVehicles.map(lv => ({ x: lv.x, z: lv.z, yaw: lv.yaw, v: 0, spec: lv.spec }));
  town.traffic.avoid = parkedBlock;
  if (race.time > -3) town.traffic.step(dt, actor, onFoot ? [{ ...actor, horn: false }, { ...racer(me), horn: false }, ...parkedBlock, ...race.rivals, ...town.police.cars] : [{ ...racer(me), horn: held.horn }, ...parkedBlock, ...race.rivals, ...town.police.cars]);
  race.ahead = S.onRoute(town.route, race.rivals, town.traffic.all);
  if (onFoot) {
    if (action) stepAction(dt);
    else stepOnFoot(dt);
    me = race.me;
    if (onFoot) ensureAvatar().update(onFoot, town.height(onFoot.x, onFoot.z), dt);
    placeCar(cars[0], me, action?.type === 'exit' ? me.vx : 0, 0, action?.type === 'exit' ? dt : 0);
  } else {
    const steps = max(1, ceil(dt / DT - 0.01));
    for (let i = 0; i < steps; i++) tick(dt / steps);
    for (const lv of leftVehicles) if (abs(lv.x - me.x) + abs(lv.z - me.z) < 18) S.collideTraffic(me, { x: lv.x, z: lv.z, yaw: lv.yaw, v: 0, spec: lv.spec });
    if (!Number.isFinite(me.x + me.z + me.yaw + me.vx)) { // a broken position would blank the picture and stop the game
      const p = S.routeAt(town.route, race.s); renew(p);
    }
    placeCar(cars[0], me, me.vx, me.steer, dt);
    cars[0].tilt.rotation.z = S.lerp(cars[0].tilt.rotation.z, me.spec.lean ? -Math.atan(me.ay / S.G) * 0.75 : -me.ay * 0.0035, min(1, dt * 8));
    cars[0].tilt.rotation.x = S.lerp(cars[0].tilt.rotation.x, -me.ax * 0.0025, min(1, dt * 8));
  }
  for (const c of town.police.cars) for (const lv of leftVehicles) if (abs(lv.x - c.x) + abs(lv.z - c.z) < 18) S.collideTraffic(c, { x: lv.x, z: lv.z, yaw: lv.yaw, v: 0, spec: lv.spec });
  if (vehicleKick) {
    cars[0].tilt.rotation.z += vehicleKick * cos(race.time * 28);
    vehicleKick *= Math.exp(-7.5 * dt);
    if (abs(vehicleKick) < 0.001) vehicleKick = 0;
  } else if (onFoot) {
    cars[0].tilt.rotation.z = S.lerp(cars[0].tilt.rotation.z, 0, min(1, dt * 8));
    cars[0].tilt.rotation.x = S.lerp(cars[0].tilt.rotation.x, 0, min(1, dt * 8));
  }
  stepEjected(dt);
  keepSmooth(dt, rawDt, now);
  race.rivals.forEach((a, i) => {
    const view = cars[i + 1], turn = dt ? S.wrap(a.yaw - (view.yaw ?? a.yaw)) / dt : 0; view.yaw = a.yaw; view.steer = S.lerp(view.steer ?? 0, S.clamp(Math.atan((a.spec.a + a.spec.b) * turn / max(a.v, 2)), -0.5, 0.5), min(1, dt * 8)); placeCar(view, a, a.v, view.steer, dt);
    if (a.spec.lean) a.tip = view.tilt.rotation.z = S.lerp(view.tilt.rotation.z, -Math.atan(a.v * turn / S.G) * 0.75, min(1, dt * 6));
  });
  const showGhost = !race.free && race.best && race.time > 0 && race.finish === null;
  ghostMesh.visible = !!showGhost;
  if (showGhost) {
    const gp = S.routeAt(town.route, ghostAt(race.best[2], race.time));
    ghostMesh.position.set(gp.x, town.height(gp.x, gp.z) + 0.05, gp.z);
    ghostMesh.rotation.set(0, gp.yaw, 0);
    ghostMesh.mat.color.setHex(prefs.cb ? 0x56b4e9 : 0x7ee08a);
  }
  const drawn = c => !inWay(c), cops = town.police.cars.filter(drawn), crowd = town.traffic.all.filter(drawn);
  town.patrol.forEach((view, i) => { const c = cops[i]; view.root.visible = !!c; if (c) { placeCar(view, c, c.vx, c.steer, dt); view.tilt.rotation.z = -c.ay * 0.0035; } });
  const barOwner = cars[0]?.barLights ? cars[0] : town.patrol[0];
  if (barOwner?.barLights) {
    const active = cops.length > 0 || !!cars.isPolice, on = !still0.matches && Math.floor(now / 260) % 2 === 0;
    barOwner.barLights.red.material.emissiveIntensity = active ? (on ? 3.2 : 0.4) : 0.3;
    barOwner.barLights.blue.material.emissiveIntensity = active ? (on ? 0.4 : 3.2) : 0.3;
  }
  const kg = town.loose.step(dt, town.stream.built.values(), [me, ...town.police.cars, ...race.rivals, ...town.traffic.all], me);
  if (kg && !onFoot) { audio?.knock(kg, abs(me.vx)); me.vx *= me.spec.mass / (me.spec.mass + kg); }
  town.looseView.draw(town.loose.known);
  town.fleet.draw(crowd, ground, camPos, camYaw, town.traffic.left); followFlow(now); clock.value += dt; town.traffic.time = clock.value;
  if (town.parkedView) town.parkedView.draw(town.parked, camPos, camYaw);
  if (town.peds) {
    const focus = onFoot ?? me;
    town.peds.step(dt, focus, [{ ...racer(me), horn: !onFoot && held.horn }, ...parkedBlock, ...race.rivals, ...town.police.cars, ...town.traffic.all], { wet: air.wet.value, snow: air.snow.value });
    town.pedView.draw(town.peds.all, ground, camPos, camYaw, air.wet.value, dt);
  }
  const viewAt = onFoot ?? me;
  town.grass.mesh.material.visible = !air.snow.value; town.grass.update(viewAt.x + sin(camYaw) * 12, viewAt.z + cos(camYaw) * 12, town.grows);
  if (!onFoot) {
    const v = abs(me.vx), launch = race.gas && v > 0.5 && v < 7 && me.spec.power / me.spec.mass > 200 ? 0.8 : 0, loose = race.street ? 0 : min(1, v / 14);
    leave(me, max(launch, S.clamp((me.slip - 0.1) * 5, 0, 1)), loose > 0.15 ? loose : 0, me.vx);
  }
  const others = [...town.police.cars, ...race.rivals, ...town.traffic.all], close = others.map(c => [hypot(c.x - viewAt.x, c.z - viewAt.z), c]).filter(([d]) => d < 70).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  if (air.wet.value || air.snow.value) for (const c of close.slice(0, 12)) leave(c, 0, 0, c.v ?? c.vx);
  me.light = race.lights ? max(1, town.effects.lamps.front) : 0; me.beacon = !!cars.isPolice; shine(me, close);
  me.tip = cars[0].tilt.rotation.z; me.braking = !!race.braking;
  town.effects.draw(dt, [me, ...cops, ...race.rivals, ...crowd], camera, ground);
  streamMap(race.time < 0 ? 12 : 4);
  moveCamera(dt); fall.update(camera, dt); drawHud(); sound(dt, onFoot ? actor : me, onFoot ? 0 : (race.gas ?? 0));
  audio?.rain(air.wet.value === 1 ? 1 : 0);
  {
    let copD = Infinity, copClose = 0, copPan = 0;
    if (!race.caught) for (const c of town.police.cars) {
      const dx = c.x - viewAt.x, dz = c.z - viewAt.z, d = hypot(dx, dz);
      if (d < copD) {
        copD = d; const k = 1 / max(d, 1);
        copClose = ((sin(viewAt.yaw) * viewAt.vx - sin(c.yaw) * c.vx) * dx + (cos(viewAt.yaw) * viewAt.vx - cos(c.yaw) * c.vx) * dz) * k;
        copPan = (dx * cos(camYaw) - dz * sin(camYaw)) * k;
      }
    }
    audio?.siren(copD, copClose, copPan);
  }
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
  const spec = vehicle(chosen()), left = !!town?.traffic?.left;
  if (cars?.spec === spec && cars.left === left && !cars.snatched) return;
  manualGear = 0;
  const made = await Promise.all(COLORS.map((c, i) => makeView(spec, c, { left, seed: i * 0.27 + 0.13 })));
  for (const c of cars ?? []) { scene.remove(c.root); disposeView(c); }
  cars = Object.assign(made, { spec, left, isPolice: false, snatched: false }); scene.add(...cars.map(c => c.root));
}
// The choice of vehicle and the traffic key stay in this browser. It may refuse to store them, in private windows for example.
const saved = name => { try { return localStorage.getItem(name) ?? ''; } catch { return ''; } }, save = (name, v) => { try { if (v) localStorage.setItem(name, v); else localStorage.removeItem(name); } catch { /* not kept */ } };
const numPref = (name, fallback, lo, hi) => {
  const raw = saved(name); if (raw === '') return fallback;
  const n = +raw; return Number.isFinite(n) ? S.clamp(n, lo, hi) : fallback;
};
const chosen = () => $('garage').querySelector(':checked').value, key = () => $('key').value.trim();
const garageAbouts = [];
$('garage').append(...VEHICLES.map(v => {
  const label = document.createElement('label'), input = Object.assign(document.createElement('input'), { type: 'radio', name: 'vehicle', value: v.id, checked: v === vehicle(saved('vehicle')) }), pic = Object.assign(new Image(120, 80), { src: PICTURES[v.id], alt: '' });
  const name = document.createElement('b'), about = document.createElement('span'); name.textContent = v.name;
  garageAbouts.push([v, about]);
  label.append(input, pic, name, about); return label;
}));
const refreshGarageUnits = () => {
  const k = spdFactor(), u = spdUnit();
  for (const [v, el] of garageAbouts) el.textContent = `${v.about}. ${Math.round(v.top * k)} ${u}`;
};
for (const [id, from] of [['weather', WEATHER], ['hour', HOURS], ['crowd', TRAFFIC], ['style', STYLES]]) {
  $(id).append(...Object.entries(from).map(([value, { name }]) => new Option(name, value))); $(id).value = saved(id) in from ? saved(id) : { weather: 'sunny', hour: 'now', crowd: 'auto', style: 'normal' }[id]; $(id).addEventListener('change', () => save(id, $(id).value));
}
$('quality').append(...Object.entries(QUALITY).map(([value, { name }]) => new Option(name, value)));
qualityMode = saved('quality') in QUALITY ? saved('quality') : 'auto';
$('quality').value = qualityMode;
best = qualityLevel(qualityMode);
setQuality(best);
$('quality').addEventListener('change', () => {
  applyQuality($('quality').value);
  if (!race && level < LEVELS.length - 1) sky0 = '';
});
$('blur').checked = saved('blur') ? saved('blur') === 'on' : !matchMedia('(prefers-reduced-motion: reduce)').matches;
for (const m of $('modes').querySelectorAll('input')) { m.checked = m.value === (saved('mode') || 'race'); m.addEventListener('change', () => save('mode', m.value)); }
$('garage').addEventListener('change', () => save('vehicle', chosen()));
seat = S.clamp(floor(numPref('seat', 0, 0, 3)), 0, 3); $('key').value = saved('tomtom'); $('key').addEventListener('change', () => save('tomtom', key()));
const savedUnit = saved('unit');
prefs.unit = savedUnit === 'mph' || savedUnit === 'kmh' ? savedUnit : 'kmh';
prefs.cb = saved('cb') === 'on';
muteState = saved('mute') === 'on';
prefs.vol = numPref('vol', 0.7, 0, 1);
prefs.hudScale = numPref('hudScale', 1, 0.8, 1.2);
prefs.hudAlpha = numPref('hudAlpha', 0.65, 0.35, 0.9);
for (const [id, from] of [['weather', WEATHER], ['hour', HOURS], ['crowd', TRAFFIC], ['style', STYLES]]) {
  $('q-' + id).append(...Object.entries(from).map(([value, { name }]) => new Option(name, value)));
  $('q-' + id).addEventListener('change', () => { $(id).value = $('q-' + id).value; save(id, $(id).value); applyLiveSettings(); });
}
$('q-quality').append(...Object.entries(QUALITY).map(([value, { name }]) => new Option(name, value)));
$('q-quality').value = qualityMode;
$('q-quality').addEventListener('change', () => applyQuality($('q-quality').value));
$('q-blur').addEventListener('change', () => { $('blur').checked = $('q-blur').checked; applyLiveSettings(); });
$('q-unit').addEventListener('change', () => { prefs.unit = $('q-unit').value === 'mph' ? 'mph' : 'kmh'; save('unit', prefs.unit); applyPrefs(); refreshGarageUnits(); });
$('q-trans').addEventListener('change', () => { if ($('q-trans').value === 'auto') toggleAuto(); else if (race?.me.spec.gears > 1) manualGear = drivetrain(abs(race.me.vx), race.me.spec).gear; });
$('q-cb').addEventListener('change', () => { prefs.cb = $('q-cb').checked; save('cb', prefs.cb ? 'on' : 'off'); applyPrefs(); });
$('q-vol').addEventListener('input', () => { prefs.vol = S.clamp(+$('q-vol').value || 0, 0, 1); muteState = false; save('mute', ''); save('vol', String(prefs.vol)); applyPrefs(); });
$('q-scale').addEventListener('input', () => { prefs.hudScale = S.clamp(+$('q-scale').value || 1, 0.8, 1.2); save('hudScale', String(prefs.hudScale)); applyPrefs(); });
$('q-alpha').addEventListener('input', () => { prefs.hudAlpha = S.clamp(+$('q-alpha').value || 0.65, 0.35, 0.9); save('hudAlpha', String(prefs.hudAlpha)); applyPrefs(); });
applyPrefs(); refreshGarageUnits();

// The player taps the start and the finish on a plan of the streets; both jump to the nearest street that can be raced on.
function routeStats(r, land) {
  let gain = 0, drop = 0, turns = 0, lastTurn = -100, prev = null;
  const endI = min(r.pts.length - 1, (r.line / S.STEP | 0) + 1);
  for (let i = 0; i <= endI; i++) {
    const h = land.raw(...r.pts[i]);
    if (prev !== null && Number.isFinite(h)) { const d = h - prev; if (d > 0.3) gain += d; else if (d < -0.3) drop -= d; }
    if (Number.isFinite(h)) prev = h;
    if (i >= 4 && i - lastTurn >= 12) {
      const turn = abs(S.wrap(r.yaw[i] - r.yaw[i - 4]));
      if (turn > 0.4) { turns++; lastTurn = i; }
    }
  }
  const mph = prefs.unit === 'mph';
  const dist = mph ? `${(r.line / 1609.34).toFixed(2)} mi` : `${(r.line / 1000).toFixed(2)} km`;
  const elev = gain + drop > 2 ? (mph ? ` · +${Math.round(gain * 3.28084)} ft / −${Math.round(drop * 3.28084)} ft` : ` · +${Math.round(gain)}m / −${Math.round(drop)}m`) : '';
  return `${dist} · ${turns} ${turns === 1 ? 'turn' : 'turns'}${elev}`;
}
function pickRoute(map, net, suggested, land, last) {
  const plan = $('plan'), g = plan.getContext('2d'), pickBack = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  $('start').inert = true; $('pick').hidden = false;
  let ends = [], endIds = [], route = null, zoom = 1, panX = 0, panZ = 0, dragging = null, moved = false, pinch = null;
  const ptrs = new Map();
  const trace = pts => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...p)); };
  const worldAt = (ox, oy) => {
    const s = plan.clientWidth || 1, half = RADIUS / zoom;
    return [panX + (ox / s * 2 - 1) * half, panZ + (oy / s * 2 - 1) * half];
  };
  function clampPan() { const lim = RADIUS * (1 - 1 / zoom); panX = S.clamp(panX, -lim, lim); panZ = S.clamp(panZ, -lim, lim); }
  function paint() {
    clampPan();
    const size = plan.clientWidth; if (size <= 0) return;
    const n = plan.width = plan.height = Math.round(size * min(devicePixelRatio, 2)), px = (2 * RADIUS / zoom) / size; // metres in one pixel
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#dfe5da'; g.fillRect(0, 0, n, n);
    g.setTransform(n * zoom / 2 / RADIUS, 0, 0, n * zoom / 2 / RADIUS, n / 2 - panX * n * zoom / 2 / RADIUS, n / 2 - panZ * n * zoom / 2 / RADIUS); g.lineCap = g.lineJoin = 'round';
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
      if (max(abs(x - panX), abs(z - panZ)) < RADIUS / zoom * 0.95 && !(best.get(r.name)?.l >= l)) best.set(r.name, { x, z, l, w: r.w, turn: Math.atan((bz - az) / (bx - ax || 1e-9)) });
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
    $('ask').textContent = route ? 'Ready to race' : ends[0] ? 'Now tap the finish' : 'Tap the start of your race';
    $('begin').disabled = !route;
    $('swap-ends').disabled = !route;
    $('clear-ends').disabled = !ends.length;
    $('pick-stats').textContent = route ? routeStats(route, land) : '';
    $('about').textContent = note || (route ? 'Tap again for a new start, or drag to pan.' : 'The blue dot is you. Races run on the wide streets, not on the thin ones.');
    paint();
  }
  const ptrDist = () => { const [a, b] = [...ptrs.values()]; return hypot(a.x - b.x, a.y - b.y); };
  plan.onpointerdown = e => {
    plan.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { pinch = { dist: max(1, ptrDist()), zoom }; moved = true; dragging = null; }
    else if (ptrs.size === 1) { dragging = { x: e.clientX, y: e.clientY, px: panX, pz: panZ }; moved = false; }
  };
  plan.onpointermove = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinch) {
      zoom = S.clamp(pinch.zoom * (ptrDist() / pinch.dist), 1, 4); moved = true; paint(); return;
    }
    if (!dragging || zoom <= 1) return;
    const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
    if (hypot(dx, dy) > 5) moved = true;
    if (moved) { const mpp = (2 * RADIUS / zoom) / (plan.clientWidth || 1); panX = dragging.px - dx * mpp; panZ = dragging.pz - dy * mpp; paint(); }
  };
  plan.onpointerup = plan.onpointercancel = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) dragging = null;
  };
  plan.onwheel = e => { e.preventDefault(); zoom = S.clamp(zoom * (e.deltaY < 0 ? 1.25 : 0.8), 1, 4); paint(); };
  plan.onclick = e => {
    if (moved) { moved = false; return; }
    const [wx, wz] = worldAt(e.offsetX, e.offsetY), id = S.nearestPoint(net, wx, wz), spot = net.pos.get(id);
    if (!ends[0] || route) { ends = [spot]; endIds = [id]; route = null; show(); return; }
    const found = S.routeBetween(net, endIds[0], id);
    if (!found) { show(`That is too close. Pick a finish at least ${S.SHORTEST} m away along the streets.`); return; }
    route = found; endIds[1] = id; ends[1] = route.pts[route.line / S.STEP | 0]; show(); $('begin').focus();
  };
  const take = r => { route = r; ends = [route.pts[0], route.pts[route.line / S.STEP | 0]]; endIds = [S.nearestPoint(net, ...ends[0]), S.nearestPoint(net, ...ends[1])]; show(); $('begin').focus(); };
  $('zoom-in').onclick = () => { zoom = S.clamp(zoom * 1.4, 1, 4); paint(); };
  $('zoom-out').onclick = () => { zoom = S.clamp(zoom / 1.4, 1, 4); paint(); };
  $('zoom-fit').onclick = () => { zoom = 1; panX = panZ = 0; paint(); };
  $('swap-ends').onclick = () => {
    if (endIds.length < 2) return;
    const rev = S.routeBetween(net, endIds[1], endIds[0]);
    if (rev) { endIds = [endIds[1], endIds[0]]; route = rev; ends = [route.pts[0], route.pts[route.line / S.STEP | 0]]; show(); }
  };
  $('clear-ends').onclick = () => { ends = []; endIds = []; route = null; show(); };
  $('any').onclick = () => take(suggested); $('same').hidden = !last; $('same').onclick = () => take(last);
  addEventListener('resize', paint); show();
  return new Promise(ok => {
    const close = result => {
      removeEventListener('resize', paint); removeEventListener('keydown', onKey);
      $('pick').hidden = true; $('start').inert = false;
      if (!result && pickBack && document.contains(pickBack)) pickBack.focus();
      ok(result);
    };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    addEventListener('keydown', onKey);
    $('begin').onclick = () => close(route);
    $('back').onclick = () => close(null);
  });
}

// World art and shaders that do not depend on the vehicle or location.
const pause = ms => new Promise(r => setTimeout(r, ms));
let gear = null, patrolJob = null, warming = null, warmed; // warmed: which kind of picture the shaders were prepared for
const kind = () => [!!film(), sun.castShadow, !!scene.environment].join();
const makeGear = () => gear ??= (async () => {
  await loadArt();
  const made = { fleet: makeFleet(PHONE ? 20 : 40), parkedView: makeParkedFleet(PHONE ? 36 : 64), pedView: makePedestrianView(PHONE ? 56 : 110), effects: makeEffects(PHONE ? 32 : 70), patrol: [], grass: makeGrass(PHONE ? 22 : 38), looseView: makeLooseView() };
  ensureAvatar();
  loadCharacters().catch(console.warn);
  scene.add(made.fleet.group, made.parkedView.group, made.pedView.group, made.effects.group, made.grass.mesh, made.looseView.group);
  lightFromSky(); await warmUp();
  return made;
})().catch(e => { gear = null; throw e; });
function ensurePatrol(target) {
  if (target.patrol.length) return Promise.resolve(target.patrol);
  const left = !!target.traffic?.left;
  return patrolJob ??= Promise.all([0, 1, 2].map(() => makePolice(vehicle('suv'), left))).then(made => {
    for (const { root } of made) { root.visible = false; scene.add(root); }
    target.patrol = made;
    return made;
  }).catch(e => { patrolJob = null; throw e; });
}
// All shaders go to the graphics card first, which works on many together. Drawing would ask for them one by one and wait for each.
// It happens in short pieces, so that the start screen stays quick.
async function warmUp() {
  if (warming) return warming;
  return warming = (async () => {
    const { all, textures, drop } = await samples(), todo = []; scene.add(all); warmed = kind();
    let since = performance.now(); const each = async (list, work) => { for (const x of list) { work(x); if (performance.now() - since > 10) { await pause(0); since = performance.now(); } } };
    try {
      scene.traverse(o => { if (o.isMesh) todo.push(o); });
      await each(textures, t => renderer.initTexture(t)); // before the shaders: this asks the card questions, and it does not answer while it is compiling
      await each(todo, o => { renderer.setRenderTarget(film() ? cinema.target : null); renderer.compile(o, camera, scene); renderer.setRenderTarget(null); });
      for (let i = 0; i < 300 && !renderer.info.programs.every(p => p.isReady()); i++) await pause(20); // a card that was reset meanwhile never answers
      await each([...renderer.info.programs], p => p.getUniforms());
      if (!race) { renderer.setSize(32, 18, false); draw(); } // tiny, behind the start screen only (never shrink live race view)
    } catch (e) { console.warn(e); } finally { drop(); resize(); warming = null; } // the game runs without this too, only less smoothly at first
  })();
}

async function play(getPlace) {
  stopAmbient();
  closePlaceList();
  const controls = document.querySelectorAll('#start button, #place-q');
  controls.forEach(b => { b.disabled = true; });
  startAudio();
  let addedWorld = false;
  try {
    say('Finding where you are…');
    let here;
    try { here = await getPlace(); } catch (e) { throw new Error(GEO_ERRORS[e.code] ?? GEO_ERRORS[2]); }
    if (!saved('unit')) {
      const { latitude: lat, longitude: lon } = here;
      const imperial = (lat > 24 && lat < 50 && lon > -126 && lon < -66) || (lat > 49.8 && lat < 60.9 && lon > -8.6 && lon < 1.8);
      if (imperial) { prefs.unit = 'mph'; applyPrefs(); refreshGarageUnits(); }
    }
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
    if (mode === 'race') {
      const ends = lastEnds(readRuns(saved('best')), net, here);
      route = await pickRoute(map, net, route, land, ends && S.routeBetween(net, ...ends));
      if (!route) { say(''); controls.forEach(b => { b.disabled = false; }); return; }
      say('Building your race…'); await pause(50);
    }
    map.buildings = S.clearRoute(map.buildings, route);
    if (backup || S.inView(map.buildings, route).length < 100) map.buildings.push(...S.inventBuildings(map, route));
    const routePath = new Path2D();
    route.pts.forEach((p, i) => routePath[i ? 'lineTo' : 'moveTo'](...p));
    town = { mode, route, routePath, here, course: courseOf(route, net, here), ...await buildWorld(land), ...made };
    const sections = await splitInWorker(map, -KNOWN, -KNOWN, 2 * KNOWN), racing = mode === 'race'; S.widenRoute(route, sections.flatMap(s => s.roads), sections.flatMap(s => s.buildings));
    town.stream = createStream(sections, {
      ask: askRegion(here.latitude, here.longitude), build: s => buildSection(s, town, town.mode === 'race' ? route : null), drop: s => dropSection(s, town),
      ready: s => land.ready((s.i + 0.5) * SECTION, (s.j + 0.5) * SECTION, SECTION / 2 + REACH) });
    town.traffic = createTraffic(town.roadGrid, { left: drivesLeft(here.latitude, here.longitude), count: racing ? 14 : PHONE ? 20 : 40, busy: busyness(here.longitude), bothWays: racing,
      open: s => town.mode !== 'race' || [0, 0.5, 1].every(k => S.onCourse(route, S.lerp(s.ax, s.bx, k), S.lerp(s.az, s.bz, k), -2)) }); // a race closes the side streets
    town.peds = createPedestrians(town.roadGrid, town.walls, { count: PHONE ? 56 : 110, racing, route, spots: town.spots });
    town.loose = createLoose(town.height, town.walls);
    town.police = createPolice(town.walls, () => town.traffic.left, town.roadGrid);
    scene.add(town.world); addedWorld = true;
    await chooseCars();
    say('Building streets…');
    await pause(0);
    startRace(); $('hud').hidden = true;
    await warmStream(race.me);
    town.traffic.time = clock.value;
    town.traffic.fill(racer(race.me), race.free ? 60 : 150); town.fleet.draw(town.traffic.all, ground, undefined, 0, town.traffic.left); // the streets exist only now
    town.parkedView.load().catch(console.warn); town.parkedView.draw(town.parked, undefined, 0);
    town.peds.fill(racer(race.me), { wet: air.wet.value, snow: air.snow.value }); town.pedView.draw(town.peds.all, ground, undefined, 0, air.wet.value);
    race.rivals.forEach((a, i) => placeCar(cars[i + 1], a, 0, 0, 0)); placeCar(cars[0], race.me, 0, 0, 0); moveCamera(0); race.slope = 0; race.me.light = 0; shine(race.me, []);
    chooseQuality();
    if (warmed !== kind()) await warmUp(); // the picture is simpler than expected, which needs other shaders
    syncHash();
    $('start').hidden = true; $('hud').hidden = false; $('hud').inert = false;
    loadRapier().then(r => town.loose.start(r)).catch(e => console.warn('Cones, bins and signs stay where they are:', e));
    last = performance.now();
    renderer.setAnimationLoop(frame);
  } catch (e) {
    if (addedWorld && town?.world) { scene.remove(town.world); town.dispose?.(); town = null; race = null; }
    console.error(e);
    say(e.message, true);
    controls.forEach(b => { b.disabled = false; });
  }
}
// For finding faults on someone else's computer: add ?debug to the address, then read `game` in the browser console.
if (flags.has('debug')) {
  globalThis.game = { draw, frame, clouds, cinema, HOURS, renderer, scene, camera, sky, sun, isBlack, setQuality, setWeather, WEATHER, plainPicture, pacer, lost: 0, log: [], record, view: dt => { placeCar(cars[0], race.me, 0, 0, dt); moveCamera(dt); }, get race() { return race; }, get town() { return town; }, get cars() { return cars; }, get onFoot() { return onFoot; }, get action() { return action; }, get ejected() { return ejected; }, get ejectedNpc() { return ejectedNpc; }, get leftVehicles() { return leftVehicles; }, get nearVeh() { return nearVeh; }, get avatar() { return avatar; }, held, interactVehicle, findNearbyVehicle, startRace, setPaused, prefs, toggleMute, ghostMesh, loadCharacter, loadCharacters, get level() { return level; }, get seat() { return seat; } };
  $('view').addEventListener('webglcontextlost', () => { game.lost++; });
}
let meter = null;
function record(now) { // average brightness of the drawn picture (0-255) every 5 seconds, for the last ten minutes, via non-blocking PBO + fenceSync.
  const gl = renderer.getContext();
  if (gl.isContextLost()) return;
  if (meter?.sync) {
    const status = gl.getSyncParameter(meter.sync, gl.SYNC_STATUS);
    if (status === gl.UNSIGNALED) return;
    gl.deleteSync(meter.sync); meter.sync = null;
    if (status === gl.SIGNALED) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, meter.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, meter.buf);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      let sum = 0; const { buf, w } = meter;
      for (let i = 0; i < buf.length; i += 4) sum += max(buf[i], buf[i + 1], buf[i + 2]);
      game.log.push(Math.round(sum / w / 4)); if (game.log.length > 120) game.log.shift();
    }
    return;
  }
  if (now < (game.next ?? 0)) return;
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; if (!w || !h) return;
  game.next = now + 5000;
  if (!meter) meter = { pbo: gl.createBuffer(), sync: null, w: 0, buf: null };
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, meter.pbo);
  if (meter.w !== w) { meter.w = w; meter.buf = new Uint8Array(w * 4 * 4); }
  gl.bufferData(gl.PIXEL_PACK_BUFFER, meter.buf.byteLength, gl.STREAM_READ);
  gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
  const rows = [0.2, 0.4, 0.6, 0.8];
  rows.forEach((y, i) => gl.readPixels(0, floor(h * y), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, i * w * 4));
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  meter.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  renderer.resetState();
}
// Live ambient sky backdrop behind #start so the landing screen feels alive without downloading map assets.
let ambientRaf = 0;
function stopAmbient() { if (ambientRaf) { cancelAnimationFrame(ambientRaf); ambientRaf = 0; } }
function startAmbient() {
  if (race) return;
  camera.position.set(0, 18, 0); sky.position.set(0, 0, 0);
  const tickSky = t => {
    if (race || $('start').hidden) { ambientRaf = 0; return; }
    const a = (t || 0) * 0.00008;
    camera.lookAt(sin(a) * 100, 26, cos(a) * 100);
    if (!SOFTWARE && level < LEVELS.length - 1) clouds.step(renderer);
    renderer.render(scene, camera);
    if (!SOFTWARE && !still0.matches) ambientRaf = requestAnimationFrame(tickSky);
  };
  tickSky(0);
}
startAmbient();
// Unpacked while the player is still choosing. If it fails, play() meets the same error and shows it.
setTimeout(() => makeGear().catch(console.warn), 100);
function parseCoords(raw) {
  const m = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return abs(lat) <= 85 && abs(lon) <= 180 ? { latitude: lat, longitude: lon, accuracy: 0 } : null;
}
async function geocodePlace(q) {
  const dedupe = list => { const seen = new Set(); return list.filter(h => h.label && !seen.has(h.label) && seen.add(h.label)).slice(0, 5); };
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const hits = ((await r.json()).results ?? []).map(h => ({ label: [h.name, h.admin1, h.country].filter(Boolean).join(', '), lat: +h.latitude, lon: +h.longitude }));
      if (hits.length) return dedupe(hits);
    }
  } catch { /* fall through to Nominatim for addresses/landmarks */ }
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=8&accept-language=en&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Location search failed (${r.status}). Try again in a moment, or enter lat, lon coordinates.`);
  return dedupe((await r.json()).map(h => ({ label: h.display_name, lat: +h.lat, lon: +h.lon })));
}
let placeIdx = -1;
function closePlaceList() {
  const list = $('place-list'), input = $('place-q');
  list.hidden = true; placeIdx = -1; input.setAttribute('aria-expanded', 'false');
  list.querySelectorAll('[aria-selected]').forEach(el => el.removeAttribute('aria-selected'));
}
function markPlace(idx) {
  const opts = [...$('place-list').querySelectorAll('button')];
  if (!opts.length) return;
  placeIdx = (idx + opts.length) % opts.length;
  opts.forEach((b, i) => b.setAttribute('aria-selected', String(i === placeIdx)));
  opts[placeIdx].focus();
}
async function searchPlace(e) {
  e.preventDefault();
  const input = $('place-q'), list = $('place-list'), q = input.value.trim();
  closePlaceList(); list.replaceChildren();
  if (!q) { say('Type a city, address, or coordinates first.', true); input.focus(); return; }
  const direct = parseCoords(q);
  if (direct) { play(async () => direct); return; }
  const btn = $('place-go'); btn.disabled = true; input.disabled = true;
  let started = false;
  say(`Searching for “${q}”…`);
  try {
    const hits = await geocodePlace(q);
    if (!hits.length) { say(`No place found for “${q}”. Try a city name or coordinates.`, true); return; }
    if (hits.length === 1) {
      const h = hits[0]; input.value = h.label; started = true;
      play(async () => ({ latitude: h.lat, longitude: h.lon, accuracy: 0 }));
      return;
    }
    say('Pick a matching location:');
    list.replaceChildren(...hits.map((h, i) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.role = 'option'; b.textContent = h.label;
      b.setAttribute('aria-selected', String(i === 0));
      b.onclick = () => { input.value = h.label; closePlaceList(); play(async () => ({ latitude: h.lat, longitude: h.lon, accuracy: 0 })); };
      b.onkeydown = ev => {
        if (ev.key === 'ArrowDown') { ev.preventDefault(); markPlace(i + 1); }
        else if (ev.key === 'ArrowUp') { ev.preventDefault(); markPlace(i - 1); }
        else if (ev.key === 'Escape') { ev.preventDefault(); closePlaceList(); input.focus(); say(''); }
      };
      li.append(b); return li;
    }));
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); markPlace(0);
  } catch (err) {
    console.warn(err);
    say(err.message || 'Location search is unavailable right now.', true);
  } finally {
    if (!started && !$('start').hidden && !race) { btn.disabled = false; input.disabled = false; }
  }
}
$('place-form').addEventListener('submit', searchPlace);
$('place-q').addEventListener('keydown', e => {
  if (e.key === 'Escape') { closePlaceList(); say(''); }
  else if (!$('place-list').hidden && e.key === 'ArrowDown') { e.preventDefault(); markPlace(0); }
  else if (!$('place-list').hidden && e.key === 'ArrowUp') { e.preventDefault(); markPlace(-1); }
});
$('go').addEventListener('click', () => play(locate));
say(''); $('choose').hidden = false; for (const id of ['go', 'demo', 'place-q', 'place-go']) $(id).disabled = false; // until here the page was still arriving
$('demo').addEventListener('click', () => play(async () => MONACO));
$('again').addEventListener('click', async () => {
  $('again').disabled = true;
  try { const at = race.caught && race.me; await chooseCars(); startRace(); if (at) renew(at); }
  catch (e) { console.error(e); $('note').textContent = e.message || 'Could not restart the race. Try again.'; }
  finally { $('again').disabled = false; }
});
$('roam').addEventListener('click', continueRoaming);
$('change').addEventListener('click', () => { $('change').hidden = true; $('swap').append($('setup')); $('garage').querySelector(':checked').focus(); });
$('menu').addEventListener('click', () => { setPaused(true); $('menu').blur(); });
$('new').addEventListener('click', () => location.reload());
{
  const link = readPermalink(location.hash, VEHICLES.map(v => v.id));
  if (link.mode) for (const m of $('modes').querySelectorAll('input')) m.checked = m.value === link.mode;
  if (link.weather) $('weather').value = link.weather;
  if (link.hour) $('hour').value = link.hour;
  if (link.vehicle) {
    const r = $('garage').querySelector(`input[value="${link.vehicle}"]`);
    if (r) r.checked = true;
  }
  if (link.lat !== null && link.lon !== null) {
    $('place-q').value = `${link.lat.toFixed(5)}, ${link.lon.toFixed(5)}`;
    play(async () => ({ latitude: link.lat, longitude: link.lon, accuracy: 0 }));
  }
}
