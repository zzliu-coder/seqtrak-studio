const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

module.exports = function createWifiScanRoute(allowRequest) {
  const app = path.join(os.homedir(), 'Library', 'Caches', 'SEQTRAK Studio', 'WiFi Scan.app');
  const source = path.join(__dirname, 'wifi-scan.swift');
  const info = path.join(__dirname, 'wifi-scan-info.plist');
  const executable = path.join(app, 'Contents', 'MacOS', 'WiFi Scan');
  let building;
  let scanning;

  async function appReady() {
    const [binary, swift, plist] = await Promise.all([
      fs.stat(executable).catch(error => { if (error.code !== 'ENOENT') throw error; }),
      fs.stat(source),
      fs.stat(info),
    ]);
    if (binary && binary.mtimeMs >= Math.max(swift.mtimeMs, plist.mtimeMs)) return;
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.copyFile(info, path.join(app, 'Contents', 'Info.plist'));
    await run('/usr/bin/xcrun', ['swiftc', source, '-o', executable], { timeout: 20000 });
    await run('/usr/bin/codesign', ['--force', '--sign', '-', app], { timeout: 8000 });
  }

  async function scan(ask) {
    building ??= appReady().catch(error => { building = undefined; throw error; });
    await building;
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'seqtrak-wifi-'));
    const output = path.join(temporary, 'networks.json');
    try {
      await run('/usr/bin/open', ['-n', '-W', '-a', app, '--args', output, ...(ask ? ['--ask'] : [])], { timeout: 45000 });
      return JSON.parse(await fs.readFile(output, 'utf8'));
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  }

  return async function wifiScanRoute(req, res, url) {
    if (req.method !== 'POST' || url.pathname !== '/devices/wifi/scan') return false;
    if (!allowRequest(req)) { res.writeHead(403).end(); return true; }
    if (process.platform !== 'darwin') { res.writeHead(501).end(); return true; }
    scanning ??= scan(url.searchParams.get('access') === 'ask').finally(() => { scanning = undefined; });
    try {
      const result = await scanning;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    } catch (_) {
      res.writeHead(502).end();
    }
    return true;
  };
};
