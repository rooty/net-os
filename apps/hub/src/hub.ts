import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, resolve, isAbsolute } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  AGENT_PATH,
  AgentToHubSchema,
  CLIENT_PATH,
  ClientToHubSchema,
  DEFAULT_HUB_PORT,
  PROTOCOL_VERSION,
  chunk,
  encode,
  parseMessage,
  type AgentToHub,
  type City,
  type ClientToHub,
  type FsDelta,
  type FsNode,
  type HubToAgent,
  type HubToClient,
} from '@net-os/protocol';

export interface HubOptions {
  /** Interface to bind (default 127.0.0.1). */
  host?: string;
  /** Port to bind, 0 for a random free port (default 7777). */
  port?: number;
  /** If set, agents must present this token. */
  agentToken?: string;
  /** If set, clients (and /api) must present this token. */
  clientToken?: string;
  /** How long the hub waits for an agent's expand reply (ms). */
  expandTimeoutMs?: number;
  /** How long a fresh connection may stay silent before sending hello (ms). */
  helloTimeoutMs?: number;
  /** Optional directory of built web assets (`apps/web/dist`) to serve over HTTP. */
  staticDir?: string;
  log?: (msg: string) => void;
}

export interface HubHandle {
  readonly port: number;
  /** `ws://host:port` base URL for agents and clients. */
  readonly url: string;
  cities(): City[];
  nodes(hostId: string): FsNode[];
  close(): Promise<void>;
}

interface CityState {
  city: City;
  nodes: Map<string, FsNode>;
  agent: WebSocket | null;
}

interface ClientState {
  ws: WebSocket;
  subscriptions: Set<string>;
}

interface PendingExpand {
  hostId: string;
  client: ClientState;
  timer: NodeJS.Timeout;
}

const NODE_CHUNK = 5000;
const CLOSE_AUTH = 4001;
const CLOSE_REPLACED = 4002;
const CLOSE_PROTOCOL = 4003;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function tokenMatches(expected: string | undefined, given: string | undefined): boolean {
  if (expected === undefined) return true;
  if (given === undefined) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startHub(options: HubOptions = {}): Promise<HubHandle> {
  const host = options.host ?? '127.0.0.1';
  const log = options.log ?? (() => {});
  const expandTimeoutMs = options.expandTimeoutMs ?? 15_000;
  const helloTimeoutMs = options.helloTimeoutMs ?? 5_000;

  const cities = new Map<string, CityState>();
  const clients = new Set<ClientState>();
  const pending = new Map<string, PendingExpand>();

  const send = (ws: WebSocket, msg: HubToAgent | HubToClient) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(encode(msg));
  };

  const cityList = (): City[] =>
    [...cities.values()].map((c) => ({ ...c.city, nodeCount: c.nodes.size }));

  const broadcastCities = () => {
    const msg: HubToClient = { type: 'hub.cities', cities: cityList() };
    for (const c of clients) send(c.ws, msg);
  };

  const sendNodes = (client: ClientState, hostId: string, nodes: FsNode[], reset: boolean) => {
    chunk(nodes, NODE_CHUNK).forEach((part, i) => {
      send(client.ws, { type: 'hub.nodes', hostId, reset: reset && i === 0, nodes: part });
    });
  };

  const publishNodes = (hostId: string, nodes: FsNode[], also?: ClientState) => {
    for (const c of clients) {
      if (c.subscriptions.has(hostId) || c === also) sendNodes(c, hostId, nodes, false);
    }
  };

  /** Merge nodes into the cache. A re-sent directory replaces its old subtree. */
  const mergeNodes = (state: CityState, nodes: FsNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'dir' && n.childrenLoaded) {
        const prefix = n.path.endsWith('/') ? n.path : n.path + '/';
        for (const key of state.nodes.keys()) {
          if (key.startsWith(prefix)) state.nodes.delete(key);
        }
      }
    }
    for (const n of nodes) state.nodes.set(n.path, n);
  };

  /** Apply incremental file-system deltas to the host cache. */
  const applyDeltas = (state: CityState, deltas: FsDelta[]) => {
    for (const d of deltas) {
      if (d.op === 'upsert') {
        state.nodes.set(d.node.path, d.node);
      } else {
        state.nodes.delete(d.path);
        const prefix = d.path.endsWith('/') ? d.path : d.path + '/';
        for (const key of state.nodes.keys()) {
          if (key.startsWith(prefix)) state.nodes.delete(key);
        }
      }
    }
  };

  // ---------------------------------------------------------------- agents

  function onAgent(ws: WebSocket) {
    let state: CityState | null = null;
    const helloTimer = setTimeout(() => ws.close(CLOSE_PROTOCOL, 'hello timeout'), helloTimeoutMs);

    ws.on('message', (raw: Buffer) => {
      const parsed = parseMessage(AgentToHubSchema, raw);
      if (!parsed.ok) {
        send(ws, { type: 'hub.error', message: parsed.error });
        return;
      }
      const msg: AgentToHub = parsed.message;

      if (!state) {
        if (msg.type !== 'agent.hello') {
          ws.close(CLOSE_PROTOCOL, 'expected agent.hello');
          return;
        }
        clearTimeout(helloTimer);
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          ws.close(CLOSE_PROTOCOL, `unsupported protocol ${msg.protocolVersion}`);
          return;
        }
        if (!tokenMatches(options.agentToken, msg.token)) {
          log(`agent ${msg.name} rejected: bad token`);
          ws.close(CLOSE_AUTH, 'unauthorized');
          return;
        }
        const existing = cities.get(msg.hostId);
        if (existing?.agent && existing.agent !== ws) {
          existing.agent.close(CLOSE_REPLACED, 'replaced by a newer connection');
        }
        state = {
          city: {
            hostId: msg.hostId,
            name: msg.name,
            platform: msg.platform,
            online: true,
            roots: msg.roots,
            nodeCount: 0,
            lastSeen: Date.now(),
          },
          nodes: new Map(),
          agent: ws,
        };
        cities.set(msg.hostId, state);
        log(`city online: ${msg.name} (${msg.hostId})`);
        send(ws, { type: 'hub.welcome', protocolVersion: PROTOCOL_VERSION });
        for (const c of clients) {
          if (c.subscriptions.has(msg.hostId)) sendNodes(c, msg.hostId, [], true);
        }
        broadcastCities();
        return;
      }

      state.city.lastSeen = Date.now();
      switch (msg.type) {
        case 'agent.hello':
          send(ws, { type: 'hub.error', message: 'duplicate hello' });
          break;
        case 'agent.snapshot':
          mergeNodes(state, msg.nodes);
          publishNodes(state.city.hostId, msg.nodes);
          if (msg.done) broadcastCities();
          break;
        case 'agent.expanded': {
          const req = pending.get(msg.requestId);
          if (req) {
            clearTimeout(req.timer);
            pending.delete(msg.requestId);
          }
          mergeNodes(state, msg.nodes);
          publishNodes(state.city.hostId, msg.nodes, req?.client);
          broadcastCities();
          break;
        }
        case 'agent.delta': {
          applyDeltas(state, msg.deltas);
          const out: HubToClient = {
            type: 'hub.delta',
            hostId: state.city.hostId,
            deltas: msg.deltas,
          };
          for (const c of clients) {
            if (c.subscriptions.has(state.city.hostId)) send(c.ws, out);
          }
          broadcastCities();
          break;
        }
        case 'agent.error': {
          log(`agent ${state.city.name} error: ${msg.message}`);
          const req = msg.requestId ? pending.get(msg.requestId) : undefined;
          if (req && msg.requestId) {
            clearTimeout(req.timer);
            pending.delete(msg.requestId);
            send(req.client.ws, {
              type: 'hub.error',
              requestId: msg.requestId,
              message: msg.message,
            });
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (!state || state.agent !== ws) return;
      state.agent = null;
      state.city.online = false;
      log(`city offline: ${state.city.name}`);
      for (const [id, req] of pending) {
        if (req.hostId === state.city.hostId) {
          clearTimeout(req.timer);
          pending.delete(id);
          send(req.client.ws, { type: 'hub.error', requestId: id, message: 'agent disconnected' });
        }
      }
      broadcastCities();
    });
  }

  // --------------------------------------------------------------- clients

  function onClient(ws: WebSocket) {
    let client: ClientState | null = null;
    const helloTimer = setTimeout(() => ws.close(CLOSE_PROTOCOL, 'hello timeout'), helloTimeoutMs);

    ws.on('message', (raw: Buffer) => {
      const parsed = parseMessage(ClientToHubSchema, raw);
      if (!parsed.ok) {
        send(ws, { type: 'hub.error', message: parsed.error });
        return;
      }
      const msg: ClientToHub = parsed.message;

      if (!client) {
        if (msg.type !== 'client.hello') {
          ws.close(CLOSE_PROTOCOL, 'expected client.hello');
          return;
        }
        clearTimeout(helloTimer);
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          ws.close(CLOSE_PROTOCOL, `unsupported protocol ${msg.protocolVersion}`);
          return;
        }
        if (!tokenMatches(options.clientToken, msg.token)) {
          ws.close(CLOSE_AUTH, 'unauthorized');
          return;
        }
        client = { ws, subscriptions: new Set() };
        clients.add(client);
        send(ws, { type: 'hub.welcome', protocolVersion: PROTOCOL_VERSION });
        send(ws, { type: 'hub.cities', cities: cityList() });
        return;
      }

      switch (msg.type) {
        case 'client.hello':
          send(ws, { type: 'hub.error', message: 'duplicate hello' });
          break;
        case 'client.subscribe': {
          client.subscriptions.add(msg.hostId);
          const state = cities.get(msg.hostId);
          sendNodes(client, msg.hostId, state ? [...state.nodes.values()] : [], true);
          break;
        }
        case 'client.unsubscribe':
          client.subscriptions.delete(msg.hostId);
          break;
        case 'client.expand': {
          const state = cities.get(msg.hostId);
          if (!state?.agent) {
            send(ws, { type: 'hub.error', message: `city ${msg.hostId} is offline` });
            break;
          }
          const requestId = randomUUID();
          const requester = client;
          const timer = setTimeout(() => {
            pending.delete(requestId);
            send(requester.ws, { type: 'hub.error', requestId, message: 'expand timed out' });
          }, expandTimeoutMs);
          pending.set(requestId, { hostId: msg.hostId, client: requester, timer });
          send(state.agent, { type: 'hub.expand', requestId, path: msg.path, depth: msg.depth });
          break;
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (client) clients.delete(client);
    });
  }

  // ------------------------------------------------------------------ http

  const staticRoot = options.staticDir ? resolve(options.staticDir) : null;

  function onHttp(req: IncomingMessage, res: ServerResponse) {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (pathname === '/api/cities') {
      const auth = req.headers.authorization;
      const given = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
      if (!tokenMatches(options.clientToken, given)) {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(cityList()));
      return;
    }
    if (staticRoot && (req.method === 'GET' || req.method === 'HEAD')) {
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const candidate = resolve(staticRoot, relPath);
      const rel = relative(staticRoot, candidate);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        res.writeHead(403).end();
        return;
      }
      void (async () => {
        let target = candidate;
        try {
          const st = await stat(target);
          if (st.isDirectory()) target = join(target, 'index.html');
          const body = await readFile(target);
          const mime = MIME_TYPES[extname(target)] ?? 'application/octet-stream';
          res
            .writeHead(200, { 'content-type': mime })
            .end(req.method === 'HEAD' ? undefined : body);
        } catch {
          // SPA fallback to index.html for unknown routes without an extension
          if (!extname(relPath)) {
            try {
              const index = await readFile(join(staticRoot, 'index.html'));
              res.writeHead(200, { 'content-type': MIME_TYPES['.html'] }).end(index);
              return;
            } catch {
              // fall through to 404
            }
          }
          res.writeHead(404).end();
        }
      })();
      return;
    }
    res.writeHead(404).end();
  }

  const server = createServer(onHttp);
  const agentWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
  const clientWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  agentWss.on('connection', onAgent);
  clientWss.on('connection', onClient);

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const wss = pathname === AGENT_PATH ? agentWss : pathname === CLIENT_PATH ? clientWss : null;
    if (!wss) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? DEFAULT_HUB_PORT, host, () => {
      server.off('error', reject);
      resolveListen();
    });
  });

  const port = (server.address() as AddressInfo).port;
  const url = `ws://${host.includes(':') ? `[${host}]` : host}:${port}`;
  log(`hub listening on ${url}`);

  return {
    port,
    url,
    cities: cityList,
    nodes: (hostId) => [...(cities.get(hostId)?.nodes.values() ?? [])],
    async close() {
      for (const req of pending.values()) clearTimeout(req.timer);
      pending.clear();
      for (const ws of [...agentWss.clients, ...clientWss.clients]) ws.terminate();
      agentWss.close();
      clientWss.close();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
