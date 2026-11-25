import { describe, expect, it } from 'vitest';
import type { FsNode } from '@net-os/protocol';
import {
  area,
  contains,
  layoutCity,
  layoutWorld,
  overlaps,
  squarify,
  type CityLayout,
  type Rect,
} from './index.ts';

// --------------------------------------------------------------- helpers

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dir = (path: string, parent: string | null, extra: Partial<FsNode> = {}): FsNode => ({
  path,
  parent,
  name: path.split('/').pop() || path,
  kind: 'dir',
  size: 0,
  mtime: 0,
  childrenLoaded: true,
  ...extra,
});

const file = (path: string, parent: string, size = 1): FsNode => {
  const name = path.split('/').pop()!;
  const ext = name.includes('.') ? name.split('.').pop() : undefined;
  return { path, parent, name, kind: 'file', size, mtime: 0, ...(ext ? { ext } : {}) };
};

/** Random tree with roughly `fileTarget` files. */
function randomTree(seed: number, fileTarget: number): FsNode[] {
  const rnd = mulberry32(seed);
  const nodes: FsNode[] = [dir('/r', null)];
  const dirs = ['/r'];
  let files = 0;
  while (files < fileTarget) {
    const parent = dirs[Math.floor(rnd() * dirs.length)]!;
    if (rnd() < 0.15) {
      const p = `${parent}/d${dirs.length}`;
      nodes.push(dir(p, parent));
      dirs.push(p);
    } else {
      nodes.push(file(`${parent}/f${files}.${['ts', 'md', 'png'][files % 3]}`, parent, files));
      files++;
    }
  }
  return nodes;
}

function shuffle<T>(items: T[], seed: number): T[] {
  const rnd = mulberry32(seed);
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const isUnder = (path: string, ancestor: string) =>
  path === ancestor || path.startsWith(ancestor.endsWith('/') ? ancestor : ancestor + '/');

function expectValid(layout: CityLayout) {
  const city: Rect = { x: 0, z: 0, w: layout.size, d: layout.size };
  // houses never overlap and stay in the city
  for (let i = 0; i < layout.houses.length; i++) {
    const a = layout.houses[i]!;
    expect(contains(city, a.rect)).toBe(true);
    expect(a.rect.w).toBeGreaterThan(0);
    expect(a.rect.d).toBeGreaterThan(0);
    for (let j = i + 1; j < layout.houses.length; j++) {
      expect(overlaps(a.rect, layout.houses[j]!.rect)).toBe(false);
    }
  }
  for (const b of layout.blocks) {
    expect(contains(city, b.rect)).toBe(true);
    // everything inside a directory lies inside its block, above its plate
    for (const h of layout.houses) {
      if (isUnder(h.path, b.path)) {
        expect(contains(b.rect, h.rect)).toBe(true);
        expect(h.y).toBeGreaterThanOrEqual(b.y);
      }
    }
    for (const c of layout.blocks) {
      if (c !== b && isUnder(c.path, b.path)) {
        expect(contains(b.rect, c.rect)).toBe(true);
        expect(c.depth).toBeGreaterThan(b.depth);
      } else if (c !== b && c.depth === b.depth) {
        expect(overlaps(b.rect, c.rect)).toBe(false);
      }
    }
  }
}

// ----------------------------------------------------------------- tests

describe('squarify', () => {
  it('tiles the rect with areas proportional to weights', () => {
    const rect = { x: 3, z: -2, w: 60, d: 40 };
    const weights = [6, 6, 4, 3, 2, 2, 1];
    const rects = squarify(weights, rect);
    const total = weights.reduce((s, w) => s + w, 0);
    rects.forEach((r, i) => {
      expect(contains(rect, r)).toBe(true);
      expect(area(r)).toBeCloseTo((weights[i]! / total) * area(rect), 6);
    });
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
  });

  it('keeps aspect ratios reasonable for equal weights', () => {
    const rects = squarify(new Array(16).fill(1), { x: 0, z: 0, w: 40, d: 40 });
    for (const r of rects) expect(Math.max(r.w / r.d, r.d / r.w)).toBeLessThan(2.5);
  });

  it('handles zero weights and empty input', () => {
    const rects = squarify([0, 2, 0], { x: 1, z: 1, w: 10, d: 10 });
    expect(area(rects[0]!)).toBe(0);
    expect(area(rects[1]!)).toBeCloseTo(100);
    expect(squarify([], { x: 0, z: 0, w: 1, d: 1 })).toEqual([]);
  });
});

describe('layoutCity', () => {
  const sample: FsNode[] = [
    dir('/home', null),
    file('/home/notes.txt', '/home'),
    dir('/home/docs', '/home'),
    file('/home/docs/a.md', '/home/docs', 10),
    file('/home/docs/b.md', '/home/docs', 20),
    file('/home/docs/c.png', '/home/docs', 30),
    dir('/home/src', '/home'),
    dir('/home/src/lib', '/home/src'),
    file('/home/src/lib/x.ts', '/home/src/lib'),
    dir('/home/empty', '/home'),
    dir('/home/big', '/home', { childrenLoaded: false, childCount: 42 }),
  ];

  it('maps the metaphor: blocks, houses, floors', () => {
    const layout = layoutCity(sample);
    expect(layout.blocks.map((b) => b.path).sort()).toEqual(['/home', '/home/src']);
    const houses = Object.fromEntries(layout.houses.map((h) => [h.path, h]));
    expect(houses['/home']!.files).toEqual(['/home/notes.txt']);
    expect(houses['/home/docs']).toMatchObject({ kind: 'house', height: 3 });
    expect(houses['/home/empty']).toMatchObject({ kind: 'empty', height: 0 });
    expect(houses['/home/big']).toMatchObject({ kind: 'unloaded', pendingCount: 42 });
    expect(houses['/home/src']).toBeUndefined(); // only subdirectories, no files

    const docsFloors = layout.floors.filter((f) => f.house === '/home/docs');
    expect(docsFloors.map((f) => [f.index, f.path, f.ext, f.size])).toEqual([
      [0, '/home/docs/a.md', 'md', 10],
      [1, '/home/docs/b.md', 'md', 20],
      [2, '/home/docs/c.png', 'png', 30],
    ]);
    expect(docsFloors[1]!.y).toBe(docsFloors[0]!.y + docsFloors[0]!.height);
    expectValid(layout);
  });

  it('nested blocks raise their contents', () => {
    const layout = layoutCity(sample, { blockStep: 0.5 });
    const lib = layout.houses.find((h) => h.path === '/home/src/lib')!;
    expect(lib.y).toBe(1); // /home plate (0.5) + /home/src plate (0.5)
  });

  it('is deterministic and independent of input order', () => {
    const nodes = randomTree(7, 500);
    const a = layoutCity(nodes);
    expect(layoutCity(shuffle(nodes, 1))).toEqual(a);
    expect(layoutCity(nodes)).toEqual(a);
  });

  it('produces non-overlapping, nested geometry for random trees', () => {
    for (const seed of [1, 2, 3]) expectValid(layoutCity(randomTree(seed, 400)));
  });

  it('city area grows with the number of houses, not files', () => {
    const few = layoutCity([dir('/a', null), ...range(50).map((i) => file(`/a/${i}`, '/a'))]);
    const one = layoutCity([dir('/a', null), file('/a/x', '/a')]);
    expect(few.size).toBe(one.size);
    expect(few.houses[0]!.height).toBe(50);
  });

  it('aggregates floors above maxFloors', () => {
    const nodes = [dir('/a', null), ...range(250).map((i) => file(`/a/f${pad(i)}.ts`, '/a'))];
    const layout = layoutCity(nodes, { maxFloors: 100 });
    const house = layout.houses[0]!;
    expect(house.filesPerFloor).toBe(3);
    expect(layout.floors).toHaveLength(84);
    expect(layout.floors.reduce((s, f) => s + f.fileCount, 0)).toBe(250);
    expect(layout.floors.at(-1)!.fileCount).toBe(1);
  });

  it('handles empty input, multiple roots and orphan nodes', () => {
    expect(layoutCity([])).toEqual({ size: 0, blocks: [], houses: [], floors: [] });
    const layout = layoutCity([
      dir('/a', null),
      file('/a/1', '/a'),
      dir('/b', null),
      file('/b/1', '/b'),
      file('/c/orphan.txt', '/c'), // parent unknown: loose file
    ]);
    expect(layout.houses).toHaveLength(3);
    expectValid(layout);
  });

  it('lays out 50k files quickly', () => {
    const nodes = randomTree(42, 50_000);
    const t = performance.now();
    const layout = layoutCity(nodes);
    const ms = performance.now() - t;
    expect(layout.floors.length).toBeGreaterThan(40_000);
    expect(ms).toBeLessThan(2000);
  });
});

describe('layoutWorld', () => {
  it('places cities on a grid without overlap', () => {
    const placed = layoutWorld(
      [
        { id: 'a', size: 100 },
        { id: 'b', size: 30 },
        { id: 'c', size: 60 },
        { id: 'd', size: 10 },
        { id: 'e', size: 80 },
      ],
      20,
    );
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const rects = placed.map((p) => ({ x: p.x, z: p.z, w: p.size, d: p.size }));
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
    expect(layoutWorld([])).toEqual([]);
  });
});

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

function pad(i: number): string {
  return String(i).padStart(4, '0');
}
