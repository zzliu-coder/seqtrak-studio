/* ST 供三个页面和 MCP 使用。编号从 0 开始。 */
(function () {
  'use strict';
  if (window.ST) return;

  var TRACKS = [
    { name: 'KICK', type: 'drum' }, { name: 'SNARE', type: 'drum' }, { name: 'CLAP', type: 'drum' },
    { name: 'HAT 1', type: 'drum' }, { name: 'HAT 2', type: 'drum' }, { name: 'PERC 1', type: 'drum' },
    { name: 'PERC 2', type: 'drum' }, { name: 'SYNTH 1', type: 'synth' }, { name: 'SYNTH 2', type: 'synth' },
    { name: 'DX', type: 'synth' }, { name: 'SAMPLER', type: 'sampler' }
  ];
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var SCALES = ['Minor', 'Major', 'Minor Pentatonic', 'Major Pentatonic', 'Lydian', 'Dorian', 'Mixolydian', 'Phrygian'];
  var SCALE_STEPS = [[0,2,3,5,7,8,10],[0,2,4,5,7,9,11],[0,3,5,7,10,12,15],[0,2,4,7,9,12,14],
    [0,2,4,6,7,9,11],[0,2,3,5,7,9,10],[0,2,4,5,7,9,10],[0,1,3,5,7,8,10]];
  var scalePads = Array.from({ length: 8 }, function () { return []; });
  var DRUM_NOTE = 60;
  var DRUMKIT_NOTES = [60, 61, 62, 63, 64, 65, 66];
  var SAMPLER_NOTES = [60, 61, 62, 63, 64, 65, 66];
  var SAMPLER_MUTE = [0x30, 0x40, 0x63];
  var PATTERN_SELECT_MODE = [0x30, 0x40, 0x79];
  var PANEL_INPUT_MODES = { 0x00: 'sequence', 0x0A: 'keyboard', 0x16: 'step' };
  var MIDI_THRU = ['关', '通道消息', '实时消息', '全部'];
  var MIDI_OUTPUT = { midi: 0x0A, usb: 0x0E, bluetooth: 0x12 };
  var MIDI_OUTPUT_BITS = { __proto__: null, controlChange: 0x40, bankSelect: 0x20, programChange: 0x10 };
  var AUDIO_GAIN = ['−6 dB', '0 dB', '+6 dB', '+12 dB'];
  var DEVICE_SETTINGS = {
    __proto__: null,
    usbAudioGain: { offset: 0x15, label: 'USB 音频', choices: AUDIO_GAIN },
    analogAudioGain: { offset: 0x18, label: '模拟音频', choices: AUDIO_GAIN },
    samplingSource: { offset: 0x19, label: '采样源', choices: ['机内重采样', '麦克风 / AUDIO IN', 'USB 音频'] },
    samplingCountIn: { offset: 0x1B, label: '预备拍', choices: ['关', '开'] },
    autoNormalize: { offset: 0x1C, label: '自动标准化', choices: ['关', '开'] },
    padVelocity: { offset: 0x20, label: '琴键力度', min: 1, max: 127 },
    soundDesignMode: { offset: 0x21, label: '音色设计模式', choices: ['基础', '高级'] },
    midiThruLegacy: { offset: 0x22, label: 'MIDI 接口', choices: MIDI_THRU },
    midiThruUsb: { offset: 0x23, label: 'USB', choices: MIDI_THRU },
    midiThruBluetooth: { offset: 0x24, label: '蓝牙', choices: MIDI_THRU },
    metronomeSound: { offset: 0x26, label: '音色', choices: Array.from({ length: 10 }, function (_, i) { return String(i + 1); }) },
    metronomeVolume: { offset: 0x27, label: '音量', max: 127 },
    midiSync: { offset: 0x2A, label: '时钟来源', choices: ['内部', '自动跟随 MIDI'] },
    sequencerOut: { offset: 0x2B, label: '发送播放／停止', choices: ['关', '开'] },
    clockOut: { offset: 0x2D, label: '发送 MIDI 时钟', choices: ['关', '开'] },
    patternSensitivity: { offset: 0x2F, label: '轨道旋钮灵敏度', choices: ['1', '2', '3'], min: 1 }
  };
  var settingAt = new Map(Object.entries(DEVICE_SETTINGS).map(function ([key, spec]) {
    if (spec.choices) spec.max = (spec.min ?? 0) + spec.choices.length - 1;
    return [spec.offset, key];
  }));
  var midiOutputAddresses = new Set(Object.values(MIDI_OUTPUT).flatMap(function (base) { return [base, base + 1, base + 2]; }));
  var DRUM_FIELDS = [
    { key: 'microTiming', code: 0, min: -60, max: 59, bias: 0x40 },
    { key: 'substep', code: 3, min: 0, max: 4, bias: 0 },
    { key: 'probability', code: 4, min: 0, max: 7, bias: 0 }
  ];

  var drumLocks = window.SeqtrakProjectImage.drumLocks;
  var PANEL_STEP_LOCKS = Object.fromEntries(drumLocks.map(lock => [lock.index, lock.key]));
  var DRUM_TRACK_TYPES = [null, 'drum', 'synth', 'drumkit'];

  function noteName(n) { return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 2); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clamp(v, a, b) { v = Math.round(+v); if (isNaN(v)) v = a; return Math.max(a, Math.min(b, v)); }
  function w14(v) { return [(v >> 7) & 127, v & 127]; }
  function trackType(t) { return P().types[t]; }
  function isDrum(t) { return trackType(t) === 'drum'; }
  function isDrumKit(t) { return trackType(t) === 'drumkit'; }
  function isNote(t) { var type = trackType(t); return type === 'synth' || type === 'sampler'; }
  function soundPageCount(track, advanced = model.deviceSettings.soundDesignMode === 1) {
    if (!advanced) return 2;
    return isNote(track) ? (track >= 9 ? 5 : 4) : 3;
  }

  /* ---------------- model ---------------- */
  var projectStore = window.createSeqtrakProjectStore(TRACKS);
  var model = {
    deviceSettings: {}, midiOutputValues: {},
    midiConnected: false, deviceName: '', osVersion: null, batteryPercent: null,
    playing: false, transportKnown: false, stepPage: 0, panelInputMode: null, synthPadHeld: false, bpm: 120, swing: 0, project: 0, selectedTrack: 0, solo: -1,
    masterVolume: null, metronome: null, scale: 0, key: 0, masterFx: true, masterFxConfirmed: false, masterFxPage: null, recording: false, recordPending: false, sampling: false, recordQuantize: null,
    samplerKey: 0, samplerSounds: [], tracks: [], projects: {}, busy: null, lastSync: null, mode: 0, scene: 0, pendingScene: null, sceneLoop: false, songPlayMode: null, songHold: false, launchQuantize: null, patternCount: null
  };
  for (var i = 0; i < 11; i++) model.tracks.push({ pattern: 0, pendingPattern: null, muted: false, sound: null, octave: null, drumKitKey: 0, fxPage: null, soundPage: null, cc: {} });
  for (var j = 0; j < 8; j++) model.projects[j] = projectStore.emptyProject();
  var knownLengths = Array.from({ length: 8 }, function () { return new Set(); });

  projectStore.load(model);
  var pending = projectStore.pending, heldSlots = new Set(), flushTimer;
  var rangeDrafts = projectStore.rangeDrafts, deviceImages = [], nativeTimer, nativeRunning = false;
  var nativeSent = new Map();
  // Piano-roll drafts share disk storage with the other held drafts.
  var pianoDrafts = pending.map(function () { return new Set(); });
  // Reloaded and disconnected drafts need an explicit choice before reaching a device.
  function holdPendingSlots() {
    pending.forEach(function (drafts, slot) { if (drafts.size) heldSlots.add(slot); });
    rangeDrafts.forEach(function (drafts, slot) {
      if (drafts.size) heldSlots.add(slot);
      drafts.forEach(function (draft, key) {
        if (draft.native) drafts.set(key, { ...draft, native: false });
      });
    });
  }
  holdPendingSlots();
  function P() { return model.projects[model.project] || (model.projects[model.project] = projectStore.emptyProject()); }
  function curPat(t) { return model.tracks[t].pattern; }
  function keyMute(track, key) {
    var project = P();
    if (track === 10) return project.samplerMuteMask == null ? null : !!(project.samplerMuteMask & (1 << key));
    return isDrumKit(track) ? project.kitMutes[track][key] ?? null : null;
  }
  function updateTrackType(index, track, type) {
    var project = model.projects[index];
    if (project.types[track] === type) return false;
    project.types[track] = type;
    project.kitSounds[track] = [];
    project.kitMutes[track] = [];
    project.synthLoaded = project.drumLoaded = false;
    for (var p = 0; p < 6; p++) {
      if (pending[index].has(track + ':' + p)) heldSlots.add(index);
      else project.notes[track][p] = null;
      project.drum[track][p] = {};
      project.drumDetails[track][p] = {};
      if (index === model.project) panelReadback.contents.delete(track + ':' + p);
    }
    return true;
  }

  /* ---------------- events ---------------- */
  var listeners = [];
  function emit(type, detail) {
    var e = { type: type };
    if (detail) for (var k in detail) e[k] = detail[k];
    for (var i = 0; i < listeners.length; i++) { try { listeners[i](e); } catch (err) { console.error('[ST] listener', err); } }
  }
  function changed(what, detail) {
    projectStore.save(model);
    if (['project', 'playing', 'recording', 'sampling'].includes(what)) scheduleNativeDrums();
    var d = detail || {}; d.what = what;
    emit('change', d);
  }

  /* ---------------- MIDI I/O ---------------- */
  var projectKnown = false, lastConfirmedProject = null, drumClipboard = null, synthPadNeedsRead = false;
  const PANEL_MODE = [1, 0x10, 0x17], PANEL_TRACK = [1, 0x10, 0x27];
  const panelGroup = track => track < 7 ? 'drum' : 'synth';
  let panelPorts = '';
  function panelSelectionKey(project) { return 'seqtrak-panel-selection:' + panelPorts + ':' + project; }
  function newPanelReadback(project) {
    const selection = { drum: null, synth: null };
    if (panelPorts && project != null) {
      try {
        const stored = JSON.parse(localStorage.getItem(panelSelectionKey(project)));
        for (const group of Object.keys(selection)) {
          const legacy = stored == null ? localStorage.getItem('seqtrak-panel-' + group + ':' + panelPorts) : null;
          const track = legacy?.startsWith(project + ':') ? Number(legacy.split(':')[1]) : stored?.[group];
          if (Number.isInteger(track) && track >= 0 && track < TRACKS.length && panelGroup(track) === group) selection[group] = track;
        }
      } catch (_) { /* The panel can still learn the current selection from MIDI. */ }
    }
    return { selection, patterns: [], mutes: [], octaves: [], contents: new Set() };
  }
  let panelReadback = newPanelReadback();
  function confirmPanelTrack(track) {
    const { selection } = panelReadback, group = panelGroup(track);
    if (selection[group] === track) return;
    selection[group] = track;
    if (!panelPorts || !projectKnown) return;
    try { localStorage.setItem(panelSelectionKey(model.project), JSON.stringify(selection)); }
    catch (_) { /* The current connection still has the last confirmed selections. */ }
  }
  function trackPageAddress(track = panelReadback.track ?? model.selectedTrack) {
    return [1, 0x10 + track, 0x36];
  }
  var clockPatterns = new Map();
  function clearPendingPatterns() {
    clockPatterns.clear();
    model.tracks.forEach(function (track) { track.pendingPattern = null; });
  }
  function stepWindow() {
    const { mode, track, page, patterns } = panelReadback;
    if (!midi.isDuplex() || !projectKnown || mode !== 0 || model.panelInputMode === 'keyboard' || model.sampling) return null;
    const pattern = patterns[track];
    if (page == null || !knownLengths[model.project].has(track + ':' + pattern)) return null;
    const length = P().len[track][pattern];
    return page * 16 < length ? { track, pattern, page, length } : null;
  }
  var midi = window.createSeqtrakMidi(onMsg, function (ports, name, outputChanged, inputChanged) {
    model.midiConnected = !!ports.outId;
    model.midiInput = !!ports.inId;
    model.deviceName = name;
    if (outputChanged || inputChanged) {
      panelPorts = ports.inId && ports.outId ? JSON.stringify([ports.inId, ports.outId]) : '';
      holdPendingSlots();
      transfer.cancelPending(ports.inId && ports.outId ? 'MIDI 端口已更换，传输中断' : 'MIDI 已断开，传输中断');
      panelReadback = newPanelReadback();
      model.mode = 0; model.osVersion = null; model.batteryPercent = null; model.panelInputMode = null; model.patternCount = null;
      clearPendingPatterns();
      model.masterFxConfirmed = false; model.masterFxPage = null; sendFxPages = [null, null];
      model.tracks.forEach(function (track) { track.fxPage = track.soundPage = null; delete track.cc[5]; });
      model.playing = model.recording = model.sampling = model.recordPending = model.transportKnown = false;
      model.stepPage = 0;
      resetPlaybackClock(0);
      model.deviceSettings = {};
      model.midiOutputValues = {};
      model.samplerSounds = [];
      samplerTrim.reset();
      samplerTone.reset();
      model.tracks.forEach(function (tr) { tr.sound = null; });
      projectKnown = false;
      drumClipboard = null;
      effects.reset();
      model.synthPadHeld = synthPadNeedsRead = false;
      scalePads.forEach(function (pads) { pads.length = 0; });
      Object.values(model.projects).forEach(function (project) {
        project.drumLoaded = project.synthLoaded = false;
        project.song = null;
        project.kitMutes.forEach(function (keys) { keys.length = 0; });
        project.samplerMuteMask = null;
      });
      deviceImages.length = 0;
      knownLengths.forEach(function (patterns) { patterns.clear(); });
      watchSongScene();
    }
    emit('ports', ports);
    changed('connection');
    if (ports.inId && ports.outId && (outputChanged || inputChanged)) setTimeout(handshake, 120);
  });
  function need() { if (!midi.isConnected()) throw new Error('请打开顶部的「连接设备」，选择 SEQTRAK 的 MIDI 端口'); }
  function tx(d, quiet) { if (!midi.send(d)) return false; if (!quiet) emit('tx', { data: d }); return true; }
  function param(addr, data, quiet) { return tx([0xF0, 0x43, 0x10, 0x7F, 0x1C, 0x0C].concat(addr, data || [], [0xF7]), quiet); }
  function req(addr) { return tx([0xF0, 0x43, 0x30, 0x7F, 0x1C, 0x0C].concat(addr, [0xF7]), true); }
  function requestScalePads(scale) {
    for (var key = 0; key < 7; key++) req([0x30, 0x4D, scale * 16 + key]);
  }
  function needDuplex() { need(); if (!midi.isDuplex()) throw new Error('请选择真机 MIDI 输入端口以读取状态'); }
  function readParam(address) {
    needDuplex();
    return new Promise(function (resolve, reject) {
      var unsubscribe = ST.on(function (e) {
        if (e.type !== 'rx' || e.kind !== 'param' || !address.every(function (byte, i) { return e.addr[i] === byte; })) return;
        clearTimeout(timer); unsubscribe(); resolve(e.data);
      });
      var timer = setTimeout(function () {
        unsubscribe();
        var error = new Error('未收到真机状态');
        error.code = 'MIDI_STATE_TIMEOUT';
        reject(error);
      }, 1200);
      req(address);
    });
  }
  function panelCommand(send, address, matches) {
    needDuplex();
    return new Promise(function (resolve, reject) {
      var unsubscribe = ST.on(function (event) {
        if (event.kind !== 'param' || !address.every(function (byte, i) { return event.addr[i] === byte; }) ||
            !matches(event.data)) return;
        clearTimeout(timer); unsubscribe(); resolve(event.data);
      });
      var timer = setTimeout(function () {
        unsubscribe(); reject(new Error('未收到真机的操作确认'));
      }, 2800);
      send();
    });
  }
  function requireStoppedProject(project) {
    needDuplex();
    if (!projectKnown || model.project !== project) throw new Error('工程已切换，请重新操作');
    if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('先停播并结束录音或采样');
    if (pending[project].size || rangeDrafts[project].size) throw new Error('先处理当前工程中待写入的音序草稿');
  }
  async function requireIdleContentMode() {
    var states = await Promise.all([readParam([1, 0x10, 0x2F]), readParam([1, 0x10, 0x01])]);
    if (states.some(function (state) { return state[0] === 1; })) {
      throw new Error('真机仍处于素材传输模式。若传输已结束，请退出该模式后再试');
    }
  }
  async function selectDeviceProject(project) {
    needDuplex();
    tx([0xB0, 0, 64]); tx([0xB0, 32, 0]); tx([0xC0, project]);
    await sleep(800);
    if ((await readParam([1, 0x10, 0x15]))[0] !== project) throw new Error('真机未切换到工程 ' + (project + 1));
  }
  async function setDeviceMode(mode, loop) {
    var modeAddress = [1, 0x10, 0x17], loopAddress = [0x71, 0x50, 0];
    if (model.mode !== mode) {
      param(modeAddress, [mode]); await sleep(220);
      if ((await readParam(modeAddress))[0] !== mode) throw new Error('真机未切换模式');
    }
    if (mode === 2 && model.sceneLoop !== loop) {
      param(loopAddress, [loop ? 1 : 0]); await sleep(100);
      if ((await readParam(loopAddress))[0] !== (loop ? 1 : 0)) throw new Error('真机未切换播放模式');
    }
  }
  async function startDevicePlayback() {
    ST.play();
    // The instrument may report its stopped state briefly before applying PLAY.
    await sleep(120);
    if ((await readParam([1, 0x10, 0x20]))[0] !== 1) throw new Error('真机未开始播放');
    return { playing: true };
  }
  function cc(ch, c, v) { return tx([0xB0 | ch, c & 127, v & 127]); }
  var mixer = window.createSeqtrakMixer(model, param, changed);
  function trackParameterAddress(track, control) {
    var mix = mixer.controls.find(function (item) { return item.cc === control; });
    if (mix) return [mix.track[0], mix.track[1] + track, mix.track[2]];
    return control === 5 && track < 10 && isNote(track) ? [0x31, 0x10 + track, 0x1F] : null;
  }
  async function readTrackParameter(address) {
    var reply = await readParam(address);
    if (reply.length !== 1) throw new Error('未读到完整的轨道参数');
    return reply[0];
  }
  var soundBufferReceiver, auditionInProgress = false;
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
    const session = panelReadback;
    const singleCell = end === start + 1 && requested.length === 1;
    // Keep the original selection. A newly audible lane joins at the next loop boundary.
    while (!signal?.aborted) {
      const tracks = requested.filter(({ track }) => !sequenceMuted(track));
      for (const { track, pattern } of tracks) {
        if (session !== panelReadback) throw new Error('工程或连接已切换');
        await ensurePatternContent(track, pattern, false, signal);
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
      var panel = panelReadback, source = P();
      if (session !== panelReadback || tracks.some(({ track, pattern }) => !ST.hasPatternContent(track, pattern))) {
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
      if (panel !== panelReadback) throw new Error('真机连接已切换');
      var active = new Map();
      function release(key, voice) {
        clearTimeout(voice.timer);
        if (panel === panelReadback && model.project === project) ST.noteOff(voice);
        active.delete(key);
      }
      var connectedToTarget = () => panel === panelReadback && model.project === project && midi.isDuplex();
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
            ST.noteOn({ track, note: pitch, vel: event.vel });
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
  async function loadTrackPreset(track, channel, bank, program) {
    cc(channel, 0, track === 10 ? 62 : 63);
    cc(channel, 32, bank);
    tx([0xC0 | channel, program]);
    cc(channel, 32, bank);
    await sleep(100);
    var actual = await ST.readTrackSound({ track, key: channel });
    if (actual.bank !== bank || actual.program !== program) throw new Error('此编号没有可用音色');
  }
  var effects = window.createSeqtrakEffects(model, readParam, param, sleep);
  var samplerTrim = window.createSeqtrakSamplerTrim(readParam, param, req, sleep);
  var samplerTone = window.createSeqtrakSamplerTone(readParam, param, req, sleep);
  var sendFxPages = [null, null];
  function currentFxPage() {
    if (!midi.isConnected()) return null;
    if (model.mode === 1) return sendFxPages[mixer.selected - 2] ?? null;
    if (model.mode !== 0) return null;
    return model.masterFx ? model.masterFxPage : model.tracks[model.selectedTrack].fxPage;
  }

  function handshake() {
    if (!midi.isConnected()) return;
    // Open the return path used by Studio. Keep the musician's other output filters.
    var input = midiInputPort();
    if (input) param([0, 0, MIDI_OUTPUT[input] + 2], [1], true);
    tx([0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7], true);
    requestAll();
  }
  var refreshAfterTransfer = false;
  function requestAll() {
    if (!midi.isDuplex()) return;
    var q = [[1, 0x10, 0x15], PANEL_MODE, [1, 0x10, 0x20], [1, 0x10, 0x21], [1, 0x10, 0x22], PANEL_TRACK, [1, 0x10, 0x1E], [0x71, 0x10, 4], [0x71, 0x50, 0], [0x30, 0x40, 0x76], [0x30, 0x40, 0x7C], [0x30, 0x40, 0x68], [0x30, 0x40, 0x7E], [0x30, 0x40, 0x7F], [0, 0, 0], [0, 0, 0x25]];
    q.push([1, 0x10, 0x02], [1, 0x10, 0x18], [1, 0x10, 0x28], trackPageAddress(), SAMPLER_MUTE);
    q.push(PATTERN_SELECT_MODE);
    settingAt.forEach(function (_, offset) { q.push([0, 0, offset]); });
    midiOutputAddresses.forEach(function (offset) { q.push([0, 0, offset]); });
    q.push([0, 0, 0x1F], [0x30, 0x40, 0x7A], [0x71, 0x10, 6], [0x71, 0x10, 7], [1, 0x10, 0x1A], [1, 0x10, 0x1B], [1, 0x10, 0x1C]);
    for (var key = 0; key < SAMPLER_NOTES.length; key++) q.push(...samplerTrim.requests(key), ...samplerTone.requests(key));
    for (var t = 0; t < 11; t++) {
      if (t < 7) q.push([1, 0x10 + t, 0x3C], [1, 0x10 + t, 0x3D]);
      q.push([1, 0x10 + t, 0x30], [1, 0x10 + t, 0x31]);
      if (t >= 7 && t < 10) q.push([0x31, 0x10 + t, 0x1F]);
      q.push([0x30, 0x50 + t, 0x0F], [0x30, 0x50 + t, 0x29], [0x30, 0x50 + t, 0x0C]);
      for (var p = 0; p < 6; p++) q.push([0x30, 0x50 + t, 0x16 + 2 * p]);
    }
    q.push.apply(q, mixer.addresses);
    q.push(...effects.requests({ scope: 'master' }), ...effects.requests({ scope: 'reverb' }),
      ...effects.requests({ scope: 'delay' }), ...effects.requests({ scope: 'single', track: model.selectedTrack }));
    q.forEach(function (a, i) {
      setTimeout(function () {
        if (model.busy) refreshAfterTransfer = true;
        else req(a);
      }, 300 + i * 12);
    });
  }

  var connection = window.createSeqtrakConnection(midi);
  function midiInputPort() {
    return connection.inputPort();
  }
  function midiOutput(port) {
    var base = MIDI_OUTPUT[port], values = model.midiOutputValues, flags = values[base + 1];
    return {
      channelMessages: values[base] == null ? null : values[base] === 1,
      controlChange: flags == null ? null : !!(flags & MIDI_OUTPUT_BITS.controlChange),
      bankSelect: flags == null ? null : !!(flags & MIDI_OUTPUT_BITS.bankSelect),
      programChange: flags == null ? null : !!(flags & MIDI_OUTPUT_BITS.programChange),
      systemExclusive: values[base + 2] == null ? null : values[base + 2] === 1
    };
  }

  /* ---------------- incoming ---------------- */
  var clock = { count: 0, last: 0, startAt: 0, sceneStart: null };
  function playbackStep(allowUnanchored = false) {
    if (!model.playing || !allowUnanchored && midi.isDuplex() && !clock.startAt) return -1;
    if (clock.last) return Math.floor(clock.count / 6);
    if (!clock.startAt) return -1;
    return Math.floor((performance.now() - clock.startAt) / (15000 / (model.bpm || 120)));
  }
  function resetPlaybackClock(startAt) {
    clock.count = clock.last = 0;
    clock.startAt = startAt;
    clock.sceneStart = startAt ? 0 : null;
  }
  function sceneLength(row, project = P()) {
    return row.length || Math.max(...row.patterns.map(function (pattern, track) { return project.len[track][pattern] || 16; }));
  }
  var songSceneTimer;
  function watchSongScene() {
    clearTimeout(songSceneTimer);
    if (!midi.isDuplex() || model.mode !== 2 || !model.playing) return;
    // Some automatic transitions only show up in the current scene query.
    songSceneTimer = setTimeout(function () {
      if (!model.busy) req([0x71, 0x10, 4]);
      watchSongScene();
    }, 180);
  }
  var bankMsb = [], bankLsb = [], kitSoundWrite = null;
  function onMsg(e) {
    var d = e.data, s = d[0];
    if (s === 0xF0) {
      var a = Array.prototype.slice.call(d);
      soundBufferReceiver?.(a);
      transfer.receive(a);
      if (a[1] === 0x7E && a[3] === 0x06 && a[4] === 0x02 && a[5] === 0x43) {
        model.osVersion = (1 + (a[10] || 0) / 10).toFixed(1); changed('ident'); return;
      }
      if (a[1] === 0x43 && (a[2] & 0xF0) === 0x10 && a[3] === 0x7F && a[4] === 0x1C && a[5] === 0x0C && a.length >= 10) {
        handleParam([a[6], a[7], a[8]], a.slice(9, a.length - 1));
      }
      return;
    }
    if (s === 0xF8) {
      if (model.playing) {
        clock.count++; clock.last = performance.now();
        if (clock.count % 6 === 0) {
          for (var [track, task] of clockPatterns) {
            if (clock.count < task.tick) continue;
            clockPatterns.delete(track);
            if (!model.busy && !model.recording && !model.sampling && model.mode === 0 &&
                model.project === task.project && model.tracks[track].pattern === task.original && model.tracks[track].pendingPattern == null) {
              param([0x30, 0x50 + track, 0x0F], [task.pattern]);
              req([0x30, 0x50 + track, 0x0F]);
            }
            changed('pendingPattern', { src: 'page', track: track });
          }
          emit('step', { n: clock.count / 6, src: 'clock' });
        }
      }
      return;
    }
    if (s === 0xFA || s === 0xFB) {
      clearPendingPatterns();
      setPlaying(true, true);
      if (s === 0xFB) resetPlaybackClock(0);
      return;
    }
    if (s === 0xFC) { setPlaying(false); return; }
    if (s === 0xFE) return;
    var t = s & 0xF0, ch = s & 15;
    if (ch > 10) return;
    if (t === 0x90 && d[2] > 0) { emit('note', { track: ch, note: d[1], vel: d[2], on: true }); return; }
    if (t === 0x80 || (t === 0x90 && d[2] === 0)) { emit('note', { track: ch, note: d[1], on: false }); return; }
    if (t === 0xC0 && bankMsb[ch] === 63 && bankLsb[ch] != null && ch < 10 && !isDrumKit(ch)) {
      var currentSound = model.tracks[ch].sound;
      model.tracks[ch].sound = { bank: bankLsb[ch], program: d[1] };
      if (ch === model.selectedTrack && !model.busy) effects.requests({ scope: 'single', track: ch }).forEach(req);
      changed('sound', { src: 'machine', track: ch, unchanged: currentSound?.bank === bankLsb[ch] && currentSound.program === d[1] });
      return;
    }
    if (t === 0xC0 && bankMsb[ch] === 62 && bankLsb[ch] != null && ch < 7) {
      var currentSample = model.samplerSounds[ch];
      model.samplerSounds[ch] = { bank: bankLsb[ch], program: d[1] };
      samplerTrim.reset(ch);
      samplerTone.reset(ch);
      if (model.busy) refreshAfterTransfer = true;
      else { samplerTrim.refresh(ch); samplerTone.refresh(ch); }
      changed('sound', { src: 'machine', track: 10, key: ch, unchanged: currentSample?.bank === bankLsb[ch] && currentSample.program === d[1] });
      return;
    }
    if (t === 0xC0 && ch < DRUMKIT_NOTES.length) {
      var track = bankMsb[ch] - 0x20, previous = P().kitSounds[track]?.[ch];
      if (track >= 0 && track < 7 && isDrumKit(track) && !model.busy &&
          kitSoundWrite !== track + ':' + ch && (previous?.bank !== bankLsb[ch] || previous?.program !== d[1])) {
        ST.readDrumKitSound({ track: track, key: ch }).catch(function () {});
      }
      return;
    }
    if (t === 0xB0) {
      if (d[1] === 0) { bankMsb[ch] = d[2]; return; }
      if (d[1] === 32) { bankLsb[ch] = d[2]; return; }
      var previousValue = model.tracks[ch].cc[d[1]];
      model.tracks[ch].cc[d[1]] = d[2];
      if (model.mode === 1) {
        var mix = mixer.controls.findIndex(function (control) { return control.cc === d[1]; });
        if (mix >= 0) mixer.select(mix);
      }
      emit('rx', { kind: 'cc', track: ch, cc: d[1], value: d[2] });
      changed('cc', { track: ch, cc: d[1], previous: previousValue, value: d[2], src: 'machine' });
    }
  }
  function setPlaying(v, start) {
    var known = model.transportKnown, changedPlaying = model.playing !== v;
    model.transportKnown = true;
    model.playing = v;
    if (!v) { model.pendingScene = null; clock.sceneStart = null; clearPendingPatterns(); }
    if (v && (changedPlaying || start)) resetPlaybackClock(start || known ? performance.now() : 0);
    if (changedPlaying || !known) {
      watchSongScene();
      changed('playing', { src: 'machine' });
    }
  }
  var sceneBeforeAdd = null;
  var recordCommand = 0;
  function handleParam(a, v) {
    var v0 = v[0] || 0, v1 = v[1] || 0, ev = null, unchanged = false;
    if (effects.receive(a, v)) ev = 'effect';
    else if (mixer.receive(a, v)) ev = 'cc';
    else if (samplerTrim.receive(a, v)) ev = 'samplerEdit';
    else if (samplerTone.receive(a, v)) {
      ev = 'samplerTone';
      var sample = model.samplerSounds[a[1] >> 4];
      if (sample && a[2] === 8) sample.playbackMode = v0;
    }
    else if (a[0] === 1 && a[2] === 0x3C && a[1] >= 0x10 && a[1] <= 0x16) {
      var type = DRUM_TRACK_TYPES[v0], drumTrack = a[1] - 0x10;
      if (type && updateTrackType(model.project, drumTrack, type)) ev = 'trackType';
      if (type === 'drumkit') {
        if (model.busy) refreshAfterTransfer = true;
        else for (var key = 0; key < DRUMKIT_NOTES.length; key++) req([0x18, key * 16 + drumTrack, 5]);
      } else if (type === 'synth') {
        if (model.busy) refreshAfterTransfer = true;
        else req([0x31, 0x10 + drumTrack, 0x1F]);
      }
    } else if (a[0] === 1 && a[2] === 0x3D && isDrumKit(a[1] - 0x10) && v0 < DRUMKIT_NOTES.length) {
      model.tracks[a[1] - 0x10].drumKitKey = v0;
      ev = 'drumKitKey';
    } else if (a[0] === 0x18 && a[2] === 5 && (a[1] >> 4) < DRUMKIT_NOTES.length && isDrumKit(a[1] & 15) && v.length === 1 && v0 < 2) {
      var mutes = P().kitMutes[a[1] & 15], keyIndex = a[1] >> 4, muted = v0 === 1;
      if (mutes[keyIndex] !== muted) { mutes[keyIndex] = muted; ev = 'kitMute'; }
    } else if (a[0] === 1 && a[1] === 0x33 && a[2] === 1 && v0 < 7 && v1 === 0) {
      req([1, 0x10 + v0, 0x3c]);
    } else if (a[0] === 1 && a[1] >= 0x10 && a[1] < 0x10 + TRACKS.length && a[2] === 0x30 && v.length === 1 && v0 < 5) {
      var pageTrack = model.tracks[a[1] - 0x10];
      if (pageTrack.soundPage !== v0) { pageTrack.soundPage = v0; ev = 'soundPage'; }
    } else if (a[0] === 1 && a[1] >= 0x10 && a[1] < 0x10 + TRACKS.length && a[2] === 0x31 && v.length === 1 && v0 < 2) {
      model.tracks[a[1] - 0x10].fxPage = v0;
      ev = 'fxPage';
    } else if (a[0] === 1 && a[2] === 0x32 && a[1] >= 0x10 && a[1] < 0x10 + TRACKS.length && v.length === 1 && v0 < 6 && model.mode === 0 && model.playing) {
      var reservedTrack = model.tracks[a[1] - 0x10];
      reservedTrack.pendingPattern = v0 === reservedTrack.pattern ? null : v0;
      ev = 'pendingPattern';
    } else if (a[0] === 1 && a[2] === 0x36 && a[1] === 0x10 + panelReadback.track) {
      if (v.length === 1 && v0 < 8 && (panelReadback.page !== v0 || model.stepPage !== v0)) {
        panelReadback.page = model.stepPage = v0;
        ev = 'stepPage';
      }
    } else if (a[0] === 1 && a[1] === 0x10) {
      switch (a[2]) {
        case 0x02:
          if (v.length === 1 && v0 <= 100 && model.batteryPercent !== v0) {
            model.batteryPercent = v0;
            ev = 'battery';
          }
          break;
        case 0x15:
          if (projectKnown && model.project !== v0) requestAll();
          if (!projectKnown || model.project !== v0) {
            var sameSlot = lastConfirmedProject === (v0 & 7);
            lastConfirmedProject = v0 & 7;
            panelReadback = newPanelReadback(lastConfirmedProject);
            clock.sceneStart = null;
            clearPendingPatterns();
            projectKnown = true;
            model.project = v0 & 7;
            effects.reset();
            scalePads.forEach(function (pads) { pads.length = 0; });
            P().drumLoaded = P().synthLoaded = false;
            P().song = null;
            model.samplerSounds = [];
            samplerTrim.reset();
            samplerTone.reset();
            P().kitMutes.forEach(function (keys) { keys.length = 0; });
            P().samplerMuteMask = null;
            knownLengths[model.project].clear();
            model.tracks.forEach(function (tr) { tr.sound = tr.soundPage = null; delete tr.cc[5]; });
            sceneBeforeAdd = null;
            model.panelInputMode = null;
            model.patternCount = null;
            model.synthPadHeld = synthPadNeedsRead = false;
            ev = 'project';
          }
          break;
        case 0x20: if (v.length === 1 && v0 < 2) setPlaying(v0 === 1); break;
        case 0x17:
          if (v.length === 1 && (panelReadback.mode !== v0 || model.mode !== v0)) {
            var returningToSequence = panelReadback.mode != null && v0 === 0;
            panelReadback.mode = v0;
            if (v0 !== 2) { panelReadback.scene = undefined; clock.sceneStart = null; }
            model.mode = v0;
            if (v0 !== 0) { model.panelInputMode = null; clearPendingPatterns(); }
            if (returningToSequence) { panelReadback.page = null; req(trackPageAddress()); }
            if (v0 !== 2) model.pendingScene = null;
            watchSongScene();
            ev = 'mode';
          }
          break;
        case 0x18:
          if (v.length !== 1) break;
          // Other panel values include held keys and temporary menus.
          var inputMode = PANEL_INPUT_MODES[v0];
          if (inputMode && inputMode !== model.panelInputMode) {
            if (model.panelInputMode === 'keyboard' && inputMode !== 'keyboard') { panelReadback.page = null; req(trackPageAddress()); }
            model.panelInputMode = inputMode;
            ev = 'panelInputMode';
          }
          break;
        case 0x27:
          if (v.length === 1 && v0 < TRACKS.length) {
            if (panelReadback.track !== v0 || model.selectedTrack !== v0) ev = 'selectedTrack';
            confirmPanelTrack(v0);
            if (panelReadback.track !== v0) {
              panelReadback.track = v0;
              panelReadback.page = null;
              req(trackPageAddress(v0));
              if (!model.busy) effects.requests({ scope: 'single', track: v0 }).forEach(req);
            }
            model.selectedTrack = v0;
          }
          break;
        case 0x28: if (v.length === 1 && v0 < 7) { model.samplerKey = v0; ev = 'samplerKey'; } break;
        case 0x2C: emit('rx', { kind: 'key', key: v0 }); ev = 'key-press'; break;
        case 0x19:
          if (v.length !== 1) break;
          if (v0 === 3 && isNote(model.selectedTrack)) {
            model.synthPadHeld = true;
            emit('synthPad');
          } else if (v0 === 0 && model.synthPadHeld) {
            model.synthPadHeld = false;
            if (synthPadNeedsRead) invalidatePatternContent(model.selectedTrack, curPat(model.selectedTrack));
            emit('synthPad', { readback: synthPadNeedsRead, track: model.selectedTrack, pattern: curPat(model.selectedTrack) });
            synthPadNeedsRead = false;
          }
          break;
        case 0x1A: if (v.length === 1 && v0 < 2) { model.masterFxPage = v0; ev = 'fxPage'; } break;
        case 0x1B: case 0x1C:
          if (v.length === 1 && v0 < 2) { sendFxPages[a[2] - 0x1B] = v0; ev = 'fxPage'; } break;
        case 0x1E:
          if (v.length === 1 && v0 < 2) { model.masterFx = v0 === 0; model.masterFxConfirmed = true; ev = 'masterFx'; }
          break;
        case 0x21:
          if (model.recording !== (v0 === 1)) {
            model.recording = v0 === 1;
            if (model.recording) model.recordPending = false;
            ev = 'recording';
          }
          break;
        case 0x22:
          if (model.sampling && v0 === 0) {
            panelReadback.page = null; req(trackPageAddress());
            samplerTrim.reset(model.samplerKey);
            samplerTrim.refresh(model.samplerKey);
            samplerTone.reset(model.samplerKey);
            samplerTone.refresh(model.samplerKey);
          }
          model.sampling = v0 === 1; ev = 'sampling'; break;
        case 0x2E:
          if (v0 === 0x34 || v0 === 0x03) emit('fx-page-meter', { visible: v0 === 0x34 });
          if (v0 === 0x39 && model.synthPadHeld) synthPadNeedsRead = true;
          break;
        case 0x37:
          if (v.length === 1 && v0 < TRACKS.length) {
            for (let p = 0; p < 6; p++) invalidatePatternContent(v0, p);
            ev = 'patternDelete';
          }
          break;
      }
      if (a[2] === 0x2D) return;
    } else if (a[0] === 0x71 && v.length) {
      var scenes = P().song;
      if (a[1] === 0x10 && a[2] === 4 && v.length === 1 && v0 < 16) {
        if (panelReadback.scene !== v0) {
          if (model.playing && model.mode === 2 && panelReadback.scene != null) {
            var step = playbackStep(true), previous = scenes?.[panelReadback.scene];
            var elapsed = clock.sceneStart == null ? -1 : step - clock.sceneStart;
            var length = previous && sceneLength(previous);
            // In Song mode the launch is on a section boundary, even if the reply arrives later.
            clock.sceneStart = !model.sceneLoop && length && elapsed >= length ?
              clock.sceneStart + Math.floor(elapsed / length) * length : step >= 0 ? step : null;
          }
          ev = 'scene';
        }
        panelReadback.scene = v0;
        if (model.scene !== v0 || model.pendingScene === v0) {
          if (scenes) sceneBeforeAdd = v0 >= scenes.length ? scenes[model.scene] || sceneBeforeAdd : null;
          model.scene = v0;
          if (model.pendingScene === v0) model.pendingScene = null;
          var currentScene = scenes?.[v0];
          if (model.mode === 2 && currentScene) {
            model.tracks.forEach(function (track, i) {
              if (track.pattern !== currentScene.patterns[i]) req([0x30, 0x50 + i, 0x0F]);
              if (track.muted !== currentScene.muted[i]) req([0x30, 0x50 + i, 0x29]);
              if (isDrumKit(i)) for (var key = 0; key < DRUMKIT_NOTES.length; key++) {
                if (keyMute(i, key) !== !!(currentScene.drumKitMuteMasks?.[i] & (1 << key))) req([0x18, key * 16 + i, 5]);
              }
            });
            if (P().samplerMuteMask !== currentScene.samplerMuteMask) req([0x30, 0x40, 0x63]);
            if (currentScene.flags <= TRACKS.length && model.solo !== currentScene.flags - 1) req([0x30, 0x40, 0x68]);
          }
          ev = 'scene';
        }
      } else if (a[1] === 0x10 && a[2] === 5 && v0 < 16) {
        model.pendingScene = v0; ev = 'pendingScene';
      } else if (a[1] === 0x10 && a[2] === 6 && v0 <= 2) { model.songPlayMode = v0; ev = 'songPlayMode'; }
      else if (a[1] === 0x10 && a[2] === 7 && v0 <= 1) { model.songHold = v0 === 1; ev = 'songHold'; }
      else if (a[1] === 0x50 && a[2] === 0) { model.sceneLoop = v0 === 1; ev = 'sceneLoop'; }
      else if (scenes && a[1] === 0 && a[2] === 0 && v0 < 16 && v0 >= scenes.length && (scenes[model.scene] || sceneBeforeAdd)) {
        var source = scenes[model.scene] || sceneBeforeAdd;
        while (scenes.length <= v0) scenes.push(structuredClone(source));
        sceneBeforeAdd = null;
        ev = 'song';
      } else if (scenes?.[v0] && a[1] === 0x20 && a[2] === 0 && v.length === 1) {
        scenes.splice(v0, 1);
        ev = 'song';
      } else if (scenes?.[v0] && a[1] >= 0x10 && a[1] < 0x10 + TRACKS.length && v.length === 2) {
        var sceneTrack = a[1] - 0x10;
        if (a[2] === 1 && v1 < 6) { scenes[v0].patterns[sceneTrack] = v1; ev = 'song'; }
        else if (a[2] === 2 && v1 < 2) { scenes[v0].muted[sceneTrack] = !!v1; ev = 'song'; }
        else if (a[1] === 0x10 && a[2] === 3 && v1 <= TRACKS.length) { scenes[v0].flags = v1; ev = 'song'; }
        else if (a[2] === 9 && sceneTrack < SAMPLER_NOTES.length && v1 < 2) {
          var bit = 1 << sceneTrack;
          scenes[v0].samplerMuteMask = v1 ? scenes[v0].samplerMuteMask | bit : scenes[v0].samplerMuteMask & ~bit;
          ev = 'song';
        }
      } else if (scenes && scenes[v0] && a[1] === 0x10 && a[2] === 0 && v.length === 3 && v1 < 2) {
        scenes[v0].length = (v1 << 7) | v[2]; ev = 'song';
      }
    } else if (a[0] === 0x31 && a[1] >= 0x10 && a[1] < 0x1A && a[2] === 0x1F && v.length === 1) {
      model.tracks[a[1] - 0x10].cc[5] = v0; ev = 'cc';
    } else if (a[0] === 0x30 && a[1] === 0x4D && (a[2] & 15) < 7 && v.length === 1 && v0 >= 36 && v0 <= 96) {
      var scaleIndex = a[2] >> 4, pad = a[2] & 15;
      if (scalePads[scaleIndex][pad] !== v0 - 60) {
        scalePads[scaleIndex][pad] = v0 - 60;
        if (scaleIndex === model.scale) ev = 'scale';
      }
    }
    else if (a[0] === 0x30 && a[1] === 0x40) {
      if (a[2] === 0x63 && v.length === 1) {
        if (P().samplerMuteMask !== v0) { P().samplerMuteMask = v0; ev = 'samplerMute'; }
      } else if (a[2] === 0x76) { model.bpm = (v0 << 7) | v1; ev = 'bpm'; }
      else if (a[2] === 0x7A && v.length === 2) { model.launchQuantize = (v0 << 7) | v1; ev = 'launchQuantize'; }
      else if (a[2] === 0x7C) { model.swing = ((v0 << 7) | v1) - 128; ev = 'swing'; }
      else if (a[2] === 0x68) { panelReadback.solo = model.solo = v0 ? v0 - 1 : -1; ev = 'solo'; }
      else if (a[2] === 0x7E && v0 < 8) {
        panelReadback.scale = model.scale = v0;
        if (scalePads[v0].length < 7) requestScalePads(v0);
        ev = 'scale';
      }
      else if (a[2] === 0x7F) { panelReadback.key = model.key = clamp(v0 - 0x40, 0, 11); ev = 'key'; }
      else if (a[2] === 0x79 && v.length === 1 && v0 < 2) {
        var count = v0 ? 6 : 3;
        if (model.patternCount !== count) {
          model.patternCount = count; ev = 'patternCount';
          if (count === 3) model.tracks.forEach(function (track, t) {
            if (track.pattern >= 3) req([0x30, 0x50 + t, 0x0F]);
          });
        }
      }
    } else if (a[0] === 0x30 && (a[1] & 0xF0) === 0x50 && (a[1] & 15) < 11) {
      var t = a[1] & 15;
      if (a[2] === 0x0F && v.length === 1 && v0 < 6) {
        var currentTrack = model.tracks[t];
        unchanged = currentTrack.pattern === v0;
        if (panelReadback.track === t && panelReadback.patterns[t] !== v0) {
          panelReadback.page = null;
          req(trackPageAddress(t));
        }
        if (currentTrack.pattern !== v0 || currentTrack.pendingPattern === v0) currentTrack.pendingPattern = null;
        panelReadback.patterns[t] = currentTrack.pattern = v0;
        ev = 'pattern';
      }
      else if (a[2] === 0x29) {
        var muted = v0 > 0;
        unchanged = model.tracks[t].muted === muted;
        panelReadback.mutes[t] = model.tracks[t].muted = muted;
        ev = 'mute';
      }
      else if (a[2] === 0x0C && isNote(t)) { panelReadback.octaves[t] = model.tracks[t].octave = v0 - 0x40; ev = 'octave'; }
      else if (a[2] >= 0x16 && a[2] <= 0x20 && (a[2] - 0x16) % 2 === 0) {
        var n = (v0 << 7) | v1, pattern = (a[2] - 0x16) / 2;
        if (n >= 1 && n <= 128) {
          var previousLength = P().len[t][pattern];
          if (isDrum(t) && n > previousLength && !P().drumLoaded) invalidatePatternContent(t, pattern);
          if (!pending[model.project].has(t + ':' + pattern)) {
            projectStore.setPatternLength(P(), t, pattern, n, P().drumLoaded && knownLengths[model.project].has(t + ':' + pattern));
          }
          knownLengths[model.project].add(t + ':' + pattern);
          unchanged = P().len[t][pattern] === previousLength;
          if (panelReadback.track === t && panelReadback.patterns[t] === pattern && panelReadback.page * 16 >= n) {
            panelReadback.page = null; req(trackPageAddress(t));
          }
          ev = 'length';
        }
      }
    } else if (a[0] === 0 && a[1] === 0) {
      var setting = settingAt.get(a[2]);
      var spec = DEVICE_SETTINGS[setting];
      if (spec && v.length === 1 && v0 >= (spec.min ?? 0) && v0 <= spec.max) {
        var oldSetting = model.deviceSettings[setting];
        model.deviceSettings[setting] = v0; ev = 'deviceSettings';
        if (setting === 'soundDesignMode' && oldSetting != null && oldSetting !== v0) {
          model.tracks.forEach(function (tr, t) { tr.soundPage = null; req([1, 0x10 + t, 0x30]); });
        }
      }
      else if (midiOutputAddresses.has(a[2]) && v.length === 1) { model.midiOutputValues[a[2]] = v0; ev = 'midiOutput'; }
      else if (a[2] === 0) { model.masterVolume = v0; ev = 'masterVolume'; }
      else if (a[2] === 0x1F && v.length === 1 && v0 <= 5) { model.recordQuantize = v0; ev = 'recordQuantize'; }
      else if (a[2] === 0x25) { model.metronome = v0 === 1; ev = 'metronome'; }
    }
    else if (a[0] === 0x77 && a[1] === 0x01 && v.length === 2 && (a[2] === 0x20 || a[2] === 0x21)) {
      var drumProject = P();
      var hasDrumPattern = projectKnown && ST.hasPatternContent(v0, v1) && isDrum(v0) && v1 < 6;
      if (a[2] === 0x20) {
        drumClipboard = hasDrumPattern ? {
          project: model.project,
          steps: structuredClone(drumProject.drum[v0][v1]),
          details: structuredClone(drumProject.drumDetails[v0][v1]),
          length: drumProject.len[v0][v1]
        } : null;
      } else if (hasDrumPattern && drumClipboard?.project === model.project) {
        drumProject.drum[v0][v1] = structuredClone(drumClipboard.steps);
        drumProject.drumDetails[v0][v1] = structuredClone(drumClipboard.details);
        drumProject.len[v0][v1] = drumClipboard.length;
        ev = 'drum';
      } else if (projectKnown && v0 < TRACKS.length && v1 < 6) {
        invalidatePatternContent(v0, v1);
        ev = 'patternPaste';
      }
    } else if (a[0] === 0x77 && a[1] === 0 && a[2] === 0 && isDrum(v0) && v1 < 6 && v[2] === 1 && v[4] === 0 && v[5] === 0) {
      var cleared = drumLocks.find(function (lock) { return lock.code === v[3]; });
      if (cleared) { clearCachedLock(v0, v1, cleared.key); ev = cleared.key; }
    } else if (a[0] === 0x70) {
      var track = a[1] & 15, kind = a[1] & 0xF0;
      if (isDrum(track)) {
        var pattern = curPat(track), project = P();
        var key = track + ':' + pattern, draft = rangeDrafts[model.project].get(key);
        if (draft?.steps[v0]) {
          var sent = nativeSent.get(key);
          var echo = a[2] === 0 && sent?.has(v0) &&
            (kind === 0 && sent.get(v0) === v[2] || kind === 0x20 && sent.get(v0) === null);
          if (!echo) markRangeConflict(model.project, key, v0);
          return;
        }
        var cells = project.drum[track][pattern], details = project.drumDetails[track][pattern];
        if (kind === 0x00 && a[2] === 0 && v.length >= 3) {
          cacheDrumHit(cells, details, v0, v[2] || 100, true);
          ev = 'drum';
        } else if (kind === 0x00 && a[2] === 1 && v.length === 3) {
          var lock = drumLocks.find(function (entry) { return entry.code === v1; });
          if (lock) {
            var stepDetail = details[v0] || (details[v0] = {});
            stepDetail[lock.key] = v[2];
            ev = lock.key;
          }
        } else if (kind === 0x20 && a[2] === 0) {
          delete cells[v0];
          delete details[v0];
          ev = 'drum';
        } else if (kind === 0x20 && a[2] === 1 && v.length === 2 && PANEL_STEP_LOCKS[v1]) {
          ev = PANEL_STEP_LOCKS[v1];
          if (details[v0]) delete details[v0][ev];
        } else if (kind === 0x10 && a[2] === 1 && v0 in cells) {
          cells[v0] = v1;
          ev = 'drum';
        } else if (kind === 0x10 && v0 in cells) {
          var field = DRUM_FIELDS.find(function (field) { return field.code === a[2]; });
          if (field) {
            var detail = details[v0] || (details[v0] = {});
            detail[field.key] = v1 - field.bias;
            ev = field.key;
          }
        }
      }
      if (ev === 'drum') emit('rx', { kind: 'step', track: track, step: v0, on: kind === 0 });
    } else if (model.synthPadHeld && v.length === 8 && a[2] === 0 && (
        a[0] === 0x72 && a[1] === 0 && !model.recording || a[0] === 0x74 && a[1] === 0x70)) {
      // Held-pad messages can also describe the notes already present. Read the stored result after release.
      synthPadNeedsRead = true;
    } else if (a[2] === 0 && v.length === 8 && (
        a[0] === 0x22 && (a[1] & 15) === 0 || a[0] === 0x27 && (a[1] & 0xF0) === 0x70 ||
        a[0] === 0x72 && a[1] === 0 && model.recording)) {
      var noteTrack = a[0] === 0x22 ? a[1] >> 4 : a[0] === 0x27 ? a[1] & 15 : model.selectedTrack;
      var tick = (v0 << 7) | v1, step = Math.round(tick / 120);
      var note = { step: step, note: v[3], vel: v[4], gate: (v[5] << 14) | (v[6] << 7) | v[7], tickOffset: tick - step * 120 };
      var activePattern = curPat(noteTrack), patterns = P().notes[noteTrack];
      var noteKey = noteTrack + ':' + activePattern;
      if (rangeDrafts[model.project].get(noteKey)?.steps[step]) {
        markRangeConflict(model.project, noteKey, step);
        return;
      }
      if (pending[model.project].has(noteKey)) return;
      if (isDrumKit(noteTrack) && a[0] !== 0x72 && DRUMKIT_NOTES.includes(note.note)) {
        patterns[activePattern] = applyDrumKitStep(patterns[activePattern] || [], note, a[0] === 0x22);
        ev = 'drumkit';
      } else if (isNote(noteTrack) && a[0] !== 0x27) {
        var notes = (patterns[activePattern] || []).filter(function (item) {
          return item.note !== note.note || item.step !== step || (item.tickOffset || 0) !== note.tickOffset;
        });
        patterns[activePattern] = notes.concat(note);
        ev = 'synth';
      }
    }
    emit('rx', { kind: 'param', addr: a, data: v, what: ev });
    if (ev) {
      var change = { src: 'machine' };
      if (ev === 'project') change.reconnected = sameSlot;
      if (ev === 'trackType') change.track = drumTrack;
      if (unchanged) change.unchanged = true;
      if (a[0] === 0x70) { change.track = track; change.step = v0; }
      else if (ev === 'pattern') { change.track = t; change.pattern = v0; }
      else if (ev === 'synth') change.track = noteTrack;
      changed(ev, change);
    }
    if (ev === 'project' || ev === 'trackType') scheduleFlush();
  }

  var inlineProjectProgress;
  function progress(label, frac, text) {
    model.busy = frac >= 1 ? null : label;
    if (!model.busy && refreshAfterTransfer) {
      refreshAfterTransfer = false;
      requestAll();
    }
    emit('progress', { label: label, frac: frac, text: text || '', inline: inlineProjectProgress });
    if (!model.busy) scheduleNativeDrums();
  }
  var transfer = window.createSeqtrakProjectTransfer(tx, needDuplex, progress);

  async function startWifiClient() {
    param([0, 0, 0x16], [1], true);
    await sleep(900);
    param([0, 0x60, 1], [1], true);
    await sleep(900);
    param([0, 0x61, 2], [1], true);
    await sleep(3400);
  }

  async function readWifiAddress(mode) {
    if (mode === undefined) mode = (await readParam([0, 0x60, 0]))[0];
    var address = await readParam([0, mode === 1 ? 0x62 : 0x61, 0x70]);
    return String.fromCharCode.apply(null, address).split('\0', 1)[0];
  }

  async function withWifiContent(operation, retryMissingAddress = true) {
    var radioOn = (await readParam([0, 0, 0x16]))[0] !== 0;
    var usb = ST.hasUsbMidi();
    var discover = retryMissingAddress && !usb && window.SeqtrakWifi?.discover;
    var mode = discover || (!radioOn && !usb) ? (await readParam([0, 0x60, 0]))[0] : null;
    var address = radioOn && discover ? await readWifiAddress(mode) : null;
    var readContentFlags = async function () {
      var dataTransfer = await readParam([1, 0x10, 0x2F]);
      var contentMode = await readParam([1, 0x10, 0x01]);
      return [dataTransfer[0], contentMode[0]];
    };
    if (!radioOn || address === '' || address === '0.0.0.0') {
      if (usb) throw new Error('Wi-Fi 尚未开启。请选择 SEQTRAK 的蓝牙 MIDI 端口以恢复已保存的连接');
      if (mode !== 0) throw new Error('请先连接 SEQTRAK 的 Wi-Fi 热点');
      if ((await readContentFlags()).includes(1)) throw new Error('真机正在传输，请在传输结束后重试');
      if (radioOn) {
        // The radio may stay on without a lease. Re-arm association without rewriting credentials.
        param([0, 0x61, 2], [0], true);
        await sleep(240);
      }
      await startWifiClient();
    }
    return transfer.withContent(operation, async function () {
      try {
        return (await readContentFlags()).every(function (flag) { return flag === 1; });
      } catch (error) {
        // A missing mode reply can occur just after the preceding Wi-Fi transfer.
        if (error.code === 'MIDI_STATE_TIMEOUT') return false;
        throw error;
      }
    });
  }

  async function withWifiProjectRead(operation) {
    try {
      return await withWifiContent(operation);
    } catch (error) {
      if (error.code !== 'SEQTRAK_PROJECT_STREAM_INTERRUPTED') throw error;
    }
    // Reopen only the read after the device leaves content mode.
    await sleep(2200);
    return withWifiContent(operation);
  }

  var projectSync = { sequence: [], arrangement: [] };
  function projectIO(project, label, section, quiet = false) {
    var panel = panelReadback, route = connection.files('auto', true), wifi = route.wifi;
    var prepared, original, phase = '';
    function report(text, detail, failed, active = false) {
      if (!section) return;
      projectSync[section][project] = { text: text, detail: detail || text, failed: !!failed, active: active };
      emit('projectSync', { project: project, section: section, quiet: quiet });
    }
    function stage(text, fraction) {
      phase = text;
      report(text, label + ' · 工程 ' + (project + 1) + (wifi ? ' · Wi-Fi' : route.kind === 'usb' ? ' · USB' : ' · MIDI'), false, true);
      if (!quiet) progress(label, fraction, text);
    }
    function assertTarget() {
      needDuplex();
      if (panel !== panelReadback || !projectKnown || project !== model.project) throw new Error('工程或连接已切换');
      if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样');
    }
    async function read(from, to, purpose = '正在读取工程') {
      stage(purpose, from);
      if (route.problem) throw new Error(route.problem);
      if (wifi) {
        if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样后读取工程');
      }
      if (purpose === '读回核对') {
        assertTarget();
        var verified = wifi ? await withWifiProjectRead(prepared ? prepared.read : function () { return wifi.readProject(project + 1); }) :
          await transfer.backup(project, quiet ? '' : label, from, to);
        assertTarget();
        return verified;
      }
      if (purpose === '写入前读取' && wifi) {
        prepared = await withWifiProjectRead(function () { return wifi.prepareProject(project + 1); });
        original = prepared.image;
      } else {
        original = wifi ? await withWifiProjectRead(function () { return wifi.readProject(project + 1); }) :
          await transfer.backup(project, quiet ? '' : label, from, to);
      }
      if (panel !== panelReadback) throw new Error('连接已切换，请重新读取');
      return original;
    }
    async function write(image, from, verifyAt, beforeWrite, readBack) {
      stage('正在写入机器', from);
      var submitted = false, warning;
      var start = function () {
        assertTarget();
        beforeWrite?.();
        submitted = true;
      };
      try {
        if (wifi) await withWifiContent(function () { return prepared.write(image, start); });
        else await transfer.restore(image, label, from, verifyAt, project, start, { reuseAssetsFrom: original });
      } catch (error) {
        if (!submitted) throw error;
        warning = error.message;
      }
      try {
        if (prepared) await sleep(2200);
        assertTarget();
        const readProject = () => read(verifyAt, 0.99, '读回核对');
        if (readBack) stage('读回核对', verifyAt);
        const result = readBack ? await readBack(readProject) : await readProject();
        assertTarget();
        return { image: result, warning };
      }
      catch (error) { return { image: null, warning: [warning, error.message].filter(Boolean).join(' · ') }; }
    }
    return { read: read, write: write, report: report, stage: stage, assertTarget: assertTarget, run: async function (operation) {
      inlineProjectProgress = section;
      try { return await operation(); }
      catch (error) {
        var failed = { '正在读取工程': '读取失败', '写入前读取': '写入前读取失败', '正在合并草稿': '草稿未写入',
          '正在发送鼓格': '鼓格发送未完成', '正在写入机器': '写入未完成', '读回核对': quiet ? '鼓格待核对' : '写入待确认' }[phase];
        report(failed || '同步失败', error.message, true);
        throw error;
      } finally {
        if (!quiet) progress(label, 1, '');
        inlineProjectProgress = null;
      }
    } };
  }

  /* serialize heavy jobs */
  var Q = Promise.resolve();
  function queue(fn) { var r = Q.then(function () { return fn(); }); Q = r.catch(function () {}); return r; }
  async function writeSamplerPlaybackMode(key, value) {
    var address = [0x41, (key << 4) | 0x0A, 8];
    param(address, [value]);
    await sleep(160);
    if ((await readParam(address))[0] !== value) throw new Error('真机未更改采样播放方式');
    var sound = model.samplerSounds[key];
    if (sound) sound.playbackMode = value;
    changed('sound', { src: 'machine', track: 10 });
    return value;
  }
  function editSamplerKey(args, editor) {
    var project = model.project, key = args.key ?? model.samplerKey;
    return queue(async function () {
      needDuplex();
      if (!Number.isInteger(key) || !SAMPLER_NOTES[key]) throw new Error('请选择 SAMPLER 琴键 1–7');
      if (!projectKnown || model.project !== project || model.busy || model.sampling) throw new Error('请先同步当前工程并结束采样');
      var current = samplerTrim.get(key) || await samplerTrim.read(key);
      if (model.project !== project || model.sampling) throw new Error('工程或采样状态已变化');
      if (current.endFrame === 0) throw new Error('这个琴键没有采样');
      return { key: key, ...await editor.write(key, args.field, args.value) };
    });
  }
  function readLibrary(label, operation) {
    return queue(async function () {
      need();
      if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('停播后可读取素材');
      progress(label, 0.01, '读取真机…');
      try {
        return await operation(label);
      } finally { progress(label, 1, ''); }
    });
  }

  function cacheImage(proj, img, skip) {
    deviceImages[proj] = img;
    var pr = model.projects[proj] || (model.projects[proj] = projectStore.emptyProject());
    var segments = [], drumLoaded = true, noteLoaded = true;
    var liveContents = projectKnown && proj === model.project ? panelReadback.contents : null;
    for (var t = 0; t < TRACKS.length; t++) {
      var type = img.patternType(t, 0);
      if (type && t < 7) updateTrackType(proj, t, type);
      for (var p = 0; p < 6; p++) {
        var patternKey = t + ':' + p, storedLength = img.patternLength(t, p);
        var rangeDraft = rangeDrafts[proj].get(patternKey);
        var keepLocal = pending[proj].has(patternKey) || skip?.has(patternKey);
        if (storedLength >= 1 && storedLength <= 128 && !keepLocal) {
          pr.len[t][p] = storedLength;
          knownLengths[proj].add(patternKey);
        }
        if (type === 'drum') {
          var drum = img.readDrumPattern(t, p);
          if (drum) liveContents?.add(patternKey);
          else liveContents?.delete(patternKey);
          drumLoaded = drumLoaded && !!drum;
          if (drum && !keepLocal) {
            if (rangeDraft?.type === type) for (var [step, edit] of Object.entries(rangeDraft.steps)) {
              delete drum.steps[step]; delete drum.details[step];
              Object.assign(drum.steps, edit.after.steps);
              Object.assign(drum.details, edit.after.details);
            }
            pr.drum[t][p] = drum.steps; pr.drumDetails[t][p] = drum.details;
          }
          continue;
        }
        var r = img.readNotePattern(t, p);
        if (r && !keepLocal) liveContents?.add(patternKey);
        else liveContents?.delete(patternKey);
        if (!r) { noteLoaded = false; continue; }
        var length = storedLength >= 1 && storedLength <= 128 ? storedLength : r.length;
        segments.push({ track: t, type: type, pattern: p, length: length || undefined, notes: r.notes });
        if (keepLocal) continue;
        var notes = r.notes;
        if (rangeDraft?.type === type) for (var [step, edit] of Object.entries(rangeDraft.steps)) {
          notes = window.SeqtrakPatternSteps.replaceNotes(notes, +step, +step + 1, edit.after.notes);
        }
        pr.notes[t][p] = notes;
        if (length) pr.len[t][p] = length;
      }
    }
    pr.drumLoaded = drumLoaded;
    pr.synthLoaded = noteLoaded;
    pr.song = img.readSong();
    model.lastSync = Date.now();
    return segments;
  }

  function applyDrumKitStep(notes, edit, on) {
    var matches = function (note) { return note.step === edit.step && note.note === edit.note; };
    var remaining = notes.filter(function (note) { return !matches(note); });
    if (!on) return remaining;
    if (edit.vel == null && remaining.length !== notes.length) return notes;
    var note = { step: edit.step, note: edit.note, vel: edit.vel == null ? 100 : edit.vel, gate: edit.gate == null ? 120 : edit.gate };
    if (edit.tickOffset) note.tickOffset = edit.tickOffset;
    return remaining.concat(note);
  }

  /* Backup → edit selected NTrk or DTrk → restore. */
  function manualRanges(project = model.project) {
    return new Map([...rangeDrafts[project]].filter(function ([, draft]) { return !draft.native; }));
  }
  function pendingCount() { return pending[model.project].size + manualRanges().size; }
  function nativeCount() {
    return [...rangeDrafts[model.project].values()].reduce(function (count, draft) {
      return count + (draft.native ? Object.keys(draft.steps).length : 0);
    }, 0);
  }
  function readRangePattern(image, track, pattern, type) {
    return type === 'drum' ? image.readDrumPattern(track, pattern) : image.readNotePattern(track, pattern);
  }
  function markRangeConflict(project, key, step) {
    var drafts = rangeDrafts[project], draft = drafts.get(key);
    if (!draft?.steps[step] || draft.steps[step].conflict) return;
    drafts.set(key, { ...draft, native: false, steps: { ...draft.steps, [step]: { ...draft.steps[step], conflict: true } } });
    projectStore.save(model);
    emit('dirty', { count: pendingCount() });
  }
  function settleRangeDraft(project, key, submitted) {
    var drafts = rangeDrafts[project], latest = drafts.get(key);
    if (!latest) return;
    var steps = { ...latest.steps };
    for (var [step, edit] of Object.entries(submitted.steps)) {
      if (!steps[step]) continue;
      if (steps[step] === edit || JSON.stringify(steps[step].after) === JSON.stringify(edit.after)) delete steps[step];
      else steps[step] = { ...steps[step], before: edit.after };
    }
    if (Object.keys(steps).length) drafts.set(key, { ...latest, steps });
    else drafts.delete(key);
  }
  function scheduleNativeDrums() {
    clearTimeout(nativeTimer);
    if (nativeRunning || !nativeCount() || model.busy || !projectKnown || !midi.isDuplex() ||
        model.playing || model.recording || model.recordPending || model.sampling) return;
    var project = model.project;
    nativeTimer = setTimeout(function () {
      queue(async function () {
        if (project !== model.project || !projectKnown || !midi.isDuplex() || model.busy ||
            model.playing || model.recording || model.recordPending || model.sampling) return;
        var drafts = rangeDrafts[project];
        var batch = [...drafts].filter(function ([, draft]) { return draft.native; });
        if (!batch.length) return;
        var panel = panelReadback, label = '核对鼓格', ranges = window.SeqtrakPatternSteps;
        nativeRunning = true;
        model.busy = label;
        emit('dirty', { count: pendingCount() });
        var io = projectIO(project, label, 'sequence', true);
        await io.run(async function () {
          var submitted = [];
          io.stage('正在发送鼓格', 0);
          if ((await readParam([1, 0x10, 0x15]))[0] !== project || panel !== panelReadback) throw new Error('工程已切换');
          for (var [key, draft] of batch) {
            var [track, pattern] = key.split(':').map(Number);
            var actual = (await readParam([0x30, 0x50 + track, 0x0F]))[0];
            if (panel !== panelReadback || project !== model.project ||
                model.playing || model.recording || model.sampling) throw new Error('真机位置已改变');
            if (!drafts.get(key)?.native) continue;
            if (actual !== pattern || !isDrum(track)) {
              drafts.set(key, { ...drafts.get(key), native: false });
              continue;
            }
            var ops = [];
            var sent = new Map();
            nativeSent.set(key, sent);
            for (var [step, edit] of Object.entries(draft.steps)) {
              if (JSON.stringify(edit.before) === JSON.stringify(edit.after)) continue;
              var velocity = edit.after.steps[step];
              sent.set(+step, velocity ?? null);
              ops.push(velocity == null ? drumDel.bind(null, track, +step) : drumAdd.bind(null, track, +step, velocity));
            }
            await paced(ops);
            submitted.push([key, draft]);
          }
          if (!submitted.length) {
            io.report('鼓格待写入', '真机上的 Pattern 已切换，改动仍在草稿中', true);
            return;
          }
          var checked = await io.read(0, 1, '读回核对'), mismatch = false;
          for (var [key, draft] of submitted) {
            var [track, pattern] = key.split(':').map(Number), actual = checked.readDrumPattern(track, pattern);
            var verified = {};
            for (var [step, edit] of Object.entries(draft.steps)) {
              if (actual && JSON.stringify(ranges.snapshot('drum', actual, +step, +step + 1)) === JSON.stringify(edit.after)) {
                verified[step] = edit;
              } else { markRangeConflict(project, key, step); mismatch = true; }
            }
            settleRangeDraft(project, key, { steps: verified });
          }
          if (!drafts.size && !pending[project].size) heldSlots.delete(project);
          cacheImage(project, checked);
          changed('patternEdit', { src: 'machine' });
          io.report(mismatch ? '真机鼓格与草稿不同' : '鼓格已核对', undefined, mismatch);
        }).catch(function () {
          for (var [key] of batch) if (drafts.has(key)) drafts.set(key, { ...drafts.get(key), native: false });
        }).finally(function () {
          nativeSent.clear();
          model.busy = null;
          nativeRunning = false;
          projectStore.save(model);
          emit('dirty', { count: pendingCount() });
          scheduleNativeDrums();
        });
      });
    }, 650);
  }
  function stageNotes(track, pattern, notes, draft) {
    var key = track + ':' + pattern;
    P().notes[track][pattern] = notes;
    pending[model.project].set(key, notes);
    if (draft) pianoDrafts[model.project].add(key);
    if (!midi.isDuplex() || !projectKnown) heldSlots.add(model.project);
  }
  function projectWrite(edits, label, confirmed, confirmedRanges, overwriteRangeConflicts) {
    var proj = model.project, targetPanel = panelReadback;
    return queue(async function () {
      needDuplex();
      if (!projectKnown || proj !== model.project || targetPanel !== panelReadback) throw new Error('工程或连接已切换，请重新确认写入');
      if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样后写入');
      var dirty = pending[proj], manual = pianoDrafts[proj], pr = model.projects[proj], held = heldSlots.has(proj);
      var all = edits.slice(), keys = new Set(edits.map(e => e.track + ':' + e.pattern));
      if (edits.some(e => manual.has(e.track + ':' + e.pattern) || held && dirty.has(e.track + ':' + e.pattern))) {
        throw new Error('请先处理这套 Pattern 的未写草稿');
      }
      var versions = new Map();
      for (var [key, notes] of dirty) {
        if ((overwriteRangeConflicts || held || manual.has(key)) && confirmed?.get(key) !== notes) continue;
        versions.set(key, notes);
        if (keys.has(key)) continue;
        var [track, pattern] = key.split(':').map(Number);
        all.push({ track, pattern, notes, replace: true, keepTail: true, length: pr.len[track][pattern] });
        keys.add(key);
      }
      var ranges = window.SeqtrakPatternSteps;
      var rangeEdits = [...(confirmedRanges || [])].filter(function ([key, draft]) { return rangeDrafts[proj].get(key) === draft; });
      if (confirmedRanges?.size && rangeEdits.length !== confirmedRanges.size) throw new Error('等待写入时草稿已改变，请重新确认');
      if (!all.length && !rangeEdits.length) {
        if (confirmed?.size && dirty.size) throw new Error('等待写入时草稿已改变，请重新确认');
        return { written: 0 };
      }
      clearTimeout(flushTimer);
      var io = projectIO(proj, label, 'sequence');
      return io.run(async function () {
        var img = await io.read(0.01, 0.5, '写入前读取');
        io.stage('正在合并草稿', 0.5);
        cacheImage(proj, img, keys);
        var applied = all.map(function (e) {
          var key = e.track + ':' + e.pattern;
          var before = img.capturePattern(e.track, e.pattern);
          var a = img.seg(e.track, e.pattern, e.kitStep ? 'DTrk' : 'NTrk'), cur = img.readSeg(a);
          var len = e.length || (knownLengths[proj].has(key) ? pr.len[e.track][e.pattern] : cur.length) || 16;
          var notes;
          if (e.kitStep) notes = applyDrumKitStep(cur.notes, e.kitStep, e.kitStep.on);
          else {
            var updates = e.keepTail ? e.notes : e.notes.filter(n => n.step * 120 + (n.tickOffset || 0) < len * 120);
            if (e.replace) notes = updates.slice();
            else notes = window.SeqtrakPatternSteps.mergeNotes(versions.get(key) || cur.notes, updates);
          }
          var noteEnd = notes.reduce((end, n) => Math.max(end, 1 + Math.floor((n.step * 120 + (n.tickOffset || 0)) / 120)), 0);
          var encodedLength = noteEnd > len ? Math.max(noteEnd, cur.length || 0) : len;
          img.writeSeg(a, notes, encodedLength);
          if (e.length || encodedLength !== len) img.writePatternLength(e.track, e.pattern, len);
          var after = img.capturePattern(e.track, e.pattern);
          return { key, edit: e, after, changed: !img.matchesPattern(e.track, e.pattern, before) };
        });
        var rangeChanged = false;
        for (var [key, draft] of rangeEdits) {
          var [track, pattern] = key.split(':').map(Number);
          var current = readRangePattern(img, track, pattern, draft.type);
          var length = img.patternLength(track, pattern);
          if (img.patternType(track, pattern) !== draft.type || !current || Object.keys(draft.steps).some(step => +step >= length)) {
            throw new Error(TRACKS[track].name + ' 的轨道类型或 Pattern 长度已改动，草稿已保留');
          }
          var notes = current.notes;
          for (var [step, edit] of Object.entries(draft.steps)) {
            var index = +step, actual = JSON.stringify(ranges.snapshot(draft.type, current, index, index + 1));
            if (actual === JSON.stringify(edit.after)) continue;
            if (actual !== JSON.stringify(edit.before) && !(overwriteRangeConflicts && edit.conflict)) {
              markRangeConflict(proj, key, step);
              throw new Error(TRACKS[track].name + ' 第 ' + (index + 1) + ' 格已在真机改动，草稿已保留');
            }
            rangeChanged = true;
            if (draft.type === 'drum') img.writeDrumRange(track, pattern, index, index + 1, edit.after);
            else notes = ranges.replaceNotes(notes, index, index + 1, edit.after.notes);
          }
          if (notes && notes !== current.notes) {
            img.writeSeg(img.seg(track, pattern, draft.type === 'drumkit' ? 'DTrk' : 'NTrk'), notes, Math.max(length, current.length ?? 0));
          }
        }
        io.assertTarget();
        var wroteProject = applied.some(function (result) { return result.changed; }) || rangeChanged;
        var checked = img, warning;
        if (wroteProject) ({ image: checked, warning } = await io.write(img, 0.5, 0.77));
        if (!checked) throw new Error(warning);
        for (var result of applied) {
          var e = result.edit;
          if (!checked.matchesPattern(e.track, e.pattern, result.after)) {
            throw new Error(warning || TRACKS[e.track].name + ' 的 Pattern 读回与草稿不一致，草稿已保留');
          }
        }
        for (var [key, draft] of rangeEdits) {
          var [track, pattern] = key.split(':').map(Number);
          var actual = readRangePattern(checked, track, pattern, draft.type);
          if (!actual || !Object.entries(draft.steps).every(function ([step, edit]) {
            return JSON.stringify(ranges.snapshot(draft.type, actual, +step, +step + 1)) === JSON.stringify(edit.after);
          })) throw new Error(warning || '真机读回与草稿不一致，草稿已保留');
        }
        for (var [key, draft] of rangeEdits) settleRangeDraft(proj, key, draft);
        for (var result of applied) {
          var e = result.edit;
          if (dirty.get(result.key) !== versions.get(result.key)) continue; // A newer local edit owns this Pattern.
          dirty.delete(result.key);
          manual.delete(result.key);
          if (e.kitStep) ST.selectDrumKitKey({ track: e.track, key: DRUMKIT_NOTES.indexOf(e.kitStep.note) });
        }
        cacheImage(proj, checked);
        if (!dirty.size && !rangeDrafts[proj].size) heldSlots.delete(proj);
        io.report(wroteProject ? '已写入并核对' : '真机内容已一致');
        changed('synth', { src: 'write' });
        emit('synced', { ok: true, project: proj });
        scheduleFlush();
        return { written: all.length + rangeEdits.length };
      }).catch(function (err) {
        if (dirty.size) heldSlots.add(proj);
        throw err;
      });
    }).catch(function (error) {
      emit('synced', { ok: false, project: proj, error: error.message });
      throw error;
    });
  }
  function scheduleFlush() {
    clearTimeout(flushTimer);
    var proj = model.project;
    var autoCount = () => pending[proj].size - pianoDrafts[proj].size;
    emit('dirty', { count: pendingCount() });
    if (!midi.isDuplex() || !projectKnown || !autoCount() || heldSlots.has(proj)) return;
    flushTimer = setTimeout(function () {
      if (proj !== model.project || !autoCount() || heldSlots.has(proj)) return;
      if (model.busy || model.playing || model.recording || model.recordPending || model.sampling) { scheduleFlush(); return; }
      projectWrite([], '写入 Synth 轨').catch(function () { /* The synced event reports the error. */ });
    }, 1500);
  }
  function editPatternImage(project, label, edit, verify, writeSteps) {
    return queue(async function () {
      need();
      if (!projectKnown || project !== model.project) throw new Error('工程已切换，请重新选择 Pattern');
      if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('停播后再编辑 Pattern');
      if (pendingCount()) throw new Error('请先写入音序修改');
      var io = projectIO(project, label, 'sequence');
      return io.run(async function () {
        var img = await io.read(0.01, 0.5, '写入前读取');
        io.stage('正在合并草稿', 0.5);
        var result = await edit(img);
        io.assertTarget();
        if (!result.unchanged) {
          var track = result.destinationTrack ?? result.track, pattern = result.destination ?? result.pattern;
          var expected = verify ? null : img.capturePattern(track, pattern);
          var written = writeSteps && await writeSteps();
          var warning;
          if (written) img = await io.read(0.58, 0.99, '读回核对');
          else ({ image: img, warning } = await io.write(img, 0.5, 0.84));
          if (!img || !(verify ? verify(img) : img.matchesPattern(track, pattern, expected))) {
            throw new Error(warning || '机器读回的 Pattern 与修改不一致');
          }
        }
        cacheImage(project, img);
        changed('patternEdit', { src: 'write', track: result.track });
        io.report(result.unchanged ? '真机内容已一致' : '已写入并核对');
        return result;
      });
    });
  }
  function invalidatePatternContent(track, pattern) {
    panelReadback.contents.delete(track + ':' + pattern);
    if (isDrum(track)) P().drumLoaded = false;
    else P().synthLoaded = false;
  }
  // The three drum tables return hit, parameter locks and trigger probability.
  async function readDrumCell(track, step) {
    const [hit, locks, probability] = await Promise.all([0x40, 0x50, 0x60].map(group =>
      readParam([0x70, group + track, step])));
    if (hit.length && hit.length !== 6 || locks.length % 3 || probability.length !== Number(!!hit.length)) {
      throw new Error('未识别真机鼓格格式');
    }
    const detail = hit.length ? { microTiming: hit[3] - 64, substep: hit[2], probability: probability[0] } : {};
    for (let i = 0; i < locks.length; i += 3) {
      const lock = drumLocks.find(item => item.index === locks[i]);
      if (lock) detail[lock.key] = lock.code === 74
        ? window.SeqtrakProjectImage.cutoffValue(locks[i + 1] * 256 + locks[i + 2]) : locks[i + 2];
    }
    return { hit, detail, locks };
  }
  function canReadPatternDirectly(track, pattern) {
    return curPat(track) === pattern && (isDrum(track) || track >= 7 && isNote(track));
  }
  async function ensurePatternContent(track, pattern, refresh = false, signal) {
    needDuplex();
    const context = panelReadback, key = track + ':' + pattern;
    if (!projectKnown) throw new Error('正在读取机器上的工程编号');
    if (!refresh && ST.hasPatternContent(track, pattern)) return;
    if (ST.hasPendingPatternEdits(track, pattern)) throw new Error('请先处理这套 Pattern 尚未写入的修改');
    if (!canReadPatternDirectly(track, pattern)) {
      await ST.readProjectSynth({});
      if (context !== panelReadback || !ST.hasPatternContent(track, pattern)) throw new Error('未读到这套 Pattern');
      return;
    }
    await queue(async function () {
      if (signal?.aborted) return;
      if (context !== panelReadback || curPat(track) !== pattern) throw new Error('工程或 Pattern 已切换');
      if (!refresh && ST.hasPatternContent(track, pattern)) return;
      if (refresh) invalidatePatternContent(track, pattern);
      const activeAddress = [0x30, 0x50 + track, 0x0f];
      const active = await readParam(activeAddress);
      if (signal?.aborted) return;
      if (active.length !== 1 || active[0] !== pattern) throw new Error('真机已切换 Pattern');
      if (!knownLengths[model.project].has(key)) {
        await readParam([0x30, 0x50 + track, 0x16 + pattern * 2]);
        if (signal?.aborted) return;
        if (!knownLengths[model.project].has(key)) throw new Error('未读到 Pattern 长度');
      }
      if (isDrum(track)) {
        const steps = {}, details = {}, length = P().len[track][pattern];
        let modified = false;
        const stop = ST.on(e => {
          if (e.type === 'change' && e.track === track && (e.what === 'drum' || e.what === 'length' ||
              e.what === 'trackType' || DRUM_FIELDS.some(f => f.key === e.what) || drumLocks.some(f => f.key === e.what))) modified = true;
        });
        try {
          for (let step = 0; step < length; step++) {
            const { hit, detail } = await readDrumCell(track, step);
            if (signal?.aborted) return;
            if (modified || context !== panelReadback || curPat(track) !== pattern) throw new Error('读取期间 Pattern 已切换');
            if (hit.length) steps[step] = hit[1];
            if (Object.keys(detail).length) details[step] = detail;
          }
        } finally { stop(); }
        P().drum[track][pattern] = steps;
        P().drumDetails[track][pattern] = details;
        context.contents.add(key);
        changed('drum', { src: 'machine', track, pattern });
        return;
      }
      const notes = [], part = track - 7;
      let changedDuringRead = false;
      const off = ST.on(event => {
        if (event.type === 'change' && (context !== panelReadback || curPat(track) !== pattern ||
            event.track === track && ['trackType', 'synth', 'patternEdit'].includes(event.what))) changedDuringRead = true;
      });
      try {
        for (let index = 0; index < 2048; index++) {
          const data = await readParam([0x75, part * 16 + (index >> 7), index & 127]);
          if (signal?.aborted) return;
          if (changedDuringRead || context !== panelReadback || curPat(track) !== pattern) throw new Error('读取期间 Pattern 已变化，请重试');
          if (!data.length) break;
          if (data.length !== 8 || data[2] !== 0) throw new Error('未识别真机音符格式');
          const tick = data[0] * 128 + data[1], step = Math.round(tick / 120);
          const note = { step, note: data[3], vel: data[4], gate: data[5] * 16384 + data[6] * 128 + data[7] };
          if (tick !== step * 120) note.tickOffset = tick - step * 120;
          notes.push(note);
        }
        P().notes[track][pattern] = notes;
        context.contents.add(key);
      } finally { off(); }
      changed('synth', { src: 'machine', track, pattern });
    });
  }
  async function editLivePattern(args, project, type, before, after) {
    var { track, pattern, start, length } = args, end = start + length;
    var pr = model.projects[project], key = track + ':' + pattern;
    var panel = panelReadback, ranges = window.SeqtrakPatternSteps, image = deviceImages[project];
    if (!after) return null;
    const drumSteps = [], noteChanges = [];
    const tick = note => note.step * 120 + (note.tickOffset || 0);
    const samePosition = (a, b) => ranges.noteKey(a) === ranges.noteKey(b);
    if (type === 'drum') {
      for (let step = start; step < end; step++) {
        if (before.steps[step] !== after.steps[step] || JSON.stringify(before.details[step]) !== JSON.stringify(after.details[step])) drumSteps.push(step);
      }
    } else if (track >= 7) {
      const byPosition = list => new Map(list.map(note => [ranges.noteKey(note), note]));
      const oldNotes = byPosition(before.notes), newNotes = byPosition(after.notes);
      if (oldNotes.size !== before.notes.length || newNotes.size !== after.notes.length) return null;
      for (const id of new Set([...oldNotes.keys(), ...newNotes.keys()])) {
        const oldNote = oldNotes.get(id), newNote = newNotes.get(id);
        if (oldNote?.vel === newNote?.vel && oldNote?.gate === newNote?.gate) continue;
        if ([oldNote, newNote].some(n => n && (n.gate > 0x3fff || n.vel <= 0 || tick(n) < 0 || tick(n) > 0x3fff))) return null;
        noteChanges.push({ oldNote, newNote });
      }
      if (noteChanges.length === 2) {
        const removal = noteChanges.find(change => !change.newNote), addition = noteChanges.find(change => !change.oldNote);
        if (removal && addition) noteChanges.splice(0, 2, { oldNote: removal.oldNote, newNote: addition.newNote });
      }
      if (!noteChanges.length && args.verifyNote) noteChanges.push({ oldNote: args.verifyNote, verify: true });
    }
    const count = drumSteps.length + noteChanges.length;
    if (!panel.contents.has(key)) throw new Error('请停播并先从机器读取这套 Pattern');
    if (ST.hasPendingPatternEdits(track, pattern, project)) throw new Error('请先处理这套 Pattern 尚未写入的旧修改');
    if (curPat(track) !== pattern || model.tracks[track].pendingPattern != null || model.pendingScene != null ||
        model.playing && (model.mode !== 0 || count !== 1)) return null;
    if (!count) return null;

    return queue(async function () {
      function assertTarget() {
        needDuplex();
        if (panel !== panelReadback || !projectKnown || project !== model.project || curPat(track) !== pattern ||
            model.tracks[track].pendingPattern != null || model.pendingScene != null || trackType(track) !== type ||
            model.playing && (model.mode !== 0 || count !== 1) ||
            model.recording || model.recordPending || model.sampling || model.busy || model.synthPadHeld) {
          throw new Error('真机上的工程、Pattern 或演奏状态已变化，请重新编辑');
        }
      }
      assertTarget();
      if ((await readParam([1, 0x10, 0x15]))[0] !== project ||
          (await readParam([0x30, 0x50 + track, 0x0F]))[0] !== pattern) {
        throw new Error('真机已经切换工程或 Pattern，请重新编辑');
      }
      assertTarget();
      var content = type === 'drum' ? { steps: pr.drum[track][pattern], details: pr.drumDetails[track][pattern] }
        : { notes: pr.notes[track][pattern] };
      if (JSON.stringify(ranges.snapshot(type, content, start, end)) !== JSON.stringify(before)) {
        throw new Error('真机上的音序已变化，请按当前内容重新编辑');
      }

      var sent = false;
      try {
        if (drumSteps.length) {
          const fields = [...DRUM_FIELDS, ...drumLocks];
          // Reject every known conflict or unsupported deletion before the first write.
          for (const step of drumSteps) {
            const current = await readDrumCell(track, step);
            assertTarget();
            const oldVel = before.steps[step], newVel = after.steps[step];
            const oldDetail = before.details[step] || {};
            if (current.hit[1] !== oldVel || fields.some(f => current.detail[f.key] !== oldDetail[f.key])) {
              invalidatePatternContent(track, pattern);
              throw new Error('第 ' + (step + 1) + ' 格在真机上已变化，请重新读取');
            }
            if (oldVel != null && newVel == null && (current.hit[0] !== DRUM_NOTE || current.hit[4] || current.hit[5] !== 120 ||
                current.locks.some((v, i) => i % 3 === 0 && !Object.hasOwn(PANEL_STEP_LOCKS, v)))) {
              return null;
            }
          }
          for (const step of drumSteps) {
            const oldVel = before.steps[step], newVel = after.steps[step];
            const oldDetail = before.details[step] || {}, detail = after.details[step] || {};
            sent = true;
            if (oldVel != null && newVel == null) drumDel(track, step);
            if (oldVel == null && newVel != null) drumAdd(track, step, newVel);
            if (oldVel != null && newVel != null && oldVel !== newVel) param([0x70, 0x10 + track, 1], [step, newVel]);
            if (newVel != null) {
              for (const field of DRUM_FIELDS) {
                const previous = oldVel != null ? oldDetail[field.key] :
                  field.key === 'microTiming' ? window.SeqtrakProjectImage.nativeDrumTiming : 0;
                if (detail[field.key] !== previous) param([0x70, 0x10 + track, field.code], [step, detail[field.key] + field.bias]);
              }
            }
            for (const lock of drumLocks) {
              if (detail[lock.key] === oldDetail[lock.key] && !(oldVel != null && newVel == null && detail[lock.key] != null)) continue;
              if (detail[lock.key] == null) param([0x70, 0x20 + track, 1], [step, lock.index]);
              else param([0x70, track, 1], [step, lock.code, detail[lock.key]]);
            }
            const actual = await readDrumCell(track, step);
            assertTarget();
            if (actual.hit[1] !== newVel || fields.some(f => actual.detail[f.key] !== detail[f.key])) throw new Error('鼓格读回与修改不同');
            if (newVel == null) delete content.steps[step]; else content.steps[step] = newVel;
            if (after.details[step]) content.details[step] = detail; else delete content.details[step];
            image?.writeDrumRange(track, pattern, step, step + 1, after);
          }
        } else {
          const part = track - 7;
          function findNote(note) {
            var position = tick(note), query = [position >> 7, position & 127, 0, note.note, 0, 0];
            return panelCommand(function () { param([0x76, 0, part], query); }, [0x76, 1, part],
              data => query.every((byte, index) => data[index] === byte)).then(function (data) {
                return data.length === 8 ? data[6] * 128 + data[7] : null;
              });
          }
          for (const change of noteChanges) {
            const { oldNote, newNote, verify } = change;
            const index = oldNote ? await findNote(oldNote) : null;
            const previous = index == null ? null : await readParam([0x75, part * 16 + (index >> 7), index & 127]);
            assertTarget();
            if (oldNote && (!previous || previous.length !== 8 || previous[2] !== 0 ||
                previous[3] !== oldNote.note || previous[0] * 128 + previous[1] !== tick(oldNote) ||
                previous[4] !== oldNote.vel || previous[5] * 16384 + previous[6] * 128 + previous[7] !== oldNote.gate)) {
              invalidatePatternContent(track, pattern);
              throw new Error('这个音在真机上已变化，请重新读取');
            }
            if (verify) return { track, pattern, start, length, unchanged: true };
            if (newNote && (!oldNote || !samePosition(oldNote, newNote))) {
              const occupied = await findNote(newNote) != null;
              assertTarget();
              if (occupied) {
                invalidatePatternContent(track, pattern);
                throw new Error('真机上已有这个位置的音，请重新读取');
              }
            }
            change.index = index;
          }
          // Remove from high to low indices. Inserts come last so no earlier address moves.
          noteChanges.sort((a, b) => (b.index ?? -1) - (a.index ?? -1));
          for (const { oldNote, newNote, index } of noteChanges) {
            var payload = newNote && [tick(newNote) >> 7, tick(newNote) & 127, 0, newNote.note, newNote.vel,
              newNote.gate >> 14, (newNote.gate >> 7) & 127, newNote.gate & 127];
            assertTarget();
            sent = true;
            if (!oldNote) param([0x72, part * 16, 0], payload);
            else param([newNote ? 0x73 : 0x74, part * 16 + (index >> 7), index & 127], payload);
            if (newNote) {
              var updated = await findNote(newNote);
              if (updated == null || (await readParam([0x75, part * 16 + (updated >> 7), updated & 127])).join() !== payload.join()) {
                throw new Error('音符的真机读回与改动不同');
              }
            }
            if (oldNote && (!newNote || !samePosition(oldNote, newNote)) && await findNote(oldNote) != null) {
              throw new Error('原音仍在真机上');
            }
            assertTarget();
          }
          pr.notes[track][pattern] = ranges.replaceNotes(pr.notes[track][pattern], start, end, after.notes);
        }
      } catch (error) {
        if (sent) {
          if (panel === panelReadback) {
            invalidatePatternContent(track, pattern);
            emit('patternReadback', { project, track, pattern });
          }
          throw new Error('写入结果待核对。' + error.message);
        }
        throw error;
      }
      changed('patternEdit', { src: 'write', track: track });
      return { track, pattern, start, length };
    });
  }
  function localPatternSnapshot(track, pattern) {
    var project = P(), type = project.types[track], length = project.len[track][pattern];
    var content = type === 'drum' ? { steps: project.drum[track][pattern], details: project.drumDetails[track][pattern] }
      : { notes: project.notes[track][pattern] || [] };
    return structuredClone({ type: type, length: length, content: content });
  }
  function writeLocalPattern(track, pattern, snapshot) {
    var project = P(), content = structuredClone(snapshot.content);
    project.len[track][pattern] = snapshot.length;
    if (snapshot.type === 'drum') {
      project.drum[track][pattern] = content.steps;
      project.drumDetails[track][pattern] = content.details;
    } else if (isNote(track)) stageNotes(track, pattern, content.notes);
    else project.notes[track][pattern] = content.notes;
    changed('patternEdit', { src: 'page', track: track });
    if (isNote(track)) scheduleFlush();
  }

  /* ---------------- helpers for drum writes ---------------- */
  async function paced(list) { for (var i = 0; i < list.length; i++) { list[i](); if (i % 8 === 7) await sleep(6); } }
  function drumAdd(t, s, vel) { return param([0x70, t, 0x00], [s & 127, DRUM_NOTE, clamp(vel, 1, 127), 0x00, 0x78]); }
  function drumDel(t, s) { return param([0x70, 0x20 | t, 0x00], [s & 127]); }
  function cacheDrumHit(steps, details, step, velocity, fromDevice) {
    if (fromDevice && !Object.hasOwn(steps, step)) {
      var detail = details[step] || (details[step] = {});
      detail.microTiming = window.SeqtrakProjectImage.nativeDrumTiming;
    }
    steps[step] = velocity;
  }
  async function editDrumCells(track, pattern, step, online, edit) {
    if (online) await ensurePatternContent(track, pattern);
    const project = P(), start = step ?? 0, length = step == null ? project.len[track][pattern] : 1;
    const before = window.SeqtrakPatternSteps.snapshot('drum', {
      steps: project.drum[track][pattern], details: project.drumDetails[track][pattern]
    }, start, start + length);
    const after = structuredClone(before);
    edit(after);
    return ST.editPatternRange({ track, pattern, start, length, target: online ? 'device' : undefined,
      _local: !online, expected: before, content: after });
  }
  function clearCachedLock(track, pattern, key) {
    Object.values(P().drumDetails[track][pattern]).forEach(function (detail) { delete detail[key]; });
  }
  function local(args) { return !!(args && args._local); }
  function sendOr(args) { if (!midi.isConnected()) { if (local(args)) return false; need(); } return true; }
  function sendProjectEdit(args) {
    if (model.busy) throw new Error('请等待工程同步结束');
    return sendOr(args);
  }
  async function requirePatternInRange(pattern) {
    if (pattern < 3 || model.patternCount === 6) return;
    if ((await readParam(PATTERN_SELECT_MODE))[0] !== 1) throw new Error('请先把工程的 Pattern 范围切为 A–F');
  }
  function normalizeScene(row) {
    return { length: row.length, patterns: row.patterns, muted: row.muted, flags: row.flags,
      samplerMuteMask: row.samplerMuteMask ?? 0, drumKitMuteMasks: row.drumKitMuteMasks ?? Array(7).fill(0) };
  }
  // A clip can change its Pattern, mute, or both. Other edits use the project format.
  function sceneClipEdits(base, scenes) {
    if (!base || base.length !== scenes.length) return null;
    const rows = new Map();
    for (const [scene, row] of scenes.entries()) {
      const old = base[scene];
      if (old.length !== row.length || old.flags !== row.flags || old.samplerMuteMask !== row.samplerMuteMask ||
          old.drumKitMuteMasks.some((mask, key) => row.drumKitMuteMasks[key] !== mask)) return null;
      for (let track = 0; track < TRACKS.length; track++) {
        if (old.patterns[track] === row.patterns[track] && old.muted[track] === row.muted[track]) continue;
        if (!rows.has(scene)) rows.set(scene, []);
        const writes = rows.get(scene);
        if (old.patterns[track] !== row.patterns[track]) writes.push({ address: [0x71, 0x10 + track, 1], data: [scene, row.patterns[track]] });
        if (old.muted[track] !== row.muted[track]) writes.push({ address: [0x71, 0x10 + track, 2], data: [scene, Number(row.muted[track])] });
      }
    }
    return rows;
  }
  async function readSongRow(scene) {
    const row = await readParam([0x71, 0x40, scene]);
    if (!row.length) return null;
    if (row.length !== 33 || row.slice(2, 13).some(value => value > 5)) throw new Error('当前工程的编排格式尚未支持');
    return { length: row[0] * 128 + row[1], patterns: row.slice(2, 13), muted: row.slice(14, 25).map(Boolean),
      flags: row[13], samplerMuteMask: row[25], drumKitMuteMasks: row.slice(26, 33) };
  }
  async function readSongRows(project) {
    const song = [];
    for (let scene = 0; scene < 16; scene++) {
      const row = await readSongRow(scene);
      if (!row) break;
      song.push(row);
    }
    if (project !== model.project) throw new Error('工程已切换，请重新读取');
    return song;
  }
  function drumKitAddress(track, key) {
    if (!isDrumKit(track) || !Number.isInteger(key) || key < 0 || key >= DRUMKIT_NOTES.length) throw new Error('请选择 DrumKit 琴键');
    return key * 16 + track;
  }

  /* ---------------- public API ---------------- */
  var ST = {
    DEVICE_SETTINGS: DEVICE_SETTINGS, drumLocks: drumLocks,
    TRACKS: TRACKS, NOTE_NAMES: NOTE_NAMES, SCALES: SCALES, SCALE_STEPS: SCALE_STEPS, DRUM_NOTE: DRUM_NOTE, DRUMKIT_NOTES: DRUMKIT_NOTES, SAMPLER_NOTES: SAMPLER_NOTES,
    noteName: noteName, isDrum: isDrum, isDrumKit: isDrumKit, isNote: isNote, keyMute: keyMute, soundPageCount: soundPageCount, model: model,
    SAMPLER_MAX_FRAME: samplerTrim.maxFrame, samplerEdit: samplerTrim.get, samplerTone: samplerTone.get, samplerToneBounds: samplerTone.bounds,
    on: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
    connection: connection, connect: midi.connect, listPorts: midi.listPorts, bind: midi.bind, requestAll: requestAll,
    refreshBattery: function () {
      if (midi.isDuplex() && !model.busy) req([1, 0x10, 0x02]);
    },
    isConnected: midi.isConnected, isDuplex: midi.isDuplex, stepWindow: stepWindow,
    panelReadback: function () {
      const { mode, track, scene, patterns, mutes, solo, octaves, key, scale, selection } = panelReadback;
      return { mode, track, scene, solo, key, scale, selection: { ...selection },
        patterns: patterns.slice(), mutes: mutes.slice(), octaves: octaves.slice() };
    },
    canReadPatternDirectly, ensurePatternContent: ensurePatternContent,
    hasPatternContent: function (track, pattern) {
      const key = track + ':' + pattern;
      return panelReadback.contents.has(key) && !pending[model.project].has(key);
    },
    hasPendingPatternEdits: function (track, pattern, project = model.project) {
      const key = track + ':' + pattern;
      return pending[project].has(key) || rangeDrafts[project].has(key);
    },
    midiInputPort: midiInputPort, midiOutput: midiOutput,
    hasCurrentProject: function () { return projectKnown; },
    scaleOffsets: function (scale) {
      return SCALE_STEPS[scale].map(function (preset, i) { return scalePads[scale][i] ?? preset; });
    },
    project: P,
    hasMidiAPI: midi.hasMidiAPI,

    /* ---------- contract ---------- */
    getState: function () {
      var pr = P();
      return {
        midiConnected: !!midi.isConnected(), deviceName: model.deviceName || undefined, osVersion: model.osVersion, batteryPercent: model.batteryPercent,
        playing: model.playing, recording: model.recording, sampling: model.sampling, bpm: model.bpm, swing: model.swing, project: model.project,
        selectedTrack: model.selectedTrack, solo: model.solo, scale: model.scale, key: model.key,
        stepPage: model.stepPage, stepWindow: stepWindow(), panelInputMode: model.panelInputMode, patternCount: model.patternCount, muteMode: model.mode === 3, songMode: model.mode === 2, scene: model.mode === 2 ? model.scene : null, pendingScene: model.pendingScene,
        sceneLoop: model.sceneLoop, songHold: model.songHold, songRepeat: model.songPlayMode == null ? null : model.songPlayMode === 1,
        masterVolume: model.masterVolume,
        busy: model.busy, pendingSynthWrites: pendingCount(),
        drumLoaded: pr.drumLoaded, metronome: model.metronome, recordQuantize: model.recordQuantize, launchQuantize: model.launchQuantize,
        metronomeSound: model.deviceSettings.metronomeSound ?? null, metronomeVolume: model.deviceSettings.metronomeVolume ?? null,
        deviceSettings: Object.assign({}, model.deviceSettings),
        midiOutput: Object.fromEntries(Object.keys(MIDI_OUTPUT).map(function (port) { return [port, midiOutput(port)]; })),
        tracks: model.tracks.map(function (tr, t) {
          var p = tr.pattern, o = { name: TRACKS[t].name, type: pr.types[t], pattern: p, muted: tr.muted, patternLength: pr.len[t][p] };
          if (tr.pendingPattern !== null) o.pendingPattern = tr.pendingPattern;
          if (clockPatterns.has(t)) o.studioScheduledPattern = clockPatterns.get(t).pattern;
          if (tr.sound) o.sound = tr.sound;
          if (tr.soundPage !== null) o.soundPage = tr.soundPage;
          if (t === 10) {
            o.samplerKey = model.samplerKey; o.samplerSounds = model.samplerSounds.slice();
            o.samplerMutes = SAMPLER_NOTES.map(function (_, key) { return keyMute(t, key); });
            o.samplerEdits = SAMPLER_NOTES.map(function (_, key) { return samplerTrim.get(key); });
            o.samplerTones = SAMPLER_NOTES.map(function (_, key) { return samplerTone.get(key); });
          }
          if (tr.octave !== null) o.octave = tr.octave;
          if (isDrum(t)) {
            o.drumStepDetails = pr.drumDetails[t][p];
            o.drumSteps = Object.keys(pr.drum[t][p]).map(Number).sort(function (a, b) { return a - b; }).map(function (s) {
              return Object.assign({ step: s, vel: pr.drum[t][p][s] }, pr.drumDetails[t][p][s]);
            });
          }
          else if (isDrumKit(t)) {
            o.drumKitKey = tr.drumKitKey;
            o.drumKitNotes = pr.notes[t][p] || [];
            o.drumKitMutes = DRUMKIT_NOTES.map(function (_, key) { return keyMute(t, key); });
          }
          else if (pr.notes[t][p]) o.synthNotes = pr.notes[t][p];
          return o;
        })
      };
    },
    play: function (args) { if (model.busy || auditionInProgress) throw new Error('请等同步或试听完成再播放'); model.playing = true; resetPlaybackClock(performance.now()); watchSongScene(); changed('playing', { src: 'page' }); if (sendOr(args)) param([1, 0x10, 0x20], [1]); return { playing: true }; },
    stop: function (args) { model.playing = false; model.pendingScene = null; clearPendingPatterns(); watchSongScene(); changed('playing', { src: 'page' }); if (sendOr(args)) param([1, 0x10, 0x20], [0]); return { playing: false }; },
    setBpm: function (args) {
      var online = sendProjectEdit(args);
      var b = clamp(args.bpm, 5, 300);
      model.bpm = b;
      changed('bpm', { src: 'page' });
      if (online) param([0x30, 0x40, 0x76], w14(b));
      return { bpm: b };
    },
    setSwing: function (args) {
      var online = sendProjectEdit(args);
      var s = clamp(args.swing, -58, 58);
      model.swing = s;
      changed('swing', { src: 'page' });
      if (online) param([0x30, 0x40, 0x7C], w14(128 + s));
      return { swing: s };
    },
    selectTrack: function (args) {
      var t = clamp(args.track, 0, 10), online = sendOr(args);
      if (!online && model.selectedTrack !== t) model.stepPage = 0;
      model.selectedTrack = t;
      changed('selectedTrack', { src: 'page' });
      if (online) {
        param(PANEL_TRACK, [t]);
        if (midi.isDuplex() && panelReadback.track !== t) req(PANEL_TRACK);
        req(trackPageAddress(t));
        if (!model.busy) effects.requests({ scope: 'single', track: t }).forEach(req);
      }
      return { selectedTrack: t };
    },
    setStepPage: async function (args) {
      if (model.busy || model.mode !== 0) throw new Error('请在音序模式中翻页');
      var page = args.page, track = model.selectedTrack;
      if (!Number.isInteger(page) || page < 0 || page >= Math.ceil(P().len[track][curPat(track)] / 16)) throw new Error('这个 Pattern 没有这一页');
      if (sendOr(args)) {
        needDuplex();
        var address = trackPageAddress(track);
        param(address, [page]);
        await sleep(65);
        if ((await readParam(address))[0] !== page) throw new Error('真机未切换步进页');
      } else {
        model.stepPage = page;
        changed('stepPage', { src: 'page' });
      }
      return { page: page };
    },
    showStepWindow: function ({ track, pattern, page }) {
      const context = panelReadback;
      return queue(async function () {
        needDuplex();
        if (context !== panelReadback || !stepWindow() || model.busy) throw new Error('请在真机音序模式中定位');
        if (!Number.isInteger(track) || !TRACKS[track] || !Number.isInteger(pattern) || pattern < 0 || pattern >= 6 ||
            !Number.isInteger(page) || page < 0 || page >= 8) throw new Error('音序范围无效');
        if (!knownLengths[model.project].has(track + ':' + pattern) || page * 16 >= P().len[track][pattern]) {
          throw new Error('这个 Pattern 没有可用的目标页');
        }
        if (context.track !== track) {
          param(PANEL_TRACK, [track]);
          await sleep(65);
          if ((await readParam(PANEL_TRACK))[0] !== track) throw new Error('真机未选中目标轨');
        }
        if (context !== panelReadback || context.mode !== 0) throw new Error('真机位置已改变');
        if (context.patterns[track] !== pattern) await ST.setPattern({ track, pattern });
        if (context !== panelReadback || context.mode !== 0 || context.track !== track ||
            model.panelInputMode === 'keyboard' || model.sampling) throw new Error('真机位置已改变');
        if (context.page !== page) await ST.setStepPage({ page });
        const confirmed = stepWindow();
        if (confirmed?.track !== track || confirmed.pattern !== pattern || confirmed.page !== page) throw new Error('真机未到达目标页');
        return confirmed;
      });
    },
    setSoundPage: async function (args) {
      needDuplex();
      if (model.busy || model.sampling || model.mode === 1) throw new Error('当前无法切换音色页');
      if (model.deviceSettings.soundDesignMode == null) await readParam([0, 0, 0x21]);
      var track = args.track ?? model.selectedTrack, page = args.page;
      if (!Number.isInteger(track) || !TRACKS[track] || !Number.isInteger(page) || page < 0 || page >= soundPageCount(track)) {
        throw new Error('这条轨在当前音色模式下没有这一页');
      }
      var address = [1, 0x10 + track, 0x30];
      param(address, [page]);
      await sleep(75);
      if ((await readParam(address))[0] !== page) throw new Error('真机未切换音色页');
      return { track: track, page: page };
    },
    scheduledPattern: function (track) { return clockPatterns.get(track)?.pattern ?? null; },
    canSchedulePattern: function () {
      return midi.isDuplex() && projectKnown && model.mode === 0 && model.playing && !model.busy &&
        !model.recording && !model.sampling && !!model.launchQuantize && !!clock.startAt && !!clock.last &&
        performance.now() - clock.last < 500;
    },
    schedulePattern: function ({ track, pattern }) {
      if (!TRACKS[track] || !Number.isInteger(track)) throw new Error('请选择轨道');
      if (pattern == null) {
        clockPatterns.delete(track);
        changed('pendingPattern', { src: 'page', track: track });
        return { track: track, scheduled: null };
      }
      if (!ST.canSchedulePattern() || model.patternCount == null) throw new Error('请开启机器的 MIDI 时钟发送，并从头开始播放');
      if (!Number.isInteger(pattern) || pattern < 0 || pattern >= model.patternCount) throw new Error('Pattern 超出当前工程范围');
      if (model.tracks[track].pendingPattern != null) throw new Error('请等待机器上已预约的 Pattern 切换');
      var span = model.launchQuantize * 6;
      var tick = (Math.floor(clock.count / span) + 1) * span;
      clockPatterns.set(track, { project: model.project, original: model.tracks[track].pattern, pattern: pattern, tick: tick });
      changed('pendingPattern', { src: 'page', track: track });
      return { track: track, scheduled: pattern, atStep: tick / 6 };
    },
    setPattern: async function (args) {
      var t = clamp(args.track, 0, 10), p = clamp(args.pattern, 0, 5);
      if (clockPatterns.has(t)) ST.schedulePattern({ track: t, pattern: null });
      if (!sendProjectEdit(args)) {
        model.tracks[t].pattern = p;
        changed('pattern', { src: 'page', track: t });
        return { track: t, pattern: p };
      }
      await requirePatternInRange(p);
      var address = [0x30, 0x50 + t, 0x0F];
      param(address, [p]);
      await sleep(65);
      var actual = await new Promise(function (resolve, reject) {
        var unsubscribe = ST.on(function (e) {
          if (e.type !== 'rx' || e.what !== 'pattern' || e.addr[1] !== address[1]) return;
          clearTimeout(timer); unsubscribe();
          resolve(e.data[0] % 6);
        });
        var timer = setTimeout(function () { unsubscribe(); reject(new Error('机器没有回传当前 Pattern')); }, 1200);
        req(address);
      });
      if (actual !== p) throw new Error(TRACKS[t].name + ' 当前为 Pattern ' + String.fromCharCode(65 + actual) + '，请求的是 ' + String.fromCharCode(65 + p));
      return { track: t, pattern: actual };
    },
    setPatternAll: async function (args) {
      var p = clamp(args.pattern, 0, 5);
      if (sendProjectEdit(args)) await requirePatternInRange(p);
      await Promise.all(TRACKS.map(function (_, track) { return ST.setPattern({ track: track, pattern: p, _local: args._local }); }));
      return { pattern: p };
    },
    setPatternCount: function (args) {
      var project = model.project, count = args.count;
      return queue(async function () {
        needDuplex();
        if (count !== 3 && count !== 6) throw new Error('请选择 A–C 或 A–F');
        if (model.busy || !projectKnown || model.project !== project) throw new Error('请先同步当前工程');
        var value = count === 6 ? 1 : 0;
        param(PATTERN_SELECT_MODE, [value]);
        await sleep(80);
        if ((await readParam(PATTERN_SELECT_MODE))[0] !== value) throw new Error('真机未切换 Pattern 范围');
        var patterns = await Promise.all(TRACKS.map(async function (_, track) {
          return (await readParam([0x30, 0x50 + track, 0x0F]))[0];
        }));
        return { count: count, patterns: patterns };
      });
    },
    setPatternLength: function (args) {
      var t = clamp(args.track, 0, 10), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5), n = clamp(args.length, 1, 128);
      var online = sendProjectEdit(args);
      projectStore.setPatternLength(P(), t, p, n, !online || P().drumLoaded);
      if (pending[model.project].has(t + ':' + p)) stageNotes(t, p, P().notes[t][p].slice());
      changed('length', { src: 'page', track: t });
      if (online) {
        knownLengths[model.project].add(t + ':' + p);
        param([0x30, 0x50 + t, 0x16 + 2 * p], w14(n));
      }
      return { track: t, pattern: p, length: n };
    },
    setDrumSteps: async function (args) {
      if (model.busy) throw new Error('请等待工程同步结束');
      var t = clamp(args.track, 0, 6), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5);
      if (!isDrum(t)) throw new Error('这条轨使用 ' + trackType(t) + ' 音序');
      var steps = (args.steps || []).map(function (s) { return { step: clamp(s.step, 0, 127), vel: clamp(s.vel == null ? 100 : s.vel, 1, 127) }; });
      const online = sendOr(args);
      if (online && (!projectKnown || !model.transportKnown)) throw new Error('请先与真机同步工程');
      if (p !== curPat(t)) await ST.setPattern({ track: t, pattern: p, _local: !online });
      if (args.length != null) {
        if (steps.some(s => s.step >= args.length)) throw new Error('鼓格超出 Pattern 长度');
        const key = t + ':' + p;
        if (online && !knownLengths[model.project].has(key)) await readParam([0x30, 0x50 + t, 0x16 + p * 2]);
        if (args.length !== P().len[t][p]) {
          ST.setPatternLength({ track: t, pattern: p, length: args.length, _local: !online });
          if (online) invalidatePatternContent(t, p);
        }
      }
      await editDrumCells(t, p, null, online, after => {
        if (args.replace) {
          const keep = new Set(steps.map(s => s.step));
          for (const step of Object.keys(after.details)) if (!keep.has(+step)) { delete after.steps[step]; delete after.details[step]; }
        }
        for (const { step, vel } of steps) cacheDrumHit(after.steps, after.details, step, vel, online);
      });
      return { track: t, pattern: p, steps: steps.length };
    },
    toggleDrumStep: async function (args) {
      if (model.busy) throw new Error('请等待工程同步结束');
      const track = clamp(args.track, 0, 6), step = clamp(args.step, 0, 127);
      if (!isDrum(track)) throw new Error('这条轨使用 ' + trackType(track) + ' 音序');
      const online = midi.isConnected();
      let on;
      await editDrumCells(track, curPat(track), step, online, after => {
        on = args.on == null ? after.steps[step] == null : !!args.on;
        if (on) cacheDrumHit(after.steps, after.details, step, clamp(args.vel ?? after.steps[step] ?? 100, 1, 127), online);
        else { delete after.steps[step]; delete after.details[step]; }
      });
      return on;
    },
    setDrumStepDetail: async function (args) {
      const track = clamp(args.track, 0, 6), step = clamp(args.step, 0, 127);
      const field = [...DRUM_FIELDS, ...drumLocks].find(entry => entry.key === args.field);
      if (!isDrum(track) || !field) throw new Error('请选择普通鼓轨的格子参数');
      const value = clamp(args.value, field.min, field.max);
      await editDrumCells(track, curPat(track), step, sendProjectEdit(args), after => {
        if (after.steps[step] == null) throw new Error('请选择一个有音符的鼓格');
        after.details[step][field.key] = value;
      });
      return { track, step, field: field.key, value };
    },
    selectDrumKitKey: function (args) {
      var t = clamp(args.track, 0, 6), key = clamp(args.key, 0, DRUMKIT_NOTES.length - 1);
      if (!isDrumKit(t)) throw new Error('请选择 DrumKit 轨');
      if (sendOr(args)) param([1, 0x10 + t, 0x3D], [key]);
      model.tracks[t].drumKitKey = key;
      changed('drumKitKey', { src: 'page', track: t });
      return key;
    },
    setDrumKitMute: async function (args) {
      var track = args.track, key = args.key, project = model.project, value = args.on ? 1 : 0;
      var address = [0x18, drumKitAddress(track, key), 5];
      if (sendProjectEdit(args)) {
        if (!projectKnown) throw new Error('请先同步当前工程');
        needDuplex();
        param(address, [value]);
        if ((await readParam(address))[0] !== value) throw new Error('真机未切换琴键静音');
        if (model.project !== project) throw new Error('工程已经切换');
      } else {
        P().kitMutes[track][key] = !!value;
        changed('kitMute', { src: 'page', track: track, key: key });
      }
      return { track: track, key: key, muted: !!value };
    },
    readDrumKitSound: async function (args) {
      need();
      if (!projectKnown || model.busy) throw new Error('请等工程同步完成');
      var track = args.track, key = args.key, project = model.project, address = drumKitAddress(track, key);
      if (args.project != null && args.project !== project) throw new Error('工程已切换，请重新读取');
      var values = await Promise.all([readParam([0x18, address, 0]), readParam([0x18, address, 2])]);
      if (project !== model.project) throw new Error('工程已切换，请重新读取');
      if (values[0].length !== 2) throw new Error('未读到琴键音色');
      var sound = { bank: values[0][0], program: values[0][1], name: window.decodeSeqtrakText(values[1]) };
      model.projects[project].kitSounds[track][key] = sound;
      changed('kitSound', { track: track, key: key });
      return sound;
    },
    changeDrumKitSound: async function (args) {
      need();
      if (!projectKnown || model.busy || kitSoundWrite) throw new Error('请等同步完成再换音色');
      var track = args.track, key = args.key, project = model.project;
      drumKitAddress(track, key);
      var bank = clamp(args.bank, 0, 47), pg = clamp(args.program, 0, 127);
      kitSoundWrite = track + ':' + key;
      try {
        cc(key, 0, 0x20 + track); cc(key, 32, bank); tx([0xC0 | key, pg]); cc(key, 32, bank);
        await sleep(100);
        if (project !== model.project) throw new Error('工程已切换，请重新读取');
        var actual = await ST.readDrumKitSound({ track: track, key: key });
        if (actual.bank !== bank || actual.program !== pg) throw new Error('真机仍使用 ' + (actual.name || '原音色'));
        return actual;
      } finally { kitSoundWrite = null; }
    },
    setDrumKitStep: function (args) {
      if (model.busy) throw new Error('请等待工程同步结束');
      var t = clamp(args.track, 0, 6), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5);
      if (!isDrumKit(t)) throw new Error('请选择 DrumKit 轨');
      if (!DRUMKIT_NOTES.includes(args.note)) throw new Error('请选择 DrumKit 琴键');
      var edit = { step: clamp(args.step, 0, 127), note: args.note, on: !!args.on };
      if (!midi.isConnected() && local(args)) {
        P().notes[t][p] = applyDrumKitStep(P().notes[t][p] || [], edit, edit.on);
        changed('drumkit', { src: 'page', track: t });
        return { offline: true };
      }
      return projectWrite([{ track: t, pattern: p, kitStep: edit }], '写入 ' + TRACKS[t].name);
    },
    clearDrumPitchLocks: function (args) {
      return ST.clearDrumLocks(Object.assign({}, args, { field: 'pitchLock' }));
    },
    clearDrumLocks: function (args) {
      if (model.busy) throw new Error('请等待工程同步结束');
      var t = clamp(args.track, 0, 6), p = args.pattern ?? curPat(t), project = args.project ?? model.project;
      var lock = drumLocks.find(function (entry) { return entry.key === args.field; });
      if (!isDrum(t) || !lock) throw new Error('请选择普通鼓轨的参数锁');
      if (sendOr(args)) {
        return editPatternImage(project, '清除整段 Pattern 参数锁', function (img) {
          var content = img.readDrumPattern(t, p);
          if (!content) throw new Error('指定 Pattern 不是普通鼓轨');
          var steps = Object.keys(content.details).filter(step => content.details[step][lock.key] != null);
          steps.forEach(step => img.clearDrumLock(t, p, +step, lock));
          return { track: t, pattern: p, cleared: steps.length, unchanged: !steps.length };
        });
      }
      clearCachedLock(t, p, lock.key);
      changed(lock.key, { src: 'page', track: t });
    },
    clearDrumLockAt: async function (args) {
      if (model.busy) throw new Error('请等待工程同步结束');
      var track = clamp(args.track, 0, 6), pattern = args.pattern == null ? curPat(track) : clamp(args.pattern, 0, 5), step = clamp(args.step, 0, 127);
      var lock = drumLocks.find(function (entry) { return entry.key === args.field; });
      if (!isDrum(track) || !lock) throw new Error('请选择普通鼓轨的参数锁');
      if (sendOr(args)) {
        if (pattern === curPat(track) && step < P().len[track][pattern]) {
          return editDrumCells(track, pattern, step, true, after => {
            if (after.details[step]) delete after.details[step][lock.key];
          });
        }
        return editPatternImage(model.project, '清除参数锁', function (img) {
          img.clearDrumLock(track, pattern, step, lock);
          return { track: track, pattern: pattern };
        });
      }
      var detail = P().drumDetails[track][pattern][step];
      if (detail) delete detail[lock.key];
      changed(lock.key, { src: 'page', track: track });
    },
    setSynthNotes: async function (args) {
      var t = clamp(args.track, 0, 10), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5);
      if (!isNote(t)) throw new Error('请选择有琴键音序的 Synth、DX 或 SAMPLER 轨');
      var notes = (args.notes || []).map(function (n) {
        var note = { step: clamp(n.step, 0, 127), note: clamp(n.note, 0, 127),
          vel: clamp(n.vel == null ? 100 : n.vel, 1, 127), gate: clamp(n.gate == null ? 120 : n.gate, 1, 0xffffff) };
        if (n.tickOffset) note.tickOffset = n.tickOffset;
        return note;
      });
      if (!midi.isConnected() && local(args)) {
        var cur = args.replace ? notes : window.SeqtrakPatternSteps.mergeNotes(P().notes[t][p] || [], notes);
        stageNotes(t, p, cur); if (args.length) P().len[t][p] = clamp(args.length, 1, 128);
        changed('synth', { src: 'page' }); return Promise.resolve({ offline: true });
      }
      if (t >= 7 && !pendingCount() && projectKnown && model.transportKnown && curPat(t) === p) {
        await ensurePatternContent(t, p);
        const length = P().len[t][p], type = trackType(t), ranges = window.SeqtrakPatternSteps;
        if ((!args.length || args.length === length) && notes.every(n => n.step < length)) {
          const before = ranges.snapshot(type, { notes: P().notes[t][p] }, 0, length);
          const merged = args.replace ? notes : ranges.mergeNotes(before.notes, notes);
          const after = ranges.snapshot(type, { notes: merged }, 0, length);
          if (JSON.stringify(before) === JSON.stringify(after) && notes.length !== 1) return { written: notes.length };
          const edited = await editLivePattern({ track: t, pattern: p, start: 0, length, verifyNote: notes.length === 1 ? notes[0] : null },
            model.project, type, before, after);
          if (edited) return { written: notes.length };
        }
      }
      return projectWrite([{ track: t, pattern: p, notes: notes, replace: !!args.replace, length: args.length ? clamp(args.length, 1, 128) : null }], '写入 ' + TRACKS[t].name);
    },
    editPatternRange: async function (args) {
      var { track, pattern, start, length, copyFrom } = args, end = start + length;
      function validRange(range) {
        return Number.isInteger(range.track) && !!TRACKS[range.track] && Number.isInteger(range.pattern) &&
          range.pattern >= 0 && range.pattern < 6 && Number.isInteger(range.start) && range.start >= 0 && range.start + length <= 128;
      }
      if (!Number.isInteger(length) || length < 1 || !validRange(args) || copyFrom && !validRange(copyFrom)) {
        throw new Error('请选择有效的 Pattern 选区');
      }
      var project = model.project, pr = P(), type = pr.types[track], drum = type === 'drum';
      var draft = args.target !== 'device' && args.draft && !copyFrom && isNote(track);
      var stage = args.target !== 'device' && args.stage && !copyFrom && (midi.isConnected() || draft);
      var ranges = window.SeqtrakPatternSteps;
      var replacement, desired;
      if (!copyFrom) {
        ranges.validate(type, args.content, start, end);
        replacement = ranges.snapshot(type, args.content, start, end);
        desired = JSON.stringify(replacement);
      }
      var expected = args.expected && JSON.stringify(ranges.snapshot(type, args.expected, start, end));
      var result = { track: track, pattern: pattern, start: start, length: length };
      if (args.target === 'device') {
        needDuplex();
        if (!projectKnown || !model.transportKnown) throw new Error('请先与真机同步工程');
        if (model.recording || model.recordPending || model.sampling || model.busy) throw new Error('请先结束录音、采样或工程传输');
        if (!ST.hasPatternContent(track, pattern)) await ensurePatternContent(track, pattern);
        if (end > pr.len[track][pattern]) throw new Error('选区超出 Pattern 长度');
        var content = drum ? { steps: pr.drum[track][pattern], details: pr.drumDetails[track][pattern] }
          : { notes: pr.notes[track][pattern] };
        var before = ranges.snapshot(type, content, start, end), current = JSON.stringify(before);
        if (expected && expected !== current) throw new Error('这段音序已改动，请按当前内容重新选择');
        if (desired === current) return { ...result, unchanged: true };
        var applied = await editLivePattern(args, project, type, before, replacement);
        if (applied) return applied;
        if (model.playing) throw new Error('这项修改需要停播后再操作');
      }
      if (draft || stage || !sendProjectEdit(copyFrom ? {} : args)) {
        if (draft || stage) result.draft = true;
        else result.offline = true;
        var key = track + ':' + pattern, saved = rangeDrafts[project].get(key);
        if (stage && midi.isConnected() && (!projectKnown || !midi.isDuplex() || !panelReadback.contents.has(key))) {
          throw new Error('请先从机器读取这套 Pattern');
        }
        if (end > pr.len[track][pattern]) throw new Error('选区超出 Pattern 长度');
        var current = drum ? { steps: pr.drum[track][pattern], details: pr.drumDetails[track][pattern] } :
          { notes: pr.notes[track][pattern] || [] };
        var actual = JSON.stringify(ranges.snapshot(type, current, start, end));
        if (expected && expected !== actual) throw new Error('这段音序已改动，请按当前内容重新选择');
        if (desired === actual) return { ...result, unchanged: true };
        if (stage) {
          var before = ranges.snapshot(type, current, start, end);
          var image = deviceImages[project];
          var hardware = drum && image?.readDrumPattern(track, pattern);
          var native = hardware && !args.forceDraft && (!saved || saved.native) && curPat(track) === pattern &&
            image.nativeDrumEdits(track, pattern, start, end, saved ? ranges.snapshot(type, hardware, start, end) : before, replacement) !== null;
          var edits = { ...saved?.steps };
          for (var step = start; step < end; step++) {
            var from = ranges.snapshot(type, before, step, step + 1), to = ranges.snapshot(type, replacement, step, step + 1);
            if (JSON.stringify(from) === JSON.stringify(to)) continue;
            var base = edits[step]?.before ?? from;
            if (!model.busy && !edits[step]?.conflict && JSON.stringify(base) === JSON.stringify(to)) delete edits[step];
            else edits[step] = { ...edits[step], before: base, after: to };
          }
          if (Object.keys(edits).length) {
            rangeDrafts[project].set(key, { type: type, native: !!native, steps: edits });
            if (!midi.isDuplex()) heldSlots.add(project);
            result.draft = !native;
            result.pendingVerification = !!native;
          } else rangeDrafts[project].delete(key);
        }
        if (drum) {
          for (var step = start; step < end; step++) {
            delete current.steps[step];
            delete current.details[step];
          }
          Object.assign(current.steps, replacement.steps);
          Object.assign(current.details, replacement.details);
        } else {
          var updated = ranges.replaceNotes(current.notes, start, end, replacement.notes);
          if (isNote(track) && !stage) stageNotes(track, pattern, updated, draft);
          else pr.notes[track][pattern] = updated;
        }
        changed(draft ? 'synth' : 'patternEdit', { src: 'page', track: track });
        if (draft || stage) emit('dirty', { count: pendingCount() });
        if (stage) scheduleNativeDrums();
        return result;
      }
      needDuplex();
      var stepWrites, label = '编辑选区';
      var readRange = function (image, t = track, p = pattern) {
        return drum ? image.readDrumPattern(t, p) : image.readNotePattern(t, p);
      };
      return editPatternImage(project, label, function (image) {
        if (image.patternType(track, pattern) !== type) throw new Error('轨道类型已改动，请重新选择');
        var patternLength = image.patternLength(track, pattern), current = readRange(image);
        if (!current || end > patternLength) throw new Error('选区超出真机的 Pattern 长度');
        if (copyFrom) {
          var sourceEnd = copyFrom.start + length;
          if (image.patternType(copyFrom.track, copyFrom.pattern) !== type) throw new Error('请选择同类型轨道复制');
          var source = readRange(image, copyFrom.track, copyFrom.pattern);
          if (!source || sourceEnd > image.patternLength(copyFrom.track, copyFrom.pattern)) throw new Error('源选区超出真机的 Pattern 长度');
          replacement = ranges.shift(ranges.snapshot(type, source, copyFrom.start, sourceEnd), start - copyFrom.start);
          ranges.validate(type, replacement, start, end);
          desired = JSON.stringify(replacement);
        }
        var before = ranges.snapshot(type, current, start, end), actual = JSON.stringify(before);
        if (expected && expected !== actual) {
          cacheImage(project, image);
          changed('patternEdit', { src: 'machine', track: track });
          throw new Error('真机已改动这段音序，请按读回内容重新选择');
        }
        if (desired === actual) return { ...result, unchanged: true };
        if (drum) {
          if (connection.capabilities().instrumentMidi && curPat(track) === pattern) stepWrites = image.nativeDrumEdits(track, pattern, start, end, before, replacement);
          image.writeDrumRange(track, pattern, start, end, replacement);
        } else {
          var segment = image.seg(track, pattern, type === 'drumkit' ? 'DTrk' : 'NTrk');
          var notes = ranges.replaceNotes(current.notes, start, end, replacement.notes);
          image.writeSeg(segment, notes, Math.max(patternLength, current.length ?? 0));
        }
        return result;
      }, function (image) {
        var current = readRange(image);
        return !!current && JSON.stringify(ranges.snapshot(type, current, start, end)) === desired;
      }, async function () {
        if (!stepWrites?.length) return false;
        if ((await readParam([0x30, 0x50 + track, 0x0F]))[0] !== pattern) return false;
        if (!projectKnown || project !== model.project || curPat(track) !== pattern || model.playing || model.recording || model.recordPending || model.sampling) {
          throw new Error('真机位置已改变，请停播后重新选择');
        }
        progress(label, 0.5, '写入鼓格…');
        await paced(stepWrites.map(function (edit) {
          return function () { if (edit.velocity == null) drumDel(track, edit.step); else drumAdd(track, edit.step, edit.velocity); };
        }));
        return true;
      });
    },
    /* UI: edit synth notes locally, debounce 1.5 s, then backup → edit → restore */
    editSynthLocal: function (args) {
      var t = clamp(args.track, 0, 10), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5);
      if (!isNote(t)) throw new Error('请选择有琴键音序的 Synth、DX 或 SAMPLER 轨');
      stageNotes(t, p, (args.notes || []).map(function (n) { return Object.assign({}, n); }));
      if (args.length) P().len[t][p] = clamp(args.length, 1, 128);
      changed('synth', { src: 'page', track: t });
      scheduleFlush();
    },
    pendingWrites: pendingCount,
    sequenceDrafts: function () {
      var project = model.project, notes = new Map(pending[project]), ranges = manualRanges(project);
      var patterns = Array.from(new Set([...notes.keys(), ...ranges.keys()])).map(function (key) {
        var [track, pattern] = key.split(':').map(Number);
        var steps = Object.entries(ranges.get(key)?.steps || {});
        return { track: track, pattern: pattern, whole: notes.has(key), steps: steps.map(([step]) => +step),
          conflicts: steps.filter(([, edit]) => edit.conflict).map(([step]) => +step) };
      }).sort((a, b) => a.track - b.track || a.pattern - b.pattern);
      return { project: project, notes: notes, ranges: ranges, patterns: patterns };
    },
    projectSync: function (section, project = model.project) { return projectSync[section][project]; },
    pendingRangeWrites: function () { return manualRanges().size; },
    hasRangeConflicts: function () {
      return [...rangeDrafts[model.project].values()].some(draft => Object.values(draft.steps).some(step => step.conflict));
    },
    pendingDrumVerification: nativeCount,
    verifyingDrumEdits: function () { return nativeRunning; },
    hasPianoDrafts: function (track, pattern) {
      var drafts = pianoDrafts[model.project];
      if (track != null) return drafts.has(track + ':' + pattern) ||
        ['synth', 'sampler'].includes(rangeDrafts[model.project].get(track + ':' + pattern)?.type);
      return drafts.size > 0 ||
        [...rangeDrafts[model.project].values()].some(draft => ['synth', 'sampler'].includes(draft.type));
    },
    hasRecoveredDrafts: function () { return pendingCount() > 0 && heldSlots.has(model.project); },
    copyPattern: function (args) {
      var track = args.track, source = args.source, destination = args.destination, destinationTrack = args.destinationTrack ?? track;
      if (![track, destinationTrack].every(function (t) { return Number.isInteger(t) && TRACKS[t]; }) ||
          ![source, destination].every(function (p) { return Number.isInteger(p) && p >= 0 && p < 6; }) ||
          track === destinationTrack && source === destination) {
        throw new Error('请选择两个不同的 Pattern');
      }
      var after;
      return editPatternImage(model.project, '复制 Pattern', async function (img) {
        if (track !== destinationTrack) {
          var effects = await Promise.all([track, destinationTrack].map(function (t) { return readParam([0x31, 0x20 + t, 0]); }));
          if (effects[0].length !== 2 || effects[1].join(',') !== effects[0].join(',')) {
            throw new Error('请选效果设置相同的轨道，保留复制的旋钮动作');
          }
        }
        // Remember any bytes in the old target overwritten by a longer source stream.
        var before = args.captureHistory && img.capturePattern(destinationTrack, destination, img.capturePattern(track, source).segment.length);
        var length = img.copyPattern(track, source, destination, destinationTrack);
        var result = { track: track, destinationTrack: destinationTrack, source: source, destination: destination, length: length };
        if (!before) return result;
        if (img.matchesPattern(destinationTrack, destination, before)) return { ...result, unchanged: true };
        after = img.capturePattern(destinationTrack, destination, before.segment.length);
        return { ...result, history: { before: before, after: after } };
      }, args.captureHistory && function (img) { return !after || img.matchesPattern(destinationTrack, destination, after); });
    },
    restorePatternHistory: function ({ track, pattern, content, expected }) {
      var project = model.project, result = { track: track, pattern: pattern, length: content.length };
      if (content.content) {
        if (midi.isConnected() || model.busy) throw new Error('工程或连接已经切换');
        if (JSON.stringify(localPatternSnapshot(track, pattern)) !== JSON.stringify(expected)) throw new Error('这套 Pattern 已改动');
        writeLocalPattern(track, pattern, content);
        return { ...result, offline: true };
      }
      needDuplex();
      return editPatternImage(project, '恢复 Pattern', function (img) {
        if (!img.matchesPattern(track, pattern, expected, { ignoreErasedHitData: true })) {
          if (model.project === project) {
            cacheImage(project, img);
            changed('patternEdit', { src: 'machine', track: track });
          }
          throw new Error('真机上的 Pattern 已改动，请按当前内容重新选择');
        }
        img.restorePattern(track, pattern, content);
        return result;
      }, function (img) { return img.matchesPattern(track, pattern, content); });
    },
    flushNow: function (args) {
      var drafts = args?.drafts;
      if (drafts && drafts.project !== model.project) return Promise.reject(new Error('工程已切换，请重新确认写入'));
      return projectWrite([], '写入音序', drafts?.notes ?? new Map(pending[model.project]), drafts?.ranges ?? manualRanges(), args?.overwriteRangeConflicts);
    },
    clearTrack: async function (args) {
      var t = clamp(args.track, 0, 10), p = args.pattern == null ? curPat(t) : clamp(args.pattern, 0, 5);
      if (args.captureHistory) {
        var type = trackType(t), empty = type === 'drum' ? { steps: {}, details: {} } : { notes: [] };
        var result = { track: t, pattern: p };
        if (!sendProjectEdit(args)) {
          var fromLocal = localPatternSnapshot(t, p), toLocal = { ...fromLocal, content: empty };
          if (JSON.stringify(fromLocal.content) === JSON.stringify(empty)) return { ...result, offline: true, unchanged: true };
          writeLocalPattern(t, p, toLocal);
          return { ...result, offline: true, history: { before: fromLocal, after: toLocal } };
        }
        needDuplex();
        var after;
        return editPatternImage(model.project, '清空 Pattern', function (img) {
          // A cleared note stream can use six bytes, plus its four-byte length field.
          var before = img.capturePattern(t, p, 10);
          if (before.type !== type) throw new Error('轨道类型已改动，请重新选择');
          if (before.type === 'drum') img.writeDrumRange(t, p, 0, 128, empty);
          else img.writeSeg(img.seg(t, p, before.type === 'drumkit' ? 'DTrk' : 'NTrk'), [], before.length);
          if (img.matchesPattern(t, p, before)) return { ...result, unchanged: true };
          after = img.capturePattern(t, p, before.segment.length);
          return { ...result, length: after.length, history: { before: before, after: after } };
        }, function (img) { return !after || img.matchesPattern(t, p, after); });
      }
      if (isDrumKit(t)) {
        if (!sendProjectEdit(args)) {
          P().notes[t][p] = [];
          changed('drumkit', { src: 'page', track: t });
          return { offline: true, track: t, pattern: p };
        }
        return editPatternImage(model.project, '清空 Pattern', function (img) {
          var segment = img.seg(t, p, 'DTrk');
          var length = img.patternLength(t, p) || img.readSeg(segment).length || 16;
          img.writeSeg(segment, [], length);
          return { track: t, pattern: p, length: length };
        });
      }
      if (isDrum(t)) return ST.setDrumSteps({ track: t, pattern: p, steps: [], replace: true, _local: args._local });
      return ST.setSynthNotes({ track: t, pattern: p, notes: [], replace: true, _local: args._local });
    },
    mute: function (args) {
      var online = sendProjectEdit(args);
      var t = clamp(args.track, 0, 10);
      model.tracks[t].muted = !!args.on;
      changed('mute', { src: 'page', track: t });
      if (online) {
        var address = [0x30, 0x50 + t, 0x29];
        param(address, [args.on ? 0x7D : 0]);
        if (midi.isDuplex()) req(address);
      }
      return { track: t, muted: !!args.on };
    },
    solo: function (args) {
      var online = sendProjectEdit(args);
      var t = args.track == null || args.track < 0 ? -1 : clamp(args.track, 0, 10);
      model.solo = t;
      changed('solo', { src: 'page' });
      if (online) {
        var address = [0x30, 0x40, 0x68];
        param(address, [t < 0 ? 0 : t + 1]);
        if (midi.isDuplex()) req(address);
      }
      return { solo: t };
    },
    setParam: function (args) {
      if (auditionInProgress) throw new Error('请等试听完成再改参数');
      var online = sendProjectEdit(args);
      var t = clamp(args.track, 0, 10), c = clamp(args.cc, 1, 127), v = clamp(args.value, 0, 127);
      if (c === 32) throw new Error('CC32 不能单独发送');
      model.tracks[t].cc[c] = v;
      changed('cc', { src: 'page', track: t, cc: c });
      if (online) cc(t, c, v);
      return { track: t, cc: c, value: v };
    },
    readTrackParameter: function ({ track, cc: control }) {
      var address = trackParameterAddress(track, control);
      return address ? readTrackParameter(address) : null;
    },
    setSoundParameterWithHistory: function ({ project, track, cc: control, value }) {
      return queue(async function () {
        requireStoppedProject(project);
        var previous = model.tracks[track].cc[control], before = await readSoundBuffer(track);
        requireStoppedProject(project);
        ST.setParam({ track, cc: control, value });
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
    mixer: mixer,
    changeTrackType: function (args) {
      var track = args.track, code = DRUM_TRACK_TYPES.indexOf(args.type), project = args.project ?? model.project;
      if (!Number.isInteger(track) || track < 0 || track >= 7 || code < 1) throw new Error('请选择前七轨及其轨型');
      return queue(async function () {
        needDuplex();
        if (model.project !== project || !projectKnown) throw new Error('请先同步当前工程');
        if (model.playing || model.recording || model.recordPending || model.sampling || pendingCount() || nativeCount()) throw new Error('请先停播并同步当前工程');
        if (P().types[track] === args.type) return false;
        var io = projectIO(project, '切换 ' + TRACKS[track].name + ' 轨型', 'sequence');
        return io.run(async function () {
          var before = await io.read(0.01, 0.45);
          await args.onBackup(before.blocks);
          io.assertTarget();
          io.stage('正在写入机器', 0.45);
          param([1, 0x33, 0], [track, code]);
          await sleep(650);
          io.stage('读回核对', 0.5);
          if ((await readParam([1, 0x10 + track, 0x3c]))[0] !== code) throw new Error('真机未切换轨型');
          var current = await io.read(0.5, 0.99, '读回核对');
          if (current.patternType(track, 0) !== args.type) throw new Error('工程中的轨型读回与修改不同');
          cacheImage(project, current);
          changed('trackType', { src: 'machine', track: track });
          io.report('已写入并核对');
          return true;
        });
      });
    },
    toggleMixer: function () {
      need();
      if (model.busy || model.recording || model.sampling) throw new Error('请先结束当前操作');
      return queue(function () { return setDeviceMode(model.mode === 1 ? 0 : 1); });
    },
    fxPage: currentFxPage,
    effectPanelTarget: function () { return effects.panelTarget(mixer.selected); },
    currentEffect: effects.current,
    readEffect: function (args) {
      return queue(async function () {
        var project = model.project;
        if (!projectKnown) throw new Error('正在读取真机的工程编号');
        var result = await effects.get(args);
        if (!projectKnown || model.project !== project) throw new Error('工程已切换，请重新读取效果');
        return result;
      });
    },
    setEffect: function (args) {
      var project = model.project;
      return queue(function () {
        function checkProject() {
          if (!projectKnown || model.project !== project) throw new Error('工程已切换，请重新选择效果');
          if (model.recording || model.recordPending || model.sampling) throw new Error('结束录音或采样后再换效果');
        }
        checkProject();
        return effects.set(args, checkProject);
      });
    },
    clearEffect: function () {
      var project = model.project;
      return queue(async function () {
        if (!projectKnown || model.mode !== 0 || model.recording || model.recordPending || model.sampling) {
          throw new Error('请在音序模式下结束录音和采样，再清除效果');
        }
        var position = await readParam([1, 0x10, 0x1E]);
        if (position.length !== 1 || position[0] > 1) throw new Error('未读到 MASTER / SINGLE 开关');
        var target = position[0] === 0 ? { scope: 'master' } : { scope: 'single', track: (await readParam([1, 0x10, 0x27]))[0] };
        var result = await effects.clear(target, function () {
          if (!projectKnown || model.project !== project || model.mode !== 0 ||
              model.masterFx !== (target.scope === 'master') || target.track != null && target.track !== model.selectedTrack) {
            throw new Error('效果范围已切换，请重试');
          }
        });
        if (result.changed.length) emit('fx-clear');
        return result;
      });
    },
    fxStripTarget: function (strip, assigned, editPage) {
      var page = editPage ?? currentFxPage();
      if (page == null) return null;
      var momentary = strip > 0 && page === 0 && !assigned;
      var firstCC = momentary ? 104 : model.mode === 1 ? (mixer.selected === 2 ? 110 : 113) : model.masterFx ? 102 : 107;
      return { track: model.selectedTrack, master: model.masterFx, scope: model.mode === 1 ? mixer.controls[mixer.selected].cc : model.masterFx ? 'master' : 'single', cc: firstCC + strip, momentary: momentary };
    },
    selectSamplerKey: function (args) {
      var key = clamp(args.key, 0, 6);
      if (args.verify) {
        var project = args.project ?? model.project;
        return queue(async function () {
          needDuplex();
          if (!projectKnown || model.project !== project || model.busy || model.sampling) throw new Error('请先同步当前工程并结束采样');
          var address = [1, 0x10, 0x28];
          param(address, [key]);
          await sleep(65);
          if ((await readParam(address))[0] !== key || model.project !== project) throw new Error('真机未选中目标琴键');
          return { key };
        });
      }
      model.samplerKey = key;
      if (sendOr(args)) param([1, 0x10, 0x28], [key]);
      changed('samplerKey', { src: 'page' });
    },
    setSamplerMute: function (args) {
      var key = clamp(args.key, 0, SAMPLER_NOTES.length - 1), bit = 1 << key, on = !!args.on, project = model.project;
      if (!sendProjectEdit(args)) {
        var mask = P().samplerMuteMask ?? 0;
        P().samplerMuteMask = on ? mask | bit : mask & ~bit;
        changed('samplerMute', { src: 'page', track: 10, key: key });
        return { key: key, muted: on };
      }
      return queue(async function () {
        if (!projectKnown || model.project !== project) throw new Error('请先同步当前工程');
        var current = await readParam(SAMPLER_MUTE);
        if (model.project !== project) throw new Error('工程已经切换');
        if (current.length !== 1) throw new Error('未读取采样静音状态');
        var mask = on ? current[0] | bit : current[0] & ~bit;
        if (mask !== current[0]) {
          param(SAMPLER_MUTE, [mask]);
          await sleep(65);
          if ((await readParam(SAMPLER_MUTE))[0] !== mask) throw new Error('真机未切换采样静音');
          if (model.project !== project) throw new Error('工程已经切换');
        }
        return { key: key, muted: on };
      });
    },
    readTrackSound: async function (args) {
      need();
      var t = args.track;
      if (isDrumKit(t)) return ST.readDrumKitSound(args);
      var key = t === 10 ? clamp(args.key ?? model.samplerKey, 0, 6) : t;
      if (model.busy) throw new Error('请等工程同步完成');
      if (!projectKnown) await readParam([1, 0x10, 0x15]);
      var project = model.project, slots = t === 10 ? model.samplerSounds : null;
      if (args.project != null && args.project !== project) throw new Error('工程已切换，请重新读取');
      var previous = slots ? slots[key] : model.tracks[t].sound, offset = slots ? 0x44 : 0x33;
      var reads = [readParam([1, 0x10 + key, offset]), readParam([1, 0x10 + key, offset + 2])];
      if (slots) reads.push(readParam([0x41, (key << 4) | 0x0A, 8]).catch(function () { return []; }));
      var [numbers, packed, playback] = await Promise.all(reads);
      if (numbers.length !== 2) throw new Error('未收到轨道音色编号');
      if (model.project !== project) throw new Error('工程已切换，请重新读取');
      var latest = slots ? slots[key] : model.tracks[t].sound;
      if (latest && latest !== previous && (latest.bank !== numbers[0] || latest.program !== numbers[1])) return latest;
      var sound = { bank: numbers[0], program: numbers[1], name: window.decodeSeqtrakText(packed) };
      if (slots) {
        sound.playbackMode = playback[0];
        slots[key] = sound;
      } else model.tracks[t].sound = sound;
      var unchanged = !latest || latest.bank === sound.bank && latest.program === sound.program;
      changed('sound', { src: 'machine', track: t, unchanged });
      return sound;
    },
    setSamplerPlaybackMode: function (args) {
      var project = model.project, key = clamp(args.key, 0, 6), value = args.value;
      return queue(async function () {
        needDuplex();
        if (value !== 0 && value !== 1) throw new Error('请选择采样播放方式');
        if (model.project !== project) throw new Error('工程已切换');
        return writeSamplerPlaybackMode(key, value);
      });
    },
    setSamplerEdit: function (args) {
      return editSamplerKey(args, samplerTrim);
    },
    setSamplerTone: function (args) {
      return editSamplerKey(args, samplerTone);
    },
    readSamplerKey: function ({ key, project = model.project }) {
      return queue(async function () {
        needDuplex();
        if (!projectKnown || model.project !== project || model.busy || model.sampling) throw new Error('请先同步当前工程并结束采样');
        var sound = await ST.readTrackSound({ track: 10, key, project });
        var trim = await samplerTrim.read(key);
        var tone = trim.endFrame > 0 ? await samplerTone.read(key) : null;
        if (model.project !== project) throw new Error('工程已切换，请重新读取琴键');
        return { sound, trim, tone };
      });
    },
    saveTrackSound: function ({ track = model.selectedTrack, project = model.project } = {}) {
      return queue(async function () {
        requireStoppedProject(project);
        if (!Number.isInteger(track) || track < 0 || track > 9 || isDrumKit(track)) throw new Error('请选择普通鼓轨或合成器轨');
        if ((await readParam(PANEL_TRACK))[0] !== track) {
          param(PANEL_TRACK, [track]);
          await sleep(65);
          if ((await readParam(PANEL_TRACK))[0] !== track) throw new Error('真机未选中目标轨');
        }
        requireStoppedProject(project);
        var before = await ST.readTrackSound({ track });
        var receipt = await panelCommand(function () { param([1, 0x32, 1], [track]); }, [1, 0x32, 3],
          function (data) { return data.length === 6; });
        await sleep(500);
        requireStoppedProject(project);
        var after = await ST.readTrackSound({ track });
        if (after.bank !== receipt[4] || after.program !== receipt[5] || !after.name ||
            after.bank === before.bank && after.program === before.program) {
          throw new Error('真机未读回另存后的新音色');
        }
        return { track: track, ...after };
      });
    },
    changeSound: async function (args) {
      if (auditionInProgress) throw new Error('请等素材试听完成再更换音色');
      var t = clamp(args.track, 0, 10), b = clamp(args.bank, 0, 47), pg = clamp(args.program, 0, 127);
      if (isDrumKit(t)) throw new Error('DrumKit 请按琴键选择音色');
      var channel = t === 10 ? clamp(args.key ?? model.samplerKey, 0, 6) : t;
      if (t === 10 && (b > 11 || b === 11 && pg > 71)) throw new Error('采样编号超出范围');
      if (sendOr(args)) {
        if (model.busy) throw new Error('请等工程同步完成');
        await loadTrackPreset(t, channel, b, pg);
        if (t === 10) { samplerTrim.refresh(channel); samplerTone.refresh(channel); }
      } else {
        if (t === 10) model.samplerSounds[channel] = { bank: b, program: pg };
        else model.tracks[t].sound = { bank: b, program: pg };
        changed('sound', { src: 'page', track: t });
      }
      return Object.assign({ track: t }, t === 10 ? model.samplerSounds[channel] : model.tracks[t].sound);
    },
    switchProject: async function (args) {
      if (model.busy || auditionInProgress) throw new Error('请等同步或试听完成再切换');
      var p = clamp(args.project, 0, 7);
      if (sendOr(args)) {
        await selectDeviceProject(p);
      } else if (model.project !== p) {
        model.samplerSounds = [];
        model.tracks.forEach(function (tr) { tr.sound = null; });
        model.project = p;
        model.stepPage = 0;
        changed('project', { src: 'page' });
      }
      scheduleFlush();
      return { project: p };
    },
    readProjectSynth: function (args) {
      var specified = args?.project != null;
      var proj = specified ? clamp(args.project, 0, 7) : model.project;
      const track = args?.track, pattern = args?.pattern;
      if (projectKnown && proj === model.project && track >= 7 && track < TRACKS.length && isNote(track) && pattern === curPat(track)) {
        return ensurePatternContent(track, pattern, true).then(() => ({
          project: proj, drumLoaded: P().drumLoaded, segments: [{ track, pattern, type: trackType(track),
            length: P().len[track][pattern], notes: P().notes[track][pattern] }]
        }));
      }
      var discard = args?.discardDrafts ? args.drafts?.notes ?? new Map(pending[proj]) : null, targetPanel = panelReadback;
      var discardRanges = args?.discardDrafts || args?.discardRangeConflicts ? args.drafts?.ranges ?? manualRanges(proj) : null;
      return queue(async function () {
        if (args?.idleOnly && (!midi.isDuplex() || !projectKnown || !model.transportKnown || model.busy || model.playing || model.synthPadHeld ||
            model.recording || model.recordPending || model.sampling || pendingCount() && !heldSlots.has(proj))) return { deferred: true };
        need();
        if (!specified && (!projectKnown || proj !== model.project)) throw new Error('请重新确认机器上的工程编号');
        if (args?.idleOnly && midiInputPort() === 'bluetooth' && !await ST.readWifiStatus()) return { wirelessUnavailable: true };
        var io = projectIO(proj, '读取工程', args?.idleOnly ? null : 'sequence');
        return io.run(async function () {
          var img = await io.read(0.01, 0.99);
          if (targetPanel !== panelReadback || (discard || discardRanges) && proj !== model.project) {
            throw new Error(discard || discardRanges ? '工程或连接已切换，已保留未写草稿' : '工程或连接已切换，请重新读取');
          }
          var adopted = [], replacements = [], rangeReplacements = [];
          if (discard) for (var [key, version] of discard) {
            if (pending[proj].get(key) !== version) continue;
            var [track, pattern] = key.split(':').map(Number);
            if (!img.readNotePattern(track, pattern) && !img.readDrumPattern(track, pattern)) {
              throw new Error('未完整读回目标 Pattern，草稿仍保留');
            }
            replacements.push({ key, track, pattern });
          }
          if (discardRanges) for (var [key, draft] of discardRanges) {
            if (rangeDrafts[proj].get(key) !== draft) continue;
            var [track, pattern] = key.split(':').map(Number), steps = {};
            for (var [step, edit] of Object.entries(draft.steps)) {
              if (args.discardDrafts || edit.conflict) adopted.push({ track: track, pattern: pattern, step: +step });
              else steps[step] = edit;
            }
            if (Object.keys(steps).length === Object.keys(draft.steps).length) continue;
            if (!readRangePattern(img, track, pattern, draft.type)) throw new Error('未完整读回目标 Pattern，草稿仍保留');
            rangeReplacements.push([key, { ...draft, steps }]);
          }
          for (var [key, draft] of rangeReplacements) {
            if (Object.keys(draft.steps).length) rangeDrafts[proj].set(key, draft);
            else rangeDrafts[proj].delete(key);
          }
          for (var replacement of replacements) {
            pending[proj].delete(replacement.key);
            pianoDrafts[proj].delete(replacement.key);
            model.projects[proj].notes[replacement.track][replacement.pattern] = null;
            adopted.push({ track: replacement.track, pattern: replacement.pattern });
          }
          if (!pending[proj].size && !rangeDrafts[proj].size) heldSlots.delete(proj);
          var segs = cacheImage(proj, img);
          io.report(model.projects[proj].drumLoaded ? '已读取工程音序' : '已读取已知格式的音序');
          changed('synth', { src: 'machine' });
          var song = model.projects[proj].song;
          return { project: proj, segments: segs, drumLoaded: model.projects[proj].drumLoaded, song: song, adopted: adopted };
        });
      });
    },
    readContentCatalog: function () { return readLibrary('读取素材目录', transfer.readCatalog); },
    readSampleStorage: async function () {
      needDuplex();
      var slots = await readParam([1, 0x10, 0x0B]);
      if (slots.length !== 2) throw new Error('未收到真机剩余采样槽数量');
      return { freeSampleSlots: (slots[0] << 7) | slots[1] };
    },
    exportElement: function (args) {
      return readLibrary('导出采样设置', function (label) { return transfer.backupAsset(args.number, label, 0.01, 0.99); });
    },
    exportSound: function (args) {
      return readLibrary('导出音色', function (label) { return transfer.backupAsset(args.number, label, 0.01, 0.99, 3); });
    },
    deleteSamples: function ({ samples, dryRun }) {
      var project = model.project;
      return readLibrary(dryRun ? '检查采样引用' : '删除采样', async function (label) {
        if (!ST.hasUsbMidi()) throw new Error('请用 USB 连接真机后再清理采样');
        requireStoppedProject(project);
        await requireIdleContentMode();
        var results = await transfer.deleteSamples(samples, label, dryRun, function () { requireStoppedProject(project); });
        if (!dryRun) emit('samplesRemoved', { samples: results.filter(function (row) { return row.status === 'deleted' || row.status === 'absent'; }) });
        return { verified: results.every(function (row) { return row.status === 'deleted' || row.status === 'absent'; }), results: results };
      });
    },
    hasUsbMidi: function () {
      return connection.capabilities().midi === 'usb';
    },
    importSampleWav: function (bytes, name) {
      var sample = window.SeqtrakWavImport.build(bytes, name);
      return readLibrary('导入采样', function (label) {
        if (!ST.hasUsbMidi()) throw new Error('在设备连接里选择 SEQTRAK 的 USB 输入和输出后可导入 WAV');
        return window.SeqtrakWavImport.upload(sample,
          function (blocks) { return transfer.writeAsset(blocks, label, 0.01, 0.82); },
          function (number) { return transfer.backupAsset(number, label, 0.82, 0.99, 4, { reopenIfMissing: true }); });
      });
    },
    assignImportedSample: function ({ number, waveform, frames, key, project }) {
      return queue(async function () {
        requireStoppedProject(project);
        var sound = await ST.changeSound({ track: 10, key: key, bank: number >> 7, program: number & 127 });
        requireStoppedProject(project);
        // Bank/Program and the playable oscillator can refer to different files.
        // Use the ID returned by the instrument after importing the waveform.
        var oscillator = (key << 4) | 0x0A, address = [0x41, oscillator, 3], index = waveform - 8192;
        var [high, low] = await readParam(address);
        if (high * 128 + low !== index) {
          requireStoppedProject(project);
          param(address, [index >> 7, index & 127]);
          await sleep(100);
          [high, low] = await readParam(address);
          if (high * 128 + low !== index) throw new Error('琴键未读回导入的采样波形');
        }
        var trim = await samplerTrim.read(key);
        requireStoppedProject(project);
        // The device reserves the final block and aligns the reported endpoint.
        if (trim.startFrame !== 0 || !trim.endFrame || trim.endFrame < frames - 17 || trim.endFrame > frames + 15) {
          throw new Error('琴键已分配采样，但读回的播放范围不正确');
        }
        // A new WAV plays through on a short tap. The default Trigger envelope
        // otherwise fades at the start of longer samples.
        if (sound.playbackMode !== 0) await writeSamplerPlaybackMode(key, 0);
        requireStoppedProject(project);
        var tone = await samplerTone.write(key, 'decayTime', 127);
        return { ...sound, waveform: waveform, startFrame: trim.startFrame, endFrame: trim.endFrame,
          playbackMode: 0, decayTime: tone.decayTime };
      });
    },
    importSoundSyx: function (bytes) {
      var sound = window.SeqtrakSoundImport.build(bytes);
      return readLibrary('导入音色', function (label) {
        if (!ST.hasUsbMidi()) throw new Error('在设备连接里选择 SEQTRAK 的 USB 输入和输出后可导入音色');
        return window.SeqtrakSoundImport.upload(sound,
          function (blocks) { return transfer.writeAsset(blocks, label, 0.01, 0.82); },
          function (number) { return transfer.backupAsset(number, label, 0.82, 0.99, 3); });
      });
    },
    backupProjects: function (args) {
      return queue(async function () {
        need();
        if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('停播后再备份工程');
        var slot = args?.project;
        if (slot != null && (!Number.isInteger(slot) || slot < 0 || slot > 7)) throw new Error('请选择有效的工程槽');
        var label = '备份工程';
        progress(label, 0.01, '读取真机…');
        try {
          var projects = slot == null ? await transfer.backupProjects(label, 0.01, 0.99) : [await transfer.backup(slot, label, 0.01, 0.99)];
          progress(label, 1, '完成');
          return projects.map(function (image) { return image.blocks; });
        } catch (error) {
          progress(label, 1, '失败');
          throw error;
        }
      });
    },
    backupProjectOverWifi: function (download) {
      return readLibrary('Wi-Fi 备份', function () { return withWifiProjectRead(download); });
    },
    transferAssetOverWifi: function (operation, label) {
      return readLibrary(label, function () { return withWifiContent(operation); });
    },
    configureWifi: function (network, password, confirmConnection) {
      if (!/^[\x20-\x7e]{1,32}$/.test(network) || !/^[\x20-\x7e]{8,63}$/.test(password)) {
        throw new Error('请使用 2.4 GHz WPA/WPA2 网络。网络名限 32 个英数或半角符号，密码为 8–63 位');
      }
      var ssid = Array.from(new TextEncoder().encode(network.padEnd(32, '\0')));
      var key = Array.from(new TextEncoder().encode(password.padEnd(64, '\0')));
      return readLibrary('连接 Wi-Fi', async function () {
        needDuplex();
        if (ST.hasUsbMidi()) throw new Error('请先选中 SEQTRAK 的蓝牙 MIDI 输入和输出');
        var settings = [
          [[0, 0x61, 2], [0]],
          [[0, 0x60, 1], [0]],
          [[0, 0, 0x16], [0]],
          [[0, 0x60, 0], [0]], // Client mode
          [[0, 0x61, 0], [4]], // WPA/WPA2 in the Yamaha desktop companion
          [[0, 0x61, 0x10], ssid],
          [[0, 0x61, 0x30], key]
        ];
        for (var [address, value] of settings) {
          param(address, value, true);
          await sleep(240);
        }
        key.fill(0);
        var saved = await readParam([0, 0x61, 0x10]);
        if (saved.length !== ssid.length || !saved.every(function (value, index) { return ssid[index] === value; })) {
          throw new Error('真机未保存 Wi-Fi 网络名');
        }
        await startWifiClient();
        return withWifiContent(confirmConnection, false);
      });
    },
    saveTemporaryProject: function ({ project = model.project } = {}) {
      return queue(async function () {
        if (!model.transportKnown || model.busy) throw new Error('请先同步当前工程状态');
        requireStoppedProject(project);
        await panelCommand(function () { param([1, 0x10, 0x26], [1]); }, [1, 0x10, 0x2E],
          function (data) { return data.length === 1 && data[0] === 5; });
        await sleep(650); // The confirmation flash suspends editing on the instrument.
        requireStoppedProject(project);
        return { project: project };
      });
    },
    restoreTemporaryProject: function ({ project = model.project } = {}) {
      var label = '恢复真机暂存';
      return queue(async function () {
        if (!model.transportKnown || model.busy) throw new Error('请先同步当前工程状态');
        requireStoppedProject(project);
        var io = projectIO(project, label);
        return io.run(async function () {
          io.stage('等待真机恢复…', 0.01);
          await panelCommand(function () {
            tx([0xB0, 0, 64]); tx([0xB0, 32, 0]); tx([0xC0, 8]);
          }, [1, 0x10, 0x2E], function (data) { return data.length === 1 && data[0] === 5; });
          await sleep(850);
          requireStoppedProject(project);
          P().drumLoaded = P().synthLoaded = false;
          P().song = null;
          panelReadback.contents.clear();
          changed('projectRestored', { src: 'machine' });
          cacheImage(project, await io.read(0.44, 0.99, '读回核对'));
          refreshAfterTransfer = true;
          changed('synth', { src: 'machine' });
          changed('song', { src: 'machine' });
          return { project: project };
        });
      });
    },
    readWifiAddress: readWifiAddress,
    readWifiStatus: async function () {
      if ((await readParam([0, 0, 0x16]))[0] !== 1) return null;
      if ((await readParam([0, 0x60, 0]))[0] !== 0) return null;
      var address = await readWifiAddress(0);
      if (!address || address === '0.0.0.0') return null;
      var name = await readParam([0, 0x61, 0x10]);
      return { address: address, network: new TextDecoder().decode(Uint8Array.from(name)).split('\0', 1)[0] };
    },
    restoreArchivedProject: function (args) {
      var project = args.project, source = args.image, label = '恢复工程 ' + (project + 1);
      return queue(async function () {
        needDuplex();
        if (!Number.isInteger(project) || project < 0 || project > 7) throw new Error('请选择目标工程槽');
        if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('停播后再恢复工程');
        if (pending[project].size || rangeDrafts[project].size) throw new Error('目标工程有待写入的音序，请先同步');
        progress(label, 0.01, '读取目标工程…');
        try {
          var result, expected = source, previous;
          if (args.overWifi) {
            var wireless = await args.overWifi(
              async function (frames) {
                await args.onBackup?.(frames);
                progress(label, 0.32, '通过 Wi-Fi 写入并读回…');
              },
              function (write) {
                if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('停播后再恢复工程');
                return withWifiContent(write);
              }
            );
            result = wireless.readback;
            expected = wireless.expected;
          } else {
            previous = await transfer.backup(project, label, 0.01, 0.31);
            var oldElement = previous.hasExtendedAssets() ? null : previous.elementReference();
            var element = source.hasExtendedAssets() ? null : source.elementReference();
            if (oldElement && (!element || !oldElement.every(function (byte, i) { return byte === element[i]; }))) {
              await transfer.verifyElement(oldElement, label, 0.31);
            }
            expected = await transfer.restore(source, label, 0.32, 0.65, project, async function () {
              await args.onBackup?.(previous.blocks);
              if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播后再恢复工程');
              progress(label, 0.32, '写入机器…');
            }, { allowAssetImport: true, reuseAssetsFrom: previous }) || source;
            result = await transfer.backup(project, label, 0.65, 0.81);
          }
          var waveRepairs = [], verified = expected.matchesRestored(result, waveRepairs);
          // Switching track type can leave a voice field behind when the active slot reloads.
          // Apply the image after that reload to write the original settings for the new type.
          if (!verified && previous && model.project === project && P().types.slice(0, 7).some(function (_, track) {
            return previous.patternType(track, 0) !== expected.patternType(track, 0);
          })) {
            if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播后恢复工程');
            progress(label, 0.65, '写入重新载入后的音色设置…');
            await transfer.restore(expected, label, 0.65, 0.82, project, null, { reuseAssetsFrom: result });
            result = await transfer.backup(project, label, 0.82, 0.99);
            waveRepairs.length = 0;
            verified = expected.matchesRestored(result, waveRepairs);
          }
          // The wireless readback can retain a subset of the same inactive element changes.
          for (var passes = args.overWifi ? 2 : 1; verified && waveRepairs.length && passes > 0; passes--) {
            if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播后恢复工程');
            progress(label, 0.82, '恢复未启用元素的波形设置…');
            var selectedProject = model.project;
            try {
              if (selectedProject !== project) await selectDeviceProject(project);
              for (var repair of waveRepairs) {
                var elementTrack = (repair.element << 4) | repair.track;
                param([0x41, elementTrack, 1], [0], true);
                await sleep(90);
                param([0x41, elementTrack, 3], [0, 1], true);
                await sleep(90);
              }
            } finally {
              if (selectedProject !== project) await selectDeviceProject(selectedProject);
            }
            if (args.overWifi) result = await withWifiProjectRead(args.readBackOverWifi);
            else result = await transfer.backup(project, label, 0.84, 0.99);
            waveRepairs.length = 0;
            verified = expected.matchesRestored(result, passes > 1 ? waveRepairs : undefined);
          }
          if (!verified) {
            throw new Error('工程或素材读回与备份不一致，请用覆盖前的备份恢复');
          }
          var restored = projectStore.emptyProject();
          // Edits made while the archive was transferring still belong to the local draft.
          for (var [key, notes] of pending[project]) {
            var [track, pattern] = key.split(':').map(Number);
            restored.notes[track][pattern] = notes;
            restored.len[track][pattern] = model.projects[project].len[track][pattern];
            heldSlots.add(project);
          }
          model.projects[project] = restored;
          knownLengths[project].clear();
          cacheImage(project, result);
          if (model.project === project) {
            model.samplerSounds = [];
            samplerTrim.reset();
            samplerTone.reset();
            model.patternCount = null;
            model.tracks.forEach(function (tr) { tr.sound = null; });
            effects.reset();
            refreshAfterTransfer = true;
          }
          progress(label, 1, '完成');
          changed('synth', { src: 'machine' });
          return { project: project, bytes: result.length };
        } catch (error) {
          progress(label, 1, '失败');
          throw error;
        }
      });
    },
    captureSongScene: function () {
      return {
        length: 0, patterns: model.tracks.map(function (t) { return t.pattern; }),
        muted: model.tracks.map(function (t) { return t.muted; }), flags: 0,
        samplerMuteMask: P().samplerMuteMask ?? 0,
        drumKitMuteMasks: P().kitMutes.slice(0, 7).map(function (keys) {
          return keys.reduce(function (mask, on, key) { return mask | (on ? 1 << key : 0); }, 0);
        })
      };
    },
    generateSongScenes: function ({ bars = 16, source } = {}) {
      if (model.busy || model.recording || model.recordPending || model.sampling) throw new Error('请先结束当前操作');
      if (midi.isConnected() && !projectKnown) throw new Error('请先读取机器工程');
      return window.SeqtrakArrangementWorkflow.build(P(), source ?? ST.captureSongScene(), bars,
        model.samplerSounds[model.samplerKey] ? model.samplerKey : null);
    },
    readSong: function () {
      const session = panelReadback;
      return queue(async function () {
        if (session !== panelReadback) throw new Error('工程或连接已切换');
        need();
        if (!projectKnown) throw new Error('正在读取机器上的工程编号');
        var project = model.project, song = await readSongRows(project);
        if (session !== panelReadback) throw new Error('工程或连接已切换');
        P().song = song;
        changed('song', { src: 'machine' });
        return { project: project, song: song };
      });
    },
    writeProjectDraft: function ({ project, patterns, song, dryRun }) {
      var targetPanel = panelReadback, label = dryRun ? '检查编曲草稿' : '写入编曲草稿';
      return queue(async function () {
        requireStoppedProject(project);
        var io = projectIO(project, label, song && !patterns.length ? 'arrangement' : 'sequence');
        return io.run(async function () {
          io.stage('检查真机状态', 0.01);
          await requireIdleContentMode();
          var image = await io.read(0.01, 0.43, dryRun ? '正在读取工程' : '写入前读取');
          io.stage('正在合并草稿', 0.43);
          if (targetPanel !== panelReadback) throw new Error('连接已变化，请重新确认草稿');
          requireStoppedProject(project);
          var ranges = window.SeqtrakPatternSteps;
          var edited = patterns.map(function ({ track, pattern, steps, notes, length, replace }) {
            var type = image.patternType(track, pattern), current = readRangePattern(image, track, pattern, type);
            var previousLength = image.patternLength(track, pattern);
            var name = TRACKS[track].name + ' Pattern ' + 'ABCDEF'[pattern];
            if (!current || previousLength < 1 || previousLength > 128 || (type === 'drum') !== !!steps) {
              throw new Error(name + ' 的轨型或长度不匹配');
            }
            length = length ?? previousLength;
            var target = steps || notes;
            if (target.some(function (row) { return row.step < 0 || row.step >= length; })) throw new Error(name + ' 有格子超出长度 ' + length);
            var keys = type === 'drumkit' ? DRUMKIT_NOTES : type === 'sampler' ? SAMPLER_NOTES : null;
            if (keys && notes.some(function (note) { return !keys.includes(note.note); })) {
              throw new Error(name + ' 只能使用这条轨的 7 个琴键');
            }
            var before = ranges.snapshot(type, current, 0, 128), merged;
            if (steps) {
              merged = replace ? { steps: {}, details: {} } : ranges.snapshot(type, current, 0, 128);
              for (var { step, vel, detail } of steps) {
                merged.steps[step] = vel;
                merged.details[step] = { microTiming: window.SeqtrakProjectImage.nativeDrumTiming, substep: 0, probability: 0,
                  ...current.details[step], ...detail };
              }
            } else {
              merged = { notes: replace ? notes : ranges.mergeNotes(current.notes, notes) };
            }
            var after = ranges.snapshot(type, merged, 0, 128);
            var changed = previousLength !== length || JSON.stringify(before) !== JSON.stringify(after);
            if (changed) {
              if (steps) image.writeDrumRange(track, pattern, 0, 128, merged);
              else {
                var segment = image.seg(track, pattern, type === 'drumkit' ? 'DTrk' : 'NTrk');
                var end = merged.notes.reduce(function (max, note) { return Math.max(max, note.step + 1); }, length);
                image.writeSeg(segment, merged.notes, end);
              }
              image.writePatternLength(track, pattern, length);
            }
            return { track: track, pattern: pattern, type: type, previousLength: previousLength, length: length,
              events: steps ? Object.keys(after.steps).length : after.notes.length, changed: changed, after: after };
          });
          var scenes = [], expectedSong = song && song.scenes.map(normalizeScene);
          if (song) {
            var existing = image.readSong()?.map(normalizeScene);
            if (!existing) throw new Error('当前工程的编排格式尚未支持');
            var serialized = JSON.stringify(expectedSong), current = JSON.stringify(existing);
            if (current !== serialized && current !== JSON.stringify(song.base.map(normalizeScene))) {
              throw new Error('真机上的编排已变化，请重新读取再提交草稿');
            }
            scenes = Array.from({ length: Math.max(existing.length, expectedSong.length) }, function (_, i) {
              return { scene: i + 1, changed: JSON.stringify(existing[i]) !== JSON.stringify(expectedSong[i]) };
            });
            if (current !== serialized) image.writeSong(expectedSong);
          }
          var hasChanges = edited.concat(scenes).some(function (row) { return row.changed; });
          var actual = image, warning;
          if (!dryRun && hasChanges) {
            ({ image: actual, warning } = await io.write(image, 0.43, 0.76, function () { requireStoppedProject(project); }));
          }
          var actualSong = song && actual?.readSong();
          var patternReport = edited.map(function ({ track, pattern, after, changed: changedHere, ...row }) {
            var report = { track: track + 1, pattern: pattern + 1, ...row, status: 'unconfirmed' };
            if (dryRun) return { ...report, status: changedHere ? 'would_write' : 'unchanged' };
            if (!actual) return report;
            var content = actual.patternType(track, pattern) === row.type && readRangePattern(actual, track, pattern, row.type);
            var length = actual.patternLength(track, pattern);
            if (content && length === row.length &&
                JSON.stringify(ranges.snapshot(row.type, content, 0, 128)) === JSON.stringify(after)) {
              return { ...report, status: changedHere ? 'verified' : 'unchanged' };
            }
            return { ...report, status: 'differs', actualLength: length, differingSteps: content ?
              Array.from({ length: 128 }, function (_, step) { return step; }).filter(function (step) {
                return JSON.stringify(ranges.snapshot(row.type, content, step, step + 1)) !==
                  JSON.stringify(ranges.snapshot(row.type, after, step, step + 1));
              }).map(function (step) { return step + 1; }) : undefined };
          });
          var sceneReport = Array.from({ length: Math.max(scenes.length, actualSong?.length ?? 0) }, function (_, i) {
            var changedHere = scenes[i]?.changed;
            var status = 'unconfirmed';
            if (dryRun) status = changedHere ? 'would_write' : 'unchanged';
            else if (actualSong) status = JSON.stringify(actualSong[i]) !== JSON.stringify(expectedSong[i]) ?
              'differs' : changedHere ? 'verified' : 'unchanged';
            return { scene: i + 1, status: status };
          });
          if (!dryRun && actual && targetPanel === panelReadback && project === model.project) {
            cacheImage(project, actual);
            changed('synth', { src: 'machine' });
          }
          var verified = !dryRun && patternReport.concat(sceneReport).every(function (row) {
            return row.status === 'verified' || row.status === 'unchanged';
          });
          io.report(dryRun ? '草稿检查完成' : verified ? (hasChanges ? '已写入并核对' : '真机内容已一致') : '写入待确认',
            verified ? undefined : warning || (dryRun ? undefined : '部分 Pattern 或段落读回与草稿不同'), !dryRun && !verified);
          return { project: project + 1, verified: verified, dry_run: dryRun, patterns: patternReport, scenes: sceneReport, warning: warning };
        });
      });
    },
    writeSong: function (args) {
      var proj = args.project ?? model.project, scenes = structuredClone(args.scenes);
      var base = args.base && structuredClone(args.base.map(normalizeScene)), expected = base && JSON.stringify(base);
      return queue(async function () {
        need();
        if (!projectKnown || proj !== model.project) throw new Error('工程已经切换，请重新读取');
        if (model.playing || model.recording || model.recordPending) throw new Error('停播后再写入编排');
        if (!Array.isArray(scenes) || scenes.length > 16 || scenes.some(function (row) {
          return !row || !Number.isInteger(row.length) || row.length < 0 || row.length > 255 ||
            !Array.isArray(row.patterns) || row.patterns.length !== TRACKS.length ||
            row.patterns.some(function (p) { return !Number.isInteger(p) || p < 0 || p > 5; }) ||
            !Array.isArray(row.muted) || row.muted.length !== TRACKS.length ||
            row.muted.some(function (m) { return typeof m !== 'boolean'; }) ||
            !Number.isInteger(row.flags) || row.flags < 0 || row.flags > 255 ||
            row.samplerMuteMask != null && (!Number.isInteger(row.samplerMuteMask) || row.samplerMuteMask < 0 || row.samplerMuteMask > 127) ||
            row.drumKitMuteMasks != null && (!Array.isArray(row.drumKitMuteMasks) || row.drumKitMuteMasks.length !== 7 ||
              row.drumKitMuteMasks.some(function (mask) { return !Number.isInteger(mask) || mask < 0 || mask > 127; }));
        })) throw new Error('编排数据超出真机支持范围');
        scenes = scenes.map(normalizeScene);
        var io = projectIO(proj, '写入编排', 'arrangement');
        return io.run(async function () {
          const target = JSON.stringify(scenes), edits = sceneClipEdits(base, scenes);
          if (edits) {
            // Use the last device song for untouched rows. Unobserved structure needs a fresh table.
            const observed = new Map(), toWrite = new Map();
            let rows = P().song, readable = true;
            const readAll = !rows || !edits.size;
            try {
              if (readAll) rows = await readSongRows(proj);
              if (rows.length !== base.length || !edits.size && JSON.stringify(rows) !== target) throw new Error('真机上的编排已变化，请先从机器读取');
              for (const [index, commands] of edits) {
                const row = readAll ? rows[index] : await readSongRow(index);
                observed.set(index, row);
                if (JSON.stringify(row) === JSON.stringify(scenes[index])) continue;
                if (JSON.stringify(row) !== JSON.stringify(base[index])) throw new Error('真机上的编排已变化，请先从机器读取');
                toWrite.set(index, commands);
              }
            } catch (error) {
              if (error.code !== 'MIDI_STATE_TIMEOUT') throw error;
              readable = false;
            }
            io.assertTarget();
            if (readable) {
              for (const commands of toWrite.values()) for (const edit of commands) param(edit.address, edit.data);
              let matched = 0, ignored = 0;
              for (const index of toWrite.keys()) {
                const row = await readSongRow(index);
                io.assertTarget();
                if (JSON.stringify(row) === JSON.stringify(scenes[index])) matched++;
                else if (JSON.stringify(row) === JSON.stringify(observed.get(index))) ignored++;
                observed.set(index, row);
              }
              const song = (readAll ? rows : P().song || rows).slice();
              for (const [index, row] of observed) song[index] = row;
              P().song = song.every(Boolean) ? song : null;
              if (matched === toWrite.size) {
                io.report(matched ? '已写入并核对' : '真机内容已一致');
                changed('song', { src: 'write' });
                return { project: proj, song };
              }
              if (ignored !== toWrite.size) {
                changed('song', { src: 'machine' });
                throw new Error('编排只写入了部分改动，请先从机器读取');
              }
              // A device that ignored every command may still support the project file.
            }
          }
          var image = await io.read(0.01, 0.32, '写入前读取');
          io.stage('正在合并草稿', 0.32);
          var currentSong = image.readSong();
          if (!currentSong) throw new Error('当前工程的编排格式尚未支持');
          var serialized = JSON.stringify(currentSong.map(normalizeScene));
          var needsWrite = serialized !== target, readback = currentSong;
          io.assertTarget();
          if (needsWrite) {
            if (expected && serialized !== expected) throw new Error('真机上的编排已变化，草稿仍在。请先从机器读取');
            image.writeSong(scenes);
            var result = await io.write(image, 0.32, 0.77, undefined, async function (readProject) {
              try {
                const rows = await readSongRows(proj);
                if (JSON.stringify(rows.map(normalizeScene)) === target) return rows;
              } catch (_) { io.assertTarget(); } // An unavailable scene reply can still be verified in the project file.
              return (await readProject()).readSong();
            });
            readback = result.image;
            if (!readback || JSON.stringify(readback.map(normalizeScene)) !== target) {
              var differsAt = readback && scenes.findIndex(function (scene, i) {
                return JSON.stringify(scene) !== JSON.stringify(readback[i] && normalizeScene(readback[i]));
              });
              throw new Error(result.warning || (differsAt >= 0 && readback ? '第 ' + (differsAt + 1) + ' 段读回与草稿不一致' : '真机段落总数与草稿不一致'));
            }
          }
          model.projects[proj].song = readback;
          io.report(needsWrite ? '已写入并核对' : '真机内容已一致');
          changed('song', { src: 'write' });
          return { project: proj, song: readback };
        });
      });
    },
    playPattern: function ({ project = model.project } = {}) {
      return queue(async function () {
        needDuplex();
        if (!projectKnown || !model.transportKnown || model.project !== project || model.playing ||
            model.recording || model.recordPending || model.sampling || model.busy) {
          throw new Error('请在当前工程停播后开始播放');
        }
        if (model.mode !== 0) await setDeviceMode(0);
        if (model.project !== project || model.recording || model.sampling) throw new Error('真机工程或状态已变化');
        return startDevicePlayback();
      });
    },
    playSong: function (args) {
      var proj = model.project, scene = args.scene;
      return queue(async function () {
        need();
        if (!projectKnown || proj !== model.project || args.project != null && args.project !== proj ||
            !P().song?.[scene]) throw new Error('请先读取真机编排');
        if (model.playing || model.recording || model.recordPending) throw new Error('停播后再选择起始段');
        await requireIdleContentMode();
        await setDeviceMode(2, !!args.loop);
        if (!args.loop && model.songHold) await ST.setSongHold({ on: false });
        await ST.selectSongScene({ scene: scene });
        return startDevicePlayback();
      });
    },
    selectSongScene: async function (args) {
      need();
      if (model.busy || model.mode !== 2) throw new Error('请先进入真机 Song 模式');
      var scene = args.scene, address = [0x71, 0x10, 4];
      if (!Number.isInteger(scene) || !P().song?.[scene]) throw new Error('请从编排读取机器上的段落');
      if (model.playing) {
        if (model.songHold && !model.sceneLoop) await ST.setSongHold({ on: false });
        if (model.scene === scene && model.pendingScene == null) return { pendingScene: null };
        param([0x71, 0x10, 5], [scene]);
        model.pendingScene = scene;
        changed('pendingScene', { src: 'page' });
        return { pendingScene: scene };
      }
      param(address, [scene]); await sleep(100);
      if ((await readParam(address))[0] !== scene) throw new Error('真机未选中这一段');
    },
    setSongRepeat: function (args) {
      return queue(async function () {
        need();
        if ((model.playing && (model.mode !== 2 || model.sceneLoop)) || model.recording || model.recordPending) throw new Error('请在 Song 顺播时设置整曲循环');
        await setDeviceMode(2, false);
        var address = [0x71, 0x10, 6], value = args.on ? 1 : 0;
        param(address, [value]); await sleep(120);
        if ((await readParam(address))[0] !== value) throw new Error('真机未应用整曲循环');
      });
    },
    setSongHold: async function (args) {
      need();
      if (model.busy || model.mode !== 2 || model.sceneLoop || (args.on && !model.playing)) throw new Error('请在 Song 顺播时锁定段落');
      var scene = args.scene ?? model.scene, address = [0x71, 0x10, 7], value = args.on ? 1 : 0;
      if (value && scene !== model.scene && scene !== model.pendingScene) {
        if (!Number.isInteger(scene) || !P().song?.[scene]) throw new Error('请从编排读取机器上的段落');
        param([0x71, 0x10, 5], [scene]);
        model.pendingScene = scene; changed('pendingScene', { src: 'page' });
        await sleep(65);
      }
      param(address, [value]); await sleep(120);
      if ((await readParam(address))[0] !== value) throw new Error('真机未应用单段循环');
    },
    cycleSongMode: function () {
      return queue(async function () {
        need();
        return model.mode === 2 ? setDeviceMode(model.sceneLoop ? 0 : 2, !model.sceneLoop) : setDeviceMode(2, false);
      });
    },
    setPanelMode: function ({ mode, project = model.project }) {
      return queue(async function () {
        if (!model.transportKnown || model.busy) throw new Error('请先同步当前工程状态');
        requireStoppedProject(project);
        await setDeviceMode(mode === 'mixer' ? 1 : mode === 'pattern' ? 0 : 2, mode === 'scene');
        return { mode };
      });
    },

    /* ---------- extras for the UI ---------- */
    noteOn: function (args) { var t = clamp(args.track, 0, 10); if (midi.isConnected()) tx([0x90 | t, clamp(args.note, 0, 127), clamp(args.vel || 100, 1, 127)]); },
    noteOff: function (args) { var t = clamp(args.track, 0, 10); if (midi.isConnected()) tx([0x80 | t, clamp(args.note, 0, 127), 0]); },
    isAuditioning: function () { return auditionInProgress; },
    previewSequenceRange: previewSequenceRange,
    previewDrumStep: async function ({ project = model.project, track, pattern = curPat(track), step }) {
      if (!isDrum(track)) throw new Error('请选择普通鼓轨');
      if (step >= P().len[track][pattern]) throw new Error('这一格没有鼓点');
      var [first] = await previewSequenceRange({ project, tracks: [{ track, pattern }], start: step, end: step + 1 });
      return { track, pattern, step, velocity: first.vel,
        locks: drumLocks.filter(lock => first.locks.has(lock.code)).map(lock => lock.key), restored: true };
    },
    previewNoteStep: async function ({ project = model.project, track, pattern = curPat(track), step, note, tickOffset }) {
      if (!(isNote(track) || isDrumKit(track))) throw new Error('请选择琴键轨道');
      if (step >= P().len[track][pattern]) throw new Error('这一格没有要试听的音符');
      var notes = await previewSequenceRange({ project, tracks: [{ track, pattern }], start: step, end: step + 1, note, tickOffset });
      return { track, pattern, step, notes: [...new Set(notes.map(event => event.note))] };
    },
    previewTrackSoundProblem: function (track, project = model.project) {
      if (!connection.capabilities().instrumentMidi) return '连接真机后可试听原音色';
      if (model.playing || model.recording || model.recordPending || model.sampling) return '停播并结束录音或采样后可试听原音色';
      if (!projectKnown || !model.transportKnown || model.project !== project || model.busy) return '同步当前真机工程后可试听原音色';
      if (pending[project].size || rangeDrafts[project].size) return '先处理当前工程中待写入的音序草稿';
      if (isDrumKit(track)) return '请用兼容的普通轨道试听原音色';
    },
    previewTrackSound: function ({ project, track, key, bank, program }) {
      return queue(() => withAudition(async function () {
        var problem = ST.previewTrackSoundProblem(track, project);
        if (problem) throw new Error(problem);
        var sampler = track === 10, channel = sampler ? key ?? model.samplerKey : track;
        var panel = panelReadback;
        var before = await ST.readTrackSound({ project, track, key: channel });
        if (sampler && before.bank * 128 + before.program >= 1480) throw new Error('这个琴键上有机身临时采样。请选一个其他琴键来试听');
        var frames = await readSoundBuffer(track);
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
        if (panel !== panelReadback) throw new Error('真机连接已切换');
        var changedControls = [];
        try {
          await loadTrackPreset(track, channel, bank, program);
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
          await ST.preview({ track, note: sampler ? SAMPLER_NOTES[channel] : DRUM_NOTE, ms: sampler ? 850 : 420 });
        } finally {
          if (panel !== panelReadback || model.project !== project || !midi.isDuplex()) throw new Error('试听后连接或工程已切换，请核对轨道音色和静音');
          for (var control of changedControls) param(control.address, [control.before]);
          await loadTrackPreset(track, channel, before.bank, before.program);
          cc(track, 10, pan);
          cc(track, 7, volume);
          await restoreSoundBuffer(track, frames);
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
      ST.noteOn({ track: t, note: n, vel: args.vel });
      await previewWait(args.ms || 180, args.signal);
      ST.noteOff({ track: t, note: n });
      return { note: n };
    },
    setRecording: async function (args) {
      need();
      var on = !!args.on, project = model.project, track = model.selectedTrack, address = [1, 0x10, 0x21];
      if (on && auditionInProgress) throw new Error('请等试听完成再录音');
      if (on && (model.mode !== 0 || !isNote(track))) throw new Error('在音序模式中选一条旋律轨，再开始录音');
      if (on && (model.recordPending || model.recording)) return { recording: model.recording };
      if (on && pendingCount()) throw new Error('先写入当前音序的修改，再开始录音');
      if (model.busy && !model.recordPending) throw new Error('请等待工程同步');
      var command = ++recordCommand;
      model.recordPending = on;
      changed('recording', { src: 'page' });
      try {
        if (on) await ensurePatternContent(track, curPat(track));
        if (command !== recordCommand || model.busy) return { recording: model.recording };
        if (on && (project !== model.project || track !== model.selectedTrack || model.mode !== 0)) throw new Error('录音目标已切换，请重新开始');
        param(address, [on ? 1 : 0]);
        if (!on) {
          await sleep(120);
          if (command === recordCommand && (await readParam(address))[0] !== 0) throw new Error('真机未停止录音');
          return { recording: model.recording };
        }
        var deadline = performance.now() + Math.max(5500, 240000 / model.bpm + 900);
        while (command === recordCommand && performance.now() < deadline) {
          if (model.recording) return { recording: true };
          await sleep(280);
          if (command === recordCommand && (await readParam(address))[0] === 1) return { recording: true };
        }
        if (command === recordCommand) throw new Error('真机未开始录音');
        return { recording: model.recording };
      } finally {
        if (command === recordCommand && model.recordPending) {
          model.recordPending = false; changed('recording', { src: 'page' });
        }
      }
    },
    setDeviceSetting: async function (args) {
      need();
      var spec = DEVICE_SETTINGS[args.setting];
      if (!spec || !Number.isInteger(args.value) || args.value < (spec.min ?? 0) || args.value > spec.max) throw new Error('设备设置值无效');
      if (model.busy || model.sampling) throw new Error('请等待采样或同步结束');
      var address = [0, 0, spec.offset];
      param(address, [args.value]);
      await sleep(75);
      if ((await readParam(address))[0] !== args.value) throw new Error('真机未应用' + spec.label);
      return { setting: args.setting, value: args.value };
    },
    setMidiOutput: function (args) {
      return queue(async function () {
        needDuplex();
        if (model.busy || model.sampling) throw new Error('请等待采样或同步结束');
        var port = args.port, message = args.message, on = args.on;
        var bit = MIDI_OUTPUT_BITS[message];
        if (!Object.hasOwn(MIDI_OUTPUT, port) || !(bit || message === 'systemExclusive' || message === 'channelMessages') || typeof on !== 'boolean') throw new Error('MIDI 输出选项无效');
        if (message === 'systemExclusive' && !on && port === midiInputPort()) throw new Error('Studio 用当前输入的 SysEx 读取真机。切到另一个 MIDI 输入后再关闭');
        var address = [0, 0, MIDI_OUTPUT[port] + (bit ? 1 : message === 'systemExclusive' ? 2 : 0)], value = Number(on);
        if (bit) {
          var current = (await readParam(address))[0];
          value = on ? current | bit : current & ~bit;
        }
        param(address, [value]);
        await sleep(75);
        if ((await readParam(address))[0] !== value) throw new Error('真机未更改 MIDI 输出');
        return { port: port, output: midiOutput(port) };
      });
    },
    setRecordQuantize: async function (args) {
      need();
      if (model.busy) throw new Error('请等待工程同步');
      var address = [0, 0, 0x1F], value = clamp(args.value, 0, 5);
      param(address, [value]);
      await sleep(75);
      if ((await readParam(address))[0] !== value) throw new Error('真机未应用录音量化');
      return { value: value };
    },
    setLaunchQuantize: async function (args) {
      need();
      if (model.busy) throw new Error('请等待工程同步');
      var address = [0x30, 0x40, 0x7A], value = clamp(args.value, 1, 128);
      param(address, w14(value));
      await sleep(75);
      var reply = await readParam(address);
      if (((reply[0] << 7) | reply[1]) !== value) throw new Error('真机未应用预约步数');
      return { value: value };
    },
    setMetronome: function (args) {
      var on = !!args.on, address = [0, 0, 0x25];
      if (sendOr(args)) {
        param(address, [on ? 1 : 0]);
        req(address);
      } else {
        model.metronome = on;
        changed('metronome', { src: 'page' });
      }
      return { on: on };
    },
    setOctave: function (args) {
      var track = clamp(args.track, 0, 10), value = clamp(args.value, -3, 2);
      if (!isNote(track)) throw new Error('请选择可调八度的轨道');
      var address = [0x30, 0x50 + track, 0x0C];
      if (sendProjectEdit(args)) {
        param(address, [0x40 + value]);
        req(address);
      } else {
        model.tracks[track].octave = value;
        changed('octave', { src: 'page' });
      }
      return { track: track, value: value };
    },
    setMasterVolume: function (args) { var v = clamp(args.value, 0, 127); model.masterVolume = v; changed('masterVolume', { src: 'page' }); if (sendOr(args)) param([0, 0, 0], [v]); return { value: v }; },
    setScale: async function (args) {
      var online = sendProjectEdit(args);
      var v = clamp(args.scale, 0, 7);
      if (online) {
        needDuplex();
        var address = [0x30, 0x40, 0x7E];
        param(address, [v]);
        await sleep(65);
        if ((await readParam(address))[0] !== v) throw new Error('真机未切换音阶');
      } else {
        model.scale = v;
        changed('scale', { src: 'page' });
      }
      return { scale: v };
    },
    setKey: async function (args) {
      var online = sendProjectEdit(args);
      var v = clamp(args.key, 0, 11);
      if (online) {
        needDuplex();
        var address = [0x30, 0x40, 0x7F];
        param(address, [0x40 + v]);
        await sleep(65);
        if ((await readParam(address))[0] !== 0x40 + v) throw new Error('真机未切换调性');
      } else {
        model.key = v;
        changed('key', { src: 'page' });
      }
      return { key: v };
    },
    identify: function () { need(); tx([0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7]); },
    playbackStep: playbackStep,
    sceneLength: sceneLength,
    songPlayback: function () {
      if (!model.playing || model.mode !== 2) return null;
      var step = playbackStep(true);
      var scene = panelReadback.scene ?? null, row = P().song?.[scene] ?? null;
      return { scene, row, step: row && clock.sceneStart != null && step >= clock.sceneStart ?
        (step - clock.sceneStart) % sceneLength(row) : -1 };
    },
    clockInfo: function () { return { count: clock.count, last: clock.last, startAt: clock.startAt }; },
    _internals: { ProjImage: window.SeqtrakProjectImage } // for offline tests only
  };
  window.ST = ST;
})();
