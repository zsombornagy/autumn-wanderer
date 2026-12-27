// The look, turned up and down while playing (K): 0% is the game as it was, 100% about as much as the games and photographs of the comparison
// page have (tools/colours.ts), and more is more.
import { LOOK, START, type Look } from './render/look.js';

const NAMES: Record<Look, string> = {
  darks: 'Deep shadows',
  colour: 'Colour',
  green: 'Greens',
  blue: 'Blue in shadows and distance',
  mist: 'Mist on the lake',
};
const ALL = Object.keys(NAMES) as Look[],
  KEPT = 'look';

/** What is set, in words: 'darks:1.6,colour:1.6,...', also what test.html?tune= takes */
export const lookText = () => ALL.map(k => `${k}:${LOOK[k]}`).join(',');
export function setLook(text: string) {
  for (const l of text.split(',')) {
    const [k, v] = l.split(':');
    if (ALL.includes(k as Look) && Number.isFinite(+v)) LOOK[k as Look] = Math.max(0, Math.min(3, +v));
  }
}

export class TunePanel {
  private at = 0;
  private rows: { row: HTMLElement; level: HTMLElement }[] = [];
  private before: string | null = null;
  private note: HTMLElement;

  constructor(private box: HTMLElement) {
    try {
      setLook(localStorage.getItem(KEPT) ?? '');
    } catch {} // no storage: it starts from the beginning each time
    const el = (tag: string, cls: string, text = '', into: HTMLElement = box) => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      into.append(e);
      return e;
    };
    el('b', '', 'Look');
    for (const [i, k] of ALL.entries()) {
      const row = el('div', 'part'),
        name = el('button', 'name', NAMES[k], row),
        level = el('span', 'level', '', row);
      name.onclick = () => {
        this.at = i;
        this.#show();
      };
      name.onpointerdown = e => e.preventDefault();
      this.rows.push({ row, level });
    }
    this.note = el('span', 'note');
    el('span', 'help', '↑ ↓ choose · ← → less or more · Enter old look and back · Backspace start again · K close');
    this.#show();
  }
  get open() {
    return !this.box.hidden;
  }
  toggle(on = !this.open) {
    this.box.hidden = !on;
  }
  /** A key while the panel is open; true if it was for the panel */
  key(code: string): boolean {
    if (!this.open) return false;
    const k = ALL[this.at];
    if (code === 'ArrowUp' || code === 'ArrowDown') this.at = (this.at + (code === 'ArrowDown' ? 1 : ALL.length - 1)) % ALL.length;
    else if (code === 'ArrowLeft' || code === 'ArrowRight') {
      this.#back();
      LOOK[k] = Math.max(0, Math.min(3, Math.round(LOOK[k] * 10 + (code === 'ArrowRight' ? 1 : -1)) / 10));
    } else if (code === 'Enter') {
      if (this.before === null) {
        this.before = lookText();
        for (const q of ALL) LOOK[q] = 0;
      } else this.#back();
    } else if (code === 'Backspace') {
      this.before = null;
      Object.assign(LOOK, START);
    } else return false;
    this.#show();
    return true;
  }
  #back() {
    if (this.before !== null) setLook(this.before);
    this.before = null;
  }
  #show() {
    for (const [i, k] of ALL.entries()) {
      this.rows[i].row.classList.toggle('at', i === this.at);
      this.rows[i].level.textContent = `${Math.round(LOOK[k] * 100)}%`;
    }
    this.note.textContent = this.before === null ? '' : 'The old look, to compare. Enter: back';
    try {
      if (this.before === null) localStorage.setItem(KEPT, lookText());
    } catch {} // as above
  }
}
