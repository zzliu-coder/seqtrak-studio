'use strict';

const { ToolError } = require('../runtime');
const { int, bool, tlabel, parseTrack, TRACK_PROP, PROJECT_PROP } = require('./model');
const { pageCall, done, T_FAST, T_MED } = require('./page');

module.exports = [
  {
    name: 'mute',
    description: 'Mute or unmute a track.',
    inputSchema: {
      type: 'object',
      properties: { track: TRACK_PROP, on: { type: 'boolean', description: 'true = mute (default), false = unmute.' } },
      required: ['track'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const on = bool(a.on !== undefined ? a.on : a.muted, 'on', true);
      return done(`${tlabel(track)} ${on ? 'muted' : 'unmuted'}`, await pageCall('mute', 'mute', { track, on }, T_FAST));
    },
  },
  {
    name: 'solo',
    description: 'Solo one track (only one track can be soloed). Call with on = false or without track to turn solo off.',
    inputSchema: {
      type: 'object',
      properties: { track: TRACK_PROP, on: { type: 'boolean', description: 'true (default) = solo this track; false = solo off.' } },
      additionalProperties: false,
    },
    handler: async (a) => {
      const on = bool(a.on, 'on', true);
      const hasTrack = a.track !== undefined && a.track !== null && a.track !== '';
      const track = on && hasTrack ? parseTrack(a.track) : -1;
      const r = await pageCall('solo', 'solo', { track }, T_FAST);
      return done(track >= 0 ? `Solo ${tlabel(track)}` : 'Solo off', r);
    },
  },
  {
    name: 'set_param',
    description: 'Send a MIDI CC to a track to change a sound/mix parameter, e.g. cc 74 cutoff, 71 resonance, 73 attack, 75 decay, 7 volume, 10 pan, 91 reverb, 94 delay, 25 drum pitch. See list_tracks_and_ccs for the full table and ranges.',
    inputSchema: {
      type: 'object',
      properties: {
        track: TRACK_PROP,
        cc: { type: 'integer', minimum: 0, maximum: 127 },
        value: { type: 'integer', minimum: 0, maximum: 127 },
      },
      required: ['track', 'cc', 'value'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const cc = int(a.cc, 'cc', 0, 127);
      const value = int(a.value, 'value', 0, 127);
      if (cc === 0 || cc === 32) throw new ToolError('CC 0/32 are bank select; use change_sound instead.');
      const r = await pageCall('set_param', 'setParam', { track, cc, value }, T_FAST);
      return done(`${tlabel(track)} CC${cc} = ${value}`, r);
    },
  },
  {
    name: 'change_sound',
    description: 'Change a track sound or a SAMPLER key assignment and read the sound name from the device. Track banks 0–31 are presets, 32–47 user. SAMPLER banks 0–3 are presets, 4–11 user (bank 11 ends at program 71).',
    inputSchema: {
      type: 'object',
      properties: {
        track: TRACK_PROP,
        bank: { type: 'integer', minimum: 0, maximum: 47 },
        program: { type: 'integer', minimum: 0, maximum: 127 },
        key: { type: 'integer', minimum: 1, maximum: 7, description: 'SAMPLER key. Defaults to the key selected on the device.' },
      },
      required: ['track', 'bank', 'program'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const bank = int(a.bank, 'bank', 0, 47);
      const program = int(a.program, 'program', 0, 127);
      const args = { track, bank, program };
      if (a.key != null) {
        if (track !== 10) throw new ToolError('key applies to SAMPLER.');
        args.key = int(a.key, 'key', 1, 7) - 1;
      }
      const r = await pageCall('change_sound', 'changeSound', args, T_FAST);
      return done(`${tlabel(track)} sound → bank ${bank}, program ${program}`, r);
    },
  },
  {
    name: 'read_track_sound',
    description: 'Read the assigned sound name and numbers from the device. Give key 1–7 for DrumKit or SAMPLER. This does not audition or apply a sound.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track'], properties: {
      track: TRACK_PROP, key: { type: 'integer', minimum: 1, maximum: 7 }, project: PROJECT_PROP,
    } },
    handler: async (a) => {
      const track = parseTrack(a.track), key = int(a.key, 'key', 1, 7, null);
      const project = a.project === undefined ? undefined : int(a.project, 'project', 1, 8) - 1;
      const sound = await pageCall('read_track_sound', 'readTrackSound', { track, ...(key != null && { key: key - 1 }), project }, T_FAST);
      return { ok: true, track: track + 1, ...(key != null && { key }), ...sound };
    },
  },
  {
    name: 'save_track_sound',
    description: 'Save the current sound of an ordinary Drum, Synth, or DX track as a new user sound on the SEQTRAK and read back its assignment. This changes the track’s assigned sound to the new copy. Use only when the user requests it.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'track'], properties: { project: PROJECT_PROP, track: TRACK_PROP } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8), track = parseTrack(a.track);
      if (track >= 10) throw new ToolError('Choose an ordinary Drum, Synth, or DX track.');
      const result = await pageCall('save_track_sound', 'saveTrackSound', { project: project - 1, track }, T_MED);
      return { ok: true, ...result, project, track: track + 1 };
    },
  },
  {
    name: 'select_sampler_key',
    description: 'Select and read back a SAMPLER key on the device without triggering its sound or starting capture.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['key'], properties: {
      key: { type: 'integer', minimum: 1, maximum: 7 }, project: PROJECT_PROP,
    } },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      const project = a.project === undefined ? undefined : int(a.project, 'project', 1, 8) - 1;
      await pageCall('select_sampler_key', 'selectSamplerKey', { key: key - 1, project, verify: true }, T_FAST);
      return { ok: true, key };
    },
  },
  {
    name: 'read_sampler_key',
    description: 'Read the assigned sound, playback mode, trim, loop, and tone settings of one SAMPLER key from the device.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['key'], properties: {
      key: { type: 'integer', minimum: 1, maximum: 7 }, project: PROJECT_PROP,
    } },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      const project = a.project === undefined ? undefined : int(a.project, 'project', 1, 8) - 1;
      return { ok: true, key, ...await pageCall('read_sampler_key', 'readSamplerKey', { key: key - 1, project }, T_FAST) };
    },
  },
];
