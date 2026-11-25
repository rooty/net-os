import { platform } from 'node:os';
import { resolve } from 'node:path';
import WebSocket from 'ws';
import {
  AGENT_PATH,
  HubToAgentSchema,
  PROTOCOL_VERSION,
  chunk,
  encode,
  parseMessage,
  type AgentToHub,
  type HubToAgent,
} from '@net-os/protocol';
import { DEFAULT_IGNORE, isWithin, scan } from './scan.ts';
import { watchRoots, type WatchHandle } from './watch.ts';

export interface AgentOptions {
  /** Hub base URL, e.g. `ws://127.0.0.1:7777`. */
  hubUrl: string;
  hostId: string;
  /** Human-readable city name. */
  name: string;
  roots: string[];
  /** Initial snapshot depth. */
  depth: number;
  ignore?: readonly string[];
  token?: string;
  /** Max nodes per snapshot message. */
  chunkSize?: number;
  /** Max nodes per root in the initial snapshot. */
  maxNodes?: number;
  /** Reconnect automatically after the connection drops (default true). */
  reconnect?: boolean;
  /** Watch roots for live file-system deltas (default true). */
  watch?: boolean;
  log?: (msg: string) => void;
}

export type AgentState = 'connecting' | 'online' | 'offline' | 'stopped';

export interface AgentHandle {
  readonly state: AgentState;
  stop(): Promise<void>;
}

export function startAgent(options: AgentOptions): AgentHandle {
  const roots = options.roots.map((r) => resolve(r));
  const ignore = options.ignore ?? DEFAULT_IGNORE;
  const chunkSize = options.chunkSize ?? 5000;
  const log = options.log ?? (() => {});
  const url = options.hubUrl.replace(/\/+$/, '') + AGENT_PATH;

  let state: AgentState = 'connecting';
  let ws: WebSocket | null = null;
  let watcher: WatchHandle | null = null;
  let attempt = 0;
  let retryTimer: NodeJS.Timeout | null = null;

  const send = (socket: WebSocket, msg: AgentToHub) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(encode(msg));
  };

  async function sendSnapshots(socket: WebSocket) {
    for (const root of roots) {
      const nodes = await scan(root, {
        maxDepth: options.depth,
        ignore,
        maxNodes: options.maxNodes,
      });
      const parts = chunk(nodes, chunkSize);
      parts.forEach((part, i) => {
        send(socket, { type: 'agent.snapshot', root, nodes: part, done: i === parts.length - 1 });
      });
      log(`snapshot ${root}: ${nodes.length} nodes`);
    }
  }

  async function handle(socket: WebSocket, msg: HubToAgent) {
    switch (msg.type) {
      case 'hub.welcome':
        state = 'online';
        attempt = 0;
        log(`connected to ${url}`);
        await sendSnapshots(socket);
        if (options.watch !== false && !watcher && state === 'online') {
          watcher = watchRoots(roots, { ignore, log }, (deltas) => {
            if (ws?.readyState === WebSocket.OPEN) {
              send(ws, { type: 'agent.delta', deltas });
            }
          });
        }
        break;
      case 'hub.expand': {
        const path = resolve(msg.path);
        if (!roots.some((r) => isWithin(r, path))) {
          send(socket, {
            type: 'agent.error',
            requestId: msg.requestId,
            message: `path outside shared roots: ${msg.path}`,
          });
          return;
        }
        const nodes = await scan(path, {
          maxDepth: msg.depth,
          ignore,
          maxNodes: options.maxNodes,
          rootParent: roots.includes(path) ? null : resolve(path, '..'),
        });
        send(socket, { type: 'agent.expanded', requestId: msg.requestId, path, nodes });
        break;
      }
      case 'hub.error':
        log(`hub error: ${msg.message}`);
        break;
    }
  }

  function connect() {
    if (state === 'stopped') return;
    state = 'connecting';
    const socket = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 });
    ws = socket;

    socket.on('open', () => {
      send(socket, {
        type: 'agent.hello',
        protocolVersion: PROTOCOL_VERSION,
        hostId: options.hostId,
        name: options.name,
        platform: platform(),
        roots,
        token: options.token,
      });
    });

    socket.on('message', (raw: WebSocket.RawData) => {
      const parsed = parseMessage(HubToAgentSchema, raw);
      if (!parsed.ok) {
        log(`bad message from hub: ${parsed.error}`);
        return;
      }
      handle(socket, parsed.message).catch((err: unknown) => {
        log(`error handling ${parsed.message.type}: ${String(err)}`);
      });
    });

    socket.on('close', (code, reason) => {
      if (ws === socket) ws = null;
      if (state === 'stopped') return;
      state = 'offline';
      log(`disconnected (${code} ${reason.toString()})`);
      if (options.reconnect === false || code === 4001 /* auth */) return;
      const delay = Math.min(30_000, 500 * 2 ** attempt++);
      retryTimer = setTimeout(connect, delay);
    });

    socket.on('error', (err) => log(`socket error: ${err.message}`));
  }

  connect();

  return {
    get state() {
      return state;
    },
    async stop() {
      state = 'stopped';
      if (retryTimer) clearTimeout(retryTimer);
      watcher?.close();
      watcher = null;
      const socket = ws;
      if (!socket || socket.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((done) => {
        socket.once('close', () => done());
        socket.close(1000, 'agent stopped');
      });
    },
  };
}
