// The frame rate, seen and set while playing (X): a graph of the last frames, how even they come, and what may be changed about it
import { Frames, type Limit, type Pace } from './pace.js';

/** What the panel can change besides the pace */
export interface Pictures {
  /** the shares of the full resolution to choose from, and the chosen one: null while it is found automatically */
  readonly scales: number[];
  scale: number | null;
  /** the scale just now */
  readonly now: number;
}
const LIMITS: Limit[] = ['auto', 30, 40, 60, 0],
  KEPT = 'pace',
  /** the top of the graph, ms */
  TOP = 60;
const next = <T>(list: T[], now: T, by: number) => list[Math.min(Math.max(list.indexOf(now) + by, 0), list.length - 1)];

export class PacePanel {
  private at = 0;
  private drawn = 0;
  private readonly rows: { row: HTMLElement; level: HTMLElement; show: () => string; turn: (by: number) => void }[] = [];
  private readonly graph = document.createElement('canvas');
  private readonly sums: HTMLElement;

  constructor(
    private readonly box: HTMLElement,
    private readonly pace: Pace,
    private readonly frames: Frames,
    private readonly pictures: Pictures,
  ) {
    this.#load();
    const el = (tag: string, cls: string, text = '', into: HTMLElement = box) => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      into.append(e);
      return e;
    };
    el('b', '', 'Frame rate');
    this.graph.setAttribute('role', 'img');
    this.graph.setAttribute('aria-label', 'How long each of the last frames took');
    box.append(this.graph);
    this.sums = el('span', 'note');
    const add = (name: string, show: () => string, turn: (by: number) => void) => {
      const i = this.rows.length,
        row = el('div', 'part'),
        b = el('button', 'name', name, row);
      b.onclick = () => {
        this.at = i;
        this.#show();
      };
      b.onpointerdown = e => e.preventDefault();
      this.rows.push({ row, level: el('span', 'level', '', row), show, turn });
    };
    add(
      'Frames a second',
      () => (pace.limit === 'auto' ? 'steady (automatic)' : pace.limit ? `at most ${pace.limit}` : 'no limit'),
      by => (pace.limit = next(LIMITS, pace.limit, by)),
    );
    add(
      'Wait for the graphics card',
      () => (pace.wait ? 'yes' : 'no'),
      () => (pace.wait = !pace.wait),
    );
    const scales = [null, ...pictures.scales];
    add(
      'Resolution',
      () => (pictures.scale === null ? `automatic (${Math.round(pictures.now * 100)}%)` : `${Math.round(pictures.scale * 100)}%`),
      by => (pictures.scale = next(scales, pictures.scale, by)),
    );
    el('span', 'help', '↑ ↓ choose · ← → change · Backspace start values · X close');
    el('span', 'help', 'Vsync is always on: a browser shows whole frames only, in step with the screen, and a page cannot turn that off.');
    this.#show();
  }
  get open() {
    return !this.box.hidden;
  }
  toggle(on = !this.open) {
    this.box.hidden = !on;
    this.drawn = 0;
  }
  /** A key while the panel is open; true if it was for the panel */
  key(code: string): boolean {
    if (!this.open) return false;
    const n = this.rows.length;
    if (code === 'ArrowUp' || code === 'ArrowDown') this.at = (this.at + (code === 'ArrowDown' ? 1 : n - 1)) % n;
    else if (code === 'ArrowLeft' || code === 'ArrowRight') this.rows[this.at].turn(code === 'ArrowRight' ? 1 : -1);
    else if (code === 'Backspace') {
      this.pace.limit = 'auto';
      this.pace.wait = true;
      this.pictures.scale = null;
    } else return false;
    this.#show();
    this.#keep();
    return true;
  }
  /** After each frame; draws a few times a second, or the graph would cost what it measures */
  update(now: number) {
    if (!this.open || now - this.drawn < 200) return;
    this.drawn = now;
    this.#show();
    this.sums.textContent = this.text();
    const c = this.graph,
      dpr = Math.min(devicePixelRatio || 1, 2),
      w = Math.round(c.clientWidth * dpr),
      h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) ((c.width = w), (c.height = h));
    const g = c.getContext('2d')!,
      y = (ms: number) => h - (Math.min(ms, TOP) / TOP) * h,
      wide = w / Frames.KEPT,
      all = this.frames.all;
    g.clearRect(0, 0, w, h);
    all.forEach((f, i) => {
      const x = (i + Frames.KEPT - all.length) * wide,
        odd = i > 0 && Math.abs(f.ms - all[i - 1].ms) > 4;
      g.fillStyle = odd ? '#ff7a45' : '#7fae8c';
      g.fillRect(x, y(f.ms), Math.max(wide - 0.5, 1), h - y(f.ms));
      g.fillStyle = 'rgb(0 0 0 / .45)'; // the part that the game's own code took
      g.fillRect(x, y(f.js), Math.max(wide - 0.5, 1), h - y(f.js));
    });
    g.font = `${10 * dpr}px system-ui`;
    for (const [ms, text] of [
      [1000 / 60, '60 a second'],
      [1000 / 30, '30 a second'],
    ] as const) {
      g.fillStyle = 'rgb(244 236 224 / .45)';
      g.fillRect(0, y(ms), w, dpr);
      g.fillStyle = 'rgb(244 236 224 / .85)';
      g.fillText(text, 3 * dpr, y(ms) - 3 * dpr);
    }
  }
  /** What the graph says, in numbers */
  text() {
    const { fps, uneven, longest } = this.frames.sum,
      { refresh, every, limit } = this.pace,
      last = this.frames.all.slice(-60),
      middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0,
      js = middle(last.map(f => f.js)),
      card = middle(last.map(f => f.card).filter(v => v > 0));
    return (
      `${fps.toFixed(1)} frames a second, ${Math.round(uneven)}% uneven, the longest ${Math.round(longest)} ms. ` +
      `Screen ${Math.round(1000 / refresh)} Hz${limit === 0 ? '' : every === 1 ? ', a frame at every refresh' : `, a frame at every ${every}${['', '', 'nd', 'rd'][every] ?? 'th'} refresh`}. ` +
      `Code ${js.toFixed(1)} ms, at most ${Math.max(0, ...last.map(f => f.js)).toFixed(0)} ms, finished by the graphics card after ${card ? `about ${Math.round(card)} ms` : 'an unknown time'}.`
    );
  }
  #show() {
    for (const [i, r] of this.rows.entries()) {
      r.row.classList.toggle('at', i === this.at);
      r.level.textContent = r.show();
    }
  }
  #keep() {
    const { pace, pictures } = this;
    try {
      localStorage.setItem(KEPT, JSON.stringify({ limit: pace.limit, wait: pace.wait, scale: pictures.scale }));
    } catch {} // no storage: it starts from the beginning each time
  }
  #load() {
    const { pace, pictures } = this;
    try {
      const k = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as { limit?: Limit; wait?: boolean; scale?: number | null };
      if (LIMITS.includes(k.limit as Limit)) pace.limit = k.limit as Limit;
      if (typeof k.wait === 'boolean') pace.wait = k.wait;
      if (pictures.scales.includes(k.scale as number)) pictures.scale = k.scale as number;
    } catch {} // as above
  }
}
