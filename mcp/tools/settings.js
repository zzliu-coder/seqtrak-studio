'use strict';

const { ToolError } = require('../runtime');
const {
  int, tlabel, parseTrack, parseNote, NOTE_NAMES, humanStepWindow, TRACK_PROP,
  EFFECT_SCOPE, NOTE_TRACK_PROP, SCENE_PROP, RECORD_QUANTIZE_DIVISIONS,
} = require('./model');
const { pageCall, done, T_FAST } = require('./page');

module.exports = [
  {
    name: 'read_effect',
    description: 'Read the actual effect type and template from SEQTRAK and list the choices for that effect block.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['scope'],
      properties: { scope: EFFECT_SCOPE, track: TRACK_PROP },
    },
    handler: async (a) => {
      const track = a.track == null ? undefined : parseTrack(a.track);
      const result = await pageCall('read_effect', 'readEffect', { scope: a.scope, track }, T_FAST);
      return track === undefined ? result : { ...result, track: track + 1 };
    },
  },
  {
    name: 'set_effect',
    description: 'Select an effect on the connected SEQTRAK, then verify the type and template. Use read_effect to see the choices. This changes the sound of the current project.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['scope', 'effect'],
      properties: {
        scope: EFFECT_SCOPE, track: TRACK_PROP,
        effect: { type: 'string', description: 'An effect type, four-digit type code, or a verified factory preset name from read_effect.' },
        template: { type: 'integer', minimum: 0, maximum: 127, description: 'Use a template listed by read_effect. Omit it when selecting a named factory preset.' },
      },
    },
    handler: async (a) => {
      const track = a.track == null ? undefined : parseTrack(a.track);
      const template = a.template === undefined ? undefined : int(a.template, 'template', 0, 127);
      const result = await pageCall('set_effect', 'setEffect', { scope: a.scope, track, effect: a.effect, template }, T_FAST);
      return { ok: true, scope: a.scope, track: track === undefined ? undefined : track + 1, ...result };
    },
  },
  {
    name: 'clear_effect',
    description: 'Press CLEAR FX in sequence mode on the connected SEQTRAK, using its physical MASTER/SINGLE switch and selected track. Returns the effect parameters that changed on readback.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    handler: async () => {
      const result = await pageCall('clear_effect', 'clearEffect', {}, T_FAST);
      return { ...result, track: result.track === undefined ? undefined : result.track + 1 };
    },
  },
  {
    name: 'set_device_setting',
    description: 'Set and read back a SEQTRAK global setting. samplingSource: 0 resample, 1 microphone/line input, 2 USB audio. samplingCountIn, autoNormalize, sequencerOut and clockOut: 0 off, 1 on. midiSync: 0 internal, 1 follow incoming clock. MIDI Thru: 0 off, 1 channel messages, 2 realtime messages, 3 both. metronomeSound: 0–9 (shown as 1–10 in Studio). metronomeVolume: 0–127. soundDesignMode: 0 basic, 1 advanced. padVelocity: 1–127. patternSensitivity: 1–3. USB and analog audio gain: 0 = -6 dB, 1 = 0 dB, 2 = +6 dB, 3 = +12 dB.',
    inputSchema: {
      type: 'object',
      properties: {
        setting: { type: 'string', enum: ['samplingSource', 'samplingCountIn', 'autoNormalize', 'midiSync', 'clockOut', 'sequencerOut', 'midiThruLegacy', 'midiThruUsb', 'midiThruBluetooth', 'metronomeSound', 'metronomeVolume', 'soundDesignMode', 'padVelocity', 'patternSensitivity', 'usbAudioGain', 'analogAudioGain'] },
        value: { type: 'integer', minimum: 0, maximum: 127 },
      },
      required: ['setting', 'value'],
      additionalProperties: false,
    },
    handler: async (a) => done('Device setting read back', await pageCall('set_device_setting', 'setDeviceSetting', { setting: a.setting, value: a.value }, T_FAST)),
  },
  {
    name: 'set_midi_output',
    description: "Enable or disable one MIDI message type on a SEQTRAK hardware output. Returns the port's settings read back. Studio requires SysEx on its current MIDI input for live sync.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['port', 'message', 'on'],
      properties: {
        port: { enum: ['midi', 'usb', 'bluetooth'] },
        message: { enum: ['channelMessages', 'controlChange', 'bankSelect', 'programChange', 'systemExclusive'] },
        on: { type: 'boolean' },
      },
    },
    handler: async (a) => pageCall('set_midi_output', 'setMidiOutput', a, T_FAST),
  },
  {
    name: 'set_octave',
    description: 'Set the keyboard octave on a note track, from -3 to +2.',
    inputSchema: {
      type: 'object',
      properties: { track: NOTE_TRACK_PROP, value: { type: 'integer', minimum: -3, maximum: 2 } },
      required: ['track', 'value'],
      additionalProperties: false,
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const value = int(a.value, 'value', -3, 2);
      return done('Octave change sent', await pageCall('set_octave', 'setOctave', { track, value }, T_FAST));
    },
  },
  {
    name: 'set_step_page',
    description: 'Show a different 16-step page of the selected track’s current Pattern on the SEQTRAK. Page 1 shows steps 1–16. The page must exist within the active Pattern length.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['page'],
      properties: { page: { type: 'integer', minimum: 1, maximum: 8 } },
    },
    handler: async (a) => {
      const page = int(a.page, 'page', 1, 8);
      const result = await pageCall('set_step_page', 'setStepPage', { page: page - 1 }, T_FAST);
      return { ok: true, page: result.page + 1 };
    },
  },
  {
    name: 'show_step_window',
    description: 'Show and read back the requested track, Pattern, and 16-step page on the SEQTRAK. Use when the physical drum keys should show a particular section. Requires a confirmed sequencer-mode position and a page within the Pattern length. Pattern and page start at 1.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['track', 'pattern', 'page'],
      properties: {
        track: TRACK_PROP,
        pattern: { type: 'integer', minimum: 1, maximum: 6 },
        page: { type: 'integer', minimum: 1, maximum: 8 },
      },
    },
    handler: async (a) => {
      const track = parseTrack(a.track);
      const pattern = int(a.pattern, 'pattern', 1, 6);
      const page = int(a.page, 'page', 1, 8);
      const result = await pageCall('show_step_window', 'showStepWindow', { track, pattern: pattern - 1, page: page - 1 }, T_FAST);
      return { ok: true, stepWindow: humanStepWindow(result) };
    },
  },
  {
    name: 'set_sound_page',
    description: 'Set and independently read back a Sound Design page for a track (defaults to the selected track). Basic mode has 2 pages. Advanced mode has 3 for Drum and DrumKit, 4 for AWM2 Synth, and 5 for DX or SAMPLER. Use set_device_setting with soundDesignMode to change modes.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['page'],
      properties: { track: TRACK_PROP, page: { type: 'integer', minimum: 1, maximum: 5 } },
    },
    handler: async (a) => {
      const track = a.track == null ? undefined : parseTrack(a.track);
      const page = int(a.page, 'page', 1, 5);
      const result = await pageCall('set_sound_page', 'setSoundPage', { track, page: page - 1 }, T_FAST);
      return { ok: true, track: result.track + 1, page: result.page + 1 };
    },
  },
  {
    name: 'set_key',
    description: 'Set and read back the project’s keyboard key (root note), such as C, F# or Bb. This controls pitches played by the keyboard.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key'],
      properties: { key: { type: 'string', pattern: '^[A-Ga-g][#♯b♭]?$' } },
    },
    handler: async (a) => {
      if (typeof a.key !== 'string' || !/^[A-Ga-g][#♯b♭]?$/.test(a.key)) {
        throw new ToolError('"key" must be a root note, such as C, F# or Bb.');
      }
      const key = parseNote(a.key + '3', 'key') % 12;
      const result = await pageCall('set_key', 'setKey', { key }, T_FAST);
      return { ok: true, key: NOTE_NAMES[result.key] };
    },
  },
  {
    name: 'set_scale',
    description: 'Select a project keyboard scale slot 1–8 and read back the selection. The factory slots are Minor, Major, Minor Pentatonic, Major Pentatonic, Lydian, Dorian, Mixolydian and Phrygian. A project can customize the notes in any slot.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['slot'],
      properties: { slot: { type: 'integer', minimum: 1, maximum: 8 } },
    },
    handler: async (a) => {
      const slot = int(a.slot, 'slot', 1, 8);
      const result = await pageCall('set_scale', 'setScale', { scale: slot - 1 }, T_FAST);
      return { ok: true, slot: result.scale + 1 };
    },
  },
  {
    name: 'set_record_quantize',
    description: 'Set the grid used to quantize incoming Synth or Sampler recording. T means triplet.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['division'],
      properties: { division: { type: 'string', enum: RECORD_QUANTIZE_DIVISIONS } },
    },
    handler: async (a) => {
      const value = RECORD_QUANTIZE_DIVISIONS.indexOf(a.division);
      if (value < 0) throw new ToolError('Choose off, 1/32, 1/16T, 1/16, 1/8T or 1/8.');
      const result = await pageCall('set_record_quantize', 'setRecordQuantize', { value }, T_FAST);
      return { ok: true, division: RECORD_QUANTIZE_DIVISIONS[result.value] };
    },
  },
  {
    name: 'set_launch_quantize',
    description: 'Set the hardware Launch Quantize interval in sixteenth-note steps. Studio can arm Scene changes. Its sequencer Pattern controls switch immediately. 16 steps is one bar of 4/4.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['steps'],
      properties: { steps: { type: 'integer', minimum: 1, maximum: 128 } },
    },
    handler: async (a) => {
      const steps = int(a.steps, 'steps', 1, 128);
      const result = await pageCall('set_launch_quantize', 'setLaunchQuantize', { value: steps }, T_FAST);
      return { ok: true, steps: result.value };
    },
  },
  {
    name: 'set_song_repeat',
    description: 'Enable or disable repeat of the entire Song. When stopped, this also enters Song mode.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['on'],
      properties: { on: { type: 'boolean' } },
    },
    handler: async (a) => {
      if (typeof a.on !== 'boolean') throw new ToolError('"on" is required and must be a boolean.');
      await pageCall('set_song_repeat', 'setSongRepeat', { on: a.on }, T_FAST);
      return { ok: true, on: a.on };
    },
  },
  {
    name: 'set_song_hold',
    description: 'During linear Song playback, hold the current scene to repeat it or queue another numbered scene to hold. Set on to false to resume the arrangement.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['on'],
      properties: { on: { type: 'boolean' }, scene: SCENE_PROP },
    },
    handler: async (a) => {
      if (typeof a.on !== 'boolean') throw new ToolError('"on" is required and must be a boolean.');
      const scene = int(a.scene, 'scene', 1, 16, null);
      if (scene != null && !a.on) throw new ToolError('Omit "scene" when releasing a hold.');
      await pageCall('set_song_hold', 'setSongHold', scene == null ? { on: a.on } : { on: true, scene: scene - 1 }, T_FAST);
      return scene == null ? { ok: true, on: a.on } : { ok: true, on: true, scene };
    },
  },
  {
    name: 'set_sampler_playback_mode',
    description: 'Set playback for one of the seven SAMPLER keys. In trigger mode a tap starts the sample. In gate mode release ends playback.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key', 'mode'],
      properties: { key: { type: 'integer', minimum: 1, maximum: 7 }, mode: { type: 'string', enum: ['trigger', 'gate'] } },
    },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      if (a.mode !== 'trigger' && a.mode !== 'gate') throw new ToolError('Choose trigger or gate.');
      await pageCall('set_sampler_playback_mode', 'setSamplerPlaybackMode', { key: key - 1, value: a.mode === 'gate' ? 1 : 0 }, T_FAST);
      return { ok: true, key, mode: a.mode };
    },
  },
  {
    name: 'set_sampler_edit',
    description: 'Edit one SAMPLER key. Use a boolean for loop and integer sample frames at 44.1 kHz for startFrame, endFrame or loopFrames (minimum 80 frames for loopFrames). endFrame is inclusive and the SEQTRAK aligns and caps the actual value. Returns all four settings from device readback.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key', 'field', 'value'],
      properties: {
        key: { type: 'integer', minimum: 1, maximum: 7 },
        field: { type: 'string', enum: ['startFrame', 'endFrame', 'loop', 'loopFrames'] },
        value: { anyOf: [{ type: 'integer', minimum: 0, maximum: 16777215 }, { type: 'boolean' }] },
      },
    },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      const result = await pageCall('set_sampler_edit', 'setSamplerEdit', { key: key - 1, field: a.field, value: a.value }, T_FAST);
      return { ok: true, ...result, key };
    },
  },
  {
    name: 'set_sampler_tone',
    description: 'Set and read back one SAMPLER key’s pitch, pan, volume, amplitude envelope or pitch envelope. tune is in semitones (-24 to 24). pan is -63 to 63. Pitch envelope levels are -128 to 127. The other controls range from 0 to 127. decayTime controls both amplitude decay stages in Trigger mode and release in Gate mode.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key', 'field', 'value'],
      properties: {
        key: { type: 'integer', minimum: 1, maximum: 7 },
        field: { type: 'string', enum: ['tune', 'pan', 'level', 'attackTime', 'decayTime', 'pegAttackLevel', 'pegAttackTime', 'pegDecayLevel', 'pegDecayTime'] },
        value: { type: 'integer', minimum: -128, maximum: 127 },
      },
    },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      const result = await pageCall('set_sampler_tone', 'setSamplerTone', { key: key - 1, field: a.field, value: a.value }, T_FAST);
      return { ok: true, ...result, key };
    },
  },
  {
    name: 'mute_sampler_key',
    description: 'Mute or unmute one of the seven SAMPLER keys. Leaves the other keys, the track mute and the notes unchanged. get_state reports seven samplerMutes in key order.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['key', 'on'],
      properties: { key: { type: 'integer', minimum: 1, maximum: 7 }, on: { type: 'boolean' } },
    },
    handler: async (a) => {
      const key = int(a.key, 'key', 1, 7);
      if (typeof a.on !== 'boolean') throw new ToolError('"on" must be a boolean.');
      const result = await pageCall('mute_sampler_key', 'setSamplerMute', { key: key - 1, on: a.on }, T_FAST);
      return { ok: true, key, muted: result.muted };
    },
  },
  {
    name: 'set_master_volume',
    description: 'Send the SEQTRAK master volume, from 0 (silent) to 127 (maximum).',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['value'],
      properties: { value: { type: 'integer', minimum: 0, maximum: 127 } },
    },
    handler: async (a) => {
      const value = int(a.value, 'value', 0, 127);
      return done('Master volume change sent', await pageCall('set_master_volume', 'setMasterVolume', { value }, T_FAST));
    },
  },
  {
    name: 'select_track',
    description: 'Select a track on the device (like pressing its track knob). Mainly visual / for the user to edit it on the machine.',
    inputSchema: { type: 'object', properties: { track: TRACK_PROP }, required: ['track'], additionalProperties: false },
    handler: async (a) => {
      const track = parseTrack(a.track);
      return done(`Selected ${tlabel(track)}`, await pageCall('select_track', 'selectTrack', { track }, T_FAST));
    },
  },
];
