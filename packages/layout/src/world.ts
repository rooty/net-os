export interface CityFootprint {
  id: string;
  /** Edge length of the square city. */
  size: number;
}

export interface CityPlacement {
  id: string;
  x: number;
  z: number;
  size: number;
}

/**
 * Arrange cities on a square-ish grid, in the given order, with `gap` between
 * them. Rows are as tall and columns as wide as their largest city, and each
 * city is centred in its cell.
 */
export function layoutWorld(cities: readonly CityFootprint[], gap = 40): CityPlacement[] {
  if (cities.length === 0) return [];
  const cols = Math.ceil(Math.sqrt(cities.length));
  const rows = Math.ceil(cities.length / cols);
  const colW = new Array<number>(cols).fill(0);
  const rowD = new Array<number>(rows).fill(0);
  cities.forEach((c, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    colW[col] = Math.max(colW[col]!, c.size);
    rowD[row] = Math.max(rowD[row]!, c.size);
  });
  const colX = colW.map((_, i) => colW.slice(0, i).reduce((s, w) => s + w + gap, 0));
  const rowZ = rowD.map((_, i) => rowD.slice(0, i).reduce((s, d) => s + d + gap, 0));
  return cities.map((c, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      id: c.id,
      x: colX[col]! + (colW[col]! - c.size) / 2,
      z: rowZ[row]! + (rowD[row]! - c.size) / 2,
      size: c.size,
    };
  });
}
