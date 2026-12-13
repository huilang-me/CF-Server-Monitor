import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { createServer } from 'vite';

import worker from '../src/index.js';
import { handleAdminAPI } from '../src/handlers/admin.js';
import {
  AUTH_COOKIE_MAX_AGE,
  AUTH_COOKIE_NAME,
  AUTH_RENEWAL_THRESHOLD_SECONDS,
  REFRESHED_TOKEN_HEADER,
  authenticateRequest,
  buildAuthCookie,
  generateToken
} from '../src/middleware/auth.js';
import {
  clearAppearanceSettingsCache,
  clearSiteSettingsCache,
  loadAppearanceOptions,
  loadSiteSettings,
  saveAppearanceOptions
} from '../src/utils/settings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_JWT_SECRET = '0123456789abcdef0123456789abcdef';
const TEST_API_SECRET = 'test-api-secret-value';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    DB: 'theme-session-persistence-test'
  }
});
const db = await miniflare.getD1Database('DB');

await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
await db.prepare(`CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY,
  name TEXT,
  server_group TEXT DEFAULT 'Default',
  region TEXT DEFAULT '',
  tags TEXT DEFAULT '',
  note TEXT DEFAULT '',
  price TEXT DEFAULT '',
  billing_cycle TEXT DEFAULT 'month',
  auto_renewal TEXT DEFAULT '0',
  currency TEXT DEFAULT '¥',
  expire_date TEXT DEFAULT '',
  traffic_limit TEXT DEFAULT '',
  traffic_calc_type TEXT DEFAULT 'total',
  traffic_alert_percent INTEGER DEFAULT NULL,
  traffic_alert_state TEXT,
  "interface" TEXT DEFAULT '',
  reset_day INTEGER DEFAULT 1,
  collect_interval INTEGER DEFAULT 0,
  report_interval INTEGER DEFAULT 60,
  wss_report_interval INTEGER DEFAULT 2,
  connection_mode TEXT DEFAULT 'auto',
  ping_mode TEXT DEFAULT 'tcp',
  auto_update TEXT DEFAULT '0',
  custom_ct TEXT DEFAULT '',
  custom_cu TEXT DEFAULT '',
  custom_cm TEXT DEFAULT '',
  custom_bd TEXT DEFAULT '',
  node_1 TEXT DEFAULT '',
  node_2 TEXT DEFAULT '',
  node_3 TEXT DEFAULT '',
  node_4 TEXT DEFAULT '',
  rx_correction REAL DEFAULT NULL,
  tx_correction REAL DEFAULT NULL,
  offline_notify_disabled TEXT DEFAULT '0',
  is_hidden TEXT DEFAULT '0',
  sort_order INTEGER DEFAULT 0,
  history_partition_id INTEGER DEFAULT 0,
  timestamp INTEGER DEFAULT 0
)`).run();

after(async () => {
  await miniflare.dispose();
});

async function signCustomJwt(payload, secret = TEST_JWT_SECRET) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=/g, '');
  const body = btoa(JSON.stringify(payload)).replace(/=/g, '');
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  const encodedSig = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g, '');
  return `${data}.${encodedSig}`;
}

test('save_settings 合并更新 appearance_options，不抹掉已有 theme_options 与自定义背景', async () => {
  await db.prepare('DELETE FROM settings').run();
  clearSiteSettingsCache();
  clearAppearanceSettingsCache();

  await saveAppearanceOptions(db, {
    site_title: 'Old Monitor',
    custom_bg: 'https://example.com/bg.webp',
    theme_options: {
      mikus: 1,
      color_preset: 'ocean',
      three_net_panel_count: 5
    }
  });

  const env = { DB: db, API_SECRET: TEST_API_SECRET, JWT_SECRET: TEST_JWT_SECRET };
  const sys = { password: 'hashed-password', jwt_secret: TEST_JWT_SECRET, is_public: 'false' };
  const token = await generateToken(env, sys);

  const res = await handleAdminAPI(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      action: 'save_settings',
      settings: {
        site_title: 'Updated Monitor',
        is_public: 'false'
      }
    })
  }), env, sys, null, { waitUntil() {} });

  assert.equal(res.status, 200);
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'appearance_options'").first();
  const saved = JSON.parse(row.value);
  assert.equal(saved.site_title, 'Updated Monitor');
  assert.equal(saved.custom_bg, 'https://example.com/bg.webp');
  assert.deepEqual(saved.theme_options, {
    mikus: 1,
    color_preset: 'ocean',
    three_net_panel_count: 5
  });
});

test('loadAppearanceOptions 在 D1 异常时保留旧缓存且冷启动失败不污染 120s 缓存', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['Date'] });
  t.after(() => {
    clearAppearanceSettingsCache();
  });

  clearAppearanceSettingsCache();
  let shouldFail = true;
  const flakyDb = {
    prepare() {
      return {
        async first() {
          if (shouldFail) throw new Error('D1 transient failure');
          return {
            value: JSON.stringify({
              site_title: 'Example Monitor',
              theme_options: { color_preset: 'aurora', mikus: 1 }
            })
          };
        },
        async all() {
          if (shouldFail) throw new Error('D1 transient failure');
          return { results: [] };
        }
      };
    }
  };

  const coldFallback = await loadAppearanceOptions(flakyDb);
  assert.deepEqual(coldFallback.theme_options, {});

  shouldFail = false;
  const recovered = await loadAppearanceOptions(flakyDb);
  assert.deepEqual(recovered.theme_options, { color_preset: 'aurora', mikus: 1 });
  assert.equal(recovered.site_title, 'Example Monitor');

  t.mock.timers.tick(125_000);
  shouldFail = true;
  const kept = await loadAppearanceOptions(flakyDb);
  assert.equal(kept, recovered);
  assert.deepEqual(kept.theme_options, { color_preset: 'aurora', mikus: 1 });
});

test('loadSiteSettings 优先读取 Worker env.JWT_SECRET，不依赖 process.env 且不无故写库', async () => {
  clearSiteSettingsCache();
  let writeCount = 0;
  const mockDb = {
    prepare(sql) {
      return {
        bind() {
          return this;
        },
        async first() {
          if (sql.includes("key = 'site_options'")) {
            return { value: JSON.stringify({ is_public: 'false' }) };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          writeCount += 1;
          return { success: true };
        }
      };
    }
  };

  const loaded = await loadSiteSettings(mockDb, { env: { JWT_SECRET: TEST_JWT_SECRET }, forceRefresh: true });
  assert.equal(loaded.jwt_secret, TEST_JWT_SECRET);
  assert.equal(writeCount, 0);
  clearSiteSettingsCache();
});

test('90 天 JWT 有效期与 <45 天滑动续期边界及非法 Token 401', async (t) => {
  await db.prepare('DELETE FROM settings').run();
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
    .bind('site_options', JSON.stringify({ is_public: 'false', ua: 'cfsm' }))
    .run();
  clearSiteSettingsCache();
  clearAppearanceSettingsCache();

  assert.equal(AUTH_COOKIE_MAX_AGE, 7776000);
  assert.equal(AUTH_RENEWAL_THRESHOLD_SECONDS, 3888000);

  const env = { DB: db, API_SECRET: TEST_API_SECRET, JWT_SECRET: TEST_JWT_SECRET };
  const freshToken = await generateToken(env, {});
  const payload = JSON.parse(atob(freshToken.split('.')[1]));
  assert.equal(payload.exp - payload.iat, 7776000);

  const cookie = buildAuthCookie(new Request('https://monitor.example.com/admin/api'), freshToken);
  assert.match(cookie, /Max-Age=7776000/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);

  // 刚签发的 90 天 Token 不触发续期
  const freshRes = await worker.fetch(new Request('https://monitor.example.com/api/config', {
    headers: { Cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(freshToken)}` }
  }), env, { waitUntil() {} });
  assert.equal(freshRes.status, 200);
  assert.equal(freshRes.headers.get('Cache-Control'), 'no-store');
  assert.equal(freshRes.headers.get(REFRESHED_TOKEN_HEADER), null);
  assert.equal(freshRes.headers.get('Set-Cookie'), null);
  const freshJson = await freshRes.json();
  assert.equal(freshJson.authorization, true);

  // 剩余寿命 < 45 天时，/api/config 与 /admin/api 均自动滑动续期
  const nowSeconds = Math.floor(Date.now() / 1000);
  const agingToken = await signCustomJwt({
    sub: 'admin',
    iat: nowSeconds - 46 * 86400,
    exp: nowSeconds + 44 * 86400
  });

  const configRenewRes = await worker.fetch(new Request('https://monitor.example.com/api/config', {
    headers: { Cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(agingToken)}` }
  }), env, { waitUntil() {} });
  assert.equal(configRenewRes.status, 200);
  assert.equal(configRenewRes.headers.get('Cache-Control'), 'no-store');
  const refreshedFromConfig = configRenewRes.headers.get(REFRESHED_TOKEN_HEADER);
  assert.ok(refreshedFromConfig && refreshedFromConfig !== agingToken);
  assert.match(configRenewRes.headers.get('Set-Cookie') || '', new RegExp(`${AUTH_COOKIE_NAME}=.*Max-Age=7776000`));

  const adminRenewRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(agingToken)}`
    },
    body: JSON.stringify({ action: 'get_settings' })
  }), env, { waitUntil() {} });
  assert.equal(adminRenewRes.status, 200);
  assert.equal(adminRenewRes.headers.get('Cache-Control'), 'no-store');
  assert.ok(adminRenewRes.headers.get(REFRESHED_TOKEN_HEADER));
  assert.match(adminRenewRes.headers.get('Set-Cookie') || '', new RegExp(`${AUTH_COOKIE_NAME}=.*Max-Age=7776000`));

  // 已过期或伪造 Token 严格返回 401，绝不续期
  t.mock.method(console, 'error', () => {});
  const expiredToken = await signCustomJwt({
    sub: 'admin',
    iat: nowSeconds - 1000,
    exp: nowSeconds - 10
  });
  for (const badToken of [expiredToken, 'forged.invalid.token']) {
    const badAdminRes = await worker.fetch(new Request('https://monitor.example.com/admin/api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${badToken}`
      },
      body: JSON.stringify({ action: 'get_settings' })
    }), env, { waitUntil() {} });
    assert.equal(badAdminRes.status, 401);
    assert.equal(badAdminRes.headers.get('Cache-Control'), 'no-store');
    assert.equal(badAdminRes.headers.get(REFRESHED_TOKEN_HEADER), null);
    assert.equal(badAdminRes.headers.get('Set-Cookie'), null);

    const badConfigRes = await worker.fetch(new Request('https://monitor.example.com/api/config', {
      headers: { Authorization: `Bearer ${badToken}` }
    }), env, { waitUntil() {} });
    assert.equal(badConfigRes.status, 200);
    assert.equal(badConfigRes.headers.get(REFRESHED_TOKEN_HEADER), null);
    assert.equal(badConfigRes.headers.get('Set-Cookie'), null);
    const badConfigJson = await badConfigRes.json();
    assert.equal(badConfigJson.authorization, false);
  }
});

test('start_theme_preview 支持纯 HttpOnly Cookie 鉴权并拒绝未登录请求', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      return new Response('<html></html>', { status: 200 });
    }
    return originalFetch(input);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const env = { DB: db, API_SECRET: TEST_API_SECRET, JWT_SECRET: TEST_JWT_SECRET };
  const sys = { jwt_secret: TEST_JWT_SECRET, ua: 'cfsm' };
  const token = await generateToken(env, sys);

  const okRes = await handleAdminAPI(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`
    },
    body: JSON.stringify({
      action: 'start_theme_preview',
      theme_url: 'https://github.com/example/theme/tree/main'
    })
  }), env, sys, null, { waitUntil() {} });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.success, true);
  assert.match(okRes.headers.get('Set-Cookie') || '', /cfsm_theme_preview_auth=/);

  const unauthRes = await handleAdminAPI(new Request('https://monitor.example.com/admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'start_theme_preview',
      theme_url: 'https://github.com/example/theme/tree/main'
    })
  }), env, sys, null, { waitUntil() {} });
  assert.equal(unauthRes.status, 401);
});

test('前端 http.js 在 401 时先向 /api/config 核验且收到 X-Refreshed-Token 自动更新 localStorage', async (t) => {
  const store = new Map([['jwt_token', 'old-token']]);
  let reloadCount = 0;
  let assignCalls = [];

  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  globalThis.window = {
    location: {
      pathname: '/admin',
      reload: () => { reloadCount += 1; },
      assign: (url) => assignCalls.push(url)
    }
  };
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.localStorage;
    delete globalThis.window;
  });

  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    mode: 'test',
    logLevel: 'silent',
    resolve: { alias: { '@': path.resolve(__dirname, '../src/frontend') } },
    server: { middlewareMode: true }
  });
  t.after(() => vite.close());

  const { http } = await vite.ssrLoadModule('/src/frontend/utils/http.js');

  // Case 1: 200 响应携带 X-Refreshed-Token 时静默更新 localStorage
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'X-Refreshed-Token': 'new-90d-token' }
  });
  const okRes = await http.post('/admin/api', { action: 'list' });
  assert.equal(okRes.status, 200);
  assert.equal(store.get('jwt_token'), 'new-90d-token');

  // Case 2: 瞬时 401 但 /api/config 返回 authorization: true -> 不清 token 不跳转
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (String(url).endsWith('/api/config')) {
      return new Response(JSON.stringify({ authorization: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Refreshed-Token': 'verified-token' }
      });
    }
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  };
  const transientRes = await http.post('/admin/api', { action: 'list' });
  assert.equal(transientRes.status, 401);
  assert.equal(calls.filter(u => String(u).endsWith('/api/config')).length, 1);
  assert.equal(store.get('jwt_token'), 'verified-token');
  assert.equal(reloadCount, 0);
  assert.equal(assignCalls.length, 0);

  // Case 3: 401 且 /api/config 确认 authorization: false -> 清理 token 并刷新登录页
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/config')) {
      return new Response(JSON.stringify({ authorization: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  };
  const realUnauthRes = await http.post('/admin/api', { action: 'list' });
  assert.equal(realUnauthRes.status, 401);
  assert.equal(store.has('jwt_token'), false);
  assert.equal(reloadCount, 1);
});

test('前端 main.js / admin/index.vue / ThemeConfigButton.vue 登录态与配色修复防回退检查', () => {
  const mainSource = readFileSync(new URL('../src/frontend/main.js', import.meta.url), 'utf8');
  const adminSource = readFileSync(new URL('../src/frontend/views/admin/index.vue', import.meta.url), 'utf8');
  const themeBtnSource = readFileSync(new URL('../src/frontend/components/ThemeConfigButton.vue', import.meta.url), 'utf8');

  // main.js 所有兜底对象均含 is_public
  const fallbackMatches = mainSource.match(/theme_options:\s*\{\},\s*verified:\s*false,\s*is_public:\s*true/g) || [];
  assert.equal(fallbackMatches.length, 3);

  // admin/index.vue checkLoginStatus 以 authorization 为准且加载/保存均调用 applyCustomColors
  assert.match(adminSource, /appConfig\.authorization\s*===\s*true/);
  assert.match(adminSource, /localStorage\.removeItem\(STORAGE\.JWT_TOKEN\)/);
  assert.ok((adminSource.match(/applyCustomColors\(/g) || []).length >= 3);

  // ThemeConfigButton.vue 取消对 localStorage.jwt_token 的硬校验
  assert.equal(themeBtnSource.includes('localStorage.getItem(STORAGE.JWT_TOKEN)'), false);
});
