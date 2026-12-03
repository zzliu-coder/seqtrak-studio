/* Restore the last workspace and connect after all views are ready to receive device state. */
(function () {
  'use strict';
  var UI = window.UI, ST = window.ST;
  var tab = 'machine';
  try {
    tab = localStorage.getItem('seqtrak-studio-tab') || 'machine';
  } catch (_) {}
  UI.showTab(['seq', 'library'].includes(tab) ? tab : 'machine');
  var controls = document.querySelectorAll('[data-machine-panel]');
  controls.forEach(function (button) {
    button.onclick = function () {
      var opening = button.getAttribute('aria-expanded') === 'false';
      controls.forEach(function (control) {
        var open = opening && control === button;
        control.setAttribute('aria-expanded', String(open));
        UI.$(control.dataset.machinePanel).hidden = !open;
      });
    };
  });

  var desktopVersion = navigator.userAgent.match(/\bSEQTRAKStudio\/([^\s]+)/i)?.[1];
  if (desktopVersion) {
    var version = UI.$('studioVersion');
    version.textContent = 'v' + desktopVersion;
    version.hidden = false;
  }
  if (new URLSearchParams(location.search).has('nomidi') || !ST.hasMidiAPI()) return;
  if (desktopVersion && /\bElectron\//i.test(navigator.userAgent)) {
    ST.connection.connectDevice().catch(error => UI.error('无法自动连接设备 · ' + error.message));
  } else {
    // A regular browser may still need the user to grant MIDI access from the connection panel.
    navigator.permissions?.query({ name: 'midi', sysex: true }).then(function (permission) {
      if (permission.state === 'granted') return ST.connection.connectDevice();
    }).catch(function () {});
  }
})();
