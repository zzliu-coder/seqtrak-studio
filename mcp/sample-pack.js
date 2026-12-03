/* Validate and stage local WAV files before sending any device writes. */
'use strict';

const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const vm = require('node:vm');

const MAX_SAMPLES = 968;
const wavContext = { window: {} };
vm.runInNewContext(readFileSync(path.join(__dirname, '../src/library/wav-import.js'), 'utf8'), wavContext);
const { inspect } = wavContext.window.SeqtrakWavImport;

// Use the standard ZIP reader. Write each accepted entry to an internal numbered
// file so archive names never become filesystem destinations or shell arguments.
const STAGE_ZIP = String.raw`
import json, pathlib, shutil, sys, zipfile
source, target, count_limit = sys.argv[1:]
with zipfile.ZipFile(source) as archive:
    files = []
    for item in archive.infolist():
        name = item.filename
        parts = pathlib.PurePosixPath(name).parts
        if item.is_dir() or not name.lower().endswith('.wav'):
            continue
        if not parts or parts[0] == '/' or '..' in parts or '\\' in name:
            sys.exit('Invalid relative WAV path in the ZIP: ' + name)
        if any(part.startswith('.') or part == '__MACOSX' for part in parts):
            continue
        files.append(('/'.join(parts), item))
    files.sort(key=lambda member: member[0])
    if len(files) > int(count_limit):
        sys.exit('The pack exceeds the 968 user sample slots on SEQTRAK.')
    if len({name for name, _ in files}) != len(files):
        sys.exit('The ZIP contains duplicate WAV paths.')
    for index, (name, item) in enumerate(files):
        with archive.open(item) as data, open(pathlib.Path(target) / (str(index) + '.wav'), 'wb') as staged:
            shutil.copyfileobj(data, staged)
    print(json.dumps([name for name, _ in files]))
`;

async function listWavs(folder, relative = '') {
  const names = [];
  for (const entry of await fs.readdir(path.join(folder, relative), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
    const file = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) names.push(...await listWavs(folder, file));
    else if (entry.isFile() && /\.wav$/i.test(entry.name)) names.push(file);
  }
  return names;
}

async function stage(source, target) {
  const directory = (await fs.stat(source)).isDirectory();
  let rows;
  if (directory) {
    rows = (await listWavs(source)).sort();
    if (rows.length > MAX_SAMPLES) throw new Error('The pack exceeds the 968 user sample slots on SEQTRAK.');
  } else {
    if (!/\.zip$/i.test(source)) throw new Error('Choose an absolute path to a folder or ZIP containing WAV files.');
    const zip = await promisify(execFile)('python3', ['-c', STAGE_ZIP, source, target, String(MAX_SAMPLES)],
      { maxBuffer: 8 * 1024 * 1024 }).catch(error => {
      if (error.code === 'ENOENT') throw new Error('ZIP import needs Python 3. A folder of extracted WAV files also works.');
      throw new Error(error.stderr?.trim().split('\n').at(-1) || error.message);
    });
    rows = JSON.parse(zip.stdout);
  }
  if (!rows.length) throw new Error('No WAV files found.');

  const files = [], rejected = [];
  for (const [index, file] of rows.entries()) {
    const destination = path.join(target, index + '.wav');
    const input = directory ? path.join(source, file) : destination;
    try {
      const bytes = await fs.readFile(input);
      const { frames, channels } = inspect(bytes);
      if (directory) await fs.writeFile(destination, bytes);
      files.push({ index, file, frames, channels, pcmBytes: 2 * frames * channels, status: 'pending', assignments: [] });
    } catch (error) {
      rejected.push({ file, error: error.message });
    }
  }
  return { files, rejected };
}

function createSamplePacks({ storage, upload, assign, operation, log, root = path.join(os.tmpdir(), 'seqtrak-sample-packs') }) {
  const running = new Map();

  async function save(job) {
    const folder = path.join(root, job.job_id);
    const pending = path.join(folder, 'report.next.json');
    await fs.writeFile(pending, JSON.stringify(job, null, 2), { mode: 0o600 });
    await fs.rename(pending, path.join(folder, 'report.json'));
  }

  function summary(job, offset = 0, limit = 30) {
    const { files, ...rest } = job;
    return { ...rest, report_path: path.join(root, job.job_id, 'report.json'),
      total: files.length, imported: files.filter(row => row.status === 'imported').length,
      assigned: files.flatMap(row => row.assignments).filter(item => item.status === 'assigned').length,
      skipped: files.filter(row => row.status === 'skipped').length,
      files: files.slice(offset, offset + limit), offset };
  }

  function imported(row, result) {
    row.asset = { number: result.number, waveform: result.waveform, frames: result.frames ?? row.frames };
    if (result.uuid) row.asset.uuid = result.uuid;
    row.status = 'imported';
  }

  async function reconcile(job, item, onSuccess, isUpload) {
    if (item.operation_id) {
      const prior = operation(item.operation_id);
      if (prior?.status === 'succeeded') {
        if (prior.result.blocked) {
          delete item.operation_id;
          item.status = 'pending';
          return false;
        }
        onSuccess(prior.result);
        delete item.operation_id;
        delete item.error;
        await save(job);
        return true;
      }
      if (prior?.status === 'not_sent' || !isUpload && prior?.status === 'failed') {
        delete item.operation_id;
        item.status = 'pending';
      }
    }
    if (item.status === 'unknown' || item.status === 'running') {
      throw new Error(`Outcome unknown. Check operation ${item.operation_id || 'from the previous bridge session'} before continuing.`);
    }
    return false;
  }

  async function step(job, item, call, onSuccess, isUpload = false) {
    if (await reconcile(job, item, onSuccess, isUpload)) return;
    item.status = 'running';
    await save(job);
    try {
      const result = await call();
      if (result.blocked) {
        item.status = 'pending';
        throw new Error(result.blocked);
      }
      onSuccess(result);
      delete item.error;
    } catch (error) {
      item.error = error.message;
      if (error.code === 'OPERATION_PENDING' || error.operation?.status === 'not_sent') {
        item.status = 'pending';
      } else if (item.status === 'running') {
        item.status = isUpload || ['waiting_for_result', 'unknown'].includes(error.operation?.status) ? 'unknown' : 'pending';
        if (error.operation?.id) item.operation_id = error.operation.id;
      }
      throw error;
    } finally {
      await save(job);
    }
  }

  function run(job) {
    job.status = 'running';
    delete job.error;
    delete job.stop_requested;
    const finished = (async () => {
      try {
        await save(job);
        // Reconcile in-flight uploads before counting remaining sample slots.
        for (const row of job.files.filter(entry => entry.status === 'unknown' || entry.status === 'running')) {
          job.active_file = row.file;
          await reconcile(job, row, result => imported(row, result), true);
        }
        const capacity = await storage(job);
        if (capacity.blocked) throw new Error(capacity.blocked);
        job.free_sample_slots = capacity.freeSampleSlots;
        const needed = job.files.filter(row => row.status === 'pending').length;
        if (needed > job.free_sample_slots) throw new Error(`The pack needs ${needed} sample slots. SEQTRAK has ${job.free_sample_slots} free.`);
        for (const row of job.files) {
          if (job.stop_requested) break;
          const staged = path.join(root, job.job_id, row.index + '.wav');
          if (row.status === 'skipped') {
            await fs.rm(staged, { force: true });
            continue;
          }
          job.active_file = row.file;
          if (row.status === 'pending') await step(job, row, () => upload(job, row, staged), result => imported(row, result), true);
          await fs.rm(staged, { force: true });
          for (const destination of row.assignments) {
            if (job.stop_requested) break;
            if (destination.status === 'assigned') continue;
            await step(job, destination, () => assign(job, row, destination.key), result => {
              destination.status = 'assigned';
              destination.result = result;
            });
          }
        }
        job.status = job.stop_requested && job.files.some(row => row.status === 'pending' ||
          row.assignments.some(destination => destination.status === 'pending')) ? 'paused' :
          job.files.some(row => row.status === 'skipped') ? 'completed_with_skips' : 'completed';
        delete job.stop_requested;
        job.active_file = null;
      } catch (error) {
        job.status = 'paused';
        job.error = error.message;
      } finally {
        await save(job);
      }
    })().catch(error => {
      job.status = 'paused';
      job.error = 'Could not save the sample pack report: ' + error.message;
      log?.(job.error);
    }).finally(() => running.delete(job.job_id));
    running.set(job.job_id, { job, finished });
  }

  return {
    async start({ source, transport, project, assignments, dryRun }) {
      const job_id = randomUUID();
      const folder = path.join(root, job_id);
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      await fs.mkdir(folder, { mode: 0o700 });
      let keep = false;
      try {
        const { files, rejected } = await stage(source, folder);
        const byName = new Map(files.map(row => [row.file, row]));
        for (const { file, key } of assignments) {
          const row = byName.get(file);
          if (!row) throw new Error(`No valid WAV matching assignment: ${file}`);
          row.assignments.push({ key, status: 'pending' });
        }
        const pcm_bytes = files.reduce((total, row) => total + row.pcmBytes, 0);
        if (dryRun || rejected.length) {
          return { ok: !rejected.length, status: rejected.length ? 'invalid' : 'preview',
            total: files.length + rejected.length, pcm_bytes, files, rejected };
        }
        const job = { job_id, source, transport, project, pcm_bytes, status: 'queued', files };
        await save(job);
        if (running.size) throw new Error('Another sample pack is being imported. Check its progress before starting a new pack.');
        keep = true;
        run(job);
        return { ok: true, ...summary(job) };
      } finally {
        if (!keep) await fs.rm(folder, { recursive: true, force: true });
      }
    },
    async status({ id, resume, stop, skipFile, offset, limit }) {
      const active = running.get(id);
      if (active?.job.status === 'running') {
        if (stop) active.job.stop_requested = true;
        return { ok: true, ...summary(active.job, offset, limit) };
      }
      if (active) {
        // A paused job is resumable once its last receipt has reached disk.
        await active.finished;
        if (!resume) return { ok: true, ...summary(active.job, offset, limit) };
      }
      const file = path.join(root, id, 'report.json');
      const job = JSON.parse(await fs.readFile(file, 'utf8').catch(error => {
        if (error.code === 'ENOENT') throw new Error('Unknown sample pack job ID.');
        throw error;
      }));
      if (running.has(id)) return this.status({ id, resume, stop, skipFile, offset, limit });
      if (job.status === 'running' || job.status === 'queued') {
        job.status = 'paused';
        job.error = 'The bridge restarted. Resume the job to continue from the saved report.';
      }
      if (resume && job.status === 'paused') {
        if (skipFile) {
          const row = job.files.find(entry => entry.file === skipFile && ['unknown', 'running'].includes(entry.status));
          if (!row) throw new Error('Only skip a WAV whose upload outcome is unknown.');
          const prior = operation(row.operation_id);
          if (prior?.status === 'waiting_for_result') throw new Error('The original WAV upload is still running.');
          if (prior?.status === 'succeeded') throw new Error('The original WAV upload succeeded. Resume without skipping it.');
          row.status = 'skipped';
        }
        if (running.size) throw new Error('Another sample pack is being imported. Check its progress before resuming.');
        run(job);
      }
      return { ok: true, ...summary(job, offset, limit) };
    },
  };
}

module.exports = createSamplePacks;
