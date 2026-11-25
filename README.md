# net-os

3D visualization of networked file systems as cities:

| File system                   | City metaphor       |
| ----------------------------- | ------------------- |
| Host (computer)               | **City**            |
| Directory with subdirectories | **Block** (quarter) |
| Files in one directory        | **House**           |
| File                          | **Floor**           |

## Architecture

```mermaid
flowchart LR
  subgraph M1["Host A"]
    A1["agent: scan + fs.watch"]
  end
  subgraph M2["Host B"]
    A2["agent: scan + fs.watch"]
  end
  A1 -- "WS /agent: snapshot + deltas" --> H["hub: city registry, tree cache, auth"]
  A2 -- "WS /agent: snapshot + deltas" --> H
  H -- "WS /client: subscribe + expand" --> W["web: treemap layout + 3D R3F"]
```

- **Network-first:** even local runs flow `agent → hub → web` over WebSocket.
- **Read-only agents:** agents never modify files, never follow symlinks, refuse `expand` requests outside their shared `--root`s, and connect outbound to the hub (no inbound port required behind NAT).
- **On-demand loading & live updates:** initial snapshots stop at `--depth` (default `3`); deeper directories load on double-click/`Expand`, and `fs.watch` streams creations/updates/deletions in real time.
- **3D client (`apps/web`):** squarified treemap layout, `InstancedMesh` rendering with distance-based LOD hulls, `Night` / `Blueprint` themes, search (`/` or `⌘K`) with camera fly-to, and breadcrumbs.

### Repository layout

```text
packages/protocol/   # Zod schemas & helpers for WS messages (agent, hub, web)
packages/layout/     # Pure treemap, city, and multi-city world layout
apps/agent/          # CLI: FS scanner, fs.watch delta stream, hub client
apps/hub/            # HTTP + WS server, city cache, token auth, --static UI
apps/web/            # Vite + React Three Fiber 3D viewer
deploy/              # Dockerfiles, compose.yaml + Caddyfile (wss://), systemd units
scripts/             # dev.ts (local stack) & build-bin.ts (Bun binaries)
```

## Quick start (local dev)

Requires **Node.js >= 22.18** and **pnpm**.

```bash
pnpm install
pnpm dev
```

This starts:

- **hub** on `ws://127.0.0.1:7777`
- **agent** sharing the repository root
- **web** (Vite) on `http://localhost:5173`

## Building

### Web UI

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

Runs `tsc`, `eslint`, `prettier --check`, and `vitest run` (hub e2e tests bind `127.0.0.1`).

## Multi-machine deployment

See [deploy/README.md](deploy/README.md) for Docker Compose + Caddy (`wss://` TLS), `systemd` units, and connecting remote agents.
