import { describe, expect, it } from 'vitest';
import {
  AgentToHubSchema,
  ClientToHubSchema,
  PROTOCOL_VERSION,
  chunk,
  encode,
  nodeId,
  parseMessage,
  parseNodeId,
} from './index.ts';

describe('protocol', () => {
  it('round-trips an agent hello', () => {
    const raw = encode({
      type: 'agent.hello',
      protocolVersion: PROTOCOL_VERSION,
      hostId: 'h1',
      name: 'box',
      roots: ['/home'],
    });
    const parsed = parseMessage(AgentToHubSchema, raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.message.type).toBe('agent.hello');
  });

  it('rejects invalid JSON and unknown message types', () => {
    expect(parseMessage(AgentToHubSchema, '{nope').ok).toBe(false);
    expect(parseMessage(ClientToHubSchema, JSON.stringify({ type: 'client.rm' })).ok).toBe(false);
  });

  it('rejects out-of-range expand depth', () => {
    const raw = JSON.stringify({ type: 'client.expand', hostId: 'h', path: '/', depth: 0 });
    expect(parseMessage(ClientToHubSchema, raw).ok).toBe(false);
  });

  it('accepts Buffer payloads', () => {
    const raw = Buffer.from(JSON.stringify({ type: 'client.subscribe', hostId: 'h' }));
    expect(parseMessage(ClientToHubSchema, raw).ok).toBe(true);
  });

  it('builds and parses node ids with colons in the path', () => {
    const id = nodeId('host-a', 'C:/Users/x');
    expect(id).toBe('host-a:C:/Users/x');
    expect(parseNodeId(id)).toEqual({ hostId: 'host-a', path: 'C:/Users/x' });
    expect(() => parseNodeId('nohost')).toThrow();
  });

  it('chunks arrays', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([[]]);
    expect(() => chunk([1], 0)).toThrow();
  });
});
