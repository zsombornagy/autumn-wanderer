// Going straight to a landmark: number keys for the main ones, G for the list of all of them, worked from the keyboard, as the mouse turns the view
import { KEYED, type Landmark } from './game/landmarks.js';

export class Places {
  private at = 0;
  private rows: HTMLElement[] = [];

  constructor(
    private box: HTMLElement,
    private list: Landmark[],
    private go: (to: Landmark) => void,
  ) {
    const el = (tag: string, cls: string, text: string, into: HTMLElement = box) => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      into.append(e);
      return e;
    };
    el('b', '', 'Go to');
    for (const [i, l] of list.entries()) {
      const row = el('div', 'part', '');
      el('span', 'level key', i < KEYED ? String(i + 1) : '', row);
      const name = el('button', 'name', l.name, row);
      name.onpointerdown = e => e.preventDefault(); // a key pressed later is for walking, not for the button clicked last
      name.onclick = () => this.#to(i);
      this.rows.push(row);
    }
    el('span', 'help', `↑ ↓ choose · Enter go there · 1 to ${KEYED} at any time · G close`);
    this.#show();
  }
  get open() {
    return !this.box.hidden;
  }
  toggle(on = !this.open) {
    this.box.hidden = !on;
    if (on) this.#show();
  }
  /** A key pressed in the game; true if it was for this */
  key(code: string): boolean {
    const n = /^Digit([1-9])$/.exec(code);
    if (n && +n[1] <= KEYED) this.#to(+n[1] - 1);
    else if (this.open && (code === 'ArrowUp' || code === 'ArrowDown')) {
      this.at = (this.at + (code === 'ArrowDown' ? 1 : this.list.length - 1)) % this.list.length;
      this.#show();
    } else if (this.open && code === 'Enter') this.#to(this.at);
    else return false;
    return true;
  }
  #to(i: number) {
    this.at = i;
    this.#show();
    this.go(this.list[i]);
  }
  #show() {
    for (const [i, row] of this.rows.entries()) row.classList.toggle('at', i === this.at);
    if (this.open) this.rows[this.at].scrollIntoView({ block: 'nearest' });
  }
}
