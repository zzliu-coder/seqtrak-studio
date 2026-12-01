const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const cache = path.join(os.homedir(), 'Library', 'Caches', 'SEQTRAK Studio', 'factory-previews');

module.exports = function createFactoryPreviewRoute(allowRequest) {
  return async function factoryPreviewRoute(req, res, url) {
    if (req.method !== 'GET') return false;
    const catalog = url.pathname === '/preview/factory/catalog';
    const clip = /^\/preview\/factory\/(sound|sample)\/(\d{1,4})$/.exec(url.pathname);
    if (!catalog && !clip) return false;
    if (!allowRequest(req)) { res.writeHead(403).end(); return true; }
    const file = catalog ? path.join(cache, 'index.json') : path.join(cache, clip[1], Number(clip[2]) + '.wav');
    try {
      const bytes = await fs.readFile(file);
      res.writeHead(200, {
        'Content-Type': catalog ? 'application/json' : 'audio/wav',
        'Cache-Control': catalog ? 'no-store' : 'private, no-cache',
        'Content-Length': bytes.length,
      }).end(bytes);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(error.message);
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    }
    return true;
  };
};
