// Time of day, weather and lightning. Produces the key light that the renderer shadows and shades with
import { RNG, add, clamp, damp, dot, len, lerp, mad, mix3, mul, norm, sat, sstep, sub, vnoise } from './math.js';

const W = (name, overcast, rain, snow, wind, fog, storm) => ({ name, overcast, rain, snow, wind, fog, storm });
export const WEATHER = [
  W('Clear', 0, 0, 0, 1, 1, 0), W('Windy', 0.28, 0, 0, 2.3, 0.8, 0), W('Rain', 0.9, 0.65, 0, 1.2, 1.6, 0),
  W('Thunderstorm', 1, 1, 0, 2.5, 1.8, 1), W('Snow', 0.82, 0, 0.55, 0.7, 1.3, 0), W('Blizzard', 1, 0, 1, 2.7, 2.2, 0),
];
export const TIMES = [['Golden hour', 16.39], ['Dusk', 17.72], ['Night', 4.6], ['Dawn', 6.75], ['Midday', 12]];
const day = h => h - 24 * Math.floor(h / 24);

/** One lightning strike: a fractal channel that is revealed downwards, flashes twice and fades */
class Strike {
  static LIFE = 0.75;
  constructor(pos, seed) {
    this.pos = pos; this.age = 0; this.segments = [];
    const rng = new RNG(seed);
    const channel = (a, b, rough, levels) => {
      let pts = [a, b], amp = len(sub(b, a)) * rough;
      for (let l = 0; l < levels; l++, amp *= 0.6) {
        const n = [];
        for (let i = 0; i < pts.length - 1; i++) { const d = rng.dir(), k = amp * rng.r(0.35, 1); n.push(pts[i], add(mix3(pts[i], pts[i + 1], 0.5), [d[0] * k, d[1] * 0.35 * k, d[2] * k])); }
        n.push(pts[pts.length - 1]); pts = n;
      }
      return pts;
    };
    const put = (pts, w0, w1, br) => { for (let i = 0; i < pts.length - 1; i++) this.segments.push(...pts[i], lerp(w0, w1, i / (pts.length - 1)), ...pts[i + 1], br); };
    const main = channel(add(pos, [rng.r(-160, 160), 820, rng.r(-160, 160)]), pos, 0.17, 8); put(main, 0.34, 0.28, 1);
    for (let i = 0; i < 9; i++) {
      const k = Math.floor(rng.r(0.12, 0.8) * main.length), l = rng.r(60, 260) * (1 - k / main.length * 0.6), a = rng.r(0, 6.28);
      const br = channel(main[k], add(main[k], [Math.cos(a) * l * 0.8, -l * rng.r(0.5, 1), Math.sin(a) * l * 0.8]), 0.17, 5); put(br, 0.2, 0.07, 0.4);
      if (rng.f() < 0.6) { const m = br[br.length >> 1], b = rng.r(0, 6.28); put(channel(m, mad(m, [Math.cos(b) * 0.4, -0.5, Math.sin(b) * 0.4], l * 0.6), 0.18, 4), 0.11, 0.05, 0.22); }
    }
  }
  /** Stepped leader, return stroke, one weaker re-strike. Two pulses only: rapid strobing is unpleasant and unsafe */
  get intensity() { const a = this.age; return a < 0.05 ? 0.06 : Math.exp(-(a - 0.05) * 13) + (a > 0.2 ? 0.6 * Math.exp(-(a - 0.2) * 8) : 0); }
  get reveal() { return sat(this.age / 0.05); }
}

/** Latitude 38 degrees, early October. The horizon is turned so that the evening sun hangs over the lake */
export function sunAt(hour) {
  const enu = h => {
    const H = (h - 12) * Math.PI / 12, p = 38 * Math.PI / 180, d = -5 * Math.PI / 180, { sin, cos } = Math;
    return [-cos(d) * sin(H), sin(p) * sin(d) + cos(p) * cos(d) * cos(H), cos(p) * sin(d) - sin(p) * cos(d) * cos(H)];
  };
  const r = enu(16.39), t = Math.atan2(-0.866, 0.5) - Math.atan2(-r[2], r[0]), s = enu(hour), c = Math.cos(t), n = Math.sin(t);
  return [s[0] * c + s[2] * n, s[1], s[0] * n - s[2] * c];
}
/** The same optical depth integral the sky lookup tables use */
function transmittance(d) {
  const R0 = 6360, p = [0, R0 + 0.06, 0], b = dot(p, d), t = -b + Math.sqrt(Math.max(b * b - dot(p, p) + 6460 * 6460, 0)), od = [0, 0, 0], N = 64;
  for (let i = 0; i < N; i++) {
    const h = Math.max(0, len(mad(p, d, (i + 0.5) * t / N)) - R0), r = 1e-3 * Math.exp(-h / 8), m = (3.996e-3 + 4.4e-4) * 1.6 * Math.exp(-h / 1.2), o = 1e-3 * Math.max(0, 1 - Math.abs(h - 25) / 15);
    od[0] += (5.802 * r + m + 0.65 * o) * t / N; od[1] += (13.558 * r + m + 1.881 * o) * t / N; od[2] += (33.1 * r + m + 0.085 * o) * t / N;
  }
  return od.map(x => Math.exp(-x));
}

export class Environment {
  hour = 16.39; goal = null; rate = 0; index = 0; now = { ...WEATHER[0] }; snowCover = 0; wet = 0; gust = 1; windDir = 0.35;
  rainOff = [0, 0, 0]; snowOff = [0, 0, 0]; leafOff = [0, 0]; prevLeafOff = [0, 0];
  holdStorm = false; strike = null; timer = 3; rng = new RNG(77); t = 0;
  constructor() { this.derive([0, 0, 0]); }

  // ---- clock
  get clock() { const m = Math.floor(this.hour * 60 + 0.5) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  setHour(h) { this.hour = day(h); this.goal = null; }
  shift(h) { this.setHour(this.hour + h); }
  /** Time lapse to the given hour, always forwards */
  goTo(h) { let d = h - this.hour; if (d <= 0.01) d += 24; this.goal = this.hour + d; this.rate = d / 5; }
  nextTime() { const cur = this.goal === null ? this.hour : day(this.goal), order = [...TIMES].sort((a, b) => a[1] - b[1]), n = order.find(t => t[1] > cur + 0.05) ?? order[0]; this.goTo(n[1]); return n[0]; }
  toggleNight() { const n = this.night > 0.5; this.goTo(n ? 16.39 : 4.6); return n ? 'Golden hour' : 'Night'; }

  // ---- weather
  nextWeather() { this.index = (this.index + 1) % WEATHER.length; return WEATHER[this.index].name; }
  setWeather(i) { this.index = i; this.now = { ...WEATHER[i] }; this.snowCover = this.now.snow > 0 ? 1 : 0; this.wet = this.now.rain > 0 ? 1 : 0; }
  lightning(p) { this.strike = new Strike(p, Math.floor(this.rng.f() * 0xffffff)); }
  get wind() { const v = 3.4 * this.now.wind * this.gust; return [Math.cos(this.windDir) * v, 0, Math.sin(this.windDir) * v]; }

  update(dt, camera, ground) {
    if (this.goal !== null) { this.hour += this.rate * dt; if (this.hour >= this.goal) this.setHour(this.goal); }
    const n = this.now, w = WEATHER[this.index], k = damp(0.55, dt);
    for (const f of ['overcast', 'rain', 'snow', 'wind', 'fog', 'storm']) n[f] += (w[f] - n[f]) * k;
    n.name = w.name;
    this.snowCover = n.snow > 0.05 ? Math.min(1, this.snowCover + n.snow * dt / 14) : Math.max(0, this.snowCover - dt / (n.rain > 0.2 ? 9 : 18));
    this.wet = n.rain > 0.05 ? Math.min(1, this.wet + n.rain * dt / 7) : Math.max(0, this.wet - dt / 30);
    this.t += dt; this.gust = 1 + 0.3 * vnoise(this.t * 0.35, 1, 2) * Math.min(1.6, n.wind);
    const dx = Math.cos(this.windDir), dz = Math.sin(this.windDir), v = 3.4 * n.wind * this.gust, wrap = x => x - 240 * Math.floor(x / 240);
    this.prevLeafOff = this.leafOff; this.leafOff = [this.leafOff[0] + dx * n.wind * dt, this.leafOff[1] + dz * n.wind * dt];
    this.rainOff = add(this.rainOff, [dx * v * 0.85 * dt, -9.5 * dt, dz * v * 0.85 * dt]).map(wrap);
    this.snowOff = add(this.snowOff, [dx * v * 0.95 * dt, (-1.25 - 0.4 * n.wind) * dt, dz * v * 0.95 * dt]).map(wrap);
    if (this.strike && (this.strike.age += dt) > Strike.LIFE) this.strike = null;
    if (n.storm > 0.6 && !this.holdStorm && (this.timer -= dt) <= 0) {      // strikes land in front of the camera, so that they are seen
      this.timer = this.rng.r(3.5, 10);
      const a = Math.atan2(camera.fwd[0], -camera.fwd[2]) + this.rng.r(-0.62, 0.62), r = this.rng.r(260, 900), x = camera.pos[0] + Math.sin(a) * r, z = camera.pos[2] - Math.cos(a) * r;
      this.lightning([x, Math.max(ground(x, z), 0), z]);
    }
    this.derive(camera.pos);
  }
  derive(cam) {
    const s = this.sunDir = sunAt(this.hour); this.night = sstep(0.02, -0.16, s[1]);
    // a full moon stands opposite the sun, far brighter than the real one so that night stays readable
    this.moon = mul([0.55, 0.74, 1], 0.6 * sstep(0.02, -0.14, s[1]));
    const useSun = s[1] > -0.026, minY = 0.035;
    let k = useSun ? s : mul(s, -1);
    if (k[1] < minY) { const h = Math.hypot(k[0], k[2]), m = Math.sqrt(1 - minY * minY) / h; k = [k[0] * m, minY, k[2] * m]; }
    this.keyDir = k;
    let c = useSun ? mul(transmittance(s), 20 * sstep(-0.02, 0.03, s[1])) : transmittance(mul(s, -1)).map((x, i) => x * this.moon[i]);
    const ov = sstep(0.15, 0.9, this.now.overcast);
    this.keyColor = c = mul(mix3(c, mul([0.8, 0.93, 1], dot(c, [0.2, 0.7, 0.1])), ov), 1 - 0.965 * ov);
    this.flashColor = [0, 0, 0]; this.flashIsKey = false;
    if (this.strike) {
      const d = sub(add(this.strike.pos, [0, 260, 0]), cam), near = 1 / (1 + (Math.hypot(d[0], d[2]) / 650) ** 2);
      this.flashColor = mul([0.72, 0.82, 1], this.strike.intensity * 7.5 * near * lerp(1, 0.35, this.night));
      if (this.flashColor[1] > c[1] * 1.2) { this.flashIsKey = true; this.keyDir = norm(d); this.keyColor = this.flashColor; }
    }
  }
}
