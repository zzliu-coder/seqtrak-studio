/* Step-range snapshots use absolute step numbers. UI history and device readback share their shape. */
(function () {
  'use strict';
  var lockKeys = window.SeqtrakProjectImage.drumLocks.map(function (lock) { return lock.key; });
  var detailKeys = ['microTiming', 'substep', 'probability'].concat(lockKeys);

  // A ruler selection can wrap a shorter drum lane. Match sequenceScore's phase.
  function* drumCells(length, range) {
    const start = range?.start ?? 0, count = Math.min(length, range?.length ?? length);
    for (let i = 0; i < count; i++) yield (start + i) % length;
  }

  function snapshot(type, content, start, end) {
    if (type !== 'drum') {
      return { notes: content.notes.filter(function (note) {
        return note.step >= start && note.step < end;
      }).map(function (note) {
        var entry = { step: note.step, note: note.note, vel: note.vel ?? 100, gate: note.gate ?? 120 };
        if (note.tickOffset) entry.tickOffset = note.tickOffset;
        return entry;
      }).sort(function (a, b) {
        return a.step - b.step || (a.tickOffset || 0) - (b.tickOffset || 0) ||
          a.note - b.note || a.gate - b.gate || a.vel - b.vel;
      }) };
    }
    var steps = {}, details = {};
    for (var step = start; step < end; step++) {
      var hit = Object.hasOwn(content.steps, step), row = content.details[step] || {};
      var clean = {};
      if (hit) {
        steps[step] = content.steps[step];
        clean.microTiming = row.microTiming ?? 0;
        clean.substep = row.substep ?? 0;
        clean.probability = row.probability ?? 0;
      }
      lockKeys.forEach(function (key) { if (row[key] != null) clean[key] = row[key]; });
      if (Object.keys(clean).length) details[step] = clean;
    }
    return { steps: steps, details: details };
  }

  function validate(type, content, start, end) {
    var validStep = function (step) { return Number.isInteger(step) && step >= start && step < end; };
    var whole = function (value, min, max) { return Number.isInteger(value) && value >= min && value <= max; };
    if (type === 'drum' && content && content.steps && content.details) {
      if (Object.entries(content.steps).every(function ([step, velocity]) {
        return validStep(Number(step)) && whole(velocity, 0, 127);
      }) && Object.entries(content.details).every(function ([step, row]) {
        return validStep(Number(step)) && Object.entries(row).every(function ([key, value]) {
          return detailKeys.includes(key) && whole(value, key === 'microTiming' ? -60 : 0,
            key === 'microTiming' ? 59 : key === 'substep' || key === 'probability' ? 7 : 127);
        });
      })) return;
    } else if (type !== 'drum' && Array.isArray(content?.notes) && content.notes.every(function (note) {
      return validStep(note.step) && whole(note.note, 0, 127) && whole(note.vel ?? 100, 0, 127) &&
        whole(note.gate ?? 120, 0, 0xffffff) && whole(note.tickOffset ?? 0, -60, 59) &&
        note.step * 120 + (note.tickOffset || 0) >= 0;
    })) return;
    throw new Error('选区里有超出范围的音符或参数');
  }

  // Different strikes on the same grid cell can have distinct microtiming.
  function noteKey(note) { return (note.step * 120 + (note.tickOffset || 0)) * 128 + note.note; }

  function mergeNotes(existing, updates) {
    const incoming = new Map(updates.map(note => [noteKey(note), note]));
    return existing.filter(note => !incoming.has(noteKey(note))).concat([...incoming.values()]);
  }

  function replaceNotes(notes, start, end, replacement) {
    return notes.filter(function (note) { return note.step < start || note.step >= end; }).concat(replacement);
  }

  function shift(content, offset) {
    if (content.notes) return { notes: content.notes.map(note => ({ ...note, step: note.step + offset })) };
    const shiftKeys = values => Object.fromEntries(Object.entries(values).map(([step, value]) => [+step + offset, value]));
    return { steps: shiftKeys(content.steps), details: shiftKeys(content.details) };
  }

  window.SeqtrakPatternSteps = { drumCells, noteKey, mergeNotes, snapshot: snapshot, validate: validate, replaceNotes: replaceNotes, shift: shift };
})();
