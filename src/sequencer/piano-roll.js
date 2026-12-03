/* Note gestures, selection and clipboard within the active track and Pattern. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, h = UI.h;
  var edit = UI.arrangementEdit;
  var box = UI.$('proll'), matrix = UI.$('grid'), body, grid, playhead, buttons;
  var RH = 16, LOW = 24, HIGH = 107, sw = 26;
  var track = 7, anchor = 0, requestedAnchor = null, selected = [], clipboard = null, drag = null, layout = '', context = '';
  function clip(n, low, high) { return Math.min(high, Math.max(low, n)); }
  function sameNote(a, b) { return a && b && a.step === b.step && a.note === b.note && (a.tickOffset || 0) === (b.tickOffset || 0); }
  function isSelected(note) { return selected.some(function (other) { return sameNote(note, other); }); }
  function noteEditLabel(t, action, count) { return ST.TRACKS[t].name + ' · ' + action + ' ' + count + ' 个音符'; }
  let requestedPattern = '';
  function loaded() {
    const pattern = M.tracks[track].pattern;
    if (!ST.isConnected() || ST.hasPatternContent(track, pattern)) return true;
    if (!M.busy && ST.hasCurrentProject()) {
      requestedPattern = context;
      UI.ensurePattern(track, pattern).then(ready => { if (ready) render(); });
    }
    return false;
  }
  function paint(notes, len) {
    grid.style.setProperty('--paste-step', anchor * sw + 'px');
    var nodes = grid.querySelectorAll('.prn'), visible = 0;
    notes.forEach(function (n, i) {
      if (n.note < LOW || n.note > HIGH) return;
      var start = Math.max(0, n.step + (n.tickOffset || 0) / 120), on = isSelected(n);
      if (start >= len) return;
      var el = nodes[visible++] || grid.appendChild(h('div'));
      el.className = 'prn' + (on ? ' selected' : '') + (drag && drag.index === i ? ' drag' : '');
      el.dataset.noteIndex = i;
      el.title = ST.noteName(n.note) + ' · 第 ' + (n.step + 1) + ' 格 · ' + (n.gate / 120).toFixed(2) + ' 格';
      var width = Math.max(8, Math.min(n.gate / 120, Math.max(0, len - start)) * sw - 2);
      el.style.cssText = 'left:' + (start * sw + 1) + 'px;top:' + ((HIGH - n.note) * RH + 1) + 'px;width:' + width + 'px;height:' + (RH - 2) + 'px';
    });
    for (var index = visible; index < nodes.length; index++) nodes[index].remove();
    var present = notes.some(isSelected);
    var following = !!ST.songPlayback();
    buttons.copy.disabled = buttons.duplicate.disabled = buttons.remove.disabled = following || !present;
    buttons.paste.disabled = following || !clipboard;
    buttons.batch.disabled = following || notes.filter(function (note) { return note.step < len && isSelected(note); }).length < 2;
  }
  async function editNotes(action) {
    if (ST.songPlayback() || edit.patterns.busy()) return;
    if (action === 'undo' || action === 'redo') { await edit.patterns[action](); render(); return; }
    if (drag || !loaded()) return;
    var notes = UI.synthNotes(track), chosen = notes.filter(isSelected), len = UI.len(track);
    var source = action === 'paste' ? clipboard : chosen;
    if (!source?.length) return;
    if (action === 'copy') { clipboard = structuredClone(chosen); paint(notes, len); return; }
    var first = Math.min(...source.map(function (note) { return note.step; }));
    var target = action === 'duplicate' ? Math.max(...source.map(function (note) { return note.step + Math.max(1, Math.ceil(note.gate / 120)); })) : anchor;
    var copies = source.map(function (note) { return { ...note, step: target + note.step - first }; });
    var affected = action === 'remove' ? chosen : copies;
    var start = Math.min(...affected.map(function (note) { return note.step; }));
    var length = Math.max(...affected.map(function (note) { return note.step; })) - start + 1;
    if (start + length > len) { UI.toast('超出当前 Pattern 的 ' + len + ' 格'); return; }
    if (action !== 'remove' && notes.some(function (note) { return copies.some(function (other) { return sameNote(note, other); }); })) {
      UI.toast('这里已有相同音符'); return;
    }
    var p = M.tracks[track].pattern, before = edit.readRange(track, p, start, length);
    var after = { notes: action === 'remove' ? before.notes.filter(function (note) { return !isSelected(note); }) : before.notes.concat(copies) };
    var origin = context, originalSelection = selected, originalAnchor = anchor;
    var label = noteEditLabel(track, { paste: '粘贴', duplicate: '重复', remove: '删除' }[action], affected.length);
    if (!(await edit.patterns.commit(edit.rangeEntry(track, p, start, length, before, after, { label }))) ||
        context !== origin || selected !== originalSelection || anchor !== originalAnchor || box.hidden) return;
    selected = action === 'remove' ? [] : copies;
    if (selected.length) anchor = target;
    render();
  }
  function openBatchNotes() {
    if (edit.patterns.busy() || drag || !loaded()) return;
    var t = track, p = M.tracks[t].pattern, project = M.project, origin = context, len = UI.len(t);
    var chosen = UI.synthNotes(t).filter(function (note) { return note.step < len && isSelected(note); });
    if (chosen.length < 2) return;
    var start = Math.min(...chosen.map(note => note.step)), length = Math.max(...chosen.map(note => note.step)) - start + 1;
    var before = edit.readRange(t, p, start, length);
    var minShift = LOW - Math.min(...chosen.map(note => note.note));
    var maxShift = HIGH - Math.max(...chosen.map(note => note.note));
    var dialog = h('dialog', { class: 'project-restore', 'aria-labelledby': 'pianoBatchTitle' });
    var form = h('form'), fields = h('div', { class: 'restore-slots motion-fields' });
    var inputs = [
      ['力度', 1, 127, 1, '1–127'], ['音长（格）', 0.125, 128, 0.125, '如 1.5'],
      ['移调（半音）', minShift, maxShift, 1, '如 −12']
    ].map(function ([name, min, max, step, placeholder]) {
      var label = h('label', null, name);
      var input = h('input', { type: 'number', min: min, max: max, step: step, placeholder: placeholder });
      label.append(input); fields.append(label);
      return input;
    });
    var [velocity, duration, transpose] = inputs, status = h('p', { role: 'status' });
    var cancel = h('button', { class: 'btn ghost', type: 'button' }, '取消');
    var apply = h('button', { class: 'btn acc', type: 'submit', disabled: '' }, '应用');
    var actions = h('div', { class: 'restore-actions' });
    actions.append(cancel, apply);
    form.append(h('h2', { id: 'pianoBatchTitle' }, '批量调整音符'),
      h('p', null, noteEditLabel(t, '已选', chosen.length) + ' · 留空保留当前值'), fields, status, actions);
    dialog.append(form);
    form.oninput = function () {
      apply.disabled = inputs.every(input => input.value === '');
      status.textContent = '';
    };
    function close() {
      dialog.close();
      if (!box.hidden) grid.focus({ preventScroll: true });
    }
    cancel.onclick = close;
    dialog.oncancel = function (event) { event.preventDefault(); close(); };
    dialog.onclose = function () { dialog.remove(); };
    form.onsubmit = async function (event) {
      event.preventDefault();
      if (ST.songPlayback() || M.project !== project || M.tracks[t].pattern !== p) {
        status.textContent = '轨道或 Pattern 已变更，请重新选择';
        return;
      }
      var offset = transpose.valueAsNumber || 0;
      var edited = chosen.map(function (note) {
        return { ...note, note: note.note + offset, vel: velocity.value ? velocity.valueAsNumber : note.vel,
          gate: duration.value ? Math.round(duration.valueAsNumber * 120) : note.gate };
      });
      var changes = [
        edited.some((note, index) => note.vel !== chosen[index].vel) && '力度',
        edited.some((note, index) => note.gate !== chosen[index].gate) && '音长',
        offset && '音高'
      ].filter(Boolean);
      if (!changes.length) { close(); return; }
      var untouched = before.notes.filter(function (note) { return !chosen.some(original => sameNote(note, original)); });
      if (offset && untouched.some(note => edited.some(replacement => sameNote(note, replacement)))) {
        status.textContent = '移调后与已有音符重合，请换一个半音数';
        transpose.focus();
        return;
      }
      var after = { notes: untouched.concat(edited) };
      var label = noteEditLabel(t, '调整', chosen.length) + '的' + changes.join('、');
      var entry = edit.rangeEntry(t, p, start, length, before, after, { label });
      if (offset) {
        var write = entry.write;
        entry.write = async function (content, expected) {
          var result = await write(content, expected);
          if (context === origin) {
            var [from, to] = content === after ? [chosen, edited] : [edited, chosen];
            selected = selected.map(note => to[from.findIndex(original => sameNote(note, original))] ?? note);
          }
          return result;
        };
      }
      close();
      await edit.patterns.commit(entry);
      render();
    };
    document.body.append(dialog);
    dialog.showModal();
    velocity.focus();
  }
  function noteMenu(event) {
    if (ST.songPlayback() || edit.patterns.busy()) { event.preventDefault(); return; }
    var notes = UI.synthNotes(track), note = notes[event.target.closest('.prn')?.dataset.noteIndex];
    if (event.type === 'contextmenu') {
      if (note) {
        if (!isSelected(note)) selected = [note];
        anchor = note.step;
      } else {
        anchor = clip(Math.floor((event.clientX - grid.getBoundingClientRect().left) / sw), 0, UI.len(track) - 1);
        selected = [];
      }
      paint(notes, UI.len(track));
    }
    var commands = {};
    Object.keys(edit.bindings).forEach(function (action) {
      commands[action] = !buttons[action].disabled && function () { editNotes(action); };
    });
    var origin = grid.querySelector('.prn.selected') || body;
    edit.openMenu(event, origin, commands, function () { grid.focus({ preventScroll: true }); });
  }
  function render() {
    if (box.hidden || !box.clientWidth) return;
    var song = ST.songPlayback();
    if (drag) {
      if (song) cancelDrag();
      return;
    }
    var focus = UI.sequenceEditTrack();
    if (ST.isNote(focus)) track = focus;
    else if (!ST.isNote(track)) track = 7;
    var lane = UI.sequenceTrackView(track, song), p = lane.pattern, len = lane.length;
    var notes = lane.loaded ? UI.synthNotes(track, p) : [];
    var matrixStyle = getComputedStyle(matrix), currentStep = matrix.querySelector('.count').getBoundingClientRect().width;
    var keyGap = parseFloat(matrixStyle.getPropertyValue('--key-gap'));
    var keyWidth = parseFloat(matrixStyle.getPropertyValue('--track-width'));
    var columns = Math.max(len, Number(matrixStyle.getPropertyValue('--steps')));
    var nextContext = [M.project, track, p, !!song].join(':');
    var nextLayout = [nextContext, columns, len, M.scale, M.key, keyWidth, currentStep, box.clientWidth].join(':');
    var newContext = nextContext !== context, jump = requestedAnchor != null;
    if (newContext) { selected = []; anchor = 0; context = nextContext; requestedPattern = ''; }
    if (!song && !M.busy && ST.hasCurrentProject() && !ST.hasPatternContent(track, p) &&
        requestedPattern !== context && ST.panelReadback().patterns[track] === p &&
        ST.canReadPatternDirectly(track, p) && !ST.hasPendingPatternEdits(track, p)) loaded();
    if (jump) { anchor = clip(requestedAnchor, 0, Math.max(0, len - 1)); requestedAnchor = null; }
    if (nextLayout === layout && jump) {
      body.scrollLeft = Math.max(0, (anchor - 2) * sw);
      UI.syncSequenceTimeline(body);
    }
    if (nextLayout === layout) { paint(notes, len); return; }
    layout = nextLayout;
    var viewedPitch = body ? body.scrollTop : 0;
    sw = currentStep + keyGap;
    var timelineWidth = columns * sw - keyGap;
    box.innerHTML = '';
    var head = h('div', { class: 'prhd' });
    var info = h('div', { class: 'prcontext' });
    info.appendChild(h('strong', { class: 'prtitle' }, ST.TRACKS[track].name + ' · ' + (UI.PAT[p] ?? '—')));
    info.appendChild(h('span', { class: 'prinfo' }, ST.NOTE_NAMES[M.key] + ' ' + ST.SCALES[M.scale]));
    head.appendChild(info);
    var tools = h('div', { class: 'prtools' }); buttons = {};
    Object.entries(edit.bindings).forEach(function ([key, binding]) {
      var b = h('button', { type: 'button', class: 'btn ghost', title: binding[1] }, key === 'paste' ? '粘贴' : binding[0]);
      b.disabled = !!song;
      b.onclick = function () { editNotes(key); };
      buttons[key] = b; tools.appendChild(b);
    });
    buttons.batch = h('button', { type: 'button', class: 'btn ghost', 'aria-haspopup': 'dialog',
      title: '选中多个音符后一起调整力度、音长或音高' }, '批量调整…');
    buttons.batch.onclick = openBatchNotes;
    tools.appendChild(buttons.batch);
    head.appendChild(tools);
    var close = h('button', { type: 'button', class: 'surface-close', 'aria-label': '收起钢琴卷帘', title: '收起钢琴卷帘' },
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>');
    close.onclick = function () { UI.pianoRoll.hide(); UI.$('pianoToggle').focus(); };
    head.appendChild(close);
    box.appendChild(head);
    body = h('div', { class: 'prbody' });
    var ruler = h('div', { class: 'pr-ruler', 'aria-label': '拍点' });
    ruler.style.width = (keyWidth + timelineWidth) + 'px';
    var timeline = h('div', { class: 'pr-ruler-timeline', style: 'width:' + timelineWidth + 'px' });
    for (var beat = 0; beat < columns; beat += 4) {
      timeline.appendChild(h('span', { style: 'left:' + (sw * beat + currentStep / 2) + 'px' }, beat + 1));
    }
    timeline.onclick = function (e) {
      anchor = clip(Math.floor((e.clientX - timeline.getBoundingClientRect().left) / sw), 0, len - 1);
      grid.style.setProperty('--paste-step', anchor * sw + 'px');
      grid.focus({ preventScroll: true });
    };
    ruler.appendChild(timeline);
    body.appendChild(ruler);
    var inner = h('div', { class: 'prinner' }), keys = h('div', { class: 'prkeys' });
    inner.style.setProperty('--pitch-height', RH + 'px');
    grid = h('div', { class: 'prgrid', tabindex: '0', 'aria-label': '音符网格' });
    grid.style.setProperty('--whole-bar', sw * 16 + 'px');
    grid.style.setProperty('--beat', sw * 4 + 'px');
    grid.style.setProperty('--single-step', sw + 'px');
    grid.style.width = timelineWidth + 'px';
    var scale = ST.SCALE_STEPS[M.scale];
    for (var n = HIGH; n >= LOW; n--) (function (note) {
      var relative = (note % 12 - M.key + 12) % 12, pc = note % 12;
      var black = [1, 3, 6, 8, 10].includes(pc);
      var name = ST.noteName(note);
      var key = h('button', { type: 'button', tabindex: '-1', 'aria-label': name, title: name,
        class: (black ? 'blk' : '') + (pc === 0 ? ' c' : '') }, pc === 0 ? name : '');
      key.disabled = !!song;
      key.onclick = function () { ST.preview({ track: track, note: note, ms: 250 }); };
      keys.appendChild(key);
      grid.appendChild(h('div', { class: 'prrow' + (black ? ' blk' : '') + (scale.includes(relative) ? ' ins' : '') + (relative === 0 ? ' root' : '') }));
    })(n);
    grid.appendChild(h('div', { class: 'prcols' }));
    if (len < columns) grid.appendChild(h('div', { class: 'prout', style: 'left:' + len * sw + 'px' }));
    playhead = h('div', { class: 'prph' }); grid.appendChild(playhead);
    inner.appendChild(keys); inner.appendChild(grid); body.appendChild(inner); box.appendChild(body);
    var mac = /Mac|iPhone|iPad/.test(navigator.platform);
    var shortcuts = h('ul', { class: 'pr-shortcuts', role: 'list', 'aria-label': '钢琴卷帘快捷键' });
    [
      ['Shift', '空白处拖拽框选'], ['Shift', '点音符加选或取消'], [mac ? 'Option' : 'Alt', '拖动音符复制'],
      [edit.bindings.copy[1], '复制'], [edit.bindings.paste[1], '粘贴'],
      [edit.bindings.duplicate[1], '重复'], [edit.bindings.remove[1], '删除'],
      [mac ? '⌘Z' : 'Ctrl+Z', '撤销'], [mac ? '⇧⌘Z' : 'Ctrl+Y', '重做']
    ].forEach(function ([key, label]) {
      var hint = h('li');
      hint.append(h('kbd', { class: 'kbd' }, key), h('span', null, label));
      shortcuts.appendChild(hint);
    });
    box.appendChild(shortcuts);
    var center = notes.length ? notes.reduce(function (sum, note) { return sum + note.note; }, 0) / notes.length : UI.lastNote;
    body.scrollTop = newContext ? Math.max(0, (HIGH - center) * RH - 135) : viewedPitch;
    body.scrollLeft = jump ? Math.max(0, (anchor - 2) * sw) : UI.sequenceTimelineOffset();
    var horizontalOffset = body.scrollLeft;
    body.addEventListener('scroll', function (event) {
      var viewport = event.currentTarget;
      if (viewport.scrollLeft === horizontalOffset) return;
      horizontalOffset = viewport.scrollLeft;
      UI.syncSequenceTimeline(viewport);
    }, { passive: true });
    paint(notes, len);
    grid.onpointerdown = function (e) {
      if (e.button !== 0 || ST.songPlayback() || edit.patterns.busy() || !loaded()) return;
      var r = grid.getBoundingClientRect(), el = e.target.closest('.prn');
      var step = Math.floor((e.clientX - r.left) / sw), pitch = HIGH - Math.floor((e.clientY - r.top) / RH);
      if (!el && (step >= len || pitch < LOW || pitch > HIGH)) return;
      e.preventDefault(); grid.focus({ preventScroll: true });
      var notes = UI.synthNotes(track).map(function (note) { return Object.assign({}, note); });
      if (e.shiftKey && el) {
        var picked = notes[+el.dataset.noteIndex];
        selected = isSelected(picked) ? selected.filter(function (n) { return !sameNote(n, picked); }) : selected.concat(picked);
        anchor = picked.step;
        paint(notes, len);
        return;
      }
      if (e.shiftKey) {
        drag = { id: e.pointerId, mode: 'lasso', x: e.clientX - r.left, y: e.clientY - r.top,
          project: M.project, track: track, pattern: p, previous: selected, previousAnchor: anchor,
          lasso: grid.appendChild(h('div', { class: 'pr-lasso' })) };
        grid.setPointerCapture(e.pointerId);
        return;
      }
      var index = el ? +el.dataset.noteIndex : notes.push({ step: step, note: pitch, vel: 100, gate: 120 }) - 1;
      var note = notes[index], edge = el && el.getBoundingClientRect();
      var mode = edge ? (e.altKey ? 'copy' : e.clientX >= edge.right - Math.min(6, edge.width / 3) ? 'resize' : 'move') : 'new';
      var indices = (mode === 'move' || mode === 'copy') && isSelected(note) ?
        notes.flatMap(function (n, i) { return isSelected(n) ? [i] : []; }) : [index];
      drag = { index: index, indices: indices, id: e.pointerId, mode: mode, notes: notes,
        originals: indices.map(function (i) { return { ...notes[i] }; }), x: e.clientX, y: e.clientY,
        project: M.project, track: track, pattern: p, previous: selected, previousAnchor: anchor };
      selected = indices.map(function (i) { return notes[i]; }); anchor = note.step;
      grid.setPointerCapture(e.pointerId);
      if (mode === 'new') { UI.lastNote = pitch; ST.preview({ track: track, note: pitch }); }
      paint(notes, len);
    };
    grid.onpointermove = function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var d = drag;
      if (d.mode === 'lasso') {
        var r = grid.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        var x1 = Math.min(x, d.x), y1 = Math.min(y, d.y), x2 = Math.max(x, d.x), y2 = Math.max(y, d.y);
        d.lasso.style.cssText = 'left:' + x1 + 'px;top:' + y1 + 'px;width:' + (x2 - x1) + 'px;height:' + (y2 - y1) + 'px';
        var notes = UI.synthNotes(track);
        selected = notes.filter(function (note) {
          var left = Math.max(0, (note.step + (note.tickOffset || 0) / 120) * sw), top = (HIGH - note.note) * RH;
          return left < x2 && left + Math.max(8, note.gate * sw / 120) > x1 && top < y2 && top + RH > y1;
        });
        if (selected.length) anchor = Math.min(...selected.map(function (note) { return note.step; }));
        paint(notes, len);
        return;
      }
      var dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (d.mode === 'move' || d.mode === 'copy') {
        var first = Math.min(...d.originals.map(function (note) { return note.step - (note.tickOffset < 0 ? 1 : 0); }));
        var last = Math.max(...d.originals.map(function (note) { return note.step; }));
        var lowest = Math.min(...d.originals.map(function (note) { return note.note; }));
        var highest = Math.max(...d.originals.map(function (note) { return note.note; }));
        var dt = clip(Math.round(dx / sw), -first, len - 1 - last);
        var dp = clip(-Math.round(dy / RH), LOW - lowest, HIGH - highest);
        if (d.mode === 'copy' && !d.copied) {
          if (!dt && !dp) return;
          var pressed = d.indices.indexOf(d.index);
          d.indices = d.originals.map(function (note) { return d.notes.push({ ...note }) - 1; });
          d.index = d.indices[pressed];
          d.copied = true;
        }
        d.indices.forEach(function (index, i) {
          d.notes[index].step = d.originals[i].step + dt;
          d.notes[index].note = d.originals[i].note + dp;
        });
      } else d.notes[d.index].gate = clip(d.originals[0].gate + Math.round(dx * 8 / sw) * 15, 15, 15360);
      selected = d.indices.map(function (i) { return d.notes[i]; });
      anchor = d.notes[d.index].step; paint(d.notes, len);
    };
    grid.onpointerup = function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var d = drag;
      if (ST.songPlayback() || M.project !== d.project || M.tracks[d.track].pattern !== d.pattern) { cancelDrag(); return; }
      drag = null;
      if (d.mode === 'lasso') { d.lasso.remove(); return; }
      var changed = d.mode === 'new' || d.copied || selected.some(function (note, i) {
        return !sameNote(note, d.originals[i]) || note.gate !== d.originals[i].gate;
      });
      if (changed) {
        if (d.notes.some(function (other, index) { return !d.indices.includes(index) && isSelected(other); })) {
          selected = d.originals; anchor = d.originals[0].step; UI.toast('这里已有相同音符');
        } else {
          var affected = selected.concat(d.originals), from = Math.min(...affected.map(function (note) { return note.step; }));
          var length = Math.max(...affected.map(function (note) { return note.step; })) - from + 1;
          var before = edit.readRange(d.track, d.pattern, from, length);
          var after = { notes: d.notes.filter(function (note) { return note.step >= from && note.step < from + length; }) };
          var label = noteEditLabel(d.track, { new: '添加', move: '移动', copy: '复制', resize: '调整' }[d.mode], selected.length);
          if (d.mode === 'resize') label += '的音长';
          edit.patterns.commit(edit.rangeEntry(d.track, d.pattern, from, length, before, after, { label }));
        }
      }
      paint(UI.synthNotes(track), len);
    };
    grid.onpointercancel = grid.onlostpointercapture = cancelDrag;
    grid.oncontextmenu = noteMenu;
    if (jump) UI.syncSequenceTimeline(body);
  }
  function cancelDrag() {
    if (!drag) return;
    drag.lasso?.remove();
    selected = drag.previous; anchor = drag.previousAnchor; drag = null;
    render();
  }
  box.addEventListener('keydown', function (e) {
    if (e.target !== grid) return;
    if (ST.songPlayback()) {
      edit.useShortcut(e, function () { UI.togglePlay(); }, ['play']);
      return;
    }
    if (edit.useShortcut(e, function (action) {
      if (action === 'play') UI.togglePlay();
      else if (action === 'menu') noteMenu(e);
      else editNotes(action);
    }, ['copy', 'paste', 'duplicate', 'remove', 'undo', 'redo', 'menu', 'play'])) return;
    if (e.key === 'Escape') {
      if (drag) cancelDrag();
      else { selected = []; render(); }
    }
    if (e.key.startsWith('Arrow') || e.key === 'Escape') e.stopPropagation();
  });
  ST.on(function (event) {
    if (event.type === 'change' && (event.what === 'connection' || event.what === 'project')) requestedPattern = '';
  });
  UI.pianoRoll = {
    timeline: function () { return !box.hidden && body ? { scroller: body, track, stepWidth: sw, editing: !!drag } : null; },
    paintPlayhead: function (step) {
      if (box.hidden || !playhead) return false;
      var left = step < 0 ? '' : step * sw + 'px';
      if (left === playhead.style.left) return false;
      playhead.style.left = left;
      playhead.style.display = left ? 'block' : 'none';
      return true;
    },
    render: render,
    show: function (step, reveal) {
      if (step != null) requestedAnchor = step;
      box.hidden = false;
      UI.$('pianoToggle').setAttribute('aria-expanded', 'true');
      render();
      if (step == null && body) body.scrollLeft = UI.sequenceTimelineOffset();
      if (reveal && box.getBoundingClientRect().top > window.innerHeight - 150) box.scrollIntoView({ block: 'nearest' });
    },
    hide: function () { box.hidden = true; context = ''; UI.$('pianoToggle').setAttribute('aria-expanded', 'false'); cancelDrag(); },
    isOpen: function () { return !box.hidden; }
  };
})();
