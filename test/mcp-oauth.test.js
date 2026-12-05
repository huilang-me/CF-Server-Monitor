import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import {
  clearHarnessCaches,
  createApiToken,
  deleteApiToken,
  listApiTokens
} from '../src/services/harnessStorage.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    OAUTH_DB: 'mcp-oauth-test-db'
  }
});

const db = await miniflare.getD1Database('OAUTH_DB');

after(async () => {
  await miniflare.dispose();
});

const ORIGIN = 'https://monitor.example.com';
const env = {
  API_SECRET: 'oauth_admin_secret_2026',
  API_USER_NAME: 'admin',
  DB: db
};
const ctx = { waitUntil() {} };

async function sha256Base64Url(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractHiddenInputs(html) {
  const out = {};
  const regex = /<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g;
  let m;
  while ((m = regex.exec(html)) !== null) {
    out[m[1]] = m[2]
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  return out;
}

function extractCookieHeader(setCookie) {
  if (!setCookie) return '';
  return setCookie.split(';')[0];
}

test('MCP OAuth 2.1 discovery metadata, WWW-Authenticate challenge, and CORS preflight', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);

  // 1. Unauthenticated POST /mcp returns 401 with RFC 9728 resource_metadata
  const postRes = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
  }), env, ctx);
  assert.equal(postRes.status, 401);
  const wwwAuth = postRes.headers.get('WWW-Authenticate') || '';
  assert.match(wwwAuth, /Bearer /);
  assert.match(wwwAuth, /resource_metadata="https:\/\/monitor\.example\.com\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.match(postRes.headers.get('Access-Control-Expose-Headers') || '', /WWW-Authenticate/);

  // 2. Unauthenticated SSE probe GET /mcp with Accept: text/event-stream also returns 401 challenge
  const sseProbe = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'GET',
    headers: { Accept: 'text/event-stream' }
  }), env, ctx);
  assert.equal(sseProbe.status, 401);
  assert.match(sseProbe.headers.get('WWW-Authenticate') || '', /oauth-protected-resource\/mcp/);

  // 3. Protected resource & authorization server metadata endpoints
  const prmRes = await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`), env, ctx);
  assert.equal(prmRes.status, 200);
  const prm = await prmRes.json();
  assert.equal(prm.resource, `${ORIGIN}/mcp`);
  assert.deepEqual(prm.authorization_servers, [ORIGIN]);
  assert.deepEqual(prm.bearer_methods_supported, ['header']);

  const asmRes = await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env, ctx);
  assert.equal(asmRes.status, 200);
  const asm = await asmRes.json();
  assert.equal(asm.issuer, ORIGIN);
  assert.equal(asm.authorization_endpoint, `${ORIGIN}/oauth/authorize`);
  assert.equal(asm.token_endpoint, `${ORIGIN}/oauth/token`);
  assert.equal(asm.registration_endpoint, `${ORIGIN}/oauth/register`);
  assert.equal(asm.revocation_endpoint, `${ORIGIN}/oauth/revoke`);
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);

  // 4. OPTIONS preflight works without CORS_ALLOWED_ORIGINS configured
  const optRes = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://gemini.google.com',
      'Access-Control-Request-Method': 'POST'
    }
  }), env, ctx);
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');
});

test('Full Gemini-style OAuth 2.1 PKCE flow: DCR -> Authorize -> Token -> MCP -> Refresh -> Revoke', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);

  // 1. Dynamic Client Registration (rejects unsafe redirect URI, accepts Google OAuth redirect)
  const badDcr = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Bad Client',
      redirect_uris: ['javascript:alert(1)']
    })
  }), env, ctx);
  assert.equal(badDcr.status, 400);

  const redirectUri = 'https://oauth-redirect.googleusercontent.com/r/gemini-mcp-test';
  const dcrRes = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Google Gemini',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none'
    })
  }), env, ctx);
  assert.equal(dcrRes.status, 201);
  const dcr = await dcrRes.json();
  assert.ok(dcr.client_id.startsWith('cfsm_cid.'));
  assert.equal(dcr.token_endpoint_auth_method, 'none');

  // 2. GET /oauth/authorize rejects unregistered redirect_uri without redirecting
  const verifier = 'gemini_pkce_verifier_0123456789abcdefghijklmnopqrstuvwxyz_ABC';
  const challenge = await sha256Base64Url(verifier);
  const badRedirectRes = await worker.fetch(new Request(
    `${ORIGIN}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent('https://evil.example.com/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=st1`
  ), env, ctx);
  assert.equal(badRedirectRes.status, 400);

  // 3. GET /oauth/authorize renders consent HTML + CSRF cookie
  const authUrl = `${ORIGIN}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256&state=state_xyz&scope=mcp:full&resource=${encodeURIComponent(`${ORIGIN}/mcp`)}`;
  const consentRes = await worker.fetch(new Request(authUrl), env, ctx);
  assert.equal(consentRes.status, 200);
  const consentCsp = consentRes.headers.get('Content-Security-Policy') || '';
  assert.match(consentCsp, /default-src 'none'/);
  assert.match(consentCsp, /frame-ancestors 'none'/);
  assert.doesNotMatch(consentCsp, /form-action/i, 'CSP must not restrict form-action so cross-origin OAuth 302 callbacks are not blocked by browsers');
  const consentHtml = await consentRes.text();
  assert.match(consentHtml, /Google Gemini/);
  const csrfCookie = extractCookieHeader(consentRes.headers.get('Set-Cookie'));
  assert.ok(csrfCookie.startsWith('cfsm_oauth_csrf='));
  const hiddenFields = extractHiddenInputs(consentHtml);
  assert.ok(hiddenFields.csrf_token);

  // 4. POST /oauth/authorize with wrong password fails with 401
  const wrongPwdBody = new URLSearchParams({
    ...hiddenFields,
    username: 'admin',
    password: 'wrong_password',
    granted_scope: 'read',
    decision: 'approve'
  });
  const wrongPwdRes = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: csrfCookie
    },
    body: wrongPwdBody.toString()
  }), env, ctx);
  assert.equal(wrongPwdRes.status, 401);
  const freshCookie = extractCookieHeader(wrongPwdRes.headers.get('Set-Cookie'));
  const freshFields = extractHiddenInputs(await wrongPwdRes.text());

  // 5. POST /oauth/authorize with Deny redirects with error=access_denied
  const denyRes = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: freshCookie
    },
    body: new URLSearchParams({
      ...freshFields,
      decision: 'deny'
    }).toString()
  }), env, ctx);
  assert.equal(denyRes.status, 302);
  const denyLoc = new URL(denyRes.headers.get('Location'));
  assert.equal(denyLoc.searchParams.get('error'), 'access_denied');
  assert.equal(denyLoc.searchParams.get('state'), 'state_xyz');

  // 6. Re-open consent page and approve with valid admin password (read scope)
  const consent2Res = await worker.fetch(new Request(authUrl), env, ctx);
  const cookie2 = extractCookieHeader(consent2Res.headers.get('Set-Cookie'));
  const fields2 = extractHiddenInputs(await consent2Res.text());

  const approveRes = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookie2
    },
    body: new URLSearchParams({
      ...fields2,
      username: 'admin',
      password: env.API_SECRET,
      granted_scope: 'read',
      decision: 'approve'
    }).toString()
  }), env, ctx);
  assert.equal(approveRes.status, 302);
  const approveLoc = new URL(approveRes.headers.get('Location'));
  assert.equal(approveLoc.origin + approveLoc.pathname, redirectUri);
  assert.equal(approveLoc.searchParams.get('state'), 'state_xyz');
  const authCode = approveLoc.searchParams.get('code');
  assert.ok(authCode && authCode.startsWith('cfsm_code.'));

  // 7. Token exchange rejects wrong PKCE verifier (does not burn valid code)
  const badPkceRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      redirect_uri: redirectUri,
      client_id: dcr.client_id,
      code_verifier: 'wrong_verifier_0123456789abcdefghijklmnopqrstuvwxyz_XYZ'
    }).toString()
  }), env, ctx);
  assert.equal(badPkceRes.status, 400);

  // 8. Token exchange succeeds with valid PKCE verifier
  const tokenRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      redirect_uri: redirectUri,
      client_id: dcr.client_id,
      code_verifier: verifier,
      resource: `${ORIGIN}/mcp`
    }).toString()
  }), env, ctx);
  assert.equal(tokenRes.status, 200);
  const tokenJson = await tokenRes.json();
  assert.equal(tokenJson.token_type, 'Bearer');
  assert.equal(tokenJson.expires_in, 3600);
  assert.equal(tokenJson.scope, 'mcp:read');
  assert.ok(tokenJson.access_token.startsWith('cfsm_oat.'));
  assert.ok(tokenJson.refresh_token.startsWith('cfsm_ort.'));

  // 9. Authorization code replay must fail (single-use)
  const replayRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      redirect_uri: redirectUri,
      client_id: dcr.client_id,
      code_verifier: verifier
    }).toString()
  }), env, ctx);
  assert.equal(replayRes.status, 400);

  // 10. OAuth authorization shows up in /admin api_tokens list
  const tokens = await listApiTokens(db);
  const oauthRecord = tokens.find(t => t.name.includes('Google Gemini'));
  assert.ok(oauthRecord, 'OAuth token should appear in admin api_tokens list');
  assert.equal(oauthRecord.scope, 'read');

  // 11. Refresh token cannot be used directly as MCP Bearer token
  const rtAsBearerRes = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenJson.refresh_token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
  }), env, ctx);
  assert.equal(rtAsBearerRes.status, 401);

  // 12. Valid OAuth access_token works on /mcp and enforces read scope
  const toolsRes = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenJson.access_token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  }), env, ctx);
  assert.equal(toolsRes.status, 200);
  const toolsJson = await toolsRes.json();
  assert.equal(toolsJson.result.tools.length, 9);
  assert.equal(toolsJson.result.tools.some(t => t.name === 'cfsm_create_server'), false);

  // 13. Manual static API token cannot be abused as refresh_token
  const { token: staticToken } = await createApiToken(db, { name: 'Manual Static', scope: 'full' });
  const badRefreshRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: staticToken,
      client_id: dcr.client_id
    }).toString()
  }), env, ctx);
  assert.equal(badRefreshRes.status, 400);

  // 14. Refresh token mints a new working access_token
  const refreshRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokenJson.refresh_token,
      client_id: dcr.client_id
    }).toString()
  }), env, ctx);
  assert.equal(refreshRes.status, 200);
  const refreshed = await refreshRes.json();
  assert.ok(refreshed.access_token.startsWith('cfsm_oat.'));

  const pingRes = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${refreshed.access_token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })
  }), env, ctx);
  assert.equal(pingRes.status, 200);

  // 15. Revoking via POST /oauth/revoke immediately invalidates both access_token and refresh_token
  const revokeRes = await worker.fetch(new Request(`${ORIGIN}/oauth/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      token: refreshed.access_token,
      client_id: dcr.client_id
    }).toString()
  }), env, ctx);
  assert.equal(revokeRes.status, 200);

  const afterRevokeMcp = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${refreshed.access_token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' })
  }), env, ctx);
  assert.equal(afterRevokeMcp.status, 401);

  const afterRevokeRefresh = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokenJson.refresh_token,
      client_id: dcr.client_id
    }).toString()
  }), env, ctx);
  assert.equal(afterRevokeRefresh.status, 400);

  // Cleanup manual token
  await deleteApiToken(db, (await listApiTokens(db)).find(t => t.name === 'Manual Static').id);
});

test('Confidential OAuth client (client_secret_basic) requires matching client_secret at /oauth/token', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);

  const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
  const dcrRes = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude Remote',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'client_secret_basic'
    })
  }), env, ctx);
  assert.equal(dcrRes.status, 201);
  const dcr = await dcrRes.json();
  assert.ok(dcr.client_secret && dcr.client_secret.startsWith('cfsm_cs_'));

  const verifier = 'claude_pkce_verifier_0123456789abcdefghijklmnopqrstuvwxyz_DEF';
  const challenge = await sha256Base64Url(verifier);
  const authUrl = `${ORIGIN}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256&state=s2`;
  const consentRes = await worker.fetch(new Request(authUrl), env, ctx);
  const cookie = extractCookieHeader(consentRes.headers.get('Set-Cookie'));
  const fields = extractHiddenInputs(await consentRes.text());

  const approveRes = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookie
    },
    body: new URLSearchParams({
      ...fields,
      username: 'admin',
      password: env.API_SECRET,
      granted_scope: 'full',
      decision: 'approve'
    }).toString()
  }), env, ctx);
  assert.equal(approveRes.status, 302);
  const code = new URL(approveRes.headers.get('Location')).searchParams.get('code');

  // Wrong client_secret must be rejected with 401
  const badAuth = `Basic ${btoa(`${dcr.client_id}:wrong_secret`)}`;
  const badRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: badAuth
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    }).toString()
  }), env, ctx);
  assert.equal(badRes.status, 401);

  // Correct Basic auth succeeds and grants full scope
  const goodAuth = `Basic ${btoa(`${dcr.client_id}:${dcr.client_secret}`)}`;
  const goodRes = await worker.fetch(new Request(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: goodAuth
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    }).toString()
  }), env, ctx);
  assert.equal(goodRes.status, 200);
  const tokenJson = await goodRes.json();
  assert.equal(tokenJson.scope, 'mcp:full');

  // Verify full scope exposes all 19 tools
  const toolsRes = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenJson.access_token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  }), env, ctx);
  assert.equal(toolsRes.status, 200);
  const toolsJson = await toolsRes.json();
  assert.equal(toolsJson.result.tools.length, 22);
});
