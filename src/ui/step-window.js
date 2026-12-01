/* The confirmed 16-key window follows SEQTRAK independently of editor focus. */
(function () {
  'use strict';
  const { ST, UI } = window;
  const STEPS = 16;

  UI.createStepWindow = function ({ grid, scroller, getView, setView }) {
    const jump = UI.h('button', { type: 'button', class: 'btn ghost step-window-jump', hidden: '' });
    let pending = null;

    jump.onclick = function () {
      const current = ST.stepWindow();
      if (!current) return;
      const { track, page } = current;
      if (page * STEPS >= getView()) setView([16, 32, 64, 128].find(size => page * STEPS < size));
      const target = grid.querySelector(`.step-window-target[data-track="${track}"][data-page="${page}"]`);
      if (!target) return;
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const trackEdge = target.closest('.grow').firstElementChild.getBoundingClientRect().right;
      scroller.scrollLeft += target.getBoundingClientRect().left - trackEdge;
      target.focus({ preventScroll: true });
    };

    function paint() {
      const current = ST.stepWindow();
      const { mode, panelInputMode, sampling } = ST.model;
      const hasRail = !!current || ST.isDuplex() && mode === 0 && panelInputMode !== 'keyboard' && !sampling;
      grid.classList.toggle('has-step-windows', hasRail);
      grid.classList.toggle('step-window-unconfirmed', !current);
      jump.hidden = !hasRail;
      jump.disabled = !current;
      if (current) {
        const start = current.page * STEPS + 1, end = Math.min(current.length, start + STEPS - 1);
        jump.textContent = `真机 ${start}–${end}`;
        jump.title = `滚动网格到真机正在显示的位置。${ST.TRACKS[current.track].name} ${UI.PAT[current.pattern]} · 第 ${start}–${end} 格`;
      }
      grid.querySelectorAll('.step-window-target').forEach(function (target) {
        const { track, pattern, page } = target.dataset;
        const active = current?.track === Number(track) && current.pattern === Number(pattern) && current.page === Number(page);
        target.setAttribute('aria-pressed', String(active));
        target.disabled = ST.model.busy || pending !== null && pending !== target.dataset.window;
        target.classList.toggle('pending', pending === target.dataset.window && !active);
      });
    }

    function appendRail(cells, track, pattern, length) {
      const rail = UI.h('div', { class: 'step-window-rail' });
      const count = Math.ceil(Math.min(length, getView()) / STEPS);
      for (let page = 0; page < count; page++) {
        const start = page * STEPS + 1, end = Math.min(length, start + STEPS - 1);
        const label = `在真机显示 ${ST.TRACKS[track].name} ${UI.PAT[pattern]} · ${start}–${end}`;
        const key = `${track}:${pattern}:${page}`;
        const target = UI.h('button', { type: 'button', class: 'step-window-target', title: label, 'aria-label': label,
          'data-track': track, 'data-pattern': pattern, 'data-page': page, 'data-window': key });
        target.onclick = async function () {
          if (pending || target.getAttribute('aria-pressed') === 'true') return;
          pending = key;
          paint();
          try {
            await ST.showStepWindow({ track, pattern, page });
          } catch (error) {
            UI.error(error.message);
          } finally {
            pending = null;
            paint();
          }
        };
        rail.appendChild(target);
      }
      cells.appendChild(rail);
    }

    return { jump, paint, appendRail };
  };
})();
