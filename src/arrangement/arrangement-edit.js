/* Shared editing commands for the step grid, piano roll and arrangement. */
(function () {
  'use strict';
  const ST = window.ST, UI = window.UI, M = ST.model, h = UI.h;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const modifier = mac ? '⌘' : 'Ctrl+';
  const bindings = {
    copy: ['复制', modifier + 'C'],
    paste: ['粘贴到这里', modifier + 'V'],
    duplicate: ['重复', modifier + 'D'],
    remove: ['删除', 'Delete']
  };
  const historyKeys = { undo: modifier + 'Z', redo: mac ? '⇧⌘Z' : 'Ctrl+Y' };
  let menu, returnFocus;

  function closeMenu(restore) {
    if (!menu) return;
    menu.remove();
    menu = null;
    if (restore) returnFocus?.();
    returnFocus = null;
  }

  document.addEventListener('pointerdown', function (event) {
    if (menu && !menu.contains(event.target)) closeMenu(false);
  }, true);
  window.addEventListener('resize', function () { closeMenu(false); });
  window.addEventListener('ui-tab', function () { closeMenu(false); });

  function openMenu(event, anchor, commands, focus, label = '编辑操作') {
    event.preventDefault();
    closeMenu(false);
    returnFocus = focus;
    menu = h('div', { class: 'arrangement-edit-menu', role: 'menu', 'aria-label': label });
    const actions = Array.isArray(commands) ? commands : [
      { name: '编辑这格', run: commands.edit },
      { name: '编辑旋钮变化…', run: commands.motion },
      { name: '向前移一格', run: commands.moveEarlier },
      { name: '向后移一格', run: commands.moveLater },
      ...Object.entries(bindings).map(([action, [name, shortcut]]) => ({ name, shortcut, run: commands[action] }))
    ];
    for (const action of actions) {
      const group = action.choices ? h('div', { class: 'arrangement-menu-choices', role: 'group', 'aria-label': action.name }) : menu;
      if (action.choices) {
        group.append(h('span', { class: 'arrangement-menu-label', 'aria-hidden': 'true' }, action.name));
        menu.append(group);
      }
      for (const { name, shortcut, run, current, destructive, disabled } of action.choices ?? [action]) {
        if (!run) continue;
        const button = h('button', { type: 'button', role: action.choices ? 'menuitemradio' : 'menuitem' });
        button.appendChild(h('span')).textContent = name;
        if (shortcut) button.append(h('kbd', null, shortcut));
        if (action.choices) button.setAttribute('aria-checked', String(!!current));
        else if (current) button.setAttribute('aria-current', 'true');
        if (destructive) button.classList.add('destructive');
        button.disabled = !!disabled;
        button.onclick = function () {
          closeMenu(true);
          run();
        };
        group.append(button);
      }
    }
    const items = Array.from(menu.querySelectorAll('button:not(:disabled)'));
    if (!items.length) { menu = null; returnFocus = null; return; }
    menu.onkeydown = function (e) {
      if (e.key === 'Escape' || e.key === 'Tab') {
        if (e.key === 'Escape') e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      const group = document.activeElement.closest('.arrangement-menu-choices');
      if (group && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const choices = Array.from(group.querySelectorAll('button:not(:disabled)'));
        const step = e.key === 'ArrowLeft' ? -1 : 1;
        e.preventDefault();
        e.stopPropagation();
        choices[(choices.indexOf(document.activeElement) + step + choices.length) % choices.length].focus();
        return;
      }
      const index = items.indexOf(document.activeElement);
      let next;
      if (e.key === 'ArrowDown') next = (index + 1) % items.length;
      else if (e.key === 'ArrowUp') next = (index + items.length - 1) % items.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else return;
      e.preventDefault();
      e.stopPropagation();
      items[next].focus();
    };
    document.body.append(menu);
    const bounds = anchor.getBoundingClientRect();
    const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY);
    const x = pointer ? event.clientX : bounds.left;
    const y = pointer ? event.clientY : bounds.bottom + 4;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    items[0].focus({ preventScroll: true });
  }

  function useShortcut(event, action, actions) {
    const target = event.target;
    if (event.defaultPrevented || target.closest('input,select,textarea,[contenteditable],dialog,[role=menu]')) return false;
    const cmd = event.metaKey || event.ctrlKey;
    const letter = event.key.toLowerCase();
    let command = '';
    if (cmd && !event.altKey) {
      command = letter === 'z' ? event.shiftKey ? 'redo' : 'undo' :
        letter === 'y' && !mac ? 'redo' :
          !event.shiftKey ? ({ c: 'copy', v: 'paste', d: 'duplicate' }[letter] || '') : '';
    } else if (event.key === 'Delete' || event.key === 'Backspace') command = 'remove';
    else if (event.code === 'Space' && !event.shiftKey && !event.altKey) command = 'play';
    else if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) command = 'menu';
    if (!command || !actions.includes(command)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) action(command, event);
    return true;
  }

  function history() {
    const past = [], future = [];
    const listeners = new Set();
    let busy = false, generation = 0;
    const changed = () => listeners.forEach(listener => listener());
    function record(entry) {
      past.push(entry);
      if (past.length > 32) past.shift();
      future.length = 0;
      changed();
    }
    async function apply(run, propagate = false) {
      if (busy) return false;
      busy = true;
      const context = generation;
      changed();
      try {
        const finish = await run();
        if (context !== generation) return false;
        finish?.();
        return true;
      }
      catch (error) { if (propagate) throw error; UI.error(error.message); return false; }
      finally { busy = false; changed(); }
    }
    function move(from, to, backwards, propagate) {
      const entry = from.at(-1);
      if (!entry) return false;
      return apply(async function () {
        await entry.write(backwards ? entry.before : entry.after, backwards ? entry.after : entry.before);
        return function () { from.pop(); to.push(entry); entry.onReplay?.(backwards); };
      }, propagate);
    }
    return {
      busy: function () { return busy; },
      canUndo: function () { return !!past.length && !busy; },
      canRedo: function () { return !!future.length && !busy; },
      undoLabel: () => past.at(-1)?.label,
      redoLabel: () => future.at(-1)?.label,
      onChange: listener => listeners.add(listener),
      commit: entry => apply(async function () {
        const result = await entry.write(entry.after, entry.before);
        return !result?.unchanged ? () => record(entry) : null;
      }),
      capture: run => apply(async function () {
        const entry = await run();
        return entry ? () => record(entry) : null;
      }),
      record,
      undo: function (propagate) { return move(past, future, true, propagate); },
      redo: function (propagate) { return move(future, past, false, propagate); },
      reconcile: function (matches) {
        if (busy) return false;
        if (matches(past.at(-1), true)) future.push(past.pop());
        else if (matches(future.at(-1), false)) past.push(future.pop());
        else return false;
        changed();
        return true;
      },
      interrupt: function () { generation++; },
      clear: function () { past.length = future.length = 0; generation++; changed(); }
    };
  }

  function historyButton(action, name, run, shortcuts = true) {
    const button = h('button', { type: 'button', class: 'btn ghost scene-history', 'aria-label': name });
    if (shortcuts) button.setAttribute('aria-keyshortcuts', action === 'undo' ? (mac ? 'Meta+Z' : 'Control+Z') : (mac ? 'Meta+Shift+Z' : 'Control+Y'));
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"' +
      (action === 'redo' ? ' class="flip"' : '') + '><path d="M7 5 3 9l4 4M3 9h8a4 4 0 0 1 0 8"/></svg>';
    button.onclick = run;
    return button;
  }

  function paintHistoryButton(button, action, history, locked) {
    const undo = action === 'undo';
    const label = undo ? history.undoLabel() : history.redoLabel();
    button.disabled = !!locked || !(undo ? history.canUndo() : history.canRedo());
    button.title = label ? (undo ? '撤销 ' : '重做 ') + label + '（' + historyKeys[action] + '）'
      : button.getAttribute('aria-label') + '（' + historyKeys[action] + '）';
  }

  const patterns = history();
  ST.on(function (event) {
    if (event.what === 'connection') patterns.interrupt();
    if (event.type === 'change' && (event.what === 'project' && !event.reconnected || event.what === 'trackType' || event.what === 'projectRestored')) patterns.clear();
  });

  function readRange(track, pattern, start, length) {
    const project = ST.project(), type = project.types[track];
    const content = type === 'drum' ? { steps: project.drum[track][pattern], details: project.drumDetails[track][pattern] }
      : { notes: project.notes[track][pattern] || [] };
    return window.SeqtrakPatternSteps.snapshot(type, content, start, start + length);
  }

  function rangeEntry(track, pattern, start, length, before, after, { label } = {}) {
    const project = M.project, connected = ST.isConnected();
    const end = start + length, steps = length === 1 ? start + 1 : (start + 1) + '–' + end;
    const range = ST.TRACKS[track].name + ' ' + UI.PAT[pattern] + ' · 第 ' + steps + ' 格';
    return {
      before, after, selection: { track, pattern, start, end }, label: label || '编辑 ' + range,
      write: function (content, expected) {
        if (M.project !== project || ST.isConnected() !== connected) throw new Error('工程或连接已经切换');
        return ST.editPatternRange({ track, pattern, start, length, content, expected, target: 'device' });
      }
    };
  }

  function setDrumStep(track, step, on, velocity, label) {
    const pattern = M.tracks[track].pattern, before = readRange(track, pattern, step, 1);
    const after = structuredClone(before);
    if (on) {
      after.steps[step] = velocity ?? before.steps[step] ?? 100;
      after.details[step] = { microTiming: window.SeqtrakProjectImage.nativeDrumTiming,
        substep: 0, probability: 0, ...after.details[step] };
    } else {
      delete after.steps[step];
      delete after.details[step];
    }
    return patterns.commit(rangeEntry(track, pattern, step, 1, before, after, { label }));
  }
  UI.$('editShortcuts').onclick = function () {
    const arrangement = UI.$('sequence').hidden;
    const alt = mac ? 'Option' : 'Alt';
    const rows = arrangement ? [
      ['拖动段落 / ' + alt + '+← / →', '移动段落'], ['双击卡片 / Enter', '打开对应音序'],
      ['右键卡片', '更换 Pattern'], [bindings.paste[1], '粘贴到选中段之后']
    ] : [
      ['横拖格子 / Shift 点击', '选中同轨连续格子'], [alt + '+← / →', '把选区前移或后移一格'],
      ['Shift 拖拽空白', '在钢琴卷帘框选音符'], [bindings.paste[1], '粘贴到光标处']
    ];
    rows.push([bindings.copy[1], '复制'], [bindings.duplicate[1], '重复'], [bindings.remove[1], arrangement ? '移除所选卡片或段落' : '删除'],
      [historyKeys.undo, '撤销'], [historyKeys.redo, '重做'], ['空格', '让真机播放或停止'],
      ['拖时间尺', arrangement ? '选中小节，从所在段落播放' : '标记要看的格子'], ['Esc', '清除时间选区']);
    UI.$('editShortcutsTitle').textContent = (arrangement ? '编排' : '音序') + '快捷键';
    UI.$('editShortcutsList').replaceChildren(...rows.flatMap(([key, action]) => {
      const value = h('dd');
      value.append(h('kbd', { class: 'kbd' }, key));
      return [h('dt', null, action), value];
    }));
    UI.$('editShortcutsDialog').showModal();
  };

  UI.arrangementEdit = { bindings, historyKeys, openMenu, closeMenu, useShortcut, history, historyButton, paintHistoryButton, patterns, readRange, rangeEntry, setDrumStep,
    shiftRange: window.SeqtrakPatternSteps.shift };
})();
