/*!
 * bridge-client.js — SEQTRAK MCP ⇄ web page bridge (drop-in <script>)
 * =====================================================================
 *
 *  AI (Claude Desktop) ⇄ seqtrak-mcp.js (localhost:8787) ⇄ THIS SCRIPT ⇄ window.ST (your page) ⇄ Web MIDI ⇄ SEQTRAK
 *
 *  This script:
 *    1. opens an EventSource to  http://127.0.0.1:8787/events  (auto-reconnects),
 *    2. for every "command" event calls  window.ST[method](args)  — one command at a time,
 *    3. POSTs the outcome to  /result  and the page state (ST.getState()) to  /state,
 *    4. shows a small floating "AI 指令" panel with recent commands (can be turned off),
 *    5. fires  window 'seqtrak-bridge'  CustomEvents so the UI can animate / highlight.
 *
 *  USAGE
 *  -----
 *    <script> window.ST = { ...see contract below... } </script>
 *    <script src="mcp/bridge-client.js"></script>
 *        (or <script src="http://127.0.0.1:8787/bridge-client.js"></script> — served by the MCP server)
 *
 *  Options (set BEFORE the script tag, or as data-* attributes on the tag):
 *    window.SEQTRAK_BRIDGE_URL     = 'http://127.0.0.1:8787'   | data-bridge-url="…"
 *    window.SEQTRAK_BRIDGE_OVERLAY = false                     | data-overlay="off"
 *  window.ST may be defined before or after this script; it is looked up at call time.
 *
 * =====================================================================
 *  ST API CONTRACT  (what the web app must implement on window.ST)
 * =====================================================================
 *
 *  INDEXING — device-native, all 0-based integers. The MCP server converts from the AI's
 *  1-based numbers and validates every range BEFORE calling you, so ST can trust its input.
 *
 *    track    0–10   0 KICK · 1 SNARE · 2 CLAP · 3 HAT 1 · 4 HAT 2 · 5 PERC 1 · 6 PERC 2
 *                    7 SYNTH 1 · 8 SYNTH 2 · 9 DX · 10 SAMPLER        (MIDI channel = track + 1)
 *                    drum tracks = 0–6, note tracks = 7–10
 *    pattern  0–5    (null = "the track's current pattern")
 *    project  0–7    (null = "current project")
 *    step     0–127  one step = one 16th note = 120 ticks
 *    note     0–127  MIDI note number, Yamaha naming C3 = 60
 *    vel      1–127
 *    gate     ticks, ≥ 1  (120 = one step, 480 = one beat)
 *    tickOffset  optional signed offset from the grid step, in ticks
 *
 *  CALLING CONVENTION
 *    - Every method receives exactly ONE plain-object argument (possibly {}).
 *    - It may be sync or async (return a Promise).
 *    - Resolve / return  = success. The value (optional, must be JSON-serializable) is passed to the AI
 *      as "page". Keep it small; returning nothing is fine.
 *    - Throw / reject an Error('human readable reason')  = failure; the message is shown to the AI.
 *      E.g. throw new Error('MIDI not connected — click "Connect" first').
 *    - Resolve only AFTER the MIDI messages were sent (for full-project operations: after the whole
 *      backup/restore handshake finished and content mode was exited).
 *    - Commands arrive strictly one at a time (the server and this script both serialize), so no locking.
 *    - Update the UI so the user SEES what the AI changed (grid, knobs, highlight the track…).
 *    - Server-side timeouts: 15 s for simple calls, 30 s for setDrumSteps /
 *      switchProject, 120 s for setSynthNotes / readProjectSynth / clearTrack.
 *      A timeout ends the caller's wait. This page still reports the original outcome.
 *
 *  METHODS                                         RETURNS
 *  ───────────────────────────────────────────────────────────────────────────────────────────
 *  getState({})                                    State  (see below)
 *      MUST be cheap and side-effect free: return the page's cached model, NO MIDI round-trip.
 *      It is called after every command and every 5 s.
 *
 *  play({})                                        any
 *  stop({})                                        any
 *  setBpm({ bpm })                                 any       bpm: integer 5–300
 *  setSwing({ swing })                             any       swing: integer −58…+58 (tick offset, 0 = straight)
 *  setMetronome({ on })                            any       on: boolean
 *  setOctave({ track, value })                     any       Synth, DX or Sampler, octave −3…+2
 *  selectTrack({ track })                          any
 *  setPattern({ track, pattern })                  any       pattern 0–5 (never null here)
 *
 *  setDrumSteps({ track, pattern, steps, replace, length })                 any
 *      track   0–6, configured as Drum
 *      pattern 0–5 or null (= current). The step SysEx acts on the CURRENT pattern, so if pattern
 *              differs from the track's current pattern, switch the track to it first (setPattern).
 *      steps   [{ step, vel }]  sorted by step, unique
 *      replace true  → remove every other step of that pattern first (the result is exactly `steps`)
 *              false → only add / overwrite the given steps
 *      length  null or 1–128 → also set the pattern length (in steps)
 *  setDrumStepDetail({ track, step, field, value }) any       existing hit in the active pattern
 *      field: microTiming (−60…+59), substep (0…4), probability (0…7), or a supported Drum parameter lock
 *
 *  setSynthNotes({ track, pattern, notes, replace, length })                any
 *      track   0–10, configured as Synth, DX or Sampler
 *      pattern 0–5 or null (= current)
 *      notes   [{ step, note, vel, gate, tickOffset? }]
 *      replace true → the segment contains exactly `notes`;  false → merge with existing notes
 *      length  null or 1–128
 *      Implementation: backup → edit the NTrk segment at physical track × 6 + pattern → restore.
 *
 *  clearTrack({ track, pattern })                  any       pattern 0–5 or null (= current)
 *      Drum track: delete every step. Note track: empty its NTrk segment (full project write).
 *
 *  mute({ track, on })                             any       on: boolean (true = muted)
 *  solo({ track })                                 any       track 0–10, or −1 = solo off
 *  setParam({ track, cc, value })                  any       cc 1–127 (never 0/32), value 0–127
 *  changeSound({ track, bank, program, key? })    Sound     SAMPLER key 0–6 (defaults to current); see Data List for bank ranges.
 *  switchProject({ project })                      any       project 0–7
 *
 *  readProjectSynth({ project })                   SynthDump
 *      project 0–7 or null (= current). Reads the project via full backup (no restore).
 *      SynthDump = { project: 0–7, drumLoaded: boolean,
 *                    segments: [ { track: 0–10, type, pattern: 0–5, length?: steps,
 *                                  notes: [{ step, note, vel, gate, tickOffset? }] } ] }
 *      Reads NTrk and DTrk segments and caches the notes for getState().
 *
 *  State = {
 *    midiConnected: boolean,          deviceName?: string,
 *    playing: boolean,                bpm: number,           swing: number (−58…58),
 *    project: 0–7,                    selectedTrack: 0–10,   solo: −1 | 0–10,
 *    tracks: [                        // exactly 11 entries, index = track number
 *      { pattern: 0–5,
 *        muted: boolean,
 *        patternLength?: number,      // steps
 *        sound?: { bank, program, name? },
 *        drumSteps?:  [{ step, vel }],              // tracks 0–6, current pattern
 *        synthNotes?: [{ step, note, vel, gate }]   // tracks 7–10, current pattern, if known
 *      }, …
 *    ]
 *    …any extra fields are passed through to the AI unchanged
 *  }
 *  Unknown values may be omitted. Do not include huge binary data (backups) in State.
 *
 *  PROTOCOL CHEAT-SHEET  (from docs/SEQTRAK-协议与发现.md; n = 0 → parameter change F0 43 10 7F 1C 0C aH aM aL data F7)
 *    play / stop     param 01 10 20  [01] / [00]
 *    setBpm          param 30 40 76  [bpm>>7 & 7F, bpm & 7F]
 *    setSwing        param 30 40 7C  v = 128 + swing → [v>>7 & 7F, v & 7F]   (keep consistent with current page code)
 *    selectTrack     param 01 10 27  [track]
 *    setPattern      param 30 (50+track) 0F  [pattern]
 *    pattern length  param 30 (50+track) (16 + 2*pattern)  [len>>7 & 7F, len & 7F]
 *    drum step add   param 70 (00+track) 00  [step, 3C(=60), vel, 00, 78]
 *    drum step del   param 70 (20+track) 00  [step]
 *    mute            param 30 (50+track) 29  [7D on / 00 off]          (or CC23 ≥64 on channel track+1)
 *    solo            param 30 40 68  [track+1, or 0 = off]
 *    setParam        CC  (B0 | track)  cc  value
 *    changeSound     CC0 = 63 on the track channel, or 62 on the SAMPLER key channel; CC32 = bank, Program Change = program, CC32 = bank
 *    switchProject   on channel 1 (B0/C0): CC0 = 64, CC32 = 0, Program Change = project
 *    synth notes     content mode 01 10 2F 01 + 01 10 01 01 → backup 02 00 pp (ACK each block) → edit NTrk →
 *                    restore (ACK each block) → exit 01 10 01 00 + 01 10 2F 00   (see §6; existing SYN_PUSH code)
 *
 * =====================================================================
 *  WIRE PROTOCOL (for reference; this script handles it)
 *    GET  /events   SSE.  event "hello"   data {server, version, clientId}
 *                         event "command" data {id, method, args, timeoutMs}
 *    POST /result   body  {clientId, id, ok: true, result}  |  {clientId, id, ok: false, error: "message"}
 *    POST /state    body  {clientId, ready, state: State}
 *    Bodies are sent as text/plain JSON (no CORS preflight).
 *
 *  PAGE EVENTS:  window.addEventListener('seqtrak-bridge', e => e.detail)
 *    {type:'connected'} · {type:'disconnected'} · {type:'command', cmd}
 *    {type:'result', cmd, ok, result | error, ms}
 *
 *  JS API:  window.SeqtrakBridge = { url, clientId, isConnected(), connect(), disconnect(),
 *                                    pushState(), history }
 *    Call SeqtrakBridge.pushState() whenever the model changes from the machine/UI side
 *    (otherwise it is pushed after every command and every 5 s).
 * =====================================================================
 */
(function () {
  'use strict';

  if (window.SeqtrakBridge && window.SeqtrakBridge.__loaded) return;

  var script = document.currentScript;
  var ds = (script && script.dataset) || {};
  var hosted = script?.src && new URL(script.src).pathname === '/studio/mcp/bridge-client.js' && location.protocol === 'http:';
  var BASE = String(window.SEQTRAK_BRIDGE_URL || ds.bridgeUrl || (hosted ? location.origin : 'http://127.0.0.1:8787')).replace(/\/+$/, '');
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
    var st = window.ST;
    if (!connected || !st || typeof st.getState !== 'function') return Promise.resolve();
    return Promise.resolve()
      .then(function () { return st.getState({}); })
      .then(function (s) {
        var j;
        try { j = JSON.stringify({ clientId: clientId, ready: !!st.isDuplex?.() && !!st.hasCurrentProject?.(), state: s === undefined ? null : s }); } catch (e) {
          console.warn('[SeqtrakBridge] ST.getState() result is not JSON-serializable:', e);
          return;
        }
        if (!force && j === lastStateJson) return;
        lastStateJson = j;
        return postText('/state', j);
      })
      .catch(function (e) { console.warn('[SeqtrakBridge] ST.getState() failed:', e); });
  }

  function pushStateSoon(ms) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushState(false); }, ms == null ? 150 : ms);
  }

  // ─────────── command execution ───────────

  function execute(cmd) {
    var t0 = Date.now();
    var item = { id: cmd.id, method: cmd.method, args: cmd.args || {}, status: 'running', t: t0, ms: null, error: null };
    history.unshift(item);
    if (history.length > 50) history.length = 50;
    renderOverlay();
    emit('command', { cmd: cmd });

    return Promise.resolve()
      .then(function () {
        var st = window.ST;
        if (!st) throw new Error('window.ST is not defined on this page (bridge-client.js needs it).');
        if (cmd.files) {
          return window.SeqtrakFileActions(cmd.method, cmd.args || {}, {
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
        if (cmd.method === 'previewArrangement') return window.UI.previewArrangement(cmd.args || {});
        var soundHistory = window.UI?.soundHistory, args = cmd.args || {};
        if (soundHistory) {
          if (cmd.method === 'setParam') return soundHistory.applyParameter(args);
          if (cmd.method === 'setEffect') return soundHistory.effect(args);
          if (cmd.method === 'changeSound' || cmd.method === 'changeDrumKitSound') return soundHistory.sound(args, cmd.method === 'changeDrumKitSound');
          if (cmd.method === 'replaySoundHistory') return soundHistory.replay(args.action, args);
          if (cmd.method === 'readSoundHistory') return { project: st.model.project, undo: soundHistory.undoLabel(), redo: soundHistory.redoLabel() };
        }
        var fn = st[cmd.method];
        if (typeof fn !== 'function') throw new Error('ST.' + cmd.method + '() is not implemented by this page.');
        return fn.call(st, cmd.args || {});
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
