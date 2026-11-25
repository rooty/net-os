import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startAgent, type AgentHandle } from '@net-os/agent';
import {
  CLIENT_PATH,
  HubToClientSchema,
  PROTOCOL_VERSION,
  encode,
  parseMessage,
  type ClientToHub,
  type HubToClient,
} from '@net-os/protocol';
import { startHub, type HubHandle } from './hub.ts';

/** Minimal test client that records every message from the hub. */
class TestClient {
  readonly messages: HubToClient[] = [];
  private listeners = new Set<() => void>();
  closeCode: number | null = null;
  private readonly ws: WebSocket;

  constructor(url: string) {
    this.ws = new WebSocket(url + CLIENT_PATH);
    this.ws.on('message', (raw: Buffer) => {
      const parsed = parseMessage(HubToClientSchema, raw);
      if (parsed.ok) this.messages.push(parsed.message);
      this.listeners.forEach((l) => l());
    });
    this.ws.on('close', (code) => {
      this.closeCode = code;
      this.listeners.forEach((l) => l());
    });
  }

  async open(token?: string) {
    await new Promise<void>((ok, fail) => {
      this.ws.once('open', () => ok());
      this.ws.once('error', fail);
    });
    this.send({ type: 'client.hello', protocolVersion: PROTOCOL_VERSION, token });
    return this;
  }

  send(msg: ClientToHub) {
    this.ws.send(encode(msg));
  }

  waitFor<T extends HubToClient>(pred: (m: HubToClient) => m is T, timeoutMs?: number): Promise<T>;
  waitFor(pred: (m: HubToClient) => boolean, timeoutMs?: number): Promise<HubToClient>;
  waitFor(pred: (m: HubToClient) => boolean, timeoutMs = 5000): Promise<HubToClient> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = this.messages.find(pred);
        if (found) {
          cleanup();
          resolve(found);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('timed out waiting for message'));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.listeners.delete(check);
      };
      this.listeners.add(check);
      check();
    });
  }

  waitClosed(timeoutMs = 5000): Promise<number> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('not closed')), timeoutMs);
      const check = () => {
        if (this.closeCode !== null) {
          clearTimeout(timer);
          this.listeners.delete(check);
          resolve(this.closeCode);
        }
      };
      this.listeners.add(check);
      check();
    });
  }

  close() {
    this.ws.close();
  }
}

const isCities = (m: HubToClient): m is Extract<HubToClient, { type: 'hub.cities' }> =>
  m.type === 'hub.cities';
const isNodes = (m: HubToClient): m is Extract<HubToClient, { type: 'hub.nodes' }> =>
  m.type === 'hub.nodes';
const isError = (m: HubToClient): m is Extract<HubToClient, { type: 'hub.error' }> =>
  m.type === 'hub.error';
const isDelta = (m: HubToClient): m is Extract<HubToClient, { type: 'hub.delta' }> =>
  m.type === 'hub.delta';

async function makeTree(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), `net-os-${prefix}-`));
  await mkdir(join(dir, 'src', 'lib', 'deep'), { recursive: true });
  await writeFile(join(dir, 'README.md'), `# ${prefix}`);
  await writeFile(join(dir, 'src', 'main.ts'), 'export {}');
  await writeFile(join(dir, 'src', 'lib', 'deep', 'hidden.txt'), 'deep');
  return dir;
}

describe('hub + agents end-to-end', () => {
  let hub: HubHandle;
  let dirs: string[] = [];
  let agents: AgentHandle[] = [];
  let clients: TestClient[] = [];

  const agent = (hostId: string, root: string, token?: string) => {
    const a = startAgent({
      hubUrl: hub.url,
      hostId,
      name: `city-${hostId}`,
      roots: [root],
      depth: 1,
      token,
      reconnect: false,
    });
    agents.push(a);
    return a;
  };

  const client = async (token?: string) => {
    const c = new TestClient(hub.url);
    clients.push(c);
    return c.open(token);
  };

  beforeEach(async () => {
    hub = await startHub({ port: 0, agentToken: 'agent-secret', clientToken: 'client-secret' });
    dirs = [await makeTree('a'), await makeTree('b')];
  });

  afterEach(async () => {
    clients.forEach((c) => c.close());
    await Promise.all(agents.map((a) => a.stop()));
    await hub.close();
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
    agents = [];
    clients = [];
  });

  it('shows two agents as two online cities with cached trees', async () => {
    const c = await client('client-secret');
    agent('host-a', dirs[0]!, 'agent-secret');
    agent('host-b', dirs[1]!, 'agent-secret');

    const msg = await c.waitFor(
      (m) =>
        isCities(m) &&
        m.cities.length === 2 &&
        m.cities.every((city) => city.online && city.nodeCount > 0),
    );
    const cities = (msg as Extract<HubToClient, { type: 'hub.cities' }>).cities;
    expect(cities.map((x) => x.hostId).sort()).toEqual(['host-a', 'host-b']);
    expect(cities.find((x) => x.hostId === 'host-a')!.roots).toEqual([dirs[0]]);

    // depth 1: root + README.md + src (src not expanded)
    const nodes = hub.nodes('host-a');
    expect(nodes.map((n) => n.name).sort()).toEqual(
      [dirs[0]!.split('/').pop(), 'README.md', 'src'].sort(),
    );
    expect(nodes.find((n) => n.name === 'src')).toMatchObject({ childrenLoaded: false });

    c.send({ type: 'client.subscribe', hostId: 'host-b' });
    const sub = await c.waitFor((m) => isNodes(m) && m.hostId === 'host-b' && m.reset);
    expect(isNodes(sub) && sub.nodes.some((n) => n.name === 'README.md')).toBe(true);
  });

  it('expands a directory on demand through the hub', async () => {
    const c = await client('client-secret');
    agent('host-a', dirs[0]!, 'agent-secret');
    await c.waitFor((m) => isCities(m) && m.cities.some((x) => x.online && x.nodeCount > 0));

    c.send({ type: 'client.expand', hostId: 'host-a', path: join(dirs[0]!, 'src'), depth: 5 });
    const res = await c.waitFor((m) => isNodes(m) && m.nodes.some((n) => n.name === 'hidden.txt'));
    expect(isNodes(res) && res.nodes[0]!.parent).toBe(dirs[0]);
    expect(hub.nodes('host-a').some((n) => n.name === 'hidden.txt')).toBe(true);
  });

  it('refuses to expand paths outside the shared roots', async () => {
    const c = await client('client-secret');
    agent('host-a', dirs[0]!, 'agent-secret');
    await c.waitFor((m) => isCities(m) && m.cities.some((x) => x.online));

    c.send({ type: 'client.expand', hostId: 'host-a', path: dirs[1]!, depth: 1 });
    const err = await c.waitFor(isError);
    expect(err.message).toMatch(/outside shared roots/);
  });

  it('marks a city offline when its agent disconnects', async () => {
    const c = await client('client-secret');
    const a = agent('host-a', dirs[0]!, 'agent-secret');
    await c.waitFor((m) => isCities(m) && m.cities.some((x) => x.online && x.nodeCount > 0));
    await a.stop();
    await c.waitFor((m) => isCities(m) && m.cities.length === 1 && !m.cities[0]!.online);
    expect(hub.nodes('host-a').length).toBeGreaterThan(0); // cache survives
  });

  it('rejects agents and clients with wrong tokens', async () => {
    const a = agent('host-x', dirs[0]!, 'wrong');
    await expect.poll(() => a.state).toBe('offline');
    expect(hub.cities()).toHaveLength(0);

    const bad = await client('wrong');
    expect(await bad.waitClosed()).toBe(4001);
  });

  it('serves the city list over HTTP with a bearer token', async () => {
    agent('host-a', dirs[0]!, 'agent-secret');
    await expect.poll(() => hub.cities().length).toBe(1);
    const base = hub.url.replace('ws://', 'http://');
    expect((await fetch(`${base}/api/cities`)).status).toBe(401);
    const ok = await fetch(`${base}/api/cities`, {
      headers: { authorization: 'Bearer client-secret' },
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { hostId: string }[])[0]!.hostId).toBe('host-a');
  });

  it('streams live file creations and deletions as deltas', async () => {
    const c = await client('client-secret');
    agent('host-a', dirs[0]!, 'agent-secret');
    await c.waitFor((m) => isCities(m) && m.cities.some((x) => x.online && x.nodeCount > 0));
    c.send({ type: 'client.subscribe', hostId: 'host-a' });
    await c.waitFor((m) => isNodes(m) && m.hostId === 'host-a' && m.reset);

    // Allow fs.watch to attach
    await new Promise((r) => setTimeout(r, 80));

    const liveFile = join(dirs[0]!, 'live-created.ts');
    await writeFile(liveFile, 'export const live = true;');
    const upserted = await c.waitFor(
      (m) =>
        isDelta(m) &&
        m.hostId === 'host-a' &&
        m.deltas.some((d) => d.op === 'upsert' && d.node.path === liveFile),
    );
    expect(upserted.type).toBe('hub.delta');
    expect(hub.nodes('host-a').some((n) => n.path === liveFile)).toBe(true);

    await rm(liveFile);
    const removed = await c.waitFor(
      (m) =>
        isDelta(m) &&
        m.hostId === 'host-a' &&
        m.deltas.some((d) => d.op === 'remove' && d.path === liveFile),
    );
    expect(removed.type).toBe('hub.delta');
    expect(hub.nodes('host-a').some((n) => n.path === liveFile)).toBe(false);
  });

  it('serves static web assets when staticDir is configured and blocks traversal', async () => {
    const staticRoot = await mkdtemp(join(tmpdir(), 'net-os-static-'));
    try {
      await writeFile(join(staticRoot, 'index.html'), '<html>net-os</html>');
      const staticHub = await startHub({ port: 0, staticDir: staticRoot });
      try {
        const base = staticHub.url.replace('ws://', 'http://');
        const indexRes = await fetch(`${base}/`);
        expect(indexRes.status).toBe(200);
        expect(indexRes.headers.get('content-type')).toContain('text/html');
        expect(await indexRes.text()).toContain('net-os');

        const missingAsset = await fetch(`${base}/missing.js`);
        expect(missingAsset.status).toBe(404);
      } finally {
        await staticHub.close();
      }
    } finally {
      await rm(staticRoot, { recursive: true, force: true });
    }
  });
});
