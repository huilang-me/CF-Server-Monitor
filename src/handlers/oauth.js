// Native OAuth 2.1 Authorization Server & Protected Resource Metadata for MCP
//
// Spec coverage:
//   - MCP Authorization Specification (2025-03-26 & 2025-06-18)
//   - RFC 9728: OAuth 2.0 Protected Resource Metadata (/.well-known/oauth-protected-resource[/mcp])
//   - RFC 8414: OAuth 2.0 Authorization Server Metadata (/.well-known/oauth-authorization-server)
//   - RFC 7591: Dynamic Client Registration (/oauth/register) — stateless signed client_id (0 D1 writes)
//   - RFC 7636: PKCE (S256 mandatory)
//   - RFC 8707: Resource Indicators (audience binding)
//   - RFC 7009: Token Revocation (/oauth/revoke)
//
// Compatibility:
//   - Works natively with Google Gemini, Claude.ai, ChatGPT, and MCP Inspector remote OAuth connectors.
//   - Reuses existing admin credentials & revocable api_tokens table (visible & revocable in /admin).
//   - Preserves Cloudflare Free Plan efficiency (0 D1 writes on discovery/DCR/refresh, 120s cache on MCP auth).

import { validateCredentials } from '../middleware/auth.js';
import { isValidJwtSecret, loadSiteSettings } from '../utils/settings.js';
import {
  constantTimeSecretMatch,
  consumeOAuthAuthorizationCode,
  createApiToken,
  deleteApiToken,
  findValidApiTokenByRaw,
  recordAuditLog,
  sha256Hex,
  storeOAuthAuthorizationCode
} from '../services/harnessStorage.js';

export const OAUTH_ACCESS_TOKEN_PREFIX = 'cfsm_oat.';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'cfsm_ort.';
const OAUTH_CLIENT_ID_PREFIX = 'cfsm_cid.';
const OAUTH_CODE_PREFIX = 'cfsm_code.';
const OAUTH_CSRF_PREFIX = 'cfsm_ocsrf.';
const OAUTH_CSRF_COOKIE = 'cfsm_oauth_csrf';

const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
const REFRESH_TOKEN_TTL_DAYS = 90;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const CSRF_TTL_MS = 15 * 60 * 1000; // 15 minutes

const OAUTH_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const OAUTH_LOGIN_MAX_FAILURES = 10;
const oauthLoginFailures = new Map();

const ALLOWED_AUTH_METHODS = new Set(['none', 'client_secret_post', 'client_secret_basic']);
const OAUTH_EXACT_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource/api/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp',
  '/.well-known/openid-configuration',
  '/.well-known/openid-configuration/mcp',
  '/oauth/register',
  '/oauth/authorize',
  '/oauth/token',
  '/oauth/revoke'
]);

const HMAC_ALGO = { name: 'HMAC', hash: 'SHA-256' };

function extractClientIp(request) {
  const cfIp = String(request?.headers?.get('CF-Connecting-IP') ?? '').trim();
  if (cfIp && cfIp.length <= 64) return cfIp;
  const xff = String(request?.headers?.get('X-Forwarded-For') ?? '').split(',')[0].trim();
  return xff.slice(0, 64);
}

export function isOAuthRoute(path) {
  return OAUTH_EXACT_PATHS.has(String(path || ''));
}

export function getCanonicalOrigin(request) {
  return new URL(request.url).origin;
}

export function buildMcpWwwAuthenticateHeader(request, errorCode = '', errorDescription = '') {
  const url = new URL(request.url);
  const resourcePath = url.pathname === '/api/mcp' ? '/api/mcp' : '/mcp';
  const metadataUrl = `${url.origin}/.well-known/oauth-protected-resource${resourcePath}`;
  const parts = [
    'realm="CF-Server-Monitor MCP"',
    `resource_metadata="${metadataUrl}"`,
    'scope="mcp:read mcp:full"'
  ];
  if (errorCode) {
    parts.push(`error="${String(errorCode).replace(/"/g, '')}"`);
  }
  if (errorDescription) {
    parts.push(`error_description="${String(errorDescription).replace(/"/g, '')}"`);
  }
  return `Bearer ${parts.join(', ')}`;
}

export function createMcpOAuthOptionsResponse(request) {
  const reqHeaders = request.headers.get('Access-Control-Request-Headers');
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': reqHeaders || 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, X-API-Key',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
    'Access-Control-Max-Age': '86400',
    'Content-Length': '0'
  });
  return new Response(null, { status: 204, headers });
}

export function applyMcpOAuthCors(response) {
  const headers = new Headers(response.headers);
  if (!headers.has('Access-Control-Allow-Origin')) {
    headers.set('Access-Control-Allow-Origin', '*');
  }
  const existingExpose = headers.get('Access-Control-Expose-Headers') || '';
  const neededExpose = ['WWW-Authenticate', 'Mcp-Session-Id'];
  const mergedExpose = [
    ...existingExpose.split(',').map(s => s.trim()).filter(Boolean),
    ...neededExpose
  ];
  headers.set('Access-Control-Expose-Headers', [...new Set(mergedExpose)].join(', '));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function getOAuthSigningSecret(env, sys) {
  if (isValidJwtSecret(sys?.jwt_secret)) {
    return `${sys.jwt_secret}:cfsm_oauth_v1`;
  }
  const fallback = env?.API_SECRET || 'default_jwt_secret_for_server_monitor';
  return `${fallback.padEnd(32, 'x').substring(0, 64)}:cfsm_oauth_v1`;
}

function encodeBase64UrlBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlBytes(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64UrlJson(obj) {
  return encodeBase64UrlBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function decodeBase64UrlJson(str) {
  const bytes = decodeBase64UrlBytes(str);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function importHmacKey(secret, usages) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    HMAC_ALGO,
    false,
    usages
  );
}

async function signTaggedToken(prefix, payload, secret) {
  const encodedPayload = encodeBase64UrlJson(payload);
  const signingInput = `${prefix}${encodedPayload}`;
  const key = await importHmacKey(secret, ['sign']);
  const sigBuf = await crypto.subtle.sign(HMAC_ALGO, key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${encodeBase64UrlBytes(new Uint8Array(sigBuf))}`;
}

async function verifyTaggedToken(prefix, token, secret) {
  const raw = String(token || '').trim();
  if (!raw.startsWith(prefix)) return null;
  const rest = raw.slice(prefix.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rest.length - 1) return null;

  const encodedPayload = rest.slice(0, dotIdx);
  const encodedSig = rest.slice(dotIdx + 1);
  if (encodedSig.includes('.')) return null;

  try {
    const sigBytes = decodeBase64UrlBytes(encodedSig);
    const key = await importHmacKey(secret, ['verify']);
    const valid = await crypto.subtle.verify(
      HMAC_ALGO,
      key,
      sigBytes,
      new TextEncoder().encode(`${prefix}${encodedPayload}`)
    );
    if (!valid) return null;
    return decodeBase64UrlJson(encodedPayload);
  } catch (_) {
    return null;
  }
}

async function deriveDeterministicClientSecret(clientId, secret) {
  const key = await importHmacKey(secret, ['sign']);
  const sigBuf = await crypto.subtle.sign(
    HMAC_ALGO,
    key,
    new TextEncoder().encode(`client_secret:${clientId}`)
  );
  return `cfsm_cs_${encodeBase64UrlBytes(new Uint8Array(sigBuf))}`;
}

async function computePkceS256(codeVerifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  return encodeBase64UrlBytes(new Uint8Array(digest));
}

function normalizeMcpResource(rawResource, origin) {
  const trimmed = String(rawResource || '').trim();
  if (!trimmed) return `${origin}/mcp`;
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== origin) return null;
    if (parsed.hash) return null;
    const p = parsed.pathname.replace(/\/+$/, '') || '/';
    if (p === '/api/mcp') return `${origin}/api/mcp`;
    if (p === '/mcp' || p === '/') return `${origin}/mcp`;
    return null;
  } catch (_) {
    return null;
  }
}

function isSafeRedirectUri(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 512) return false;
  try {
    const parsed = new URL(value);
    if (parsed.hash) return false;
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    }
    return false;
  } catch (_) {
    return false;
  }
}

function sanitizeClientName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 64) || 'MCP Client';
}

function formatOAuthTokenName(clientName, redirectUri) {
  let host = '';
  try {
    host = new URL(redirectUri).hostname;
  } catch (_) {
    host = '';
  }
  const base = sanitizeClientName(clientName);
  const label = host && !base.toLowerCase().includes(host.toLowerCase())
    ? `OAuth: ${base} (${host})`
    : `OAuth: ${base}`;
  return label.slice(0, 80);
}

function inferDefaultScopeFromRequested(rawScope) {
  const tokens = String(rawScope || '')
    .trim()
    .split(/\s+/)
    .map(s => s.toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return 'full';
  const asksRead = tokens.includes('mcp:read') || tokens.includes('read');
  const asksFull = tokens.includes('mcp:full') || tokens.includes('full') || tokens.includes('write') || tokens.includes('admin');
  if (asksRead && !asksFull) return 'read';
  return 'full';
}

function scopeToOAuthString(scope) {
  return scope === 'full' ? 'mcp:full' : 'mcp:read';
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return applyMcpOAuthCors(new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Pragma': 'no-cache',
      ...extraHeaders
    }
  }));
}

function oauthErrorJson(error, description, status = 400, extraHeaders = {}) {
  return jsonResponse({
    error,
    error_description: description
  }, status, extraHeaders);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCookieValue(request, name) {
  const cookie = request?.headers?.get('Cookie') || '';
  const prefix = `${name}=`;
  for (const part of cookie.split(';')) {
    const item = part.trim();
    if (!item.startsWith(prefix)) continue;
    try {
      return decodeURIComponent(item.slice(prefix.length));
    } catch (_) {
      return item.slice(prefix.length);
    }
  }
  return '';
}

function buildCsrfCookie(request, value, maxAge = 900) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${OAUTH_CSRF_COOKIE}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/oauth; HttpOnly; SameSite=Lax${secure}`;
}

function resolveAdminUsername(env, sys) {
  return (sys && sys.username && sys.username.length > 0)
    ? sys.username
    : (typeof env?.API_USER_NAME === 'string' && env.API_USER_NAME.length > 0)
      ? env.API_USER_NAME
      : 'admin';
}

function checkLoginRateLimit(ip, now = Date.now()) {
  const key = ip || 'unknown';
  const entry = oauthLoginFailures.get(key);
  if (!entry) return true;
  if (now - entry.windowStart > OAUTH_LOGIN_WINDOW_MS) {
    oauthLoginFailures.delete(key);
    return true;
  }
  return entry.count < OAUTH_LOGIN_MAX_FAILURES;
}

function recordLoginFailure(ip, now = Date.now()) {
  const key = ip || 'unknown';
  const entry = oauthLoginFailures.get(key);
  if (!entry || now - entry.windowStart > OAUTH_LOGIN_WINDOW_MS) {
    oauthLoginFailures.set(key, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (oauthLoginFailures.size > 500) {
    for (const [k, v] of oauthLoginFailures.entries()) {
      if (now - v.windowStart > OAUTH_LOGIN_WINDOW_MS) {
        oauthLoginFailures.delete(k);
      }
    }
  }
}

function clearLoginFailures(ip) {
  if (ip) oauthLoginFailures.delete(ip);
}

function redirectWithParams(redirectUri, params) {
  const target = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      target.searchParams.set(k, String(v));
    }
  }
  return new Response(null, {
    status: 302,
    headers: {
      'Location': target.toString(),
      'Cache-Control': 'no-store'
    }
  });
}

function renderHtmlPage(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Pragma': 'no-cache',
      'X-Frame-Options': 'DENY',
      // Omit form-action intentionally: CSP3 enforces form-action across the entire
      // post-submission 302 redirect chain (e.g. -> oauth-redirect.googleusercontent.com -> gemini.google.com),
      // which would silently block OAuth callbacks in Chromium/Safari.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      ...extraHeaders
    }
  });
}

function renderErrorHtml(title, detail, status = 400) {
  return renderHtmlPage(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:20px}
  .card{max-width:460px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:14px;padding:28px;box-shadow:0 20px 50px rgba(0,0,0,.35)}
  h1{margin:0 0 12px;font-size:20px;color:#f87171}
  p{margin:0;font-size:14px;line-height:1.6;color:#cbd5e1;word-break:break-word}
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(detail)}</p>
  </div>
</body>
</html>`, status);
}

function renderConsentHtml({
  siteTitle,
  clientName,
  redirectHost,
  defaultUsername,
  selectedScope,
  params,
  csrfToken,
  errorMessage = ''
}) {
  const hiddenInputs = Object.entries(params)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join('\n      ');

  const errorBlock = errorMessage
    ? `<div class="err">${escapeHtml(errorMessage)}</div>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP OAuth 授权 - ${escapeHtml(siteTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:20px}
  .card{max-width:460px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,.4)}
  .badge{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(16,185,129,.15);color:#34d399;font-size:12px;font-weight:600;margin-bottom:12px}
  h1{margin:0 0 6px;font-size:20px;color:#f8fafc}
  .sub{margin:0 0 18px;font-size:13px;color:#94a3b8;line-height:1.5}
  .client-box{background:#0f172a;border:1px solid #334155;border-radius:10px;padding:12px 14px;margin-bottom:18px;font-size:13px}
  .client-box div{margin:3px 0}
  .label-k{color:#94a3b8}
  .label-v{color:#f1f5f9;font-weight:600;word-break:break-all}
  .err{background:rgba(239,68,68,.15);border:1px solid rgba(239,68,68,.4);color:#fca5a5;padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:14px}
  .field{margin-bottom:14px}
  .field label{display:block;font-size:13px;color:#cbd5e1;margin-bottom:6px;font-weight:500}
  .field input[type="text"],.field input[type="password"]{width:100%;padding:10px 12px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:14px;outline:none}
  .field input:focus{border-color:#10b981}
  .scopes{display:grid;gap:8px;margin-bottom:16px}
  .scope-opt{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:10px;border:1px solid #334155;background:#0f172a;cursor:pointer}
  .scope-opt input{margin-top:3px;accent-color:#10b981}
  .scope-title{font-size:13px;font-weight:600;color:#f1f5f9}
  .scope-desc{font-size:12px;color:#94a3b8;margin-top:2px;line-height:1.4}
  .note{font-size:12px;color:#94a3b8;line-height:1.5;margin-bottom:18px}
  .actions{display:flex;flex-direction:row-reverse;gap:10px}
  button{flex:1;padding:11px 14px;border-radius:10px;border:none;font-size:14px;font-weight:600;cursor:pointer}
  .btn-approve{background:#10b981;color:#022c22}
  .btn-approve:hover{background:#34d399}
  .btn-deny{background:#334155;color:#e2e8f0}
  .btn-deny:hover{background:#475569}
</style>
</head>
<body>
  <div class="card">
    <div class="badge">OAuth 2.1 · MCP Authorization</div>
    <h1>授权连接 ${escapeHtml(siteTitle)}</h1>
    <p class="sub">外部 AI 客户端正在请求通过标准 OAuth 访问本监控站点的 MCP 服务。</p>
    <div class="client-box">
      <div><span class="label-k">客户端：</span><span class="label-v">${escapeHtml(clientName)}</span></div>
      <div><span class="label-k">回调域名：</span><span class="label-v">${escapeHtml(redirectHost)}</span></div>
    </div>
    ${errorBlock}
    <form method="POST" action="/oauth/authorize">
      ${hiddenInputs}
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
      <div class="field">
        <label for="username">管理员用户名</label>
        <input id="username" name="username" type="text" value="${escapeHtml(defaultUsername)}" autocomplete="username" required>
      </div>
      <div class="field">
        <label for="password">管理员密码</label>
        <input id="password" name="password" type="password" placeholder="请输入后台管理员密码" autocomplete="current-password" autofocus>
      </div>
      <div class="field">
        <label>授予权限范围</label>
        <div class="scopes">
          <label class="scope-opt">
            <input type="radio" name="granted_scope" value="full" ${selectedScope === 'full' ? 'checked' : ''}>
            <div>
              <div class="scope-title">完整业务权限 (mcp:full)</div>
              <div class="scope-desc">可查询全部节点、编辑资产/CMDB/标签/账单、生成探针命令与运维；禁止修改管理员密码/Passkey/其他 Token。</div>
            </div>
          </label>
          <label class="scope-opt">
            <input type="radio" name="granted_scope" value="read" ${selectedScope === 'read' ? 'checked' : ''}>
            <div>
              <div class="scope-title">仅只读查询 (mcp:read)</div>
              <div class="scope-desc">仅允许查看舰队概览、服务器指标、历史数据与账单统计，不可执行任何修改或删除。</div>
            </div>
          </label>
        </div>
      </div>
      <p class="note">授权后可在「/admin → API/MCP 服务」中查看本次 OAuth 授权记录并随时一键吊销。</p>
      <div class="actions">
        <button class="btn-approve" type="submit" name="decision" value="approve">验证并授权</button>
        <button class="btn-deny" type="submit" name="decision" value="deny" formnovalidate>拒绝</button>
      </div>
    </form>
  </div>
</body>
</html>`;
}

// ============================================================================
// Verification helper exported to src/middleware/apiToken.js
// ============================================================================

export async function verifyOAuthAccessToken(rawToken, request, env, sys) {
  if (!String(rawToken || '').startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    return null;
  }
  const secret = getOAuthSigningSecret(env, sys);
  const payload = await verifyTaggedToken(OAUTH_ACCESS_TOKEN_PREFIX, rawToken, secret);
  if (!payload || payload.v !== 1 || !payload.tid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || nowSec >= Number(payload.exp)) {
    return null;
  }

  // RFC 8707 audience check: verify token was issued for this origin
  if (payload.aud && request?.url) {
    try {
      const reqOrigin = new URL(request.url).origin;
      const audOrigin = new URL(String(payload.aud)).origin;
      if (audOrigin !== reqOrigin) {
        return null;
      }
    } catch (_) {
      return null;
    }
  }

  return {
    tokenId: String(payload.tid),
    scope: payload.sc === 'full' ? 'full' : 'read',
    clientId: String(payload.cid || ''),
    aud: String(payload.aud || '')
  };
}

// ============================================================================
// Endpoint Handlers
// ============================================================================

function handleProtectedResourceMetadata(request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const resource = url.pathname === '/.well-known/oauth-protected-resource/api/mcp'
    ? `${origin}/api/mcp`
    : `${origin}/mcp`;

  return jsonResponse({
    resource,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp:full', 'mcp:read'],
    resource_name: 'CF-Server-Monitor MCP',
    resource_documentation: origin
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

function handleAuthorizationServerMetadata(request) {
  const origin = getCanonicalOrigin(request);
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: ['mcp:full', 'mcp:read']
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

async function handleDynamicClientRegister(request, env, sys) {
  if (request.method.toUpperCase() !== 'POST') {
    return oauthErrorJson('invalid_request', 'Use POST for client registration', 405, { Allow: 'POST, OPTIONS' });
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return oauthErrorJson('invalid_client_metadata', 'Request body must be valid JSON', 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return oauthErrorJson('invalid_client_metadata', 'Client metadata must be a JSON object', 400);
  }

  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
    return oauthErrorJson('invalid_redirect_uri', 'redirect_uris must be a non-empty array (1-10 entries)', 400);
  }

  const redirectUris = [];
  for (const item of rawUris) {
    const uri = String(item || '').trim();
    if (!isSafeRedirectUri(uri)) {
      return oauthErrorJson('invalid_redirect_uri', `Unsupported redirect_uri: ${uri}`, 400);
    }
    if (!redirectUris.includes(uri)) {
      redirectUris.push(uri);
    }
  }

  const authMethod = ALLOWED_AUTH_METHODS.has(body.token_endpoint_auth_method)
    ? body.token_endpoint_auth_method
    : 'none';
  const clientName = sanitizeClientName(body.client_name);
  const nowSec = Math.floor(Date.now() / 1000);
  const secret = getOAuthSigningSecret(env, sys);

  const clientId = await signTaggedToken(OAUTH_CLIENT_ID_PREFIX, {
    v: 1,
    n: clientName,
    u: redirectUris,
    m: authMethod,
    iat: nowSec
  }, secret);

  const responsePayload = {
    client_id: clientId,
    client_id_issued_at: nowSec,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod
  };

  if (authMethod !== 'none') {
    responsePayload.client_secret = await deriveDeterministicClientSecret(clientId, secret);
    responsePayload.client_secret_expires_at = 0;
  }

  return jsonResponse(responsePayload, 201);
}

async function parseFormOrJsonBody(request) {
  const ct = String(request.headers.get('Content-Type') || '').toLowerCase();
  const raw = await request.text();
  if (ct.includes('application/json')) {
    try {
      const parsed = JSON.parse(raw || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return null;
    }
  }
  const params = new URLSearchParams(raw);
  const out = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function extractClientCredentials(request, body) {
  let clientId = String(body?.client_id || '').trim();
  let clientSecret = String(body?.client_secret || '').trim();
  const auth = String(request.headers.get('Authorization') || '').trim();
  if (auth.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = atob(auth.slice(6).trim());
      const colonIdx = decoded.indexOf(':');
      if (colonIdx >= 0) {
        const basicId = decodeURIComponent(decoded.slice(0, colonIdx));
        const basicSecret = decodeURIComponent(decoded.slice(colonIdx + 1));
        if (!clientId) clientId = basicId;
        if (!clientSecret) clientSecret = basicSecret;
      }
    } catch (_) {
      // Ignore malformed Basic header; validation below will reject if required
    }
  }
  return { clientId, clientSecret };
}

async function verifyRegisteredClient(clientId, clientSecret, secret, requireSecretIfConfidential = true) {
  const client = await verifyTaggedToken(OAUTH_CLIENT_ID_PREFIX, clientId, secret);
  if (!client || client.v !== 1 || !Array.isArray(client.u) || client.u.length === 0) {
    return null;
  }
  if (requireSecretIfConfidential && client.m && client.m !== 'none') {
    const expectedSecret = await deriveDeterministicClientSecret(clientId, secret);
    if (!await constantTimeSecretMatch(clientSecret, expectedSecret)) {
      return null;
    }
  }
  return client;
}

async function handleAuthorizeEndpoint(request, env, sys) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return renderErrorHtml('不支持的请求方式', 'Authorization endpoint only supports GET and POST.', 405);
  }

  const origin = getCanonicalOrigin(request);
  const secret = getOAuthSigningSecret(env, sys);
  const siteTitle = (sys?.site_title && String(sys.site_title).trim()) || 'CF Server Monitor';
  const defaultUsername = resolveAdminUsername(env, sys);

  let rawParams;
  if (method === 'GET') {
    const sp = new URL(request.url).searchParams;
    rawParams = {
      response_type: sp.get('response_type') || '',
      client_id: sp.get('client_id') || '',
      redirect_uri: sp.get('redirect_uri') || '',
      code_challenge: sp.get('code_challenge') || '',
      code_challenge_method: sp.get('code_challenge_method') || '',
      state: sp.get('state') || '',
      scope: sp.get('scope') || '',
      resource: sp.get('resource') || ''
    };
  } else {
    const parsed = await parseFormOrJsonBody(request);
    if (!parsed) {
      return renderErrorHtml('无效请求', '无法解析授权表单数据。', 400);
    }
    rawParams = parsed;
  }

  const clientId = String(rawParams.client_id || '').trim();
  const redirectUri = String(rawParams.redirect_uri || '').trim();
  const state = String(rawParams.state || '').trim();

  // Security critical: verify client_id and exact redirect_uri BEFORE ever redirecting
  const client = await verifyRegisteredClient(clientId, '', secret, false);
  if (!client) {
    return renderErrorHtml('无效客户端 (invalid_client)', 'client_id 未注册或签名无效，已拒绝跳转。', 400);
  }
  if (!redirectUri || !client.u.includes(redirectUri)) {
    return renderErrorHtml('无效回调地址 (invalid_redirect_uri)', 'redirect_uri 与客户端注册信息不匹配，已拒绝跳转。', 400);
  }

  const responseType = String(rawParams.response_type || '').trim();
  if (responseType !== 'code') {
    return redirectWithParams(redirectUri, {
      error: 'unsupported_response_type',
      error_description: 'Only response_type=code is supported',
      state
    });
  }

  const codeChallenge = String(rawParams.code_challenge || '').trim();
  const codeChallengeMethod = String(rawParams.code_challenge_method || '').trim();
  if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128 || !/^[A-Za-z0-9\-_]+$/.test(codeChallenge)) {
    return redirectWithParams(redirectUri, {
      error: 'invalid_request',
      error_description: 'PKCE code_challenge is required',
      state
    });
  }
  if (codeChallengeMethod !== 'S256') {
    return redirectWithParams(redirectUri, {
      error: 'invalid_request',
      error_description: 'Only PKCE code_challenge_method=S256 is supported',
      state
    });
  }

  const normalizedResource = normalizeMcpResource(rawParams.resource, origin);
  if (!normalizedResource) {
    return redirectWithParams(redirectUri, {
      error: 'invalid_target',
      error_description: 'Requested resource does not match this MCP server',
      state
    });
  }

  const preservedParams = {
    response_type: responseType,
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: codeChallengeMethod,
    state,
    scope: String(rawParams.scope || '').trim(),
    resource: String(rawParams.resource || '').trim()
  };

  let redirectHost = redirectUri;
  try {
    redirectHost = new URL(redirectUri).host;
  } catch (_) {
    // fallback
  }

  const defaultScope = inferDefaultScopeFromRequested(preservedParams.scope);

  if (method === 'GET') {
    const csrfToken = await signTaggedToken(OAUTH_CSRF_PREFIX, {
      n: crypto.randomUUID(),
      exp: Math.floor((Date.now() + CSRF_TTL_MS) / 1000)
    }, secret);
    return renderHtmlPage(renderConsentHtml({
      siteTitle,
      clientName: client.n,
      redirectHost,
      defaultUsername,
      selectedScope: defaultScope,
      params: preservedParams,
      csrfToken
    }), 200, {
      'Set-Cookie': buildCsrfCookie(request, csrfToken, 900)
    });
  }

  // POST /oauth/authorize
  const formCsrf = String(rawParams.csrf_token || '').trim();
  const cookieCsrf = getCookieValue(request, OAUTH_CSRF_COOKIE);
  const csrfPayload = (formCsrf && cookieCsrf && await constantTimeSecretMatch(formCsrf, cookieCsrf))
    ? await verifyTaggedToken(OAUTH_CSRF_PREFIX, formCsrf, secret)
    : null;

  if (!csrfPayload || !csrfPayload.exp || Math.floor(Date.now() / 1000) >= Number(csrfPayload.exp)) {
    const freshCsrf = await signTaggedToken(OAUTH_CSRF_PREFIX, {
      n: crypto.randomUUID(),
      exp: Math.floor((Date.now() + CSRF_TTL_MS) / 1000)
    }, secret);
    return renderHtmlPage(renderConsentHtml({
      siteTitle,
      clientName: client.n,
      redirectHost,
      defaultUsername,
      selectedScope: rawParams.granted_scope === 'read' ? 'read' : defaultScope,
      params: preservedParams,
      csrfToken: freshCsrf,
      errorMessage: '授权表单已过期或校验失败，请重新确认。'
    }), 400, {
      'Set-Cookie': buildCsrfCookie(request, freshCsrf, 900)
    });
  }

  if (String(rawParams.decision || '').trim() === 'deny') {
    const resp = redirectWithParams(redirectUri, {
      error: 'access_denied',
      error_description: 'The administrator denied the authorization request',
      state
    });
    resp.headers.set('Set-Cookie', buildCsrfCookie(request, '', 0));
    return resp;
  }

  const clientIp = extractClientIp(request);
  if (!checkLoginRateLimit(clientIp)) {
    return renderErrorHtml('请求过于频繁 (429)', '管理员密码错误次数过多，请 15 分钟后再试。', 429);
  }

  const username = String(rawParams.username || '').trim();
  const password = String(rawParams.password || '');
  const credResult = await validateCredentials(username, password, env, sys);
  const grantedScope = rawParams.granted_scope === 'read' ? 'read' : 'full';

  if (!credResult?.valid) {
    recordLoginFailure(clientIp);
    const freshCsrf = await signTaggedToken(OAUTH_CSRF_PREFIX, {
      n: crypto.randomUUID(),
      exp: Math.floor((Date.now() + CSRF_TTL_MS) / 1000)
    }, secret);
    return renderHtmlPage(renderConsentHtml({
      siteTitle,
      clientName: client.n,
      redirectHost,
      defaultUsername: username || defaultUsername,
      selectedScope: grantedScope,
      params: preservedParams,
      csrfToken: freshCsrf,
      errorMessage: '管理员用户名或密码错误，请重试。'
    }), 401, {
      'Set-Cookie': buildCsrfCookie(request, freshCsrf, 900)
    });
  }

  clearLoginFailures(clientIp);

  const nowMs = Date.now();
  const codeExpiresAt = nowMs + AUTH_CODE_TTL_MS;
  const authCode = await signTaggedToken(OAUTH_CODE_PREFIX, {
    v: 1,
    jti: crypto.randomUUID(),
    cid: clientId,
    ru: redirectUri,
    cc: codeChallenge,
    ccm: 'S256',
    sc: grantedScope,
    res: normalizedResource,
    cn: client.n,
    exp: Math.floor(codeExpiresAt / 1000)
  }, secret);

  const codeHash = await sha256Hex(authCode);
  await storeOAuthAuthorizationCode(env.DB, codeHash, codeExpiresAt, nowMs);

  const resp = redirectWithParams(redirectUri, {
    code: authCode,
    state
  });
  resp.headers.set('Set-Cookie', buildCsrfCookie(request, '', 0));
  return resp;
}

async function handleTokenEndpoint(request, env, sys) {
  if (request.method.toUpperCase() !== 'POST') {
    return oauthErrorJson('invalid_request', 'Use POST for token endpoint', 405, { Allow: 'POST, OPTIONS' });
  }

  const body = await parseFormOrJsonBody(request);
  if (!body) {
    return oauthErrorJson('invalid_request', 'Unable to parse token request body', 400);
  }

  const origin = getCanonicalOrigin(request);
  const secret = getOAuthSigningSecret(env, sys);
  const grantType = String(body.grant_type || '').trim();
  const { clientId, clientSecret } = extractClientCredentials(request, body);

  if (grantType === 'authorization_code') {
    const code = String(body.code || '').trim();
    const redirectUri = String(body.redirect_uri || '').trim();
    const codeVerifier = String(body.code_verifier || '').trim();

    if (!code || !redirectUri || !codeVerifier) {
      return oauthErrorJson('invalid_request', 'Missing required parameters: code, redirect_uri, or code_verifier', 400);
    }

    const codePayload = await verifyTaggedToken(OAUTH_CODE_PREFIX, code, secret);
    if (!codePayload || codePayload.v !== 1 || !codePayload.exp || Math.floor(Date.now() / 1000) >= Number(codePayload.exp)) {
      return oauthErrorJson('invalid_grant', 'Invalid or expired authorization code', 400);
    }

    const effectiveClientId = clientId || String(codePayload.cid || '');
    if (effectiveClientId !== codePayload.cid) {
      return oauthErrorJson('invalid_grant', 'client_id does not match authorization code', 400);
    }

    const client = await verifyRegisteredClient(effectiveClientId, clientSecret, secret, true);
    if (!client) {
      return oauthErrorJson('invalid_client', 'Client authentication failed', 401);
    }

    if (redirectUri !== codePayload.ru) {
      return oauthErrorJson('invalid_grant', 'redirect_uri mismatch', 400);
    }

    if (body.resource) {
      const normalizedReqRes = normalizeMcpResource(body.resource, origin);
      if (!normalizedReqRes || normalizedReqRes !== codePayload.res) {
        return oauthErrorJson('invalid_target', 'resource mismatch', 400);
      }
    }

    // Verify PKCE S256 strictly before consuming the code
    if (codeVerifier.length < 43 || codeVerifier.length > 128 || !/^[A-Za-z0-9\-._~]+$/.test(codeVerifier)) {
      return oauthErrorJson('invalid_grant', 'Invalid PKCE code_verifier format', 400);
    }
    const derivedChallenge = await computePkceS256(codeVerifier);
    if (!await constantTimeSecretMatch(derivedChallenge, codePayload.cc)) {
      return oauthErrorJson('invalid_grant', 'PKCE code_verifier verification failed', 400);
    }

    // Atomic single-use consumption across all isolates
    const codeHash = await sha256Hex(code);
    const consumed = await consumeOAuthAuthorizationCode(env.DB, codeHash);
    if (!consumed) {
      return oauthErrorJson('invalid_grant', 'Authorization code has already been used or expired', 400);
    }

    const scope = codePayload.sc === 'full' ? 'full' : 'read';
    const tokenName = formatOAuthTokenName(codePayload.cn || client.n, redirectUri);
    const created = await createApiToken(env.DB, {
      name: tokenName,
      scope,
      expiresInDays: REFRESH_TOKEN_TTL_DAYS
    });
    if (!created.ok) {
      return oauthErrorJson('server_error', `Failed to create revocable OAuth token: ${created.error}`, 500);
    }

    await recordAuditLog(env.DB, {
      actorType: 'admin_session',
      actorId: 'admin',
      actorName: resolveAdminUsername(env, sys),
      action: 'oauth.authorize',
      targetType: 'api_token',
      targetId: created.record.id,
      summary: `Authorized OAuth client "${tokenName}" (scope: ${scope})`,
      ip: extractClientIp(request)
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = await signTaggedToken(OAUTH_ACCESS_TOKEN_PREFIX, {
      v: 1,
      tid: created.record.id,
      sc: scope,
      aud: codePayload.res,
      cid: effectiveClientId,
      iat: nowSec,
      exp: nowSec + ACCESS_TOKEN_TTL_SECONDS
    }, secret);

    const refreshToken = await signTaggedToken(OAUTH_REFRESH_TOKEN_PREFIX, {
      v: 1,
      rt: created.token,
      tid: created.record.id,
      cid: effectiveClientId,
      res: codePayload.res,
      iat: nowSec
    }, secret);

    return jsonResponse({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: scopeToOAuthString(scope)
    }, 200);
  }

  if (grantType === 'refresh_token') {
    const refreshToken = String(body.refresh_token || '').trim();
    if (!refreshToken) {
      return oauthErrorJson('invalid_request', 'Missing refresh_token', 400);
    }

    const rtPayload = await verifyTaggedToken(OAUTH_REFRESH_TOKEN_PREFIX, refreshToken, secret);
    if (!rtPayload || rtPayload.v !== 1 || !rtPayload.rt || !rtPayload.cid) {
      return oauthErrorJson('invalid_grant', 'Invalid refresh_token', 400);
    }

    const effectiveClientId = clientId || String(rtPayload.cid);
    if (effectiveClientId !== rtPayload.cid) {
      return oauthErrorJson('invalid_grant', 'client_id does not match refresh_token', 400);
    }

    const client = await verifyRegisteredClient(effectiveClientId, clientSecret, secret, true);
    if (!client) {
      return oauthErrorJson('invalid_client', 'Client authentication failed', 401);
    }

    if (body.resource) {
      const normalizedReqRes = normalizeMcpResource(body.resource, origin);
      if (!normalizedReqRes || normalizedReqRes !== rtPayload.res) {
        return oauthErrorJson('invalid_target', 'resource mismatch', 400);
      }
    }

    const matched = await findValidApiTokenByRaw(env.DB, rtPayload.rt);
    if (!matched) {
      return oauthErrorJson('invalid_grant', 'Refresh token has been revoked or expired', 400);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = await signTaggedToken(OAUTH_ACCESS_TOKEN_PREFIX, {
      v: 1,
      tid: matched.id,
      sc: matched.scope,
      aud: rtPayload.res,
      cid: effectiveClientId,
      iat: nowSec,
      exp: nowSec + ACCESS_TOKEN_TTL_SECONDS
    }, secret);

    return jsonResponse({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: scopeToOAuthString(matched.scope)
    }, 200);
  }

  return oauthErrorJson('unsupported_grant_type', `Unsupported grant_type: ${grantType || '(empty)'}`, 400);
}

async function handleRevokeEndpoint(request, env, sys) {
  if (request.method.toUpperCase() !== 'POST') {
    return oauthErrorJson('invalid_request', 'Use POST for token revocation', 405, { Allow: 'POST, OPTIONS' });
  }

  const body = await parseFormOrJsonBody(request);
  if (!body) {
    return oauthErrorJson('invalid_request', 'Unable to parse revocation request body', 400);
  }

  const token = String(body.token || '').trim();
  if (!token) {
    return oauthErrorJson('invalid_request', 'Missing token parameter', 400);
  }

  const secret = getOAuthSigningSecret(env, sys);
  let tokenId = '';
  let expectedClientId = '';

  if (token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    const payload = await verifyTaggedToken(OAUTH_ACCESS_TOKEN_PREFIX, token, secret);
    if (payload?.tid) {
      tokenId = String(payload.tid);
      expectedClientId = String(payload.cid || '');
    }
  } else if (token.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)) {
    const payload = await verifyTaggedToken(OAUTH_REFRESH_TOKEN_PREFIX, token, secret);
    if (payload?.tid) {
      tokenId = String(payload.tid);
      expectedClientId = String(payload.cid || '');
    }
  }

  if (tokenId) {
    const { clientId, clientSecret } = extractClientCredentials(request, body);
    const effectiveClientId = clientId || expectedClientId;
    if (effectiveClientId && expectedClientId && effectiveClientId === expectedClientId) {
      const client = await verifyRegisteredClient(effectiveClientId, clientSecret, secret, true);
      if (client) {
        const res = await deleteApiToken(env.DB, tokenId);
        if (res.ok) {
          await recordAuditLog(env.DB, {
            actorType: 'oauth_client',
            actorId: tokenId,
            actorName: client.n || 'OAuth Client',
            action: 'oauth.revoke',
            targetType: 'api_token',
            targetId: tokenId,
            summary: `Revoked OAuth authorization ${tokenId}`,
            ip: extractClientIp(request)
          });
        }
      }
    }
  }

  // RFC 7009 §2.2: Always return 200 OK even if token was already invalid/revoked
  return jsonResponse({ revoked: true }, 200);
}

export async function handleOAuthRequest(request, env, sys = null) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (
    path === '/.well-known/oauth-protected-resource' ||
    path === '/.well-known/oauth-protected-resource/mcp' ||
    path === '/.well-known/oauth-protected-resource/api/mcp'
  ) {
    return handleProtectedResourceMetadata(request);
  }

  if (
    path === '/.well-known/oauth-authorization-server' ||
    path === '/.well-known/oauth-authorization-server/mcp' ||
    path === '/.well-known/openid-configuration' ||
    path === '/.well-known/openid-configuration/mcp'
  ) {
    return handleAuthorizationServerMetadata(request);
  }

  const resolvedSys = sys || await loadSiteSettings(env.DB);

  if (path === '/oauth/register') {
    return handleDynamicClientRegister(request, env, resolvedSys);
  }

  if (path === '/oauth/authorize') {
    return handleAuthorizeEndpoint(request, env, resolvedSys);
  }

  if (path === '/oauth/token') {
    return handleTokenEndpoint(request, env, resolvedSys);
  }

  if (path === '/oauth/revoke') {
    return handleRevokeEndpoint(request, env, resolvedSys);
  }

  return oauthErrorJson('invalid_request', 'Unknown OAuth endpoint', 404);
}
