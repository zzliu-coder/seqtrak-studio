// Exercise Studio's normal edit API using an in-memory instrument with two scenes and a chord.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function device(port, { ignoreMute = false, projectReplies, immediateProject, coldStart } = {}) {
  const root = path.resolve(__dirname, '..');
  const context = vm.createContext({ console, structuredClone, performance, TextDecoder, TextEncoder,
    localStorage: { getItem: () => null, setItem() {} }, addEventListener() {},
    setTimeout: (fn, ms) => ms === 2200 ? setImmediate(fn) : ms < 1200 ? setTimeout(fn, ms) : fn, clearTimeout });
  context.window = context;
  const html = fs.readFileSync(path.join(root, 'seqtrak-studio.html'), 'utf8');
  function load(file) { vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file }); }
  for (const [, file] of html.matchAll(/<script src="(src\/[\w/-]+\.js)"><\/script>/g)) {
    if (file.endsWith('/studio.js')) break;
    load(file);
  }
  const scene = { length: 16, patterns: Array(11).fill(0), muted: Array(11).fill(false),
    flags: 0, samplerMuteMask: 0, drumKitMuteMasks: Array(7).fill(0) };
  let rows = [structuredClone(scene), structuredClone(scene)], receive, rebind;
  const notes = [[0, 0, 0, 60, 85, 0, 0, 120], [0, 0, 0, 67, 90, 0, 0, 120]];
  const drumHits = new Map(), locks = new Map(), probabilities = new Map();
  const packets = [], files = [], requests = [];
  const image = { patternType: t => t < 7 ? 'drum' : 'synth', patternLength: () => 16,
    readDrumPattern: () => ({ steps: {}, details: {} }),
    readNotePattern: () => ({ length: 16, notes: notes.map(n => ({ step: 0, note: n[3], vel: n[4], gate: 120 })) }),
    readSong: () => structuredClone(rows), writeSong(next) { this.pending = structuredClone(next); } };
  const read = () => { files.push('read'); return image; };
  const write = async (img, start) => { await start(); rows = img.pending; files.push('write'); };
  context.createSeqtrakProjectTransfer = () => ({ receive() {}, cancelPending() {}, withContent: perform => perform(),
    backup: read, restore: (img, label, from, to, project, start) => write(img, start) });
  context.SeqtrakWifi = { readProject: read, prepareProject: () => ({ image: read(), write, read }) };
  const reply = (a, v) => receive({ data: [240, 67, 16, 127, 28, 12, ...a, ...v, 247] });
  context.createSeqtrakMidi = (cb, changed) => {
    receive = cb;
    const ports = [{ id: 'device', name: port }];
    rebind = (name, slot) => {
      ports[0].name = name;
      changed({ inId: 'device', outId: 'device' }, name, true, true);
      reply([1, 16, 21], [slot]);
      reply([1, 16, 32], [0]);
    };
    return { isConnected: () => true, isDuplex: () => true, listPorts: () => ({ inId: 'device', outId: 'device', inputs: ports, outputs: ports }),
      send(frame) {
        if (frame[0] < 240) {
          packets.push(Array.from(frame));
          if (frame[0] === 0xc0 && immediateProject) reply([1, 16, 21], [frame[1]]);
          return true;
        }
        const [hi, mid, lo] = frame.slice(6, 9), value = frame.slice(9, -1), addr = [hi, mid, lo];
        if (frame[2] === 48) {
          requests.push(addr);
          if (hi === 1 && lo === 0x15 && projectReplies) {
            const data = projectReplies.shift();
            if (data) reply(addr, data);
          } else if (hi === 0x71 && mid === 0x40) {
            const r = rows[lo];
            reply(addr, r ? [0, r.length, ...r.patterns, r.flags, ...r.muted.map(Number), r.samplerMuteMask, ...r.drumKitMuteMasks] : []);
          } else if (hi === 0x70) {
            reply(addr, mid === 0x40 ? drumHits.get(lo) || [] : mid === 0x50 ? locks.get(lo) || [] : drumHits.has(lo) ? [probabilities.get(lo) || 0] : []);
          } else if (hi === 0x75) reply(addr, notes[lo] || []);
          else if (hi === 0x30 && lo === 0x16) reply(addr, [0, 16]);
          else if (hi === 0 && lo === 0x16) reply(addr, [1]);
          else if (hi === 1 && lo === 0x15 || hi === 0x30 && lo === 0x0f) reply(addr, [0]);
        } else if (hi === 0x71) {
          packets.push([...addr, ...value]);
          if (lo === 1) rows[value[0]].patterns[mid - 0x10] = value[1];
          if (lo === 2 && !ignoreMute) rows[value[0]].muted[mid - 0x10] = !!value[1];
        } else if (hi === 0x76) {
          const index = notes.findIndex(n => value.slice(0, 4).every((v, i) => n[i] === v));
          reply([hi, 1, lo], index < 0 ? value : [...value, 0, index]);
        } else if (hi === 0x70) {
          const step = value[0];
          if (mid === 0 && lo === 0) drumHits.set(step, [60, value[2], 0, 60, 0, 120]);
          if (mid === 16 && lo === 1) drumHits.get(step)[1] = value[1];
          if (mid === 16 && lo === 0) drumHits.get(step)[3] = value[1];
          if (mid === 0 && lo === 1 && value[1] === 10) locks.set(step, [5, 0, value[2]]);
          if (mid === 32 && lo === 1) locks.delete(step);
          if (mid === 32 && lo === 0) drumHits.delete(step);
        } else if (hi === 0x74) notes.splice(lo, 1);
        else if (hi === 0x72) notes.push(value);
        else if (hi === 0x73) notes[lo] = value;
        return true;
      } };
  };
  load('src/studio.js');
  if (!coldStart) reply([1, 16, 21], [0]);
  reply([1, 16, 32], [0]);
  return { st: context.ST, packets, files, requests, notes, rebind, rows: () => structuredClone(rows) };
}

for (const port of ['SEQTRAK', 'SEQTRAK_Test蓝牙']) {
  test(port + ' edits one scene clip and one chord tone without a file transfer', async () => {
    const d = device(port);
    const base = d.rows(), next = d.rows();
    next[1].patterns[8] = 2;
    next[1].muted[8] = true;
    await d.st.writeSong({ project: 0, base, scenes: next });
    assert.deepEqual(d.packets, [[0x71, 0x18, 1, 1, 2], [0x71, 0x18, 2, 1, 1]]);
    assert.deepEqual(d.rows(), next);
    assert.deepEqual(d.files, []);
    assert.equal(d.st.hasPatternContent(7, 0), false);
    await d.st.setSynthNotes({ track: 7, pattern: 0, replace: false, notes: [{ step: 0, note: 67, vel: 75 }] });
    await d.st.setSynthNotes({ track: 7, pattern: 0, replace: false, notes: [{ step: 0, note: 72, vel: 110 }] });
    await d.st.setSynthNotes({ track: 7, pattern: 0, replace: false, notes: [{ step: 0, note: 72, vel: 110 }] });
    assert.equal(d.st.hasPatternContent(7, 0), true);
    assert.equal(d.st.hasPatternContent(8, 0), false);
    assert.deepEqual(d.notes.map(n => [n[3], n[4]]), [[60, 85], [67, 75], [72, 110]]);
    assert.deepEqual(d.files, []);
  });
}
test('ignored clip falls back once; a partial edit or stale base never triggers a second write', async () => {
  const d = device('SEQTRAK', { ignoreMute: true });
  const base = d.rows(), next = d.rows();
  next[0].muted[8] = true;
  await d.st.writeSong({ base, scenes: next });
  assert.deepEqual(d.files, ['read', 'write']);
  const both = d.rows();
  both[0].muted[8] = false;
  both[0].patterns[8] = 1;
  await assert.rejects(d.st.writeSong({ base: next, scenes: both }), /部分改动/);
  await assert.rejects(d.st.writeSong({ base, scenes: next }), /已变化/);
  assert.deepEqual(d.files, ['read', 'write']);
});

test('multiple clips read only their shared scene and keep another scene edited on the device', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  const { song: base } = await d.st.readSong();
  const next = structuredClone(base);
  next[1].muted[0] = true;
  next[1].patterns[5] = 4;
  const other = structuredClone(base);
  other[0].patterns[8] = 2;
  await d.st.writeSong({ base, scenes: other });
  d.requests.length = 0;
  const result = await d.st.writeSong({ base, scenes: next });
  assert.deepEqual(d.requests, [[0x71, 0x40, 1], [0x71, 0x40, 1]]);
  assert.equal(result.song[0].patterns[8], 2);
  assert.deepEqual(d.files, []);
});
test('a cold active Pattern is shared by the editor, undo and redo', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  await Promise.all([d.st.ensurePatternContent(7, 0), d.st.ensurePatternContent(7, 0)]);
  assert.equal(d.requests.filter(a => a[0] === 0x75).length, 3);
  const before = { notes: structuredClone(d.st.project().notes[7][0]) };
  const after = structuredClone(before);
  after.notes[1].vel = 72;
  for (const [expected, content] of [[before, after], [after, before], [before, after]]) {
    await d.st.editPatternRange({ target: 'device', track: 7, pattern: 0, start: 0, length: 1, expected, content });
    assert.equal(d.notes[1][4], content.notes[1].vel);
  }
  assert.deepEqual(d.files, []);
});

test('an explicit scoped reread refreshes the specified Pattern and rejects a malformed table', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  await d.st.ensurePatternContent(7, 0);
  d.notes[0][4] = 78;
  const fresh = await d.st.readProjectSynth({ project: 0, track: 7, pattern: 0 });
  assert.equal(fresh.segments.length, 1);
  assert.equal(fresh.segments[0].notes[0].vel, 78);
  d.notes[1] = [1, 2, 3];
  await assert.rejects(d.st.readProjectSynth({ project: 0, track: 7, pattern: 0 }), /音符格式/);
  assert.equal(d.st.hasPatternContent(7, 0), false);
  assert.deepEqual(d.files, []);
});

test('checking an unchanged song adopts the device table even when a cached row is stale', async () => {
  const d = device('SEQTRAK');
  const actual = d.rows();
  await d.st.readSong();
  d.st.project().song[0].muted[4] = true;
  const { song } = await d.st.writeSong({ base: actual, scenes: actual });
  assert.deepEqual(JSON.parse(JSON.stringify(song)), actual);
  assert.deepEqual(d.packets, []);
  assert.deepEqual(d.files, []);
});

test('Bluetooth batches a chord and restores it in one range operation', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  await d.st.ensurePatternContent(7, 0);
  const before = { notes: structuredClone(d.st.project().notes[7][0]) };
  const after = { notes: [{ step: 0, note: 67, vel: 70, gate: 120 }, { step: 1, note: 72, vel: 110, gate: 120 }] };
  for (const [expected, content] of [[before, after], [after, before], [before, after]]) {
    await d.st.editPatternRange({ target: 'device', track: 7, pattern: 0, start: 0, length: 2, expected, content });
    const read = await d.st.readProjectSynth({ project: 0, track: 7, pattern: 0 });
    assert.deepEqual(Array.from(read.segments[0].notes, n => [n.step, n.note, n.vel]).sort(), Array.from(content.notes, n => [n.step, n.note, n.vel]).sort());
  }
  assert.deepEqual(d.files, []);
});

test('a cold drum edit preserves timing and locks through velocity edits, then clears one lock over MIDI', async () => {
  const d = device('SEQTRAK_Test蓝牙'), p = d.st.project();
  await d.st.setDrumSteps({ track: 0, pattern: 0, steps: [{ step: 2, vel: 90 }] });
  const content = { steps: { 2: 90 }, details: { 2: { microTiming: 7, substep: 0, probability: 0, panLock: 73 } } };
  await d.st.editPatternRange({ target: 'device', track: 0, pattern: 0, start: 2, length: 1, content });
  await d.st.setDrumSteps({ track: 0, steps: [{ step: 2, vel: 81 }] });
  await d.st.ensurePatternContent(0, 0, true);
  assert.equal(p.drum[0][0][2], 81);
  assert.deepEqual({...p.drumDetails[0][0][2]}, content.details[2]);
  await d.st.clearDrumLockAt({ track: 0, pattern: 0, step: 2, field: 'panLock' });
  assert.equal(p.drumDetails[0][0][2].panLock, undefined);
  await d.st.toggleDrumStep({ track: 0, step: 2, on: false });
  assert.deepEqual({...p.drum[0][0]}, {});
  assert.deepEqual(d.files, []);
});

test('a cold Bluetooth cell and range loop through the same clock, and the repeat switch ends playback', async () => {
  for (const length of [1, 2]) {
    const d = device('SEQTRAK_Test蓝牙');
    d.st.model.bpm = 240;
    let cycles = 0;
    await d.st.previewSequenceRange({ project: 0, start: 0, end: length, tracks: [{ track: 7, pattern: 0 }],
      repeat: () => cycles < 2, onStep: step => { if (step === 0) cycles++; } });
    assert.equal(cycles, 2);
    assert.equal(d.packets.filter(f => f[0] === 0x97).length, 4);
    assert.equal(d.packets.filter(f => f[0] === 0x87).length, 4);
    assert.deepEqual(d.files, []);
  }
});

test('a partial note merge preserves separate strikes on the same key and step', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  const notes = [-10, 10].map(tickOffset => ({ step: 1, note: 60, vel: 90, tickOffset }));
  await d.st.setSynthNotes({ track: 7, pattern: 0, replace: false, notes });
  await d.st.setSynthNotes({ track: 7, pattern: 0, replace: false, notes: [{ ...notes[1], vel: 75 }] });
  assert.deepEqual(d.notes.slice(2).map(n => [128 * n[0] + n[1], n[4]]), [[110, 90], [130, 75]]);
  assert.deepEqual(d.files, []);
});

test('a stale second chord tone prevents the first write, including in a mixed edit', async () => {
  const d = device('SEQTRAK');
  await d.st.ensurePatternContent(7, 0);
  d.notes[1][4] = 80;
  await assert.rejects(d.st.setSynthNotes({ track: 7, pattern: 0, replace: true,
    notes: [{ step: 0, note: 60, vel: 83 }, { step: 0, note: 67, vel: 88 }] }), /已变化/);
  assert.deepEqual(d.notes.map(n => n[4]), [85, 80]);
  assert.equal(d.st.hasPatternContent(7, 0), false);
  assert.deepEqual(d.files, []);
});

test('replacing a chord handles notes whose device indices shift during deletion', async () => {
  const d = device('SEQTRAK_Test蓝牙');
  await d.st.setSynthNotes({ track: 7, pattern: 0, replace: true, notes: [{ step: 2, note: 62, vel: 77 }] });
  assert.deepEqual(d.notes.map(n => [n[3], n[4]]), [[62, 77]]);
  assert.deepEqual(d.files, []);
});

test('replacing a short drum pattern only deletes hits in the active length', async () => {
  const d = device('SEQTRAK_Test蓝牙'), deletes = [];
  d.st.on(e => {
    if (e.type === 'tx' && e.data[2] === 16 && e.data[6] === 0x70 && e.data[7] === 0x20 && e.data[8] === 0) deletes.push(e.data[9]);
  });
  await d.st.setDrumSteps({ track: 0, steps: [{ step: 2, vel: 90 }] });
  await d.st.setDrumSteps({ track: 0, replace: true, steps: [] });
  await d.st.setDrumSteps({ track: 0, replace: true, steps: [] });
  assert.deepEqual(deletes, [2]);
  assert.deepEqual(d.files, []);
});

test('drum edits check changed hits and a cold detail edit reloads only the requested cell', async () => {
  const d = device('SEQTRAK'), p = d.st.project();
  await d.st.setDrumSteps({ track: 0, steps: [{ step: 1, vel: 85 }, { step: 2, vel: 90 }] });
  p.drum[0][0][2] = 81;
  await assert.rejects(d.st.setDrumSteps({ track: 0, steps: [{ step: 1, vel: 79 }, { step: 2, vel: 88 }] }), /已变化/);
  assert.equal(d.st.hasPatternContent(0, 0), false);
  p.drum[0][0] = {};
  await d.st.setDrumStepDetail({ track: 0, step: 2, field: 'microTiming', value: 7 });
  assert.equal(p.drum[0][0][1], undefined);
  assert.equal(p.drum[0][0][2], 90);
  assert.equal(d.st.hasPatternContent(0, 0), false);
  await d.st.ensurePatternContent(0, 0);
  assert.equal(p.drum[0][0][1], 85);
  await d.st.ensurePatternContent(0, 0, true);
  assert.equal(p.drumDetails[0][0][2].microTiming, 7);
  assert.deepEqual(d.files, []);
});


test('reopening the same slot on USB never authorizes a write against Bluetooth cache', async () => {
  const d = device('SEQTRAK_Test蓝牙'), projects = [];
  d.st.on(e => { if (e.type === 'change' && e.what === 'project') projects.push(e.reconnected); });
  await d.st.ensurePatternContent(7, 0);
  const expected = { notes: structuredClone(d.st.project().notes[7][0]) };
  const content = structuredClone(expected);
  content.notes[0].vel = 125;
  d.notes[0][4] = 65;
  d.rebind('SEQTRAK', 0);
  assert.equal(d.st.hasPatternContent(7, 0), false);
  await assert.rejects(d.st.editPatternRange({ track: 7, pattern: 0, target: 'device', start: 0, length: 1, expected, content }), /已改动/);
  assert.equal(d.st.project().notes[7][0][0].vel, 65);
  assert.equal(d.notes[0][4], 65);
  assert.deepEqual(d.files, []);
  d.rebind('SEQTRAK', 1);
  assert.deepEqual(projects, [true, false]);
});

for (const port of ['SEQTRAK', 'SEQTRAK_Test蓝牙']) {
  test(port + ' shares coverage for one drum hit, wrapped selections and the remaining table', async () => {
    const d = device(port), st = d.st;
    const requests = () => d.requests.filter(a => a[0] === 0x70).map(a => a[2]);
    const read = (start, length) => st.ensurePatternContent(0, 0, false, undefined, { start, length });
    await assert.rejects(st.previewSequenceRange({ start: 15, end: 16, tracks: [{track: 0, pattern: 0}] }), /没有鼓点/);
    assert.deepEqual(requests(), [15, 15, 15]);
    assert.deepEqual(Array.from(st.getState().tracks[0].observedSteps), [15]);
    assert.equal(st.getState().tracks[0].patternComplete, false);
    assert.equal(st.hasPatternContent(0, 0), false);
    assert.equal(st.hasPatternContent(0, 0, {start: 15, length: 1}), true);
    await Promise.all([read(14, 4), read(0, 2)]);
    assert.deepEqual(requests(), [15, 15, 15, 14, 14, 14, 0, 0, 0, 1, 1, 1]);
    await st.ensurePatternContent(0, 0);
    assert.equal(requests().length, 48);
    assert.equal(st.hasPatternContent(0, 0), true);
    d.rebind('SEQTRAK', 0);
    assert.equal(st.hasPatternContent(0, 0, {start: 15, length: 1}), false);
    assert.deepEqual(d.files, []);
  });
}

test('slot activation accepts an immediate notification or waits through an empty, old and missing report', async () => {
  for (const opts of [{ immediateProject: true, projectReplies: [] }, { projectReplies: [[], [0], null, [7]] }]) {
    const d = device('SEQTRAK', opts);
    await d.st.switchProject({ project: 7 });
    assert.equal(d.st.model.project, 7);
    assert.deepEqual(d.packets.filter(f => f[0] === 0xc0), [[0xc0, 7]]);
  }
});
test('a new MIDI connection cancels project confirmation without retrying the program change', async () => {
  const d = device('SEQTRAK', { projectReplies: [] });
  const change = d.st.switchProject({ project: 7 });
  await new Promise(resolve => setImmediate(resolve));
  d.rebind('SEQTRAK_Test蓝牙', 0);
  await assert.rejects(change, /连接已切换/);
  assert.equal(d.st.model.project, 0);
  assert.deepEqual(d.packets.filter(f => f[0] === 0xc0), [[0xc0, 7]]);
});


test('cold startup recovers a missing slot report without resending the handshake or switching projects', { timeout: 3000 }, async () => {
  const d = device('SEQTRAK', { coldStart: true, projectReplies: [null, [7]] });
  assert.equal(d.st.hasCurrentProject(), false);
  const ready = new Promise(resolve => {
    const off = d.st.on(e => {
      if (e.type === 'change' && e.what === 'project') { off(); resolve(); }
    });
  });
  d.st.requestAll();
  await ready;
  assert.equal(d.st.model.project, 7);
  assert.equal(d.requests.filter(a => a.join() === '1,16,21').length, 2);
  assert.equal(d.requests.filter(a => a.join() === '1,16,23').length, 1);
  assert.deepEqual(d.packets.filter(f => f[0] === 0xc0), []);
});
