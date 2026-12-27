// The camera's side of the picture: reflections in water, mist, rays of light, glow and an anamorphic lens.
// The scene is drawn into a picture with a wide range of brightness first. Its alpha channel says how much each point mirrors: 1 is not at all.
import * as THREE from 'three';
import { clock, noise3, screen, WAVE_SLOPE } from './nature.js';

const SPACE = `uniform sampler2D tDepth; uniform mat4 unproject, project;
  vec3 place(vec2 uv) { vec4 p = unproject * vec4(vec3(uv, textureLod(tDepth, uv, 0.0).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
  float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

export function makeCinema(renderer, sunDir, sea) {
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) return null;
  const half = { type: THREE.HalfFloatType, depthBuffer: false };
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
  const bright = new THREE.WebGLRenderTarget(1, 1, { ...half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), air = new THREE.WebGLRenderTarget(1, 1, half);
  const shared = { tScene: { value: picture.texture }, tDepth: { value: picture.depthTexture }, unproject: { value: new THREE.Matrix4() }, project: { value: new THREE.Matrix4() }, world: { value: new THREE.Matrix4() }, view: { value: new THREE.Matrix4() },
    tBright: { value: bright.texture }, tAir: { value: air.texture }, tSea: { value: sea }, sun: { value: sunDir }, sunAt: { value: new THREE.Vector3() }, lumps: { value: noise3() }, time: clock, size: { value: new THREE.Vector2() } };
  // One broken pixel here would spread over the whole picture, so everything is limited first.
  const pickBright = screen(shared, `varying vec2 vUv; uniform sampler2D tScene; uniform vec2 size;
    vec3 take(vec2 d) { vec3 c = min(max(texture2D(tScene, vUv + d / size).rgb, 0.0), 40.0); float l = max(c.r, max(c.g, c.b)); return c * smoothstep(2.6, 6.0, l) / (1.0 + l * 0.06); }
    void main() { gl_FragColor = vec4((take(vec2(-1.0)) + take(vec2(1.0)) + take(vec2(1.0, -1.0)) + take(vec2(-1.0, 1.0))) * 0.25, 1.0); }`);
  const makeAir = screen(shared, `precision highp sampler3D; varying vec2 vUv; ${SPACE}
    uniform sampler2D tBright; uniform sampler3D lumps; uniform mat4 world; uniform vec3 sun, sunAt; uniform float time;
    void main() {
      vec3 p = place(vUv); float far = length(p), noisy = dither(gl_FragCoord.xy); vec3 dir = mat3(world) * (p / far), eye = world[3].xyz;
      // Mist near the ground: walk along the view and add up what it hides and how much sun it catches.
      float len = min(far, 240.0) / 14.0, t = len * noisy, light = 1.0, mist = 0.0;
      for (int i = 0; i < 14; i++, t += len) {
        vec3 q = eye + dir * t; float d = exp(-max(q.y - eye.y + 2.0, 0.0) / 5.0) * smoothstep(0.30, 0.62, texture(lumps, q * vec3(0.011, 0.05, 0.011) + vec3(time * 0.006, 0.0, time * 0.004)).r) * 0.004;
        float take = exp(-d * len); mist += light * (1.0 - take); light *= take;
      }
      float c = dot(dir, sun); vec3 glow = mist * (vec3(0.62, 0.68, 0.76) + vec3(1.5, 1.15, 0.75) * 0.5 * pow(max(c, 0.0), 6.0));
      // Rays: walk towards the sun over the picture and count how much open bright sky lies on the way.
      if (sunAt.z > 0.0) {
        vec2 to = (sunAt.xy - vUv) / 26.0; to *= min(1.0, 0.03 / max(length(to), 1e-4)); vec2 at = vUv + to * noisy; float sum = 0.0, w = 1.0;
        for (int i = 0; i < 26; i++, at += to) {
          bool outside = at.x < 0.0 || at.x > 1.0 || at.y > 1.0; // above the picture there is sky
          sum += w * (outside ? 0.6 : textureLod(tDepth, at, 0.0).r >= 0.99999 ? 0.25 + min(1.0, textureLod(tBright, at, 1.0).g) : 0.0); w *= 0.955;
        }
        glow += vec3(1.0, 0.82, 0.58) * sum / 15.0 * 0.38 * sunAt.z * smoothstep(0.55, 0.98, c);
      }
      gl_FragColor = clamp(vec4(glow, light), 0.0, 10.0);
    }`);
  const lens = screen(shared, `varying vec2 vUv; ${SPACE} ${WAVE_SLOPE}
    uniform sampler2D tScene, tBright, tAir, tSea; uniform mat4 world, view; uniform vec2 size; uniform vec3 sunAt;
    vec3 scene(vec2 uv) { return min(max(textureLod(tScene, uv, 0.0).rgb, 0.0), 60.0); }
    vec3 mirrored(vec2 uv, vec3 own, float amount) {
      vec3 p = place(uv), up = mat3(view) * vec3(0.0, 1.0, 0.0), n = cross(place(uv + vec2(2.0, 0.0) / size) - p, place(uv + vec2(0.0, 2.0) / size) - p);
      n = length(n) > 1e-9 ? normalize(n) : up; if (dot(n, up) < 0.85) n = up;
      float open = smoothstep(0.6, 0.9, amount); // open water has waves, puddles lie still
      if (open > 0.0) { vec2 s = waveAt(tSea, (world * vec4(p, 1.0)).xz).yz * open * 0.6; n = normalize(n - mat3(view) * vec3(s.x, 0.0, s.y)); }
      vec3 to = normalize(p), ray = reflect(to, n); if (dot(ray, up) < 0.0) ray = reflect(ray, up);
      float t = 0.25 * (1.0 + 0.3 * dither(gl_FragCoord.xy)), last = 0.0; vec2 at = uv; bool hit = false;
      for (int i = 0; i < 32; i++) {
        vec3 q = p + ray * t; vec4 c = project * vec4(q, 1.0); at = c.xy / c.w * 0.5 + 0.5; if (c.w <= 0.0 || at != clamp(at, 0.0, 1.0)) break;
        float deep = place(at).z - q.z; if (deep > 0.02 && deep < 0.4 + t * 0.35) { hit = true; break; }
        last = t; t *= 1.21;
      }
      if (!hit) return own;
      for (int i = 0; i < 5; i++) { float m = (last + t) * 0.5; vec3 q = p + ray * m; vec4 c = project * vec4(q, 1.0); at = c.xy / c.w * 0.5 + 0.5; if (place(at).z > q.z + 0.02) t = m; else last = m; }
      float sure = 1.0 - smoothstep(0.1 + 0.03 * t, 0.4 + 0.12 * t, abs(place(at).z - (p + ray * t).z)); // a ray that slipped behind something mirrors nothing
      vec2 rim = smoothstep(0.0, 0.08, at) * smoothstep(1.0, 0.92, at);
      float shine = 0.06 + 0.94 * pow(1.0 - clamp(dot(-to, n), 0.0, 1.0), 4.0);
      return mix(own, scene(at), shine * rim.x * rim.y * sure * smoothstep(0.0, 0.5, amount));
    }
    void main() {
      // An anamorphic lens bends the picture a little, splits colours at the rim and draws bright spots out into blue lines.
      vec2 r = vUv - 0.5; float wide = size.x / size.y, far = dot(r * vec2(wide, 1.0), r * vec2(wide, 1.0)) / (0.25 * wide * wide + 0.25); vec2 uv = 0.5 + r * (0.985 + 0.015 * far);
      vec4 raw = textureLod(tScene, uv, 0.0); vec3 c = scene(uv); vec2 split = r * far * 0.0022;
      c.r = scene(uv + split).r; c.b = scene(uv - split).b;
      float amount = 1.0 - raw.a; if (amount > 0.03 && textureLod(tDepth, uv, 0.0).r < 0.99999) c = mirrored(uv, c, amount);
      vec2 px = 4.0 / size; vec4 a = 0.25 * (texture2D(tAir, uv + px * vec2(-1.0, -0.5)) + texture2D(tAir, uv + px * vec2(1.0, 0.5)) + texture2D(tAir, uv + px * vec2(-0.5, 1.0)) + texture2D(tAir, uv + px * vec2(0.5, -1.0))); c = c * a.a + a.rgb;
      vec3 bloom = vec3(0.0), line = vec3(0.0);
      for (int i = 1; i <= 5; i++) bloom += textureLod(tBright, uv, float(i)).rgb;
      for (int i = 1; i <= 14; i++) { float o = float(i * i) * 0.0021, w = exp(-float(i) * 0.22), m = 1.0 + float(i) * 0.22; line += w * (textureLod(tBright, uv + vec2(o, 0.0), m).rgb + textureLod(tBright, uv - vec2(o, 0.0), m).rgb); }
      c += bloom * 0.035 + dot(line, vec3(0.3, 0.5, 0.2)) * vec3(0.25, 0.55, 1.0) * 0.028;
      c *= 1.0 - 0.2 * far * far;
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`);
  const size = shared.size.value, now = new THREE.Vector2(), p = new THREE.Vector3(), ahead = new THREE.Vector3();
  return {
    target: picture, sunshine: 1, // how much of the sun comes through the weather
    dispose() { picture.depthTexture.dispose(); for (const t of [picture, bright, air]) t.dispose(); },
    draw(scene, camera) {
      renderer.getDrawingBufferSize(now);
      if (!now.equals(size)) { size.copy(now); picture.setSize(now.x, now.y); for (const t of [bright, air]) t.setSize(Math.ceil(now.x / 4), Math.ceil(now.y / 4)); }
      renderer.setRenderTarget(picture); renderer.render(scene, camera); renderer.setRenderTarget(null);
      shared.unproject.value.copy(camera.projectionMatrixInverse); shared.project.value.copy(camera.projectionMatrix); shared.world.value.copy(camera.matrixWorld); shared.view.value.copy(camera.matrixWorldInverse);
      p.copy(sunDir).multiplyScalar(1000).add(camera.position).project(camera); const facing = camera.getWorldDirection(ahead).dot(sunDir);
      shared.sunAt.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, THREE.MathUtils.smoothstep(facing, 0.3, 0.75) * this.sunshine);
      pickBright.draw(renderer, bright); makeAir.draw(renderer, air); lens.draw(renderer, null);
    },
  };
}
