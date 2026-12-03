// Unified Authentication & Permission Guard for /api/v1/* and /mcp
//
// Supports:
//   1. Multi-API Tokens (cfsm_<random>, stored as SHA-256 hash in D1, scope: 'full' | 'read')
//   2. Environment Static Key fallback (env.MCP_API_KEY, >= 16 chars, scope: 'full')
//   3. Web Admin Session JWT / Cookie fallback (for same-origin browser/dev usage)
//
// Security invariant:
//   - Only 'admin_session' has canManageCredentials = true.
//   - API tokens ('api_token' and 'env_key') NEVER have canManageCredentials = true
//     and CANNOT access /admin/api credential/token/passkey actions.

import { getAuthenticatedToken } from './auth.js';
import { loadSiteSettings } from '../utils/settings.js';
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
  verifyOAuthAccessToken
} from '../handlers/oauth.js';
import {
  API_TOKEN_PREFIX,
  constantTimeSecretMatch,
  findValidApiTokenById,
  findValidApiTokenByRaw,
  touchApiTokenUsage
} from '../services/harnessStorage.js';

export const API_KEY_HEADER = 'X-API-Key';

export function extractClientIp(request) {
  const cfIp = String(request?.headers?.get('CF-Connecting-IP') ?? '').trim();
  if (cfIp && cfIp.length <= 64) return cfIp;
  const xff = String(request?.headers?.get('X-Forwarded-For') ?? '').split(',')[0].trim();
  return xff.slice(0, 64);
}

export function extractApiCredential(request) {
  const apiKeyHeader = String(request?.headers?.get(API_KEY_HEADER) ?? '').trim();
  if (apiKeyHeader) {
    return { token: apiKeyHeader, source: 'x-api-key' };
  }

  const authHeader = String(request?.headers?.get('Authorization') ?? '').trim();
  if (authHeader) {
    const parts = authHeader.split(/\s+/);
    if (parts[0]?.toLowerCase() === 'bearer' && parts[1]) {
      return { token: parts[1].trim(), source: 'bearer' };
    }
  }

  return { token: '', source: 'none' };
}

export async function authenticateHarnessRequest(request, env, sys = null, ctx = null) {
  const { token, source } = extractApiCredential(request);
  const ip = extractClientIp(request);

  // 0. OAuth 2.1 Access Token (cfsm_oat.<payload>.<sig>, backed by revocable api_tokens row)
  if (token.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)) {
    return {
      authenticated: false,
      code: 'invalid_oauth_token',
      message: 'Refresh tokens cannot be used as bearer access tokens'
    };
  }
  if (token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    const resolvedSys = sys || await loadSiteSettings(env.DB);
    const claims = await verifyOAuthAccessToken(token, request, env, resolvedSys);
    if (!claims) {
      return {
        authenticated: false,
        code: 'invalid_oauth_token',
        message: 'Invalid or expired OAuth access token'
      };
    }
    const matched = await findValidApiTokenById(env.DB, claims.tokenId);
    if (!matched) {
      return {
        authenticated: false,
        code: 'invalid_oauth_token',
        message: 'OAuth authorization has been revoked or expired'
      };
    }
    touchApiTokenUsage(env.DB, ctx, matched, ip);
    return {
      authenticated: true,
      kind: 'oauth_token',
      id: matched.id,
      name: matched.name,
      tokenPrefix: matched.token_prefix,
      scope: matched.scope,
      canRead: true,
      canMutate: matched.scope === 'full',
      canManageCredentials: false,
      ip
    };
  }

  // 1. Database-backed cfsm_* API Token
  if (token.startsWith(API_TOKEN_PREFIX)) {
    const matched = await findValidApiTokenByRaw(env.DB, token);
    if (!matched) {
      return {
        authenticated: false,
        code: 'invalid_api_token',
        message: 'Invalid or expired API token'
      };
    }
    touchApiTokenUsage(env.DB, ctx, matched, ip);
    return {
      authenticated: true,
      kind: 'api_token',
      id: matched.id,
      name: matched.name,
      tokenPrefix: matched.token_prefix,
      scope: matched.scope,
      canRead: true,
      canMutate: matched.scope === 'full',
      canManageCredentials: false,
      ip
    };
  }

  // 2. Environment fallback MCP_API_KEY (>= 16 chars required to prevent weak accidental keys)
  const configuredEnvKey = typeof env?.MCP_API_KEY === 'string' ? env.MCP_API_KEY.trim() : '';
  if (token && configuredEnvKey.length >= 16) {
    if (await constantTimeSecretMatch(token, configuredEnvKey)) {
      return {
        authenticated: true,
        kind: 'env_key',
        id: 'env:MCP_API_KEY',
        name: 'env:MCP_API_KEY',
        tokenPrefix: 'env:MCP_API_KEY',
        scope: 'full',
        canRead: true,
        canMutate: true,
        canManageCredentials: false,
        ip
      };
    }
  }

  // If caller explicitly passed X-API-Key and neither cfsm_* nor MCP_API_KEY matched, fail fast
  if (source === 'x-api-key') {
    return {
      authenticated: false,
      code: 'invalid_api_key',
      message: 'Invalid API key'
    };
  }

  // 3. Fallback to human Admin Session JWT / Cookie (lazily load settings only if JWT/Cookie is actually present)
  const hasPossibleJwt = Boolean(token) || String(request?.headers?.get('Cookie') || '').includes('cfsm_auth=');
  if (hasPossibleJwt) {
    const resolvedSys = sys || await loadSiteSettings(env.DB);
    const jwt = await getAuthenticatedToken(request, env, resolvedSys);
    if (jwt) {
      const adminName = (resolvedSys?.username && String(resolvedSys.username).trim()) || env?.API_USER_NAME || 'admin';
      return {
        authenticated: true,
        kind: 'admin_session',
        id: 'admin',
        name: adminName,
        tokenPrefix: 'jwt',
        scope: 'full',
        canRead: true,
        canMutate: true,
        canManageCredentials: true,
        ip
      };
    }
  }

  return {
    authenticated: false,
    code: token ? 'invalid_credentials' : 'unauthorized',
    message: token ? 'Invalid authentication token' : 'Authentication required (Bearer API token or X-API-Key)'
  };
}
