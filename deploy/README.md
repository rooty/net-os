# Multi-machine deployment (net-os)

## 1. Hub with TLS (`wss://`) via Docker Compose + Caddy

1. Copy `deploy/.env.example` to `deploy/.env` and set strong tokens:
   ```bash
   cp deploy/.env.example deploy/.env
   ```
2. Start the hub, Caddy TLS proxy, and local host agent:
   ```bash
   docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --build
   ```
3. Open `https://<NET_OS_DOMAIN>/?token=<NET_OS_CLIENT_TOKEN>` (or click **Hub** in the top-right HUD to enter your token).

## 2. Connect remote machines (agents)

Each remote machine only needs an **outbound** WebSocket connection (`wss://`) to the hub — no inbound ports required behind NAT.

### Option A: Node (>= 22.18) directly

```bash
NET_OS_AGENT_TOKEN=change-me-agent-secret \
  node apps/agent/src/cli.ts \
  --hub wss://net-os.example.com \
  --name workstation-2 \
  --root /home/user/projects
```

### Option B: Docker (read-only mount)

```bash
docker build -f deploy/Dockerfile.agent -t net-os-agent .
docker run -d --restart unless-stopped \
  -e NET_OS_AGENT_TOKEN=change-me-agent-secret \
  -v /path/to/share:/data:ro \
  -v net_os_state:/state \
  net-os-agent \
  --hub wss://net-os.example.com \
  --name workstation-2 \
  --root /data \
  --state /state/agent.json
```

### Option C: systemd (Linux)

Copy `deploy/net-os-hub.service` or `deploy/net-os-agent.service` to `/etc/systemd/system/`, edit the tokens/paths, and enable:

```bash
sudo systemctl enable --now net-os-agent
```

### Option D: Standalone binary (no Node.js on target host)

Build with Bun from any machine (cross-compilation supported):

```bash
pnpm build:bin -- --target linux-x64 --app agent
# Output: dist/bin/net-os-agent-linux-x64
```

Copy to the target host and run directly:

```bash
NET_OS_AGENT_TOKEN=change-me-agent-secret \
  ./net-os-agent-linux-x64 --hub wss://net-os.example.com --name workstation-2 --root /home/user/projects
```

To run the hub binary with the web UI, also build and copy `apps/web/dist`:

```bash
pnpm --filter @net-os/web build
pnpm build:bin -- --target linux-x64 --app hub
./net-os-hub-linux-x64 --host 127.0.0.1 --port 7777 --static ./dist
```
