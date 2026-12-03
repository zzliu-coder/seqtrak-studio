/* The instrument's Wi-Fi radio and file-transfer session share a MIDI connection.
   Keep the same command queue as other Studio operations. */
'use strict';

window.createSeqtrakWifiSession = function ({ connection, model, needDuplex, queue, param, readParam, sleep, transfer }) {

  function wifiParam(session, addr, value) {
    if (session !== connection.session) throw new Error('设备连接已切换');
    param(addr, value, true);
  }

  async function startWifiClient(session) {
    wifiParam(session, [0, 0, 0x16], [1]);
    await sleep(900);
    wifiParam(session, [0, 0x60, 1], [1]);
    await sleep(900);
    wifiParam(session, [0, 0x61, 2], [1]);
    await sleep(3400);
  }

  async function readWifiAddress(mode) {
    if (mode === undefined) mode = (await readParam([0, 0x60, 0]))[0];
    var address = await readParam([0, mode === 1 ? 0x62 : 0x61, 0x70]);
    return String.fromCharCode.apply(null, address).split('\0', 1)[0];
  }

  async function readWifiConnection() {
    var mode = (await readParam([0, 0x60, 0]))[0];
    if (mode !== 0) return { network: '', address: '' };
    var name = await readParam([0, 0x61, 0x10]);
    var network = String.fromCharCode.apply(null, name).split('\0', 1)[0];
    var radioOn = (await readParam([0, 0, 0x16]))[0] === 1;
    var address = radioOn ? await readWifiAddress(0) : '';
    return { network: network, address: address === '0.0.0.0' ? '' : address, radioOn: radioOn };
  }

  async function readContentFlags() {
    var dataTransfer = await readParam([1, 0x10, 0x2F]);
    var contentMode = await readParam([1, 0x10, 0x01]);
    return [dataTransfer[0], contentMode[0]];
  }

  async function startSavedWifiClient(radioOn, session = connection.session) {
    if ((await readContentFlags()).includes(1)) throw new Error('真机正在传输，请在传输结束后重试');
    if (radioOn) {
      wifiParam(session, [0, 0x61, 2], [0]);
      await sleep(240);
    }
    await startWifiClient(session);
  }

  async function withWifiContent(operation) {
    var radioOn = (await readParam([0, 0, 0x16]))[0] !== 0;
    var canStartWifi = connection.capabilities().wifiSetup;
    var discover = canStartWifi && window.SeqtrakWifi?.discover;
    var mode = discover || (!radioOn && canStartWifi) ? (await readParam([0, 0x60, 0]))[0] : null;
    var address = radioOn && discover ? await readWifiAddress(mode) : null;
    if (!radioOn || address === '' || address === '0.0.0.0') {
      if (!canStartWifi) throw new Error('Wi-Fi 尚未开启。请选择 SEQTRAK 的蓝牙 MIDI 端口以恢复已保存的连接');
      if (mode !== 0) throw new Error('请先连接 SEQTRAK 的 Wi-Fi 热点');
      await startSavedWifiClient(radioOn);
    }
    return transfer.withContent(operation, async function () {
      try {
        return (await readContentFlags()).every(function (flag) { return flag === 1; });
      } catch (error) {
        // A missing mode reply can occur just after the preceding Wi-Fi transfer.
        if (error.code === 'MIDI_STATE_TIMEOUT') return false;
        throw error;
      }
    });
  }

  function requireWifiSetup() {
    needDuplex();
    if (model.busy || model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请在停播且传输完成后连接 Wi-Fi');
    if (!connection.capabilities().wifiSetup) throw new Error('请先选中 SEQTRAK 的蓝牙 MIDI 输入和输出');
  }

  function configureWifi(network, password) {
    if (!connection.supportsWifiName(network) || !/^[\x20-\x7e]{8,63}$/.test(password)) {
      throw new Error('请使用 2.4 GHz WPA/WPA2 网络。网络名限 32 个英数或半角符号，密码为 8–63 位');
    }
    var session = connection.session;
    var ssid = Array.from(new TextEncoder().encode(network.padEnd(32, '\0')));
    var key = Array.from(new TextEncoder().encode(password.padEnd(64, '\0')));
    return queue(async function () {
      requireWifiSetup();
      var settings = [
        [[0, 0x61, 2], [0]],
        [[0, 0x60, 1], [0]],
        [[0, 0, 0x16], [0]],
        [[0, 0x60, 0], [0]], // Client mode
        [[0, 0x61, 0], [4]], // WPA/WPA2 in the Yamaha desktop companion
        [[0, 0x61, 0x10], ssid],
        [[0, 0x61, 0x30], key]
      ];
      for (var [address, value] of settings) {
        wifiParam(session, address, value);
        await sleep(240);
      }
      key.fill(0);
      var saved = await readParam([0, 0x61, 0x10]);
      if (saved.length !== ssid.length || !saved.every(function (value, index) { return ssid[index] === value; })) {
        throw new Error('真机未保存 Wi-Fi 网络名');
      }
      await startWifiClient(session);
      var address = await readWifiAddress(0);
      if (address === '' || address === '0.0.0.0') {
        throw new Error('真机还没从「' + network + '」取得 IP 地址。请核对密码和路由器的 2.4 GHz 设置');
      }
      return { network, address, radioOn: true };
    });
  }

  function reconnectWifi() {
    var session = connection.session;
    return queue(async function () {
      requireWifiSetup();
      var saved = await readWifiConnection();
      if (!saved.network) throw new Error('真机还没有保存 Wi-Fi 网络');
      await startSavedWifiClient(saved.radioOn, session);
      var address = await readWifiAddress(0);
      return { network: saved.network, radioOn: true, address: address === '0.0.0.0' ? '' : address };
    });
  }

  async function readWifiStatus() {
    if (connection.inspectWifi && window.SeqtrakWifi?.discover) {
      var state = await connection.inspectWifi();
      return { ...state, connected: state.reachable };
    }
    var {network, address} = await readWifiConnection();
    return address ? { network: network, address: address } : null;
  }

  return { withWifiContent, configureWifi, readWifiAddress, readWifiConnection, reconnectWifi, readWifiStatus };
};
