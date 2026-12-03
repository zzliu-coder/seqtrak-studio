/* Browser project cache and migration. Device transfer is managed by project-io.js. */
(function () {
  'use strict';
  window.createSeqtrakProjectStore = function (TRACKS) {
    var LS_KEY = 'seqtrak-studio-model-v1';
    var pending = Array.from({ length: 8 }, () => new Map());
    var rangeDrafts = Array.from({ length: 8 }, () => new Map());
    function emptyProject() {
      var p = { drum: [], drumDetails: [], notes: [], len: [], types: TRACKS.map(function (t) { return t.type; }), drumLoaded: false, synthLoaded: false, song: null, kitSounds: [], kitMutes: [], samplerMuteMask: null };
      for (var t = 0; t < 11; t++) {
        p.len.push([16, 16, 16, 16, 16, 16]);
        p.notes.push([null, null, null, null, null, null]);
        if (t < 7) {
          p.drum.push([{}, {}, {}, {}, {}, {}]);
          p.drumDetails.push([{}, {}, {}, {}, {}, {}]);
          p.kitSounds.push([]);
          p.kitMutes.push([]);
        }
      }
      return p;
    }
    function load(model) {
      try {
        var s = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
        if (!s) return;
        if (s.projects) for (var k in s.projects) {
          var src = s.projects[k], dst = emptyProject();
          if (src.drum) dst.drum = src.drum;
          if (src.drumDetails) dst.drumDetails = src.drumDetails;
          if (src.notes) dst.notes = src.notes;
          else if (src.synth) src.synth.forEach(function (patterns, t) { dst.notes[t + 7] = patterns; });
          if (src.types) dst.types = src.types;
          if (src.kitMutes) dst.kitMutes = src.kitMutes;
          dst.samplerMuteMask = src.samplerMuteMask ?? null;
          if (src.len) dst.len = src.len;
          model.projects[k] = dst;
          for (var key of s.pendingNotes?.[k] || []) {
            if (!/^(?:[0-9]|10):[0-5]$/.test(key)) continue;
            var [track, pattern] = key.split(':').map(Number);
            if (Array.isArray(dst.notes[track][pattern])) pending[k].set(key, dst.notes[track][pattern]);
          }
          for (var [key, draft] of s.rangeDrafts?.[k] || []) {
            rangeDrafts[k].set(key, { ...draft, native: false });
          }
        }
        if (s.tracks) s.tracks.forEach(function (t, i) { if (model.tracks[i] && t) { model.tracks[i].sound = t.sound || null; model.tracks[i].cc = t.cc || {}; } });
        ['bpm', 'swing', 'project', 'scale', 'key'].forEach(function (k) { if (typeof s[k] === 'number') model[k] = s[k]; });
      } catch (e) { console.warn('[ST] load failed', e); }
    }
    var saveTimer, unsaved;
    function flush() {
      if (!unsaved) return;
      clearTimeout(saveTimer);
      var model = unsaved;
      try {
        localStorage.setItem(LS_KEY, JSON.stringify({
          projects: model.projects, pendingNotes: pending.map(slot => Array.from(slot.keys())),
          rangeDrafts: rangeDrafts.map(slot => Array.from(slot.entries())),
          bpm: model.bpm, swing: model.swing, project: model.project, scale: model.scale, key: model.key,
          tracks: model.tracks.map(function (t) { return { sound: t.sound, cc: t.cc }; })
        }));
        unsaved = null;
      } catch (e) { console.warn('[ST] save failed', e); }
    }
    function save(model) {
      unsaved = model;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 400);
    }
    window.addEventListener?.('pagehide', flush);
    function setPatternLength(project, track, pattern, length, copyDrumBars) {
      var previous = project.len[track][pattern];
      project.len[track][pattern] = length;
      if (!copyDrumBars || project.types[track] !== 'drum' || length <= previous) return;
      var steps = project.drum[track][pattern], details = project.drumDetails[track][pattern];
      // Each new 2-, 4- or 8-bar phrase repeats its first half into empty bars.
      var sourceBars = [0, 0, 0, 1, 0, 1, 2, 3];
      for (var bar = Math.ceil(previous / 16); bar < Math.ceil(length / 16); bar++) {
        var target = bar * 16, source = sourceBars[bar] * 16;
        var occupied = false;
        for (var i = 0; i < 16; i++) {
          if (target + i in steps || Object.keys(details[target + i] || {}).length) { occupied = true; break; }
        }
        if (occupied) continue;
        for (var beat = 0; beat < 16; beat++) {
          if (source + beat in steps) steps[target + beat] = steps[source + beat];
          if (details[source + beat]) details[target + beat] = Object.assign({}, details[source + beat]);
        }
      }
    }
    return { pending: pending, rangeDrafts: rangeDrafts, emptyProject: emptyProject, load: load, save: save, setPatternLength: setPatternLength };
  };
})();
