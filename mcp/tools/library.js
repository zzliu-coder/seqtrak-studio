'use strict';

const path = require('node:path');
const createSamplePacks = require('../sample-pack');
const bridge = require('../bridge/commands');
const { ToolError, log } = require('../runtime');
const {
  int, bool, parseTrack, localPath, FILE_TRANSPORT, fileTransport,
  SAMPLER_KEY_PROP, DRUM_TRACK_PROP, PROJECT_PROP, ARCHIVE_SUFFIX,
} = require('./model');
const { pageCall, fileCall, T_SLOW, T_FILES } = require('./page');

const samplePacks = createSamplePacks({
  storage: job => fileCall('import_sample_pack', 'readSamplePackStorage', {
    transport: job.transport, project: job.project == null ? null : job.project - 1, pack: true,
  }, {}),
  upload: (job, row, source) => fileCall('import_sample_pack', 'importAssetFile', {
    kind: 'sample', name: path.posix.basename(row.file), project: job.project == null ? null : job.project - 1,
    transport: job.transport, pack: true,
  }, { source }),
  assign: (job, row, key) => fileCall('import_sample_pack', 'assignSampleFile', {
    ...row.asset, project: job.project - 1, key: key - 1, transport: job.transport, pack: true,
  }, {}),
  operation: id => bridge.operationStatus(id, true),
  log,
});

module.exports = [
  {
    name: 'read_content_catalog',
    description: 'Search Studio’s shared factory and device library by number, name, category, or tags. Filter by sound or sample. Results include Bank/Program and local favorite state. Installed entries are refreshed when Studio is connected and idle.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', enum: ['sound', 'sample'] }, query: { type: 'string' },
      offset: { type: 'integer', minimum: 0, maximum: 20000 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
    } },
    handler: async (a) => {
      const limit = int(a.limit, 'limit', 1, 100, 30), offset = int(a.offset, 'offset', 0, 20000, 0);
      if (a.kind != null && !['sound', 'sample'].includes(a.kind)) throw new ToolError('"kind" must be sound or sample.');
      const result = await pageCall('read_content_catalog', 'readMediaLibrary', { kind: a.kind, query: String(a.query ?? ''), offset, limit }, T_SLOW);
      return { ok: true, ...result };
    },
  },
  {
    name: 'backup_projects',
    description: 'Save a Studio project archive to a new local .json.gz file. Provide a project to back up one slot, or omit it for all eight. Requires hosted Studio and a stopped SEQTRAK. Studio selects the file route automatically.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: {
      path: { type: 'string', description: 'Absolute path to the new .json.gz archive.' }, project: PROJECT_PROP, transport: FILE_TRANSPORT,
    } },
    handler: async (a) => {
      const output = localPath(a.path, 'path', ARCHIVE_SUFFIX), project = int(a.project, 'project', 1, 8, null);
      return fileCall('backup_projects', 'backupArchive', { project: project === null ? null : project - 1, transport: fileTransport(a.transport) }, { output });
    },
  },
  {
    name: 'restore_project',
    description: 'Overwrite a specified project slot from a local Studio archive only when explicitly approved. Saves the current target before writing, installs any needed library assets, and verifies the restored project by reading it back. Supply source_project for multi-slot archives.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path', 'project'], properties: {
      path: { type: 'string', description: 'Absolute path to a Studio project .json.gz or .json archive.' },
      project: PROJECT_PROP, source_project: PROJECT_PROP, transport: FILE_TRANSPORT,
      backup_path: { type: 'string', description: 'Optional absolute path to save the previous project as .json.gz. Defaults to a new file next to the source archive.' },
    } },
    handler: async (a) => {
      const source = localPath(a.path, 'path', /\.json(?:\.gz)?$/i);
      const project = int(a.project, 'project', 1, 8), sourceSlot = int(a.source_project, 'source_project', 1, 8, null);
      const output = a.backup_path == null ? path.join(path.dirname(source), `seqtrak-project-${project}-before-${Date.now()}.json.gz`) :
        localPath(a.backup_path, 'backup_path', ARCHIVE_SUFFIX);
      return fileCall('restore_project', 'restoreArchive', { project: project - 1, source: sourceSlot, transport: fileTransport(a.transport) }, { source, output });
    },
  },
  {
    name: 'import_asset',
    description: 'Import and read back a local PCM WAV or a single SEQTRAK Sound SYX. For a WAV, pass project and key together to also assign the sample to that key in the active project. A WAV receipt has number, waveform and frames for later assignment. WAV: 44.1 kHz, 16 or 24 bit, mono or stereo, up to 16 seconds.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: {
      path: { type: 'string', description: 'Absolute path to the input WAV or sound SYX.' },
      transport: FILE_TRANSPORT, project: PROJECT_PROP, key: SAMPLER_KEY_PROP,
    } },
    handler: async (a) => {
      const source = localPath(a.path, 'path', /\.(wav|syx)$/i);
      const kind = /\.wav$/i.test(source) ? 'sample' : 'sound';
      const key = int(a.key, 'key', 1, 7, null), project = int(a.project, 'project', 1, 8, null);
      if ((key == null) !== (project == null) || key != null && kind !== 'sample') throw new ToolError('Supply both project and key to assign a WAV, or omit both to import into the library.');
      const transport = fileTransport(a.transport);
      const asset = await fileCall('import_asset', 'importAssetFile', {
        kind, name: path.basename(source), project: project == null ? null : project - 1, transport,
      }, { source });
      if (asset.blocked) throw new ToolError(asset.blocked);
      if (key == null) return asset;
      try {
        const { number, waveform, frames } = asset;
        const result = await fileCall('assign_imported_sample', 'assignSampleFile', { number, waveform, frames, project: project - 1, key: key - 1, transport }, {});
        return { ...asset, assignment: result.blocked ? { ok: false, error: result.blocked, project, key } : { ...result, project, key } };
      } catch (error) {
        return { ...asset, assignment: { ok: false, error: error.message, ...(error.operation ? { operation: error.operation } : {}), project, key } };
      }
    },
  },
  {
    name: 'assign_imported_sample',
    description: 'Assign an already imported WAV to a SAMPLER key in the current project using number, waveform and frames from the WAV import receipt. Verifies the key assignment and playback range without uploading the sample again.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['number', 'waveform', 'frames', 'project', 'key'], properties: {
      number: { type: 'integer', minimum: 512, maximum: 1479 }, waveform: { type: 'integer', minimum: 8192, maximum: 16383 },
      frames: { type: 'integer', minimum: 1, maximum: 705600 }, project: PROJECT_PROP, key: SAMPLER_KEY_PROP, transport: FILE_TRANSPORT,
    } },
    handler: async a => {
      const project = int(a.project, 'project', 1, 8), key = int(a.key, 'key', 1, 7);
      const result = await fileCall('assign_imported_sample', 'assignSampleFile', {
        number: int(a.number, 'number', 512, 1479), waveform: int(a.waveform, 'waveform', 8192, 16383),
        frames: int(a.frames, 'frames', 1, 705600), project: project - 1, key: key - 1, transport: fileTransport(a.transport),
      }, {});
      if (result.blocked) throw new ToolError(result.blocked);
      return { ...result, project, key };
    },
  },
  {
    name: 'import_sample_pack',
    description: 'Preflight and import the local WAV files in a folder (including subfolders) or ZIP. With dry_run, checks WAV files without writing. Otherwise starts a resumable job and checks free sample slots before uploading. Optional assignments map relative WAV paths to SAMPLER keys in the active project.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: {
      path: { type: 'string', description: 'Absolute path to a folder or ZIP containing WAV files.' }, transport: FILE_TRANSPORT,
      dry_run: { type: 'boolean', default: false }, project: PROJECT_PROP,
      assignments: { type: 'array', maxItems: 7, items: { type: 'object', additionalProperties: false, required: ['file', 'key'], properties: {
        file: { type: 'string', description: 'Relative WAV path from the chosen folder or ZIP.' }, key: SAMPLER_KEY_PROP,
      } } },
    } },
    handler: async a => {
      const source = localPath(a.path, 'path', /./), project = int(a.project, 'project', 1, 8, null);
      const transport = fileTransport(a.transport), dryRun = bool(a.dry_run, 'dry_run', false);
      if (a.assignments != null && (!Array.isArray(a.assignments) || a.assignments.length > 7)) throw new ToolError('Supply at most seven SAMPLER key assignments.');
      const assignments = (a.assignments ?? []).map(({ file, key }) => ({ file, key: int(key, 'key', 1, 7) }));
      if (assignments.length && project == null) throw new ToolError('Supply the active project number when assigning SAMPLER keys.');
      if (new Set(assignments.map(row => row.key)).size !== assignments.length) throw new ToolError('Each SAMPLER key can receive only one WAV.');
      try { return await samplePacks.start({ source, project, transport, assignments, dryRun }); }
      catch (error) { throw new ToolError(error.message); }
    },
  },
  {
    name: 'sample_pack_status',
    description: 'Get progress and per-file receipts for a sample-pack job. Use stop=true to pause after the current device operation, or resume=true to continue from verified uploads. Review any unknown uploads before resuming.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['job_id'], properties: {
      job_id: { type: 'string' }, resume: { type: 'boolean', default: false }, stop: { type: 'boolean', default: false },
      skip_file: { type: 'string', description: 'Use with resume only after reviewing a WAV whose upload outcome could not be confirmed.' },
      offset: { type: 'integer', minimum: 0, maximum: 968 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
    } },
    handler: async a => {
      if (typeof a.job_id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(a.job_id)) throw new ToolError('Supply the job ID from import_sample_pack.');
      const resume = bool(a.resume, 'resume', false), stop = bool(a.stop, 'stop', false);
      if (resume && stop) throw new ToolError('Choose either stop or resume.');
      try {
        return await samplePacks.status({ id: a.job_id, resume, stop, skipFile: a.skip_file,
          offset: int(a.offset, 'offset', 0, 968, 0), limit: int(a.limit, 'limit', 1, 100, 30) });
      } catch (error) { throw new ToolError(error.message); }
    },
  },
  {
    name: 'delete_samples',
    description: 'Remove specific user samples from the shared device library using the active file route. First use dry_run=true to check all eight project slots. Use the exact number and UUID from the upload receipt or read_content_catalog. Run deletion only for samples the user explicitly asked to delete. Samples in use are kept.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['samples'], properties: {
      dry_run: { type: 'boolean', default: true },
      samples: { type: 'array', minItems: 1, maxItems: 64, items: {
        type: 'object', additionalProperties: false, required: ['number', 'uuid'], properties: {
          number: { type: 'integer', minimum: 512, maximum: 1479 }, uuid: { type: 'string', pattern: '^[0-9a-fA-F]{32}$' },
        },
      } },
    } },
    handler: async (a) => {
      if (!Array.isArray(a.samples) || !a.samples.length || a.samples.length > 64) throw new ToolError('Supply 1–64 user sample receipts.');
      const samples = a.samples.map(row => {
        if (typeof row?.uuid !== 'string' || !/^[0-9a-f]{32}$/i.test(row.uuid)) throw new ToolError('Supply the exact UUID from the device library.');
        return { number: int(row.number, 'number', 512, 1479), uuid: row.uuid.toLowerCase() };
      });
      if (new Set(samples.map(row => row.number)).size !== samples.length) throw new ToolError('List each sample number once.');
      const dryRun = bool(a.dry_run, 'dry_run', true);
      const result = await pageCall('delete_samples', 'deleteSamples', { samples, dryRun }, T_FILES);
      return { ok: dryRun || result.verified, dry_run: dryRun, ...result };
    },
  },
  {
    name: 'export_asset',
    description: 'Save a library entry from the instrument to a new local file over USB or Wi-Fi. A Sound uses .syx. A sample with recorded audio can use .wav. Use .syx to preserve its SEQTRAK settings. Look up the number with read_content_catalog.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['kind', 'number', 'path'], properties: {
      kind: { type: 'string', enum: ['sound', 'sample'] }, number: { type: 'integer', minimum: 0, maximum: 16383 },
      path: { type: 'string', description: 'Absolute path to the new .syx or .wav file.' },
      transport: FILE_TRANSPORT,
    } },
    handler: async (a) => {
      if (a.kind !== 'sample' && a.kind !== 'sound') throw new ToolError('"kind" must be sound or sample.');
      const number = int(a.number, 'number', 0, 16383);
      const output = localPath(a.path, 'path', a.kind === 'sound' ? /\.syx$/i : /\.(wav|syx)$/i);
      return fileCall('export_asset', 'exportAssetFile', {
        kind: a.kind, number, format: path.extname(output).slice(1).toLowerCase(), transport: fileTransport(a.transport),
      }, { output });
    },
  },
  {
    name: 'change_track_type',
    description: 'Switch one of the first seven tracks to Drum, DrumKit or Synth on the active project. This clears all six Patterns on that track. Only use when the user explicitly asks to change the type. Saves the original project before the change.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track', 'project', 'type', 'backup_path'], properties: {
      track: DRUM_TRACK_PROP, project: PROJECT_PROP, type: { type: 'string', enum: ['drum', 'drumkit', 'synth'] },
      backup_path: { type: 'string', description: 'Absolute path to a new .json.gz archive for this project.' },
    } },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum'), project = int(a.project, 'project', 1, 8) - 1;
      if (!['drum', 'drumkit', 'synth'].includes(a.type)) throw new ToolError('Choose drum, drumkit or synth.');
      const output = localPath(a.backup_path, 'backup_path', ARCHIVE_SUFFIX);
      return fileCall('change_track_type', 'changeTrackType', { track, project, type: a.type }, { output });
    },
  },
];
