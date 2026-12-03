/* One session owns the observed steps, live edits and their MIDI readback.
   Returning null from editLivePattern leaves the project-file path to Studio. */
'use strict';

window.createSeqtrakLivePattern = function ({
  model, getProjectContext, hasCurrentProject, P, curPat, trackType, isDrum, isNote,
  knownLengths, hasPatternContent, hasPendingPatternEdits, deviceImages, DRUM_FIELDS, drumLocks, DRUM_NOTE, PANEL_STEP_LOCKS,
  queue, needDuplex, readParam, param, panelCommand, drumAdd, drumDel, readProject, on, emit, changed
}) {
  function invalidatePatternContent(track, pattern) {
    getProjectContext().coverage.delete(track + ':' + pattern);
    if (isDrum(track)) P().drumLoaded = false;
    else P().synthLoaded = false;
  }
  // The three drum tables return hit, parameter locks and trigger probability.
  async function readDrumCell(track, step) {
    const [hit, locks, probability] = await Promise.all([0x40, 0x50, 0x60].map(group =>
      readParam([0x70, group + track, step])));
    if (hit.length && hit.length !== 6 || locks.length % 3 || probability.length !== Number(!!hit.length)) {
      throw new Error('未识别真机鼓格格式');
    }
    const detail = hit.length ? { microTiming: hit[3] - 64, substep: hit[2], probability: probability[0] } : {};
    for (let i = 0; i < locks.length; i += 3) {
      const lock = drumLocks.find(item => item.index === locks[i]);
      if (lock) detail[lock.key] = lock.code === 74
        ? window.SeqtrakProjectImage.cutoffValue(locks[i + 1] * 256 + locks[i + 2]) : locks[i + 2];
    }
    return { hit, detail, locks };
  }
  function canReadPatternDirectly(track, pattern) {
    return curPat(track) === pattern && (isDrum(track) || track >= 7 && isNote(track));
  }
  async function ensurePatternContent(track, pattern, refresh = false, signal, range) {
    needDuplex();
    const context = getProjectContext(), key = track + ':' + pattern;
    if (!hasCurrentProject()) throw new Error('正在读取机器上的工程编号');
    if (!refresh && hasPatternContent(track, pattern, range)) return;
    if (hasPendingPatternEdits(track, pattern)) throw new Error('请先处理这套 Pattern 尚未写入的修改');
    if (range) emit('patternDemand', { track, pattern });
    if (!canReadPatternDirectly(track, pattern)) {
      await readProject();
      if (context !== getProjectContext() || !hasPatternContent(track, pattern)) throw new Error('未读到这套 Pattern');
      return;
    }
    await queue(async function () {
      if (signal?.aborted) return;
      if (context !== getProjectContext() || curPat(track) !== pattern) throw new Error('工程或 Pattern 已切换');
      if (!refresh && hasPatternContent(track, pattern, range)) return;
      if (refresh) invalidatePatternContent(track, pattern);
      const activeAddress = [0x30, 0x50 + track, 0x0f];
      const active = await readParam(activeAddress);
      if (signal?.aborted) return;
      if (active.length !== 1 || active[0] !== pattern) throw new Error('真机已切换 Pattern');
      if (!knownLengths[model.project].has(key)) {
        await readParam([0x30, 0x50 + track, 0x16 + pattern * 2]);
        if (signal?.aborted) return;
        if (!knownLengths[model.project].has(key)) throw new Error('未读到 Pattern 长度');
      }
      if (isDrum(track)) {
        const length = P().len[track][pattern];
        const known = context.coverage.get(key) ?? new Set();
        const received = new Map();
        let modified = false;
        const stop = on(e => {
          if (e.type === 'change' && e.track === track && (e.what === 'drum' || e.what === 'length' ||
              e.what === 'trackType' || DRUM_FIELDS.some(f => f.key === e.what) || drumLocks.some(f => f.key === e.what))) modified = true;
        });
        try {
          for (const step of window.SeqtrakPatternSteps.drumCells(length, range)) {
            if (known.has(step)) continue;
            const value = await readDrumCell(track, step);
            if (signal?.aborted) return;
            if (modified || context !== getProjectContext() || curPat(track) !== pattern) throw new Error('读取期间 Pattern 已切换');
            received.set(step, value);
          }
        } finally { stop(); }
        // Commit together. Cancelled or interrupted reads never publish a half-loaded selection.
        const steps = P().drum[track][pattern], details = P().drumDetails[track][pattern];
        for (const [step, { hit, detail }] of received) {
          if (hit.length) steps[step] = hit[1]; else delete steps[step];
          if (Object.keys(detail).length) details[step] = detail; else delete details[step];
          known.add(step);
        }
        context.coverage.set(key, known.size === length ? true : known);
        changed('drum', { src: 'machine', track, pattern });
        return;
      }
      const notes = [], part = track - 7;
      let changedDuringRead = false;
      const off = on(event => {
        if (event.type === 'change' && (context !== getProjectContext() || curPat(track) !== pattern ||
            event.track === track && ['trackType', 'synth', 'patternEdit'].includes(event.what))) changedDuringRead = true;
      });
      try {
        for (let index = 0; index < 2048; index++) {
          const data = await readParam([0x75, part * 16 + (index >> 7), index & 127]);
          if (signal?.aborted) return;
          if (changedDuringRead || context !== getProjectContext() || curPat(track) !== pattern) throw new Error('读取期间 Pattern 已变化，请重试');
          if (!data.length) break;
          if (data.length !== 8 || data[2] !== 0) throw new Error('未识别真机音符格式');
          const tick = data[0] * 128 + data[1], step = Math.round(tick / 120);
          const note = { step, note: data[3], vel: data[4], gate: data[5] * 16384 + data[6] * 128 + data[7] };
          if (tick !== step * 120) note.tickOffset = tick - step * 120;
          notes.push(note);
        }
        P().notes[track][pattern] = notes;
        context.coverage.set(key, true);
      } finally { off(); }
      changed('synth', { src: 'machine', track, pattern });
    });
  }
  async function editLivePattern(args, project, type, before, after) {
    var { track, pattern, start, length } = args, end = start + length;
    var pr = model.projects[project];
    var context = getProjectContext(), ranges = window.SeqtrakPatternSteps, image = deviceImages[project];
    if (!after) return null;
    const drumSteps = [], noteChanges = [];
    const tick = note => note.step * 120 + (note.tickOffset || 0);
    const samePosition = (a, b) => ranges.noteKey(a) === ranges.noteKey(b);
    if (type === 'drum') {
      for (let step = start; step < end; step++) {
        if (before.steps[step] !== after.steps[step] || JSON.stringify(before.details[step]) !== JSON.stringify(after.details[step])) drumSteps.push(step);
      }
    } else if (track >= 7) {
      const byPosition = list => new Map(list.map(note => [ranges.noteKey(note), note]));
      const oldNotes = byPosition(before.notes), newNotes = byPosition(after.notes);
      if (oldNotes.size !== before.notes.length || newNotes.size !== after.notes.length) return null;
      for (const id of new Set([...oldNotes.keys(), ...newNotes.keys()])) {
        const oldNote = oldNotes.get(id), newNote = newNotes.get(id);
        if (oldNote?.vel === newNote?.vel && oldNote?.gate === newNote?.gate) continue;
        if ([oldNote, newNote].some(n => n && (n.gate > 0x3fff || n.vel <= 0 || tick(n) < 0 || tick(n) > 0x3fff))) return null;
        noteChanges.push({ oldNote, newNote });
      }
      if (noteChanges.length === 2) {
        const removal = noteChanges.find(change => !change.newNote), addition = noteChanges.find(change => !change.oldNote);
        if (removal && addition) noteChanges.splice(0, 2, { oldNote: removal.oldNote, newNote: addition.newNote });
      }
      if (!noteChanges.length && args.verifyNote) noteChanges.push({ oldNote: args.verifyNote, verify: true });
    }
    const count = drumSteps.length + noteChanges.length;
    if (!hasPatternContent(track, pattern, args)) throw new Error('请停播并先从机器读取这套 Pattern');
    if (hasPendingPatternEdits(track, pattern, project)) throw new Error('请先处理这套 Pattern 尚未写入的旧修改');
    if (curPat(track) !== pattern || model.tracks[track].pendingPattern != null || model.pendingScene != null ||
        model.playing && (model.mode !== 0 || count !== 1)) return null;
    if (!count) return null;

    return queue(async function () {
      function assertTarget() {
        needDuplex();
        if (context !== getProjectContext() || !hasCurrentProject() || project !== model.project || curPat(track) !== pattern ||
            model.tracks[track].pendingPattern != null || model.pendingScene != null || trackType(track) !== type ||
            model.playing && (model.mode !== 0 || count !== 1) ||
            model.recording || model.recordPending || model.sampling || model.busy || model.synthPadHeld) {
          throw new Error('真机上的工程、Pattern 或演奏状态已变化，请重新编辑');
        }
      }
      assertTarget();
      if ((await readParam([1, 0x10, 0x15]))[0] !== project ||
          (await readParam([0x30, 0x50 + track, 0x0F]))[0] !== pattern) {
        throw new Error('真机已经切换工程或 Pattern，请重新编辑');
      }
      assertTarget();
      var content = type === 'drum' ? { steps: pr.drum[track][pattern], details: pr.drumDetails[track][pattern] }
        : { notes: pr.notes[track][pattern] };
      if (JSON.stringify(ranges.snapshot(type, content, start, end)) !== JSON.stringify(before)) {
        throw new Error('真机上的音序已变化，请按当前内容重新编辑');
      }

      var sent = false;
      try {
        if (drumSteps.length) {
          const fields = [...DRUM_FIELDS, ...drumLocks];
          // Reject every known conflict or unsupported deletion before the first write.
          for (const step of drumSteps) {
            const current = await readDrumCell(track, step);
            assertTarget();
            const oldVel = before.steps[step], newVel = after.steps[step];
            const oldDetail = before.details[step] || {};
            if (current.hit[1] !== oldVel || fields.some(f => current.detail[f.key] !== oldDetail[f.key])) {
              invalidatePatternContent(track, pattern);
              throw new Error('第 ' + (step + 1) + ' 格在真机上已变化，请重新读取');
            }
            if (oldVel != null && newVel == null && (current.hit[0] !== DRUM_NOTE || current.hit[4] || current.hit[5] !== 120 ||
                current.locks.some((v, i) => i % 3 === 0 && !Object.hasOwn(PANEL_STEP_LOCKS, v)))) {
              return null;
            }
          }
          for (const step of drumSteps) {
            const oldVel = before.steps[step], newVel = after.steps[step];
            const oldDetail = before.details[step] || {}, detail = after.details[step] || {};
            sent = true;
            if (oldVel != null && newVel == null) drumDel(track, step);
            if (oldVel == null && newVel != null) drumAdd(track, step, newVel);
            if (oldVel != null && newVel != null && oldVel !== newVel) param([0x70, 0x10 + track, 1], [step, newVel]);
            if (newVel != null) {
              for (const field of DRUM_FIELDS) {
                const previous = oldVel != null ? oldDetail[field.key] :
                  field.key === 'microTiming' ? window.SeqtrakProjectImage.nativeDrumTiming : 0;
                if (detail[field.key] !== previous) param([0x70, 0x10 + track, field.code], [step, detail[field.key] + field.bias]);
              }
            }
            for (const lock of drumLocks) {
              if (detail[lock.key] === oldDetail[lock.key] && !(oldVel != null && newVel == null && detail[lock.key] != null)) continue;
              if (detail[lock.key] == null) param([0x70, 0x20 + track, 1], [step, lock.index]);
              else param([0x70, track, 1], [step, lock.code, detail[lock.key]]);
            }
            const actual = await readDrumCell(track, step);
            assertTarget();
            if (actual.hit[1] !== newVel || fields.some(f => actual.detail[f.key] !== detail[f.key])) throw new Error('鼓格读回与修改不同');
            if (newVel == null) delete content.steps[step]; else content.steps[step] = newVel;
            if (after.details[step]) content.details[step] = detail; else delete content.details[step];
            image?.writeDrumRange(track, pattern, step, step + 1, after);
          }
        } else {
          const part = track - 7;
          function findNote(note) {
            var position = tick(note), query = [position >> 7, position & 127, 0, note.note, 0, 0];
            return panelCommand(function () { param([0x76, 0, part], query); }, [0x76, 1, part],
              data => query.every((byte, index) => data[index] === byte)).then(function (data) {
                return data.length === 8 ? data[6] * 128 + data[7] : null;
              });
          }
          for (const change of noteChanges) {
            const { oldNote, newNote, verify } = change;
            const index = oldNote ? await findNote(oldNote) : null;
            const previous = index == null ? null : await readParam([0x75, part * 16 + (index >> 7), index & 127]);
            assertTarget();
            if (oldNote && (!previous || previous.length !== 8 || previous[2] !== 0 ||
                previous[3] !== oldNote.note || previous[0] * 128 + previous[1] !== tick(oldNote) ||
                previous[4] !== oldNote.vel || previous[5] * 16384 + previous[6] * 128 + previous[7] !== oldNote.gate)) {
              invalidatePatternContent(track, pattern);
              throw new Error('这个音在真机上已变化，请重新读取');
            }
            if (verify) return { track, pattern, start, length, unchanged: true };
            if (newNote && (!oldNote || !samePosition(oldNote, newNote))) {
              const occupied = await findNote(newNote) != null;
              assertTarget();
              if (occupied) {
                invalidatePatternContent(track, pattern);
                throw new Error('真机上已有这个位置的音，请重新读取');
              }
            }
            change.index = index;
          }
          // Remove from high to low indices. Inserts come last so no earlier address moves.
          noteChanges.sort((a, b) => (b.index ?? -1) - (a.index ?? -1));
          for (const { oldNote, newNote, index } of noteChanges) {
            var payload = newNote && [tick(newNote) >> 7, tick(newNote) & 127, 0, newNote.note, newNote.vel,
              newNote.gate >> 14, (newNote.gate >> 7) & 127, newNote.gate & 127];
            assertTarget();
            sent = true;
            if (!oldNote) param([0x72, part * 16, 0], payload);
            else param([newNote ? 0x73 : 0x74, part * 16 + (index >> 7), index & 127], payload);
            if (newNote) {
              var updated = await findNote(newNote);
              if (updated == null || (await readParam([0x75, part * 16 + (updated >> 7), updated & 127])).join() !== payload.join()) {
                throw new Error('音符的真机读回与改动不同');
              }
            }
            if (oldNote && (!newNote || !samePosition(oldNote, newNote)) && await findNote(oldNote) != null) {
              throw new Error('原音仍在真机上');
            }
            assertTarget();
          }
          pr.notes[track][pattern] = ranges.replaceNotes(pr.notes[track][pattern], start, end, after.notes);
        }
      } catch (error) {
        if (sent) {
          if (context === getProjectContext()) {
            invalidatePatternContent(track, pattern);
            emit('patternReadback', { project, track, pattern });
          }
          throw new Error('写入结果待核对。' + error.message);
        }
        throw error;
      }
      changed('patternEdit', { src: 'write', track: track });
      return { track, pattern, start, length };
    });
  }

  return { canReadPatternDirectly, ensurePatternContent, invalidatePatternContent, editLivePattern };
};
