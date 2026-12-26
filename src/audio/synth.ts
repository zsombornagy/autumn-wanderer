// Sounds made from nothing: noise and oscillators through filters, shaped by envelopes. No recordings. Each recipe plays into `out` at
// time t (seconds on the context's clock) and cleans up after itself; the soundscape decides what plays, when and where
import { RNG, sstep } from '../math.js';
import type { Footing } from '../world/parts.js';

export type Ctx = BaseAudioContext;

/** Seconds of noise, made once: white, pink (softer, like wind in leaves) and brown (deep, like rumble and surf) */
export interface Noise {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}
export function makeNoise(ctx: Ctx, seconds = 8): Noise {
  const n = Math.floor(ctx.sampleRate * seconds),
    over = Math.floor(ctx.sampleRate * 0.1),
    rng = new RNG(9),
    raw = () => new Float32Array(n + over),
    w = raw(),
    p = raw(),
    b = raw();
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    last = 0;
  for (let i = 0; i < n + over; i++) {
    const x = rng.f() * 2 - 1;
    w[i] = x;
    b0 = 0.99765 * b0 + x * 0.099046;
    b1 = 0.963 * b1 + x * 0.2965164;
    b2 = 0.57 * b2 + x * 1.0526913;
    p[i] = (b0 + b1 + b2 + x * 0.1848) * 0.2; // Kellet's pink filter
    last = (last + 0.02 * x) / 1.02;
    b[i] = last * 3.5;
  }
  // the loop must not be heard where it wraps: what comes after its end goes on over its beginning and fades out there, at equal power, so
  // there is neither a jump nor a dip
  const loop = (d: Float32Array) => {
    const out = ctx.createBuffer(1, n, ctx.sampleRate),
      o = out.getChannelData(0);
    o.set(d.subarray(0, n));
    for (let i = 0; i < over; i++) {
      const a = ((i / over) * Math.PI) / 2;
      o[i] = d[n + i] * Math.cos(a) + d[i] * Math.sin(a);
    }
    return out;
  };
  const white = loop(w),
    pink = loop(p),
    brown = loop(b);
  return { white, pink, brown };
}

/** A filter: the Biquad types this file uses, frequency and Q */
function filter(ctx: Ctx, type: BiquadFilterType, frequency: number, Q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = Q;
  return f;
}
/** A gain at value g */
export function gain(ctx: Ctx, g = 0) {
  const x = ctx.createGain();
  x.gain.value = g;
  return x;
}
/** A short piece of noise from a random place in the buffer */
function burst(ctx: Ctx, buf: AudioBuffer, t: number, len: number, rate = 1) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.playbackRate.value = rate;
  s.start(t, Math.random() * buf.duration);
  s.stop(t + len + 0.05);
  return s;
}
/** Wires a chain of nodes in order, returning the last */
function chain(...n: AudioNode[]) {
  for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]);
  return n[n.length - 1];
}
/** An envelope on a gain: up to peak in a, then down exponentially with time constant d */
function envelope(g: GainNode, t: number, peak: number, a: number, d: number) {
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.setTargetAtTime(0, t + a, d);
}

/** A looping bed of noise through a filter, for wind, rain and water. Its level and colour are steered every frame */
export class Bed {
  readonly level: GainNode;
  readonly tone: BiquadFilterNode;
  constructor(ctx: Ctx, buf: AudioBuffer, out: AudioNode, type: BiquadFilterType, frequency: number, Q = 0.7, rate = 1) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    this.tone = filter(ctx, type, frequency, Q);
    this.level = gain(ctx);
    chain(s, this.tone, this.level, out);
    s.start(0, Math.random() * buf.duration);
  }
  /** Glides to a level and a filter frequency over about tc seconds */
  set(t: number, level: number, frequency?: number, tc = 0.25) {
    this.level.gain.setTargetAtTime(level, t, tc);
    if (frequency !== undefined) this.tone.frequency.setTargetAtTime(frequency, t, tc);
  }
}

/** A foot going into water, `deep` 0 (a wet patch) .. 1 (wading): a dull plunge, the water closing behind it, its pitch falling, a few bubbles
 *  that each rise in pitch, and now and then some drops. All of it below about 1200 Hz: bright noise is what makes a splash tiring */
function wade(ctx: Ctx, out: AudioNode, noise: Noise, t: number, v: number, deep: number) {
  const r = Math.random,
    wash = (buf: AudioBuffer, u: number, from: number, to: number, Q: number, peak: number, a: number, d: number) => {
      const g = gain(ctx),
        f = filter(ctx, 'bandpass', from, Q);
      f.frequency.setValueAtTime(from, u);
      f.frequency.exponentialRampToValueAtTime(to, u + a + d * 2);
      envelope(g, u, peak * v, a, d);
      chain(burst(ctx, buf, u, a + d * 5), f, g, out);
    };
  wash(noise.brown, t, 320 + 120 * r(), 150, 0.7, 0.75 * deep, 0.012 + 0.01 * r(), 0.05 + 0.03 * r());
  wash(
    noise.pink,
    t + 0.015 + 0.02 * r(),
    650 + 450 * r(),
    330 + 120 * r(),
    0.8 + 0.5 * r(),
    0.42,
    0.02 + 0.03 * r(),
    0.05 + 0.07 * r() * deep,
  );
  if (r() < 0.6 * deep) wash(noise.pink, t + 0.12 + 0.08 * r(), 420 + 250 * r(), 300, 1, 0.16, 0.05, 0.08); // the water drawn along as it lifts
  for (let k = Math.floor(r() * (1 + 4 * deep)); k > 0; k--) {
    const o = ctx.createOscillator(),
      g = gain(ctx),
      u = t + 0.03 + r() * (0.08 + 0.16 * deep),
      hz = 260 + 520 * r() * r();
    o.frequency.setValueAtTime(hz, u);
    o.frequency.exponentialRampToValueAtTime(hz * (1.3 + 0.5 * r()), u + 0.05);
    envelope(g, u, (0.02 + 0.05 * r()) * v, 0.006, 0.014 + 0.012 * r());
    chain(o, g, out);
    o.start(u);
    o.stop(u + 0.2);
  }
}

/** A footstep. speed 0..1 (walk to run) makes it heavier; wet adds a splash */
export function step(ctx: Ctx, out: AudioNode, noise: Noise, t: number, on: Footing, loud: number, speed: number, wet: number) {
  // no two steps alike: each one a little louder or softer, brighter or duller, and a heel a moment before the toe now and then
  const r = Math.random,
    v = loud * (0.55 + 0.45 * speed) * (0.6 + 0.4 * r()),
    tone = 0.75 + 0.5 * r();
  const hit = (buf: AudioBuffer, type: BiquadFilterType, f: number, Q: number, peak: number, a: number, d: number, len = 0.25) => {
    const g = gain(ctx);
    envelope(g, t, peak * v, a, d);
    chain(burst(ctx, buf, t, len), filter(ctx, type, f * tone * (0.9 + 0.2 * r()), Q), g, out);
  };
  switch (on) {
    case 'grass':
      hit(noise.pink, 'bandpass', 2000, 0.6, 0.3, 0.015, 0.05);
      hit(noise.white, 'highpass', 5000, 0.5, 0.025, 0.02, 0.05);
      break;
    case 'path': {
      // packed earth and grit: a low, soft crunch under the sole, sometimes a heel then a toe, sometimes a scuff, a few small stones
      const heel = r() < 0.4 ? 0.025 + r() * 0.03 : 0,
        crunch = (u: number, k: number) => {
          const g = gain(ctx);
          envelope(g, u, 0.26 * v * k, 0.004 + r() * 0.006, 0.025 + r() * 0.02);
          chain(burst(ctx, noise.pink, u, 0.2), filter(ctx, 'bandpass', (650 + r() * 700) * tone, 0.6 + r() * 0.6), g, out);
        };
      hit(noise.brown, 'lowpass', 260, 0.5, 0.35, 0.005, 0.03);
      if (heel) crunch(t, 0.6);
      crunch(t + heel, 1);
      if (r() < 0.25) {
        const g = gain(ctx),
          u = t + heel + 0.03;
        envelope(g, u, 0.06 * v, 0.04, 0.05); // the sole dragging a little
        chain(burst(ctx, noise.pink, u, 0.25), filter(ctx, 'bandpass', 1100 + r() * 500, 0.7), g, out);
      }
      for (let k = Math.floor(r() * 4); k < 3; k++) {
        const g = gain(ctx),
          u = t + heel + 0.01 + r() * 0.07;
        envelope(g, u, (0.02 + 0.03 * r()) * v, 0.001, 0.006);
        chain(burst(ctx, noise.white, u, 0.03), filter(ctx, 'bandpass', 1800 + r() * 1600, 1.5), g, out);
      }
      break;
    }
    case 'wood': {
      // a soft sole on a floor of old boards over a hollow: a dry knock. Each board has a few low notes of its own, a little different at
      // every step and dead within a twentieth of a second, so it never rings; the heel, then the ball of the foot more softly
      const board = 0.85 + 0.35 * r(),
        knock = (u: number, k: number) => {
          for (const [f, a, d] of [
            [105, 0.095, 0.026],
            [188, 0.085, 0.018],
            [330, 0.055, 0.012],
            [560, 0.022, 0.008],
          ]) {
            const o = ctx.createOscillator(),
              g = gain(ctx),
              hz = f * board * (0.94 + 0.12 * r());
            o.frequency.setValueAtTime(hz * 1.25, u);
            o.frequency.exponentialRampToValueAtTime(hz, u + 0.018);
            envelope(g, u, a * v * k * (0.75 + 0.5 * r()), 0.003, d);
            chain(o, g, out);
            o.start(u);
            o.stop(u + 0.25);
          }
          const g = gain(ctx); // the sole itself, on the board
          envelope(g, u, 0.11 * v * k, 0.003, 0.012);
          chain(burst(ctx, noise.pink, u, 0.12), filter(ctx, 'bandpass', (520 + 300 * r()) * tone, 0.8), g, out);
        };
      knock(t, 1);
      if (speed < 0.6) knock(t + 0.055 + 0.03 * r(), 0.4);
      hit(noise.pink, 'bandpass', 1500, 0.6, 0.022, 0.02, 0.04); // a slight scuff
      if (r() < 0.08) {
        // now and then a board gives a little
        const g = gain(ctx),
          u = t + 0.05 + r() * 0.06;
        envelope(g, u, 0.03 * v, 0.03, 0.05);
        chain(burst(ctx, noise.pink, u, 0.2, 0.5), filter(ctx, 'bandpass', 420 + r() * 300, 5), g, out);
      }
      break;
    }
    case 'stone': {
      // a soft sole on hard flagstones: a short dull tap (nothing gives, so there is no crunch and the weight lands as a low knock, not a
      // thump), often a heel then the ball of the foot, and the faint grit of the sole sliding a little on the stone. No bright click
      const heel = r() < 0.5 ? 0.02 + r() * 0.025 : 0,
        tap = (u: number, k: number) => {
          const g = gain(ctx);
          envelope(g, u, 0.24 * v * k, 0.003, 0.011 + r() * 0.006);
          chain(burst(ctx, noise.pink, u, 0.12), filter(ctx, 'bandpass', (950 + r() * 500) * tone, 1.3), g, out);
          const b = gain(ctx);
          envelope(b, u, 0.3 * v * k, 0.003, 0.016);
          chain(burst(ctx, noise.brown, u, 0.12), filter(ctx, 'lowpass', 220, 0.8), b, out);
        };
      if (heel) tap(t, 0.7);
      tap(t + heel, 1);
      const g = gain(ctx),
        u = t + heel + 0.006;
      envelope(g, u, (0.03 + 0.03 * r()) * v, 0.006, 0.025 + r() * 0.03);
      chain(burst(ctx, noise.white, u, 0.15), filter(ctx, 'bandpass', (2600 + r() * 1200) * tone, 0.9), g, out);
      break;
    }
    case 'water':
      wade(ctx, out, noise, t, v, 1);
      break;
  }
  // on wet ground: a soft low squelch under the sole, not at every step, and no hiss
  if (wet > 0.3 && on !== 'water' && r() < 0.7) wade(ctx, out, noise, t + 0.01, v * (0.18 + 0.2 * r()) * wet, 0.35);
}

/** A landing after a jump or a fall, 0..1 */
export function thud(ctx: Ctx, out: AudioNode, noise: Noise, t: number, on: Footing, impact: number) {
  const g = gain(ctx);
  envelope(g, t, 0.8 * impact, 0.004, 0.09);
  chain(burst(ctx, noise.brown, t, 0.4), filter(ctx, 'lowpass', on === 'wood' ? 500 : 260), g, out);
  step(ctx, out, noise, t, on, 0.8 * impact, 1, 0);
}

/** Cloth snapping in the wind and air rushing past: gliding and falling. A bed, steered by speed */
export const rush = (ctx: Ctx, noise: Noise, out: AudioNode) => new Bed(ctx, noise.pink, out, 'bandpass', 600, 0.6);

/** A bird: a run of whistled notes, each a quick glide in pitch. Several kinds, chosen by seed */
export function bird(ctx: Ctx, out: AudioNode, t: number, seed: number, loud: number) {
  const r = new RNG(seed),
    kind = seed % 4,
    notes = 2 + Math.floor(r.f() * (kind === 2 ? 3 : 7)),
    base = 2400 + r.f() * 2600;
  const o = ctx.createOscillator(),
    g = gain(ctx);
  o.type = 'sine';
  chain(o, g, out);
  let u = t;
  for (let k = 0; k < notes; k++) {
    const len = kind === 0 ? 0.05 + r.f() * 0.05 : kind === 1 ? 0.12 + r.f() * 0.1 : kind === 2 ? 0.25 : 0.03,
      f0 = base * (0.8 + 0.4 * r.f()),
      f1 = f0 * (kind === 2 ? 0.7 : 0.7 + 0.8 * r.f());
    o.frequency.setValueAtTime(f0, u);
    o.frequency.exponentialRampToValueAtTime(f1, u + len);
    g.gain.setValueAtTime(0, u);
    g.gain.linearRampToValueAtTime(loud, u + len * 0.2);
    g.gain.linearRampToValueAtTime(0, u + len);
    u += len + (kind === 3 ? 0.02 : 0.04 + r.f() * 0.1);
  }
  o.start(t);
  o.stop(u + 0.05);
}

/** Crickets: a tone pulsed fast, in chirps; three of them out of step. Returns the level to steer */
export function crickets(ctx: Ctx, out: AudioNode) {
  const level = gain(ctx);
  level.connect(out);
  for (const [f, pulse, chirp, pan] of [
    [4300, 32, 2.1, -0.6],
    [4700, 38, 1.4, 0.5],
    [3900, 27, 2.9, 0.1],
  ]) {
    const o = ctx.createOscillator(),
      am = gain(ctx, 0.5),
      lfo = ctx.createOscillator(),
      depth = gain(ctx, 0.5),
      gate = gain(ctx, 0.5),
      slow = ctx.createOscillator(),
      sd = gain(ctx, 0.5),
      p = ctx.createStereoPanner();
    o.frequency.value = f;
    lfo.type = 'square';
    lfo.frequency.value = pulse;
    slow.type = 'square';
    slow.frequency.value = chirp;
    p.pan.value = pan;
    chain(lfo, depth);
    depth.connect(am.gain);
    chain(slow, sd);
    sd.connect(gate.gain); // 0..1 pulses, gated into chirps
    chain(o, am, gate, p, level);
    for (const x of [o, lfo, slow]) x.start();
  }
  return level;
}

/** A drop off a leaf or an eave: a tiny ping */
export function drip(ctx: Ctx, out: AudioNode, t: number, loud: number) {
  const o = ctx.createOscillator(),
    g = gain(ctx),
    f = 1400 + Math.random() * 2200;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.03);
  envelope(g, t, loud, 0.001, 0.012);
  chain(o, g, out);
  o.start(t);
  o.stop(t + 0.1);
}

/** Thunder from a strike distance metres away. Close, it tears: a rattle of cracks as the sound of the nearest part of the channel
 *  arrives, a deep boom, then a long roll; far away only the roll is left, low and slow to swell. The roll is several peaks, from the
 *  parts of the channel at different distances, with a slow irregular flutter on top, as real rumbles have (a quick one buzzes) */
export function thunder(ctx: Ctx, out: AudioNode, noise: Noise, t: number, distance: number, loud: number) {
  const near = 1 / (1 + distance / 900),
    r = new RNG(Math.floor(t * 1000) + 7),
    len = 5 + 5 * (1 - near) + r.f() * 3;
  if (near > 0.3) {
    // the tear: a ripping hiss of overlapping noise swells, quick then slower. Not clicks: those sound like a fault in the speakers
    const span = 0.25 + 0.5 * r.f(),
      top = (0.2 + 0.35 * near) * loud * sstep(0.3, 0.7, near);
    for (let u = 0; u < span; u += 0.03 + 0.07 * r.f() * (1 + (2 * u) / span)) {
      const g = gain(ctx),
        at = t + u;
      envelope(g, at, top * (0.4 + 0.6 * r.f()) * (1 - (0.6 * u) / span), 0.008 + 0.012 * r.f(), 0.05 + 0.08 * r.f());
      chain(burst(ctx, noise.pink, at, 0.5, 0.8 + 0.4 * r.f()), filter(ctx, 'bandpass', 600 + (1200 + 1500 * near) * r.f(), 0.8), g, out);
    }
  }
  if (near > 0.2) {
    // the boom under it
    const g = gain(ctx);
    envelope(g, t + 0.05, 1.1 * loud * sstep(0.2, 0.6, near), 0.03, 0.5);
    chain(burst(ctx, noise.brown, t, 3, 0.35), filter(ctx, 'lowpass', 70), g, out);
  }
  // the roll: an envelope of overlapping swells, times a flutter
  const N = 512,
    curve = new Float32Array(N),
    swells: [number, number, number, number][] = [[0.05 + 0.8 * (1 - near), 1, 0.08 + 0.5 * (1 - near), 0.8 + r.f()]];
  for (let k = 0, m = 2 + Math.floor(r.f() * 4); k < m; k++)
    swells.push([len * (0.12 + 0.55 * r.f()), 0.35 + 0.6 * r.f(), 0.15 + 0.4 * r.f(), 0.6 + 1.4 * r.f()]);
  const knots = Array.from({ length: Math.ceil(len * 3.5) + 3 }, () => r.f());
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * len;
    let v = 0;
    for (const [at, a, rise, fall] of swells) if (x > at) v += a * (1 - Math.exp(-(x - at) / rise)) * Math.exp(-(x - at) / fall);
    const f = x * 3.5,
      j = Math.floor(f),
      w = (1 - Math.cos((f - j) * Math.PI)) / 2,
      flutter = 0.7 + 0.6 * (knots[j] * (1 - w) + knots[j + 1] * w);
    curve[i] = v * flutter * loud * 0.8 * Math.min(1, (len - x) / 0.5);
  }
  curve[0] = 0;
  const g = gain(ctx),
    lp = filter(ctx, 'lowpass', 140 + 450 * near, 0.6),
    growl = gain(ctx, 0.35 * near);
  g.gain.setValueCurveAtTime(curve, t, len);
  lp.frequency.setTargetAtTime(90 + 120 * near, t + 0.5, len / 3);
  chain(burst(ctx, noise.brown, t, len, 0.5), lp, g, out);
  chain(burst(ctx, noise.pink, t, len, 0.6), filter(ctx, 'bandpass', 220 + 200 * near, 0.9), growl, g);
}

// Vowel formants (Hz) of a voice: a, e, i, o, u. Murmur filtered and quiet enough that no words are heard
const VOWELS = [
  [730, 1090, 2440],
  [530, 1840, 2480],
  [300, 2200, 2950],
  [570, 840, 2410],
  [440, 1020, 2240],
];
/** A villager saying something: syllables on a falling pitch, through three formant filters. pitch: Hz of the voice. greet: a greeting,
 *  four or five quick syllables that rise and then fall, as a friendly hello does */
export function murmur(ctx: Ctx, out: AudioNode, t: number, pitch: number, loud: number, seed: number, greet = false) {
  const r = new RNG(seed),
    syllables = greet ? 4 + Math.floor(r.f() * 2) : 2 + Math.floor(r.f() * 4),
    src = ctx.createOscillator(),
    g = gain(ctx),
    vib = ctx.createOscillator(),
    vd = gain(ctx, pitch * 0.02);
  src.type = 'sawtooth';
  vib.frequency.value = 5.5;
  chain(vib, vd);
  vd.connect(src.frequency);
  const bands = [0, 1, 2].map(i => {
    const f = filter(ctx, 'bandpass', VOWELS[0][i], [6, 9, 12][i]),
      a = gain(ctx, [1, 0.5, 0.2][i]);
    chain(src, f, a, g);
    return f;
  });
  const air = gain(ctx);
  chain(g, filter(ctx, 'lowpass', 2600), air, out);
  air.gain.value = loud;
  let u = t;
  src.frequency.setValueAtTime(pitch * (1.05 + 0.15 * r.f()), t);
  g.gain.setValueAtTime(0, t);
  for (let k = 0; k < syllables; k++) {
    const len = greet ? 0.09 + r.f() * 0.06 + (k === syllables - 1 ? 0.12 : 0) : 0.11 + r.f() * 0.14,
      v = VOWELS[Math.floor(r.f() * 5)],
      fall = greet ? 1.12 + 0.12 * Math.sin((k / (syllables - 1)) * Math.PI) - (0.2 * k) / syllables : 1 - (0.25 * k) / syllables,
      q = !greet && k === syllables - 1 && r.f() < 0.4 ? 1.25 : 1; // a question rises at the end
    bands.forEach((b, i) => b.frequency.linearRampToValueAtTime(v[i], u + len * 0.4));
    src.frequency.linearRampToValueAtTime(pitch * fall * q * (0.95 + 0.1 * r.f()), u + len);
    g.gain.linearRampToValueAtTime(0.5 + 0.5 * r.f(), u + len * 0.3);
    g.gain.linearRampToValueAtTime(0.05, u + len); // consonant dips between syllables
    u += len + (!greet && r.f() < 0.15 ? 0.12 : 0.02);
  }
  g.gain.linearRampToValueAtTime(0, u + 0.05);
  for (const x of [src, vib]) {
    x.start(t);
    x.stop(u + 0.1);
  }
  return u - t;
}
