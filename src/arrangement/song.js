/* Song scenes share the project session and the device command queue.
   Clip edits use single-row MIDI writes. Structural changes use the project image. */
(function () {
  'use strict';

  window.createSeqtrakSong = function ({
    model, trackCount, currentProject, getProjectContext, hasCurrentProject,
    isConnected, need, queue, readParam, param, projectIO, changed, workflow
  }) {
    function normalizeScene(row) {
      return { length: row.length, patterns: row.patterns, muted: row.muted, flags: row.flags,
        samplerMuteMask: row.samplerMuteMask ?? 0, drumKitMuteMasks: row.drumKitMuteMasks ?? Array(7).fill(0) };
    }
    // A clip can change its Pattern, mute, or both. Other edits use the project format.
    function sceneClipEdits(base, scenes) {
      if (!base || base.length !== scenes.length) return null;
      const rows = new Map();
      for (const [scene, row] of scenes.entries()) {
        const old = base[scene];
        if (old.length !== row.length || old.flags !== row.flags || old.samplerMuteMask !== row.samplerMuteMask ||
            old.drumKitMuteMasks.some((mask, key) => row.drumKitMuteMasks[key] !== mask)) return null;
        for (let track = 0; track < trackCount; track++) {
          if (old.patterns[track] === row.patterns[track] && old.muted[track] === row.muted[track]) continue;
          if (!rows.has(scene)) rows.set(scene, []);
          const writes = rows.get(scene);
          if (old.patterns[track] !== row.patterns[track]) writes.push({ address: [0x71, 0x10 + track, 1], data: [scene, row.patterns[track]] });
          if (old.muted[track] !== row.muted[track]) writes.push({ address: [0x71, 0x10 + track, 2], data: [scene, Number(row.muted[track])] });
        }
      }
      return rows;
    }
    async function readSongRow(scene) {
      const row = await readParam([0x71, 0x40, scene]);
      if (!row.length) return null;
      if (row.length !== 33 || row.slice(2, 13).some(value => value > 5)) throw new Error('当前工程的编排格式尚未支持');
      return { length: row[0] * 128 + row[1], patterns: row.slice(2, 13), muted: row.slice(14, 25).map(Boolean),
        flags: row[13], samplerMuteMask: row[25], drumKitMuteMasks: row.slice(26, 33) };
    }
    async function readSongRows(project) {
      const song = [];
      for (let scene = 0; scene < 16; scene++) {
        const row = await readSongRow(scene);
        if (!row) break;
        song.push(row);
      }
      if (project !== model.project) throw new Error('工程已切换，请重新读取');
      return song;
    }

    function captureSongScene() {
      return {
        length: 0, patterns: model.tracks.map(function (t) { return t.pattern; }),
        muted: model.tracks.map(function (t) { return t.muted; }), flags: 0,
        samplerMuteMask: currentProject().samplerMuteMask ?? 0,
        drumKitMuteMasks: currentProject().kitMutes.slice(0, 7).map(function (keys) {
          return keys.reduce(function (mask, on, key) { return mask | (on ? 1 << key : 0); }, 0);
        })
      };
    }

    function generateSongScenes({ bars = 16, source } = {}) {
      if (model.busy || model.recording || model.recordPending || model.sampling) throw new Error('请先结束当前操作');
      if (isConnected() && !hasCurrentProject()) throw new Error('请先读取机器工程');
      return workflow.build(currentProject(), source ?? captureSongScene(), bars,
        model.samplerSounds[model.samplerKey] ? model.samplerKey : null);
    }

    function readSong() {
      const session = getProjectContext();
      return queue(async function () {
        if (session !== getProjectContext()) throw new Error('工程或连接已切换');
        need();
        if (!hasCurrentProject()) throw new Error('正在读取机器上的工程编号');
        var project = model.project, song = await readSongRows(project);
        if (session !== getProjectContext()) throw new Error('工程或连接已切换');
        currentProject().song = song;
        changed('song', { src: 'machine' });
        return { project: project, song: song };
      });
    }

    function writeSong(args) {
      var proj = args.project ?? model.project, scenes = structuredClone(args.scenes);
      var base = args.base && structuredClone(args.base.map(normalizeScene)), expected = base && JSON.stringify(base);
      return queue(async function () {
        need();
        if (!hasCurrentProject() || proj !== model.project) throw new Error('工程已经切换，请重新读取');
        if (model.playing || model.recording || model.recordPending) throw new Error('停播后再写入编排');
        if (!Array.isArray(scenes) || scenes.length > 16 || scenes.some(function (row) {
          return !row || !Number.isInteger(row.length) || row.length < 0 || row.length > 255 ||
            !Array.isArray(row.patterns) || row.patterns.length !== trackCount ||
            row.patterns.some(function (p) { return !Number.isInteger(p) || p < 0 || p > 5; }) ||
            !Array.isArray(row.muted) || row.muted.length !== trackCount ||
            row.muted.some(function (m) { return typeof m !== 'boolean'; }) ||
            !Number.isInteger(row.flags) || row.flags < 0 || row.flags > 255 ||
            row.samplerMuteMask != null && (!Number.isInteger(row.samplerMuteMask) || row.samplerMuteMask < 0 || row.samplerMuteMask > 127) ||
            row.drumKitMuteMasks != null && (!Array.isArray(row.drumKitMuteMasks) || row.drumKitMuteMasks.length !== 7 ||
              row.drumKitMuteMasks.some(function (mask) { return !Number.isInteger(mask) || mask < 0 || mask > 127; }));
        })) throw new Error('编排数据超出真机支持范围');
        scenes = scenes.map(normalizeScene);
        var io = projectIO(proj, '写入编排', 'arrangement');
        return io.run(async function () {
          const target = JSON.stringify(scenes), edits = sceneClipEdits(base, scenes);
          if (edits) {
            // Use the last device song for untouched rows. Unobserved structure needs a fresh table.
            const observed = new Map(), toWrite = new Map();
            let rows = currentProject().song, readable = true;
            const readAll = !rows || !edits.size;
            try {
              if (readAll) rows = await readSongRows(proj);
              if (rows.length !== base.length || !edits.size && JSON.stringify(rows) !== target) throw new Error('真机上的编排已变化，请先从机器读取');
              for (const [index, commands] of edits) {
                const row = readAll ? rows[index] : await readSongRow(index);
                observed.set(index, row);
                if (JSON.stringify(row) === JSON.stringify(scenes[index])) continue;
                if (JSON.stringify(row) !== JSON.stringify(base[index])) throw new Error('真机上的编排已变化，请先从机器读取');
                toWrite.set(index, commands);
              }
            } catch (error) {
              if (error.code !== 'MIDI_STATE_TIMEOUT') throw error;
              readable = false;
            }
            io.assertTarget();
            if (readable) {
              for (const commands of toWrite.values()) for (const edit of commands) param(edit.address, edit.data);
              let matched = 0, ignored = 0;
              for (const index of toWrite.keys()) {
                const row = await readSongRow(index);
                io.assertTarget();
                if (JSON.stringify(row) === JSON.stringify(scenes[index])) matched++;
                else if (JSON.stringify(row) === JSON.stringify(observed.get(index))) ignored++;
                observed.set(index, row);
              }
              const song = (readAll ? rows : currentProject().song || rows).slice();
              for (const [index, row] of observed) song[index] = row;
              currentProject().song = song.every(Boolean) ? song : null;
              if (matched === toWrite.size) {
                io.report(matched ? '已写入并核对' : '真机内容已一致');
                changed('song', { src: 'write' });
                return { project: proj, song };
              }
              if (ignored !== toWrite.size) {
                changed('song', { src: 'machine' });
                throw new Error('编排只写入了部分改动，请先从机器读取');
              }
              // A device that ignored every command may still support the project file.
            }
          }
          var image = await io.read(0.01, 0.32, '写入前读取');
          io.stage('正在合并草稿', 0.32);
          var currentSong = image.readSong();
          if (!currentSong) throw new Error('当前工程的编排格式尚未支持');
          var serialized = JSON.stringify(currentSong.map(normalizeScene));
          var needsWrite = serialized !== target, readback = currentSong;
          io.assertTarget();
          if (needsWrite) {
            if (expected && serialized !== expected) throw new Error('真机上的编排已变化，草稿仍在。请先从机器读取');
            image.writeSong(scenes);
            var result = await io.write(image, 0.32, 0.77, {
              async readBack(readProject) {
                try {
                  const rows = await readSongRows(proj);
                  if (JSON.stringify(rows.map(normalizeScene)) === target) return rows;
                } catch (_) { io.assertTarget(); } // An unavailable scene reply can still be verified in the project file.
                return (await readProject()).readSong();
              }
            });
            readback = result.readback;
            if (!readback || JSON.stringify(readback.map(normalizeScene)) !== target) {
              var differsAt = readback && scenes.findIndex(function (scene, i) {
                return JSON.stringify(scene) !== JSON.stringify(readback[i] && normalizeScene(readback[i]));
              });
              throw new Error(result.warning || (differsAt >= 0 && readback ? '第 ' + (differsAt + 1) + ' 段读回与草稿不一致' : '真机段落总数与草稿不一致'));
            }
          }
          model.projects[proj].song = readback;
          io.report(needsWrite ? '已写入并核对' : '真机内容已一致');
          changed('song', { src: 'write' });
          return { project: proj, song: readback };
        });
      });
    }

    return { normalizeScene, captureSongScene, generateSongScenes, readSong, writeSong };
  };
})();
