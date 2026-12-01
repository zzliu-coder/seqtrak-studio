/* Per-project drafts and the device's current Song. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, h = UI.h, $ = UI.$;
  var editing = UI.arrangementEdit, history = editing.history(), clipboard = null;
  var pane = $('arrangement'), sequence = $('sequence'), mode = 'sequence';
  var storage = 'seqtrak-studio-scenes-v1', drafts = {}, current = 0, working = false;
  var keyPanelOpen = false, keyPanelTrack = 10;
  var readButton, loopButton, repeatButton, writeButton, launch, undoButton, redoButton;
  var preview, playSettings, cue, loopSelectedScene;
  var songParts = [], board, columns = [], selectedClip, arrangementPosition;
  function sceneAt(step) {
    return songParts.findIndex(part => step >= part.start && step < part.start + part.length);
  }
  var songPlayback = UI.createPlaybackControls({
    visible: function () { return !pane.hidden && $('tab-seq').classList.contains('on'); },
    length: function () { var last = songParts.at(-1); return last ? last.start + last.length : 0; },
    canLoop: function (range) { return !preview && !drafts[M.project]?.rows && sceneAt(range.start) === sceneAt(range.end - 1); }
  });
  $('auditionTransport').append(songPlayback.root);
  var readingLiveSong = false;
  function readLiveSong() {
    if (readingLiveSong || !ST.isDuplex() || !ST.hasCurrentProject() || M.busy || M.mode !== 2 || ST.project().song) return;
    readingLiveSong = true;
    ST.readSong().catch(function () { /* The stopped project sync will load the arrangement. */ })
      .finally(function () { readingLiveSong = false; });
  }
  try { drafts = JSON.parse(localStorage.getItem(storage) || '{}'); } catch (_) {}
  Object.keys(drafts).forEach(function (project) {
    if (!Array.isArray(drafts[project])) return;
    drafts[project] = { base: null, rows: drafts[project].map(function (row) {
      return { length: row.length, patterns: row.patterns.map(function (p) { return p ?? 0; }),
        muted: row.patterns.map(function (p) { return p === null; }), flags: 0 };
    }) };
  });
  function sceneKey(row) {
    return JSON.stringify([row.length, row.flags, row.patterns, row.muted, row.samplerMuteMask ?? 0, row.drumKitMuteMasks ?? Array(7).fill(0)]);
  }
  function liveScenes(draft) {
    return (ST.project().song || draft?.base || []).map(function (row, index) {
      var label = draft?.labels?.[index];
      return label?.key === sceneKey(row) ? { ...row, name: label.name, cue: label.cue } : row;
    });
  }
  function scenes() {
    var draft = drafts[M.project];
    return draft?.rows || liveScenes(draft);
  }
  function save() {
    try { localStorage.setItem(storage, JSON.stringify(drafts)); }
    catch (_) { UI.toast('浏览器无法保存编排草稿'); }
  }
  function focusScene() {
    (pane.querySelector('[data-scene="' + current + '"]') || pane.querySelector('.scene-add'))?.focus({ preventScroll: true });
  }
  function selectedCard() {
    return selectedClip && columns[selectedClip.scene]?.clips[selectedClip.track].slot;
  }
  function selectClip(scene, track) {
    selectedCard()?.setAttribute('aria-pressed', 'false');
    selectedClip = scene == null ? null : { scene, track };
    selectedCard()?.setAttribute('aria-pressed', 'true');
  }
  function canEditSong() {
    return ST.isDuplex() && ST.hasCurrentProject() && M.transportKnown && !M.busy && !M.playing &&
      !M.recording && !M.recordPending && !M.sampling && !drafts[M.project]?.rows && ST.project().song != null;
  }
  async function updateSong(change, focus) {
    if (working) return;
    if (!canEditSong()) {
      UI.error(drafts[M.project]?.rows ? '请先处理这份旧编排草稿' : '连接真机、停播并读取编排后可修改');
      return;
    }
    var project = M.project, before = structuredClone(scenes()), after = structuredClone(before), previous = current;
    change(after);
    var next = current;
    current = previous;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    async function write(rows, expected) {
      if (M.project !== project || !canEditSong()) throw new Error('工程或播放状态已变化，请重新读取编排');
      const written = await ST.writeSong({ project, scenes: rows, base: expected });
      var labels = written.song.map(function (row, index) {
        return { key: sceneKey(row), name: rows[index]?.name, cue: rows[index]?.cue };
      });
      drafts[project] = { labels };
      save();
      if (M.project !== project) return;
      current = rows === before ? previous : next;
      if (focus) selectClip(null);
      songPlayback.clearRange();
    }
    working = true;
    render();
    try { return await history.commit({ before, after, write }); }
    finally {
      working = false;
      render();
      if (focus) focusScene();
    }
  }
  function move(from, to) {
    var rows = scenes();
    if (preview || working || M.busy || to < 0 || to >= rows.length || to === from) return;
    updateSong(function (rows) {
      rows.splice(to, 0, rows.splice(from, 1)[0]);
      current = to;
    }, true);
  }
  function editScene(action) {
    if (working || M.busy) return;
    if (action === 'undo' || action === 'redo') {
      working = true;
      history[action]().finally(function () { working = false; render(); });
      return;
    }
    var rows = scenes(), row = rows[current];
    if (action === 'copy') { if (row) clipboard = structuredClone(row); return; }
    if (action === 'remove') {
      if (!row) return;
      updateSong(function (draft) {
        draft.splice(current, 1);
        current = Math.max(0, Math.min(current, draft.length - 1));
      }, true);
      return;
    }
    var copied = action === 'paste' ? clipboard : row;
    if (!copied) return;
    if (rows.length >= 16) { UI.toast('编排最多 16 段'); return; }
    updateSong(function (draft) {
      current = row ? current + 1 : 0;
      draft.splice(current, 0, structuredClone(copied));
    }, true);
  }
  function openSceneMenu(event, index, anchor) {
    if (preview || working || M.busy) return;
    event.preventDefault();
    selectClip(null);
    if (current !== index) { current = index; render(); }
    var rows = scenes(), row = rows[current], selector = anchor ? '[data-scene-actions="' : '[data-scene="';
    var destination = () => pane.querySelector(selector + index + '"]');
    var actions = [
      { name: '琴键静音', current: keyPanelOpen, run: function () {
        keyPanelOpen = !keyPanelOpen; render();
        (pane.querySelector('#sceneKeyMutes select') || destination())?.focus();
      } },
      { name: '左移', disabled: index === 0, run: function () { move(index, index - 1); } },
      { name: '右移', disabled: index >= rows.length - 1, run: function () { move(index, index + 1); } },
      ...Object.entries(editing.bindings).map(function ([action, [name, shortcut]]) {
        return { name, shortcut, disabled: action === 'paste' ? !clipboard || rows.length >= 16 :
          action === 'duplicate' ? rows.length >= 16 : !row, destructive: action === 'remove',
          run: function () { editScene(action); } };
      })
    ];
    editing.openMenu(event, destination(), actions, function () { destination()?.focus({ preventScroll: true }); }, '编辑第 ' + (index + 1) + ' 段');
  }
  function changeClip(scene, track, pattern) {
    if (working || M.busy) return;
    var row = scenes()[scene];
    if (pattern == null ? row.muted[track] : !row.muted[track] && row.patterns[track] === pattern) return;
    updateSong(function (draft) {
      var entry = draft[scene];
      entry.muted[track] = pattern == null;
      if (pattern != null) entry.patterns[track] = pattern;
    }, false);
  }
  function openClipSequence(scene, track) {
    var row = scenes()[scene];
    if (row.muted[track] || working || M.busy) return;
    UI.openSequencePattern(track, row.patterns[track]);
  }
  function openClipMenu(event, scene, track, slot) {
    event.stopPropagation();
    if (working || M.busy) return;
    selectClip(scene, track);
    var row = scenes()[scene], muted = row.muted[track];
    editing.openMenu(event, slot, [
      { name: '打开音序', shortcut: 'Enter', disabled: muted, run: function () { openClipSequence(scene, track); } },
      { name: '更换 Pattern', choices: Array.from(UI.PAT, function (name, pattern) {
        return { name, current: !muted && row.patterns[track] === pattern, run: function () { changeClip(scene, track, pattern); } };
      }) },
      { name: '移除', shortcut: 'Delete', disabled: muted, destructive: true, run: function () { changeClip(scene, track, null); } }
    ], function () { slot.focus({ preventScroll: true }); }, slot.getAttribute('aria-label'));
  }
  function openGenerate() {
    var dialog = $('generateArrangement'), source = $('arrangementSource'), length = $('arrangementLength');
    var status = $('generateArrangementStatus'), project = M.project, row = scenes()[current];
    source.replaceChildren(new Option('正在使用的各轨 Pattern', 'current'));
    if (row) source.add(new Option(row.name || '第 ' + (current + 1) + ' 段', 'scene'));
    status.textContent = '';
    dialog.querySelector('form').onsubmit = function (event) {
      event.preventDefault();
      try {
        if (project !== M.project) throw new Error('工程已切换，请重新选择');
        showPreview({ bars: Number(length.value), source: source.value === 'scene' ? row : undefined });
        dialog.close();
        pane.querySelector('.scene-preview .acc')?.focus();
      } catch (error) { status.textContent = error.message; }
    };
    dialog.showModal(); source.focus();
  }
  $('cancelGenerateArrangement').onclick = function () { $('generateArrangement').close(); };
  function showPreview(args) {
    return UI.previewArrangementRows(ST.generateSongScenes(args));
  }
  UI.previewArrangementRows = function (rows) {
    if (!$('tab-seq').classList.contains('on')) UI.showTab('seq');
    preview = { rows, from: preview?.from ?? current };
    songPlayback.clearRange();
    keyPanelOpen = false;
    current = 0;
    if (mode !== 'arrangement') open('arrangement'); else render();
    pane.querySelector('.scene-preview .acc')?.focus();
    return { bars: rows.reduce((total, row) => total + row.length / 16, 0), scenes: rows };
  };
  function closePreview(adopt) {
    var { rows, from } = preview;
    preview = null;
    songPlayback.clearRange();
    current = from;
    if (adopt) updateSong(function (draft) { draft.splice(0, draft.length, ...rows); current = 0; }, true);
    else { render(); pane.querySelector('.scene-generate')?.focus(); }
  }
  function button(text, enabled, action) {
    var el = h('button', { type: 'button', class: 'btn ghost' }, text);
    el.disabled = !enabled; el.onclick = action; return el;
  }
  function paintStatus() {
    if (pane.hidden) return;
    songPlayback.paint();
    var draft = drafts[M.project], song = ST.project().song, connected = ST.isConnected();
    var ready = !preview && !working && !M.busy && !M.playing && !M.recording && !M.recordPending;
    if ($('tab-seq').classList.contains('on')) UI.draftNotice(!preview && draft?.rows ? '编排草稿待写入' : '');
    editing.paintHistoryButton(undoButton, 'undo', history, preview || working);
    editing.paintHistoryButton(redoButton, 'redo', history, preview || working);
    if (cue) {
      var text = !preview && !draft?.rows && M.playing && M.mode === 2 ? liveScenes(draft)[M.scene]?.cue : '';
      cue.hidden = !text;
      if (cue.textContent !== (text || '')) cue.textContent = text || '';
    }
    if (readButton) readButton.paintReadState(working || !!preview);
    if (preview && readButton) readButton.disabled = true;
    if (writeButton) {
      writeButton.disabled = !ST.isDuplex() || !ST.hasCurrentProject() || !ready || !draft?.rows?.length;
      writeButton.title = !ST.isDuplex() ? '连接机器后可以写入草稿' :
        draft?.rows?.length ? '把当前编排草稿写入真机' : '没有待写入的改动';
    }
    if (loopButton) {
      var available = !preview && !working && !M.busy && !M.recording && !M.recordPending && !draft?.rows && !!song?.[current];
      var duringSong = M.playing && M.mode === 2 && !M.sceneLoop;
      loopButton.disabled = repeatButton.disabled = !available || M.playing && !duringSong;
      loopButton.setAttribute('aria-pressed', String(M.playing ? M.mode === 2 && (M.sceneLoop || M.songHold) : !!loopSelectedScene));
      repeatButton.setAttribute('aria-pressed', String(M.songPlayMode === 1));
    }
    if (launch) {
      launch.parentElement.hidden = !(connected && M.mode === 2 && M.sceneLoop);
      launch.disabled = working || !!M.busy;
      if (document.activeElement !== launch) launch.value = M.launchQuantize ?? '';
    }
    columns.forEach(function ({ node, handle }, index) {
      var live = !preview && !draft?.rows, lamp = live ? UI.panelRules.sceneLamp(index) : '';
      node.classList.toggle('playing-scene', live && M.playing && M.mode === 2 && M.scene === index);
      if (handle.dataset.lamp !== lamp) handle.dataset.lamp = lamp;
      handle.title = lamp === 'scene-pending' ? (M.sceneLoop ? '到下一个预约点后切入' : '等当前段播完后切入') :
        handle.draggable ? '拖动调整顺序 · 点击选择整段' : '点击选择整段';
    });
  }
  function paintBoard(rows) {
    var score = ST.project();
    var start = 0;
    songParts = rows.map(function (row) {
      var length = row.length || Math.max(...row.patterns.map(function (pattern, track) { return score.len[track][pattern] || 16; }));
      var part = { start: start, length: length };
      start += length;
      return part;
    });
    columns.forEach(function ({ node, bars, lengthText, clips }, index) {
      var part = songParts[index], row = rows[index], end = part.start + part.length, widths = [];
      bars.replaceChildren();
      for (var step = part.start; step < end;) {
        var bar = Math.floor(step / 16), next = Math.min(end, (bar + 1) * 16);
        bars.append(h('span', { class: 'scene-bar', 'data-audition-start': step, 'data-audition-end': next }, bar + 1));
        widths.push('minmax(0,' + (next - step) + 'fr)');
        step = next;
      }
      node.style.setProperty('--scene-length', part.length);
      node.style.setProperty('--scene-bars', widths.length);
      bars.style.gridTemplateColumns = widths.join(' ');
      lengthText.textContent = !row.length ? '自动' : row.length % 16 === 0 ? row.length / 16 + ' 小节' : row.length + ' 格';

      clips.forEach(function ({ slot, face }, track) {
        var pattern = row.patterns[track], muted = row.muted[track], letter = UI.PAT[pattern];
        var length = score.len[track][pattern] || 16;
        var passes = Math.floor(part.length / length), tail = part.length % length;
        slot.classList.toggle('scene-muted', muted);
        face.replaceChildren(h('span', { class: 'scene-clip-pattern' }, muted ? '—' : letter));
        slot.title = muted ? '静音' : 'Pattern ' + letter + ' · ' + (passes ? passes + ' 遍' : '') +
          (tail ? (passes ? ' + ' : '') + tail + ' 格' : '');
        slot.setAttribute('aria-label', (row.name || '第 ' + (index + 1) + ' 段') + ' ' + ST.TRACKS[track].name + ' · ' +
          (muted ? '空' : 'Pattern ' + letter));
        if (muted) return;
        if (passes > 1) face.append(h('small', { class: 'scene-clip-count' }, '×' + passes));
        for (var seam = length; seam < part.length; seam += length) {
          var divider = h('i', { class: 'scene-clip-seam' });
          divider.style.left = (seam / part.length * 100) + '%';
          face.append(divider);
        }
        if (tail) {
          var cut = h('i', { class: 'scene-clip-cut' });
          cut.style.width = (tail / part.length * 100) + '%';
          face.append(cut);
        }
      });
    });
    songPlayback.bindRuler(board);
  }
  function renderBoard(rows, editable, scrollLeft) {
    var scroller = h('div', { class: 'scene-scroll', hidden: '' });
    scroller.hidden = !rows.length;
    board = h('div', { class: 'scene-board' });
    var axis = h('div', { class: 'scene-axis' });
    axis.append(h('div', { class: 'scene-axis-bar' }, '小节'), h('div', { class: 'scene-axis-header' }, '轨道'));
    ST.TRACKS.forEach(function (track) { axis.append(h('div', { class: 'scene-lane' }, track.name)); });
    board.append(axis);
    var source, target, before;
    function clearDrop() {
      target?.removeAttribute('data-drop');
      target = null;
    }
    columns = rows.map(function (row, index) {
      var node = h('section', { class: 'scene-column', 'data-scene-column': index });
      var name = row.name || '第 ' + (index + 1) + ' 段';
      var bars = h('div', { class: 'scene-bars' });
      var header = h('div', { class: 'scene-header' });
      var handle = h('button', { type: 'button', class: 'scene-name', 'data-scene': index, draggable: String(editable),
        'aria-pressed': String(current === index) });
      handle.textContent = name;
      handle.onclick = function () {
        selectClip(null);
        current = index;
        songPlayback.clearRange();
        if (!preview && ST.isDuplex() && M.mode === 2 && !drafts[M.project]?.rows) UI.run('selectSongScene', { scene: index });
        render(); focusScene();
      };
      node.oncontextmenu = function (event) {
        if (editable && !event.target.closest('input,select')) openSceneMenu(event, index);
      };
      handle.ondragstart = function (event) {
        if (!editable || M.busy) { event.preventDefault(); return; }
        source = index;
        event.dataTransfer.setData('application/x-seqtrak-scene', String(index));
        event.dataTransfer.effectAllowed = 'move';
        node.setAttribute('data-dragging', '');
      };
      handle.ondragend = function () {
        source = undefined;
        node.removeAttribute('data-dragging');
        clearDrop();
      };
      var lengthText = h('span', { class: 'scene-length-text', 'aria-hidden': 'true' });
      header.append(handle);
      if (preview) header.append(lengthText);
      else {
        var length = h('input', { type: 'number', min: 1, max: Math.max(128, row.length), value: row.length || '',
          placeholder: '自动', 'aria-label': '第 ' + (index + 1) + ' 段步数' });
        length.disabled = !editable;
        length.onchange = function () {
          updateSong(function (draft) {
            var scene = draft[index];
            scene.length = length.value === '' ? 0 : Math.min(Number(length.max), Math.max(1, Math.round(Number(length.value))));
            length.value = scene.length || '';
          }, false);
        };
        var lengthControl = h('label', { class: 'scene-length', title: '点击修改段长（每小节 16 格）' });
        lengthControl.append(length, lengthText);
        var menu = button('…', editable, function (event) { openSceneMenu(event, index, true); });
        menu.classList.add('scene-row-menu');
        menu.dataset.sceneActions = index;
        menu.setAttribute('aria-label', '编辑第 ' + (index + 1) + ' 段');
        menu.setAttribute('aria-haspopup', 'menu');
        header.append(lengthControl, menu);
      }
      node.append(bars, header);
      var clips = ST.TRACKS.map(function (_, t) {
        var lane = h('div', { class: 'scene-lane' });
        var slot = h(preview ? 'div' : 'button', { class: 'scene-clip' + (t >= 7 ? ' melodic' : '') });
        var face = h('span', { class: 'scene-clip-face', 'aria-hidden': 'true' });
        slot.append(face);
        if (preview) slot.setAttribute('role', 'img');
        else {
          slot.type = 'button';
          slot.disabled = !editable;
          slot.setAttribute('aria-pressed', String(selectedClip?.scene === index && selectedClip.track === t));
          slot.setAttribute('aria-haspopup', 'menu');
          slot.onclick = function () { selectClip(index, t); slot.focus({ preventScroll: true }); };
          slot.ondblclick = function () { openClipSequence(index, t); };
          slot.oncontextmenu = function (event) { openClipMenu(event, index, t, slot); };
          slot.onkeydown = function (event) {
            if (event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              event.preventDefault();
              if (!event.repeat) { selectClip(index, t); openClipSequence(index, t); }
              return;
            }
            editing.useShortcut(event, function (action) {
              if (action === 'menu') openClipMenu(event, index, t, slot);
              else if (action === 'remove') { selectClip(index, t); changeClip(index, t, null); }
              else editScene(action);
            }, ['menu', 'remove', 'undo', 'redo']);
          };
        }
        lane.append(slot); node.append(lane);
        return { slot, face };
      });
      board.append(node);
      return { node, handle, bars, lengthText, clips };
    });
    board.ondragover = function (event) {
      if (source == null || preview || working || M.busy) return;
      var column = event.target.closest('.scene-column');
      if (!column) { clearDrop(); return; }
      event.preventDefault();
      var bounds = column.getBoundingClientRect();
      before = event.clientX < bounds.left + bounds.width / 2;
      var slot = Number(column.dataset.sceneColumn) + Number(!before);
      var destination = slot > source ? slot - 1 : slot;
      if (destination === source) { clearDrop(); event.dataTransfer.dropEffect = 'none'; return; }
      if (target !== column) { clearDrop(); target = column; }
      column.dataset.drop = before ? 'before' : 'after';
      event.dataTransfer.dropEffect = 'move';
    };
    board.ondragleave = function (event) {
      if (event.relatedTarget && !board.contains(event.relatedTarget)) clearDrop();
    };
    board.ondrop = function (event) {
      if (!target || source == null) return;
      event.preventDefault();
      var slot = Number(target.dataset.sceneColumn) + Number(!before);
      clearDrop();
      move(source, slot > source ? slot - 1 : slot);
    };
    scroller.append(board); pane.append(scroller);
    paintBoard(rows);
    scroller.scrollLeft = scrollLeft;
  }
  function render(scrollLeft = pane.querySelector('.scene-scroll')?.scrollLeft || 0) {
    if (pane.hidden) return;
    editing.closeMenu(false);
    pane.innerHTML = '';
    var rows = preview?.rows || scenes(), actions = h('div', { class: 'scene-actions' }), focused = rows[current];
    var ready = !preview && !working && !M.busy && !M.playing && !M.recording && !M.recordPending && !M.sampling;
    var editable = ready && canEditSong();
    var add = button('存为一段', editable && rows.length < 16, function () {
      updateSong(function (draft) {
        draft.push(ST.captureSongScene());
        current = draft.length - 1;
      }, true);
    });
    add.classList.add('scene-add');
    add.title = '把当前的 Pattern 和静音状态保存为一个新段落';
    var generate = button('生成编排…', editable, openGenerate);
    generate.classList.add('scene-generate');
    undoButton = editing.historyButton('undo', '撤销编排改动', function () { editScene('undo'); });
    redoButton = editing.historyButton('redo', '重做编排改动', function () { editScene('redo'); });
    actions.append(add, generate, h('span', { class: 'scene-actions-rule', 'aria-hidden': 'true' }), undoButton, redoButton);
    var remote = h('div', { class: 'scene-device' });
    writeButton = loopButton = repeatButton = launch = null;
    var project = M.project;
    readButton = UI.machineReadButton('arrangementRead', '把真机当前工程的编排读到这里', async function () {
      var draft = drafts[project];
      if (draft?.rows && !await UI.confirmAction({
        title: '用真机编排替换网页草稿？',
        detail: '工程 ' + (project + 1) + ' 的网页编排有 ' + draft.rows.length + ' 个段落还没写入真机。读取成功后，网页段落会改用真机版本。如果想留下草稿，返回后点「写入机器」。',
        cancel: '保留网页草稿', action: '读取并替换草稿'
      })) return;
      if (M.project !== project || drafts[project] !== draft) { UI.error('工程或网页编排已变化，请重新读取'); return; }
      working = true; render();
      try {
        var imported = await ST.readSong();
        if (imported.project !== project) throw new Error('工程已切换，请重新读取');
        if (!imported.song) throw new Error('当前工程的编排格式尚未支持');
        drafts[project] = { base: structuredClone(imported.song), rows: null, labels: drafts[project]?.labels };
        history.clear();
        if (M.project === project) {
          selectClip(null);
          current = Math.min(current, Math.max(0, imported.song.length - 1));
        }
        save();
      } catch (e) { UI.error(e.message); }
      finally { working = false; render(); }
    });
    if (ST.isConnected()) {
      writeButton = button(UI.machineLabels.write, ready, async function () {
        var draft = drafts[project];
        working = true; render();
        try {
          var base = draft.base;
          if (!base) {
            var original = await ST.readSong();
            if (original.project !== project) throw new Error('工程已切换，请重新确认写入');
            base = original.song;
            if (!await UI.confirmAction({
              title: '覆盖真机工程 ' + (project + 1) + ' 的编排？',
              detail: '真机当前有 ' + base.length + ' 个段落，网页草稿有 ' + draft.rows.length + ' 个。写入会替换真机上的整套段落，包括每段引用的 Pattern 和静音设置。Pattern 内的音符和鼓点保留。',
              action: '覆盖真机编排'
            })) return;
          }
          var written = await ST.writeSong({ project: project, scenes: draft.rows, base: base });
          var labels = written.song.map(function (row, index) {
            return { key: sceneKey(row), name: draft.rows[index]?.name, cue: draft.rows[index]?.cue };
          });
          drafts[project] = { base: structuredClone(written.song), rows: null, labels };
          history.clear();
          save();
        } catch (e) { UI.error(e.message); }
        finally { working = false; render(); }
      });
      writeButton.title = '把当前编排草稿写入真机的当前工程';
      loopButton = button('循环本段', ready, function () {
        if (M.playing) UI.run('setSongHold', { scene: current, on: !M.songHold || current !== (M.pendingScene ?? M.scene) });
        else {
          songPlayback.clearRange();
          loopSelectedScene = !loopSelectedScene;
          paintStatus();
        }
      });
      loopButton.title = '从选中的段落单段循环';
      repeatButton = button('循环整曲', ready, function () {
        UI.run('setSongRepeat', { on: M.songPlayMode !== 1 }).then(paintStatus);
      });
      var steps = h('label', { class: 'scene-quantize' }, '预约步数');
      launch = h('input', { type: 'number', min: 1, max: 128, step: 1, placeholder: '—' });
      launch.onchange = function () { if (launch.value !== '') UI.run('setLaunchQuantize', { value: Number(launch.value) }); };
      steps.appendChild(launch);
    }
    playSettings = h('details', { class: 'scene-play-settings' });
    var summary = h('summary', { class: 'btn ghost' }, '播放设置');
    playSettings.onkeydown = function (event) {
      if (event.key !== 'Escape' || !playSettings.open) return;
      event.stopPropagation();
      playSettings.open = false; summary.focus();
    };
    var settingsPanel = h('div', { class: 'scene-settings-panel' });
    if (repeatButton) settingsPanel.append(loopButton, repeatButton, launch.parentElement);
    settingsPanel.append(button('配器对比…', !working, function () { playSettings.open = false; UI.openPaletteComparison(summary); }));
    playSettings.append(summary, settingsPanel);
    remote.append(playSettings, h('span', { class: 'scene-actions-rule', 'aria-hidden': 'true' }), readButton);
    if (!writeButton) writeButton = button(UI.machineLabels.write, false, function () {});
    if (drafts[project]?.rows) remote.append(writeButton);
    actions.appendChild(remote);
    pane.appendChild(actions);
    if (preview) {
      var previewBar = h('div', { class: 'scene-preview' });
      var bars = rows.reduce(function (total, row) { return total + row.length / 16; }, 0);
      var counts = h('span', null, rows.length + ' 段 · ' + bars + ' 小节');
      var cancel = button('取消', true, function () { closePreview(false); });
      var adopt = button('应用到真机', canEditSong(), function () { closePreview(true); });
      adopt.classList.add('acc');
      previewBar.append(h('strong', null, '编排预览'), counts, cancel, adopt);
      pane.appendChild(previewBar);
    }
    if (focused && keyPanelOpen) {
      var keysPanel = h('div', { id: 'sceneKeyMutes', class: 'scene-key-mutes' });
      var tracks = h('select', { 'aria-label': '琴键静音轨道' }), keys = h('div', { class: 'seg', role: 'group', 'aria-label': '琴键静音' });
      [10, 0, 1, 2, 3, 4, 5, 6].filter(function (track) {
        return track === 10 || ST.isDrumKit(track) || focused.drumKitMuteMasks?.[track];
      }).forEach(function (track) { tracks.add(new Option(ST.TRACKS[track].name, track)); });
      tracks.value = String(keyPanelTrack);
      if (!tracks.value) tracks.value = String(keyPanelTrack = 10);
      var keyButtons = Array.from({ length: 7 }, function (_, key) {
        var toggle = button(key + 1, editable, function () {
          if (working || M.busy) return;
          updateSong(function (draft) {
            var row = draft[current], bit = 1 << key;
            if (keyPanelTrack === 10) row.samplerMuteMask = (row.samplerMuteMask ?? 0) ^ bit;
            else {
              row.drumKitMuteMasks ??= Array(7).fill(0);
              row.drumKitMuteMasks[keyPanelTrack] ^= bit;
            }
          }, false);
          paintKeyMutes();
        });
        toggle.setAttribute('aria-label', '琴键 ' + (key + 1));
        keys.appendChild(toggle);
        return toggle;
      });
      function paintKeyMutes() {
        var row = scenes()[current];
        var mask = keyPanelTrack === 10 ? row.samplerMuteMask : row.drumKitMuteMasks?.[keyPanelTrack];
        keyButtons.forEach(function (key, i) { key.setAttribute('aria-pressed', String(!!(mask & (1 << i)))); });
      }
      tracks.onchange = function () { keyPanelTrack = Number(tracks.value); paintKeyMutes(); };
      keysPanel.append(tracks, keys); pane.appendChild(keysPanel); paintKeyMutes();
    }
    renderBoard(rows, editable, scrollLeft);
    cue = h('div', { class: 'scene-cue', role: 'status', hidden: '' });
    pane.appendChild(cue);
    paintStatus();
  }
  function open(name) {
    editing.closeMenu(false);
    if (mode === 'arrangement' && name !== mode) {
      arrangementPosition = { left: pane.querySelector('.scene-scroll')?.scrollLeft || 0, top: window.scrollY };
    }
    mode = name;
    sequence.hidden = name !== 'sequence'; pane.hidden = name !== 'arrangement';
    songPlayback.paint();
    document.querySelectorAll('[data-workspace]').forEach(function (el) {
      var on = el.dataset.workspace === name;
      el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on));
    });
    UI.sequenceWorkspaceChanged();
    if (!pane.hidden) {
      UI.closeLibraryPicker?.();
      render(arrangementPosition?.left);
      if (arrangementPosition) {
        window.scrollTo({ top: arrangementPosition.top, behavior: 'instant' });
        selectedCard()?.focus({ preventScroll: true });
        arrangementPosition = null;
      }
    }
  }
  UI.showWorkspace = open;
  document.addEventListener('pointerdown', function (event) {
    if (playSettings?.open && !playSettings.contains(event.target)) playSettings.open = false;
  });
  window.addEventListener('ui-tab', function () {
    if (playSettings) playSettings.open = false;
    paintStatus();
  });
  pane.addEventListener('keydown', function (event) {
    var handle = event.target.closest('[data-scene]');
    if (preview) {
      if (event.key === 'Escape') { event.preventDefault(); closePreview(false); }
      return;
    }
    if (!handle && event.target.closest('.scene-actions')) {
      editing.useShortcut(event, editScene, ['undo', 'redo', 'paste']);
      return;
    }
    if (!handle) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      var index = Number(handle.dataset.scene);
      if (!event.repeat) move(index, index + (event.key === 'ArrowLeft' ? -1 : 1));
      return;
    }
    editing.useShortcut(event, function (action) {
      if (action === 'play') UI.togglePlay();
      else if (action === 'menu') openSceneMenu(event, Number(handle.dataset.scene), false);
      else {
        current = Number(handle.dataset.scene);
        editScene(action);
      }
    }, ['copy', 'paste', 'duplicate', 'remove', 'undo', 'redo', 'menu', 'play']);
  });
  document.querySelectorAll('[data-workspace]').forEach(function (el) { el.onclick = function () { open(el.dataset.workspace); }; });
  ST.on(function (e) {
    if (e.type === 'progress') {
      if (e.frac >= 1 && !working) render();
      else paintStatus();
      return;
    }
    if (e.type === 'change' && ['project', 'projectRestored'].includes(e.what)) {
      preview = null; loopSelectedScene = undefined; current = 0; arrangementPosition = null; selectClip(null); history.clear();
    }
    if ((e.type === 'change' && ['project', 'playing', 'mode'].includes(e.what)) || (e.type === 'progress' && e.frac >= 1)) readLiveSong();
    if (e.type !== 'change' || mode !== 'arrangement') return;
    if (e.what === 'project' || e.what === 'projectRestored') render();
    else if (e.what === 'connection' || e.what === 'song' && !drafts[M.project]?.rows) render();
    else if (e.what === 'length' && !e.unchanged || e.what === 'synth' && e.track == null) { songPlayback.clearRange(); render(); }
    else if (e.what === 'playing' || e.what === 'recording' || e.what === 'sampling') render();
    else if (['song', 'scene', 'pendingScene', 'sceneLoop', 'songPlayMode', 'songHold', 'playing', 'recording', 'launchQuantize', 'mode'].includes(e.what)) paintStatus();
  });
  UI.playArrangement = async function () {
    if (preview || drafts[M.project]?.rows || !ST.project().song?.length) {
      UI.toast('先读取或应用真机编排后再播放');
      return;
    }
    var range = songPlayback.selection();
    if (!range) return UI.run('playSong', { scene: current, loop: !!loopSelectedScene });
    var scene = sceneAt(range.start), last = sceneAt(range.end - 1);
    var loop = scene === last && songPlayback.loopEnabled();
    var result = await UI.run('playSong', { scene: scene, loop: loop });
    if (result?.playing) UI.toast(loop ? '真机循环第 ' + (scene + 1) + ' 段' : '真机从第 ' + (scene + 1) + ' 段开头顺播');
    return result;
  };
  UI.arrangementRows = scenes;
  UI.previewArrangement = showPreview;
  open('sequence');
})();
