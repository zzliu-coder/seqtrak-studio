/* Start, end and loop parameters for the seven SAMPLER keys. */
(function () {
  'use strict';
  var fields = {
    loop: { offset: 0x5F, size: 1 },
    loopFrames: { offset: 0x60, size: 4, min: 80 },
    startFrame: { offset: 0x66, size: 4, min: 0 },
    endFrame: { offset: 0x6A, size: 4, min: 1 }
  };
  var offsets = new Map(Object.entries(fields).map(function ([name, field]) { return [field.offset, name]; }));
  var MAX_FRAME = 0xFFFFFF;
  window.createSeqtrakSamplerTrim = function (readParam, param, req, sleep) {
    var slots = [];
    function address(key, offset) { return [0x50, key * 16 + 0x0A, offset]; }
    function requests(key) { return Object.values(fields).map(function (field) { return address(key, field.offset); }); }
    function get(key) {
      var slot = slots[key];
      if (slot && Object.keys(slot).length === offsets.size) return { ...slot };
      return null;
    }
    async function read(key) {
      await Promise.all(requests(key).map(readParam));
      var value = get(key);
      if (!value) throw new Error('未读到采样的剪辑和循环设置');
      return value;
    }
    return {
      maxFrame: MAX_FRAME,
      requests: requests,
      get: get,
      reset: function (key) {
        if (key == null) slots = [];
        else slots[key] = null;
      },
      refresh: function (key) { requests(key).forEach(req); },
      receive: function (addr, bytes) {
        var name = offsets.get(addr[2]), key = addr[1] >> 4;
        if (addr[0] !== 0x50 || (addr[1] & 15) !== 0x0A || key > 6 || !name || bytes.length !== fields[name].size) return false;
        var value = name === 'loop' ? bytes[0] === 1 : bytes.reduce(function (total, byte) { return total * 128 + byte; }, 0);
        var slot = slots[key] || (slots[key] = {});
        if (value === slot[name]) return false;
        slot[name] = value;
        return true;
      },
      read: read,
      write: async function (key, name, value) {
        if (!Object.hasOwn(fields, name)) throw new Error('请选择采样剪辑或循环参数');
        var field = fields[name];
        if (name === 'loop' ? typeof value !== 'boolean' : !Number.isInteger(value) || value < field.min || value > MAX_FRAME) {
          throw new Error('采样参数超出范围');
        }
        var bytes = name === 'loop' ? [Number(value)] : [21, 14, 7, 0].map(function (shift) { return value >> shift & 127; });
        param(address(key, field.offset), bytes);
        await sleep(100);
        // The device aligns end points and caps them at the actual waveform end.
        return read(key);
      }
    };
  };
})();
