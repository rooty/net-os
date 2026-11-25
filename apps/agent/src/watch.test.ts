import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FsDelta } from '@net-os/protocol';
import { watchRoots, type WatchHandle } from './watch.ts';

describe('watchRoots', () => {
  let root: string;
  let watcher: WatchHandle | null = null;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'net-os-watch-'));
    await mkdir(join(root, '.git'), { recursive: true });
  });

  afterEach(async () => {
    watcher?.close();
    watcher = null;
    await rm(root, { recursive: true, force: true });
  });

  it('emits upsert and remove deltas and skips ignored directories', async () => {
    const received: FsDelta[] = [];
    watcher = watchRoots([root], { debounceMs: 30 }, (deltas) => {
      received.push(...deltas);
    });

    // Give FSEvents / OS watcher a brief moment to attach
    await new Promise((r) => setTimeout(r, 50));

    const filePath = join(root, 'live.txt');
    await writeFile(join(root, '.git', 'ignored.txt'), 'skip');
    await writeFile(filePath, 'hello');

    await expect
      .poll(() => received.some((d) => d.op === 'upsert' && d.node.path === filePath), {
        timeout: 3000,
      })
      .toBe(true);
    expect(received.some((d) => (d.op === 'upsert' ? d.node.path : d.path).includes('.git'))).toBe(
      false,
    );

    await rm(filePath);
    await expect
      .poll(() => received.some((d) => d.op === 'remove' && d.path === filePath), {
        timeout: 3000,
      })
      .toBe(true);
  });
});
