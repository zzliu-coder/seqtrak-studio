/* Wi-Fi content routes shared by the local Studio and the MCP bridge. */
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { readWifiProject, writeWifiProject, restoreWifiProject, importWifiSound, importWifiSample, withWifiTransfer } = require('./seqtrak-wifi.cjs');
const archive = window.SeqtrakProjectArchive;
const catalog = window.SeqtrakContentCatalog;

async function contents(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return chunks;
}

module.exports = function createWifiRoutes({ fixedHost, allowRequest }) {
  let busy = false;
  let prepared;

  return async function wifiRoutes(req, res, url) {
    if (req.method !== 'POST') return false;
    const projectRoute = url.pathname.match(/^\/wifi\/(backup|prepare|write|restore)\/([1-8])$/);
    const importKind = url.pathname.match(/^\/wifi\/import-(sound|sample)$/)?.[1];
    const exportRoute = url.pathname.match(/^\/wifi\/export-(sound|sample)\/(\d{1,5})$/);
    const sampleIdentity = url.pathname.match(/^\/wifi\/sample-identity\/(\d{1,4})$/);
    const isStatus = url.pathname === '/wifi/status';
    if (!projectRoute && !importKind && !exportRoute && !sampleIdentity && !isStatus) return false;
    if (!allowRequest(req)) { res.writeHead(403).end(); return true; }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (busy) { res.writeHead(409).end('请等当前工程传输结束'); return true; }
    const host = fixedHost || req.headers['x-seqtrak-host'];
    if (!net.isIPv4(host || '') || host === '0.0.0.0') {
      res.writeHead(400).end('未读到真机的 Wi-Fi 地址，请确认真机已入网并连接 MIDI');
      return true;
    }
    const action = projectRoute?.[1];
    const slot = Number(projectRoute?.[2]);
    const isWrite = action === 'write' || action === 'restore';
    if (isWrite && (prepared?.slot !== slot || prepared.host !== host || req.headers['x-seqtrak-restore'] !== prepared.token)) {
      res.writeHead(409).end('请重新读取目标工程后再写入');
      return true;
    }

    busy = true;
    try {
      if (isStatus) {
        // Check the file service without sending data or entering content mode.
        const socket = net.createConnection({ host, port: 32000 });
        const connected = await new Promise(resolve => {
          socket.once('connect', () => resolve(true));
          socket.once('error', () => resolve(false));
          socket.setTimeout(1200, () => resolve(false));
        });
        socket.destroy();
        res.writeHead(connected ? 204 : 503).end();
        return true;
      }

      if (sampleIdentity) {
        const number = Number(sampleIdentity[1]);
        if (number < 512 || number > 1479) { res.writeHead(400).end('请选择有效的用户采样编号'); return true; }
        const frames = await withWifiTransfer(host, transfer => transfer.backupAsset(number, '', 0, 1, 4, { allowEmpty: true }));
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(window.createSeqtrakProjectTransfer.sampleIdentity(frames)));
        return true;
      }

      if (importKind) {
        const input = Buffer.concat(await contents(req));
        const imported = importKind === 'sample' ?
          await importWifiSample(host, input, decodeURIComponent(req.headers['x-seqtrak-name'] || 'sample.wav')) :
          await importWifiSound(host, input);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(imported));
        return true;
      }

      let file;
      if (exportRoute) {
        const [, kind, id] = exportRoute;
        const number = Number(id);
        const format = url.searchParams.get('format');
        if (number > 16383 || (format !== null && format !== 'syx' && !(kind === 'sample' && format === 'wav'))) {
          res.writeHead(400).end('请选择有效的素材编号和导出格式');
          return true;
        }
        const frames = await withWifiTransfer(host, transfer => transfer.backupAsset(number, '导出素材', 0, 1, kind === 'sample' ? 4 : 3));
        file = catalog.assetFile(frames, { kind, number, format });
      } else {
        let project, expected, sourceSlot;
        if (isWrite) {
          const previous = prepared.project;
          prepared = undefined;
          const entries = await archive.read(new Blob(await contents(req)));
          if (entries.length !== 1) throw new Error('请选择一个要恢复的工程');
          sourceSlot = entries[0].slot;
          if (action === 'write') {
            if (sourceSlot !== slot) throw new Error('草稿工程与目标工程不一致');
            await writeWifiProject(host, slot, archive.image(entries[0]), previous);
            res.writeHead(204).end();
            return true;
          }
          project = await restoreWifiProject(host, slot, archive.image(entries[0]), previous, value => { expected = value; });
        } else {
          prepared = undefined;
          project = await readWifiProject(host, slot);
          if (action === 'prepare') {
            prepared = { token: randomUUID(), host, slot, project };
            res.setHeader('X-Seqtrak-Restore', prepared.token);
          }
        }
        file = await archive.encode([{ slot, frames: project.blocks }]);
        if (expected) {
          const pair = new FormData();
          pair.set('readback', file);
          pair.set('expected', await archive.encode([{ slot: sourceSlot, frames: expected.blocks }]));
          file = await new Response(pair).blob();
        }
      }

      const data = Buffer.from(await file.arrayBuffer());
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': data.length }).end(data);
    } catch (error) {
      console.error(error.message);
      if ((action === 'backup' || action === 'prepare') && error.code === 'SEQTRAK_PROJECT_STREAM_INTERRUPTED' ||
          sampleIdentity && ['ECONNRESET', 'ETIMEDOUT'].includes(error.code)) {
        res.setHeader('X-Seqtrak-Retry', 'project-read');
      }
      res.writeHead(502).end(error.message);
    } finally { busy = false; }
    return true;
  };
};
