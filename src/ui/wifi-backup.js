(function () {
  'use strict';
  var wifi = window.SeqtrakWifi;
  if (!wifi) return;
  var UI = window.UI, ST = window.ST, $ = UI.$;
  var open = $('wifiBackup'), dialog = $('wifiBackupDialog');
  var form = $('wifiBackupForm'), slots = $('wifiBackupSlot');
  var submit = $('wifiBackupSubmit'), close = $('wifiBackupClose');
  var setup = $('wifiSetupDialog'), setupOpen = $('wifiSetupOpen'), setupClose = $('wifiSetupClose');
  var setupForm = $('wifiSetupForm'), setupStatus = $('wifiSetupStatus'), setupSubmit = $('wifiSetupSubmit');
  var nameInput = $('wifiSetupName'), passwordInput = $('wifiSetupKey');
  var nearby = $('wifiNearbyNetwork'), nearbyRow = $('wifiNearbyRow'), manualRow = $('wifiSetupNameRow');
  var scanButton = $('wifiRescan'), scanStatus = $('wifiScanStatus');
  var returnFromSetup, setupSlot;
  for (var slot = 1; slot <= 8; slot++) slots.add(new Option('工程 ' + slot, slot));
  $('restoreMethod').hidden = false;
  open.hidden = false;
  setupOpen.hidden = !wifi.discover;
  scanButton.hidden = !document.querySelector('meta[name="seqtrak-local-wifi-scan"]');

  function useManualName(manual) {
    manualRow.hidden = !manual;
    nameInput.required = manual;
    nearby.required = !manual;
  }
  nearby.onchange = function () {
    useManualName(nearby.selectedOptions[0]?.dataset.manual === 'true');
    if (!manualRow.hidden) nameInput.focus();
  };
  async function scanNetworks(ask) {
    scanButton.disabled = true;
    scanStatus.textContent = '正在扫描…';
    try {
      var response = await fetch('/devices/wifi/scan' + (ask ? '?access=ask' : ''), { method: 'POST' });
      if (!response.ok) throw new Error();
      var result = await response.json();
      if (!setup.open) return;
      if (result.networks.length) {
        var current = result.networks.find(function (network) { return network.current; });
        var preferred = nearby.value || nameInput.value || current?.name;
        var manualSelected = nearby.selectedOptions[0]?.dataset.manual === 'true';
        var placeholder = new Option('选择网络', '', true, true);
        placeholder.disabled = true;
        var manual = new Option('手动输入', '');
        manual.dataset.manual = 'true';
        nearby.replaceChildren(placeholder, ...result.networks.map(function (network) {
          return new Option(network.name + (network.current ? '（Mac 当前）' : ''), network.name);
        }), manual);
        var matched = result.networks.some(function (network) { return network.name === preferred; });
        var keepManual = manualSelected || !matched && !!nameInput.value;
        nearby.selectedIndex = keepManual ? nearby.options.length - 1 :
          matched ? result.networks.findIndex(function (network) { return network.name === preferred; }) + 1 : 0;
        nearbyRow.hidden = false;
        useManualName(keepManual);
        scanStatus.textContent = '';
      } else {
        if (manualRow.hidden && nearby.value) nameInput.value = nearby.value;
        nearbyRow.hidden = true;
        nearby.replaceChildren();
        useManualName(true);
        scanStatus.textContent = { permission: '首次扫描需要 Mac 定位权限。', denied: 'Mac 未开放网络扫描，可手动填写。', ok: '附近没有可选的 2.4 GHz 网络。' }[result.state] || '暂时无法扫描，可手动填写。';
      }
    } catch (_) {
      if (setup.open) scanStatus.textContent = '暂时无法扫描，可手动填写。';
    } finally {
      scanButton.disabled = setupSubmit.disabled;
    }
  }
  scanButton.onclick = function () { scanNetworks(true); };
  open.onclick = function () {
    slots.value = ST.model.project + 1;
    dialog.showModal();
    slots.focus();
  };
  close.onclick = function () { dialog.close(); };
  dialog.oncancel = function (event) { if (submit.disabled) event.preventDefault(); };
  setupOpen.onclick = function () {
    dialog.close();
    UI.openWifiSetup(function () { dialog.showModal(); setupOpen.focus(); });
  };
  UI.openWifiSetup = function (onClose, slot = slots.value, connectedNetwork) {
    returnFromSetup = onClose;
    setupSlot = slot;
    setupStatus.textContent = connectedNetwork ? '真机当前连接 ' + connectedNetwork : '';
    setup.showModal();
    if (nearbyRow.hidden) nameInput.focus();
    else nearby.focus();
    if (!scanButton.hidden) scanNetworks(false);
  };
  setupClose.onclick = function () { setup.close(); };
  setup.oncancel = function (event) { if (setupSubmit.disabled) event.preventDefault(); };
  setup.onclose = function () {
    passwordInput.value = '';
    returnFromSetup?.();
  };
  setupForm.onsubmit = async function (event) {
    event.preventDefault();
    var network = manualRow.hidden ? nearby.value : nameInput.value, password = passwordInput.value, slot = setupSlot;
    passwordInput.value = '';
    setupSubmit.disabled = setupClose.disabled = nameInput.disabled = passwordInput.disabled = nearby.disabled = scanButton.disabled = true;
    setupStatus.textContent = '';
    try {
      await ST.configureWifi(network, password, async function () {
        try { await wifi.confirmConnection(slot); }
        catch (error) { throw new Error('没有读到真机。请核对网络名和密码，并让 Mac 连接同一网络'); }
      });
      setup.close();
      UI.success('真机已连接 ' + network);
    } catch (error) { UI.error(error.message); }
    finally { setupSubmit.disabled = setupClose.disabled = nameInput.disabled = passwordInput.disabled = nearby.disabled = scanButton.disabled = false; }
  };
  form.onsubmit = async function (event) {
    event.preventDefault();
    var slot = slots.value;
    submit.disabled = close.disabled = slots.disabled = setupOpen.disabled = true;
    try {
      UI.downloadFile(await wifi.backup([slot]));
      dialog.close();
      UI.success('工程 ' + slot + ' 已导出');
    } catch (error) { UI.error(error.message); }
    finally { submit.disabled = close.disabled = slots.disabled = setupOpen.disabled = false; }
  };
})();
