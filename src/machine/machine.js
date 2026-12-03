/* SEQTRAK 实体面板的绘制和交互。 */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, K = UI.K, h = UI.h;
  var panel = UI.panelRules;

  /* ---------- machine view: SVG top-down replica of the real SEQTRAK ---------- */
  var root = $('machine');
  var latch = null, page = 0, localStepTrack = null;
  var ENVELOPE_KNOBS = [[73, '起音'], [75, '衰减'], [74, '截止'], [71, '共振']];
  var SEND_KNOBS = [[91, '混响'], [94, '延迟'], [20, 'EQ 高', 40, 88], [21, 'EQ 低', 40, 88]];
  var FM_KNOBS = [[116, '算法', 0, 11], [117, '调制量'], [118, '频率'], [119, '反馈']];
  var INDEX = ['SOUND', 'PITCH', 'MONO/POLY', 'CHORD', 'PAN', 'VOLUME', 'ATTACK', 'DECAY', 'MICRO TIMING', 'FILTER', 'RESONANCE', 'REVERB', 'DELAY', 'COMP', 'DISTORTION', 'MODULATION', 'DUCKER', 'OTHER', 'MIXER', 'SONG'];
  var CC_INDEX = { sound: 'SOUND', tune: 'PITCH', pan: 'PAN', level: 'VOLUME', attackTime: 'ATTACK', decayTime: 'DECAY', 74: 'FILTER', 71: 'RESONANCE', 73: 'ATTACK', 75: 'DECAY', 91: 'REVERB', 94: 'DELAY', 20: 'OTHER', 21: 'OTHER', 7: 'VOLUME', 10: 'PAN', 25: 'PITCH', 27: 'OTHER', 26: 'MONO/POLY', 116: 'OTHER', 117: 'OTHER', 118: 'OTHER', 119: 'OTHER' };
  var FX_STRIPS = ['FX LEVEL', 'HIGH PASS', 'REPEATER'];

  // Measured against Yamaha's orange top photo. Side projections keep each control aligned.
  var U = 75, KEY = 70, KIN = (U - KEY) / 2;           // key pitch, key face size, inset
  var M0 = 29, RXB = 6;                                // room for the edge controls and soft shadow
  var TW = 1603, TD = 447;                             // top surface 21.37u × 5.96u (0.64 + 12 + 8.73)
  var TX0 = M0, TX1 = TX0 + TW, TY0 = M0, TY1 = TY0 + TD;
  var VW = TX1 + M0, VH = TY1 + M0;
  var DX0 = TX0 + 48, SX0 = DX0 + 8 * U, SX1 = DX0 + 12 * U;   // left cap 0.64u | drum 8u | synth 4u | orange 8.73u
  function ou(v) { return SX1 + v * U; }               // x of an orange-section position given in u from the grey/orange seam
  var OS1 = ou(1.5), OS2 = ou(2.08), OS3 = ou(3.6), OS4 = ou(5.12), OS5 = ou(6.65), OS6 = ou(8.15); // orange column seams (photo)
  var R = 30, RO = 26;                                 // grey knob Ø 0.80u, orange knob Ø 0.69u (photo)
  var KT = TY0 + 74, KB = KT + 2 * U;                  // knob rows 0.99u / 2.99u from the back edge (photo)
  var KNOB_DX = -4;                                    // knob centres sit 0.05u left of the key-pair boundary (photo)
  var LED_DX = 49.5, LED_DY = 25.5, LED_OY = -3;       // 3-LED column: +0.66u right, 0.34u pitch (photo)
  var KLB_T = 46, KLB_B = -39.5;                       // label baseline: top row 0.56u IN FRONT of the knob, bottom row 0.58u BEHIND it (photo)
  var KEY_Y = [TY0 + 297, TY0 + 297 + U];              // key rows; second row is flush with the front edge
  var EDGE_LBL = TY0 + 14;                             // labels printed on the top along the back edge
  var IXC = ou(0.8), IY0 = TY0 + 23, ILH = 20.4;       // index list: first line 0.31u, pitch 0.272u (photo)
  var GM_X = (OS1 + OS2) / 2, GM_Y0 = TY0 + 67.5, GM_P = 43.6;  // global meter: 0.90u … 4.97u (photo)
  var SDX = (OS2 + OS3) / 2, FXX = ou(4.32), HPX = ou(5.85), RPX = ou(7.38);
  var SD_Y = [0, 1, 2, 3].map(function (z) { return Math.round(TY0 + 70 + z * 100.6); });   // 0.93u + z·1.34u (photo)
  var FXY = TY0 + 71, SNDLBL = TY0 + 113;              // FX knob; "SOUND"/"FX" labels at 1.45u
  var MS_Y = TY0 + 175, MS_A = FXX - 7.5, MS_B = FXX + 7.5;  // MASTER / SINGLE travel centered under FX
  var MS_R = 8, MS_LABEL_DX = 29.5;
  var HDIV = TY0 + 216;                                // divider under the speaker (2.88u)
  var SL_X = [FXX, HPX, RPX], SL_W = 46, SL_Y0 = TY0 + 256, SL_Y1 = TY0 + 409, SL_T0 = TY0 + 266, SL_TP = 18.75, SL_TN = 8, SL_TL = 37.5, SL_LBL = TY0 + 249;
  var GR_X0 = ou(5.47), GR_Y0 = TY0 + 20.3, GR_P = 15.4, GR_N = 12;
  var LBX = (OS6 + TX1) / 2, LCX = (TX0 + DX0) / 2;    // printed end-label columns
  var LEFT_Y0 = 34.5, LEFT_P = 62.5;                     // left-end labels/buttons 0.41u + i·0.84u (photo)
  function px(v) { return Math.round(v * 2) / 2; }     // snap to half pixels

  function A(o) { var s = ''; for (var k in o) if (o[k] != null) s += ' ' + k + '="' + (typeof o[k] === 'number' ? px(o[k]) : o[k]) + '"'; return s; }
  function E(tag, o, inner) { return '<' + tag + A(o) + (inner == null ? '/>' : '>' + inner + '</' + tag + '>'); }
  function T(x, y, s, o) {
    o = o || {};
    return E('text', { x: x, y: y, 'class': 'mt' + (o.cls ? ' ' + o.cls : ''), 'text-anchor': o.anchor || null, id: o.id || null,
      transform: o.rot != null ? 'rotate(' + o.rot + ' ' + px(x) + ' ' + px(y) + ')' : null }, UI.esc(s));
  }
  function line(x1, y1, x2, y2, cls) { return E('line', { x1: x1, y1: y1, x2: x2, y2: y2, 'class': cls }); }
  function knobSVG(id, cx, cy, r, tone, title, o) {
    o = o || {};
    return '<g class="mk mk-' + tone + (o.hint ? ' hint' : '') + '" id="' + id + '" transform="translate(' + px(cx) + ' ' + px(cy) + ')">' +
      '<title' + (o.titleId ? ' id="' + o.titleId + '"' : '') + '>' + UI.esc(title) + '</title>' +
      E('circle', { r: r, cy: 2.5, 'class': 'ksh' }) +
      E('circle', { r: r + 3.5, 'class': 'ksel' }) +
      E('circle', { r: r, 'class': 'kside' }) +
      E('circle', { r: r - 2.5, cy: -1, 'class': 'ktop' }) +
      '<g class="kind"></g>' +
      (o.label ? T(0, o.ly || r + 21, o.label, { anchor: 'middle', cls: 'klbl lg print', id: o.labelId }) : '') +
      E('circle', { r: r + 6, 'class': 'hit' }) + '</g>';
  }
  function ledCol(id, x, cy) { // 3 LEDs in a vertical column right of a knob
    var s = '';
    for (var i = 0; i < 3; i++) s += E('circle', { cx: x, cy: cy + LED_OY + (i - 1) * LED_DY, r: 2.6, 'class': 'mled', id: id + '-' + i });
    return s;
  }
  function keySVG(id, col, row, mark, title) {
    var x = DX0 + col * U + KIN, y = KEY_Y[row] + KIN, cx = x + KEY / 2, cy = y + KEY / 2;
    return '<g class="mkey" id="' + id + '"><title>' + UI.esc(title || '') + '</title>' +
      E('rect', { x: x, y: y + 1.5, width: KEY, height: KEY, rx: 4, 'class': 'kbase' }) +
      E('rect', { x: x, y: y, width: KEY, height: KEY, rx: 4, 'class': 'kface' }) +
      (mark === 'dot' ? E('circle', { cx: cx, cy: cy - 1, r: 3.2, 'class': 'kdot' })
        : E('rect', { x: cx - 13.5, y: cy - 2.5, width: 27, height: 3, rx: 1.5, 'class': 'kdash' })) +
      (col < 8 && col % 4 === 0 ? E('circle', { cx: cx, cy: cy + 14, r: 2.4, 'class': 'ktactile' }) : '') + '</g>';
  }
  function perimeterButton(id, x, y, angle, tone, title, print) {
    var hitWidth = angle === 90 ? 46 : 54;
    var inwardReach = angle === 180 ? 30 : 46;
    return '<g class="mbtn mb-' + tone + ' mb-edge" id="' + id + '" role="button" tabindex="0" aria-label="' + UI.esc(title) + '">' +
      '<title>' + UI.esc(title) + '</title>' +
      '<g transform="translate(' + px(x) + ' ' + px(y) + ') rotate(' + angle + ')">' +
      rr(-10.5, -0.5, 21, 2.5, 1, 'bsh') +
      '<g class="edge-cap">' + rr(-9.75, -4.5, 19.5, 5.5, 1.25, 'bface') +
      line(-7.5, -3.5, 7.5, -3.5, 'edge-highlight') + '</g>' +
      E('rect', { x: -hitWidth / 2, y: -15, width: hitWidth, height: 15 + inwardReach, 'class': 'hit' }) +
      '</g>' + (print || '') + '</g>';
  }
  function edgeBtn(id, x, label, tone, front, title) {
    var print = label ? T(x, EDGE_LBL, label, { anchor: 'middle', cls: 'el' + (tone === 'o' ? ' mto' : '') }) : '';
    return perimeterButton(id, x, front ? TY1 : TY0, front ? 180 : 0, tone, title || label, print);
  }
  function dots(cx, cy, cols, rows) { // printed page-indicator dots
    var s = '';
    for (var j = 0; j < rows; j++) for (var i = 0; i < cols; i++) s += E('circle', { cx: cx + (i - (cols - 1) / 2) * 4.5, cy: cy + (j - (rows - 1) / 2) * 4.5, r: 1.1, 'class': 'pdot' });
    return s;
  }
  function rr(x, y, w, h, r, cls) { return E('rect', { x: x, y: y, width: w, height: h, rx: r, 'class': cls }); }

  /* ---- build SVG ---- */
  var s = '';
  s += '<defs>' +
    '<clipPath id="mc-body"><rect x="' + TX0 + '" y="' + TY0 + '" width="' + TW + '" height="' + TD + '" rx="' + RXB + '"/></clipPath>' +
    '<filter id="mf-sh" x="-5%" y="-20%" width="110%" height="150%"><feGaussianBlur stdDeviation="5"/></filter>' +
    '<filter id="mf-ks" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.6"/></filter>' +
    '</defs>';
  s += rr(TX0 + 2, TY0 + 6, TW - 4, TD, 8, 'bodysh');
  var tagX = TX0 + 0.081 * TW, tagW = 0.088 * TW;
  s += '<g><title>YAMAHA 布标</title>' + rr(tagX, TY0 - 19, tagW, 23, 3, 'ytag') +
    T(tagX + tagW / 2, TY0 - 10, 'YAMAHA', { anchor: 'middle', cls: 'ytagt vc' }) + '</g>';
  // TOP SURFACE
  s += '<g clip-path="url(#mc-body)">' +
    E('rect', { x: TX0, y: TY0, width: SX1 - TX0, height: TD, 'class': 'top-g' }) +
    E('rect', { x: SX1, y: TY0, width: TX1 - SX1, height: TD, 'class': 'top-o' }) + '</g>';
  s += rr(TX0 + 0.5, TY0 + 0.5, TW - 1, TD - 1, RXB, 'outline');
  // module seams: cap | drum | synth | orange — all full depth (photo)
  s += line(DX0, TY0, DX0, TY1, 'seam') + line(SX0, TY0, SX0, TY1, 'seam') + line(SX1, TY0, SX1, TY1, 'seam2');

  // LEFT END: labels printed on the top end cap; the 7 buttons are on the left end FACE
  var LEFT = [['VOLp', 'VOL +'], ['VOLm', 'VOL −'], ['DELETE', 'DELETE'], ['MUTE', 'MUTE'], ['SOLO', 'SOLO'], ['PAGE', 'PAGE'], ['PLAY', '⏻ / PLAY']];
  LEFT.forEach(function (b, i) {
    var cy = TY0 + LEFT_Y0 + i * LEFT_P;
    var label = T(LCX, cy, b[1], { anchor: 'middle', rot: -90, cls: 'vc' });
    s += perimeterButton('hw-' + b[0], TX0, cy, -90, 'g', b[1], label);
  });

  // track knobs: two rows of six, 2u apart, columns ALIGNED (perspective-corrected photo); labels between the rows
  var TOPROW = ['ALL', 0, 1, 2, 7, 8], BOTROW = [3, 4, 5, 6, 9, 10];
  function knobX(i) { return (i < 4 ? DX0 : SX0 - 4 * 2 * U) + (2 * i + 1) * U + KNOB_DX; }
  function trackKnob(t, cx, cy, ly) {
    var id = t === 'ALL' ? 'hw-ALL' : 'hw-k' + t, nm = t === 'ALL' ? 'ALL' : ST.TRACKS[t].name;
    s += knobSVG(id, cx, cy, R, 'g', nm, { label: nm, labelId: id + '-nm', ly: ly });
    s += ledCol(t === 'ALL' ? 'led-all' : 'led-' + t, cx + LED_DX, cy);
  }
  TOPROW.forEach(function (t, i) { trackKnob(t, knobX(i), KT, KLB_T); });
  BOTROW.forEach(function (t, i) { trackKnob(t, knobX(i), KB, KLB_B); });
  // synth back-face buttons (BAR LENGTH … REC SAMPLE), 0.75u apart, symmetric about the synth section
  [['BAR', 'BAR LENGTH'], ['OCT', 'OCTAVE'], ['SCALE', 'SCALE'], ['KEY', 'KEY'], ['RECS', 'REC SAMPLE']].forEach(function (b, i) {
    s += edgeBtn('hw-' + b[0], SX0 + 2 * U + (i - 2) * 0.75 * U, b[1], 'g');
  });
  // keys: 2 × 8 drum keys, 2 × 4 synth keys (top-left = RECORD)
  s += rr(DX0, KEY_Y[0] - 1, 12 * U, TY1 - KEY_Y[0] + 1, 2, 'keywell');
  for (var i = 0; i < 16; i++) s += keySVG('hw-pad' + i, i % 8, i < 8 ? 0 : 1, 'dash', '方键 ' + (i + 1));
  var SKEYPOS = [[1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1]];
  s += keySVG('hw-REC', 8, 0, 'dot', 'RECORD 键');
  SKEYPOS.forEach(function (p, q) { s += keySVG('hw-key' + q, 8 + p[0], p[1], 'dash', 'Synth 键 ' + (q + 1)); });

  // ORANGE SECTION — column seams (OS4 runs full depth and frames the speaker; OS5 only below the speaker)
  s += line(OS1, TY0, OS1, TY1, 'oseam') + line(OS2, TY0, OS2, TY1, 'oseam') + line(OS3, TY0, OS3, TY1, 'oseam') + line(OS4, TY0, OS4, TY1, 'oseam') +
    line(OS6, TY0, OS6, TY1, 'oseam') + line(OS4, HDIV, OS6, HDIV, 'oseam') + line(OS5, HDIV, OS5, TY1, 'oseam');
  // index list (centred, fixed line pitch) + global meter (8 LEDs spanning the 4 sound-design knob rows)
  INDEX.forEach(function (nm, i) { s += T(IXC, IY0 + i * ILH + 3.3, nm, { anchor: 'middle', cls: 'idx', id: 'idx-' + i }); });
  for (var m = 0; m < 8; m++) s += E('circle', { cx: GM_X, cy: GM_Y0 + m * GM_P, r: 2.8, 'class': 'mled o', id: 'gm-' + m });
  // sound design column: 4 knobs in ONE straight column (photo), "SOUND" printed under knob 1
  s += edgeBtn('hw-UNDO', SDX, 'UNDO / REDO', 'o');
  SD_Y.forEach(function (y, z) {
    s += knobSVG('hw-sd' + z, SDX, y, RO, 'o', '音色旋钮 ' + (z + 1), { titleId: 'sdl-' + z });
    s += dots(SDX + 33, y - 1, 3, 1);
  });
  s += T(SDX, SNDLBL, 'SOUND', { anchor: 'middle', cls: 'lg mto print' });
  s += dots(SDX, TY0 + 425, 3, 1);
  s += edgeBtn('hw-SDPG', SDX, '', 'o', true, '音色翻页（三点键）');
  // FX column
  s += edgeBtn('hw-CLRFX', FXX, 'CLEAR FX', 'o');
  s += knobSVG('hw-FX', FXX, FXY, RO, 'o', 'FX（效果类型）', { label: 'FX', ly: SNDLBL - FXY });
  s += '<g id="hw-MS" class="mbtn hint" role="button" tabindex="0" aria-label="MASTER / SINGLE"><title>MASTER / SINGLE（整体 / 单轨效果）</title>' +
    E('rect', { x: MS_A - MS_R, y: MS_Y - MS_R, width: MS_B - MS_A + 2 * MS_R, height: 2 * MS_R, rx: MS_R, 'class': 'slot' }) +
    E('circle', { cx: MS_A, cy: MS_Y, r: MS_R, 'class': 'swdot', id: 'ms-dot' }) +
    E('path', { d: 'M' + px(FXX - MS_LABEL_DX) + ' ' + px(MS_Y + 14) + 'V' + px(MS_Y) + 'h3', 'class': 'switch-guide' }) +
    E('path', { d: 'M' + px(FXX + MS_LABEL_DX) + ' ' + px(MS_Y + 14) + 'V' + px(MS_Y) + 'h-3', 'class': 'switch-guide' }) +
    T(FXX - MS_LABEL_DX, MS_Y + 26, 'MASTER', { anchor: 'middle', cls: 'mto' }) + T(FXX + MS_LABEL_DX, MS_Y + 26, 'SINGLE', { anchor: 'middle', cls: 'mto' }) +
    E('rect', { x: FXX - 56, y: MS_Y - 14, width: 112, height: 42, 'class': 'hit' }) + '</g>';
  // touch sliders: 8 printed ticks (0.5u long, 0.25u pitch) per strip; the strip itself is only as wide as the ticks (photo)
  FX_STRIPS.forEach(function (name, n) {
    var cx = SL_X[n], x = cx - SL_W / 2;
    var g = '<g class="mslider hint" id="hw-sl' + n + '" role="button" tabindex="0" aria-label="' + name + ' 操作提示"><title>' + name + '</title>' +
      E('rect', { x: x, y: SL_Y0, width: SL_W, height: SL_Y1 - SL_Y0, rx: 3, 'class': 'strip' }) +
      T(cx, SL_LBL, name, { anchor: 'middle', cls: 'mto' });
    for (var k = 0; k < SL_TN; k++) g += line(cx - SL_TL / 2, SL_T0 + k * SL_TP, cx + SL_TL / 2, SL_T0 + k * SL_TP, 'tick');
    g += E('rect', { x: x - 12, y: SL_Y0, width: SL_W + 24, height: SL_Y1 - SL_Y0, 'class': 'hit' }) + '</g>';
    s += g;
    s += dots(cx, TY0 + 432, 3, 2);
  });
  s += edgeBtn('hw-FXPG', FXX, '', 'o', true, '效果翻页（六点键）');
  // speaker grille: 12 × 12 regular holes; two holes in the first row give way to the MIC label, the last one is the mic
  for (var gj = 0; gj < GR_N; gj++) for (var gi = 0; gi < GR_N; gi++) {
    if (gj === 0 && (gi === 9 || gi === 10)) continue;
    s += E('circle', { cx: GR_X0 + gi * GR_P, cy: GR_Y0 + gj * GR_P, r: 4, 'class': 'hole' + (gj === 0 && gi === 11 ? ' mic' : '') });
  }
  s += T(GR_X0 + 9.5 * GR_P, GR_Y0 + 3.4, 'MIC', { anchor: 'middle', cls: 'mto' });
  // Right end: connector names printed on top, then the protruding buttons.
  var PORT_PRINT = [['USB', 42.75], ['PHONES', 99.75], ['AUDIO IN', 155.25], ['MIDI', 207.75]];
  PORT_PRINT.forEach(function (p) {
    s += T(LBX, TY0 + p[1], p[0], { anchor: 'middle', rot: -90, cls: 'mto vc' });
  });
  var RIGHT = [['BPMp', 'BPM +', 271.5], ['BPMm', 'BPM −', 318], ['SWING', 'SWING', 365.25], ['PROJ', 'PROJECT', 411.75]];
  RIGHT.forEach(function (b) {
    var cy = TY0 + b[2];
    var label = T(LBX, cy, b[1], { anchor: 'middle', rot: -90, cls: 'mto vc el' });
    if (b[0] === 'PROJ') label += T(LBX + 9, cy, '↑', { anchor: 'middle', rot: -90, cls: 'mto vc' });
    s += perimeterButton('hw-' + b[0], TX1, cy, 90, 'o', b[1], label);
  });
  root.innerHTML = '<svg class="mx" viewBox="0 0 ' + VW + ' ' + VH + '" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="SEQTRAK 面板">' + s + '</svg>';
  var stat = h('div', { class: 'mstat', id: 'mstat' });
  root.appendChild(stat);
  function G(id) { return root.querySelector('#' + id); }
  function on(id, fn) {
    var e = G(id);
    e.addEventListener('click', fn);
    if (e.hasAttribute('tabindex')) e.addEventListener('keydown', function (event) {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      fn(event);
    });
    return e;
  }

  /* ---- interactive SVG knob ---- */
  function bindKnob(g, o) {
    var min = o.min == null ? 0 : o.min, max = o.max == null ? 127 : o.max, val = o.value == null ? min : o.value;
    var ind = g.querySelector('.kind'), drag = null, wt = null, suppressClick = false;
    function rot() { var f = (val - min) / ((max - min) || 1), ang = o.detent ? -150 + val * 60 : -135 + f * 270; ind.setAttribute('transform', 'rotate(' + ang.toFixed(1) + ')'); }
    function set(v, fire, fin) { v = Math.max(min, Math.min(max, Math.round(v))); if (v === val && !fin) return; val = v; rot(); if (fire && o.onChange) o.onChange(val, !!fin); }
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) o.onClick();
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        var delta = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1;
        if (o.detent) o.onTurn(delta);
        else if (M.mode !== 1) set(val + delta, true, true);
      }
    });
    g.addEventListener('pointerdown', function (e) { e.preventDefault(); try { g.setPointerCapture(e.pointerId); } catch (_) {} suppressClick = false; drag = { y: e.clientY, x: e.clientX, v: val, moved: false, acc: 0 }; });
    g.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dy = (drag.y - e.clientY) + (e.clientX - drag.x) * 0.5;
      if (Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if (o.detent) { var n = Math.trunc(dy / 18); if (n !== drag.acc) { var d = n - drag.acc; drag.acc = n; if (o.onTurn) o.onTurn(d); } }
      else set(drag.v + dy * (max - min) / 160, true, false);
    });
    function end() {
      if (!drag) return;
      suppressClick = drag.moved;
      drag = null;
      if (suppressClick && !o.detent) set(val, true, true);
    }
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', function () { drag = null; });
    g.addEventListener('click', function () { if (!suppressClick) o.onClick?.(); });
    g.addEventListener('wheel', function (e) {
      e.preventDefault();
      var dir = e.deltaY < 0 ? 1 : -1;
      if (o.detent) {
        if (M.mode === 1) { o.onTurn(dir); return; }
        if (!wt) o.onTurn(dir);
        clearTimeout(wt); wt = setTimeout(function () { wt = null; }, 160);
        return;
      }
      set(val + dir * Math.max(1, Math.round((max - min) / 64)), true, false);
      clearTimeout(wt); wt = setTimeout(function () { set(val, true, true); }, 250);
    }, { passive: false });
    g.setValue = function (v) { if (drag) return; val = Math.max(min, Math.min(max, Math.round(v))); rot(); };
    rot();
    return g;
  }

  /* Global Meter shows the parameter being adjusted. */
  var meterHold = 0, meterT = null, meterIsPage = false, meterSource = null;
  function meter(frac, ms, isPage, source) {
    meterHold = Math.max(0, Math.min(1, frac));
    meterIsPage = !!isPage;
    meterSource = source;
    clearTimeout(meterT);
    meterT = setTimeout(function () { meterHold = 0; paintMeter(); }, ms || 1400);
    paintMeter();
  }
  function paintMeter() {
    var n = Math.round(meterHold * 8);
    for (var i = 0; i < 8; i++) {
      var e = G('gm-' + (7 - i)), lit = meterIsPage ? i === n - 1 : i < n;
      e.classList.toggle('on', lit);
      e.classList.toggle('page', lit && meterIsPage);
    }
  }

  function setLatch(n) {
    latch = latch === n ? null : n;
    ['DELETE', 'MUTE', 'SOLO', 'PAGE', 'ALL'].forEach(function (k) {
      var button = G('hw-' + k), held = latch === k;
      button.classList.toggle('latch', held);
      button.setAttribute('aria-pressed', String(held));
    });
    paint();
    if (!latch) { UI.say(K(n) + ' 已松开', 1800); return; }
    var next = {
      DELETE: '点轨道旋钮清空当前 Pattern，或点 SWING 归零',
      MUTE: ST.isDrumKit(M.selectedTrack) || M.selectedTrack === 10 ? '点琴键切换单键静音，或点轨道旋钮切换整轨静音' : '点轨道旋钮切换静音',
      SOLO: '点轨道旋钮切换独奏',
      PAGE: '点合成器或 SAMPLER 的旋钮切换网页步进输入',
      ALL: '点 VOL+ 切换混音，或点 BPM+ 切换节拍器'
    };
    UI.say(K(latch) + ' 已按住。' + next[latch] + '。', 4000);
  }
  function release() { if (latch) setLatch(latch); }

  /* left end face */
  async function vol(d) {
    var v = Math.max(0, Math.min(127, (M.masterVolume == null ? 100 : M.masterVolume) + d));
    var result = await UI.run('setMasterVolume', { value: v });
    if (!result) return;
    meter(result.value / 127);
    UI.act('主音量 ' + result.value, [d > 0 ? 'hw-VOLp' : 'hw-VOLm']);
  }
  on('hw-VOLm', function () { vol(-6); });
  on('hw-VOLp', function () {
    if (latch === 'ALL') {
      release();
      if (ST.isConnected()) UI.run('toggleMixer');
      else UI.act('按住 ' + K('ALL') + '，再按 ' + K('VOL+') + ' 进入或退出混音', ['hw-ALL', 'hw-VOLp']);
      return;
    }
    vol(6);
  });
  on('hw-DELETE', function () { setLatch('DELETE'); });
  on('hw-MUTE', function () { setLatch('MUTE'); });
  on('hw-SOLO', function () { setLatch('SOLO'); });
  G('hw-PAGE').setAttribute('aria-label', 'PAGE · Shift 加点击可模拟按住');
  on('hw-PAGE', async function (e) {
    if (e.shiftKey) { setLatch('PAGE'); return; }
    if (M.mode !== 0 || panel.keyboardMode()) { UI.say('回到音序的鼓格视图后可用 PAGE 翻页'); return; }
    var confirmed = ST.stepWindow();
    if (ST.isConnected() && !confirmed) { UI.toast('等真机音序读回后再翻页'); return; }
    var pages = Math.ceil((confirmed?.length ?? UI.len(M.selectedTrack)) / 16);
    if (pages < 2) { UI.say('当前 Pattern 只有一页'); return; }
    var next = confirmed ? await UI.run('showStepWindow', { track: confirmed.track, pattern: confirmed.pattern, page: (confirmed.page + 1) % pages }) :
      await UI.run('setStepPage', { page: (page + 1) % pages });
    if (!next) return;
    paint(); meter((page + 1) / 8, 1400, true);
    var last = Math.min((page + 1) * 16, confirmed?.length ?? UI.len(M.selectedTrack));
    UI.act('第 ' + (page + 1) + ' / ' + pages + ' 页 · 第 ' + (page * 16 + 1) + '–' + last + ' 格', ['hw-PAGE']);
  });
  var playButton = on('hw-PLAY', function () { UI.togglePlay({ useDeviceMode: true }); });

  /* track knobs */
  function mixTurn(track, delta) {
    var value = ST.mixer.turn(track, delta);
    if (value != null) meter(value / 127);
  }
  async function turnPattern(track, delta) {
    if (M.mode === 1) return mixTurn(track, delta);
    var count = M.patternCount ?? 6, p = ((M.tracks[track ?? 0].pattern + delta) % count + count) % count;
    var result = track == null ? await UI.run('setPatternAll', { pattern: p }) :
      await UI.run('setPattern', { track: track, pattern: p });
    if (!result) return;
    meter((result.pattern + 1) / count);
    UI.act((track == null ? '全部轨' : ST.TRACKS[track].name) + ' · Pattern ' + UI.PAT[result.pattern],
      [track == null ? 'hw-ALL' : 'hw-k' + track]);
  }
  var tknobs = [];
  ST.TRACKS.forEach(function (tr, t) {
    tknobs.push(bindKnob(G('hw-k' + t), {
      min: 0, max: 5, value: M.tracks[t].pattern, detent: true,
      onClick: function () { trackPress(t); },
      onTurn: function (d) { return turnPattern(t, d); }
    }));
  });
  var kAll = bindKnob(G('hw-ALL'), {
    min: 0, max: 5, value: M.tracks[0].pattern, detent: true,
    onClick: function () { setLatch('ALL'); },
    onTurn: function (d) { return turnPattern(null, d); }
  });
  async function trackPress(t) {
    var nm = ST.TRACKS[t].name, knob = 'hw-k' + t;
    if (latch === 'PAGE' && ST.isNote(t)) {
      release();
      if (!await UI.run('selectTrack', { track: t })) return;
      localStepTrack = localStepTrack === t ? null : t;
      paint();
      var step = localStepTrack === t || M.panelInputMode === 'step';
      UI.act(nm + (step ? ' · 点鼓格逐步输入' : ' · 已退出网页步进输入'), ['hw-PAGE', knob]);
      return;
    }
    if (latch === 'PAGE') release();
    if (M.selectedTrack !== t) localStepTrack = null;
    if (latch === 'MUTE') {
      release();
      var muted = await UI.run('mute', { track: t, on: !M.tracks[t].muted });
      if (muted) UI.act(nm + (muted.muted ? ' · 已静音' : ' · 已取消静音'), ['hw-MUTE', knob]);
      return;
    }
    if (latch === 'SOLO') {
      release();
      var solo = await UI.run('solo', { track: M.solo === t ? -1 : t });
      if (solo) UI.act(nm + (solo.solo < 0 ? ' · 已取消独奏' : ' · 独奏'), ['hw-SOLO', knob]);
      return;
    }
    if (latch === 'DELETE') {
      release();
      var project = M.project, pattern = M.tracks[t].pattern, online = ST.isConnected();
      if (!await UI.confirmAction({
        title: '清空 ' + nm + ' Pattern ' + UI.PAT[pattern] + '？',
        detail: (online ? '真机' : '网页') + '工程 ' + (project + 1) + ' 里，这一套 Pattern 的所有鼓点或音符将被移除。其他 Pattern 保留。',
        action: '清空 Pattern'
      }) || M.project !== project || M.tracks[t].pattern !== pattern || ST.isConnected() !== online) return;
      var cleared = await UI.run('clearTrack', { track: t, pattern: pattern });
      if (cleared) UI.act(nm + ' · 已清空 Pattern ' + UI.PAT[cleared.pattern], ['hw-DELETE', knob]);
      return;
    }
    if (latch === 'ALL') release();
    if (!await UI.run('selectTrack', { track: t })) return;
    var audition = ST.isConnected() && !M.playing;
    if (audition) ST.preview({ track: t, note: ST.isNote(t) ? UI.lastNote : 60 });
    UI.act(nm + (audition ? ' · 已选中并试听' : ' · 已选中'), [knob]);
  }

  /* drum keys */
  var padEls = [];
  for (var pi = 0; pi < 16; pi++) (function (i) { var e = G('hw-pad' + i); e.addEventListener('click', function () { padPress(i); }); padEls.push(e); })(pi);
  async function padPress(i) {
    var t = M.selectedTrack, nm = ST.TRACKS[t].name;
    if (latch === 'DELETE' || latch === 'MUTE' || latch === 'SOLO') release();
    if (ST.isConnected() && M.mode === 2) { UI.run('selectSongScene', { scene: i }); return; }
    if (panel.keyboardMode()) {
      var offset = panel.keyboardOffsets[i];
      if (offset !== null && ST.project().types[t] === 'synth' && M.tracks[t].octave !== null) {
        UI.lastNote = 60 + M.tracks[t].octave * 12 + offset;
        ST.preview({ track: t, note: UI.lastNote });
        UI.act(nm + ' · ' + ST.noteName(UI.lastNote), ['hw-pad' + i]);
      } else if (i === 0 || i === 7) {
        UI.act('按真机的蓝灯方键调整键盘音域', ['hw-pad' + i]);
      } else if (offset !== null) {
        UI.say(ST.project().types[t] === 'synth' ? '正在读取这条轨的八度' : '选中合成器轨后可在这里弹奏');
      }
      return;
    }
    if (M.mode !== 0) { UI.say('回到音序后可编辑鼓格'); return; }
    var confirmed = ST.stepWindow();
    if (ST.isConnected() && (confirmed?.track !== t || confirmed.pattern !== M.tracks[t].pattern)) {
      UI.toast('等真机音序读回后再编辑'); return;
    }
    var st = (confirmed?.page ?? page) * 16 + i;
    if (st >= UI.len(t)) { UI.toast('超出这个 Pattern 的长度（' + UI.len(t) + ' 格）'); return; }
    var pattern = M.tracks[t].pattern, pad = 'hw-pad' + i;
    var caption = nm + ' · Pattern ' + UI.PAT[pattern] + ' · 第 ' + (st + 1) + ' 格';
    if (ST.isDrumKit(t)) {
      var key = M.tracks[t].drumKitKey;
      if (!await UI.ensurePattern(t, pattern) || M.selectedTrack !== t || M.tracks[t].pattern !== pattern ||
          M.tracks[t].drumKitKey !== key) return;
      var on = !panel.stepLamp(t, st);
      if (await UI.run('setDrumKitStep', { track: t, pattern: pattern, step: st, note: ST.DRUMKIT_NOTES[key], on: on })) {
        UI.act(caption + (on ? ' 加入' : ' 移除') + '琴键 ' + (key + 1) + ' 的鼓声', [pad]);
      }
      return;
    }
    if (ST.isDrum(t)) {
      if (!await UI.ensurePattern(t, pattern, undefined, { start: st, length: 1 }) || M.selectedTrack !== t) return;
      var active = !UI.hasStep(t, st);
      if (!await UI.arrangementEdit.setDrumStep(t, st, active)) return;
      if (active && !M.playing) ST.preview({ track: t });
      UI.act(caption + (active ? ' 已点亮' : ' 已熄灭'), [pad]);
    } else if (M.panelInputMode === 'step' || localStepTrack === t) {
      var added = await UI.toggleSynthStep(t, st);
      if (added == null) return;
      UI.act(caption + (added ? ' 已加入' : ' 已移除') + (t === 10 ? '采样触发' : '音符'), [pad]);
    } else {
      UI.act('网页上按住 Shift 点 ' + K('PAGE') + '，再点 ' + K(nm) + ' 开启步进输入', ['hw-PAGE', 'hw-k' + t]);
    }
    paint();
  }

  /* synth panel back-edge buttons */
  on('hw-BAR', async function () {
    var t = M.selectedTrack, L = [16, 32, 64, 128], cur = UI.len(t), n = L[(L.indexOf(cur) + 1) % L.length] || 16;
    var result = await UI.run('setPatternLength', { track: t, length: n });
    if (!result) return;
    meter(result.length / 128);
    UI.act(ST.TRACKS[t].name + ' · Pattern ' + UI.PAT[result.pattern] + ' · ' + result.length + ' 格', ['hw-BAR']);
  });
  on('hw-OCT', async function () {
    var track = M.selectedTrack, current = UI.octave;
    if (ST.isNote(track)) {
      current = M.tracks[track].octave;
      if (ST.isConnected() && current === null) { UI.toast('正在读取当前轨道的八度'); return; }
    }
    var value = current >= 2 ? -3 : (current || 0) + 1;
    if (ST.isNote(track)) {
      if (!await UI.run('setOctave', { track: track, value: value })) return;
    } else { UI.octave = value; paint(); }
    meter((value + 3) / 5);
    UI.act((ST.isNote(track) ? ST.TRACKS[track].name : '网页琴键') + ' · 八度 ' + (value > 0 ? '+' : '') + value, ['hw-OCT']);
  });
  on('hw-SCALE', async function () {
    var result = await UI.run('setScale', { scale: (M.scale + 1) % 8 });
    if (!result) return;
    meter((result.scale + 1) / 8);
    UI.act('音阶 · ' + ST.SCALES[result.scale], ['hw-SCALE']);
  });
  on('hw-KEY', async function () {
    if (latch === 'ALL') { release(); UI.act('真机上按住 ' + K('ALL') + ' 再按 ' + K('KEY') + ' 切换键盘模式', ['hw-ALL', 'hw-KEY']); return; }
    var result = await UI.run('setKey', { key: (M.key + 1) % 12 });
    if (!result) return;
    meter((result.key + 1) / 12);
    UI.act('调 · ' + ST.NOTE_NAMES[result.key], ['hw-KEY']);
  });
  on('hw-RECS', function () {
    if (latch === 'ALL') {
      release();
      if (ST.isConnected() && M.deviceSettings.samplingCountIn != null) {
        var value = 1 - M.deviceSettings.samplingCountIn;
        UI.run('setDeviceSetting', { setting: 'samplingCountIn', value: value }).then(function (result) {
          if (result) { meter(value); UI.act('预备拍' + (value ? '开' : '关'), ['hw-ALL', 'hw-RECS']); }
        });
      } else UI.act('按住 ' + K('ALL') + ' 再按 ' + K('REC SAMPLE') + ' 切换预备拍', ['hw-ALL', 'hw-RECS']);
      return;
    }
    UI.act('选中 ' + K('SAMPLER') + '，按琴键选采样位置，再按真机 ' + K('REC SAMPLE') + ' 开始采样', ['hw-k10', 'hw-RECS']);
  });

  /* RECORD + synth keys */
  on('hw-REC', function () {
    if (ST.isConnected()) return UI.toggleRecord();
    UI.act('连接真机后可用 RECORD 实时录音。离线逐格练习可按住 Shift 点 PAGE，再点合成器轨旋钮。', ['hw-REC', 'hw-PAGE']);
  });
  var keyEls = [];
  function paintPlayingKeys(lights = panel.soundingKeys()) {
    keyEls.forEach(function (key, i) { key.classList.toggle('sounding', !!lights[i]); });
  }
  function keyNote(q) { return panel.keyPitches()[q]; }
  function keySoundLabel(track, key, pitch) {
    if (ST.isDrum(track)) return ST.TRACKS[track].name + ' 鼓声';
    if (ST.isDrumKit(track)) return ST.project().kitSounds[track][key]?.name || '鼓组音色';
    if (track === 10) return M.samplerSounds[key]?.name || '采样槽';
    return ST.TRACKS[track].name + ' ' + ST.noteName(pitch);
  }
  for (var kq = 0; kq < 7; kq++) (function (q) {
    var b = G('hw-key' + q), held = null;
    b.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var t = M.selectedTrack, n = keyNote(q);
      if (latch === 'MUTE' && (t === 10 || ST.isDrumKit(t))) {
        release();
        var muted = ST.keyMute(t, q);
        if (muted == null && ST.isConnected()) { UI.toast('正在读取琴键的静音状态'); return; }
        UI.run(t === 10 ? 'setSamplerMute' : 'setDrumKitMute', { track: t, key: q, on: !muted }).then(function (result) {
          if (result) UI.act(ST.TRACKS[t].name + ' · 琴键 ' + K(String(q + 1)) +
            (result.muted ? ' 已静音' : ' 已取消静音'), ['hw-MUTE', 'hw-key' + q]);
        });
        return;
      }
      if (ST.isDrumKit(t)) UI.run('selectDrumKitKey', { track: t, key: q });
      if (t === 10) UI.run('selectSamplerKey', { key: q });
      held = { t: t, n: n }; b.classList.add('down');
      ST.noteOn({ track: t, note: n, vel: 100 });
      if (!ST.isDrumKit(t)) UI.lastNote = n;
      UI.act('琴键 ' + K(String(q + 1)) + ' · ' + UI.esc(keySoundLabel(t, q, n)) +
        (ST.keyMute(t, q) === true ? ' · 已静音' : ''), ['hw-key' + q]);
    });
    function up() { if (!held) return; ST.noteOff({ track: held.t, note: held.n }); held = null; b.classList.remove('down'); }
    b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up);
    keyEls.push(b);
  })(kq);

  /* sound design */
  var offlineAdvancedSound = false, offlineSoundPages = ST.TRACKS.map(function () { return 0; });
  function advancedSoundEnabled() { return ST.isConnected() ? M.deviceSettings.soundDesignMode === 1 : offlineAdvancedSound; }
  function soundPages(t) {
    var pitch = !ST.isNote(t) ? [25, '鼓音高', 40, 88] : [26, 'MONO / POLY / CHORD', 0, 2];
    var base = t === 10 ? UI.samplerToneFields.sound : [pitch, [10, '声像'], [7, '音量']];
    var envelope = t === 10 ? UI.samplerToneFields.amplitude.concat(ENVELOPE_KNOBS.slice(2)) : ENVELOPE_KNOBS;
    var pages = [[['sound', '选音色'], ...base], envelope];
    if (advancedSoundEnabled()) {
      pages.push(SEND_KNOBS);
      if (ST.isNote(t) && t !== 10) pages.push([[5, '滑音时间'], [27, '琶音类型', 0, 15], [28, '琶音门限'], [29, '琶音速度', 0, 9]]);
      if (t === 9) pages.push(FM_KNOBS);
      if (t === 10) pages.push(UI.samplerEditFields, UI.samplerToneFields.pitch);
    }
    return pages;
  }
  function currentSoundPage(t) { return ST.isConnected() ? M.tracks[t].soundPage : offlineSoundPages[t]; }
  function currentPage() {
    var t = M.selectedTrack, pages = soundPages(t);
    return pages[Math.min(currentSoundPage(t) ?? 0, pages.length - 1)];
  }
  function sampleKnobBounds(field, trim) {
    if (field === 'loop') return [0, 1];
    if (field === 'startFrame') return [0, Math.max(1, trim.endFrame - 1)];
    if (field === 'endFrame') return [Math.max(1, trim.startFrame), Math.max(trim.startFrame + 1, trim.endFrame, trim.loopFrames - 1)];
    return [80, Math.max(81, trim.endFrame - trim.startFrame, trim.loopFrames)];
  }
  var sdKnobs = [];
  for (var z = 0; z < 4; z++) (function (z) {
    sdKnobs.push(bindKnob(G('hw-sd' + z), {
      min: 0, max: 127, value: 64,
      onClick: function () {
        if (M.mode === 1) { ST.mixer.select(z); return; }
        var def = currentPage()[z];
        if (def[0] === 'sound') { UI.openSoundEditor(); return; }
        var trim = def[0] === 'loop' && ST.samplerEdit(M.samplerKey);
        if (trim?.endFrame) {
          UI.run('setSamplerEdit', { key: M.samplerKey, field: 'loop', value: !trim.loop }).then(function (result) {
            if (result) meter(Number(result.loop));
          });
          return;
        }
        UI.act('转真机上的音色旋钮 ' + K(String(z + 1)) + ' 调整' + def[1], ['hw-sd' + z]);
      },
      onChange: function (v, fin) {
        if (M.mode === 1) return;
        var def = currentPage()[z], control = def[0], t = M.selectedTrack;
        if (t === 10 && currentSoundPage(t) === 3) {
          if (!fin) return;
          var trim = ST.samplerEdit(M.samplerKey);
          if (!trim?.endFrame) return;
          var bounds = sampleKnobBounds(control, trim);
          var next = control === 'loop' ? v >= 64 : Math.round(bounds[0] + (bounds[1] - bounds[0]) * v / 127);
          // At the end stop, the device clamps to the original waveform length.
          if (control === 'endFrame' && v === 127) next = ST.SAMPLER_MAX_FRAME;
          if (next !== trim[control]) UI.run('setSamplerEdit', { key: M.samplerKey, field: control, value: next }).then(paint);
          meter(v / 127);
          return;
        }
        var range = t === 10 && ST.samplerToneBounds(control);
        if (range) {
          if (!fin || !ST.samplerEdit(M.samplerKey)?.endFrame) return;
          var tone = ST.samplerTone(M.samplerKey);
          var toneValue = Math.round(range[0] + (range[1] - range[0]) * v / 127);
          if (tone && toneValue !== tone[control]) UI.run('setSamplerTone', { key: M.samplerKey, field: control, value: toneValue }).then(paint);
          meter(v / 127);
          return;
        }
        if (typeof control !== 'number') {
          if (fin) UI.act('在真机上转音色旋钮 ' + K(String(z + 1)) + ' 调整' + def[1], ['hw-sd' + z]);
          return;
        }
        var value = Math.round((def[2] || 0) + v * ((def[3] == null ? 127 : def[3]) - (def[2] || 0)) / 127);
        var address = t + ':' + control;
        if (lastParameter !== address) {
          lastParameter = address;
          editParameter = UI.soundHistory.parameter(t, control, def[1]);
        }
        editParameter(value, fin); meter(v / 127);
        if (fin) UI.act('转音色旋钮 ' + K(String(z + 1)) + ' 调整' + def[1], ['hw-sd' + z]);
      }
    }));
  })(z);
  var lastParameter, editParameter;
  var soundPageTimer = null, soundPageHeld = false;
  var soundPageButton = on('hw-SDPG', async function (e) {
    if (soundPageHeld) { soundPageHeld = false; return; }
    if (M.mode === 1 || soundPageButton.hasAttribute('aria-busy')) return;
    if (e.shiftKey) { toggleAdvancedSound(); return; }
    var t = M.selectedTrack, total = ST.soundPageCount(t, advancedSoundEnabled()), current = currentSoundPage(t);
    if (current == null) { UI.toast('正在读取真机音色页'); return; }
    var next = (current + 1) % total;
    if (ST.isConnected()) {
      soundPageButton.setAttribute('aria-busy', 'true');
      var result = await UI.run('setSoundPage', { track: t, page: next });
      soundPageButton.removeAttribute('aria-busy');
      if (!result || t !== M.selectedTrack) return;
    } else offlineSoundPages[t] = next;
    meter((next + 1) / total);
    paint();
  });
  async function toggleAdvancedSound() {
    if (M.mode === 1 || soundPageButton.hasAttribute('aria-busy')) return;
    if (ST.isConnected()) {
      if (M.deviceSettings.soundDesignMode == null) { UI.toast('正在读取真机音色模式'); return; }
      soundPageButton.setAttribute('aria-busy', 'true');
      var result = await UI.run('setDeviceSetting', { setting: 'soundDesignMode', value: advancedSoundEnabled() ? 0 : 1 });
      soundPageButton.removeAttribute('aria-busy');
      if (!result) return;
    } else {
      offlineAdvancedSound = !offlineAdvancedSound;
      offlineSoundPages.fill(0);
    }
    paint();
  }
  soundPageButton.addEventListener('pointerdown', function () {
    soundPageHeld = false;
    if (M.mode === 1) return;
    soundPageTimer = setTimeout(function () {
      soundPageHeld = true;
      toggleAdvancedSound();
    }, 2000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (event) {
    soundPageButton.addEventListener(event, function () {
      clearTimeout(soundPageTimer);
      if (event !== 'pointerup') soundPageHeld = false;
    });
  });
  on('hw-UNDO', function (event) {
    if (event?.shiftKey || !UI.soundHistory.canUndo() && UI.soundHistory.canRedo()) {
      UI.soundHistory.redo(); return;
    }
    if (UI.soundHistory.canUndo()) { UI.soundHistory.undo(); return; }
    UI.act(K('UNDO/REDO') + '：网页可撤销已记录的音色和参数调整。实体键撤销机身记录的最近一次参数调整。', ['hw-UNDO']);
  });
  on('hw-CLRFX', function () {
    if (ST.isDuplex() && M.mode === 0) UI.run('clearEffect');
    else UI.act('按真机 ' + K('CLEAR FX') + '，将当前效果参数降到最小。', ['hw-CLRFX']);
  });
  var fxKnob = G('hw-FX');
  fxKnob.setAttribute('role', 'button');
  fxKnob.setAttribute('tabindex', '0');
  fxKnob.setAttribute('aria-haspopup', 'dialog');
  on('hw-FX', UI.openEffects);
  // The physical switch is reported by the device.
  on('hw-MS', function () { UI.act('在真机上拨 MASTER / SINGLE，切换整体或单轨效果', ['hw-MS']); });
  var fxEditPage = null, fxScope = '';
  on('hw-FXPG', function () {
    var page = ST.fxPage();
    if (page == null) {
      UI.act('短按真机 ' + K('FX PAGE') + ' 显示当前页。趁灯还亮，再按一下切页。', ['hw-FXPG']);
      return;
    }
    fxEditPage = 1 - (fxEditPage ?? page);
    paint();
    UI.act('网页效果第 ' + (fxEditPage + 1) + ' 页', ['hw-FXPG']);
  });
  var fxStrips = UI.createFxStrips(FX_STRIPS, on, function () { return fxEditPage; });

  /* right end face */
  async function bpm(d) {
    var result = await UI.run('setBpm', { bpm: M.bpm + d });
    if (!result) return;
    meter(result.bpm / 300);
    UI.act('速度 ' + result.bpm + ' BPM', [d > 0 ? 'hw-BPMp' : 'hw-BPMm']);
  }
  on('hw-BPMm', function (e) { bpm(e.shiftKey ? -10 : -1); })
    .querySelector('title').textContent = '减 1 BPM · Shift 点按减 10';
  on('hw-BPMp', async function (e) {
    if (latch === 'ALL') {
      release();
      if (ST.isConnected() && M.metronome === null) { UI.toast('正在读取真机节拍器状态'); return; }
      var result = await UI.run('setMetronome', { on: !M.metronome });
      if (result) UI.act((result.on ? '开启' : '关闭') + '节拍器', ['hw-ALL', 'hw-BPMp']);
      return;
    }
    bpm(e.shiftKey ? 10 : 1);
  }).querySelector('title').textContent = '加 1 BPM · Shift 点按加 10';
  on('hw-SWING', async function () {
    if (latch === 'ALL') { release(); UI.act('在真机上按住 ' + K('ALL') + ' 再短按 ' + K('SWING') + ' 进入蓝牙配对', ['hw-ALL', 'hw-SWING']); return; }
    var reset = latch === 'DELETE';
    if (reset) release();
    var L = [0, 10, 20, 30, 40], n = reset ? 0 : L[(L.indexOf(M.swing) + 1) % L.length];
    var result = await UI.run('setSwing', { swing: n });
    if (!result) return;
    meter(result.swing / 58);
    UI.act('Swing ' + result.swing, reset ? ['hw-DELETE', 'hw-SWING'] : ['hw-SWING']);
  });
  on('hw-PROJ', async function () {
    if (latch === 'ALL') {
      release();
      if (ST.isConnected()) UI.run('cycleSongMode');
      else UI.act('按住 ' + K('ALL') + ' 再按 ' + K('PROJECT↑') + ' 进入 Song 模式', ['hw-ALL', 'hw-PROJ']);
      return;
    }
    var result = await UI.run('switchProject', { project: (M.project + 1) % 8 });
    if (!result) return;
    meter((result.project + 1) / 8);
    UI.act('已切换到工程 ' + (result.project + 1), ['hw-PROJ']);
  });

  var ledColors = { yellow:'#ffd21a', cyan:'#19d3ff', green:'#47b97c', white:'#f5f4ee', purple:'var(--lock-light)' };
  function paintLeds(prefix, lights) {
    lights.forEach(function ({color, blink}, i) {
      var e = G(prefix + '-' + i);
      e.style.fill = ledColors[color] || '';
      e.classList.toggle('on', !!color);
      e.classList.toggle('pending', blink === 'pending');
      e.classList.toggle('focused', blink === 'focused');
    });
  }

  /* ---------- paint ---------- */
  var paintedPage = -1, playhead = null;
  function paint() {
    var state = panel.snapshot(), t = state.track, pages = state.pages, stepInput = state.stepInput;
    var webStep = !state.song && !state.keyboard && localStepTrack === t;
    const hint = document.getElementById('panelKeysPending');
    hint.hidden = !state.assumedKeyboard;
    if (state.assumedKeyboard) hint.textContent = '琴键暂按 ' + ST.TRACKS[state.keysTrack].name + ' 显示';
    playhead = state.playhead;
    page = state.page;
    if (page !== paintedPage) {
      paintedPage = page;
      window.dispatchEvent(new CustomEvent('machine-page',{ detail:page }));
    }
    tknobs.forEach(function (k, i) {
      k.setValue(M.tracks[i].pattern);
      var title = ST.TRACKS[i].name, knob = state.knobs[i];
      if (state.mode === 1) title += ' · ' + ST.mixer.controls[ST.mixer.selected].label + ' ' + (ST.mixer.value(i) ?? '…');
      if (state.mode === 0 || state.mode === 2) {
        title += ' · Pattern ' + (knob.pattern == null ? '待读取' : UI.PAT[knob.pattern]);
        if (knob.focused) title += ' · 当前选中的轨道';
      }
      if (knob.companion) {
        if (state.assumedKeyboard) title += ' · ' + hint.textContent;
        else title += i < 7 ? ' · 上次确认的鼓区轨道' : ' · 上次确认的琴键轨道';
      }
      if (knob.pending != null) title += ' · 已预约 ' + UI.PAT[knob.pending];
      k.setAttribute('aria-label', title);
      k.querySelector('title').textContent = title;
      k.classList.toggle('sel', knob.focused);
      k.classList.toggle('muted', knob.muted);
      paintLeds('led-' + i, knob.lamps);
    });
    kAll.setValue(M.tracks[0].pattern); paintLeds('led-all', state.all);
    var allTitle = 'ALL';
    if (state.mode === 1) allTitle += ' · ' + ['工程声像', '工程音量', '混响返回', '延迟返回'][ST.mixer.selected] + ' ' + (ST.mixer.value(null) ?? '…');
    if (state.mode === 3) allTitle += ' · 静音模式';
    kAll.setAttribute('aria-label', allTitle);
    kAll.querySelector('title').textContent = allTitle;
    state.pads.forEach(function (pad, i) {
      var title = state.song ? '第 ' + (i + 1) + ' 段' : '方键 ' + (i + 1) + (pad.step == null ? '' : ' · 第 ' + (pad.step + 1) + ' 格');
      if (state.song) {
        if (pad.lamp === 'scene-current') title += M.playing ? ' · 正在播放' : ' · 已选中，已停播';
        else if (pad.lamp === 'scene-hold') title += ' · 循环播放';
        else if (pad.lamp === 'scene-pending') title += ' · 等待切入';
        else if (pad.lamp) title += ' · 已有段落';
      }
      if (state.keyboard) {
        title = pad.rangeKey ? '在真机上调整键盘音域' : '';
        if (pad.keyboardNote) title = ST.project().types[t] !== 'synth' ? '选中合成器轨后可弹奏' :
          pad.pitch == null ? '正在读取这条轨的八度' : ST.noteName(pad.pitch);
      }
      var element = padEls[i];
      element.classList.toggle('on', !!pad.lamp);
      element.classList.toggle('scene-playing', pad.scenePlaying);
      element.dataset.lamp = pad.lamp;
      element.classList.toggle('out', pad.outside);
      element.classList.toggle('keyboard-note', pad.keyboardNote);
      element.classList.toggle('keyboard-range', pad.rangeKey);
      element.setAttribute('aria-label', title);
      element.querySelector('title').textContent = title;
    });
    var notes = panel.keyPitches();
    keyEls.forEach(function (b, q) {
      var kit = ST.isDrumKit(t);
      var muted = ST.keyMute(t, q) === true;
      b.classList.toggle('kit-selected', kit && M.tracks[t].drumKitKey === q);
      b.classList.toggle('kit-muted', muted);
      b.querySelector('title').textContent = '琴键 ' + (q + 1) + ' · ' + keySoundLabel(t, q, notes[q]) + (muted ? ' · 已静音' : '');
    });
    paintPlayingKeys(state.keys);
    var recordKey = G('hw-REC');
    recordKey.classList.toggle('on', M.recording);
    recordKey.querySelector('title').textContent = M.recording ? 'RECORD · 正在录音' : 'RECORD · 实时录音';
    var soundPage = currentSoundPage(t);
    var soundTitle = '音色翻页（三点键）' + (soundPage == null ? '' : ' · 第 ' + (soundPage + 1) + ' 页');
    soundPageButton.setAttribute('aria-label', soundTitle);
    soundPageButton.querySelector('title').textContent = soundTitle;
    var cp = currentPage(), act = {};
    var sampleTrim = t === 10 && soundPage === 3 ? ST.samplerEdit(M.samplerKey) : null;
    var sampleTone = t === 10 && ST.samplerEdit(M.samplerKey)?.endFrame ? ST.samplerTone(M.samplerKey) : null;
    sdKnobs.forEach(function (k, z) {
      if (state.mode === 1) {
        var mix = ST.mixer.controls[z];
        G('sdl-' + z).textContent = '混音 · ' + mix.label;
        k.setAttribute('aria-label', mix.label);
        k.setAttribute('aria-pressed', String(z === ST.mixer.selected));
        k.classList.remove('hint');
        if (z === ST.mixer.selected) act[mix.index] = 1;
        return;
      }
      var d = cp[z], control = d[0], display = CC_INDEX[control] || 'OTHER';
      var toneBounds = sampleTone && ST.samplerToneBounds(control);
      k.classList.toggle('hint', typeof control !== 'number' && !sampleTrim?.endFrame && !toneBounds);
      G('sdl-' + z).textContent = '音色旋钮 ' + (z + 1) + ' · ' + d[1];
      k.setAttribute('aria-label', G('sdl-' + z).textContent);
      if (control === 'loop' && sampleTrim?.endFrame) k.setAttribute('aria-pressed', String(sampleTrim.loop));
      else k.removeAttribute('aria-pressed');
      if (typeof control === 'number') {
        var min = d[2] || 0, max = d[3] == null ? 127 : d[3];
        k.setValue((UI.ccVal(t, control) - min) * 127 / (max - min));
      } else if (sampleTrim?.endFrame) {
        var bounds = sampleKnobBounds(control, sampleTrim);
        k.setValue((Number(sampleTrim[control]) - bounds[0]) * 127 / (bounds[1] - bounds[0]));
      } else if (toneBounds) {
        k.setValue((sampleTone[control] - toneBounds[0]) * 127 / (toneBounds[1] - toneBounds[0]));
      }
      act[display] = 1;
    });
    if (state.mode === 1) act.MIXER = 1;
    if (state.song) act.SONG = 1;
    INDEX.forEach(function (nm, i) { G('idx-' + i).classList.toggle('on', !!act[nm]); });
    G('ms-dot').setAttribute('cx', M.masterFx ? MS_A : MS_B);
    var effect = ST.currentEffect(ST.effectPanelTarget());
    var effectTitle = effect ? 'FX · ' + (effect.preset ?? effect.name) : 'FX（效果类型）';
    fxKnob.setAttribute('aria-label', effectTitle);
    fxKnob.querySelector('title').textContent = effectTitle;
    var fx = ST.fxPage();
    var scope = [M.selectedTrack, M.mode, M.masterFx, fx].join(':');
    if (scope !== fxScope) { fxScope = scope; fxEditPage = null; }
    var editPage = fxEditPage ?? fx;
    var fxDelta = fx != null && editPage !== fx;
    var fxTitle = '效果翻页（六点键）' + (editPage == null ? '' : fxDelta ?
      ' · 网页第 ' + (editPage + 1) + ' 页，真机第 ' + (fx + 1) + ' 页' : ' · 第 ' + (editPage + 1) + ' 页');
    G('hw-FXPG').setAttribute('aria-label', fxTitle);
    G('hw-FXPG').querySelector('title').textContent = fxTitle;
    fxStrips.forEach(function (strip) { strip.paint(); });
    playButton.classList.toggle('lit', M.playing);
    var playTitle = M.playing ? 'PLAY · 停止播放' : 'PLAY · 开始播放';
    playButton.setAttribute('aria-label', playTitle);
    playButton.querySelector('title').textContent = playTitle;
    paintMeter();
    stat.innerHTML = '<span>' + (pages > 1 ? '第 ' + (page + 1) + ' / ' + pages + ' 页' : '') + '</span>' +
      '<span>' + (stepInput ? '<b>步进输入</b>' : webStep ? '<b>' + (ST.isConnected() ? '网页步进' : '步进输入') + '</b>' : '') +
      (latch ? '　按住 <b>' + latch + '</b>' : '') + '</span>' +
      (fxDelta ? '<span>FX 网页 ' + (editPage + 1) + ' 页 · 真机 ' + (fx + 1) + ' 页</span>' : '');
    stat.hidden = pages === 1 && !stepInput && !webStep && !latch && !fxDelta;
  }
  UI.paintMachine = paint;
  var pend = false, visible = $('tab-machine').classList.contains('on');
  window.addEventListener('ui-tab', function (event) {
    visible = event.detail === 'machine';
    if (visible) paint();
  });
  ST.on(function (e) {
    if (e.type === 'change' && visible && !pend) { pend = true; requestAnimationFrame(function () { pend = false; if (visible) paint(); }); }
    if (e.type === 'change' && (e.what === 'panelInputMode' || e.what === 'project' || e.what === 'connection' ||
        (e.what === 'selectedTrack' && M.selectedTrack !== localStepTrack))) localStepTrack = null;
    if (e.type === 'note' && visible && M.playing) paintPlayingKeys();
    if (e.type === 'fx-page-meter') {
      var fx = ST.fxPage();
      if (e.visible && fx != null) { fxEditPage = null; meter((fx + 1) / 8, 2000, true, 'fx'); paint(); }
      if (!e.visible && meterSource === 'fx') meter(0);
    }
    if (e.type === 'rx' && e.kind === 'key' && keyEls[e.key]) { var b = keyEls[e.key]; b.classList.add('down'); setTimeout(function () { b.classList.remove('down'); }, 220); }
    if (e.type === 'rx' && e.kind === 'cc' && e.cc >= 102 && e.cc <= 115) fxStrips.forEach(function (strip) { strip.receive(e); });
    if (e.type === 'fx-clear') fxStrips.forEach(function (strip) { strip.reset(); });
    if (e.type === 'rx' && e.kind === 'step' && e.track === M.selectedTrack && Math.floor(e.step / 16) === page) {
      UI.flash(['hw-pad' + (e.step % 16)]);
    }
  });
  var playingPad;
  UI.onFrame(function (st) {
    if (!visible) return;
    var pad = st >= 0 && playhead ? padEls[st % playhead.length - playhead.page * 16] : undefined;
    if (pad === playingPad) return;
    playingPad?.classList.remove('ph');
    pad?.classList.add('ph');
    playingPad = pad;
  });
  paint();
})();
