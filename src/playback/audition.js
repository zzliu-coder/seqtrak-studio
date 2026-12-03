/* A single audition owns temporary instrument changes until the last voice and lock are released. */
(function () {
  'use strict';
  window.createSeqtrakAudition = function ({
    model, getProject, getProjectContext, curPat, hasCurrentProject, hasPendingEdits, requireStoppedProject,
    ensurePatternContent, hasPatternContent, isDrum, isNote, isDrumKit, keyMute, drumLocks,
    DRUM_NOTE, DRUMKIT_NOTES, SAMPLER_NOTES, SAMPLER_MUTE,
    midi, connection, cc, param, noteOn, noteOff, queue, sleep, clamp,
    trackParameterAddress, readTrackParameter, readTrackSound, soundBuffer
  }) {
    var auditionInProgress = false;
    async function withAudition(run) {
      auditionInProgress = true;
      try { return await run(); }
      finally { auditionInProgress = false; }
    }
    function previewWait(ms, signal) {
      if (!signal) return sleep(ms);
      if (signal.aborted) return Promise.resolve();
      return new Promise(function (resolve) {
        var timer = setTimeout(finish, ms);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
      });
    }
    // Sound Common offsets in Yamaha's MIDI Data Table. Mixer controls already own their addresses.
    var drumPreviewOffsets = { 25: 0x1C, 73: 0x2C, 75: 0x2D, 74: 0x36, 71: 0x37, 20: 0x4D, 21: 0x48 };
    var substepTicks = [[0], [0, 60], [0, 80, 160], [0, 40, 80], [0, 30, 60, 90]];

    function sequenceScore(source, { start, end, tracks, note, tickOffset }) {
      var duration = (end - start) * 120, events = [], controls = new Map();
      var timing = (step, offset) => Math.max(0, (step - start) * 120 + (step % 2 ? model.swing : 0) + offset);
      for (var step = start; step < end; step++) events.push({ at: (step - start) * 120, step });
      for (var { track, pattern } of tracks) {
        var length = source.len[track][pattern] || 16;
        if (isDrum(track)) {
          var drum = source.drum[track][pattern], details = source.drumDetails[track][pattern], trackControls = new Set();
          for (var step = start; step < end; step++) {
            var cell = step % length, vel = drum[cell];
            if (vel == null) continue;
            var detail = details[cell] || {}, hit = { probability: detail.probability || 0 };
            var locks = new Map(drumLocks.filter(lock => detail[lock.key] != null)
              .map(lock => [lock.code, detail[lock.key]]));
            var offsets = substepTicks[detail.substep] ?? substepTicks[0];
            for (var offset of offsets) {
              var at = timing(step, (detail.microTiming || 0) + offset);
              if (at >= duration) continue;
              events.push({ at, track, note: DRUM_NOTE, vel, gate: 120, locks, hit });
              for (var control of locks.keys()) trackControls.add(control);
            }
          }
          if (trackControls.size) controls.set(track, trackControls);
        } else {
          for (var entry of source.notes[track][pattern] || []) {
            if (entry.step >= length || (note != null && (entry.note !== note || (tickOffset != null && (entry.tickOffset || 0) !== tickOffset)))) continue;
            var first = entry.step + Math.max(0, Math.ceil((start - entry.step) / length)) * length;
            for (var step = first; step < end; step += length) {
              var at = timing(step, entry.tickOffset || 0);
              if (at < duration) events.push({ at, track, note: entry.note, vel: entry.vel, gate: entry.gate || 120 });
            }
          }
        }
      }
      events.sort((a, b) => a.at - b.at);
      return { duration, events, controls };
    }

    function sequenceMuted(track) {
      return model.solo >= 0 ? model.solo !== track : !!model.tracks[track].muted;
    }
    async function previewSequenceRange({ project = model.project, start, end, tracks: requested, note, tickOffset, repeat, signal, onStep }) {
      requireStoppedProject(project);
      const session = getProjectContext();
      const range = { start, length: end - start };
      const singleCell = end === start + 1 && requested.length === 1;
      // Keep the original selection. A newly audible lane joins at the next loop boundary.
      while (!signal?.aborted) {
        const tracks = requested.filter(({ track }) => !sequenceMuted(track));
        for (const { track, pattern } of tracks) {
          if (session !== getProjectContext()) throw new Error('工程或连接已切换');
          await ensurePatternContent(track, pattern, false, signal, range);
          if (signal?.aborted) return [];
        }
        const result = await queue(() => withAudition(() => playLoaded(tracks)));
        if (result !== null) return result;
      }
      return [];

      async function playLoaded(tracks) {
        if (signal?.aborted) return [];
        requireStoppedProject(project);
        if (!model.transportKnown || model.busy) throw new Error('请先同步真机工程再播放选区');
        var context = getProjectContext(), source = getProject();
        if (session !== getProjectContext() || tracks.some(({ track, pattern }) => !hasPatternContent(track, pattern, range))) {
          throw new Error('试听期间工程或 Pattern 已切换');
        }
        var { duration, events, controls } = sequenceScore(source, { start, end, tracks, note, tickOffset });
        var notes = events.filter(event => event.track != null);
        if (singleCell && !tracks.length) throw new Error('这条轨道已静音');
        if (singleCell && !notes.length) throw new Error(isDrum(tracks[0].track) ? '这一格没有鼓点' : '这一格没有要试听的音符');
        var states = new Map();
        await Promise.all(Array.from(controls, async ([track, codes]) => {
          var values = await Promise.all(Array.from(codes, async code => {
            var address = trackParameterAddress(track, code) ?? [0x31, 0x10 + track, drumPreviewOffsets[code]];
            var base = await readTrackParameter(address);
            return [code, { address, base, current: base }];
          }));
          states.set(track, new Map(values));
        }));
        requireStoppedProject(project);
        if (context !== getProjectContext()) throw new Error('真机连接已切换');
        var active = new Map();
        function release(key, voice) {
          clearTimeout(voice.timer);
          if (context === getProjectContext() && model.project === project) noteOff(voice);
          active.delete(key);
        }
        var connectedToTarget = () => context === getProjectContext() && model.project === project && midi.isDuplex();
        try {
          var cycleStart = performance.now();
          do {
            var ms = 60000 / (model.bpm * 480), looping = repeat?.(), decisions = new Map(), tail = duration * ms;
            for (var event of events) {
              var delay = cycleStart + event.at * ms - performance.now();
              if (delay > 0) await previewWait(delay, signal);
              if (signal?.aborted || !connectedToTarget() || model.playing || model.recording) break;
              var { track, note: pitch, locks, hit } = event;
              if (track == null) {
                onStep?.(event.step);
                for (var [key, voice] of active) {
                  if (sequenceMuted(voice.track)) release(key, voice);
                }
                continue;
              }
              if (sequenceMuted(track)) continue;
              var keys = track === 10 ? SAMPLER_NOTES : isDrumKit(track) ? DRUMKIT_NOTES : null;
              if (keys && keyMute(track, keys.indexOf(pitch))) continue;
              if (hit?.probability && !singleCell) {
                if (!decisions.has(hit)) decisions.set(hit, Math.random() < (8 - hit.probability) / 8);
                if (!decisions.get(hit)) continue;
              }
              for (var [code, state] of states.get(track) || []) {
                var value = locks?.get(code) ?? state.base;
                if (value === state.current) continue;
                if (!cc(track, code, value)) throw new Error('真机连接断开');
                state.current = value;
              }
              var key = track * 128 + pitch;
              if (active.has(key)) release(key, active.get(key));
              noteOn({ track, note: pitch, vel: event.vel });
              const sounding = { track, note: pitch }, voiceKey = key;
              var gate = hit && singleCell && !looping ? 360 : clamp(event.gate * ms, 1, 1200);
              if (singleCell && !looping) tail = Math.max(tail, event.at * ms + gate);
              sounding.timer = setTimeout(() => release(voiceKey, sounding), gate);
              active.set(key, sounding);
            }
            if (!connectedToTarget() || model.playing || model.recording || signal?.aborted) break;
            var remaining = cycleStart + tail - performance.now();
            if (remaining > 0) await previewWait(remaining, signal);
            cycleStart += tail;
            for (var [key, voice] of active) release(key, voice);
            if (!signal?.aborted && connectedToTarget() && !model.playing && !model.recording && repeat?.()) {
              if (requested.some(lane => !sequenceMuted(lane.track) && !tracks.includes(lane))) return null;
            } else break;
          } while (true);
        } finally {
          onStep?.(-1);
          for (var [key, voice] of active) release(key, voice);
          for (var values of states.values()) {
            for (var state of values.values()) {
              if (state.current === state.base) continue;
              if (!connectedToTarget() || !param(state.address, [state.base])) throw new Error('试听后连接已切换，请核对轨道参数');
            }
          }
        }
        return notes;
      }
    }

    const commands = {
      isAuditioning: function () { return auditionInProgress; },
      previewSequenceRange: previewSequenceRange,
      previewDrumStep: async function ({ project = model.project, track, pattern = curPat(track), step }) {
        if (!isDrum(track)) throw new Error('请选择普通鼓轨');
        if (step >= getProject().len[track][pattern]) throw new Error('这一格没有鼓点');
        var [first] = await previewSequenceRange({ project, tracks: [{ track, pattern }], start: step, end: step + 1 });
        return { track, pattern, step, velocity: first.vel,
          locks: drumLocks.filter(lock => first.locks.has(lock.code)).map(lock => lock.key), restored: true };
      },
      previewNoteStep: async function ({ project = model.project, track, pattern = curPat(track), step, note, tickOffset }) {
        if (!(isNote(track) || isDrumKit(track))) throw new Error('请选择琴键轨道');
        if (step >= getProject().len[track][pattern]) throw new Error('这一格没有要试听的音符');
        var notes = await previewSequenceRange({ project, tracks: [{ track, pattern }], start: step, end: step + 1, note, tickOffset });
        return { track, pattern, step, notes: [...new Set(notes.map(event => event.note))] };
      },
      previewTrackSoundProblem: function (track, project = model.project) {
        if (!connection.capabilities().instrumentMidi) return '连接真机后可试听原音色';
        if (model.playing || model.recording || model.recordPending || model.sampling) return '停播并结束录音或采样后可试听原音色';
        if (!hasCurrentProject() || !model.transportKnown || model.project !== project || model.busy) return '同步当前真机工程后可试听原音色';
        if (hasPendingEdits(project)) return '先处理当前工程中待写入的音序草稿';
        if (isDrumKit(track)) return '请用兼容的普通轨道试听原音色';
      },
      previewTrackSound: function ({ project, track, key, bank, program }) {
        return queue(() => withAudition(async function () {
          var problem = commands.previewTrackSoundProblem(track, project);
          if (problem) throw new Error(problem);
          var sampler = track === 10, channel = sampler ? key ?? model.samplerKey : track;
          var context = getProjectContext();
          var before = await readTrackSound({ project, track, key: channel });
          if (sampler && before.bank * 128 + before.program >= 1480) throw new Error('这个琴键上有机身临时采样。请选一个其他琴键来试听');
          var frames = await soundBuffer.read(track);
          var mix = [10, 7].map(control => trackParameterAddress(track, control));
          var muteAddress = [0x30, 0x50 + track, 0x29], soloAddress = [0x30, 0x40, 0x68];
          var [pan, volume, mute, solo, keyMutes] = await Promise.all(
            [...mix, muteAddress, soloAddress, ...(sampler ? [SAMPLER_MUTE] : [])].map(readTrackParameter));
          var controls = [];
          if (mute) controls.push({ address: muteAddress, before: mute, value: 0 });
          if (solo && solo !== track + 1) controls.push({ address: soloAddress, before: solo, value: 0 });
          if (sampler && (keyMutes & (1 << channel))) {
            controls.push({ address: SAMPLER_MUTE, before: keyMutes, value: keyMutes & ~(1 << channel) });
          }
          requireStoppedProject(project);
          if (context !== getProjectContext()) throw new Error('真机连接已切换');
          var changedControls = [];
          try {
            await soundBuffer.loadPreset(track, channel, bank, program);
            requireStoppedProject(project);
            cc(track, 10, 64);
            cc(track, 7, 100);
            for (var control of controls) {
              if (!param(control.address, [control.value])) throw new Error('真机连接断开');
              changedControls.push(control);
            }
            await sleep(65);
            var opened = await Promise.all(changedControls.map(control => readTrackParameter(control.address)));
            if (opened.some((value, index) => value !== changedControls[index].value)) throw new Error('真机未解除试听轨道的静音');
            await commands.preview({ track, note: sampler ? SAMPLER_NOTES[channel] : DRUM_NOTE, ms: sampler ? 850 : 420 });
          } finally {
            if (context !== getProjectContext() || model.project !== project || !midi.isDuplex()) throw new Error('试听后连接或工程已切换，请核对轨道音色和静音');
            for (var control of changedControls) param(control.address, [control.before]);
            await soundBuffer.loadPreset(track, channel, before.bank, before.program);
            cc(track, 10, pan);
            cc(track, 7, volume);
            await soundBuffer.restore(track, frames);
            var restored = await Promise.all([...mix, ...changedControls.map(control => control.address)].map(readTrackParameter));
            var original = [pan, volume, ...changedControls.map(control => control.before)];
            if (restored.some((value, index) => value !== original[index])) throw new Error('未能确认轨道音量、声像和静音已恢复');
          }
          return { restored: true };
        }));
      },
      preview: async function (args) {
        if (!midi.isConnected() || args.signal?.aborted) return;
        var t = clamp(args.track, 0, 10), n = args.note ?? DRUM_NOTE;
        if (args.key != null) {
          var keys = t === 10 ? SAMPLER_NOTES : isDrumKit(t) ? DRUMKIT_NOTES : null;
          if (!keys) throw new Error('请在 SAMPLER 或 DrumKit 上选择琴键');
          n = keys[args.key];
        }
        var session = midi.session;
        noteOn({ track: t, note: n, vel: args.vel });
        await previewWait(args.ms || 180, args.signal);
        if (session === midi.session) noteOff({ track: t, note: n });
        return { note: n };
      },
    };
    return commands;
  };
})();
