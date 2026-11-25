#!/usr/bin/env node
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_HUB_PORT } from '@net-os/protocol';
import { startAgent } from './agent.ts';
import { loadOrCreateHostId } from './identity.ts';
import { DEFAULT_IGNORE } from './scan.ts';

const HELP = `net-os agent: shares this machine's file system with a net-os hub (read-only)

Usage: net-os-agent [options]

  --hub <url>        hub URL (default ws://127.0.0.1:${DEFAULT_HUB_PORT})
  --name <name>      city name (default: hostname)
  --root <dir>       directory to share, repeatable (default: current dir)
  --depth <n>        initial snapshot depth (default 3)
  --ignore <name>    entry name to skip, repeatable (default: ${DEFAULT_IGNORE.join(', ')})
  --max-nodes <n>    max nodes per root in the snapshot (default 200000)
  --state <file>     where the host id is stored (default ~/.net-os/agent.json)
  --host-id <id>     override the stored host id
  --token <token>    agent token (or env NET_OS_AGENT_TOKEN)
  --no-watch         disable live file-system watching
  -h, --help
`;

const { values } = parseArgs({
  options: {
    hub: { type: 'string', default: `ws://127.0.0.1:${DEFAULT_HUB_PORT}` },
    name: { type: 'string', default: hostname() },
    root: { type: 'string', multiple: true },
    depth: { type: 'string', default: '3' },
    ignore: { type: 'string', multiple: true },
    'max-nodes': { type: 'string', default: '200000' },
    state: { type: 'string', default: join(homedir(), '.net-os', 'agent.json') },
    'host-id': { type: 'string' },
    token: { type: 'string' },
    'no-watch': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const depth = Number(values.depth);
const maxNodes = Number(values['max-nodes']);
if (!Number.isInteger(depth) || depth < 0 || !Number.isInteger(maxNodes) || maxNodes < 1) {
  process.stderr.write('--depth and --max-nodes must be non-negative integers\n');
  process.exit(2);
}

const hostId = values['host-id'] ?? (await loadOrCreateHostId(values.state));
const log = (msg: string) => console.log(`[agent ${values.name}] ${msg}`);

const agent = startAgent({
  hubUrl: values.hub,
  hostId,
  name: values.name,
  roots: values.root ?? [process.cwd()],
  depth,
  maxNodes,
  ignore: values.ignore ?? DEFAULT_IGNORE,
  token: values.token ?? process.env.NET_OS_AGENT_TOKEN,
  watch: !values['no-watch'],
  log,
});
log(`host id ${hostId}`);

const shutdown = () => void agent.stop().then(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
