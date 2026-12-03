/* The same two-bar phrase plays against two sets of local factory previews. */
(function () {
  'use strict';

  const UI = window.UI, $ = UI.$, audition = window.SeqtrakLibraryAudition;
  const dialog = $('paletteComparison'), play = $('playPalette'), status = $('paletteStatus');
  const choices = Array.from($('paletteChoices').querySelectorAll('button'));
  const parts = ['底鼓', '军鼓', '低音', '铺底'];
  const voices = [[8, 176, 943, 1305], [21, 143, 933, 1315]].map(numbers => numbers.map(number =>
    window.SeqtrakLibrary.rows().find(asset => asset.key === 'sound:' + number)
  ));
  const events = [
    ...[0, 6, 8, 14, 16, 22, 24, 30].map(step => ({ voice: 0, step, pitch: 0, duration: 3.5, level: .30 })),
    ...[4, 12, 20, 28].map(step => ({ voice: 1, step, pitch: 0, duration: 3.5, level: .25 })),
    ...[[0, 0], [6, 7], [8, 0], [14, 10], [16, -4], [22, 3], [24, -4], [30, 7]]
      .map(([step, pitch]) => ({ voice: 2, step, pitch, duration: step % 8 ? 2 : 4, level: .20 })),
    ...[[0, 0], [16, -4]].map(([step, pitch]) => ({ voice: 3, step, pitch, duration: 15.5, level: .16 }))
  ];
  const description = '同一段两小节 · 108 BPM · 电脑试听';
  let choice = 0, version = 0, playing = false, opener;

  function paint() {
    choices.forEach((button, index) => {
      const selected = index === choice;
      button.classList.toggle('on', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    play.textContent = playing ? '停止试听' : '试听 ' + 'AB'[choice];
  }
  function select(index) {
    choice = index;
    $('paletteVoices').replaceChildren(...voices[choice].map((asset, index) => {
      const title = UI.h('dt'), name = UI.h('dd');
      title.textContent = parts[index];
      name.textContent = asset.name;
      const row = UI.h('div');
      row.append(title, name);
      return row;
    }));
    paint();
  }
  function stop() {
    if (playing) audition.stop();
    version++; playing = false;
  }
  async function start() {
    const token = ++version;
    playing = true; paint();
    status.textContent = description;
    try { await audition.playReference(voices[choice], events, 108); }
    catch (error) { if (token === version) status.textContent = error.message; }
    finally { if (token === version) { playing = false; paint(); } }
  }
  choices.forEach((button, index) => {
    button.onclick = function () {
      if (choice === index) return;
      const restart = playing;
      stop(); select(index);
      status.textContent = description;
      if (restart) start();
    };
  });
  play.onclick = function () {
    if (playing) { stop(); paint(); }
    else start();
  };
  dialog.addEventListener('close', function () {
    stop();
    opener?.focus({ preventScroll: true });
  });
  UI.openPaletteComparison = function (trigger) {
    opener = trigger;
    select(0); status.textContent = description;
    dialog.showModal(); play.focus();
  };
})();
