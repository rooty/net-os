/**
 * Wire protocol shared by agent, hub and web client.
 *
 * Topology:  agent --(ws /agent)--> hub <--(ws /client)-- web
 * Every message is a JSON object with a `type` discriminator.
 */
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

export const AGENT_PATH = '/agent';
export const CLIENT_PATH = '/client';
export const DEFAULT_HUB_PORT = 7777;

// ---------------------------------------------------------------------------
// Domain model
// ---------------------------------------------------------------------------

export const NodeKindSchema = z.enum(['dir', 'file', 'symlink', 'other']);
export type NodeKind = z.infer<typeof NodeKindSchema>;

/**
 * One file-system entry on a host. Nodes are transferred as a flat list;
 * the tree is rebuilt from `parent` links. `path` is absolute on its host.
 */
export const FsNodeSchema = z.object({
  path: z.string().min(1),
  /** Absolute path of the parent directory, `null` for a scan root. */
  parent: z.string().nullable(),
  name: z.string(),
  kind: NodeKindSchema,
  /** Bytes for files, 0 for everything else. */
  size: z.number().nonnegative(),
  /** Modification time, ms since epoch. */
  mtime: z.number(),
  /** Lower-case file extension without the dot. */
  ext: z.string().optional(),
  /** Symlink target (symlinks are never followed). */
  target: z.string().optional(),
  /** Number of visible (non-ignored) entries in a directory. */
  childCount: z.number().int().nonnegative().optional(),
  /** `false` when the directory has children that were not sent yet. */
  childrenLoaded: z.boolean().optional(),
  /** Error code (e.g. `EACCES`) if the entry could not be read. */
  error: z.string().optional(),
});
export type FsNode = z.infer<typeof FsNodeSchema>;

/** A host (computer) rendered as a city. */
export const CitySchema = z.object({
  hostId: z.string().min(1),
  name: z.string(),
  platform: z.string().optional(),
  online: z.boolean(),
  roots: z.array(z.string()),
  nodeCount: z.number().int().nonnegative(),
  /** ms since epoch of the last message from the agent. */
  lastSeen: z.number(),
});
export type City = z.infer<typeof CitySchema>;

/** Globally unique node address: `<hostId>:<absolute path>`. */
export type NodeId = `${string}:${string}`;

export function nodeId(hostId: string, path: string): NodeId {
  return `${hostId}:${path}`;
}

export function parseNodeId(id: string): { hostId: string; path: string } {
  const i = id.indexOf(':');
  if (i <= 0) throw new Error(`Invalid node id: ${id}`);
  return { hostId: id.slice(0, i), path: id.slice(i + 1) };
}

// ---------------------------------------------------------------------------
// agent -> hub
// ---------------------------------------------------------------------------

const AgentHello = z.object({
  type: z.literal('agent.hello'),
  protocolVersion: z.number().int(),
  hostId: z.string().min(1),
  name: z.string().min(1),
  platform: z.string().optional(),
  roots: z.array(z.string().min(1)).min(1),
  token: z.string().optional(),
});

const AgentSnapshot = z.object({
  type: z.literal('agent.snapshot'),
  root: z.string(),
  nodes: z.array(FsNodeSchema),
  /** `true` on the last chunk of this root's snapshot. */
  done: z.boolean(),
});

const AgentExpanded = z.object({
  type: z.literal('agent.expanded'),
  requestId: z.string(),
  path: z.string(),
  nodes: z.array(FsNodeSchema),
});

const AgentError = z.object({
  type: z.literal('agent.error'),
  requestId: z.string().optional(),
  message: z.string(),
});

export const FsDeltaSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert'), node: FsNodeSchema }),
  z.object({ op: z.literal('remove'), path: z.string().min(1) }),
]);
export type FsDelta = z.infer<typeof FsDeltaSchema>;

const AgentDelta = z.object({
  type: z.literal('agent.delta'),
  deltas: z.array(FsDeltaSchema).min(1),
});

export const AgentToHubSchema = z.discriminatedUnion('type', [
  AgentHello,
  AgentSnapshot,
  AgentExpanded,
  AgentDelta,
  AgentError,
]);
export type AgentToHub = z.infer<typeof AgentToHubSchema>;

// ---------------------------------------------------------------------------
// hub -> agent
// ---------------------------------------------------------------------------

const HubWelcome = z.object({
  type: z.literal('hub.welcome'),
  protocolVersion: z.number().int(),
});

const HubExpand = z.object({
  type: z.literal('hub.expand'),
  requestId: z.string(),
  path: z.string(),
  depth: z.number().int().min(1).max(32),
});

const HubError = z.object({
  type: z.literal('hub.error'),
  requestId: z.string().optional(),
  message: z.string(),
});

export const HubToAgentSchema = z.discriminatedUnion('type', [HubWelcome, HubExpand, HubError]);
export type HubToAgent = z.infer<typeof HubToAgentSchema>;

// ---------------------------------------------------------------------------
// client -> hub
// ---------------------------------------------------------------------------

const ClientHello = z.object({
  type: z.literal('client.hello'),
  protocolVersion: z.number().int(),
  token: z.string().optional(),
});

const ClientSubscribe = z.object({
  type: z.literal('client.subscribe'),
  hostId: z.string(),
});

const ClientUnsubscribe = z.object({
  type: z.literal('client.unsubscribe'),
  hostId: z.string(),
});

const ClientExpand = z.object({
  type: z.literal('client.expand'),
  hostId: z.string(),
  path: z.string(),
  depth: z.number().int().min(1).max(32),
});

export const ClientToHubSchema = z.discriminatedUnion('type', [
  ClientHello,
  ClientSubscribe,
  ClientUnsubscribe,
  ClientExpand,
]);
export type ClientToHub = z.infer<typeof ClientToHubSchema>;

// ---------------------------------------------------------------------------
// hub -> client
// ---------------------------------------------------------------------------

const HubCities = z.object({
  type: z.literal('hub.cities'),
  cities: z.array(CitySchema),
});

const HubNodes = z.object({
  type: z.literal('hub.nodes'),
  hostId: z.string(),
  /** `true`: replace everything known about this host with `nodes`. */
  reset: z.boolean(),
  nodes: z.array(FsNodeSchema),
});

const HubDelta = z.object({
  type: z.literal('hub.delta'),
  hostId: z.string(),
  deltas: z.array(FsDeltaSchema).min(1),
});

export const HubToClientSchema = z.discriminatedUnion('type', [
  HubWelcome,
  HubCities,
  HubNodes,
  HubDelta,
  HubError,
]);
export type HubToClient = z.infer<typeof HubToClientSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export type ParseResult<T> = { ok: true; message: T } | { ok: false; error: string };

/** Parse a raw WebSocket payload against one of the message schemas. */
export function parseMessage<T>(
  schema: z.ZodType<T>,
  raw: string | Uint8Array | ArrayBuffer | Uint8Array[],
): ParseResult<T> {
  let data: unknown;
  try {
    let text: string;
    if (typeof raw === 'string') {
      text = raw;
    } else if (Array.isArray(raw)) {
      const total = raw.reduce((s, b) => s + b.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const b of raw) {
        merged.set(b, offset);
        offset += b.byteLength;
      }
      text = new TextDecoder().decode(merged);
    } else {
      text = new TextDecoder().decode(raw);
    }
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid JSON' };
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: z.prettifyError(result.error) };
  }
  return { ok: true, message: result.data };
}

export function encode(message: AgentToHub | HubToAgent | ClientToHub | HubToClient): string {
  return JSON.stringify(message);
}

/** Split an array into chunks of at most `size` items (always at least one chunk). */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunk size must be positive');
  if (items.length === 0) return [[]];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
