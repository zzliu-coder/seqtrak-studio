'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { captureDrumSample } = require('../mcp/tools/drum-sample');

async function fixture(t, { samples = [], state = {}, onArm } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seqtrak-oneshot-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'take.wav'), events = [];
  const status = { midiConnected: true, playing: false, recording: false, sampling: false,
    project: 3, tracks: [{ track: 1, type: 'drum', muted: false }], ...state };
  const liveTool = async (name, args) => {
    events.push(name);
    if (name === 'get_state') return { state: status };
    if (name === 'read_track_sound') return { name: 'Test Kick', bank: 0, program: 7 };
    assert.equal(name, 'preview_note');
    assert.deepEqual(args, { track: 1, velocity: 108, durationMs: 180 });
  };
  const record = async (file, seconds, {beforeHit, onReady}) => {
    events.push('input-frames-ready');
    onArm?.(status);
    await beforeHit();
    events.push('armed');
    await onReady();
    assert.equal(seconds, 4);
    const pcm = Buffer.alloc(44100 * 4);
    for (const [frame, left, right] of samples) {
      pcm.writeInt16LE(left, frame * 4);
      pcm.writeInt16LE(right, frame * 4 + 2);
    }
    // A padded Core Audio RIFF chunk precedes the recorded samples.
    const head = Buffer.alloc(66);
    head.write('RIFF'); head.writeUInt32LE(head.length + pcm.length - 8, 4);
    head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.write('JUNK', 36); head.writeUInt32LE(13, 40); head.write('data', 58); head.writeUInt32LE(pcm.length, 62);
    await fs.writeFile(file, Buffer.concat([head, pcm]));
    return { frames: 44100, preroll_frames: 4096, preroll_peak: 0 };
  };
  return { target, events, run: () => captureDrumSample({project: 3, track: 'kick', velocity: 108, path: target}, {liveTool, record}) };
}

test('one hit after ready, preserving stereo attack and delayed tail at original levels', async t => {
  const hit = await fixture(t, {samples: [[8200, 0, 13], [8202, 30000, -21000], [20100, 21, 0]]});
  const result = await hit.run(), wav = await fs.readFile(hit.target);
  assert.equal(result.sound.name, 'Test Kick');
  assert.equal(result.path, hit.target);
  assert.equal(wav.readUInt32LE(40), result.frames * 4);
  assert.equal(wav.readInt16LE(44 + 88 * 4 + 2), 13);
  assert.equal(wav.readInt16LE(44 + 90 * 4), 30000);
  assert.equal(wav.readInt16LE(44 + (20100 - 8200 + 88) * 4), 21);
  assert.equal(result.frames, 88 + 20100 - 8200 + 1 + 2205);
  assert.deepEqual(hit.events, ['get_state','input-frames-ready','read_track_sound','get_state','armed','preview_note','get_state']);
  await assert.rejects(hit.run(), /new WAV/);
});

test('silent, weak and unfinished hits produce no output sample', async t => {
  for (const [samples, cause] of [[[], /distinct/], [[[8000, 60, 0]], /distinct/], [[[44098, 6000, 0]], /still sounding/]]) {
    const hit = await fixture(t, {samples});
    await assert.rejects(hit.run(), cause);
    assert.deepEqual(await fs.readdir(path.dirname(hit.target)), []);
  }
});

test('offline, active transport, changed project or converted drum cannot trigger a hit', async t => {
  for (const state of [{midiConnected:false}, {playing:true}, {recording:true}, {recordPending:true}, {project:2}, {tracks:[{track:1,type:'drumkit'}]}]) {
    const hit = await fixture(t, {state});
    await assert.rejects(hit.run());
    assert.deepEqual(hit.events, ['get_state']);
  }
  const hit = await fixture(t, {onArm: s => {s.recording = true;}});
  await assert.rejects(hit.run(), /finish recording/);
  assert.equal(hit.events.includes('preview_note'), false);
});

test('recorder waits for both native readiness signals; a noisy preroll blocks the MIDI hit', async t => {
  const cp = require('node:child_process'), execFile = cp.execFile;
  const modulePath = require.resolve('../mcp/usb-audio');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seqtrak-capture-handshake-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const marker = path.join(dir, 'protocol.log');
  // A synthetic child implements the same line protocol as the native recorder.
  const stub = `
    const fs = require('node:fs'), readline = require('node:readline');
    const marker = process.argv[1], noisy = process.argv[2] === 'true';
    const log = text => fs.appendFileSync(marker, text+'\\n');
    const lines = readline.createInterface({input:process.stdin});
    log('READY'); console.log('READY');
    lines.on('line', cmd => {
      log(cmd);
      if(cmd === 'ARM' && noisy) { console.error('USB mix already audible'); process.exit(1); }
      if(cmd === 'ARM') { log('ARMED'); console.log('ARMED'); }
      if(cmd === 'HIT') { console.log(JSON.stringify({preroll_frames:4096})); lines.close(); }
    });`;
  let noisy = false;
  t.mock.method(cp, 'execFile', (command,args,options,callback) => {
    assert.equal(command, '/usr/bin/swift');
    assert.deepEqual(args.slice(1), [path.join(dir,'native.wav'),'4','--single-hit']);
    return execFile(process.execPath,['-e',stub,marker,String(noisy)],options,callback);
  });
  delete require.cache[modulePath];
  const {captureUsb} = require(modulePath);
  const run = () => captureUsb(path.join(dir,'native.wav'),4,{
    beforeHit: () => fs.appendFile(marker,'state-checked\n'),
    onReady: () => fs.appendFile(marker,'midi-hit\n'),
  });
  const receipt = await run();
  assert.equal(receipt.preroll_frames,4096);
  assert.equal(await fs.readFile(marker,'utf8'),'READY\nstate-checked\nARM\nARMED\nmidi-hit\nHIT\n');
  await fs.writeFile(marker,''); noisy = true;
  await assert.rejects(run(),/already audible/);
  assert.equal(await fs.readFile(marker,'utf8'),'READY\nstate-checked\nARM\n');
  delete require.cache[modulePath];
});
