import test from 'node:test';
import assert from 'node:assert/strict';
import { generateToken, APP_PASSWORD_HEADER } from '../src/middleware/auth.js';
import { handleServerAPI, handleServersAPI } from '../src/handlers/dashboard.js';
import { clearLatestMetricsCache, clearServerDetailCache, clearServersListCache } from '../src/utils/cache.js';

const normalizeSql = (sql) => String(sql).replace(/\s+/g, ' ').trim();

function createMockDb(serverRow, metricsRow) {
  return {
    prepare(sql) {
      const text = normalizeSql(sql);
      const stmt = {
        sql: text,
        args: [],
        bind(...values) {
          stmt.args = values;
          return stmt;
        },
        async first() {
          if (/^SELECT \* FROM servers WHERE id = \?$/.test(text)) {
            return stmt.args[0] === serverRow.id ? { ...serverRow } : null;
          }
          if (/FROM metrics_history/.test(text)) {
            return { ...metricsRow };
          }
          return null;
        },
        async all() {
          if (/^SELECT \* FROM servers ORDER BY sort_order ASC$/.test(text)) {
            return { results: [{ ...serverRow }] };
          }
          if (/FROM metrics_history/.test(text)) {
            return { results: [{ ...metricsRow }] };
          }
          return { results: [] };
        },
        async run() {
          return { success: true };
        }
      };
      return stmt;
    },
    async batch(statements) {
      return Promise.all(statements.map(s => s.all()));
    }
  };
}

const SERVER_ROW = {
  id: 'srv-ip-test',
  name: 'IP-Test-Node',
  server_group: 'Default',
  region: 'HK',
  interface: 'eth0',
  sort_order: 0,
  history_partition_id: 1,
  timestamp: Date.now() - 100000,
  traffic_limit: 0,
  reset_day: 1,
  collect_interval: 1,
  report_interval: 60,
  ping_mode: 'tcp',
  is_hidden: 0
};

const METRICS_ROW = {
  server_id: 'srv-ip-test',
  timestamp: Date.now() - 2000,
  cpu: 12,
  ram_total: 4096,
  ram_used: 1024,
  disk_total: 40960,
  disk_used: 8192,
  ip_v4: '203.0.113.42',
  ip_v6: '2001:db8::42'
};

test('dashboard API redacts real IP for guests and app-password viewers, exposes ip_v4_address/ip_v6_address for logged-in admin while keeping ip_v4/ip_v6 as 0/1', async () => {
  clearServersListCache();
  clearServerDetailCache();
  clearLatestMetricsCache();

  const env = { DB: createMockDb(SERVER_ROW, METRICS_ROW) };
  const sys = {
    is_public: 'true',
    jwt_secret: 'unit-test-secret-0123456789abcdef',
    app_password: 'app-pass-0123456789',
    show_three_net_details: 'false'
  };

  // 1. Anonymous guest: only 0/1 reachability, NO real IP fields
  const guestRes = await handleServersAPI(new Request('https://example.com/api/servers'), env, sys);
  const guestJson = await guestRes.json();
  const guestSrv = guestJson.servers[0];
  assert.equal(guestSrv.ip_v4, '1');
  assert.equal(guestSrv.ip_v6, '1');
  assert.equal(guestSrv.ip_v4_address, undefined);
  assert.equal(guestSrv.ip_v6_address, undefined);

  // 2. App-password viewer (not admin): still redacted
  const appRes = await handleServersAPI(
    new Request('https://example.com/api/servers', { headers: { [APP_PASSWORD_HEADER]: sys.app_password } }),
    env,
    sys
  );
  const appSrv = (await appRes.json()).servers[0];
  assert.equal(appSrv.ip_v4, '1');
  assert.equal(appSrv.ip_v4_address, undefined);
  assert.equal(appSrv.ip_v6_address, undefined);

  // 3. Authenticated admin JWT: keeps ip_v4/ip_v6 as '1' (backward compatible) AND attaches real ip_v4_address / ip_v6_address
  const jwt = await generateToken(env, sys);
  const adminRes = await handleServersAPI(
    new Request('https://example.com/api/servers', { headers: { Authorization: `Bearer ${jwt}` } }),
    env,
    sys
  );
  const adminSrv = (await adminRes.json()).servers[0];
  assert.equal(adminSrv.ip_v4, '1');
  assert.equal(adminSrv.ip_v6, '1');
  assert.equal(adminSrv.ip_v4_address, '203.0.113.42');
  assert.equal(adminSrv.ip_v6_address, '2001:db8::42');

  // 4. Single /api/server detail endpoint behaves identically
  const detailGuest = await (await handleServerAPI(new Request('https://example.com/api/server?id=srv-ip-test'), env, sys)).json();
  assert.equal(detailGuest.ip_v4, '1');
  assert.equal(detailGuest.ip_v4_address, undefined);

  const detailAdmin = await (await handleServerAPI(
    new Request('https://example.com/api/server?id=srv-ip-test', { headers: { Authorization: `Bearer ${jwt}` } }),
    env,
    sys
  )).json();
  assert.equal(detailAdmin.ip_v4, '1');
  assert.equal(detailAdmin.ip_v4_address, '203.0.113.42');
  assert.equal(detailAdmin.ip_v6_address, '2001:db8::42');
});
