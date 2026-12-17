export type Point = [number, number];

export interface Cells {
  v: number[][];
  owner: ArrayLike<number>;
  points: Point[];
}

function area(ring: Point[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** Outer boundaries of all cells owned by `id`, one ring per landmass, largest first. Holes are dropped. */
export function outerRings(cells: Cells, id: number, minArea = 0): Point[][] {
  const edges = new Map<string, [number, number]>();
  cells.v.forEach((verts, cell) => {
    if (cells.owner[cell] !== id) return;
    const ordered = area(verts.map((i) => cells.points[i])) < 0 ? [...verts].reverse() : verts;
    ordered.forEach((a, k) => {
      const b = ordered[(k + 1) % ordered.length];
      if (a === b) return;
      if (!edges.delete(`${b}:${a}`)) edges.set(`${a}:${b}`, [a, b]);
    });
  });
  const next = new Map<number, number[]>();
  for (const [a, b] of edges.values()) {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  }
  const rings: { ring: Point[]; a: number }[] = [];
  for (const [start, outgoing] of next) {
    while (outgoing.length) {
      const ids = [start];
      let cur = outgoing.pop()!;
      while (cur !== start) {
        ids.push(cur);
        const n = next.get(cur)?.pop();
        if (n === undefined) break;
        cur = n;
      }
      const ring = ids.map((i) => cells.points[i]);
      const a = area(ring);
      if (ring.length >= 3 && a > minArea) rings.push({ ring, a });
    }
  }
  return rings.sort((x, y) => y.a - x.a).map((r) => r.ring);
}
