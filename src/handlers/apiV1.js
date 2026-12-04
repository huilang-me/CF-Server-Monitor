import { authenticateHarnessRequest } from '../middleware/apiToken.js';
import { loadSiteSettings } from '../utils/settings.js';
import { buildOpenApiSpec } from '../services/openapiSpec.js';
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
  syncDdnsForHarness,
  testDdnsForHarness
} from '../services/assetManager.js';

const MAX_API_JSON_BYTES = 2 * 1024 * 1024;

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders
    }
  });
}

function okResponse(data, status = 200, extraHeaders = {}) {
  return jsonResponse({ ok: true, data }, status, extraHeaders);
}

function errResponse(code, message, status = 400, extraHeaders = {}) {
  return jsonResponse({ ok: false, error: { code, message } }, status, extraHeaders);
}

async function readOptionalJsonBody(request, { allowEmpty = false } = {}) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_API_JSON_BYTES) {
    throw new ServiceError('payload_too_large', 'Request body exceeds 2MB limit', 413);
  }
  const raw = await request.text();
  if (!raw || !raw.trim()) {
    if (allowEmpty) return {};
    throw new ServiceError('invalid_json', 'JSON request body is required', 400);
  }
  if (raw.length > MAX_API_JSON_BYTES) {
    throw new ServiceError('payload_too_large', 'Request body exceeds 2MB limit', 413);
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ServiceError('invalid_json', 'Request body must be a JSON object', 400);
    }
    return parsed;
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    throw new ServiceError('invalid_json', 'Malformed JSON body', 400);
  }
}

export async function handleApiV1Request(request, env, sys = null, ctx = null) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const subPath = url.pathname.slice('/api/v1'.length).replace(/\/+$/, '') || '/';

  // Public OpenAPI 3.1 discovery endpoint
  if (method === 'GET' && subPath === '/openapi.json') {
    return jsonResponse(buildOpenApiSpec(url.origin), 200, {
      'Cache-Control': 'public, max-age=300'
    });
  }

  try {
    const principal = await authenticateHarnessRequest(request, env, sys, ctx);
    if (!principal.authenticated) {
      return errResponse(principal.code || 'unauthorized', principal.message || 'Unauthorized', 401, {
        'WWW-Authenticate': 'Bearer realm="CF-Server-Monitor"'
      });
    }

    // GET /api/v1/overview
    if (method === 'GET' && subPath === '/overview') {
      const data = await getFleetOverview(env, principal, {
        expiring_within_days: url.searchParams.get('expiring_within_days') ?? undefined,
        include_do_health: url.searchParams.get('include_do_health') ?? undefined
      });
      return okResponse(data);
    }

    // GET / POST /api/v1/servers
    if (subPath === '/servers') {
      if (method === 'GET') {
        const data = await listServersForHarness(env, principal, {
          status: url.searchParams.get('status') ?? undefined,
          group: url.searchParams.get('group') ?? undefined,
          region: url.searchParams.get('region') ?? undefined,
          tag: url.searchParams.get('tag') ?? undefined,
          provider: url.searchParams.get('provider') ?? undefined,
          purpose: url.searchParams.get('purpose') ?? undefined,
          search: url.searchParams.get('search') ?? undefined,
          expiring_within_days: url.searchParams.get('expiring_within_days') ?? undefined,
          compact: url.searchParams.get('compact') ?? undefined,
          refresh: url.searchParams.get('refresh') ?? undefined
        });
        return okResponse(data);
      }
      if (method === 'POST') {
        const body = await readOptionalJsonBody(request);
        const data = await createServerForHarness(env, ctx, principal, body, request);
        return okResponse(data, 201);
      }
      return errResponse('method_not_allowed', `Method ${method} not allowed on /api/v1/servers`, 405);
    }

    // POST /api/v1/servers/batch-patch
    if (subPath === '/servers/batch-patch') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request);
      const data = await batchPatchServersForHarness(env, ctx, principal, body);
      return okResponse(data);
    }

    // POST /api/v1/servers/batch-delete
    if (subPath === '/servers/batch-delete') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request);
      const data = await batchDeleteServersForHarness(env, principal, body);
      return okResponse(data);
    }

    // PUT / POST /api/v1/servers/order
    if (subPath === '/servers/order') {
      if (method !== 'PUT' && method !== 'POST') return errResponse('method_not_allowed', 'Use PUT or POST', 405);
      const body = await readOptionalJsonBody(request);
      const data = await reorderServersForHarness(env, principal, body);
      return okResponse(data);
    }

    // /api/v1/servers/:id/history
    const historyMatch = subPath.match(/^\/servers\/([^/]+)\/history$/);
    if (historyMatch) {
      if (method !== 'GET') return errResponse('method_not_allowed', 'Use GET', 405);
      const id = decodeURIComponent(historyMatch[1]);
      const data = await queryServerHistoryForHarness(env, principal, id, {
        hours: url.searchParams.get('hours') ?? 24,
        metrics: url.searchParams.get('metrics') ?? 'all'
      });
      return okResponse(data);
    }

    // /api/v1/servers/:id/ddns
    const serverDdnsMatch = subPath.match(/^\/servers\/([^/]+)\/ddns$/);
    if (serverDdnsMatch) {
      if (method !== 'PUT' && method !== 'PATCH') return errResponse('method_not_allowed', 'Use PUT or PATCH', 405);
      const id = decodeURIComponent(serverDdnsMatch[1]);
      const body = await readOptionalJsonBody(request);
      const data = await configureDdnsForHarness(env, principal, id, body);
      return okResponse(data);
    }

    // /api/v1/servers/:id/agent-command
    const agentCmdMatch = subPath.match(/^\/servers\/([^/]+)\/agent-command$/);
    if (agentCmdMatch) {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const id = decodeURIComponent(agentCmdMatch[1]);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const data = await generateProbeCommandForHarness(env, principal, {
        ...body,
        mode: body.mode || 'install',
        server_id: id
      }, request);
      return okResponse(data);
    }

    // /api/v1/servers/:id
    const serverItemMatch = subPath.match(/^\/servers\/([^/]+)$/);
    if (serverItemMatch) {
      const id = decodeURIComponent(serverItemMatch[1]);
      if (method === 'GET') {
        const data = await getServerForHarness(env, principal, id);
        return okResponse(data);
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readOptionalJsonBody(request);
        const data = await patchServerForHarness(env, ctx, principal, id, body);
        return okResponse(data);
      }
      if (method === 'DELETE') {
        const body = await readOptionalJsonBody(request, { allowEmpty: true });
        const confirm = body.confirm !== undefined ? body.confirm : url.searchParams.get('confirm');
        const data = await deleteServerForHarness(env, principal, id, { confirm });
        return okResponse(data);
      }
      return errResponse('method_not_allowed', `Method ${method} not allowed`, 405);
    }

    // POST /api/v1/agent-command/auto-discovery
    if (subPath === '/agent-command/auto-discovery') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const data = await generateProbeCommandForHarness(env, principal, {
        ...body,
        mode: 'auto_discovery'
      }, request);
      return okResponse(data);
    }

    // GET / PATCH /api/v1/settings
    if (subPath === '/settings') {
      if (method === 'GET') {
        const data = await getSettingsForHarness(env, principal, {
          includeSecrets: url.searchParams.get('include_secrets')
        });
        return okResponse(data);
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readOptionalJsonBody(request);
        const data = await patchSettingsForHarness(env, ctx, principal, body);
        return okResponse(data);
      }
      return errResponse('method_not_allowed', 'Use GET or PATCH', 405);
    }

    // POST /api/v1/notifications/test
    if (subPath === '/notifications/test') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const data = await sendTestNotificationForHarness(env, principal, body);
      return okResponse(data);
    }

    // GET / POST /api/v1/usage
    if (subPath === '/usage') {
      if (method === 'GET') {
        const data = await getCloudflareUsageForHarness(env, principal);
        return okResponse(data);
      }
      if (method === 'POST') {
        const body = await readOptionalJsonBody(request, { allowEmpty: true });
        const data = await getCloudflareUsageForHarness(env, principal, body);
        return okResponse(data);
      }
      return errResponse('method_not_allowed', 'Use GET or POST', 405);
    }

    // GET /api/v1/themes
    if (subPath === '/themes') {
      if (method !== 'GET') return errResponse('method_not_allowed', 'Use GET', 405);
      const data = await listThemesForHarness(principal);
      return okResponse(data);
    }

    // GET /api/v1/backup/export
    if (subPath === '/backup/export') {
      if (method !== 'GET') return errResponse('method_not_allowed', 'Use GET', 405);
      const data = await exportBackupForHarness(env, principal);
      return okResponse(data);
    }

    // POST /api/v1/backup/import
    if (subPath === '/backup/import') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request);
      const data = await importBackupForHarness(env, ctx, principal, body);
      return okResponse(data);
    }

    // POST /api/v1/maintenance/upgrade-db
    if (subPath === '/maintenance/upgrade-db') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const data = await runDatabaseUpgradeForHarness(env, principal);
      return okResponse(data);
    }

    // POST /api/v1/maintenance/clear-history
    if (subPath === '/maintenance/clear-history') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const confirm = body.confirm !== undefined ? body.confirm : url.searchParams.get('confirm');
      const data = await runClearHistoryForHarness(env, principal, { confirm });
      return okResponse(data);
    }

    // GET /api/v1/ddns
    if (subPath === '/ddns') {
      if (method !== 'GET') return errResponse('method_not_allowed', 'Use GET', 405);
      const data = await listDdnsForHarness(env, principal);
      return okResponse(data);
    }

    // POST /api/v1/ddns/sync
    if (subPath === '/ddns/sync') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const data = await syncDdnsForHarness(env, principal, body);
      return okResponse(data);
    }

    // POST /api/v1/ddns/test
    if (subPath === '/ddns/test') {
      if (method !== 'POST') return errResponse('method_not_allowed', 'Use POST', 405);
      const body = await readOptionalJsonBody(request, { allowEmpty: true });
      const data = await testDdnsForHarness(env, principal, body);
      return okResponse(data);
    }

    // GET /api/v1/audit-logs
    if (subPath === '/audit-logs') {
      if (method !== 'GET') return errResponse('method_not_allowed', 'Use GET', 405);
      const data = await queryAuditLogsForHarness(env, principal, {
        limit: url.searchParams.get('limit') ?? 50,
        action: url.searchParams.get('action') ?? '',
        target_type: url.searchParams.get('target_type') ?? ''
      });
      return okResponse(data);
    }

    return errResponse('not_found', `Unknown API v1 endpoint: ${method} /api/v1${subPath}`, 404);
  } catch (e) {
    if (e instanceof ServiceError) {
      return errResponse(e.code, e.message, e.status);
    }
    console.error('[API v1 Error]:', e);
    return errResponse('internal_error', e?.message || 'Internal server error', 500);
  }
}
