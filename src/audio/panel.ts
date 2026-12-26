// The sound check (B): every part of the soundscape by name, lit while it is heard, to be turned down, off, or listened to alone, so that a
// sound that is wrong can be found and named. Works from the keyboard, as the mouse turns the view; by touch or in the menu, by tapping
import { PARTS, type Part, type Soundscape } from './soundscape.js';

const NAMES: Record<Part, string> = {
  steps: 'Your footsteps',
  landing: 'Landing from a jump',
  room: 'Echo of the steps indoors',
  others: 'Other people’s footsteps',
  voices: 'Voices',
  wind: 'Wind, low rumble',
  whistle: 'Wind, whistling',
  leaves: 'Leaves rustling',
  rush: 'Air rushing (gliding, falling)',
  rain: 'Rain outside',
  roof: 'Rain on the roof (indoors)',
  drips: 'Drips',
  thunder: 'Thunder',
  water: 'Lake water',
  birds: 'Birds',
  crickets: 'Crickets',
};

export class SoundPanel {
  private at = 0;
  private alone: Part | null = null;
  private rows = new Map<Part, { row: HTMLElement; lamp: HTMLElement; level: HTMLElement }>();
  private lit = new Map<Part, number>();
  private note: HTMLElement;

  constructor(
    private box: HTMLElement,
    private sound: Soundscape,
  ) {
    const el = (tag: string, cls: string, text = '', into: HTMLElement = box) => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      into.append(e);
      return e;
    };
    el('b', '', 'Sound check');
    for (const [i, p] of PARTS.entries()) {
      const row = el('div', 'part'),
        lamp = el('i', 'lamp', '', row),
        name = el('button', 'name', NAMES[p], row),
        level = el('span', 'level', '', row),
        solo = el('button', 'solo', 'only', row);
      name.onclick = () => this.#do(i, 'toggle');
      solo.onclick = () => this.#do(i, 'alone');
      // a key pressed later is for walking, not for the button clicked last
      for (const b of [name, solo]) b.onpointerdown = e => e.preventDefault();
      this.rows.set(p, { row, lamp, level });
    }
    this.note = el('span', 'note');
    el('span', 'help', '↑ ↓ choose · Enter on or off · ← → volume · O only this one · Backspace all back · B close');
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
    if (code === 'ArrowUp' || code === 'ArrowDown') {
      this.at = (this.at + (code === 'ArrowDown' ? 1 : PARTS.length - 1)) % PARTS.length;
      this.#show();
    } else if (code === 'Enter') this.#do(this.at, 'toggle');
    else if (code === 'KeyO') this.#do(this.at, 'alone');
    else if (code === 'ArrowLeft') this.#do(this.at, 'down');
    else if (code === 'ArrowRight') this.#do(this.at, 'up');
    else if (code === 'Backspace') {
      this.alone = null;
      for (const p of PARTS) this.sound.setPart(p, 1);
      this.#show();
    } else return false;
    return true;
  }
  #do(i: number, what: 'toggle' | 'alone' | 'up' | 'down') {
    this.at = i;
    const p = PARTS[i],
      s = this.sound,
      v = s.part(p);
    if (what === 'alone') {
      this.alone = this.alone === p ? null : p;
      for (const q of PARTS) s.setPart(q, !this.alone || q === p ? 1 : 0);
    } else {
      this.alone = null;
      s.setPart(p, what === 'toggle' ? (v > 0 ? 0 : 1) : Math.max(0, Math.min(2, Math.round(v * 10 + (what === 'up' ? 1 : -1)) / 10)));
    }
    this.#show();
  }
  #show() {
    const changed: string[] = [];
    for (const [i, p] of PARTS.entries()) {
      const { row, level } = this.rows.get(p)!,
        v = this.sound.part(p),
        text = v === 0 ? 'off' : `${Math.round(v * 100)}%`;
      row.classList.toggle('at', i === this.at);
      row.classList.toggle('off', v === 0);
      level.textContent = text;
      if (v !== 1) changed.push(`${NAMES[p]} ${text}`);
    }
    this.note.textContent = this.alone
      ? `Only: ${NAMES[this.alone]}`
      : changed.length
        ? `Changed: ${changed.join(', ')}`
        : 'Everything as it should be';
  }
  /** Lights the lamps of what is heard; a short sound stays lit long enough to be seen */
  update(dt: number) {
    if (!this.open) return;
    for (const p of PARTS) {
      const now = this.sound.heard(p),
        lit = Math.max(now, (this.lit.get(p) ?? 0) - dt * 2.5);
      this.lit.set(p, lit);
      this.rows.get(p)!.lamp.style.opacity = String(0.12 + 0.88 * lit);
    }
  }
}
