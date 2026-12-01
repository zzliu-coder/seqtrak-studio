/* ==========================================================================
   UI core — shared helpers on window.UI (no top-level declarations)
   ========================================================================== */
(function () {
  'use strict';
  var ST = window.ST, M = ST.model;
  var UI = window.UI = {};
  var $ = UI.$ = function (id) { return document.getElementById(id); };
  UI.h = function (tag, attrs, html) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'style') e.style.cssText = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    if (html != null) e.innerHTML = html;
    return e;
  };
  UI.esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  UI.K = function (s) { return '<span class="kbd">' + s + '</span>'; };
  UI.PAT = 'ABCDEF';
  UI.machineLabels = { read: '从机器读取', write: '写入机器' };
  UI.machineReadButton = function (id, description, read) {
    var button = UI.h('button', { id: id, type: 'button', class: 'btn ghost' }, UI.machineLabels.read);
    button.paintReadState = function (busy) {
      var connected = ST.isDuplex();
      button.disabled = connected && !!(busy || M.busy || M.playing || M.recording || M.recordPending || M.sampling);
      button.title = !connected ? '连接机器后读取' : button.disabled ? '请等当前操作结束并停播后读取' : description;
      if (connected) button.removeAttribute('aria-haspopup');
      else button.setAttribute('aria-haspopup', 'dialog');
    };
    button.onclick = function () {
      if (!ST.isDuplex()) { $('wirelessConnection').showModal(); return; }
      if (!ST.hasCurrentProject()) {
        ST.requestAll(); UI.syncProject(); UI.toast('正在读取设备和工程状态…'); return;
      }
      return read();
    };
    button.paintReadState(false);
    return button;
  };

  /* One surface for operation feedback, including feedback from modal dialogs. */
  var notice = $('studioNotice'), noticeTitle = $('noticeTitle'), noticeDetail = $('noticeDetail');
  var confirmation = $('studioConfirm');
  var noticeProgress = $('noticeProgress'), topBar = document.querySelector('.top');
  var glyphs = {
    info: 'M10 8.5v5m0-8v.1M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    success: 'm4.25 10.25 3.5 3.5 8-8',
    error: 'M10 6.25v4.5m0 2.5v.1M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    progress: 'M15.8 6.25A7 7 0 0 0 3 10m1.2 3.75A7 7 0 0 0 17 10M16 3v3.5h-3.5M4 17v-3.5h3.5',
    draft: 'M6 3.5h6l3 3v10H6zM12 4v3h3M8.5 10h4m-4 3h4',
    hint: 'M3 6h14v8H3zM5.75 8.75h.1m2.8 0h.1m2.8 0h.1m2.8 0h.1m-8.8 2.5h8.75'
  };
  var shown, noticeTimer, quietTimer, quietNotice, draftTimer, draftText = '', waitingDraft = '';
  new ResizeObserver(function () {
    document.documentElement.style.setProperty('--notice-top', (topBar.offsetHeight + 14) + 'px');
  }).observe(topBar);
  function closeNotice() {
    clearTimeout(noticeTimer);
    notice.hidePopover();
    shown = null;
    if (!draftTimer) showDraft();
  }
  function openNotice() {
    if (confirmation.open) return;
    var parent = Array.from(document.querySelectorAll('dialog:modal')).at(-1) || document.body;
    if (notice.parentNode !== parent) parent.append(notice);
    if (!notice.matches(':popover-open')) notice.showPopover();
  }
  $('noticeClose').onclick = closeNotice;
  UI.confirmAction = function ({ title, detail, affected = [], action, cancel = '取消' }) {
    if (confirmation.open) return Promise.resolve(false);
    notice.hidePopover();
    $('confirmTitle').textContent = title;
    $('confirmDetail').textContent = detail;
    var list = $('confirmAffected');
    list.hidden = !affected.length;
    list.replaceChildren(...affected.map(function (text) {
      var row = document.createElement('li');
      row.textContent = text;
      return row;
    }));
    $('confirmApply').textContent = action;
    $('confirmCancel').textContent = cancel;
    confirmation.returnValue = '';
    confirmation.showModal();
    return new Promise(function (resolve) {
      confirmation.addEventListener('close', function () {
        if (shown) openNotice();
        resolve(confirmation.returnValue === 'apply');
      }, { once: true });
    });
  };
  document.addEventListener('close', function (event) {
    if (shown && event.target === notice.parentNode) openNotice();
  }, true);
  function showNotice(entry) {
    clearTimeout(noticeTimer);
    var previous = shown;
    shown = entry;
    notice.dataset.kind = entry.kind;
    $('noticeGlyph').setAttribute('d', glyphs[entry.kind]);
    if (entry.html) noticeTitle.innerHTML = entry.title;
    else if (previous?.html || noticeTitle.textContent !== entry.title) noticeTitle.textContent = entry.title;
    var detail = entry.detail || '';
    if (noticeDetail.textContent !== detail) noticeDetail.textContent = detail;
    noticeDetail.hidden = !detail;
    noticeProgress.hidden = entry.fraction == null;
    if (!noticeProgress.hidden) noticeProgress.value = Math.round(entry.fraction * 100);
    $('noticeClose').hidden = entry.kind !== 'error';
    openNotice();
    if (entry.ms) noticeTimer = setTimeout(closeNotice, entry.ms);
  }
  UI.say = function (html, ms) {
    if (!$('tab-machine').classList.contains('on')) return;
    if (shown?.kind === 'progress' || shown?.kind === 'error' && shown.key) return;
    showNotice({ kind: 'hint', title: html, html: true, ms: ms || 6000 });
  };
  UI.toast = function (msg, ms) {
    if (shown?.kind === 'progress' || shown?.kind === 'error' && shown.key) return;
    showNotice({ kind: 'info', title: msg, ms: ms || 4200 });
  };
  UI.error = function (message) {
    if (shown?.kind === 'error' && (shown.title === message || shown.detail === message)) return;
    showNotice({ kind: 'error', title: message });
  };
  UI.success = function (message) {
    showNotice({ kind: 'success', title: message, ms: 2400 });
  };
  function showDraft() {
    draftTimer = null;
    if (!waitingDraft || shown && shown.kind !== 'draft') return;
    showNotice({ kind: 'draft', title: waitingDraft, ms: 3000 });
    waitingDraft = '';
  }
  UI.draftNotice = function (text) {
    if (text === draftText) return;
    waitingDraft = draftText = text;
    clearTimeout(draftTimer);
    draftTimer = text ? setTimeout(showDraft, 420) : null;
    if (!text && shown?.kind === 'draft') closeNotice();
  };
  /* run an ST call; offline → local only; errors → toast */
  UI.run = function (method, args) {
    args = args || {};
    if (!ST.isConnected()) args._local = true;
    try {
      var r = ST[method](args);
      if (r && typeof r.then === 'function') return r.catch(function (e) { UI.error(e.message); });
      return Promise.resolve(r);
    } catch (e) { UI.error(e.message); return Promise.resolve(null); }
  };
  UI.offlineHint = function () { if (!ST.isConnected()) UI.toast('未连接机器：只在网页里修改。连接后即可写入机器。', 2600); };

  /* ---------------- SVG knob ---------------- */
  // opts: {label, min, max, value, size, onChange(v, final), onClick(), fmt(v), step}
  UI.knob = function (o) {
    var min = o.min == null ? 0 : o.min, max = o.max == null ? 127 : o.max, val = o.value == null ? min : o.value;
    var wrap = UI.h('div', { class: 'kn' + (o.cls ? ' ' + o.cls : '') });
    var NS = 'http://www.w3.org/2000/svg', sz = o.size || 52;
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'kn-dial');
    svg.setAttribute('viewBox', '0 0 60 60');
    svg.setAttribute('role', 'slider');
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('aria-label', o.label);
    svg.setAttribute('aria-valuemin', min);
    svg.setAttribute('aria-valuemax', max);
    svg.style.width = sz + 'px';
    var ticks = [-135, -90, -45, 0, 45, 90, 135].map(function (angle) {
      return '<path d="M30 3.5v' + (angle % 90 === 0 || Math.abs(angle) === 135 ? '2.6' : '1.5') + '" transform="rotate(' + angle + ' 30 30)"/>';
    }).join('');
    svg.innerHTML =
      '<g aria-hidden="true" class="kn-ticks">' + ticks + '</g>' +
      '<circle aria-hidden="true" class="kn-base" cx="30" cy="31.6" r="22"/>' +
      '<g aria-hidden="true" class="kn-cap"><circle class="kn-face" cx="30" cy="29.1" r="21"/>' +
      '<path class="kn-rim" d="M13.4 20.6a18.8 18.8 0 0 1 33.2 0"/>' +
      '<line class="kn-index" x1="30" y1="10.2" x2="30" y2="15.8"/></g>';
    wrap.appendChild(svg);
    var pt = UI.h('div', { class: 'pt' }); if (o.showPt) wrap.appendChild(pt);
    var nm = UI.h('div', { class: 'nm' }, o.label || ''); wrap.appendChild(nm);
    var vl = UI.h('div', { class: 'val' }); if (o.showVal) wrap.appendChild(vl);
    var ind = svg.querySelector('.kn-index');
    function paint() {
      var f = (val - min) / ((max - min) || 1), ang = -135 + f * 270;
      ind.setAttribute('transform', 'rotate(' + ang + ' 30 29.1)');
      svg.setAttribute('aria-valuenow', val);
      var shown = o.fmt ? o.fmt(val) : val;
      if (o.fmt) svg.setAttribute('aria-valuetext', shown);
      vl.textContent = shown;
    }
    function set(v, fire, final) {
      if (fire && M.busy) return;
      v = Math.max(min, Math.min(max, Math.round(v)));
      if (v === val && !final) return;
      val = v; paint();
      if (fire && o.onChange) o.onChange(val, !!final);
    }
    var drag = null;
    svg.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      svg.focus({ preventScroll: true });
      svg.setPointerCapture(e.pointerId);
      svg.classList.add('turning');
      drag = { y: e.clientY, v: val, moved: false, acc: 0 };
    });
    svg.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dy = drag.y - e.clientY;
      if (Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if (o.detent) { // stepped knob (pattern select): one detent per 18px
        var n = Math.trunc(dy / 18); if (n !== drag.acc) { var diff = n - drag.acc; drag.acc = n; if (o.onTurn) o.onTurn(diff); }
      } else set(drag.v + dy * (max - min) / 160, true, false);
    });
    svg.addEventListener('pointerup', function () {
      if (!drag) return;
      var d = drag; drag = null;
      svg.classList.remove('turning');
      if (!d.moved) { if (o.onClick) o.onClick(); }
      else if (!o.detent) set(val, true, true);
    });
    svg.addEventListener('pointercancel', function () {
      drag = null;
      svg.classList.remove('turning');
    });
    svg.addEventListener('keydown', function (e) {
      var step = o.step || 1, next;
      switch (e.key) {
        case 'ArrowUp': case 'ArrowRight': next = val + step; break;
        case 'ArrowDown': case 'ArrowLeft': next = val - step; break;
        case 'PageUp': next = val + 10 * step; break;
        case 'PageDown': next = val - 10 * step; break;
        case 'Home': next = min; break;
        case 'End': next = max; break;
        default: return;
      }
      e.preventDefault();
      set(next, true, true);
    });
    var wt = null;
    svg.addEventListener('wheel', function (e) {
      e.preventDefault();
      var dir = e.deltaY < 0 ? 1 : -1;
      if (o.detent) { clearTimeout(wt); if (!wt) { if (o.onTurn) o.onTurn(dir); } wt = setTimeout(function () { wt = null; }, 160); return; }
      set(val + dir * Math.max(1, Math.round((max - min) / 64)), true, false);
      clearTimeout(wt); wt = setTimeout(function () { set(val, true, true); }, 250);
    }, { passive: false });
    paint();
    wrap.setValue = function (v) { if (drag) return; val = Math.max(min, Math.min(max, Math.round(v))); paint(); };
    wrap.getValue = function () { return val; };
    wrap.setPt = function (s) { pt.textContent = s; };
    wrap.setLabel = function (s) { nm.innerHTML = s; };
    return wrap;
  };
  /* ---------------- playhead clock ---------------- */
  UI.stepNow = ST.playbackStep;
  var frameFns = [];
  UI.onFrame = function (fn) { frameFns.push(fn); };
  (function loop() {
    var s = UI.stepNow();
    for (var i = 0; i < frameFns.length; i++) { try { frameFns[i](s); } catch (e) { console.error(e); } }
    requestAnimationFrame(loop);
  })();

  /* ---------------- tabs ---------------- */
  UI.showTab = function (name) {
    if (name !== 'machine' && shown?.kind === 'hint') closeNotice();
    if (name !== 'seq') UI.draftNotice('');
    document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
    document.querySelectorAll('section.tab').forEach(function (s) { s.classList.toggle('on', s.id === 'tab-' + name); });
    try { localStorage.setItem('seqtrak-studio-tab', name); } catch (_) {}
    window.dispatchEvent(new CustomEvent('ui-tab', { detail: name }));
  };
  document.querySelectorAll('.tabs button').forEach(function (b) { b.onclick = function () { UI.showTab(b.dataset.tab); }; });

  /* ---------------- header ---------------- */
  var projSel = $('tProj');
  for (var p = 0; p < 8; p++) projSel.add(new Option(String(p + 1), String(p)));
  projSel.onchange = function () { UI.run('switchProject', { project: +projSel.value }); UI.say('按住 ' + UI.K('PROJECT↑') + '，再按方键 ' + UI.K(String(+projSel.value + 1))); };
  $('tBpm').onchange = function () { UI.run('setBpm', { bpm: +$('tBpm').value }); UI.say(UI.K('BPM+') + ' / ' + UI.K('BPM−') + '；按住其中一个再转 ' + UI.K('ALL') + ' 是连续调'); };
  $('tSwing').onchange = function () { UI.run('setSwing', { swing: +$('tSwing').value }); UI.say('按 ' + UI.K('SWING') + '，或按住它转 ' + UI.K('ALL') + '；按住 ' + UI.K('DELETE') + ' 再按 ' + UI.K('SWING') + ' 归零'); };
  async function playProject(project) {
    var inEditor = $('tab-seq').classList.contains('on'), inSequence = inEditor && !$('sequence').hidden;
    var range = inSequence && UI.sequencePlaybackSelection();
    if (range) return UI.playSequenceSelection(range);

    var target = inEditor && !inSequence ? UI.arrangementPlaybackTarget() : { scene: 0, loop: false };
    if (!target) return;
    var song = ST.project().song;
    if (song == null) {
      var live = await UI.run('readSong');
      if (!live || live.project !== project || M.project !== project) return;
      song = live.song;
    }
    if (!song.length) return inSequence ? UI.playCurrentPatterns() : UI.run('playPattern');

    var scene = song[target.scene] ? target.scene : 0;
    var result = await UI.run('playSong', { scene: scene, loop: target.loop });
    if (result?.playing && target.range) {
      UI.toast(target.loop ? '真机循环第 ' + (scene + 1) + ' 段' : '真机从第 ' + (scene + 1) + ' 段开头顺播');
    }
    return result;
  }
  var startingPlayback = false, webPlaybackProject = null;
  UI.togglePlay = async function ({ useDeviceMode = false } = {}) {
    if (UI.isSequenceAuditioning?.()) { UI.stopSequenceAudition(); return; }
    if (startingPlayback) return;
    if (M.playing) { await UI.run('stop'); return; }
    if (!ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown) {
      UI.toast('连接并同步真机后可播放');
      return;
    }
    if (M.busy || M.sampling) return;
    startingPlayback = true;
    var project = M.project;
    try {
      UI.lessonAudio?.stop();
      var result = useDeviceMode ? await UI.run('play') : await playProject(project);
      if (result?.playing && M.project === project && M.playing) {
        webPlaybackProject = project;
        if (document.hidden) await UI.run('stop');
      }
    } finally { startingPlayback = false; }
  };
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) UI.stopSequenceAudition?.();
    if (document.hidden && webPlaybackProject === M.project && M.playing && ST.isDuplex()) UI.run('stop');
  });
  ST.on(function (event) {
    if (event.type === 'ports' || event.type === 'change' &&
        (event.what === 'project' || event.what === 'playing' && !M.playing)) webPlaybackProject = null;
  });
  $('tPlay').onclick = UI.togglePlay;
  UI.toggleRecord = function () { return UI.run('setRecording', { on: !M.recording && !M.recordPending }); };
  $('tRecord').onclick = UI.toggleRecord;
  document.addEventListener('keydown', function (e) {
    if (!e.defaultPrevented && e.code === 'Space' && !e.altKey && !e.ctrlKey && !e.metaKey &&
        (e.shiftKey ? !e.target.closest('input,select,textarea,[contenteditable],dialog,[role=menu]') :
          !/INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY/.test(e.target.tagName))) {
      e.preventDefault(); UI.togglePlay();
    }
  });
  function fillPorts(ps) {
    [['portOut', ps.outputs, ps.outId], ['portIn', ps.inputs, ps.inId]].forEach(function (x) {
      var sel = $(x[0]); sel.innerHTML = '';
      sel.add(new Option('—', ''));
      x[1].forEach(function (pp) { sel.add(new Option(pp.name, pp.id)); });
      sel.value = x[2] || '';
    });
  }
  $('openWireless').onclick = function () { $('wirelessConnection').showModal(); };
  $('portOut').onchange = $('portIn').onchange = function () { ST.bind($('portOut').value, $('portIn').value); };
  $('btnConnect').onclick = function () {
    ST.connect().then(function (ps) {
      if (ps.outId && !ps.inId) $('midiConnectionStatus').textContent = '请选择 MIDI 输入端口';
      else if (!ps.outId) $('midiConnectionStatus').textContent = '未找到 SEQTRAK，请检查 USB-C 和电源';
    }).catch(function (e) { $('midiConnectionStatus').textContent = e.message; });
  };
  function paintRecording() {
    var record = $('tRecord'), recordAction = M.recording ? '停止录音' : M.recordPending ? '取消录音倒数' : '开始录音';
    record.hidden = !ST.isDuplex();
    record.disabled = !M.recording && !M.recordPending && (M.mode !== 0 || !ST.isNote(M.selectedTrack) || !!M.busy);
    record.classList.toggle('on', M.recording);
    record.classList.toggle('pending', M.recordPending);
    record.setAttribute('aria-label', recordAction);
    record.title = recordAction;
  }
  function paintHeader() {
    var on = ST.isDuplex(), partial = M.midiConnected || M.midiInput;
    var name = on && { usb: 'SEQTRAK · USB', bluetooth: 'SEQTRAK · 蓝牙' }[ST.midiInputPort()];
    var connection = $('openWireless'), connect = $('btnConnect');
    $('ledConn').className = 'led' + (on ? ' on' : partial ? ' y' : '');
    $('connText').textContent = on ? name || M.deviceName : partial ? 'MIDI 未连接完整' : '连接设备';
    var status = on ? '已连接 ' + M.deviceName + (M.osVersion ? ' · OS ' + M.osVersion : '') : M.midiConnected ? '仅有 MIDI 输出' : M.midiInput ? '仅有 MIDI 输入' : ST.hasMidiAPI() ? '未连接' : '请使用支持 Web MIDI 的浏览器，例如 Chrome';
    connection.title = on || partial ? status : '设备连接';
    connection.setAttribute('aria-label', $('connText').textContent + (on || partial ? '，设备连接' : ''));
    $('midiConnectionStatus').textContent = status;
    var battery = $('deviceBattery');
    battery.hidden = !on || M.batteryPercent == null;
    battery.textContent = battery.hidden ? '' : '电量 ' + M.batteryPercent + '%';
    connect.textContent = on ? '检测端口' : '连接';
    connect.classList.toggle('acc', !on);
    connect.classList.toggle('ghost', on);
    if (document.activeElement !== $('tBpm')) $('tBpm').value = M.bpm;
    if (document.activeElement !== $('tSwing')) $('tSwing').value = M.swing;
    projSel.value = String(M.project);
    paintRecording();
    var play = $('tPlay'), playing = M.playing || !!UI.isSequenceAuditioning?.();
    var inSequence = $('tab-seq').classList.contains('on') && !$('sequence').hidden;
    var selected = !playing && inSequence ? UI.sequencePlaybackSelection?.() : null;
    var track = selected?.tracks.length === 1 ? ST.TRACKS[selected.tracks[0].track].name + ' ' : '';
    var label = playing ? '停止播放' : selected ? '试听 ' + track +
      (selected.end === selected.start + 1 ? '第 ' + selected.end + ' 格' :
        '第 ' + (selected.start + 1) + '–' + selected.end + ' 格') : '播放';
    var hint = !playing && !selected && ST.project().song?.length ? '播放编排' : label;
    play.title = hint + '（空格）';
    play.setAttribute('aria-label', label);
    if (play.classList.contains('on') !== playing) {
      play.classList.toggle('on', playing);
      play.innerHTML = playing ? '<svg viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M3 1.5v13l11-6.5z"/></svg>';
    }
  }
  UI.paintHeader = paintHeader;
  window.setInterval(function () {
    if (!document.hidden) ST.refreshBattery();
  }, 60000);
  var pending = false;
  ST.on(function (e) {
    if (e.type === 'ports') { fillPorts(e); paintHeader(); }
    if (e.type === 'change' && !pending) { pending = true; requestAnimationFrame(function () { pending = false; paintHeader(); }); }
    if (e.type === 'progress') {
      // Keep queued note editing and navigation available while the device transfers a project.
      [$('drawer'), document.querySelector('.transport')].forEach(function (region) { region.inert = !!M.busy; });
      $('machine').inert = !!M.busy || $('machineWrap').classList.contains('teaching');
      paintRecording();
      if (e.inline) {
        if (shown?.key?.startsWith('project:') && shown.kind === 'progress' && e.frac < 1) {
          noticeProgress.hidden = false;
          noticeProgress.value = Math.round(e.frac * 100);
        }
        return;
      }
      if (e.frac < 1) showNotice({ kind: 'progress', key: e.label, title: e.label, detail: e.text, fraction: e.frac });
      else if (e.text === '失败') showNotice({ kind: 'error', title: e.label + '失败' });
      else if (e.text) showNotice({ kind: 'success', title: e.label + '完成', ms: 2400 });
      else if (shown?.kind === 'progress' && shown.key === e.label) closeNotice();
    }
    if (e.type === 'projectSync') {
      var state = ST.projectSync(e.section, e.project), key = 'project:' + e.project + ':' + e.section;
      var keptDraft = state.failed && e.section === 'sequence' && e.project === M.project && ST.pendingWrites() &&
        (state.text === '写入待确认' || state.text === '写入前读取失败') && !state.detail.includes('草稿已保留');
      var entry = { key: key, kind: state.active ? 'progress' : state.failed ? 'error' : 'success', title: state.text,
        detail: state.detail === state.text ? '' : state.detail, ms: state.active || state.failed ? 0 : 2400 };
      if (keptDraft) entry.title += ' · 草稿已保留';
      if (e.quiet && state.active && shown?.key !== key) {
        if (shown?.kind === 'error') return;
        quietNotice = entry;
        if (!quietTimer) quietTimer = setTimeout(function () {
          quietTimer = null;
          if (!shown || shown.kind === 'draft') showNotice(quietNotice);
        }, 500);
        return;
      }
      clearTimeout(quietTimer);
      quietTimer = null;
      if (!e.quiet || state.active || state.failed || shown?.key === key) showNotice(entry);
    }
    if (e.type === 'synced') {
      if (!e.ok) UI.error(e.error);
    }
    if (e.type === 'error') UI.error(e.message);
  });
  if (!ST.hasMidiAPI()) $('btnConnect').disabled = true;
  paintHeader();

  /* ---------------- message logs ---------------- */
  function hex(a) { return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(' '); }
  var WHAT = { project: '切换工程', playing: '播放状态', selectedTrack: '选中轨道', 'key-press': '按下琴键', masterFx: 'MASTER / SINGLE', fxPage: '效果页', recording: '录音状态', page: '翻页', soundPage: '音色旋钮翻页', bpm: 'BPM', swing: 'Swing', solo: 'Solo', scale: 'Scale', key: 'Key', pattern: '切 Pattern', mute: 'Mute', length: 'Pattern 长度', masterVolume: '主音量', metronome: '节拍器', metronomeSound: '节拍器音色', metronomeVolume: '节拍器音量', octave: '八度', microTiming: '鼓格微时序', substep: '鼓格子步', probability: '鼓格概率', drum: '鼓格子' };
  function logLine(id, text, sub) {
    var ol = $(id); if (!ol) return;
    var li = UI.h('li', null, '<span class="t">' + new Date().toTimeString().slice(0, 8) + '</span><span>' + text + (sub ? ' <span style="color:var(--mute);font:10px var(--mono)">' + sub + '</span>' : '') + '</span>');
    ol.insertBefore(li, ol.firstChild);
    while (ol.children.length > 60) ol.lastChild.remove();
  }
  UI.logLine = logLine;
  ST.on(function (e) {
    if (e.type === 'tx') logLine('logOut', describe(e.data), hex(e.data));
    if (e.type === 'rx' && e.kind === 'param' && e.what) logLine('logIn', WHAT[e.what] || e.what, hex(e.addr) + ' · ' + hex(e.data));
    if (e.type === 'rx' && e.kind === 'cc') logLine('logIn', ST.TRACKS[e.track].name + ' CC' + e.cc + ' = ' + e.value);
    if (e.type === 'note' && e.on) logLine('logIn', ST.TRACKS[e.track].name + ' 发声 ' + ST.noteName(e.note));
  });
  function describe(d) {
    var s = d[0];
    if (s === 0xF0 && d[1] === 0x43) {
      var a = [d[6], d[7], d[8]];
      if (a[0] === 1 && a[1] === 0x10 && a[2] === 0x20) return d[9] ? '播放' : '停止';
      if (a[0] === 1 && a[1] === 0x10 && a[2] === 0x27) return '选中 ' + ST.TRACKS[d[9]].name;
      if (a[0] === 0x30 && a[1] === 0x40 && a[2] === 0x76) return 'BPM ' + ((d[9] << 7) | d[10]);
      if (a[0] === 0x30 && a[1] === 0x40 && a[2] === 0x7C) return 'Swing ' + (((d[9] << 7) | d[10]) - 128);
      if (a[0] === 0x30 && a[1] === 0x40 && a[2] === 0x68) return d[9] ? 'Solo ' + ST.TRACKS[d[9] - 1].name : 'Solo 关';
      if (a[0] === 0x30 && (a[1] & 0xF0) === 0x50 && a[2] === 0x29) return ST.TRACKS[a[1] & 15].name + (d[9] ? ' Mute' : ' 取消 Mute');
      if (a[0] === 0x30 && (a[1] & 0xF0) === 0x50 && a[2] === 0x0F) return ST.TRACKS[a[1] & 15].name + ' → Pattern ' + UI.PAT[d[9]];
      if (a[0] === 0x30 && (a[1] & 0xF0) === 0x50) return ST.TRACKS[a[1] & 15].name + ' Pattern 长度 ' + ((d[9] << 7) | d[10]);
      if (a[0] === 0x70 && (a[1] & 0xF0) === 0) return ST.TRACKS[a[1] & 15].name + ' 加格子 ' + (d[9] + 1);
      if (a[0] === 0x70 && (a[1] & 0xF0) === 0x20) return ST.TRACKS[a[1] & 15].name + ' 删格子 ' + (d[9] + 1);
      if (a[0] === 0 && a[1] === 0 && a[2] === 0) return '主音量 ' + d[9];
      return 'SysEx';
    }
    var t = s & 0xF0, ch = s & 15, nm = ST.TRACKS[ch] ? ST.TRACKS[ch].name : 'ch' + (ch + 1);
    if (t === 0x90) return nm + ' 音符 ' + ST.noteName(d[1]);
    if (t === 0x80) return nm + ' 松开 ' + ST.noteName(d[1]);
    if (t === 0xB0) return nm + ' CC' + d[1] + ' = ' + d[2];
    if (t === 0xC0) return nm + ' 换音色 PC ' + d[1];
    return 'MIDI';
  }
})();
