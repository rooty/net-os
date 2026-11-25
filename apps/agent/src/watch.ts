import { watch, type FSWatcher } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { FsDelta } from '@net-os/protocol';
import { DEFAULT_IGNORE, scan, statNode } from './scan.ts';

export interface WatchOptions {
  ignore?: readonly string[];
  debounceMs?: number;
  log?: (msg: string) => void;
}

export interface WatchHandle {
  close(): void;
}

function hasIgnoredSegment(relPath: string, ignore: Set<string>): boolean {
  if (!relPath) return false;
  for (const part of relPath.split(sep)) {
    if (ignore.has(part)) return true;
  }
  return false;
}

/**
 * Watch `roots` recursively for file-system changes and emit debounced
 * `FsDelta[]` batches. Never follows symlinks.
 */
export function watchRoots(
  roots: readonly string[],
  options: WatchOptions,
  onDeltas: (deltas: FsDelta[]) => void,
): WatchHandle {
  const ignore = new Set(options.ignore ?? DEFAULT_IGNORE);
  const debounceMs = options.debounceMs ?? 100;
  const log = options.log ?? (() => {});

  const watchers: FSWatcher[] = [];
  const pending = new Map<string, string>(); // fullPath -> root
  let timer: NodeJS.Timeout | null = null;
  let closed = false;

  const flush = async () => {
    timer = null;
    if (closed || pending.size === 0) return;
    const batch = [...pending.entries()];
    pending.clear();

    const byPath = new Map<string, FsDelta>();
    await Promise.all(
      batch.map(async ([fullPath, root]) => {
        const parent = fullPath === root ? null : dirname(fullPath);
        const node = await statNode(fullPath, parent);
        if (node.error === 'ENOENT') {
          byPath.set(fullPath, { op: 'remove', path: fullPath });
          return;
        }
        if (node.kind === 'dir') {
          const scanned = await scan(fullPath, {
            maxDepth: 1,
            ignore: [...ignore],
            rootParent: parent,
          });
          for (const n of scanned) byPath.set(n.path, { op: 'upsert', node: n });
          return;
        }
        byPath.set(fullPath, { op: 'upsert', node });
      }),
    );

    if (!closed && byPath.size > 0) {
      onDeltas([...byPath.values()]);
    }
  };

  const schedule = (fullPath: string, root: string) => {
    if (closed) return;
    pending.set(fullPath, root);
    if (!timer) {
      timer = setTimeout(() => {
        void flush();
      }, debounceMs);
    }
  };

  for (const rawRoot of roots) {
    const root = resolve(rawRoot);
    try {
      const watcher = watch(root, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const fullPath = resolve(root, filename);
        const rel = relative(root, fullPath);
        if (rel.startsWith('..') || hasIgnoredSegment(rel, ignore)) return;
        schedule(fullPath, root);
      });
      watcher.on('error', (err) => log(`watch error on ${root}: ${err.message}`));
      watchers.push(watcher);
    } catch (err) {
      log(`cannot watch ${root}: ${String(err)}`);
    }
  }

  return {
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      pending.clear();
      for (const w of watchers) w.close();
    },
  };
}

export { join };
