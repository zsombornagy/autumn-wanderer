// When a frame is drawn. A screen shows a new picture 60 or 120 times a second, and a browser asks for one each time. If the graphics card needs
// longer, frames queue up and come out in bursts, 9, 9 and then 50 ms apart: many per second, and still a jerky picture. So a frame is drawn
// at every second, third or fourth refresh, whichever the card can keep up with, and the world moves on by exactly that time

/** Frames a second: 'auto' the most that stays even, a number for at most so many, 0 for one at every refresh, as fast as they come */
export type Limit = 'auto' | 30 | 40 | 60 | 0;
/** 'auto' is not faster than this, ms a frame: more than 60 to 80 a second are not worth the lost sharpness */
const FASTEST = 12,
  PATIENCE = 4000;

export class Pace {
  /** ms between two refreshes of the screen, as measured */
  refresh = 1000 / 60;
  /** every so many refreshes a frame */
  every = 1;
  /** the share of frames that come late, over about the last second */
  private share = 0;
  /** no new frame while the card still has more than one to do */
  wait = true;
  /** ms a frame may take without a limit: the resolution is lowered until it does */
  aim = 1000 / 30;
  private slowest_ = 34;
  private limit_: Limit = 'auto';
  private last = -1e9;
  private before = -1e9;
  private gaps: number[] = [];
  /** the last frames, and how many of them came late */
  private count = 0;
  private late = 0;
  /** how many refreshes after its start the last frame was finished, 0: not yet; and how many of the last frames would have been in time for a
   *  faster pace */
  private doneIn = 0;
  private early = 0;
  /** a faster pace is tried when the card has been early for this long, ms, twice as long after each time it failed: a try that fails is seen */
  private patience = PATIENCE;
  private even = 0;
  private trying = false;

  get limit() {
    return this.limit_;
  }
  set limit(l: Limit) {
    this.limit_ = l;
    this.patience = PATIENCE;
    this.#settle(false);
    this.#within();
  }
  /** 'auto' is not slower than this, ms a frame: from there on the resolution has to give way */
  set slowest(ms: number) {
    this.slowest_ = ms;
    this.#within();
  }
  /** What a frame may take, ms: the resolution is lowered until it does */
  get goal() {
    return typeof this.limit_ === 'number' && this.limit_ ? Math.max(1000 / this.limit_, this.every * this.refresh) : this.aim;
  }

  /** Every so often a frame is late, and a slower pace is not allowed: the average may look well, but it is seen. Less resolution would help */
  get struggles() {
    return this.share > 0.06 && (this.limit_ !== 'auto' || this.every >= this.#most);
  }
  /** The frames have become easier to draw, or harder: what was late before says nothing about them */
  changed() {
    this.share = 0;
  }
  /** At every refresh. pending: how many frames the card has not finished yet. How far the world moves on, ms, or 0: no frame this time */
  tick(now: number, pending: number): number {
    this.#measure(now - this.before);
    this.before = now;
    const passed = now - this.last;
    if (this.limit_ === 0 && !(this.wait && pending > 1 && passed < 100)) {
      this.last = now;
      return passed;
    }
    const n = Math.max(1, Math.round(passed / this.refresh));
    if (!pending && !this.doneIn) this.doneIn = n;
    if (n < this.every || (this.wait && pending > 1 && passed < 100)) return 0;
    this.last = now;
    if (this.doneIn && this.doneIn < this.every) this.early++;
    this.doneIn = 0;
    if (passed < 250) this.share += (+(n > this.every) - this.share) * 0.02;
    if (this.limit_ === 'auto' && passed < 250) this.#adapt(n > this.every, passed);
    return n * this.refresh;
  }
  /** The shortest gaps between two calls are one refresh; longer ones had a busy computer in between */
  #measure(gap: number) {
    if (gap < 3 || gap > 60) return;
    this.gaps.push(gap);
    if (this.gaps.length < 90) return;
    const g = this.gaps.sort((a, b) => a - b),
      low = g[Math.floor(g.length * 0.15)],
      same = g.filter(v => Math.abs(v / low - 1) < 0.2);
    this.refresh = same.reduce((a, b) => a + b) / same.length;
    this.gaps = [];
    this.#within();
  }
  #adapt(late: boolean, ms: number) {
    this.count++;
    if (late) this.late++;
    this.even += ms;
    if (this.late > 6) {
      // too fast for the card: one refresh more for each frame
      if (this.trying) this.patience = Math.min(this.patience * 2, 300000);
      this.every++;
      this.#settle(false);
      this.#within();
    } else if (this.count >= 60) {
      const early = this.early > 57;
      this.count = this.late = this.early = 0;
      if (!early && !this.trying) this.even = 0;
      if (this.trying && this.even > 4000) {
        this.trying = false;
        this.patience = PATIENCE;
      } else if (early && this.even > this.patience) {
        const was = this.every--;
        this.#within();
        this.#settle(this.every < was);
      }
    }
  }
  #settle(trying: boolean) {
    this.trying = trying;
    this.changed();
    this.count = this.late = this.early = this.even = 0;
  }
  /** 'auto' leaves out at most so many refreshes */
  get #most() {
    return Math.max(1, Math.floor(this.slowest_ / this.refresh + 0.1));
  }
  #within() {
    const least = (ms: number) => Math.max(1, Math.ceil(ms / this.refresh - 0.1));
    if (this.limit_ === 'auto') this.every = Math.max(least(FASTEST), Math.min(this.every, this.#most));
    else this.every = this.limit_ ? least(1000 / this.limit_) : 1;
  }
}

/** The last frames: how long each was on the screen, and what it took */
export class Frames {
  static readonly KEPT = 240;
  /** oldest first: ms since the one before, ms of the game's own code, ms until the card had finished it (0: not known) */
  readonly all: { ms: number; js: number; card: number }[] = [];
  add(ms: number, js: number) {
    const f = { ms, js, card: 0 };
    this.all.push(f);
    if (this.all.length > Frames.KEPT) this.all.shift();
    return f;
  }
  /** Over about the last two seconds: frames a second, really; how many of them in a hundred took another time than the one before; the longest, ms */
  get sum() {
    let ms = 0,
      n = 0,
      uneven = 0,
      longest = 0;
    for (let i = this.all.length - 1; i > 0 && ms < 2000; i--, n++) {
      const f = this.all[i].ms;
      ms += f;
      longest = Math.max(longest, f);
      if (Math.abs(f - this.all[i - 1].ms) > 4) uneven++;
    }
    return { fps: ms ? (1000 * n) / ms : 0, uneven: n ? (100 * uneven) / n : 0, longest };
  }
}
