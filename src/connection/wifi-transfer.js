/* Studio's Wi-Fi file operations. MIDI opens the device's content mode. */
(function () {
  'use strict';
  var config = document.querySelector('meta[name=seqtrak-local-wifi]');
  if (!config) return;
  var ST = window.ST, archive = window.SeqtrakProjectArchive;
  var discover = config.content === 'discover';

  async function hostAddress() {
    if (!discover) return '';
    if (!ST.isDuplex()) throw new Error('连接 MIDI 后可以读取真机的 Wi-Fi 地址');
    return ST.readWifiAddress();
  }

  async function send(route, host, options) {
    var headers = { 'X-Seqtrak-Host': host, ...options?.headers };
    var result = await fetch('/wifi/' + route, { method: 'POST', ...options, headers: headers });
    if (!result.ok) {
      var error = new Error(await result.text());
      if (result.headers.get('X-Seqtrak-Retry') === 'project-read') error.code = 'SEQTRAK_PROJECT_STREAM_INTERRUPTED';
      throw error;
    }
    return result;
  }

  async function readProject(slot, host) {
    var response = await send('backup/' + slot, host);
    var [entry] = await archive.read(await response.blob());
    return archive.image(entry);
  }

  window.SeqtrakWifi = {
    discover: discover,
    isReachable: async function (host) {
      var result = await fetch('/wifi/status', { method: 'POST', headers: { 'X-Seqtrak-Host': host } });
      return result.status === 204;
    },
    backup: function (slots) {
      var download = async function () {
        var host = await hostAddress();
        if (slots.length === 1) {
          var result = await send('backup/' + slots[0], host);
          return new File([await result.blob()], 'seqtrak-project-' + slots[0] + '-wifi.json.gz', { type: 'application/gzip' });
        }
        var entries = [];
        for (var slot of slots) {
          entries.push({ slot: slot, frames: (await readProject(slot, host)).blocks });
        }
        return archive.encode(entries);
      };
      return ST.isDuplex() ? ST.backupProjectOverWifi(download) : download();
    },
    readProject: async function (slot) { return readProject(slot, await hostAddress()); },
    prepareProject: async function (slot) {
      var host = await hostAddress();
      var response = await send('prepare/' + slot, host);
      var [entry] = await archive.read(await response.blob());
      var token = response.headers.get('X-Seqtrak-Restore');
      return {
        image: archive.image(entry),
        write: async function (image, beforeWrite) {
          image.data.forEach(window.createSeqtrakProjectTransfer.updateChecksum);
          var file = await archive.encode([{ slot: slot, frames: image.blocks }]);
          await beforeWrite();
          await send('write/' + slot, host, { headers: { 'X-Seqtrak-Restore': token }, body: file });
        },
        read: function () { return readProject(slot, host); }
      };
    },
    restore: async function (destination, sourceSlot, source, save, inContentMode) {
      var session = ST.connection.session, prepared;
      function assertSession() {
        if (session !== ST.connection.session) throw new Error('连接已切换，恢复已中止');
      }
      var restoreOnce = async function () {
        var host = await hostAddress();
        prepared = await send('prepare/' + destination, host);
        var [previous] = await archive.read(await prepared.blob());
        await save(archive.image(previous).blocks);
        var file = await archive.encode([{ slot: sourceSlot, frames: source.blocks }]);
        assertSession();
        var result = await send('restore/' + destination, host, {
          headers: { 'X-Seqtrak-Restore': prepared.headers.get('X-Seqtrak-Restore') }, body: file
        });
        if (!result.headers.get('Content-Type').startsWith('multipart/form-data')) {
          var [restored] = await archive.read(await result.blob());
          return { readback: archive.image(restored), expected: source };
        }
        var pair = await result.formData();
        var [restored] = await archive.read(pair.get('readback'));
        var [expected] = await archive.read(pair.get('expected'));
        return { readback: archive.image(restored), expected: archive.image(expected) };
      };
      try {
        return await inContentMode(restoreOnce);
      } catch (error) {
        if (prepared || error.code !== 'SEQTRAK_PROJECT_STREAM_INTERRUPTED') throw error;
      }
      // A failed preflight has not started a write. Reopen the read once.
      await new Promise(function (resolve) { setTimeout(resolve, 2200); });
      assertSession();
      return inContentMode(restoreOnce);
    },
    sampleIdentity: async function (number) {
      var response = await send('sample-identity/' + number, await hostAddress());
      return response.json();
    },
    importFile: function (file, isSample) {
      return ST.transferAssetOverWifi(async function () {
        var result = await send('import-' + (isSample ? 'sample' : 'sound'), await hostAddress(), {
          body: file, headers: { 'X-Seqtrak-Name': encodeURIComponent(file.name) }
        });
        return result.json();
      }, isSample ? '导入采样' : '导入音色');
    },
    exportFile: function ({ kind, number, format }) {
      return ST.transferAssetOverWifi(async function () {
        var route = 'export-' + kind + '/' + number + (format ? '?format=' + format : '');
        var result = await send(route, await hostAddress());
        var blob = await result.blob();
        var name = blob.type === 'audio/wav' ? 'sample-' + number + '.wav' : (kind === 'sample' ? 'element-' : 'sound-') + number + '.syx';
        return new File([blob], 'seqtrak-' + name, { type: blob.type });
      }, kind === 'sample' ? '导出采样' : '导出音色');
    }
  };
})();
