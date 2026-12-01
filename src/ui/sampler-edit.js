/* SAMPLER controls shared by the inspector and the machine view. */
(function () {
  'use strict';
  var UI = window.UI, ST = window.ST, M = ST.model, h = UI.h;
  var fields = UI.samplerEditFields = [
    ['startFrame', '采样起点'], ['endFrame', '采样终点'], ['loop', '循环'], ['loopFrames', '循环长度']
  ];
  var tone = UI.samplerToneFields = {
    sound: [['tune', '采样音高'], ['pan', '声像'], ['level', '音量']],
    amplitude: [['attackTime', '起音'], ['decayTime', '衰减']],
    pitch: [['pegAttackLevel', '音高起音量'], ['pegAttackTime', '音高起音时间'],
      ['pegDecayLevel', '音高衰减量'], ['pegDecayTime', '音高衰减时间']]
  };
  UI.createSamplerTone = function (key) {
    var root = h('div', { class: 'pknobs sampler-tone', role: 'group', 'aria-label': '琴键音色', hidden: '' });
    var knobs = Object.values(tone).flat().map(function ([field, label]) {
      var [min, max] = ST.samplerToneBounds(field);
      var knob = UI.knob({ label: label, min: min, max: max, size: 48, showVal: true,
        fmt: field === 'tune' ? function (value) { return value + ' 半音'; } : null,
        onChange: function (value, finished) {
          if (finished && !M.sampling && value !== ST.samplerTone(key)?.[field]) {
            UI.run('setSamplerTone', { key: key, field: field, value: value }).then(paint);
          }
        }
      });
      root.appendChild(knob);
      return [field, knob];
    });
    function paint() {
      var values = ST.samplerTone(key);
      root.hidden = !ST.isDuplex() || !values || !ST.samplerEdit(key)?.endFrame;
      if (!root.hidden) knobs.forEach(function ([field, knob]) { knob.setValue(values[field]); });
    }
    return { root: root, paint: paint };
  };
  UI.samplerTime = function (frames) { return (frames / 44.1).toFixed(2); };
  UI.createSamplerEdit = function (key) {
    var root = h('div', { class: 'sample-trim', role: 'group', 'aria-label': '采样剪辑与循环', hidden: '' });
    var controls = {}, saving = false;
    async function change(field, value) {
      saving = true;
      paint();
      await UI.run('setSamplerEdit', { key: key, field: field, value: value });
      saving = false;
      paint();
    }
    fields.forEach(function ([field, label]) {
      if (field === 'loop') {
        var button = h('button', { type: 'button', class: 'btn ghost sample-loop', 'aria-pressed': 'false' }, label);
        button.onclick = function () { change(field, !ST.samplerEdit(key).loop); };
        controls[field] = button;
        root.appendChild(button);
        return;
      }
      var input = h('input', { type: 'number', min: field === 'loopFrames' ? 1.81 : field === 'endFrame' ? 0.02 : 0,
        max: UI.samplerTime(ST.SAMPLER_MAX_FRAME), step: 'any', 'aria-label': label + '（毫秒）' });
      input.onchange = function () { change(field, Math.round(input.valueAsNumber * 44.1)); };
      controls[field] = input;
      var row = h('label', { class: 'sound-field' }, label);
      var number = h('span', { class: 'sample-time' });
      number.append(input, h('span', { 'aria-hidden': 'true' }, 'ms'));
      row.appendChild(number);
      root.appendChild(row);
    });
    function paint() {
      var values = ST.samplerEdit(key);
      root.hidden = !ST.isDuplex() || !values?.endFrame;
      var disabled = root.hidden || !!M.busy || M.sampling || saving;
      fields.forEach(function ([field]) {
        var control = controls[field];
        control.disabled = disabled;
        if (field === 'loop') control.setAttribute('aria-pressed', String(!!values?.loop));
        else if (document.activeElement !== control) control.value = values?.endFrame ? UI.samplerTime(values[field]) : '';
      });
    }
    return { root: root, paint: paint };
  };
})();
