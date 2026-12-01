const http = require('node:http');

// Keep the desktop renderer's origin stable so Chromium keeps its existing
// localStorage and IndexedDB. The MCP service still handles every Studio request.
module.exports = function createStudioDesktopRelay(origin, bridgeOrigin) {
  const local = new URL(origin), bridge = new URL(bridgeOrigin);
  return http.createServer((req, res) => {
    const inputOrigin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if (req.headers.host !== local.host || inputOrigin && inputOrigin !== local.origin ||
        site && site !== 'same-origin' && site !== 'none') {
      res.writeHead(403).end();
      return;
    }

    const target = new URL(req.url, local), path = target.pathname;
    if (!/^\/(?:studio\/|preview\/factory\/|devices\/|wifi\/|file\/)/.test(path) &&
        !['/events', '/result', '/state', '/status'].includes(path)) {
      res.writeHead(404).end();
      return;
    }

    const headers = { ...req.headers, host: bridge.host };
    if (inputOrigin) headers.origin = bridge.origin;
    if (headers.referer?.startsWith(local.origin + '/')) {
      headers.referer = bridge.origin + headers.referer.slice(local.origin.length);
    }
    const upstream = http.request({
      hostname: bridge.hostname, port: bridge.port, path: path + target.search, method: req.method, headers
    }, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    });
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end('SEQTRAK bridge unavailable');
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
};
