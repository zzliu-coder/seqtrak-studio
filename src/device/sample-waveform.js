/* Compare waveform metadata and decode sample blocks to 44.1 kHz, 16-bit PCM WAV. */
(function () {
  'use strict';
  function unpack(packed) {
    var bytes = new Uint8Array(packed.length - Math.ceil(packed.length / 8)), out = 0;
    for (var i = 0; i < packed.length; i += 8) {
      for (var j = 1; j <= 7 && i + j < packed.length; j++) bytes[out++] = packed[i + j] | ((packed[i] << j) & 128);
    }
    return bytes;
  }

  window.SeqtrakSampleWaveform = {
    storedMetadataMatches: function (first, second) {
      var a = unpack(first.slice(141, -2)), b = unpack(second.slice(141, -2));
      if (a.length !== b.length || (a.length - 4) % 64 !== 0) return false;
      return a.every(function (byte, index) {
        var field = (index - 4) % 64;
        // These fields hold the device's keybank counts and sample storage references.
        return field === 0x0b || (field >= 0x38 && field < 0x3c) || byte === b[index];
      });
    },
    wav: function (frames) {
      var channels = [], channel;
      for (var block of frames) {
        if (block[8] !== 0x0a) continue;
        var index = block[13] * 128 + block[14], count = block[11] * 128 + block[12];
        if (index === 0) {
          if (channel && channel.frames.length !== channel.count) throw new Error('采样缺少波形数据块');
          if (block[15] !== 0 || block[16] !== channels.length || channels.length >= 2) throw new Error('暂不支持这个采样的声道格式');
          channel = { id: block[9] * 128 + block[10], count: count, frames: [] };
          channels.push(channel);
        }
        if (!channel || index !== channel.frames.length || channel.count !== count ||
            channels[0].id !== block[9] * 128 + block[10]) throw new Error('采样波形数据块顺序不一致');
        channel.frames.push(block.slice(index === 0 ? 17 : 15, -2));
      }
      if (!channels.length) return null;
      if (channel.frames.length !== channel.count) throw new Error('采样缺少波形数据块');
      var pcm = channels.map(function (item) {
        var packed = new Uint8Array(item.frames.reduce(function (length, part) { return length + part.length; }, 0));
        var offset = 0;
        for (var part of item.frames) { packed.set(part, offset); offset += part.length; }
        return unpack(packed);
      });
      var channelBytes = pcm[0].length, channelCount = pcm.length;
      if (!channelBytes || channelBytes % 2 || pcm.some(function (audio) { return audio.length !== channelBytes; })) {
        throw new Error('采样声道长度不一致');
      }
      var dataBytes = channelBytes * channelCount, file = new Uint8Array(44 + dataBytes), header = new DataView(file.buffer);
      file.set([82, 73, 70, 70], 0); // RIFF
      file.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
      file.set([100, 97, 116, 97], 36); // data
      header.setUint32(4, file.length - 8, true);
      header.setUint32(16, 16, true);
      header.setUint16(20, 1, true);
      header.setUint16(22, channelCount, true);
      header.setUint32(24, 44100, true);
      header.setUint32(28, 44100 * channelCount * 2, true);
      header.setUint16(32, channelCount * 2, true);
      header.setUint16(34, 16, true);
      header.setUint32(40, dataBytes, true);
      for (var at = 0, out = 44; at < channelBytes; at += 2) {
        for (var audio of pcm) { file[out++] = audio[at]; file[out++] = audio[at + 1]; }
      }
      return file;
    }
  };
})();
