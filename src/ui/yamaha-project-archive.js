/* Load official backup folders in the normal project restore dialog. */
(function () {
  'use strict';
  var UI = window.UI, button = UI.$('importYamahaArchive'), folder = UI.$('yamahaArchiveFolder');
  button.onclick = function () { folder.click(); };
  folder.onchange = async function () {
    var files = Array.from(folder.files);
    if (!files.length) return;
    folder.value = '';
    button.disabled = true;
    button.textContent = '读取备份…';
    try {
      await UI.openProjectRestore(await window.SeqtrakYamahaArchive.convert(files), { offerDownload: true });
    } catch (error) { UI.error(error.message); }
    finally { button.disabled = false; button.textContent = '导入 Yamaha 备份'; }
  };
})();
