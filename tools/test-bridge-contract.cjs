const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const contract = require('../mcp/bridge-contract.cjs');

async function startBridge(t, base, port, extra = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '../mcp/seqtrak-mcp.js'), '--bridge-only'], {
    env: { ...process.env, SEQTRAK_PORT: String(base), ...extra }, stdio: 'ignore'
  });
  t.after(async () => { if (child.exitCode == null && !child.signalCode) { const done = once(child, 'exit'); child.kill(); await done; } });
  let status;
  for (let i = 0; i < 60 && !status && child.exitCode == null; i++) {
    await delay(50);
    status = await fetch('http://127.0.0.1:' + port + '/status').then(r => r.json(), () => null);
  }
  assert.equal(status?.mode, 'owner');
  assert.equal(status.pid, child.pid);
  assert.equal(status.port, port);
  assert.equal(status.configuredPort, base);
  assert.ok(contract.compatible(status, base, port));
  assert.equal(contract.compatible(status, base, port + 1), false);
}

test('an older Studio bridge and the upgraded bridge coexist across client reconnects', async t => {
  const legacy = http.createServer((req, res) => {
    assert.equal(req.url, '/status');
    res.writeHead(200).end(JSON.stringify({ server: 'seqtrak-mcp', version: '1.0.0' }));
  });
  legacy.listen(0, '127.0.0.1');
  await once(legacy, 'listening');
  t.after(() => legacy.close());
  const base = legacy.address().port, port = await contract.selectPort(base);
  assert.notEqual(port, base);
  await startBridge(t, base, port);
  legacy.closeAllConnections();
  await new Promise(resolve => legacy.close(resolve));
  assert.equal(await contract.selectPort(base), port);
});

test('a different configuration owning the adjacent port cannot intercept this client', async t => {
  const neighbor = http.createServer((req, res) => {
    const port = neighbor.address().port;
    res.writeHead(200).end(JSON.stringify({ server: 'seqtrak-mcp', bridgeProtocol: contract.revision, configuredPort: port, port }));
  });
  neighbor.listen(0, '127.0.0.1');
  await once(neighbor, 'listening');
  t.after(() => neighbor.close());
  const base = neighbor.address().port - 100;
  assert.equal(await contract.selectPort(base), base);
});

test('desktop keeps its selected binding after the old owner has exited', async t => {
  const legacy = http.createServer((req, res) => res.end(JSON.stringify({ server: 'seqtrak-mcp' })));
  legacy.listen(0, '127.0.0.1');
  await once(legacy, 'listening');
  const base = legacy.address().port;
  const port = await contract.selectPort(base);
  await new Promise(resolve => legacy.close(resolve));
  assert.notEqual(port, base);
  await startBridge(t, base, port, { SEQTRAK_BIND_PORT: String(port) });
  assert.equal(await contract.selectPort(base), port);
  assert.notEqual(await contract.selectPort(port), port);
});
