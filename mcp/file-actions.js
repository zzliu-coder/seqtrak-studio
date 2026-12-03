/* Browser side of the MCP file commands. Device transfers use the normal Studio API. */
(function () {
  'use strict';
  var ST = window.ST, archive = window.SeqtrakProjectArchive, deviceFiles = window.SeqtrakFiles;
  var validateSampleTarget = function (project) {
    var model = ST.model;
    if (model.playing || model.recording || model.recordPending || model.sampling || model.busy) {
      return 'Stop playback, recording and sampling and wait for Studio to finish syncing.';
    }
    if (project != null && (!ST.hasCurrentProject() || model.project !== project)) {
      return 'Select project ' + (project + 1) + ' before assigning samples.';
    }
  };
  var commands = {
    backupArchive: async function (args, files, route) {
      var { file, projects, transport } = await deviceFiles.backup(args.project, route);
      await files.save(file);
      return { projects: projects, transport: transport };
    },
    restoreArchive: async function (args, files, route) {
      var entries = await archive.read(await files.read());
      var entry = args.source == null && entries.length === 1 ? entries[0] : entries.find(function (row) { return row.slot === args.source; });
      if (!entry) throw new Error('Choose a source_project from the archive: ' + entries.map(function (row) { return row.slot; }).join(', '));
      var result = await deviceFiles.restore(entry, args.project + 1, async function (frames) {
        await files.save(await archive.encode([{ slot: args.project + 1, frames: frames }]));
      }, route);
      return { project: result.project + 1, sourceProject: entry.slot, verified: true, transport: result.transport };
    },
    importAssetFile: async function (args, files, route) {
      var input = await files.read();
      if (args.project != null) {
        var blocked = validateSampleTarget(args.project);
        if (blocked) return { blocked: blocked };
      }
      return deviceFiles.importAsset(new File([input], args.name), args.kind === 'sample', route);
    },
    readSamplePackStorage: async function (args) {
      var blocked = validateSampleTarget(args.project);
      if (blocked) return { blocked: blocked };
      var transport = ST.connection.capabilities().midi;
      return { ...await ST.readSampleStorage(), transport: transport };
    },
    assignSampleFile: async function (args) {
      var blocked = validateSampleTarget(args.project);
      if (blocked) return { blocked: blocked };
      var transport = ST.connection.capabilities().midi;
      return { ...await ST.assignImportedSample(args), transport: transport };
    },
    exportAssetFile: async function (args, files, route) {
      var { file, transport } = await deviceFiles.exportAsset(args, route);
      await files.save(file);
      return { number: args.number, kind: args.kind, format: args.format, transport: transport };
    },
    changeTrackType: async function (args, files) {
      var changed = await ST.changeTrackType({
        project: args.project, track: args.track, type: args.type,
        onBackup: async function (frames) {
          await files.save(await archive.encode([{ slot: args.project + 1, frames: frames }]));
        }
      });
      return { project: args.project + 1, track: args.track + 1, type: args.type, changed: changed };
    }
  };
  var transfers = new Set(['backupArchive', 'restoreArchive', 'importAssetFile', 'exportAssetFile']);
  window.SeqtrakFileActions = function (method, args, files) {
    if (!Object.hasOwn(commands, method)) throw new Error('Unknown file command.');
    var route = transfers.has(method) ? ST.connection.files(args.transport) : null;
    var problem = route?.problem || (!route && !ST.connection.capabilities().midi ? 'Connect both MIDI ports in Studio.' : '');
    if (problem) {
      if (args.pack) return { blocked: problem };
      throw new Error(problem);
    }
    return commands[method](args, files, route);
  };
})();
