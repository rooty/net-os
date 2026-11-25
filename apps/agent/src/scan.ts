import { lstat, readdir, readlink } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, isAbsolute } from 'node:path';
import type { FsNode, NodeKind } from '@net-os/protocol';

export interface ScanOptions {
  /** How many directory levels below `root` to read (0 = root only). */
  maxDepth: number;
  /** Entry names to skip entirely (exact match, e.g. `.git`). */
  ignore?: readonly string[];
  /** Soft cap on the number of returned nodes. */
  maxNodes?: number;
  /** Parent path to put on the root node (`null` for a scan root). */
  rootParent?: string | null;
}

export const DEFAULT_IGNORE: readonly string[] = ['.git', 'node_modules'];

function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return 'EUNKNOWN';
}

export async function statNode(path: string, parent: string | null): Promise<FsNode> {
  const name = basename(path) || path;
  try {
    const st = await lstat(path);
    const kind: NodeKind = st.isDirectory()
      ? 'dir'
      : st.isFile()
        ? 'file'
        : st.isSymbolicLink()
          ? 'symlink'
          : 'other';
    const node: FsNode = {
      path,
      parent,
      name,
      kind,
      size: kind === 'file' ? st.size : 0,
      mtime: Math.round(st.mtimeMs),
    };
    if (kind === 'file') {
      const ext = extname(name).slice(1).toLowerCase();
      if (ext) node.ext = ext;
    } else if (kind === 'symlink') {
      try {
        node.target = await readlink(path);
      } catch {
        // dangling or unreadable link: keep the node without a target
      }
    }
    return node;
  } catch (err) {
    return { path, parent, name, kind: 'other', size: 0, mtime: 0, error: errorCode(err) };
  }
}

/**
 * Breadth-first scan of `root`. Never follows symlinks, never throws on
 * per-entry errors (they are reported in `node.error`).
 */
export async function scan(root: string, options: ScanOptions): Promise<FsNode[]> {
  const ignore = new Set(options.ignore ?? DEFAULT_IGNORE);
  const maxNodes = options.maxNodes ?? Number.POSITIVE_INFINITY;
  const rootPath = resolve(root);

  const nodes: FsNode[] = [];
  let queue: { path: string; parent: string | null; depth: number }[] = [
    { path: rootPath, parent: options.rootParent ?? null, depth: 0 },
  ];

  while (queue.length > 0) {
    const level = queue;
    queue = [];
    const levelNodes = await Promise.all(level.map((e) => statNode(e.path, e.parent)));

    for (let i = 0; i < level.length; i++) {
      const entry = level[i]!;
      const node = levelNodes[i]!;
      nodes.push(node);
      if (node.kind !== 'dir' || node.error) continue;

      let names: string[];
      try {
        names = (await readdir(node.path)).filter((n) => !ignore.has(n)).sort();
      } catch (err) {
        node.error = errorCode(err);
        node.childCount = 0;
        node.childrenLoaded = false;
        continue;
      }
      node.childCount = names.length;

      const pending = queue.length + (level.length - i - 1);
      const fits = nodes.length + pending + names.length <= maxNodes;
      if (entry.depth < options.maxDepth && fits) {
        node.childrenLoaded = true;
        for (const n of names) {
          queue.push({ path: join(node.path, n), parent: node.path, depth: entry.depth + 1 });
        }
      } else {
        node.childrenLoaded = names.length === 0;
      }
    }
  }
  return nodes;
}

/** True if `path` is `root` itself or lies inside it (no `..` escapes). */
export function isWithin(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
