// How far the page got. When a browser runs out of memory it ends the page at once, with no error for anyone to catch; a phone then loads it
// again, and after the second time says "A problem repeatedly occurred". So the page keeps notes, and the next one reads what the last one left

const KEY = 'wanderer.trace';

export class Trace {
  /** what the last page was at when it was ended without leaving, or null */
  readonly found: string | null = null;
  private step = 'opening';
  private more = '';
  private readonly t0 = performance.now();
  private kept = 0;
  private count = 0;
  constructor(private readonly version: string) {
    try {
      this.found = localStorage.getItem(KEY);
    } catch {} // no storage: no notes
    this.#keep();
    // leaving, or put away: phones end pages in the background as they like, that is no crash
    addEventListener('pagehide', () => this.#drop());
    document.addEventListener('visibilitychange', () => (document.hidden ? this.#drop() : this.#keep()));
  }
  /** What the page is doing now */
  at(step: string) {
    if (step === this.step) return;
    this.step = step;
    this.#keep();
  }
  /** While it runs: the first frames one by one, then about once a second. more: what might explain an end */
  running(now: number, more: () => string) {
    if ((now - this.kept < 1000 && ++this.count > 40) || document.hidden) return;
    this.kept = now;
    this.more = more();
    this.#keep();
  }
  #keep() {
    try {
      const s = ((performance.now() - this.t0) / 1000).toFixed(0);
      localStorage.setItem(
        KEY,
        `${this.step}, ${s} s after opening${this.count ? `, picture ${this.count > 40 ? 'over 40' : this.count}` : ''}, version ${this.version}${this.more && `, ${this.more}`}`,
      );
    } catch {} // as above
  }
  #drop() {
    try {
      localStorage.removeItem(KEY);
    } catch {} // as above
  }
}
