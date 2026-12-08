import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildServerChanUrl,
  resolveServerChanTarget,
  sendNotification
} from '../src/services/notification.js';

const MAX_KEY = 'scx-12345-AbCdEfGhIjKlMnOpQrStUvWx';
const SC3_KEY = 'sctp12345tAbCdEf';
const TURBO_KEY = 'SCT12345TAbCdEf';

test('buildServerChanUrl routes Max, SC3, and Turbo keys with exact case preservation', () => {
  assert.equal(
    buildServerChanUrl(MAX_KEY),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    buildServerChanUrl(`  ${MAX_KEY} \n`),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    buildServerChanUrl('scx-1-a'),
    'https://1.max.ft07.com/scx-1-a.send'
  );
  assert.equal(
    buildServerChanUrl('scx-99999999999999999999-Token'),
    'https://99999999999999999999.max.ft07.com/scx-99999999999999999999-Token.send'
  );
  assert.equal(
    buildServerChanUrl(`  ${SC3_KEY}  `),
    `https://12345.push.ft07.com/send/${SC3_KEY}.send`
  );
  assert.equal(
    buildServerChanUrl(`  ${TURBO_KEY}  `),
    `https://sctapi.ftqq.com/${TURBO_KEY}.send`
  );
});

test('buildServerChanUrl rejects invalid scx- and sctp keys without leaking key or falling back', () => {
  const invalidMaxKeys = [
    'scx-0-abc',
    'scx-01-abc',
    'scx-abc-def',
    'scx-1-',
    'scx-1',
    'scx-',
    'scx-100000000000000000000-abc',
    'scx-12345-abc\ndef'
  ];

  for (const key of invalidMaxKeys) {
    assert.throws(
      () => buildServerChanUrl(key),
      err => {
        assert.ok(err instanceof Error);
        assert.ok(!err.message.includes(key), `error leaked key: ${err.message}`);
        assert.ok(!err.message.includes('sctapi.ftqq.com'));
        return true;
      },
      `expected invalid Max key to throw: ${key}`
    );
  }

  const invalidSc3Keys = ['sctp', 'sctp-abc', 'sctp12345', 'sctptAbCdEf'];
  for (const key of invalidSc3Keys) {
    assert.throws(
      () => buildServerChanUrl(key),
      err => {
        assert.ok(err instanceof Error);
        assert.ok(!err.message.includes(key), `error leaked key: ${err.message}`);
        return true;
      },
      `expected invalid SC3 key to throw: ${key}`
    );
  }

  assert.throws(() => buildServerChanUrl('   '));
});

test('resolveServerChanTarget handles direct keys, official URLs, and server: prefix', () => {
  assert.equal(
    resolveServerChanTarget(MAX_KEY),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(SC3_KEY),
    `https://12345.push.ft07.com/send/${SC3_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(TURBO_KEY),
    `https://sctapi.ftqq.com/${TURBO_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`https://sctapi.ftqq.com/${TURBO_KEY}.send`),
    `https://sctapi.ftqq.com/${TURBO_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`https://sctapi.ftqq.com/${MAX_KEY}.send`),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`https://sctapi.ftqq.com/${SC3_KEY}.send`),
    `https://12345.push.ft07.com/send/${SC3_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`https://12345.max.ft07.com/${MAX_KEY}.send`),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`https://12345.push.ft07.com/send/${SC3_KEY}.send`),
    `https://12345.push.ft07.com/send/${SC3_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget(`server:${MAX_KEY}`),
    `https://12345.max.ft07.com/${MAX_KEY}.send`
  );
  assert.equal(
    resolveServerChanTarget('server:https://example.com/s/custom.send'),
    'https://example.com/s/custom.send'
  );
  assert.equal(resolveServerChanTarget('123456:telegram-bot-token'), null);
});

test('sendNotification sends POST JSON to ServerChan Max, SC3, Turbo, and custom endpoints', async () => {
  const cases = [
    {
      token: `  ${MAX_KEY}  `,
      expectedUrl: `https://12345.max.ft07.com/${MAX_KEY}.send`
    },
    {
      token: SC3_KEY,
      expectedUrl: `https://12345.push.ft07.com/send/${SC3_KEY}.send`
    },
    {
      token: TURBO_KEY,
      expectedUrl: `https://sctapi.ftqq.com/${TURBO_KEY}.send`
    },
    {
      token: `https://sctapi.ftqq.com/${TURBO_KEY}.send`,
      expectedUrl: `https://sctapi.ftqq.com/${TURBO_KEY}.send`
    },
    {
      token: `https://sctapi.ftqq.com/${MAX_KEY}.send`,
      expectedUrl: `https://12345.max.ft07.com/${MAX_KEY}.send`
    },
    {
      token: `https://12345.max.ft07.com/${MAX_KEY}.send`,
      expectedUrl: `https://12345.max.ft07.com/${MAX_KEY}.send`
    },
    {
      token: 'server:https://example.com/s/custom.send',
      expectedUrl: 'https://example.com/s/custom.send'
    }
  ];

  const originalFetch = globalThis.fetch;
  try {
    for (const tc of cases) {
      const requests = [];
      globalThis.fetch = async (url, options) => {
        requests.push({
          url: String(url),
          method: options.method,
          headers: options.headers,
          body: JSON.parse(options.body)
        });
        return {
          ok: true,
          async json() { return { code: 0, message: '', data: {} }; },
          async text() { return '{"code":0}'; }
        };
      };

      const err = await sendNotification({ tg_bot_token: tc.token }, 'node-1 offline');
      assert.equal(err, undefined, `unexpected error for ${tc.token}: ${err}`);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, tc.expectedUrl);
      assert.equal(requests[0].method, 'POST');
      assert.equal(requests[0].headers['Content-Type'], 'application/json');
      assert.equal(requests[0].body.title, '💌 Cloudflare Server Monitor');
      assert.match(requests[0].body.desp, /node-1 offline/);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sendNotification rejects invalid scx- and sctp keys without calling fetch or leaking key', async () => {
  const invalidTokens = [
    'scx-0-abc',
    'scx-abc-def',
    'scx-1-',
    'scx-1',
    'server:scx-0-abc',
    'https://sctapi.ftqq.com/scx-0-abc.send',
    'https://12345.max.ft07.com/scx-99999-AbCdEf.send',
    'https://max.ft07.com/scx-12345-AbCdEf.send',
    'https://push.ft07.com/send/sctp12345tAbCdEf.send',
    'sctp12345'
  ];

  const originalFetch = globalThis.fetch;
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled += 1;
    return { ok: true };
  };

  try {
    for (const token of invalidTokens) {
      const err = await sendNotification(
        { tg_bot_token: token, tg_chat_id: '999999' },
        'node-1 offline'
      );
      assert.equal(typeof err, 'string', `expected error string for ${token}`);
      assert.match(err, /Server酱/);
      assert.ok(!err.includes(token), `error message leaked token for ${token}: ${err}`);
      assert.ok(!err.includes('sctapi.ftqq.com'));
      assert.equal(fetchCalled, 0, `fetch must not be called for invalid token: ${token}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sendNotification redacts ServerChan URL and SendKey from fetch error messages', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    throw new Error(`network failure contacting ${url}`);
  };

  try {
    const err = await sendNotification({ tg_bot_token: MAX_KEY }, 'node-1 offline');
    assert.equal(typeof err, 'string');
    assert.match(err, /Server酱通知发送失败/);
    assert.ok(!err.includes(MAX_KEY), `error leaked sendkey: ${err}`);
    assert.ok(!err.includes('max.ft07.com'), `error leaked endpoint url: ${err}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sendNotification keeps Telegram fallback intact when tg_bot_token is not ServerChan', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return { ok: true };
  };

  try {
    const err = await sendNotification(
      { tg_bot_token: '123456:ABCdef', tg_chat_id: '789' },
      'node-1 offline'
    );
    assert.equal(err, undefined);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api.telegram.org/bot123456:ABCdef/sendMessage');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
