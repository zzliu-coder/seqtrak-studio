/* MIDI identifies the instrument. File transfer and audio capture are separate capabilities. */
(function () {
  'use strict';
  function portKind(name) {
    return name === 'SEQTRAK' ? 'usb' : /seqtrak/i.test(name) ? 'bluetooth' : 'midi';
  }
  function findPair(ports, kind) {
    for (var output of ports.outputs) {
      if (portKind(output.name) !== kind) continue;
      var input = ports.inputs.find(port => port.name === output.name);
      if (input) return { output, input };
    }
  }
  function preferred(ports) {
    return findPair(ports, 'usb') || findPair(ports, 'bluetooth');
  }
  window.SeqtrakMidiPorts = { kind: portKind, findPair, preferred };
  window.createSeqtrakConnection = function (midi) {
    function inputPort() {
      var ports = midi.listPorts();
      var input = ports.inputs.find(port => port.id === ports.inId);
      return input ? portKind(input.name) : null;
    }
    function capabilities() {
      var ports = midi.listPorts();
      var input = ports.inputs.find(port => port.id === ports.inId);
      var output = ports.outputs.find(port => port.id === ports.outId);
      var kind = null;
      if (midi.isDuplex()) {
        if (input && output && input.name === output.name) kind = portKind(input.name);
        else if (portKind(input?.name) === 'midi' && portKind(output?.name) === 'midi') kind = 'midi';
      }
      return { midi: kind, instrumentMidi: !!(kind && input && output), wifiSetup: kind === 'bluetooth' };
    }
    function files(requested = 'auto', allowGenericMidi = false) {
      var kind = capabilities().midi;
      if (requested === 'usb') return kind === 'usb' ? { kind: 'usb', session: midi.session } : { problem: '请选择同一台 SEQTRAK 的 USB 输入和输出' };
      if (requested === 'wifi' || kind === 'bluetooth') {
        if (kind !== 'bluetooth' && kind !== 'usb') return { problem: '请选择同一台 SEQTRAK 的输入和输出以使用 Wi-Fi' };
        return window.SeqtrakWifi ? { kind: 'wifi', wifi: window.SeqtrakWifi, session: midi.session } :
          { problem: '当前页面无法传输 Wi-Fi 文件，请打开本机 Studio 或使用 USB' };
      }
      if (kind === 'usb' || allowGenericMidi && kind === 'midi') return { kind: kind, session: midi.session };
      return { problem: '请连接同一台 SEQTRAK 的输入和输出，可使用 USB 或蓝牙' };
    }
    function supportsWifiName(name) {
      return /^[\x20-\x7e]{1,32}$/.test(name);
    }
    return { supportsWifiName, get session() { return midi.session; }, inputPort: inputPort, capabilities: capabilities, files: files };
  };
})();
