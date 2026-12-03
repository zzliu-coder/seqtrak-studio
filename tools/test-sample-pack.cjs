// Run with node --test tools/test-sample-pack.cjs. No instrument is needed.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const createSamplePacks = require('../mcp/sample-pack');

function wav(rate = 44100) {
  const bytes = Buffer.alloc(44 + 800);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(800, 40);
  return bytes;
}

async function fixtures(t, names) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'seqtrak-pack-test-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const source = path.join(folder, 'source');
  await fs.mkdir(source);
  for (const file of names) {
    const destination = path.join(source, file);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, wav(file === 'invalid.wav' ? 48000 : 44100));
  }
  return { source, root: path.join(folder, 'jobs'), folder, transport: 'usb', project: 7, assignments: [] };
}

async function terminal(pack, id) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const status = await pack.status({ id });
    if (!['running', 'queued'].includes(status.status)) return status;
    await delay(10);
  }
  assert.fail('Sample pack did not reach a terminal state.');
}

test('preflight reports unsupported WAVs and sends nothing', async t => {
  const files = await fixtures(t, ['Drums/kick.WAV', 'invalid.wav', '__MACOSX/ghost.wav']);
  const pack = createSamplePacks({ root: files.root, storage: () => assert.fail('preflight has no device side effects') });
  const result = await pack.start(files);
  assert.equal(result.status, 'invalid');
  assert.equal(result.pcm_bytes, 800);
  assert.deepEqual(result.files.map(file => file.file), ['Drums/kick.WAV']);
  assert.match(result.rejected[0].error, /44\.1 kHz/);
  assert.deepEqual(await fs.readdir(files.root), []);
});

test('ZIP relative paths, assignment map and live slot counts reach the same driver', async t => {
  const files = await fixtures(t, ['Drums/[汤].wav', 'voice.wav']);
  const source = path.join(files.folder, 'pack.zip');
  execFileSync('python3', ['-m', 'zipfile', '-c', source, 'Drums', 'voice.wav'], { cwd: files.source });
  const uploads = [], assignments = [];
  const pack = createSamplePacks({ root: files.root, storage: async () => ({ freeSampleSlots: 2 }),
    upload: async (job, row, staged) => {
      assert.deepEqual(await fs.readFile(staged), wav());
      uploads.push(row.file);
      return { number: 514 + uploads.length, waveform: 8585 + uploads.length, frames: row.frames };
    },
    assign: async (job, row, key) => assignments.push({ project: job.project, asset: row.asset, key }),
  });
  const job = await pack.start({ ...files, source, assignments: [{ file: 'Drums/[汤].wav', key: 1 }, { file: 'Drums/[汤].wav', key: 7 }] });
  const done = await terminal(pack, job.job_id);
  assert.equal(done.status, 'completed');
  assert.equal(done.imported, 2);
  assert.equal(done.assigned, 2);
  assert.deepEqual(uploads, ['Drums/[汤].wav', 'voice.wav']);
  assert.deepEqual(assignments, [1, 7].map(key => ({ project: 7, asset: { number: 515, waveform: 8586, frames: 200 }, key })));
});

test('preflight prevents all writes when the device lacks sample slots', async t => {
  const files = await fixtures(t, ['a.wav', 'b.wav']);
  const pack = createSamplePacks({ root: files.root, storage: async () => ({ freeSampleSlots: 1 }),
    upload: () => assert.fail('transfer started before capacity check') });
  const job = await pack.start(files);
  const paused = await terminal(pack, job.job_id);
  assert.equal(paused.status, 'paused');
  assert.match(paused.error, /needs 2 sample slots.+1 free/);
  assert.equal(paused.imported, 0);
});

test('stop keeps the active upload receipt and pauses before assignment or the next file', async t => {
  const files = await fixtures(t, ['a.wav', 'b.wav']);
  const uploads = [], assignments = [];
  let signalStarted, releaseUpload;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const held = new Promise(resolve => { releaseUpload = resolve; });
  const uuid = '0123456789abcdef0123456789abcdef';
  const pack = createSamplePacks({ root: files.root, storage: async () => ({ freeSampleSlots: 2 }),
    upload: async (job, row) => {
      uploads.push(row.file);
      if (row.file === 'a.wav') { signalStarted(); await held; }
      return { number: 514 + uploads.length, waveform: 8585 + uploads.length, uuid };
    },
    assign: async (job, row) => assignments.push(row.file),
  });
  const job = await pack.start({ ...files, assignments: [{ file: 'a.wav', key: 1 }] });
  await started;
  assert.equal((await pack.status({ id: job.job_id, stop: true })).stop_requested, true);
  releaseUpload();
  const paused = await terminal(pack, job.job_id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.imported, 1);
  assert.equal(paused.files[0].asset.uuid, uuid);
  assert.deepEqual(uploads, ['a.wav']);
  assert.deepEqual(assignments, []);
  await pack.status({ id: job.job_id, resume: true });
  assert.equal((await terminal(pack, job.job_id)).status, 'completed');
  assert.deepEqual(uploads, ['a.wav', 'b.wav']);
  assert.deepEqual(assignments, ['a.wav']);
});

test('resume uses a late upload receipt and moves to the next WAV without replay', async t => {
  const files = await fixtures(t, ['a.wav', 'b.wav', 'c.wav']);
  const uploads = [];
  const late = { status: 'waiting_for_result', id: 'upload-b' };
  const pack = createSamplePacks({ root: files.root, storage: async () => ({ freeSampleSlots: 3 }),
    operation: id => id === late.id ? late : null,
    upload: async (job, row) => {
      uploads.push(row.file);
      if (row.file === 'b.wav') throw Object.assign(new Error('Timed out'), { code: 'OPERATION_TIMEOUT', operation: late });
      return { number: 514 + uploads.length, waveform: 8585 + uploads.length, frames: row.frames };
    },
  });
  const job = await pack.start(files);
  const paused = await terminal(pack, job.job_id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.files[1].operation_id, late.id);
  assert.deepEqual(uploads, ['a.wav', 'b.wav']);
  await pack.status({ id: job.job_id, resume: true });
  assert.equal((await terminal(pack, job.job_id)).status, 'paused');
  assert.deepEqual(uploads, ['a.wav', 'b.wav']);
  Object.assign(late, { status: 'succeeded', result: { number: 516, waveform: 8587, frames: 200 } });
  await pack.status({ id: job.job_id, resume: true });
  const done = await terminal(pack, job.job_id);
  assert.equal(done.status, 'completed');
  assert.equal(done.files[1].asset.number, 516);
  assert.deepEqual(uploads, ['a.wav', 'b.wav', 'c.wav']);
});

test('failed key assignment leaves the upload receipt available after a bridge restart', async t => {
  const files = await fixtures(t, ['a.wav']);
  const options = { root: files.root, storage: async () => ({ freeSampleSlots: 1 }),
    upload: async () => ({ number: 515, waveform: 8586, frames: 200 }),
    assign: async () => { throw new Error('The project was switched.'); },
  };
  const pack = createSamplePacks(options);
  const job = await pack.start({ ...files, assignments: [{ file: 'a.wav', key: 1 }] });
  const paused = await terminal(pack, job.job_id);
  assert.equal(paused.imported, 1);
  assert.equal(paused.assigned, 0);
  const reopened = createSamplePacks({ ...options, upload: () => assert.fail('must not re-upload the sample'),
    assign: async () => ({ waveform: 8586, endFrame: 199 }) });
  const saved = JSON.parse(await fs.readFile(paused.report_path, 'utf8'));
  assert.equal(saved.files[0].asset.number, 515);
  await reopened.status({ id: job.job_id, resume: true });
  const done = await terminal(reopened, job.job_id);
  assert.equal(done.status, 'completed');
  assert.equal(done.assigned, 1);
});
