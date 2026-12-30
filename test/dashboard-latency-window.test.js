import assert from 'node:assert/strict';
import test from 'node:test';
import { Miniflare } from 'miniflare';

import { getDashboardLatencyHistory } from '../src/database/schema.js';
import { buildHistoryId } from '../src/database/indexOptimization.js';
import {
  DASHBOARD_LATENCY_WINDOW_HOURS,
  DASHBOARD_LATENCY_WINDOW_INTERVAL_MS,
  DASHBOARD_LATENCY_WINDOW_POINTS,
  DASHBOARD_LATENCY_WINDOW_BATCH_SIZE
} from '../src/utils/config.js';

function createMiniflare() {
  return new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("OK"); } }',
    d1Databases: { DB: 'dashboard-latency-window-test' }
  });
}

async function createHistoryTable(db) {
  await db.prepare(`
    CREATE TABLE metrics_history (
      id INTEGER PRIMARY KEY,
      timestamp INTEGER,
      ping_ct INTEGER,
      ping_cu INTEGER,
      ping_cm INTEGER,
      ping_bd INTEGER,
      loss_ct INTEGER,
      loss_cu INTEGER,
      loss_cm INTEGER,
      loss_bd INTEGER,
      ping_node_1 INTEGER DEFAULT 0,
      ping_node_2 INTEGER DEFAULT 0,
      ping_node_3 INTEGER DEFAULT 0,
      ping_node_4 INTEGER DEFAULT 0,
      loss_node_1 INTEGER DEFAULT NULL,
      loss_node_2 INTEGER DEFAULT NULL,
      loss_node_3 INTEGER DEFAULT NULL,
      loss_node_4 INTEGER DEFAULT NULL
    )
  `).run();
}

function latencyRow(partitionId, timestamp, value) {
  return `(${buildHistoryId(partitionId, timestamp)}, ${timestamp}, ${value}, ${value + 1}, ${value + 2}, ${value + 3}, ${value % 10}, ${(value + 1) % 10}, ${(value + 2) % 10}, ${(value + 3) % 10})`;
}

test('dashboard latency history samples two hours from D1 into 24 5-minute aligned points', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const partitionId = 1;
    const start = Date.UTC(2026, 6, 29, 0, 0, 0);
    const rows = [];
    for (let index = 0; index < 120; index++) {
      rows.push(latencyRow(partitionId, start + index * 60_000, 20 + index));
    }

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${rows.join(',')}
    `).run();

    const history = await getDashboardLatencyHistory(db, [{
      id: 'server-1',
      history_partition_id: partitionId,
      timestamp: start
    }], {
      now: start + 120 * 60_000,
      cache: false
    });

    const window = history.get('server-1');
    assert.equal(window.ping.length, 24);
    assert.equal(window.loss.length, 24);
    assert.equal(new Set(window.ping.map(point => point.ts)).size, 24);
    assert.equal(window.ping[0].ts, start);
    assert.equal(window.ping.at(-1).ts, start + 23 * DASHBOARD_LATENCY_WINDOW_INTERVAL_MS);
    assert.equal(window.ping.every(point => point.ts % DASHBOARD_LATENCY_WINDOW_INTERVAL_MS === 0), true);
    assert.equal(window.ping.every(point => point.ct >= 20), true);
    assert.equal(window.loss.every(point => point.ct >= 0 && point.ct <= 100), true);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency window config exposes the public contract', () => {
  assert.equal(DASHBOARD_LATENCY_WINDOW_POINTS, 24);
  assert.equal(DASHBOARD_LATENCY_WINDOW_HOURS, 2);
  assert.equal(DASHBOARD_LATENCY_WINDOW_INTERVAL_MS, 5 * 60 * 1000);
});

test('dashboard latency history aligns non-boundary timestamps to 5-minute clock buckets', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const partitionId = 9;
    const now = Date.UTC(2026, 6, 29, 14, 38, 17);
    const expectedStart = Date.UTC(2026, 6, 29, 12, 40, 0);
    const expectedEnd = Date.UTC(2026, 6, 29, 14, 35, 0);

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES
        ${latencyRow(partitionId, Date.UTC(2026, 6, 29, 12, 41, 30), 25)},
        ${latencyRow(partitionId, Date.UTC(2026, 6, 29, 14, 34, 59), 44)},
        ${latencyRow(partitionId, Date.UTC(2026, 6, 29, 14, 36, 12), 55)}
    `).run();

    const history = await getDashboardLatencyHistory(db, [{
      id: 'server-aligned',
      history_partition_id: partitionId,
      timestamp: expectedStart
    }], {
      now,
      cache: false
    });

    const window = history.get('server-aligned');
    assert.equal(window.ping.length, 24);
    assert.equal(window.ping[0].ts, expectedStart);
    assert.equal(window.ping.at(-1).ts, expectedEnd);
    for (let index = 0; index < window.ping.length; index++) {
      assert.equal(window.ping[index].ts, expectedStart + index * DASHBOARD_LATENCY_WINDOW_INTERVAL_MS);
    }
    assert.equal(window.ping[0].ct, 25);
    assert.equal(window.ping[22].ct, 44);
    assert.equal(window.ping[23].ct, 55);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history preserves empty buckets inside the window', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const partitionId = 3;
    const now = Date.UTC(2026, 6, 29, 4, 0, 0);
    const intervalMs = DASHBOARD_LATENCY_WINDOW_INTERVAL_MS;
    const queryStart = now - DASHBOARD_LATENCY_WINDOW_POINTS * intervalMs;
    const slotTimestamp = index => queryStart + index * intervalMs + 1000;
    const lastIndex = DASHBOARD_LATENCY_WINDOW_POINTS - 1;

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES
        ${latencyRow(partitionId, slotTimestamp(0), 20)},
        ${latencyRow(partitionId, slotTimestamp(5), 50)},
        ${latencyRow(partitionId, slotTimestamp(lastIndex), 90)}
    `).run();

    const history = await getDashboardLatencyHistory(db, [{
      id: 'server-gap',
      history_partition_id: partitionId,
      timestamp: queryStart
    }], {
      now,
      cache: false
    });

    const window = history.get('server-gap');
    assert.equal(window.ping.length, DASHBOARD_LATENCY_WINDOW_POINTS);
    assert.equal(window.loss.length, DASHBOARD_LATENCY_WINDOW_POINTS);
    assert.equal(window.ping[0].ct, 20);
    assert.equal(window.ping[1].ct, undefined);
    assert.equal(window.ping[5].ct, 50);
    assert.equal(window.ping[6].ct, undefined);
    assert.equal(window.ping[lastIndex].ct, 90);
    assert.equal(window.loss[1].ct, undefined);
    assert.equal(window.ping[5].ts, queryStart + 5 * intervalMs);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history cache is reused for five minutes per server', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const partitionId = 2;
    const start = Date.UTC(2026, 6, 29, 1, 0, 0);
    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${latencyRow(partitionId, start, 30)}
    `).run();

    const server = {
      id: 'server-cache',
      history_partition_id: partitionId,
      timestamp: start
    };
    const first = await getDashboardLatencyHistory(db, [server], {
      now: start + 60_000
    });
    assert.equal(first.get('server-cache').ping.at(-1).ct, 30);

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${latencyRow(partitionId, start + 60_000, 90)}
    `).run();

    const cached = await getDashboardLatencyHistory(db, [server], {
      now: start + 4 * 60_000
    });
    assert.equal(cached.get('server-cache').ping.at(-1).ct, 30);

    const refreshed = await getDashboardLatencyHistory(db, [server], {
      now: start + 6 * 60_000
    });
    assert.equal(refreshed.get('server-cache').ping.at(-2).ts, start);
    assert.equal(refreshed.get('server-cache').ping.at(-2).ct, 90);
    assert.equal(refreshed.get('server-cache').ping.at(-1).ts, start + DASHBOARD_LATENCY_WINDOW_INTERVAL_MS);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history batches more than 20 servers and preserves per-server order', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const start = Date.UTC(2026, 6, 29, 2, 0, 0);
    const servers = [];
    const rows = [];
    for (let index = 1; index <= 25; index++) {
      servers.push({
        id: `batch-server-${index}`,
        history_partition_id: index,
        timestamp: start
      });
      rows.push(latencyRow(index, start, 10 + index));
    }

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${rows.join(',')}
    `).run();

    let batchCalls = 0;
    const wrappedDb = {
      prepare: sql => db.prepare(sql),
      batch: async statements => {
        batchCalls++;
        return db.batch(statements);
      }
    };

    const history = await getDashboardLatencyHistory(wrappedDb, servers, {
      now: start + 60_000,
      cache: false
    });

    assert.equal(batchCalls, Math.ceil(servers.length / DASHBOARD_LATENCY_WINDOW_BATCH_SIZE));
    assert.equal(history.size, 25);
    for (let index = 1; index <= 25; index++) {
      const window = history.get(`batch-server-${index}`);
      assert.ok(window, `window for batch-server-${index}`);
      assert.equal(window.ping.at(-1).ct, 10 + index);
    }
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history falls back to per-server queries when batch fails', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const start = Date.UTC(2026, 6, 29, 3, 0, 0);
    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${latencyRow(1, start, 42)}
    `).run();

    let batchThrew = false;
    const wrappedDb = {
      prepare: sql => db.prepare(sql),
      batch: async () => {
        batchThrew = true;
        throw new Error('batch boom');
      }
    };

    const history = await getDashboardLatencyHistory(wrappedDb, [{
      id: 'fallback-server-1',
      history_partition_id: 1,
      timestamp: start
    }], {
      now: start + 60_000,
      cache: false
    });

    assert.equal(batchThrew, true);
    assert.equal(history.size, 1);
    assert.equal(history.get('fallback-server-1').ping.at(-1).ct, 42);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history isolates a malformed batch entry to its own server', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const start = Date.UTC(2026, 6, 29, 4, 0, 0);
    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${latencyRow(1, start, 42)}, ${latencyRow(2, start, 99)}
    `).run();

    // 模拟 D1 返回的批次结果缺项：第一台正常，第二台拿不到结果
    const wrappedDb = {
      prepare: sql => db.prepare(sql),
      batch: async statements => {
        const real = await db.batch(statements);
        return [real[0]];
      }
    };

    const history = await getDashboardLatencyHistory(wrappedDb, [
      { id: 'isolated-server-1', history_partition_id: 1, timestamp: start },
      { id: 'isolated-server-2', history_partition_id: 2, timestamp: start }
    ], {
      now: start + 60_000,
      cache: false
    });

    assert.equal(history.size, 2);
    assert.equal(history.get('isolated-server-1').ping.at(-1).ct, 42);
    assert.deepEqual(history.get('isolated-server-2'), { ping: [], loss: [] });
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history drops rows older than a reused server start timestamp', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const partitionId = 4;
    const now = Date.UTC(2026, 6, 29, 6, 0, 0);
    const queryStart = now - DASHBOARD_LATENCY_WINDOW_HOURS * 60 * 60 * 1000;
    const serverStart = queryStart + 60 * 60 * 1000;

    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES
        ${latencyRow(partitionId, queryStart + 10 * 60_000, 11)},
        ${latencyRow(partitionId, queryStart + 90 * 60_000, 77)}
    `).run();

    const history = await getDashboardLatencyHistory(db, [{
      id: 'server-reused-partition',
      history_partition_id: partitionId,
      timestamp: serverStart
    }], {
      now,
      cache: false
    });

    const window = history.get('server-reused-partition');
    assert.equal(window.ping.length, DASHBOARD_LATENCY_WINDOW_POINTS);
    assert.equal(window.ping.some(point => point.ct === 11), false);
    assert.equal(window.ping.some(point => point.ct === 77), true);
  } finally {
    await miniflare.dispose();
  }
});

test('dashboard latency history falls back to per-server queries when batch returns a non-array', async () => {
  const miniflare = createMiniflare();

  try {
    const db = await miniflare.getD1Database('DB');
    await createHistoryTable(db);

    const start = Date.UTC(2026, 6, 29, 5, 0, 0);
    await db.prepare(`
      INSERT INTO metrics_history (
        id, timestamp,
        ping_ct, ping_cu, ping_cm, ping_bd,
        loss_ct, loss_cu, loss_cm, loss_bd
      )
      VALUES ${latencyRow(1, start, 42)}
    `).run();

    let batchCalled = false;
    const wrappedDb = {
      prepare: sql => db.prepare(sql),
      batch: async () => {
        batchCalled = true;
        return undefined;
      }
    };

    const history = await getDashboardLatencyHistory(wrappedDb, [{
      id: 'non-array-server-1',
      history_partition_id: 1,
      timestamp: start
    }], {
      now: start + 60_000,
      cache: false
    });

    assert.equal(batchCalled, true);
    assert.equal(history.get('non-array-server-1').ping.at(-1).ct, 42);
  } finally {
    await miniflare.dispose();
  }
});
