/* Per-key SAMPLER sound parameters in the element block. */
(function () {
  'use strict';
  var fields = {
    tune: { offsets: [0x4F], min: -24, max: 24, bias: 64 },
    pan: { offsets: [0x0B], min: -63, max: 63, bias: 64 },
    level: { offsets: [0x2E], min: 0, max: 127 },
    attackTime: { offsets: [0x33], min: 0, max: 127 },
    decayTime: { offsets: [0x34, 0x35, 0x37], min: 0, max: 127 },
    pegAttackLevel: { offsets: [0x5E], min: -128, max: 127, bias: 128, size: 2 },
    pegAttackTime: { offsets: [0x58], min: 0, max: 127 },
    pegDecayLevel: { offsets: [0x60, 0x62, 0x64], min: -128, max: 127, bias: 128, size: 2 },
    pegDecayTime: { offsets: [0x59], min: 0, max: 127 }
  };
  var gateOffset = 8, sizes = new Map([[gateOffset, 1]]);
  for (var field of Object.values(fields)) {
    field.offsets.forEach(function (offset) { sizes.set(offset, field.size ?? 1); });
  }
  var replySizes = Array.from(sizes.values());
  window.createSeqtrakSamplerTone = function (readParam, param, req, sleep) {
    var slots = [];
    function address(key, offset) { return [0x41, key * 16 + 0x0A, offset]; }
    function requests(key) { return Array.from(sizes.keys(), function (offset) { return address(key, offset); }); }
    function offsetsFor(name, slot) {
      var offsets = fields[name].offsets;
      if (name !== 'decayTime') return offsets;
      return slot.get(gateOffset) === 1 ? offsets.slice(2) : offsets.slice(0, 2);
    }
    function get(key) {
      var slot = slots[key];
      if (slot?.size !== sizes.size) return null;
      var values = {};
      for (var name of Object.keys(fields)) values[name] = slot.get(offsetsFor(name, slot)[0]) - (fields[name].bias ?? 0);
      return values;
    }
    async function read(key) {
      const values = await Promise.all(requests(key).map(readParam));
      if (values.some((value, index) => value.length !== replySizes[index])) throw new Error('未读到完整的采样音色参数');
      return get(key);
    }
    return {
      requests: requests,
      get: get,
      read: read,
      bounds: function (name) { return Object.hasOwn(fields, name) ? [fields[name].min, fields[name].max] : null; },
      reset: function (key) {
        if (key == null) slots = [];
        else slots[key] = null;
      },
      refresh: function (key) { requests(key).forEach(req); },
      receive: function (addr, bytes) {
        var key = addr[1] >> 4, offset = addr[2];
        if (addr[0] !== 0x41 || (addr[1] & 15) !== 0x0A || key > 6 || bytes.length !== sizes.get(offset)) return false;
        var slot = slots[key] || (slots[key] = new Map());
        var value = bytes.length === 2 ? (bytes[0] << 7) | bytes[1] : bytes[0];
        if (slot.get(offset) === value) return false;
        slot.set(offset, value);
        return true;
      },
      write: async function (key, name, value) {
        if (!Object.hasOwn(fields, name)) throw new Error('请选择 SAMPLER 音色参数');
        var { min, max, bias = 0, size = 1 } = fields[name];
        if (!Number.isInteger(value) || value < min || value > max) throw new Error('采样音色参数超出范围');
        if (!get(key)) await read(key);
        if (name === 'decayTime') await readParam(address(key, gateOffset));
        var encoded = value + bias, bytes = size === 2 ? [encoded >> 7, encoded & 127] : [encoded];
        var addresses = offsetsFor(name, slots[key]).map(function (offset) { return address(key, offset); });
        addresses.forEach(function (target) { param(target, bytes); });
        await sleep(90);
        var readbacks = await Promise.all(addresses.map(readParam));
        if (!readbacks.every(function (result) { return result.length === size && bytes.every(function (byte, i) { return byte === result[i]; }); })) {
          throw new Error('真机未应用全部采样音色参数');
        }
        return get(key);
      }
    };
  };
})();
