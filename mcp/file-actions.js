/* Browser side of the MCP file commands. Device transfers use the normal Studio API. */
(function () {
  'use strict';
  var ST = window.ST, archive = window.SeqtrakProjectArchive, catalog = window.SeqtrakContentCatalog, wifi = window.SeqtrakWifi;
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
    backupArchive: async function (args, files) {
      if (args.transport === 'wifi') {
        var projects = args.project == null ? [1, 2, 3, 4, 5, 6, 7, 8] : [args.project + 1];
        await files.save(await wifi.backup(projects));
        return { projects: projects };
      }
      var frames = await ST.backupProjects({ project: args.project });
      var slots = frames.map(function (project, i) { return { slot: (args.project ?? i) + 1, frames: project }; });
      await files.save(await archive.encode(slots));
      return { projects: slots.map(function (slot) { return slot.slot; }) };
    },
    restoreArchive: async function (args, files) {
      var entries = await archive.read(await files.read());
      var entry = args.source == null && entries.length === 1 ? entries[0] : entries.find(function (row) { return row.slot === args.source; });
      if (!entry) throw new Error('Choose a source_project from the archive: ' + entries.map(function (row) { return row.slot; }).join(', '));
      var image = archive.image(entry);
      var result = await ST.restoreArchivedProject({
        project: args.project,
        image: image,
        overWifi: args.transport === 'wifi' ? function (save, connect) {
          return wifi.restore(args.project + 1, entry.slot, image, save, connect);
        } : null,
        readBackOverWifi: function () { return wifi.readProject(args.project + 1); },
        onBackup: async function (frames) {
          await files.save(await archive.encode([{ slot: args.project + 1, frames: frames }]));
        }
      });
      return { project: result.project + 1, sourceProject: entry.slot, verified: true };
    },
    importAssetFile: async function (args, files) {
      var input = await files.read();
      if (args.project != null) {
        var blocked = validateSampleTarget(args.project);
        if (blocked) return { blocked: blocked };
      }
      var result;
      if (args.transport === 'wifi') result = await wifi.importFile(new File([input], args.name), args.kind === 'sample');
      else {
        var bytes = new Uint8Array(await input.arrayBuffer());
        result = await (args.kind === 'sample' ? ST.importSampleWav(bytes, args.name) : ST.importSoundSyx(bytes));
      }
      window.SeqtrakLibrary.invalidate(args.kind === 'sample' ? result : undefined);
      return result;
    },
    readSamplePackStorage: async function (args) {
      var blocked = validateSampleTarget(args.project);
      return blocked ? { blocked: blocked } : ST.readSampleStorage();
    },
    assignSampleFile: async function (args) {
      var blocked = validateSampleTarget(args.project);
      return blocked ? { blocked: blocked } : ST.assignImportedSample(args);
    },
    exportAssetFile: async function (args, files) {
      var file;
      if (args.transport === 'wifi') file = await wifi.exportFile(args);
      else {
        var frames = await ST[args.kind === 'sample' ? 'exportElement' : 'exportSound']({ number: args.number });
        file = catalog.assetFile(frames, args);
      }
      await files.save(file);
      return { number: args.number, kind: args.kind, format: args.format };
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
  window.SeqtrakFileActions = function (method, args, files) {
    if (!Object.hasOwn(commands,method)) throw new Error('Unknown file command.');
    var problem;
    if (args.transport === 'wifi') {
      if (!wifi || !ST.isDuplex() || ST.hasUsbMidi()) problem = 'Select the Bluetooth SEQTRAK input and output in Studio for Wi-Fi transfer.';
    } else if (method !== 'changeTrackType' && !ST.hasUsbMidi()) problem = 'Select the USB SEQTRAK input and output in Studio.';
    if (problem) {
      if (args.pack) return { blocked: problem };
      throw new Error(problem);
    }
    return commands[method](args, files);
  };
})();
