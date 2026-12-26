// What the valley sounds like, from where the camera is: wind and rain beds that follow the weather (muffled while the wanderer is
// indoors, on the roof instead), water near the lake, birds by day and crickets by night, thunder after each flash (late by the distance),
// the footsteps of the wanderer and of the people near, on whatever they walk on, and the people murmuring as they pass. All of it is
// synthesised (synth.ts)
import { clamp, cross, len, norm, sstep, sub, vnoise, type Vec3 } from '../math.js';
import { Bed, bird, crickets, drip, gain, makeNoise, murmur, rush, step, thud, thunder, type Ctx, type Noise } from './synth.js';
import type { Character } from '../game/character.js';
import type { Game } from '../game/game.js';
import type { Strike } from '../game/environment.js';

/** How loud each part is, before the master volume */
export const MIX = {
  wind: 0.25,
  whistle: 0.08,
  leaves: 0.05,
  rain: 0.075,
  roof: 0.08,
  water: 0.3,
  rush: 0.1,
  crickets: 0.03,
  birds: 0.035,
  steps: 0.7,
  voices: 0.9,
  thunder: 0.75,
  drips: 0.05,
};
/** What the sound check can turn down by itself: the parts of the mix, with the steps told apart */
export const PARTS = [
  'steps',
  'landing',
  'room',
  'others',
  'voices',
  'wind',
  'whistle',
  'leaves',
  'rush',
  'rain',
  'roof',
  'drips',
  'thunder',
  'water',
  'birds',
  'crickets',
] as const;
export type Part = (typeof PARTS)[number];
/** Speed of sound, m/s */
const SOUND_SPEED = 343;
/** People further than this from the camera are not heard */
const HEARD = 16;

/** The master volume, into a compressor that keeps a loud moment (a near thunder) from clipping, out to the speakers */
export function master(c: Ctx, level: number) {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  comp.attack.value = 0.01; // not faster: a compressor that reacts within one wave of a deep boom bends the wave, and it rasps
  comp.release.value = 0.3;
  comp.connect(c.destination);
  const m = gain(c, level);
  m.connect(comp);
  return m;
}

export class Soundscape {
  /** the mix, which the test page can change part by part */
  readonly mix = { ...MIX };
  ctx: Ctx | null = null;
  private master!: GainNode;
  /** every part goes to the master through a volume of its own, 1 unless the sound check changes it, with a meter on it */
  private buses = new Map<Part, { out: GainNode; meter: AnalyserNode }>();
  private trim = new Map<Part, number>();
  private samples = new Float32Array(2048);
  private noise!: Noise;
  private wind!: Bed;
  private whistle!: Bed;
  private leaves!: Bed;
  private rain!: Bed;
  private roof!: Bed;
  private water!: Bed;
  private air!: Bed;
  private cricket!: GainNode;
  /** whether each foot was down last frame, per character; and whether it was in the air */
  private feet = new Map<Character, { planted: boolean[]; flying: boolean; at: number }>();
  private voices = new Map<Character, number>();
  /** no one starts speaking before this time (s, as update's now) */
  private hush = 0;
  /** when the last voice stops, and when each villager last greeted the wanderer */
  private speaking = 0;
  private greeted = new Map<Character, number>();
  private strike: Strike | null = null;
  private birdIn = 2;
  private dripIn = 1;
  private slow = 0;
  private shore = 0;
  private inside = 0;
  /** heard at all: on, unless the player turned it off (remembered) */
  muted = (() => {
    try {
      return localStorage.getItem('sound') === 'off';
    } catch {
      return false;
    }
  })();
  /** the menu is open: quieter */
  ducked = false;

  /** Starts the sound. Browsers only allow it in answer to a click or a key: call it from one. ctx: an offline context, for tests */
  start(ctx?: Ctx) {
    if (this.ctx) {
      if (this.ctx instanceof AudioContext && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const c = (this.ctx = ctx ?? new AudioContext({ latencyHint: 'playback' })),
      n = (this.noise = makeNoise(c));
    const m = (this.master = master(c, this.level()));
    for (const p of PARTS) {
      const out = gain(c, this.part(p)),
        meter = c.createAnalyser();
      out.connect(m);
      out.connect(meter);
      this.buses.set(p, { out, meter });
    }
    const to = (p: Part) => this.buses.get(p)!.out;
    this.wind = new Bed(c, n.brown, to('wind'), 'bandpass', 380, 0.5);
    this.whistle = new Bed(c, n.pink, to('whistle'), 'bandpass', 1100, 7);
    this.leaves = new Bed(c, n.pink, to('leaves'), 'bandpass', 1900, 0.6, 0.9);
    this.rain = new Bed(c, n.white, to('rain'), 'bandpass', 2600, 0.35);
    this.roof = new Bed(c, n.brown, to('roof'), 'lowpass', 420, 0.7, 1.3);
    this.water = new Bed(c, n.brown, to('water'), 'lowpass', 520, 0.6, 0.8);
    this.air = rush(c, n, to('rush'));
    this.cricket = crickets(c, to('crickets'));
  }
  /** The volume of one part, 1 as mixed */
  part(p: Part) {
    return this.trim.get(p) ?? 1;
  }
  setPart(p: Part, v: number) {
    this.trim.set(p, v);
    if (this.ctx) this.buses.get(p)!.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }
  /** How much of a part is heard at the moment, 0..1 (from -66 to -26 dB) */
  heard(p: Part) {
    const b = this.buses.get(p);
    if (!b || this.level() === 0) return 0;
    b.meter.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const x of this.samples) sum += x * x;
    return clamp((10 * Math.log10(sum / this.samples.length + 1e-12) + 66) / 40, 0, 1);
  }
  private level() {
    return this.muted ? 0 : this.ducked ? 0.35 : 0.9;
  }
  setMuted(on: boolean) {
    this.muted = on;
    try {
      localStorage.setItem('sound', on ? 'off' : 'on');
    } catch {
      /* private mode */
    }
    this.#master();
  }
  setDucked(on: boolean) {
    this.ducked = on;
    this.#master();
  }
  #master() {
    if (this.ctx) this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.15);
  }
  /** The page is hidden: stop the audio thread; and back */
  pause(on: boolean) {
    if (this.ctx instanceof AudioContext) void (on ? this.ctx.suspend() : this.ctx.resume());
  }

  /** Follows the game. now: the context's clock (offline rendering passes its own) */
  update(dt: number, g: Game, now = this.ctx?.currentTime ?? 0) {
    const c = this.ctx;
    if (!c) return;
    const { env, hero, world } = g,
      cam = g.camera.pos,
      right = norm(cross(g.camera.fwd, [0, 1, 0])),
      wx = env.now,
      t = now + 0.02;
    // a sound at p: quieter with distance, panned by direction; muffled by walls when only one of the two is indoors
    const spot = (part: Part, p: Vec3, ref = 4): AudioNode => {
      const d = sub(p, cam),
        dist = len(d),
        out = gain(c, ref / (ref + dist)),
        pan = c.createStereoPanner();
      pan.pan.value = dist > 0.5 ? clamp((d[0] * right[0] + d[2] * right[2]) / dist, -0.9, 0.9) : 0;
      out.connect(pan).connect(this.buses.get(part)!.out);
      return out;
    };

    // ---- the beds: every frame they glide towards what the weather, the place and the hour say. Slower things a few times a second
    if ((this.slow -= dt) <= 0) {
      this.slow = 0.15;
      this.shore = this.#shore(g);
    }
    // indoors or out by where the wanderer stands, not the camera (but on the tour, where there is only the camera): turning the view round
    // inside the pagoda swings the camera out through the wall, and the storm came and went with it. Eased over about a second, as stepping
    // through a doorway sounds
    this.inside += (+(g.touring ? world.indoors(cam) : hero.indoors) - this.inside) * Math.min(1, dt * 1.5);
    const inside = this.inside,
      out = 1 - 0.8 * inside,
      wind = wx.wind * env.gust,
      w = clamp(wind / 2.5, 0, 1), // gusts no louder than a full storm
      rain = wx.rain; // wind 1 calm .. 2.5 storm
    const day = 1 - env.night,
      dawn = sstep(5.2, 6.2, env.hour) * (1 - sstep(8, 9.5, env.hour));
    this.wind.set(t, this.mix.wind * (0.04 + 0.96 * w * w) * out, (180 + 420 * w) * (1 - 0.6 * inside));
    this.whistle.set(t, this.mix.whistle * sstep(0.6, 1.0, w) * out, 900 + 500 * w + 150 * Math.sin(now * 0.3));
    // leaves stir now and then, a breath of wind passing through, with silence between; closer together as the wind rises. A steady hiss
    // sounds like rain: so it swells and flutters, and in real rain it is left out
    const breath = sstep(0.25 - 0.45 * w, 0.75, vnoise(now * 0.22, 3, 7)),
      flutter = 0.6 + 0.4 * vnoise(now * 5, 11, 2) + 0.25 * vnoise(now * 11, 5, 8);
    this.leaves.set(t, this.mix.leaves * (0.2 + 0.8 * w * w) * breath * flutter * out * (1 - 0.9 * rain), 1500 + 900 * breath, 0.06);
    this.rain.set(t, this.mix.rain * rain * (1 - 0.85 * inside), 2600 - 1400 * inside);
    this.roof.set(t, this.mix.roof * rain * inside);
    this.water.set(t, this.mix.water * this.shore * (0.6 + 0.4 * w) * (0.75 + 0.25 * Math.sin(now * 0.9)) * out, 400 + 300 * w);
    // air rushing past: on the cape, and in a long fall, not in an ordinary jump
    const v = hero.gliding ? Math.hypot(hero.speed, hero.vy) : hero.flying ? Math.max(0, -hero.vy - 7) * 1.5 : 0;
    this.air.set(t, this.mix.rush * sstep(3, 9, v), 400 + 60 * v, 0.3);
    this.cricket.gain.setTargetAtTime(
      this.mix.crickets * sstep(0.3, 0.8, env.night) * (1 - sstep(0.1, 0.4, rain)) * (1 - 0.7 * inside) * (1 - 0.6 * sstep(1.2, 2.2, wind)),
      t,
      0.8,
    );

    // ---- birds by day, most at dawn, none in rain; drips after rain
    if ((this.birdIn -= dt) <= 0) {
      const rate = day * (1 - sstep(0.05, 0.3, rain)) * (1 - 0.6 * sstep(1.4, 2.4, wind)) * (1 + 2 * dawn) * out;
      this.birdIn = rate > 0.02 ? (0.6 + Math.random() * 4) / rate : 2;
      if (rate > 0.02) {
        const a = Math.random() * Math.PI * 2,
          r = 12 + Math.random() * 30;
        bird(
          c,
          spot('birds', [cam[0] + Math.cos(a) * r, cam[1] + 6, cam[2] + Math.sin(a) * r], 10),
          t,
          Math.floor(Math.random() * 1e6),
          this.mix.birds,
        );
      }
    }
    if ((this.dripIn -= dt) <= 0) {
      const rate = Math.max(env.wet * 0.6, rain) * (0.4 + inside);
      this.dripIn = rate > 0.05 ? (0.05 + Math.random() * 0.6) / rate : 1;
      if (rate > 0.05) {
        const a = Math.random() * Math.PI * 2,
          r = 1 + Math.random() * 6;
        drip(c, spot('drips', [cam[0] + Math.cos(a) * r, cam[1], cam[2] + Math.sin(a) * r]), t, this.mix.drips * (0.5 + Math.random()));
      }
    }

    // ---- thunder: once per strike, as late as the sound needs to arrive
    if (env.strike && env.strike !== this.strike) {
      const d = Math.hypot(env.strike.pos[0] - cam[0], env.strike.pos[2] - cam[2]);
      thunder(
        c,
        spot('thunder', [env.strike.pos[0], cam[1], env.strike.pos[2]], 1e6),
        this.noise,
        t + Math.min(d / SOUND_SPEED, 2.5) * 0.4, // the real delay would be seconds; kept short so that sound and flash belong together
        d,
        this.mix.thunder * (1 - 0.4 * inside),
      );
    }
    this.strike = env.strike;

    // ---- footsteps and landings: the wanderer, and the people near the camera. Murmurs as people pass each other or the wanderer
    const wet = Math.max(env.wet, rain);
    this.#feet(hero, c, t, part => spot(part, hero.pos, 9), world.footing.bind(world), wet, 1); // the wanderer is heard as if close by
    for (const p of g.people.walkers) {
      const d = Math.hypot(p.body.pos[0] - cam[0], p.body.pos[2] - cam[2]);
      if (d > HEARD || !p.near) {
        this.feet.delete(p.body);
        continue;
      }
      this.#feet(p.body, c, t, () => spot('others', p.body.pos, 3), world.footing.bind(world), wet, 0.6);
      // someone within a few steps: a word soon (a greeting), otherwise now and then
      const company = [hero, ...g.people.walkers.map(q => q.body)].some(
        o => o !== p.body && Math.hypot(o.pos[0] - p.body.pos[0], o.pos[2] - p.body.pos[2]) < 4,
      );
      const i = g.people.walkers.indexOf(p),
        mouth = (): [number, number, number] => [p.body.pos[0], p.body.pos[1] + 1.5, p.body.pos[2]];
      // coming up to someone: they say hello, once in a while each, whenever no one else is talking
      const hd = Math.hypot(hero.pos[0] - p.body.pos[0], hero.pos[2] - p.body.pos[2]);
      if (hd < 3.5 && now > this.speaking && now - (this.greeted.get(p.body) ?? -1e9) > 120 && p.body.pray < 0.5) {
        const len = murmur(
          c,
          spot('voices', mouth(), 3),
          t + 0.3,
          [105, 120, 140, 190, 215, 235][i % 6],
          this.mix.voices,
          i * 131 + Math.floor(now),
          true,
        );
        this.greeted.set(p.body, now);
        this.speaking = now + 0.3 + len;
        this.hush = this.speaking + 4;
        this.voices.set(p.body, Math.max(this.voices.get(p.body) ?? 0, 15));
        continue;
      }
      // now and then, never all the time: one voice at once in the whole valley, a few seconds of quiet after it
      let wait = (this.voices.get(p.body) ?? 5 + Math.random() * 15) - dt * (company ? 3 : 1);
      if (wait <= 0 && now < this.hush) wait = 1 + Math.random() * 3;
      else if (wait <= 0) {
        const praying = p.body.pray > 0.5,
          pitch = praying ? 95 : [105, 120, 140, 190, 215, 235][i % 6];
        if (company || praying || Math.random() < 0.1) {
          const len = murmur(c, spot('voices', mouth(), 3), t, pitch, this.mix.voices * (praying ? 0.6 : 1), i * 977 + Math.floor(now));
          wait = len + (company ? 12 + Math.random() * 20 : 20 + Math.random() * 30);
          this.speaking = now + len;
          this.hush = now + 5 + Math.random() * 10;
        } else wait = 10 + Math.random() * 15;
      }
      this.voices.set(p.body, wait);
    }
  }

  /** A step for each foot that has just come down, and a thud on landing */
  #feet(
    ch: Character,
    c: Ctx,
    t: number,
    spot: (part: Part) => AudioNode,
    footing: (x: number, z: number, y: number) => ReturnType<Game['world']['footing']>,
    wet: number,
    loud: number,
  ) {
    const last = this.feet.get(ch),
      on = footing(ch.pos[0], ch.pos[2], ch.pos[1]);
    let at = last?.at ?? 0;
    // under a roof the soles are dry, and the room answers, faintly
    const from = (part: Part) => {
      const out = spot(part);
      if (!ch.indoors) return out;
      const dry = gain(c, 1),
        walls = spot('room');
      dry.connect(out);
      for (const [s, k] of [
        [0.019, 0.2],
        [0.034, 0.13],
        [0.057, 0.08],
      ]) {
        const d = c.createDelay(0.1),
          f = c.createBiquadFilter(),
          g = gain(c, k);
        d.delayTime.value = s;
        f.type = 'lowpass';
        f.frequency.value = 900;
        dry.connect(d).connect(f).connect(g).connect(walls);
      }
      return dry;
    };
    if (last) {
      if (!last.flying)
        ch.planted.forEach((down, i) => {
          if (!down || last.planted[i] || t - at < 0.17) return; // turning on the spot, both feet can come down at once: one sound
          at = t;
          step(c, from('steps'), this.noise, t, on, this.mix.steps * loud, ch.run, ch.indoors ? 0 : wet);
        });
      if (last.flying && !ch.flying) thud(c, from('landing'), this.noise, t, on, this.mix.steps * loud * ch.impact);
    }
    this.feet.set(ch, { planted: [...ch.planted], flying: ch.flying, at });
  }
  /** 0..1: how near the lake's shore the camera is, from the land's height around it */
  #shore(g: Game) {
    const [x, , z] = g.camera.pos;
    let near = 0;
    for (const r of [4, 12, 30])
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        if (g.world.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < 0) near = Math.max(near, 1 - r / 40);
      }
    return near;
  }
}
