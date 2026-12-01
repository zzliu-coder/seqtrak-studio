/* 两个编辑视图共用的音符操作、参数默认值和实体按键提示。 */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model;

  var syncRequested = false, syncTimer;
  function scheduleSync() {
    clearTimeout(syncTimer);
    if (!syncRequested || !ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown || M.busy || M.playing || M.synthPadHeld ||
        M.recording || M.recordPending || M.sampling || (ST.pendingWrites() && !ST.hasRecoveredDrafts())) return;
    syncTimer = setTimeout(function () {
      syncRequested = false;
      ST.readProjectSynth({ idleOnly:true }).then(function (snapshot) {
        if (snapshot.deferred) { syncRequested = true; scheduleSync(); }
      }, function (error) { UI.error(error.message); });
    }, 650);
  }
  UI.syncProject = function () { syncRequested = true; scheduleSync(); };
  ST.on(function (event) {
    if (event.type === 'patternReadback' && event.project === M.project) UI.syncProject();
    if (event.type === 'synthPad') {
      if (event.readback) UI.syncProject();
      else scheduleSync();
    }
    if (event.type === 'change' && (event.what === 'patternPaste' || event.what === 'patternDelete')) UI.syncProject();
    if (event.type === 'change' && (event.what === 'project' || event.what === 'trackType' && !ST.project().synthLoaded)) syncRequested = true;
    if (event.type === 'change' && event.what === 'synth' && event.track == null && ST.project().drumLoaded && ST.project().synthLoaded) {
      syncRequested = false;
      clearTimeout(syncTimer);
    }
    if (event.type === 'change' && ['project', 'trackType', 'connection', 'playing', 'recording', 'sampling'].includes(event.what) ||
        event.type === 'dirty' || event.type === 'progress') scheduleSync();
  });

  /* ---------- shared: synth editing (used by machine view, guide, sequencer) ---------- */
  UI.octave = 0;
  UI.lastNote = 60;
  UI.ensureSynth = function (track, pattern) {
    if (!ST.isConnected()) return Promise.resolve(true);
    var project = M.project;
    if (track == null ? ST.project().synthLoaded : ST.hasPatternContent(track, pattern)) return Promise.resolve(true);
    UI.toast('正在读取机器上的工程…');
    return ST.readProjectSynth({}).then(function (snapshot) {
      if (!ST.isDuplex() || project !== M.project || snapshot.project !== project ||
          (track != null && M.tracks[track].pattern !== pattern)) return false;
      if (ST.project().synthLoaded || (track != null && ST.hasPatternContent(track, pattern))) return true;
      UI.toast('未读到这个 Pattern 的音符，改动未写入');
      return false;
    }, function (e) { UI.error(e.message); return false; });
  };
  UI.synthNotes = function (t, p) {
    var pr = ST.project(); p = p == null ? M.tracks[t].pattern : p;
    return (pr.notes[t][p] || []).slice();
  };
  UI.toggleSynthStep = function (t, s, note) {
    var pattern = M.tracks[t].pattern;
    return UI.ensureSynth(t, pattern).then(function (ready) {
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
