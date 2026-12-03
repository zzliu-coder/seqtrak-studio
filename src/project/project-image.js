/* Yamaha 工程块里的段落、鼓格和音符。 */
(function () {
  'use strict';
  function clamp(v, a, b) { v = Math.round(+v); if (isNaN(v)) v = a; return Math.max(a, Math.min(b, v)); }
  function noteTick(note) { return Math.max(0, note.step * 120 + (note.tickOffset || 0)); }
  var PAYLOAD_OFFSET = 15, BLOCK_PAYLOAD_BYTES = 3000, SEG_START = 20622, SEG_STRIDE = 16384;
  var SONG_GROUP = 22983, SONG_OFFSET = 6, SCENE_BYTES = 26, SCENE_LIMIT = 16;
  var SOUND_REF = 124, SAMPLER_REF = 146, ASSET_REF_END = 160;
  var SOUND_SETTINGS_GROUP = 4082, SOUND_SETTINGS_STRIDE = 1688, SOUND_SETTINGS_OFFSET = 2;
  var AWM_ELEMENT_START = 349, AWM_ELEMENT_SIZE = 141, AWM_ELEMENT_COUNT = 8;
  var SAMPLER_WAVE_GROUP = 20386, SAMPLER_SETTINGS_SIZE = 141;
  var LENGTH_GROUP = 842, TRACK_SETTINGS_STRIDE = 280, LENGTH_OFFSET = 3;
  var NATIVE_DRUM_TIMING = -4;
  // Byte offsets are relative to one 72-byte STrk step record.
  var drumLocks = [
    { key: 'pitchLock', index: 4, code: 25, offset: 13, min: 40, max: 88 },
    { key: 'panLock', index: 5, code: 10, offset: 14, min: 0, max: 127 },
    { key: 'attackLock', index: 0, code: 73, offset: 9, min: 0, max: 127 },
    { key: 'decayLock', index: 1, code: 75, offset: 10, min: 0, max: 127 },
    { key: 'cutoffLock', index: 35, code: 74, offset: 68, min: 0, max: 127 },
    { key: 'resonanceLock', index: 36, code: 71, offset: 70, min: 0, max: 127 },
    { key: 'reverbLock', index: 2, code: 91, offset: 11, min: 0, max: 127 },
    { key: 'delayLock', index: 3, code: 94, offset: 12, min: 0, max: 127 },
    { key: 'eqHighLock', index: 6, code: 20, offset: 15, min: 40, max: 88 },
    { key: 'eqLowLock', index: 7, code: 21, offset: 16, min: 40, max: 88 }
  ];
  // SEQTRAK cutoff codes for CC74 positions 0–127, measured on the device.
  var drumCutoffCodes = [
    23, 26, 28, 31, 34, 38, 43, 49, 52, 54, 57, 61, 65, 71, 77, 79,
    81, 85, 89, 93, 99, 103, 105, 108, 111, 115, 120, 127, 257, 260, 263, 266,
    271, 277, 282, 284, 287, 290, 293, 298, 304, 308, 311, 313, 316, 320, 325, 332,
    334, 336, 339, 343, 347, 352, 357, 359, 361, 364, 367, 370, 373, 376, 380, 383,
    512, 538, 540, 543, 546, 550, 555, 561, 564, 566, 569, 573, 577, 583, 589, 591,
    593, 597, 601, 605, 611, 615, 617, 620, 623, 627, 632, 639, 769, 772, 775, 778,
    783, 789, 794, 796, 799, 802, 805, 810, 816, 820, 823, 825, 828, 832, 837, 844,
    846, 848, 851, 855, 859, 864, 869, 871, 873, 876, 879, 882, 885, 888, 892, 895
  ];
  function patternOffset(track, pattern) { return SEG_START + (track * 6 + pattern) * SEG_STRIDE; }
  function ProjImage(blocks) {
    this.blocks = blocks;
    this.data = blocks.filter(function (block) { return block[8] === 6; });

    // The first payload has a one-byte prefix. Subsequent blocks continue
    // the same 7-bit stream, including the last byte of the previous group.
    var size = this.data.reduce(function (total, block) {
      return total + block.length - PAYLOAD_OFFSET - 2;
    }, 0);
    var packed = new Uint8Array(size), offset = 0;
    this.data.forEach(function (block) {
      var payload = block.slice(PAYLOAD_OFFSET, -2);
      packed.set(payload, offset);
      offset += payload.length;
    });
    this.packed = packed;
    var dataSize = Math.floor((size - 1) / 8) * 7 + Math.max(0, (size - 1) % 8 - 1);
    var bytes = this.bytes = new Uint8Array(dataSize);
    this.length = dataSize;
    for (var a = 0, pos = 1; pos < size; pos += 8) {
      for (var j = 0; j < 7 && pos + 1 + j < size; j++) {
        bytes[a++] = packed[pos + 1 + j] | ((packed[pos] << (j + 1)) & 128);
      }
    }

    this.ntrk = [];
    this.strk = [];
    for (var at = 0; at + 4 <= dataSize; at++) {
      if (bytes[at + 1] !== 0x54 || bytes[at + 2] !== 0x72 || bytes[at + 3] !== 0x6b) continue;
      if (bytes[at] === 0x4e) this.ntrk.push(at);
      else if (bytes[at] === 0x53) this.strk.push(at);
    }
  }
  ProjImage.assetUuidMatches = function (first, second) {
    return first.slice(15, 34).every(function (byte, i) {
      return i === 16 ? (byte & 0x60) === (second[i + 15] & 0x60) : byte === second[i + 15];
    });
  };
  // The library reassigns its sort index whenever files are added or removed.
  ProjImage.libraryFrameMatches = function (first, second, ignoreNumber = false) {
    var sortIndex = first[8] === 7 || first[8] === 8 || first[8] === 9;
    if (first.length !== second?.length) return false;
    var metadata = sortIndex && first[11] === 0 && first[12] === 1;
    var wave = first[8] === 9 && first[11] === 0 && first[12] === 1;
    var end = wave ? 141 : first.length - 2;
    for (var i = 0; i < end; i++) {
      if (first[i] === second[i] || ignoreNumber && (i === 9 || i === 10) || sortIndex && i >= 34 && i < 38) continue;
      // The last 7-bit group in a UUID or tag has unused mask bits.
      var mask = metadata && i === 31 ? 0x60 : metadata && (i === 86 || i === 136) ? 0x40 : 255;
      if ((first[i] & mask) !== (second[i] & mask)) return false;
    }
    return !wave || window.SeqtrakSampleWaveform.storedMetadataMatches(first, second);
  };
  function equalProjectPayload(expected, actual) {
    // The binary project starts after the 162-byte metadata. Ignore unused bits in its final packing group.
    var remainder = (expected.length - 162) % 8, maskByte = expected.length - remainder;
    var mask = remainder ? 127 << (8 - remainder) & 127 : 127;
    return expected.every(function (value, i) {
      return i === maskByte ? (actual[i] & mask) === (value & mask) : actual[i] === value;
    });
  }
  ProjImage.sampleWaveNumber = function (element, newNumber) {
    var number = 0;
    for (var i = 0; i < 2; i++) {
      var offset = 256 + i, group = 141 + Math.floor(offset / 7) * 8, slot = offset % 7 + 1;
      var value = element[group + slot] | ((element[group] << slot) & 128);
      number |= value << (8 * i);
      if (newNumber != null) {
        var replacement = (newNumber - 8192) >> (8 * i) & 255, mask = 1 << (7 - slot);
        element[group + slot] = replacement & 127;
        element[group] = replacement & 128 ? element[group] | mask : element[group] & ~mask;
      }
    }
    return number + 8192;
  };
  ProjImage.prototype.attachments = function () {
    return this.blocks.filter(function (frame) { return frame[8] >= 7 && frame[8] <= 10; });
  };
  ProjImage.prototype.hasExtendedAssets = function () {
    return this.blocks[0].length !== 27 || this.attachments().some(function (frame) { return frame[8] !== 8; });
  };
  ProjImage.prototype.matchesRestored = function (readback, waveRepairs) {
    var oldAssets = this.attachments(), newAssets = readback.attachments();
    if (oldAssets.length !== newAssets.length || this.packed.length !== readback.packed.length) return false;
    if (!this.hasExtendedAssets()) {
      return equalProjectPayload(this.packed, readback.packed) &&
        oldAssets.every(function (frame, n) {
          return ProjImage.libraryFrameMatches(frame, newAssets[n]);
        });
    }
    var expected = this.packed.slice();
    for (var n = 0; n < oldAssets.length; n++) {
      var source = oldAssets[n], restored = newAssets[n], kind = source[8];
      if (ProjImage.libraryFrameMatches(source, restored)) continue;
      // Firmware can change library IDs and generated fields of waveform metadata.
      // The UUID and PCM blocks, and the Sound and Element payloads, must match.
      var end = kind === 9 ? 34 : source.length - 2;
      if (kind !== restored[8] || source.length !== restored.length ||
          !source.slice(11, end).every(function (value, i) { return restored[i + 11] === value; })) return false;
      if (kind !== 7 && kind !== 8 || source[9] === restored[9] && source[10] === restored[10]) continue;
      var refs = this.assetReferenceOffsets(kind, source[9] * 128 + source[10]);
      if (!refs.length) return false;
      refs.forEach(function (offset) {
        expected[offset] = restored[9];
        expected[offset + 1] = restored[10];
      });
    }
    if (waveRepairs) {
      var waveformNumbers = new Set(oldAssets.filter(function (frame) { return frame[8] === 9; }).map(function (frame) { return frame[9] * 128 + frame[10]; }));
      var soundNumbers = new Set(oldAssets.filter(function (frame) { return frame[8] === 7; }).map(function (frame) { return frame[9] * 128 + frame[10]; }));
      // Reloading a user waveform can change factory defaults on inactive AWM2
      // elements. Report the settings to restore, then compare the full image again.
      for (var track = 0; waveformNumbers.size && track < 9; track++) {
        var reference = SOUND_REF + track * 2;
        if (!soundNumbers.has(this.packed[reference] * 128 + this.packed[reference + 1]) || this.patternType(track, 0) !== 'synth') continue;
        var voice = SOUND_SETTINGS_GROUP + track * SOUND_SETTINGS_STRIDE;
        var usesUserWave = false, repairs = [];
        for (var element = 0; element < AWM_ELEMENT_COUNT; element++) {
          var first = SOUND_SETTINGS_OFFSET + AWM_ELEMENT_START + AWM_ELEMENT_SIZE * element;
          var assigned = this.readSectionByte(voice, first + 4), bank = this.readSectionByte(voice, first + 5);
          var wave = this.readSectionByte(voice, first + 139) | this.readSectionByte(voice, first + 140) << 8;
          if (assigned && bank === 1 && waveformNumbers.has(wave + 8192)) usesUserWave = true;
          if (!assigned && bank === 0 && wave === 1 && readback.readSectionByte(voice, first + 4) === 0 &&
              readback.readSectionByte(voice, first + 5) === 1) repairs.push({ element: element, first: first });
        }
        if (!usesUserWave) continue;
        for (var repair of repairs) {
          waveRepairs.push({ track: track, element: repair.element });
          for (var field of [repair.first + 5, repair.first + 139, repair.first + 140]) {
            var group = voice + Math.floor(field / 7) * 8, bit = field % 7, mask = 1 << (6 - bit);
            expected[group] = (expected[group] & ~mask) | (readback.packed[group] & mask);
            expected[group + 1 + bit] = readback.packed[group + 1 + bit];
          }
        }
      }
    }
    return equalProjectPayload(expected, readback.packed);
  };
  ProjImage.prototype.assetReferenceOffsets = function (kind, number) {
    // IDs are adjacent 7-bit pairs in the stream. Flat project decoding does not preserve their boundaries.
    var offsets = [], start = kind === 7 ? SOUND_REF : SAMPLER_REF, end = kind === 7 ? SAMPLER_REF : ASSET_REF_END;
    for (var i = start; i < end; i += 2) {
      if (this.packed[i] * 128 + this.packed[i + 1] === number) offsets.push(i);
    }
    return offsets;
  };
  ProjImage.prototype.writeAssetReference = function (reference, number) {
    this.setPacked(reference, number >> 7);
    this.setPacked(reference + 1, number & 127);
  };
  ProjImage.prototype.soundWaveFieldsMatch = function (reference, fields) {
    var group = SOUND_SETTINGS_GROUP + ((reference - SOUND_REF) / 2) * SOUND_SETTINGS_STRIDE;
    for (var [offset, index] of fields) {
      var field = SOUND_SETTINGS_OFFSET + offset;
      if ((this.readSectionByte(group, field) | this.readSectionByte(group, field + 1) << 8) !== index) return false;
    }
    return true;
  };
  ProjImage.prototype.assignSoundAsset = function (reference, number, fields) {
    this.writeAssetReference(reference, number);
    // The project stores a local copy of each AWM2 element's waveform index.
    var track = (reference - SOUND_REF) / 2;
    var group = SOUND_SETTINGS_GROUP + track * SOUND_SETTINGS_STRIDE;
    for (var [offset, index] of fields) {
      var field = SOUND_SETTINGS_OFFSET + offset;
      this.writeSectionByte(group, field, index & 255);
      this.writeSectionByte(group, field + 1, index >> 8);
    }
  };
  ProjImage.prototype.assignSamplerAsset = function (reference, number, waveform) {
    this.writeAssetReference(reference, number);
    if (waveform == null) return;
    // Store the actual user waveform in the per-key settings as well as the library ID.
    var field = (reference - SAMPLER_REF) / 2 * SAMPLER_SETTINGS_SIZE, waveIndex = waveform - 8192;
    this.writeSectionByte(SAMPLER_WAVE_GROUP, field, waveIndex & 255);
    this.writeSectionByte(SAMPLER_WAVE_GROUP, field + 1, waveIndex >> 8);
  };
  ProjImage.prototype.elementReference = function () {
    var header = this.blocks[0], extra = this.blocks.filter(function (b) { return b[8] === 8; });
    if (header.length !== 27 || this.blocks.some(function (b) { return b[8] >= 7 && b[8] !== 8; })) {
      throw new Error('此工程的附属素材格式尚不支持写回');
    }
    if (!extra.length && header.slice(13, 25).every(function (v) { return v === 0; })) return null;
    var element = extra[0];
    if (header.slice(13, 25).some(function (v, i) { return v !== (i === 5 ? 1 : 0); }) ||
        extra.length !== 1 || this.blocks[1] !== element || element.length !== 729 ||
        element[11] !== 0 || element[12] !== 1 || element[13] !== 0 || element[14] !== 0) {
      throw new Error('此工程的附属素材格式尚不支持写回');
    }
    return element;
  };
  ProjImage.prototype.get = function (a) { return this.bytes[a]; };
  ProjImage.prototype.setPacked = function (index, value) {
    if (this.packed[index] === value) return;
    this.packed[index] = value;
    this.data[Math.floor(index / BLOCK_PAYLOAD_BYTES)][PAYLOAD_OFFSET + index % BLOCK_PAYLOAD_BYTES] = value;
    // Sections such as Song and track settings have their own packing alignment.
    // Keep the flat byte image in sync when editing either representation.
    var groupNumber = Math.floor((index - 1) / 8), group = 1 + groupNumber * 8;
    var slot = index - group;
    for (var j = slot || 1; j <= (slot || 7) && group + j < this.packed.length; j++) {
      this.bytes[groupNumber * 7 + j - 1] = this.packed[group + j] | ((this.packed[group] << j) & 128);
    }
  };
  ProjImage.prototype.set = function (a, v) {
    v &= 255;
    var maskIndex = 1 + Math.floor(a / 7) * 8;
    var bit = 1 << (6 - a % 7);
    var valueIndex = maskIndex + 1 + a % 7;
    var packed = this.packed;
    this.setPacked(maskIndex, v & 128 ? packed[maskIndex] | bit : packed[maskIndex] & ~bit);
    this.setPacked(valueIndex, v & 127);
  };
  ProjImage.prototype.readSectionByte = function (firstGroup, index) {
    var group = firstGroup + Math.floor(index / 7) * 8, bit = index % 7;
    return this.packed[group + 1 + bit] | ((this.packed[group] << (bit + 1)) & 128);
  };
  ProjImage.prototype.writeSectionByte = function (firstGroup, index, value) {
    var group = firstGroup + Math.floor(index / 7) * 8, bit = index % 7, mask = 1 << (6 - bit);
    this.setPacked(group, value & 128 ? this.packed[group] | mask : this.packed[group] & ~mask);
    this.setPacked(group + 1 + bit, value & 127);
  };
  ProjImage.prototype.readSong = function () {
    // Song is packed on its own group boundary inside the project stream.
    var bytes = [];
    for (var i = 0; i < 4 + SCENE_LIMIT * SCENE_BYTES; i++) {
      bytes.push(this.readSectionByte(SONG_GROUP, SONG_OFFSET + i));
    }
    var count = (bytes[2] << 8) | bytes[3];
    if (count > SCENE_LIMIT || (bytes[0] << 8 | bytes[1]) !== 2 + count * SCENE_BYTES) return null;
    var scenes = [];
    for (var i = 0; i < count; i++) {
      var start = 4 + i * SCENE_BYTES;
      var patterns = bytes.slice(start + 3, start + 14), mutes = bytes.slice(start + 15, start + 26);
      if (bytes[start] !== 0 || bytes[start + 1] !== 24 ||
          patterns.some(function (p) { return p > 5; }) || mutes.slice(7, 10).some(function (m) { return m > 1; })) return null;
      scenes.push({ length: bytes[start + 2], patterns: patterns, muted: mutes.map(function (m) { return !!(m & 1); }),
        flags: bytes[start + 14], samplerMuteMask: mutes[10] >> 1, drumKitMuteMasks: mutes.slice(0, 7).map(function (m) { return m >> 1; }) });
    }
    return scenes;
  };
  ProjImage.prototype.writeSong = function (scenes) {
    var size = 2 + scenes.length * SCENE_BYTES;
    var bytes = [size >> 8, size & 255, 0, scenes.length];
    scenes.forEach(function (row) {
      var mutes = row.muted.map(function (muted, track) {
        var mask = track === 10 ? row.samplerMuteMask : row.drumKitMuteMasks?.[track];
        return (mask ?? 0) << 1 | Number(muted);
      });
      bytes.push.apply(bytes, [0, 24, row.length].concat(row.patterns, [row.flags], mutes));
    });
    for (var i = 0; i < bytes.length; i++) {
      this.writeSectionByte(SONG_GROUP, SONG_OFFSET + i, bytes[i]);
    }
  };
  ProjImage.prototype.readDrumPattern = function (track, pattern) {
    var start = patternOffset(track, pattern);
    if (this.patternTag(start) !== 'STrk' || this.segLen(start) !== 9220) return null;
    var steps = {}, details = {}, bytes = this.bytes;
    for (var step = 0; step < 128; step++) {
      var record = start + 12 + step * 72, note = record + 2;
      if (bytes[note] < 128) {
        steps[step] = bytes[note + 1];
        var flags = bytes[note + 4];
        details[step] = { microTiming: bytes[note + 3] - 0x40, substep: flags & 7, probability: (flags >> 3) & 7 };
      }
      // Motion recording can store changes on a rest.
      drumLocks.forEach(function (lock) {
        var value = bytes[record + lock.offset];
        if (value === 255) return;
        if (lock.code === 74) {
          var raw = (value << 8) | bytes[record + lock.offset + 1];
          value = cutoffValue(raw);
        } else if (lock.code === 71) value = bytes[record + lock.offset + 1];
        var detail = details[step] || (details[step] = {});
        detail[lock.key] = value;
      });
    }
    return { steps: steps, details: details };
  };
  ProjImage.prototype.patternTag = function (offset) {
    var bytes = this.bytes;
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  };
  ProjImage.prototype.patternType = function (track, pattern) {
    var tag = this.patternTag(patternOffset(track, pattern));
    return { STrk: 'drum', DTrk: 'drumkit', NTrk: track === 10 ? 'sampler' : 'synth' }[tag];
  };
  ProjImage.prototype.patternLength = function (track, pattern) {
    return this.readSectionByte(LENGTH_GROUP + track * TRACK_SETTINGS_STRIDE, LENGTH_OFFSET + pattern);
  };
  ProjImage.prototype.writePatternLength = function (track, pattern, length) {
    this.writeSectionByte(LENGTH_GROUP + track * TRACK_SETTINGS_STRIDE, LENGTH_OFFSET + pattern, length);
  };
  ProjImage.prototype.capturePattern = function (track, pattern, minimumSize = 0) {
    var offset = patternOffset(track, pattern), type = this.patternType(track, pattern);
    var length = this.patternLength(track, pattern);
    var size = Math.max(4 + this.segLen(offset), minimumSize);
    if (!type || length < 1 || length > 128 || size > SEG_STRIDE - 4 || offset + 4 + size > this.length) {
      throw new Error('无法读取完整 Pattern');
    }
    return { type: type, length: length, segment: Array.from(this.bytes.subarray(offset + 4, offset + 4 + size)) };
  };
  ProjImage.prototype.matchesPattern = function (track, pattern, snapshot, { ignoreErasedHitData = false } = {}) {
    var offset = patternOffset(track, pattern) + 4;
    return this.patternType(track, pattern) === snapshot.type && this.patternLength(track, pattern) === snapshot.length &&
      snapshot.segment.every((byte, index) => {
        if (this.bytes[offset + index] === byte) return true;
        if (!ignoreErasedHitData || snapshot.type !== 'drum' || index < 8) return false;
        // Deleting a hit leaves its old velocity, timing and gate behind the disabled note byte.
        var field = (index - 8) % 72, note = index - field + 2;
        return field >= 3 && field < 9 && this.bytes[offset + note] >= 128 && snapshot.segment[note] >= 128;
      });
  };
  ProjImage.prototype.restorePattern = function (track, pattern, snapshot) {
    var offset = patternOffset(track, pattern) + 4;
    snapshot.segment.forEach((byte, index) => this.set(offset + index, byte));
    this.writePatternLength(track, pattern, snapshot.length);
  };
  ProjImage.prototype.clearDrumLock = function (track, pattern, step, lock) {
    var start = patternOffset(track, pattern);
    if (this.patternTag(start) !== 'STrk' || this.segLen(start) !== 9220) throw new Error('请选择普通鼓轨的参数锁');
    var offset = start + 12 + step * 72 + lock.offset;
    this.set(offset, 255);
    if (lock.offset === 68 || lock.offset === 70) this.set(offset + 1, 255);
  };
  ProjImage.prototype.writeDrumRange = function (track, pattern, start, end, content) {
    var base = this.seg(track, pattern, 'STrk');
    if (this.segLen(base) !== 9220) throw new Error('无法读取这一段鼓格');
    for (var step = start; step < end; step++) {
      var record = base + 12 + step * 72;
      var detail = content.details[step] || {};
      if (Object.hasOwn(content.steps, step)) {
        if (this.get(record + 2) >= 128) {
          this.set(record + 2, 60);
          this.set(record + 4, 0);
          this.set(record + 7, 0);
          this.set(record + 8, 120);
        }
        this.set(record + 3, content.steps[step]);
        this.set(record + 5, 0x40 + detail.microTiming);
        this.set(record + 6, (this.get(record + 6) & 192) | (detail.probability << 3) | detail.substep);
      } else this.set(record + 2, 255);
      for (var lock of drumLocks) {
        var value = detail[lock.key], offset = record + lock.offset;
        if (lock.code === 74 || lock.code === 71) {
          var word = value == null ? 65535 : lock.code === 74 ? drumCutoffCodes[value] : value;
          this.set(offset, word >> 8);
          this.set(offset + 1, word & 255);
        } else this.set(offset, value ?? 255);
      }
    }
  };
  // The single-step MIDI write uses note 60, gate 120 and the device's default timing.
  ProjImage.prototype.nativeDrumEdits = function (track, pattern, start, end, before, after) {
    var base = this.seg(track, pattern, 'STrk') + 12, edits = [];
    for (var step = start; step < end; step++) {
      var old = before.steps[step], velocity = after.steps[step];
      var oldDetail = before.details[step], detail = after.details[step];
      if (old === velocity && JSON.stringify(oldDetail) === JSON.stringify(detail)) continue;
      if (velocity === 0 || [oldDetail, detail].some(function (value) {
        return value && (Object.keys(value).length !== 3 || value.microTiming !== NATIVE_DRUM_TIMING || value.substep !== 0 || value.probability !== 0);
      })) return null;
      var record = base + step * 72;
      if ((this.get(record + 6) & 192) || old != null &&
          (this.get(record + 2) !== 60 || this.get(record + 4) || this.get(record + 7) || this.get(record + 8) !== 120)) return null;
      edits.push({ step: step, velocity: velocity });
    }
    return edits;
  };
  ProjImage.prototype.copyPattern = function (track, source, destination, destinationTrack = track) {
    var from = patternOffset(track, source), to = patternOffset(destinationTrack, destination);
    if (!this.patternType(track, source) || this.patternType(track, source) !== this.patternType(destinationTrack, destination)) {
      throw new Error('音序段类型不一致');
    }
    var length = this.patternLength(track, source), size = this.segLen(from), previous = this.segLen(to);
    if (length < 1 || length > 128 || Math.max(size, previous) > SEG_STRIDE - 8) throw new Error('无法读取 Pattern 长度');
    // Copy the declared event stream verbatim, including events the editor cannot display.
    // Converted tracks can retain old data beyond it. The final slot also has a trailer.
    for (var i = 4; i < 8 + Math.max(size, previous); i++) {
      this.set(to + i, i < 8 + size ? this.bytes[from + i] : 255);
    }
    this.writePatternLength(destinationTrack, destination, length);
    return length;
  };
  ProjImage.prototype.readNotePattern = function (track, pattern) {
    var offset = patternOffset(track, pattern), tag = this.patternTag(offset);
    if (tag === 'DTrk' || tag === 'NTrk') return this.readSeg(offset);
    return null;
  };
  ProjImage.prototype.seg = function (track, pattern, tag) {
    var offset = patternOffset(track, pattern);
    if (this.patternTag(offset) !== (tag || 'NTrk')) throw new Error('工程中的轨道类型已变，请重新读取');
    return offset;
  };
  ProjImage.prototype.segLen = function (a) { var g = this.bytes; return ((g[a + 4] << 24) | (g[a + 5] << 16) | (g[a + 6] << 8) | g[a + 7]) >>> 0; };
  ProjImage.prototype.readSeg = function (a) {
    var self = this, L = this.segLen(a), i = a + 8 + 2, t = 0, end = a + 8 + L, notes = [];
    function vl() { var v = 0, c; do { c = self.get(i++); v = (v << 7) | (c & 127); } while (c & 128); return v; }
    while (i < end) {
      t += vl();
      var st = this.get(i);
      if (st === 0xFF) break;
      if ((st & 0xF0) === 0x90) {
        var step = Math.round(t / 120);
        var note = { step: step, note: this.get(i + 1), vel: this.get(i + 2),
          gate: (this.get(i + 3) << 16) | (this.get(i + 4) << 8) | this.get(i + 5) };
        var offset = t - step * 120;
        if (offset) note.tickOffset = offset;
        notes.push(note);
        i += 6;
      } else break;
    }
    return { notes: notes, length: Math.round(t / 120) || null };
  };
  ProjImage.prototype.capacity = function (a) {
    var nx = null;
    for (var k = 0; k < this.ntrk.length; k++) if (this.ntrk[k] > a) { nx = this.ntrk[k]; break; }
    if (nx == null) nx = Math.min(this.length, a + SEG_STRIDE);
    return Math.min(nx, a + SEG_STRIDE) - a - 8;
  };
  ProjImage.prototype.writeSeg = function (a, notes, len) {
    function vl(n) { var o = [n & 127]; n >>= 7; while (n) { o.unshift((n & 127) | 128); n >>= 7; } return o; }
    notes = notes.slice().sort(function (x, y) { return noteTick(x) - noteTick(y); });
    var ev = [0x01, 0xE0], t = 0;
    notes.forEach(function (n) {
      var tt = noteTick(n), g = clamp(n.gate == null ? 120 : n.gate, 0, 0xffffff);
      ev.push.apply(ev, vl(tt - t));
      ev.push(0x91, n.note & 127, clamp(n.vel == null ? 100 : n.vel, 0, 127), (g >> 16) & 255, (g >> 8) & 255, g & 255);
      t = tt;
    });
    ev.push.apply(ev, vl(Math.max(0, len * 120 - t))); ev.push(0xFF, 0x2F);
    var cap = this.capacity(a), oldL = this.segLen(a);
    if (ev.length > cap) throw new Error('这个 Pattern 的音符太多，放不下（' + ev.length + ' > ' + cap + '）');
    var by = [(ev.length >>> 24) & 255, (ev.length >> 16) & 255, (ev.length >> 8) & 255, ev.length & 255].concat(ev);
    while (by.length < 4 + oldL) by.push(0xFF); // pad shortened segment with FF
    for (var k = 0; k < by.length; k++) this.set(a + 4 + k, by[k]);
  };

  function cutoffValue(raw) {
    var upper = drumCutoffCodes.findIndex(code => code >= raw);
    var value = upper < 0 ? 127 : upper;
    if (value && raw - drumCutoffCodes[value - 1] < drumCutoffCodes[value] - raw) value--;
    return value;
  }
  ProjImage.cutoffValue = cutoffValue;
  ProjImage.drumLocks = drumLocks;
  ProjImage.nativeDrumTiming = NATIVE_DRUM_TIMING;
  if (typeof module === 'object' && module.exports) module.exports = ProjImage;
  if (typeof window !== 'undefined') window.SeqtrakProjectImage = ProjImage;
})();
