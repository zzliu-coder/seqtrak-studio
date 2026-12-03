/* Subscribe before sending. A missing reply can repeat the slot query,
   never the command that selects a different project. */
'use strict';

window.createSeqtrakParameters = function ({ needDuplex, on, req, tx }) {
  function waitForParameter(address, send, matches, timeout, message, pollMs) {
    needDuplex();
    return new Promise(function (resolve, reject) {
      let poll;
      function finish() {
        clearTimeout(timer);
        clearTimeout(poll);
        unsubscribe();
      }
      var unsubscribe = on(function (event) {
        if (event.type === 'change' && event.what === 'connection') {
          finish(); reject(new Error('连接已切换，原操作已中止'));
        } else if (event.kind === 'param' && address.every((byte, i) => event.addr[i] === byte) &&
                   (!matches || matches(event.data))) {
          finish(); resolve(event.data);
        }
      });
      var timer = setTimeout(function () {
        finish();
        var error = new Error(message);
        if (!matches) error.code = 'MIDI_STATE_TIMEOUT';
        reject(error);
      }, timeout);
      if (pollMs) poll = setTimeout(function query() {
        poll = setTimeout(query, pollMs);
        req(address);
      }, pollMs);
      send();
    });
  }
  function readParam(address) {
    return waitForParameter(address, () => req(address), null, 1200, '未收到真机状态');
  }
  function panelCommand(send, address, matches) {
    return waitForParameter(address, send, matches, 2800, '未收到真机的操作确认');
  }

  const projectNumber = [1, 0x10, 0x15];
  function confirmProject(send, matches, message) {
    return waitForParameter(projectNumber, send,
      data => data.length === 1 && data[0] < 8 && matches(data[0]), 6000, message, 300);
  }
  function readCurrentProject() {
    return confirmProject(() => req(projectNumber), () => true, '未收到工程编号，请重新连接设备');
  }
  function selectDeviceProject(project) {
    return confirmProject(() => {
      tx([0xB0, 0, 64]); tx([0xB0, 32, 0]); tx([0xC0, project]);
    }, slot => slot === project, '未收到工程 ' + (project + 1) + ' 的切换确认');
  }
  return { readParam, panelCommand, projectNumber, readCurrentProject, selectDeviceProject };
};
