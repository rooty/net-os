# net-os

3D visualization of networked file systems as cities:

- **Host (computer)** → City
- **Directory with subdirectories** → Block (quarter)
- **Files in one directory** → House
- **File** → Floor

All data flows `agent → hub → web` over WebSocket, even locally. Agents are read-only, never follow symlinks, and only need outbound access to the hub.

## Quick start (local dev)

Requires **Node.js >= 22.18** and **pnpm**.

```bash
pnpm install
pnpm dev
```

This starts:

- **hub** on `ws://127.0.0.1:7777`
- **agent** sharing the repository root
- **web** (Vite + React Three Fiber) on `http://localhost:5173`

## Building

### Web UI (`apps/web/dist`)

```bash
pnpm --filter @net-os/web build
```

Serve the built UI directly from the hub:

```bash
pnpm hub -- --static apps/web/dist
```

### Standalone binaries (no Node.js on target machines)

Requires [Bun](https://bun.sh):

```bash
# Build both agent and hub for the current OS/arch -> dist/bin/
pnpm build:bin

# Cross-compile for Linux servers
pnpm build:bin -- --target linux-x64 --target linux-arm64

# Cross-compile all supported targets (linux-x64, linux-arm64, darwin-arm64, darwin-x64, windows-x64)
pnpm build:bin -- --target all
```

## Testing & checks

```bash
pnpm check
```

Runs `tsc`, `eslint`, `prettier --check`, and `vitest run` (note: hub e2e tests bind `127.0.0.1`).

## Multi-machine deployment

See [deploy/README.md](deploy/README.md) for Docker Compose + Caddy (`wss://` TLS), `systemd` units, and connecting remote agents.
