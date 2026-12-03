/* One connection policy for startup, the header, and the Wi-Fi picker. */
(function () {
  'use strict';
  const ST = window.ST, link = ST.connection, profiles = window.SeqtrakWifiProfiles;
  const canScan = !!document.querySelector('meta[name="seqtrak-local-wifi-scan"]');
  let inspection, task, autoRequested = false, attemptedSession;
  const idle = () => !ST.model.playing && !ST.model.recording && !ST.model.recordPending && !ST.model.sampling && !ST.model.busy;
  function publish(state) {
    link.wifi = state;
    window.dispatchEvent(new Event('studio-wifi-state'));
    return state;
  }

  async function scanWifi(ask = false) {
    if (!canScan) return { state: 'unavailable', networks: [] };
    const result = await fetch('/devices/wifi/scan' + (ask ? '?access=ask' : ''), { method: 'POST' });
    if (!result.ok) return { state: 'unavailable', networks: [] };
    return result.json();
  }

  async function verify(state, session) {
    const reachable = !!state.address && state.radioOn !== false && await window.SeqtrakWifi.isReachable(state.address);
    if (session !== link.session) throw new Error('设备连接已切换');
    return publish({ ...state, reachable });
  }

  function inspectWifi() {
    if (!inspection) {
      const session = link.session;
      inspection = ST.readWifiConnection().then(state => verify(state, session)).catch(error => {
        if (session === link.session) publish(null);
        throw error;
      }).finally(() => { if (session === link.session) inspection = null; });
    }
    return inspection;
  }

  // Only the machine can reuse its credentials. Any other SSID needs a local profile or a new password.
  async function join(network, entered, session) {
    const reuse = !entered && network === link.wifi?.network;
    const password = reuse ? null : entered || await profiles.password(network);
    if (session !== link.session) throw new Error('设备连接已切换');
    if (link.wifi?.reachable) publish({ ...link.wifi, reachable: false });
    const state = reuse ? await ST.reconnectWifi() : await ST.configureWifi(network, password);
    const checked = await verify(state, session);
    if (!checked.reachable) throw new Error(network + ' · 电脑未连通真机的文件传输');
    await profiles.remember(network, entered).catch(() => {
      if (entered) throw new Error('Wi-Fi 已连接，但未能记住密码');
    });
    return 'ready';
  }

  function runWifi(operation) {
    if (task) return task;
    const session = link.session;
    task = operation(session).finally(() => {
      if (session === link.session) {
        task = null;
        window.dispatchEvent(new Event('studio-wifi-state'));
      }
    });
    window.dispatchEvent(new Event('studio-wifi-state'));
    return task;
  }

  function ensureWifi() {
    return runWifi(async session => {
      const state = await inspectWifi();
      if (state.reachable) return 'ready';
      if (!ST.model.transportKnown || !idle()) return 'deferred';
      const scan = await scanWifi().catch(() => ({ state: 'unavailable', networks: [] }));
      const current = scan.networks.find(item => item.current)?.name;
      const remembered = await profiles.names().catch(() => []);
      let target;
      if (current) {
        if (current === state.network || link.supportsWifiName(current) && remembered.includes(current)) target = current;
      } else if (state.network && (!canScan || scan.state === 'ok' && scan.networks.some(item => item.name === state.network))) {
        target = state.network;
      }
      if (session !== link.session) throw new Error('设备连接已切换');
      if (!target) return 'setup';
      if (!idle()) return 'deferred';
      return join(target, '', session);
    });
  }

  // Give a newly bound port time to report the transport before starting the radio.
  function automaticWifi() {
    if (!autoRequested || attemptedSession === link.session || !link.capabilities().wifiSetup ||
        !window.SeqtrakWifi?.discover || !ST.model.transportKnown || !idle()) return;
    attemptedSession = link.session;
    const session = link.session;
    ensureWifi().then(result => {
      if (session === link.session && result === 'deferred') attemptedSession = undefined;
    }).catch(() => {}); // Startup leaves MIDI usable. Explicit connect reports the error.
  }

  async function connectDevice(interactive = false, requestPair) {
    autoRequested = true;
    let ports = await ST.connect();
    if (!window.SeqtrakMidiPorts.preferred(ports)) {
      if (!requestPair) return 'pair';
      if (!idle()) return 'deferred';
      ports = await requestPair();
      if (!ports) return 'cancelled';
    }
    if (idle()) {
      const best = window.SeqtrakMidiPorts.preferred(ports);
      if (best && (ports.inId !== best.input.id || ports.outId !== best.output.id)) ST.bind(best.output.id, best.input.id);
    }
    const kind = link.capabilities().midi;
    if (kind !== 'usb' && kind !== 'bluetooth') return 'deferred';
    if (kind !== 'bluetooth' || !window.SeqtrakWifi?.discover) return 'ready';
    if (!interactive) { automaticWifi(); return 'deferred'; }
    if (!idle()) return 'deferred';
    const session = link.session;
    if (!ST.model.transportKnown) {
      await new Promise(resolve => {
        const unsubscribe = ST.on(() => {
          if (session !== link.session || ST.model.transportKnown) finish();
        });
        const timer = setTimeout(finish, 4000);
        function finish() { clearTimeout(timer); unsubscribe(); resolve(); }
      });
    }
    if (session !== link.session || !idle()) return 'deferred';
    if (!ST.model.transportKnown) throw new Error('已连接蓝牙，尚未收到真机的播放状态');
    attemptedSession = session;
    return ensureWifi();
  }

  Object.assign(link, { connectDevice, inspectWifi, ensureWifi, scanWifi, canScan, wifi: null,
    async joinWifi(network, password) {
      const session = link.session;
      if (task) await task.catch(() => {});
      if (session !== link.session) throw new Error('设备连接已切换');
      return runWifi(() => join(network, password, session));
    } });
  Object.defineProperty(link, 'connectingWifi', { get: () => !!task });
  ST.on(event => {
    if (event.what === 'connection') {
      inspection = task = null;
      attemptedSession = undefined;
      publish(null);
    }
    if (event.type === 'change' || event.type === 'progress' && event.frac >= 1) automaticWifi();
  });
})();
