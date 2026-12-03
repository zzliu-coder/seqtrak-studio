/* TCP transport shared by the CLI and the Studio local server. */
const net = require('node:net');
const { once } = require('node:events');

global.window ??= {};
window.SeqtrakProjectImage = require('../../src/project/project-image.js');
window.SeqtrakProjectArchive = require('../../src/project/project-archive.js');
require('../../src/library/content-catalog.js');
require('../../src/project/project-transfer.js');
require('../../src/library/sample-waveform.js');
require('../../src/library/wav-import.js');
require('../../src/library/sound-import.js');

async function openWifiSocket(host) {
  for (let attempt = 0; ; attempt++) {
    const socket = net.createConnection({ host, port: 32000 });
    socket.setTimeout(12000, () => socket.destroy(Object.assign(new Error('无线连接超时'), { code: 'ETIMEDOUT' })));
    try {
      await once(socket, 'connect');
      return socket;
    } catch (error) {
      socket.destroy();
      // The freshly started Wi-Fi service can refuse the first connection.
      if (error.code !== 'ECONNREFUSED' || attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
  }
}

async function withWifiTransfer(host, operation, progress = () => {}) {
  const socket = await openWifiSocket(host);
  socket.setNoDelay(true);
  const transfer = window.createSeqtrakProjectTransfer(
    frame => socket.write(Buffer.from(frame)),
    () => {},
    progress,
    { manageContentMode: false, responseTimeout: 10000 }
  );

  let remaining = Buffer.alloc(0);
  socket.on('data', data => {
    remaining = Buffer.concat([remaining, data]);
    // A SysEx frame can span several TCP segments, and TCP can batch frames.
    for (let end = remaining.indexOf(0xf7); end !== -1; end = remaining.indexOf(0xf7)) {
      if (remaining[0] !== 0xf0) {
        socket.destroy(new Error('无线数据不是 SEQTRAK SysEx 帧'));
        return;
      }
      transfer.receive(Array.from(remaining.subarray(0, end + 1)));
      remaining = remaining.subarray(end + 1);
    }
  });
  const disconnected = new Promise((_, reject) => {
    socket.once('error', reject);
    socket.once('close', () => reject(new Error('无线传输过程中连接中断')));
  });
  try {
    return await Promise.race([operation(transfer), disconnected]);
  } finally {
    socket.end();
  }
}

async function readWifiBackup(host, slot, progress) {
  const project = await readWifiProject(host, slot, progress);
  return window.SeqtrakProjectArchive.encode([{ slot, frames: project.blocks }]);
}

async function readWifiProject(host, slot, progress) {
  try {
    return await withWifiTransfer(host, transfer => transfer.backup(slot - 1, 'Wi-Fi', 0, 1), progress);
  } catch (cause) {
    if (!['ECONNRESET', 'ETIMEDOUT'].includes(cause.code)) throw cause;
    const error = new Error('Wi-Fi 传输中断，工程 ' + slot + ' 未读完', { cause });
    error.code = 'SEQTRAK_PROJECT_STREAM_INTERRUPTED';
    throw error;
  }
}

async function writeWifiProject(host, slot, project, previous, allowAssetImport = false) {
  // Each content request uses its own TCP connection, as for independent asset uploads.
  const transport = {
    readAsset: (...args) => withWifiTransfer(host, transfer => transfer.backupAsset(...args)),
    write: (...args) => withWifiTransfer(host, transfer => transfer.writeAsset(...args)),
  };
  const planner = window.createSeqtrakProjectTransfer(null, () => {}, () => {}, { manageContentMode: false });
  return planner.restore(project, 'Wi-Fi', 0, 1, slot - 1, undefined, {
    allowAssetImport, reuseAssetsFrom: previous, transport,
  });
}

async function restoreWifiProject(host, slot, project, previous, onExpected) {
  const expected = await writeWifiProject(host, slot, project, previous, true);
  onExpected?.(expected);
  // Let the instrument reload the project before starting a new transfer.
  await new Promise(resolve => setTimeout(resolve, 2200));
  return readWifiProject(host, slot);
}

async function importWifiSound(host, bytes) {
  const sound = window.SeqtrakSoundImport;
  // Detach frames from Buffer so the transport can rewrite the checksum on a copy.
  return sound.upload(sound.build(new Uint8Array(bytes)),
    blocks => withWifiTransfer(host, transfer => transfer.writeAsset(blocks, '导入音色', 0, 1)),
    number => withWifiTransfer(host, transfer => transfer.backupAsset(number, '音色读回', 0, 1, 3)));
}

function importWifiSample(host, bytes, name) {
  const wav = window.SeqtrakWavImport;
  return wav.upload(wav.build(bytes, name),
    blocks => withWifiTransfer(host, transfer => transfer.writeAsset(blocks, '导入采样', 0, 1)),
    number => withWifiTransfer(host, transfer => transfer.backupAsset(number, '采样读回', 0, 1)));
}

module.exports = readWifiBackup;
module.exports.withWifiTransfer = withWifiTransfer;
module.exports.readWifiProject = readWifiProject;
module.exports.writeWifiProject = writeWifiProject;
module.exports.restoreWifiProject = restoreWifiProject;
module.exports.importWifiSound = importWifiSound;
module.exports.importWifiSample = importWifiSample;
