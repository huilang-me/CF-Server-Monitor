<div align="center">

# CF-Server-Monitor

A lightweight multi-server monitoring dashboard built on Cloudflare Workers, D1, and Durable Objects.

<p>
  <a href="README.md">简体中文</a>
  |
  <a href="README-en.md">English</a>
</p>

[![Workers](https://img.shields.io/badge/Workers-2.8.8%20Beta3-f38020?style=flat-square&logo=cloudflare&logoColor=white)](version.json)
[![GitHub Stars](https://img.shields.io/github/stars/huilang-me/CF-Server-Monitor?style=flat-square&logo=github)](https://github.com/huilang-me/CF-Server-Monitor/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/huilang-me/CF-Server-Monitor?style=flat-square&logo=github)](https://github.com/huilang-me/CF-Server-Monitor/forks)
[![License](https://img.shields.io/badge/License-MIT-16a34a?style=flat-square)](#license)

[Live Demo](https://demo.huilang.me/) · [API Reference](API.md) · [Go Agent Guide](https://github.com/huilang-me/cfsm-agent) · [Theme Development](theme-develop.md) · [Theme AI Prompt](theme-ai-prompt.md)

</div>

## Overview

CF-Server-Monitor is a server monitoring system designed for Cloudflare Workers. Each server runs an Agent that reports metrics to a Worker. The Worker stores data in D1 and pushes realtime updates through Durable Objects and WebSocket, providing free-hosted, low-maintenance realtime monitoring.

It supports mainstream Linux distributions, Alpine Linux, OpenWrt, macOS, Synology DSM, Feiniu fnOS, Windows, and similar systems, and provides Docker image deployment.

Security is stricter by design: the Agent only reports metrics one way, does not provide WebSSH, remote command delivery, or a controller channel, and can run as a non-root user to reduce blast radius.

## Contents

- [Why CF-Server-Monitor](#why-cf-server-monitor)
- [Features](#features)
- [Architecture](#architecture)
- [Version Notes](#version-notes)
- [Quick Deployment](#quick-deployment)
- [First Use](#first-use)
- [Agent Parameters and Security](#agent-parameters-and-security)
- [Configuration](#configuration)
- [AI Agent MCP and API](#ai-agent-mcp-and-api)
- [Notifications and Alerts](#notifications-and-alerts)
- [Security Notes](#security-notes)
- [Themes and Appearance](#themes-and-appearance)
- [Upgrade and Maintenance](#upgrade-and-maintenance)
- [Local Development](#local-development)
- [Project Structure](#project-structure)
- [FAQ](#faq)
- [Screenshots](#screenshots)
- [Support](#support)

## Why CF-Server-Monitor

Compared with traditional controller-style monitoring tools, CF-Server-Monitor is designed for low cost, low maintenance, and security-first operation:

- Free hosting: the dashboard, API, database, and realtime push run on Cloudflare and are designed around free-tier limits; the default 60-second reporting interval supports roughly 60 servers, and changing it to 120 seconds can theoretically double that capacity.
- Safer one-way reporting: no WebSSH, no remote command delivery, and no controller channel; the Agent only reports metrics to the Worker.
- Practical feature coverage: realtime metrics, history charts, maps, offline notifications, resource alerts, expiration reminders, theme store, multi-language UI, and mobile support are built in.
- Dynamic Agent config delivery: ping nodes, collect interval, report interval, network interfaces, traffic reset day, upload/download traffic correction, and similar parameters can be changed from the admin panel and picked up by the Agent later; Worker URL, `API_SECRET`, and the auto-update switch require running the install command again.
- Non-root installation: Linux systems with `systemd --user` can run the Agent as a regular user, with files stored under `~/.cf-probe/`.
- Clock-tolerant reporting: the Go Agent uses the Worker's HTTP `Date` response header to calibrate sample timestamps and `boot_time`, reducing the impact of wrong local server time on history charts; it does not change the system clock.

## Features

| Area | Capabilities |
| --- | --- |
| Realtime monitoring | CPU, GPU, memory, swap, disk, disk IO, network, connections, process count, load average, uptime |
| History | 7-day charts, long-range sampling, realtime network speed, monthly traffic and correction |
| Network quality | Latency and packet loss tracking for CT, CU, CM, and BGP nodes; when three-net details are enabled, the dashboard samples up to 20 real points from the last 2 hours of D1 history and caches them for 5 minutes |
| Dashboard views | Bar chart, ring chart, table, and map views for desktop and mobile |
| Admin panel | Server CRUD, drag sorting, hidden servers, import/export, batch delete, server-list cache refresh, database maintenance |
| Cross-platform Agent | Mainstream Linux, Alpine Linux, OpenWrt, Synology DSM, Feiniu fnOS, FreeBSD, macOS, Windows, plus Docker image deployment; Go Agent by default, Shell/PowerShell still available |
| Realtime push | Durable Objects + WebSocket refresh the UI immediately after Agent reports |
| Alerts | Offline alerts, recovery notices, expiration reminders, resource load rules |
| Multi-language | Built-in Simplified Chinese, Traditional Chinese, English, Japanese, Indonesian, French, and Spanish frontend switch; notifications in the same seven languages; Chinese and English documentation |
| Multi-site | GitHub Pages static frontend and aggregation of multiple Worker APIs |
| Widget | iOS Scriptable widget script for quick mobile status checks |
| Security | API Secret, admin password, JWT, Turnstile, CORS, CSP allowlists |
| Theme ecosystem | Built-in theme, Mikus mode, theme store, third-party theme proxy and preview |
| AI Agent & CMDB | Built-in `/mcp` Streamable HTTP MCP, `/api/v1/*` REST API (OpenAPI 3.1), local multi-site `stdio` bridge, private CMDB asset metadata, and audit logs |
| Cloudflare-friendly | Monthly table rotation, sampled history queries, caching, and rate controls for free-tier usage |

## Architecture

```mermaid
flowchart LR
  Agent["Server Agent<br/>Go / Shell / PowerShell"] -->|"POST /update"| Worker["Cloudflare Worker"]
  Worker --> D1["Cloudflare D1<br/>servers / settings / history"]
  Worker <--> DO["Durable Object<br/>WebSocket broadcast"]
  Worker --> Assets["Vue Dashboard<br/>Admin Panel"]
  Browser["Browser / Mobile / Widget"] <--> Worker
```

Core flow:

1. Add a server in the admin panel and copy the install command.
2. Install the Agent on the target server.
3. The Agent reports metrics to the Worker at the configured interval.
4. The Worker verifies `API_SECRET`, writes to D1, and broadcasts realtime data through Durable Objects.
5. The dashboard, server detail page, admin panel, and iOS widget read from the same API.

## Version Notes

Recent changes:

- `2.8.8`: Login now issues a `cfsm_ua` cookie so Cloudflare security rules can let the browser through; added an App Password for third-party apps / iOS widgets to gain additional permissions and bypass Turnstile; added Passkey login; added an instance name parameter for installing multiple independent instances on the same machine(agent >= 1.1.4); added a Ping source IP (`-ping_source`) field to the copy-install dialog.
- `2.8.7`: Optimized scheduled task logic to reduce CPU usage and avoid exceeding free-tier limits. `/update` now enforces a 512KB body limit and returns 413 beyond it; Agent WSS connections for deleted servers are closed within 2 minutes; WSS reports now validate frame size and authenticated sessions survive transient D1 errors; batched samples keep only the latest 300. Added a server-side auto-discovery mechanism to automatically bind the server ID. Add custom User-Agent.Import and export include settings options. Resource alerts now support TCP/UDP connection counts. When no public IP is reported, fall back to the request header's source address.
- `2.8.6`: WSS frontend subscription with 250ms batch reporting, added SMTP notification channel, added monthly traffic threshold alert, removed legacy database compatibility, added Docker installation method.
- `2.8.5`: Added custom Ping node names, ICMP mode, optimized WSS response logic, API interface optimization, and optimized frontend. Also added 4 default Ping nodes.
- `2.8.4`: Added Agent WSS reporting and active hours. Agents use POST outside selected hours to reduce Do duration, and this requires Agent `v1.0.10+`. Also added account Do usage display with optimized Do broadcast requests when no frontend subscription exists to reduce idle quota consumption, added custom Webhook channel in notification settings, and added frontend WSS timeout configuration.
- `2.8.3`: Added disk IO metrics, switched the default Agent to Go, and added realtime latency / packet-loss windows.
- `2.8.2`: Added Go Agent support.
- `2.8.1`: Optimized long-range D1 history reads, added resource load notifications, and improved the theme store API.
- `2.8.0`: Added the theme store and one-click third-party theme switching.
- `2.7.x`: Refactored database writes, monthly table rotation, notifications, security policy, billing fields, import/export, and admin workflows.

For the full Go Agent changelog, see [cfsm-agent releases](https://github.com/huilang-me/cfsm-agent/releases).

## Quick Deployment

### Requirements

- Cloudflare account
- GitHub account
- A strong `API_SECRET`, used as the Agent reporting secret and the initial admin password

The recommended deployment paths are Cloudflare Workers connected to GitHub, or GitHub Actions. One-click deploy is useful for trials, but it is less convenient for long-term updates.

### Option 1: Cloudflare Workers Connected to GitHub

Recommended for users who want Cloudflare to build and redeploy the project from a GitHub fork.

1. Fork this repository.
2. Open Cloudflare Dashboard and go to Workers & Pages.
3. Create a Worker and import this repository from GitHub.
4. Set the build command to `npm run build:frontend`.
5. Use `npx wrangler deploy` as the deploy command.
6. After deployment, add `API_SECRET` in the Worker's Variables and Secrets.

Chinese visual guide: <https://huilang.me/cf-server-monitor-setup/>

### Option 2: GitHub Actions Deployment

Recommended if you want GitHub Actions to own the full deployment workflow.

1. Fork this repository.
2. Create a Cloudflare D1 database, preferably named `server-monitor-db`.
3. Copy your Cloudflare Account ID.
4. Create a Cloudflare API Token with the required Workers and D1 deployment permissions.
5. In your forked repository, open Settings -> Secrets and variables -> Actions.
6. Add the following repository secrets.

| Secret | Required | Description |
| --- | --- | --- |
| `CF_API_TOKEN` | Yes | Cloudflare API Token |
| `CF_ACCOUNT_ID` | Yes | Cloudflare Account ID |
| `D1_DATABASE_ID` | Yes | D1 database ID |
| `API_SECRET` | Yes | Agent reporting secret and initial admin password |
| `CORS_ALLOWED_ORIGINS` | No | Allowed API origins, comma-separated |

Pushing to `main` triggers deployment. You can also manually run the `Deploy to Cloudflare Workers` workflow from the Actions tab.

### Option 3: One-Click Deploy

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huilang-me/CF-Server-Monitor)

Before deploying:

- Use `npm run build:frontend` as the build command.
- Replace the default `API_SECRET` with a random strong value.
- Change the admin username and password after the first login.

For long-term use, migrating to Option 1 or Option 2 is recommended.

## First Use

### Admin Login

After deployment, open:

```text
https://your-worker-domain/admin#/admin
```

Default credentials:

| Item | Default |
| --- | --- |
| Username | `admin` |
| Password | `API_SECRET` |

Change the admin username and password after login. The admin password can be separated from `API_SECRET`; Agent reporting still uses the Cloudflare `API_SECRET` environment variable.

### Edit a Specific Server Directly

The admin panel can open a server's edit modal directly from a URL parameter, which is useful for jumping in from third-party apps, theme entry points, or bookmarks:

```text
https://your-worker-domain/admin?edit=<serverId>
```

- `serverId` is the server ID (UUID). You can find it in the address bar of the server detail page `/#/server/<id>`, or as `data-server-id` on a row in the admin server list.
- In multi-site mode, append `apiIndex` to select a site, e.g. `https://your-worker-domain/admin?edit=<serverId>&apiIndex=1`.

### Add a Server

1. Open `/admin#/admin`.
2. Enter a server name.
3. Add the server.
4. Click the copy button, choose the target system and Agent version. On Linux you can also choose the installation user and optionally set a Ping source IP.
5. Run the generated command on the target server.

For larger fleets you can enable **Auto Discovery** under Settings → Site Settings: install the Agent without `-id` and the server is created automatically on the first report. The name comes from `-name`, or the client IP (`CF-Connecting-IP`) when omitted. An existing server with the same name is never reused: the server rejects that report with 404 and the agent logs a hint and exits instead. New servers may take up to 2 minutes to appear on the dashboard; creation failures, or a server that does not have Auto Discovery enabled, also log a single hint and exit without retrying, notifying, or leaving any marker file behind. The switch is off by default.

After Auto Discovery is saved, a copy button appears next to the switch in Settings → Site Settings and copies this `-id`-free Linux install command.

Install command without `-id` (Linux, OpenWrt, Synology DSM, FreeBSD, macOS):

```bash
# name defaults to the machine's public IP
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -secret=SECRET -url=WORKER_URL

# explicit name
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -secret=SECRET -url=WORKER_URL -name=hk-1
```

On Windows (administrator PowerShell), also without `-id`:

```powershell
$script = "$env:TEMP\install-cf-probe.ps1"
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.ps1" -OutFile $script -UseBasicParsing
PowerShell -ExecutionPolicy Bypass -File $script install -secret=SECRET -url=WORKER_URL -name=hk-1
```

## Agent Parameters and Security

Starting from V2.8.3, the default Agent is the standalone [cfsm-agent](https://github.com/huilang-me/cfsm-agent). The installed service name is `cf-probe`. After adding a server, copy the install command from the admin panel; it generates the full command for the target system, server ID, Worker URL, and current parameters.

See [cfsm-agent](https://github.com/huilang-me/cfsm-agent) for full install paths, logs, status checks, and upgrade behavior.

### Common Parameters

| Parameter | Description | Default |
| --- | --- | --- |
| `-id` | Unique server ID | Required (optional when Auto Discovery is on) |
| `-name` | Server name used when Auto Discovery creates the server | Client IP (`CF-Connecting-IP`) |
| `-secret` | Agent reporting secret; must match `API_SECRET` | Required |
| `-url` | Worker reporting URL | Required |
| `-instance` | Instance name; allows multiple independent instances on one machine | Empty (default instance) |
| `-ping_source` | Source IP used for ping probes; set only via install arguments, never overridden by server-side config | Empty (system routing) |
| `-collect_interval` | Local collection interval; `0` disables extra sampling | `0` |
| `-interval` | Reporting interval in seconds | `60` |
| `-ct` / `-cu` / `-cm` / `-bd` | Custom network quality test nodes, supports `host[:port]` | Built-in nodes |
| `-reset_day` | Monthly traffic reset day | `1` |
| `-rx_correction` | Download traffic correction in GB | Empty |
| `-tx_correction` | Upload traffic correction in GB | Empty |

`-collect_interval` controls local sampling. `-interval` controls reporting frequency. Shorter intervals increase Workers requests and D1 writes.

### Ping Source IP (Optional)

The admin "copy install command" dialog provides a "Ping Source IP" field, which maps to the `-ping_source=IP` install argument. Leave it empty to keep the previous behavior and let the system routing choose the source IP.

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -id=<server-id> -secret='<API_SECRET>' -url=https://<your-worker>/update -ping_source=192.0.2.10
```

- The IP must already be configured on the machine and may be IPv4 or IPv6. Both TCP and ICMP probes bind to that source address, and DNS resolution filters targets by address family to avoid dual-stack hostnames resolving to the wrong family.
- When set, the reported IP is that address itself (public IP lookup is skipped). Only the matching address family is reported and the other is left empty (shown as `0` in the dashboard), so the server cannot identify a node by an address that differs from the actual probe source.
- The value is written only from install arguments. It is excluded from the server config MD5 comparison and is never overwritten by server-side config; to change it, re-run the install command with the new `-ping_source`.
- Requires an Agent version that supports this argument (`v1.1.5` or later). The Docker container entrypoint does not read this value, so the field is hidden when Docker is selected.

### Multiple Instances

Both the admin copy-install command and the Auto Discovery command provide an "Instance name" field. Set a name (letters, digits, underscores and hyphens only, up to 32 characters) to install multiple independent Probe instances on the same machine. Leave it empty to use the default instance, preserving the previous behavior.

```bash
# Install an independent instance named alpha
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -id=<server-id> -secret='<API_SECRET>' -url=https://<your-worker>/update -instance=alpha
```

The instance name is used as a suffix for the service name and the config/traffic-data paths (for example `cf-probe-alpha`), so each instance keeps its own process, configuration and traffic data. Windows commands and Auto Discovery commands support this parameter as well.

To uninstall, target a single instance or remove every instance on the machine:

```bash
# Uninstall only the alpha instance
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall -instance=alpha

# Uninstall every Probe instance on this machine
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall --all
```

On Windows PowerShell, append `-instance=alpha` or `--all` after `uninstall`, for example:

```powershell
PowerShell -ExecutionPolicy Bypass -File $script uninstall -instance=alpha
```

### Non-root Install (Recommended)

Non-root installation is recommended on Linux systems that support `systemd --user`. The admin install command offers “Current user” and “Dedicated cfsm user”: the first runs directly as the invoking user, while the second creates and switches to `cfsm`. Files are stored in that user's `~/.cf-probe/`.

For a regular user service to keep running after logout, run this as root:

```bash
loginctl enable-linger username
```

When uninstalling, select the user that originally installed the Agent. For OpenWrt, Alpine/OpenRC, Synology DSM, and other systems without `systemd --user`, use the matching system command.

### Docker Deployment

The admin copy-install dialog lets you choose Docker as the target system, generating a container command like the one below (server ID, secret, and Worker URL are filled in automatically for the current server; the image tag defaults to `latest` and can be customized in the Agent version field):

```bash
docker run -d --name cf-probe --restart=unless-stopped --network=host --pid=host --cap-drop=ALL --cap-add=NET_RAW \
  -v cf-probe-data:/data \
  -v /etc/os-release:/etc/os-release:ro \
  -e SERVER_ID=<server-id> -e SECRET='<API_SECRET>' -e WORKER_URL=https://<your-worker>/update \
  ghcr.io/huilang-me/cfsm-agent:latest
```

On Synology DSM, mount the version file as well, otherwise the panel can only show the image's OS name: add `-v /etc/defaults/VERSION:/etc/defaults/VERSION:ro` to the command.

Collect interval, report interval, ping nodes, network interface, traffic reset day, and upload/download correction are pulled dynamically by the Agent from the admin panel via `SERVER_ID`, so they do not need to be repeated in the command; changing the image tag upgrades or rolls back to that version. To remove the container:

```bash
docker rm -f cf-probe && docker volume rm cf-probe-data
```

## Configuration

### Worker Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `API_SECRET` | Yes | Agent reporting secret and initial admin password |
| `API_BASE` | No | Worker API base URLs for frontend requests, comma-separated; useful for multi-Worker aggregation or separated frontend/backend deployments |
| `CORS_ALLOWED_ORIGINS` | No | Allowed API origins, comma-separated |
| `MCP_API_KEY` | No | Optional static fallback key (≥ 16 chars) granting full operational access to `/mcp` and `/api/v1/*` |

### GitHub Pages Static Frontend

The project can build a static frontend for GitHub Pages and connect it to one or more remote Worker APIs. The workflow is `.github/workflows/deploy-github-page.yml`.

| Secret | Description |
| --- | --- |
| `API_BASE` | Worker API base URLs, comma-separated |
| `TITLE` | Static frontend title |
| `BACKGROUND_IMAGE` | Background image URL |
| `CSP_STATIC` | Extra CSP allowlist for static resources |
| `CSP_API` | Extra CSP allowlist for API / WebSocket endpoints |

Build command:

```bash
npm run build:github-page
```

### Admin Settings

| Category | Main options |
| --- | --- |
| Site | Title, background, favicon, default display mode, default appearance, default language, three-net details, public access, auto discovery (with a copy button for the `-id`-free Linux install command) |
| Server | HTTP/WSS report intervals, collect interval, ping nodes, network interfaces, monthly traffic, price, expiration, auto-renew |
| Security | Admin account, password, JWT Secret, custom User-Agent, Turnstile, app access password |
| Notifications | Offline alerts, expiration reminders, resource alerts, test notification |
| Appearance | Custom CSS, custom `<head>`, CSP allowlists, Mikus mode |
| Database | Upgrade database, clear history |
| Cloudflare usage | Query D1 row reads/writes and Workers requests |

### iOS Scriptable Widget

The project includes [scripts/ios-scriptable-widget.js](scripts/ios-scriptable-widget.js), which can show a single server on the iPhone home screen.

Usage:

1. Install Scriptable on iPhone.
2. Create a new script and paste the contents of `scripts/ios-scriptable-widget.js`.
3. Set `CONFIG.baseURL` at the top of the script to your site URL.
4. Add a Scriptable widget and select the script.
5. Put the server ID in the widget Parameter field, or use `id:SERVER_ID`.

The widget shows online status, CPU, memory, disk, monthly traffic, realtime upload/download speed, and update time. The actual refresh interval is controlled by iOS.

All three scripts support `CONFIG.userAgent`. If the Cloudflare security rule above is enabled, set it to the custom UA from the admin panel, otherwise the widget requests are challenged. Leave it empty to use Scriptable's default UA.

If the site is not public, or the widget should show hidden servers, put the admin panel's Security → App Access Password into `CONFIG.appPassword`; the scripts send it as the `X-App-Password` header.

To watch several servers at once, use [scripts/ios-scriptable-widget-multi.js](scripts/ios-scriptable-widget-multi.js): leave the Parameter empty to show all public servers, set `server-a,server-b` to show only those, or set a single server to get the detail view (with three-net latency bars). Servers are paged automatically (1 per page on small/medium widgets, 2 per page on large ones), and `page:2` (also `p2`, `2`, or `第2页`) selects a page for smart stacks. It requests `/api/servers` (the full list), so it costs more D1 reads than the single-server widget when you have many servers.

### Third-party App

A community-developed third-party mobile app is available for Android and iOS:

- Project URL: <https://github.com/chaos-zhu/cf_monitor_app>

> **Third-party risk notice**: This app is maintained by a third-party developer and is not an official part of this project. The maintainers of this project are not responsible for its code, security, or data behavior.

## AI Agent MCP and API

CF-Server-Monitor includes a built-in **Streamable HTTP MCP server (`/mcp`)** and **RESTful API v1 (`/api/v1/*`)** designed for AI Agent Harnesses (Antigravity, Claude Code, Codex, OpenClaw, Hermes, etc.) and automation scripts to manage server assets, private CMDB metadata (provider, instance ID, SSH alias/host/port/user, panel & renewal URLs, custom JSON), one-liner probe install commands, settings, alerts, and backups.

### 1. Create an API Token

1. Log in to `/admin#/admin` -> open the top-level **API / MCP** tab.
2. Enter a token name, choose a scope (`full` or `read`) and expiration, verify your **admin password**, and click **Create API Token**.
3. Copy the `cfsm_...` token immediately (shown only once; D1 stores only its SHA-256 hash). You can also set an environment variable `MCP_API_KEY` (≥ 16 chars) on the Worker for headless bootstrap.

### 2. Connect an MCP Client

#### Option A: Remote Streamable HTTP (Recommended, zero local setup)

```json
{
  "mcpServers": {
    "cf-server-monitor": {
      "url": "https://your-monitor-domain/mcp",
      "headers": {
        "Authorization": "Bearer cfsm_YOUR_API_TOKEN"
      }
    }
  }
}
```

#### Option B: Standard OAuth 2.1 Connectors (Gemini / Claude.ai / ChatGPT)

`/mcp` natively implements the MCP Authorization specification (RFC 9728 / 8414 / 7591 Dynamic Client Registration + PKCE `S256` + `refresh_token` / `/oauth/revoke`). In OAuth-only connectors such as **Google Gemini, Claude.ai, or ChatGPT**, simply enter `https://your-monitor-domain/mcp`, sign in on the built-in consent page with your admin password, and pick `mcp:full` or `mcp:read`. Issued authorizations appear in `/admin` under the **API / MCP** tab and can be revoked with one click at any time.

#### Option C: Local `stdio` Bridge & Multi-Site Aggregation

For stdio-only clients or managing **multiple CF-Server-Monitor deployments through one MCP server** (requires Node.js ≥ 20, zero external packages; offloads handshakes locally and caches `tools/list` for 10 minutes to save 60%–75% Worker requests):

```json
{
  "mcpServers": {
    "cf-server-monitor": {
      "command": "node",
      "args": ["/abs/path/to/CF-Server-Monitor/scripts/mcp-stdio-bridge.mjs"],
      "env": {
        "CFSM_URL": "https://your-monitor-domain",
        "CFSM_TOKEN": "cfsm_YOUR_API_TOKEN"
      }
    }
  }
}
```

For multi-site mode, pass `CFSM_SITES` instead (injects an optional `site` selector into every tool and adds `cfsm_list_sites`):

```json
"env": {
  "CFSM_SITES": "[{\"alias\":\"prod\",\"url\":\"https://a.example.com\",\"token\":\"cfsm_...\"},{\"alias\":\"lab\",\"url\":\"https://b.example.com\",\"token\":\"cfsm_...\"}]"
}
```

### 3. RESTful API v1 & OpenAPI 3.1 Quickstart

- **OpenAPI 3.1 Spec**: `https://your-monitor-domain/api/v1/openapi.json`
- **Quick `curl` Examples**:

```bash
export CFSM_URL="https://your-monitor-domain"
export CFSM_TOKEN="cfsm_YOUR_API_TOKEN"

# 1. Fleet health & normalized monthly/annual billing run-rate
curl -sS "$CFSM_URL/api/v1/overview" \
  -H "Authorization: Bearer $CFSM_TOKEN"

# 2. One-shot server creation + private CMDB asset_meta + probe install command
curl -sS -X POST "$CFSM_URL/api/v1/servers" \
  -H "Authorization: Bearer $CFSM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Tokyo-Edge-01",
    "server_group": "Asia",
    "region": "JP",
    "price": "36.00",
    "currency": "$",
    "billing_cycle": "year",
    "expire_date": "2027-06-01",
    "asset_meta": {
      "provider": "DMIT",
      "ssh_alias": "tyo-edge-01",
      "ssh_port": 22,
      "renewal_url": "https://www.dmit.io/"
    },
    "include_install_command": true
  }'

# 3. Safe partial PATCH (omitted fields remain intact)
curl -sS -X PATCH "$CFSM_URL/api/v1/servers/<SERVER_UUID>" \
  -H "Authorization: Bearer $CFSM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"add_tags": ["k3s"], "asset_meta": {"purpose": "Ingress Node"}}'
```

### 4. Security & Cloudflare Free-Tier Notes

- **Credential Isolation**: API tokens cannot modify admin `username`/`password`/`jwt_secret`/Passkeys or mint/revoke other tokens. Settings secrets are masked by default (`include_secrets=true` requires `full` scope), and destructive operations require `confirm=true`.
- **Private CMDB Storage**: `asset_meta` is stored in a dedicated sidecar table (editable in Admin -> Edit Server -> Asset Metadata) and is never exposed on public `/api/servers` or `/api/server`.
- **Free-Tier Friendly**: Uses 120s isolate caches, write-only lazy DDL, 60-minute token usage throttling, `env.DB.batch` batching, and zero DO wakeups on metadata-only edits. See [API.md](API.md) for full details.

## Notifications and Alerts

Configure notifications in Admin -> Global Settings -> Notifications. Notification delivery has three channel modes: built-in channels, SMTP email, and custom Webhook. When custom Webhook is selected, the backend sends only the Webhook request and does not call the built-in channel.

**Notification Language** sets whether alert messages (event names and message text) are sent in Chinese, English, or Spanish. The default is Chinese. Fixed text inside custom templates and Webhook bodies is not translated.

### Built-in Channels

Built-in channels are detected from the Bot Token format.

| Platform | Bot Token format | Chat ID |
| --- | --- | --- |
| Telegram | BotFather Bot Token | User, group, or channel ID |
| WeCom | Group robot Webhook URL | Empty |
| Feishu | Group robot Webhook URL | Empty |
| DingTalk | Custom robot Webhook URL | Empty |
| OneBot / QQ | `onebot:http://host/send_private_msg?...` or `send_group_msg` | User ID or group ID |
| Bark | `https://api.day.app/xxxx/` or `bark:https://example.com/xxxx/` | Empty |
| ServerChan | `scx-<uid>-<token>` (Max), `sctp<uid>t...` (SC3), `SCT...`, `https://sctapi.ftqq.com/<SendKey>.send`, or `server:https://example.com/s/<SendKey>.send` | Empty |
| WxPusher | `https://wxpusher.zjiecode.com/api/send/message/[SPT_xxx]/Hello` | Empty |
| Gotify | `https://gotify.example.com/message?token=xxx` | Empty |

### SMTP Email

When the SMTP email channel is selected, fill in the SMTP host, port, encryption, username, password, sender and recipients in the settings panel — no manual string assembly needed. The backend serializes them into the `tg_bot_token` field using the `smtp://` prefix protocol and sends plain-text email directly via [`cloudflare-smtp`](https://github.com/Bruol/cloudflare-smtp) (built on `cloudflare:sockets`).

Config format (generated by the frontend; also usable when typing the prefix protocol into the built-in Bot Token field):

```text
smtp://<username>:<password>@<host>:<port>?from=<sender>&to=<rcpt1,rcpt2>&secure=<auto|tls|starttls>
```

Notes:

- **Cloudflare Workers permanently blocks outbound port 25.** Only `465` (implicit TLS) and `587` (STARTTLS) work; `secure` is inferred from the port when omitted.
- Special characters in username/password must be URL-encoded (e.g. `@` as `%40`); the frontend form handles this automatically.
- QQ / 163 mailboxes require an **SMTP authorization code**, not the login password. Sender defaults to the username when left empty.
- Only plain-text email is sent (no HTML, attachments or CC). Failed sends retry up to `NOTIFICATION_MAX_RETRIES` times.
- Deliverability also depends on the mail provider's checks of Cloudflare egress IPs and SPF / DKIM.

### Custom Webhook

Custom Webhook supports `GET` and `POST`:

- `POST`: supports `JSON`, `x-www-form-urlencoded`, or `Text`. The default JSON body contains only `title` and `content`.
- `GET`: uses the same parameter editor and appends values to the URL query. Parameters may be written as a JSON object or as QueryString, for example `title={{emoji}} {{event}}&content={{notification}}`.
- Headers may be written as a JSON object or as multiline `Header: value` text.
- Test notification uses the current notification template before sending, so it can validate the final platform payload before saving.

Default Webhook parameters:

```json
{
  "title": "{{emoji}} {{event}}",
  "content": "{{notification}}"
}
```

Default notification template:

```text
{{emoji}}【CF Server Monitor】{{event}}

{{message}}

{{time}}
```

Available template variables:

| Variable | Description |
| --- | --- |
| `{{emoji}}` | Event icon: recovery/test uses `✅`, offline/alert uses `❌`, expiration/mixed status uses `⚠️` |
| `{{event}}` | Event name, such as `Offline Alert` or `Resource Recovery` |
| `{{client}}` / `{{clients}}` | Server names in this notification, joined by comma for multiple servers |
| `{{count}}` | Number of affected servers; not shown by the default template, but available for custom templates |
| `{{message}}` | Detailed notification list |
| `{{time}}` | Send time formatted in the notification timezone |
| `{{notification}}` | Full content after applying the notification template, usually used as Webhook `content` |
| `{{title}}` | Fixed title `💌 Cloudflare Server Monitor` |

Supported alert types:

- Offline alert: notify after a node stays offline for the configured delay; send recovery notice when it returns.
- Expiration reminder: notify daily 1 to 7 days before expiration at the configured notification timezone and expiration notification time, or disable it.
- Resource alert: define rules for CPU, memory, disk, inbound/outbound network speed, TCP/UDP connection counts, and similar metrics.

Send a test notification before saving.

## Security Notes

### API Secret

- Use a random strong value and avoid characters that are likely to be escaped by shells or URLs.
- After changing `API_SECRET`, redeploy the Worker and reinstall or update all Agents.
- Keep the admin password separate from `API_SECRET` for long-term use.

### JWT and WebSocket Auth

- A successful admin login issues a JWT valid for 7 days; the frontend uses it for later admin requests and stores it in the `cfsm_auth` HttpOnly cookie.
- Private sites (`is_public !== 'true'`) require login for `/api/servers`, `/api/server`, `/api/history/all`, and `/api/ws`; unauthorized WebSocket connections are never forwarded to the Durable Object.
- `/api/ws` accepts three JWT sources: `Authorization: Bearer <token>`, `Cookie: cfsm_auth=<token>`, and the `token` / `auth_token` / `ws_token` query parameters.
- Native browser WebSocket cannot set an `Authorization` header, so the built-in same-origin frontend uses the `cfsm_auth` cookie, while cross-origin connections append `token=<jwt>` to the URL.
- Tokens in query parameters may appear in access logs; only use HTTPS and avoid sharing WebSocket URLs that contain a token.
- The admin panel can configure the frontend WSS timeout in minutes: the default `0` never disconnects based on connection age; a positive value closes the built-in frontend subscription at the limit and prompts the user to close or continue.

### Passkey Login

Administrators can add multiple passkeys in the admin settings and sign in using the Passkey button. Password login remains available. Supported authenticators include iCloud Keychain, Windows Hello, and FIDO2 security keys such as compatible YubiKeys. Security keys must support user verification and may need a FIDO2 PIN.

Use the Worker's own HTTPS admin URL to register and sign in. Passkeys are bound to the login domain; a different domain requires a new registration. Cross-origin frontends such as GitHub Pages cannot use the Worker's passkeys directly.

Adding or deleting a passkey requires an authenticated admin session and the current password. Select **Add Passkey**, then choose your device or security key in the system prompt. The server stores public keys, never private keys. Keep a strong independent admin password and at least one backup credential.

Login challenges are stored briefly in D1. Each source IP can create up to five login challenges per minute, and up to 100 unexpired login challenges can exist at once. Clients sharing an IP share the per-source limit. Retry later if a limit is reached. Enable login Turnstile and, where appropriate, Cloudflare security rules or rate limiting on `/admin/api` for additional protection against abuse and quota consumption.

### Turnstile

Cloudflare Turnstile can be enabled from the admin panel to reduce abuse of public APIs and login endpoints. In multi-site mode, use the same Site Key across sites when Turnstile is enabled.

### App Access Password

Admin panel → Security → App Access Password accepts a 16-32 character password (printable ASCII, no spaces). Leave it blank to disable. Third-party apps and iOS widgets that send `X-App-Password: <password>` get read-only access equivalent to a logged-in viewer: data from private sites, `is_hidden` servers, and history beyond 24 hours.

This password cannot be used for admin operations. Change it in the admin panel if it leaks. When global Turnstile is enabled, requests carrying the correct password skip it too; Turnstile on the login endpoint still applies.

### Cloudflare security rule

When scanners keep hitting the monitor domain, every request still counts against the Workers request quota. Cloudflare can challenge requests before they reach the Worker: only Agents carrying the custom UA and browsers holding the `cfsm_ua` cookie from a successful admin login are let through.

**Requirements**

- The domain is hosted on Cloudflare and bound to the Worker.
- Agent version ≥ `1.1.4`, Workers version ≥ `2.8.7`.

**Steps**

1. Open the admin panel → Settings → Security → Custom UA, enter a custom string (the examples below use `myUa/name`), and save.
2. Wait a few minutes for the new UA to reach every Agent through the `/update` response header or the WSS ack before continuing.
3. In the Cloudflare dashboard → select the bound domain → Security → Security rules → Create rule:
   - **Expression** (replace the host and UA with your own values):

     ```
     (http.host eq "tz.example.com" and http.user_agent ne "myUa/name" and not http.cookie contains "cfsm_ua=myUa%2Fname")
     ```

   - **Action**: Managed Challenge or JavaScript Challenge.

   The expression challenges only requests that target the monitor host, do not carry the custom UA, and do not carry the admin login cookie. Agents pass via their UA; a logged-in browser passes via `cfsm_ua`.

4. After saving, a private window should hit the challenge page, while the admin panel no longer does once you are logged in.

**About the `cfsm_ua` cookie**

- A successful login sets `cfsm_ua` alongside `cfsm_auth`. Its value is the custom UA from the admin panel, with `HttpOnly; Path=/; SameSite=Lax`, and it expires together with the login (7 days).
- The value is URL-encoded, so `myUa/name` is stored as `myUa%2Fname`; match the **encoded** form in the rule.
- Logout clears it, and it never exists while logged out. Sessions created before this feature was deployed need to log in once more.

**Notes**

- `http.host` must be the exact hostname the monitor is served on (for example `tz.example.com`). A root-domain rule will not match the monitor, and a wildcard or `contains` match will challenge other services on the same domain.
- **Do not change the custom UA while the rule is enabled.** Agents would report a UA that no longer matches. The correct order is: pause the rule → change the UA → wait a few minutes for it to reach the Agents → update both the UA and the encoded cookie value in the rule → re-enable the rule.
- The iOS Scriptable widget, custom scripts, and third-party API clients do not carry the admin cookie and will be challenged. They must send `User-Agent: <custom UA>` to pass.
- Once the challenge is in place, you can turn off the global Turnstile verification in the admin panel to avoid verifying the same request twice.
- This rule reduces scanner noise only: `cfsm_ua` is a fixed, forgeable string and must not be treated as access control.
- Opening the admin panel while logged out means passing the challenge first. The login request relies on the `cf_clearance` cookie from that challenge; if it has expired and login seems to do nothing, reload the page to pass the challenge again.

### CORS

Same-origin access is recommended by default. If you use an external static frontend or multi-site aggregation, add trusted origins to `CORS_ALLOWED_ORIGINS`.

### CSP

The project enables a conservative Content Security Policy by default. Third-party backgrounds, external CSS/JS, fonts, images, and WebSocket/API origins must be added to the CSP allowlists in the admin panel before they can load.

Built-in sources include Cloudflare Turnstile, Cloudflare Analytics, Google Fonts, GitHub Raw, and several public APIs. Review third-party scripts before allowing them.

## Themes and Appearance

The project includes a built-in theme and supports:

- Dark / light display
- Multi-language frontend switch (7 languages)
- Custom background, favicon, CSS, and `<head>`
- Mikus mode
- Theme store
- Third-party GitHub tree theme URLs
- Admin-only theme preview

Third-party themes only proxy `index.html` and `assets/` from the theme repository. The admin panel always uses the built-in theme. For custom theme development, see:

- [theme-ai-prompt.md](theme-ai-prompt.md): Theme development AI prompt — paste the whole block into an AI coding assistant; includes the core data flow, D1 consumption rules and a pre-delivery checklist (Chinese)
- [theme-develop.md](theme-develop.md): Full API field reference and auth details

## Upgrade and Maintenance

### Upgrade Worker

If you deployed from a fork, sync the fork with upstream to trigger redeployment:

- Manual sync: click Sync fork -> Update branch in your GitHub repository.
- Automatic sync: enable the `Upstream Sync` workflow. It checks upstream updates daily at UTC 00:00.

For one-click deployment, redeploy to the same project or migrate to a fork-based deployment.

### Upgrade Agent

The Go Agent keeps existing configuration. Re-running the install command upgrades it. With multiple instances, re-run the install command with the same `-instance` for each instance.

Linux / OpenWrt / Synology DSM / FreeBSD / macOS:

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install
```

Windows administrator PowerShell:

```powershell
$script = "$env:TEMP\install-cf-probe.ps1"
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.ps1" -OutFile $script -UseBasicParsing
PowerShell -ExecutionPolicy Bypass -File $script install
```

### Uninstall Agent

Go Agent:

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall
```

See "Multiple Instances" above for uninstalling a single instance or all instances (`-instance=NAME` / `--all`). The admin delete-server dialog can also generate and copy the matching command.

The legacy Shell / PowerShell Agent is no longer maintained. The commands below are only for cleaning up historical Shell / PowerShell installations. Use the script that matches the system script used during the original install. If the current Agent is the Go Agent, use the Go uninstall command above.

| Legacy system script | Uninstall command |
| --- | --- |
| Linux / systemd | `curl -sL https://your-worker-domain/install.sh \| bash -s uninstall` |
| Alpine / OpenRC | `curl -sL https://your-worker-domain/install-alpine.sh \| sh -s uninstall` |
| OpenWrt / procd | `curl -sL https://your-worker-domain/install-openwrt.sh \| sh -s uninstall` |
| macOS | `curl -sL https://your-worker-domain/install-mac.sh \| sudo bash -s uninstall` |
| Synology DSM | `curl -sL https://your-worker-domain/install-synology.sh \| bash -s uninstall` |

Legacy Windows PowerShell Agent:

```powershell
irm https://your-worker-domain/cf-server-monitor.ps1 -OutFile cf-server-monitor.ps1
powershell -ExecutionPolicy Bypass -File .\cf-server-monitor.ps1 uninstall
```

Go and legacy Shell / PowerShell uninstallers only remove the services and files they created. If you switched from Shell / PowerShell to Go, or the other way around, run the matching uninstaller for each version to avoid leftover services, scheduled tasks, or configuration files.

### Database Maintenance

Admin -> Database Management provides:

- Upgrade database: add missing fields and indexes without deleting existing data.
- Clear history: delete monitoring history while keeping servers and site settings.

After upgrading from older versions to versions with GPU, disk IO, packet loss, or new history structures, run database upgrade first if the UI reports missing fields, then upgrade the Agent.

### Cron Jobs

`wrangler.toml` includes two Cron triggers:

| Cron | Description |
| --- | --- |
| `*/1 * * * *` | Detect offline nodes/resource alerts every minute |
| `0 * * * *` | Run hourly combined tasks, including monthly table rotation, old table cleanup, and expiration checks at the configured notification timezone/hour |

## Local Development

### Requirements

- Node.js 20+
- npm
- Wrangler 4

### Commands

```bash
# Install dependencies
npm install

# Create D1 database for the first time
npx wrangler d1 create server-monitor-db

# Start local Worker, default https://localhost:8787
npm run dev

# Start frontend-only Vite dev server, default http://localhost:5173
npm run dev:frontend

# Build frontend
npm run build:frontend

# Deploy to Cloudflare Workers
npm run deploy

# Test history queries
npm run test:history-query

# Test Agent config delivery
npm run test:agent-config
```

Local `.env` requires at least:

```bash
API_SECRET=123456
```

### Mock Data

```bash
node test/generate-sql.js
wrangler d1 execute server-monitor-db --file=test/mock-data.sql
```

See [test/README.md](test/README.md) for more local testing notes.

### Cron Jobs

```
https://localhost:8787/cdn-cgi/handler/scheduled?cron=*/1+*+*+*+* // Detect offline nodes/resource alerts every minute
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+*+*+*+* // Run hourly combined tasks
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+0+*+*+0 // Weekly maintenance tasks
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+12+*+*+* // Daily maintenance tasks (for testing)
```

### API Check

```bash
node test/api-check.js
node test/api-check.js --base-url=http://localhost:8787 --api-secret=123456
node test/api-check.js --help
```

See [API.md](API.md) for the complete API reference.

## Project Structure

```text
CF-Server-Monitor/
├── public/                  # Install scripts, OS icons, flags, static assets
├── scripts/                 # Build scripts, GitHub Pages build, iOS widget
├── src/
│   ├── database/            # D1 schema, indexes, migrations
│   ├── durable/             # Durable Object realtime broadcast
│   ├── frontend/            # Vue 3 dashboard and admin panel
│   ├── handlers/            # Worker route handlers
│   ├── middleware/          # Auth middleware
│   ├── services/            # Notification service
│   ├── shared/              # Shared constants for frontend and Worker (language list, etc.)
│   └── utils/               # Cache, CORS, CSP, metrics, version helpers
├── test/                    # Local tests and mock data tools
├── API.md                   # REST / WebSocket API reference
├── theme-develop.md         # Third-party theme development
├── theme-ai-prompt.md       # Theme development AI prompt (paste into AI)
├── wrangler.toml            # Local Wrangler configuration
└── version.json             # Worker / Agent versions
```

## FAQ

### `API_SECRET is required` after deployment

The Worker cannot read the environment variable. In Cloudflare Workers & Pages, open Variables and Secrets, remove any old `API_SECRET`, add it again, save, and wait for redeployment.

### Agent installed but no data appears

First make sure the server can reach the Worker URL. To enable debug logs, append `-debug=1` to the install parameters. Log commands vary by system, so refer to the matching status and log instructions in the [cfsm-agent documentation](https://github.com/huilang-me/cfsm-agent).

Remove the debug parameter and reinstall after troubleshooting to avoid excessive logs.

### How do I change `API_SECRET`?

Update `API_SECRET` in Cloudflare, redeploy the Worker, then copy and run the install command again on every server. If you deploy through GitHub Actions, update the GitHub Secret as well.

Due to the current Cloudflare version issue, you may need to temporarily modify the value and save it once, then change it back to the original value and save again to trigger a new deployment.

### Is the D1 free quota enough?

The default 60-second reporting interval is designed for roughly 60+ servers. Increasing the interval to 120 seconds reduces writes further. Reads mainly come from frontend visits and history queries; caching, sampling, and login restrictions reduce usage. Always check the current Cloudflare dashboard for actual quota numbers.

### Background image does not show

This is usually caused by CSP blocking third-party image resources. Open Admin -> Appearance -> CSP Static Domains Whitelist and add the origin of the background image domain. For example, if the image URL is `https://cdn.example.com/path/bg.webp`, enter only `https://cdn.example.com`.

If the image URL redirects or goes through a CDN redirect, open the browser developer tools, check the final image URL that is actually loaded, and add that final domain to the allowlist. Save the settings and refresh the page.

### I forgot the admin password

Open the Cloudflare D1 database `server-monitor-db`, edit the `setting` table, and update the `password` field in `site_options`. The legacy MD5-compatible value `e10adc3949ba59abbe56e057f20f883e` maps to password `123456`. Log in with it and set a strong password in the admin panel.


### Domains not hosted on Cloudflare cannot be bound

You can implement reverse proxying by deploying the [CFSM-PROXY](https://github.com/huilang-me/CFSM-PROXY) Pages project, allowing you to bind domains that are not hosted on Cloudflare.

### Servers in mainland China cannot report

Binding a custom probe domain to the Worker is recommended. If needed, you can temporarily map the probe domain to a reachable Cloudflare CDN IP in hosts:

```bash
echo <CF_CDN_IP> <your-probe-domain> | sudo tee -a /etc/hosts
```

If you are using [CFSM-PROXY](https://github.com/huilang-me/CFSM-PROXY), please manually change the `url` parameter in the installation command to the bound domain.

### Ping values are abnormal or always 1

Check whether the server uses a proxy. On OpenWrt or router systems, some proxy plugins may affect latency tests. Disable the proxy or try another transparent proxy setup and test again.

### Map region display

The frontend may display Hong Kong, Macao, Taiwan, and country/region information side by side. The map follows the standard map reviewed by China's Ministry of Natural Resources, review number GS(2023)2767.

## Screenshots

<details>
<summary>Dark Theme</summary>

![Dashboard dark](https://github.com/user-attachments/assets/4e6a5db4-65d3-4d40-91b9-9e46ee140d0d)
![Dashboard dark detail](https://github.com/user-attachments/assets/c10a1376-3d4c-4a58-8d3b-dc904b30f174)
![Server detail dark](https://github.com/user-attachments/assets/a9c1aefd-42f7-4805-aa42-bbe9e58aed59)
![Admin dark](https://github.com/user-attachments/assets/527bcf04-3124-4f1c-b052-451bccae961d)
![Map dark](https://github.com/user-attachments/assets/ac6f6fbb-b9fb-45cd-93e5-ca08bbad9ecb)
![Theme dark](https://github.com/user-attachments/assets/b5436816-54bd-4512-a65c-bf963fd4874c)
![Table dark](https://github.com/user-attachments/assets/ba0d3605-ef64-4be1-884b-9506f20277a8)
![Mobile dark](https://github.com/user-attachments/assets/197767cc-028b-4ec1-b41f-5cadc2b25629)

</details>

<details>
<summary>Light Theme</summary>

![Dashboard light](https://github.com/user-attachments/assets/8d310095-2b93-40f3-b762-323fbe6595f6)
![Server detail light](https://github.com/user-attachments/assets/bfa48a70-5379-495f-8599-fc9bf49c4801)
![Admin light](https://github.com/user-attachments/assets/e100d984-3165-4f38-948a-625249b4600a)
![Map light](https://github.com/user-attachments/assets/7d266ff3-0db7-477b-8029-c76e42298002)

</details>

## Related Docs

- [API.md](API.md): REST API, WebSocket, auth, error codes, and data structures
- [cfsm-agent](https://github.com/huilang-me/cfsm-agent): Go Agent configuration, upgrade, logs, and troubleshooting
- [theme-develop.md](theme-develop.md): Third-party theme development
- [theme-ai-prompt.md](theme-ai-prompt.md): Theme development AI prompt — paste it into an AI assistant to build themes that follow project rules
- [test/README.md](test/README.md): Local mock data and testing workflow

## Community

- Telegram group: <https://t.me/cfServerMonitor>
- Live demo: <https://demo.huilang.me/>

## Support

If this project is helpful to you, you can support future maintenance through the options below.

<p>
  <img src="./donate/wechat-reward.jpg" alt="WeChat appreciation code" width="215">
</p>

- WeChat appreciation: scan the QR code

## Credits

- [CF-Server-Monitor-Pro](https://github.com/a63414262/CF-Server-Monitor-Pro)
- [Cloudflare Workers](https://workers.cloudflare.com/)
- [Vue 3](https://vuejs.org/)
- [Vite](https://vite.dev/)
- [Chart.js](https://www.chartjs.org/)
- [Leaflet](https://leafletjs.com/)
- Thanks to the [NodeSeek](https://www.nodeseek.com/post-763025-1) and [LINUX DO](https://linux.do/) communities for support and promotion
- [Hong Kong Chauffeur](https://hkchauffeur.com/)

## License

MIT License
