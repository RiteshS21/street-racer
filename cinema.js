// The camera's side of the picture: reflections in water, mist, rays of light, glow and an anamorphic lens.
// The scene is drawn into a picture with a wide range of brightness first. Its alpha channel says how much each point mirrors: 1 is not at all.
import * as THREE from 'three';
import { clock, noise3, screen, WAVE_SLOPE } from './nature.js';
import { look } from './conditions.js';

const SPACE = `uniform sampler2D tDepth; uniform mat4 project; uniform vec2 size;
  // From the middle of a depth pixel: a half-size pass asks exactly between two, and rounding either way draws stripes over the screen.
  vec3 place(vec2 uv) { uv = (floor(uv * size) + 0.5) / size; float z = project[3][2] / (textureLod(tDepth, uv, 0.0).r * 2.0 - 1.0 + project[2][2]); return vec3((uv * 2.0 - 1.0) * z / vec2(project[0][0], project[1][1]), -z); }
  float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

// The vehicles nearby: `box` is where each one is (x, y, z, yaw) with half its size, `beam` where its lamps are (height, how far in front, how bright).
const NEAR = 4, INSIDE = `uniform vec4 box[${NEAR}]; uniform vec3 half_[${NEAR}]; uniform vec2 tilt[${NEAR}];
  bool inside(vec3 w) {
    for (int i = 0; i < ${NEAR}; i++) { vec3 d = w - box[i].xyz, h = half_[i]; if (d.y < 0.36 + dot(tilt[i], d.xz) || d.y > h.y || dot(d.xz, d.xz) > dot(h.xz, h.xz)) continue; float s = sin(box[i].w), c = cos(box[i].w); if (abs(c * d.x - s * d.z) < h.x && abs(s * d.x + c * d.z) < h.z) return true; }
    return false; }`;

const CELLS = [16, 64];
export function makeCinema(renderer, sunDir, sea) {
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) return null;
  const half = { type: THREE.HalfFloatType, depthBuffer: false };
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
  const bright = new THREE.WebGLRenderTarget(1, 1, { ...half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), air = new THREE.WebGLRenderTarget(1, 1, half), glare = new THREE.WebGLRenderTarget(1, 1, half), cells = new THREE.WebGLRenderTarget(...CELLS, half);
  const smooth = new THREE.WebGLRenderTarget(1, 1, half), corners = new THREE.WebGLRenderTarget(1, 1, half), mirror = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const shared = { tScene: { value: picture.texture }, tDepth: { value: picture.depthTexture }, project: { value: new THREE.Matrix4() }, world: { value: new THREE.Matrix4() }, view: { value: new THREE.Matrix4() },
    tBright: { value: bright.texture }, tAir: { value: air.texture }, tGlare: { value: glare.texture }, tSea: { value: sea }, sun: { value: sunDir }, sunAt: { value: new THREE.Vector3() }, lumps: { value: noise3() }, time: clock, size: { value: new THREE.Vector2() },
    day: look.day, sunny: look.sunny, wet: look.wet, snow: look.snow, box: { value: Array.from({ length: NEAR }, () => new THREE.Vector4()) }, half_: { value: Array.from({ length: NEAR }, () => new THREE.Vector3()) }, tilt: { value: Array.from({ length: NEAR }, () => new THREE.Vector2()) }, beam: { value: Array.from({ length: NEAR }, () => new THREE.Vector3()) },
    before: { value: new THREE.Matrix4() }, much: { value: 0 }, tBlurred: { value: picture.texture }, tCorners: { value: corners.texture }, shade: { value: 0 }, tMirror: { value: mirror.texture }, mirrorAt: { value: new THREE.Matrix4() }, level: { value: 0 }, mirrors: { value: 0 } };
  // One broken pixel (NaN/Inf/huge) here would spread into a black square over the whole picture, so sanitize first.
  const pickBright = screen(shared, `varying vec2 vUv; uniform sampler2D tScene; uniform vec2 size;
    vec3 safe3(vec3 c, float hi) { return vec3(c.r >= 0.0 && c.r <= hi ? c.r : (c.r > hi ? hi : 0.0), c.g >= 0.0 && c.g <= hi ? c.g : (c.g > hi ? hi : 0.0), c.b >= 0.0 && c.b <= hi ? c.b : (c.b > hi ? hi : 0.0)); }
    vec3 take(vec2 d) { vec3 c = safe3(texture2D(tScene, vUv + d / size).rgb, 40.0); float l = max(c.r, max(c.g, c.b)); return c * smoothstep(2.6, 6.0, l) / (1.0 + l * 0.06); }
    void main() { gl_FragColor = vec4((take(vec2(-1.0)) + take(vec2(1.0)) + take(vec2(1.0, -1.0)) + take(vec2(-1.0, 1.0))) * 0.25, 1.0); }`);
  // Motion blur: every point is smeared along the way it moved over the picture. The vehicles nearby stay sharp.
  const smear = screen(shared, `varying vec2 vUv; ${SPACE} ${INSIDE}
    uniform sampler2D tScene; uniform mat4 world, before; uniform float much;
    vec3 safe3(vec3 c, float hi) { return vec3(c.r >= 0.0 && c.r <= hi ? c.r : (c.r > hi ? hi : 0.0), c.g >= 0.0 && c.g <= hi ? c.g : (c.g > hi ? hi : 0.0), c.b >= 0.0 && c.b <= hi ? c.b : (c.b > hi ? hi : 0.0)); }
    void main() {
      vec4 own = textureLod(tScene, vUv, 0.0); own.rgb = safe3(own.rgb, 60.0); gl_FragColor = own;
      if (much <= 0.0) return;
      vec4 w = world * vec4(place(vUv), 1.0), b = before * w;
      if (b.w <= 0.0 || inside(w.xyz)) return;
      vec2 way = (vUv - (b.xy / b.w * 0.5 + 0.5)) * much; float l = length(way), far = min(l, 0.035); if (l < 1e-6 || length(way * size) * (far / l) < 0.7) return; way *= far / l; float steps = clamp(ceil(length(way * size) * 0.5), 2.0, 8.0); // a step every two pixels
      vec3 sum = own.rgb; float n = 1.0, from = dither(gl_FragCoord.xy) - 0.5;
      for (float i = 0.5; i < steps; i++) { vec2 at = vUv + way * ((i + from) / steps - 0.5); if (inside((world * vec4(place(at), 1.0)).xyz)) continue; sum += safe3(textureLod(tScene, at, 0.0).rgb, 60.0); n += 1.0; }
      gl_FragColor.rgb = sum / n;
    }`);
  // Ambient occlusion: how much of the open sky the things around a point hide from it.
  const darken = screen(shared, `varying vec2 vUv; ${SPACE}
    void main() {
      ivec2 c = ivec2(gl_FragCoord.xy) & 3; vec3 p = place(vUv); gl_FragColor = vec4(1.0); if (-p.z > 90.0) return;
      vec3 px = place(vUv + vec2(2.0, 0.0) / size) - p, mx = p - place(vUv - vec2(2.0, 0.0) / size), py = place(vUv + vec2(0.0, 2.0) / size) - p, my = p - place(vUv - vec2(0.0, 2.0) / size);
      vec3 n = normalize(cross(abs(px.z) < abs(mx.z) ? px : mx, abs(py.z) < abs(my.z) ? py : my) + vec3(0.0, 0.0, 1e-7)); // the side without an edge in between
      const float R = 1.5; vec2 reach = min(vec2(project[0][0], project[1][1]) * R / max(-p.z, 0.1) * 0.5, 0.12); float sum = 0.0, turn = float(c.x + c.y * 4) * 0.3927; // 16 directions in blocks of 4 x 4, which the lens averages
      for (int i = 0; i < 11; i++) {
        float k = (float(i) + 0.5) / 11.0, a = turn + float(i) * 2.4; vec3 v = place(vUv + vec2(cos(a), sin(a)) * reach * k) - p; float d = dot(v, v);
        sum += max(0.0, dot(v, n) - 0.03 + 0.004 * p.z) / (d + 0.05) * max(0.0, 1.0 - d / (R * R));
      }
      gl_FragColor.r = mix(max(0.0, 1.0 - sum * 0.30), 1.0, smoothstep(45.0, 90.0, -p.z));
    }`);
  const makeAir = screen(shared, `precision highp sampler3D; varying vec2 vUv; ${SPACE}
    uniform sampler2D tBright; uniform sampler3D lumps; uniform mat4 world; uniform vec3 sun, sunAt, day, sunny; uniform float time; uniform vec4 box[${NEAR}]; uniform vec3 beam[${NEAR}];
    void main() {
      vec3 p = place(vUv); float far = max(length(p), 1e-4), noisy = dither(gl_FragCoord.xy); vec3 dir = mat3(world) * (p / far), eye = world[3].xyz;
      // Mist near the ground: walk along the view and add up what it hides and how much sun it catches.
      float len = min(far, 240.0) / 14.0, t = len * noisy, light = 1.0, mist = 0.0;
      for (int i = 0; i < 14; i++, t += len) {
        vec3 q = eye + dir * t; float d = exp(-max(q.y - eye.y + 2.0, 0.0) / 5.0) * smoothstep(0.30, 0.62, texture(lumps, q * vec3(0.011, 0.05, 0.011) + vec3(time * 0.006, 0.0, time * 0.004)).r) * 0.004;
        float take = exp(-d * len); mist += light * (1.0 - take); light *= take;
      }
      float c = dot(dir, sun); vec3 glow = mist * (day * vec3(0.62, 0.68, 0.76) + sunny * vec3(1.5, 1.15, 0.75) * 0.5 * pow(max(c, 1e-4), 6.0));
      // Rays: walk towards the sun over the picture and count how much open bright sky lies on the way.
      if (sunAt.z > 0.0 && c > 0.55) {
        vec2 to = (sunAt.xy - vUv) / 26.0; to *= min(1.0, 0.03 / max(length(to), 1e-4)); vec2 at = vUv + to * noisy; float sum = 0.0, w = 1.0;
        for (int i = 0; i < 26; i++, at += to) {
          bool outside = at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0; // above the picture there is sky
          sum += w * (outside ? (at.y > 1.0 ? 0.6 : 0.0) : textureLod(tDepth, at, 0.0).r >= 0.99999 ? 0.25 + min(1.0, textureLod(tBright, at, 1.0).g) : 0.0); w *= 0.955;
        }
        glow += sunny * vec3(1.0, 0.82, 0.58) * sum / 15.0 * 0.38 * sunAt.z * smoothstep(0.55, 0.98, c);
      }
      // Headlights: add up what the air scatters where the view passes through each beam.
      for (int i = 0; i < ${NEAR}; i++) if (beam[i].z > 0.0) {
        vec3 ahead = vec3(sin(box[i].w), -0.03, cos(box[i].w)), lamp = box[i].xyz + vec3(ahead.x * beam[i].y, beam[i].x, ahead.z * beam[i].y);
        float mid = max(0.0, dot(lamp + ahead * 9.0 - eye, dir)), a = max(0.0, mid - 14.0), b = min(far, mid + 14.0), pace = (b - a) / 12.0, sum = 0.0; if (pace <= 0.0) continue;
        for (int k = 0; k < 12; k++) {
          vec3 q = eye + dir * (a + pace * (float(k) + noisy)) - lamp; float along = dot(q, ahead); if (along < 0.0) continue;
          float wide = 0.45 + along * 0.17, off = length(q - ahead * along) / wide; sum += exp(-2.5 * off * off) / (1.0 + along * along * 0.035) * smoothstep(0.0, 0.8, along);
        }
        glow += vec3(1.0, 0.90, 0.70) * beam[i].z * sum * pace * 0.05;
      }
      gl_FragColor = clamp(vec4(glow, light), 0.0, 10.0);
    }`);
  // Glow and the blue lines are soft, so a small picture of them is enough.
  const makeGlare = screen(shared, `varying vec2 vUv; uniform sampler2D tBright;
    vec3 safe3(vec3 c, float hi) { return vec3(c.r >= 0.0 && c.r <= hi ? c.r : (c.r > hi ? hi : 0.0), c.g >= 0.0 && c.g <= hi ? c.g : (c.g > hi ? hi : 0.0), c.b >= 0.0 && c.b <= hi ? c.b : (c.b > hi ? hi : 0.0)); }
    void main() {
      vec3 bloom = vec3(0.0), line = vec3(0.0);
      for (int i = 1; i <= 5; i++) bloom += safe3(textureLod(tBright, vUv, float(i)).rgb, 40.0);
      for (int i = 1; i <= 14; i++) { float o = float(i * i) * 0.0021, w = exp(-float(i) * 0.22), m = 1.0 + float(i) * 0.22; line += w * (safe3(textureLod(tBright, vUv + vec2(o, 0.0), m).rgb, 40.0) + safe3(textureLod(tBright, vUv - vec2(o, 0.0), m).rgb, 40.0)); }
      gl_FragColor = vec4(bloom * 0.035 + dot(line, vec3(0.3, 0.5, 0.2)) * vec3(0.25, 0.55, 1.0) * 0.028, 1.0);
    }`);
  // Is water in sight that the mirrored scene would show in? The picture is split into low, wide cells; a cell that is mostly water counts, a speck behind trees does not.
  const seek = screen(shared, `varying vec2 vUv; ${SPACE} uniform sampler2D tScene; uniform mat4 world; uniform float level, wet, snow;
    void main() {
      float n = 0.0, least = wet + snow > 0.0 ? 0.03 : 0.6; // on a dry day only open water, not the puddles
      for (int i = 0; i < 16; i++) { vec2 at = vUv + (vec2(i % 4, i / 4) - 1.5) / vec2(${CELLS[0] * 4}, ${CELLS[1] * 4}); if (1.0 - textureLod(tScene, at, 0.0).a > least && textureLod(tDepth, at, 0.0).r < 0.99999 && abs((world * vec4(place(at), 1.0)).y - level) < 1.2) n++; }
      if (n < 12.0) discard; gl_FragColor = vec4(1.0);
    }`);
  const lens = screen(shared, `varying vec2 vUv; ${SPACE} ${WAVE_SLOPE}
    uniform sampler2D tBlurred, tGlare, tAir, tSea, tCorners, tMirror; uniform mat4 world, view, mirrorAt; uniform vec3 sunAt; uniform float shade, level, mirrors;
    vec3 safe3(vec3 c, float hi) { return vec3(c.r >= 0.0 && c.r <= hi ? c.r : (c.r > hi ? hi : 0.0), c.g >= 0.0 && c.g <= hi ? c.g : (c.g > hi ? hi : 0.0), c.b >= 0.0 && c.b <= hi ? c.b : (c.b > hi ? hi : 0.0)); }
    vec3 scene(vec2 uv) { return safe3(textureLod(tBlurred, uv, 0.0).rgb, 60.0); }
    vec3 mirrored(vec2 uv, vec3 own, float amount) {
      vec3 p = place(uv), up = mat3(view) * vec3(0.0, 1.0, 0.0), n = cross(place(uv + vec2(2.0, 0.0) / size) - p, place(uv + vec2(0.0, 2.0) / size) - p);
      n = length(n) > 1e-9 ? normalize(n) : up; if (dot(n, up) < 0.85) n = up;
      float open = smoothstep(0.6, 0.9, amount); // open water has waves, puddles lie still
      if (open > 0.0) { vec2 s = waveAt(tSea, (world * vec4(p, 1.0)).xz).yz * open * 0.6; vec3 wn = n - mat3(view) * vec3(s.x, 0.0, s.y); n = length(wn) > 1e-6 ? normalize(wn) : up; }
      vec3 to = length(p) > 1e-6 ? normalize(p) : vec3(0.0, 0.0, -1.0), ray = reflect(to, n); if (dot(ray, up) < 0.0) ray = reflect(ray, up);
      float shine = 0.06 + 0.94 * pow(max(1.0 - clamp(dot(-to, n), 0.0, 1.0), 1e-4), 4.0);
      // The scene mirrored at the water also shows what is outside this picture.
      vec3 w = (world * vec4(p, 1.0)).xyz; float fits = mirrors * smoothstep(1.2, 0.4, abs(w.y - level));
      if (fits > 0.0) { vec4 m = mirrorAt * vec4(w, 1.0); if (m.w > 0.001) { vec2 bend = (mat3(world) * (n - up)).xz; own = mix(own, safe3(textureLod(tMirror, clamp(m.xy / m.w + bend * 0.12, 0.002, 0.998), 0.0).rgb, 60.0), fits * shine * smoothstep(0.0, 0.5, amount)); } }
      float t = 0.25 * (1.0 + 0.3 * dither(gl_FragCoord.xy)), last = 0.0; vec2 at = uv; bool hit = false, hidden = false;
      for (int i = 0; i < 32; i++) {
        vec3 q = p + ray * t; vec4 c = project * vec4(q, 1.0); at = c.xy / c.w * 0.5 + 0.5; if (c.w <= 0.0) return own; if (at != clamp(at, 0.0, 1.0)) break;
        float deep = place(at).z - q.z; if (deep > 0.02 && deep < 0.4 + t * 0.35) { hit = true; break; }
        hidden = deep > 0.02; last = t; t *= 1.21;
      }
      // A still puddle was drawn with the blue sky in it. Where something stands in front of the sky, that blue has to go.
      float still = (1.0 - fits) * (1.0 - open) * smoothstep(0.2, 0.5, amount); vec3 dull = vec3(min(own.r, min(own.g, own.b)));
      vec3 seen = own; float much = shine * smoothstep(0.0, 0.5, amount);
      if (hit) {
        for (int i = 0; i < 5; i++) { float m = (last + t) * 0.5; vec3 q = p + ray * m; vec4 c = project * vec4(q, 1.0); at = c.xy / c.w * 0.5 + 0.5; if (place(at).z > q.z + 0.02) t = m; else last = m; }
        float sure = 1.0 - smoothstep(0.1 + 0.03 * t, 0.4 + 0.12 * t, abs(place(at).z - (p + ray * t).z)); // a ray that slipped behind something mirrors nothing
        vec2 rim = smoothstep(0.0, 0.08, at) * smoothstep(1.0, 0.92, at); seen = mix(own, scene(at), much * rim.x * rim.y * sure);
      }
      if (still <= 0.0) return seen;
      if (!hit) return hidden ? mix(own, dull, still) : own;
      // Leaves in a still puddle would be specks: take four points around, but no sky, for the ray met something.
      vec4 sum = vec4(0.0); vec2 spread = min(0.0013 + 0.0006 * t, 0.003) * vec2(size.y / size.x, 1.0), rim = smoothstep(0.0, 0.08, at) * smoothstep(1.0, 0.92, at); float known = rim.x * rim.y;
      for (int i = 0; i < 4; i++) { vec2 near = at + spread * (i < 2 ? vec2(1.0, 0.4) : vec2(-0.4, 1.0)) * (i % 2 == 0 ? 1.0 : -1.0); if (textureLod(tDepth, near, 0.0).r < 0.99999) sum += vec4(scene(near), 1.0); }
      vec3 calm = mix(own, dull, known); if (sum.a > 0.0) calm = mix(calm, sum.rgb / sum.a, much * known);
      return mix(seen, calm, still);
    }
    void main() {
      // An anamorphic lens bends the picture a little, splits colours at the rim and draws bright spots out into blue lines.
      vec2 r = vUv - 0.5; float wide = size.x / size.y, far = dot(r * vec2(wide, 1.0), r * vec2(wide, 1.0)) / (0.25 * wide * wide + 0.25); vec2 uv = 0.5 + r * (0.985 + 0.015 * far);
      vec4 raw = textureLod(tBlurred, uv, 0.0); vec3 c = scene(uv); vec2 split = r * far * 0.0022;
      c.r = scene(uv + split).r; c.b = scene(uv - split).b;
      float amount = 1.0 - raw.a; if (amount > 0.03 && textureLod(tDepth, uv, 0.0).r < 0.99999) c = mirrored(uv, c, amount);
      if (shade > 0.0) { vec2 e = 1.0 / vec2(textureSize(tCorners, 0)), at = floor(uv / e + 0.5) * e; float open = 0.25 * (texture2D(tCorners, at + e).r + texture2D(tCorners, at - e).r + texture2D(tCorners, at + e * vec2(1.0, -1.0)).r + texture2D(tCorners, at + e * vec2(-1.0, 1.0)).r); c *= mix(1.0, open, shade * smoothstep(3.0, 1.0, max(c.r, c.g))); } // lamps and the sun stay bright
      vec2 px = 4.0 / size; vec4 a = 0.25 * (texture2D(tAir, uv + px * vec2(-1.0, -0.5)) + texture2D(tAir, uv + px * vec2(1.0, 0.5)) + texture2D(tAir, uv + px * vec2(-0.5, 1.0)) + texture2D(tAir, uv + px * vec2(0.5, -1.0))); c = c * a.a + safe3(a.rgb, 10.0);
      c += safe3(texture2D(tGlare, uv).rgb, 10.0);
      c *= 1.0 - 0.2 * far * far;
      // The look of film: a little more contrast and colour, warm light and cool shadows.
      c = safe3(c, 60.0);
      float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4); c = max(mix(vec3(l), c, 1.10), 0.0) * pow(max(l, 0.06) / 0.35, 0.10) * mix(vec3(0.95, 0.995, 1.06), vec3(1.06, 1.0, 0.92), smoothstep(0.03, 1.1, l));
      gl_FragColor = vec4(safe3(c, 60.0), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`);
  const size = shared.size.value, now = new THREE.Vector2(), p = new THREE.Vector3(), ahead = new THREE.Vector3(), eye = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), cut = new THREE.Vector4(), q = new THREE.Vector4(), last = new THREE.Vector3(), turned = new THREE.Quaternion(), seen = [];
  // Asks the graphics card now and then, without waiting for it: is water in sight? The answer comes a few frames later.
  const gl = renderer.getContext(); let query = null, found = true, fade = 1, pending = false;
  function lookForWater() {
    if (gl.isQuery(query)) { if (pending && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return; if (pending) found = !!gl.getQueryParameter(query, gl.QUERY_RESULT); pending = false; } else { query = gl.createQuery(); found = true; pending = false; } // a new one after the card was reset
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, query); seek.draw(renderer, cells); gl.endQuery(gl.ANY_SAMPLES_PASSED); pending = true;
  }
  // Draws the scene as seen from below the water's surface, without what is under it (the method of three.js' Reflector).
  function mirrored(scene, camera, level, hidden) {
    if (camera.position.y <= level + 0.05) return false;
    eye.position.set(camera.position.x, 2 * level - camera.position.y, camera.position.z); camera.getWorldDirection(ahead); ahead.y *= -1; eye.up.set(0, 1, 0).applyQuaternion(camera.quaternion); eye.up.y *= -1;
    eye.lookAt(p.copy(eye.position).add(ahead)); eye.updateMatrixWorld(); eye.projectionMatrix.copy(camera.projectionMatrix);
    shared.mirrorAt.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
    plane.set(p.set(0, 1, 0), 0.05 - level).applyMatrix4(eye.matrixWorldInverse); cut.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); const e = eye.projectionMatrix.elements;
    q.set((Math.sign(cut.x) + e[8]) / e[0], (Math.sign(cut.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); cut.multiplyScalar(2 / cut.dot(q)); e[2] = cut.x; e[6] = cut.y; e[10] = cut.z + 1; e[14] = cut.w;
    seen.length = hidden.length; for (let i = 0; i < hidden.length; i++) { seen[i] = hidden[i].visible; hidden[i].visible = false; }
    const auto = renderer.shadowMap.autoUpdate, prevRT = renderer.getRenderTarget(); renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(mirror); renderer.render(scene, eye); renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = auto; for (let i = 0; i < hidden.length; i++) hidden[i].visible = seen[i];
    return true;
  }
  return {
    target: picture, sunshine: 1, // how much of the sun comes through the weather
    rich: true, blur: true, water: null, hidden: [], dt: 0, // rich: with the costly effects; water: the height of the surface that mirrors, if any; hidden: not worth mirroring
    near(list) { // [{ x, y, z, yaw, slope, spec, light }], the player first
      for (let i = 0; i < NEAR; i++) { const v = list[i]; if (!v) { shared.box.value[i].set(0, -1e6, 0, 0); shared.beam.value[i].z = 0; continue; } const [, y, z] = v.spec.lamps[0]; shared.box.value[i].set(v.x, v.y - 0.3, v.z, v.yaw); shared.tilt.value[i].set(...v.slope); shared.half_.value[i].set(v.spec.wide / 2 + 0.2, v.spec.tall + 0.5, v.spec.long / 2 + 0.2); shared.beam.value[i].set(y + 0.3, z, v.light); }
    },
    dispose() {
      if (query && gl.isQuery(query)) { gl.deleteQuery(query); query = null; }
      for (const s of [pickBright, smear, darken, makeAir, makeGlare, seek, lens]) s.dispose?.();
      picture.depthTexture.dispose(); for (const t of [picture, bright, air, glare, cells, smooth, corners, mirror]) t.dispose();
    },
    draw(scene, camera) {
      renderer.getDrawingBufferSize(now);
      if (now.x <= 0 || now.y <= 0) return;
      if (!now.equals(size)) { size.copy(now); picture.setSize(now.x, now.y); for (const t of [bright, air, glare]) t.setSize(Math.ceil(now.x / 4), Math.ceil(now.y / 4)); }
      const w = this.rich ? size.x : 1, h = this.rich ? size.y : 1; smooth.setSize(this.blur ? w : 1, this.blur ? h : 1); corners.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); mirror.setSize(Math.ceil(w / 3), Math.ceil(h / 3)); // does nothing while the size stays
      renderer.setRenderTarget(picture); renderer.render(scene, camera); renderer.setRenderTarget(null);
      shared.project.value.copy(camera.projectionMatrix); shared.world.value.copy(camera.matrixWorld); shared.view.value.copy(camera.matrixWorldInverse);
      const water = this.rich && this.water !== null;
      if (this.rich && (water || !query)) { shared.level.value = this.water ?? 0; lookForWater(); } // the first time only to prepare the shader
      else if (pending && gl.isQuery(query) && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) { gl.getQueryParameter(query, gl.QUERY_RESULT); pending = false; }
      if (water) fade = THREE.MathUtils.clamp(fade + (found ? 0.1 : -0.1), 0, 1); else { found = true; fade = 1; }
      const reflected = water && fade > 0 && mirrored(scene, camera, this.water, this.hidden);
      shared.mirrors.value = reflected ? fade : 0;
      p.copy(sunDir).multiplyScalar(1000).add(camera.position).project(camera); const facing = camera.getWorldDirection(ahead).dot(sunDir);
      shared.sunAt.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, THREE.MathUtils.smoothstep(facing, 0.3, 0.75) * this.sunshine);
      shared.shade.value = this.rich ? 0.85 : 0; if (this.rich) darken.draw(renderer, corners);
      shared.much.value = this.dt && last.distanceTo(camera.position) < 8 ? Math.min(1, 0.011 / this.dt) : 0; // as if the shutter were open for 11 ms, at any frame rate
      const blur = this.rich && this.blur && shared.much.value > 0 && (!this.dt || last.distanceTo(camera.position) > 0.002 || turned.angleTo(camera.quaternion) > 0.0002); shared.tBlurred.value = blur ? smooth.texture : picture.texture;
      if (blur) smear.draw(renderer, smooth);
      last.copy(camera.position); turned.copy(camera.quaternion); shared.before.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      pickBright.draw(renderer, bright); makeAir.draw(renderer, air); makeGlare.draw(renderer, glare); lens.draw(renderer, null);
    },
  };
}
