// Recordings (engine, tyres, crash) on top of sound that is made here: engines, tyres, wind, bumps, other vehicles and their horns.
import { clamp } from './sim.js';
const car = 'assets/sounds/engine.mp3';
const bike = 'assets/sounds/engine-motorcycle.mp3';
const tyres = 'assets/sounds/skid.mp3';
const crash = 'assets/sounds/impact.mp3';

const { abs, min, max, floor, hypot, sin, cos, tanh } = Math;
const VOICES = 4; // the nearest vehicles in traffic that can be heard
const HORNS = { scooter: [620], motorcycle: [560], rickshaw: [470, 480], truck: [185, 233, 277], bus: [208, 262] };

// The sound of one engine cycle: each cylinder fires as a sharp pulse that rings off, and no two are quite equal. That is what makes it an engine, not a buzz.
function cycle(ctx, cylinders) {
  const n = 256, real = new Float32Array(n), imag = new Float32Array(n), fires = Array.from({ length: cylinders }, (_, i) => ({ at: (i + (i % 2 ? 0.06 : 0) * (cylinders > 4 ? 1 : 0.4)) / cylinders, push: 1 - 0.22 * ((i * 7) % 5) / 5 }));
  for (let k = 1; k < n; k++) for (const { at, push } of fires) { const loud = push / (1 + (k / (cylinders * 3)) ** 1.5); real[k] += loud * cos(2 * Math.PI * k * at); imag[k] += loud * sin(2 * Math.PI * k * at); }
  return ctx.createPeriodicWave(real, imag);
}

export function makeAudio(ctx) {
  const out = ctx.createGain(), limit = ctx.createDynamicsCompressor(), master = ctx.createGain(), waves = new Map();
  master.gain.value = 0.7; Object.assign(limit.threshold, { value: -10 }); limit.ratio.value = 12; limit.attack.value = 0.003; limit.release.value = 0.2;
  const gain = (to, v = 0) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
  const last = ctx.createWaveShaper(); last.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 512 - 2, l = abs(x); return l < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * tanh((l - 0.7) / 0.28)); }); // rounds off what the compressor is too slow for, or a crash with siren and horn would crackle
  out.connect(limit).connect(master).connect(gain(last, 0.5)); last.connect(ctx.destination);
  const filter = (to, type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
  const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const noise = (to, rate = 1) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, Math.random() * 3); return s; };
  const hiss = (type, f, q) => { const g = gain(out), b = filter(g, type, f, q); noise(b); return { g: g.gain, f: b.frequency }; };
  const wave = n => { if (!waves.has(n)) waves.set(n, cycle(ctx, n)); return waves.get(n); };
  const set = (p, x, k = 0.05) => p.setTargetAtTime(x, ctx.currentTime, k);

  // The player's engine: the firing pulses, through the exhaust, with air rushing in when you press the pedal.
  const engine = gain(out), rough = ctx.createWaveShaper(), tone = filter(rough, 'lowpass', 800), osc = ctx.createOscillator(), body = filter(engine, 'peaking', 140, 1), intake = gain(engine), air = filter(intake, 'bandpass', 900, 0.8);
  body.gain.value = 6; rough.curve = Float32Array.from({ length: 513 }, (_, i) => tanh((i / 256 - 1) * 2.2)); rough.connect(body); osc.connect(tone); osc.start(); noise(air);
  const skid = hiss('bandpass', 950, 5), squeal = hiss('bandpass', 1450, 14), wind = hiss('lowpass', 500, 0.4), road = hiss('lowpass', 220, 0.5), gravel = hiss('bandpass', 420, 0.6), thud = hiss('lowpass', 160, 1), crunch = hiss('highpass', 1800, 0.5), town = hiss('lowpass', 260, 0.3), drops = hiss('bandpass', 2600, 0.35);
  const siren = gain(out), sirenPan = ctx.createStereoPanner(), sirenLow = filter(siren, 'lowpass', 1800), wail = ctx.createOscillator(), sweep = ctx.createOscillator(), swing = gain(wail.frequency, 330);
  siren.disconnect(); siren.connect(sirenLow); sirenLow.disconnect(); sirenLow.connect(sirenPan); sirenPan.connect(out);
  wail.type = 'triangle'; wail.frequency.value = 1000; sweep.frequency.value = 0.42; sweep.connect(swing); wail.connect(sirenLow); wail.start(); sweep.start();
  const others = Array.from({ length: VOICES }, () => { const pan = ctx.createStereoPanner(), g = gain(pan), low = filter(g, 'lowpass', 500), o = ctx.createOscillator(), hum = filter(gain(g, 0.5), 'bandpass', 600, 0.5); pan.connect(out); o.connect(low); o.start(); noise(hum); return { who: null, g: g.gain, pan: pan.pan, low: low.frequency, o, freeAt: 0 }; });

  // The recordings. Until they are decoded, or where a browser cannot, the sound made above does the whole job.
  const tapes = {};
  const decode = async url => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
    return ctx.decodeAudioData(await r.arrayBuffer());
  };
  async function tape(name, url) { // goes round without a click: all channels fade at the ends
    const b = await decode(url), sr = b.sampleRate, n = b.length, skip = min(floor(sr * 0.06), floor(n * 0.1)), f = min(floor(sr * 0.3), floor((n - skip * 2) * 0.4));
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const chData = b.getChannelData(ch);
      for (let i = 0; i < f; i++) { const k = i / f; chData[skip + i] = chData[skip + i] * Math.sqrt(k) + chData[n - skip - f + i] * Math.sqrt(1 - k); }
    }
    const g = gain(out), low = filter(g, 'lowpass', 6000), s = ctx.createBufferSource();
    Object.assign(s, { buffer: b, loop: true, loopStart: skip / sr, loopEnd: (n - skip - f) / sr }); s.connect(low); s.start(0, s.loopStart); tapes[name] = { g: g.gain, f: low.frequency, rate: s.playbackRate };
  }
  const ready = Promise.all([tape('car', car), tape('bike', bike), tape('tyres', tyres), decode(crash).then(b => { tapes.crash = b; })]).catch(e => console.warn('No recorded sounds:', e));
  const hitSound = (loud, rate) => { const s = ctx.createBufferSource(), g = gain(out, loud); s.buffer = tapes.crash; s.playbackRate.value = rate; s.connect(g); s.onended = () => { s.disconnect(); g.disconnect(); }; s.start(); };

  let honking = null, hitAt = -1, kind = 0, pitch = 900, gear = 1, dip = 0, load = 0, street = true, kerbAt = -1, stepAt = -1;
  const beep = (f, secs, loud, at = 0, type = 'sine') => {
    const g = gain(out), o = ctx.createOscillator(), t = ctx.currentTime + at;
    o.type = type; o.frequency.value = f; o.connect(g);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.01); g.gain.setValueAtTime(loud, t + secs * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + secs);
    o.onended = () => { o.disconnect(); g.disconnect(); };
    o.start(t); o.stop(t + secs + 0.02);
  };
  const puffThud = (loud, freq, decay) => {
    const t = ctx.currentTime, g = gain(out), f = filter(g, 'lowpass', freq, 0.9), s = ctx.createBufferSource();
    s.buffer = buf; s.connect(f);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.006); g.gain.setTargetAtTime(0, t + 0.008, decay);
    s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
    s.start(t, Math.random() * 2, decay * 6 + 0.05);
  };
  return {
    ctx, master, ready,
    knock(kg, v) { if (tapes.crash) hitSound(min(0.8, 0.1 + v * 0.02 + kg * 0.006), kg < 5 ? 2.1 : 1.5); }, // a cone sounds lighter than a bin
    slam(loud = 0.6) { // landing thud or vehicle door yank/close (no harsh crash MP3 for doors)
      puffThud(min(0.55, loud * 0.62), loud > 0.62 ? 220 : 185, loud > 0.62 ? 0.065 : 0.045);
    },
    door(open = true) {
      puffThud(open ? 0.24 : 0.34, open ? 480 : 210, open ? 0.03 : 0.04);
      if (!open) beep(140, 0.06, 0.08, 0.01, 'triangle');
    },
    footstep(onRoad = true, sprint = false, wet = 0) {
      const t = ctx.currentTime; if (t < stepAt + (sprint ? 0.16 : 0.24)) return; stepAt = t;
      const g = gain(out), f = filter(g, 'bandpass', (onRoad ? (wet > 0.2 ? 1200 : 420) : 780) + Math.random() * 140, onRoad ? 1.1 : 0.7), s = ctx.createBufferSource();
      s.buffer = buf; s.connect(f);
      const loud = (sprint ? 0.11 : 0.06) * (onRoad ? 1 : 1.25);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.005); g.gain.setTargetAtTime(0, t + 0.008, wet > 0.2 ? 0.035 : 0.022);
      s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
      s.start(t, Math.random() * 2, 0.14);
    },
    resetVehicle(spec, onRoad = true) {
      street = onRoad; gear = 1; dip = 0; load = 0;
      pitch = spec?.rpm?.[0] ?? 900;
      const t = ctx.currentTime;
      thud.g.cancelScheduledValues(t); thud.g.setTargetAtTime(0, t, 0.02);
      crunch.g.cancelScheduledValues(t); crunch.g.setTargetAtTime(0, t, 0.02);
    },
    rain(loud) { set(drops.g, loud * 0.07, 0.5); },
    siren(d, closing = 0, pan = 0) { // d: metres to the nearest police car; closing: relative speed towards it (m/s)
      set(siren.gain, d < 400 ? 0.16 / (1 + (d / 45) ** 1.5) : 0, 0.15);
      set(sirenLow.frequency, 450 + 1800 / (1 + d / 40), 0.12);
      set(sirenPan.pan, clamp(pan, -0.85, 0.85), 0.1);
      const dop = 1 + clamp(closing, -60, 60) / 340;
      set(wail.frequency, 1000 * dop, 0.08);
      set(swing.gain, 330 * dop, 0.08);
    },
    count: go => beep(go ? 1046 : 523, go ? 0.7 : 0.22, 0.22),
    finish: won => (won ? [523, 659, 784, 1046] : [523, 494, 440]).forEach((f, i) => beep(f, i === 3 ? 0.7 : 0.2, 0.16, i * 0.15, 'triangle')),
    horn(t, me, yaw) {
      const dx = t.x - me.x, dz = t.z - me.z, d = hypot(dx, dz), away = max(1, d / 12), pan = ctx.createStereoPanner(); pan.pan.value = clamp(-(dx * cos(yaw) - dz * sin(yaw)) / max(4, d), -0.8, 0.8); pan.connect(out);
      const g = gain(pan), low = filter(g, 'lowpass', 2200), at = ctx.currentTime, notes = HORNS[t.spec.id] ?? [415, 520]; let last;
      for (const f of notes) { last = ctx.createOscillator(); last.type = 'sawtooth'; last.frequency.value = f; last.connect(low); last.start(at); last.stop(at + 0.75); }
      for (const [a, b] of [[0, 0.16], [0.26, 0.6]]) { g.gain.setTargetAtTime(0.26 / notes.length / away, at + a, 0.01); g.gain.setTargetAtTime(0, at + b, 0.02); }
      last.onended = () => { pan.disconnect(); g.disconnect(); low.disconnect(); };
    },
    honk(spec) { // the player's own horn, for as long as it is pressed; without a vehicle it stops
      if (!!spec === !!honking) return;
      if (!spec) { const { g, low, all } = honking; g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); for (const o of all) o.stop(ctx.currentTime + 0.2); all[0].onended = () => { g.disconnect(); low.disconnect(); }; honking = null; return; }
      const g = gain(out), low = filter(g, 'lowpass', 2600), notes = HORNS[spec.id] ?? [415, 520]; g.gain.setTargetAtTime(0.26 / notes.length, ctx.currentTime, 0.01);
      honking = { g, low, all: notes.map(f => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(low); o.start(); return o; }) };
    },
    // drive: { gear, rpm } from drivetrain(); near: traffic and rivals as { x, z, yaw, v, spec }; wet: 0..1 road wetness
    update(dt, c, gas, drive, onRoad, near, yaw, wet = 0) {
      const { spec } = c, v = abs(c.vx), [idle, most] = spec.rpm;
      if (kind !== spec.cylinders) { kind = spec.cylinders; osc.setPeriodicWave(wave(kind)); }
      if (!c.isFoot && drive.gear !== gear) {
        const up = drive.gear > gear;
        dip = up ? 0.16 : 0.08;
        if (up && gas > 0.6 && (pitch - idle) / (most - idle) > 0.72 && spec.mass < 3000) {
          puffThud(0.14, 1800, 0.035);
        }
        gear = drive.gear;
      } // the driver lifts off to change gear
      dip = max(0, dip - dt); load += ((dip ? 0 : gas) - load) * min(1, dt * 12);
      const slipping = gas && v < 3 ? idle + (most - idle) * 0.35 : drive.rpm; pitch += (slipping - pitch) * min(1, dt * 11);
      const high = (pitch - idle) / (most - idle);
      const two = spec.lean || spec.id === 'rickshaw', slow = spec.mass > 5000 ? 0.6 : 1;
      if (c.isFoot) {
        for (const t of [tapes.car, tapes.bike, tapes.tyres]) if (t) set(t.g, 0);
        for (const g of [engine.gain, intake.gain, skid.g, squeal.g, wind.g, road.g, gravel.g]) set(g, 0);
        set(town.g, 0.08);
      } else {
        set(osc.frequency, pitch / 120, 0.02); set(tone.frequency, (300 + 1700 * high) * (0.55 + 0.9 * load) * (spec.cylinders < 3 ? 1.5 : 1)); // one turn of the cycle is two turns of the engine
        if (tapes.car) { set(tapes.car.g, !two ? 0.26 + 0.27 * load + 0.11 * high : 0); set(tapes.car.rate, (0.75 + 1.75 * high) * slow, 0.03); set(tapes.car.f, 900 + 5200 * (0.35 + 0.65 * load) * (0.3 + high)); }
        if (tapes.bike) { set(tapes.bike.g, two ? 0.26 + 0.27 * load + 0.11 * high : 0); set(tapes.bike.rate, (0.75 + 1.75 * high) * slow, 0.03); set(tapes.bike.f, 900 + 5200 * (0.35 + 0.65 * load) * (0.3 + high)); }
        const real = tapes.car && tapes.bike;
        set(engine.gain, (0.13 + 0.1 * load + 0.07 * high) * (real ? 0.4 : 1) * (spec.cylinders < 3 ? 1.25 : 1)); set(air.frequency, 500 + 1500 * high); set(intake.gain, 0.25 * load * high);
        const slide = clamp((c.slip - 0.13) * 2.5, 0, 0.5); const synth = tapes.tyres ? 0.15 : 1; if (tapes.tyres) { set(tapes.tyres.g, onRoad ? slide * 1.4 : 0); set(tapes.tyres.rate, 0.8 + min(0.45, v * 0.01)); }
        set(skid.g, onRoad ? slide * 0.9 * synth : 0); set(squeal.g, onRoad ? slide * synth * 0.5 * (spec.lean ? 0.5 : 1) : 0); set(squeal.f, 1300 + v * 12 + slide * 300);
        set(wind.g, min(0.3, v * v / 7000) * (spec.lean ? 1.5 : 1)); set(wind.f, 350 + v * 14); set(road.g, onRoad ? min(0.34, v * (0.011 + 0.007 * wet)) : 0); set(road.f, 220 + 680 * wet + min(300, v * 8 * wet)); set(gravel.g, onRoad ? 0 : min(0.45, v * 0.035)); set(town.g, 0.05);
        if (c.hit > 1.5 && tapes.crash && ctx.currentTime > hitAt + 0.15) { hitAt = ctx.currentTime; hitSound(min(1.1, c.hit * 0.12), 0.85 + Math.random() * 0.3); }
        if (c.hit > 1.5) for (const [n, loud, fade] of [[thud, 0.25, 0.09], [crunch, 0.06, 0.12]]) { const t = ctx.currentTime; n.g.cancelScheduledValues(t); n.g.setTargetAtTime(min(1.2, c.hit * loud), t, 0.004); n.g.setTargetAtTime(0, t + 0.012, fade); }
        if (onRoad !== street) { street = onRoad; const t = ctx.currentTime; if (v > 3 && t > kerbAt + 0.3) { kerbAt = t; for (const wait of [0, (spec.a + spec.b) / v]) { thud.g.setTargetAtTime(min(1.8, 0.7 + v * 0.05), t + wait, 0.004); thud.g.setTargetAtTime(0, t + wait + 0.015, 0.04); } } } // the kerb, front wheels and then the rear ones
      }

      const heard = near.map(t => ({ t, d: hypot(t.x - c.x, t.z - c.z) })).filter(o => o.d < 70).sort((a, b) => a.d - b.d).slice(0, VOICES);
      const now = ctx.currentTime;
      // A voice stays with its vehicle while that is near, or its sound would jump to another one.
      for (const o of others) if (o.who && !heard.some(h => h.t === o.who)) { o.who = null; o.freeAt = now + 0.25; set(o.g, 0, 0.08); }
      for (const { t } of heard) if (!others.some(o => o.who === t)) { const free = others.find(o => !o.who && now >= o.freeAt); if (free) { free.who = t; free.o.setPeriodicWave(wave(t.spec.cylinders)); } }
      for (const o of others) {
        const h = heard.find(h => h.t === o.who); if (!h) continue;
        const { t, d } = h, dx = (t.x - c.x) / max(d, 1), dz = (t.z - c.z) / max(d, 1), closing = (sin(c.yaw) * c.vx - sin(t.yaw) * t.v) * dx + (cos(c.yaw) * c.vx - cos(t.yaw) * t.v) * dz; // Doppler: higher while coming closer
        const [low, top] = t.spec.rpm, turning = low + (top - low) * 0.55 * min(1, t.v / (t.spec.top * 0.4));
        set(o.o.frequency, turning / 120 * (1 + clamp(closing, -60, 60) / 340), 0.06); set(o.low, 350 + 900 / (1 + d / 15)); set(o.g, 0.3 / (1 + (d / 7) ** 1.6) * (0.5 + min(0.5, t.v / 15))); set(o.pan, clamp(-(dx * cos(yaw) - dz * sin(yaw)), -0.8, 0.8));
      }
    },
  };
}
