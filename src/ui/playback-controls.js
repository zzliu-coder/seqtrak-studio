/* Timeline selection and native track mutes. The instrument owns playback. */
(function () {
  'use strict';
  const UI = window.UI, ST = window.ST, M = ST.model, h = UI.h;

  UI.createPlaybackControls = function ({ visible, length, canLoop, repeatScope, onRangeChange, trackMuted, onMixChange, cellSelection, clearCellSelection }) {
    const root = h('div', { class: 'audition-tools', role: 'group', 'aria-label': '播放选区与轨道' });
    const clear = h('button', { class: 'btn ghost', type: 'button', title: '清除选区 · Esc' }, '清除选区');
    const repeat = (canLoop || repeatScope) && h('button', {
      class: 'btn ghost audition-repeat', type: 'button', 'aria-label': '循环所在段落',
      title: '循环所在段落，关闭后从该段顺播', 'aria-pressed': 'true'
    }, '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12 5H5a2 2 0 0 0-2 2v2m7-6 2 2-2 2M4 11h7a2 2 0 0 0 2-2V7m-7 6-2-2 2-2"/></svg>');
    root.append(clear);
    if (repeat) root.append(repeat);
    let ruler, markers = [], range, focusAt = 0, anchor, loop = true;
    let tracks, paintTracks;

    if (trackMuted) {
      tracks = h('details', { class: 'audition-tracks' });
      const summary = h('summary', { class: 'btn ghost', 'aria-label': '选择播放轨道', title: '调整真机静音，与左侧 M 同步' });
      const menu = h('div', { class: 'audition-track-menu' });
      const all = h('button', { class: 'audition-track-reset', type: 'button' }, '恢复全部');
      const none = h('button', { class: 'audition-track-reset', type: 'button', title: '静音，真机仍继续播放' }, '清除全部');
      const audibleTracks = () => new Set([...ST.TRACKS.keys()].filter(index => !trackMuted(index)));
      const mixReady = () => ST.isDuplex() && ST.hasCurrentProject() && M.transportKnown && !M.busy;
      function setTracks(audible) {
        if (!mixReady()) return;
        if (M.solo >= 0) UI.run('solo', { track: -1 });
        M.tracks.forEach((track, index) => {
          const muted = !audible.has(index);
          if (muted !== track.muted) UI.run('mute', { track: index, on: muted });
        });
        paintTracks();
        onMixChange();
      }
      const inputs = ST.TRACKS.map((track, index) => {
        const input = h('input', { type: 'checkbox' });
        input.onchange = () => {
          const audible = audibleTracks();
          if (input.checked) audible.add(index);
          else audible.delete(index);
          setTracks(audible);
        };
        const label = h('label');
        label.append(input, document.createTextNode(track.name));
        return label;
      });
      for (const [name, options] of [['鼓轨', inputs.slice(0, 7)], ['合成器与采样', inputs.slice(7)]]) {
        const field = h('fieldset', { class: 'audition-track-group' });
        const optionsGrid = h('div', { class: 'audition-track-options' });
        optionsGrid.append(...options);
        field.append(h('legend', null, name), optionsGrid);
        menu.append(field);
      }
      all.onclick = () => { setTracks(new Set(ST.TRACKS.keys())); summary.focus(); };
      none.onclick = () => { setTracks(new Set()); summary.focus(); };
      const actions = h('div', { class: 'audition-track-actions' });
      actions.append(none, all);
      menu.append(actions);
      tracks.append(summary, menu);
      root.append(tracks);
      paintTracks = () => {
        const audible = audibleTracks(), ready = mixReady();
        summary.textContent = audible.size === ST.TRACKS.length ? '全部轨' : audible.size === 0 ? '静音' :
          audible.size === 1 ? ST.TRACKS[audible.values().next().value].name : audible.size + ' 轨';
        inputs.forEach((label, index) => {
          label.firstChild.disabled = !ready;
          label.firstChild.checked = audible.has(index);
        });
        all.disabled = !ready || audible.size === ST.TRACKS.length;
        none.disabled = !ready || !audible.size;
      };
      document.addEventListener('pointerdown', event => {
        if (tracks.open && !tracks.contains(event.target)) tracks.open = false;
      }, { capture: true });
    }

    function selection() {
      const end = length();
      return range && range.start < end ? { start: range.start, end: Math.min(range.end, end) } : null;
    }
    function paint() {
      const end = length(), selected = selection();
      root.hidden = !visible() || !tracks && !selected;
      clear.hidden = !selected && !cellSelection?.();
      if (repeat) {
        const scope = repeatScope?.(), song = scope === 'song';
        repeat.hidden = !repeatScope && (!selected || !canLoop(selected));
        repeat.disabled = song ? !ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown ||
          !!M.busy || M.recording || M.recordPending || M.sampling || M.playing && M.sceneLoop : M.playing || scope === 'readSong';
        if (repeatScope) {
          repeat.setAttribute('aria-label', song ? '循环整曲' : '循环播放');
          repeat.title = song ? '循环整曲，关闭后播完停止' : scope === 'readSong' ? '读取编排后可设置循环' :
            scope === 'audition' ? '循环选区，关闭后只播一次' :
            '循环当前 Pattern，关闭后只播一次';
        }
        repeat.setAttribute('aria-pressed', String(song ? M.songPlayMode === 1 : loop));
      }
      for (const marker of markers) {
        marker.node.classList.toggle('audition-selected', !!selected && marker.end > selected.start && marker.start < selected.end);
        marker.node.classList.toggle('audition-unavailable', marker.start >= end);
      }
      paintTracks?.();
      UI.paintPlayback();
    }
    function clearRange() {
      range = null; anchor = undefined;
      paint();
    }
    function clearSelection() {
      clearCellSelection?.();
      clearRange();
    }
    clear.onclick = () => { clearSelection(); document.getElementById('tPlay').focus({ preventScroll: true }); };
    if (repeat) repeat.onclick = () => {
      if (repeatScope?.() === 'song') { void UI.toggleSongRepeat(); return; }
      loop = !loop;
      paint();
    };

    function bindRuler(node) {
      ruler = node;
      markers = Array.from(node.querySelectorAll('[data-audition-start]'), item => ({
        node: item, start: Number(item.dataset.auditionStart), end: Number(item.dataset.auditionEnd)
      }));
      node.classList.add('audition-ruler');
      node.title = '拖动时间尺选中范围 · Esc 清除';
      node.setAttribute('aria-label', '时间选区');
      node.tabIndex = markers.length ? 0 : -1;
      let pointer;
      const fromPoint = (x, y) => markers.findIndex(item => item.node === document.elementFromPoint(x, y)?.closest('[data-audition-start]'));
      function select(last) {
        const a = markers[Math.min(anchor, last)], b = markers[Math.max(anchor, last)];
        if (!a || !b) return;
        range = { start: a.start, end: Math.min(b.end, length()) };
        focusAt = last;
        onRangeChange?.();
        paint();
      }
      node.onpointerdown = event => {
        if (event.button !== 0) return;
        const index = fromPoint(event.clientX, event.clientY);
        if (index < 0 || markers[index].start >= length()) return;
        event.preventDefault();
        if (!event.shiftKey || anchor == null) anchor = index;
        pointer = event.pointerId;
        node.setPointerCapture(pointer);
        node.focus({ preventScroll: true });
        select(index);
      };
      node.onpointermove = event => {
        if (event.pointerId !== pointer) return;
        const index = fromPoint(event.clientX, event.clientY);
        if (index >= 0 && index !== focusAt && markers[index].start < length()) select(index);
      };
      node.onlostpointercapture = () => { pointer = undefined; };
      node.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const end = length(), last = markers.findLastIndex(marker => marker.start < end);
        if (last < 0) return;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
          Math.max(0, Math.min(last, focusAt + (event.key === 'ArrowLeft' ? -1 : 1)));
        if (!event.shiftKey || anchor == null) anchor = next;
        select(next);
        markers[next].node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      };
      paint();
    }
    document.addEventListener('keydown', event => {
      if (!visible() || event.defaultPrevented || event.key !== 'Escape' || event.target.closest('dialog,[role=menu]')) return;
      if (tracks?.open) {
        tracks.open = false;
        tracks.firstChild.focus();
      } else if ((selection() || cellSelection?.()) && !event.target.closest('input,textarea,select,[contenteditable]')) {
        clearSelection();
      } else return;
      event.preventDefault();
    });
    window.addEventListener('ui-tab', () => {
      if (tracks && !visible()) tracks.open = false;
      paint();
    });
    ST.on(event => {
      if (event.type === 'change' && !event.reconnected && ['project', 'projectRestored'].includes(event.what)) {
        if (tracks) tracks.open = false;
        clearRange();
      } else if (event.type === 'ports' || event.type === 'progress' || event.type === 'change' &&
          ['playing', 'mute', 'solo', 'mode', 'song', 'songPlayMode', 'sceneLoop', 'recording', 'sampling'].includes(event.what)) paint();
    });
    return { root, bindRuler, clearRange, paint, selection, loopEnabled: () => loop };
  };
})();
