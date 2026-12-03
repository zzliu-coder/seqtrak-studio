/* ==========================================================================
   编曲 — 11-track grid, piano-roll popover, step detail, parameter drawer
   ========================================================================== */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, h = UI.h;
  var edit = UI.arrangementEdit;
  var view = 16, sel = null, pop = null;
  var clipboard = null, rangeDrag = null, skipClick = false;
  var rangeOutline = h('span', { class: 'edit-range-outline', 'aria-hidden': 'true' });
  UI.sequenceEditTrack = function () { return sel?.t ?? M.selectedTrack; };
  UI.clearSequenceSelection = function () { stopSequenceAudition(); sel = null; closePop(); };
  try { view = +localStorage.getItem('seqtrak-studio-view') || 16; } catch (_) {}
  var seqTab = $('tab-seq'), sequence = $('sequence');
  var grid = $('grid'), detail = $('detail'), bar = $('seqbar');
  var scroller = grid.parentElement;
  var mirroredScroll = new WeakMap();
  var stepViews = [16, 32, 64, 128];
  var stepWindow = UI.createStepWindow({ grid: grid, scroller: scroller, getView: function () { return view; }, setView: setStepView });
  var inspectorSlot = $('inspectorSlot'), inspectorPanel = null;
  var inspectorTabs = Array.from(document.querySelectorAll('[data-inspector]'));
  var audition, selectionRead, singlePassEnd;
  UI.sequenceTrackView = function (track, song = ST.songPlayback(), project = ST.project()) {
    var pattern = song ? song.row?.patterns[track] ?? null : M.tracks[track].pattern;
    var length = pattern == null ? 0 : project.len[track][pattern] || 16;
    var pending = !!song && pattern != null && ST.hasPendingPatternEdits(track, pattern);
    var loaded = pattern != null && !pending && (!ST.isConnected() || ST.hasPatternContent(track, pattern));
    return { pattern, length, loaded, pending, following: !!song };
  };
  function stopSequenceAudition() {
    selectionRead?.abort();
    audition?.controller.abort();
  }
  function clearCells() { UI.clearSequenceSelection(); refreshSelection(); }
  UI.isSequenceAuditioning = () => !!audition;
  UI.stopSequenceAudition = stopSequenceAudition;
  function sequenceMuted(track) {
    return M.solo >= 0 ? M.solo !== track : !!M.tracks[track].muted;
  }
  var playback = UI.createPlaybackControls({
    visible: sequenceVisible,
    length: function () { return ST.songPlayback() ? 0 : Math.max(...M.tracks.map(function (track, index) { return UI.len(index); })); },
    patternLoop: function () { return !ST.project().song?.length || !!UI.sequencePlaybackSelection(); },
    onRangeChange: clearCells,
    trackMuted: sequenceMuted, onMixChange: paintTrackMutes, cellSelection: selection,
    clearCellSelection: clearCells
  });
  $('auditionTransport').append(playback.root);
  UI.sequencePlaybackSelection = function () {
    var time = playback.selection();
    if (time) return { ...time, tracks: M.tracks.map(({ pattern }, track) => ({ track, pattern })) };
    var cell = selection();
    if (!cell) return null;
    return { start: cell.start, end: cell.start + cell.length, tracks: [{ track: cell.track, pattern: cell.pattern }],
      note: cell.length === 1 ? sel.note : undefined, tickOffset: cell.length === 1 ? sel.tickOffset : undefined };
  };
  async function playSelection(target, repeat = playback.loopEnabled) {
    if (audition) return;
    audition = { controller: new AbortController(), tracks: target.tracks };
    UI.paintHeader();
    try {
      return await UI.run('previewSequenceRange', { ...target, repeat, signal: audition.controller.signal, onStep: paintPlayhead });
    } finally {
      audition = null;
      UI.paintHeader();
    }
  }
  UI.playSequenceSelection = function (selection) { return playSelection(selection, playback.loopEnabled); };
  UI.playCurrentPatterns = async function () {
    var result = await UI.run('playPattern');
    if (result?.playing && !playback.loopEnabled()) {
      var lengths = M.tracks.map((_, track) => UI.len(track));
      var audible = lengths.filter((_, track) => !sequenceMuted(track));
      singlePassEnd = Math.max(...(audible.length ? audible : lengths));
    }
    return result;
  };
  function setInspector(panel) {
    if (panel !== 'soundPane') UI.closeLibraryPicker?.();
    inspectorPanel = panel;
    inspectorSlot.hidden = !panel;
    inspectorTabs.forEach(function (tab) {
      var id = tab.dataset.inspector, active = id === panel;
      tab.classList.toggle('on', active);
      tab.setAttribute('aria-pressed', String(active));
      $(id).hidden = !active;
    });
    soundHistory.hidden = panel !== 'soundPane' && panel !== 'drawer';
    $('inspectorToggle').setAttribute('aria-expanded', String(!!panel));
    if (panel === 'detail') renderDetail();
    if (panel === 'soundPane' || panel === 'drawer') renderDrawer();
    paintGridEdge();
    UI.pianoRoll.render();
  }
  function paintGridEdge() {
    scroller.parentElement.classList.toggle('more-right', scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
  }
  UI.sequenceTimelineOffset = function () { return scroller.scrollLeft; };
  UI.syncSequenceTimeline = function (source) {
    var roll = UI.pianoRoll.timeline();
    if (!roll || !sequenceVisible() || source !== scroller && source !== roll.scroller ||
        mirroredScroll.get(source) === source.scrollLeft) return;
    mirroredScroll.delete(source);
    if (source === roll.scroller && UI.len(roll.track) > view &&
        source.scrollLeft > scroller.scrollWidth - scroller.clientWidth + grid.firstElementChild.querySelector('.count').offsetWidth) {
      var left = source.scrollLeft / roll.stepWidth;
      setStepView(stepViews.find(size => size >= UI.len(roll.track)), false);
      scroller.scrollLeft = left * UI.pianoRoll.timeline().stepWidth;
      source = scroller;
      roll = UI.pianoRoll.timeline();
    }
    var target = source === scroller ? roll.scroller : scroller;
    target.scrollLeft = source.scrollLeft;
    mirroredScroll.set(target, target.scrollLeft);
  };
  scroller.addEventListener('scroll', function () {
    paintGridEdge();
    UI.syncSequenceTimeline(scroller);
  }, { passive: true });

  /* ---------- top bar ---------- */
  function segBtns(items, cur, fn) {
    var s = h('div', { class: 'seg' });
    items.forEach(function (it) { var b = h('button', { class: it[0] === cur ? 'on' : '' }, it[1]); b.onclick = function () { fn(it[0]); }; s.appendChild(b); });
    return s;
  }
  function setStepView(steps, remember = true) {
    closePop();
    view = steps;
    if (remember) try { localStorage.setItem('seqtrak-studio-view', steps); } catch (_) {}
    renderAll();
  }
  function draftLabel(row, conflictsOnly) {
    var target = ST.TRACKS[row.track].name + ' Pattern ' + UI.PAT[row.pattern];
    if (!conflictsOnly && row.whole) return target + ' · 整套音符草稿';
    var steps = conflictsOnly ? row.conflicts : row.steps;
    var spans = [];
    for (var step of steps) {
      var last = spans.at(-1);
      if (last && last[1] + 1 === step) last[1] = step;
      else spans.push([step, step]);
    }
    return target + ' · 第 ' + spans.map(([first, last]) => first === last ? first + 1 : (first + 1) + '–' + (last + 1)).join('、') + ' 格';
  }
  var readMachine = UI.machineReadButton('seqRead', '把当前工程的音序读到网格', async function () {
    var drafts = ST.sequenceDrafts(), project = drafts.project, slot = '工程 ' + (project + 1);
    var conflicts = drafts.patterns.filter(row => row.conflicts.length);
    var discard = !conflicts.length && drafts.patterns.length > 0;
    if (conflicts.length && !await UI.confirmAction({
      title: '采用真机上有冲突的格子？',
      detail: slot + ' 中，下面这些格子的网页草稿与真机不同。读取成功后会用真机内容替换这些格子的网页草稿，其余草稿继续保留。',
      affected: conflicts.map(row => draftLabel(row, true)),
      cancel: '保留网页草稿', action: '读取冲突格'
    })) return;
    if (discard && !await UI.confirmAction({
      title: '用真机音序替换网页草稿？',
      detail: slot + ' 有 ' + drafts.patterns.length + ' 个 Pattern 的改动还在网页草稿里，尚未确认写入真机。读取成功后，下面这些网页改动会被真机音序替换。要保留改动，可以返回后先点「写入机器」。',
      affected: drafts.patterns.map(row => draftLabel(row, false)),
      cancel: '保留网页草稿', action: '读取并替换草稿'
    })) return;
    if (project !== M.project) { UI.error('工程已切换，请重新选择要读取的草稿'); return; }
    ST.requestAll();
    return ST.readProjectSynth({ discardDrafts: discard, discardRangeConflicts: conflicts.length > 0, drafts: drafts }).then(function (snapshot) {
      if (snapshot.adopted?.length) edit.patterns.forget(function ({ selection }) {
        return selection && snapshot.adopted.some(({ track, pattern, step }) =>
          selection.track === track && selection.pattern === pattern && (step == null || step >= selection.start && step < selection.end));
      });
    }, function (e) { UI.error(e.message); });
  });
  var writeMachine = h('button', { id: 'seqWrite', type: 'button', class: 'btn ghost' }, UI.machineLabels.write);
  var machineActions = h('div', { class: 'seq-machine-actions', role: 'group', 'aria-label': '音序读写' });
  machineActions.append(readMachine, writeMachine);
  var seqHistory = h('div', { class: 'seq-history', role: 'group', 'aria-label': '音序编辑历史' });
  var historyButtons = ['undo', 'redo'].map(function (action, index) {
    var button = edit.historyButton(action, index ? '重做音序改动' : '撤销音序改动', async function () {
      if (await edit.patterns[action]()) focusGrid();
    });
    seqHistory.append(button);
    return button;
  });
  function paintHistory() {
    var locked = !!ST.songPlayback() || M.busy && !ST.verifyingDrumEdits();
    edit.paintHistoryButton(historyButtons[0], 'undo', edit.patterns, locked);
    edit.paintHistoryButton(historyButtons[1], 'redo', edit.patterns, locked);
  }
  function focusGrid() {
    if (sel) cellEls[sel.t][sel.s]?.focus({ preventScroll: true });
    else cellEls[M.selectedTrack]?.[0]?.focus({ preventScroll: true });
  }
  edit.patterns.onChange(paintHistory);
  var machineTools = h('div', { class: 'seq-machine-tools' });
  machineTools.append(seqHistory, machineActions);
  writeMachine.onclick = async function () {
    var drafts = ST.sequenceDrafts(), conflicts = drafts.patterns.filter(row => row.conflicts.length);
    if (conflicts.length && !await UI.confirmAction({
      title: '用网页草稿覆盖真机上的冲突格？',
      detail: '这次会把工程 ' + (drafts.project + 1) + ' 中这 ' + drafts.patterns.length + ' 个待写 Pattern 的草稿提交给真机。下列格子的真机内容与网页不同，写入后会采用网页草稿。',
      affected: conflicts.map(row => draftLabel(row, true)), action: '覆盖并写入机器'
    })) return;
    ST.flushNow({ overwriteRangeConflicts: conflicts.length > 0, drafts: drafts }).catch(function (error) { UI.error(error.message); });
  };
  var patterns, steps, range, quantize, choose, roll;
  var effectScope = 'single';
  var fxScopes = segBtns([['single', '当前轨'], ['master', '整机']], effectScope, function (scope) {
    effectScope = scope;
    renderDrawer();
  });
  fxScopes.classList.add('fx-scopes');
  fxScopes.setAttribute('role', 'group');
  fxScopes.setAttribute('aria-label', '效果范围');
  var fxPreset = h('button', { id: 'fxPreset', type: 'button', class: 'btn ghost', 'aria-haspopup': 'dialog', 'aria-controls': 'fxPicker' });
  var fxPresetName = h('span', { class: 'fx-preset-name' });
  fxPreset.append(h('span', null, '预设模板'), fxPresetName, h('span', { class: 'disclosure-chevron', 'aria-hidden': 'true' }));
  fxPreset.onclick = function () {
    UI.openEffectEditor(effectScope === 'master' ? { scope: 'master' } : { scope: 'single', track: UI.sequenceEditTrack() });
  };
  $('drawer').querySelector('.drawer-heading').appendChild(fxScopes);
  $('drawerBody').before(fxPreset);
  var soundHistory = h('div', { class: 'inspector-history', role: 'group', 'aria-label': '音色和效果历史', hidden: '' });
  var soundActions = ['undo', 'redo'].map(function (action) {
    var label = action === 'undo' ? '撤销' : '重做';
    var control = edit.historyButton(action, label + '音色或效果改动', UI.soundHistory[action], false);
    soundHistory.append(control);
    return { control, action, label };
  });
  function paintSoundUndo() {
    soundActions.forEach(function ({ control, action, label }) {
      var undo = action === 'undo';
      var change = undo ? UI.soundHistory.undoLabel() : UI.soundHistory.redoLabel();
      var available = undo ? UI.soundHistory.canUndo() : UI.soundHistory.canRedo();
      control.disabled = !!M.busy || !available;
      control.title = change ? label + '：' + change : '暂无可' + label + '的音色或效果改动';
      control.setAttribute('aria-label', change ? control.title : label + '音色或效果改动');
    });
  }
  $('closeInspector').before(soundHistory);
  UI.soundHistory.onChange(paintSoundUndo);
  paintSoundUndo();
  var patternCaption;
  function mountBar() {
    var c1 = h('div', { class: 'rd' });
    patternCaption = h('span', { class: 'lbl' }, 'Pattern · 全部轨');
    c1.appendChild(patternCaption);
    var patternControls = h('div', { class: 'pattern-controls' });
    patterns = segBtns([0, 1, 2, 3, 4, 5].map(function (p) { return [p, UI.PAT[p]]; }), allSame(M.tracks.map(track => track.pattern)), function (p) {
      UI.run('setPatternAll', { pattern: p });
    });
    patternControls.appendChild(patterns);
    range = h('select', { id: 'patternRange', 'aria-label': '工程 Pattern 范围' });
    range.add(new Option('A–C', '3'));
    range.add(new Option('A–F', '6'));
    range.onchange = function () {
      range.disabled = true;
      UI.run('setPatternCount', { count: Number(range.value) }).then(renderBar);
    };
    patternControls.appendChild(range);
    c1.appendChild(patternControls);
    bar.appendChild(c1);
    var c2 = h('div', { class: 'rd' }); c2.appendChild(h('span', { class: 'lbl' }, '显示格数'));
    steps = segBtns(stepViews.map(size => [size, String(size)]), view, setStepView);
    c2.appendChild(steps);
    bar.appendChild(c2);
    bar.appendChild(stepWindow.jump);
    bar.appendChild(machineTools);
    roll = h('button', { type: 'button', class: 'btn ghost', id: 'pianoToggle', 'aria-controls': 'proll', 'aria-expanded': String(UI.pianoRoll.isOpen()) }, '钢琴卷帘');
    roll.onclick = function () {
      if (UI.pianoRoll.isOpen()) UI.pianoRoll.hide();
      else UI.pianoRoll.show(sel && sel.s, true);
      renderDetail();
    };
    bar.appendChild(roll);
    var inspector = h('button', { type: 'button', class: 'btn ghost', id: 'inspectorToggle', 'aria-controls': 'seqInspector', 'aria-expanded': String(!!inspectorPanel), title: '显示或收起格子、音色和效果面板' }, '参数面板');
    inspector.onclick = function () {
      setInspector(inspectorPanel ? null : sel ? 'detail' : 'soundPane');
      if (inspectorPanel && $('seqInspector').getBoundingClientRect().top > window.innerHeight - 120) {
        $('seqInspector').scrollIntoView({ block: 'nearest' });
      }
    };
    bar.appendChild(inspector);
    quantize = h('div', { class: 'rd' });
    choose = h('select', { id: 'recordQuantize', 'aria-label': '录音量化', title: '录音时把音符对齐到所选节拍' });
    choose.add(new Option('—', ''));
    ['关闭', '1/32', '1/16 三连音', '1/16', '1/8 三连音', '1/8'].forEach(function (text, i) { choose.add(new Option(text, String(i))); });
    choose.options[0].disabled = true;
    choose.onchange = function () { UI.run('setRecordQuantize', { value: Number(choose.value) }); };
    quantize.append(h('label', { class: 'lbl', for: 'recordQuantize' }, '录音量化'), choose);
    bar.appendChild(quantize);
  }
  function renderBar() {
    var song = ST.songPlayback();
    var active = allSame(song ? song.row?.patterns || [] : M.tracks.map(track => track.pattern));
    patternCaption.textContent = song ? song.scene == null ? '正在确认播放段落' :
      '正在播放 · 第 ' + (song.scene + 1) + ' 段' : 'Pattern · 全部轨';
    patternCaption.title = song ? '正在跟随真机编排。停播后可编辑音序' : '';
    Array.from(patterns.children).forEach(function (button, i) {
      button.classList.toggle('on', active === i);
      button.setAttribute('aria-pressed', String(active === i));
      button.disabled = !!song || M.patternCount === 3 && i >= 3;
    });
    Array.from(steps.children).forEach(function (button) { button.classList.toggle('on', Number(button.textContent) === view); });
    range.hidden = !ST.isDuplex();
    range.value = M.patternCount ?? '';
    quantize.hidden = !ST.isConnected();
    choose.value = M.recordQuantize ?? '';
    roll.setAttribute('aria-expanded', String(UI.pianoRoll.isOpen()));
    roll.title = UI.pianoRoll.isOpen() ? '收起钢琴卷帘' : '打开钢琴卷帘，编辑音高和音长';
    paintSync();
  }
  function allSame(patterns) { return patterns.every(pattern => pattern === patterns[0]) ? patterns[0] ?? -1 : -1; }
  function openPatternMenu(track, event) {
    var project = M.project, pattern = M.tracks[track].pattern, trackName = ST.TRACKS[track].name, online = ST.isConnected();
    var count = M.patternCount ?? 6;
    var title = trackName + ' Pattern ' + UI.PAT[pattern];
    var editingBlocked = edit.patterns.busy() || !!M.busy ||
      (!ST.isDuplex() || M.playing || M.recording || M.recordPending || M.sampling || !!ST.pendingWrites());
    var anchor = function () { return rowEls[track].pl; };
    var focus = function () { anchor().focus({ preventScroll: true }); };
    var choices = Array.from({ length: count }, function (_, index) { return index; });
    function open(actions, label) { edit.openMenu(event, anchor(), actions, focus, label); }
    function sameSource() { return M.project === project && M.tracks[track].pattern === pattern && ST.isConnected() === online; }
    function changePattern(method, args, destinationTrack, destination, label) {
      return edit.patterns.capture(async function () {
        var result = await ST[method]({ ...args, captureHistory: true });
        if (!result.history) return;
        return { ...result.history, label, write: function (content, expected) {
          if (M.project !== project) throw new Error('工程已切换');
          return ST.restorePatternHistory({ track: destinationTrack, pattern: destination, content, expected });
        } };
      });
    }
    function copyTargets(destinationTrack) {
      var name = ST.TRACKS[destinationTrack].name;
      return choices.filter(function (index) { return destinationTrack !== track || index !== pattern; }).map(function (index) {
        var target = name + ' Pattern ' + UI.PAT[index];
        return { name: target, run: async function () {
          if (sameSource() && await UI.confirmAction({
            title: '覆盖 ' + target + '？',
            detail: '在真机工程 ' + (project + 1) + ' 中，用 ' + title + ' 的音序和长度替换目标 Pattern。可以在「音序」工具栏撤销。',
            action: '复制并覆盖'
          }) && sameSource()) {
            changePattern('copyPattern', { track, source: pattern, destinationTrack, destination: index },
              destinationTrack, index, '用 ' + title + ' 覆盖 ' + target)
              .then(function (ok) { if (ok) UI.success('已复制到 ' + target); });
          }
        } };
      });
    }
    var available = choices.map(function (index) {
      return { name: UI.PAT[index], current: index === pattern, run: function () {
        if (M.project === project && M.tracks[track].pattern !== index) UI.run('setPattern', { track: track, pattern: index });
      } };
    });
    if (ST.isDuplex() && M.playing && M.mode === 0) {
      available.push({ name: '下一量化点切到…', disabled: !ST.canSchedulePattern(), run: function () {
        open(choices.filter(function (index) { return index !== pattern; }).map(function (index) {
          return { name: UI.PAT[index], run: function () {
            if (sameSource()) UI.run('schedulePattern', { track: track, pattern: index }).then(function (queued) {
              if (queued) UI.toast(trackName + ' 将在下一量化点切到 ' + UI.PAT[index]);
            });
          } };
        }), trackName + ' 预约 Pattern');
      } });
      if (ST.scheduledPattern(track) != null) available.push({ name: '取消 Studio 预约', run: function () {
        UI.run('schedulePattern', { track: track, pattern: null });
      } });
    }
    available.push({ name: '复制到…', disabled: !ST.isDuplex() || editingBlocked, run: function () {
      var types = ST.project().types;
      var otherTracks = ST.TRACKS.flatMap(function (row, index) {
        return index === track || types[index] !== types[track] ? [] : [{ name: row.name, run: function () {
          open(copyTargets(index), '复制到 ' + row.name);
        } }];
      });
      var targets = copyTargets(track);
      if (otherTracks.length) targets.push({ name: '其他轨道…', run: function () { open(otherTracks, '选择目标轨道'); } });
      open(targets, '复制 ' + title + ' 到');
    } });
    available.push({ name: '清空此 Pattern…', destructive: true, disabled: editingBlocked, run: async function () {
      if (sameSource() && await UI.confirmAction({
        title: '清空 ' + title + '？',
        detail: '将清空' + (online ? '真机' : '网页') + '工程 ' + (project + 1) + ' 里这套 Pattern 的全部音序。可以在「音序」工具栏撤销。',
        action: '清空 Pattern'
      }) && sameSource()) {
        changePattern('clearTrack', { track, pattern }, track, pattern, '清空 ' + title);
      }
    } });
    open(available, title);
  }
  function paintSync() {
    var n = ST.pendingWrites(), on = ST.isDuplex();
    var locked = M.busy || (M.playing || M.recording || M.recordPending || M.sampling ? '停播并结束录音或采样后可读写' : '');
    readMachine.paintReadState(false);
    writeMachine.hidden = !n;
    writeMachine.disabled = !!locked || !on || !ST.hasCurrentProject() || !M.transportKnown || !n;
    writeMachine.title = locked || (!on ? '请先连接机器' : n ? '把待写入的 ' + n + ' 个 Pattern 写入当前工程' : '没有待写入的改动');
    UI.draftNotice(ST.hasRangeConflicts() ? '与真机不同，草稿已保留' : n ?
      (ST.hasRecoveredDrafts() ? '工程 ' + (M.project + 1) + ' 有未写草稿' : '待写入') + ' · ' + n + ' 个 Pattern' : '');
    paintHistory();
    fxPreset.disabled = !ST.isDuplex() || !ST.hasCurrentProject() || !!M.busy;
    paintSoundUndo();
    range.disabled = !!ST.songPlayback() || !!M.busy || M.patternCount == null;
    choose.disabled = !!M.busy;
  }

  /* ---------- grid ---------- */
  var cellEls = [], rowEls = [], mountedView;
  function appendStep(cells, cell, step) {
    if (step % 4 === 0) cells.appendChild(h('div', { class: 'beat' }));
    cells.lastElementChild.appendChild(cell);
  }
  function mountGrid() {
    mountedView = view;
    cellEls = []; rowEls = []; lastPh = [];
    grid.replaceChildren();
    $('sequence').style.setProperty('--steps', view);
    var hdr = h('div', { class: 'grow hdr' });
    hdr.appendChild(h('div', { class: 'gname' }, '<span class="lbl">轨道</span>'));
    var hc = h('div', { class: 'cells' });
    for (var s = 0; s < view; s++) appendStep(hc, h('div', {
      class: s % 4 === 0 ? 'count major' : 'count', 'data-audition-start': s, 'data-audition-end': s + 1
    }, s % 4 === 0 ? String(s + 1) : '·'), s);
    hdr.appendChild(hc); grid.appendChild(hdr);
    playback.bindRuler(hc);
    ST.TRACKS.forEach(function (track, t) {
      var row = h('div', { class: 'grow' + (t === 7 ? ' sep' : '') });
      var names = h('div', { class: 'gname' });
      var tn = h('button', { type: 'button', class: 'tn', 'aria-label': '选中 ' + track.name }, track.name);
      tn.onclick = function () {
        UI.clearSequenceSelection();
        UI.run('selectTrack', { track: t });
      };
      var pl = h('button', { type: 'button', class: 'pl', 'aria-label': track.name + ' Pattern', 'aria-haspopup': 'menu', title: '切换、复制或清空 ' + track.name + ' 的 Pattern' });
      pl.onclick = function (event) { openPatternMenu(t, event); };
      var mb = h('button', { type: 'button', class: 'ms m', title: '静音' }, 'M');
      mb.onclick = function () {
        UI.run('mute', { track: t, on: !M.tracks[t].muted });
      };
      var sb = h('button', { type: 'button', class: 'ms s', title: '独奏，只听 ' + track.name }, 'S');
      sb.onclick = function () { UI.run('solo', { track: M.solo === t ? -1 : t }); };
      var ln = h('button', { type: 'button', class: 'ln', title: '切换当前 Pattern 的格数' });
      ln.onclick = function () {
        var choices = [16, 32, 64, 128];
        if (!ST.isDuplex()) { UI.error('请先连接真机'); return; }
        UI.run('setPatternLength', { track: t, length: choices[(choices.indexOf(UI.len(t)) + 1) % choices.length] });
      };
      names.append(tn, pl, mb, sb, ln);
      var cells = h('div', { class: 'cells' });
      cellEls.push(Array.from({ length: view }, function (_, step) {
        var button = h('button', { type: 'button', class: 'cell', tabindex: '-1', 'data-track': t, 'data-step': step });
        button.onclick = function (event) { if (!skipClick) cellClick(t, step, event); };
        button.oncontextmenu = function (event) { openStepMenu(t, step, event); };
        appendStep(cells, button, step);
        return button;
      }));
      row.append(names, cells);
      grid.appendChild(row);
      rowEls.push({ row: row, cells: cells, pl: pl, mb: mb, sb: sb, ln: ln });
    });
  }
  function paintCell(track, step, notes, lane = UI.sequenceTrackView(track), project = ST.project()) {
    var cell = cellEls[track][step], { pattern, length, loaded, following } = lane;
    var drum = ST.isDrum(track), kit = ST.isDrumKit(track);
    var velocity = loaded && drum ? project.drum[track][pattern][step] : undefined;
    var on = drum ? velocity != null : !!notes.length;
    var label = ST.TRACKS[track].name + ' 第 ' + (step + 1) + ' 格';
    var title = !loaded ? lane.pending ? '这套 Pattern 有未写入的修改' : '尚未读取这一段的音序' : following ? '查看正在播放的格子' :
      drum ? '按住 Shift 点选，保留鼓格状态' : '';
    var content = '';
    if (loaded && drum && !on && UI.hasDrumLocks(project.drumDetails[track][pattern][step])) {
      content = '<span class="motion-mark" aria-hidden="true"></span>';
      label += ' · 参数动作';
      title = '参数动作 · Shift 点选查看';
    } else if (kit && on) {
      content = String(notes.length);
      title = '琴键 ' + notes.map(function (note) { return ST.DRUMKIT_NOTES.indexOf(note.note) + 1; }).join('、');
    } else if (!drum && on) {
      content = ST.noteName(notes[0].note).replace(/-?\d+$/, '') + (notes.length > 1 ? '<span class="c">' + notes.length + '</span>' : '');
      title = notes.map(function (note) { return ST.noteName(note.note); }).join(' ');
    }
    if (on) {
      // A step can contain several notes or kit keys. The bar shows the strongest hit.
      if (!drum) velocity = Math.max(...notes.map(function (note) { return note.vel; }));
      content += '<span class="v" aria-hidden="true" style="width:' + Math.round(velocity / 127 * 100) + '%"></span>';
      cell.setAttribute('aria-description', (notes.length > 1 ? '最高力度 ' : '力度 ') + velocity);
    } else {
      cell.removeAttribute('aria-description');
    }
    cell.classList.toggle('drum', drum || kit);
    cell.classList.toggle('syn', !drum && !kit);
    cell.classList.toggle('on', on);
    cell.classList.toggle('kit', kit);
    cell.classList.toggle('out', step >= length || following && !loaded);
    if (cell.getAttribute('aria-label') !== label) cell.setAttribute('aria-label', label);
    var lamp = loaded && step < length ? UI.panelRules.stepLamp(track, step, notes, pattern) : '';
    if (cell.dataset.lamp !== lamp) cell.dataset.lamp = lamp;
    if (cell.title !== title) cell.title = title;
    if (cell.innerHTML !== content) cell.innerHTML = content;
  }
  function renderGrid(patternOnly, changedTracks) {
    var scrollLeft = scroller.scrollLeft;
    var focused = grid.contains(document.activeElement) ? document.activeElement : null;
    if (mountedView !== view) { mountGrid(); patternOnly = false; }
    var project = ST.project(), song = ST.songPlayback();
    rowEls.forEach(function (ui, track) {
      var lane = UI.sequenceTrackView(track, song, project), { pattern, length: len, loaded } = lane;
      var scheduled = song ? null : ST.scheduledPattern(track);
      ui.pl.classList.toggle('pattern-scheduled', scheduled != null);
      ui.pl.disabled = ui.ln.disabled = !!song;
      ui.pl.title = song ? (loaded ? '这一段使用的 Pattern' : lane.pending ? '这套 Pattern 有未写入的修改' : '尚未读取这一段的音序') :
        scheduled == null ? '切换、复制或清空 ' + ST.TRACKS[track].name + ' 的 Pattern' :
          'Studio 预约 ' + UI.PAT[scheduled] + ' · 点击可以取消';
      if (patternOnly && ui.pattern === pattern && ui.length === len && ui.loaded === loaded &&
          ui.follow === !!song && ui.pending === lane.pending && !changedTracks?.has(track)) return;
      var byStep = {};
      if (loaded && !ST.isDrum(track)) (project.notes[track][pattern] || []).forEach(function (note) { (byStep[note.step] ||= []).push(note); });
      var letter = UI.PAT[pattern] ?? '—';
      if (ui.pl.textContent !== letter) ui.pl.textContent = letter;
      ui.sb.classList.toggle('on', M.solo === track);
      ui.sb.setAttribute('aria-pressed', String(M.solo === track));
      var lengthLabel = len || '—';
      if (ui.ln.textContent !== String(lengthLabel)) ui.ln.textContent = lengthLabel;
      cellEls[track].forEach(function (cell, step) {
        paintCell(track, step, byStep[step] || [], lane, project);
      });
      if (ui.pattern !== pattern || ui.length !== len || ui.follow !== !!song) {
        ui.cells.querySelector('.step-window-rail')?.remove();
        if (!song) stepWindow.appendRail(ui.cells, track, pattern, len);
      }
      Object.assign(ui, { pattern, length: len, loaded, pending: lane.pending, follow: !!song });
    });
    paintTrackMutes();
    stepWindow.paint();
    scroller.scrollLeft = scrollLeft;
    if (focused && !focused.isConnected) {
      var { track, page, step } = focused.dataset;
      (page != null ? grid.querySelector('.step-window-target[data-track="' + track + '"][data-page="' + page + '"]') : cellEls[track]?.[step])?.focus({ preventScroll: true });
    }
    if (sel) {
      var last = UI.sequenceTrackView(sel.t, song, project).length - 1;
      if (sel.s > last || sel.anchor > last) {
        closePop();
        sel.s = Math.min(sel.s, last);
        sel.anchor = Math.min(sel.anchor, last);
        if (focused?.matches('.cell')) cellEls[sel.t][Math.min(sel.s, view - 1)].focus({ preventScroll: true });
      }
    }
    paintEditRange();
    paintGridEdge();
  }
  function selectCell(t, s, extend) {
    stopSequenceAudition();
    var { pattern, following } = UI.sequenceTrackView(t);
    var anchor = extend && sel?.t === t && selection() ? sel.anchor : s;
    closePop();
    sel = { t: t, p: pattern, s: s, anchor: anchor, following };
    if (playback.selection()) playback.clearRange();
  }
  var currentCell, tabStop, rangeCells = [];
  function paintTrackMutes() {
    rowEls.forEach(function (ui, track) {
      var pressed = M.tracks[track].muted;
      ui.row.classList.toggle('mutedrow', sequenceMuted(track));
      ui.mb.classList.toggle('on', pressed);
      ui.mb.setAttribute('aria-pressed', String(pressed));
    });
  }
  function paintEditRange() {
    var range = selection();
    var focusedTrack = range?.track ?? (ST.isConnected() ? -1 : M.selectedTrack);
    rowEls.forEach(function (ui, index) { ui.row.classList.toggle('selrow', index === focusedTrack); });
    var row = range && cellEls[range.track], cursor = row?.[sel?.s];
    if (currentCell !== cursor) {
      if (currentCell) {
        currentCell.classList.remove('sel', 'edit-cursor');
        currentCell.removeAttribute('aria-current');
      }
      if (cursor) {
        cursor.classList.add('sel');
        cursor.setAttribute('aria-current', 'true');
      }
      currentCell = cursor;
    }
    cursor?.classList.toggle('edit-cursor', !!clipboard);
    var nextStop = cursor || cellEls[range?.track ?? M.selectedTrack]?.[0];
    if (tabStop !== nextStop) {
      if (tabStop) tabStop.tabIndex = -1;
      if (nextStop) nextStop.tabIndex = 0;
      tabStop = nextStop;
    }
    rangeCells.forEach(function (cell) { cell.classList.remove('edit-range'); });
    rangeCells = [];
    if (range?.length > 1 && row[range.start]) {
      rangeCells = row.slice(range.start, range.start + range.length);
      rangeCells.forEach(function (cell) { cell.classList.add('edit-range'); });
      rangeOutline.style.setProperty('--range-start', range.start);
      rangeOutline.style.setProperty('--range-length', rangeCells.length);
      row[range.start].closest('.cells').append(rangeOutline);
    } else rangeOutline.remove();
  }
  function selection() {
    if (!sel) return null;
    var lane = UI.sequenceTrackView(sel.t);
    // A cold Pattern still has a selection. Content is fetched by the operation that needs it.
    if (lane.pattern !== sel.p || lane.following !== !!sel.following) return null;
    return { track: sel.t, pattern: sel.p, start: Math.min(sel.anchor, sel.s), length: Math.abs(sel.anchor - sel.s) + 1 };
  }
  function stepLabel(track, pattern, step) {
    return ST.TRACKS[track].name + ' ' + UI.PAT[pattern] + ' 第 ' + (step + 1) + ' 格';
  }
  function editDrumStep(track, step, method, fields, label) {
    var pattern = M.tracks[track].pattern, before = edit.readRange(track, pattern, step, 1), after = structuredClone(before);
    if (method === 'toggleDrumStep') return edit.setDrumStep(track, step, fields.on, fields.vel, label + stepLabel(track, pattern, step));
    if (method === 'clearDrumLockAt') delete after.details[step][fields.field];
    else after.details[step][fields.field] = fields.value;
    return edit.patterns.commit(edit.rangeEntry(track, pattern, step, 1, before, after, { label: label + stepLabel(track, pattern, step) }));
  }
  function editStepNotes(track, pattern, step, label, change) {
    var before = edit.readRange(track, pattern, step, 1);
    return edit.patterns.commit(edit.rangeEntry(track, pattern, step, 1, before,
      { notes: change(before.notes) }, { label: label + stepLabel(track, pattern, step) }));
  }
  async function loadSelection(selected, editing) {
    refreshSelection();
    // Selection reads can be abandoned. A drum toggle is a separate edit that still needs its data.
    const read = editing ? null : (selectionRead = new AbortController());
    const ready = await UI.ensurePattern(selected.t, selected.p, read?.signal);
    if (selectionRead === read) selectionRead = null;
    return ready && (editing || sel === selected);
  }
  async function cellClick(t, s, e) {
    var lane = UI.sequenceTrackView(t), following = lane.following;
    if (following && !lane.loaded) return;
    if (s >= lane.length) { UI.toast('超出 Pattern 长度（' + lane.length + ' 格）——点行尾的数字可以改长度'); return; }
    selectCell(t, s, e.shiftKey);
    const selected = sel, toggle = ST.isDrum(t) && !following && !e.shiftKey;
    if (!lane.loaded && (!await loadSelection(selected, toggle) || s >= UI.len(t))) return;
    if (toggle) {
      var on = !UI.hasStep(t, s);
      editDrumStep(t, s, 'toggleDrumStep', { on }, on ? '点亮 ' : '移除 ');
    }
    if (sel !== selected) return;
    if (sel && !inspectorPanel) setInspector('detail');
    var noteTrack = ST.isNote(t) && !ST.isDrumKit(t);
    var quickNotes = noteTrack && !following && e.altKey;
    if (noteTrack && !e.shiftKey && !quickNotes) UI.pianoRoll.show(s, !UI.pianoRoll.isOpen());
    refreshSelection();
    cellEls[t][s]?.focus({ preventScroll: true });
    if (quickNotes) openPop(t, s, cellEls[t][s]);
  }
  function hasContent(content) {
    return content.notes ? content.notes.length > 0 : Object.keys(content.steps).length > 0 || Object.keys(content.details).length > 0;
  }
  async function editSteps(action) {
    if (ST.songPlayback()) return;
    if (action === 'undo' || action === 'redo') { await edit.patterns[action](); return; }
    var range = selection();
    if (!range || edit.patterns.busy()) return;
    var t = range.track, p = range.pattern, type = ST.project().types[t], project = M.project;
    if (!await UI.ensurePattern(t, p)) return;
    var source = action === 'paste' ? clipboard : {
      type: type, track: t, pattern: p, start: range.start, length: range.length, content: edit.readRange(t, p, range.start, range.length)
    };
    if (action === 'copy') { clipboard = source; paintEditRange(); return; }
    if (!source) return;
    if (type !== source.type) { UI.toast('请选择同类型轨道粘贴'); return; }
    var start = action === 'duplicate' ? range.start + range.length : range.start;
    if (start + source.length > UI.len(t)) { UI.toast('超出当前 Pattern 的 ' + UI.len(t) + ' 格'); return; }
    var before = edit.readRange(t, p, start, source.length);
    if (action === 'remove' && !hasContent(before)) return;
    var destination = source.length === 1 ? String(start + 1) : (start + 1) + '–' + (start + source.length);
    if (action !== 'remove' && hasContent(before)) {
      var overwrite = await UI.confirmAction({
        title: '替换 ' + ST.TRACKS[t].name + ' ' + UI.PAT[p] + ' 的第 ' + destination + ' 格？',
        detail: '工程 ' + (project + 1) + ' 的目标格已有内容。这次操作会替换这些格子的原内容，可以在「音序」工具栏撤销。',
        action: action === 'paste' ? '粘贴并替换' : '重复并替换'
      });
      if (!overwrite || ST.songPlayback() || M.project !== project || M.tracks[t].pattern !== p) return;
    }
    var after = action === 'remove' ? before.notes ? { notes: [] } : { steps: {}, details: {} } : edit.shiftRange(source.content, start - source.start);
    var originalSelection = sel, originalFocus = document.activeElement;
    var actionName = { paste: '粘贴到 ', duplicate: '重复到 ', remove: '删除 ' }[action];
    var label = actionName + ST.TRACKS[t].name + ' ' + UI.PAT[p] + ' 第 ' + destination + ' 格';
    if (!(await edit.patterns.commit(edit.rangeEntry(t, p, start, source.length, before, after, { label })))) return;
    if (M.project !== project || M.tracks[t].pattern !== p || sel !== originalSelection ||
        $('sequence').hidden || !$('tab-seq').classList.contains('on') ||
        (document.activeElement !== originalFocus && document.activeElement !== document.body)) return;
    sel = { t: t, p: p, anchor: start, s: start + source.length - 1 };
    if (sel.s >= view) setStepView([16, 32, 64, 128].find(function (steps) { return steps > sel.s; }));
    else refreshSelection();
    cellEls[t][sel.s].focus({ preventScroll: true });
    cellEls[t][sel.anchor].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function moveSteps(offset) {
    var range = selection();
    if (!range || edit.patterns.busy()) return;
    var { track, pattern, start, length } = range;
    var end = start + length, boundary = offset < 0 ? start - 1 : end;
    if (boundary < 0 || boundary >= UI.len(track)) return;
    if (!await UI.ensurePattern(track, pattern)) return;
    var source = edit.readRange(track, pattern, start, length);
    if (!hasContent(source)) return;
    if (hasContent(edit.readRange(track, pattern, boundary, 1))) {
      return UI.toast(stepLabel(track, pattern, boundary) + '已有内容，请先腾出这一格');
    }
    var from = Math.min(start, start + offset), selected = sel, project = M.project;
    var before = edit.readRange(track, pattern, from, length + 1);
    var label = '移动 ' + ST.TRACKS[track].name + ' ' + UI.PAT[pattern] + ' 第 ' +
      (length === 1 ? start + 1 : (start + 1) + '–' + end) + ' 格';
    var destination = { ...selected, anchor: selected.anchor + offset, s: selected.s + offset };
    function followSelection(expected, next) {
      if (M.project !== project || sel !== expected || M.tracks[track].pattern !== pattern || !sequenceVisible()) return;
      sel = next;
      if (sel.s >= view) setStepView([16, 32, 64, 128].find(function (steps) { return steps > sel.s; }));
      else refreshSelection();
      cellEls[track][sel.s]?.focus({ preventScroll: true });
      cellEls[track][sel.s]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    var entry = edit.rangeEntry(track, pattern, from, length + 1, before, edit.shiftRange(source, offset), { label });
    entry.onReplay = function (undo) {
      if (undo) followSelection(destination, selected);
      else followSelection(selected, destination);
    };
    if (await edit.patterns.commit(entry)) followSelection(selected, destination);
  }
  async function openStepMenu(t, s, event, anchor) {
    event.preventDefault();
    if (ST.songPlayback()) {
      cellClick(t, s, event);
      return;
    }
    if (s >= UI.len(t)) return;
    var range = selection();
    if (range?.track !== t || s < range.start || s >= range.start + range.length) selectCell(t, s, false);
    if (!UI.sequenceTrackView(t).loaded && (!await loadSelection(sel, false) || s >= UI.len(t))) return;
    paintEditRange();
    renderDetail();
    schedulePaint();
    range = selection();
    var content = edit.readRange(t, range.pattern, range.start, range.length);
    var destination = anchor ? detail.querySelector('.step-edit-menu') : cellEls[t][s];
    var restoreFocus = function () { (destination.isConnected ? destination : cellEls[t][s])?.focus({ preventScroll: true }); };
    edit.openMenu(event, destination, {
      edit: !anchor && function () {
        selectCell(t, s, false);
        setInspector('detail');
        refreshSelection();
      },
      motion: range.length > 1 && ST.isDrum(t) && function () { openDrumMotion(range, restoreFocus); },
      moveEarlier: hasContent(content) && range.start > 0 && function () { moveSteps(-1); },
      moveLater: hasContent(content) && range.start + range.length < UI.len(t) && function () { moveSteps(1); },
      copy: function () { editSteps('copy'); },
      paste: clipboard && clipboard.type === ST.project().types[t] && range.start + clipboard.length <= UI.len(t) && function () { editSteps('paste'); },
      duplicate: range.start + 2 * range.length <= UI.len(t) && function () { editSteps('duplicate'); },
      remove: hasContent(content) && function () { editSteps('remove'); }
    }, restoreFocus);
  }
  grid.addEventListener('pointerdown', function (event) {
    var button = event.target.closest('.cell');
    if (!button || ST.songPlayback() || button.classList.contains('out') || event.button !== 0 || event.pointerType !== 'mouse') return;
    rangeDrag = { id: event.pointerId, t: +button.dataset.track, anchor: +button.dataset.step, previous: sel, moved: false };
  });
  window.addEventListener('pointermove', function (event) {
    if (!rangeDrag || event.pointerId !== rangeDrag.id) return;
    var button = document.elementFromPoint(event.clientX, event.clientY)?.closest('#grid .cell');
    if (!button || +button.dataset.track !== rangeDrag.t || button.classList.contains('out')) return;
    var step = +button.dataset.step;
    if (!rangeDrag.moved && step === rangeDrag.anchor) return;
    if (!rangeDrag.moved) selectCell(rangeDrag.t, rangeDrag.anchor, false);
    rangeDrag.moved = true;
    sel.s = step;
    paintEditRange();
  });
  window.addEventListener('pointerup', function (event) {
    if (!rangeDrag || event.pointerId !== rangeDrag.id) return;
    var moved = rangeDrag.moved;
    rangeDrag = null;
    if (!moved) return;
    skipClick = true;
    setTimeout(function () { skipClick = false; }, 0);
    if (!inspectorPanel) setInspector('detail');
    refreshSelection();
    cellEls[sel.t][sel.s]?.focus({ preventScroll: true });
  }, true);
  window.addEventListener('pointercancel', function (event) {
    if (!rangeDrag || event.pointerId !== rangeDrag.id) return;
    sel = rangeDrag.previous;
    rangeDrag = null;
    paintEditRange();
  });
  function removeStep(t, s) {
    if (ST.isDrumKit(t)) { UI.toast('点详情里亮着的琴键，移除对应的鼓声'); return; }
    selectCell(t, s, false);
    closePop(); editSteps('remove');
  }

  /* ---------- piano-roll popover ---------- */
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function openPop(t, s, anchor) {
    closePop();
    var project = M.project, pattern = M.tracks[t].pattern;
    var popup = pop = h('div', { class: 'pop' });
    var hd = h('div', { class: 'hd' }, '<span class="lbl">' + ST.TRACKS[t].name + ' · 第 ' + (s + 1) + ' 格 · 点选音（可多选成和弦）</span>');
    var x = h('button', { type: 'button', class: 'btn ghost', style: 'padding:2px 8px', 'aria-label': '关闭音符编辑' }, '×'); x.onclick = closePop; hd.appendChild(x);
    pop.appendChild(hd);
    var roll = h('div', { class: 'roll' });
    var stp = ST.SCALE_STEPS[M.scale] || [], inScale = {};
    stp.forEach(function (d) { inScale[(d + M.key) % 12] = 1; });
    function paintRoll() {
      var on = {}; UI.synthNotes(t).forEach(function (n) { if (n.step === s) on[n.note] = 1; });
      roll.querySelectorAll('div').forEach(function (d) { d.classList.toggle('on', !!on[+d.dataset.n]); });
    }
    for (var n = 96; n >= 24; n--) (function (n) {
      var blk = [1, 3, 6, 8, 10].indexOf(n % 12) >= 0;
      var d = h('div', { class: (blk ? 'blk' : '') + (inScale[n % 12] ? ' inscale' : ''), 'data-n': n }, ST.noteName(n));
      d.onclick = function () {
        UI.ensurePattern(t, pattern).then(function (ready) {
          if (!ready || pop !== popup || !sequenceVisible() || M.project !== project || M.tracks[t].pattern !== pattern ||
              sel?.t !== t || sel.s !== s || !ST.isNote(t) || s >= UI.len(t)) return;
          var had = UI.synthNotes(t, pattern).some(function (q) { return q.step === s && q.note === n; });
          editStepNotes(t, pattern, s, (had ? '移除 ' : '添加 ') + ST.noteName(n) + ' · ', function (notes) {
            if (had) return notes.filter(function (q) { return q.note !== n; });
            return notes.concat({ step: s, note: n, vel: notes[0]?.vel ?? 100, gate: notes[0]?.gate ?? 120 });
          }).then(function (ok) {
            if (!ok) return;
            if (!had) { ST.preview({ track: t, note: n }); UI.lastNote = n; }
            paintRoll();
          });
        });
      };
      roll.appendChild(d);
    })(n);
    pop.appendChild(roll);
    pop.appendChild(h('p', { class: 'sub', style: 'margin:8px 0 0;font-size:11px' }, '青色键属于 ' + ST.NOTE_NAMES[M.key] + ' ' + ST.SCALES[M.scale]));
    document.body.appendChild(pop);
    var r = anchor.getBoundingClientRect(), W = 250, H = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left - W / 2 + r.width / 2)) + 'px';
    pop.style.top = (r.bottom + H + 10 < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - H - 6)) + 'px';
    paintRoll();
    var first = roll.querySelector('.on') || roll.querySelector('[data-n="' + UI.lastNote + '"]');
    if (first) roll.scrollTop = first.offsetTop - 110;
  }
  document.addEventListener('pointerdown', function (e) { if (pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('.cell'))) closePop(); });

  /* ---------- step detail ---------- */
  function fld(label, min, max, step, val, fmt, onchange, labelledBySelector) {
    var f = h('label', { class: labelledBySelector ? 'fld lock-value' : 'fld' });
    var i = h('input', { type: 'range', min: min, max: max, step: step, value: val, 'aria-label': label });
    var readout = h('span', { class: 'fld-value', 'aria-hidden': 'true' });
    i.oninput = function () {
      var value = +i.value, formatted = fmt(value);
      i.setAttribute('aria-valuetext', formatted);
      readout.textContent = formatted;
    };
    i.onchange = function () { onchange(+i.value); };
    i.oninput();
    if (!labelledBySelector) f.appendChild(h('span', { class: 'fld-label' }, label));
    f.append(i, readout);
    return f;
  }
  var lockLabels = { pitchLock: '音高', panLock: '声像', attackLock: '起音', decayLock: '衰减',
    cutoffLock: '滤波截止', resonanceLock: '共振', reverbLock: '混响发送', delayLock: '延迟发送',
    eqHighLock: 'EQ 高', eqLowLock: 'EQ 低' };
  function openDrumMotion({ track, pattern, start, length }, restoreFocus) {
    if (ST.isConnected() && (!ST.hasPatternContent(track, pattern) || M.playing || M.busy)) {
      UI.toast('停播并读取工程后可编辑旋钮变化');
      return;
    }
    var dialog = $('drumMotion'), form = dialog.querySelector('form'), project = M.project;
    var field = $('drumMotionField'), first = $('drumMotionStart'), last = $('drumMotionEnd'), status = $('drumMotionStatus');
    var before = edit.readRange(track, pattern, start, length);
    $('drumMotionRange').textContent = ST.TRACKS[track].name + ' · Pattern ' + UI.PAT[pattern] + ' · 第 ' + (start + 1) + '–' + (start + length) + ' 格';
    field.replaceChildren(...ST.drumLocks.map(function (lock) { return new Option(lockLabels[lock.key], lock.key); }));
    field.value = sel?.lock || 'cutoffLock';
    if (!field.value) field.value = 'cutoffLock';
    field.onchange = function () {
      var lock = ST.drumLocks.find(function (item) { return item.key === field.value; });
      var current = Math.max(lock.min, Math.min(lock.max, UI.ccVal(track, lock.code)));
      first.min = last.min = lock.min; first.max = last.max = lock.max;
      first.value = before.details[start]?.[lock.key] ?? current;
      last.value = before.details[start + length - 1]?.[lock.key] ?? current;
      var count = Object.values(before.details).filter(function (detail) { return detail[lock.key] != null; }).length;
      status.textContent = count ? '会替换选区内此参数已有的 ' + count + ' 个值。' : '起点和终点之间逐格过渡。';
    };
    field.onchange();
    $('closeDrumMotion').onclick = function () { dialog.close(); };
    dialog.onclose = restoreFocus;
    form.onsubmit = async function (event) {
      event.preventDefault();
      if (M.project !== project || M.tracks[track].pattern !== pattern) { dialog.close(); return UI.toast('轨道或 Pattern 已变更，请重新选择'); }
      var from = Number(first.value), to = Number(last.value), after = structuredClone(before);
      for (var step = 0; step < length; step++) {
        var detail = after.details[start + step] ??= {};
        detail[field.value] = Math.round(from + (to - from) * step / (length - 1));
      }
      dialog.close();
      var label = '调整 ' + ST.TRACKS[track].name + ' ' + UI.PAT[pattern] + ' 第 ' +
        (start + 1) + '–' + (start + length) + ' 格的' + lockLabels[field.value];
      await edit.patterns.commit(edit.rangeEntry(track, pattern, start, length, before, after, { label }));
    };
    dialog.showModal();
    field.focus();
  }
  function renderDrumLocks(t, p, s, stepDetail, hasHit, actions) {
    var options = hasHit ? ST.drumLocks : ST.drumLocks.filter(function (lock) { return stepDetail[lock.key] != null; });
    if (!options.length) { detail.appendChild(h('p', { class: 'empty' }, '空格子。')); return; }
    var lock = options.find(function (entry) { return entry.key === sel.lock; }) ||
      options.find(function (entry) { return stepDetail[entry.key] != null; }) || options[0];
    var name = lockLabels[lock.key], value = stepDetail[lock.key];
    var section = h('div', { class: 'step-locks' });
    detail.appendChild(section);
    if (options.length > 1) {
      var row = h('label', { class: 'lock-choice' }, hasHit ? '参数锁' : '旋钮动作');
      var choose = h('select', { 'aria-label': '选择参数锁' });
      options.forEach(function (entry) { choose.add(new Option(lockLabels[entry.key] + (stepDetail[entry.key] == null ? '' : ' ✓'), entry.key)); });
      choose.value = lock.key;
      choose.onchange = function () { sel.lock = choose.value; renderDetail(); };
      row.appendChild(choose); section.appendChild(row);
    }
    function display(raw) {
      var offset = raw - 64;
      if (lock.key === 'pitchLock') return (offset > 0 ? '+' : '') + offset + ' 半音';
      if (lock.key === 'eqHighLock' || lock.key === 'eqLowLock') return (offset > 0 ? '+' : '') + offset / 2 + ' dB';
      return String(raw);
    }
    function set(value) { editDrumStep(t, s, 'setDrumStepDetail', { field: lock.key, value: value }, '调整' + name + '锁 · '); }
    if (value == null) {
      var add = h('button', { type: 'button', class: 'btn ghost' }, '锁定' + name);
      add.onclick = function () { set(UI.ccVal(t, lock.code)); };
      actions.appendChild(add);
      return;
    }
    if (hasHit) section.appendChild(fld(name + '锁', lock.min, lock.max, 1, value, display, set, true));
    else section.appendChild(h('p', { class: 'empty' }, name + '动作　' + display(value)));
    var clearStep = h('button', { type: 'button', class: 'btn ghost' }, '清除此锁');
    clearStep.onclick = function () { editDrumStep(t, s, 'clearDrumLockAt', { field: lock.key }, '清除' + name + '锁 · '); };
    actions.appendChild(clearStep);
    var clear = h('button', { type: 'button', class: 'btn ghost' }, '清除本 Pattern 的' + name + '锁');
    clear.onclick = async function () {
      var project = M.project, online = ST.isConnected();
      if (await UI.confirmAction({
        title: '清除 ' + name + ' 的参数锁和动作？',
        detail: (online ? '真机' : '网页') + '工程 ' + (project + 1) + ' 的 ' + ST.TRACKS[t].name + ' Pattern ' + UI.PAT[p] +
          ' 中，所有格子的' + name + '锁和旋钮动作都会清除。鼓点和其他参数保留。',
        action: '清除' + name + '锁'
      }) && M.project === project && M.tracks[t].pattern === p && ST.isConnected() === online) {
        UI.run('clearDrumLocks', { track: t, pattern: p, project: project, field: lock.key });
      }
    };
    actions.appendChild(clear);
  }
  function renderDetail() {
    var control = document.activeElement.closest('#detail :is(input, select)');
    detail.innerHTML = '';
    fillDetail();
    if (ST.songPlayback()) detail.querySelectorAll('input, select, button').forEach(function (item) { item.disabled = true; });
    if (control) {
      var label = CSS.escape(control.getAttribute('aria-label'));
      detail.querySelector('[aria-label="' + label + '"]')?.focus({ preventScroll: true });
    }
  }
  function fillDetail() {
    if (!sel) {
      detail.innerHTML = '<p class="empty">选一个格子</p>';
      return;
    }
    var t = sel.t, s = sel.s, nm = ST.TRACKS[t].name, pr = ST.project(), p = sel.p;
    var heading = h('div', { class: 'step-heading' }), range = selection();
    var menuButton = h('button', { type: 'button', class: 'step-edit-menu', 'aria-label': '格子编辑操作', 'aria-haspopup': 'menu', title: '格子编辑操作' }, '…');
    menuButton.onclick = function (event) { openStepMenu(t, s, event, menuButton); };
    heading.append(h('strong', null, nm),
      h('span', null, UI.PAT[p] + ' · 第 ' + (range && range.length > 1 ? (range.start + 1) + '–' + (range.start + range.length) : s + 1) + ' 格'),
      menuButton);
    detail.appendChild(heading);
    if (range?.length > 1 || !UI.sequenceTrackView(t).loaded) return;
    if (ST.isDrumKit(t)) {
      var sounds = (pr.notes[t][p] || []).filter(function (note) { return note.step === s; });
      var keys = h('div', { class: 'notes' });
      ST.DRUMKIT_NOTES.forEach(function (note, index) {
        var key = index + 1;
        var active = sounds.some(function (sound) { return sound.note === note; });
        var focused = M.tracks[t].drumKitKey === index;
        var button = h('button', { type: 'button', class: 'chip' + (active ? ' on' : '') + (focused ? ' focused-key' : ''), 'aria-label': '琴键 ' + key, 'aria-pressed': String(active) }, key);
        button.onclick = async function () {
          if (!await UI.ensurePattern(t, p)) return;
          var before = edit.readRange(t, p, s, 1);
          var active = before.notes.some(sound => sound.note === note);
          if (!M.busy) UI.run('selectDrumKitKey', { track: t, key: index });
          var notes = active ? before.notes.filter(item => item.note !== note) :
            before.notes.concat({ step: s, note: note, vel: 100, gate: 120 });
          var label = (active ? '移除 ' : '加入 ') + stepLabel(t, p, s) + '的琴键 ' + key;
          edit.patterns.commit(edit.rangeEntry(t, p, s, 1, before, { notes }, { label }));
        };
        keys.appendChild(button);
      });
      detail.appendChild(keys);
      return;
    }
    var actions = h('div', { class: 'step-actions' });
    if (ST.isDrum(t)) {
      var v = pr.drum[t][p][s], stepDetail = pr.drumDetails[t][p][s] || {};
      if (v == null) {
        renderDrumLocks(t, p, s, stepDetail, false, actions);
        if (actions.childElementCount) detail.appendChild(actions);
        return;
      }
      detail.appendChild(fld('力度', 1, 127, 1, v, String, function (nv) {
        editDrumStep(t, s, 'toggleDrumStep', { on: true, vel: nv }, '调整力度 · ');
      }));
      [
        ['微时序', 'microTiming', -60, 59, function (value) { return value + ' tick'; }],
        ['子步', 'substep', 0, 4, function (value) { return value ? '第 ' + value + ' 档' : '关'; }],
        ['触发概率', 'probability', 0, 7, function (value) { return value ? (8 - value) + ' / 8 档' : '最高档'; }]
      ].forEach(function (field) {
        detail.appendChild(fld(field[0], field[2], field[3], 1, stepDetail[field[1]] || 0, field[4], function (value) {
          editDrumStep(t, s, 'setDrumStepDetail', { field: field[1], value: value }, '调整' + field[0] + ' · ');
        }));
      });
      var audition = h('button', { type: 'button', class: 'btn ghost', title: '用真机试听这格的力度和参数锁' }, '试听这格');
      audition.onclick = async function () {
        audition.disabled = true;
        try { await playSelection({ start: s, end: s + 1, tracks: [{ track: t, pattern: p }] }); }
        finally { audition.disabled = false; }
      };
      actions.appendChild(audition);
      renderDrumLocks(t, p, s, stepDetail, true, actions);
    } else {
      var ns = UI.synthNotes(t, p).filter(function (n) { return n.step === s; });
      if (!ns.length) { detail.appendChild(h('p', { class: 'empty' }, '在卷帘中添加音符。')); return; }
      var chips = h('div', { class: 'notes' });
      var selected = ns.length === 1 ? ns[0] : ns.find(function (n) { return sel.note === n.note && sel.tickOffset === (n.tickOffset || 0); });
      ns.forEach(function (n) {
        var c = h('button', { class: 'chip' + (selected === n ? ' on' : ''), title: '选择音符' }, ST.noteName(n.note));
        c.onclick = function () { sel.note = n.note; sel.tickOffset = n.tickOffset || 0; renderDetail(); }; chips.appendChild(c);
      });
      detail.appendChild(chips);
      if (selected) {
        var upd = function (key, value, caption) {
          editStepNotes(t, p, s, '调整' + caption + ' · ', function (notes) {
            var index = notes.findIndex(function (note) {
              return note.note === selected.note && (note.tickOffset || 0) === (selected.tickOffset || 0);
            });
            return notes.map(function (note, i) { return i === index ? { ...note, [key]: value } : note; });
          });
        };
        detail.appendChild(fld('力度', 1, 127, 1, selected.vel, String, function (v) { upd('vel', v, '力度'); }));
        detail.appendChild(fld('音长', 15, 15360, 15, selected.gate, function (g) { return (g / 120).toFixed(g % 120 ? 2 : 0) + ' 格'; }, function (v) { upd('gate', v, '音长'); }));
      }
    }
    var del = h('button', { type: 'button', class: 'btn ghost step-delete' }, '删除这一格');
    del.onclick = function () { removeStep(t, s); };
    actions.appendChild(del);
    detail.appendChild(actions);
  }
  $('sequence').addEventListener('keydown', function (e) {
    if (!e.target.closest('#grid .cell,#detail') || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (ST.songPlayback()) {
      edit.useShortcut(e, function () { UI.togglePlay(); }, ['play']);
      return;
    }
    var target = e.target.closest('.cell');
    if (target) {
      if (target.classList.contains('out')) return;
      var range = selection(), focusedTrack = +target.dataset.track, focusedStep = +target.dataset.step;
      if (range?.track !== focusedTrack || focusedStep < range.start || focusedStep >= range.start + range.length)
        selectCell(focusedTrack, focusedStep, false);
    }
    if (!sel) return;
    var t = sel.t, s = sel.s;
    if (edit.useShortcut(e, function (action) {
      if (action === 'play') UI.togglePlay();
      else if (action === 'menu') openStepMenu(t, s, e);
      else editSteps(action);
    }, ['copy', 'paste', 'duplicate', 'remove', 'undo', 'redo', 'menu', 'play'])) return;
    if (target && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (!e.repeat) moveSteps(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    // Option/Alt + vertical arrows always moves to another track, including on a pitched note.
    var vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    if (target && vertical && !e.metaKey && !e.ctrlKey && (e.altKey || !ST.isNote(t) || !UI.sequenceTrackView(t).loaded || !UI.hasStep(t, s))) {
      e.preventDefault();
      var nextTrack = Math.max(0, Math.min(ST.TRACKS.length - 1, t + (e.key === 'ArrowDown' ? 1 : -1)));
      selectCell(nextTrack, Math.min(s, view - 1, UI.len(nextTrack) - 1), false);
      refreshSelection();
      cellEls[nextTrack][sel.s].focus();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && sel.anchor !== s) { selectCell(t, s, false); refreshSelection(); return; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      selectCell(t, Math.max(0, Math.min(Math.min(view, UI.len(t)) - 1, s + (e.key === 'ArrowRight' ? 1 : -1))), e.shiftKey);
      refreshSelection();
      if (cellEls[t][sel.s]) cellEls[t][sel.s].focus();
    }
    else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && ST.isNote(t) && UI.hasStep(t, s)) {
      e.preventDefault(); var d = e.key === 'ArrowUp' ? (e.shiftKey ? 12 : 1) : (e.shiftKey ? -12 : -1);
      var p = sel.p;
      editStepNotes(t, p, s, '移调 · ', function (notes) {
        if (notes.some(function (note) { return note.note + d < 0 || note.note + d > 127; })) return notes;
        return notes.map(function (note) { return { ...note, note: note.note + d }; });
      }).then(function (ok) {
        if (!ok) return;
        UI.lastNote = edit.readRange(t, p, s, 1).notes.at(-1).note;
        ST.preview({ track: t, note: UI.lastNote });
      });
    }
  });

  /* ---------- parameter drawer ---------- */
  var COMMON = [[7, '音量'], [10, '声像'], [74, '截止'], [71, '共振'], [73, '起音'], [75, '衰减'], [91, '混响'], [94, '延迟'], [20, 'EQ 高', 40, 88], [21, 'EQ 低', 40, 88]];
  var DRUMP = [[25, '鼓音高', 40, 88]];
  var SYNP = [[26, 'MONO/POLY', 0, 2], [5, '滑音时间'], [27, '琶音类型'], [28, '琶音门限'], [29, '琶音速度']];
  var DXP = [[116, 'FM 算法'], [117, '调制量'], [118, '频率'], [119, '反馈']];
  var drawerFor = '', refreshSound;
  function soundNumberControls(fields) {
    var details = h('details', { class: 'sound-numbers' });
    details.append(h('summary', null, '音色编号'), fields);
    return details;
  }
  function muteKeyButton(track, key) {
    var button = h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': 'false' }, '静音');
    button.onclick = function () {
      UI.run(track === 10 ? 'setSamplerMute' : 'setDrumKitMute', { track: track, key: key, on: !ST.keyMute(track, key) });
    };
    return button;
  }

  function paintKeyMutes(chooser, button, track, key) {
    chooser.querySelectorAll('button').forEach(function (choice, index) {
      var on = ST.keyMute(track, index) === true;
      choice.classList.toggle('kit-muted', on);
      choice.setAttribute('aria-label', '选琴键 ' + (index + 1) + (on ? '（已静音）' : ''));
    });
    paintKeyMute(button, track, key);
  }
  function paintKeyMute(button, track, key) {
    var muted = ST.keyMute(track, key);
    button.setAttribute('aria-pressed', String(muted === true));
    button.disabled = !!M.busy || ST.isConnected() && (!ST.isDuplex() || muted == null);
  }

  function renderDrawer() {
    var t = UI.sequenceEditTrack();
    var kit = ST.isDrumKit(t), kind = kit ? 'kit' : ST.isDrum(t) ? 'drum' : 'note';
    var key = kit ? M.tracks[t].drumKitKey : t === 10 ? M.samplerKey : -1, scope = [M.project, t, kind, key, ST.isConnected()].join(':');
    if (inspectorPanel === 'soundPane' && $('tab-seq').classList.contains('on') && !$('sequence').hidden) {
      UI.openLibraryPicker?.(t, key < 0 ? undefined : key);
    }
    var master = effectScope === 'master';
    var effect = ST.isDuplex() && ST.hasCurrentProject()
      ? ST.currentEffect(master ? { scope: 'master' } : { scope: 'single', track: t }) : null;
    fxPresetName.textContent = effect ? UI.effectName(effect) : '';
    Array.from(fxScopes.children).forEach(function (button, i) {
      var active = master === (i === 1);
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
    });
    $('drawerTrack').textContent = master ? 'ALL' : ST.TRACKS[t].name;
    $('drawerBody').hidden = master;
    var type = $('trackType');
    type.hidden = t >= 7 || !ST.isDuplex();
    type.disabled = !!M.busy || M.playing || M.recording || M.sampling;
    type.value = ST.project().types[t];
    type.onchange = async function () {
      var requested = type.value, slot = M.project + 1;
      var name = type.selectedOptions[0].text;
      type.value = ST.project().types[t];
      if (!await UI.confirmAction({
        title: '把 ' + ST.TRACKS[t].name + ' 切为' + name + '？',
        detail: '这会清空真机工程 ' + slot + ' 中这条轨的 6 个 Pattern。Studio 会先下载当前工程的备份，以便恢复。',
        action: '备份并切换轨型'
      }) || M.project + 1 !== slot) return;
      try {
        await ST.changeTrackType({ project: slot - 1, track: t, type: requested, onBackup: async function (frames) {
          UI.downloadFile(await window.SeqtrakProjectArchive.encode([{ slot: slot, frames: frames }]));
        } });
      } catch (error) { UI.error(error.message); }
    };
    var body = $('drawerBody'), soundSettings = $('soundSettings');
    if (drawerFor === scope) {
      body.querySelectorAll('.kn[data-cc]').forEach(function (k) { k.setValue(UI.ccVal(t, +k.dataset.cc)); });
      if (refreshSound) refreshSound();
      return;
    }
    drawerFor = scope; refreshSound = null; body.replaceChildren(); soundSettings.replaceChildren();
    var list = kit ? COMMON.slice(0, 2) : t === 10 ? COMMON.filter(function (d) { return ![7, 10, 73, 75].includes(d[0]); }) :
      COMMON.concat(ST.isDrum(t) ? DRUMP : SYNP).concat(t === 9 ? DXP : []);
    var box = h('div', { class: 'pknobs' });
    list.forEach(function (d) {
      var k = UI.knob({ label: d[1], min: d[2] == null ? 0 : d[2], max: d[3] == null ? 127 : d[3], value: UI.ccVal(t, d[0]), size: 48, showVal: true,
        fmt: d[0] === 26 ? function (v) { return ['MONO', 'POLY', 'CHORD'][v] || v; } : null,
        onChange: UI.soundHistory.parameter(t, d[0], d[1]) });
      k.dataset.cc = d[0]; box.appendChild(k);
    });
    if (t !== 10) body.appendChild(box);
    if (kit) {
      var form = h('div', { class: 'sound kit-sound' });
      var audition = h('button', { type: 'button', class: 'btn ghost' }, '试听');
      audition.onclick = function () { ST.preview({ track: t, note: ST.DRUMKIT_NOTES[key] }); };
      var mute = muteKeyButton(t, key);
      var bank = h('input', { type: 'number', min: 0, max: 47, 'aria-label': 'Bank' });
      var program = h('input', { type: 'number', min: 0, max: 127, 'aria-label': 'Program' });
      var apply = h('button', { type: 'button', class: 'btn ghost' }, '换音色');
      var retry = h('button', { type: 'button', class: 'btn ghost', hidden: '' }, '读取音色');
      var fields = h('div', { class: 'row' }), heading = h('div', { class: 'kit-heading' });
      var attempted = false, busy = false, displayedSound;
      function readSound() {
        attempted = busy = true; retry.hidden = true;
        ST.readDrumKitSound({ track: t, key: key }).then(function () {
          busy = false; refresh();
        }, function () { busy = false; retry.hidden = false; refresh(); });
      }
      function refresh() {
        if (!form.isConnected || drawerFor !== scope) return;
        var sound = ST.project().kitSounds[t][key], connected = ST.isConnected();
        if (inspectorPanel !== 'soundPane' || !$('tab-seq').classList.contains('on') || $('sequence').hidden) return;
        paintKeyMute(mute, t, key);
        if (connected && !sound && !attempted && !M.busy) readSound();
        if (sound && sound !== displayedSound) {
          displayedSound = sound;
          bank.value = sound.bank;
          program.value = sound.program;
        }
        bank.disabled = program.disabled = apply.disabled = !connected || !sound || busy || !!M.busy;
        audition.disabled = !connected || busy;
      }
      retry.onclick = readSound;
      apply.onclick = function () {
        busy = true; apply.disabled = true; audition.disabled = true;
        UI.soundHistory.sound({ track: t, key: key, bank: Number(bank.value), program: Number(program.value) }, true)
          .catch(function (e) { UI.error(e.message); }).finally(function () { busy = false; refresh(); });
      };
      [['Bank', bank], ['Program', program]].forEach(function (field) {
        var label = h('label', { class: 'sound-field' }, field[0]); label.appendChild(field[1]); fields.appendChild(label);
      });
      heading.append(audition, mute);
      fields.appendChild(apply);
      form.append(heading, soundNumberControls(fields), retry);
      soundSettings.appendChild(form); refreshSound = refresh; refresh();
      return;
    }
    var snd = h('div', { class: 'sound' });
    var retry = h('button', { type: 'button', class: 'btn ghost', hidden: '' }, '读取音色');
    var sampleMode, auditionSample, playbackRow, sampleMute, sampleEdit, sampleTone, keys, settingMode = false;
    var saveSound = t < 10 && h('button', { type: 'button', id: 'saveTrackSound', class: 'btn ghost sound-save' }, '另存为真机音色');
    var saving = false;
    if (saveSound) saveSound.onclick = async function () {
      saving = true; updateSound();
      try {
        await ST.saveTrackSound({ track: t });
        UI.success('已另存到真机素材库');
        await window.SeqtrakLibrary.refresh(true);
      } catch (error) { UI.error(error.message); }
      finally { saving = false; updateSound(); }
    };
    function currentSound() { return (t === 10 ? M.samplerSounds[key] : M.tracks[t].sound) ?? null; }
    if (t === 10) {
      keys = h('div', { class: 'kit-keys seg', 'aria-label': 'SAMPLER 琴键' });
      for (let index = 0; index < 7; index++) {
        var button = h('button', { type: 'button', class: key === index ? 'on' : '', 'aria-pressed': String(key === index), 'aria-label': '选琴键 ' + (index + 1) }, index + 1);
        button.onclick = function () { UI.run('selectSamplerKey', { key: index }); };
        keys.appendChild(button);
      }
      sampleMode = h('select', { 'aria-label': '采样播放方式', title: '触发：点一下播放。按住：松开结束。' });
      sampleMode.add(new Option('触发', '0'));
      sampleMode.add(new Option('按住', '1'));
      sampleMode.onchange = async function () {
        settingMode = true;
        updateSound();
        try { await ST.setSamplerPlaybackMode({ key: key, value: Number(sampleMode.value) }); }
        catch (error) { UI.error(error.message); }
        finally { settingMode = false; updateSound(); }
      };
      auditionSample = h('button', { type: 'button', class: 'btn ghost' }, '试听');
      auditionSample.onclick = function () { ST.preview({ track: t, note: ST.SAMPLER_NOTES[key], ms: 1200 }); };
      sampleMute = muteKeyButton(t, key);
      playbackRow = h('div', { class: 'sample-playback' });
      playbackRow.append(sampleMode, auditionSample, sampleMute);
      sampleEdit = UI.createSamplerEdit(key);
      sampleTone = UI.createSamplerTone(key);
      body.append(keys, sampleTone.root, box);
    }
    var cur = currentSound() || { bank: '', program: '' };
    var row = h('div', { class: 'row' });
    var bi = h('input', { type: 'number', min: 0, max: t === 10 ? 11 : 47, value: cur.bank, 'aria-label': 'Bank', title: t === 10 ? 'Bank 0–3 预置，4–11 用户' : 'Bank 0–31 预置，32–47 用户' });
    var pi = h('input', { type: 'number', min: 0, max: 127, value: cur.program, 'aria-label': 'Program' });
    var pendingSound = false, attemptedSound, displayedSound;
    async function requestSound(write) {
      if (pendingSound) return;
      pendingSound = true; attemptedSound = currentSound(); retry.hidden = true;
      updateSound();
      try {
        if (write) {
          await UI.soundHistory.sound({ track: t, key: key, bank: Number(bi.value), program: Number(pi.value), _local: !ST.isConnected() });
          if (t !== 10) ST.preview({ track: t, note: ST.isDrum(t) ? 60 : UI.lastNote, ms: 350 });
        } else await ST.readTrackSound({ track: t, key: key });
      } catch (error) {
        retry.hidden = !!currentSound()?.name;
        displayedSound = undefined;
        if (write) UI.error(error.message);
      } finally {
        pendingSound = false;
        updateSound();
      }
    }
    function updateSound() {
      if (!snd.isConnected || drawerFor !== scope || (inspectorPanel !== 'soundPane' && inspectorPanel !== 'drawer') || !$('tab-seq').classList.contains('on') || $('sequence').hidden) return;
      var sound = currentSound(), connected = ST.isConnected();
      if (sound?.name != null) attemptedSound = undefined;
      var unavailable = connected && (!sound || pendingSound || M.busy);
      if (saveSound) saveSound.disabled = !ST.isDuplex() || !!unavailable || saving || M.playing ||
        M.recording || M.recordPending || M.sampling || !!ST.pendingWrites();
      if (sampleMode) {
        sampleMode.disabled = !ST.isDuplex() || !!unavailable || settingMode || sound?.playbackMode == null;
        if (!settingMode) sampleMode.value = sound?.playbackMode ?? '';
        auditionSample.disabled = !connected || !!M.busy;
        paintKeyMutes(keys, sampleMute, t, key);
        sampleEdit.paint();
        sampleTone.paint();
      }
      bi.disabled = pi.disabled = !!unavailable;
      if (sound !== displayedSound) {
        displayedSound = sound;
        bi.value = sound?.bank ?? (connected ? '' : 0);
        pi.value = sound?.program ?? (connected ? '' : 0);
      }
      pv.disabled = unavailable || (+bi.value === 0 && +pi.value === 0);
      nx.disabled = unavailable || (t === 10 ? +bi.value === 11 && +pi.value === 71 : +bi.value === 47 && +pi.value === 127);
      if (connected && !pendingSound && !M.busy && sound?.name == null && sound !== attemptedSound) requestSound(false);
    }
    var pv = h('button', { type: 'button', class: 'btn ghost sound-nav', 'aria-label': '上一个音色' },
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3.5-4.5 4.5 4.5 4.5"/></svg>');
    var nx = h('button', { type: 'button', class: 'btn ghost sound-nav', 'aria-label': '下一个音色' },
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5-4.5 4.5"/></svg>');
    function browse(delta) {
      var number = Number(bi.value) * 128 + Number(pi.value) + delta;
      bi.value = Math.floor(number / 128); pi.value = number % 128;
      requestSound(true);
    }
    pv.onclick = function () { browse(-1); };
    nx.onclick = function () { browse(1); };
    bi.onchange = pi.onchange = function () { requestSound(true); };
    retry.onclick = function () { requestSound(false); };
    [['Bank', bi], ['Program', pi]].forEach(function (field) {
      var label = h('label', { class: 'sound-field' }, field[0]); label.appendChild(field[1]); row.appendChild(label);
    });
    row.appendChild(pv); row.appendChild(nx);
    if (sampleEdit) {
      var options = h('details', { class: 'sound-numbers' });
      options.append(h('summary', null, '采样设置'), playbackRow, sampleEdit.root);
      snd.appendChild(options);
    }
    if (saveSound) snd.append(saveSound);
    snd.append(soundNumberControls(row), retry);
    soundSettings.appendChild(snd);
    refreshSound = updateSound; updateSound();
  }

  /* ---------- render / playhead ---------- */
  function sequenceVisible() {
    return seqTab.classList.contains('on') && !sequence.hidden;
  }
  function paintPanels() {
    playback.paint();
    if (inspectorPanel === 'detail') renderDetail();
    else if (inspectorPanel) renderDrawer();
    UI.pianoRoll.render();
  }
  function renderAll() {
    if (!sequenceVisible()) return;
    renderBar(); renderGrid(); paintPanels();
  }
  UI.sequenceWorkspaceChanged = function () {
    closePop();
    if (!sequenceVisible()) stopSequenceAudition();
    playback.paint();
    renderAll();
  };
  window.addEventListener('ui-tab', function () { if (!sequenceVisible()) stopSequenceAudition(); });
  function refreshSelection() {
    paintEditRange();
    schedulePaint();
  }
  var lastPh = [];
  UI.onFrame(function (s) {
    if (audition) return;
    if (singlePassEnd != null && s >= singlePassEnd) {
      singlePassEnd = null;
      UI.run('stop');
      return;
    }
    var song = ST.songPlayback();
    paintPlayhead(song ? song.step : s, song);
  });
  function paintPlayhead(s, song = null) {
    if (!cellEls.length || s >= 0 && !sequenceVisible()) return;
    function phaseFor(track) {
      var lane = rowEls[track];
      if (s < 0 || !lane.loaded || song && (lane.pattern !== song.row?.patterns[track] || sequenceMuted(track))) return -1;
      return s % lane.length;
    }
    var roll = UI.pianoRoll.timeline(), phase = roll ? phaseFor(roll.track) : -1;
    if (phase >= view && !roll.editing && !rangeDrag) {
      setStepView(stepViews.find(size => size >= rowEls[roll.track].length), false);
      roll = UI.pianoRoll.timeline();
    }
    for (var t = 0; t < 11; t++) {
      var ph = phaseFor(t), row = cellEls[t];
      if (lastPh[t] === ph) continue;
      if (lastPh[t] != null && lastPh[t] >= 0 && row[lastPh[t]]) row[lastPh[t]].classList.remove('ph');
      if (ph >= 0 && row[ph]) row[ph].classList.add('ph');
      lastPh[t] = ph;
    }
    if (UI.pianoRoll.paintPlayhead(phase) && phase >= 0 && !roll.editing && !rangeDrag) {
      var ruler = grid.firstElementChild, edge = ruler.firstElementChild.getBoundingClientRect().right;
      var cell = cellEls[roll.track][phase]?.getBoundingClientRect();
      var right = scroller.getBoundingClientRect().left + scroller.clientWidth;
      if (cell && (cell.left < edge - 1 || cell.right + roll.stepWidth / 2 > right)) {
        scroller.scrollLeft = Math.floor(phase / 4) * 4 * roll.stepWidth;
        UI.syncSequenceTimeline(scroller);
      }
    }
  }
  var frame = 0, needFull = false, needPattern = false, needBar = false;
  var changedTracks = new Set();
  function schedulePaint() {
    if (frame) return;
    frame = requestAnimationFrame(function () {
      frame = 0;
      if (sequenceVisible()) {
        if (needBar) renderBar();
        if (needFull || needPattern || changedTracks.size) renderGrid(!needFull, changedTracks);
        paintPanels();
      }
      needBar = needFull = needPattern = false;
      changedTracks.clear();
    });
  }
  ST.on(function (e) {
    if (e.type === 'ports' && !ST.hasCurrentProject() || e.type === 'change' && (e.what === 'project' || e.what === 'playing')) {
      if (!M.playing || e.what === 'project') singlePassEnd = null;
      if (e.what !== 'playing' || M.playing) stopSequenceAudition();
    }
    if (e.type === 'change' && audition) {
      const switched = e.what === 'pattern' && audition.tracks.some(({ track, pattern }) =>
        track === e.track && M.tracks[track].pattern !== pattern);
      if (switched || e.what === 'projectRestored' || e.what === 'recording' && M.recording ||
          e.what === 'sampling' && M.sampling) stopSequenceAudition();
    }
    if (e.type === 'note' && e.on && M.playing && sequenceVisible() && ST.isDrum(e.track)) {
      var song = ST.songPlayback(), step = song ? song.step : UI.stepNow();
      var { pattern, length, loaded } = UI.sequenceTrackView(e.track, song);
      if (loaded && step >= 0 && rowEls[e.track]?.pattern === pattern) {
        var hits = ST.project().drum[e.track][pattern];
        var position = step % length, clock = ST.clockInfo();
        var adjacent = clock.count % 6 >= 4 ? (position + 1) % length : (position + length - 1) % length;
        var hit = hits[position] != null ? position : adjacent;
        var cell = cellEls[e.track]?.[hit];
        if (hits[hit] != null && cell?.classList.contains('on')) {
          cell.classList.remove('triggered');
          void cell.offsetWidth;
          cell.classList.add('triggered');
        }
      }
      return;
    }
    if (e.type === 'change' && e.what === 'playing' && !M.playing) {
      grid.querySelectorAll('.triggered').forEach(cell => cell.classList.remove('triggered'));
    }
    if (e.type === 'change' && ['project', 'playing', 'mode', 'scene', 'song', 'pattern'].includes(e.what)) {
      if (e.what === 'project' || e.what === 'pattern' && rangeDrag?.t === e.track && !e.unchanged) rangeDrag = null;
      if (ST.songPlayback() && (e.what === 'playing' || e.what === 'mode')) {
        rangeDrag = null;
        closePop();
      }
      if (sel && (e.what === 'project' || !selection())) UI.clearSequenceSelection();
    }
    if (e.type === 'ports' || e.type === 'change' && e.what === 'trackType') closePop();
    if (!sequenceVisible()) return;
    if (e.type === 'change') {
      if (e.what === 'stepPage') { stepWindow.paint(); return; }
      if (['bpm', 'swing', 'key-press', 'metronome', 'masterVolume', 'pendingScene', 'songHold', 'songPlayMode', 'launchQuantize'].includes(e.what)) return;
      if (e.track != null && e.step != null && ST.isDrum(e.track)) {
        if (cellEls[e.track]?.[e.step]) paintCell(e.track, e.step, []);
      } else if (['pattern', 'length', 'selectedTrack', 'playing', 'scene', 'recording', 'sampling', 'mode', 'panelInputMode',
        'patternCount', 'recordQuantize', 'key', 'scale'].includes(e.what)) {
        needBar = needPattern = true;
      } else if (e.track != null && (e.what === 'pendingPattern' || e.what === 'drum' || e.what === 'synth' || e.what === 'drumkit' || e.what === 'patternEdit' || e.what === 'mute')) {
        changedTracks.add(e.track);
      } else if (['cc', 'kitSound', 'kitMute', 'samplerMute', 'samplerEdit', 'samplerTone', 'sound', 'effect', 'fxPage',
        'masterFx', 'mixerControl', 'mixerValue'].includes(e.what)) {
        if (inspectorPanel !== 'drawer' && inspectorPanel !== 'soundPane') return;
      } else needFull = needBar = true;
      schedulePaint();
    }
    if (e.type === 'ports') renderBar();
    if (e.type === 'dirty' || e.type === 'progress' || e.type === 'synced') {
      paintSync(); stepWindow.paint();
    }
  });
  window.addEventListener('ui-tab', function (e) {
    closePop();
    if (e.detail === 'seq') renderAll();
  });
  window.addEventListener('resize', function () {
    if (sequenceVisible()) { UI.pianoRoll.render(); paintGridEdge(); }
  });
  inspectorTabs.forEach(function (button) {
    button.onclick = function () { setInspector(button.dataset.inspector); };
  });
  UI.openSequencePattern = async function (track, pattern) {
    var project = M.project;
    if (M.tracks[track].pattern !== pattern && !await UI.run('setPattern', { track, pattern })) return;
    if (M.project !== project) return;
    UI.showWorkspace('sequence');
    if (!UI.sequenceTrackView(track).loaded && !await UI.ensurePattern(track, pattern)) return;
    if (M.selectedTrack !== track) UI.run('selectTrack', { track });
    selectCell(track, 0, false);
    scroller.scrollLeft = 0;
    renderAll();
    var cell = cellEls[track][0];
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    cell.focus({ preventScroll: true });
  };
  UI.openSoundEditor = function () {
    UI.showTab('seq');
    UI.showWorkspace('sequence');
    setInspector('soundPane');
    inspectorTabs.find(function (tab) { return tab.dataset.inspector === 'soundPane'; }).focus();
  };
  UI.repaintSoundEditor = renderDrawer;
  $('closeInspector').onclick = function () { setInspector(null); $('inspectorToggle').focus({ preventScroll: true }); };
  mountBar();
  renderAll();
  setInspector(null);
})();
