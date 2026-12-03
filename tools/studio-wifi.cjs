#!/usr/bin/env node
/* Serve Studio and its local Wi-Fi project transfers on this Mac. */
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs/promises');
const createWifiRoutes = require('./studio-wifi-routes.cjs');
const createBluetoothRoute = require('./studio-bluetooth.cjs');
const createWifiScanRoute = require('./studio-wifi-scan.cjs');
const createFactoryPreviewRoute = require('./studio-factory-previews.cjs');
const isStudioSource = require('./studio-source.cjs');

const fixedHost = process.argv[2];
const port = Number(process.argv[3] || 8769);
if (fixedHost && !net.isIPv4(fixedHost) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('用法：node tools/studio-wifi.cjs [真机 IPv4] [本地网页端口]');
  process.exit(1);
}
const root = path.resolve(__dirname, '..');
const address = '127.0.0.1:' + port;
const home = 'http://' + address;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/plain' };
const wifiRoutes = createWifiRoutes({ fixedHost, allowRequest: req => req.headers.origin === home });
const allowDeviceRequest = req => req.headers.origin === home && req.headers['sec-fetch-site'] === 'same-origin';
const bluetoothRoute = createBluetoothRoute(allowDeviceRequest);
const wifiScanRoute = createWifiScanRoute(allowDeviceRequest);
const factoryPreviewRoute = createFactoryPreviewRoute(req => req.headers['sec-fetch-site'] === 'same-origin');

http.createServer(async (req, res) => {
  if (req.headers.host !== address) { res.writeHead(404).end(); return; }
  const url = new URL(req.url, home);
  if (await factoryPreviewRoute(req, res, url)) return;
  if (await bluetoothRoute(req, res, url)) return;
  if (await wifiScanRoute(req, res, url)) return;
  if (await wifiRoutes(req, res, url)) return;

  if (req.method !== 'GET' || /%2f|%5c/i.test(url.pathname)) { res.writeHead(404).end(); return; }
  let name;
  try { name = decodeURIComponent(url.pathname.slice(1)); }
  catch (_) { res.writeHead(404).end(); return; }
  if (!name) name = 'seqtrak-studio.html';
  if (!/^(seqtrak-studio\.html|mcp\/(?:bridge-client|file-actions)\.js|docs\/[^/]+\.md)$/.test(name) && !isStudioSource(name)) {
    res.writeHead(404).end();
    return;
  }
  try {
    let contents = await fs.readFile(path.join(root, name));
    if (name === 'seqtrak-studio.html') {
      const method = fixedHost ? 'fixed' : 'discover';
      const bluetooth = process.platform === 'darwin' ? '<meta name="seqtrak-local-bluetooth"><meta name="seqtrak-local-wifi-scan">' : '';
      contents = contents.toString().replace('</head>', '<meta name="seqtrak-local-wifi" content="' + method + '">' + bluetooth + '</head>');
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(name)] + '; charset=utf-8' }).end(contents);
  } catch (_) { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log('SEQTRAK Studio ' + home));
