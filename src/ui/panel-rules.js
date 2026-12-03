/* Interpret panel readback without depending on the SVG or browser input gestures. */
(function () {
  'use strict';
  const ST = window.ST, UI = window.UI, M = ST.model;
  const keyboardOffsets = [null, 1, 3, null, 6, 8, 10, null, 0, 2, 4, 5, 7, 9, 11, 12];
  const sounding = ST.TRACKS.map(() => new Set());
  const firstSynth = ST.TRACKS.findIndex(track => track.type === 'synth');

  function selection() {
    const online = ST.isConnected();
    const readback = online ? ST.panelReadback() : null;
    const mode = online ? readback.mode : M.mode;
    const focus = online ? readback.track : M.selectedTrack;
    const synth = focus != null && focus >= 7;
    const drum = focus != null && ST.isDrum(focus);
    const pairedMode = mode === 0 || mode === 2;
    // A drum focus report omits the keyboard target. Keep the display fallback out of device state.
    const assumedKeyboard = online && pairedMode && drum && ST.hasCurrentProject() && readback.selection.synth == null;
    const keysTrack = assumedKeyboard ? firstSynth : drum ? readback?.selection.synth : focus;
    return {
      online, readback, mode, focus, solo: online ? readback.solo : M.solo,
      companion: pairedMode ? drum ? keysTrack : synth ? readback?.selection.drum : null : null,
      assumedKeyboard,
      keyboard: mode === 0 && M.panelInputMode === 'keyboard',
      keysTrack
    };
  }

  function stepLamp(t, s, notesAtStep, p = M.tracks[t].pattern) {
    var project = ST.project();
    if (ST.isDrumKit(t)) {
      var focusedNote = ST.DRUMKIT_NOTES[M.tracks[t].drumKitKey];
      var notes = notesAtStep || project.notes[t][p] || [];
      return notes.some(function (note) { return note.step === s && note.note === focusedNote; }) ? 'drum' : '';
    }
    if (!ST.isDrum(t)) return (notesAtStep ? notesAtStep.length : UI.hasStep(t, s)) ? 'note' : '';
    var velocity = project.drum[t][p][s];
    if (velocity == null) return '';
    // Per-step VOLUME is stored as velocity; the device lights it like other locks.
    return velocity !== 100 || UI.hasDrumLocks(project.drumDetails[t][p][s]) ? 'locked' : 'drum';
  }

  function sceneLamp(scene, current = ST.panelReadback().scene) {
    if (!ST.isDuplex() || M.mode !== 2) return '';
    if (scene === current) return M.playing && M.songHold && !M.sceneLoop ? 'scene-hold' : 'scene-current';
    if (M.playing && scene === M.pendingScene) return 'scene-pending';
    return ST.project().song?.[scene] ? M.sceneLoop ? 'scene-repeat' : 'scene' : '';
  }

  const patternColor = pattern => pattern < 3 ? 'yellow' : 'cyan';
  function knobLamps(state, track, { pattern, pending, muted } = {}) {
    const { mode, focus, companion, solo } = state;
    const level = mode === 1 ? ST.mixer.value(track) : null;
    return [0, 1, 2].map(i => {
      if (mode == null) return { color: '' };
      if (mode === 1) return { color: level != null && level > (2 - i) * 127 / 3 ? 'yellow' : '' };
      if (mode === 3 && track == null) return { color: 'green' };
      if (pending != null && i === pending % 3) return { color: patternColor(pending), blink: 'pending' };
      if (pattern != null && pattern % 3 === i) {
        if (track != null && track === focus) {
          return { color: patternColor(pattern), blink: mode === 0 || mode === 2 ? 'focused' : '' };
        }
        return { color: track != null && track === companion ? patternColor(pattern) : mode === 2 ? 'purple' : 'white' };
      }
      if (track != null && solo === track) return { color: 'cyan' };
      if (muted) return { color: 'green' };
      return { color: '' };
    });
  }

  function keyPitches(track = M.selectedTrack) {
    if (ST.isDrumKit(track)) return ST.DRUMKIT_NOTES;
    if (track === 10) return ST.SAMPLER_NOTES;
    const octave = ST.isNote(track) ? M.tracks[track].octave ?? 0 : UI.octave;
    return UI.scaleNotes(7, 60 + octave * 12);
  }

  function soundingKeys({ mode, keysTrack, readback } = selection()) {
    if (!M.playing || (mode !== 0 && mode !== 2) || keysTrack == null) return [];
    if (readback && keysTrack !== 10 && !ST.isDrumKit(keysTrack)) {
      const { key, scale, octaves } = readback;
      const octave = octaves[keysTrack];
      if (key == null || scale == null || octave == null) return [];
      return ST.scaleOffsets(scale).slice(0, 7).map(offset => sounding[keysTrack].has(60 + 12 * octave + key + offset));
    }
    return keyPitches(keysTrack).map(note => sounding[keysTrack].has(note));
  }

  ST.on(event => {
    if (event.what === 'connection' || event.type === 'change' &&
        (event.what === 'project' || event.what === 'playing' && !M.playing)) {
      for (const notes of sounding) notes.clear();
    }
    if (event.type === 'note' && M.playing) {
      if (event.on) sounding[event.track].add(event.note);
      else sounding[event.track].delete(event.note);
    }
  });

  function snapshot() {
    const state = selection();
    const { online, readback, mode, focus, keyboard, companion, assumedKeyboard } = state;
    const song = online && mode === 2;
    const track = M.selectedTrack, length = UI.len(track);
    const position = ST.stepWindow();
    const positioned = !online || position?.track === track && position.pattern === M.tracks[track].pattern;
    const contentKnown = positioned && (!online || ST.hasPatternContent(track, position.pattern));
    const page = song ? 0 : position?.page ?? UI.panelStepPage();
    const pages = positioned && mode === 0 && !keyboard ? Math.max(1, Math.ceil(length / 16)) : 1;
    const patterns = online ? readback.patterns : M.tracks.map(lane => lane.pattern);
    const knobs = M.tracks.map((lane, i) => {
      const pattern = patterns[i];
      const muted = online ? readback.mutes[i] : lane.muted;
      const pending = lane.pendingPattern;
      return {
        pattern, focused: i === focus, companion: i === companion, pending,
        muted: !!muted || state.solo >= 0 && state.solo !== i,
        lamps: knobLamps(state, i, { pattern, pending, muted })
      };
    });
    const common = knobs.every(knob => knob.pattern === patterns[0]) ? patterns[0] : undefined;
    const octave = online ? readback.octaves[track] : M.tracks[track].octave;
    const pads = keyboardOffsets.map((offset, i) => {
      const step = page * 16 + i;
      const rangeKey = keyboard && (i === 0 || i === 7);
      const keyboardNote = keyboard && offset != null;
      const stored = !song && mode === 0 && !keyboard && contentKnown && step < length ? stepLamp(track, step) : '';
      const lamp = song ? sceneLamp(i, readback.scene) : stored === 'note' ? 'drum' : stored;
      return {
        step: positioned ? step : null,
        lamp, rangeKey, keyboardNote,
        pitch: keyboardNote && octave != null ? 60 + octave * 12 + offset : null,
        outside: mode === 0 && !keyboard && positioned && step >= length,
        scenePlaying: lamp === 'scene-current' && M.playing && !M.sceneLoop
      };
    });
    return {
      mode, song, keyboard, track, page, pages, knobs, pads, assumedKeyboard, keys: soundingKeys(state), all: knobLamps(state, null, { pattern: common }),
      stepInput: mode === 0 && ST.isNote(track) && M.panelInputMode === 'step',
      playhead: positioned && mode === 0 && !keyboard ? { page, length } : null
    };
  }

  UI.panelRules = { snapshot, stepLamp, sceneLamp, keyboardOffsets, keyPitches, soundingKeys,
    keyboardMode: () => selection().keyboard };
})();
