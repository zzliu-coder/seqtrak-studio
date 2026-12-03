(function () {
  'use strict';
  if (!window.SeqtrakWifi) return;
  const UI = window.UI, link = window.ST.connection, profiles = window.SeqtrakWifiProfiles, $ = UI.$;
  const dialog = $('wifiSetupDialog'), form = $('wifiSetupForm'), close = $('wifiSetupClose'), submit = $('wifiSetupSubmit');
  const list = $('wifiNearbyNetwork'), name = $('wifiSetupName'), password = $('wifiSetupKey');
  const change = $('wifiChangeKey'), rescan = $('wifiRescan');
  let saved, scan, machine, choice, editingPassword, joining, userPicked, session = 0, onClose;
  rescan.hidden = !link.canScan;

  function network() { return choice || name.value; }

  function fields() {
    const ssid = network(), stored = ssid && (saved.includes(ssid) || ssid === machine);
    const supported = !ssid || link.supportsWifiName(ssid);
    const canReuse = stored && (supported || ssid === machine);
    const incompatible = !supported && !(canReuse && !editingPassword);
    $('wifiSetupNameRow').hidden = !!choice;
    name.required = !choice;
    $('wifiPasswordRow').hidden = incompatible || !!(canReuse && !editingPassword);
    password.required = !$('wifiPasswordRow').hidden;
    change.hidden = !stored || editingPassword || !supported;
    $('wifiSetupStatus').textContent = incompatible ? '请选用英文、数字或半角符号组成的 2.4 GHz 网络名。' : '';
    submit.disabled = joining || !ssid || incompatible;
  }

  function draw() {
    const available = new Map(scan.networks.map(item => [item.name, item]));
    const current = scan.networks.find(item => item.current)?.name;
    const names = [...new Set([current, ...available.keys(), ...saved, machine, userPicked && choice].filter(Boolean))];
    if (!userPicked) choice = current || names[0] || '';
    const focused = list.contains(document.activeElement);
    list.replaceChildren();
    for (const ssid of [...names, '']) {
      const item = available.get(ssid);
      const row = document.createElement('label'), radio = document.createElement('input'), text = document.createElement('span');
      radio.type = 'radio'; radio.name = 'network'; radio.value = ssid; radio.checked = choice === ssid;
      text.textContent = ssid || '其他网络…';
      row.append(radio, text);
      const onMac = ssid && ssid === (scan.currentNetwork || current);
      const onMachine = ssid && ssid === machine && link.wifi?.reachable;
      const source = onMac && onMachine ? 'Mac 与真机当前网络' :
        [onMac && 'Mac 当前', onMachine ? '真机当前' : ssid && ssid === machine && '真机上次使用'].filter(Boolean).join(' · ');
      if (source) {
        const tag = document.createElement('small');
        tag.textContent = source; row.append(tag);
      }
      if (item?.rssi < 0) {
        const bars = document.createElement('span');
        bars.className = 'wifi-bars';
        const level = item.rssi >= -60 ? 3 : item.rssi >= -75 ? 2 : 1;
        bars.title = 'Mac 测得 ' + item.rssi + ' dBm';
        bars.setAttribute('role', 'img'); bars.setAttribute('aria-label', bars.title);
        for (let i = 0; i < 3; i++) { const bar = document.createElement('i'); if (i < level) bar.className = 'lit'; bars.append(bar); }
        row.append(bars);
      }
      list.append(row);
    }
    $('wifiNearbyRow').hidden = !names.length;
    if (focused) list.querySelector(':checked')?.focus({ preventScroll: true });
    fields();
  }

  list.onchange = event => {
    userPicked = true; choice = event.target.value;
    password.value = ''; editingPassword = false;
    fields();
    if (!choice) name.focus();
  };
  password.oninput = () => { userPicked = true; };
  name.oninput = () => { userPicked = true; password.value = ''; editingPassword = false; fields(); };
  change.onclick = () => { userPicked = true; editingPassword = true; fields(); submit.focus(); };
  // A paste from the network list also works without entering macOS secure text input.
  dialog.onpaste = event => {
    if (joining || !password.required || event.target === name || event.target === password) return;
    const text = event.clipboardData.getData('text/plain');
    if (text) {
      event.preventDefault();
      userPicked = true;
      password.value = text;
    }
  };

  async function scanNetworks(ask) {
    const current = session;
    rescan.disabled = true; rescan.textContent = '扫描中…';
    try {
      const result = await link.scanWifi(ask);
      if (current !== session) return;
      scan = result;
      draw();
      $('wifiScanStatus').textContent = { permission: '允许定位后可扫描附近网络。', denied: 'Mac 未开放网络扫描。',
        unavailable: '暂时无法扫描。' }[scan.state] || '';
    } catch (_) {
      if (current === session) $('wifiScanStatus').textContent = '暂时无法扫描。';
    } finally { if (current === session) { rescan.disabled = joining; rescan.textContent = '扫描'; } }
  }

  UI.openWifiSetup = async function (after, state) {
    const current = ++session;
    onClose = after;
    saved = []; scan = { networks: [] }; machine = state?.network;
    choice = undefined; editingPassword = joining = userPicked = false;
    name.value = password.value = '';
    $('wifiScanStatus').textContent = '';
    // Keep the password field out of initial autofocus, including while the list loads.
    rescan.disabled = true;
    list.replaceChildren(); $('wifiNearbyRow').hidden = true;
    $('wifiPasswordRow').hidden = change.hidden = true;
    name.required = password.required = false;
    $('wifiSetupNameRow').hidden = true; $('wifiSetupStatus').textContent = '';
    submit.disabled = true;
    dialog.showModal(); close.focus();
    const loaded = await profiles.names().catch(() => []);
    if (current !== session) return;
    saved = loaded;
    draw();
    if (link.canScan) await scanNetworks(false);
  };
  rescan.onclick = () => scanNetworks(true);
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (joining) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog.open) return;
    ++session; password.value = '';
    onClose?.();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const ssid = network(), entered = password.required ? password.value : '';
    joining = true;
    list.parentElement.disabled = name.disabled = password.disabled = change.disabled = close.disabled = submit.disabled = rescan.disabled = true;
    try {
      await link.joinWifi(ssid, entered);
      dialog.close();
    } catch (error) { UI.error(error.message); }
    finally {
      joining = false; password.value = '';
      list.parentElement.disabled = name.disabled = password.disabled = change.disabled = close.disabled = rescan.disabled = false;
      fields();
    }
  };
})();
