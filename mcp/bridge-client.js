/* Studio uses the same origin for UI assets, commands, state and file transfers. */
(function () {
  'use strict';

  if (window.SeqtrakBridge && window.SeqtrakBridge.__loaded) return;

  const ds = document.currentScript?.dataset || {};
  const BASE = location.origin;
  var SHOW_OVERLAY = window.SEQTRAK_BRIDGE_OVERLAY !== false && ds.overlay !== 'off';
  var STATE_INTERVAL_MS = 5000;
  var RECONNECT_MS = 3000;
  var METHODS = [
    'getState', 'play', 'stop', 'setBpm', 'setSwing', 'selectTrack', 'setPattern', 'schedulePattern', 'setPatternAll', 'setPatternCount',
    'setDrumSteps', 'setSynthNotes', 'clearTrack', 'mute', 'solo', 'setParam',
    'changeSound', 'readEffect', 'setEffect', 'clearEffect', 'switchProject', 'readProjectSynth', 'setDeviceSetting', 'setMidiOutput', 'setMetronome', 'setOctave', 'setDrumStepDetail',
    'setDrumKitStep', 'setDrumKitMute', 'changeDrumKitSound', 'copyPattern', 'editPatternRange', 'readSong', 'writeSong', 'playSong', 'selectSongScene', 'readContentCatalog', 'readMediaLibrary',
    'setStepPage', 'showStepWindow', 'setSoundPage', 'setKey', 'setScale', 'setRecordQuantize', 'setLaunchQuantize', 'setSongRepeat', 'setSongHold',
    'setSamplerPlaybackMode', 'setSamplerEdit', 'setSamplerTone', 'setSamplerMute', 'setMasterVolume', 'setPatternLength', 'clearDrumLockAt', 'setRecording', 'preview',
    'saveTemporaryProject', 'restoreTemporaryProject', 'playPattern', 'setPanelMode', 'clearDrumLocks',
    'readTrackSound', 'saveTrackSound', 'selectSamplerKey', 'readSamplerKey', 'readWifiStatus', 'previewDrumStep', 'previewTrackSound'
  ];

  function makeId() { return 'page-' + Math.random().toString(36).slice(2, 10); }
  var clientId = (function () {
    try {
      var k = 'seqtrak-bridge-client-id';
      var v = window.sessionStorage.getItem(k);
      if (!v) { v = makeId(); window.sessionStorage.setItem(k, v); }
      return v;
    } catch (_) { return makeId(); }
  })();

  var es = null;
  var connected = false;
  var queue = Promise.resolve();
  var pendingResults = new Map();
  var history = [];
  var seen = {};
  var reconnectTimer = null;
  var pushTimer = null;
  var lastStateJson = '';
  var statePosts = Promise.resolve();
  var warnedMissing = false;

  // ─────────── helpers ───────────

  function emit(type, detail) {
    try {
      var d = { type: type };
      if (detail) for (var k in detail) if (Object.prototype.hasOwnProperty.call(detail, k)) d[k] = detail[k];
      window.dispatchEvent(new CustomEvent('seqtrak-bridge', { detail: d }));
    } catch (_) { /* ignore */ }
  }

  function toJsonable(v) {
    if (v === undefined) return null;
    try { return JSON.parse(JSON.stringify(v)); } catch (_) { return String(v); }
  }

  function postText(p, text) {
    return fetch(BASE + p, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: text,
      cache: 'no-store'
    }).catch(function (e) {
      console.warn('[SeqtrakBridge] POST ' + p + ' failed:', e);
    });
  }

  function sendResult(text, id) {
    return postText('/result', text).then(function (response) {
      if (response?.ok) pendingResults.delete(id);
    });
  }

  function reportResult(body) {
    body.clientId = clientId;
    var text = JSON.stringify(body);
    pendingResults.set(body.id, text);
    return sendResult(text, body.id);
  }

  function errMsg(e) {
    if (e && typeof e === 'object' && e.message) return String(e.message);
    return String(e);
  }

  // ─────────── state ───────────

  function pushState(force) {
    statePosts = statePosts.then(async function () {
      var st = window.ST;
      if (!connected || !st || typeof st.getState !== 'function') return;
      var state = await st.getState({});
      var json = JSON.stringify({ clientId: clientId, ready: !!st.isDuplex?.() && !!st.hasCurrentProject?.(), state: state ?? null });
      if (!force && json === lastStateJson) return;
      var response = await postText('/state', json);
      if (response?.ok) lastStateJson = json;
    }).catch(function (e) { console.warn('[SeqtrakBridge] State snapshot failed:', e); });
    return statePosts;
  }

  function pushStateSoon(ms) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushState(false); }, ms == null ? 150 : ms);
  }

  // ─────────── command execution ───────────

  function execute(cmd) {
    var t0 = Date.now();
    var item = { id: cmd.id, method: cmd.method, args: cmd.args, status: 'running', t: t0, ms: null, error: null };
    history.unshift(item);
    if (history.length > 50) history.length = 50;
    renderOverlay();
    emit('command', { cmd: cmd });

    return Promise.resolve()
      .then(function () {
        var st = window.ST;
        if (!st) throw new Error('window.ST is not defined on this page (bridge-client.js needs it).');
        if (cmd.files) {
          return window.SeqtrakFileActions(cmd.method, cmd.args, {
            read: async function () {
              var response = await fetch(BASE + cmd.files.source, { cache:'no-store' });
              if (!response.ok) throw new Error('The bridge could not read the input file.');
              return response.blob();
            },
            save: async function (file) {
              var response = await fetch(BASE + cmd.files.output, { method:'POST', body:file, cache:'no-store' });
              if (!response.ok) throw new Error('The bridge could not save the output file.');
            }
          });
        }
        if (cmd.method === 'previewArrangement') return window.UI.previewArrangement(cmd.args);
        var command = window.SeqtrakStudioCommands?.[cmd.method];
        if (command) return command(cmd.args);
        var fn = st[cmd.method];
        if (typeof fn !== 'function') throw new Error('ST.' + cmd.method + '() is not implemented by this page.');
        return fn.call(st, cmd.args);
      })
      .then(function (result) {
        item.status = 'ok';
        item.ms = Date.now() - t0;
        emit('result', { cmd: cmd, ok: true, result: result, ms: item.ms });
        return reportResult({ id: cmd.id, ok: true, result: toJsonable(result) });
      }, function (err) {
        item.status = 'error';
        item.ms = Date.now() - t0;
        item.error = errMsg(err);
        console.warn('[SeqtrakBridge] ST.' + cmd.method + ' failed:', err);
        emit('result', { cmd: cmd, ok: false, error: item.error, ms: item.ms });
        return reportResult({ id: cmd.id, ok: false, error: item.error });
      })
      .then(function () {
        renderOverlay();
        if (cmd.method !== 'getState') pushStateSoon(100);
      });
  }

  function onCommand(ev) {
    var cmd;
    try { cmd = JSON.parse(ev.data); } catch (_) { return; }
    if (!cmd || typeof cmd.id !== 'string' || typeof cmd.method !== 'string') return;
    if (seen[cmd.id]) return;            // never run the same command twice
    seen[cmd.id] = true;
    cmd.args ||= {};
    queue = queue.then(function () { return execute(cmd); }).catch(function (e) {
      console.warn('[SeqtrakBridge] internal error:', e);
    });
  }

  function checkMethods() {
    if (warnedMissing) return;
    var st = window.ST;
    var missing = METHODS.filter(function (m) { return !st || typeof st[m] !== 'function'; });
    if (missing.length) {
      warnedMissing = true;
      console.warn('[SeqtrakBridge] window.ST is missing: ' + missing.join(', ') +
        ' — the AI will get an error when it calls them.');
    }
  }

  // ─────────── connection ───────────

  function setConnected(v) {
    if (connected === v) return;
    connected = v;
    emit(v ? 'connected' : 'disconnected');
    renderOverlay();
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, RECONNECT_MS);
  }

  function connect() {
    if (es) return;
    clearTimeout(reconnectTimer);
    try {
      es = new EventSource(BASE + '/events?client=' + encodeURIComponent(clientId));
    } catch (e) {
      console.warn('[SeqtrakBridge] cannot open EventSource:', e);
      es = null;
      scheduleReconnect();
      return;
    }
    es.addEventListener('hello', function () {
      setConnected(true);
      pendingResults.forEach(sendResult);
      checkMethods();
      lastStateJson = '';
      pushState(true);
    });
    es.addEventListener('command', onCommand);
    es.onerror = function () {
      setConnected(false);
      // readyState 2 = CLOSED: the browser gave up (e.g. non-200 reply) → retry ourselves.
      // Otherwise (CONNECTING) the browser retries automatically.
      if (es && es.readyState === 2) {
        es.close();
        es = null;
        scheduleReconnect();
      }
    };
  }

  function disconnect() {
    clearTimeout(reconnectTimer);
    if (es) { es.close(); es = null; }
    setConnected(false);
  }

  // ─────────── overlay ───────────

  var ov = null, ovList = null, ovDot = null, ovHeader = null, collapsed = true;

  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  }

  function buildOverlay() {
    if (!SHOW_OVERLAY || ov || !document.body) return;
    ov = el('div', 'position:fixed;right:12px;bottom:12px;z-index:59;width:max-content;max-width:calc(100vw - 24px);' +
      'font:12px/1.4 -apple-system,Helvetica,Arial,sans-serif;background:var(--panel2,#e4e6e8);color:var(--ink,#2a2c30);' +
      'border:1px solid var(--rule,#b8bbc0);border-radius:5px;box-shadow:0 4px 12px rgba(0,0,0,.12);overflow:hidden');
    ov.id = 'seqtrak-bridge-overlay';
    ovHeader = el('button', 'display:flex;align-items:center;gap:7px;padding:7px 10px;background:transparent;border:0;cursor:pointer;font:inherit;color:inherit');
    ovHeader.type = 'button';
    ovDot = el('span', 'width:7px;height:7px;border-radius:50%;background:#999;flex:none');
    ovHeader.appendChild(ovDot);
    ovHeader.appendChild(el('span', 'font-weight:650', 'AI 指令'));
    ovHeader.onclick = function () { collapsed = !collapsed; renderOverlay(); };
    ovList = el('div', 'width:280px;max-width:100%;max-height:220px;overflow:auto');
    ov.appendChild(ovHeader);
    ov.appendChild(ovList);
    document.body.appendChild(ov);
  }

  function summarize(args) {
    var s = '';
    try { s = JSON.stringify(args); } catch (_) { s = ''; }
    if (s === '{}') s = '';
    return s.length > 100 ? s.slice(0, 97) + '…' : s;
  }

  function renderOverlay() {
    if (!SHOW_OVERLAY || (!connected && !history.length)) return;
    if (!ov) buildOverlay();
    if (!ov) return;
    ovDot.style.background = connected ? 'var(--cyan,#19d3ff)' : '#999';
    ovHeader.setAttribute('aria-expanded', String(!collapsed));
    ovHeader.title = connected ? 'MCP 已连接' : 'MCP 已断开';
    ovList.style.display = collapsed ? 'none' : 'block';
    while (ovList.firstChild) ovList.removeChild(ovList.firstChild);
    if (!history.length) {
      ovList.appendChild(el('div', 'padding:6px 10px;color:var(--ink2,#55595f);border-top:1px solid var(--rule,#b8bbc0)',
        connected ? '暂无指令' : '连接已断开'));
      return;
    }
    history.slice(0, 12).forEach(function (h) {
      var color = h.status === 'ok' ? '#2fa84f' : (h.status === 'error' ? '#d0342c' : '#ff5a1f');
      var icon = h.status === 'ok' ? '✓' : (h.status === 'error' ? '✕' : '…');
      var row = el('div', 'padding:4px 8px;border-top:1px solid #dddcd6' + (h.status === 'running' ? ';background:#fff3ec' : ''));
      var top = el('div');
      top.appendChild(el('span', 'color:' + color + ';font-weight:700', icon + ' '));
      top.appendChild(el('span', 'font-weight:600', h.method));
      top.appendChild(el('span', 'color:#888', h.ms != null ? '  ' + h.ms + ' ms' : '  执行中…'));
      row.appendChild(top);
      var a = summarize(h.args);
      if (a) row.appendChild(el('div', 'font:11px Menlo,Consolas,monospace;color:#555;word-break:break-all', a));
      if (h.error) row.appendChild(el('div', 'color:#d0342c', h.error));
      ovList.appendChild(row);
    });
  }

  // ─────────── boot ───────────

  window.SeqtrakBridge = {
    __loaded: true,
    url: BASE,
    clientId: clientId,
    history: history,
    isConnected: function () { return connected; },
    connect: connect,
    disconnect: disconnect,
    pushState: function () { return pushState(true); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderOverlay);
  } else {
    renderOverlay();
  }
  var studio = window.ST;
  if (studio && studio.on) studio.on(function (event) {
    if (event.type === 'change' && connected) {
      if (event.what === 'connection' || event.what === 'project') pushState(true);
      else pushStateSoon(250);
    }
  });
  setInterval(function () { pushState(false); }, STATE_INTERVAL_MS);
  connect();
})();
