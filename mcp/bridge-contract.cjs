'use strict';

// Bump when the meaning or addressing of a command changes across processes.
const revision = 2;
function compatible(status, base, port) {
  return status?.server === 'seqtrak-mcp' && status.bridgeProtocol === revision &&
    status.configuredPort === base && status.port === port;
}
async function selectPort(base, binding) {
  const alternate = base <= 65435 ? base + 100 : base - 100;
  // Desktop has already chosen the endpoint and pinned its renderer relay to it.
  if (binding != null) {
    const port = Number(binding);
    if (port !== base && port !== alternate) throw new Error('桌面桥接端口与配置不匹配');
    return port;
  }
  function status(port) {
    return new Promise(resolve => {
      const req = require('node:http').get({ hostname: '127.0.0.1', port, path: '/status', agent: false }, res => {
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('error', () => resolve(null));
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch { resolve(null); }
        });
      });
      req.setTimeout(1000, () => req.destroy());
      req.on('error', () => resolve(null));
    });
  }
  // Keep using the upgraded service if the old owner later releases its port.
  const [primary, secondary] = await Promise.all([status(base), status(alternate)]);
  if (compatible(primary, base, base)) return base;
  if (compatible(secondary, base, alternate)) return alternate;
  if (primary?.server === 'seqtrak-mcp') {
    if (secondary) throw new Error('新版 SEQTRAK 桥接端口已被占用');
    return alternate;
  }
  return base;
}
module.exports = { revision, compatible, selectPort };
