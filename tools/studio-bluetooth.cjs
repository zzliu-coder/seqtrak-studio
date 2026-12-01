const path = require('node:path');
const { spawn } = require('node:child_process');

module.exports = function createBluetoothRoute(allowRequest) {
  let picker;
  return async function bluetoothRoute(req, res, url) {
    if (req.method !== 'POST' || url.pathname !== '/devices/bluetooth') return false;
    if (!allowRequest(req)) { res.writeHead(403).end(); return true; }
    if (process.platform !== 'darwin') { res.writeHead(501).end('此入口需要 Mac'); return true; }
    const reopen = !!picker;
    if (!picker) {
      const source = path.join(__dirname, 'bluetooth-midi.swift');
      const child = spawn('/usr/bin/swift', [source], { stdio: ['pipe', 'pipe', 'ignore'] });
      const ready = new Promise((resolve, reject) => {
        child.stdout.once('data', () => resolve());
        child.once('error', reject);
        child.once('close', () => reject(new Error('Bluetooth MIDI picker closed')));
      });
      child.stdin.on('error', () => {}); // A window can be closed while a reopen command is in flight.
      picker = { child, ready };
      child.once('close', () => { picker = undefined; });
    }
    try {
      const { child, ready } = picker;
      await ready;
      if (reopen) await new Promise((resolve, reject) => {
        child.stdin.write('show\n', error => error ? reject(error) : resolve());
      });
      res.writeHead(204).end();
    } catch (_) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }).end('无法打开蓝牙 MIDI。请在「音频 MIDI 设置」连接 SEQTRAK。');
    }
    return true;
  };
};
