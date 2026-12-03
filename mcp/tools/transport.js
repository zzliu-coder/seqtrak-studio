'use strict';

const bridge = require('../bridge/commands');
const { ToolError, NO_PAGE_MSG } = require('../runtime');
const {
  int, num, round, parseTrack, parseNote, noteName,
  humanizeState, TRACK_PROP, DRUM_TRACK_PROP, PATTERN_PROP, PROJECT_PROP,
} = require('./model');
const { pageCall, done, T_FAST, T_SLOW } = require('./page');

module.exports = [
  {
    name: 'get_state',
    description: 'Read the current Studio state: transport, BPM, project, settings and tracks. While a bridge command is active, returns the timestamped cached state and active operation instead of waiting behind it. Tracks, patterns and steps are 1-based. Call this before editing the device.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => {
      if (!bridge.pageConnected()) {
        return {
          ok: false,
          pageConnected: false,
          note: NO_PAGE_MSG,
          cachedState: bridge.lastState ? humanizeState(bridge.lastState) : null,
          cachedAt: bridge.lastStateAt ? new Date(bridge.lastStateAt).toISOString() : null,
        };
      }
      if (bridge.busy) {
        return {
          ok: bridge.lastState !== null, pageConnected: true, cached: true,
          cachedAt: bridge.lastStateAt ? new Date(bridge.lastStateAt).toISOString() : null,
          state: bridge.lastState ? humanizeState(bridge.lastState) : null,
          operation: bridge.operationStatus(bridge.busy.id, false),
        };
      }
      const s = await pageCall('get_state', 'getState', {}, T_FAST);
      bridge.setState(s);
      return { ok: true, pageConnected: true, state: humanizeState(s) };
    },
  },
  {
    name: 'get_operation_status',
    description: 'Look up a SEQTRAK bridge operation by operation_id, or list the active and recent operations if omitted. Works while Studio is busy. After a timeout, wait for the original result without resending the write. For an unknown or failed write, read back its target before making further changes.',
    inputSchema: { type: 'object', properties: { operation_id: { type: 'string' } }, additionalProperties: false },
    handler: async (a) => {
      if (a.operation_id !== undefined) {
        const operation = bridge.operationStatus(a.operation_id);
        if (!operation) throw new ToolError('Operation is missing from recent history. Read back its target on the device before retrying.');
        return { ok: true, operation };
      }
      return {
        ok: true,
        active: bridge.busy ? bridge.operationStatus(bridge.busy.id, false) : null,
        recent: bridge.history.filter(item => item.method !== 'getState' && item.id !== bridge.busy?.id)
          .slice(-10).reverse().map(item => bridge.operationStatus(item.id, false)),
      };
    },
  },
  {
    name: 'play',
    description: 'Start playback on the SEQTRAK.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => done('Playback started', await pageCall('play', 'play', {}, T_FAST)),
  },
  {
    name: 'stop',
    description: 'Stop playback on the SEQTRAK.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => done('Playback stopped', await pageCall('stop', 'stop', {}, T_FAST)),
  },
  {
    name: 'play_pattern',
    description: 'Start the current Patterns from the beginning on the native sequencer. Uses the device’s step locks and effects. Optionally assert the active project.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { project: PROJECT_PROP } },
    handler: async (a) => {
      const project = a.project === undefined ? undefined : int(a.project, 'project', 1, 8) - 1;
      return { ok: true, ...await pageCall('play_pattern', 'playPattern', { project }, T_FAST) };
    },
  },
  {
    name: 'set_panel_mode',
    description: 'Switch the stopped SEQTRAK to Pattern, Mixer, Song, or Scene mode without starting playback.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['mode'], properties: {
      mode: { type: 'string', enum: ['pattern', 'mixer', 'song', 'scene'] }, project: PROJECT_PROP,
    } },
    handler: async (a) => {
      if (!['pattern', 'mixer', 'song', 'scene'].includes(a.mode)) throw new ToolError('Choose pattern, mixer, song, or scene.');
      const project = a.project === undefined ? undefined : int(a.project, 'project', 1, 8) - 1;
      return { ok: true, ...await pageCall('set_panel_mode', 'setPanelMode', { mode: a.mode, project }, T_FAST) };
    },
  },
  {
    name: 'set_recording',
    description: 'Start or stop real-time note recording on the currently selected melodic track in sequencer mode. To choose the track, use select_track first. Starting can wait until the next launch boundary.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['on'],
      properties: { on: { type: 'boolean' } },
    },
    handler: async (a) => {
      if (typeof a.on !== 'boolean') throw new ToolError('"on" is required and must be a boolean.');
      const result = await pageCall('set_recording', 'setRecording', { on: a.on }, T_SLOW);
      return { ok: true, recording: result.recording };
    },
  },
  {
    name: 'preview_note',
    description: 'Audition a note on the SEQTRAK. Use a MIDI note number, a note name such as C3, or key 1–7 for SAMPLER and DrumKit. This sends a MIDI performance; the device may record it if recording is active.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['track'],
      properties: {
        track: TRACK_PROP,
        note: { anyOf: [{ type: 'integer', minimum: 0, maximum: 127 }, { type: 'string' }] },
        key: { type: 'integer', minimum: 1, maximum: 7 },
        velocity: { type: 'integer', minimum: 1, maximum: 127 },
        durationMs: { type: 'integer', minimum: 1, maximum: 6000, description: 'How long to hold the note. Defaults to 180 ms, or 1200 ms for SAMPLER keys.' },
      },
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const key = int(a.key, 'key', 1, 7, null);
      if (a.note != null && key !== null) throw new ToolError('Use either note or key.');
      const note = a.note == null ? null : parseNote(a.note, 'note');
      const vel = int(a.velocity, 'velocity', 1, 127, 100);
      const ms = int(a.durationMs, 'durationMs', 1, 6000, track === 10 && key !== null ? 1200 : 180);
      const result = await pageCall('preview_note', 'preview', { track, note, key: key === null ? null : key - 1, vel, ms }, T_FAST);
      if (!result) throw new ToolError('Connect to the SEQTRAK before auditioning a note.');
      return { ok: true, track: track + 1, note: noteName(result.note), midi: result.note, durationMs: ms };
    },
  },
  {
    name: 'preview_drum_step',
    description: 'Audition one ordinary Drum step on the connected SEQTRAK, using its velocity and supported step locks. Stop playback first. Restores and reads back temporarily adjusted track parameters. Does not reproduce preceding notes, step probability, or timing.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'track', 'pattern', 'step'],
      properties: { project: PROJECT_PROP, track: DRUM_TRACK_PROP, pattern: PATTERN_PROP, step: { type: 'integer', minimum: 1, maximum: 128 } } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8), track = parseTrack(a.track, 'drum');
      const pattern = int(a.pattern, 'pattern', 1, 6), step = int(a.step, 'step', 1, 128);
      const result = await pageCall('preview_drum_step', 'previewDrumStep', { project: project - 1, track, pattern: pattern - 1, step: step - 1 }, T_FAST);
      return { ...result, ok: true, project, track: track + 1, pattern, step };
    },
  },
  {
    name: 'preview_track_sound',
    description: 'Audition a library preset or sample on the connected SEQTRAK over MIDI without keeping it in the project. Temporarily loads the preset on a compatible ordinary Drum, Synth, DX, or SAMPLER track. Restores and reads back the original sound and mix values. Stop playback first.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'track', 'bank', 'program'],
      properties: { project: PROJECT_PROP, track: TRACK_PROP, bank: { type: 'integer', minimum: 0, maximum: 47 },
        program: { type: 'integer', minimum: 0, maximum: 127 }, key: { type: 'integer', minimum: 1, maximum: 7 } } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8), track = parseTrack(a.track);
      if (a.key != null && track !== 10) throw new ToolError('key applies to SAMPLER.');
      const key = a.key == null ? undefined : int(a.key, 'key', 1, 7) - 1;
      const bank = int(a.bank, 'bank', 0, track === 10 ? 11 : 47);
      const program = int(a.program, 'program', 0, track === 10 && bank === 11 ? 71 : 127);
      const result = await pageCall('preview_track_sound', 'previewTrackSound', { project: project - 1, track, bank, program, key }, T_FAST);
      return { ok: true, project, track: track + 1, bank, program, ...result };
    },
  },
  {
    name: 'read_sound_history',
    description: 'Read the next undo and redo labels from the active Studio session’s sound and effect history.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => {
      const result = await pageCall('read_sound_history', 'readSoundHistory', {}, T_FAST);
      return { ok: true, project: result.project + 1, undo: result.undo ?? null, redo: result.redo ?? null };
    },
  },
  {
    name: 'replay_sound_history',
    description: 'Undo or redo the latest supported sound or effect edit in the same history used by Studio. Writes the recorded value back to the named active project. Read the labels with read_sound_history.',
    inputSchema: { type: 'object', required: ['project', 'action'], additionalProperties: false,
      properties: { project: PROJECT_PROP, action: { type: 'string', enum: ['undo', 'redo'] } } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8);
      if (a.action !== 'undo' && a.action !== 'redo') throw new ToolError('Choose undo or redo.');
      const result = await pageCall('replay_sound_history', 'replaySoundHistory', { project: project - 1, action: a.action }, T_FAST);
      return { ok: true, project, action: a.action, ...result };
    },
  },
  {
    name: 'set_bpm',
    description: 'Set the project tempo in BPM (5–300). Typical: house 120–128, techno 125–135, hip-hop 85–95, drum & bass 170–175.',
    inputSchema: {
      type: 'object',
      properties: { bpm: { type: 'number', minimum: 5, maximum: 300, description: 'Tempo, rounded to an integer.' } },
      required: ['bpm'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const bpm = Math.round(num(a.bpm, 'bpm', 5, 300));
      return done(`BPM set to ${bpm}`, await pageCall('set_bpm', 'setBpm', { bpm }, T_FAST));
    },
  },
  {
    name: 'set_swing',
    description: 'Set swing as a tick offset for the off-beat 16ths: 0 = straight, positive = shuffle (≈ +15 light, +30 medium, +45 heavy), range −58…+58.',
    inputSchema: {
      type: 'object',
      properties: { swing: { type: 'integer', minimum: -58, maximum: 58 } },
      required: ['swing'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const swing = int(a.swing, 'swing', -58, 58);
      return done(`Swing set to ${swing}`, await pageCall('set_swing', 'setSwing', { swing }, T_FAST));
    },
  },
  {
    name: 'set_metronome',
    description: 'Turn the device metronome on or off.',
    inputSchema: {
      type: 'object',
      properties: { on: { type: 'boolean' } },
      required: ['on'],
      additionalProperties: false,
    },
    handler: async (a) => {
      if (typeof a.on !== 'boolean') throw new ToolError('"on" is required and must be a boolean.');
      return done('Metronome change sent', await pageCall('set_metronome', 'setMetronome', { on: a.on }, T_FAST));
    },
  },
];
