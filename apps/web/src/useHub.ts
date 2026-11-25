import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CLIENT_PATH,
  HubToClientSchema,
  PROTOCOL_VERSION,
  encode,
  nodeId,
  parseMessage,
  type City,
  type ClientToHub,
  type FsDelta,
  type FsNode,
} from '@net-os/protocol';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface HubState {
  status: ConnectionStatus;
  error: string | null;
  cities: City[];
  /** `hostId -> Map<path, FsNode>` */
  nodesByHost: Map<string, Map<string, FsNode>>;
  /** Recently upserted `hostId:path` keys for brief highlight animation. */
  recentIds: Set<string>;
  expand: (hostId: string, path: string, depth?: number) => void;
  reconnect: () => void;
}

export function defaultHubWsUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const override = params.get('hub') || window.localStorage.getItem('net-os.hubUrl');
  if (override) {
    const clean = override.replace(/\/+$/, '');
    return clean.endsWith(CLIENT_PATH) ? clean : clean + CLIENT_PATH;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${CLIENT_PATH}`;
}

export function defaultClientToken(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') ?? window.localStorage.getItem('net-os.clientToken') ?? '';
}

function mergeIntoHostMap(
  prev: Map<string, Map<string, FsNode>>,
  hostId: string,
  nodes: FsNode[],
  reset: boolean,
): Map<string, Map<string, FsNode>> {
  const next = new Map(prev);
  const hostMap = reset ? new Map<string, FsNode>() : new Map(prev.get(hostId) ?? []);
  for (const n of nodes) {
    if (n.kind === 'dir' && n.childrenLoaded) {
      const prefix = n.path.endsWith('/') ? n.path : n.path + '/';
      for (const key of hostMap.keys()) {
        if (key.startsWith(prefix)) hostMap.delete(key);
      }
    }
  }
  for (const n of nodes) hostMap.set(n.path, n);
  next.set(hostId, hostMap);
  return next;
}

function applyDeltasToHostMap(
  prev: Map<string, Map<string, FsNode>>,
  hostId: string,
  deltas: FsDelta[],
): Map<string, Map<string, FsNode>> {
  const next = new Map(prev);
  const hostMap = new Map(prev.get(hostId) ?? []);
  for (const d of deltas) {
    if (d.op === 'upsert') {
      hostMap.set(d.node.path, d.node);
    } else {
      hostMap.delete(d.path);
      const prefix = d.path.endsWith('/') ? d.path : d.path + '/';
      for (const key of hostMap.keys()) {
        if (key.startsWith(prefix)) hostMap.delete(key);
      }
    }
  }
  next.set(hostId, hostMap);
  return next;
}

export function useHub(wsUrl: string, token?: string): HubState {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [cities, setCities] = useState<City[]>([]);
  const [nodesByHost, setNodesByHost] = useState<Map<string, Map<string, FsNode>>>(() => new Map());
  const [recentIds, setRecentIds] = useState<Set<string>>(() => new Set());

  const wsRef = useRef<WebSocket | null>(null);
  const subscribedRef = useRef<Set<string>>(new Set());
  const [epoch, setEpoch] = useState(0);

  const send = useCallback((msg: ClientToHub) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(encode(msg));
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let retryTimer: number | undefined;
    let attempt = 0;

    const flashIds = (ids: string[]) => {
      if (ids.length === 0) return;
      setRecentIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      window.setTimeout(() => {
        if (disposed) return;
        setRecentIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.delete(id);
          return next;
        });
      }, 1500);
    };

    const connect = () => {
      if (disposed) return;
      setStatus('connecting');
      subscribedRef.current.clear();

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        if (disposed) return;
        send({ type: 'client.hello', protocolVersion: PROTOCOL_VERSION, token });
      });

      ws.addEventListener('message', (event: MessageEvent<string | ArrayBuffer>) => {
        if (disposed) return;
        const parsed = parseMessage(HubToClientSchema, event.data);
        if (!parsed.ok) {
          setError(`Protocol error: ${parsed.error}`);
          return;
        }
        const msg = parsed.message;
        switch (msg.type) {
          case 'hub.welcome':
            attempt = 0;
            setStatus('connected');
            setError(null);
            break;
          case 'hub.cities':
            setCities(msg.cities);
            for (const c of msg.cities) {
              if (!subscribedRef.current.has(c.hostId)) {
                subscribedRef.current.add(c.hostId);
                send({ type: 'client.subscribe', hostId: c.hostId });
              }
            }
            break;
          case 'hub.nodes':
            setNodesByHost((prev) => mergeIntoHostMap(prev, msg.hostId, msg.nodes, msg.reset));
            break;
          case 'hub.delta': {
            setNodesByHost((prev) => applyDeltasToHostMap(prev, msg.hostId, msg.deltas));
            const upserted = msg.deltas
              .filter((d): d is Extract<FsDelta, { op: 'upsert' }> => d.op === 'upsert')
              .map((d) => nodeId(msg.hostId, d.node.path));
            flashIds(upserted);
            break;
          }
          case 'hub.error':
            setError(msg.message);
            break;
        }
      });

      ws.addEventListener('close', (ev) => {
        if (wsRef.current === ws) wsRef.current = null;
        if (disposed) return;
        setStatus('disconnected');
        if (ev.code === 4001) {
          setError('Unauthorized: invalid client token');
          return;
        }
        const delay = Math.min(15_000, 500 * 2 ** attempt++);
        retryTimer = window.setTimeout(connect, delay);
      });

      ws.addEventListener('error', () => {
        if (!disposed) setError(`Unable to reach hub at ${wsUrl}`);
      });
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [wsUrl, token, epoch, send]);

  const expand = useCallback(
    (hostId: string, path: string, depth = 2) => {
      send({ type: 'client.expand', hostId, path, depth });
    },
    [send],
  );

  const reconnect = useCallback(() => {
    setError(null);
    setEpoch((e) => e + 1);
  }, []);

  return { status, error, cities, nodesByHost, recentIds, expand, reconnect };
}
