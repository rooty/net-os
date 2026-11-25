import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Return the stable host id stored in `stateFile`, creating it on first run.
 * The id identifies this machine (city) across restarts and reconnects.
 */
export async function loadOrCreateHostId(stateFile: string): Promise<string> {
  try {
    const data: unknown = JSON.parse(await readFile(stateFile, 'utf8'));
    if (
      data &&
      typeof data === 'object' &&
      'hostId' in data &&
      typeof data.hostId === 'string' &&
      data.hostId
    ) {
      return data.hostId;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const hostId = randomUUID();
  await mkdir(dirname(stateFile), { recursive: true });
  await writeFile(stateFile, JSON.stringify({ hostId }, null, 2) + '\n', { mode: 0o600 });
  return hostId;
}
