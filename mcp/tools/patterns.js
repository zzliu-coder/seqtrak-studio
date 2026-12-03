'use strict';

const { ToolError } = require('../runtime');
const {
  int, bool, tlabel, parseTrack, optPattern, parseDrumSteps,
  parseSynthNotes, TRACK_PROP, DRUM_TRACK_PROP, NOTE_TRACK_PROP, PATTERN_PROP, LENGTH_PROP,
  STEP_POSITION_PROP, PROJECT_PROP, DRUM_STEP_RANGES, DRUM_LOCK_FIELDS, SYNTH_NOTES_PROP,
} = require('./model');
const { pageCall, done, T_FAST, T_MED, T_SLOW, T_FILES } = require('./page');

module.exports = [
  {
    name: 'set_pattern',
    description: 'Switch a track at the next incoming MIDI clock boundary if next_quantize is true. Otherwise immediately switch a track (or all 11 tracks with track = "all") to a Pattern. Slots 4–6 need the project’s six-Pattern mode. Use set_pattern_count to change the range.',
    inputSchema: {
      type: 'object',
      properties: {
        track: {
          anyOf: [{ type: 'integer', minimum: 1, maximum: 11 }, { type: 'string' }],
          description: 'Track 1–11, a track name (kick, snare, …, sampler), or "all".',
        },
        pattern: { type: 'integer', minimum: 1, maximum: 6 },
        next_quantize: { type: 'boolean', description: 'Use the next Studio quantization boundary. Requires incoming MIDI clock.' },
      },
      required: ['track', 'pattern'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const pattern = int(a.pattern, 'pattern', 1, 6) - 1;
      if (typeof a.track === 'string' && a.track.trim().toLowerCase() === 'all') {
        if (a.next_quantize) throw new ToolError('Choose one track for a scheduled Pattern change');
        await pageCall('set_pattern', 'setPatternAll', { pattern }, T_FAST);
        return done(`All tracks switched to pattern ${pattern + 1}`);
      }
      const track = parseTrack(a.track);
      if (a.next_quantize) {
        const queued = await pageCall('set_pattern', 'schedulePattern', { track, pattern }, T_FAST);
        return done(`${tlabel(track)} scheduled for pattern ${pattern + 1}`, { track: track + 1, pattern: pattern + 1, atStep: queued.atStep });
      }
      return done(`${tlabel(track)} → pattern ${pattern + 1}`, await pageCall('set_pattern', 'setPattern', { track, pattern }, T_FAST));
    },
  },
  {
    name: 'preview_arrangement',
    description: 'Preview a five-section arrangement from the currently selected Patterns and mute states. Displays a Studio preview for the user to adopt. Makes no changes to the device or saved draft.',
    inputSchema: {
      type: 'object',
      properties: { bars: { type: 'integer', enum: [16, 24, 32], default: 16 } },
      additionalProperties: false,
    },
    handler: async (a) => {
      const bars = int(a.bars, 'bars', 16, 32, 16);
      if (![16, 24, 32].includes(bars)) throw new ToolError('Choose 16, 24 or 32 bars');
      const result = await pageCall('preview_arrangement', 'previewArrangement', { bars }, T_FAST);
      return done('Arrangement preview opened in Studio', {
        bars: result.bars,
        scenes: result.scenes.map((scene, index) => ({
          scene: index + 1, name: scene.name, bars: scene.length / 16,
          patterns: scene.patterns.map((pattern, track) => scene.muted[track] ? null : pattern + 1),
          cue: scene.cue,
        })),
      });
    },
  },
  {
    name: 'set_pattern_count',
    description: 'Set and read back the current project’s Pattern range for all tracks. Use 3 for A–C or 6 for A–F. Shrinking the range moves a track currently on D–F to C. Returns all 11 current Pattern numbers.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['count'],
      properties: { count: { type: 'integer', enum: [3, 6] } },
    },
    handler: async (a) => {
      const result = await pageCall('set_pattern_count', 'setPatternCount', { count: a.count }, T_FAST);
      return { ok: true, count: result.count, patterns: result.patterns.map(pattern => pattern + 1) };
    },
  },
  {
    name: 'set_pattern_length',
    description: 'Set a Pattern length from 1 to 128 sixteenth-note steps without selecting another Pattern. Extending a Drum Pattern can repeat existing bars. Omit pattern to use the current Pattern of the specified track.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['track', 'length'],
      properties: { track: TRACK_PROP, pattern: PATTERN_PROP, length: LENGTH_PROP },
    },
    handler: async (a) => {
      const track = parseTrack(a.track), pattern = optPattern(a.pattern), length = int(a.length, 'length', 1, 128);
      const result = await pageCall('set_pattern_length', 'setPatternLength', { track, pattern, length }, T_FAST);
      return { ok: true, track: track + 1, pattern: result.pattern + 1, length: result.length };
    },
  },
  {
    name: 'set_drum_steps',
    description:
      'Write a drum pattern on drum track 1–7 (kick, snare, clap, hat1, hat2, perc1, perc2). Steps are 1-based 16th notes; one bar = 16 steps. ' +
      'Examples: four-on-the-floor kick = [1,5,9,13]; backbeat snare/clap = [5,13]; off-beat open hat = [3,7,11,15]; 16th closed hats = [1..16]. ' +
      'By default replace=true replaces hits within the active Pattern length. Empty steps clear that range. Hidden steps outside it are preserved. Stop playback for batch edits.',
    inputSchema: {
      type: 'object',
      properties: {
        track: DRUM_TRACK_PROP,
        steps: {
          type: 'array',
          description: 'Step numbers (1–128), or objects {step, vel} for per-step velocity.',
          items: {
            anyOf: [
              { type: 'integer', minimum: 1, maximum: 128 },
              {
                type: 'object',
                properties: {
                  step: { type: 'integer', minimum: 1, maximum: 128 },
                  vel: { type: 'integer', minimum: 1, maximum: 127 },
                },
                required: ['step'],
              },
            ],
          },
        },
        velocity: { type: 'integer', minimum: 1, maximum: 127, description: 'Default velocity for steps without vel (default 100).' },
        pattern: PATTERN_PROP,
        replace: { type: 'boolean', description: 'true (default): clear the pattern first. false: only add these hits.' },
        length: LENGTH_PROP,
      },
      required: ['track', 'steps'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum');
      const pattern = optPattern(a.pattern);
      const length = int(a.length, 'length', 1, 128, null);
      const defVel = int(a.velocity, 'velocity', 1, 127, 100);
      const steps = parseDrumSteps(a.steps, defVel);
      const replace = bool(a.replace, 'replace', true);
      if (length !== null) {
        const over = steps.filter(s => s.step >= length).map(s => s.step + 1);
        if (over.length) throw new ToolError(`Steps ${over.join(', ')} are beyond the pattern length ${length}.`);
      }
      const r = await pageCall('set_drum_steps', 'setDrumSteps', { track, pattern, steps, replace, length }, T_MED);
      const where = `${tlabel(track)}${pattern !== null ? ` pattern ${pattern + 1}` : ''}`;
      const what = steps.length ? `${steps.length} hits on steps ${steps.map(s => s.step + 1).join(',')}` : (replace ? 'cleared' : 'no change');
      return done(`${where}: ${what}${length !== null ? `, length ${length}` : ''}`, r);
    },
  },
  {
    name: 'set_drum_step_detail',
    description: 'Read the active Pattern as needed and verify edits to an existing Drum hit. microTiming is -60…59 ticks, substep 0…4 and probability 0…7. Pitch and EQ locks use 40…88 (center 64). Other parameter locks use 0…127.',
    inputSchema: {
      type: 'object',
      properties: {
        track: DRUM_TRACK_PROP,
        step: { type: 'integer', minimum: 1, maximum: 128 },
        field: { type: 'string', enum: Object.keys(DRUM_STEP_RANGES) },
        value: { type: 'integer', minimum: -60, maximum: 127 },
      },
      required: ['track', 'step', 'field', 'value'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum');
      const step = int(a.step, 'step', 1, 128) - 1;
      if (!Object.hasOwn(DRUM_STEP_RANGES, a.field)) throw new ToolError('Unknown drum step field.');
      const range = DRUM_STEP_RANGES[a.field];
      const value = int(a.value, 'value', range[0], range[1]);
      const result = await pageCall('set_drum_step_detail', 'setDrumStepDetail', { track, step, field: a.field, value }, T_SLOW);
      return done(`${tlabel(track)}, step ${step + 1}: updated`, result);
    },
  },
  {
    name: 'clear_drum_lock',
    description: 'Remove one parameter lock from one step of a standard Drum Pattern. Keeps the drum hit and its other settings. Stop playback first. Omit pattern to use the Drum track’s current Pattern.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['track', 'step', 'field'],
      properties: {
        track: DRUM_TRACK_PROP, pattern: PATTERN_PROP,
        step: { type: 'integer', minimum: 1, maximum: 128 },
        field: { type: 'string', enum: DRUM_LOCK_FIELDS },
      },
    },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum'), pattern = optPattern(a.pattern), step = int(a.step, 'step', 1, 128);
      if (!DRUM_LOCK_FIELDS.includes(a.field)) throw new ToolError('Choose a Drum parameter lock.');
      const result = await pageCall('clear_drum_lock', 'clearDrumLockAt', { track, pattern, step: step - 1, field: a.field }, T_SLOW);
      return { ok: true, track: track + 1, pattern: result.pattern + 1, step, field: a.field };
    },
  },
  {
    name: 'clear_drum_locks',
    description: 'Clear every lock and motion event for one specified parameter in a standard Drum Pattern. Preserves the hits and other parameters. Stop playback first. Reads the result back from the instrument.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'track', 'pattern', 'field'],
      properties: { project: PROJECT_PROP, track: DRUM_TRACK_PROP, pattern: PATTERN_PROP, field: { type: 'string', enum: DRUM_LOCK_FIELDS } } },
    handler: async (a) => {
      const project = int(a.project, 'project', 1, 8), track = parseTrack(a.track, 'drum'), pattern = int(a.pattern, 'pattern', 1, 6);
      if (!DRUM_LOCK_FIELDS.includes(a.field)) throw new ToolError('Choose a Drum parameter lock.');
      const result = await pageCall('clear_drum_locks', 'clearDrumLocks', { project: project - 1, track, pattern: pattern - 1, field: a.field }, T_FILES);
      return { ok: true, project, track: track + 1, pattern, field: a.field, cleared: result.cleared };
    },
  },
  {
    name: 'set_drumkit_step',
    description: 'Add or remove one of the seven DrumKit keys on a step without changing other keys on that step. The track must already be a DrumKit.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track', 'step', 'key', 'on'], properties: {
      track: DRUM_TRACK_PROP, pattern: PATTERN_PROP, step: { type: 'integer', minimum: 1, maximum: 128 },
      key: { type: 'integer', minimum: 1, maximum: 7 }, on: { type: 'boolean' },
    } },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum'), key = int(a.key, 'key', 1, 7), step = int(a.step, 'step', 1, 128);
      if (typeof a.on !== 'boolean') throw new ToolError('"on" must be a boolean.');
      await pageCall('set_drumkit_step', 'setDrumKitStep', { track, pattern: optPattern(a.pattern), step: step - 1, note: 59 + key, on: a.on }, T_SLOW);
      return { ok: true, track: track + 1, step, key, on: a.on };
    },
  },
  {
    name: 'mute_drumkit_key',
    description: 'Mute or unmute one DrumKit key (1–7). Keeps the notes, the track mute state, and the other six keys unchanged. get_state returns the seven key states as drumKitMutes, in order.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track', 'key', 'on'], properties: {
      track: DRUM_TRACK_PROP, key: { type: 'integer', minimum: 1, maximum: 7 }, on: { type: 'boolean' },
    } },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum'), key = int(a.key, 'key', 1, 7);
      if (typeof a.on !== 'boolean') throw new ToolError('"on" must be a boolean.');
      const result = await pageCall('mute_drumkit_key', 'setDrumKitMute', { track, key: key - 1, on: a.on }, T_FAST);
      return { ok: true, track: track + 1, key, muted: result.muted };
    },
  },
  {
    name: 'change_drumkit_sound',
    description: 'Assign a sound to one of the seven keys on a DrumKit track and read its name back from the instrument.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track', 'key', 'bank', 'program'], properties: {
      track: DRUM_TRACK_PROP, key: { type: 'integer', minimum: 1, maximum: 7 },
      bank: { type: 'integer', minimum: 0, maximum: 47 }, program: { type: 'integer', minimum: 0, maximum: 127 },
    } },
    handler: async (a) => {
      const track = parseTrack(a.track, 'drum'), key = int(a.key, 'key', 1, 7);
      const sound = await pageCall('change_drumkit_sound', 'changeDrumKitSound', { track, key: key - 1,
        bank: int(a.bank, 'bank', 0, 47), program: int(a.program, 'program', 0, 127) }, T_FAST);
      return { ok: true, track: track + 1, key, sound };
    },
  },
  {
    name: 'set_synth_notes',
    description:
      'Write notes on Synth, DX, and Sampler tracks, including converted Synth tracks. Each note: step (1-based 16th, 1 bar = 16 steps), note (MIDI number or name, Yamaha octaves C3 = 60; bass lines usually C1–C2), vel (1–127, default 100), len (steps, default 1; 4 = quarter, 16 = bar). Several notes on the same step = chord. ' +
      'On active tracks 8–11, supported changes including batches and replacements use MIDI when stopped and length is unchanged. Other edits can require a project transfer. replace=true (default) replaces notes. replace=false merges by pitch and exact start tick, including tickOffset.',
    inputSchema: {
      type: 'object',
      properties: {
        track: NOTE_TRACK_PROP,
        notes: SYNTH_NOTES_PROP,
        pattern: PATTERN_PROP,
        replace: { type: 'boolean', description: 'true (default): replace the pattern’s notes. false: add to existing notes.' },
        length: LENGTH_PROP,
      },
      required: ['track', 'notes'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const pattern = optPattern(a.pattern);
      const length = int(a.length, 'length', 1, 128, null);
      const notes = parseSynthNotes(a.notes);
      const replace = bool(a.replace, 'replace', true);
      if (length !== null) {
        const over = notes.filter(n => n.step * 120 + (n.tickOffset || 0) >= length * 120).map(n => n.step + 1);
        if (over.length) throw new ToolError(`Notes on steps ${Array.from(new Set(over)).join(', ')} are beyond the pattern length ${length}.`);
      }
      const r = await pageCall('set_synth_notes', 'setSynthNotes', { track, pattern, notes, replace, length }, T_SLOW);
      const where = `${tlabel(track)}${pattern !== null ? ` pattern ${pattern + 1}` : ''}`;
      return done(`${where}: wrote ${notes.length} notes${length !== null ? `, length ${length}` : ''}`, r);
    },
  },
  {
    name: 'clear_track',
    description: 'Remove all steps or notes from one Pattern on any track, including DrumKit. Uses the current Pattern if omitted. Stop playback before clearing a DrumKit Pattern.',
    inputSchema: { type: 'object', properties: { track: TRACK_PROP, pattern: PATTERN_PROP }, required: ['track'], additionalProperties: false },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const pattern = optPattern(a.pattern);
      const r = await pageCall('clear_track', 'clearTrack', { track, pattern }, T_SLOW);
      return done(`Cleared ${tlabel(track)}${pattern !== null ? ` pattern ${pattern + 1}` : ''}`, r);
    },
  },
  {
    name: 'copy_pattern',
    description: 'Replace the destination Pattern with a copy, including notes, length and per-step edits. Optional destinationTrack must be compatible and use the same effects. Stop playback before copying.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['track', 'source', 'destination'], properties: {
      track: TRACK_PROP, source: PATTERN_PROP, destination: PATTERN_PROP, destinationTrack: TRACK_PROP,
    } },
    handler: async (a) => {
      const track = parseTrack(a.track), destinationTrack = a.destinationTrack == null ? track : parseTrack(a.destinationTrack);
      const source = int(a.source, 'source', 1, 6), destination = int(a.destination, 'destination', 1, 6);
      const result = await pageCall('copy_pattern', 'copyPattern', { track, source: source - 1, destination: destination - 1, destinationTrack }, T_SLOW);
      return { ok: true, track: track + 1, source, destinationTrack: destinationTrack + 1, destination, length: result.length };
    },
  },
  {
    name: 'copy_step_range',
    description: 'Copy a consecutive range of steps within the current SEQTRAK project. Stop playback first. Source and destination use the same track type. Replaces just the destination range, preserving rests, notes, timing and per-step locks. Uses the source read from hardware and verifies the result. One bar is 16 steps.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['source', 'destination', 'length'], properties: {
      source: STEP_POSITION_PROP,
      destination: STEP_POSITION_PROP,
      length: { type: 'integer', minimum: 1, maximum: 128 },
    } },
    handler: async (a) => {
      const length = int(a.length, 'length', 1, 128);
      const [source, destination] = ['source', 'destination'].map(name => {
        const position = a[name];
        if (!position || typeof position !== 'object') throw new ToolError(`Set ${name} track, pattern and step.`);
        return {
          track: parseTrack(position.track),
          pattern: int(position.pattern, `${name}.pattern`, 1, 6) - 1,
          start: int(position.step, `${name}.step`, 1, 128) - 1,
        };
      });
      const result = await pageCall('copy_step_range', 'editPatternRange', { ...destination, copyFrom: source, length }, T_SLOW);
      return { ok: true, track: result.track + 1, pattern: result.pattern + 1, step: result.start + 1,
        length: result.length, changed: !result.unchanged };
    },
  },
];
