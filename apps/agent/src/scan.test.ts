import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadOrCreateHostId } from './identity.ts';
import { isWithin, scan } from './scan.ts';

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'net-os-scan-'));
  await mkdir(join(root, 'docs', 'deep', 'deeper'), { recursive: true });
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
  await mkdir(join(root, 'empty'));
  await writeFile(join(root, 'a.TXT'), 'hello');
  await writeFile(join(root, 'docs', 'readme.md'), '# hi');
  await writeFile(join(root, 'docs', 'deep', 'deeper', 'bottom.bin'), 'x');
  await symlink(join(root, 'docs'), join(root, 'link-to-docs'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const byName = <T extends { name: string }>(nodes: T[], name: string) =>
  nodes.find((n) => n.name === name);

describe('scan', () => {
  it('builds a flat tree with parent links and file metadata', async () => {
    const nodes = await scan(root, { maxDepth: 10 });
    const rootNode = nodes[0]!;
    expect(rootNode.path).toBe(root);
    expect(rootNode.parent).toBeNull();
    expect(rootNode.kind).toBe('dir');

    const a = byName(nodes, 'a.TXT')!;
    expect(a).toMatchObject({ kind: 'file', size: 5, ext: 'txt', parent: root });
    expect(byName(nodes, 'bottom.bin')!.parent).toBe(join(root, 'docs', 'deep', 'deeper'));
    expect(byName(nodes, 'empty')).toMatchObject({ childCount: 0, childrenLoaded: true });
  });

  it('skips ignored names by default', async () => {
    const nodes = await scan(root, { maxDepth: 10 });
    expect(byName(nodes, 'node_modules')).toBeUndefined();
    expect(nodes[0]!.childCount).toBe(4); // a.TXT, docs, empty, link-to-docs
  });

  it('does not follow symlinks', async () => {
    const nodes = await scan(root, { maxDepth: 10 });
    const link = byName(nodes, 'link-to-docs')!;
    expect(link).toMatchObject({ kind: 'symlink', target: join(root, 'docs') });
    expect(nodes.filter((n) => n.name === 'readme.md')).toHaveLength(1);
  });

  it('respects maxDepth and marks unloaded directories', async () => {
    const nodes = await scan(root, { maxDepth: 1 });
    const docs = byName(nodes, 'docs')!;
    expect(docs).toMatchObject({ childrenLoaded: false, childCount: 2 });
    expect(byName(nodes, 'readme.md')).toBeUndefined();
  });

  it('respects maxNodes', async () => {
    const nodes = await scan(root, { maxDepth: 10, maxNodes: 3 });
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.childrenLoaded).toBe(false);
  });

  it('reports missing paths as errors instead of throwing', async () => {
    const nodes = await scan(join(root, 'missing'), { maxDepth: 1 });
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.error).toBe('ENOENT');
  });

  it('can attach a sub-scan to its parent', async () => {
    const nodes = await scan(join(root, 'docs'), { maxDepth: 1, rootParent: root });
    expect(nodes[0]!.parent).toBe(root);
  });
});

describe('isWithin', () => {
  it('detects escapes', () => {
    expect(isWithin('/a/b', '/a/b')).toBe(true);
    expect(isWithin('/a/b', '/a/b/c')).toBe(true);
    expect(isWithin('/a/b', '/a/b/../c')).toBe(false);
    expect(isWithin('/a/b', '/a/bc')).toBe(false);
  });
});

describe('loadOrCreateHostId', () => {
  it('creates a stable id', async () => {
    const file = join(root, 'state', 'agent.json');
    const first = await loadOrCreateHostId(file);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(await loadOrCreateHostId(file)).toBe(first);
  });
});
