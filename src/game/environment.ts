// Time of day, weather and lightning. Produces the key light that the renderer shadows and shades with
import { RNG, add, damp, dot, len, lerp, mad, mix3, mul, norm, sat, sstep, sub, vnoise, type Nums, type Vec2, type Vec3 } from '../math.js';

/** A weather and its strengths; the environment blends between them */
export interface Weather {
  name: string;
  overcast: number;
  rain: number;
  wind: number;
  fog: number;
  storm: number;
}
type Strength = Exclude<keyof Weather, 'name'>;
const STRENGTHS: Strength[] = ['overcast', 'rain', 'wind', 'fog', 'storm'];
/** What the environment needs to know about the camera */
export interface View {
  pos: Nums;
  fwd: Nums;
}

const W = (name: string, overcast: number, rain: number, wind: number, fog: number, storm: number): Weather => ({
  name,
  overcast,
  rain,
  wind,
  fog,
  storm,
});
export const WEATHER: Weather[] = [
  W('Clear', 0, 0, 1, 1, 0),
  W('Windy', 0.28, 0, 2.3, 0.8, 0),
  W('Rain', 0.9, 0.65, 1.2, 1.6, 0),
  W('Thunderstorm', 1, 1, 2.5, 1.8, 1),
];
/** How the weather moves on by itself: for each weather, how likely each next one is */
const NEXT = [
  [0, 0.45, 0.4, 0.15],
  [0.55, 0, 0.35, 0.1],
  [0.45, 0.25, 0, 0.3],
  [0.25, 0.25, 0.5, 0],
];
/** The hour of the opening view: the sun low over the lake. Night, as N goes to it */
export const GOLDEN_HOUR = 16.39,
  /** The hour a walk starts: a whole morning and afternoon ahead before it gets dark */
  MORNING = 8.5,
  NIGHT_HOUR = 4.6;
export const TIMES: [name: string, hour: number][] = [
  ['Golden hour', GOLDEN_HOUR],
  ['Dusk', 17.72],
  ['Night', NIGHT_HOUR],
  ['Dawn', 6.75],
  ['Midday', 12],
];
const day = (h: number) => h - 24 * Math.floor(h / 24);
/** A day while the clock runs, s: about seven minutes of daylight and three of night */
const DAY = 600;

/** One lightning strike: a fractal channel that is revealed downwards, flashes twice and fades */
export class Strike {
  static LIFE = 0.75;
  age = 0;
  /** segments for drawing: start xyz, start width, end xyz, brightness */
  readonly segments: number[] = [];
  constructor(
    readonly pos: Vec3,
    seed: number,
  ) {
    const rng = new RNG(seed);
    const channel = (a: Vec3, b: Vec3, rough: number, levels: number) => {
      let pts = [a, b],
        amp = len(sub(b, a)) * rough;
      for (let l = 0; l < levels; l++, amp *= 0.6) {
        const n: Vec3[] = [];
        for (let i = 0; i < pts.length - 1; i++) {
          const d = rng.dir(),
            k = amp * rng.r(0.35, 1);
          n.push(pts[i], add(mix3(pts[i], pts[i + 1], 0.5), [d[0] * k, d[1] * 0.35 * k, d[2] * k]));
        }
        n.push(pts[pts.length - 1]);
        pts = n;
      }
      return pts;
    };
    const put = (pts: Vec3[], w0: number, w1: number, br: number) => {
      for (let i = 0; i < pts.length - 1; i++) this.segments.push(...pts[i], lerp(w0, w1, i / (pts.length - 1)), ...pts[i + 1], br);
    };
    const main = channel(add(pos, [rng.r(-160, 160), 820, rng.r(-160, 160)]), pos, 0.17, 8);
    put(main, 0.34, 0.28, 1);
    for (let i = 0; i < 9; i++) {
      const k = Math.floor(rng.r(0.12, 0.8) * main.length),
        l = rng.r(60, 260) * (1 - (k / main.length) * 0.6),
        a = rng.r(0, 6.28);
      const br = channel(main[k], add(main[k], [Math.cos(a) * l * 0.8, -l * rng.r(0.5, 1), Math.sin(a) * l * 0.8]), 0.17, 5);
      put(br, 0.2, 0.07, 0.4);
      if (rng.f() < 0.6) {
        const m = br[br.length >> 1],
          b = rng.r(0, 6.28);
        put(channel(m, mad(m, [Math.cos(b) * 0.4, -0.5, Math.sin(b) * 0.4], l * 0.6), 0.18, 4), 0.11, 0.05, 0.22);
      }
    }
  }
  /** Stepped leader, return stroke, one weaker re-strike. Two pulses only: rapid strobing is unpleasant and unsafe */
  get intensity() {
    const a = this.age;
    return a < 0.05 ? 0.06 : Math.exp(-(a - 0.05) * 13) + (a > 0.2 ? 0.6 * Math.exp(-(a - 0.2) * 8) : 0);
  }
  get reveal() {
    return sat(this.age / 0.05);
  }
}

/** Latitude 38 degrees, early October. The horizon is turned so that the evening sun hangs over the lake */
export function sunAt(hour: number): Vec3 {
  const enu = (h: number): Vec3 => {
    const H = ((h - 12) * Math.PI) / 12,
      p = (38 * Math.PI) / 180,
      d = (-5 * Math.PI) / 180,
      { sin, cos } = Math;
    return [-cos(d) * sin(H), sin(p) * sin(d) + cos(p) * cos(d) * cos(H), cos(p) * sin(d) - sin(p) * cos(d) * cos(H)];
  };
  const r = enu(GOLDEN_HOUR),
    t = Math.atan2(-0.866, 0.5) - Math.atan2(-r[2], r[0]),
    s = enu(hour),
    c = Math.cos(t),
    n = Math.sin(t);
  return [s[0] * c + s[2] * n, s[1], s[0] * n - s[2] * c];
}
/** The same optical depth integral the sky lookup tables use */
function transmittance(d: Nums): Vec3 {
  const R0 = 6360,
    p: Vec3 = [0, R0 + 0.06, 0],
    b = dot(p, d),
    t = -b + Math.sqrt(Math.max(b * b - dot(p, p) + 6460 * 6460, 0)),
    od: Vec3 = [0, 0, 0],
    N = 64;
  for (let i = 0; i < N; i++) {
    const h = Math.max(0, len(mad(p, d, ((i + 0.5) * t) / N)) - R0),
      r = 1e-3 * Math.exp(-h / 8),
      m = (3.996e-3 + 4.4e-4) * 1.6 * Math.exp(-h / 1.2),
      o = 1e-3 * Math.max(0, 1 - Math.abs(h - 25) / 15);
    od[0] += ((5.802 * r + m + 0.65 * o) * t) / N;
    od[1] += ((13.558 * r + m + 1.881 * o) * t) / N;
    od[2] += ((33.1 * r + m + 0.085 * o) * t) / N;
  }
  return [Math.exp(-od[0]), Math.exp(-od[1]), Math.exp(-od[2])];
}

export class Environment {
  hour = MORNING;
  goal: number | null = null;
  rate = 0;
  index = 0;
  now: Weather = { ...WEATHER[0] };
  wet = 0;
  gust = 1;
  windDir = 0.35;
  rainOff: Vec3 = [0, 0, 0];
  leafOff: Vec2 = [0, 0];
  prevLeafOff: Vec2 = [0, 0];
  holdStorm = false;
  strike: Strike | null = null;
  timer = 3;
  rng = new RNG(77);
  t = 0;
  /** Seconds a whole day lasts while the clock runs by itself, 0 to stop it. Nights go by twice as fast as days */
  dayLength = DAY;
  /** Does the weather change by itself? Then how long until it does, s */
  autoWeather = true;
  weatherIn = 70;
  blend = 0.55;
  /** the clock and the weather hold still: the tour sets its own, and the menu pauses them */
  frozen = false;
  // worked out by derive()
  sunDir: Vec3 = [0, 1, 0];
  night = 0;
  /** How much more ground mist than the weather alone brings: thick around sunrise, some at dusk */
  mist = 1;
  moon: Vec3 = [0, 0, 0];
  /** the light that casts shadows: the sun, the moon or a lightning flash */
  keyDir: Vec3 = [0, 1, 0];
  keyColor: Vec3 = [0, 0, 0];
  flashColor: Vec3 = [0, 0, 0];
  flashIsKey = false;
  constructor() {
    this.derive([0, 0, 0]);
  }

  // ---- clock
  get clock() {
    const m = Math.floor(this.hour * 60 + 0.5) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
  setHour(h: number) {
    this.hour = day(h);
    this.goal = null;
  }
  shift(h: number) {
    this.setHour(this.hour + h);
  }
  /** Time lapse to the given hour, always forwards */
  goTo(h: number) {
    let d = h - this.hour;
    if (d <= 0.01) d += 24;
    this.goal = this.hour + d;
    this.rate = d / 5;
  }
  nextTime() {
    const cur = this.goal === null ? this.hour : day(this.goal),
      order = [...TIMES].sort((a, b) => a[1] - b[1]),
      n = order.find(t => t[1] > cur + 0.05) ?? order[0];
    this.goTo(n[1]);
    return n[0];
  }
  /** Stops or starts the clock */
  toggleClock() {
    this.dayLength = this.dayLength ? 0 : DAY;
    return this.dayLength ? 'The clock runs' : `The clock stands at ${this.clock}`;
  }
  toggleNight() {
    const n = this.night > 0.5;
    this.goTo(n ? GOLDEN_HOUR : NIGHT_HOUR);
    return n ? 'Golden hour' : 'Night';
  }

  // ---- weather
  nextWeather() {
    this.index = (this.index + 1) % WEATHER.length;
    this.blend = 0.55;
    this.weatherIn = this.rng.r(60, 120);
    return WEATHER[this.index].name;
  }
  setWeather(i: number) {
    this.index = i;
    this.blend = 0.55;
    this.now = { ...WEATHER[i] };
    this.wet = this.now.rain > 0 ? 1 : 0;
  }
  lightning(p: Vec3) {
    this.strike = new Strike(p, Math.floor(this.rng.f() * 0xffffff));
  }
  get wind(): Vec3 {
    const v = 3.4 * this.now.wind * this.gust;
    return [Math.cos(this.windDir) * v, 0, Math.sin(this.windDir) * v];
  }

  update(dt: number, camera: View, ground: (x: number, z: number) => number) {
    if (this.goal !== null) {
      this.hour += this.rate * dt;
      if (this.hour >= this.goal) this.setHour(this.goal);
    } else if (this.dayLength > 0 && !this.frozen)
      this.hour = day(this.hour + ((dt * (12.4 + 11.6 / 2)) / this.dayLength) * lerp(1, 2, this.night));
    // the weather drifts from one kind to another, slowly: a minute or two each, half a minute to turn
    if (this.autoWeather && !this.frozen && (this.weatherIn -= dt) <= 0) {
      let r = this.rng.f(),
        i = 0;
      const p = NEXT[this.index];
      while (i < p.length - 1 && (r -= p[i]) > 0) i++;
      this.index = i;
      this.blend = 0.08;
      this.weatherIn = WEATHER[i].storm > 0 ? this.rng.r(40, 70) : this.rng.r(60, 130);
    }
    const n = this.now,
      w = WEATHER[this.index],
      k = damp(this.blend, dt);
    for (const f of STRENGTHS) n[f] += (w[f] - n[f]) * k;
    n.name = w.name;
    this.wet = n.rain > 0.05 ? Math.min(1, this.wet + (n.rain * dt) / 7) : Math.max(0, this.wet - dt / 30);
    this.t += dt;
    this.gust = 1 + 0.3 * vnoise(this.t * 0.35, 1, 2) * Math.min(1.6, n.wind);
    const dx = Math.cos(this.windDir),
      dz = Math.sin(this.windDir),
      v = 3.4 * n.wind * this.gust,
      wrap = (x: number) => x - 240 * Math.floor(x / 240);
    this.prevLeafOff = this.leafOff;
    this.leafOff = [this.leafOff[0] + dx * n.wind * dt, this.leafOff[1] + dz * n.wind * dt];
    const wrap3 = (a: Vec3): Vec3 => [wrap(a[0]), wrap(a[1]), wrap(a[2])];
    this.rainOff = wrap3(add(this.rainOff, [dx * v * 0.85 * dt, -9.5 * dt, dz * v * 0.85 * dt]));
    if (this.strike && (this.strike.age += dt) > Strike.LIFE) this.strike = null;
    if (n.storm > 0.6 && !this.holdStorm && (this.timer -= dt) <= 0) {
      // strikes land in front of the camera, so that they are seen
      this.timer = this.rng.r(7, 16); // far enough apart that each rumble is over before the next flash
      const a = Math.atan2(camera.fwd[0], -camera.fwd[2]) + this.rng.r(-0.62, 0.62),
        r = this.rng.r(260, 900),
        x = camera.pos[0] + Math.sin(a) * r,
        z = camera.pos[2] - Math.cos(a) * r;
      this.lightning([x, Math.max(ground(x, z), 0), z]);
    }
    this.derive(camera.pos);
  }
  derive(cam: Nums) {
    const s = (this.sunDir = sunAt(this.hour));
    this.night = sstep(0.02, -0.16, s[1]);
    const h = this.hour;
    this.mist = 1 + 3.5 * sstep(4.5, 6.3, h) * sstep(9.2, 7, h) + 1.3 * sstep(17, 18.5, h) * sstep(23, 20, h);
    // a full moon stands opposite the sun, far brighter than the real one so that night stays readable
    this.moon = mul([0.55, 0.74, 1], 0.85 * sstep(0.02, -0.14, s[1]));
    const useSun = s[1] > -0.026,
      minY = 0.035;
    let k = useSun ? s : mul(s, -1);
    if (k[1] < minY) {
      const h = Math.hypot(k[0], k[2]),
        m = Math.sqrt(1 - minY * minY) / h;
      k = [k[0] * m, minY, k[2] * m];
    }
    this.keyDir = k;
    const tm = transmittance(mul(s, -1));
    let c: Vec3 = useSun
      ? mul(transmittance(s), 20 * sstep(-0.02, 0.03, s[1]))
      : [tm[0] * this.moon[0], tm[1] * this.moon[1], tm[2] * this.moon[2]];
    const ov = sstep(0.15, 0.9, this.now.overcast);
    this.keyColor = c = mul(mix3(c, mul([0.8, 0.93, 1], dot(c, [0.2, 0.7, 0.1])), ov), 1 - 0.965 * ov);
    this.flashColor = [0, 0, 0];
    this.flashIsKey = false;
    if (this.strike) {
      const d = sub(add(this.strike.pos, [0, 260, 0]), cam),
        near = 1 / (1 + (Math.hypot(d[0], d[2]) / 650) ** 2);
      this.flashColor = mul([0.72, 0.82, 1], this.strike.intensity * 7.5 * near * lerp(1, 0.35, this.night));
      if (this.flashColor[1] > c[1] * 1.2) {
        this.flashIsKey = true;
        this.keyDir = norm(d);
        this.keyColor = this.flashColor;
      }
    }
  }
}
