/* Local Studio backup files. USB transmission stays in project-transfer.js. */
(function () {
  'use strict';
  var format = 'seqtrak-usb-projects';
  var hex = Array.from({ length: 256 }, function (_, i) { return i.toString(16).padStart(2, '0'); });
  var attachmentTypes = [0x07, 0x08, 0x09, 0x0A];

  async function encode(slots) {
    var createdAt = new Date().toISOString();
    var projects = slots.map(function (slot) {
      return { slot: slot.slot, frames: slot.frames.map(function (frame) {
        return Array.from(frame, function (byte) { return hex[byte]; }).join('');
      }) };
    });
    var json = new Blob([JSON.stringify({ format: format, version: 1, createdAt: createdAt, projects: projects })]);
    var gzip = await new Response(json.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    var name = slots.length === 1 ? 'project-' + slots[0].slot : 'projects';
    return new File([gzip], 'seqtrak-' + name + '-' + createdAt.slice(0, 19).replace(/:/g, '') + '.json.gz', { type: 'application/gzip' });
  }

  async function read(file) {
    var signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    var stream = file.stream();
    if (signature[0] === 31 && signature[1] === 139) stream = stream.pipeThrough(new DecompressionStream('gzip'));
    var archive;
    try { archive = await new Response(stream).json(); }
    catch (_) { throw new Error('无法读取此文件，请选择 Studio 导出的工程备份'); }
    if (archive?.format !== format || archive.version !== 1 || !Array.isArray(archive.projects) || !archive.projects.length) {
      throw new Error('请选择 Studio 导出的工程备份');
    }
    var slots = new Set();
    return archive.projects.map(function (entry) {
      if (!Number.isInteger(entry?.slot) || entry.slot < 1 || entry.slot > 8 || slots.has(entry.slot) ||
          !Array.isArray(entry.frames) || entry.frames.length < 2 || entry.frames.some(function (frame) { return typeof frame !== 'string'; })) {
        throw new Error('备份中的工程清单不完整');
      }
      slots.add(entry.slot);
      var attachments = entry.frames.some(function (frame) { return attachmentTypes.includes(parseInt(frame.slice(16, 18), 16)); }) ||
        !/^0{24}$/.test(entry.frames[0].slice(26, 50));
      return { slot: entry.slot, frames: entry.frames, attachments: attachments };
    });
  }

  function image(entry, Image = window.SeqtrakProjectImage) {
    var count = entry.frames.filter(function (frame) { return frame.slice(16, 18) === '06'; }).length, index = 0;
    if (!count) throw new Error('备份没有工程主体');
    var frames = entry.frames.map(function (encoded, i) {
      if (encoded.length % 2 || !/^f043017f1c[0-7][0-9a-f][0-7][0-9a-f]0c(?:[0-7][0-9a-f])+f7$/i.test(encoded)) {
        throw new Error('备份含有无效的 SEQTRAK 数据帧');
      }
      var bytes = new Uint8Array(encoded.length / 2);
      for (var j = 0; j < bytes.length; j++) bytes[j] = parseInt(encoded.slice(j * 2, j * 2 + 2), 16);
      var valid = (bytes[5] << 7 | bytes[6]) === bytes.length - 9;
      if (i === 0) {
        // The header appends a four-byte size for every PCM stream in the backup.
        var pcmCount = (bytes[21] << 21) | (bytes[22] << 14) | (bytes[23] << 7) | bytes[24];
        valid = valid && bytes[8] === 2 && bytes.length === 27 + 4 * pcmCount &&
          bytes[9] === 0 && bytes[10] === entry.slot - 1 && bytes[11] === 0 && bytes[12] === 1;
      } else if (bytes[8] === 6) {
        valid = valid && bytes.length > 17 && bytes[9] === 0 && bytes[10] === entry.slot - 1 &&
          (bytes[11] << 7 | bytes[12]) === count && (bytes[13] << 7 | bytes[14]) === index++;
      } else {
        valid = valid && bytes.length > 17 && attachmentTypes.includes(bytes[8]);
      }
      var checksum = bytes.subarray(7, -1).reduce(function (sum, byte) { return sum + byte; }, 0);
      if (!valid || checksum % 128) throw new Error('工程 ' + entry.slot + ' 的第 ' + (i + 1) + ' 块损坏或缺失');
      return bytes;
    });
    return new Image(frames);
  }

  var archive = { encode: encode, read: read, image: image };
  if (typeof module === 'object' && module.exports) module.exports = archive;
  if (typeof window !== 'undefined') window.SeqtrakProjectArchive = archive;
})();
