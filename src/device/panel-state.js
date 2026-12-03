/* Live readbacks belong to the current session. Last observed panel selections are display hints for a project. */
(function () {
  'use strict';
  window.createSeqtrakPanelState = function ({ model, trackCount, isDuplex, hasProject, getProject }) {
    const groupForTrack = track => track < 7 ? 'drum' : 'synth';
    // Only actual focus reports may carry a group selection between USB and Bluetooth.
    const observed = new Map();
    const storageKey = (project, group) => 'seqtrak-panel-observed:' + project + ':' + group;
    let legacyPort = '', sessionKeyboard = null, current = empty();

    function empty(project) {
      const selection = {
        drum: observed.get(storageKey(project, 'drum')) ?? null,
        synth: observed.get(storageKey(project, 'synth')) ?? null
      };
      if (project != null) {
        try {
          const legacy = legacyPort && JSON.parse(localStorage.getItem('seqtrak-panel-selection:' + legacyPort + ':' + project));
          for (const group of Object.keys(selection)) {
            if (selection[group] != null) continue;
            const value = localStorage.getItem(storageKey(project, group));
            let track = legacy?.[group];
            if (value != null) track = Number(value);
            else if (!legacy && legacyPort) {
              const old = localStorage.getItem('seqtrak-panel-' + group + ':' + legacyPort);
              if (old?.startsWith(project + ':')) track = Number(old.split(':')[1]);
            }
            if (Number.isInteger(track) && track >= 0 && track < trackCount && groupForTrack(track) === group) selection[group] = track;
          }
        } catch (_) { /* Selections observed in this session remain available. */ }
      }
      return { project, selection, patterns: [], mutes: [], octaves: [],
        reportedKeyboard: false, playbackKeyboard: null };
    }

    // The device reports one focus. A drum focus leaves the companion keyboard unspecified.
    // Playback is a display hint only and cannot change a reported or remembered selection.
    function keyboardTarget() {
      if (current.selection.synth != null) {
        return { track: current.selection.synth, source: current.reportedKeyboard ? 'reported' : 'project' };
      }
      if (current.project == null) return null;
      if (sessionKeyboard != null) return { track: sessionKeyboard, source: 'session' };
      if (current.playbackKeyboard != null) return { track: current.playbackKeyboard, source: 'playback' };
      return null;
    }

    function confirmTrack(track) {
      const group = groupForTrack(track);
      current.selection[group] = track;
      if (group === 'synth') {
        sessionKeyboard = track;
        current.reportedKeyboard = true;
      }
      if (current.project != null) {
        const key = storageKey(current.project, group);
        if (observed.get(key) !== track) {
          observed.set(key, track);
          try { localStorage.setItem(key, String(track)); }
          catch (_) { /* The observation remains available during this Studio session. */ }
        }
      }
      if (current.track === track) return false;
      current.track = track;
      current.page = null;
      return true;
    }

    function snapshot() {
      const { mode, track, scene, patterns, mutes, solo, octaves, key, scale, selection } = current;
      return { mode, track, scene, solo, key, scale, keyboardTarget: keyboardTarget(), selection: { ...selection },
        patterns: patterns.slice(), mutes: mutes.slice(), octaves: octaves.slice() };
    }

    return {
      get current() { return current; },
      bind(ports) {
        legacyPort = ports.inId && ports.outId ? JSON.stringify([ports.inId, ports.outId]) : '';
        sessionKeyboard = null;
        current = empty();
      },
      selectProject(project, firstReply) {
        const previous = current;
        current = empty(project);
        if (firstReply && previous.track != null) {
          for (const track of Object.values(previous.selection)) if (track != null) confirmTrack(track);
          confirmTrack(previous.track);
        }
      },
      observePlayingTrack(track) {
        if (!model.playing || current.project == null || groupForTrack(track) !== 'synth' ||
            current.selection.synth != null || sessionKeyboard != null || current.playbackKeyboard != null) return false;
        // Latch for one transport pass. Interleaved notes must not move the knob light.
        current.playbackKeyboard = track;
        return true;
      },
      stopPlayback() { current.playbackKeyboard = null; },
      confirmTrack, snapshot,
      confirm(field, value) { return current[field] = value; },
      confirmTrackValue(field, track, value) { return current[field][track] = value; },
      trackPageAddress(track = current.track ?? model.selectedTrack) { return [1, 0x10 + track, 0x36]; },
      stepWindow(knownLengths) {
        const { mode, track, page, patterns } = current;
        if (!isDuplex() || !hasProject() || mode !== 0 || model.panelInputMode === 'keyboard' || model.sampling) return null;
        const pattern = patterns[track];
        if (page == null || !knownLengths.has(track + ':' + pattern)) return null;
        const length = getProject().len[track][pattern];
        return page * 16 < length ? { track, pattern, page, length } : null;
      }
    };
  };
})();
