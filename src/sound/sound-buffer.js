/* Track snapshots are shared by preset audition and parameter undo/redo. */
(function () {
  'use strict';
  window.createSeqtrakSoundBuffer = function ({
    midi, tx, cc, sleep, isNote, readTrackSound, setParam, model, changed, queue, requireStoppedProject
  }) {
    var soundBufferReceiver;
    function readSoundBuffer(track) {
      return new Promise(function (resolve, reject) {
        var frames = [], session = midi.session;
        var expected = [[0x11, 2, track], [0, 0x7F, 0]];
        for (var block = 0; block <= 4; block++) expected.push([0x31, block * 16 + track, 0]);
        if (isNote(track) && track < 10) expected.push([0x31, 0x50 + track, 0]);
        if (track === 9) {
          expected.push([0x48, track, 0]);
          for (var operator = 0; operator < 4; operator++) expected.push([0x49, operator * 16 + track, 0]);
        } else {
          for (var kind of [0x41, 0x42]) for (var element = 0; element < 8; element++) expected.push([kind, element * 16 + track, 0]);
        }
        if (track === 10) for (var key = 0; key < 7; key++) expected.push([0x50, key * 16 + track, 0]);
        expected.push([0x12, 2, track]);
        var timer = setTimeout(function () {
          soundBufferReceiver = null;
          reject(new Error('未读到完整的真机音色设置'));
        }, 1800);
        soundBufferReceiver = function (frame) {
          if (midi.session !== session) return;
          if (frame[1] !== 0x43 || frame[2] !== 0 || frame[4] !== 0x1C || frame[7] !== 0x0C) return;
          var address = expected[frames.length];
          if (!address.every((value, index) => frame[8 + index] === value)) return;
          if ((frame[5] * 128 + frame[6]) !== frame.length - 9 || frame.slice(7, -1).reduce((sum, value) => sum + value, 0) % 128) return;
          frames.push(frame);
          if (frames.length === expected.length) {
            clearTimeout(timer);
            soundBufferReceiver = null;
            resolve(frames);
          }
        };
        tx([0xF0, 0x43, 0x20, 0x7F, 0x1C, 0x0C, 0x11, 2, track, 0xF7], true);
      });
    }
    async function restoreSoundBuffer(track, frames) {
      for (var frame of frames) {
        if (!tx(frame, true)) throw new Error('真机连接断开，请核对音色设置');
        await sleep(12);
      }
      var restored = await readSoundBuffer(track);
      if (!sameSoundBuffer(restored, frames)) throw new Error('未能确认音色设置已恢复');
    }
    function sameSoundBuffer(a, b) {
      return a.length === b.length && a.every((frame, index) => frame.join() === b[index].join());
    }
    async function loadTrackPreset(track, channel, bank, program) {
      cc(channel, 0, track === 10 ? 62 : 63);
      cc(channel, 32, bank);
      tx([0xC0 | channel, program]);
      cc(channel, 32, bank);
      await sleep(100);
      var actual = await readTrackSound({ track, key: channel });
      if (actual.bank !== bank || actual.program !== program) throw new Error('此编号没有可用音色');
    }

    return {
      receive(frame) { soundBufferReceiver?.(frame); },
      read: readSoundBuffer,
      restore: restoreSoundBuffer,
      loadPreset: loadTrackPreset,
      history: {
        setSoundParameterWithHistory: function ({ project, track, cc: control, value }) {
          return queue(async function () {
            requireStoppedProject(project);
            var previous = model.tracks[track].cc[control], before = await readSoundBuffer(track);
            requireStoppedProject(project);
            setParam({ track, cc: control, value });
            var after = await readSoundBuffer(track);
            if (project !== model.project) throw new Error('工程已切换，请重新读取参数');
            return { before: { frames: before, value: previous }, after: { frames: after, value }, changed: !sameSoundBuffer(before, after) };
          });
        },
        replaySoundParameter: function ({ project, track, cc: control, state, expected }) {
          return queue(async function () {
            requireStoppedProject(project);
            var current = await readSoundBuffer(track);
            if (!sameSoundBuffer(current, expected.frames)) throw new Error('真机音色设置已有变化，请按当前值重新编辑');
            requireStoppedProject(project);
            await restoreSoundBuffer(track, state.frames);
            if (state.value == null) delete model.tracks[track].cc[control];
            else model.tracks[track].cc[control] = state.value;
            changed('cc', { src: 'page', track, cc: control });
          });
        },
      }
    };
  };
})();
