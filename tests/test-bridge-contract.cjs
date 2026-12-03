const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const contract = require('../mcp/bridge-contract.cjs');

test('the desktop and stdio client share one configured port, distinct from the renderer', () => {
  assert.equal(require('../mcp/runtime').PORT, contract.selectPort());
  assert.equal(contract.selectPort('24096'), 24096);
  assert.throws(() => contract.selectPort('18982'));
  assert.throws(() => contract.selectPort('20111x'));
});

for (const compatible of [true, false]) {
  test(compatible ? 'another launch reuses the active owner' : 'a revision 2 owner cannot serve the new source tree or start a parallel bridge', { timeout: 5000 }, async t => {
    const requests = [];
    const server = http.createServer((req, res) => {
      requests.push(req.url);
      const port = server.address().port;
      res.writeHead(200).end(JSON.stringify({ server: 'seqtrak-mcp', port, configuredPort: port,
        bridgeProtocol: compatible ? contract.revision : 2 }));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const child = spawn(process.execPath, [path.join(__dirname, '../mcp/seqtrak-mcp.js'), '--bridge-only'], {
      env: { ...process.env, SEQTRAK_PORT: String(server.address().port) }, stdio: 'ignore'
    });
    t.after(() => child.kill());
    assert.equal((await once(child, 'exit'))[0], compatible ? 0 : 1);
    assert.deepEqual(requests, ['/status']);
  });
}
