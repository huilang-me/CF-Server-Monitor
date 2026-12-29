import assert from 'node:assert/strict';
import test from 'node:test';
import { sendNotification } from '../src/services/notification.js';

const spt = 'SPT_demo-A_B';
const base = 'https://wxpusher.zjiecode.com/api/send/message/';
const accepted = { code: 1000, success: true, data: [{ code: 1000 }] };

test('no token does not send, and an enabled custom webhook still takes precedence', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(accepted));
  await sendNotification({ tg_bot_token: '' }, 'offline');
  assert.equal(send.mock.callCount(), 0);
  const webhook = 'https://example.invalid/test';
  const err = await sendNotification({
    tg_bot_token: spt,
    notification_webhook_enabled: 'true',
    notification_webhook_url: webhook,
    notification_webhook_method: 'POST'
  }, 'offline');
  assert.equal(err, undefined);
  assert.equal(send.mock.callCount(), 1);
  const [url, options] = send.mock.calls[0].arguments;
  assert.equal(url, webhook);
  assert.ok(!JSON.stringify(options).includes(spt));
});

test('WxPusher accepts a single SPT or legacy URL and keeps the rendered Markdown', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(accepted));
  for (const token of [`  ${spt}  `, `${base}${spt}/Hello`, `${base}${spt}?x=1`]) {
    send.mock.resetCalls();
    const err = await sendNotification({
      tg_bot_token: token, tg_chat_id: '123', notification_template: '**{{event}}** {{message}}'
    }, 'node-1 offline', { event: '告警' });
    assert.equal(err, undefined);
    assert.equal(send.mock.callCount(), 1);
    const [url, options] = send.mock.calls[0].arguments;
    assert.equal(url, base + 'simple-push');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), {
      spt, summary: '💌 Cloudflare Server Monitor', contentType: 3, content: '**告警** node-1 offline'
    });
  }
});

test('invalid WxPusher tokens never fall through to Telegram', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(accepted));
  for (const token of ['SPT_', 'spt_demo', `${spt},SPT_other`, `${base}SPT_/Hello`, `${base}simple-push`]) {
    const err = await sendNotification({ tg_bot_token: token, tg_chat_id: '123' }, 'offline');
    assert.match(err, /WxPusher/);
    assert.ok(!err.includes(token));
  }
  assert.equal(send.mock.callCount(), 0);
});

test('WxPusher aborts a stalled request and clears its timer without resending', async t => {
  const timer = t.mock.method(globalThis, 'setTimeout', () => 1);
  const clear = t.mock.method(globalThis, 'clearTimeout', () => {});
  const send = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    const [abort, delay] = timer.mock.calls[0].arguments;
    assert.equal(delay, 10000);
    abort();
    signal.throwIfAborted();
    return Response.json(accepted);
  });
  const err = await sendNotification({ tg_bot_token: spt }, 'offline');
  assert.match(err, /超时/);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(clear.mock.callCount(), 1);
  assert.deepEqual(clear.mock.calls[0].arguments, [1]);
});

test('WxPusher reports HTTP, JSON and recipient failures without echoing sensitive data', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(accepted));
  const failures = [
    async () => { throw new Error(spt); },
    async () => new Response(spt, { status: 403 }),
    async () => Response.json(accepted, { status: 202 }),
    async () => new Response(spt),
    ...[
      null, { ...accepted, code: 1001, msg: spt }, { ...accepted, success: false },
      { ...accepted, code: '1000' }, { ...accepted, success: 'false' },
      { code: 1000 }, { code: 1000, data: [] }, { code: 1000, data: [null] },
      { code: 1000, data: [{ code: 1000 }, { code: 1000 }] },
      { code: 1000, data: [{ code: 1001, status: spt }] },
      { code: 1000, data: [{ code: 1000, success: false }] }
    ].map(result => async () => Response.json(result))
  ];
  for (const fail of failures) {
    send.mock.resetCalls();
    send.mock.mockImplementation(fail);
    const err = await sendNotification({ tg_bot_token: `${base}${spt}/Hello` }, 'offline');
    assert.match(err, /WxPusher/);
    assert.ok(!err.includes(spt));
    assert.equal(send.mock.callCount(), 1);
  }
});
