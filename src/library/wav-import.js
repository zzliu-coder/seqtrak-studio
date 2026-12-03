/* RIFF PCM to a SEQTRAK sample in the user library. */
(function () {
  'use strict';

  var RATE = 44100;
  var ELEMENT = 515, WAVEFORM = 8586; // Transfer addresses. Firmware assigns the stored numbers.
  var CHUNK_SIZE = 3000;
  // A neutral SAMPLER element envelope, filter, tuning and gain.
  var ELEMENT_SETTINGS = [
    0x01, 0x00, 0x01, 0x00, 0x00, 0x40, 0x00, 0x40, 0x40, 0x00, 0x42, 0x42, 0x01, 0x7f, 0x00, 0x00,
    0x00, 0x7f, 0x7f, 0x01, 0x00, 0x0b, 0x00, 0x64, 0x54, 0x00, 0x03, 0x00, 0x00, 0x7f, 0x7f, 0x32,
    0x00, 0x7f, 0x7f, 0x7f, 0x04, 0x40, 0x40, 0x18, 0x40, 0x24, 0x30, 0x3c, 0x48, 0x80, 0x80, 0x80,
    0x80, 0x40, 0x40, 0x40, 0x40, 0x00, 0x40, 0x3c, 0x40, 0x00, 0x28, 0x40, 0x40, 0x40, 0x80, 0x80,
    0x80, 0x80, 0x80, 0x54, 0x04, 0x40, 0x40, 0x02, 0x40, 0x3c, 0x04, 0xa0, 0x40, 0x00, 0x40, 0x00,
    0x80, 0xff, 0x00, 0x00, 0x40, 0x40, 0x50, 0x80, 0xff, 0xff, 0xff, 0x80, 0x68, 0x04, 0x40, 0x40,
    0x02, 0x40, 0x18, 0x24, 0x30, 0x3c, 0x48, 0x80, 0x80, 0x80, 0x80, 0x4a, 0x40, 0x00, 0x00, 0x36,
    0x40, 0xe7, 0x40, 0x01, 0x01, 0x00, 0x26, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x01, 0x01, 0x7f,
    0x7f, 0x7f, 0x00, 0x00, 0x00, 0x00
  ];
  var PCM_SUBTYPE = [1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];

  function parse(bytes) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var invalid = '请选择 44.1 kHz、16 或 24 位的单声道或双声道 PCM WAV，最长 16 秒';
    if (bytes.length < 12 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) throw new Error(invalid);
    var limit = view.getUint32(4, true) + 8, format, data;
    if (limit > bytes.length) throw new Error(invalid);
    for (var offset = 12; offset + 8 <= limit;) {
      var kind = view.getUint32(offset), size = view.getUint32(offset + 4, true);
      var start = offset + 8, end = start + size;
      if (end > limit) throw new Error(invalid);
      if (kind === 0x666d7420 && size >= 16) {
        var codec = view.getUint16(start, true);
        var pcm = codec === 1 || (codec === 0xfffe && size >= 40 && PCM_SUBTYPE.every(function (byte, i) { return bytes[start + 24 + i] === byte; }));
        format = { pcm: pcm, channels: view.getUint16(start + 2, true), rate: view.getUint32(start + 4, true),
          stride: view.getUint16(start + 12, true), bits: view.getUint16(start + 14, true) };
      }
      if (kind === 0x64617461) data = bytes.subarray(start, end);
      offset = end + (size & 1);
    }
    if (!format?.pcm || !data || format.rate !== RATE || ![1, 2].includes(format.channels) || ![16, 24].includes(format.bits) ||
        format.stride !== format.channels * format.bits / 8 || !data.length || data.length % format.stride || data.length / format.stride > 16 * RATE) throw new Error(invalid);
    return { data: data, frames: data.length / format.stride, channels: format.channels, bytesPerSample: format.bits / 8 };
  }

  function decode({ data, frames, channels: channelCount, bytesPerSample }) {
    var channels = Array.from({ length: channelCount }, function () { return new Uint8Array(frames * 2); });
    var pcm16 = new Uint8Array(frames * channelCount * 2);
    for (var n = 0; n < frames; n++) {
      for (var channel = 0; channel < channels.length; channel++) {
        // The instrument stores 16-bit little-endian PCM. Use the high word of a 24-bit sample.
        var source = (n * channelCount + channel + 1) * bytesPerSample - 2;
        var target = (n * channels.length + channel) * 2;
        channels[channel][2 * n] = pcm16[target] = data[source];
        channels[channel][2 * n + 1] = pcm16[target + 1] = data[source + 1];
      }
    }
    return { frames: frames, channels: channels, pcm: pcm16 };
  }

  function pack(bytes) {
    var out = new Uint8Array(bytes.length + Math.ceil(bytes.length / 7));
    for (var n = 0; n < bytes.length; n++) {
      var group = Math.floor(n / 7) * 8, index = n % 7;
      out[group] |= (bytes[n] >> 7) << (6 - index);
      out[group + index + 1] = bytes[n] & 127;
    }
    return out;
  }
  function word(value, size = 2) {
    return Array.from({ length: size }, function (_, i) { return (value >> (7 * (size - 1 - i))) & 127; });
  }
  function frame(type, number, body) {
    var payload = [12, type, ...word(number), ...body];
    var checksum = -payload.reduce(function (sum, byte) { return sum + byte; }, 0) & 127;
    return [0xf0, 0x43, 0, 0x7f, 0x1c, ...word(payload.length), ...payload, checksum, 0xf7];
  }
  function contentBody(payload, attributes) {
    var uuid = crypto.getRandomValues(new Uint8Array(16));
    return [0, 1, 0, 0, ...pack(uuid), ...new Uint8Array(104), ...attributes, ...pack(payload)];
  }

  window.SeqtrakWavImport = {
    inspect: function (bytes) {
      var { frames, channels } = parse(bytes);
      return { frames: frames, channels: channels };
    },
    upload: async function (sample, write, read) {
      var ack = await write(sample.blocks);
      var number = ack[17] * 128 + ack[18];
      if (!(number >= 512)) throw new Error('已发送采样，请在真机素材库检查新文件');
      await new Promise(function (resolve) { setTimeout(resolve, 1200); });
      var frames = await read(number);
      var pcm = window.SeqtrakSampleWaveform.wav(frames)?.subarray(44);
      if (!pcm || pcm.length !== sample.pcm.length || !pcm.every(function (byte, i) { return byte === sample.pcm[i]; })) {
        throw new Error('采样 ' + number + ' 已写入，读回的波形与文件不同');
      }
      var element = frames.find(function (frame) { return frame[8] === 8; });
      var waveform = element && window.SeqtrakProjectImage.sampleWaveNumber(element);
      if (!waveform || !frames.some(function (frame) { return frame[8] === 9 && frame[9] * 128 + frame[10] === waveform; })) {
        throw new Error('采样 ' + number + ' 已写入，但未读回琴键所需的波形编号');
      }
      return { number: number, waveform: waveform, frames: sample.frames, uuid: window.SeqtrakContentCatalog.uuid(element.slice(15, 34)) };
    },
    build: function (bytes, fileName) {
      var audio = decode(parse(bytes)), channels = audio.channels, count = audio.frames;
      var blocks = [frame(4, ELEMENT, [0, 1, 0, 0, 0, 0, 0, 0, 0, 1, ...word(channels.length, 4),
        ...channels.flatMap(function (pcm) { return word(pcm.length, 4); })])];
      channels.forEach(function (pcm, channel) {
        var encoded = pack(pcm), stream = new Uint8Array(encoded.length + 2);
        stream[1] = channel;
        stream.set(encoded, 2);
        var chunks = Math.ceil(stream.length / CHUNK_SIZE);
        for (var i = 0; i < chunks; i++) {
          blocks.push(frame(10, WAVEFORM, [...word(chunks), ...word(i), ...stream.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)]));
        }
      });

      var zone = [0, 127, 1, 127, 255, 64, 0, 0, 60, 64, 64, channels.length, 0, 2, 5, 1, 0, 0, 0, 1];
      var waveform = new Uint8Array(4 + channels.length * 64), waveView = new DataView(waveform.buffer);
      waveView.setUint32(0, channels.length, true);
      channels.forEach(function (_, channel) {
        var start = 4 + channel * 64;
        waveform.set(zone, start);
        waveView.setUint16(start + 0x22, 0xffff, true);
        waveView.setUint32(start + 0x24, RATE, true);
        waveView.setUint32(start + 0x30, count - 1, true);
        waveView.setUint32(start + 0x3c, count, true);
      });
      blocks.push(frame(9, WAVEFORM, contentBody(waveform, [2, 0, 0])));

      var element = new Uint8Array(512), elementView = new DataView(element.buffer);
      // Native SAMPLER elements include this 0x71 field before the packed name.
      // With zero here the instrument still stores PCM, but selecting the asset
      // can leave the key playing the previous oscillator settings.
      element[3] = 0x71;
      var name = new Uint8Array(28);
      new TextEncoder().encodeInto(fileName.replace(/\.wav$/i, ''), name);
      element.set(pack(name), 4);
      elementView.setUint32(101, count - 1, true);
      elementView.setUint32(109, count - 1, true);
      elementView.setUint32(113, count, true);
      elementView.setUint16(120, WAVEFORM - 8192, true);
      element.set(ELEMENT_SETTINGS, 122);
      elementView.setUint16(256, WAVEFORM - 8192, true);
      element.fill(255, 258);
      blocks.push(frame(8, ELEMENT, contentBody(element, [14, 0, 0])));
      return { blocks: blocks, pcm: audio.pcm, frames: count };
    }
  };
})();
