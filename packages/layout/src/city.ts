import type { FsNode } from '@net-os/protocol';
import { inset, squarify, type Rect } from './treemap.ts';

/**
 * City layout. Metaphor:
 *   - a directory that has subdirectories is a **block** (quarter);
 *   - the non-directory entries of one directory form a **house**;
 *   - every entry in that house is a **floor**.
 *
 * Ground area is proportional to the number of houses inside a block, height
 * to the number of files. Coordinates: x/z ground plane, y up, origin at the
 * city's minimum corner.
 */

export interface LayoutOptions {
  /** Ground edge length reserved for one house, including its street (default 10). */
  cell?: number;
  /** Fraction of a cell's short side used as street around a house (default 0.15). */
  street?: number;
  /** Extra area reserved for a block's border, as a factor of its content (default 1.2). */
  blockPadding?: number;
  /** Thickness of one block plate; nested blocks stack up (default 0.25). */
  blockStep?: number;
  /** Height of one floor (default 1). */
  floorHeight?: number;
  /** Max floors per house; more files are aggregated into shared floors (default 100). */
  maxFloors?: number;
}

export interface Block {
  /** Directory path. */
  path: string;
  name: string;
  /** Nesting level, 0 for top-level blocks. */
  depth: number;
  rect: Rect;
  /** Top surface of the plate; the plate spans `[y - blockStep, y]`. */
  y: number;
}

export type HouseKind =
  /** Has at least one floor. */
  | 'house'
  /** Directory without any entries: an empty lot. */
  | 'empty'
  /** Directory whose children were not loaded yet: a construction site. */
  | 'unloaded';

export interface House {
  /** Path of the directory whose files form this house. */
  path: string;
  name: string;
  kind: HouseKind;
  /** Building footprint (street already removed). */
  rect: Rect;
  /** Ground level the house stands on. */
  y: number;
  height: number;
  /** Paths of the entries (floors), sorted by name, bottom to top. */
  files: string[];
  /** Files per floor (> 1 when aggregated). */
  filesPerFloor: number;
  /** For `unloaded`: number of entries waiting to be loaded. */
  pendingCount?: number;
}

export interface Floor {
  /** Path of the house (directory). */
  house: string;
  /** 0 = ground floor. */
  index: number;
  rect: Rect;
  /** Bottom of the floor. */
  y: number;
  height: number;
  /** Range in `house.files`. */
  fileStart: number;
  fileCount: number;
  /** Path of the first file on this floor. */
  path: string;
  /** Most common extension on this floor, if any. */
  ext?: string;
  /** Total size in bytes of the files on this floor. */
  size: number;
  kind: FsNode['kind'];
  /** Some entry on the floor could not be read. */
  error: boolean;
}

export interface CityLayout {
  /** Edge length of the (square) city. */
  size: number;
  blocks: Block[];
  houses: House[];
  floors: Floor[];
}

interface Resolved {
  cell: number;
  street: number;
  blockPadding: number;
  blockStep: number;
  floorHeight: number;
  maxFloors: number;
}

function resolve(o: LayoutOptions): Resolved {
  return {
    cell: o.cell ?? 10,
    street: o.street ?? 0.15,
    blockPadding: Math.max(1, o.blockPadding ?? 1.2),
    blockStep: o.blockStep ?? 0.25,
    floorHeight: o.floorHeight ?? 1,
    maxFloors: Math.max(1, Math.floor(o.maxFloors ?? 100)),
  };
}

const byName = (a: FsNode, b: FsNode) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Parent -> children index of a flat node list. */
export interface NodeTree {
  roots: FsNode[];
  children: Map<string, FsNode[]>;
  byPath: Map<string, FsNode>;
}

export function buildTree(nodes: readonly FsNode[]): NodeTree {
  const byPath = new Map<string, FsNode>();
  for (const n of nodes) byPath.set(n.path, n);
  const children = new Map<string, FsNode[]>();
  const roots: FsNode[] = [];
  for (const n of byPath.values()) {
    if (n.parent !== null && byPath.has(n.parent) && n.parent !== n.path) {
      let list = children.get(n.parent);
      if (!list) children.set(n.parent, (list = []));
      list.push(n);
    } else {
      roots.push(n);
    }
  }
  for (const list of children.values()) list.sort(byName);
  roots.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { roots, children, byPath };
}

type Item =
  | { type: 'house'; dir: FsNode; files: FsNode[]; weight: number }
  | { type: 'unloaded'; dir: FsNode; weight: number }
  | { type: 'block'; dir: FsNode; items: Item[]; weight: number };

function mostCommon(values: (string | undefined)[]): string | undefined {
  const counts = new Map<string, number>();
  let best: string | undefined;
  let bestCount = 0;
  for (const v of values) {
    if (!v) continue;
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount || (c === bestCount && best !== undefined && v < best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

export function layoutCity(nodes: readonly FsNode[], options: LayoutOptions = {}): CityLayout {
  const o = resolve(options);
  const tree = buildTree(nodes);

  /** Items that make up the content of directory `dir`. */
  const itemFor = (dir: FsNode): Item => {
    const kids = tree.children.get(dir.path) ?? [];
    if (kids.length === 0 && dir.childrenLoaded === false && (dir.childCount ?? 0) > 0) {
      return { type: 'unloaded', dir, weight: 1 };
    }
    const subdirs = kids.filter((k) => k.kind === 'dir');
    const files = kids.filter((k) => k.kind !== 'dir');
    if (subdirs.length === 0) return { type: 'house', dir, files, weight: 1 };

    const items: Item[] = [];
    if (files.length > 0) items.push({ type: 'house', dir, files, weight: 1 });
    for (const s of subdirs) items.push(itemFor(s));
    const content = items.reduce((s, it) => s + it.weight, 0);
    return { type: 'block', dir, items, weight: content * o.blockPadding };
  };

  // Top level: every root directory; loose root files (rare) share one house.
  const top: Item[] = [];
  const looseFiles: FsNode[] = [];
  for (const r of tree.roots) {
    if (r.kind === 'dir') top.push(itemFor(r));
    else looseFiles.push(r);
  }
  if (looseFiles.length > 0) {
    const pseudo: FsNode = { path: '', parent: null, name: '', kind: 'dir', size: 0, mtime: 0 };
    top.unshift({ type: 'house', dir: pseudo, files: looseFiles, weight: 1 });
  }

  const layout: CityLayout = { size: 0, blocks: [], houses: [], floors: [] };
  if (top.length === 0) return layout;

  const totalWeight = top.reduce((s, it) => s + it.weight, 0);
  layout.size = Math.sqrt(totalWeight) * o.cell;

  const placeHouse = (item: Item & { type: 'house' | 'unloaded' }, rect: Rect, y: number) => {
    const footprint = inset(rect, Math.min(rect.w, rect.d) * o.street);
    if (item.type === 'unloaded') {
      layout.houses.push({
        path: item.dir.path,
        name: item.dir.name,
        kind: 'unloaded',
        rect: footprint,
        y,
        height: 0,
        files: [],
        filesPerFloor: 1,
        pendingCount: item.dir.childCount ?? 0,
      });
      return;
    }
    const files = item.files;
    const perFloor = Math.max(1, Math.ceil(files.length / o.maxFloors));
    const floorCount = Math.ceil(files.length / perFloor);
    layout.houses.push({
      path: item.dir.path,
      name: item.dir.name,
      kind: files.length > 0 ? 'house' : 'empty',
      rect: footprint,
      y,
      height: floorCount * o.floorHeight,
      files: files.map((f) => f.path),
      filesPerFloor: perFloor,
    });
    for (let i = 0; i < floorCount; i++) {
      const start = i * perFloor;
      const group = files.slice(start, start + perFloor);
      layout.floors.push({
        house: item.dir.path,
        index: i,
        rect: footprint,
        y: y + i * o.floorHeight,
        height: o.floorHeight,
        fileStart: start,
        fileCount: group.length,
        path: group[0]!.path,
        ext: mostCommon(group.map((f) => f.ext)),
        size: group.reduce((s, f) => s + f.size, 0),
        kind: group[0]!.kind,
        error: group.some((f) => f.error !== undefined),
      });
    }
  };

  const place = (items: Item[], rect: Rect, depth: number, y: number) => {
    const rects = squarify(
      items.map((it) => it.weight),
      rect,
    );
    items.forEach((item, i) => {
      const r = rects[i]!;
      if (item.type === 'block') {
        const blockY = y + o.blockStep;
        layout.blocks.push({ path: item.dir.path, name: item.dir.name, depth, rect: r, y: blockY });
        const margin = (Math.min(r.w, r.d) * (1 - 1 / Math.sqrt(o.blockPadding))) / 2;
        place(item.items, inset(r, margin), depth + 1, blockY);
      } else {
        placeHouse(item, r, y);
      }
    });
  };

  place(top, { x: 0, z: 0, w: layout.size, d: layout.size }, 0, 0);
  return layout;
}
