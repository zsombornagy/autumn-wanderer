// Things kept in square cells of the ground plane, so that what is near a point is found without looking at everything
export class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  /** size: cell side, m */
  constructor(readonly size: number) {}
  #key(cx: number, cz: number) {
    return cx * 100003 + cz;
  }
  #push(k: number, item: T) {
    const a = this.cells.get(k);
    if (a) a.push(item);
    else this.cells.set(k, [item]);
  }
  /** Adds an item to the cell of x, z; with a radius, to every cell a disc of that radius touches */
  add(x: number, z: number, item: T, r = 0) {
    const s = this.size;
    for (let cx = Math.floor((x - r) / s); cx <= Math.floor((x + r) / s); cx++)
      for (let cz = Math.floor((z - r) / s); cz <= Math.floor((z + r) / s); cz++) this.#push(this.#key(cx, cz), item);
  }
  /** The items in the cell of x, z */
  at(x: number, z: number): readonly T[] {
    return this.cells.get(this.#key(Math.floor(x / this.size), Math.floor(z / this.size))) ?? NONE;
  }
  /** The items in the cell of x, z and the eight around it (for items added without a radius) */
  *around(x: number, z: number) {
    const cx = Math.floor(x / this.size),
      cz = Math.floor(z / this.size);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) yield* this.cells.get(this.#key(cx + a, cz + b)) ?? NONE;
  }
}
const NONE: readonly never[] = [];
