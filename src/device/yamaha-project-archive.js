/* Convert a Yamaha App backup directory into the same archive used by Studio. */
(function () {
  'use strict';

  var SLOT_LIST = 'UserContentBackupInfo.xml', PROJECT = 'project.xml', CHUNK_BYTES = 3000;
  var PROJECT_BYTES = 1101825;
  var encoder = new TextEncoder();
  var directoryError = '请选择含 UserContentBackupInfo.xml 或 project.xml 的 Yamaha 备份文件夹';

  function words(number, count = 2) {
    return Array.from({ length: count }, function (_, i) { return number >> (7 * (count - i - 1)) & 127; });
  }
  function pack(bytes) {
    var packed = new Uint8Array(bytes.length + Math.ceil(bytes.length / 7));
    for (var i = 0, out = 0; i < bytes.length; i += 7, out += 8) {
      for (var j = 0; j < 7 && i + j < bytes.length; j++) {
        var byte = bytes[i + j];
        packed[out] |= (byte >> 7) << (6 - j);
        packed[out + 1 + j] = byte & 127;
      }
    }
    return packed;
  }
  function bulk(type, id, header, data = []) {
    var len = 4 + header.length + data.length, frame = new Uint8Array(len + 9);
    frame.set([0xf0, 0x43, 1, 0x7f, 0x1c, ...words(len), 12, type, ...words(id), ...header]);
    frame.set(data, frame.length - data.length - 2);
    frame[frame.length - 2] = -frame.subarray(7, -2).reduce(function (sum, byte) { return sum + byte; }, 0) & 127;
    frame[frame.length - 1] = 0xf7;
    return frame;
  }
  function blocks(type, id, bytes) {
    var count = Math.ceil(bytes.length / CHUNK_BYTES);
    return Array.from({ length: count }, function (_, index) {
      return bulk(type, id, words(count).concat(words(index)), bytes.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES));
    });
  }
  function text(xml, name) { return xml.querySelector(name)?.textContent ?? ''; }
  function integer(value, limit, field) {
    var number = Number(value);
    if (!String(value ?? '').trim() || !Number.isInteger(number) || number < 0 || number > limit) throw new Error('Yamaha 备份的 ' + field + ' 无效');
    return number;
  }
  function tagField(xml, name) {
    var field = new Uint8Array(43);
    encoder.encodeInto(text(xml, name), field);
    return pack(field);
  }
  function metadata(xml, project = false) {
    var uuid = new Uint8Array(16);
    if (!project) {
      var encoded = text(xml, 'UUID').replace(/-/g, '');
      if (!/^[a-f\d]{32}$/i.test(encoded)) throw new Error('Yamaha 备份的素材 UUID 无效');
      uuid.set(encoded.match(/../g).map(function (pair) { return parseInt(pair, 16); }));
    }
    // The app's project UUID names its folder. USB project frames carry a zero UUID.
    return [...pack(uuid), ...words(integer(text(xml, 'Order'), 0x0fffffff, 'Order'), 4), ...tagField(xml, 'Tag1'), ...tagField(xml, 'Tag2')];
  }
  function flags(xml) {
    return [Number(text(xml, 'Commercial') === 'true'), Number(text(xml, 'Favorite') === 'true')];
  }

  async function convert(files) {
    var paths = new Map(Array.from(files, function (file) {
      var name = file.webkitRelativePath;
      return [name.slice(name.indexOf('/') + 1), file];
    }));
    var parser = new DOMParser();
    async function xmlAt(path, expected) {
      var file = paths.get(path);
      if (!file) throw new Error('Yamaha 备份缺少 ' + path.split('/').pop());
      var xml = parser.parseFromString(await file.text(), 'application/xml').documentElement;
      if (xml.tagName !== expected) throw new Error('Yamaha 备份的 ' + file.name + ' 格式不正确');
      return xml;
    }
    async function binaryAt(path, length) {
      var file = paths.get(path);
      if (!file || !file.size || length != null && file.size !== length) throw new Error('Yamaha 备份缺少完整的 ' + path.split('/').pop());
      return new Uint8Array(await file.arrayBuffer());
    }
    var locations, name;
    if (paths.has(SLOT_LIST)) {
      var manifest = await xmlAt(SLOT_LIST, 'UserContentBackupInfo');
      name = text(manifest, 'Name');
      locations = Array.from(manifest.querySelectorAll('ProjectSlotUUIDList > UUID'), function (entry) {
        return { slot: integer(entry.getAttribute('index'), 7, '工程槽') + 1, prefix: 'Projects/' + entry.textContent.trim() + '/' };
      });
      if (!locations.length || new Set(locations.map(function (entry) { return entry.slot; })).size !== locations.length) {
        throw new Error('Yamaha 备份的工程槽清单无效');
      }
    } else if (paths.has(PROJECT)) locations = [{ slot: 1, prefix: '' }];
    else throw new Error(directoryError);

    var slots = [];
    for (var location of locations) {
      var folder = location.prefix, slot = location.slot;
      var project = await xmlAt(folder + PROJECT, 'ProjectData');
      if (text(project, 'CompatibleVersion') !== '1') throw new Error('此 Yamaha 工程的文件版本尚未支持');
      var data = await binaryAt(folder + 'project.bin', PROJECT_BYTES);
      var attachments = { sound: [], element: [], waveform: [], sample: [] };
      for (var path of paths.keys()) {
        if (!path.startsWith(folder)) continue;
        var match = /^(sound|element|waveform|sample)(\d+)\.xml$/.exec(path.slice(folder.length));
        if (!match) continue;
        var kind = match[1], typename = kind[0].toUpperCase() + kind.slice(1) + 'Data';
        var info = await xmlAt(path, typename);
        var numberField = kind === 'sample' ? 'WaveformNumber' : 'ContentNumber';
        var id = integer(text(info, numberField), 16383, numberField);
        var channel = kind === 'sample' ? integer(text(info, 'KeybankNumber'), 16383, 'KeybankNumber') : null;
        var size = kind === 'sample' ? integer(text(info, 'DataSize'), 0x0fffffff, 'DataSize') :
          kind === 'sound' ? 1792 : kind === 'element' ? 512 : null;
        var asset = await binaryAt(path.slice(0, -4) + '.bin', size);
        attachments[kind].push({ id: id, xml: info, data: asset, channel: channel });
      }
      Object.values(attachments).forEach(function (group) { group.sort(function (a, b) { return a.id - b.id || a.channel - b.channel; }); });
      var soundRefs = Array.from({ length: 11 }, function (_, i) {
        return integer(text(project, 'Part' + String(i + 1).padStart(2, '0') + 'SoundNumber'), 16383, '音色编号');
      });
      var sampleRefs = Array.from({ length: 8 }, function (_, i) {
        return integer(text(project, 'Element' + (i + 1) + 'SampleNumber'), 16383, '采样编号');
      });
      if (soundRefs.some(function (id) { return id >= 4096 && id !== 16383 && !attachments.sound.some(function (asset) { return asset.id === id; }); }) ||
          sampleRefs.some(function (id) { return id >= 512 && id < 1536 && !attachments.element.some(function (asset) { return asset.id === id; }); })) {
        throw new Error('工程 ' + slot + ' 缺少引用的音色或采样附件');
      }
      if (attachments.sample.some(function (asset) {
        return asset.data.length % 2 || !attachments.waveform.some(function (wave) { return wave.id === asset.id; });
      }) || attachments.waveform.some(function (wave) {
        var banks = attachments.sample.filter(function (asset) { return asset.id === wave.id; });
        return !banks.length || wave.data.length !== 4 + banks.length * 64 ||
          new DataView(wave.data.buffer).getUint32(0, true) !== banks.length || new Set(banks.map(function (asset) { return asset.channel; })).size !== banks.length;
      })) throw new Error('工程 ' + slot + ' 的波形附件不完整');

      var frames = [bulk(2, slot - 1, [0, 1, 0, 0, ...words(attachments.sound.length), ...words(attachments.element.length),
        ...words(attachments.waveform.length), ...words(attachments.sample.length, 4),
        ...attachments.sample.flatMap(function (asset) { return words(asset.data.length, 4); })])];
      for (var sample of attachments.sample) {
        var pcm = pack(sample.data), stream = new Uint8Array(pcm.length + 2);
        stream.set(words(sample.channel)); stream.set(pcm, 2);
        frames.push.apply(frames, blocks(10, sample.id, stream));
      }
      for (var wave of attachments.waveform) {
        frames.push(bulk(9, wave.id, [0, 1, 0, 0].concat(metadata(wave.xml),
          [integer(text(wave.xml, 'MainCategory'), 127, 'MainCategory'), integer(text(wave.xml, 'SubCategory'), 127, 'SubCategory'), flags(wave.xml)[0]]), pack(wave.data)));
      }
      for (var element of attachments.element) {
        frames.push(bulk(8, element.id, [0, 1, 0, 0].concat(metadata(element.xml),
          [integer(text(element.xml, 'SubCategory'), 127, 'SubCategory')], flags(element.xml)), pack(element.data)));
      }
      for (var sound of attachments.sound) {
        frames.push(bulk(7, sound.id, [0, 1, 0, 0].concat(metadata(sound.xml), flags(sound.xml)), pack(sound.data)));
      }
      var prefix = metadata(project, true).concat([flags(project)[0]], soundRefs.flatMap(function (id) { return words(id); }),
        sampleRefs.flatMap(function (id) { return words(id); }));
      var packed = pack(data), body = new Uint8Array(prefix.length + packed.length);
      body.set(prefix); body.set(packed, prefix.length);
      frames.push.apply(frames, blocks(6, slot - 1, body));
      slots.push({ slot: slot, frames: frames });
      if (!name && locations.length === 1) name = text(project, 'Name');
    }
    var output = await window.SeqtrakProjectArchive.encode(slots);
    return new File([output], 'Yamaha-' + (name || '备份') + '.json.gz', { type: output.type });
  }

  window.SeqtrakYamahaArchive = { convert: convert };
})();
