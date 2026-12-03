import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Miniflare } from 'miniflare';

import worker from '../src/index.js';
import { clearAllCaches } from '../src/utils/cache.js';
import { createApiToken, clearHarnessCaches } from '../src/services/harnessStorage.js';

const miniflare = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("OK"); } }',
  d1Databases: {
    MCP_DB: 'mcp-server-test-db'
  }
});

const db = await miniflare.getD1Database('MCP_DB');

after(async () => {
  await miniflare.dispose();
});

const env = {
  API_SECRET: 'mcp_probe_secret_999',
  DB: db
};

async function mcpPost(token, payload) {
  const res = await worker.fetch(new Request('https://monitor.example.com/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }), env, { waitUntil() {} });
  const text = await res.text();
  return {
    status: res.status,
    json: text ? JSON.parse(text) : null
  };
}

test('Streamable HTTP MCP protocol lifecycle, scope-filtered tools/list, tools/call, resources, and prompts', async () => {
  clearAllCaches(db);
  clearHarnessCaches(db);

  const { token: fullToken } = await createApiToken(db, { name: 'Claude Full', scope: 'full' });
  const { token: readToken } = await createApiToken(db, { name: 'Sensor Read', scope: 'read' });

  // 1. Stateless HTTP semantics: GET -> 405, DELETE -> 204, unauthenticated POST -> 401
  const getRes = await worker.fetch(new Request('https://monitor.example.com/mcp'), env, { waitUntil() {} });
  assert.equal(getRes.status, 405);
  assert.match(getRes.headers.get('Allow') || '', /POST/);

  const delRes = await worker.fetch(new Request('https://monitor.example.com/mcp', { method: 'DELETE' }), env, { waitUntil() {} });
  assert.equal(delRes.status, 204);

  const unauthRes = await worker.fetch(new Request('https://monitor.example.com/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
  }), env, { waitUntil() {} });
  assert.equal(unauthRes.status, 401);

  // 2. Public MCP SVG icon endpoint + Initialize (SEP-973 icons/title) + Notification (202 Accepted)
  const iconRes = await worker.fetch(new Request('https://monitor.example.com/mcp/icon.svg'), env, { waitUntil() {} });
  assert.equal(iconRes.status, 200);
  assert.match(iconRes.headers.get('Content-Type') || '', /image\/svg\+xml/);
  assert.equal(iconRes.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(iconRes.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin');
  assert.match(await iconRes.text(), /<svg[\s>]/);

  const initRes = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } }
  });
  assert.equal(initRes.status, 200);
  assert.equal(initRes.json.result.protocolVersion, '2025-11-25');
  assert.equal(initRes.json.result.serverInfo.websiteUrl, 'https://monitor.example.com');
  assert.ok(initRes.json.result.serverInfo.title);
  assert.ok(Array.isArray(initRes.json.result.serverInfo.icons));
  assert.equal(initRes.json.result.serverInfo.icons[0].src, 'https://monitor.example.com/mcp/icon.svg');
  assert.equal(initRes.json.result.serverInfo.icons[0].mimeType, 'image/svg+xml');
  assert.ok(initRes.json.result.capabilities.tools);

  const notifyRes = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    method: 'notifications/initialized'
  });
  assert.equal(notifyRes.status, 202);
  assert.equal(notifyRes.json, null);

  // 3. Scope-filtered tools/list and scope enforcement on tools/call
  const fullToolsRes = await mcpPost(fullToken, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const readToolsRes = await mcpPost(readToken, { jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(fullToolsRes.json.result.tools.length, 19);
  assert.equal(readToolsRes.json.result.tools.length, 8);
  assert.equal(readToolsRes.json.result.tools.some(t => t.name === 'cfsm_create_server'), false);

  const forbiddenToolCall = await mcpPost(readToken, {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'cfsm_create_server', arguments: { name: 'Nope' } }
  });
  assert.equal(forbiddenToolCall.json.result.isError, true);
  assert.match(forbiddenToolCall.json.result.content[0].text, /insufficient_scope/);

  // 4. Full tool workflow: create -> update -> generate command -> resources/read -> prompts/get -> delete
  const createCall = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'cfsm_create_server',
      arguments: {
        name: 'SG Node 01',
        region: 'SG',
        price: '12.50',
        currency: '$',
        billing_cycle: 'month',
        asset_meta: { provider: 'AWS Lightsail', ssh_alias: 'sg-ls-01' }
      }
    }
  });
  assert.equal(createCall.json.result.isError, undefined);
  const createdServer = createCall.json.result.structuredContent.server;
  assert.equal(createdServer.name, 'SG Node 01');
  assert.equal(createdServer.asset_meta.provider, 'AWS Lightsail');
  assert.ok(createCall.json.result.structuredContent.install_command.command.includes(createdServer.id));

  const resRead = await mcpPost(readToken, {
    jsonrpc: '2.0',
    id: 6,
    method: 'resources/read',
    params: { uri: `cfsm://servers/${createdServer.id}` }
  });
  const resourceServer = JSON.parse(resRead.json.result.contents[0].text);
  assert.equal(resourceServer.asset_meta.ssh_alias, 'sg-ls-01');

  const promptRes = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    id: 7,
    method: 'prompts/get',
    params: { name: 'onboard-new-vps', arguments: { name: 'SG Node 02', provider: 'Vultr', ssh_target: 'sg-02' } }
  });
  assert.equal(promptRes.json.result.messages.length, 1);
  assert.match(promptRes.json.result.messages[0].content.text, /SG Node 02/);

  // Delete without confirm returns isError: true
  const delFail = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: { name: 'cfsm_delete_server', arguments: { id: createdServer.id, confirm: false } }
  });
  assert.equal(delFail.json.result.isError, true);

  const delPass = await mcpPost(fullToken, {
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'cfsm_delete_server', arguments: { id: createdServer.id, confirm: true } }
  });
  assert.equal(delPass.json.result.isError, undefined);
  assert.equal(delPass.json.result.structuredContent.deleted, true);
});
