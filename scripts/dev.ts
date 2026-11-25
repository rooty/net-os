/**
 * Local development: starts a hub and one agent sharing the repo root,
 * using the same network path (agent -> hub) as a multi-machine setup.
 */
import { spawn, type ChildProcess } from 'node:child_process';

const children: ChildProcess[] = [];

function run(args: string[]) {
  const child = spawn(process.execPath, args, { stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) shutdown(code);
  });
}

function shutdown(code = 0) {
  for (const c of children) c.kill('SIGTERM');
  process.exit(code);
}

process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

run(['apps/hub/src/cli.ts']);
setTimeout(() => {
  run([
    'apps/agent/src/cli.ts',
    '--name',
    'dev',
    '--root',
    process.cwd(),
    '--state',
    '.net-os/dev-agent.json',
  ]);
}, 500);
