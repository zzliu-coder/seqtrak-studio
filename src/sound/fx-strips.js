/* FX touch strips on the machine view. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, K = UI.K;

  UI.createFxStrips = function (names, on, editorPage) {
    return names.map(function (name, n) {
      function stripTarget(assigned) { return ST.fxStripTarget(n, assigned, editorPage()); }
      var control = on('hw-sl' + n, function () {
        if (stripTarget()) return;
        var target = n === 0 ? '当前效果的第一个参数' : n === 1 ? '高通滤波或效果参数 2' : '重复长度或效果参数 3';
        UI.act('在真机上滑动 ' + K(name) + '，调整' + target, ['hw-sl' + n]);
      });
      var hit = control.querySelector('.strip'), ticks = Array.from(control.querySelectorAll('.tick'));
      var gesture = null, keyHold = null, pending = null, frame = 0, idle = null, level = null, scope = '', positions = {};
      function feedback(value) {
        level = value;
        var count = value ? Math.ceil(value / 127 * ticks.length) : 0;
        ticks.forEach(function (tick, i) { tick.classList.toggle('fx-active', i >= ticks.length - count); });
        if (control.getAttribute('role') === 'slider') {
          var position = value ?? positions[stripTarget()?.cc];
          control.setAttribute('aria-valuenow', position ?? 0);
          control.setAttribute('aria-valuetext', position == null ? '未触摸' : Math.round(position * 100 / 127) + '%');
        }
        clearTimeout(idle);
        if (value != null && !gesture && !keyHold) idle = setTimeout(function () { feedback(null); }, 1100);
      }
      function send(target, value) {
        UI.run('setParam', { track: target.track, cc: target.cc, value: value });
        positions[target.cc] = value;
        feedback(value);
      }
      function finish(target) {
        if (target && target.momentary && ST.isConnected()) send(target, 0);
      }
      function sameTarget(target) {
        var current = stripTarget(target.assigned);
        return current && current.track === target.track && current.cc === target.cc && current.scope === target.scope;
      }
      function move(e) {
        var bounds = hit.getBoundingClientRect();
        return Math.round(Math.min(1, Math.max(0, (bounds.bottom - e.clientY) / bounds.height)) * 127);
      }
      function endPointer(e, commit) {
        if (!gesture || gesture.pointer !== e.pointerId) return;
        var target = gesture;
        gesture = null;
        cancelAnimationFrame(frame); frame = 0;
        if (target.momentary) finish(target);
        else if (commit && !M.busy && sameTarget(target)) send(target, move(e));
        else feedback(level);
      }
      control.addEventListener('pointerdown', function (e) {
        var target = stripTarget(e.shiftKey);
        if (!target || e.button !== 0 || gesture || M.busy) return;
        e.preventDefault(); control.focus({ preventScroll: true }); control.setPointerCapture(e.pointerId);
        gesture = Object.assign(target, { pointer: e.pointerId, assigned: e.shiftKey });
        send(gesture, move(e));
      });
      control.addEventListener('pointermove', function (e) {
        if (!gesture || gesture.pointer !== e.pointerId) return;
        pending = move(e);
        if (!frame) frame = requestAnimationFrame(function () {
          frame = 0;
          if (gesture && !M.busy && sameTarget(gesture)) send(gesture, pending);
        });
      });
      control.addEventListener('pointerup', function (e) { endPointer(e, true); });
      control.addEventListener('pointercancel', function (e) { endPointer(e, false); });
      control.addEventListener('lostpointercapture', function (e) { endPointer(e, false); });
      control.addEventListener('keydown', function (e) {
        var target = stripTarget(e.shiftKey);
        if (!target || M.busy) return;
        var value = positions[target.cc] ?? 0;
        if (e.key === 'Home') value = 0;
        else if (e.key === 'End') value = 127;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') value = Math.min(127, value + 4);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') value = Math.max(0, value - 4);
        else return;
        e.preventDefault();
        if (target.momentary) keyHold = target;
        send(target, value);
      });
      function releaseKeys() { var held = keyHold; keyHold = null; finish(held); }
      control.addEventListener('keyup', releaseKeys);
      control.addEventListener('blur', releaseKeys);
      function paint() {
        var target = stripTarget(), effect = ST.currentEffect(ST.effectPanelTarget());
        var key = target ? [target.scope, target.track, target.cc, effect?.type, effect?.template].join(':') : '';
        if (key === scope) return;
        scope = key;
        positions = {};
        var label = target && !target.momentary && n ? '效果参数 ' + (n + 1) : name;
        control.classList.toggle('hint', !target);
        control.setAttribute('role', target ? 'slider' : 'button');
        control.setAttribute('aria-label', label);
        control.querySelector('title').textContent = label + (target?.momentary ? ' · 按住滑动。Shift 滑动直接调效果参数 ' + (n + 1) : '');
        if (target) {
          control.setAttribute('aria-valuemin', 0); control.setAttribute('aria-valuemax', 127);
          control.setAttribute('aria-orientation', 'vertical');
        } else {
          ['aria-valuenow', 'aria-valuetext', 'aria-valuemin', 'aria-valuemax', 'aria-orientation'].forEach(function (a) { control.removeAttribute(a); });
        }
        feedback(null);
      }
      return {
        paint: paint,
        reset: function () { positions = {}; feedback(null); },
        receive: function (event) {
          var target = stripTarget();
          if (target?.cc === event.cc && target.track === event.track) {
            paint();
            positions[event.cc] = event.value;
            feedback(event.value);
          }
        }
      };
    });
  };
})();
