import { CURRENT_VERSION } from '../utils/config.js';

export function buildOpenApiSpec(origin = 'https://localhost:8787') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'CF-Server-Monitor Harness Asset Management API',
      version: CURRENT_VERSION,
      description: 'RESTful API v1 for AI Agent Harnesses and automation scripts to manage server assets, private CMDB metadata, probe deployment commands, alerts, settings, and backups.'
    },
    servers: [{ url: origin }],
    security: [{ BearerAuth: [] }, { ApiKeyAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'API Token (cfsm_...) or MCP_API_KEY'
        },
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'API Token (cfsm_...) or MCP_API_KEY'
        }
      },
      schemas: {
        AssetMeta: {
          type: 'object',
          properties: {
            provider: { type: 'string', description: 'Cloud/VPS provider name' },
            instance_id: { type: 'string', description: 'Provider instance ID' },
            ssh_alias: { type: 'string', description: 'SSH config Host alias' },
            ssh_host: { type: 'string', description: 'Override SSH host/IP' },
            ssh_port: { type: 'integer', minimum: 1, maximum: 65535, default: 22 },
            ssh_user: { type: 'string', description: 'SSH username (e.g. root)' },
            panel_url: { type: 'string', description: 'Management panel URL (http/https)' },
            renewal_url: { type: 'string', description: 'Billing renewal URL (http/https)' },
            purpose: { type: 'string', description: 'Workload role or purpose' },
            extra: { type: 'object', additionalProperties: true, description: 'Custom key-value JSON metadata' },
            replace_extra: { type: 'boolean', description: 'When true on PATCH, replaces extra instead of merging keys' }
          }
        },
        ServerMutation: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 100 },
            server_group: { type: 'string', maxLength: 64 },
            region: { type: 'string', maxLength: 16, description: 'ISO country/region code (e.g. US, HK, JP)' },
            tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
            add_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
            remove_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
            note: { type: 'string', maxLength: 500 },
            price: { type: 'string' },
            currency: { type: 'string' },
            billing_cycle: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'two_years', 'three_years', 'four_years', 'five_years'] },
            auto_renewal: { type: 'boolean' },
            expire_date: { type: 'string', description: 'YYYY-MM-DD' },
            traffic_limit: { type: 'string', description: 'Monthly quota in GB' },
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
            offline_notify_disabled: { type: 'boolean' },
            is_hidden: { type: 'boolean' },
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
            asset_meta: { $ref: '#/components/schemas/AssetMeta' }
          }
        }
      }
    },
    paths: {
      '/api/v1/overview': {
        get: {
          operationId: 'getOverview',
          summary: 'Get fleet status, active alerts, expiring servers, and normalized billing run-rate',
          parameters: [
            { name: 'expiring_within_days', in: 'query', schema: { type: 'integer', default: 30 } },
            { name: 'include_do_health', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: { '200': { description: 'Fleet overview' } }
        }
      },
      '/api/v1/servers': {
        get: {
          operationId: 'listServers',
          summary: 'List and filter servers with live metrics, real IPs, and private CMDB asset_meta',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['all', 'online', 'offline'] } },
            { name: 'group', in: 'query', schema: { type: 'string' } },
            { name: 'region', in: 'query', schema: { type: 'string' } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'provider', in: 'query', schema: { type: 'string' } },
            { name: 'purpose', in: 'query', schema: { type: 'string' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'expiring_within_days', in: 'query', schema: { type: 'integer' } },
            { name: 'compact', in: 'query', schema: { type: 'boolean', default: false } },
            { name: 'refresh', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: { '200': { description: 'Server list' } }
        },
        post: {
          operationId: 'createServer',
          summary: 'Create a server with full configuration, CMDB asset_meta, and optional probe install command',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  allOf: [
                    { $ref: '#/components/schemas/ServerMutation' },
                    {
                      type: 'object',
                      properties: {
                        include_install_command: { type: 'boolean', default: false },
                        install_options: { type: 'object' }
                      }
                    }
                  ]
                }
              }
            }
          },
          responses: { '201': { description: 'Created server' } }
        }
      },
      '/api/v1/servers/batch-patch': {
        post: {
          operationId: 'batchPatchServers',
          summary: 'Apply partial field or CMDB updates across multiple servers in one D1 batch',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids'],
                  properties: {
                    ids: { type: 'array', items: { type: 'string' } },
                    patch: { $ref: '#/components/schemas/ServerMutation' },
                    add_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
                    remove_tags: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
                    asset_meta: { $ref: '#/components/schemas/AssetMeta' }
                  }
                }
              }
            }
          },
          responses: { '200': { description: 'Batch update result' } }
        }
      },
      '/api/v1/servers/batch-delete': {
        post: {
          operationId: 'batchDeleteServers',
          summary: 'Batch delete servers and their metrics/CMDB metadata (requires confirm=true)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids', 'confirm'],
                  properties: {
                    ids: { type: 'array', items: { type: 'string' } },
                    confirm: { type: 'boolean' }
                  }
                }
              }
            }
          },
          responses: { '200': { description: 'Batch delete result' } }
        }
      },
      '/api/v1/servers/order': {
        put: {
          operationId: 'reorderServers',
          summary: 'Update server display sort order',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids'],
                  properties: { ids: { type: 'array', items: { type: 'string' } } }
                }
              }
            }
          },
          responses: { '200': { description: 'Updated order' } }
        }
      },
      '/api/v1/servers/{id}': {
        get: {
          operationId: 'getServer',
          summary: 'Get single server configuration, live metrics, real IPs, and asset_meta',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Server detail' } }
        },
        patch: {
          operationId: 'patchServer',
          summary: 'Partially update server configuration and/or private CMDB asset_meta',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ServerMutation' } } }
          },
          responses: { '200': { description: 'Updated server' } }
        },
        delete: {
          operationId: 'deleteServer',
          summary: 'Delete a server, its history metrics, and CMDB metadata (requires confirm=true)',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'confirm', in: 'query', schema: { type: 'boolean' } }
          ],
          responses: { '200': { description: 'Deleted server' } }
        }
      },
      '/api/v1/servers/{id}/history': {
        get: {
          operationId: 'getServerHistory',
          summary: 'Query server time-series metrics history',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'hours', in: 'query', schema: { type: 'number', default: 24 } },
            { name: 'metrics', in: 'query', schema: { type: 'string', default: 'all' }, description: 'all, cpu, ram, disk, net, ping, loss, connections, or comma-separated columns' }
          ],
          responses: { '200': { description: 'Metrics history series' } }
        }
      },
      '/api/v1/servers/{id}/agent-command': {
        post: {
          operationId: 'generateServerAgentCommand',
          summary: 'Generate one-liner probe install or uninstall command for a server',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    mode: { type: 'string', enum: ['install', 'uninstall'], default: 'install' },
                    target_os: { type: 'string', enum: ['linux', 'docker', 'windows', 'mac'], default: 'linux' },
                    install_mode: { type: 'string', enum: ['current-user', 'cfsm-user'], default: 'current-user' },
                    gh_proxy: { type: 'string' },
                    version: { type: 'string' },
                    instance: { type: 'string' },
                    auto_update: { type: 'boolean' },
                    host: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: { '200': { description: 'Generated probe command' } }
        }
      },
      '/api/v1/agent-command/auto-discovery': {
        post: {
          operationId: 'generateAutoDiscoveryCommand',
          summary: 'Generate auto-discovery probe installation command',
          requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Generated auto-discovery command' } }
        }
      },
      '/api/v1/settings': {
        get: {
          operationId: 'getSettings',
          summary: 'Read site, appearance, theme, and alert settings (secrets masked unless include_secrets=true)',
          parameters: [{ name: 'include_secrets', in: 'query', schema: { type: 'boolean', default: false } }],
          responses: { '200': { description: 'Site and appearance settings' } }
        },
        patch: {
          operationId: 'patchSettings',
          summary: 'Partially update site, appearance, theme, ping nodes, and alert rules',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Updated settings' } }
        }
      },
      '/api/v1/notifications/test': {
        post: {
          operationId: 'sendTestNotification',
          summary: 'Send a test notification using saved or overridden channel settings',
          requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Notification sent' } }
        }
      },
      '/api/v1/usage': {
        get: {
          operationId: 'getCloudflareUsage',
          summary: 'Query Cloudflare D1, Workers, and Durable Objects usage for today and yesterday',
          responses: { '200': { description: 'Usage breakdown' } }
        }
      },
      '/api/v1/themes': {
        get: {
          operationId: 'listThemes',
          summary: 'Fetch official CFSM Theme Store catalog',
          responses: { '200': { description: 'Theme Store catalog' } }
        }
      },
      '/api/v1/backup/export': {
        get: {
          operationId: 'exportBackup',
          summary: 'Export servers, portable settings, and private CMDB asset_meta',
          responses: { '200': { description: 'Backup JSON bundle' } }
        }
      },
      '/api/v1/backup/import': {
        post: {
          operationId: 'importBackup',
          summary: 'Import servers, settings, and private CMDB asset_meta (supports upsert=true)',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Import summary' } }
        }
      },
      '/api/v1/maintenance/upgrade-db': {
        post: {
          operationId: 'upgradeDatabase',
          summary: 'Run D1 database schema upgrade and ensure sidecar tables',
          responses: { '200': { description: 'Upgrade result' } }
        }
      },
      '/api/v1/maintenance/clear-history': {
        post: {
          operationId: 'clearHistory',
          summary: 'Drop and recreate metrics_history tables (requires confirm=true)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object', required: ['confirm'], properties: { confirm: { type: 'boolean' } } } } }
          },
          responses: { '200': { description: 'Clear history result' } }
        }
      },
      '/api/v1/audit-logs': {
        get: {
          operationId: 'listAuditLogs',
          summary: 'List recent API/MCP mutation audit logs',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'action', in: 'query', schema: { type: 'string' } },
            { name: 'target_type', in: 'query', schema: { type: 'string' } }
          ],
          responses: { '200': { description: 'Audit logs' } }
        }
      },
      '/api/v1/ddns': {
        get: {
          operationId: 'listDdns',
          summary: 'List Cloudflare DDNS global status and per-server DNS rules/drift',
          responses: { '200': { description: 'DDNS overview' } }
        }
      },
      '/api/v1/servers/{id}/ddns': {
        put: {
          operationId: 'configureServerDdns',
          summary: 'Create or update per-server Cloudflare DDNS rule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Updated DDNS rule' } }
        }
      },
      '/api/v1/ddns/sync': {
        post: {
          operationId: 'syncDdns',
          summary: 'Manually trigger Cloudflare DDNS sync for one or all enabled servers',
          requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'DDNS sync results' } }
        }
      },
      '/api/v1/ddns/test': {
        post: {
          operationId: 'testDdnsConnection',
          summary: 'Verify Cloudflare DNS API Token permissions and accessible zones',
          requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Accessible Cloudflare zones' } }
        }
      }
    }
  };
}
