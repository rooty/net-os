# Multi-machine deployment

## 1. Hub with TLS (`wss://`) via Docker Compose + Caddy

1. Copy `deploy/.env.example` to `deploy/.env` and set strong tokens:
   ```bash
   cp deploy/.env.example deploy/.env
   ```
2. Start the hub (with built web UI), Caddy TLS proxy, and local host agent:
   ```bash
   docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --build
   ```
3. Open `https://<NET_OS_DOMAIN>/?token=<NET_OS_CLIENT_TOKEN>` (or click **Hub** in the top-right HUD to enter your URL and token).

## 2. Connect remote machines (agents)

Agents only need an **outbound** WebSocket connection (`wss://`) to the hub.

### Option A: Standalone binary (no Node.js required)

Build on any machine with `pnpm build:bin` (see [README.md](../README.md#standalone-binaries-no-nodejs-on-target-machines)), copy the binary to the target host, and run:

```bash
NET_OS_AGENT_TOKEN=change-me-agent-secret \
  ./net-os-agent-linux-x64 --hub wss://net-os.example.com --name workstation-2 --root /home/user/projects
```

To run the hub binary with the web UI, copy `apps/web/dist` alongside it and pass `--static ./dist`:

```bash
./net-os-hub-linux-x64 --host 127.0.0.1 --port 7777 --static ./dist
```

### Option B: Node (>= 22.18) directly

```bash
NET_OS_AGENT_TOKEN=change-me-agent-secret \
  node apps/agent/src/cli.ts --hub wss://net-os.example.com --name workstation-2 --root /home/user/projects
```

### Option C: Docker (read-only mount)

```bash
docker build -f deploy/Dockerfile.agent -t net-os-agent .
docker run -d --restart unless-stopped \
  -e NET_OS_AGENT_TOKEN=change-me-agent-secret \
  -v /path/to/share:/data:ro \
  -v net_os_state:/state \
  net-os-agent \
  --hub wss://net-os.example.com --name workstation-2 --root /data --state /state/agent.json
```

### Option D: systemd (Linux)

Copy `deploy/net-os-hub.service` or `deploy/net-os-agent.service` to `/etc/systemd/system/`, edit tokens and paths, then:

```bash
sudo systemctl enable --now net-os-agent
```
