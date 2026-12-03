/* 内容模式、块传输和逐包应答。 */
(function () {
  'use strict';
  function updateChecksum(block) {
    var sum = 0;
    for (var i = 7; i < block.length - 2; i++) sum += block[i];
    block[block.length - 2] = -sum & 127;
  }
  function assetNumber(frame) { return frame[9] * 128 + frame[10]; }
  function sampleIdentity(frames) {
    var element = frames.find(frame => frame[8] === 8);
    if (!element) return null;
    return { uuid: window.SeqtrakContentCatalog.uuid(element.slice(15, 34)),
      waveform: frames.some(frame => frame[8] === 9) ? window.SeqtrakProjectImage.sampleWaveNumber(element) : null };
  }
  async function inspectSamples(samples, readSample, projectAt) {
    var rows = [], available = [];
    for (var sample of samples) {
      var row = { ...sample, status: 'absent' };
      rows.push(row);
      var identity = await readSample(sample.number);
      if (!identity) continue;
      if (identity.uuid !== sample.uuid) {
        row.status = 'replaced';
        continue;
      }
      row.status = 'ready';
      available.push({ row: row, waveform: identity.waveform });
    }
    if (!available.length) return rows;
    for (var slot = 1; slot <= 8; slot++) {
      var project = await projectAt(slot);
      var attachments = project.attachments();
      for (var { row, waveform } of available) {
        if (project.assetReferenceOffsets(8, row.number).length || attachments.some(function (frame) {
          return (frame[8] === 8 && assetNumber(frame) === row.number) ||
            (frame[8] === 9 && assetNumber(frame) === waveform);
        })) {
          row.status = 'referenced';
          (row.projects ??= []).push(slot);
        }
      }
    }
    return rows;
  }
  window.createSeqtrakProjectTransfer = function (tx, need, progress, { manageContentMode = true, responseTimeout = 4000, getSession = () => 0 } = {}) {
    var waiter = null, buffered = null;
    var projectAttachments = [0x07, 0x08, 0x09, 0x0A];
    var imageType = window.SeqtrakProjectImage;
    function isTemporarySample(frame) {
      var id = assetNumber(frame);
      return frame[8] === 8 && id >= 1480 && id < 1536;
    }
    function assertSession(session) {
      if (session !== getSession()) throw new Error('连接已切换，传输中断');
    }
    async function sleep(ms) {
      var session = getSession();
      await new Promise(resolve => setTimeout(resolve, ms));
      assertSession(session);
    }
    function PX(a) { return [0xF0, 0x43, 0x10, 0x7F, 0x1C, 0x0C].concat(a, [0xF7]); }
    function next(ms, pred) {
      var index = buffered ? buffered.findIndex(pred) : -1;
      if (index >= 0) return Promise.resolve(buffered.splice(index, 1)[0]);
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () { waiter = null; resolve(null); }, ms);
        waiter = {
          receive: function (packet) {
            if (!pred(packet)) return false;
            clearTimeout(timer); waiter = null; resolve(packet);
            return true;
          },
          cancel: function (message) {
            clearTimeout(timer); waiter = null; reject(new Error(message));
          }
        };
      });
    }
    function blockMsg(d) {
      return d[1] === 0x43 && d[4] === 0x1C && d[7] === 0x0C && ((d[2] === 1 && (d[8] === 2 || d[8] === 3 || d[8] === 4 || d[8] === 6 || projectAttachments.includes(d[8]))) || (d[8] === 1 && (d[9] === 0x21 || d[9] === 0x22)));
    }
    function ack(block, status) {
      var index = block[8] === 6 || projectAttachments.includes(block[8]) ? block.slice(13, 15) : [0, 0];
      var a = [0xf0, 0x43, 0, 0x7f, 0x1c, 0, 0x0c, 0x0c, 1, status ?? 0x21, 0, 0]
        .concat(block.slice(8, 11), index, [0, 0]);
      var sum = a.slice(7).reduce(function (total, byte) { return total + byte; }, 0);
      a.push((128 - (sum & 127)) & 127, 0xf7);
      tx(a, true);
    }
    function validChecksum(block) {
      return block.slice(7, -1).reduce(function (sum, byte) { return sum + byte; }, 0) % 128 === 0;
    }
    function enterContent() {
      tx(PX([1, 0x10, 0x2F, 1]), true);
      return sleep(500).then(function () { tx(PX([1, 0x10, 0x01, 1]), true); return sleep(500); });
    }
    function exitContent() {
      tx(PX([1, 0x10, 0x01, 0]), true);
      return sleep(300).then(function () { tx(PX([1, 0x10, 0x2F, 0]), true); });
    }
    async function reopenContent() {
      await exitContent();
      await sleep(2400);
      await enterContent();
    }
    async function withContent(read, isReady) {
      need();
      var session = getSession();
      buffered = [];
      try {
        if (manageContentMode) {
          await enterContent();
          if (isReady && !await isReady()) {
            // Back-to-back Wi-Fi transfers can reach the instrument while it is leaving content mode.
            await sleep(600);
            await enterContent();
            if (!await isReady()) throw new Error('真机未进入 Wi-Fi 内容模式，请重试');
          }
        }
        return await read();
      } finally {
        buffered = null;
        assertSession(session);
        if (manageContentMode) {
          await exitContent();
          if (isReady) await sleep(500);
        }
      }
    }
    async function readContent(type, id, label, f0, f1, reopenIfMissing = type === 2) {
      buffered.length = 0;
      var high = id >> 7, low = id & 127;
      var bodyType = type + 4;
      var item = type === 2 ? '工程 ' + (id + 1) : type === 3 ? '音色 ' + id : '采样 ' + id;
      var request = [0xf0, 0x43, 0x20, 0x7f, 0x1c, 0x0c, type, high, low, 0xf7];
      function contentReply(d) {
        return blockMsg(d) && (d[2] === 1 && d[8] === type && d[9] === high && d[10] === low ||
          d[8] === 1 && d[9] === 0x22 && d[12] === type && d[13] === high && d[14] === low);
      }
      var reply = next(responseTimeout, contentReply);
      tx(request, true);
      var block = await reply;
      if (manageContentMode && ((!block && reopenIfMissing) || (block && block[8] === 1 && block[11] === 0x09))) {
        // USB can be silent while firmware reloads a project or saves a new waveform.
        // Reopen the read session once. Do not replay an acknowledged write.
        await reopenContent();
        reply = next(responseTimeout, contentReply);
        tx(request, true);
        block = await reply;
      }
      if (!block || block[8] !== type || block[9] !== high || block[10] !== low || !validChecksum(block)) {
        var error = new Error('未收到有效的' + item + '备份头');
        if (!manageContentMode && type === 2) error.code = 'SEQTRAK_PROJECT_STREAM_INTERRUPTED';
        throw error;
      }
      if (type !== 2 && block[11] === 0 && block[12] === 0) {
        ack(block);
        return [block];
      }
      var frames = [block], received = 0, expected = 0;
      do {
        reply = next(responseTimeout, function (d) {
          return blockMsg(d) && d[2] === 1 && (d[8] === bodyType || type === 2 && projectAttachments.includes(d[8]) ||
            (type === 3 || type === 4) && (d[8] === 9 || d[8] === 10));
        });
        ack(block);
        block = await reply;
        if (!block) {
          var error = new Error(item + '读取中断，只收到 ' + received + ' 个数据块');
          if (type === 2) error.code = 'SEQTRAK_PROJECT_STREAM_INTERRUPTED';
          throw error;
        }
        if (!validChecksum(block)) throw new Error(item + '数据块校验失败');
        // Sound, Element and waveform attachments have their own indices, before the 06 stream.
        if (block[8] === bodyType) {
          var index = (block[13] << 7) | block[14];
          if (!received) expected = (block[11] << 7) | block[12];
          if (block[9] !== high || block[10] !== low || index !== received || expected === 0) {
            var error = new Error(item + '读取不完整，无法更新音序。请稍后重新读取');
            error.code = 'SEQTRAK_PROJECT_STREAM_INTERRUPTED';
            throw error;
          }
          received++;
          if (label && (received % 10 === 0 || received === expected)) {
            progress(label, f0 + (f1 - f0) * received / expected, '读取' + item + ' · ' + received + ' / ' + expected);
          }
        }
        frames.push(block);
      } while (received === 0 || received < expected);
      ack(block);
      return frames;
    }
    async function readProject(slot, label, f0, f1) {
      var frames;
      try {
        frames = await readContent(2, slot, label, f0, f1);
      } catch (error) {
        if (!manageContentMode || error.code !== 'SEQTRAK_PROJECT_STREAM_INTERRUPTED') throw error;
        await reopenContent();
        frames = await readContent(2, slot, label, f0, f1, false);
      }
      return new imageType(frames);
    }
    function backup(proj, label, f0, f1) {
      return withContent(function () { return readProject(proj, label, f0, f1); });
    }
    async function* readProjects(label, f0, f1) {
      var step = (f1 - f0) / 8;
      for (var slot = 0; slot < 8; slot++) {
        yield await readProject(slot, label, f0 + slot * step, f0 + (slot + 1) * step);
      }
    }
    function backupProjects(label, f0, f1) {
      return withContent(async function () {
        var projects = [];
        for await (var project of readProjects(label, f0, f1)) projects.push(project);
        return projects;
      });
    }
    async function deleteSamples(samples, label, dryRun, requireStopped, wireless) {
      var session = getSession();
      var checked = wireless && await inspectSamples(samples, wireless.sample, wireless.project);
      assertSession(session);
      if (checked && (dryRun || !checked.some(row => row.status === 'ready'))) return checked;
      var results = await withContent(async function () {
        var rows = checked || await inspectSamples(samples,
          async number => sampleIdentity(await readContent(4, number)), slot => readProject(slot - 1, label, (slot - 1) / 10, slot / 10));
        if (dryRun) return rows;
        var interrupted;
        for (var row of rows.filter(function (item) { return item.status === 'ready'; })) {
          if (!interrupted) {
            try {
              requireStopped();
              var block = [0xf0, 0x43, 0, 0x7f, 0x1c, 0, 6, 0x0c, 1, 0x42, 0, row.number >> 7, row.number & 127, 0, 0xf7];
              updateChecksum(block);
              tx(block, true);
              row.status = 'sent';
              await sleep(800);
              continue;
            } catch (error) { interrupted = error.message; }
          }
          row.status = 'not_sent';
          row.error = interrupted;
        }
        return rows;
      });
      if (!results.some(function (row) { return row.status === 'sent'; })) return results;
      progress(label, 0.9, '核对设备素材库');
      try {
        var catalog = await readCatalog();
        for (var row of results) if (row.status === 'sent') {
          row.status = catalog.elements.some(function (asset) { return asset.uuid === row.uuid; }) ? 'still_in_library' : 'deleted';
        }
      } catch (error) {
        for (var row of results) if (row.status === 'sent') {
          row.status = 'unconfirmed';
          row.error = error.message;
        }
      }
      return results;
    }
    function backupAsset(id, label, f0, f1, type = 4, { allowEmpty = false, reopenIfMissing = false } = {}) {
      if (!Number.isInteger(id) || id < 0 || id > 0x3fff) return Promise.reject(new Error('素材编号超出范围'));
      return withContent(async function () {
        var frames = await readContent(type, id, label, f0, f1, reopenIfMissing);
        if (frames.length === 1 && !allowEmpty) throw new Error('素材 ' + id + ' 没有独立文件');
        return frames;
      });
    }
    function readCatalog() {
      return withContent(async function () {
        var directory = window.SeqtrakContentCatalog, queries = directory.queries();
        var sounds = new Map(), elements = new Map();
        for (var i = 0; i < queries.length; i++) {
          var address = queries[i];
          var reply = next(responseTimeout, function (d) {
            return d[2] === 0 && d[4] === 0x1c && d[7] === 0x0c && address.every(function (b, k) { return d[k + 8] === b; });
          });
          tx([0xf0, 0x43, 0x20, 0x7f, 0x1c, 0x0c].concat(address, [0xf7]), true);
          var block = await reply;
          if (!block || !validChecksum(block)) throw new Error('素材目录读取中断');
          ack(block, 0x22);
          if (block[11] !== 0 || block[12] > 1) throw new Error('此素材目录含多个数据块，尚未支持读取');
          var entries = directory.rows(address[0], block.slice(15, -2), address);
          var table = address[0] === 0x0c ? sounds : elements;
          entries.forEach(function (row) { table.set(row.number, { ...table.get(row.number), ...row }); });
          progress('读取素材目录', (i + 1) / (queries.length + 1), (i + 1) + ' / ' + queries.length);
        }
        var sorted = function (table) { return Array.from(table.values()).sort(function (a, b) { return a.number - b.number; }); };
        return { sounds: sorted(sounds), elements: sorted(elements) };
      });
    }
    async function verifyElement(element, label, fraction, readAsset = backupAsset) {
      var id = (element[9] << 7) | element[10];
      var asset = await readAsset(id, label, fraction, fraction);
      if (asset.length !== 2 || !imageType.libraryFrameMatches(element, asset[1])) {
        throw new Error('机器上的采样设置 ' + id + ' 与备份不同，已停止写入');
      }
    }
    function registeredSampleMatches(frame, audio, content) {
      var stored = content.at(-1);
      if (!stored) return false;
      var expected = frame;
      if (audio) {
        expected = frame.slice();
        imageType.sampleWaveNumber(expected, imageType.sampleWaveNumber(stored));
      }
      if (!imageType.libraryFrameMatches(expected, stored, true)) return false;
      if (!audio) return content.length === 1;
      var actualAudio = window.SeqtrakSampleWaveform.wav(content);
      return actualAudio && audio.length === actualAudio.length && audio.every(function (byte, i) { return byte === actualAudio[i]; });
    }
    async function registerProjectAssets(img, files, available, previousImage, label, position, readAsset, write) {
      var words = function (value, size) {
        return Array.from({ length: size }, function (_, i) { return (value >> (7 * (size - 1 - i))) & 127; });
      };
      var parts = img.attachments(), waveParts = new Map(), usedWaves = new Set();
      var previous = previousImage ? previousImage.attachments() : [];
      var previousMatch = function (frame) {
        return previous.find(function (saved) {
          return saved[8] === frame[8] && !isTemporarySample(saved) && imageType.assetUuidMatches(frame, saved);
        });
      };
      for (var part of parts) {
        if (part[8] < 9) continue;
        var key = assetNumber(part);
        if (!waveParts.has(key)) waveParts.set(key, []);
        waveParts.get(key).push(part);
      }
      var samplers = [];
      for (var [key, frame] of files) {
        if (frame[8] !== 8) continue;
        var existing = available.get(key) || [];
        var number = assetNumber(frame), waveNumber = imageType.sampleWaveNumber(frame);
        var wave = waveParts.get(waveNumber) || [], asset = wave.concat([frame]);
        var offsets = img.assetReferenceOffsets(8, number);
        if (!offsets.length) return null;
        if (wave.length) usedWaves.add(waveNumber);
        var temporary = isTemporarySample(frame);
        var reuse = !temporary && asset.length === existing.length && asset.every(function (entry, index) {
          return imageType.libraryFrameMatches(entry, existing[index], wave.length === 0);
        });
        var audio = reuse ? null : window.SeqtrakSampleWaveform.wav(asset);
        if (temporary && (!audio || !wave.some(function (block) { return block[8] === 9; }))) return null;
        if (!reuse) {
          var saved = previousMatch(frame);
          if (saved) {
            var savedWave = imageType.sampleWaveNumber(saved);
            var savedAsset = previous.filter(function (part) { return part[8] >= 9 && assetNumber(part) === savedWave; }).concat([saved]);
            var waveSettings = wave.find(function (part) { return part[8] === 9; });
            var sameWave = !audio || (waveSettings && imageType.libraryFrameMatches(waveSettings,
              savedAsset.find(function (part) { return part[8] === 9; }), true));
            if (sameWave && registeredSampleMatches(frame, audio, savedAsset)) { existing = savedAsset; reuse = true; }
          }
        }
        samplers.push({ number: number, frame: frame, asset: reuse ? existing : asset, offsets: offsets,
          temporary: temporary, reuse: reuse, audio: audio });
      }
      var sounds = [];
      for (var [key, frame] of files) {
        if (frame[8] !== 7) continue;
        var existing = available.get(key) || [];
        if (existing.length === 1 && imageType.libraryFrameMatches(frame, existing[0])) {
          sounds.push({ existing: existing, reuse: true });
          continue;
        }
        var sound = window.SeqtrakSoundImport.fromProject(frame, img.blocks[0], parts, usedWaves);
        if (!sound) return null;
        var offsets = img.assetReferenceOffsets(7, assetNumber(frame));
        if (!offsets.length || !offsets.every(function (offset) { return img.soundWaveFieldsMatch(offset, sound.fields); })) return null;
        sound.source.waves.forEach(function (_, id) { usedWaves.add(id); });
        var saved = previousMatch(frame);
        var savedSound = saved && window.SeqtrakSoundImport.fromProject(saved, previousImage.blocks[0], previous, new Set());
        var fields = savedSound && window.SeqtrakSoundImport.matchingFields(sound.source, savedSound.source);
        if (fields) sounds.push({ reuse: true, existing: savedSound.frames.slice(1), fields: fields, offsets: offsets });
        else sounds.push({ sound: sound, offsets: offsets, existing: existing,
          reuse: sound.frames.length === existing.length + 1 && existing.every(function (entry, i) {
            return imageType.libraryFrameMatches(sound.frames[i + 1], entry);
          }) });
      }
      var stageIndependently = samplers.length > 1 || samplers.some(function (sample) {
        return sample.temporary || sample.asset.length === 1;
      }) || sounds.some(function (sound) { return !sound.reuse || sound.fields; });
      if (usedWaves.size !== waveParts.size || !stageIndependently) return null;
      var body = img.blocks[0].slice();
      var prepared = new imageType([body].concat(img.data.map(function (block) { return block.slice(); })));
      var attachments = [];
      for (var asset of sounds) {
        if (asset.reuse) {
          if (asset.fields) asset.offsets.forEach(function (offset) {
            prepared.assignSoundAsset(offset, assetNumber(asset.existing.at(-1)), asset.fields);
          });
          attachments.push.apply(attachments, asset.existing);
          continue;
        }
        var soundReadback, soundFields;
        var result = await window.SeqtrakSoundImport.upload(asset.sound,
          function (frames) { return write(frames, label, position, position); },
          function (id) { return readAsset(id, label, position, position, 3); },
          function (frames, fields) { soundReadback = frames; soundFields = fields; });
        asset.offsets.forEach(function (offset) { prepared.assignSoundAsset(offset, result.number, soundFields); });
        attachments.push.apply(attachments, soundReadback);
      }
      for (var sample of samplers) {
        var content = sample.asset, resolved = assetNumber(content[content.length - 1]);
        if (!sample.reuse) {
          var waveAudio = sample.audio, transferNumber = sample.temporary ? 515 : sample.number;
          if (sample.temporary) {
            // A temporary recording ID belongs to a specific project and key. Stage the
            // identical Element at a user-library transfer address, as for WAV imports.
            var element = sample.frame.slice();
            element[9] = transferNumber >> 7; element[10] = transferNumber & 127;
            content = content.slice(0, -1).concat([element]);
          }
          var channels = waveAudio ? waveAudio[22] : 0;
          var size = waveAudio ? (waveAudio.length - 44) / channels : 0;
          var lengths = Array.from({ length: channels }, function () { return words(size, 4); }).flat();
          var headerBody = [12, 4].concat(words(transferNumber, 2), [0, 1, 0, 0, 0, 0, 0, 0, 0, channels ? 1 : 0], words(channels, 4), lengths);
          var header = [0xf0, 0x43, 0x01, 0x7f, 0x1c].concat(words(headerBody.length, 2), headerBody, [0, 0xf7]);
          var ack = await write([header].concat(content), label, position, position);
          resolved = ack[17] * 128 + ack[18];
          if (resolved < 512 || resolved >= 1480) throw new Error('真机未确认新的素材库采样编号，工程未写入');
          await sleep(1200);
          content = (await readAsset(resolved, label, position, position)).slice(1);
          if (!registeredSampleMatches(sample.frame, waveAudio, content)) {
            throw new Error('采样 ' + resolved + ' 读回不一致，工程未写入');
          }
        }
        var waveNumber = content.some(function (block) { return block[8] === 9; }) ?
          imageType.sampleWaveNumber(content[content.length - 1]) : null;
        sample.offsets.forEach(function (offset) { prepared.assignSamplerAsset(offset, resolved, waveNumber); });
        for (var block of content) {
          if (!attachments.some(function (saved) { return imageType.libraryFrameMatches(saved, block); })) attachments.push(block);
        }
      }
      attachments.sort(function (a, b) { return b[8] - a[8] || assetNumber(a) - assetNumber(b); });
      prepared.data.forEach(updateChecksum);
      prepared.blocks = [body].concat(attachments, prepared.data);
      return prepared;
    }
    async function restore(img, label, f0, f1, destination, beforeWrite, { allowAssetImport = false, reuseAssetsFrom, transport } = {}) {
      need();
      var session = getSession();
      var readAsset = (...args) => { assertSession(session); return (transport ? transport.readAsset : backupAsset)(...args); };
      var write = (...args) => { assertSession(session); return (transport ? transport.write : writeBlocks)(...args); };
      var blocks = img.blocks, reuseReferences = false, verification = null;
      var extended = img.hasExtendedAssets(), element = extended ? null : img.elementReference();
      if (extended || element && allowAssetImport) {
        var expected = img.attachments(), available = [], files = new Map();
        var previous = reuseAssetsFrom ? reuseAssetsFrom.attachments() : [];
        var sameAssets = previous.length === expected.length && expected.every(function (frame, i) {
          return imageType.libraryFrameMatches(frame, previous[i]);
        });
        var references = new Map();
        for (var frame of expected) {
          if (frame[8] === 7 || frame[8] === 8) references.set(frame[8] + ':' + (frame[9] * 128 + frame[10]), frame);
        }
        var previousElement = element && previous.length === 1 && imageType.libraryFrameMatches(element, previous[0], true) ? previous[0] : null;
        var temporaryCount = Array.from(references.values()).filter(isTemporarySample).length;
        var waveCount = expected.filter(function (frame) { return frame[8] === 9; }).length;
        var stageTemporary = allowAssetImport && temporaryCount > 0 &&
          (waveCount > 1 || expected.some(function (frame) { return frame[8] === 7; }));
        if (previousElement) {
          files.set('8:' + assetNumber(element), [previousElement]);
        } else if (stageTemporary || !temporaryCount && !sameAssets) {
          var readReferences = async function (read) {
            for (var frame of references.values()) {
              if (isTemporarySample(frame)) continue;
              var file = await read(frame);
              var content = file.slice(1);
              files.set(frame[8] + ':' + assetNumber(frame), content);
              available.push.apply(available, content);
            }
          };
          if (transport) await readReferences(function (frame) {
            return readAsset(assetNumber(frame), label, f0, f0, frame[8] - 4, { allowEmpty: true });
          });
          else await withContent(function () {
            return readReferences(function (frame) { return readContent(frame[8] - 4, assetNumber(frame), label, f0, f0); });
          });
        }
        available.sort(function (a, b) { return b[8] - a[8] || assetNumber(a) - assetNumber(b); });
        reuseReferences = !temporaryCount && (sameAssets || (expected.length === available.length && expected.every(function (frame, i) {
          return imageType.libraryFrameMatches(frame, available[i]);
        })));
        if (!reuseReferences && allowAssetImport && (!temporaryCount || stageTemporary) && references.size &&
          files.size + temporaryCount === references.size) {
          if (beforeWrite) { await beforeWrite(); beforeWrite = null; }
          verification = await registerProjectAssets(img, references, files, reuseAssetsFrom, label, f0, readAsset, write);
          if (verification) { img = verification; blocks = img.blocks; reuseReferences = true; }
        }
        if (!reuseReferences && allowAssetImport && (element || stageTemporary || waveCount > 1)) {
          if (element) throw new Error('找不到采样设置在工程中的引用，目标工程未改动');
          throw new Error(waveCount > 1 ? '此备份的多波形布局还无法写回，目标工程未改动' : '此备份的素材布局还无法写回，目标工程未改动');
        }
        if (!reuseReferences && !allowAssetImport) {
          throw new Error('请先备份并恢复工程，把临时录音存入素材库，再编辑音序');
        }
      } else if (element) {
        await verifyElement(element, label, f0, readAsset);
        reuseReferences = true;
      }
      if (reuseReferences) {
        // Shared assets keep their IDs and the project refers to the files already on the machine.
        var header = Array.from(blocks[0].slice(0, 25));
        header[5] = 0; header[6] = 0x12; header.fill(0, 13); header.push(0, 0xf7);
        blocks = [header].concat(img.data);
      }
      if (beforeWrite) await beforeWrite();
      await write(blocks, label, f0, f1, destination);
      return verification;
    }
    async function writeBlocks(blocks, label, f0, f1, destination) {
      var session = getSession();
      if (manageContentMode) await enterContent();
      var n = 0, acknowledged;
      try {
        for (var q = 0; q < blocks.length; q++) {
          var b = blocks[q].slice();
          b[2] = 0;
          if (destination != null && (b[8] === 2 || b[8] === 6)) b[10] = destination;
          updateChecksum(b);
          var reply = next(responseTimeout, function (d) { return blockMsg(d) && d[8] === 1 && (d[9] === 0x21 || d[9] === 0x22); });
          tx(b, true);
          var r = await reply;
          if (!r) throw new Error('第 ' + (n + 1) + ' 块没有收到机器确认');
          if (r[9] === 0x22 || r[11] !== 0) {
            var error = new Error('机器拒收了第 ' + (n + 1) + ' 块（' + r[11].toString(16).padStart(2, '0') + '）');
            error.reply = r;
            throw error;
          }
          acknowledged = r;
          n++;
          if (n % 10 === 0) progress(label, f0 + (f1 - f0) * n / blocks.length, '写入机器 · ' + n + ' / ' + blocks.length);
        }
        await sleep(300);
        return acknowledged;
      } finally {
        if (manageContentMode && session === getSession()) {
          await exitContent();
          if (blocks[0][8] === 2 && n === blocks.length) await sleep(1700);
        }
      }
    }


    return {
      withContent: withContent,
      backup: backup,
      backupProjects: backupProjects,
      backupAsset: backupAsset,
      deleteSamples: deleteSamples,
      readCatalog: readCatalog,
      verifyElement: verifyElement,
      restore: restore,
      writeAsset: writeBlocks,
      cancelPending: function (message) { waiter?.cancel(message); },
      receive: function (packet) {
        if (waiter?.receive(packet)) return;
        if (buffered && blockMsg(packet) && packet[2] === 1 && (packet[8] === 6 || projectAttachments.includes(packet[8]))) buffered.push(packet);
      }
    };
  };
  window.createSeqtrakProjectTransfer.sampleIdentity = sampleIdentity;
  window.createSeqtrakProjectTransfer.updateChecksum = updateChecksum;
})();
