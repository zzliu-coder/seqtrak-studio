'use strict';

/* Local HTTP routes and instance ownership for the MCP bridge. */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const createWifiRoutes = require('../../tools/studio-wifi-routes.cjs');
const createBluetoothRoute = require('../../tools/studio-bluetooth.cjs');
const createWifiScanRoute = require('../../tools/studio-wifi-scan.cjs');
const createFactoryPreviewRoute = require('../../tools/studio-factory-previews.cjs');
const isStudioSource = require('../../tools/studio-source.cjs');

const { PORT: configuredPort, NAME, errorResult, log, safeJson } = require('../runtime');
const { TOOL_MAP, runToolLocal } = require('../tools');
const { humanizeState } = require('../tools/model');
const bridge = require('./commands');

const contract = require('../bridge-contract.cjs');
let PORT = configuredPort;
const MAX_BODY = 20 * 1024 * 1024;

let mode = 'starting';  // 'owner' | 'proxy' | 'unavailable' | 'starting'
const servers = [];
let keepaliveTimer = null;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, code, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(body);
}

const CORS = { 'Access-Control-Allow-Origin': '*' };
const PREFLIGHT_OK = new Set(['/events', '/result', '/state', '/status', '/bridge-client.js']);
const STUDIO_ROOT = path.resolve(__dirname, '../..');
const STUDIO_MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.md': 'text/plain' };

function isHostedStudio(req) {
  const host = req.headers.host;
  return req.headers['sec-fetch-site'] === 'same-origin' &&
    (host === `127.0.0.1:${PORT}` || host === `[::1]:${PORT}` || host === `localhost:${PORT}`) &&
    (req.headers.referer || '').startsWith(`http://${host}/studio/`);
}

const allowDeviceRequest = req => isHostedStudio(req) && req.headers.origin === `http://${req.headers.host}`;
const wifiRoutes = createWifiRoutes({ allowRequest: allowDeviceRequest });
const bluetoothRoute = createBluetoothRoute(allowDeviceRequest);
const wifiScanRoute = createWifiScanRoute(allowDeviceRequest);
const factoryPreviewRoute = createFactoryPreviewRoute(isHostedStudio);

async function handleHttp(req, res) {
  let url;
  try { url = new URL(req.url, 'http://127.0.0.1'); } catch (_) { res.writeHead(400); res.end(); return; }
  const p = url.pathname;

  try {
    if (p.startsWith('/preview/factory/') && await factoryPreviewRoute(req, res, url)) return;
    if (p === '/devices/bluetooth' && await bluetoothRoute(req, res, url)) return;
    if (p === '/devices/wifi/scan' && await wifiScanRoute(req, res, url)) return;
    if (p.startsWith('/wifi/') && await wifiRoutes(req, res, url)) return;
    if (p.startsWith('/file/')) {
      const job = bridge.busy;
      if (!job?.files || !job.clientId || !isHostedStudio(req) || !await job.files.serve(req, res, p)) {
        res.writeHead(404); res.end('File transfer unavailable');
      }
      return;
    }
    if (req.method === 'GET' && p === '/studio') {
      res.writeHead(302, { Location: '/studio/' }); res.end();
      return;
    }
    if (req.method === 'GET' && p.startsWith('/studio/')) {
      const relative = decodeURIComponent(p.slice('/studio/'.length)) || 'seqtrak-studio.html';
      if (relative === 'seqtrak-studio.html' || relative === 'docs/开发进度.md' ||
          isStudioSource(relative) || /^mcp\/(?:bridge-client|file-actions)\.js$/.test(relative)) {
        let bytes = await fs.promises.readFile(path.join(STUDIO_ROOT, relative)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (bytes) {
          if (relative === 'seqtrak-studio.html') {
            const bluetooth = process.platform === 'darwin' ? '<meta name="seqtrak-local-bluetooth"><meta name="seqtrak-local-wifi-scan">' : '';
            bytes = bytes.toString().replace('</head>', '<meta name="seqtrak-local-wifi" content="discover">' + bluetooth + '</head>');
          }
          res.writeHead(200, { 'Content-Type': STUDIO_MIME[path.extname(relative)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
          res.end(bytes);
          return;
        }
      }
      res.writeHead(404); res.end('Studio file not found');
      return;
    }
    if (req.method === 'OPTIONS') {
      if (PREFLIGHT_OK.has(p)) {
        res.writeHead(204, Object.assign({}, CORS, {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Allow-Private-Network': 'true',
          'Access-Control-Max-Age': '600',
        }));
      } else {
        res.writeHead(403);
      }
      res.end();
      return;
    }

    if (req.method === 'GET' && p === '/events') { bridge.addClient(req, res, url, isHostedStudio(req)); return; }

    if (req.method === 'POST' && p === '/result') {
      const obj = JSON.parse((await readBody(req)) || '{}');
      if (bridge.busy?.files && obj.id === bridge.busy.id && !isHostedStudio(req)) {
        res.writeHead(403); res.end(); return;
      }
      bridge.onResult(obj);
      res.writeHead(204, CORS); res.end();
      return;
    }

    if (req.method === 'POST' && p === '/state') {
      const obj = JSON.parse((await readBody(req)) || '{}');
      bridge.reportState(obj);
      res.writeHead(204, CORS); res.end();
      return;
    }

    if (req.method === 'GET' && p === '/status') { sendJson(res, 200, bridge.status(mode, PORT), CORS); return; }

    if (req.method === 'GET' && p === '/state') {
      sendJson(res, 200, { at: bridge.lastStateAt || null, state: bridge.lastState, humanized: humanizeState(bridge.lastState) }, CORS);
      return;
    }

    if (req.method === 'GET' && p === '/bridge-client.js') {
      fs.readFile(path.join(STUDIO_ROOT, 'mcp/bridge-client.js'), (err, data) => {
        if (err) { res.writeHead(404, CORS); res.end('bridge-client.js not found next to seqtrak-mcp.js'); return; }
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }, CORS));
        res.end(data);
      });
      return;
    }

    // Tool execution endpoint for proxy instances and curl testing.
    // Deliberately NOT CORS-enabled and rejects browser requests (Origin header) so random web pages cannot drive the device.
    if (req.method === 'POST' && p === '/tool') {
      if (req.headers.origin) { sendJson(res, 403, { error: 'forbidden from browsers' }); return; }
      if (!String(req.headers['content-type'] || '').includes('application/json')) { sendJson(res, 415, { error: 'Content-Type must be application/json' }); return; }
      const obj = JSON.parse((await readBody(req)) || '{}');
      if (!obj || typeof obj.name !== 'string') { sendJson(res, 400, { error: 'expected {"name": "...", "arguments": {...}}' }); return; }
      if (!TOOL_MAP.has(obj.name)) { sendJson(res, 404, errorResult(`Unknown tool: ${obj.name}`)); return; }
      const result = await runToolLocal(obj.name, obj.arguments || {});
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && (p === '/' || p === '/monitor')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(MONITOR_HTML);
      return;
    }

    res.writeHead(404, CORS);
    res.end('not found');
  } catch (e) {
    log('http error on', req.method, p, e && e.message);
    if (!res.headersSent) sendJson(res, 400, { error: String(e && e.message ? e.message : e) }, CORS);
    else { try { res.end(); } catch (_) { /* ignore */ } }
  }
}

function listenOn(host) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handleHttp);
    srv.once('error', reject);
    srv.listen(PORT, host, () => {
      srv.removeListener('error', reject);
      srv.on('error', e => log('http server error:', e.message));
      resolve(srv);
    });
  });
}

function httpJson(method, p, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (_) { resolve({ status: res.statusCode, body: text }); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); });
    if (data) req.write(data);
    req.end();
  });
}

async function proxyTool(name, args) {
  const r = await httpJson('POST', '/tool', { name, arguments: args }, 10 * 60 * 1000);
  if (r.body && typeof r.body === 'object' && Array.isArray(r.body.content)) return r.body;
  return errorResult(`Bridge returned HTTP ${r.status}: ${safeJson(r.body)}`);
}

let becoming = null;
function becomeOwner() {
  if (!becoming) {
    becoming = becomeOwnerInner().finally(() => { becoming = null; });
  }
  return becoming;
}

async function becomeOwnerInner() {
  try {
    PORT = await contract.selectPort(configuredPort, process.env.SEQTRAK_BIND_PORT);
    servers.push(await listenOn('127.0.0.1'));
  } catch (e) {
    if (e && e.code === 'EADDRINUSE') {
      let info = null;
      try { info = (await httpJson('GET', '/status', undefined, 2000)).body; } catch (_) { info = null; }
      if (contract.compatible(info, configuredPort, PORT)) {
        mode = 'proxy';
        log(`port ${PORT} is held by another ${NAME} (pid ${info.pid}); running in proxy mode`);
      } else {
        mode = 'unavailable';
        log(`port ${PORT} is in use by another program; bridge unavailable`);
      }
    } else {
      mode = 'unavailable';
      log('cannot start HTTP bridge:', e && e.message);
    }
    return mode;
  }
  try {
    servers.push(await listenOn('::1'));
  } catch (e) {
    log(`IPv6 ::1:${PORT} not bound (${e && e.code}); IPv4 127.0.0.1 is fine`);
  }
  mode = 'owner';
  if (!keepaliveTimer) {
    keepaliveTimer = setInterval(() => {
      bridge.clients.forEach(c => { try { c.res.write(': ping\n\n'); } catch (_) { /* ignore */ } });
    }, 15000);
  }
  log(`bridge listening on http://127.0.0.1:${PORT}  (monitor: http://127.0.0.1:${PORT}/ )`);
  return mode;
}

const MONITOR_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SEQTRAK MCP</title>
<style>
body{font:13px/1.45 -apple-system,Helvetica,Arial,sans-serif;background:#c9ccd1;color:#2a2c30;margin:24px auto;padding:0 16px;max-width:1100px}
h1{font-size:17px;margin:0 0 12px}h2,summary{font-size:13px;font-weight:650;margin:22px 0 8px}
header{display:flex;justify-content:space-between;align-items:baseline}header a{color:#9d3925}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#999;margin-right:6px;vertical-align:middle}
.on{background:#19d3ff}.accent{color:#9d3925}
.table{overflow:auto;border-radius:5px}table{border-collapse:collapse;width:100%;background:#e4e6e8}
td,th{border-bottom:1px solid #c9ccd1;padding:7px 8px;text-align:left;vertical-align:top}
code,pre{font:12px Menlo,Consolas,monospace}
pre{background:#e4e6e8;padding:10px;max-height:360px;overflow:auto;margin:0}summary{cursor:pointer}
.succeeded{color:#1a7f37}.failed,.unknown,.not_sent{color:#c0392b}.running,.queued,.waiting-page,.waiting_for_result{color:#e8590c}
</style></head><body>
<header><h1>SEQTRAK <span class="accent">MCP</span></h1><a href="/studio/">打开 Studio</a></header>
<div id="st">加载中…</div>
<h2>命令</h2>
<div class="table"><table><thead><tr><th>时间</th><th>工具 → ST</th><th>参数（从 0 起）</th><th>结果</th><th>耗时</th></tr></thead><tbody id="log"></tbody></table></div>
<details><summary>网页状态</summary><pre id="state">暂无数据</pre></details>
<script>
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function tick(){
  fetch('/status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
    var html='<span class="dot '+(s.pageConnected?'on':'')+'" title="PID '+s.pid+' · '+esc(s.mode)+'"></span>'+(s.pageConnected?'已连接 '+s.clients.length+' 个页面':'等待 Studio 网页连接');
    html+=(s.busy?' · '+(s.busy.status==='waiting_for_result'?'等待原指令回执':'正在执行')+' <b>'+esc(s.busy.method)+'</b>':'')+(s.queued?' · 排队 '+s.queued:'');
    document.getElementById('st').innerHTML=html;
    var rows=s.history.map(function(h){
      return '<tr><td>'+new Date(h.t).toLocaleTimeString()+'</td><td>'+esc(h.tool||'')+' → <code>'+esc(h.method)+'</code><br>'+esc(h.id)+'</td><td><code>'+esc(JSON.stringify(h.args))+'</code></td><td class="'+esc(h.status)+'">'+esc(h.status)+(h.error?'<br>'+esc(h.error):'')+'</td><td>'+(h.ms!=null?h.ms+' ms':'')+'</td></tr>';
    });
    document.getElementById('log').innerHTML=rows.join('')||'<tr><td colspan="5">还没有命令</td></tr>';
  }).catch(function(){document.getElementById('st').innerHTML='<span class="dot"></span>桥接服务没有运行';});
  fetch('/state',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
    document.getElementById('state').textContent=s.state?('更新于 '+new Date(s.at).toLocaleTimeString()+'\\n'+JSON.stringify(s.humanized,null,2)):'暂无数据';
  }).catch(function(){});
}
setInterval(tick,1000);tick();
</script></body></html>`;

async function runTool(name, args) {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool: ${name}`);
  if (tool.local) return runToolLocal(name, args);
  if (mode !== 'owner' && mode !== 'proxy') await becomeOwner();
  if (mode === 'owner') return runToolLocal(name, args);
  if (mode === 'proxy') {
    try {
      return await proxyTool(name, args);
    } catch (e) {
      if (e?.code === 'ECONNREFUSED') {
        log('owner bridge went away; trying to take over port', PORT);
        mode = 'starting';
        await becomeOwner();
        if (mode === 'owner') return runToolLocal(name, args);
      }
      if (e?.code === 'ECONNRESET' || e?.code === 'ETIMEDOUT') {
        return errorResult('The bridge connection ended without a result. Check recent operations and read back the target before retrying.',
          { code: 'BRIDGE_RESULT_UNKNOWN' });
      }
      return errorResult(`Could not reach the SEQTRAK bridge on port ${PORT}: ${e && e.message ? e.message : e}`);
    }
  }
  return errorResult(`Port ${PORT} is in use by another program, so the SEQTRAK bridge cannot start. Free the port or set SEQTRAK_PORT.`);
}

function close() {
  clearInterval(keepaliveTimer);
  bridge.closeAll();
  servers.forEach(s => {
    try { s.close(); } catch (_) { /* ignore */ }
    if (typeof s.closeAllConnections === 'function') { try { s.closeAllConnections(); } catch (_) { /* ignore */ } }
  });
}

module.exports = { becomeOwner, runTool, close };
