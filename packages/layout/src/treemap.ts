/**
 * Axis-aligned rectangle on the ground plane. `x`/`z` is the minimum corner,
 * `w` extends along x and `d` along z (y is up).
 */
export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export function area(r: Rect): number {
  return r.w * r.d;
}

/** Shrink a rect by `m` on every side (never below zero size). */
export function inset(r: Rect, m: number): Rect {
  const mx = Math.min(m, r.w / 2);
  const mz = Math.min(m, r.d / 2);
  return { x: r.x + mx, z: r.z + mz, w: r.w - 2 * mx, d: r.d - 2 * mz };
}

/** True if the interiors of `a` and `b` overlap (touching edges is fine). */
export function overlaps(a: Rect, b: Rect, eps = 1e-9): boolean {
  return (
    a.x + eps < b.x + b.w && b.x + eps < a.x + a.w && a.z + eps < b.z + b.d && b.z + eps < a.z + a.d
  );
}

/** True if `inner` lies within `outer`. */
export function contains(outer: Rect, inner: Rect, eps = 1e-9): boolean {
  return (
    inner.x + eps >= outer.x &&
    inner.z + eps >= outer.z &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.z + inner.d <= outer.z + outer.d + eps
  );
}

interface Item {
  index: number;
  area: number;
}

function worst(row: readonly Item[], side: number): number {
  let sum = 0;
  let max = 0;
  let min = Number.POSITIVE_INFINITY;
  for (const r of row) {
    sum += r.area;
    if (r.area > max) max = r.area;
    if (r.area < min) min = r.area;
  }
  const s2 = sum * sum;
  const side2 = side * side;
  return Math.max((side2 * max) / s2, s2 / (side2 * min));
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk 2000).
 * Returns one rect per weight, in input order; rect areas are proportional to
 * the weights and together tile `rect`. Non-positive weights get empty rects.
 * Deterministic: ties are broken by input index.
 */
export function squarify(weights: readonly number[], rect: Rect): Rect[] {
  const out: Rect[] = weights.map(() => ({ x: rect.x, z: rect.z, w: 0, d: 0 }));
  const total = weights.reduce((s, w) => s + (w > 0 ? w : 0), 0);
  if (total <= 0 || area(rect) <= 0) return out;

  const scale = area(rect) / total;
  const items: Item[] = weights
    .map((w, index) => ({ index, area: w > 0 ? w * scale : 0 }))
    .filter((it) => it.area > 0)
    .sort((a, b) => b.area - a.area || a.index - b.index);

  let { x, z, w, d } = rect;

  const layoutRow = (row: Item[], last: boolean) => {
    const rowArea = row.reduce((s, r) => s + r.area, 0);
    if (w >= d) {
      // Column along the left edge, full remaining depth.
      const colW = last ? w : Math.min(w, rowArea / d);
      let cz = z;
      row.forEach((r, i) => {
        const h = i === row.length - 1 ? z + d - cz : (r.area / rowArea) * d;
        out[r.index] = { x, z: cz, w: colW, d: h };
        cz += h;
      });
      x += colW;
      w = Math.max(0, w - colW);
    } else {
      // Row along the top edge, full remaining width.
      const rowD = last ? d : Math.min(d, rowArea / w);
      let cx = x;
      row.forEach((r, i) => {
        const ww = i === row.length - 1 ? x + w - cx : (r.area / rowArea) * w;
        out[r.index] = { x: cx, z, w: ww, d: rowD };
        cx += ww;
      });
      z += rowD;
      d = Math.max(0, d - rowD);
    }
  };

  let row: Item[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i]!;
    const side = Math.min(w, d);
    if (row.length === 0 || worst([...row, item], side) <= worst(row, side)) {
      row.push(item);
      i++;
    } else {
      layoutRow(row, false);
      row = [];
    }
  }
  if (row.length > 0) layoutRow(row, true);
  return out;
}
