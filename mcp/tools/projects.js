'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { captureUsb } = require('../usb-audio');
const { ToolError, log } = require('../runtime');
const {
  int, bool, parseTrack, optPattern, parseDrumSteps, parseSynthNotes,
  humanizeSynthDump, localPath, TRACK_PROP, PATTERN_PROP, LENGTH_PROP, SCENE_PROP,
  PROJECT_PROP, SONG_PROP, parseSong, humanSong, DRUM_STEP_RANGES, SYNTH_NOTES_PROP,
} = require('./model');
const { pageCall, done, T_FAST, T_MED, T_SLOW, T_FILES } = require('./page');

module.exports = [
  {
    name: 'save_temporary_project',
    description: 'Save a temporary restore point on the SEQTRAK for the specified active, stopped project. Replaces the existing temporary restore point. It is cleared when switching projects or powering off. This is the same action as Studio’s “在真机暂存”.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project'], properties: { project: PROJECT_PROP } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8);
      await pageCall('save_temporary_project', 'saveTemporaryProject', { project: project - 1 }, T_MED);
      return { ok: true, project, temporarySaved: true };
    },
  },
  {
    name: 'restore_temporary_project',
    description: 'Restore the single temporary restore point on the active, stopped SEQTRAK and read the project back. This replaces newer device edits. Use only when the user explicitly requests restoring this project.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project'], properties: { project: PROJECT_PROP } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8);
      await pageCall('restore_temporary_project', 'restoreTemporaryProject', { project: project - 1 }, T_FILES);
      return { ok: true, project, restored: true, readBack: true };
    },
  },
  {
    name: 'read_wifi_status',
    description: 'Check whether the SEQTRAK is on a Wi-Fi network. Returns the network name and device address if present. This does not change network settings or enter content transfer mode.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    handler: async () => {
      const result = await pageCall('read_wifi_status', 'readWifiStatus', {}, T_FAST);
      return { ok: true, connected: !!result, ...result };
    },
  },
  {
    name: 'switch_project',
    description: 'Switch the SEQTRAK to project 1–8. Unsaved changes in the current project may be lost on the device — confirm with the user first if unsure.',
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'integer', minimum: 1, maximum: 8 } },
      required: ['project'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8) - 1;
      return done(`Switched to project ${project + 1}`, await pageCall('switch_project', 'switchProject', { project }, T_MED));
    },
  },
  {
    name: 'read_project_synth',
    description: 'Read Synth, DX, Sampler, and DrumKit notes from the device. Supply the physical track and its active Pattern for a direct MIDI read on tracks 8 through 11. Other scopes use the project file. A full read of the current project also refreshes its drum Patterns.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'integer', minimum: 1, maximum: 8, description: 'Project 1–8 (default: current project).' },
        track: TRACK_PROP,
        pattern: { type: 'integer', minimum: 1, maximum: 6 },
      },
      additionalProperties: false,
    },
    handler: async (a) => {
      const p = int(a.project, 'project', 1, 8, null);
      const project = p === null ? null : p - 1;
      const fTrack = a.track === undefined || a.track === null || a.track === '' ? null : parseTrack(a.track);
      const fPattern = optPattern(a.pattern);
      const r = await pageCall('read_project_synth', 'readProjectSynth', { project, track: fTrack, pattern: fPattern }, T_SLOW);
      const h = humanizeSynthDump(r, fTrack, fPattern);
      return h && typeof h === 'object' && !Array.isArray(h) ? Object.assign({ ok: true }, h) : { ok: true, page: h };
    },
  },
  {
    name: 'read_song',
    description: 'Read the current project’s Song scenes from the instrument. Patterns and project numbers are 1-based. Keep the returned song as base if you plan to write an edit.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => humanSong(await pageCall('read_song', 'readSong', {}, T_MED)),
  },
  {
    name: 'write_song',
    description: 'Replace the current project’s Song arrangement and verify by reading it back. First use read_song for project and base. Copy base into scenes and edit the desired rows. Requires the device to be stopped.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'base', 'scenes'], properties: {
      project: { type: 'integer', minimum: 1, maximum: 8 }, base: SONG_PROP, scenes: { ...SONG_PROP, minItems: 1 },
    } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8) - 1;
      const base = parseSong(a.base, 'base', 0), scenes = parseSong(a.scenes, 'scenes', 1);
      return humanSong(await pageCall('write_song', 'writeSong', { project, base, scenes }, T_SLOW));
    },
  },
  {
    name: 'write_project_draft',
    description: 'Preview or write several track Patterns and optional Song changes in one SEQTRAK project transfer. Use dry_run=true first. Specify the active stopped project, use steps for ordinary Drum and notes for Synth, DX, DrumKit or SAMPLER. Use read_song to get the original Song base when editing scenes. Returns per-Pattern and per-scene readback, including changes that reached the device after an interrupted write.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project'], properties: {
      project: PROJECT_PROP, dry_run: { type: 'boolean', default: true },
      patterns: { type: 'array', maxItems: 66, items: {
        type: 'object', additionalProperties: false, required: ['track', 'pattern'], properties: {
          track: TRACK_PROP, pattern: PATTERN_PROP, length: LENGTH_PROP, replace: { type: 'boolean', default: true },
          steps: { type: 'array', maxItems: 128, items: { anyOf: [
            { type: 'integer', minimum: 1, maximum: 128 },
            { type: 'object', additionalProperties: false, required: ['step'], properties: {
              step: { type: 'integer', minimum: 1, maximum: 128 }, vel: { type: 'integer', minimum: 1, maximum: 127 },
              ...Object.fromEntries(Object.entries(DRUM_STEP_RANGES).map(([key, [minimum, maximum]]) => [key, { type: 'integer', minimum, maximum }])),
            } },
          ] } },
          notes: SYNTH_NOTES_PROP,
        },
      } },
      song: { type: 'object', additionalProperties: false, required: ['base', 'scenes'], properties: {
        base: SONG_PROP, scenes: { ...SONG_PROP, minItems: 1 },
      } },
    } },
    handler: async a => {
      const project = int(a.project, 'project', 1, 8) - 1, dryRun = bool(a.dry_run, 'dry_run', true);
      const rows = a.patterns ?? [];
      if (!Array.isArray(rows) || rows.length > 66 || !rows.length && !a.song) throw new ToolError('Supply one or more Patterns or a Song edit.');
      const seen = new Set();
      const patterns = rows.map(row => {
        const track = parseTrack(row?.track), pattern = optPattern(row?.pattern);
        const key = track + ':' + pattern, length = int(row.length, 'length', 1, 128, null);
        if (pattern === null || seen.has(key)) throw new ToolError('Specify each track and Pattern once.');
        seen.add(key);
        if (Array.isArray(row.steps) === Array.isArray(row.notes)) throw new ToolError('Supply either steps or notes for each Pattern.');
        const data = {};
        if (Array.isArray(row.steps)) {
          const details = new Map(row.steps.filter(step => step && typeof step === 'object').map(step =>
            [int(step.step, 'step', 1, 128) - 1, Object.fromEntries(Object.entries(DRUM_STEP_RANGES)
              .filter(([field]) => step[field] !== undefined)
              .map(([field, [lo, hi]]) => [field, int(step[field], field, lo, hi)]))]));
          data.steps = parseDrumSteps(row.steps, 100).map(step => ({ ...step, detail: details.get(step.step) }));
        } else {
          data.notes = parseSynthNotes(row.notes);
          if (data.notes.some(note => note.step === 0 && note.tickOffset < 0)) throw new ToolError('A note cannot start before step 1.');
        }
        return { track, pattern, length, replace: bool(row.replace, 'replace', true), ...data };
      });
      const song = a.song && { base: parseSong(a.song.base, 'song.base', 0), scenes: parseSong(a.song.scenes, 'song.scenes', 1) };
      const result = await pageCall('write_project_draft', 'writeProjectDraft', { project, patterns, song, dryRun }, T_FILES);
      return { ok: dryRun || result.verified, ...result };
    },
  },
  {
    name: 'play_song',
    description: 'Read the Song first, then start playback from a scene. Optionally loop that scene. Use stop to finish.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { scene: SCENE_PROP, loop: { type: 'boolean' } } },
    handler: async (a) => {
      const scene = int(a.scene, 'scene', 1, 16, 1), loop = bool(a.loop, 'loop', false);
      await pageCall('play_song', 'playSong', { scene: scene - 1, loop }, T_FAST);
      return { ok: true, scene, loop, playing: true };
    },
  },
  {
    name: 'record_usb_audio',
    description: 'Save stereo audio from the SEQTRAK USB input on this Mac to a new WAV file. By default it records whatever the device plays without changing playback. To start a Song automatically once capture is ready, supply its current project and start scene. The receipt includes actual duration and peak signal.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path', 'seconds'], properties: {
      path: { type: 'string', description: 'Absolute path to a new .wav file.' },
      seconds: { type: 'integer', minimum: 1, maximum: 480 },
      project: PROJECT_PROP, scene: SCENE_PROP,
    } },
    handler: async a => {
      if (process.platform !== 'darwin') throw new ToolError('SEQTRAK USB recording requires macOS.');
      const output = localPath(a.path, 'path', /\.wav$/i), seconds = int(a.seconds, 'seconds', 1, 480);
      const scene = int(a.scene, 'scene', 1, 16, null), project = int(a.project, 'project', 1, 8, null);
      if (scene != null && project == null) throw new ToolError('Supply the active project when starting a Song.');
      if (fs.existsSync(output)) throw new ToolError('Choose a new recording path.');
      if (scene != null) {
        const state = await pageCall('record_usb_audio', 'getState', {}, T_FAST);
        if (state.project !== project - 1 || state.playing || state.recording) throw new ToolError('Select the requested project and stop playback first.');
        const song = await pageCall('record_usb_audio', 'readSong', {}, T_MED);
        if (song.project !== project - 1 || !song.song[scene - 1]) throw new ToolError('The requested project or scene is no longer active.');
      }
      const temporary = await fs.promises.mkdtemp(path.join(path.dirname(output), '.seqtrak-audio-'));
      const staged = path.join(temporary, 'take.wav');
      let started = false;
      try {
        const { frames, sample_rate, channels, peak } = await captureUsb(staged, seconds, {
          onReady: scene == null ? null : async () => {
            await pageCall('record_usb_audio', 'playSong', { scene: scene - 1, loop: false, project: project - 1 }, T_FAST);
            started = true;
          },
        });
        await fs.promises.link(staged, output);
        const hasSignal = peak > 32;
        return { ok: true, path: output, project, scene, sample_rate, channels, frames,
          seconds: frames / sample_rate, peak_dbfs: peak ? 20 * Math.log10(peak / 32768) : null, has_signal: hasSignal,
          warning: hasSignal ? undefined : 'WAV saved, but the SEQTRAK USB input delivered silence or a very low signal.' };
      } finally {
        await fs.promises.rm(temporary, { recursive: true, force: true });
        if (started) {
          const state = await pageCall('record_usb_audio', 'getState', {}, T_FAST).catch(() => null);
          if (state?.project === project - 1 && state.playing) await pageCall('record_usb_audio', 'stop', {}, T_FAST).catch(log);
        }
      }
    },
  },
  {
    name: 'launch_song_scene',
    description: 'While Song plays, queue a scene for the next transition. In stopped Song mode it selects the scene.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['scene'], properties: { scene: SCENE_PROP } },
    handler: async (a) => {
      const scene = int(a.scene, 'scene', 1, 16);
      const result = await pageCall('launch_song_scene', 'selectSongScene', { scene: scene - 1 }, T_FAST);
      return { ok: true, scene, queued: result?.pendingScene != null };
    },
  },
];
