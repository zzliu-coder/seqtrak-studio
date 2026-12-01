/* Import a single Sound and any waveform files carried by its SysEx backup. */
(function () {
  'use strict';
  var invalid = '请选择素材目录导出的单个音色 SYX，文件须包含所需的波形';
  var same = function (a, b) {
    return a.length === b.length && a.every(function (byte, i) { return b[i] === byte; });
  };
  function unpack(frame, start) {
    var bytes = frame.slice(start, -2);
    var raw = new Uint8Array(bytes.length - Math.ceil(bytes.length / 8));
    var at = 0;
    for (var i = 0; i < bytes.length; i += 8) {
      for (var j = 1; j < 8 && i + j < bytes.length; j++) raw[at++] = bytes[i + j] | ((bytes[i] << j) & 128);
    }
    return new DataView(raw.buffer);
  }
  function count(frame, start, width = 2) {
    return frame.slice(start, start + width).reduce(function (number, byte) { return (number << 7) | byte; }, 0);
  }
  function waveReferences(parameters, waves) {
    var references = new Map();
    for (var element = 0; element < 8; element++) {
      var offset = 0x1e8 + 141 * element, id = parameters.getUint16(offset, true) + 8192;
      if (waves.has(id)) references.set(offset, id);
    }
    return references;
  }
  function parse(frames, error) {
    var header = frames[0], sound = frames.at(-1);
    if (!header || header.length < 27 || header[8] !== 3 || count(header, 9) < 4096 ||
        count(header, 15, 4) || sound[8] !== 7 || sound.length !== 2190 || count(sound, 9) !== count(header, 9)) {
      throw new Error(error);
    }
    var waveCount = count(header, 19), sampleCount = count(header, 21, 4);
    if (header.length !== 27 + 4 * sampleCount) throw new Error(error);

    var waves = new Map(), samples = new Map(), sample, slot = 0;
    var remainingBytes = frames.reduce(function (size, frame) { return size + (frame[8] === 10 ? frame.length - 17 : 0); }, 0);
    for (var frame of frames.slice(1, -1)) {
      var id = count(frame, 9);
      if (id < 8192) throw new Error(error);
      if (frame[8] === 9 && frame.length >= 221 && !waves.has(id)) {
        var metadata = unpack(frame, 141);
        var keybanks = metadata.getUint32(0, true);
        if (metadata.byteLength !== 4 + 64 * keybanks) throw new Error(error);
        waves.set(id, { frame: frame, keybanks: keybanks });
      } else if (frame[8] === 10 && !waves.size && frame.length >= 18) {
        var index = count(frame, 13), total = count(frame, 11);
        if (index === 0) {
          var size = count(header, 25 + 4 * slot, 4);
          var packedSize = size + Math.ceil(size / 7);
          if (slot >= sampleCount || !size || size % 2 || packedSize > remainingBytes || total === 0 || sample) throw new Error(error);
          var parts = samples.get(id) || new Map(), key = count(frame, 15);
          if (parts.has(key)) throw new Error(error);
          sample = { id: id, total: total, index: 0, offset: 0, pcm: new Uint8Array(packedSize) };
          parts.set(key, sample.pcm);
          samples.set(id, parts);
          remainingBytes -= packedSize;
          slot++;
        }
        if (!sample || sample.id !== id || sample.index !== index || total !== sample.total || index >= total) throw new Error(error);
        var payload = frame.slice(index === 0 ? 17 : 15, -2);
        if (!payload.length || sample.offset + payload.length > sample.pcm.length) throw new Error(error);
        sample.pcm.set(payload, sample.offset);
        sample.offset += payload.length;
        sample.index++;
        if (sample.index === total && sample.offset !== sample.pcm.length) throw new Error(error);
        if (sample.index === total) sample = null;
      } else {
        throw new Error(error);
      }
    }
    if (sample || slot !== sampleCount || waves.size !== waveCount || waves.size !== samples.size) throw new Error(error);
    var parameters = unpack(sound, 140), references = waveReferences(parameters, waves);
    if (new Set(references.values()).size !== waves.size) throw new Error('音色数据没有引用文件中的全部波形');
    for (var [id, wave] of waves) {
      if (samples.get(id)?.size !== wave.keybanks) throw new Error(error);
    }
    return { sound: sound, parameters: parameters, references: references, waves: waves, samples: samples };
  }

  function matchingFields(source, saved) {
    var sameUuid = window.SeqtrakProjectImage.assetUuidMatches;
    if (!sameUuid(source.sound, saved.sound) ||
        !same(source.sound.slice(38, 140), saved.sound.slice(38, 140)) || source.waves.size !== saved.waves.size) return null;

    var assigned = new Map();
    for (var [id, wave] of source.waves) {
      var match = Array.from(saved.waves).find(function (entry) { return sameUuid(wave.frame, entry[1].frame); });
      if (!match) return null;
      var [newId, newWave] = match;
      if (wave.keybanks !== newWave.keybanks || !same(wave.frame.slice(38, 141), newWave.frame.slice(38, 141))) return null;
      for (var [key, pcm] of source.samples.get(id)) {
        var uploaded = saved.samples.get(newId).get(key);
        if (!uploaded || !same(pcm, uploaded)) return null;
      }
      if (!window.SeqtrakSampleWaveform.storedMetadataMatches(wave.frame, newWave.frame)) return null;
      assigned.set(id, newId - 8192);
    }
    var expected = new DataView(source.parameters.buffer.slice(0)), fields = new Map();
    for (var [offset, id] of source.references) {
      fields.set(offset, assigned.get(id));
      expected.setUint16(offset, fields.get(offset), true);
      // Firmware selects the user wave bank for each registered element.
      expected.setUint8(offset - 134, 1);
    }
    return same(new Uint8Array(expected.buffer), new Uint8Array(saved.parameters.buffer)) ? fields : null;
  }

  window.SeqtrakSoundImport = {
    matchingFields: matchingFields,
    fromProject: function (sound, header, attachments, assignedWaves) {
      var parameters = unpack(sound, 140);
      var references = waveReferences(parameters, new Set(attachments.filter(function (frame) {
        return frame[8] === 9 && !assignedWaves.has(count(frame, 9));
      }).map(function (frame) { return count(frame, 9); })));
      var ids = new Set(references.values());
      for (var element = 0; element < 8; element++) {
        var offset = 0x1e8 + 141 * element;
        if (parameters.getUint8(offset - 135) && parameters.getUint8(offset - 134) === 1 && !references.has(offset)) return null;
      }

      var parts = [], lengths = [], stream = 0;
      for (var frame of attachments) {
        if (frame[8] !== 9 && frame[8] !== 10) continue;
        var include = ids.has(count(frame, 9));
        if (frame[8] === 10 && count(frame, 13) === 0) {
          if (include) lengths.push.apply(lengths, header.slice(25 + stream * 4, 29 + stream * 4));
          stream++;
        }
        if (include) parts.push(frame);
      }
      var bytes = new Uint8Array(27 + lengths.length), size = bytes.length - 9, streams = lengths.length / 4;
      bytes.set(sound.slice(0, 11));
      bytes[5] = size >> 7; bytes[6] = size & 127; bytes[8] = 3;
      bytes[12] = 1;
      bytes[19] = ids.size >> 7; bytes[20] = ids.size & 127;
      bytes[21] = streams >> 21; bytes[22] = streams >> 14 & 127;
      bytes[23] = streams >> 7 & 127; bytes[24] = streams & 127;
      bytes.set(lengths, 25);
      bytes[bytes.length - 2] = -bytes.slice(7, -2).reduce(function (sum, byte) { return sum + byte; }, 0) & 127;
      bytes[bytes.length - 1] = 0xf7;
      var frames = [bytes].concat(parts, [sound]);
      return { frames: frames, source: parse(frames, invalid), fields: new Map(Array.from(references, function (entry) { return [entry[0], entry[1] - 8192]; })) };
    },
    build: function (bytes) {
      var frames = [];
      for (var start = 0; start < bytes.length;) {
        var end = bytes.indexOf(0xf7, start);
        if (end < 0) throw new Error(invalid);
        var frame = bytes.subarray(start, end + 1);
        if (frame.length < 13 || frame[0] !== 0xf0 || frame[1] !== 0x43 || frame[2] !== 1 ||
            frame[3] !== 0x7f || frame[4] !== 0x1c || frame[7] !== 0x0c || count(frame, 5) !== frame.length - 9 ||
            frame.subarray(5, -1).some(function (byte) { return byte > 127; }) ||
            frame.subarray(7, -1).reduce(function (sum, byte) { return sum + byte; }, 0) % 128) throw new Error(invalid);
        frames.push(frame);
        start = end + 1;
      }
      return { frames: frames, source: parse(frames, invalid) };
    },
    upload: async function ({ frames, source }, write, read, onReadback) {
      var ack = await write(frames);
      var number = count(ack, 17);
      if (!(number >= 4096)) throw new Error('已发送音色，请在真机素材库检查新文件');
      await new Promise(function (resolve) { setTimeout(resolve, 1200); });
      var error = '音色 ' + number + ' 已写入，读回的参数或波形与文件不同';
      var savedFrames = await read(number), saved = parse(savedFrames, error);
      var fields = matchingFields(source, saved);
      if (count(saved.sound, 9) !== number || !fields) throw new Error(error);
      onReadback?.(savedFrames.slice(1), fields);
      return { number: number };
    }
  };
})();
