/**
 * Build standalone binaries for `net-os-agent` and `net-os-hub` using `bun build --compile`.
 * Usage:
 *   pnpm build:bin
 *   pnpm build:bin -- --target linux-x64 --target linux-arm64
 *   pnpm build:bin -- --target all --app agent
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const ALL_TARGETS = [
  'linux-x64',
  'linux-arm64',
  'darwin-arm64',
  'darwin-x64',
  'windows-x64',
] as const;
const APPS: Record<string, string> = {
  agent: 'apps/agent/src/cli.ts',
  hub: 'apps/hub/src/cli.ts',
};

const HELP = `Build standalone net-os binaries with Bun (no Node.js required on target host).

Usage: pnpm build:bin -- [options]

  --target <name>   target platform, repeatable or "all" (default: host ${platform()}-${arch()})
                    supported: ${ALL_TARGETS.join(', ')}
  --app <name>      "agent" or "hub", repeatable (default: both)
  --out <dir>       output directory (default: dist/bin)
  -h, --help
`;

const { values } = parseArgs({
  options: {
    target: { type: 'string', multiple: true },
    app: { type: 'string', multiple: true },
    out: { type: 'string', default: 'dist/bin' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

function findBun(): string {
  const probe = spawnSync('bun', ['--version'], { stdio: 'ignore' });
  if (probe.status === 0) return 'bun';
  const fallback = join(homedir(), '.bun', 'bin', 'bun');
  if (existsSync(fallback)) return fallback;
  process.stderr.write(
    'bun not found. Install it from https://bun.sh (curl -fsSL https://bun.sh/install | bash)\n',
  );
  process.exit(1);
}

function hostTarget(): string {
  const os = platform() === 'win32' ? 'windows' : platform();
  return `${os}-${arch()}`;
}

const rawTargets = values.target ?? [hostTarget()];
const targets = rawTargets.includes('all') ? [...ALL_TARGETS] : rawTargets;

const appNames = values.app ?? Object.keys(APPS);
for (const a of appNames) {
  if (!APPS[a]) {
    process.stderr.write(`Unknown --app "${a}". Expected: ${Object.keys(APPS).join(', ')}\n`);
    process.exit(2);
  }
}

const bunBin = findBun();
const outDir = resolve(values.out);
mkdirSync(outDir, { recursive: true });

for (const appName of appNames) {
  const entry = APPS[appName]!;
  for (const target of targets) {
    const ext = target.startsWith('windows-') ? '.exe' : '';
    const outFile = join(outDir, `net-os-${appName}-${target}${ext}`);
    console.log(`Building ${outFile} (target=bun-${target})...`);
    const res = spawnSync(
      bunBin,
      ['build', entry, '--compile', `--target=bun-${target}`, '--outfile', outFile],
      { stdio: 'inherit' },
    );
    if (res.status !== 0) {
      process.exit(res.status ?? 1);
    }
    const mb = (statSync(outFile).size / (1024 * 1024)).toFixed(1);
    console.log(`  -> ${outFile} (${mb} MB)`);
  }
}
