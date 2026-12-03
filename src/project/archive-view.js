/* Export all slots and restore projects from Studio or Yamaha backups. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, archive = window.SeqtrakProjectArchive, files = window.SeqtrakFiles;
  var button = $('backupProjects'), picker = $('archiveFile'), dialog = $('restoreDialog');
  var source = $('archiveSource'), target = $('archiveTarget'), original = $('restoreOriginal'), confirm = $('restoreConfirm');
  var recent = $('restoreRecent'), title = $('restoreTitle'), archiveName = $('archiveName');
  var saveImport = $('restoreSaveImport');
  var backupDialog = $('projectBackupDialog'), backupSlot = $('projectBackupSlot'), backupSubmit = $('projectBackupSubmit');
  var backupStatus = $('projectBackupStatus'), backupClose = $('projectBackupClose');
  var entries = [], fromRecovery = false, working = false;
  var emptyOption = function () { return new Option('选择工程', ''); };
  target.add(emptyOption());
  for (var slot = 1; slot <= 8; slot++) {
    target.add(new Option('工程 ' + slot, slot));
    backupSlot.add(new Option('工程 ' + slot, slot));
  }

  function recovery(mode, action) {
    return new Promise(function (resolve, reject) {
      var open = indexedDB.open('seqtrak-studio-recovery', 1);
      open.onupgradeneeded = function () { open.result.createObjectStore('projects'); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () {
        var db = open.result;
        var tx = db.transaction('projects', mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
        var request = action(tx.objectStore('projects'));
        tx.oncomplete = function () { db.close(); resolve(request.result); };
        tx.onabort = function () { db.close(); reject(tx.error || request.error); };
      };
    });
  }
  async function recoverySlots() {
    return (await recovery('readonly', function (store) { return store.getAllKeys(); })).filter(Number.isInteger);
  }
  async function recoveryFile(slot) {
    var file = await recovery('readonly', function (store) { return store.get(slot); });
    if (!file) throw new Error('找不到这份备份');
    return file;
  }
  function clearOriginal() {
    if (original.download) URL.revokeObjectURL(original.href);
    original.removeAttribute('href'); original.removeAttribute('download'); original.hidden = true;
  }
  function showRecoveryDownload() {
    clearOriginal();
    if (fromRecovery && source.value) {
      original.href = '#'; original.textContent = '下载备份'; original.hidden = false;
    }
  }
  function openRestore(projects, name, local) {
    entries = projects; fromRecovery = local;
    title.textContent = local ? '覆盖前备份' : '恢复工程';
    archiveName.textContent = name;
    archiveName.hidden = !name;
    source.replaceChildren(emptyOption());
    entries.forEach(function (item) { source.add(new Option('工程 ' + item.slot + (item.attachments ? ' · 含素材' : ''), item.slot)); });
    if (entries.length === 1) source.value = entries[0].slot;
    target.value = '';
    showRecoveryDownload();
    dialog.showModal();
  }
  function paint() {
    var active = M.playing || M.recording || M.recordPending || M.sampling;
    var reason = ST.connection.files().problem || (active ? '停播后可传输工程' : '');
    button.disabled = backupSubmit.disabled = working || !!M.busy || !!reason;
    button.title = reason || '下载一份或全部工程备份';
    backupClose.disabled = backupSlot.disabled = working;
    backupStatus.textContent = working ? '' : reason;
    $('importProject').disabled = recent.disabled = working || !!M.busy;
    source.disabled = target.disabled = $('restoreClose').disabled = saveImport.disabled = working;
    var entry = entries.find(function (slot) { return slot.slot === Number(source.value); });
    confirm.disabled = working || !!M.busy || !entry || !target.value || !!reason;
    $('restoreMessage').textContent = working ? '' : reason;
  }
  ST.on(function (event) {
    if (event.type === 'ports' || event.type === 'progress' || event.type === 'change') paint();
  });
  UI.downloadFile = function (file) {
    var link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 10000);
  };
  button.onclick = function () { backupDialog.showModal(); backupSlot.focus(); };
  backupClose.onclick = function () { backupDialog.close(); };
  backupDialog.oncancel = function (event) { if (working) event.preventDefault(); };
  $('projectBackupForm').onsubmit = async function (event) {
    event.preventDefault();
    var project = backupSlot.value === 'all' ? null : Number(backupSlot.value) - 1;
    working = true; paint();
    try {
      var result = await files.backup(project);
      UI.downloadFile(result.file);
      backupDialog.close();
      UI.success(project == null ? '已备份 8 个工程' : '已备份工程 ' + (project + 1));
    } catch (error) { UI.error(error.message); }
    finally { working = false; paint(); }
  };
  $('importProject').onclick = function () { picker.click(); };
  UI.openProjectRestore = async function (file, { offerDownload = false } = {}) {
    working = true; paint();
    try {
      openRestore(await archive.read(file), file.name, false);
      saveImport.hidden = !offerDownload;
      saveImport.onclick = offerDownload ? function () { UI.downloadFile(file); } : null;
    } catch (error) { UI.error(error.message); }
    finally {
      working = false; paint();
      if (dialog.open) (entries.length === 1 ? target : source).focus();
    }
  };
  picker.onchange = function () {
    var file = picker.files[0];
    if (!file) return;
    picker.value = '';
    UI.openProjectRestore(file);
  };
  var yamahaImport = $('importYamahaArchive'), yamahaFolder = $('yamahaArchiveFolder');
  yamahaImport.onclick = function () { yamahaFolder.click(); };
  yamahaFolder.onchange = async function () {
    var files = Array.from(yamahaFolder.files);
    if (!files.length) return;
    yamahaFolder.value = '';
    yamahaImport.disabled = true;
    yamahaImport.textContent = '读取备份…';
    try {
      await UI.openProjectRestore(await window.SeqtrakYamahaArchive.convert(files), { offerDownload: true });
    } catch (error) { UI.error(error.message); }
    finally { yamahaImport.disabled = false; yamahaImport.textContent = '导入 Yamaha 备份'; }
  };
  recent.onclick = async function () {
    working = true; paint();
    try {
      var slots = await recoverySlots();
      if (!slots.length) { recent.hidden = true; return; }
      openRestore(slots.map(function (slot) { return { slot: slot }; }), '', true);
    } catch (error) { UI.toast('无法读取覆盖前备份'); }
    finally { working = false; paint(); if (dialog.open) source.focus(); }
  };
  var checkpoint = $('projectCheckpoint');
  checkpoint.onclick = async function (event) {
    var project = M.project, key = 'checkpoint:' + project, saved;
    try { saved = await recovery('readonly', function (store) { return store.get(key); }); }
    catch (error) { UI.toast('无法读取试编快照'); return; }
    if (M.project !== project) return;
    var disabled = !ST.isDuplex() || !ST.hasCurrentProject() || !M.transportKnown || !!M.busy || M.playing || M.recording || M.recordPending || M.sampling;
    if (disabled && !saved) {
      UI.toast(!ST.isDuplex() ? '连接真机后可以暂存工程' : '工程同步完成并停播后可以暂存');
      return;
    }
    UI.arrangementEdit.openMenu(event, checkpoint, [
      { name: '在真机暂存…', disabled: disabled, run: async function () {
        if (!await UI.confirmAction({
          title: '暂存真机工程 ' + (project + 1) + '？',
          detail: '把当前工程留作恢复点，接下来可以照常编辑。若已有暂存，这次会替换它。切换工程或关机后，这份暂存会清除。',
          action: '在真机暂存'
        }) || M.project !== project) return;
        await UI.run('saveTemporaryProject').then(function (result) {
          if (result) UI.success('工程 ' + (result.project + 1) + ' 已暂存到真机');
        });
      } },
      { name: '恢复真机暂存…', disabled: disabled, run: async function () {
        if (!await UI.confirmAction({
          title: '恢复工程 ' + (project + 1) + ' 的真机暂存？',
          detail: '真机当前工程会回到最近一次暂存时的样子。暂存之后改过的音序、音色和编排可能被覆盖。要留住当前版本，可以先导出工程备份。',
          action: '恢复真机暂存'
        }) || M.project !== project) return;
        try {
          await ST.restoreTemporaryProject();
          UI.success('已恢复并读取真机暂存');
        } catch (error) { UI.error(error.message); }
      } },
      { name: '保存工程 ' + (project + 1) + ' 到 Studio', disabled: disabled, run: async function () {
        try {
          if (!ST.hasCurrentProject() || project !== M.project) throw new Error('请先同步当前工程');
          if (ST.pendingWrites()) throw new Error('请先写入音序中的草稿，再保存真机快照');
          if (saved && !await UI.confirmAction({
            title: '替换工程 ' + (project + 1) + ' 的试编快照？',
            detail: 'Studio 中保存的上一份快照会换成真机当前工程的副本。当前真机工程会保持原样。',
            action: '替换试编快照'
          })) return;
          if (M.project !== project) throw new Error('工程已切换，请重新选择快照');
          var { file } = await files.backup(project);
          await recovery('readwrite', function (store) { return store.put(file, key); });
          UI.success('已保存工程 ' + (project + 1) + ' 的试编快照');
        } catch (error) { UI.error(error.message); }
      } },
      { name: '恢复 Studio 快照…', disabled: !saved, run: async function () {
        await UI.openProjectRestore(saved, { offerDownload: true });
        if (dialog.open) { target.value = String(project + 1); paint(); }
      } }
    ], function () { checkpoint.focus(); }, '工程暂存与快照');
  };
  source.onchange = function () {
    if (fromRecovery) showRecoveryDownload();
    paint();
  };
  target.onchange = paint;
  original.onclick = async function (e) {
    if (!fromRecovery || original.download) return;
    e.preventDefault();
    try { UI.downloadFile(await recoveryFile(Number(source.value))); }
    catch (error) { UI.error(error.message); }
  };
  $('restoreClose').onclick = function () { dialog.close(); };
  dialog.oncancel = function (e) { if (working) e.preventDefault(); };
  dialog.onclose = function () {
    entries = [];
    saveImport.hidden = true; saveImport.onclick = null;
    clearOriginal();
  };
  confirm.onclick = async function () {
    var entry = entries.find(function (slot) { return slot.slot === Number(source.value); });
    var destination = Number(target.value);
    if (!await UI.confirmAction({
      title: '用备份覆盖真机工程 ' + destination + '？',
      detail: '备份里的工程 ' + entry.slot + ' 将替换真机第 ' + destination +
        ' 槽的完整工程，包括音序、音色设置和编排。Studio 会先备份目标槽。备份所需的素材也可能随工程导入。',
      action: '备份并恢复'
    })) return;
    var backupSaved = false;
    working = true; paint();
    try {
      if (fromRecovery) [entry] = await archive.read(await recoveryFile(entry.slot));
      await files.restore(entry, destination, async function (frames) {
        var before = await archive.encode([{ slot: destination, frames: frames }]);
        clearOriginal();
        original.textContent = '下载覆盖前的工程';
        original.href = URL.createObjectURL(before); original.download = before.name; original.hidden = false;
        try { await recovery('readwrite', function (store) { return store.put(before, destination); }); }
        catch (_) { throw new Error('无法保存覆盖前备份，工程未覆盖。可以先下载原工程。'); }
        backupSaved = true;
        recent.hidden = false;
        original.click();
      });
      dialog.close();
      UI.success('工程 ' + destination + ' 已恢复并读回');
    } catch (error) {
      UI.error(error.message + (backupSaved ? '。可从「覆盖前备份」恢复。' : ''));
    }
    finally { working = false; paint(); }
  };
  recoverySlots().then(function (slots) { if (slots.length) recent.hidden = false; }, function () {});
  paint();
})();
