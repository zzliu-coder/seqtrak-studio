/* The transport button and keyboard shortcut use the same playback decision. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, play = UI.$('tPlay');
  var startingPlayback = false, webPlaybackProject = null;

  function projectIntent(song, target, sequence) {
    if (!target) return { kind: 'unavailable' };
    if (song == null) return { kind: 'readSong', target, sequence };
    if (!song.length) return { kind: 'pattern', sequence };
    return { kind: 'song', scene: song[target.scene] ? target.scene : 0, loop: target.loop, range: target.range };
  }

  function sequenceIntent() {
    var selection = UI.sequencePlaybackSelection();
    if (selection) return { kind: 'audition', selection };
    return projectIntent(ST.project().song, { scene: 0, loop: false }, true);
  }

  UI.sequenceRepeatScope = function () {
    if (M.playing) return M.mode === 2 ? 'song' : 'pattern';
    return sequenceIntent().kind;
  };
  UI.toggleSongRepeat = function () { return UI.run('setSongRepeat', { on: M.songPlayMode !== 1 }); };

  function intent(useDeviceMode) {
    if (UI.isSequenceAuditioning?.()) return { kind: 'stopAudition' };
    if (M.playing) return { kind: 'stop' };
    if (useDeviceMode) return { kind: 'device' };
    var workspace = UI.activeTab() === 'seq' ? UI.activeWorkspace?.() : null;
    if (workspace === 'sequence') return sequenceIntent();
    var target = workspace === 'arrangement' ? UI.arrangementPlaybackTarget() : { scene: 0, loop: false };
    return projectIntent(ST.project().song, target, false);
  }

  async function start(next, project) {
    if (next.kind === 'readSong') {
      var live = await UI.run('readSong');
      if (!live || live.project !== project || M.project !== project) return;
      next = projectIntent(live.song, next.target, next.sequence);
    }
    if (next.kind === 'audition') return UI.playSequenceSelection(next.selection);
    if (next.kind === 'device') return UI.run('play');
    if (next.kind === 'unavailable') {
      UI.toast('先读取或应用真机编排后再播放');
      return;
    }
    if (next.kind === 'pattern') {
      var pattern = await UI.run('playPattern');
      if (pattern?.playing && next.sequence) UI.onSequencePatternStarted();
      return pattern;
    }
    var result = await UI.run('playSong', { scene: next.scene, loop: next.loop });
    if (result?.playing && next.range) {
      UI.toast(next.loop ? '真机循环第 ' + (next.scene + 1) + ' 段' : '真机从第 ' + (next.scene + 1) + ' 段开头顺播');
    }
    return result;
  }

  UI.togglePlay = async function ({ useDeviceMode = false } = {}) {
    var next = intent(useDeviceMode);
    if (next.kind === 'stopAudition') { UI.stopSequenceAudition(); return; }
    if (startingPlayback) return;
    if (next.kind === 'stop') { await UI.run('stop'); return; }
    if (!ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown) {
      UI.toast('连接并同步真机后可播放');
      return;
    }
    if (M.busy || M.sampling) return;
    startingPlayback = true;
    var project = M.project;
    try {
      UI.lessonAudio?.stop();
      var result = await start(next, project);
      if (result?.playing && M.project === project && M.playing) {
        webPlaybackProject = project;
        if (document.hidden) await UI.run('stop');
      }
    } finally { startingPlayback = false; }
  };

  UI.paintPlayback = function () {
    var next = intent(), playing = next.kind === 'stop' || next.kind === 'stopAudition';
    var selected = next.kind === 'audition' ? next.selection : null;
    var track = selected?.tracks.length === 1 ? ST.TRACKS[selected.tracks[0].track].name + ' ' : '';
    var label = playing ? '停止播放' : selected ? '试听 ' + track +
      (selected.end === selected.start + 1 ? '第 ' + selected.end + ' 格' :
        '第 ' + (selected.start + 1) + '–' + selected.end + ' 格') : '播放';
    var hint = next.kind === 'song' ? '播放编排' : label;
    play.title = hint + '（空格）';
    play.setAttribute('aria-label', label);
    if (play.classList.contains('on') !== playing) {
      play.classList.toggle('on', playing);
      play.innerHTML = playing ? '<svg viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M3 1.5v13l11-6.5z"/></svg>';
    }
  };
  play.onclick = UI.togglePlay;
  document.addEventListener('keydown', function (e) {
    if (!e.defaultPrevented && e.code === 'Space' && !e.altKey && !e.ctrlKey && !e.metaKey &&
        (e.shiftKey ? !e.target.closest('input,select,textarea,[contenteditable],dialog,[role=menu]') :
          !/INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY/.test(e.target.tagName))) {
      e.preventDefault(); UI.togglePlay();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) UI.stopSequenceAudition?.();
    if (document.hidden && webPlaybackProject === M.project && M.playing && ST.isDuplex()) UI.run('stop');
  });
  ST.on(function (event) {
    if (event.what === 'connection' || event.type === 'change' &&
        (event.what === 'project' || event.what === 'playing' && !M.playing)) webPlaybackProject = null;
  });
})();
