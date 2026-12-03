/* MIDI transport and playhead timing shared by the machine and editors. */
(function () {
  'use strict';
  window.createSeqtrakPlaybackClock = function ({
    model, isDuplex, getProject, confirmedScene, requestScene, clearPendingPatterns, onStep, transportChanged
  }) {
    let count = 0, last = 0, startAt = 0, sceneStart = null, sceneTimer;

    function step(allowUnanchored = false) {
      if (!model.playing || !allowUnanchored && isDuplex() && !startAt) return -1;
      if (last) return Math.floor(count / 6);
      if (!startAt) return -1;
      return Math.floor((performance.now() - startAt) / (15000 / (model.bpm || 120)));
    }

    function reset(start) {
      count = last = 0;
      startAt = start;
      sceneStart = startAt ? 0 : null;
    }

    function sceneLength(row, project = getProject()) {
      return row.length || Math.max(...row.patterns.map((pattern, track) => project.len[track][pattern] || 16));
    }

    function watchSongScene() {
      clearTimeout(sceneTimer);
      if (!isDuplex() || model.mode !== 2 || !model.playing) return;
      // Some automatic transitions only show up in the current scene query.
      sceneTimer = setTimeout(function () {
        if (!model.busy) requestScene();
        watchSongScene();
      }, 180);
    }

    function clearReservations() {
      model.pendingScene = null;
      clearPendingPatterns();
    }

    function receivePlaying(playing, start) {
      const known = model.transportKnown, changedPlaying = model.playing !== playing;
      model.transportKnown = true;
      model.playing = playing;
      if (!playing) {
        sceneStart = null;
        clearReservations();
      }
      if (playing && (changedPlaying || start)) reset(start || known ? performance.now() : 0);
      if (changedPlaying || !known) {
        watchSongScene();
        transportChanged('machine');
      }
    }

    return {
      step, sceneLength, watchSongScene, receivePlaying,
      disconnect() {
        model.playing = model.transportKnown = false;
        reset(0);
      },
      clearScene() { sceneStart = null; },
      transitionScene(previousScene) {
        if (!model.playing || model.mode !== 2 || previousScene == null) return;
        const position = step(true), previous = getProject().song?.[previousScene];
        const elapsed = sceneStart == null ? -1 : position - sceneStart;
        const length = previous && sceneLength(previous);
        // In Song mode the launch is on a section boundary, even if the reply arrives later.
        sceneStart = !model.sceneLoop && length && elapsed >= length ?
          sceneStart + Math.floor(elapsed / length) * length : position >= 0 ? position : null;
      },
      receiveRealtime(status) {
        if (status === 0xF8) {
          if (model.playing) {
            count++;
            last = performance.now();
            if (count % 6 === 0) onStep(count);
          }
        } else if (status === 0xFA || status === 0xFB) {
          clearPendingPatterns();
          receivePlaying(true, true);
          if (status === 0xFB) reset(0);
        } else if (status === 0xFC) receivePlaying(false);
        else return false;
        return true;
      },
      start() {
        model.playing = true;
        reset(performance.now());
        watchSongScene();
        transportChanged('page');
      },
      stop() {
        model.playing = false;
        clearReservations();
        watchSongScene();
        transportChanged('page');
      },
      hasRecentStartClock() { return !!startAt && !!last && performance.now() - last < 500; },
      nextLaunchTick(steps) {
        const span = steps * 6;
        return (Math.floor(count / span) + 1) * span;
      },
      songPlayback() {
        if (!model.playing || model.mode !== 2) return null;
        const position = step(true), scene = confirmedScene() ?? null;
        const row = getProject().song?.[scene] ?? null;
        return { scene, row, step: row && sceneStart != null && position >= sceneStart ?
          (position - sceneStart) % sceneLength(row) : -1 };
      },
      info() { return { count, last, startAt }; }
    };
  };
})();
