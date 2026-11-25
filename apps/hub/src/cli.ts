#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { DEFAULT_HUB_PORT } from '@net-os/protocol';
import { startHub } from './hub.ts';

const HELP = `net-os hub: collects cities from agents and serves them to clients

Usage: net-os-hub [options]

  --host <addr>     interface to bind (default 127.0.0.1)
  --port <n>        port (default ${DEFAULT_HUB_PORT})
  --static <dir>    serve built web UI from directory (or env NET_OS_STATIC_DIR)
  -h, --help

Tokens are read from env: NET_OS_AGENT_TOKEN, NET_OS_CLIENT_TOKEN.
`;

const { values } = parseArgs({
  options: {
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: String(DEFAULT_HUB_PORT) },
    static: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  process.stderr.write('--port must be 0..65535\n');
  process.exit(2);
}

const agentToken = process.env.NET_OS_AGENT_TOKEN || undefined;
const clientToken = process.env.NET_OS_CLIENT_TOKEN || undefined;
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(values.host);
if (!loopback && (!agentToken || !clientToken)) {
  console.warn(
    '[hub] WARNING: listening on a non-loopback interface without NET_OS_AGENT_TOKEN and ' +
      'NET_OS_CLIENT_TOKEN; anyone on the network can connect. Put the hub behind TLS (wss).',
  );
}

const hub = await startHub({
  host: values.host,
  port,
  agentToken,
  clientToken,
  staticDir: values.static ?? (process.env.NET_OS_STATIC_DIR || undefined),
  log: (msg) => console.log(`[hub] ${msg}`),
});

const shutdown = () => void hub.close().then(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
