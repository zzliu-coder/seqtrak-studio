/* Restore the last workspace and migrate the old guide tab. */
(function () {
  'use strict';
  var tab = 'machine';
  try {
    tab = localStorage.getItem('seqtrak-studio-tab') || 'machine';
  } catch (_) {}
  window.UI.showTab(['seq', 'library'].includes(tab) ? tab : 'machine');
  var controls = document.querySelectorAll('[data-machine-panel]');
  controls.forEach(function (button) {
    button.onclick = function () {
      var opening = button.getAttribute('aria-expanded') === 'false';
      controls.forEach(function (control) {
        var open = opening && control === button;
        control.setAttribute('aria-expanded', String(open));
        window.UI.$(control.dataset.machinePanel).hidden = !open;
      });
    };
  });
})();
