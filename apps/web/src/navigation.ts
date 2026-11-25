import type { Block, CityLayout, CityPlacement, Floor, House } from '@net-os/layout';
import type { City, FsNode } from '@net-os/protocol';

export type SelectionTarget =
  | { kind: 'floor'; hostId: string; cityName: string; floor: Floor }
  | { kind: 'house'; hostId: string; cityName: string; house: House }
  | { kind: 'block'; hostId: string; cityName: string; block: Block };

export interface CameraGoal {
  position: [number, number, number];
  target: [number, number, number];
  id: number;
}

export interface CityRenderItem {
  city: City;
  layout: CityLayout;
  placement: CityPlacement;
}

export interface Crumb {
  label: string;
  path: string;
}

export interface SearchHit {
  hostId: string;
  cityName: string;
  node: FsNode;
  placement: CityPlacement;
  target: SelectionTarget | null;
}

/** Build clickable ancestor breadcrumbs from the city's matching root down to `path`. */
export function buildBreadcrumbs(roots: readonly string[], path: string): Crumb[] {
  const matchingRoot = roots
    .filter((r) => path === r || path.startsWith(r.endsWith('/') ? r : r + '/'))
    .sort((a, b) => b.length - a.length)[0];

  if (!matchingRoot) {
    const name = path.split('/').filter(Boolean).pop() ?? path;
    return [{ label: name, path }];
  }

  const rootLabel = matchingRoot.split('/').filter(Boolean).pop() ?? matchingRoot;
  const crumbs: Crumb[] = [{ label: rootLabel, path: matchingRoot }];
  if (path === matchingRoot) return crumbs;

  const rest = path.slice(
    matchingRoot.endsWith('/') ? matchingRoot.length : matchingRoot.length + 1,
  );
  let acc = matchingRoot.replace(/\/+$/, '');
  for (const part of rest.split('/').filter(Boolean)) {
    acc = `${acc}/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

/** Compute a smooth camera goal focused on a city. */
export function cityCameraGoal(placement: CityPlacement, id: number): CameraGoal {
  const half = placement.size / 2;
  const cx = placement.x + half;
  const cz = placement.z + half;
  const dist = Math.max(24, placement.size * 1.15);
  return {
    id,
    target: [cx, 0, cz],
    position: [cx + dist * 0.7, dist * 0.75, cz + dist * 0.85],
  };
}

/** Compute a smooth camera goal framing all cities in the world. */
export function worldCameraGoal(items: readonly CityRenderItem[], id: number): CameraGoal {
  if (items.length === 0) {
    return { id, position: [45, 55, 65], target: [0, 0, 0] };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const { placement } of items) {
    minX = Math.min(minX, placement.x);
    minZ = Math.min(minZ, placement.z);
    maxX = Math.max(maxX, placement.x + placement.size);
    maxZ = Math.max(maxZ, placement.z + placement.size);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(30, maxX - minX, maxZ - minZ);
  return {
    id,
    target: [cx, 0, cz],
    position: [cx + span * 0.55, span * 0.75, cz + span * 0.85],
  };
}

/** Compute a camera goal focused on a specific floor, house, or block. */
export function targetCameraGoal(
  placement: CityPlacement,
  target: SelectionTarget,
  id: number,
): CameraGoal {
  const rect =
    target.kind === 'floor'
      ? target.floor.rect
      : target.kind === 'house'
        ? target.house.rect
        : target.block.rect;

  const y =
    target.kind === 'floor'
      ? target.floor.y + target.floor.height / 2
      : target.kind === 'house'
        ? target.house.y + target.house.height / 2
        : target.block.y;

  const cx = placement.x + rect.x + rect.w / 2;
  const cz = placement.z + rect.z + rect.d / 2;
  const span = Math.max(rect.w, rect.d, target.kind === 'house' ? target.house.height : 4);
  const dist = Math.max(12, span * 1.45);

  return {
    id,
    target: [cx, y, cz],
    position: [cx + dist * 0.65, y + dist * 0.7, cz + dist * 0.75],
  };
}

/** Find the rendered `SelectionTarget` corresponding to a file-system path inside a city layout. */
export function findTargetInLayout(
  hostId: string,
  cityName: string,
  layout: CityLayout,
  path: string,
): SelectionTarget | null {
  const block = layout.blocks.find((b) => b.path === path);
  if (block) return { kind: 'block', hostId, cityName, block };

  const house = layout.houses.find((h) => h.path === path);
  if (house) {
    if (house.kind === 'house') {
      const firstFloor = layout.floors.find((f) => f.house === house.path);
      if (firstFloor) return { kind: 'floor', hostId, cityName, floor: firstFloor };
    }
    return { kind: 'house', hostId, cityName, house };
  }

  for (const h of layout.houses) {
    const idx = h.files.indexOf(path);
    if (idx !== -1) {
      const floor = layout.floors.find(
        (f) => f.house === h.path && idx >= f.fileStart && idx < f.fileStart + f.fileCount,
      );
      if (floor) return { kind: 'floor', hostId, cityName, floor };
    }
  }
  return null;
}

/** Search loaded nodes across all cities and return ranked hits with 3D targets. */
export function searchNodes(
  items: readonly CityRenderItem[],
  nodesByHost: ReadonlyMap<string, ReadonlyMap<string, FsNode>>,
  query: string,
  limit = 20,
): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const scored: { score: number; hit: SearchHit }[] = [];

  for (const item of items) {
    const hostMap = nodesByHost.get(item.city.hostId);
    if (!hostMap) continue;
    for (const node of hostMap.values()) {
      const nameLower = node.name.toLowerCase();
      const pathLower = node.path.toLowerCase();
      let score: number;
      if (nameLower === q) score = 100;
      else if (nameLower.startsWith(q)) score = 80;
      else if (nameLower.includes(q)) score = 60;
      else if (pathLower.includes(q)) score = 30;
      else continue;

      const target = findTargetInLayout(item.city.hostId, item.city.name, item.layout, node.path);
      scored.push({
        score,
        hit: {
          hostId: item.city.hostId,
          cityName: item.city.name,
          node,
          placement: item.placement,
          target,
        },
      });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.hit.node.name.length - b.hit.node.name.length ||
      a.hit.node.path.localeCompare(b.hit.node.path),
  );
  return scored.slice(0, limit).map((s) => s.hit);
}
