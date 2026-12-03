import { validateCredentials } from '../middleware/auth.js';
import { extractClientIp } from '../middleware/apiToken.js';
import { createSuccessResponse, createBadRequestResponse, createUnauthorizedResponse } from '../utils/errors.js';
import {
  createApiToken,
  deleteApiToken,
  listApiTokens,
  listAuditLogs,
  recordAuditLog
} from '../services/harnessStorage.js';

function resolveAdminUsername(env, sys) {
  return (sys && sys.username && sys.username.length > 0)
    ? sys.username
    : (typeof env.API_USER_NAME === 'string' && env.API_USER_NAME.length > 0)
      ? env.API_USER_NAME
      : 'admin';
}

async function verifyAdminPassword(password, env, sys) {
  const pwd = String(password ?? '');
  if (!pwd) return false;
  const username = resolveAdminUsername(env, sys);
  const res = await validateCredentials(username, pwd, env, sys);
  return Boolean(res?.valid);
}

export async function handleApiTokenAdminAction({ request, env, sys, data }) {
  const action = String(data?.action || '');

  if (action === 'api_token_list') {
    const tokens = await listApiTokens(env.DB);
    const envKeyConfigured = Boolean(
      typeof env?.MCP_API_KEY === 'string' && env.MCP_API_KEY.trim().length >= 16
    );
    return createSuccessResponse({
      success: true,
      tokens,
      env_key_configured: envKeyConfigured
    });
  }

  if (action === 'audit_log_list') {
    const logs = await listAuditLogs(env.DB, {
      limit: data?.limit ?? 50,
      action: data?.filter_action ?? '',
      targetType: data?.target_type ?? ''
    });
    return createSuccessResponse({
      success: true,
      logs
    });
  }

  if (action === 'api_token_create') {
    if (!await verifyAdminPassword(data?.password, env, sys)) {
      return createUnauthorizedResponse('invalidCredentials');
    }

    const result = await createApiToken(env.DB, {
      name: data?.name,
      scope: data?.scope || 'full',
      expiresInDays: data?.expires_in_days ?? null
    });
    if (!result.ok) {
      return createBadRequestResponse(result.error);
    }

    await recordAuditLog(env.DB, {
      actorType: 'admin_session',
      actorId: 'admin',
      actorName: resolveAdminUsername(env, sys),
      action: 'api_token.create',
      targetType: 'api_token',
      targetId: result.record.id,
      summary: `Created API token "${result.record.name}" (scope: ${result.record.scope})`,
      ip: extractClientIp(request)
    });

    return createSuccessResponse({
      success: true,
      token: result.token,
      record: result.record,
      message: 'apiTokenCreated'
    });
  }

  if (action === 'api_token_delete') {
    if (!await verifyAdminPassword(data?.password, env, sys)) {
      return createUnauthorizedResponse('invalidCredentials');
    }

    const result = await deleteApiToken(env.DB, data?.id);
    if (!result.ok) {
      return createBadRequestResponse(result.error);
    }

    await recordAuditLog(env.DB, {
      actorType: 'admin_session',
      actorId: 'admin',
      actorName: resolveAdminUsername(env, sys),
      action: 'api_token.delete',
      targetType: 'api_token',
      targetId: String(data?.id || ''),
      summary: `Revoked API token ${String(data?.id || '')}`,
      ip: extractClientIp(request)
    });

    return createSuccessResponse({
      success: true,
      message: 'apiTokenDeleted'
    });
  }

  return createBadRequestResponse('unknownAction');
}
