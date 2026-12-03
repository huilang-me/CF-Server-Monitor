import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import { saveAppearanceOptions, saveSiteOptions } from '../src/utils/settings.js';
import { createApiToken, clearHarnessCaches } from '../src/services/harnessStorage.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    ASSETS_DB: 'api-v1-assets-test-db'
  }
});

const db = await miniflare.getD1Database('ASSETS_DB');

after(async () => {
  await miniflare.dispose();
});

function createEnv(database = db, doHook = null) {
  return {
    API_SECRET: 'agent_secret_xyz',
    DB: database,
    ...(doHook ? {
      METRICS_BROADCASTER: {
        idFromName: () => 'global',
        get: () => ({ fetch: doHook })
      }
    } : {})
  };
}

async function apiV1(env, token, method, path, body = undefined) {
  const res = await worker.fetch(new Request(`https://monitor.example.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }), env, { waitUntil(p) { return p; } });
  return { status: res.status, json: await res.json() };
}

test('full server lifecycle: one-shot create, safe partial PATCH, DO skip on metadata-only edit, public privacy, batch ops, and backup round-trip', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  let doPushCalls = 0;
  const env = createEnv(db, async () => {
    doPushCalls++;
    return new Response(JSON.stringify({ ok: true }));
  });

  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
  await saveSiteOptions(db, { is_public: 'true', ua: 'custom-probe-ua/1.0' });
  await saveAppearanceOptions(db, {
    site_title: 'Initial Title',
    display_mode: 'ring',
    theme_options: { accent: 'emerald' }
  });

  const { token } = await createApiToken(db, { name: 'Ops Harness', scope: 'full' });

  // 1. One-shot server creation with billing + CMDB asset_meta + probe install command
  const created = await apiV1(env, token, 'POST', '/api/v1/servers', {
    name: 'Tokyo Edge 01',
    server_group: 'Asia',
    region: 'jp',
    tags: ['prod', 'edge'],
    note: 'Primary JP gateway',
    price: '36.00',
    currency: '$',
    billing_cycle: 'year',
    expire_date: '2027-06-01',
    traffic_limit: '2000',
    custom_ct: 'ct.tz.example.com',
    asset_meta: {
      provider: 'DMIT',
      instance_id: 'dmit-tyo-01',
      ssh_alias: 'tyo-edge-01',
      ssh_host: '198.51.100.25',
      ssh_port: 22022,
      ssh_user: 'root',
      panel_url: 'https://panel.dmit.io/instance/1',
      renewal_url: 'https://billing.dmit.io/renew/1',
      purpose: 'Anycast ingress',
      extra: { asn: 54574, tier: 'premium' }
    },
    include_install_command: true,
    install_options: { target_os: 'linux' }
  });

  assert.equal(created.status, 201);
  const srv1 = created.json.data.server;
  assert.equal(srv1.name, 'Tokyo Edge 01');
  assert.equal(srv1.region, 'JP');
  assert.equal(srv1.price, '36.00');
  assert.equal(srv1.currency, '$');
  assert.equal(srv1.billing_cycle, 'year');
  assert.equal(srv1.asset_meta.provider, 'DMIT');
  assert.equal(srv1.asset_meta.ssh_port, 22022);
  assert.deepEqual(srv1.asset_meta.extra, { asn: 54574, tier: 'premium' });
  assert.match(created.json.data.install_command.command, new RegExp(`-id=${srv1.id}`));
  assert.match(created.json.data.install_command.command, /-ua='custom-probe-ua\/1\.0'/);

  // 2. Partial PATCH of metadata/tags MUST NOT wipe omitted fields and MUST NOT wake Durable Object!
  doPushCalls = 0;
  const patched = await apiV1(env, token, 'PATCH', `/api/v1/servers/${srv1.id}`, {
    add_tags: ['k3s'],
    asset_meta: {
      purpose: 'Anycast + K3s',
      extra: { k3s_role: 'server', tier: null } // null deletes key "tier" while keeping "asn"!
    }
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.data.name, 'Tokyo Edge 01');
  assert.equal(patched.json.data.price, '36.00');
  assert.equal(patched.json.data.expire_date, '2027-06-01');
  assert.equal(patched.json.data.custom_ct, 'ct.tz.example.com');
  assert.equal(patched.json.data.tags, 'prod,edge,k3s');
  assert.equal(patched.json.data.asset_meta.provider, 'DMIT');
  assert.equal(patched.json.data.asset_meta.ssh_port, 22022);
  assert.equal(patched.json.data.asset_meta.purpose, 'Anycast + K3s');
  assert.deepEqual(patched.json.data.asset_meta.extra, { asn: 54574, k3s_role: 'server' });
  assert.equal(doPushCalls, 0, 'Non-agent metadata patch should not wake MetricsBroadcaster DO');

  // Patching an actual agent-facing field (report_interval) SHOULD notify DO
  const agentPatched = await apiV1(env, token, 'PATCH', `/api/v1/servers/${srv1.id}`, {
    report_interval: 120
  });
  assert.equal(agentPatched.status, 200);
  assert.equal(agentPatched.json.data.report_interval, 120);
  assert.ok(doPushCalls >= 1, 'Agent interval change should notify MetricsBroadcaster DO');

  // 3. Public /api/servers and /api/server NEVER expose asset_meta or note!
  const pubListRes = await worker.fetch(new Request('https://monitor.example.com/api/servers'), env, { waitUntil() {} });
  assert.equal(pubListRes.status, 200);
  const pubList = await pubListRes.json();
  assert.equal(pubList.servers.length, 1);
  assert.equal(pubList.servers[0].asset_meta, undefined);
  assert.equal(pubList.servers[0].note, undefined);

  const pubDetailRes = await worker.fetch(new Request(`https://monitor.example.com/api/server?id=${srv1.id}`), env, { waitUntil() {} });
  const pubDetail = await pubDetailRes.json();
  assert.equal(pubDetail.asset_meta, undefined);
  assert.equal(pubDetail.note, undefined);

  // 4. Create second server, test overview billing calculation, search/filter, batch-patch, and order
  const created2 = await apiV1(env, token, 'POST', '/api/v1/servers', {
    name: 'Frankfurt Worker 02',
    server_group: 'Europe',
    region: 'DE',
    price: '10.00',
    currency: '$',
    billing_cycle: 'month',
    asset_meta: { provider: 'Hetzner', ssh_alias: 'fra-02' }
  });
  const srv2 = created2.json.data.server;

  const overview = await apiV1(env, token, 'GET', '/api/v1/overview');
  assert.equal(overview.status, 200);
  assert.equal(overview.json.data.counts.total, 2);
  // $36/year ($3/mo) + $10/month = $13.00/mo, $156.00/yr
  assert.deepEqual(overview.json.data.billing_by_currency.$, {
    server_count: 2,
    monthly_cost: 13,
    annual_cost: 156
  });

  const filtered = await apiV1(env, token, 'GET', '/api/v1/servers?provider=dmit&compact=true');
  assert.equal(filtered.json.data.total, 1);
  assert.equal(filtered.json.data.servers[0].id, srv1.id);
  assert.equal(filtered.json.data.servers[0].asset_meta.ssh_alias, 'tyo-edge-01');

  const batchPatched = await apiV1(env, token, 'POST', '/api/v1/servers/batch-patch', {
    ids: [srv1.id, srv2.id],
    add_tags: ['monitored'],
    asset_meta: { ssh_user: 'debian' }
  });
  assert.equal(batchPatched.json.data.updated_count, 2);

  const reordered = await apiV1(env, token, 'PUT', '/api/v1/servers/order', {
    ids: [srv2.id, srv1.id]
  });
  assert.deepEqual(reordered.json.data.ordered_ids, [srv2.id, srv1.id]);

  // 5. Partial settings PATCH preserves omitted appearance fields
  const settingsPatch = await apiV1(env, token, 'PATCH', '/api/v1/settings', {
    site_title: 'Updated Ops Dashboard'
  });
  assert.equal(settingsPatch.status, 200);
  assert.equal(settingsPatch.json.data.settings.site_title, 'Updated Ops Dashboard');
  assert.equal(settingsPatch.json.data.settings.display_mode, 'ring');
  assert.deepEqual(settingsPatch.json.data.settings.theme_options, { accent: 'emerald' });

  // 6. Export backup, wipe servers + asset_meta, and restore via /api/v1/backup/import
  const exported = await apiV1(env, token, 'GET', '/api/v1/backup/export');
  assert.equal(exported.status, 200);
  assert.equal(exported.json.data.servers.length, 2);
  assert.equal(exported.json.data.asset_meta[srv1.id].ssh_user, 'debian');

  const batchDelForRestore = await apiV1(env, token, 'POST', '/api/v1/servers/batch-delete', {
    ids: [srv1.id, srv2.id],
    confirm: true
  });
  assert.equal(batchDelForRestore.status, 200);
  assert.equal(batchDelForRestore.json.data.deleted_count, 2);

  const imported = await apiV1(env, token, 'POST', '/api/v1/backup/import', exported.json.data);
  assert.equal(imported.status, 200);
  assert.equal(imported.json.data.imported, 2);
  assert.equal(imported.json.data.asset_meta_imported, 2);

  const restoredSrv1 = await apiV1(env, token, 'GET', `/api/v1/servers/${srv1.id}`);
  assert.equal(restoredSrv1.json.data.asset_meta.provider, 'DMIT');
  assert.equal(restoredSrv1.json.data.asset_meta.ssh_user, 'debian');

  // 7. Destructive operations require confirm=true
  const delNoConfirm = await apiV1(env, token, 'DELETE', `/api/v1/servers/${srv2.id}`);
  assert.equal(delNoConfirm.status, 400);
  assert.equal(delNoConfirm.json.error.code, 'confirmation_required');

  const delOk = await apiV1(env, token, 'DELETE', `/api/v1/servers/${srv2.id}?confirm=true`);
  assert.equal(delOk.status, 200);

  const clearNoConfirm = await apiV1(env, token, 'POST', '/api/v1/maintenance/clear-history', {});
  assert.equal(clearNoConfirm.status, 400);

  const clearOk = await apiV1(env, token, 'POST', '/api/v1/maintenance/clear-history', { confirm: true });
  assert.equal(clearOk.status, 200);

  // 8. Audit logs captured all mutating actions
  const logs = await apiV1(env, token, 'GET', '/api/v1/audit-logs?limit=20');
  assert.equal(logs.status, 200);
  assert.ok(logs.json.data.count >= 6);
  assert.equal(logs.json.data.logs[0].action, 'maintenance.clear_history');
});
