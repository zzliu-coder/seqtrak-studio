(function () {
  'use strict';
  if (!document.querySelector('meta[name="seqtrak-local-bluetooth"]')) return;
  var UI = window.UI, ST = window.ST, $ = UI.$;
  var dialog = $('wirelessConnection');
  var pair = $('pairBluetooth'), wifi = $('wirelessWifi'), status = $('wirelessBluetoothStatus');
  var awaitingBluetooth = false, showedPicker = false, wifiConnection = null, wifiChecking = false, wifiCheck = 0;

  function paint() {
    var connected = ST.isDuplex() && !ST.hasUsbMidi() && /^SEQTRAK_/i.test(ST.model.deviceName);
    pair.textContent = connected ? '已连接' : awaitingBluetooth ? '正在打开…' : showedPicker ? '重新打开' : '配对';
    pair.disabled = connected || awaitingBluetooth;
    wifi.disabled = !connected;
    wifi.textContent = !connected ? '配置' : wifiConnection ? '已连接' : wifiChecking ? '检查中…' : '配置';
    wifi.title = wifiConnection && connected ? '更换 Wi-Fi 网络' : '配置 Wi-Fi';
    wifi.setAttribute('aria-label', wifiConnection && connected ? '已连接，更换 Wi-Fi 网络' :
      wifiChecking && connected ? '正在检查 Wi-Fi 连接' : '配置 Wi-Fi');
    if (connected) status.textContent = '';
  }

  async function refreshWifi() {
    if (!dialog.open) return;
    var check = ++wifiCheck;
    wifiConnection = null;
    wifiChecking = !wifi.disabled && !ST.model.busy && !!window.SeqtrakWifi?.discover;
    paint();
    if (!wifiChecking) return;
    var connection;
    try {
      var candidate = await ST.readWifiStatus();
      if (candidate && check === wifiCheck && dialog.open && await window.SeqtrakWifi.isReachable(candidate.address)) {
        connection = candidate;
      }
    } catch (_) {
      // A stale address or a missing MIDI reply cannot confirm the connection.
    }
    if (check !== wifiCheck || !dialog.open) return;
    wifiConnection = connection;
    wifiChecking = false;
    paint();
  }

  function chooseBluetooth(ports) {
    var output = ports.outputs.find(function (port) {
      return /^SEQTRAK_/i.test(port.name) && ports.inputs.some(function (input) { return input.name === port.name; });
    });
    if (!output) return false;
    awaitingBluetooth = false;
    if (ST.model.deviceName !== output.name || !ST.isDuplex()) {
      ST.bind(output.id, ports.inputs.find(function (port) { return port.name === output.name; }).id);
    }
    paint();
    return true;
  }

  pair.onclick = async function () {
    awaitingBluetooth = true;
    status.textContent = '';
    paint();
    try {
      var ports = await ST.connect();
      if (chooseBluetooth(ports)) return;
      if (ST.hasUsbMidi()) throw new Error('拔下 USB-C 后再连接蓝牙。');
      var result = await fetch('/devices/bluetooth', { method: 'POST' });
      if (!result.ok) throw new Error(await result.text());
      showedPicker = true;
      if (!chooseBluetooth(ST.listPorts())) status.textContent = '按住真机 ALL，短按 SWING。白灯亮后，在 30 秒内点 SEQTRAK 旁的「连接」。';
    } catch (error) {
      UI.error(error.message);
    } finally {
      awaitingBluetooth = false;
      paint();
    }
  };
  ST.on(function (event) {
    if (event.type === 'ports') {
      wifiConnection = null;
      wifiChecking = false;
      wifiCheck++;
      if (dialog.open && status.textContent) chooseBluetooth(ST.listPorts());
    } else if (!(event.type === 'change' && event.what === 'ident') &&
               !(event.type === 'progress' && event.label === '连接 Wi-Fi' && event.frac >= 1)) return;
    paint();
    refreshWifi();
  });
  $('wirelessBluetoothRow').hidden = false;
  $('wirelessWifiRow').hidden = !window.SeqtrakWifi?.discover;
  dialog.addEventListener('toggle', function () {
    if (dialog.open) refreshWifi();
    else {
      wifiConnection = null;
      wifiChecking = false;
      wifiCheck++;
      paint();
    }
  });
  paint();
  wifi.onclick = function () {
    var network = wifiConnection?.network;
    dialog.close();
    UI.openWifiSetup(function () {
      dialog.showModal();
      wifi.focus();
    }, ST.model.project + 1, network);
  };
})();
