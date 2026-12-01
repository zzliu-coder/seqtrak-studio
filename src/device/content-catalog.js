/* USB content directories use fixed records with individually packed text fields. */
(function () {
  'use strict';
  var decoder = new TextDecoder();
  var drumCategories = ['Kick', 'Snare', 'Rim', 'Clap', 'Snap', 'Closed HiHat', 'Open HiHat', 'Shaker / Tambourine', 'Ride', 'Crash', 'Tom', 'Bell', 'Conga / Bongo', 'World', 'SFX'];
  function text(bytes) {
    var decoded = [];
    for (var i = 0; i < bytes.length; i += 8) {
      for (var j = 0; j < 7 && i + j + 1 < bytes.length; j++) {
        var value = bytes[i + j + 1] | ((bytes[i] << (j + 1)) & 128);
        if (!value) return decoder.decode(new Uint8Array(decoded)).trim();
        decoded.push(value);
      }
    }
    return decoder.decode(new Uint8Array(decoded)).trim();
  }
  function uuid(packed) {
    var bytes = [];
    for (var offset = 0; offset < packed.length; offset += 8) {
      for (var j = 1; j <= 7 && offset + j < packed.length; j++) {
        bytes.push(packed[offset + j] | ((packed[offset] << j) & 128));
      }
    }
    return bytes.some(Boolean) ? bytes.map(function (byte) { return byte.toString(16).padStart(2, '0'); }).join('') : undefined;
  }
  window.decodeSeqtrakText = text;
  window.SeqtrakContentCatalog = {
    uuid: uuid,
    assetFile: function (frames, { kind, number, format }) {
      var sample = kind === 'sample';
      if (frames.length === 1) throw new Error('真机素材库中没有此' + (sample ? '采样' : '音色'));
      var wave = sample && format !== 'syx' && window.SeqtrakSampleWaveform.wav(frames);
      if (wave) return new File([wave], 'seqtrak-sample-' + number + '.wav', { type: 'audio/wav' });
      if (format === 'wav') throw new Error('此采样只包含设置，请保存为 SYX');
      return new File(frames.map(function (frame) { return new Uint8Array(frame); }),
        'seqtrak-' + (sample ? 'element-' : 'sound-') + number + '.syx', { type: 'application/octet-stream' });
    },
    queries: function () {
      // The official full-backup capture repeats the last filter for each bank.
      var queries = [];
      for (var bank = 0; bank < 3; bank++) {
        for (var group = 0; group < 15; group++) queries.push([0x0c, 0x10 + bank, group]);
        queries.push([0x0c, bank, 15]);
      }
      queries.push([0x0d, 0, 15]);
      for (var category = 0; category < 16; category++) queries.push([0x0d, 1, category], [0x0d, 2, category]);
      return queries;
    },
    rows: function (type, bytes, address) {
      var size = type === 0x0c ? 228 : 230, rows = [];
      if (bytes.length % size) throw new Error('素材目录格式未识别');
      for (var i = 0; i < bytes.length; i += size) {
        var row = { number: bytes[i] * 128 + bytes[i + 1], name: text(bytes.slice(i + 25, i + 125)),
          tags: [text(bytes.slice(i + 125, i + 175)), text(bytes.slice(i + 175, i + 225))].filter(Boolean) };
        if (address) {
          var id = uuid(bytes.slice(i + 2, i + 21));
          if (id) row.uuid = id;
          row.type = type === 0x0d ? 'Sampler' : ['Drum', 'Synth', 'DX'][address[1] & 15];
          if (row.type === 'Drum' && address[2] < 15) row.category = drumCategories[address[2]];
          if (type === 0x0c) row.favorite = bytes[i + 227] === 1;
        }
        rows.push(row);
      }
      return rows;
    }
  };
})();
