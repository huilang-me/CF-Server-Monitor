import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const bridgeScriptPath = fileURLToPath(new URL('../scripts/mcp-stdio-bridge.mjs', import.meta.url));

function startMockMcpHttpServer(siteLabel, expectedToken) {
  const received = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const auth = req.headers.authorization;
    const rpc = JSON.parse(body);
    received.push({ auth, rpc });

    if (auth !== `Bearer ${expectedToken}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { code: -32001, message: 'Unauthorized' } }));
      return;
    }

    if (rpc.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          tools: [
            {
              name: 'cfsm_get_overview',
              description: 'Overview',
              inputSchema: { type: 'object', properties: { expiring_within_days: { type: 'integer' } } }
            }
          ]
        }
      }));
      return;
    }

    if (rpc.method === 'tools/call') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ siteLabel, args: rpc.params.arguments }) }],
          structuredContent: { siteLabel, args: rpc.params.arguments }
        }
      }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: {} }));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        received,
        close: () => new Promise(done => server.close(done))
      });
    });
  });
}

test('mcp-stdio-bridge offloads handshakes locally, caches tools/list, and aggregates multiple sites', async (t) => {
  const prod = await startMockMcpHttpServer('prod-cluster', 'cfsm_prod_token');
  const lab = await startMockMcpHttpServer('lab-cluster', 'cfsm_lab_token');
  t.after(async () => {
    await prod.close();
    await lab.close();
  });

  const child = spawn(process.execPath, [bridgeScriptPath], {
    env: {
      ...process.env,
      CFSM_SITES: JSON.stringify([
        { alias: 'prod', url: prod.url, token: 'cfsm_prod_token' },
        { alias: 'lab', url: lab.url, token: 'cfsm_lab_token' }
      ])
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  t.after(() => child.kill());

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    const resolver = pending.get(msg.id);
    if (resolver) {
      pending.delete(msg.id);
      resolver(msg);
    }
  });

  const sendRpc = (msg) => {
    child.stdin.write(`${JSON.stringify(msg)}\n`);
    if (msg.id === undefined) return Promise.resolve(null);
    return new Promise((resolve) => pending.set(msg.id, resolve));
  };

  // 1. initialize + notifications/initialized + ping should make ZERO HTTP requests to Workers!
  const initRes = await sendRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(initRes.result.protocolVersion, '2025-06-18');
  await sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const pingRes = await sendRpc({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingRes.result, {});
  assert.equal(prod.received.length, 0);
  assert.equal(lab.received.length, 0);

  // 2. Calling tools/list twice hits remote Worker ONLY ONCE (metadata cache hit) and injects multi-site schema
  const list1 = await sendRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const list2 = await sendRpc({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
  assert.equal(prod.received.length, 1);
  assert.equal(list1.result.tools[0].name, 'cfsm_list_sites');
  const overviewTool = list2.result.tools.find(tool => tool.name === 'cfsm_get_overview');
  assert.deepEqual(overviewTool.inputSchema.properties.site.enum, ['prod', 'lab']);

  // 3. Built-in cfsm_list_sites executes locally with zero HTTP calls
  const sitesCall = await sendRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'cfsm_list_sites', arguments: {} }
  });
  assert.equal(sitesCall.result.structuredContent.sites.length, 2);
  assert.equal(prod.received.length, 1);

  // 4. Routing tools/call to secondary site "lab" strips `site` argument and uses lab's Bearer token
  const labCall = await sendRpc({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'cfsm_get_overview', arguments: { site: 'lab', expiring_within_days: 14 } }
  });
  assert.equal(labCall.result.structuredContent.siteLabel, 'lab-cluster');
  assert.deepEqual(labCall.result.structuredContent.args, { expiring_within_days: 14 });
  assert.equal(lab.received.length, 1);
});
