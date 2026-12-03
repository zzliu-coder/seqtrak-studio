const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { test } = require('node:test');
const createDesktopRelay = require('./studio-desktop-relay.cjs');

const root = path.resolve(__dirname, '..');

async function reservePort() {
  const server = http.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function start(t, entry, args, env, logStream, readyText) {
  const process = spawn(processExec, [path.join(root, entry), ...args], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => process.kill());
  const lines = createInterface({ input: process[logStream] });
  for await (const line of lines) {
    if (line.includes(readyText)) return process;
  }
  assert.fail(entry + ' exited before starting');
}

const processExec = process.execPath;

test('Studio dependencies load through the MCP, Wi-Fi and desktop HTTP entry points', { timeout: 15000 }, async t => {
  const mcpPort = await reservePort();
  const wifiPort = await reservePort();
  const desktopPort = await reservePort();
  const mcp = `http://127.0.0.1:${mcpPort}`;
  const wifi = `http://127.0.0.1:${wifiPort}`;
  const desktop = `http://127.0.0.1:${desktopPort}`;
  await Promise.all([
    start(t, 'mcp/seqtrak-mcp.js', ['--bridge-only'], { ...process.env, SEQTRAK_PORT: String(mcpPort) }, 'stderr', 'bridge listening'),
    start(t, 'tools/studio-wifi.cjs', ['', String(wifiPort)], process.env, 'stdout', 'SEQTRAK Studio '),
  ]);
  const relay = createDesktopRelay(desktop, mcp).listen(desktopPort, '127.0.0.1');
  t.after(() => { relay.closeAllConnections(); return new Promise(resolve => relay.close(resolve)); });
  await once(relay, 'listening');

  const source = await readFile(path.join(root, 'seqtrak-studio.html'), 'utf8');
  const references = html => [...html.matchAll(/<(script|link)\b[^>]+\b(?:src|href)="([^"]+)"/g)].map(match => [match[1], match[2]]);
  const expected = references(source);
  assert.ok(expected.some(([tag]) => tag === 'script'));
  assert.ok(expected.some(([tag]) => tag === 'link'));
  await Promise.all([mcp + '/studio/', wifi + '/', desktop + '/studio/'].map(async url => {
    const page = await fetch(url);
    assert.equal(page.status, 200, url);
    assert.match(page.headers.get('content-type'), /^text\/html\b/);
    const html = await page.text();
    assert.match(html, /<meta name="seqtrak-local-wifi" content="discover">/);
    assert.deepEqual(references(html), expected);
    await Promise.all(expected.map(async ([tag, name]) => {
      const asset = await fetch(new URL(name, url));
      assert.equal(asset.status, 200, name + ' via ' + url);
      assert.match(asset.headers.get('content-type'), tag === 'script' ? /^(?:text|application)\/javascript\b/ : /^text\/css\b/);
      assert.deepEqual(Buffer.from(await asset.arrayBuffer()), await readFile(path.join(root, name)), name + ' via ' + url);
    }));
  }));
});

test('MCP tools keep their public names and input schemas', { timeout: 10000 }, async t => {
  const port = await reservePort();
  const bridge = await start(t, 'mcp/seqtrak-mcp.js', [], { ...process.env, SEQTRAK_PORT: String(port) }, 'stderr', 'bridge listening');
  const replies = createInterface({ input: bridge.stdout });
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  const [line] = await once(replies, 'line');
  const { result } = JSON.parse(line);
  const actual = result.tools.map(({ name, inputSchema }) => ({ name, inputSchema }));
  const expected = JSON.parse(await readFile(path.join(__dirname, 'fixtures/mcp-tools.json'), 'utf8'));
  assert.equal(new Set(actual.map(tool => tool.name)).size, actual.length);
  assert.deepEqual(actual, expected);
});
