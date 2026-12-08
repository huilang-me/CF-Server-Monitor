import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import {
  buildCspHeader,
  normalizeFrameAncestorOrigin,
  parseFrameAncestorOrigins
} from '../src/utils/csp.js';
import {
  IMPORTABLE_APPEARANCE_FIELDS,
  saveAppearanceOptions,
  saveSiteOptions
} from '../src/utils/settings.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    FRAME_DB: 'frame-ancestors-test-db'
  }
});

const db = await miniflare.getD1Database('FRAME_DB');

after(async () => {
  await miniflare.dispose();
});

const ORIGIN = 'https://sm.example.com';
const BUILTIN_HTML = '<!DOCTYPE html><html><head><title>CFSM</title></head><body><div id="app"></div></body></html>';

const env = {
  API_SECRET: 'frame_admin_secret_2026',
  API_USER_NAME: 'admin',
  DB: db,
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === '/dashboard.html') {
        return new Response(BUILTIN_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('Not Found', { status: 404 });
    }
  }
};

test('normalizeFrameAncestorOrigin & parseFrameAncestorOrigins strictly validate trusted origins', () => {
  assert.equal(normalizeFrameAncestorOrigin('https://panel.example.com'), 'https://panel.example.com');
  assert.equal(normalizeFrameAncestorOrigin('https://panel.example.com/'), 'https://panel.example.com');
  assert.equal(normalizeFrameAncestorOrigin('http://localhost:5173'), 'http://localhost:5173');
  assert.equal(normalizeFrameAncestorOrigin('http://127.0.0.1:4173'), 'http://127.0.0.1:4173');

  // Reject wildcards, insecure remote HTTP, paths, query strings, credentials, and CSP injection
  assert.equal(normalizeFrameAncestorOrigin('*'), '');
  assert.equal(normalizeFrameAncestorOrigin('https://*.example.com'), '');
  assert.equal(normalizeFrameAncestorOrigin('http://panel.example.com'), '');
  assert.equal(normalizeFrameAncestorOrigin('https://panel.example.com/admin'), '');
  assert.equal(normalizeFrameAncestorOrigin('https://panel.example.com?a=1'), '');
  assert.equal(normalizeFrameAncestorOrigin('https://user:pass@panel.example.com'), '');
  assert.equal(normalizeFrameAncestorOrigin("https://panel.example.com; script-src 'unsafe-eval'"), '');

  assert.deepEqual(
    parseFrameAncestorOrigins('https://panel.example.com/, *, http://evil.com, https://panel.example.com, https://ops.example.com'),
    ['https://panel.example.com', 'https://ops.example.com']
  );

  assert.ok(buildCspHeader().includes("frame-ancestors 'none'"));
  assert.ok(
    buildCspHeader({ frameAncestors: ['https://panel.example.com'] }).includes(
      "frame-ancestors 'self' https://panel.example.com"
    )
  );
  assert.equal(IMPORTABLE_APPEARANCE_FIELDS.includes('csp_frame_ancestors'), false);
  assert.equal(IMPORTABLE_APPEARANCE_FIELDS.includes('csp_admin_frame_ancestors'), false);
});

test('Visitor and /admin paths enforce independent frame-ancestors policies and preserve settings on legacy saves', async () => {
  clearAllCaches(db);
  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
  await saveAppearanceOptions(db, { site_title: 'Embed Test' });

  // 1. Default: both visitor and /admin lock framing strictly
  let visitorRes = await worker.fetch(new Request(`${ORIGIN}/`), env, { waitUntil() {} });
  let adminRes = await worker.fetch(new Request(`${ORIGIN}/admin`), env, { waitUntil() {} });
  assert.equal(visitorRes.headers.get('X-Frame-Options'), 'DENY');
  assert.ok(visitorRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'none'"));
  assert.equal(adminRes.headers.get('X-Frame-Options'), 'DENY');
  assert.ok(adminRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'none'"));

  // Login to admin API
  const loginRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', username: 'admin', password: env.API_SECRET })
  }), env, { waitUntil() {} });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('Set-Cookie').split(';')[0];

  // 2. Allow visitor framing only for https://panel.example.com; keep /admin locked
  const saveRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      action: 'save_settings',
      settings: {
        password: env.API_SECRET,
        site_title: 'Embed Test',
        csp_frame_ancestors: 'https://panel.example.com, http://bad.example.com, *',
        csp_admin_frame_ancestors: ''
      }
    })
  }), env, { waitUntil() {} });
  assert.equal(saveRes.status, 200);

  visitorRes = await worker.fetch(new Request(`${ORIGIN}/`), env, { waitUntil() {} });
  adminRes = await worker.fetch(new Request(`${ORIGIN}/admin`), env, { waitUntil() {} });
  assert.equal(visitorRes.headers.get('X-Frame-Options'), null);
  assert.ok(visitorRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'self' https://panel.example.com"));
  assert.equal(adminRes.headers.get('X-Frame-Options'), 'DENY');
  assert.ok(adminRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'none'"));

  // Check /api/config exposes parsed allowlists for SPA guard
  const cfgRes = await worker.fetch(new Request(`${ORIGIN}/api/config`), env, { waitUntil() {} });
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.deepEqual(cfg.embed_allowed_origins, ['https://panel.example.com']);
  assert.deepEqual(cfg.admin_embed_allowed_origins, []);

  // 3. Legacy save without new fields must preserve existing csp_frame_ancestors
  const legacySave = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      action: 'save_settings',
      settings: {
        site_title: 'Embed Test Renamed'
      }
    })
  }), env, { waitUntil() {} });
  assert.equal(legacySave.status, 200);

  visitorRes = await worker.fetch(new Request(`${ORIGIN}/`), env, { waitUntil() {} });
  assert.ok(visitorRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'self' https://panel.example.com"));

  // 4. Explicitly allow a separate origin on /admin
  const adminAllowSave = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      action: 'save_settings',
      settings: {
        site_title: 'Embed Test Renamed',
        csp_frame_ancestors: 'https://panel.example.com',
        csp_admin_frame_ancestors: 'https://ops.example.com'
      }
    })
  }), env, { waitUntil() {} });
  assert.equal(adminAllowSave.status, 200);

  visitorRes = await worker.fetch(new Request(`${ORIGIN}/`), env, { waitUntil() {} });
  adminRes = await worker.fetch(new Request(`${ORIGIN}/admin`), env, { waitUntil() {} });
  assert.ok(visitorRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'self' https://panel.example.com"));
  assert.ok(!visitorRes.headers.get('Content-Security-Policy').includes('https://ops.example.com'));
  assert.equal(adminRes.headers.get('X-Frame-Options'), null);
  assert.ok(adminRes.headers.get('Content-Security-Policy').includes("frame-ancestors 'self' https://ops.example.com"));
  assert.ok(!adminRes.headers.get('Content-Security-Policy').includes('https://panel.example.com'));
});
