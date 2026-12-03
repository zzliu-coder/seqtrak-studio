/* Global hardware settings, read back over USB or the connected MIDI port. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$;
  var open = $('openDeviceSettings'), dialog = $('deviceSettings'), pending = new Set(), inputs = {};
  var outputPort = $('midiOutputPort'), outputInputs = {}, editingOutput = false;
  for (var section of [
    ['samplingSettings', ['samplingSource', 'samplingCountIn', 'autoNormalize']],
    ['clickSettings', ['metronomeSound', 'metronomeVolume']],
    ['performanceSettings', ['padVelocity', 'patternSensitivity']],
    ['audioGainSettings', ['usbAudioGain', 'analogAudioGain']],
    ['clockSettings', ['midiSync', 'clockOut', 'sequencerOut']],
    ['midiThruSettings', ['midiThruLegacy', 'midiThruUsb', 'midiThruBluetooth']]
  ]) {
    section[1].forEach(function (key) {
      var spec = ST.DEVICE_SETTINGS[key], label = document.createElement('label');
      var input = document.createElement(spec.choices ? 'select' : 'input');
      label.textContent = spec.label;
      input.setAttribute('aria-label', spec.label);
      if (spec.choices) spec.choices.forEach(function (choice, i) { input.add(new Option(choice, i + (spec.min ?? 0))); });
      else { input.type = 'number'; input.min = spec.min ?? 0; input.max = spec.max; }
      label.append(input); $(section[0]).append(label);
      inputs[key] = input;
      input.onchange = async function () {
        var value = spec.choices ? Number(input.value) : input.valueAsNumber;
        pending.add(key); input.disabled = true;
        try { await ST.setDeviceSetting({ setting: key, value: value }); }
        catch (error) { UI.error(error.message); }
        finally { pending.delete(key); input.value = M.deviceSettings[key] ?? ''; paint(); }
      };
      if (!spec.choices) input.onblur = paint;
    });
  }
  Object.entries({
    channelMessages: '通道消息', controlChange: '控制变化（CC）', bankSelect: '音色库切换',
    programChange: '音色切换', systemExclusive: '系统专用消息（SysEx）'
  }).forEach(function ([key, text]) {
    var label = UI.h('label', null, text);
    var input = UI.h('input', { type: 'checkbox' });
    label.append(input);
    $('midiOutputSettings').append(label);
    outputInputs[key] = input;
    input.onchange = async function () {
      editingOutput = true;
      paint();
      try { await ST.setMidiOutput({ port: outputPort.value, message: key, on: input.checked }); }
      catch (error) { UI.error(error.message); }
      finally { editingOutput = false; paint(); }
    };
  });
  outputPort.onchange = paint;
  function paint() {
    var connected = ST.isDuplex(), settings = M.deviceSettings;
    open.hidden = !connected;
    if (!connected && dialog.open) dialog.close();
    var disabled = !connected || !!M.busy || M.sampling;
    Object.keys(inputs).forEach(function (key) {
      var input = inputs[key];
      if (!pending.has(key) && (input.type !== 'number' || input !== document.activeElement)) input.value = settings[key] ?? '';
      input.disabled = disabled || settings[key] == null || pending.has(key);
    });
    var output = ST.midiOutput(outputPort.value), current = outputPort.value === ST.midiInputPort();
    outputPort.disabled = disabled || editingOutput;
    Object.entries(outputInputs).forEach(function ([key, input]) {
      var inUse = current && key === 'systemExclusive';
      if (!editingOutput) input.checked = output[key] === true;
      input.disabled = disabled || editingOutput || output[key] == null || inUse;
      input.parentElement.title = inUse ? 'Studio 通过当前接口的 SysEx 读取真机' : '';
    });
  }
  open.onclick = function () { outputPort.value = ST.midiInputPort() ?? 'usb'; paint(); dialog.showModal(); };
  ST.on(function (e) {
    if (e.type === 'ports' || e.type === 'progress' || ['sampling', 'deviceSettings', 'midiOutput'].includes(e.what)) paint();
  });
  paint();
})();
