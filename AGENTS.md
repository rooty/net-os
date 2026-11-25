# Agent notes

net-os renders networked file systems as 3D cities: a host is a city, a directory with subdirectories is a block, the files of one directory form a house, and each file is a floor. See `plan.md` for the roadmap.

## Layout

- `packages/protocol`: zod schemas and types for every WebSocket message, plus helpers. Change the protocol here first and bump `PROTOCOL_VERSION` on breaking changes.
- `packages/layout`: pure-function layout engine (`treemap.ts`, `city.ts`, `world.ts`) mapping `FsNode[]` to blocks, houses, and floors, plus `layoutWorld` for multi-city placement.
- `apps/agent`: read-only file-system scanner (`scan.ts`), live `fs.watch` watcher (`watch.ts`), host identity (`identity.ts`), WebSocket client to the hub (`agent.ts`) and CLI (`cli.ts`).
- `apps/hub`: HTTP + WebSocket server (`hub.ts`). Routes: `/agent`, `/client`, `/api/cities`, `/healthz`, plus optional `--static` UI serving. Includes the end-to-end test `e2e.test.ts`.
- `apps/web`: Vite + React Three Fiber 3D client (`Scene.tsx`, `CityMesh.tsx`, `useHub.ts`, `App.tsx`). Connects to hub `/client` (proxied in dev).
- `deploy/`: Dockerfiles, `compose.yaml` + `Caddyfile` (`wss://` TLS proxy), and `systemd` unit templates.

## Conventions

- TypeScript runs directly on Node (>= 22.18, native type stripping); there is no build step. Use `.ts` extensions in relative imports and erasable syntax only (no `enum`, `namespace` or parameter properties).
- Workspace packages export `./src/index.ts`.
- Assume the network exists: all data goes agent -> hub -> client, even locally. A node is addressed as `hostId + absolute path`.
- Agents are read-only, never follow symlinks and refuse paths outside their roots.
- Keep TypeScript on 6.x until typescript-eslint supports TS 7.

## Commands

- `pnpm install`
- `pnpm check`: typecheck, lint, format check and tests
- `pnpm test`: Vitest. The e2e tests bind 127.0.0.1, so they fail with `EPERM` inside a network sandbox.
- `pnpm dev`: hub on :7777, one agent sharing the repo, and web UI on :5173
- `pnpm build:bin`: compile standalone `net-os-agent` / `net-os-hub` binaries via Bun (`dist/bin/`)
- `pnpm hub -- --help` and `pnpm agent -- --help`
