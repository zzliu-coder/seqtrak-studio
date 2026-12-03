/* 两个编辑视图共用的音符操作、参数默认值和实体按键提示。 */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model;

  // A repeated slot number changes read priority only. Every binding needs fresh Pattern data.
  let fullRead = null, follow = false, syncTimer, reading;
  function nextVisiblePattern() {
    const panel = ST.panelReadback();
    const tracks = UI.$('tab-seq').classList.contains('on') && !UI.$('sequence').hidden
      ? new Set([UI.sequenceEditTrack(), ...M.tracks.keys()])
      : UI.$('tab-machine').classList.contains('on') && panel.track != null ? [panel.track] : [];
    for (const track of tracks) {
      const pattern = panel.patterns[track];
      if (pattern != null && ST.canReadPatternDirectly(track, pattern) &&
          !ST.hasPatternContent(track, pattern) && !ST.hasPendingPatternEdits(track, pattern)) return { track, pattern };
    }
  }
  function scheduleSync(delay = 650) {
    clearTimeout(syncTimer);
    if (reading || (!fullRead && !follow) || !ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown ||
        M.busy || M.playing || M.synthPadHeld || M.recording || M.recordPending || M.sampling ||
        (ST.pendingWrites() && !ST.hasRecoveredDrafts())) return;
    if (fullRead && ST.connection.capabilities().wifiSetup && window.SeqtrakWifi?.discover && !ST.connection.wifi?.reachable) return;
    syncTimer = setTimeout(async function () {
      const target = !fullRead && nextVisiblePattern();
      if (!fullRead && !target) return;
      const request = reading = new AbortController();
      try {
        if (target) await ST.ensurePatternContent(target.track, target.pattern, false, request.signal);
        else {
          const result = await ST.readProjectSynth({ idleOnly: true });
          if (!request.signal.aborted && !result.deferred) fullRead = null;
        }
      } catch (error) {
        if (request.signal.aborted) return;
        if (!target) fullRead = null;
        UI.error(error.message);
        return;
      } finally {
        if (reading === request) reading = null;
      }
      if (!request.signal.aborted && (target || fullRead)) scheduleSync(target ? 0 : 650);
    }, delay);
  }
  UI.refreshVisiblePatterns = function () {
    if (!follow || fullRead) return;
    reading?.abort();
    reading = null;
    scheduleSync();
  };
  window.addEventListener('ui-tab', UI.refreshVisiblePatterns);
  window.addEventListener('studio-wifi-state', () => scheduleSync());
  UI.syncProject = function () {
    if (!fullRead) { reading?.abort(); reading = null; }
    fullRead = 'requested';
    scheduleSync();
  };
  ST.on(function (event) {
    if (event.type === 'patternDemand') return UI.refreshVisiblePatterns();
    if (event.type === 'patternReadback' && event.project === M.project) UI.ensurePattern(event.track, event.pattern);
    if (event.type === 'synthPad') {
      if (event.readback) UI.ensurePattern(event.track, event.pattern);
      else scheduleSync();
    }
    if (event.type === 'dirty' || event.type === 'progress') return scheduleSync();
    if (event.type !== 'change') return;
    if (event.what === 'patternPaste' || event.what === 'patternDelete') return UI.syncProject();
    if (!fullRead && ['playing', 'recording', 'sampling'].includes(event.what)) return UI.refreshVisiblePatterns();
    if (event.what === 'project' || event.what === 'connection') {
      reading?.abort();
      reading = null;
      follow = event.what === 'project' && !!event.reconnected;
      if (fullRead !== 'requested') {
        fullRead = event.what === 'project' && (!follow || ST.hasRecoveredDrafts()) ? 'automatic' : null;
      }
    } else if (event.what === 'trackType' && !follow && ST.hasCurrentProject() && !ST.project().synthLoaded) fullRead ||= 'automatic';
    else if (event.what === 'synth' && event.track == null && ST.project().drumLoaded && ST.project().synthLoaded) {
      fullRead = null;
      clearTimeout(syncTimer);
      return;
    }
    if (['project', 'trackType', 'connection', 'playing', 'recording', 'sampling'].includes(event.what) ||
        follow && ['selectedTrack', 'pattern'].includes(event.what)) scheduleSync();
  });

  /* ---------- shared: synth editing (used by machine view, guide, sequencer) ---------- */
  UI.octave = 0;
  UI.lastNote = 60;
  UI.ensurePattern = async function (track, pattern, signal, range) {
    if (!ST.isConnected()) return true;
    const project = M.project;
    try {
      await ST.ensurePatternContent(track, pattern, false, signal, range);
      return !signal?.aborted && ST.isDuplex() && M.project === project && M.tracks[track].pattern === pattern;
    } catch (error) {
      if (!signal?.aborted && ST.isDuplex() && project === M.project && M.tracks[track].pattern === pattern) UI.error(error.message);
      return false;
    }
  };
  UI.synthNotes = function (t, p) {
    var pr = ST.project(); p = p == null ? M.tracks[t].pattern : p;
    return (pr.notes[t][p] || []).slice();
  };
  UI.toggleSynthStep = function (t, s, note) {
    var pattern = M.tracks[t].pattern;
    return UI.ensurePattern(t, pattern).then(function (ready) {
      if (!ready) return;
      var edit = UI.arrangementEdit, before = edit.readRange(t, pattern, s, 1);
      var pitch = note ?? UI.lastNote;
      var after = { notes: before.notes.length ? [] : [{ step: s, note: pitch, vel: 100, gate: 120 }] };
      return edit.patterns.commit(edit.rangeEntry(t, pattern, s, 1, before, after)).then(function (ok) {
        if (!ok) return;
        if (after.notes.length && !M.playing) ST.preview({ track: t, note: pitch });
        return !!after.notes.length;
      });
    });
  };
  UI.len = function (t) { return ST.project().len[t][M.tracks[t].pattern] || 16; };
  UI.panelStepPage = function () { return M.stepPage < Math.ceil(UI.len(M.selectedTrack) / 16) ? M.stepPage : 0; };
  UI.hasStep = function (t, s) {
    var pr = ST.project(), p = M.tracks[t].pattern;
    if (ST.isDrum(t)) return s in pr.drum[t][p];
    var arr = pr.notes[t][p]; if (!arr) return false;
    for (var i = 0; i < arr.length; i++) if (arr[i].step === s) return true;
    return false;
  };
  UI.hasDrumLocks = function (stepDetail) {
    return stepDetail && ST.drumLocks.some(function (lock) { return stepDetail[lock.key] != null; });
  };
  UI.scaleNotes = function (count, base) { // ascending notes in current key/scale
    var root = (base == null ? 60 : base) + M.key;
    return ST.scaleOffsets(M.scale).slice(0,count).map(function (offset) { return root + offset; });
  };
  UI.flash = function (ids) {
    (ids || []).forEach(function (id) {
      var e = document.getElementById(id); if (!e) return;
      e.classList.add('hl'); setTimeout(function () { e.classList.remove('hl'); }, 1600);
    });
  };
  /* "在机器上：…" + highlight the corresponding hardware */
  UI.act = function (text, ids) { UI.say(text); UI.flash(ids); };

  var CC_DEF = { 7: 100, 10: 64, 20: 64, 21: 64, 25: 64, 26: 0, 27: 0, 28: 64, 29: 64, 71: 64, 73: 64, 74: 64, 75: 64, 91: 0, 94: 0, 107: 0, 102: 0, 116: 0, 117: 64, 118: 64, 119: 0 };
  UI.CC_DEF = CC_DEF;
  UI.ccVal = function (t, c) { var v = M.tracks[t].cc[c]; return v == null ? (CC_DEF[c] == null ? 64 : CC_DEF[c]) : v; };
})();
