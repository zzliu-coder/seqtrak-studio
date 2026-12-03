/* Step fields and parameter locks read and update the grid's selection. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, h = UI.h;
  var edit = UI.arrangementEdit;

  UI.createStepDetail = function ({ detail, getSelection, selectionRange, updateSelection, openStepMenu,
    editDrumStep, editStepNotes, playSelection, removeStep, stepLabel }) {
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
      if (ST.isConnected() && (!ST.hasPatternContent(track, pattern, { start, length }) || M.playing || M.busy)) {
        UI.toast('停播并读取工程后可编辑旋钮变化');
        return;
      }
      var dialog = $('drumMotion'), form = dialog.querySelector('form'), project = M.project;
      var field = $('drumMotionField'), first = $('drumMotionStart'), last = $('drumMotionEnd'), status = $('drumMotionStatus');
      var before = edit.readRange(track, pattern, start, length);
      $('drumMotionRange').textContent = ST.TRACKS[track].name + ' · Pattern ' + UI.PAT[pattern] + ' · 第 ' + (start + 1) + '–' + (start + length) + ' 格';
      field.replaceChildren(...ST.drumLocks.map(function (lock) { return new Option(lockLabels[lock.key], lock.key); }));
      field.value = getSelection()?.lock || 'cutoffLock';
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
    function renderDrumLocks(sel, t, p, s, stepDetail, hasHit, actions) {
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
        choose.onchange = function () { updateSelection({ lock: choose.value }); render(); };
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
    function render() {
      var control = document.activeElement.closest('#detail :is(input, select)');
      detail.innerHTML = '';
      fillDetail(getSelection());
      if (ST.songPlayback()) detail.querySelectorAll('input, select, button').forEach(function (item) { item.disabled = true; });
      if (control) {
        var label = CSS.escape(control.getAttribute('aria-label'));
        detail.querySelector('[aria-label="' + label + '"]')?.focus({ preventScroll: true });
      }
    }
    function fillDetail(sel) {
      if (!sel) {
        detail.innerHTML = '<p class="empty">选一个格子</p>';
        return;
      }
      var t = sel.t, s = sel.s, nm = ST.TRACKS[t].name, pr = ST.project(), p = sel.p;
      var heading = h('div', { class: 'step-heading' }), range = selectionRange();
      var menuButton = h('button', { type: 'button', class: 'step-edit-menu', 'aria-label': '格子编辑操作', 'aria-haspopup': 'menu', title: '格子编辑操作' }, '…');
      menuButton.onclick = function (event) { openStepMenu(t, s, event, menuButton); };
      heading.append(h('strong', null, nm),
        h('span', null, UI.PAT[p] + ' · 第 ' + (range && range.length > 1 ? (range.start + 1) + '–' + (range.start + range.length) : s + 1) + ' 格'),
        menuButton);
      detail.appendChild(heading);
      if (range?.length > 1 || !UI.sequenceTrackView(t).loaded && !ST.hasPatternContent(t, p, { start: s, length: 1 })) return;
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
          renderDrumLocks(sel, t, p, s, stepDetail, false, actions);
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
        renderDrumLocks(sel, t, p, s, stepDetail, true, actions);
      } else {
        var ns = UI.synthNotes(t, p).filter(function (n) { return n.step === s; });
        if (!ns.length) { detail.appendChild(h('p', { class: 'empty' }, '在卷帘中添加音符。')); return; }
        var chips = h('div', { class: 'notes' });
        var selected = ns.length === 1 ? ns[0] : ns.find(function (n) { return sel.note === n.note && sel.tickOffset === (n.tickOffset || 0); });
        ns.forEach(function (n) {
          var c = h('button', { class: 'chip' + (selected === n ? ' on' : ''), title: '选择音符' }, ST.noteName(n.note));
          c.onclick = function () { updateSelection({ note: n.note, tickOffset: n.tickOffset || 0 }); render(); }; chips.appendChild(c);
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
    return { render: render, openDrumMotion: openDrumMotion };
  };
})();
