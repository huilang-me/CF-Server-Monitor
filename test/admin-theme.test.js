import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import {
  normalizeAdminTheme,
  saveAppearanceOptions,
  saveSiteOptions,
  validateAdminTheme
} from '../src/utils/settings.js';
import { isAdminThemeBypassRequested } from '../src/frontend/utils/themeOptions.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    THEME_DB: 'admin-theme-test-db'
  }
});

const db = await miniflare.getD1Database('THEME_DB');

after(async () => {
  await miniflare.dispose();
});

const ORIGIN = 'https://monitor.example.com';
const MOCK_HTML = '<!DOCTYPE html><html><head><title>CFSM</title></head><body><div id="app"></div></body></html>';

const env = {
  API_SECRET: 'theme_admin_secret_2026',
  API_USER_NAME: 'admin',
  DB: db,
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === '/dashboard.html') {
        return new Response(MOCK_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('Not Found', { status: 404 });
    }
  }
};

test('validateAdminTheme and normalizeAdminTheme enforce strict allowlist and GitHub tree URLs', () => {
  assert.equal(validateAdminTheme(''), 'builtin');
  assert.equal(validateAdminTheme('builtin'), 'builtin');
  assert.equal(validateAdminTheme('emerald-light'), 'emerald-light');
  assert.equal(validateAdminTheme('EMERALD-LIGHT'), 'emerald-light');
  assert.equal(validateAdminTheme('follow'), 'follow');
  assert.equal(
    validateAdminTheme('https://github.com/acme/theme-demo/tree/abcdef1234567890abcdef1234567890abcdef12'),
    'https://github.com/acme/theme-demo/tree/abcdef1234567890abcdef1234567890abcdef12'
  );
  assert.equal(validateAdminTheme('https://evil.example.com/admin.css'), null);
  assert.equal(validateAdminTheme('javascript:alert(1)'), null);
  assert.equal(validateAdminTheme('https://github.com/acme/repo/blob/main/admin.css'), null);
  assert.equal(normalizeAdminTheme('invalid-theme-value'), 'builtin');
});

test('isAdminThemeBypassRequested detects both query string and hash query emergency bypass', () => {
  assert.equal(isAdminThemeBypassRequested({ search: '?adminTheme=builtin', hash: '#/admin' }), true);
  assert.equal(isAdminThemeBypassRequested({ search: '', hash: '#/admin?adminTheme=builtin' }), true);
  assert.equal(isAdminThemeBypassRequested({ search: '?foo=bar', hash: '#/admin?tab=settings' }), false);
});

test('Dual-track admin theme: save_admin_theme, /api/config, /admin/theme.css proxy/fallback, and HTML isolation', async () => {
  clearAllCaches(db);
  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
  await saveAppearanceOptions(db, { site_title: 'Theme Test Panel', display_mode: 'ring' });

  // Login as admin
  const loginRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', username: 'admin', password: env.API_SECRET })
  }), env, { waitUntil() {} });
  assert.equal(loginRes.status, 200);
  const adminJwt = (await loginRes.json()).token;

  // 1. Switch admin theme to built-in emerald-light via save_admin_theme
  const saveEmerald = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'save_admin_theme', admin_theme: 'emerald-light' })
  }), env, { waitUntil() {} });
  assert.equal(saveEmerald.status, 200);
  const saveEmeraldJson = await saveEmerald.json();
  assert.equal(saveEmeraldJson.admin_theme, 'emerald-light');

  // Verify /api/config exposes emerald-light and preserves existing site_title
  const cfgRes1 = await worker.fetch(new Request(`${ORIGIN}/api/config`), env, { waitUntil() {} });
  const cfg1 = await cfgRes1.json();
  assert.equal(cfg1.admin_theme, 'emerald-light');
  assert.equal(cfg1.admin_theme_css_active, false);
  assert.equal(cfg1.site_title, 'Theme Test Panel');

  // Verify /admin/theme.css returns safe builtin comment (not external CSS)
  const cssBuiltin = await worker.fetch(new Request(`${ORIGIN}/admin/theme.css`), env, { waitUntil() {} });
  assert.equal(cssBuiltin.status, 200);
  assert.match(cssBuiltin.headers.get('Content-Type') || '', /text\/css/);
  assert.equal(cssBuiltin.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(await cssBuiltin.text(), /builtin admin theme/);

  // 2. Reject invalid admin_theme with 400
  const badSave = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ action: 'save_admin_theme', admin_theme: 'https://evil.com/x' })
  }), env, { waitUntil() {} });
  assert.equal(badSave.status, 400);

  // 3. Configure external theme repo with admin.css and test follow + explicit URL + 404 fallback
  const themeWithAdminCss = 'https://github.com/acme/emerald-pro/tree/0123456789abcdef0123456789abcdef01234567';
  const themeWithoutAdminCss = 'https://github.com/acme/visitor-only/tree/fedcba9876543210fedcba9876543210fedcba98';
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/acme/emerald-pro/') && s.endsWith('/admin.css')) {
      return new Response('body.admin-theme-external { --accent-green: #059669; }', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' }
      });
    }
    if (s.includes('/acme/emerald-pro/') && s.endsWith('/index.html')) {
      return new Response('<!DOCTYPE html><html><head><title>Visitor</title></head><body>Visitor Theme</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      });
    }
    if (s.includes('/acme/visitor-only/') && s.endsWith('/admin.css')) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    await saveSiteOptions(db, { theme_url: themeWithAdminCss });
    await saveAppearanceOptions(db, { admin_theme: 'follow' });

    // /admin/theme.css proxies pure CSS with forced text/css + nosniff
    const cssExt = await worker.fetch(new Request(`${ORIGIN}/admin/theme.css`), env, { waitUntil() {} });
    assert.equal(cssExt.status, 200);
    assert.match(cssExt.headers.get('Content-Type') || '', /text\/css/);
    assert.equal(cssExt.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(cssExt.headers.get('X-CFSM-Admin-Theme-External'), '1');
    assert.match(await cssExt.text(), /#059669/);

    // GET /admin injects /admin/theme.css link
    const adminHtmlRes = await worker.fetch(new Request(`${ORIGIN}/admin`), env, { waitUntil() {} });
    assert.equal(adminHtmlRes.status, 200);
    const adminHtml = await adminHtmlRes.text();
    assert.match(adminHtml, /id="cfsm-external-admin-theme"/);
    assert.match(adminHtml, /href="\/admin\/theme\.css\?v=0123456789ab"/);

    // Emergency fallback GET /admin?adminTheme=builtin skips external CSS link
    const bypassHtmlRes = await worker.fetch(new Request(`${ORIGIN}/admin?adminTheme=builtin`), env, { waitUntil() {} });
    const bypassHtml = await bypassHtmlRes.text();
    assert.doesNotMatch(bypassHtml, /cfsm-external-admin-theme/);

    // Visitor GET / NEVER injects /admin/theme.css
    const visitorHtmlRes = await worker.fetch(new Request(`${ORIGIN}/`), env, { waitUntil() {} });
    const visitorHtml = await visitorHtmlRes.text();
    assert.match(visitorHtml, /Visitor Theme/);
    assert.doesNotMatch(visitorHtml, /cfsm-external-admin-theme/);

    // Explicit external admin_theme masks raw URL as 'external' for anonymous /api/config, reveals for admin
    await saveAppearanceOptions(db, { admin_theme: themeWithoutAdminCss });
    const anonCfg = await (await worker.fetch(new Request(`${ORIGIN}/api/config`), env, { waitUntil() {} })).json();
    assert.equal(anonCfg.admin_theme, 'external');
    assert.equal(anonCfg.admin_theme_css_active, true);

    const authedCfg = await (await worker.fetch(new Request(`${ORIGIN}/api/config`, {
      headers: { Authorization: `Bearer ${adminJwt}` }
    }), env, { waitUntil() {} })).json();
    assert.equal(authedCfg.admin_theme, themeWithoutAdminCss);

    // Missing admin.css upstream returns graceful 200 CSS fallback
    const cssFallback = await worker.fetch(new Request(`${ORIGIN}/admin/theme.css`), env, { waitUntil() {} });
    assert.equal(cssFallback.status, 200);
    assert.equal(cssFallback.headers.get('X-CFSM-Admin-Theme-Fallback'), '1');
    assert.match(await cssFallback.text(), /falling back to builtin admin theme/);

    // Preview URL requires admin auth
    const previewUnauth = await worker.fetch(
      new Request(`${ORIGIN}/admin/theme.css?preview_url=${encodeURIComponent(themeWithAdminCss)}`),
      env,
      { waitUntil() {} }
    );
    assert.equal(previewUnauth.status, 401);

    const previewAuthed = await worker.fetch(
      new Request(`${ORIGIN}/admin/theme.css?preview_url=${encodeURIComponent(themeWithAdminCss)}`, {
        headers: { Authorization: `Bearer ${adminJwt}` }
      }),
      env,
      { waitUntil() {} }
    );
    assert.equal(previewAuthed.status, 200);
    assert.match(await previewAuthed.text(), /#059669/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
