/* The four Mixer destinations pair a track's MIDI CC with its project-wide control. */
(function () {
  'use strict';
  window.createSeqtrakMixer = function (model, write, changed) {
    var controls = [
      { label: '声像', index: 'PAN', cc: 10, track: [0x30, 0x50, 1], all: [0x30, 0x40, 0x65], min: 1 },
      { label: '音量', index: 'VOLUME', cc: 7, track: [0x30, 0x50, 0], all: [0x30, 0x40, 0x66], min: 0 },
      { label: '混响发送', index: 'REVERB', cc: 91, track: [0x31, 0x10, 0x19], all: [0x30, 0x41, 0x44], min: 0 },
      { label: '延迟发送', index: 'DELAY', cc: 94, track: [0x31, 0x10, 0x1a], all: [0x30, 0x42, 0x44], min: 0 }
    ];
    var registers = new Map(), selected = 1, totals = [];
    controls.forEach(function (control, i) {
      registers.set(control.all.join(','), { control: i, track: null, address: control.all });
      model.tracks.forEach(function (_, track) {
        var address = [control.track[0], control.track[1] + track, control.track[2]];
        registers.set(address.join(','), { control: i, track: track, address: address });
      });
    });
    return {
      controls: controls,
      get selected() { return selected; },
      select: function (i) {
        if (i !== selected) { selected = i; changed('mixerControl'); }
      },
      receive: function (address, data) {
        if (data.length !== 1) return false;
        var r = registers.get(address.join(','));
        if (!r) return false;
        if (r.track == null) totals[r.control] = data[0];
        else model.tracks[r.track].cc[controls[r.control].cc] = data[0];
        return true;
      },
      addresses: Array.from(registers.values(), function (r) { return r.address; }),
      value: function (track) {
        return track == null ? totals[selected] : model.tracks[track].cc[controls[selected].cc];
      },
      turn: function (track, delta) {
        var control = controls[selected], old = this.value(track);
        if (model.busy || model.mode !== 1 || old == null) return;
        var value = Math.max(control.min, Math.min(127, old + delta));
        if (track == null) {
          write(control.all, [value]);
          totals[selected] = value;
          changed('mixerValue', { src: 'page' });
        } else {
          window.ST.setParam({ track: track, cc: control.cc, value: value });
        }
        return value;
      }
    };
  };
})();
