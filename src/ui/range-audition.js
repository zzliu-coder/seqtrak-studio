/* One time selection and transport for Sequence and Song previews. */
(function () {
  'use strict';
  const UI = window.UI, ST = window.ST, M = ST.model, h = UI.h;
  const score = window.SeqtrakRangeAudition, audio = window.SeqtrakLibraryAudition;

  const workspaces = [];
  const current = () => workspaces.find(workspace => workspace.visible());
  UI.isRangePlaying = () => workspaces.some(workspace => workspace.isRunning());
  UI.rangePlaybackLabel = () => current()?.rangeLabel();
  UI.stopRangePlayback = () => {
    const workspace = workspaces.find(workspace => workspace.isRunning());
    if (workspace) { workspace.stop(); return true; }
    return false;
  };
  UI.startSelectedPlayback = () => {
    const workspace = current();
    if (!workspace?.rangeLabel() || workspace.exactScene() >= 0) return false;
    workspace.start();
    return true;
  };

  UI.createRangeAudition = function ({ visible, parts, steps, trackMuted, onMixChange, nativeMix = false, startAt, canUseScene }) {
    const root = h('div', { class: 'audition-tools', role: 'group', 'aria-label': '播放范围与轨道' });
    const clear = h('button', { class: 'btn ghost', type: 'button', title: '清除试听选区 · Esc', 'aria-keyshortcuts': 'Escape' }, '清除选区');
    const repeat = h('button', { class: 'btn ghost audition-repeat', type: 'button', 'aria-label': '循环播放范围', title: '循环播放范围', 'aria-pressed': 'true' },
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12 5H5a2 2 0 0 0-2 2v2m7-6 2 2-2 2M4 11h7a2 2 0 0 0 2-2V7m-7 6-2-2 2-2"/></svg>');
    const tracks = h('details', { class: 'audition-tracks' });
    const summary = h('summary', { class: 'btn ghost', 'aria-label': '选择试听轨道' });
    const trackPanel = h('div', { class: 'audition-track-menu' });
    const all = h('button', { class: 'audition-track-reset', type: 'button' }, '恢复全部');
    const none = h('button', { class: 'audition-track-reset', type: 'button', title: '仅静音试听，继续播放' }, '清除全部');
    let checked = null;
    const selectedTracks = () => {
      if (!nativeMix) return checked;
      const audible = new Set(ST.TRACKS.keys());
      for (const index of audible) if (trackMuted(index)) audible.delete(index);
      return audible.size === ST.TRACKS.length ? null : audible;
    };
    const inputs = ST.TRACKS.map((track, index) => {
      const input = h('input', { type: 'checkbox', value: index });
      input.onchange = () => {
        const selected = new Set(selectedTracks() ?? ST.TRACKS.keys());
        if (input.checked) selected.add(index);
        else selected.delete(index);
        setTracks(selected);
      };
      const label = h('label');
      label.append(input, document.createTextNode(track.name));
      return label;
    });
    all.onclick = () => { setTracks(null); summary.focus(); };
    none.onclick = () => { setTracks(new Set()); summary.focus(); };
    for (const [name, options] of [['鼓轨', inputs.slice(0, 7)], ['合成器与采样', inputs.slice(7)]]) {
      const field = h('fieldset', { class: 'audition-track-group' });
      field.append(h('legend', null, name), h('div', { class: 'audition-track-options' }));
      field.lastChild.append(...options);
      trackPanel.append(field);
    }
    const trackActions = h('div', { class: 'audition-track-actions' });
    trackActions.append(none, all);
    trackPanel.append(trackActions);
    tracks.append(summary, trackPanel);
    root.append(clear, repeat, tracks);

    let ruler, markers = [], range, playingRange, playingTracks, applyTrackMix, nowAt = -1, running = false, loop = true, version = 0;
    let focusAt = 0, anchor;
    const endOf = list => list.length ? list.at(-1).start + list.at(-1).length : 0;
    function getRange(limit) {
      if (!limit) return null;
      return range && range.start < limit ? { start: range.start, end: Math.min(range.end, limit) } : { start: 0, end: limit };
    }
    const transportBusy = () => M.playing || M.recording || M.recordPending || M.sampling || !!M.busy;
    const deviceReady = () => ST.isDuplex() && ST.hasCurrentProject() && M.transportKnown;
    function setTracks(selected) {
      if (nativeMix) {
        if (!deviceReady() || M.busy) return;
        if (M.solo >= 0) UI.run('solo', { track: -1 });
        M.tracks.forEach((track, index) => {
          const muted = !!selected && !selected.has(index);
          if (muted !== track.muted) UI.run('mute', { track: index, on: muted });
        });
      } else {
        checked = selected; playingTracks = null;
      }
      updateTrackMix();
      paint();
      onMixChange?.();
    }
    function rangeLabel() {
      const limit = endOf(parts());
      if (!limit) return '';
      if (range && range.start < limit) return steps(getRange(limit));
      if (!nativeMix && checked) return '临时选轨';
      return '';
    }
    function exactScene() {
      if (!canUseScene?.() || checked || !range || !loop) return -1;
      return parts().findIndex(part => part.start === range.start && part.start + part.length === range.end);
    }
    function paintCursor(step) {
      if (nowAt === step) return;
      nowAt = step;
      const previous = ruler?.querySelector('.audition-now');
      const marker = step < 0 ? null : markers.find(item => step >= item.start && step < item.end);
      if (previous !== marker?.node) {
        previous?.classList.remove('audition-now');
        marker?.node.classList.add('audition-now');
      }
      if (marker) marker.node.style.setProperty('--audition-phase', ((step - marker.start + .5) / (marker.end - marker.start) * 100) + '%');
    }
    function paint() {
      root.hidden = !visible();
      const limit = endOf(parts()), target = getRange(limit);
      const hasSelection = !!range && range.start < limit;
      const drawn = playingRange && (playingRange.start > 0 || playingRange.end < limit) ? playingRange : hasSelection ? target : null;
      for (const { node, start, end } of markers) {
        node.classList.toggle('audition-selected', !!drawn && end > drawn.start && start < drawn.end);
        node.classList.toggle('audition-unavailable', start >= limit);
      }
      const selected = playingTracks ?? selectedTracks();
      const label = target && hasSelection ? steps(target) : '';
      summary.textContent = !selected ? '全部轨' : selected.size === 0 ? '静音' :
        selected.size === 1 ? ST.TRACKS[[...selected][0]].name : selected.size + ' 轨';
      summary.title = nativeMix ? '调整真机静音，与音序左侧 M 同步' : '临时选轨，播放时保留段落的静音设置';
      const unavailable = !deviceReady() || !!M.busy || M.playing && !nativeMix;
      inputs.forEach((input, index) => {
        input.firstChild.disabled = unavailable;
        input.firstChild.checked = !selected || selected.has(index);
      });
      all.disabled = unavailable || selected === null;
      none.disabled = unavailable || selected?.size === 0;
      repeat.setAttribute('aria-pressed', String(loop));
      repeat.hidden = !running && !rangeLabel();
      repeat.disabled = !target;
      clear.hidden = !hasSelection;
      UI.paintHeader?.();
      if (ruler) {
        ruler.setAttribute('aria-label', '试听范围' + (label ? ' · ' + label : ''));
        ruler.tabIndex = markers.length ? 0 : -1;
      }
    }
    function stop() {
      if (!running) return;
      version++;
      running = false; playingRange = null; playingTracks = null; applyTrackMix = null;
      audio.stop();
      paintCursor(-1);
      paint();
      onMixChange?.();
    }
    function clearRange() {
      stop();
      range = null; anchor = undefined;
      paint();
    }
    clear.onclick = () => {
      clearRange();
      document.getElementById('tPlay').focus({ preventScroll: true });
    };
    function updateTrackMix() {
      const selected = selectedTracks();
      applyTrackMix?.(playingTracks && selected ? new Set([...playingTracks].filter(track => selected.has(track))) :
        playingTracks ?? selected);
    }
    async function start(override, tracksOverride) {
      if (running && !override) { stop(); return; }
      if (!deviceReady() || transportBusy()) return;
      const list = parts(), limit = endOf(list);
      const selection = override ?? (!range && checked && startAt ? { start: startAt(), end: limit } : getRange(limit));
      if (!selection) return;
      const end = Math.min(selection.end, limit);
      if (selection.start >= end) return;
      stop();
      const chosen = { start: selection.start, end };
      const build = () => score.build(parts(), chosen);
      const { voices, events } = build();
      if (!events.length && (tracksOverride ?? selectedTracks())?.size !== 0) { UI.toast('这个范围没有可播放的音符'); return; }
      const token = ++version;
      running = true; playingRange = chosen; playingTracks = tracksOverride ?? null;
      paint();
      onMixChange?.();
      try {
        UI.lessonAudio?.stop();
        await audio.playReference(voices, events, M.bpm || 120, {
          device: true, length: end - chosen.start, get loop() { return loop; }, refreshScore: build,
          trackMix: mix => {
            applyTrackMix = mix;
            updateTrackMix();
          },
          step: step => paintCursor(chosen.start + step)
        });
      } catch (error) {
        if (version === token) UI.error(error.message);
      } finally {
        if (version === token) {
          running = false; playingRange = null; playingTracks = null; applyTrackMix = null;
          paintCursor(-1); paint();
          onMixChange?.();
        }
      }
    }
    repeat.onclick = () => {
      loop = !loop;
      paint();
    };

    function bindRuler(node) {
      ruler = node;
      markers = Array.from(node.querySelectorAll('[data-audition-start]'), item => ({
        node: item, start: Number(item.dataset.auditionStart), end: Number(item.dataset.auditionEnd)
      }));
      node.classList.add('audition-ruler');
      node.title ||= '拖动时间尺选择试听范围 · Esc 清除';
      let pointer;
      const fromPoint = (x, y) => markers.findIndex(item => item.node === document.elementFromPoint(x, y)?.closest('[data-audition-start]'));
      function select(first, last) {
        const a = markers[Math.min(first, last)], b = markers[Math.max(first, last)];
        if (!a || !b) return;
        range = { start: a.start, end: Math.min(b.end, endOf(parts())) };
        focusAt = last;
        paint();
      }
      node.onpointerdown = event => {
        if (event.button !== 0) return;
        const index = fromPoint(event.clientX, event.clientY);
        if (index < 0 || markers[index].start >= endOf(parts())) return;
        event.preventDefault();
        stop();
        if (!event.shiftKey || anchor == null) anchor = index;
        pointer = event.pointerId;
        node.setPointerCapture(pointer);
        node.focus({ preventScroll: true });
        select(anchor, index);
      };
      node.onpointermove = event => {
        if (event.pointerId !== pointer) return;
        const index = fromPoint(event.clientX, event.clientY);
        if (index >= 0 && index !== focusAt && markers[index].start < endOf(parts())) select(anchor, index);
      };
      node.onlostpointercapture = () => { pointer = undefined; };
      node.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        stop();
        const limit = endOf(parts());
        const last = markers.findLastIndex(marker => marker.start < limit);
        if (last < 0) return;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
          Math.max(0, Math.min(last, focusAt + (event.key === 'ArrowLeft' ? -1 : 1)));
        if (!event.shiftKey || anchor == null) anchor = next;
        select(anchor, next);
        markers[next]?.node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      };
      const previous = nowAt;
      nowAt = -1;
      paint(); paintCursor(previous);
    }
    document.addEventListener('pointerdown', event => {
      if (tracks.open && !tracks.contains(event.target)) tracks.open = false;
    }, { capture: true });
    document.addEventListener('keydown', event => {
      if (!visible() || event.defaultPrevented || event.target.closest('dialog,[role=menu]')) return;
      if (event.target.closest('input,select,textarea,[contenteditable]') &&
          !(event.key === 'Escape' && tracks.open && tracks.contains(event.target))) return;
      if (event.key === 'Escape') {
        if (tracks.open) { tracks.open = false; summary.focus(); }
        else if (running || range) clearRange();
        else return;
        event.preventDefault();
      } else if (event.code === 'Space' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat) UI.togglePlay();
      }
    });
    window.addEventListener('ui-tab', () => {
      if (!visible()) { tracks.open = false; stop(); }
      paint();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
    });
    ST.on(event => {
      if (event.type === 'ports' && !deviceReady()) stop();
      if (event.type === 'ports' || event.type === 'progress') { paint(); return; }
      if (event.type !== 'change') return;
      if (event.what === 'project') { checked = null; tracks.open = false; clearRange(); }
      if (['playing','recording','sampling','mute','solo','mode'].includes(event.what)) {
        if (transportBusy()) stop();
        else if (nativeMix && (event.what === 'mute' || event.what === 'solo')) {
          updateTrackMix();
        }
        paint();
      }
    });
    const workspace = { root, bindRuler, clearRange, paint, stop, start, rangeLabel, exactScene, visible,
      isRunning: () => running };
    workspaces.push(workspace);
    return workspace;
  };
})();
