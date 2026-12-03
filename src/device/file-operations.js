/* Studio and MCP run the same file workflows. Each operation pins its adapter once. */
(function () {
  'use strict';
  var ST = window.ST, archive = window.SeqtrakProjectArchive, catalog = window.SeqtrakContentCatalog;
  var midiFiles = {
    async backup(slots) {
      var frames = await ST.backupProjects({ project: slots.length === 1 ? slots[0] - 1 : null });
      return archive.encode(frames.map((blocks, index) => ({ slot: slots[index], frames: blocks })));
    },
    importFile: async function (file, sample, route) {
      var bytes = new Uint8Array(await file.arrayBuffer());
      assertRoute(route);
      return ST.importAssetOverMidi(bytes, file.name, sample);
    },
    exportFile: async function (asset) {
      var frames = await ST[asset.kind === 'sample' ? 'exportElement' : 'exportSound'](asset);
      return catalog.assetFile(frames, asset);
    }
  };
  function assertRoute(route) {
    if (route.problem) throw new Error(route.problem);
    if (route.session !== ST.connection.session) throw new Error('连接已切换，请重新发起文件操作');
  }
  function adapter(route) {
    assertRoute(route);
    return route.wifi || midiFiles;
  }

  window.SeqtrakFiles = {
    backup: async function (project, route = ST.connection.files()) {
      var projects = project == null ? [1, 2, 3, 4, 5, 6, 7, 8] : [project + 1];
      return { file: await adapter(route).backup(projects), projects, transport: route.kind };
    },
    restore: async function (entry, destination, onBackup, route = ST.connection.files()) {
      var files = adapter(route), image = archive.image(entry);
      var result = await ST.restoreArchivedProject({
        project: destination - 1, image, onBackup,
        overWifi: files.restore && ((save, connect) => files.restore(destination, entry.slot, image, save, connect)),
        readBackOverWifi: files.readProject && (() => files.readProject(destination))
      });
      return { ...result, transport: route.kind };
    },
    importAsset: async function (file, sample, route = ST.connection.files()) {
      var files = adapter(route), result;
      try { result = await files.importFile(file, sample, route); }
      finally { window.SeqtrakLibrary.invalidate(sample ? result : undefined); }
      return { ...result, transport: route.kind };
    },
    exportAsset: async function (asset, route = ST.connection.files()) {
      return { file: await adapter(route).exportFile(asset), transport: route.kind };
    }
  };
})();
