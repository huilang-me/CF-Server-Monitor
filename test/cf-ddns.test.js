import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import { SETTINGS_EXCLUDED_FIELDS, saveSiteOptions } from '../src/utils/settings.js';
import {
  clearHarnessCaches,
  createApiToken,
  getServerDdnsConfig,
  upsertServerDdnsConfig
} from '../src/services/harnessStorage.js';
import {
  buildDdnsComment,
  clearDdnsRuntimeCaches,
  maybeAutoSyncServerDdns,
  resolveDdnsToken,
  syncServerDdns
} from '../src/services/ddnsService.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    DDNS_DB: 'cf-ddns-test-db'
  }
});

const db = await miniflare.getD1Database('DDNS_DB');

after(async () => {
  await miniflare.dispose();
});

const ORIGIN = 'https://monitor.example.com';
const env = {
  API_SECRET: 'ddns_secret_2026',
  API_USER_NAME: 'admin',
  DB: db
};

function createCloudflareMock() {
  const zones = [
    { id: 'zone_example_net', name: 'example.net', status: 'active' },
    { id: 'zone_example_com', name: 'example.com', status: 'active' }
  ];
  const records = new Map(); // `${type}:${name}` -> record
  const calls = [];
  let seq = 1;

  const mockFetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname !== 'api.cloudflare.com') {
      throw new Error(`Unexpected external fetch: ${url}`);
    }
    const method = (init.method || 'GET').toUpperCase();
    const auth = init.headers?.Authorization || init.headers?.authorization || '';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: `${u.pathname}${u.search}`, auth, body });

    if (auth !== 'Bearer cf_valid_dns_token' && auth !== 'Bearer cf_reused_token') {
      return new Response(JSON.stringify({
        success: false,
        errors: [{ code: 10000, message: 'Authentication error' }]
      }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }

    if (method === 'GET' && u.pathname === '/client/v4/zones') {
      const nameFilter = u.searchParams.get('name');
      const matched = nameFilter ? zones.filter(z => z.name === nameFilter) : zones;
      return new Response(JSON.stringify({ success: true, result: matched }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const singleZoneMatch = u.pathname.match(/^\/client\/v4\/zones\/([^/]+)$/);
    if (method === 'GET' && singleZoneMatch) {
      const found = zones.find(z => z.id === singleZoneMatch[1]);
      if (!found) {
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'Zone not found' }] }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ success: true, result: found }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const listRecordsMatch = u.pathname.match(/^\/client\/v4\/zones\/([^/]+)\/dns_records$/);
    if (method === 'GET' && listRecordsMatch) {
      const type = u.searchParams.get('type');
      const name = u.searchParams.get('name');
      const result = [];
      for (const rec of records.values()) {
        if ((!type || rec.type === type) && (!name || rec.name === name)) {
          result.push(rec);
        }
      }
      return new Response(JSON.stringify({ success: true, result }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (method === 'POST' && listRecordsMatch) {
      const rec = {
        id: `rec_${seq++}`,
        type: body.type,
        name: body.name,
        content: body.content,
        ttl: body.ttl,
        proxied: Boolean(body.proxied),
        comment: body.comment || ''
      };
      records.set(`${rec.type}:${rec.name}`, rec);
      return new Response(JSON.stringify({ success: true, result: rec }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const updateRecordMatch = u.pathname.match(/^\/client\/v4\/zones\/([^/]+)\/dns_records\/([^/]+)$/);
    if (method === 'PUT' && updateRecordMatch) {
      const recId = updateRecordMatch[2];
      const rec = {
        id: recId,
        type: body.type,
        name: body.name,
        content: body.content,
        ttl: body.ttl,
        proxied: Boolean(body.proxied),
        comment: body.comment || ''
      };
      records.set(`${rec.type}:${rec.name}`, rec);
      return new Response(JSON.stringify({ success: true, result: rec }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ success: false, errors: [{ message: `Unhandled route ${method} ${u.pathname}` }] }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  return { mockFetch, records, calls };
}

test('buildDdnsComment formats exact auto/manual #CFSM comments in configured timezone', () => {
  // 2026-04-06T06:25:09Z == 2026-04-06 14:25:09 in Asia/Shanghai (UTC+8)
  const fixedMs = Date.UTC(2026, 3, 6, 6, 25, 9);
  assert.equal(
    buildDdnsComment('auto', 'Asia/Shanghai', fixedMs),
    '#CFSM 自动修改,于[2026-04-06 14:25:09]'
  );
  assert.equal(
    buildDdnsComment('manual', 'Asia/Shanghai', fixedMs),
    '#CFSM 手动修改,于[2026-04-06 14:25:09]'
  );
  assert.equal(
    buildDdnsComment('manual', 'UTC', fixedMs),
    '#CFSM 手动修改,于[2026-04-06 06:25:09]'
  );
});

test('resolveDdnsToken prefers dedicated token and falls back automatically to unified cloudflare_token', () => {
  assert.equal(
    resolveDdnsToken({ cf_dns_token: 'dns_tok', cloudflare_token: 'cf_tok', cf_dns_reuse_cf_token: 'true' }),
    'dns_tok'
  );
  assert.equal(
    resolveDdnsToken({ cf_dns_token: '', cloudflare_token: 'cf_tok', cf_dns_reuse_cf_token: 'true' }),
    'cf_tok'
  );
  assert.equal(
    resolveDdnsToken({ cf_dns_token: '', cloudflare_token: 'cf_tok', cf_dns_reuse_cf_token: 'false' }),
    'cf_tok'
  );
  assert.equal(
    resolveDdnsToken({ cf_dns_token: '', cloudflare_token: '' }),
    ''
  );
  assert.ok(SETTINGS_EXCLUDED_FIELDS.includes('cf_dns_token'));
});

test('Multi-FQDN DDNS supports comma/newline/array domains across multiple Cloudflare zones and defaults to both (A+AAAA)', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  clearDdnsRuntimeCaches();
  const { mockFetch, records } = createCloudflareMock();
  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
  await saveSiteOptions(db, {
    cf_dns_enabled: 'true',
    cloudflare_token: 'cf_reused_token',
    cf_dns_token: '',
    cf_dns_notify: 'false',
    notification_timezone: 'Asia/Shanghai'
  });

  const serverId = '22222222-2222-4222-8222-222222222201';
  const saved = await upsertServerDdnsConfig(db, serverId, {
    enabled: true,
    domain: 'jp1.example.net, edge-jp.example.net\nalt.example.com'
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.config.domain, 'jp1.example.net,edge-jp.example.net,alt.example.com');
  assert.deepEqual(saved.config.domains, ['jp1.example.net', 'edge-jp.example.net', 'alt.example.com']);
  assert.equal(saved.config.record_types, 'both');

  const syncRes = await syncServerDdns(env, { id: serverId, name: 'Multi-FQDN Node' }, saved.config, {
    trigger: 'manual',
    force: true,
    currentIpv4: '198.51.100.77',
    currentIpv6: '2001:db8::77',
    fetchImpl: mockFetch
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.records.length, 6);
  assert.deepEqual(syncRes.zone_ids.sort(), ['zone_example_com', 'zone_example_net']);
  assert.equal(records.get('A:jp1.example.net').content, '198.51.100.77');
  assert.equal(records.get('AAAA:jp1.example.net').content, '2001:db8::77');
  assert.equal(records.get('A:edge-jp.example.net').content, '198.51.100.77');
  assert.equal(records.get('AAAA:alt.example.com').content, '2001:db8::77');
});

test('End-to-end DDNS lifecycle: auto sync on /update, cooldown, manual sync, REST v1, MCP, and token masking', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);
  clearDdnsRuntimeCaches();

  const { mockFetch, records, calls } = createCloudflareMock();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;

  try {
    await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)').run();
    const { token: fullToken } = await createApiToken(db, { name: 'DDNS Full', scope: 'full' });
    const { token: readToken } = await createApiToken(db, { name: 'DDNS Read', scope: 'read' });

    // 1. Configure site settings with DDNS enabled + Asia/Shanghai timezone
    await saveSiteOptions(db, {
      cf_dns_enabled: 'true',
      cf_dns_token: 'cf_valid_dns_token',
      cf_dns_reuse_cf_token: 'true',
      cf_dns_zone_id: '',
      cf_dns_notify: 'false',
      notification_timezone: 'Asia/Shanghai'
    });

    // 1b. Admin login + ddns_test / ddns_list
    const loginRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', username: 'admin', password: env.API_SECRET })
    }), env, { waitUntil() {} });
    assert.equal(loginRes.status, 200);
    const adminJwt = (await loginRes.json()).token;

    const ddnsTestRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJwt}`
      },
      body: JSON.stringify({ action: 'ddns_test' })
    }), env, { waitUntil() {} });
    assert.equal(ddnsTestRes.status, 200);
    const ddnsTestJson = await ddnsTestRes.json();
    assert.equal(ddnsTestJson.success, true);
    assert.equal(ddnsTestJson.zones[0].name, 'example.net');

    // 2. Verify cf_dns_token is masked in GET /api/v1/settings
    const settingsRes = await worker.fetch(new Request(`${ORIGIN}/api/v1/settings`, {
      headers: { Authorization: `Bearer ${readToken}` }
    }), env, { waitUntil() {} });
    assert.equal(settingsRes.status, 200);
    const settingsJson = await settingsRes.json();
    assert.equal(settingsJson.data.settings.cf_dns_token, '***configured***');
    assert.equal(settingsJson.data.settings.cf_dns_enabled, 'true');

    // 3. Create a server via REST API v1
    const createRes = await worker.fetch(new Request(`${ORIGIN}/api/v1/servers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fullToken}`
      },
      body: JSON.stringify({ name: 'JP Edge 01', region: 'JP' })
    }), env, { waitUntil() {} });
    assert.equal(createRes.status, 201);
    const serverId = (await createRes.json()).data.server.id;

    // 4. Reject invalid DDNS domain & missing domain when enabled
    const badDomain = await upsertServerDdnsConfig(db, serverId, { enabled: true, domain: 'not a domain' });
    assert.equal(badDomain.ok, false);
    assert.equal(badDomain.error, 'invalidDdnsDomain');

    const missingDomain = await upsertServerDdnsConfig(db, serverId, { enabled: true, domain: '' });
    assert.equal(missingDomain.ok, false);
    assert.equal(missingDomain.error, 'ddnsDomainRequired');

    // 5. Configure DDNS via REST API v1 (A + AAAA)
    const cfgRes = await worker.fetch(new Request(`${ORIGIN}/api/v1/servers/${serverId}/ddns`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fullToken}`
      },
      body: JSON.stringify({
        enabled: true,
        domain: 'jp1.example.net',
        record_types: 'both',
        proxied: false,
        ttl: 300
      })
    }), env, { waitUntil() {} });
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.data.config.domain, 'jp1.example.net');
    assert.equal(cfgBody.data.config.record_types, 'both');

    // 6. Simulate probe /update reporting new IPv4 + IPv6 -> triggers auto-sync via waitUntil
    const backgroundTasks = [];
    const updateRes = await worker.fetch(new Request(`${ORIGIN}/update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        id: serverId,
        secret: env.API_SECRET,
        metrics: {
          ip_v4: '203.0.113.10',
          ip_v6: '2001:db8::10',
          cpu_usage: 12.5,
          mem_used: 512,
          mem_total: 2048
        }
      })
    }), env, {
      waitUntil(promise) {
        backgroundTasks.push(Promise.resolve(promise));
      }
    });
    assert.equal(updateRes.status, 200);
    await Promise.all(backgroundTasks);

    // Verify Cloudflare POST created A and AAAA with auto comment format
    const aRec = records.get('A:jp1.example.net');
    const aaaaRec = records.get('AAAA:jp1.example.net');
    assert.ok(aRec);
    assert.ok(aaaaRec);
    assert.equal(aRec.content, '203.0.113.10');
    assert.equal(aaaaRec.content, '2001:db8::10');
    assert.equal(aRec.ttl, 300);
    assert.match(aRec.comment, /^#CFSM 自动修改,于\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\]$/);
    assert.match(aaaaRec.comment, /^#CFSM 自动修改,于\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\]$/);

    // Verify persisted state in D1
    const persisted = await getServerDdnsConfig(db, serverId);
    assert.equal(persisted.last_synced_ipv4, '203.0.113.10');
    assert.equal(persisted.last_synced_ipv6, '2001:db8::10');
    assert.equal(persisted.last_trigger, 'auto');
    assert.equal(persisted.last_status, 'ok');

    // Verify admin list action directly attaches cached ddns state onto each server item
    const adminListRes = await worker.fetch(new Request(`${ORIGIN}/admin/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify({ action: 'list', refresh: true })
    }), env, { waitUntil() {} });
    assert.equal(adminListRes.status, 200);
    const adminListJson = await adminListRes.json();
    const listedServer = adminListJson.servers.find(s => s.id === serverId);
    assert.ok(listedServer?.ddns);
    assert.equal(listedServer.ddns.enabled, true);
    assert.equal(listedServer.ddns.domain, 'jp1.example.net');
    assert.equal(listedServer.ddns.last_synced_ipv4, '203.0.113.10');
    assert.equal(listedServer.ddns.ip_drifted, false);

    // 7. Cooldown prevents immediate second auto-sync within 60s
    const callsBeforeCooldown = calls.length;
    const cooldownSkip = await maybeAutoSyncServerDdns(
      env,
      { id: serverId, name: 'JP Edge 01' },
      { ip_v4: '203.0.113.99', ip_v6: '2001:db8::10' },
      { fetchImpl: mockFetch, now: Date.now() + 5_000 }
    );
    assert.equal(cooldownSkip, null);
    assert.equal(calls.length, callsBeforeCooldown);

    // 8. Manual sync after IP change uses PUT and writes "#CFSM 手动修改,于[...]" comment
    const manualRes = await syncServerDdns(env, { id: serverId, name: 'JP Edge 01' }, null, {
      trigger: 'manual',
      force: true,
      currentIpv4: '198.51.100.42',
      currentIpv6: '2001:db8::42',
      fetchImpl: mockFetch,
      now: Date.UTC(2026, 3, 6, 8, 30, 15)
    });
    assert.equal(manualRes.ok, true);
    assert.equal(manualRes.comment, '#CFSM 手动修改,于[2026-04-06 16:30:15]');
    assert.equal(records.get('A:jp1.example.net').content, '198.51.100.42');
    assert.equal(records.get('A:jp1.example.net').comment, '#CFSM 手动修改,于[2026-04-06 16:30:15]');
    assert.equal(records.get('AAAA:jp1.example.net').content, '2001:db8::42');

    // 9. MCP tools: read token can list DDNS, cannot configure/sync; full token can sync
    const mcpListRead = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${readToken}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'cfsm_list_ddns', arguments: {} }
      })
    }), env, { waitUntil() {} });
    assert.equal(mcpListRead.status, 200);
    const mcpListData = JSON.parse((await mcpListRead.json()).result.content[0].text);
    assert.equal(mcpListData.global_enabled, true);
    assert.equal(mcpListData.items.some(i => i.server_id === serverId && i.domain === 'jp1.example.net'), true);

    const mcpSyncFull = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fullToken}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'cfsm_sync_ddns', arguments: { server_id: serverId, force: true } }
      })
    }), env, { waitUntil() {} });
    assert.equal(mcpSyncFull.status, 200);
    const mcpSyncJson = await mcpSyncFull.json();
    assert.equal(mcpSyncJson.result.isError, undefined);

    // 10. Deleting server cleans up its DDNS row
    const delRes = await worker.fetch(new Request(`${ORIGIN}/api/v1/servers/${serverId}?confirm=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fullToken}` }
    }), env, { waitUntil() {} });
    assert.equal(delRes.status, 200);
    const afterDelete = await getServerDdnsConfig(db, serverId);
    assert.equal(afterDelete.domain, '');
    assert.equal(afterDelete.enabled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
