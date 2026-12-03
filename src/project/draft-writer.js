/* Pending Pattern edits, MIDI drum verification and queued project draft commits. */
(function () {
  'use strict';
  window.createSeqtrakDraftWriter = function ({
    model, projectStore, knownLengths, getProjectContext, hasCurrentProject, getProject, isDuplex, queue, projectIO,
    needDuplex, readParam, drumDel, drumAdd, paced, isDrum, cacheImage, applyDrumKitStep, readRangePattern,
    selectDrumKitKey, tracks: TRACKS, drumKitNotes: DRUMKIT_NOTES, changed, emit
  }) {
    var { pending, rangeDrafts } = projectStore;
    var heldSlots = new Set(), flushTimer, nativeTimer, nativeRunning = false;
    var nativeSent = new Map();
    // Piano-roll drafts share disk storage with the other held drafts.
    var pianoDrafts = pending.map(function () { return new Set(); });
    // Reloaded and disconnected drafts need an explicit choice before reaching a device.
    function holdPendingSlots() {
      pending.forEach(function (drafts, slot) { if (drafts.size) heldSlots.add(slot); });
      rangeDrafts.forEach(function (drafts, slot) {
        if (drafts.size) heldSlots.add(slot);
        drafts.forEach(function (draft, key) {
          if (draft.native) drafts.set(key, { ...draft, native: false });
        });
      });
    }
    holdPendingSlots();

    /* Backup → edit selected NTrk or DTrk → restore. */
    function manualRanges(project = model.project) {
      return new Map([...rangeDrafts[project]].filter(function ([, draft]) { return !draft.native; }));
    }
    function pendingCount() { return pending[model.project].size + manualRanges().size; }
    function nativeCount() {
      return [...rangeDrafts[model.project].values()].reduce(function (count, draft) {
        return count + (draft.native ? Object.keys(draft.steps).length : 0);
      }, 0);
    }
    function markRangeConflict(project, key, step) {
      var drafts = rangeDrafts[project], draft = drafts.get(key);
      if (!draft?.steps[step] || draft.steps[step].conflict) return;
      drafts.set(key, { ...draft, native: false, steps: { ...draft.steps, [step]: { ...draft.steps[step], conflict: true } } });
      projectStore.save(model);
      emit('dirty', { count: pendingCount() });
    }
    function settleRangeDraft(project, key, submitted) {
      var drafts = rangeDrafts[project], latest = drafts.get(key);
      if (!latest) return;
      var steps = { ...latest.steps };
      for (var [step, edit] of Object.entries(submitted.steps)) {
        if (!steps[step]) continue;
        if (steps[step] === edit || JSON.stringify(steps[step].after) === JSON.stringify(edit.after)) delete steps[step];
        else steps[step] = { ...steps[step], before: edit.after };
      }
      if (Object.keys(steps).length) drafts.set(key, { ...latest, steps });
      else drafts.delete(key);
    }
    function scheduleNativeDrums() {
      clearTimeout(nativeTimer);
      if (nativeRunning || !nativeCount() || model.busy || !hasCurrentProject() || !isDuplex() ||
          model.playing || model.recording || model.recordPending || model.sampling) return;
      var project = model.project;
      nativeTimer = setTimeout(function () {
        queue(async function () {
          if (project !== model.project || !hasCurrentProject() || !isDuplex() || model.busy ||
              model.playing || model.recording || model.recordPending || model.sampling) return;
          var drafts = rangeDrafts[project];
          var batch = [...drafts].filter(function ([, draft]) { return draft.native; });
          if (!batch.length) return;
          var context = getProjectContext(), label = '核对鼓格', ranges = window.SeqtrakPatternSteps;
          nativeRunning = true;
          model.busy = label;
          emit('dirty', { count: pendingCount() });
          var io = projectIO(project, label, 'sequence', true);
          await io.run(async function () {
            var submitted = [];
            io.stage('正在发送鼓格', 0);
            if ((await readParam([1, 0x10, 0x15]))[0] !== project || context !== getProjectContext()) throw new Error('工程已切换');
            for (var [key, draft] of batch) {
              var [track, pattern] = key.split(':').map(Number);
              var actual = (await readParam([0x30, 0x50 + track, 0x0F]))[0];
              if (context !== getProjectContext() || project !== model.project ||
                  model.playing || model.recording || model.sampling) throw new Error('真机位置已改变');
              if (!drafts.get(key)?.native) continue;
              if (actual !== pattern || !isDrum(track)) {
                drafts.set(key, { ...drafts.get(key), native: false });
                continue;
              }
              var ops = [];
              var sent = new Map();
              nativeSent.set(key, sent);
              for (var [step, edit] of Object.entries(draft.steps)) {
                if (JSON.stringify(edit.before) === JSON.stringify(edit.after)) continue;
                var velocity = edit.after.steps[step];
                sent.set(+step, velocity ?? null);
                ops.push(velocity == null ? drumDel.bind(null, track, +step) : drumAdd.bind(null, track, +step, velocity));
              }
              await paced(ops);
              submitted.push([key, draft]);
            }
            if (!submitted.length) {
              io.report('鼓格待写入', '真机上的 Pattern 已切换，改动仍在草稿中', true);
              return;
            }
            var checked = await io.read(0, 1, '读回核对'), mismatch = false;
            for (var [key, draft] of submitted) {
              var [track, pattern] = key.split(':').map(Number), actual = checked.readDrumPattern(track, pattern);
              var verified = {};
              for (var [step, edit] of Object.entries(draft.steps)) {
                if (actual && JSON.stringify(ranges.snapshot('drum', actual, +step, +step + 1)) === JSON.stringify(edit.after)) {
                  verified[step] = edit;
                } else { markRangeConflict(project, key, step); mismatch = true; }
              }
              settleRangeDraft(project, key, { steps: verified });
            }
            if (!drafts.size && !pending[project].size) heldSlots.delete(project);
            cacheImage(project, checked);
            changed('patternEdit', { src: 'machine' });
            io.report(mismatch ? '真机鼓格与草稿不同' : '鼓格已核对', undefined, mismatch);
          }).catch(function () {
            for (var [key] of batch) if (drafts.has(key)) drafts.set(key, { ...drafts.get(key), native: false });
          }).finally(function () {
            nativeSent.clear();
            model.busy = null;
            nativeRunning = false;
            projectStore.save(model);
            emit('dirty', { count: pendingCount() });
            scheduleNativeDrums();
          });
        });
      }, 650);
    }
    function stageNotes(track, pattern, notes, draft) {
      var key = track + ':' + pattern;
      getProject().notes[track][pattern] = notes;
      pending[model.project].set(key, notes);
      if (draft) pianoDrafts[model.project].add(key);
      if (!isDuplex() || !hasCurrentProject()) heldSlots.add(model.project);
    }
    function projectWrite(edits, label, confirmed, confirmedRanges, overwriteRangeConflicts) {
      var proj = model.project, targetProjectContext = getProjectContext();
      return queue(async function () {
        needDuplex();
        if (!hasCurrentProject() || proj !== model.project || targetProjectContext !== getProjectContext()) throw new Error('工程或连接已切换，请重新确认写入');
        if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样后写入');
        var dirty = pending[proj], manual = pianoDrafts[proj], pr = model.projects[proj], held = heldSlots.has(proj);
        var all = edits.slice(), keys = new Set(edits.map(e => e.track + ':' + e.pattern));
        if (edits.some(e => manual.has(e.track + ':' + e.pattern) || held && dirty.has(e.track + ':' + e.pattern))) {
          throw new Error('请先处理这套 Pattern 的未写草稿');
        }
        var versions = new Map();
        for (var [key, notes] of dirty) {
          if ((overwriteRangeConflicts || held || manual.has(key)) && confirmed?.get(key) !== notes) continue;
          versions.set(key, notes);
          if (keys.has(key)) continue;
          var [track, pattern] = key.split(':').map(Number);
          all.push({ track, pattern, notes, replace: true, keepTail: true, length: pr.len[track][pattern] });
          keys.add(key);
        }
        var ranges = window.SeqtrakPatternSteps;
        var rangeEdits = [...(confirmedRanges || [])].filter(function ([key, draft]) { return rangeDrafts[proj].get(key) === draft; });
        if (confirmedRanges?.size && rangeEdits.length !== confirmedRanges.size) throw new Error('等待写入时草稿已改变，请重新确认');
        if (!all.length && !rangeEdits.length) {
          if (confirmed?.size && dirty.size) throw new Error('等待写入时草稿已改变，请重新确认');
          return { written: 0 };
        }
        clearTimeout(flushTimer);
        var io = projectIO(proj, label, 'sequence');
        return io.run(async function () {
          var img = await io.read(0.01, 0.5, '写入前读取');
          io.stage('正在合并草稿', 0.5);
          cacheImage(proj, img, keys);
          var applied = all.map(function (e) {
            var key = e.track + ':' + e.pattern;
            var before = img.capturePattern(e.track, e.pattern);
            var a = img.seg(e.track, e.pattern, e.kitStep ? 'DTrk' : 'NTrk'), cur = img.readSeg(a);
            var len = e.length || (knownLengths[proj].has(key) ? pr.len[e.track][e.pattern] : cur.length) || 16;
            var notes;
            if (e.kitStep) notes = applyDrumKitStep(cur.notes, e.kitStep, e.kitStep.on);
            else {
              var updates = e.keepTail ? e.notes : e.notes.filter(n => n.step * 120 + (n.tickOffset || 0) < len * 120);
              if (e.replace) notes = updates.slice();
              else notes = window.SeqtrakPatternSteps.mergeNotes(versions.get(key) || cur.notes, updates);
            }
            var noteEnd = notes.reduce((end, n) => Math.max(end, 1 + Math.floor((n.step * 120 + (n.tickOffset || 0)) / 120)), 0);
            var encodedLength = noteEnd > len ? Math.max(noteEnd, cur.length || 0) : len;
            img.writeSeg(a, notes, encodedLength);
            if (e.length || encodedLength !== len) img.writePatternLength(e.track, e.pattern, len);
            var after = img.capturePattern(e.track, e.pattern);
            return { key, edit: e, after, changed: !img.matchesPattern(e.track, e.pattern, before) };
          });
          var rangeChanged = false;
          for (var [key, draft] of rangeEdits) {
            var [track, pattern] = key.split(':').map(Number);
            var current = readRangePattern(img, track, pattern, draft.type);
            var length = img.patternLength(track, pattern);
            if (img.patternType(track, pattern) !== draft.type || !current || Object.keys(draft.steps).some(step => +step >= length)) {
              throw new Error(TRACKS[track].name + ' 的轨道类型或 Pattern 长度已改动，草稿已保留');
            }
            var notes = current.notes;
            for (var [step, edit] of Object.entries(draft.steps)) {
              var index = +step, actual = JSON.stringify(ranges.snapshot(draft.type, current, index, index + 1));
              if (actual === JSON.stringify(edit.after)) continue;
              if (actual !== JSON.stringify(edit.before) && !(overwriteRangeConflicts && edit.conflict)) {
                markRangeConflict(proj, key, step);
                throw new Error(TRACKS[track].name + ' 第 ' + (index + 1) + ' 格已在真机改动，草稿已保留');
              }
              rangeChanged = true;
              if (draft.type === 'drum') img.writeDrumRange(track, pattern, index, index + 1, edit.after);
              else notes = ranges.replaceNotes(notes, index, index + 1, edit.after.notes);
            }
            if (notes && notes !== current.notes) {
              img.writeSeg(img.seg(track, pattern, draft.type === 'drumkit' ? 'DTrk' : 'NTrk'), notes, Math.max(length, current.length ?? 0));
            }
          }
          io.assertTarget();
          var wroteProject = applied.some(function (result) { return result.changed; }) || rangeChanged;
          var checked = img, warning;
          if (wroteProject) ({ readback: checked, warning } = await io.write(img, 0.5, 0.77));
          if (!checked) throw new Error(warning);
          for (var result of applied) {
            var e = result.edit;
            if (!checked.matchesPattern(e.track, e.pattern, result.after)) {
              throw new Error(warning || TRACKS[e.track].name + ' 的 Pattern 读回与草稿不一致，草稿已保留');
            }
          }
          for (var [key, draft] of rangeEdits) {
            var [track, pattern] = key.split(':').map(Number);
            var actual = readRangePattern(checked, track, pattern, draft.type);
            if (!actual || !Object.entries(draft.steps).every(function ([step, edit]) {
              return JSON.stringify(ranges.snapshot(draft.type, actual, +step, +step + 1)) === JSON.stringify(edit.after);
            })) throw new Error(warning || '真机读回与草稿不一致，草稿已保留');
          }
          for (var [key, draft] of rangeEdits) settleRangeDraft(proj, key, draft);
          for (var result of applied) {
            var e = result.edit;
            if (dirty.get(result.key) !== versions.get(result.key)) continue; // A newer local edit owns this Pattern.
            dirty.delete(result.key);
            manual.delete(result.key);
            if (e.kitStep) selectDrumKitKey({ track: e.track, key: DRUMKIT_NOTES.indexOf(e.kitStep.note) });
          }
          cacheImage(proj, checked);
          if (!dirty.size && !rangeDrafts[proj].size) heldSlots.delete(proj);
          io.report(wroteProject ? '已写入并核对' : '真机内容已一致');
          changed('synth', { src: 'write' });
          emit('synced', { ok: true, project: proj });
          scheduleFlush();
          return { written: all.length + rangeEdits.length };
        }).catch(function (err) {
          if (dirty.size) heldSlots.add(proj);
          throw err;
        });
      }).catch(function (error) {
        emit('synced', { ok: false, project: proj, error: error.message });
        throw error;
      });
    }
    function scheduleFlush() {
      clearTimeout(flushTimer);
      var proj = model.project;
      var autoCount = () => pending[proj].size - pianoDrafts[proj].size;
      emit('dirty', { count: pendingCount() });
      if (!isDuplex() || !hasCurrentProject() || !autoCount() || heldSlots.has(proj)) return;
      flushTimer = setTimeout(function () {
        if (proj !== model.project || !autoCount() || heldSlots.has(proj)) return;
        if (model.busy || model.playing || model.recording || model.recordPending || model.sampling) { scheduleFlush(); return; }
        projectWrite([], '写入 Synth 轨').catch(function () { /* The synced event reports the error. */ });
      }, 1500);
    }
    return {
      holdPendingSlots, manualRanges, pendingCount, nativeCount, markRangeConflict, scheduleNativeDrums,
      stageNotes, projectWrite, scheduleFlush,
      expectedDrumStep: function (key, step) { return nativeSent.get(key)?.get(step); },
      verifyingDrums: function () { return nativeRunning; },
      hold: function (project) { heldSlots.add(project); },
      isHeld: function (project) { return heldSlots.has(project); },
      releaseIfClean: function (project) {
        if (!pending[project].size && !rangeDrafts[project].size) heldSlots.delete(project);
      },
      forgetPiano: function (project, key) { pianoDrafts[project].delete(key); },
      hasPianoDrafts: function (track, pattern) {
        var drafts = pianoDrafts[model.project], ranges = rangeDrafts[model.project];
        if (track != null) return drafts.has(track + ':' + pattern) ||
          ['synth', 'sampler'].includes(ranges.get(track + ':' + pattern)?.type);
        return drafts.size > 0 || [...ranges.values()].some(draft => ['synth', 'sampler'].includes(draft.type));
      }
    };
  };
})();
