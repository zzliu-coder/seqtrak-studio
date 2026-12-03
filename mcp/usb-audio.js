'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { ToolError } = require('./runtime');

// Both Song and one-shot capture use the same device-specific native recorder.
// One-shot mode measures a quiet preroll, then waits for the MIDI hit before timing the tail.
async function captureUsb(target, seconds, { beforeHit, onReady } = {}) {
  const args = [path.join(__dirname, '../platform/audio/seqtrak-usb-audio.swift'), target, String(seconds)];
  if (beforeHit) args.push('--single-hit');
  let child;
  const recorded = new Promise((resolve, reject) => {
    child = execFile('/usr/bin/swift', args, { timeout: (seconds + 35) * 1000 }, (error, stdout, stderr) => {
      if (error) reject(new ToolError(stderr.trim() || 'SEQTRAK USB capture did not finish.'));
      else resolve(stdout);
    });
  });
  const lines = createInterface({ input: child.stdout });
  let ready, armed;
  const readyLine = new Promise(resolve => { ready = resolve; });
  const armedLine = new Promise(resolve => { armed = resolve; });
  lines.on('line', line => {
    if (line === 'READY') ready(true);
    if (line === 'ARMED') armed(true);
  });
  // Core Audio can terminate the child while Studio is being queried.
  child.stdin.on('error', () => {});
  const ended = recorded.then(() => false);
  try {
    if (!await Promise.race([readyLine, ended])) throw new ToolError('USB capture ended before it was ready.');
    if (beforeHit) {
      await beforeHit();
      child.stdin.write('ARM\n');
      if (!await Promise.race([armedLine, ended])) throw new ToolError('USB capture ended before the drum hit.');
    }
    if (onReady) await onReady();
    if (beforeHit) child.stdin.end('HIT\n');
    return JSON.parse((await recorded).trim().split('\n').at(-1));
  } finally {
    if (child.exitCode == null && child.signalCode == null) child.kill();
    await recorded.catch(() => {});
    lines.close();
  }
}

module.exports = { captureUsb };
