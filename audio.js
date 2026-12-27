// All sound is made here, without recordings: engines, tyres, wind, bumps, other vehicles and their horns.
import { clamp } from './sim.js';

const { abs, min, max, hypot, sin, cos, tanh } = Math;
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
  out.connect(limit).connect(master).connect(ctx.destination);
  const gain = (to, v = 0) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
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
  const siren = gain(out), wail = ctx.createOscillator(), sweep = ctx.createOscillator(), swing = gain(wail.frequency, 330); wail.type = 'triangle'; wail.frequency.value = 1000; sweep.frequency.value = 0.42; sweep.connect(swing); wail.connect(siren); wail.start(); sweep.start();
  const others = Array.from({ length: VOICES }, () => { const pan = ctx.createStereoPanner(), g = gain(pan), low = filter(g, 'lowpass', 500), o = ctx.createOscillator(), hum = filter(gain(g, 0.5), 'bandpass', 600, 0.5); pan.connect(out); o.connect(low); o.start(); noise(hum); return { who: null, g: g.gain, pan: pan.pan, low: low.frequency, o }; });

  let kind = 0, pitch = 900, gear = 1, dip = 0, load = 0;
  const beep = (f, secs, loud, at = 0, type = 'sine') => { const g = gain(out), o = ctx.createOscillator(), t = ctx.currentTime + at; o.type = type; o.frequency.value = f; o.connect(g); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.01); g.gain.setValueAtTime(loud, t + secs * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + secs); o.start(t); o.stop(t + secs + 0.02); };
  return {
    ctx, master,
    rain(loud) { set(drops.g, loud * 0.07, 0.5); },
    siren(d) { set(siren.gain, d < 400 ? 0.16 / (1 + (d / 22) ** 1.5) : 0, 0.15); }, // d: metres to the nearest police car
    count: go => beep(go ? 1046 : 523, go ? 0.7 : 0.22, 0.22),
    finish: won => (won ? [523, 659, 784, 1046] : [523, 494, 440]).forEach((f, i) => beep(f, i === 3 ? 0.7 : 0.2, 0.16, i * 0.15, 'triangle')),
    horn(t, me, yaw) {
      const dx = t.x - me.x, dz = t.z - me.z, away = max(1, hypot(dx, dz) / 6), pan = ctx.createStereoPanner(); pan.pan.value = clamp(-(dx * cos(yaw) - dz * sin(yaw)) / max(4, away * 6), -0.8, 0.8); pan.connect(out);
      const g = gain(pan), low = filter(g, 'lowpass', 2200), at = ctx.currentTime, notes = HORNS[t.spec.id] ?? [415, 520]; let last;
      for (const f of notes) { last = ctx.createOscillator(); last.type = 'sawtooth'; last.frequency.value = f; last.connect(low); last.start(at); last.stop(at + 0.75); }
      for (const [a, b] of [[0, 0.16], [0.26, 0.6]]) { g.gain.setTargetAtTime(0.2 / notes.length / away, at + a, 0.01); g.gain.setTargetAtTime(0, at + b, 0.02); }
      last.onended = () => pan.disconnect();
    },
    // drive: { gear, rpm } from drivetrain(); near: traffic and rivals as { x, z, yaw, v, spec }
    update(dt, c, gas, drive, onRoad, near, yaw) {
      const { spec } = c, v = abs(c.vx), [idle, most] = spec.rpm;
      if (kind !== spec.cylinders) { kind = spec.cylinders; osc.setPeriodicWave(wave(kind)); }
      if (drive.gear !== gear) { dip = drive.gear > gear ? 0.16 : 0.08; gear = drive.gear; } // the driver lifts off to change gear
      dip = max(0, dip - dt); load += ((dip ? 0 : gas) - load) * min(1, dt * 12);
      const slipping = gas && v < 3 ? idle + (most - idle) * 0.35 : drive.rpm; pitch += (slipping - pitch) * min(1, dt * 11);
      const high = (pitch - idle) / (most - idle);
      set(osc.frequency, pitch / 120, 0.02); set(tone.frequency, (300 + 1700 * high) * (0.55 + 0.9 * load) * (spec.cylinders < 3 ? 1.5 : 1)); // one turn of the cycle is two turns of the engine
      set(engine.gain, (0.13 + 0.1 * load + 0.07 * high) * (spec.cylinders < 3 ? 1.25 : 1)); set(air.frequency, 500 + 1500 * high); set(intake.gain, 0.25 * load * high);
      const slide = clamp((c.slip - 0.13) * 2.5, 0, 0.5); set(skid.g, onRoad ? slide * 0.9 : 0); set(squeal.g, onRoad ? slide * 0.5 * (spec.lean ? 0.5 : 1) : 0); set(squeal.f, 1300 + v * 12 + slide * 300);
      set(wind.g, min(0.3, v * v / 7000) * (spec.lean ? 1.5 : 1)); set(wind.f, 350 + v * 14); set(road.g, onRoad ? min(0.3, v * 0.011) : 0); set(gravel.g, onRoad ? 0 : min(0.45, v * 0.035)); set(town.g, 0.05);
      if (c.hit > 1.5) for (const [n, loud, fade] of [[thud, 0.25, 0.09], [crunch, 0.06, 0.12]]) { const t = ctx.currentTime; n.g.cancelScheduledValues(t); n.g.setValueAtTime(min(1.2, c.hit * loud), t); n.g.setTargetAtTime(0, t, fade); }

      const heard = near.map(t => ({ t, d: hypot(t.x - c.x, t.z - c.z) })).filter(o => o.d < 70).sort((a, b) => a.d - b.d).slice(0, VOICES);
      // A voice stays with its vehicle while that is near, or its sound would jump to another one.
      for (const o of others) if (o.who && !heard.some(h => h.t === o.who)) { o.who = null; set(o.g, 0, 0.1); }
      for (const { t } of heard) if (!others.some(o => o.who === t)) { const free = others.find(o => !o.who); if (free) { free.who = t; free.o.setPeriodicWave(wave(t.spec.cylinders)); } }
      for (const o of others) {
        const h = heard.find(h => h.t === o.who); if (!h) continue;
        const { t, d } = h, dx = (t.x - c.x) / max(d, 1), dz = (t.z - c.z) / max(d, 1), closing = (sin(c.yaw) * c.vx - sin(t.yaw) * t.v) * dx + (cos(c.yaw) * c.vx - cos(t.yaw) * t.v) * dz; // Doppler: higher while coming closer
        const [low, top] = t.spec.rpm, turning = low + (top - low) * 0.55 * min(1, t.v / (t.spec.top * 0.4));
        set(o.o.frequency, turning / 120 * (1 + clamp(closing, -60, 60) / 340), 0.06); set(o.low, 350 + 900 / (1 + d / 15)); set(o.g, 0.3 / (1 + (d / 7) ** 1.6) * (0.5 + min(0.5, t.v / 15))); set(o.pan, clamp(-(dx * cos(yaw) - dz * sin(yaw)), -0.8, 0.8));
      }
    },
  };
}
