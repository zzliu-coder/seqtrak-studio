/* One command can read one local file and publish one new file through Studio. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

async function prepareFileTransfer({ source, output }) {
  const input = source && await fs.promises.stat(source);
  if (input && (!input.isFile() || !input.size)) throw new Error('Choose a non-empty input file.');
  let staged;
  if (output) {
    const existing = await fs.promises.lstat(output).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing) throw new Error('Choose a new output path. A file already exists there.');
    staged = path.join(path.dirname(output), '.seqtrak-' + randomUUID());
    await fs.promises.writeFile(staged, '', { flag: 'wx', mode: 0o600 });
  }

  const links = {};
  if (source) links.source = '/file/' + randomUUID();
  if (output) links.output = '/file/' + randomUUID();
  const abort = new AbortController();
  let reading = false, writing = false, savedBytes = 0;
  return {
    links,
    get savedBytes() { return savedBytes; },
    async serve(req, res, route) {
      if (req.method === 'GET' && route === links.source && !reading) {
        reading = true;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': input.size, 'Cache-Control': 'no-store' });
        await pipeline(fs.createReadStream(source), res, { signal: abort.signal });
        return true;
      }
      if (req.method === 'POST' && route === links.output && !writing) {
        writing = true;
        await pipeline(req, fs.createWriteStream(staged), { signal: abort.signal });
        const { size } = await fs.promises.stat(staged);
        if (!size) throw new Error('Studio returned an empty file.');
        // The destination becomes visible after the transfer. The link also protects a file created meanwhile.
        await fs.promises.link(staged, output);
        savedBytes = size;
        res.writeHead(204);
        res.end();
        return true;
      }
      return false;
    },
    async close() {
      abort.abort();
      if (staged) await fs.promises.rm(staged, { force: true });
    },
  };
}

module.exports = prepareFileTransfer;
