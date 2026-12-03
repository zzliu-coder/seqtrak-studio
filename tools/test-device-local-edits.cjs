// Exercise Studio's normal edit API using an in-memory instrument with two scenes and a chord.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function device(port, { ignoreMute = false } = {}) {
  const root = path.resolve(__dirname, '..');
  const context = vm.createContext({ console, structuredClone, performance, TextDecoder, TextEncoder,
    localStorage: { getItem: () => null, setItem() {} }, addEventListener() {},
    setTimeout: (fn, ms) => ms === 2200 ? setImmediate(fn) : fn, clearTimeout() {} });
  context.window = context;
  const html = fs.readFileSync(path.join(root, 'seqtrak-studio.html'), 'utf8');
  function load(file) { vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file }); }
  for (const [, file] of html.matchAll(/<script src="(src\/device\/[\w-]+\.js)"><\/script>/g)) {
    if (file.endsWith('/studio.js')) break;
    load(file);
  }
  const scene = { length: 16, patterns: Array(11).fill(0), muted: Array(11).fill(false),
    flags: 0, samplerMuteMask: 0, drumKitMuteMasks: Array(7).fill(0) };
  let rows = [structuredClone(scene), structuredClone(scene)], receive;
  const notes = [[0, 0, 0, 60, 85, 0, 0, 120], [0, 0, 0, 67, 90, 0, 0, 120]];
  const packets = [], files = [], requests = [];
  const image = { patternType: t => t < 7 ? 'drum' : 'synth', patternLength: () => 16,
    readDrumPattern: () => ({ steps: {}, details: {} }),
    readNotePattern: () => ({ length: 16, notes: notes.map(n => ({ step: 0, note: n[3], vel: n[4], gate: 120 })) }),
    readSong: () => structuredClone(rows), writeSong(next) { this.pending = structuredClone(next); } };
  const read = () => { files.push('read'); return image; };
  const write = async (img, start) => { await start(); rows = img.pending; files.push('write'); };
  context.createSeqtrakProjectTransfer = () => ({ receive() {}, withContent: perform => perform(),
    backup: read, restore: (img, label, from, to, project, start) => write(img, start) });
  context.SeqtrakWifi = { readProject: read, prepareProject: () => ({ image: read(), write, read }) };
  const reply = (a, v) => receive({ data: [240, 67, 16, 127, 28, 12, ...a, ...v, 247] });
  context.createSeqtrakMidi = cb => {
    receive = cb;
    const ports = [{ id: 'device', name: port }];
    return { isConnected: () => true, isDuplex: () => true, listPorts: () => ({ inId: 'device', outId: 'device', inputs: ports, outputs: ports }),
      send(frame) {
        const [hi, mid, lo] = frame.slice(6, 9), value = frame.slice(9, -1), addr = [hi, mid, lo];
        if (frame[2] === 48) {
          requests.push(addr);
          if (hi === 0x71 && mid === 0x40) {
            const r = rows[lo];
            reply(addr, r ? [0, r.length, ...r.patterns, r.flags, ...r.muted.map(Number), r.samplerMuteMask, ...r.drumKitMuteMasks] : []);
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
        } else if (hi === 0x72) notes.push(value);
        else if (hi === 0x73) notes[lo] = value;
        return true;
      } };
  };
  load('src/device/studio.js');
  reply([1, 16, 21], [0]);
  reply([1, 16, 32], [0]);
  return { st: context.ST, packets, files, requests, notes, rows: () => structuredClone(rows) };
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
