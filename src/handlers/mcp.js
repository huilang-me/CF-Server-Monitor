// Stateless Streamable HTTP MCP Server for Cloudflare Workers (/mcp)
//
// Spec compatibility: 2025-06-18, 2025-03-26, and 2024-11-05 JSON-RPC 2.0
// Cloudflare Free Plan optimizations:
//   - Completely stateless HTTP (no SSE hold-open Duration billing, no DO session state)
//   - GET /mcp returns 405 Method Not Allowed per Streamable HTTP stateless spec
//   - notifications/* return 202 Accepted with 0 D1 queries after cached auth
//   - Scope-aware tools/list hides write tools from read-only tokens

import { authenticateHarnessRequest } from '../middleware/apiToken.js';
import { buildMcpWwwAuthenticateHeader } from './oauth.js';
import { loadAppearanceOptions, loadSiteSettings } from '../utils/settings.js';
import { CURRENT_VERSION } from '../utils/config.js';
import {
  ServiceError,
  batchDeleteServersForHarness,
  batchPatchServersForHarness,
  configureDdnsForHarness,
  createServerForHarness,
  deleteServerForHarness,
  exportBackupForHarness,
  generateProbeCommandForHarness,
  getCloudflareUsageForHarness,
  getFleetOverview,
  getServerForHarness,
  getSettingsForHarness,
  importBackupForHarness,
  listDdnsForHarness,
  listServersForHarness,
  listThemesForHarness,
  patchServerForHarness,
  patchSettingsForHarness,
  queryAuditLogsForHarness,
  queryServerHistoryForHarness,
  reorderServersForHarness,
  runClearHistoryForHarness,
  runDatabaseUpgradeForHarness,
  sendTestNotificationForHarness,
  syncDdnsForHarness
} from '../services/assetManager.js';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const MAX_MCP_BODY_BYTES = 2 * 1024 * 1024;

// Crisp 64x64 dual-theme SVG icon served publicly at /mcp/icon.svg for MCP 2025-11-25 serverInfo.icons
const MCP_SERVER_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none">
  <defs>
    <linearGradient id="bg" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#059669"/>
      <stop offset="100%" stop-color="#0f766e"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="14" fill="url(#bg)"/>
  <rect x="13" y="15" width="38" height="12" rx="3.5" fill="#ecfdf5" fill-opacity="0.18" stroke="#ecfdf5" stroke-width="2.2"/>
  <circle cx="20" cy="21" r="2.2" fill="#6ee7b7"/>
  <line x1="26" y1="21" x2="44" y2="21" stroke="#ecfdf5" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M13 42H21L26 33L32 48L38 37L42 42H51" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

export function handleMcpIconRequest(request) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD, OPTIONS' }
    });
  }
  return new Response(method === 'HEAD' ? null : MCP_SERVER_ICON_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }
  });
}

function inferImageMimeType(urlStr) {
  const clean = String(urlStr || '').split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  return 'image/png';
}

function buildMcpServerIcons(origin, customFavicon = '') {
  const icons = [];
  const rawCustom = String(customFavicon || '').trim();
  if (rawCustom) {
    let resolvedUrl = '';
    if (rawCustom.startsWith('https://') || rawCustom.startsWith('http://')) {
      try {
        const parsed = new URL(rawCustom);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          resolvedUrl = parsed.toString();
        }
      } catch (_) {
        // ignore invalid custom URL
      }
    } else if (rawCustom.startsWith('/') && !rawCustom.startsWith('//') && origin) {
      resolvedUrl = `${origin}${rawCustom}`;
    }
    if (resolvedUrl) {
      const mimeType = inferImageMimeType(resolvedUrl);
      icons.push({
        src: resolvedUrl,
        mimeType,
        sizes: mimeType === 'image/svg+xml' ? ['any'] : ['48x48']
      });
    }
  }
  if (origin) {
    icons.push({
      src: `${origin}/mcp/icon.svg`,
      mimeType: 'image/svg+xml',
      sizes: ['any']
    });
    if (!icons.some(item => item.src === `${origin}/favicon.ico`)) {
      icons.push({
        src: `${origin}/favicon.ico`,
        mimeType: 'image/x-icon',
        sizes: ['48x48']
      });
    }
  }
  return icons;
}

const ASSET_META_SCHEMA = {
  type: 'object',
  description: 'Private CMDB asset metadata stored in sidecar table (never exposed on public dashboard)',
  properties: {
    provider: { type: 'string', description: 'Cloud/VPS vendor name (e.g. GCP, AWS, DMIT, RackNerd)' },
    instance_id: { type: 'string', description: 'Vendor instance ID' },
    ssh_alias: { type: 'string', description: 'SSH config Host alias' },
    ssh_host: { type: 'string', description: 'Override SSH hostname or IP' },
    ssh_port: { type: 'integer', minimum: 1, maximum: 65535, description: 'SSH port (default 22)' },
    ssh_user: { type: 'string', description: 'SSH username (e.g. root, ubuntu)' },
    panel_url: { type: 'string', description: 'Control panel URL (1Panel/cPanel/VNC, http/https)' },
    renewal_url: { type: 'string', description: 'Direct billing/renewal URL (http/https)' },
    purpose: { type: 'string', description: 'Workload role or service summary' },
    extra: { type: 'object', additionalProperties: true, description: 'Arbitrary key-value JSON metadata (pass null for a key to delete it)' },
    replace_extra: { type: 'boolean', description: 'Set true to replace extra object completely instead of merging keys' }
  }
};

export const MCP_TOOLS = [
  {
    name: 'cfsm_get_overview',
    title: 'Get Fleet & Billing Overview',
    description: 'Get overall fleet online/offline counts, resource utilization, offline/expiring/high-traffic server alerts, and normalized monthly/annual billing run-rate by currency.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        expiring_within_days: { type: 'integer', minimum: 1, maximum: 365, default: 30, description: 'Include servers expiring within this many days' },
        include_do_health: { type: 'boolean', default: false, description: 'Check MetricsBroadcaster Durable Object health (leave false unless diagnosing realtime WS)' }
      }
    }
  },
  {
    name: 'cfsm_list_servers',
    title: 'List & Search Server Assets',
    description: 'List servers with live metrics, real IPv4/IPv6 addresses, traffic usage, billing info, and private CMDB asset_meta. Supports filtering and compact mode.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['all', 'online', 'offline'], default: 'all' },
        group: { type: 'string', description: 'Exact server_group filter (case-insensitive)' },
        region: { type: 'string', description: 'ISO region code filter (e.g. US, HK, JP)' },
        tag: { type: 'string', description: 'Exact tag filter' },
        provider: { type: 'string', description: 'Substring match on CMDB asset_meta.provider' },
        purpose: { type: 'string', description: 'Substring match on CMDB asset_meta.purpose' },
        search: { type: 'string', description: 'Keyword search across name, IP, note, tags, SSH alias/host, provider, and purpose' },
        expiring_within_days: { type: 'integer', description: 'Only return servers expiring within N days' },
        compact: { type: 'boolean', default: false, description: 'Return concise summary fields per server to save context tokens' },
        refresh: { type: 'boolean', default: false, description: 'Bypass 120s Worker list cache' }
      }
    }
  },
  {
    name: 'cfsm_get_server',
    title: 'Get Single Server Asset Detail',
    description: 'Retrieve full configuration, latest metrics, real IPv4/IPv6 addresses, traffic usage, and private CMDB asset_meta for a single server.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Server UUID' }
      }
    }
  },
  {
    name: 'cfsm_get_server_history',
    title: 'Query Server Metrics History',
    description: 'Query historical time-series metrics for a server over a specified window.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Server UUID' },
        hours: {
          type: 'number',
          enum: [0.167, 0.5, 1, 6, 12, 24, 48, 96, 168],
          default: 24,
          description: 'Time window in hours (0.167=10m, 0.5=30m, up to 168=7d)'
        },
        metrics: {
          type: 'string',
          default: 'all',
          description: 'Metric group or comma-separated columns: all, cpu, ram, disk, net, ping, loss, connections'
        }
      }
    }
  },
  {
    name: 'cfsm_create_server',
    title: 'Create Server Asset',
    description: 'Create a new server with full monitoring, billing, traffic, and private CMDB asset_meta in one step, optionally returning a ready-to-run probe install command.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', maxLength: 100 },
        server_group: { type: 'string', default: 'Default' },
        region: { type: 'string', description: 'Country/region code (e.g. US, JP, HK, DE)' },
        tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        note: { type: 'string', maxLength: 500 },
        price: { type: 'string', description: 'Numeric price string (e.g. "49.90", or "-1" for free)' },
        currency: { type: 'string', description: 'Currency symbol (e.g. $, ¥, €, HK$)' },
        billing_cycle: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'two_years', 'three_years', 'four_years', 'five_years'] },
        auto_renewal: { type: 'boolean' },
        expire_date: { type: 'string', description: 'Expiration date YYYY-MM-DD' },
        traffic_limit: { type: 'string', description: 'Monthly traffic limit in GB' },
        traffic_calc_type: { type: 'string', enum: ['total', 'ul', 'dl', 'max'] },
        traffic_alert_percent: { type: ['integer', 'null'], minimum: 0, maximum: 100 },
        reset_day: { type: 'integer', minimum: 0, maximum: 31 },
        interface: { type: 'string', description: 'Optional network interface filter (e.g. eth0)' },
        collect_interval: { type: 'integer', enum: [0, 1, 2, 5, 10] },
        report_interval: { type: 'integer', enum: [30, 60, 120, 180] },
        wss_report_interval: { type: 'integer', minimum: 1, maximum: 5 },
        connection_mode: { type: 'string', enum: ['auto', 'http'] },
        ping_mode: { type: 'string', enum: ['tcp', 'icmp'] },
        auto_update: { type: 'boolean' },
        offline_notify_disabled: { type: 'boolean' },
        is_hidden: { type: 'boolean' },
        asset_meta: ASSET_META_SCHEMA,
        include_install_command: { type: 'boolean', default: true, description: 'Include probe one-liner installation command in response' },
        install_options: {
          type: 'object',
          properties: {
            target_os: { type: 'string', enum: ['linux', 'docker', 'windows', 'mac'], default: 'linux' },
            install_mode: { type: 'string', enum: ['current-user', 'cfsm-user'], default: 'current-user' },
            gh_proxy: { type: 'string' },
            instance: { type: 'string' },
            host: { type: 'string' }
          }
        }
      }
    }
  },
  {
    name: 'cfsm_update_server',
    title: 'Update Server Asset (Partial PATCH)',
    description: 'Safely patch specific configuration, billing, probe, tag, or CMDB asset_meta fields on a server without overwriting omitted fields.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Server UUID' },
        name: { type: 'string' },
        server_group: { type: 'string' },
        region: { type: 'string' },
        tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Replace full tag list' },
        add_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Append tags without removing existing ones' },
        remove_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Remove specific tags' },
        note: { type: 'string' },
        price: { type: 'string' },
        currency: { type: 'string' },
        billing_cycle: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'two_years', 'three_years', 'four_years', 'five_years'] },
        auto_renewal: { type: 'boolean' },
        expire_date: { type: 'string' },
        traffic_limit: { type: 'string' },
        traffic_calc_type: { type: 'string', enum: ['total', 'ul', 'dl', 'max'] },
        traffic_alert_percent: { type: ['integer', 'null'], minimum: 0, maximum: 100 },
        reset_day: { type: 'integer', minimum: 0, maximum: 31 },
        interface: { type: 'string' },
        collect_interval: { type: 'integer', enum: [0, 1, 2, 5, 10] },
        report_interval: { type: 'integer', enum: [30, 60, 120, 180] },
        wss_report_interval: { type: 'integer', minimum: 1, maximum: 5 },
        connection_mode: { type: 'string', enum: ['auto', 'http'] },
        ping_mode: { type: 'string', enum: ['tcp', 'icmp'] },
        auto_update: { type: 'boolean' },
        custom_ct: { type: 'string' },
        custom_cu: { type: 'string' },
        custom_cm: { type: 'string' },
        custom_bd: { type: 'string' },
        node_1: { type: 'string' },
        node_2: { type: 'string' },
        node_3: { type: 'string' },
        node_4: { type: 'string' },
        rx_correction: { type: ['number', 'null'] },
        tx_correction: { type: ['number', 'null'] },
        offline_notify_disabled: { type: 'boolean' },
        is_hidden: { type: 'boolean' },
        asset_meta: ASSET_META_SCHEMA
      }
    }
  },
  {
    name: 'cfsm_batch_update_servers',
    title: 'Batch Update Multiple Servers',
    description: 'Apply partial updates, tag additions/removals, or CMDB asset_meta updates across multiple servers in a single D1 batch.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Array of server UUIDs' },
        patch: { type: 'object', description: 'Server fields to update across all target servers' },
        add_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        remove_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        asset_meta: ASSET_META_SCHEMA
      }
    }
  },
  {
    name: 'cfsm_reorder_servers',
    title: 'Reorder Servers',
    description: 'Set display sort_order for servers. Unlisted servers keep their relative order at the end.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Ordered array of server UUIDs' }
      }
    }
  },
  {
    name: 'cfsm_delete_server',
    title: 'Delete Server Asset',
    description: 'Permanently delete a server, its metrics history, and its CMDB metadata. Requires confirm=true.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['id', 'confirm'],
      properties: {
        id: { type: 'string', description: 'Server UUID' },
        confirm: { type: 'boolean', description: 'Must be true to execute deletion' }
      }
    }
  },
  {
    name: 'cfsm_batch_delete_servers',
    title: 'Batch Delete Server Assets',
    description: 'Permanently delete multiple servers, their metrics history, and CMDB metadata in one D1 batch. Requires confirm=true.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['ids', 'confirm'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Server UUIDs to delete' },
        confirm: { type: 'boolean', description: 'Must be true to execute batch deletion' }
      }
    }
  },
  {
    name: 'cfsm_generate_probe_command',
    title: 'Generate Probe Install / Uninstall Command',
    description: 'Generate ready-to-run shell/PowerShell/Docker command to install, uninstall, or auto-discover a cfsm-agent probe.',
    requiresFullScope: true,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['install', 'uninstall', 'auto_discovery'], default: 'install' },
        server_id: { type: 'string', description: 'Required when mode="install"' },
        target_os: { type: 'string', enum: ['linux', 'docker', 'windows', 'mac'], default: 'linux' },
        install_mode: { type: 'string', enum: ['current-user', 'cfsm-user'], default: 'current-user' },
        gh_proxy: { type: 'string', description: 'Optional GitHub Raw mirror prefix for mainland China servers' },
        version: { type: 'string', description: 'Optional agent version tag' },
        instance: { type: 'string', description: 'Optional multi-instance suffix' },
        name: { type: 'string', description: 'Optional server name for mode="auto_discovery"' },
        auto_update: { type: 'boolean' },
        all: { type: 'boolean', description: 'Uninstall all instances when mode="uninstall"' },
        host: { type: 'string', description: 'Override Worker base URL if behind custom domain' }
      }
    }
  },
  {
    name: 'cfsm_get_settings',
    title: 'Get Site, Appearance & Alert Settings',
    description: 'Read global site, appearance, theme, ping node, and alert settings. Secret tokens are masked unless include_secrets=true.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        include_secrets: { type: 'boolean', default: false, description: 'Reveal sensitive tokens (requires full scope; admin password & jwt_secret are never returned)' }
      }
    }
  },
  {
    name: 'cfsm_update_settings',
    title: 'Update Site, Appearance & Alert Settings',
    description: 'Partially update site settings, appearance options, third-party theme URL/options, ping nodes, or resource alert rules. Cannot modify admin username/password/jwt_secret.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['settings'],
      properties: {
        settings: {
          type: 'object',
          additionalProperties: true,
          description: 'Partial map of site or appearance settings to merge'
        }
      }
    }
  },
  {
    name: 'cfsm_send_test_notification',
    title: 'Send Test Notification',
    description: 'Send a test alert notification via the configured Telegram, SMTP, or Webhook channel.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        overrides: { type: 'object', additionalProperties: true, description: 'Optional temporary channel parameter overrides' }
      }
    }
  },
  {
    name: 'cfsm_get_cloudflare_usage',
    title: 'Get Cloudflare D1 / Workers / DO Usage',
    description: 'Query today and yesterday Cloudflare D1 rows read/written, Workers invocations, and Durable Objects billable usage.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'cfsm_list_themes',
    title: 'List Official Theme Store Catalog',
    description: 'Retrieve available third-party themes from the official CFSM Theme Store.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'cfsm_backup',
    title: 'Export or Import Asset Backup',
    description: 'Export or import full server inventory, portable settings, and private CMDB asset_meta.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['operation'],
      properties: {
        operation: { type: 'string', enum: ['export', 'import'] },
        backup: {
          type: 'object',
          description: 'Backup bundle ({ servers, asset_meta, settings }) when operation="import"'
        },
        upsert: {
          type: 'boolean',
          default: false,
          description: 'When operation="import", update existing servers matching UUID instead of skipping'
        }
      }
    }
  },
  {
    name: 'cfsm_maintenance',
    title: 'Database Maintenance Operations',
    description: 'Run D1 schema migration (upgrade_db) or clear all historical metrics (clear_history, requires confirm=true).',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['operation'],
      properties: {
        operation: { type: 'string', enum: ['upgrade_db', 'clear_history'] },
        confirm: { type: 'boolean', description: 'Required to be true when operation="clear_history"' }
      }
    }
  },
  {
    name: 'cfsm_list_audit_logs',
    title: 'List API & Agent Audit Logs',
    description: 'Inspect recent mutating actions performed via API Tokens, MCP, or admin sessions.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        action: { type: 'string', description: 'Optional action filter (e.g. server.patch)' },
        target_type: { type: 'string', description: 'Optional target_type filter (server, settings, backup, database, ddns)' }
      }
    }
  },
  {
    name: 'cfsm_list_ddns',
    title: 'List Cloudflare DDNS Status & Rules',
    description: 'Inspect global Cloudflare DDNS status and per-server DNS rules, live probe IPs vs synced IPs, drift status, and last sync results.',
    requiresFullScope: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'cfsm_configure_ddns',
    title: 'Configure Server Cloudflare DDNS Rule',
    description: 'Create or update per-server Cloudflare DDNS configuration (enabled, domain, A/AAAA/both record types, proxy, TTL, optional zone_id).',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['server_id'],
      properties: {
        server_id: { type: 'string', description: 'Target server UUID' },
        enabled: { type: 'boolean', description: 'Enable or disable auto DDNS for this server' },
        domain: { type: 'string', description: 'FQDN to update in Cloudflare DNS (e.g. node1.example.com)' },
        record_types: { type: 'string', enum: ['A', 'AAAA', 'both'], default: 'A' },
        proxied: { type: 'boolean', default: false },
        ttl: { type: 'integer', default: 1, description: '1 for Auto, or 60-86400 seconds' },
        zone_id: { type: 'string', description: 'Optional explicit Cloudflare Zone ID override' }
      }
    }
  },
  {
    name: 'cfsm_sync_ddns',
    title: 'Trigger Manual Cloudflare DDNS Sync',
    description: 'Manually synchronize Cloudflare DNS A/AAAA records for a single server or all enabled servers, writing #CFSM manual update comments.',
    requiresFullScope: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        server_id: { type: 'string', description: 'Optional server UUID; omit to sync all enabled DDNS servers' },
        force: { type: 'boolean', description: 'Force update even if Cloudflare IP already matches (defaults to true for a single server, false for fleet-wide sync)' }
      }
    }
  }
];

const MCP_RESOURCES = [
  {
    uri: 'cfsm://overview',
    name: 'Fleet & Billing Overview',
    description: 'Live summary of server counts, alerts, expiring servers, and monthly/annual billing run-rate',
    mimeType: 'application/json'
  },
  {
    uri: 'cfsm://servers',
    name: 'Server Asset Inventory',
    description: 'Compact list of all monitored servers with live metrics and CMDB metadata',
    mimeType: 'application/json'
  },
  {
    uri: 'cfsm://settings',
    name: 'Sanitized Site & Appearance Settings',
    description: 'Current CF-Server-Monitor configuration with secrets masked',
    mimeType: 'application/json'
  },
  {
    uri: 'cfsm://audit-logs',
    name: 'Recent Mutation Audit Logs',
    description: 'Latest 50 mutating API/MCP operations',
    mimeType: 'application/json'
  }
];

const MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'cfsm://servers/{id}',
    name: 'Server Detail by UUID',
    description: 'Full server configuration, live metrics, real IPs, and private CMDB asset_meta',
    mimeType: 'application/json'
  }
];

const MCP_PROMPTS = [
  {
    name: 'fleet-health-audit',
    description: 'Comprehensive health, traffic quota, and expiration audit across all servers',
    arguments: [
      { name: 'expiring_within_days', description: 'Days lookahead for upcoming renewals (default 30)', required: false }
    ]
  },
  {
    name: 'onboard-new-vps',
    description: 'Guided workflow to register a newly purchased VPS with CMDB metadata and generate its probe install one-liner',
    arguments: [
      { name: 'name', description: 'Server display name', required: true },
      { name: 'provider', description: 'Cloud/VPS vendor', required: false },
      { name: 'ssh_target', description: 'SSH alias or host to deploy probe onto', required: false }
    ]
  },
  {
    name: 'cost-optimization-review',
    description: 'Cross-analyze server billing run-rates against actual CPU, RAM, and monthly traffic utilization',
    arguments: []
  }
];

function jsonRpcSuccess(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data = undefined) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {})
    }
  };
}

function toPublicToolDefinition(tool) {
  const { requiresFullScope, ...publicDef } = tool;
  return publicDef;
}

async function executeMcpTool(name, args = {}, { env, ctx, principal, request }) {
  switch (name) {
    case 'cfsm_get_overview':
      return await getFleetOverview(env, principal, args);
    case 'cfsm_list_servers':
      return await listServersForHarness(env, principal, args);
    case 'cfsm_get_server':
      return await getServerForHarness(env, principal, args.id);
    case 'cfsm_get_server_history':
      return await queryServerHistoryForHarness(env, principal, args.id, args);
    case 'cfsm_create_server':
      return await createServerForHarness(env, ctx, principal, {
        include_install_command: true,
        ...args
      }, request);
    case 'cfsm_update_server': {
      const { id, ...patch } = args;
      return await patchServerForHarness(env, ctx, principal, id, patch);
    }
    case 'cfsm_batch_update_servers':
      return await batchPatchServersForHarness(env, ctx, principal, args);
    case 'cfsm_reorder_servers':
      return await reorderServersForHarness(env, principal, args);
    case 'cfsm_delete_server':
      return await deleteServerForHarness(env, principal, args.id, { confirm: args.confirm });
    case 'cfsm_batch_delete_servers':
      return await batchDeleteServersForHarness(env, principal, args);
    case 'cfsm_generate_probe_command':
      return await generateProbeCommandForHarness(env, principal, args, request);
    case 'cfsm_get_settings':
      return await getSettingsForHarness(env, principal, { includeSecrets: args.include_secrets });
    case 'cfsm_update_settings':
      return await patchSettingsForHarness(env, ctx, principal, args.settings || args);
    case 'cfsm_send_test_notification':
      return await sendTestNotificationForHarness(env, principal, args.overrides || {});
    case 'cfsm_get_cloudflare_usage':
      return await getCloudflareUsageForHarness(env, principal);
    case 'cfsm_list_themes':
      return await listThemesForHarness(principal);
    case 'cfsm_backup':
      if (args.operation === 'export') {
        return await exportBackupForHarness(env, principal);
      }
      if (args.operation === 'import') {
        return await importBackupForHarness(env, ctx, principal, {
          ...(args.backup || {}),
          upsert: args.upsert
        });
      }
      throw new ServiceError('invalid_operation', 'operation must be "export" or "import"', 400);
    case 'cfsm_maintenance':
      if (args.operation === 'upgrade_db') {
        return await runDatabaseUpgradeForHarness(env, principal);
      }
      if (args.operation === 'clear_history') {
        return await runClearHistoryForHarness(env, principal, { confirm: args.confirm });
      }
      throw new ServiceError('invalid_operation', 'operation must be "upgrade_db" or "clear_history"', 400);
    case 'cfsm_list_audit_logs':
      return await queryAuditLogsForHarness(env, principal, args);
    case 'cfsm_list_ddns':
      return await listDdnsForHarness(env, principal);
    case 'cfsm_configure_ddns': {
      const { server_id, ...patch } = args;
      return await configureDdnsForHarness(env, principal, server_id, patch);
    }
    case 'cfsm_sync_ddns':
      return await syncDdnsForHarness(env, principal, args);
    default:
      throw new ServiceError('unknown_tool', `Unknown MCP tool: "${name}"`, 404);
  }
}

async function readMcpResource(uri, { env, principal }) {
  if (uri === 'cfsm://overview') {
    return await getFleetOverview(env, principal, {});
  }
  if (uri === 'cfsm://servers') {
    return await listServersForHarness(env, principal, { compact: true });
  }
  if (uri === 'cfsm://settings') {
    return await getSettingsForHarness(env, principal, { includeSecrets: false });
  }
  if (uri === 'cfsm://audit-logs') {
    return await queryAuditLogsForHarness(env, principal, { limit: 50 });
  }
  const serverMatch = String(uri || '').match(/^cfsm:\/\/servers\/([^/]+)$/);
  if (serverMatch) {
    return await getServerForHarness(env, principal, decodeURIComponent(serverMatch[1]));
  }
  throw new ServiceError('resource_not_found', `Unknown MCP resource URI: "${uri}"`, 404);
}

function buildMcpPrompt(name, args = {}) {
  if (name === 'fleet-health-audit') {
    const days = Number(args.expiring_within_days) || 30;
    return {
      description: 'Fleet health, quota, and renewal audit',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Call cfsm_get_overview (expiring_within_days=${days}) and inspect any offline servers, servers above 80% monthly traffic quota, or servers expiring within ${days} days. For problem nodes, fetch details or 24h history via cfsm_get_server / cfsm_get_server_history and provide an actionable remediation summary including SSH aliases and renewal links from asset_meta.`
          }
        }
      ]
    };
  }
  if (name === 'onboard-new-vps') {
    const vpsName = args.name || '<server-name>';
    const provider = args.provider || '<provider>';
    const sshTarget = args.ssh_target || '<ssh-alias-or-ip>';
    return {
      description: 'Register a new VPS and deploy the CFSM probe',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Onboard a new VPS named "${vpsName}" (provider: "${provider}", SSH target: "${sshTarget}"):\n1. Call cfsm_create_server with name, group/region/billing details, asset_meta (provider, ssh_alias/ssh_host), and include_install_command=true.\n2. If SSH access to "${sshTarget}" is available in this environment, execute the returned install command on the remote machine and verify it comes online via cfsm_get_server.`
          }
        }
      ]
    };
  }
  if (name === 'cost-optimization-review') {
    return {
      description: 'Analyze fleet cost efficiency vs resource utilization',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Call cfsm_get_overview and cfsm_list_servers (compact=true). Compare each paid server’s monthly normalized cost against its CPU, RAM, disk, and monthly traffic usage. Highlight idle/underutilized instances, duplicate regional coverage, and upcoming non-essential renewals.'
          }
        }
      ]
    };
  }
  throw new ServiceError('prompt_not_found', `Unknown prompt: "${name}"`, 404);
}

async function handleSingleRpcMessage(msg, context) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcError(msg?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request');
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id');
  if (isNotification) {
    return null;
  }

  const { id, method, params = {} } = msg;
  const { principal } = context;

  try {
    if (method === 'initialize') {
      const requestedVersion = String(params?.protocolVersion || '');
      const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

      let origin = '';
      try {
        origin = context.request?.url ? new URL(context.request.url).origin : '';
      } catch (_) {
        origin = '';
      }
      let appearance = {};
      try {
        appearance = await loadAppearanceOptions(context.env.DB);
      } catch (_) {
        appearance = {};
      }
      const title = String(appearance?.site_title || '').trim() || 'CF Server Monitor';
      const serverInfo = {
        name: 'cf-server-monitor-mcp',
        title,
        version: CURRENT_VERSION
      };
      if (origin) {
        serverInfo.websiteUrl = origin;
      }
      const icons = buildMcpServerIcons(origin, appearance?.favicon);
      if (icons.length > 0) {
        serverInfo.icons = icons;
      }

      return jsonRpcSuccess(id, {
        protocolVersion: negotiatedVersion,
        capabilities: {
          tools: {},
          resources: {},
          prompts: {}
        },
        serverInfo,
        instructions: `Connected to CF-Server-Monitor (${principal.scope} access). Use cfsm_get_overview or cfsm_list_servers(compact=true) first to inspect assets efficiently. Mutating server configs uses safe partial PATCH semantics; destructive operations require confirm=true.`
      });
    }

    if (method === 'ping') {
      return jsonRpcSuccess(id, {});
    }

    if (method === 'tools/list') {
      const visibleTools = MCP_TOOLS
        .filter(tool => principal.canMutate || !tool.requiresFullScope)
        .map(toPublicToolDefinition);
      return jsonRpcSuccess(id, { tools: visibleTools });
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const toolDef = MCP_TOOLS.find(t => t.name === toolName);
      if (!toolDef) {
        return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
      }
      if (toolDef.requiresFullScope && !principal.canMutate) {
        return jsonRpcSuccess(id, {
          isError: true,
          content: [{
            type: 'text',
            text: JSON.stringify({
              error: 'insufficient_scope',
              message: `Tool "${toolName}" requires a token with "full" scope (current scope: "${principal.scope}")`
            })
          }]
        });
      }

      try {
        const output = await executeMcpTool(toolName, params?.arguments || {}, context);
        return jsonRpcSuccess(id, {
          content: [{
            type: 'text',
            text: JSON.stringify(output, null, 2)
          }],
          structuredContent: output
        });
      } catch (toolErr) {
        const errPayload = toolErr instanceof ServiceError
          ? { error: toolErr.code, message: toolErr.message, status: toolErr.status }
          : { error: 'execution_failed', message: toolErr?.message || String(toolErr) };
        return jsonRpcSuccess(id, {
          isError: true,
          content: [{
            type: 'text',
            text: JSON.stringify(errPayload, null, 2)
          }]
        });
      }
    }

    if (method === 'resources/list') {
      return jsonRpcSuccess(id, { resources: MCP_RESOURCES });
    }

    if (method === 'resources/templates/list') {
      return jsonRpcSuccess(id, { resourceTemplates: MCP_RESOURCE_TEMPLATES });
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      const data = await readMcpResource(uri, context);
      return jsonRpcSuccess(id, {
        contents: [{
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(data, null, 2)
        }]
      });
    }

    if (method === 'prompts/list') {
      return jsonRpcSuccess(id, { prompts: MCP_PROMPTS });
    }

    if (method === 'prompts/get') {
      const promptResult = buildMcpPrompt(String(params?.name || ''), params?.arguments || {});
      return jsonRpcSuccess(id, promptResult);
    }

    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  } catch (e) {
    if (e instanceof ServiceError) {
      return jsonRpcError(id, -32602, e.message, { code: e.code, status: e.status });
    }
    console.error('[MCP RPC Error]:', e);
    return jsonRpcError(id, -32603, e?.message || 'Internal MCP error');
  }
}

export async function handleMcpRequest(request, env, sys = null, ctx = null) {
  const method = request.method.toUpperCase();

  // Stateless Streamable HTTP spec:
  // - If an unauthenticated SSE client probes GET /mcp with Accept: text/event-stream,
  //   return 401 with RFC 9728 WWW-Authenticate so OAuth clients can discover authorization metadata.
  // - Otherwise return 405 Method Not Allowed indicating no standalone SSE stream.
  if (method === 'GET') {
    const accept = String(request.headers.get('Accept') || '').toLowerCase();
    if (accept.includes('text/event-stream')) {
      const principal = await authenticateHarnessRequest(request, env, sys, ctx);
      if (!principal.authenticated) {
        const hasToken = Boolean(request.headers.get('Authorization') || request.headers.get('X-API-Key'));
        return new Response(JSON.stringify(jsonRpcError(null, -32001, principal.message || 'Unauthorized')), {
          status: 401,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'WWW-Authenticate': buildMcpWwwAuthenticateHeader(
              request,
              hasToken ? 'invalid_token' : '',
              hasToken ? (principal.message || 'Invalid token') : ''
            )
          }
        });
      }
    }
    return new Response(JSON.stringify(jsonRpcError(null, -32000, 'Stateless MCP endpoint: use POST for JSON-RPC messages')), {
      status: 405,
      headers: {
        'Allow': 'POST, DELETE, OPTIONS',
        'Content-Type': 'application/json; charset=utf-8'
      }
    });
  }

  if (method === 'DELETE') {
    return new Response(null, { status: 204 });
  }

  if (method !== 'POST') {
    return new Response(JSON.stringify(jsonRpcError(null, -32000, `HTTP ${method} not supported`)), {
      status: 405,
      headers: {
        'Allow': 'POST, DELETE, OPTIONS',
        'Content-Type': 'application/json; charset=utf-8'
      }
    });
  }

  const principal = await authenticateHarnessRequest(request, env, sys, ctx);
  if (!principal.authenticated) {
    const hasToken = Boolean(request.headers.get('Authorization') || request.headers.get('X-API-Key'));
    return new Response(JSON.stringify(jsonRpcError(null, -32001, principal.message || 'Unauthorized')), {
      status: 401,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'WWW-Authenticate': buildMcpWwwAuthenticateHeader(
          request,
          hasToken ? 'invalid_token' : '',
          hasToken ? (principal.message || 'Invalid token') : ''
        )
      }
    });
  }

  const rawText = await request.text();
  if (!rawText || rawText.length > MAX_MCP_BODY_BYTES) {
    return new Response(JSON.stringify(jsonRpcError(null, -32700, rawText ? 'Payload too large' : 'Empty JSON-RPC body')), {
      status: rawText ? 413 : 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (_) {
    return new Response(JSON.stringify(jsonRpcError(null, -32700, 'Parse error')), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const rpcContext = { env, ctx, principal, request };

  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return new Response(JSON.stringify(jsonRpcError(null, -32600, 'Empty batch')), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
    const responses = (await Promise.all(payload.map(item => handleSingleRpcMessage(item, rpcContext))))
      .filter(Boolean);
    if (responses.length === 0) {
      return new Response(null, { status: 202 });
    }
    return new Response(JSON.stringify(responses), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const responseObj = await handleSingleRpcMessage(payload, rpcContext);
  if (responseObj === null) {
    return new Response(null, { status: 202 });
  }

  return new Response(JSON.stringify(responseObj), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}
