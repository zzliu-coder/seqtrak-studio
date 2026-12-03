/* Yamaha effect types and templates are separate registers within each effect block. */
(function () {
  'use strict';
  window.createSeqtrakEffects = function (model, read, write, wait) {
    var scopes = { master: [0x30, 0x43], reverb: [0x30, 0x41], delay: [0x30, 0x42] };
    var values = new Map();
    // Template names below correspond to physical preset-switch captures.
    var knownTemplates = {
      master: {
        '0102': [[6]], '0112': [[4]], '0130': [[0, 'STAGE']],
        '0150': [[1, 'GATED REVERB']], '0158': [[0, 'REVERSE REVERB']]
      },
      single: { '0D28': [[12, 'WAVE FOLDER - SATURATION']] }
    };
    var types = window.SeqtrakEffectTypes;
    var byCode = new Map(types.map(function (type) { return [type.code, type]; }));

    function target(args) {
      var scope = args.scope, track = args.track;
      if (scope === 'single') {
        if (!Number.isInteger(track) || !model.tracks[track]) throw new Error('请选择 SINGLE 效果的轨道');
        return { scope: scope, track: track, address: [0x31, 0x20 + track] };
      }
      if (!Object.hasOwn(scopes, scope) || track != null) throw new Error('请选择 MASTER、SINGLE、发送混响或发送延迟');
      return { scope: scope, address: scopes[scope] };
    }
    function key(address) { return address[0] * 128 + address[1]; }
    function hex(bytes) {
      return bytes.map(function (value) { return value.toString(16).padStart(2, '0'); }).join('').toUpperCase();
    }
    function describeEffect(scope, code, template) {
      var type = byCode.get(code);
      var preset = knownTemplates[scope]?.[code]?.find(function (entry) { return entry[0] === template; })?.[1];
      return { type: code, template: template, name: type?.name ?? '效果 ' + code, category: type?.category ?? '', preset: preset };
    }
    function choices(scope) {
      return types.filter(function (type) { return type.scopes.includes(scope); }).flatMap(function (type) {
        var specific = knownTemplates[scope]?.[type.code] ?? [];
        return [...new Set([0, ...specific.map(function (entry) { return entry[0]; })])].map(function (template) {
          return describeEffect(scope, type.code, template);
        });
      });
    }
    async function readPair(destination) {
      var address = destination.address;
      var type = await read(address.concat(0)), template = await read(address.concat(2));
      if (type.length !== 2 || template.length !== 1) throw new Error('真机未返回效果类型和模板');
      return describeEffect(destination.scope, hex(type), template[0]);
    }
    return {
      reset: function () { values.clear(); },
      panelTarget: function (mix) {
        if (model.mode === 1) return mix === 2 ? { scope: 'reverb' } : mix === 3 ? { scope: 'delay' } : null;
        return model.mode === 0 ? (model.masterFx ? { scope: 'master' } : { scope: 'single', track: model.selectedTrack }) : null;
      },
      requests: function (args) {
        var address = target(args).address;
        return [address.concat(0), address.concat(2)];
      },
      receive: function (address, data) {
        var high = address[0], block = address[1], field = address[2];
        if (!(high === 0x30 && block >= 0x41 && block <= 0x43 ||
              high === 0x31 && block >= 0x20 && block < 0x20 + model.tracks.length)) return false;
        var register = key(address), previous = values.get(register);
        if (field === 0 && data.length === 2) {
          var type = hex(data);
          if (previous?.type === type) return false;
          values.set(register, { type: type, template: null });
          return true;
        }
        if (field !== 2 || data.length !== 1 || !previous || previous.template === data[0]) return false;
        values.set(register, { type: previous.type, template: data[0] });
        return true;
      },
      current: function (args) {
        var value = args && values.get(key(target(args).address));
        return value?.template == null ? null : describeEffect(args.scope, value.type, value.template);
      },
      get: async function (args) {
        var destination = target(args);
        return { scope: destination.scope, track: destination.track, current: await readPair(destination), choices: choices(destination.scope) };
      },
      clear: async function (args, validateTarget) {
        var destination = target(args), first = args.scope === 'master' ? 0x50 : 0x53;
        var assignments = await Promise.all([0, 1, 2].map(function (strip) { return read([1, 0x10, first + strip]); }));
        var parameters = [...new Set(assignments.map(function (value) { return value[0]; }).filter(function (index) { return index < 24; }))];
        var addresses = parameters.map(function (index) { return destination.address.concat(3 + index * 2); });
        var before = await Promise.all(addresses.map(read));
        validateTarget();
        write([1, 0x10, 0x1D], [1]);
        await wait(150);
        var after = await Promise.all(addresses.map(read));
        validateTarget();
        var changed = parameters.flatMap(function (index, i) {
          return before[i].join() === after[i].join() ? [] : [{ parameter: index + 1, before: before[i], value: after[i] }];
        });
        return { scope: destination.scope, track: destination.track, changed: changed };
      },
      set: async function (args, validateProject) {
        var destination = target(args), options = choices(destination.scope);
        var name = String(args.effect).trim().replace(/\s*[–—]\s*/g, ' - ').toUpperCase();
        var namedPreset = options.find(function (entry) { return entry.preset === name; });
        var type = namedPreset?.type ?? options.find(function (entry) { return entry.type === name || entry.name.toUpperCase() === name; })?.type;
        var template = args.template ?? namedPreset?.template ?? 0;
        var candidate = (!namedPreset || namedPreset.template === template) && options.find(function (entry) {
          return entry.type === type && entry.template === template;
        });
        if (!candidate) throw new Error('请选择此效果块可用的类型和模板');
        var address = destination.address, before = await readPair(destination);
        validateProject();
        if (before.type === candidate.type && before.template === candidate.template) return before;
        if (before.type !== candidate.type) {
          write(address.concat(0), [parseInt(candidate.type.slice(0, 2), 16), parseInt(candidate.type.slice(2), 16)]);
          await wait(100);
        }
        validateProject();
        write(address.concat(2), [candidate.template]);
        await wait(150);
        var result = await readPair(destination);
        validateProject();
        if (result.type !== candidate.type || result.template !== candidate.template) throw new Error('真机未应用所选效果');
        return result;
      }
    };
  };
})();
