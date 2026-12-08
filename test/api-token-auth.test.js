import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { generateToken } from '../src/middleware/auth.js';
import { hashPassword } from '../src/utils/common.js';
import { clearAllCaches } from '../src/utils/cache.js';
import { saveSiteOptions } from '../src/utils/settings.js';
import { createApiToken, clearHarnessCaches, sha256Hex } from '../src/services/harnessStorage.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    AUTH_DB: 'api-token-auth-test-db'
  }
});

const db = await miniflare.getD1Database('AUTH_DB');

after(async () => {
  await miniflare.dispose();
});

const ADMIN_PASSWORD = 'StrongAdminPassword!2026';
const ENV_MCP_KEY = 'mcp_static_env_key_1234567890';

async function buildEnv(database = db, extra = {}) {
  return {
    API_SECRET: 'probe_secret_for_tests_123456',
    API_USER_NAME: 'admin',
    MCP_API_KEY: ENV_MCP_KEY,
    DB: database,
    ...extra
  };
}

test('cold-start read path with MCP_API_KEY performs zero DDL on sidecar tables', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  const env = await buildEnv(db);

  const res = await worker.fetch(new Request('https://monitor.example.com/api/v1/overview', {
    headers: { Authorization: `Bearer ${ENV_MCP_KEY}` }
  }), env, { waitUntil() {} });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.data.counts.total, 0);

  // Verify api_tokens / server_asset_meta / api_audit_logs were NOT created on read-only path
  const sidecarTables = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('api_tokens', 'server_asset_meta', 'api_audit_logs')"
  ).all();
  assert.deepEqual(sidecarTables.results, []);
});

test('admin password verification gates API token creation/revocation and hashes tokens in D1', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  const env = await buildEnv(db);
  const pwdHash = await hashPassword(ADMIN_PASSWORD);
  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
  const sys = await saveSiteOptions(db, {
    username: 'admin',
    password: pwdHash,
    jwt_secret: 'j'.repeat(40)
  });
  const adminJwt = await generateToken(env, sys);

  // Wrong password rejected with 400 (matching passkey.js so frontend http.js does not wipe admin JWT)
  const badRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'api_token_create', name: 'Bad', scope: 'full', password: 'wrong' })
  }), env, { waitUntil() {} });
  assert.equal(badRes.status, 400);

  // Correct password mints cfsm_ token
  const createRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'api_token_create', name: 'Antigravity Full', scope: 'full', expires_in_days: 30, password: ADMIN_PASSWORD })
  }), env, { waitUntil() {} });
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.ok(created.token.startsWith('cfsm_'));
  assert.equal(created.record.scope, 'full');

  // Verify raw token is NOT stored in D1, only SHA-256 hex
  const storedRow = await db.prepare('SELECT token_hash, token_prefix FROM api_tokens WHERE id = ?')
    .bind(created.record.id)
    .first();
  assert.equal(storedRow.token_hash, await sha256Hex(created.token));
  assert.notEqual(storedRow.token_hash, created.token);

  // List tokens never returns token_hash or plaintext token
  const listRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'api_token_list' })
  }), env, { waitUntil() {} });
  const listed = await listRes.json();
  assert.equal(listed.tokens.length, 1);
  assert.equal(listed.tokens[0].token_hash, undefined);
  assert.equal(listed.env_key_configured, true);

  // Wrong password on revoke returns 400 (does not wipe admin session) and leaves token active
  const badDelRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'api_token_delete', id: created.record.id, password: 'wrong' })
  }), env, { waitUntil() {} });
  assert.equal(badDelRes.status, 400);

  // Revoke token requires admin password and invalidates token immediately
  const delRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'api_token_delete', id: created.record.id, password: ADMIN_PASSWORD })
  }), env, { waitUntil() {} });
  assert.equal(delRes.status, 200);

  const afterRevokeRes = await worker.fetch(new Request('https://monitor.example.com/api/v1/overview', {
    headers: { Authorization: `Bearer ${created.token}` }
  }), env, { waitUntil() {} });
  assert.equal(afterRevokeRes.status, 401);
});

test('scope enforcement, Turnstile bypass, expiration, and credential isolation guardrails', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  const env = await buildEnv(db);
  const pwdHash = await hashPassword(ADMIN_PASSWORD);

  // Enable global Turnstile!
  await saveSiteOptions(db, {
    username: 'admin',
    password: pwdHash,
    jwt_secret: 'k'.repeat(40),
    turnstile_enabled: 'true',
    turnstile_site_key: 'site_key_test',
    turnstile_secret_key: 'secret_key_test',
    tg_bot_token: '123456:SECRET_TG_BOT_TOKEN'
  });

  const fullTokenObj = await createApiToken(db, { name: 'Full Harness', scope: 'full' });
  const readTokenObj = await createApiToken(db, { name: 'Read Sensor', scope: 'read' });
  const expiredTokenObj = await createApiToken(db, {
    name: 'Expired',
    scope: 'full',
    now: Date.now() - 100_000,
    expiresAt: Date.now() - 50_000
  });
  // Manually expire it past now
  await db.prepare('UPDATE api_tokens SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 10_000, expiredTokenObj.record.id)
    .run();
  clearHarnessCaches(db);

  // 1. Public /api/servers is blocked by Turnstile (403), while /api/v1/openapi.json is public (200)
  const blockedPublic = await worker.fetch(new Request('https://monitor.example.com/api/servers'), env, { waitUntil() {} });
  assert.equal(blockedPublic.status, 403);

  const openApiRes = await worker.fetch(new Request('https://monitor.example.com/api/v1/openapi.json'), env, { waitUntil() {} });
  assert.equal(openApiRes.status, 200);
  const spec = await openApiRes.json();
  assert.equal(spec.openapi, '3.1.0');

  // 2. Expired token rejected with 401
  const expRes = await worker.fetch(new Request('https://monitor.example.com/api/v1/overview', {
    headers: { Authorization: `Bearer ${expiredTokenObj.token}` }
  }), env, { waitUntil() {} });
  assert.equal(expRes.status, 401);

  // 3. Read token bypasses Turnstile for GET, masks secrets, and is blocked from mutations & include_secrets=true
  const readOverview = await worker.fetch(new Request('https://monitor.example.com/api/v1/overview', {
    headers: { 'X-API-Key': readTokenObj.token }
  }), env, { waitUntil() {} });
  assert.equal(readOverview.status, 200);

  const readCreate = await worker.fetch(new Request('https://monitor.example.com/api/v1/servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readTokenObj.token}` },
    body: JSON.stringify({ name: 'Blocked' })
  }), env, { waitUntil() {} });
  assert.equal(readCreate.status, 403);
  assert.equal((await readCreate.json()).error.code, 'insufficient_scope');

  const readSecrets = await worker.fetch(new Request('https://monitor.example.com/api/v1/settings?include_secrets=true', {
    headers: { Authorization: `Bearer ${readTokenObj.token}` }
  }), env, { waitUntil() {} });
  assert.equal(readSecrets.status, 403);

  // 4. Full token masks secrets by default, reveals with include_secrets=true (except password/jwt_secret)
  const maskedSettingsRes = await worker.fetch(new Request('https://monitor.example.com/api/v1/settings', {
    headers: { Authorization: `Bearer ${fullTokenObj.token}` }
  }), env, { waitUntil() {} });
  const maskedSettings = await maskedSettingsRes.json();
  assert.equal(maskedSettings.data.settings.tg_bot_token, '***configured***');
  assert.equal(maskedSettings.data.api_secret, '***configured***');
  assert.equal(maskedSettings.data.settings.password, undefined);
  assert.equal(maskedSettings.data.settings.jwt_secret, undefined);

  const unmaskedRes = await worker.fetch(new Request('https://monitor.example.com/api/v1/settings?include_secrets=true', {
    headers: { Authorization: `Bearer ${fullTokenObj.token}` }
  }), env, { waitUntil() {} });
  const unmasked = await unmaskedRes.json();
  assert.equal(unmasked.data.settings.tg_bot_token, '123456:SECRET_TG_BOT_TOKEN');
  assert.equal(unmasked.data.api_secret, 'probe_secret_for_tests_123456');
  assert.equal(unmasked.data.settings.password, undefined);
  assert.equal(unmasked.data.settings.jwt_secret, undefined);

  // 5. Credential isolation: Full API token CANNOT modify password/username/jwt_secret OR call /admin/api!
  for (const field of ['password', 'username', 'jwt_secret']) {
    const credPatch = await worker.fetch(new Request('https://monitor.example.com/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fullTokenObj.token}` },
      body: JSON.stringify({ [field]: 'hacked_value_12345678901234567890' })
    }), env, { waitUntil() {} });
    assert.equal(credPatch.status, 403);
    assert.equal((await credPatch.json()).error.code, 'credential_modification_forbidden');
  }

  const adminApiAttempt = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fullTokenObj.token}` },
    body: JSON.stringify({ action: 'api_token_list' })
  }), env, { waitUntil() {} });
  assert.equal(adminApiAttempt.status, 401);
});
