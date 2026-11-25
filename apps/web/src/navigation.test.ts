import { describe, expect, it } from 'vitest';
import { layoutCity, layoutWorld } from '@net-os/layout';
import type { City, FsNode } from '@net-os/protocol';
import {
  buildBreadcrumbs,
  findTargetInLayout,
  searchNodes,
  targetCameraGoal,
  type CityRenderItem,
} from './navigation.ts';

const dir = (path: string, parent: string | null): FsNode => ({
  path,
  parent,
  name: path.split('/').pop() || path,
  kind: 'dir',
  size: 0,
  mtime: 0,
  childrenLoaded: true,
});

const file = (path: string, parent: string, size = 10): FsNode => ({
  path,
  parent,
  name: path.split('/').pop()!,
  kind: 'file',
  size,
  mtime: 0,
  ext: path.split('.').pop(),
});

describe('navigation', () => {
  const nodes: FsNode[] = [
    dir('/repo', null),
    dir('/repo/src', '/repo'),
    file('/repo/src/index.ts', '/repo/src'),
    file('/repo/src/app.tsx', '/repo/src'),
    file('/repo/README.md', '/repo'),
  ];
  const city: City = {
    hostId: 'h1',
    name: 'dev',
    online: true,
    roots: ['/repo'],
    nodeCount: nodes.length,
    lastSeen: 0,
  };
  const layout = layoutCity(nodes);
  const placement = layoutWorld([{ id: 'h1', size: layout.size }])[0]!;
  const items: CityRenderItem[] = [{ city, layout, placement }];
  const nodesByHost = new Map([['h1', new Map(nodes.map((n) => [n.path, n]))]]);

  it('builds breadcrumbs from the matching root', () => {
    expect(buildBreadcrumbs(['/repo'], '/repo')).toEqual([{ label: 'repo', path: '/repo' }]);
    expect(buildBreadcrumbs(['/repo'], '/repo/src/index.ts')).toEqual([
      { label: 'repo', path: '/repo' },
      { label: 'src', path: '/repo/src' },
      { label: 'index.ts', path: '/repo/src/index.ts' },
    ]);
  });

  it('finds floors, houses, and blocks in layout', () => {
    expect(findTargetInLayout('h1', 'dev', layout, '/repo')?.kind).toBe('block');
    expect(findTargetInLayout('h1', 'dev', layout, '/repo/src')?.kind).toBe('floor');
    expect(findTargetInLayout('h1', 'dev', layout, '/repo/src/app.tsx')?.kind).toBe('floor');
  });

  it('ranks exact and prefix name matches first in searchNodes', () => {
    const hits = searchNodes(items, nodesByHost, 'index.ts');
    expect(hits[0]?.node.path).toBe('/repo/src/index.ts');
    expect(hits[0]?.target?.kind).toBe('floor');

    const dirHits = searchNodes(items, nodesByHost, 'src');
    expect(dirHits[0]?.node.path).toBe('/repo/src');
  });

  it('computes a finite camera goal for a target', () => {
    const target = findTargetInLayout('h1', 'dev', layout, '/repo/src/index.ts')!;
    const goal = targetCameraGoal(placement, target, 1);
    expect(goal.position.every(Number.isFinite)).toBe(true);
    expect(goal.target.every(Number.isFinite)).toBe(true);
    expect(goal.position[1]).toBeGreaterThan(goal.target[1]);
  });
});
