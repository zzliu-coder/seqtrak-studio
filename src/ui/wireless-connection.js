(function () {
  'use strict';
  const UI = window.UI, ST = window.ST, link = ST.connection, $ = UI.$;
  const dialog = $('wirelessConnection'), pair = $('pairBluetooth'), wifi = $('wirelessWifi'), change = $('wirelessWifiSetup');
  const status = $('wirelessBluetoothStatus'), details = $('wirelessWifiStatus');
  const nativePairing = !!document.querySelector('meta[name="seqtrak-local-bluetooth"]');
  let pairing = false, pickerOpened = false, check;
  $('wirelessBluetoothRow').hidden = !nativePairing;
  $('wirelessWifiRow').hidden = !window.SeqtrakWifi?.discover;

  function paint() {
    const connected = link.capabilities().wifiSetup, state = link.wifi, checking = !!check || link.connectingWifi;
    pair.disabled = connected || pairing;
    pair.textContent = connected ? '已连接' : pairing ? '正在打开…' : pickerOpened ? '重新打开' : '配对';
    if (connected) status.textContent = '';
    wifi.disabled = !connected || checking || !!ST.model.busy;
    wifi.textContent = checking ? '检查中…' : state?.reachable ? '已连接' : state?.network ? '重连' : state ? '配置' : '重查';
    wifi.title = { '检查中…': '正在检查 Wi-Fi 连接', '已连接': '已连接，更换 Wi-Fi 网络', '重连': '重连已保存的 Wi-Fi',
      '配置': '配置 Wi-Fi', '重查': '重新检查 Wi-Fi' }[wifi.textContent];
    wifi.setAttribute('aria-label', wifi.title);
    change.hidden = !connected || checking || !state?.network || state.reachable;
    details.textContent = !connected || checking ? '' : state?.reachable ? state.network :
      state?.radioOn === false ? 'Wi-Fi 未开启' : state?.address ? '电脑未连通真机的文件传输' :
      state?.network ? '上次使用 · ' + state.network : state ? '' : '暂未读到真机状态';
  }

  async function refresh() {
    if (!link.capabilities().wifiSetup || !window.SeqtrakWifi?.discover || ST.model.busy || link.connectingWifi) return;
    const current = check = link.inspectWifi();
    paint();
    try { await current; } catch (_) { /* The detail view offers a new read. */ }
    finally { if (check === current) check = null; paint(); }
  }

  function openSetup() {
    const returnToDetails = dialog.open;
    if (returnToDetails) dialog.close();
    UI.openWifiSetup(() => {
      if (returnToDetails) { dialog.showModal(); wifi.focus(); }
      else $('connectDevice').focus();
    }, link.wifi);
  }

  async function openPairing() {
    if (pairing) return;
    pairing = true;
    status.textContent = '';
    paint();
    try {
      const ports = await ST.connect();
      if (!dialog.open) return;
      const found = window.SeqtrakMidiPorts.findPair(ports, 'bluetooth');
      if (found) {
        if (ports.inId !== found.input.id || ports.outId !== found.output.id) ST.bind(found.output.id, found.input.id);
        return;
      }
      const result = await fetch('/devices/bluetooth', { method: 'POST' });
      if (!result.ok) throw new Error(await result.text());
      pickerOpened = true;
      if (!link.capabilities().wifiSetup) status.textContent = '按住 ALL，短按 SWING，然后选择 SEQTRAK。';
    } catch (error) { UI.error(error.message); }
    finally { pairing = false; paint(); }
  }

  function requestPair() {
    dialog.showModal();
    return new Promise(resolve => {
      const cancel = () => finish(null);
      const unsubscribe = ST.on(event => {
        if (dialog.open && event.type === 'ports' && window.SeqtrakMidiPorts.preferred(event)) finish(event);
      });
      function finish(ports) {
        unsubscribe();
        dialog.removeEventListener('close', cancel);
        if (dialog.open) dialog.close();
        resolve(ports);
      }
      dialog.addEventListener('close', cancel);
      if (nativePairing) openPairing();
    });
  }

  $('connectDevice').onclick = async function () {
    if (this.disabled) return;
    this.disabled = true;
    try {
      const next = await link.connectDevice(true, requestPair);
      if (next === 'setup') openSetup();
    } catch (error) {
      UI.error(error.message);
      if (link.capabilities().wifiSetup && !dialog.open) dialog.showModal();
    } finally { this.disabled = false; }
  };
  change.onclick = openSetup;
  pair.onclick = openPairing;
  wifi.onclick = async function () {
    if (!link.wifi) return refresh();
    if (!link.wifi.network || link.wifi.reachable) return openSetup();
    try { await link.joinWifi(link.wifi.network, ''); }
    catch (error) { UI.error(error.message); }
  };
  ST.on(event => {
    if (event.what === 'connection') {
      check = null;
      if (dialog.open) refresh();
    }
    if (event.type === 'ports' || event.what === 'connection' || event.type === 'progress') paint();
  });
  dialog.addEventListener('toggle', () => { if (dialog.open) refresh(); });
  window.addEventListener('studio-wifi-state', paint);
  window.addEventListener('focus', () => { if (link.wifi?.reachable) refresh(); });
  paint();
})();
