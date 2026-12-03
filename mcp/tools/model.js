'use strict';

/* Argument conventions, reusable schemas and response formatting for SEQTRAK tools. */

const path = require('node:path');
const { ToolError, safeJson } = require('../runtime');

function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

function int(v, name, min, max, def) {
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) return def;
    throw new ToolError(`"${name}" is required`);
  }
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isInteger(n)) {
    throw new ToolError(`"${name}" must be an integer (got ${safeJson(v)})`);
  }
  if (n < min || n > max) throw new ToolError(`"${name}" must be between ${min} and ${max} (got ${n})`);
  return n;
}

function num(v, name, min, max, def) {
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) return def;
    throw new ToolError(`"${name}" is required`);
  }
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (!isNum(n)) throw new ToolError(`"${name}" must be a number (got ${safeJson(v)})`);
  if (n < min || n > max) throw new ToolError(`"${name}" must be between ${min} and ${max} (got ${n})`);
  return n;
}

function bool(v, name, def) {
  if (v === undefined || v === null) return def;
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === 0) return v === 1;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', 'on', 'yes', '1'].includes(s)) return true;
    if (['false', 'off', 'no', '0'].includes(s)) return false;
  }
  throw new ToolError(`"${name}" must be true or false`);
}

function round(v, digits) {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

// ───────────────────────────── SEQTRAK model ─────────────────────────────

const TRACKS = [
  { name: 'KICK', type: 'drum', aliases: ['kick', 'bd', 'bassdrum', 'kickdrum', '底鼓', '大鼓'] },
  { name: 'SNARE', type: 'drum', aliases: ['snare', 'sd', 'snaredrum', '军鼓', '小鼓'] },
  { name: 'CLAP', type: 'drum', aliases: ['clap', 'cp', 'handclap', '拍手', '拍掌'] },
  { name: 'HAT 1', type: 'drum', aliases: ['hat1', 'hh1', 'hihat1', 'hat', 'hh', 'hihat', 'closedhat', 'closedhihat', 'chh', 'ch', '闭镲', '踩镲', '踩镲1'] },
  { name: 'HAT 2', type: 'drum', aliases: ['hat2', 'hh2', 'hihat2', 'openhat', 'openhihat', 'ohh', 'oh', '开镲', '踩镲2'] },
  { name: 'PERC 1', type: 'drum', aliases: ['perc1', 'percussion1', 'perc', '打击乐1', '打击1'] },
  { name: 'PERC 2', type: 'drum', aliases: ['perc2', 'percussion2', '打击乐2', '打击2'] },
  { name: 'SYNTH 1', type: 'synth', aliases: ['synth1', 'syn1', '合成器1'] },
  { name: 'SYNTH 2', type: 'synth', aliases: ['synth2', 'syn2', '合成器2'] },
  { name: 'DX', type: 'fm-synth', aliases: ['dx', 'fm', 'dxsynth'] },
  { name: 'SAMPLER', type: 'sampler', aliases: ['sampler', 'sample', 'smp', '采样', '采样器'] },
];

function normKey(s) { return String(s).trim().toLowerCase().replace(/[\s_\-.]/g, ''); }

const TRACK_ALIAS = new Map();
TRACKS.forEach((t, i) => {
  TRACK_ALIAS.set(normKey(t.name), i);
  t.aliases.forEach(a => TRACK_ALIAS.set(normKey(a), i));
});

const isDrumTrack = t => t >= 0 && t <= 6;
function tname(t) { return TRACKS[t] ? TRACKS[t].name : `track#${t}`; }
function tlabel(t) { return `${t + 1} ${tname(t)}`; }

/** Parse an AI-facing track reference → 0-based index. */
function parseTrack(v, kind) {
  if (v === undefined || v === null || v === '') throw new ToolError('"track" is required');
  let t = null;
  if (typeof v === 'number') {
    if (Number.isInteger(v) && v >= 1 && v <= 11) t = v - 1;
  } else if (typeof v === 'string') {
    const k = normKey(v);
    if (/^\d+$/.test(k)) {
      const n = Number(k);
      if (n >= 1 && n <= 11) t = n - 1;
    } else if (TRACK_ALIAS.has(k)) {
      t = TRACK_ALIAS.get(k);
    }
  }
  if (t === null) {
    throw new ToolError(`Unknown track ${safeJson(v)}. Use 1–11 or a name: kick, snare, clap, hat1, hat2, perc1, perc2, synth1, synth2, dx, sampler.`);
  }
  if (kind === 'drum' && !isDrumTrack(t)) {
    throw new ToolError(`${tlabel(t)} is not a drum track. Drum tracks are 1–7 (KICK…PERC 2). Use set_synth_notes for tracks 8–11.`);
  }
  return t;
}

function optPattern(v) {
  const p = int(v, 'pattern', 1, 6, null);
  return p === null ? null : p - 1;
}

// Notes: Yamaha convention C3 = 60.
const PITCH_CLASS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function parseNote(v, name) {
  if (typeof v === 'number') return int(v, name, 0, 127);
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+$/.test(s)) return int(Number(s), name, 0, 127);
    const m = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(s);
    if (m) {
      const acc = m[2] === '#' || m[2] === '♯' ? 1 : (m[2] ? -1 : 0);
      const n = PITCH_CLASS[m[1].toLowerCase()] + acc + (Number(m[3]) + 2) * 12;
      if (n >= 0 && n <= 127) return n;
    }
  }
  throw new ToolError(`"${name}" must be a MIDI note 0–127 or a name like "C3", "F#2", "Bb3" (Yamaha octaves: C3 = 60). Got ${safeJson(v)}`);
}

function noteName(n) {
  if (!Number.isInteger(n)) return String(n);
  return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 2);
}

/** steps: [3, 7, {step: 9, vel: 120}, …]  (1-based)  →  [{step 0-based, vel}] sorted, unique */
function parseDrumSteps(arr, defVel) {
  if (!Array.isArray(arr)) throw new ToolError('"steps" must be an array of step numbers (1–128) or {step, vel} objects');
  const byStep = new Map();
  arr.forEach((it, i) => {
    let step;
    let vel = defVel;
    if (it && typeof it === 'object' && !Array.isArray(it)) {
      step = int(it.step, `steps[${i}].step`, 1, 128);
      const vv = it.vel !== undefined ? it.vel : it.velocity;
      vel = int(vv, `steps[${i}].vel`, 1, 127, defVel);
    } else {
      step = int(it, `steps[${i}]`, 1, 128);
    }
    byStep.set(step - 1, { step: step - 1, vel });
  });
  return Array.from(byStep.values()).sort((a, b) => a.step - b.step);
}

/** Convert 1-based grid positions and lengths in steps to the page's note shape. */
function parseSynthNotes(arr) {
  if (!Array.isArray(arr)) throw new ToolError('"notes" must be an array of {step, note, vel?, len?}');
  if (arr.length > 1024) throw new ToolError('Too many notes (max 1024 per call)');
  const out = arr.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new ToolError(`notes[${i}] must be an object {step, note, vel?, len?}`);
    const step = int(it.step, `notes[${i}].step`, 1, 128);
    const note = parseNote(it.note, `notes[${i}].note`);
    const vv = it.vel !== undefined ? it.vel : it.velocity;
    const vel = int(vv, `notes[${i}].vel`, 1, 127, 100);
    const lv = it.len !== undefined ? it.len : it.length;
    const len = num(lv, `notes[${i}].len`, 1 / 120, 128, 1);
    const gate = Math.max(1, Math.round(len * 120));
    const tickOffset = int(it.tickOffset, `notes[${i}].tickOffset`, -60, 59, 0);
    return tickOffset ? { step: step - 1, note, vel, gate, tickOffset } : { step: step - 1, note, vel, gate };
  });
  return out;
}

// ───────────────────────────── humanizers (page → AI) ─────────────────────────────

function humanNotes(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.filter(n => n && typeof n === 'object').map(n => {
    const o = {};
    if (isNum(n.step)) o.step = n.step + 1;
    if (isNum(n.note)) { o.note = noteName(n.note); o.midi = n.note; }
    if (isNum(n.vel)) o.vel = n.vel;
    if (isNum(n.gate)) o.len = round(n.gate / 120, 3);
    if (isNum(n.tickOffset) && n.tickOffset) o.tickOffset = n.tickOffset;
    return o;
  });
}

const STATE_KEYS = new Set(['midiConnected', 'deviceName', 'playing', 'bpm', 'swing', 'project', 'selectedTrack', 'solo', 'tracks', 'scene', 'pendingScene', 'stepPage', 'stepWindow']);
const TRACK_KEYS = new Set(['index', 'pattern', 'pendingPattern', 'muted', 'patternLength', 'sound', 'soundPage', 'drumSteps', 'drumStepDetails', 'synthNotes', 'drumKitNotes']);

function humanTrack(t, i) {
  if (!t || typeof t !== 'object') return t;
  const idx = isNum(t.index) ? t.index : i;
  const o = { track: idx + 1, name: tname(idx) };
  if (isNum(t.pattern)) o.pattern = t.pattern + 1;
  if (isNum(t.pendingPattern)) o.pendingPattern = t.pendingPattern + 1;
  if (isNum(t.studioScheduledPattern)) o.studioScheduledPattern = t.studioScheduledPattern + 1;
  if ('muted' in t) o.muted = !!t.muted;
  if (isNum(t.patternLength)) o.length = t.patternLength;
  if (t.sound !== undefined) o.sound = t.sound;
  if (isNum(t.soundPage)) o.soundPage = t.soundPage + 1;
  if (t.observedSteps) o.observedSteps = t.observedSteps.map(step => step + 1);
  if (Array.isArray(t.drumSteps)) {
    const steps = t.drumSteps.filter(s => s && isNum(s.step));
    o.steps = steps.map(s => s.step + 1);
    if (steps.some(s => isNum(s.vel) && s.vel !== 100)) o.vels = steps.map(s => (isNum(s.vel) ? s.vel : null));
    const details = steps.filter(s => s.microTiming || s.substep || s.probability).map(s => ({
      step: s.step + 1,
      microTiming: s.microTiming || 0,
      substep: s.substep || 0,
      probability: s.probability || 0
    }));
    if (details.length) o.stepDetails = details;
    const locks = Object.entries(t.drumStepDetails || {}).flatMap(([step, detail]) => {
      const values = DRUM_LOCK_FIELDS.filter(field => detail[field] !== undefined).map(field => [field, detail[field]]);
      return values.length ? [{ step: Number(step) + 1, ...Object.fromEntries(values) }] : [];
    });
    if (locks.length) o.stepLocks = locks;
  }
  if (Array.isArray(t.synthNotes)) o.notes = humanNotes(t.synthNotes);
  if (Array.isArray(t.drumKitNotes)) o.drumKitNotes = humanNotes(t.drumKitNotes);
  Object.keys(t).forEach(k => { if (!TRACK_KEYS.has(k) && !(k in o)) o[k] = t[k]; });
  return o;
}

function humanStepWindow(window) {
  if (!window) return null;
  return {
    track: tlabel(window.track), pattern: window.pattern + 1, page: window.page + 1,
    firstStep: window.page * 16 + 1, lastStep: Math.min((window.page + 1) * 16, window.length),
    length: window.length,
  };
}

function humanizeState(s) {
  if (!s || typeof s !== 'object') return s;
  const o = {};
  if ('midiConnected' in s) o.midiConnected = !!s.midiConnected;
  if (s.deviceName) o.deviceName = s.deviceName;
  if ('playing' in s) o.playing = !!s.playing;
  if (isNum(s.bpm)) o.bpm = s.bpm;
  if (isNum(s.swing)) o.swing = s.swing;
  if (isNum(s.project)) o.project = s.project + 1;
  if (isNum(s.selectedTrack)) o.selectedTrack = tlabel(s.selectedTrack);
  if ('solo' in s) o.solo = isNum(s.solo) && s.solo >= 0 ? tlabel(s.solo) : null;
  if ('scene' in s) o.scene = isNum(s.scene) ? s.scene + 1 : null;
  if ('pendingScene' in s) o.pendingScene = isNum(s.pendingScene) ? s.pendingScene + 1 : null;
  if (isNum(s.stepPage)) o.stepPage = s.stepPage + 1;
  if ('stepWindow' in s) o.stepWindow = humanStepWindow(s.stepWindow);
  if (Number.isInteger(s.scale) && s.scale >= 0 && s.scale < 8) o.scaleSlot = s.scale + 1;
  if (Number.isInteger(s.key) && NOTE_NAMES[s.key]) o.keyName = NOTE_NAMES[s.key];
  if (Number.isInteger(s.recordQuantize) && RECORD_QUANTIZE_DIVISIONS[s.recordQuantize]) {
    o.recordQuantizeDivision = RECORD_QUANTIZE_DIVISIONS[s.recordQuantize];
  }
  if (Array.isArray(s.tracks)) o.tracks = s.tracks.map(humanTrack);
  Object.keys(s).forEach(k => { if (!STATE_KEYS.has(k) && !(k in o)) o[k] = s[k]; });
  return o;
}

function humanizeSynthDump(r, fTrack, fPattern) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.segments)) return r;
  let segs = r.segments.filter(s => s && typeof s === 'object' && isNum(s.track) && isNum(s.pattern));
  if (fTrack !== null) segs = segs.filter(s => s.track === fTrack);
  if (fPattern !== null) segs = segs.filter(s => s.pattern === fPattern);
  const out = segs.map(s => {
    const o = { track: s.track + 1, name: tname(s.track), pattern: s.pattern + 1 };
    if (s.type) o.type = s.type;
    if (isNum(s.length)) o.length = s.length;
    o.notes = humanNotes(s.notes);
    return o;
  });
  const nonEmpty = out.filter(s => s.notes.length > 0);
  const filtered = fTrack !== null || fPattern !== null;
  const res = {};
  if (isNum(r.project)) res.project = r.project + 1;
  if (typeof r.drumLoaded === 'boolean') res.drumLoaded = r.drumLoaded;
  res.segments = filtered ? out : nonEmpty;
  if (!filtered) res.emptySegments = out.length - nonEmpty.length;
  return res;
}

// ───────────────────────────── static reference ─────────────────────────────

const REFERENCE = {
  conventions: {
    indexing: 'All tool arguments are 1-based: track 1–11, pattern 1–6, project 1–8, step 1–128.',
    step: 'One step = one 16th note (120 ticks; 480 ticks per beat). 1 bar of 4/4 = 16 steps. Downbeats (quarter notes) = steps 1, 5, 9, 13. Off-beat 8ths = 3, 7, 11, 15. Backbeat = 5, 13.',
    notes: 'Notes are MIDI numbers or names with Yamaha octaves: C3 = 60 (middle C), C2 = 48, C1 = 36 (bass range), C4 = 72.',
    len: 'Synth note length "len" is in steps: 1 = 16th, 2 = 8th, 4 = quarter, 16 = one bar. Fractions allowed (0.5 = 32nd).',
    velocity: '1–127, default 100. Use ~110–127 for accents and ~50–80 for ghost notes.',
    drumWrites: 'Drum tracks (1–7) are written instantly, step by step.',
    synthWrites: 'Use one set_synth_notes call per Pattern. On active tracks 8–11, supported batches use MIDI while stopped. Merge matches pitch and exact start tick.',
  },
  tracks: TRACKS.map((t, i) => ({ track: i + 1, name: t.name, type: t.type, midiChannel: i + 1, aliases: t.aliases })),
  ccs: [
    { cc: 5, name: 'Portamento time', tracks: 'Synth tracks, including converted Drum and DX', range: '0–127' },
    { cc: 7, name: 'Volume', tracks: '1–11', range: '0–127' },
    { cc: 10, name: 'Pan', tracks: '1–11', range: '0–127 (64 = center)' },
    { cc: 20, name: 'EQ High', tracks: '1–11', range: '40–88 (64 = 0 dB)' },
    { cc: 21, name: 'EQ Low', tracks: '1–11', range: '40–88 (64 = 0 dB)' },
    { cc: 23, name: 'Mute (receive only) — prefer the mute tool', tracks: '1–11', range: '≥64 = muted' },
    { cc: 24, name: 'Solo (receive only) — prefer the solo tool', tracks: '-', range: '0 off, 1–11 = track' },
    { cc: 25, name: 'Drum pitch', tracks: '1–7', range: '40–88 (64 = original)' },
    { cc: 26, name: 'Voice mode MONO/POLY/CHORD', tracks: '8–10', range: '0 / 1 / 2' },
    { cc: 27, name: 'Arpeggio type', tracks: '8–10', range: '0–127' },
    { cc: 28, name: 'Arpeggio gate', tracks: '8–10', range: '0–127' },
    { cc: 29, name: 'Arpeggio speed', tracks: '8–10', range: '0–127' },
    { cc: 71, name: 'Filter resonance', tracks: '1–11', range: '0–127' },
    { cc: 73, name: 'Attack', tracks: '1–11', range: '0–127' },
    { cc: 74, name: 'Filter cutoff', tracks: '1–11', range: '0–127' },
    { cc: 75, name: 'Decay', tracks: '1–11', range: '0–127' },
    { cc: 91, name: 'Reverb send', tracks: '1–11', range: '0–127' },
    { cc: 94, name: 'Delay send', tracks: '1–11', range: '0–127' },
    { cc: '102–104', name: 'Master effect assigned parameters 1–3', tracks: 'Global, send on the selected track', range: '0–127' },
    { cc: 105, name: 'High-pass performance effect', tracks: 'Global, send on the selected track', range: '0 releases, 1–127 activates' },
    { cc: 106, name: 'Repeater performance effect', tracks: 'Global, send on the selected track', range: '0 releases, 1–127 activates' },
    { cc: '107–109', name: 'Single effect assigned parameters 1–3', tracks: '1–11', range: '0–127' },
    { cc: '110–112', name: 'Send reverb assigned parameters 1–3', tracks: 'Global', range: '0–127' },
    { cc: '113–115', name: 'Send delay assigned parameters 1–3', tracks: 'Global', range: '0–127' },
    { cc: 116, name: 'FM algorithm', tracks: '10 (DX)', range: '0–127' },
    { cc: 117, name: 'FM modulator amount', tracks: '10 (DX)', range: '0–127' },
    { cc: 118, name: 'FM modulator frequency', tracks: '10 (DX)', range: '0–127' },
    { cc: 119, name: 'FM modulator feedback', tracks: '10 (DX)', range: '0–127' },
  ],
  sounds: 'change_sound uses bank 0–31 for track presets and 32–47 for user sounds. SAMPLER keys 1–7 use banks 0–3 for presets and 4–11 for user samples.',
  other: {
    bpm: '5–300', swing: 'tick offset −58…+58 (0 = straight; +20…+30 = light/medium shuffle)',
    patterns: '6 pattern slots per track; length 1–128 steps', projects: '8 projects',
  },
};

function localPath(value, field, extension) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || !extension.test(value)) {
    throw new ToolError(`"${field}" must be an absolute path with a supported extension.`);
  }
  return value;
}

const FILE_TRANSPORT = {
  type: 'string', enum: ['auto', 'usb', 'wifi'], default: 'auto',
  description: 'Auto uses the connected USB pair or Bluetooth MIDI plus Wi-Fi. Specify usb or wifi only to require that route.',
};

function fileTransport(value = 'auto') {
  if (!FILE_TRANSPORT.enum.includes(value)) throw new ToolError('Choose auto, usb or wifi as transport.');
  return value;
}

const SAMPLER_KEY_PROP = { type: 'integer', minimum: 1, maximum: 7 };
const TRACK_PROP = {
  anyOf: [{ type: 'integer', minimum: 1, maximum: 11 }, { type: 'string' }],
  description: 'Track 1–11 or name: 1 KICK, 2 SNARE, 3 CLAP, 4 HAT 1 (closed hat), 5 HAT 2 (open hat), 6 PERC 1, 7 PERC 2, 8 SYNTH 1, 9 SYNTH 2, 10 DX (FM synth), 11 SAMPLER.',
};
const DRUM_TRACK_PROP = {
  anyOf: [{ type: 'integer', minimum: 1, maximum: 7 }, { type: 'string' }],
  description: 'Drum track 1–7 or name: 1 kick, 2 snare, 3 clap, 4 hat1 (closed hat), 5 hat2 (open hat), 6 perc1, 7 perc2.',
};
const EFFECT_SCOPE = {
  type: 'string', enum: ['master', 'single', 'reverb', 'delay'],
  description: 'Master effect, Single track effect, shared reverb send, or shared delay send. Single requires a track.',
};
const NOTE_TRACK_PROP = {
  anyOf: TRACK_PROP.anyOf,
  description: 'Synth, DX, or Sampler track by physical number or name. Tracks 1–7 qualify when configured as Synth.',
};
const PATTERN_PROP = {
  type: 'integer', minimum: 1, maximum: 6,
  description: 'Pattern slot 1–6. Omit to use the track’s currently playing pattern.',
};
const LENGTH_PROP = {
  type: 'integer', minimum: 1, maximum: 128,
  description: 'Optional: also set the pattern length in steps (16 = 1 bar, 32 = 2 bars, 64 = 4 bars).',
};
const STEP_POSITION_PROP = {
  type: 'object', additionalProperties: false, required: ['track', 'pattern', 'step'],
  properties: {
    track: TRACK_PROP,
    pattern: { type: 'integer', minimum: 1, maximum: 6, description: 'A–F as 1–6.' },
    step: { type: 'integer', minimum: 1, maximum: 128 },
  },
};

const SCENE_PROP = { type: 'integer', minimum: 1, maximum: 16 };
const RECORD_QUANTIZE_DIVISIONS = ['off', '1/32', '1/16T', '1/16', '1/8T', '1/8'];
const PROJECT_PROP = { type: 'integer', minimum: 1, maximum: 8 };
const ARCHIVE_SUFFIX = /\.json\.gz$/i;
const SONG_PROP = {
  type: 'array', maxItems: 16,
  items: {
    type: 'object', additionalProperties: false,
    properties: {
      length: { type: 'integer', minimum: 0, maximum: 255, description: 'Steps. 0 uses the device’s automatic length.' },
      patterns: { type: 'array', minItems: 11, maxItems: 11, items: { type: 'integer', minimum: 1, maximum: 6 }, description: 'One Pattern number per track in hardware order.' },
      muted: { type: 'array', minItems: 11, maxItems: 11, items: { type: 'boolean' } },
      flags: { type: 'integer', minimum: 0, maximum: 255, description: 'Keep the value from read_song when editing an existing scene.' },
      samplerMuteMask: { type: 'integer', minimum: 0, maximum: 127, description: 'Sampler key mutes. Bits 0–6 correspond to keys 1–7, 1 means muted.' },
      drumKitMuteMasks: { type: 'array', minItems: 7, maxItems: 7, items: { type: 'integer', minimum: 0, maximum: 127 },
        description: 'One key-mute mask per physical drum track, KICK through PERC 2. Bits 0–6 mute keys 1–7.' },
    },
    required: ['length', 'patterns', 'muted', 'flags'],
  },
};
function parseSong(rows, field, min) {
  if (!Array.isArray(rows) || rows.length < min || rows.length > 16) throw new ToolError(`"${field}" must contain ${min}–16 scenes.`);
  return rows.map((row, i) => {
    if (!Array.isArray(row?.patterns) || row.patterns.length !== 11 || !Array.isArray(row.muted) ||
        row.muted.length !== 11 || row.muted.some(on => typeof on !== 'boolean')) throw new ToolError(`Scene ${i + 1} needs a Pattern and mute state for each of the 11 tracks.`);
    if (row.drumKitMuteMasks !== undefined && (!Array.isArray(row.drumKitMuteMasks) || row.drumKitMuteMasks.length !== 7)) {
      throw new ToolError(`Scene ${i + 1} needs a key-mute mask for each of the seven drum tracks.`);
    }
    return { length: int(row.length, 'length', 0, 255), patterns: row.patterns.map(pattern => int(pattern, 'pattern', 1, 6) - 1),
      muted: row.muted, flags: int(row.flags, 'flags', 0, 255), samplerMuteMask: int(row.samplerMuteMask, 'samplerMuteMask', 0, 127, 0),
      drumKitMuteMasks: (row.drumKitMuteMasks ?? Array(7).fill(0)).map(mask => int(mask, 'drumKitMuteMasks', 0, 127)) };
  });
}
function humanSong({ project, song }) {
  return { ok: true, project: project + 1, song: song.map(row => ({ ...row, patterns: row.patterns.map(pattern => pattern + 1) })) };
}

const DRUM_STEP_RANGES = {
  microTiming: [-60, 59], substep: [0, 4], probability: [0, 7], pitchLock: [40, 88],
  panLock: [0, 127], cutoffLock: [0, 127], resonanceLock: [0, 127], attackLock: [0, 127],
  decayLock: [0, 127], reverbLock: [0, 127], delayLock: [0, 127], eqHighLock: [40, 88], eqLowLock: [40, 88],
};
const DRUM_LOCK_FIELDS = Object.keys(DRUM_STEP_RANGES).filter(field => field.endsWith('Lock'));
const SYNTH_NOTES_PROP = {
  type: 'array', items: {
    type: 'object',
    properties: {
      step: { type: 'integer', minimum: 1, maximum: 128 },
      note: { anyOf: [{ type: 'integer', minimum: 0, maximum: 127 }, { type: 'string' }], description: 'MIDI note or Yamaha name such as C3 (=60).' },
      vel: { type: 'integer', minimum: 1, maximum: 127 },
      len: { type: 'number', minimum: 1 / 120, maximum: 128, description: 'Length in steps (default 1).' },
      tickOffset: { type: 'integer', minimum: -60, maximum: 59, description: 'Offset from the step in ticks (120 ticks per step).' },
    },
    required: ['step', 'note'],
  },
};
module.exports = {
  int, num, bool, round, tlabel, parseTrack,
  optPattern, parseNote, noteName, NOTE_NAMES, parseDrumSteps, parseSynthNotes, humanStepWindow,
  humanizeState, humanizeSynthDump, REFERENCE, localPath, FILE_TRANSPORT, fileTransport,
  SAMPLER_KEY_PROP, TRACK_PROP, DRUM_TRACK_PROP, EFFECT_SCOPE, NOTE_TRACK_PROP, PATTERN_PROP,
  LENGTH_PROP, STEP_POSITION_PROP, SCENE_PROP, RECORD_QUANTIZE_DIVISIONS, PROJECT_PROP, ARCHIVE_SUFFIX,
  SONG_PROP, parseSong, humanSong, DRUM_STEP_RANGES, DRUM_LOCK_FIELDS, SYNTH_NOTES_PROP,
};
