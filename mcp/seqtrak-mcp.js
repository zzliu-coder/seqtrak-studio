#!/usr/bin/env node
/*
 * seqtrak-mcp.js — MCP server + Web bridge for Yamaha SEQTRAK
 * -----------------------------------------------------------
 *  AI client (Claude Desktop)  ⇄  stdio (MCP JSON-RPC, newline-delimited)  ⇄  this process
 *  this process  ⇄  http://127.0.0.1:8787  ⇄  Chrome page (bridge-client.js + window.ST)  ⇄  Web MIDI  ⇄  SEQTRAK
 *
 *  - No npm dependencies. Node.js >= 18.
 *  - stdout is reserved for MCP messages. All logging goes to stderr.
 *  - Commands to the page go out via Server-Sent Events (GET /events); the page answers with POST /result
 *    and pushes its state with POST /state.
 *  - Commands are serialized: only one command is in flight on the page at a time.
 *  - If port 8787 is already held by another seqtrak-mcp instance, this instance runs in "proxy" mode and
 *    forwards tool calls to it (POST /tool).
 *
 *  Run:   node seqtrak-mcp.js                 (normal: MCP over stdio + HTTP bridge)
 *         node seqtrak-mcp.js --bridge-only   (HTTP bridge only, for testing with curl / the monitor page)
 *  Env:   SEQTRAK_PORT=8787
 *
 *  Index conventions:
 *   - AI-facing tool arguments are 1-based (track 1–11, pattern 1–6, project 1–8, step 1–128).
 *   - The page's ST API is device-native 0-based (track 0–10, pattern 0–5, project 0–7, step 0–127).
 *   - This server validates and converts between the two.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('node:child_process');
const prepareFileTransfer = require('./file-transfer');
const createSamplePacks = require('./sample-pack');
const createWifiRoutes = require('../tools/studio-wifi-routes.cjs');
const createBluetoothRoute = require('../tools/studio-bluetooth.cjs');
const createWifiScanRoute = require('../tools/studio-wifi-scan.cjs');
const createFactoryPreviewRoute = require('../tools/studio-factory-previews.cjs');

const contract = require('./bridge-contract.cjs');
const configuredPort = parseInt(process.env.SEQTRAK_PORT || '8787', 10);
const NAME = 'seqtrak-mcp';
let PORT = configuredPort;
const VERSION = '1.0.0';
const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const DEFAULT_PROTOCOL = '2024-11-05';
const BRIDGE_ONLY = process.argv.includes('--bridge-only');

const CLIENT_WAIT_MS = 8000;   // how long a command waits for a page to (re)connect
const T_FAST = 15000;          // simple realtime messages
const T_MED = 30000;           // many step messages / project switch
const T_SLOW = 120000;         // full-project backup/restore (~10–20 s each)
const T_FILES = 8 * 60 * 1000; // archives can include the PCM from several slots
const MAX_BODY = 20 * 1024 * 1024;
const HISTORY_MAX = 100;

// ───────────────────────────── utils ─────────────────────────────

function safeJson(v) {
  try { return JSON.stringify(v); } catch (_) { return String(v); }
}

function log(...parts) {
  try {
    process.stderr.write('[seqtrak-mcp] ' + parts.map(p => (typeof p === 'string' ? p : safeJson(p))).join(' ') + '\n');
  } catch (_) { /* ignore */ }
}

class ToolError extends Error {}

class OperationError extends ToolError {
  constructor(code, message, operation) {
    super(message);
    this.code = code;
    this.operation = operation;
  }
}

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

// ───────────────────────────── bridge (owner mode) ─────────────────────────────

const NO_PAGE_MSG =
  `No SEQTRAK web page is connected to the bridge. Open http://127.0.0.1:${PORT}/studio/ in Chrome, ` +
  'connect to the SEQTRAK and allow MIDI access.';

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const bridge = {
  clients: new Map(),   // id -> {id, res, ua, origin, connectedAt}
  order: [],            // client ids, oldest → newest
  queue: [],
  busy: null,
  seq: 0,
  lastState: null,
  lastStateAt: 0,
  history: [],
  waiters: new Set(),

  primary(needsFiles = false) {
    let fallback = null;
    for (let i = this.order.length - 1; i >= 0; i--) {
      const c = this.clients.get(this.order[i]);
      if (!c || needsFiles && !c.studio) continue;
      if (c.ready) return c;
      fallback ??= c;
    }
    return fallback;
  },

  pageConnected() { return this.clients.size > 0; },

  addClient(req, res, url) {
    const raw = (url.searchParams.get('client') || '').replace(/[^\w.\-]/g, '').slice(0, 64);
    const id = raw || ('c-' + crypto.randomBytes(4).toString('hex'));
    const old = this.clients.get(id);
    if (old) {
      try { old.res.end(); } catch (_) { /* ignore */ }
      this.removeClient(id, old);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    if (req.socket) {
      req.socket.setTimeout(0);
      req.socket.setNoDelay(true);
      req.socket.setKeepAlive(true);
    }
    const c = { id, res, ua: String(req.headers['user-agent'] || ''), origin: String(req.headers.origin || ''), connectedAt: Date.now(), studio: isHostedStudio(req) };
    this.clients.set(id, c);
    this.order = this.order.filter(x => x !== id);
    this.order.push(id);
    sse(res, 'hello', { server: NAME, version: VERSION, clientId: id });
    req.on('close', () => this.removeClient(id, c));
    log(`page connected: ${id} (${this.clients.size} total)`);
    Array.from(this.waiters).forEach(w => w());
    this.pump();
  },

  removeClient(id, c) {
    if (this.clients.get(id) !== c) return;
    this.clients.delete(id);
    this.order = this.order.filter(x => x !== id);
    const next = this.primary();
    if (next?.state) this.setState(next.state);
    log(`page disconnected: ${id} (${this.clients.size} left)`);
    if (this.busy && this.busy.clientId === id) {
      this.rejectQueued();
      this.finish(this.busy.id, false, null,
        'Studio disconnected during the command. Read back the target before retrying.', 'unknown');
    }
  },

  waitForClient(ms, needsFiles) {
    return new Promise(resolve => {
      let timer = null;
      const done = (client) => {
        clearTimeout(timer);
        this.waiters.delete(onConnect);
        resolve(client);
      };
      const onConnect = () => { const client = this.primary(needsFiles); if (client) done(client); };
      timer = setTimeout(() => done(null), ms);
      this.waiters.add(onConnect);
    });
  },

  record(entry) {
    this.history.push(entry);
    if (this.history.length > HISTORY_MAX) this.history.splice(0, this.history.length - HISTORY_MAX);
    return entry;
  },

  operationStatus(id, includeResult = true) {
    const entry = this.busy?.id === id ? this.busy.entry : this.history.find(item => item.id === id);
    if (!entry) return null;
    return {
      id: entry.id, tool: entry.tool, status: entry.status, startedAt: new Date(entry.t).toISOString(),
      ...entry.target && { target: entry.target },
      ...entry.error && { message: entry.error },
      ...includeResult && entry.status === 'succeeded' && { result: entry.result },
      ...entry.savedFile && { savedFile: entry.savedFile },
    };
  },

  pendingError() {
    return new OperationError('OPERATION_PENDING', 'This command was not sent. Resolve the previous operation before continuing.',
      this.operationStatus(this.busy.id));
  },

  rejectQueued() {
    const error = this.pendingError();
    for (const waiting of this.queue.splice(0)) {
      waiting.entry.status = 'not_sent';
      waiting.entry.error = error.message;
      waiting.reject(error);
    }
  },

  /** Queue a command for the page's ST[method](args). Resolves with the page's result. */
  call(method, args, timeoutMs, tool, files) {
    if (this.busy?.entry.status === 'waiting_for_result') return Promise.reject(this.pendingError());
    return new Promise((resolve, reject) => {
      const id = `cmd-${++this.seq}-${Date.now().toString(36)}`;
      const target = Object.fromEntries(['project', 'track', 'pattern', 'key', 'step'].filter(field =>
        Number.isInteger(args[field]) && args[field] >= 0).map(field => [field, args[field] + 1]));
      const entry = this.record({ id, tool: tool || null, method, args, status: 'queued', t: Date.now(),
        target: Object.keys(target).length ? target : undefined });
      this.queue.push({ id, method, args, timeoutMs, resolve, reject, entry, timer: null, clientId: null, files });
      this.pump();
    });
  },

  async pump() {
    if (this.busy || this.queue.length === 0) return;
    const job = this.queue.shift();
    this.busy = job;
    let client = this.primary(!!job.files);
    if (!client) {
      job.entry.status = 'waiting-page';
      client = await this.waitForClient(CLIENT_WAIT_MS, !!job.files);
    }
    if (this.busy !== job) return;
    if (!client) {
      this.finish(job.id, false, null, job.files ? `Open http://127.0.0.1:${PORT}/studio/ in Chrome and connect to SEQTRAK for file transfers.` : NO_PAGE_MSG, 'not_sent');
      return;
    }
    job.clientId = client.id;
    job.entry.status = 'running';
    job.entry.client = client.id;
    job.timer = setTimeout(() => {
      if (job.method === 'getState') {
        this.finish(job.id, false, null, 'Studio did not return its state. Check the connection and retry the read.');
        return;
      }
      job.entry.status = 'waiting_for_result';
      job.entry.error = `Studio has not replied after ${Math.round(job.timeoutMs / 1000)} s. Look up this operation with get_operation_status.`;
      job.timedOut = true;
      job.reject(new OperationError('OPERATION_TIMEOUT', job.entry.error, this.operationStatus(job.id)));
      this.rejectQueued();
    }, job.timeoutMs);
    try {
      sse(client.res, 'command', { id: job.id, method: job.method, args: job.args, timeoutMs: job.timeoutMs, files: job.files?.links });
    } catch (e) {
      this.finish(job.id, false, null, 'Studio connection failed while sending the command: ' + e.message, 'unknown');
    }
  },

  finish(id, ok, result, error, status) {
    const job = this.busy;
    if (!job || job.id !== id) return;
    clearTimeout(job.timer);
    this.busy = null;
    this.recordOutcome(job.entry, ok, result, error, status);
    if (job.files?.savedBytes) job.entry.savedFile = { path: job.files.outputPath, bytes: job.files.savedBytes };
    if (job.timedOut && job.files) job.files.close().catch(log);
    if (ok) {
      job.resolve(result === undefined ? null : result);
    } else {
      const code = status === 'unknown' ? 'OPERATION_UNKNOWN' : status === 'not_sent' ? 'OPERATION_NOT_SENT' : 'OPERATION_FAILED';
      job.reject(new OperationError(code, error, this.operationStatus(id)));
    }
    setImmediate(() => this.pump());
  },

  recordOutcome(entry, ok, result, error, status) {
    entry.status = status || (ok ? 'succeeded' : 'failed');
    entry.ms = Date.now() - entry.t;
    entry.error = ok ? undefined : error;
    entry.result = ok ? result ?? null : undefined;
  },

  onResult(obj) {
    if (!obj || typeof obj !== 'object' || typeof obj.id !== 'string') return;
    const ok = obj.ok === true || (obj.ok === undefined && !obj.error);
    const error = obj.error ? String(obj.error) : 'Studio reported a failure without a message.';
    if (this.busy?.id === obj.id) {
      if (!obj.clientId || obj.clientId === this.busy.clientId) this.finish(obj.id, ok, obj.result, error);
      return;
    }
    const entry = this.history.find(item => item.id === obj.id);
    if (entry?.status === 'unknown' && obj.clientId === entry.client) this.recordOutcome(entry, ok, obj.result, error);
  },

  setState(s) {
    if (s && typeof s === 'object') {
      this.lastState = s;
      this.lastStateAt = Date.now();
    }
  },

  reportState(obj) {
    if (!obj?.clientId) {
      // Older pages can still report state when no MIDI-ready page is known.
      if (!this.primary()?.ready) this.setState(obj && typeof obj === 'object' && 'state' in obj ? obj.state : obj);
      return;
    }
    const client = this.clients.get(obj.clientId);
    if (!client) return;
    const previous = this.primary();
    client.ready = obj.ready === true;
    client.state = obj.state;
    const current = this.primary();
    if (current?.state && (current === client || current !== previous)) this.setState(current.state);
  },

  status() {
    return {
      server: NAME,
      version: VERSION,
      bridgeProtocol: contract.revision,
      configuredPort,
      mode,
      pid: process.pid,
      port: PORT,
      pageConnected: this.pageConnected(),
      clients: Array.from(this.clients.values()).map(c => ({ id: c.id, origin: c.origin, ua: c.ua, connectedAt: c.connectedAt, ready: !!c.ready })),
      primary: this.primary() ? this.primary().id : null,
      busy: this.busy ? { id: this.busy.id, method: this.busy.method, status: this.busy.entry.status } : null,
      queued: this.queue.length,
      lastStateAt: this.lastStateAt || null,
      history: this.history.slice(-50).reverse().map(({ result, ...row }) => row),
    };
  },

  closeAll() {
    this.clients.forEach(c => { try { c.res.end(); } catch (_) { /* ignore */ } });
  },
};

function pageCall(tool, method, args, timeoutMs) {
  return bridge.call(method, args, timeoutMs, tool);
}

function done(summary, pageResult, extra) {
  const o = { ok: true, summary };
  if (extra) Object.assign(o, extra);
  if (pageResult !== undefined && pageResult !== null) o.page = pageResult;
  return o;
}

function localPath(value, field, extension) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || !extension.test(value)) {
    throw new ToolError(`"${field}" must be an absolute path with a supported extension.`);
  }
  return value;
}

async function fileCall(tool, method, args, paths) {
  let files, retain = false;
  try {
    files = await prepareFileTransfer(paths);
    files.outputPath = paths.output;
    const result = await bridge.call(method, args, T_FILES, tool, files);
    if (!paths.output || result.changed === false) return { ok: true, transport: args.transport || 'usb', ...result };
    if (!files.savedBytes) throw new Error('Studio did not save the requested file.');
    return { ok: true, transport: args.transport || 'usb', ...result, path: paths.output, bytes: files.savedBytes };
  } catch (error) {
    if (error instanceof OperationError) {
      retain = error.code === 'OPERATION_TIMEOUT';
      throw error;
    }
    const saved = files?.savedBytes ? ` The file was saved at ${paths.output}.` : '';
    throw new ToolError(error.message + saved);
  } finally {
    if (files && !retain) await files.close();
  }
}

const FILE_TRANSPORT = {
  type: 'string', enum: ['usb', 'wifi'], default: 'usb',
  description: 'USB MIDI, or Bluetooth MIDI to open content mode and Wi-Fi to transfer the file.',
};

function fileTransport(value = 'usb') {
  if (!FILE_TRANSPORT.enum.includes(value)) throw new ToolError('Choose usb or wifi as transport.');
  return value;
}

const SAMPLER_KEY_PROP = { type: 'integer', minimum: 1, maximum: 7 };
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

// ───────────────────────────── tools ─────────────────────────────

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
const TOOLS = [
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
    description: 'Audition a library preset or sample on the USB-connected SEQTRAK without keeping it in the project. Temporarily loads the preset on a compatible ordinary Drum, Synth, DX, or SAMPLER track. Restores and reads back the original sound and mix values. Stop playback first.',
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
      let child, notifyReady;
      const ready = new Promise(resolve => { notifyReady = resolve; });
      const recording = new Promise((resolve, reject) => {
        child = execFile('/usr/bin/swift', [path.join(__dirname, '../tools/seqtrak-usb-audio.swift'), staged, String(seconds)],
          { timeout: (seconds + 25) * 1000 }, (error, stdout, stderr) => {
            if (error) reject(new ToolError(stderr.trim() || 'USB capture did not finish.'));
            else resolve(stdout);
          });
        let line = '';
        child.stdout.on('data', data => {
          line += data;
          if (line.includes('READY\n')) notifyReady();
        });
      });
      let started = false;
      try {
        if (scene != null) {
          await Promise.race([ready, recording]);
          await pageCall('record_usb_audio', 'playSong', { scene: scene - 1, loop: false, project: project - 1 }, T_FAST);
          started = true;
        }
        const stdout = await recording;
        const { frames, sample_rate, channels, peak } = JSON.parse(stdout.trim().split('\n').at(-1));
        await fs.promises.link(staged, output);
        const hasSignal = peak > 32;
        return { ok: true, path: output, project, scene, sample_rate, channels, frames,
          seconds: frames / sample_rate, peak_dbfs: peak ? 20 * Math.log10(peak / 32768) : null, has_signal: hasSignal,
          warning: hasSignal ? undefined : 'WAV saved, but the SEQTRAK USB input delivered silence or a very low signal.' };
      } finally {
        if (child.exitCode == null && child.signalCode == null) child.kill();
        await recording.catch(() => {});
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
    description: 'Save a Studio project archive to a new local .json.gz file. Provide a project to back up one slot, or omit it for all eight. Requires hosted Studio and a stopped SEQTRAK. For Wi-Fi select the SEQTRAK Bluetooth MIDI input and output in Studio.',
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
    description: 'Remove specific user samples from the shared device library over USB. First use dry_run=true to check all eight project slots. Use the exact number and UUID from the upload receipt or read_content_catalog. Run deletion only for samples the user explicitly asked to delete. Samples in use are kept.',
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
    description: 'Switch one of the first seven tracks to Drum, DrumKit or Synth on the current USB project. This clears all six Patterns on that track. Only use when the user explicitly asks to change the type. Saves the original project before the change.',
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
  {
    name: 'list_tracks_and_ccs',
    description: 'Reference: the 11 tracks (numbers, names, types), the MIDI CC table for set_param with ranges, sound banks, and the step/note/length conventions used by all tools. No device access.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    local: true,
    handler: async () => REFERENCE,
  },
];

const TOOL_MAP = new Map(TOOLS.map(t => [t.name, t]));

function okResult(out) {
  return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] };
}

function errorResult(message, details = {}) {
  return { ...okResult({ ok: false, message: String(message), ...details }), isError: true };
}

async function runToolLocal(name, args) {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool: ${name}`);
  try {
    const out = await tool.handler(args && typeof args === 'object' ? args : {});
    return okResult(out);
  } catch (e) {
    if (e instanceof OperationError) return errorResult(e.message, { code: e.code, operation: e.operation });
    if (e instanceof ToolError) return errorResult(e.message);
    log(`tool ${name} crashed:`, e && e.stack ? e.stack : String(e));
    return errorResult('Internal error: ' + (e && e.message ? e.message : String(e)));
  }
}

async function runTool(name, args) {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool: ${name}`);
  if (tool.local) return runToolLocal(name, args);
  if (mode !== 'owner' && mode !== 'proxy') await becomeOwner();
  if (mode === 'owner') return runToolLocal(name, args);
  if (mode === 'proxy') {
    try {
      return await proxyTool(name, args);
    } catch (e) {
      if (e?.code === 'ECONNREFUSED') {
        log('owner bridge went away; trying to take over port', PORT);
        mode = 'starting';
        await becomeOwner();
        if (mode === 'owner') return runToolLocal(name, args);
      }
      if (e?.code === 'ECONNRESET' || e?.code === 'ETIMEDOUT') {
        return errorResult('The bridge connection ended without a result. Check recent operations and read back the target before retrying.',
          { code: 'BRIDGE_RESULT_UNKNOWN' });
      }
      return errorResult(`Could not reach the SEQTRAK bridge on port ${PORT}: ${e && e.message ? e.message : e}`);
    }
  }
  return errorResult(`Port ${PORT} is in use by another program, so the SEQTRAK bridge cannot start. Free the port or set SEQTRAK_PORT.`);
}

// ───────────────────────────── HTTP ─────────────────────────────

let mode = 'starting';  // 'owner' | 'proxy' | 'unavailable' | 'starting'
const servers = [];
let keepaliveTimer = null;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, code, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(body);
}

const CORS = { 'Access-Control-Allow-Origin': '*' };
const PREFLIGHT_OK = new Set(['/events', '/result', '/state', '/status', '/bridge-client.js']);
const STUDIO_ROOT = path.resolve(__dirname, '..');
const STUDIO_MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.md': 'text/plain' };

function isHostedStudio(req) {
  const host = req.headers.host;
  return req.headers['sec-fetch-site'] === 'same-origin' &&
    (host === `127.0.0.1:${PORT}` || host === `[::1]:${PORT}` || host === `localhost:${PORT}`) &&
    (req.headers.referer || '').startsWith(`http://${host}/studio/`);
}

const allowDeviceRequest = req => isHostedStudio(req) && req.headers.origin === `http://${req.headers.host}`;
const wifiRoutes = createWifiRoutes({ allowRequest: allowDeviceRequest });
const bluetoothRoute = createBluetoothRoute(allowDeviceRequest);
const wifiScanRoute = createWifiScanRoute(allowDeviceRequest);
const factoryPreviewRoute = createFactoryPreviewRoute(isHostedStudio);

async function handleHttp(req, res) {
  let url;
  try { url = new URL(req.url, 'http://127.0.0.1'); } catch (_) { res.writeHead(400); res.end(); return; }
  const p = url.pathname;

  try {
    if (p.startsWith('/preview/factory/') && await factoryPreviewRoute(req, res, url)) return;
    if (p === '/devices/bluetooth' && await bluetoothRoute(req, res, url)) return;
    if (p === '/devices/wifi/scan' && await wifiScanRoute(req, res, url)) return;
    if (p.startsWith('/wifi/') && await wifiRoutes(req, res, url)) return;
    if (p.startsWith('/file/')) {
      const job = bridge.busy;
      if (!job?.files || !job.clientId || !isHostedStudio(req) || !await job.files.serve(req, res, p)) {
        res.writeHead(404); res.end('File transfer unavailable');
      }
      return;
    }
    if (req.method === 'GET' && p === '/studio') {
      res.writeHead(302, { Location: '/studio/' }); res.end();
      return;
    }
    if (req.method === 'GET' && p.startsWith('/studio/')) {
      const relative = decodeURIComponent(p.slice('/studio/'.length)) || 'seqtrak-studio.html';
      if (relative === 'seqtrak-studio.html' || relative === 'docs/开发进度.md' ||
          /^src\/(?:device|ui|styles)\/[\w-]+\.(?:js|css)$/.test(relative) || /^mcp\/(?:bridge-client|file-actions)\.js$/.test(relative)) {
        let bytes = await fs.promises.readFile(path.join(STUDIO_ROOT, relative)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (bytes) {
          if (relative === 'seqtrak-studio.html') {
            const bluetooth = process.platform === 'darwin' ? '<meta name="seqtrak-local-bluetooth"><meta name="seqtrak-local-wifi-scan">' : '';
            bytes = bytes.toString().replace('</head>', '<meta name="seqtrak-local-wifi" content="discover">' + bluetooth + '</head>');
          }
          res.writeHead(200, { 'Content-Type': STUDIO_MIME[path.extname(relative)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
          res.end(bytes);
          return;
        }
      }
      res.writeHead(404); res.end('Studio file not found');
      return;
    }
    if (req.method === 'OPTIONS') {
      if (PREFLIGHT_OK.has(p)) {
        res.writeHead(204, Object.assign({}, CORS, {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Allow-Private-Network': 'true',
          'Access-Control-Max-Age': '600',
        }));
      } else {
        res.writeHead(403);
      }
      res.end();
      return;
    }

    if (req.method === 'GET' && p === '/events') { bridge.addClient(req, res, url); return; }

    if (req.method === 'POST' && p === '/result') {
      const obj = JSON.parse((await readBody(req)) || '{}');
      if (bridge.busy?.files && obj.id === bridge.busy.id && !isHostedStudio(req)) {
        res.writeHead(403); res.end(); return;
      }
      bridge.onResult(obj);
      res.writeHead(204, CORS); res.end();
      return;
    }

    if (req.method === 'POST' && p === '/state') {
      const obj = JSON.parse((await readBody(req)) || '{}');
      bridge.reportState(obj);
      res.writeHead(204, CORS); res.end();
      return;
    }

    if (req.method === 'GET' && p === '/status') { sendJson(res, 200, bridge.status(), CORS); return; }

    if (req.method === 'GET' && p === '/state') {
      sendJson(res, 200, { at: bridge.lastStateAt || null, state: bridge.lastState, humanized: humanizeState(bridge.lastState) }, CORS);
      return;
    }

    if (req.method === 'GET' && p === '/bridge-client.js') {
      fs.readFile(path.join(__dirname, 'bridge-client.js'), (err, data) => {
        if (err) { res.writeHead(404, CORS); res.end('bridge-client.js not found next to seqtrak-mcp.js'); return; }
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }, CORS));
        res.end(data);
      });
      return;
    }

    // Tool execution endpoint for proxy instances and curl testing.
    // Deliberately NOT CORS-enabled and rejects browser requests (Origin header) so random web pages cannot drive the device.
    if (req.method === 'POST' && p === '/tool') {
      if (req.headers.origin) { sendJson(res, 403, { error: 'forbidden from browsers' }); return; }
      if (!String(req.headers['content-type'] || '').includes('application/json')) { sendJson(res, 415, { error: 'Content-Type must be application/json' }); return; }
      const obj = JSON.parse((await readBody(req)) || '{}');
      if (!obj || typeof obj.name !== 'string') { sendJson(res, 400, { error: 'expected {"name": "...", "arguments": {...}}' }); return; }
      if (!TOOL_MAP.has(obj.name)) { sendJson(res, 404, errorResult(`Unknown tool: ${obj.name}`)); return; }
      const result = await runToolLocal(obj.name, obj.arguments || {});
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && (p === '/' || p === '/monitor')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(MONITOR_HTML);
      return;
    }

    res.writeHead(404, CORS);
    res.end('not found');
  } catch (e) {
    log('http error on', req.method, p, e && e.message);
    if (!res.headersSent) sendJson(res, 400, { error: String(e && e.message ? e.message : e) }, CORS);
    else { try { res.end(); } catch (_) { /* ignore */ } }
  }
}

function listenOn(host) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handleHttp);
    srv.once('error', reject);
    srv.listen(PORT, host, () => {
      srv.removeListener('error', reject);
      srv.on('error', e => log('http server error:', e.message));
      resolve(srv);
    });
  });
}

function httpJson(method, p, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (_) { resolve({ status: res.statusCode, body: text }); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); });
    if (data) req.write(data);
    req.end();
  });
}

async function proxyTool(name, args) {
  const r = await httpJson('POST', '/tool', { name, arguments: args }, 10 * 60 * 1000);
  if (r.body && typeof r.body === 'object' && Array.isArray(r.body.content)) return r.body;
  return errorResult(`Bridge returned HTTP ${r.status}: ${safeJson(r.body)}`);
}

let becoming = null;
function becomeOwner() {
  if (!becoming) {
    becoming = becomeOwnerInner().finally(() => { becoming = null; });
  }
  return becoming;
}

async function becomeOwnerInner() {
  try {
    PORT = await contract.selectPort(configuredPort, process.env.SEQTRAK_BIND_PORT);
    servers.push(await listenOn('127.0.0.1'));
  } catch (e) {
    if (e && e.code === 'EADDRINUSE') {
      let info = null;
      try { info = (await httpJson('GET', '/status', undefined, 2000)).body; } catch (_) { info = null; }
      if (contract.compatible(info, configuredPort, PORT)) {
        mode = 'proxy';
        log(`port ${PORT} is held by another ${NAME} (pid ${info.pid}); running in proxy mode`);
      } else {
        mode = 'unavailable';
        log(`port ${PORT} is in use by another program; bridge unavailable`);
      }
    } else {
      mode = 'unavailable';
      log('cannot start HTTP bridge:', e && e.message);
    }
    return mode;
  }
  try {
    servers.push(await listenOn('::1'));
  } catch (e) {
    log(`IPv6 ::1:${PORT} not bound (${e && e.code}); IPv4 127.0.0.1 is fine`);
  }
  mode = 'owner';
  if (!keepaliveTimer) {
    keepaliveTimer = setInterval(() => {
      bridge.clients.forEach(c => { try { c.res.write(': ping\n\n'); } catch (_) { /* ignore */ } });
    }, 15000);
  }
  log(`bridge listening on http://127.0.0.1:${PORT}  (monitor: http://127.0.0.1:${PORT}/ )`);
  return mode;
}

// ───────────────────────────── MCP over stdio ─────────────────────────────

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

async function handleRpc(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return rpcError(null, -32600, 'Invalid Request');
  const isReq = Object.prototype.hasOwnProperty.call(msg, 'id');
  const id = isReq ? msg.id : undefined;
  if (typeof msg.method !== 'string') {
    if ('result' in msg || 'error' in msg) return null; // a response to a request we never send — ignore
    return isReq ? rpcError(id === undefined ? null : id, -32600, 'Invalid Request') : null;
  }
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  try {
    switch (msg.method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : DEFAULT_PROTOCOL;
        const ci = params.clientInfo || {};
        log(`initialize from ${ci.name || '?'} ${ci.version || ''} (protocol ${requested} → ${protocolVersion})`);
        return isReq ? rpcResult(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NAME, version: VERSION },
        }) : null;
      }
      case 'ping':
        return isReq ? rpcResult(id, {}) : null;
      case 'tools/list':
        return isReq ? rpcResult(id, {
          tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        }) : null;
      case 'tools/call': {
        if (!isReq) return null;
        const name = params.name;
        if (typeof name !== 'string' || !TOOL_MAP.has(name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
        log(`tools/call ${name} ${safeJson(args)}`);
        return rpcResult(id, await runTool(name, args));
      }
      case 'resources/list':
        return isReq ? rpcResult(id, { resources: [] }) : null;
      case 'resources/templates/list':
        return isReq ? rpcResult(id, { resourceTemplates: [] }) : null;
      case 'prompts/list':
        return isReq ? rpcResult(id, { prompts: [] }) : null;
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return isReq ? rpcError(id, -32601, `Method not found: ${msg.method}`) : null;
    }
  } catch (e) {
    log('rpc error:', e && e.stack ? e.stack : String(e));
    return isReq ? rpcError(id, -32603, 'Internal error: ' + (e && e.message ? e.message : String(e))) : null;
  }
}

function sendRpc(obj) {
  try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (e) { log('stdout write failed:', e.message); }
}

let inflight = 0;
let stdinClosed = false;

async function handleLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch (_) {
    sendRpc(rpcError(null, -32700, 'Parse error'));
    return;
  }
  inflight++;
  try {
    if (Array.isArray(msg)) {
      if (msg.length === 0) { sendRpc(rpcError(null, -32600, 'Invalid Request')); return; }
      const out = (await Promise.all(msg.map(handleRpc))).filter(Boolean);
      if (out.length) sendRpc(out);
    } else {
      const out = await handleRpc(msg);
      if (out) sendRpc(out);
    }
  } finally {
    inflight--;
    if (stdinClosed && inflight === 0) shutdown('stdin closed');
  }
}

function startStdio() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) handleLine(line);
    }
  });
  process.stdin.on('end', () => {
    const rest = buf.trim();
    buf = '';
    if (rest) handleLine(rest);
    stdinClosed = true;
    if (inflight === 0) shutdown('stdin closed');
  });
  process.stdout.on('error', e => {
    if (e && e.code === 'EPIPE') shutdown('stdout closed');
  });
}

let shuttingDown = false;
function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('shutting down:', reason);
  clearInterval(keepaliveTimer);
  bridge.closeAll();
  servers.forEach(s => {
    try { s.close(); } catch (_) { /* ignore */ }
    if (typeof s.closeAllConnections === 'function') { try { s.closeAllConnections(); } catch (_) { /* ignore */ } }
  });
  setTimeout(() => process.exit(0), 500);
}

// ───────────────────────────── monitor page ─────────────────────────────

const MONITOR_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SEQTRAK MCP</title>
<style>
body{font:13px/1.45 -apple-system,Helvetica,Arial,sans-serif;background:#c9ccd1;color:#2a2c30;margin:24px auto;padding:0 16px;max-width:1100px}
h1{font-size:17px;margin:0 0 12px}h2,summary{font-size:13px;font-weight:650;margin:22px 0 8px}
header{display:flex;justify-content:space-between;align-items:baseline}header a{color:#9d3925}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#999;margin-right:6px;vertical-align:middle}
.on{background:#19d3ff}.accent{color:#9d3925}
.table{overflow:auto;border-radius:5px}table{border-collapse:collapse;width:100%;background:#e4e6e8}
td,th{border-bottom:1px solid #c9ccd1;padding:7px 8px;text-align:left;vertical-align:top}
code,pre{font:12px Menlo,Consolas,monospace}
pre{background:#e4e6e8;padding:10px;max-height:360px;overflow:auto;margin:0}summary{cursor:pointer}
.succeeded{color:#1a7f37}.failed,.unknown,.not_sent{color:#c0392b}.running,.queued,.waiting-page,.waiting_for_result{color:#e8590c}
</style></head><body>
<header><h1>SEQTRAK <span class="accent">MCP</span></h1><a href="/studio/">打开 Studio</a></header>
<div id="st">加载中…</div>
<h2>命令</h2>
<div class="table"><table><thead><tr><th>时间</th><th>工具 → ST</th><th>参数（从 0 起）</th><th>结果</th><th>耗时</th></tr></thead><tbody id="log"></tbody></table></div>
<details><summary>网页状态</summary><pre id="state">暂无数据</pre></details>
<script>
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function tick(){
  fetch('/status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
    var html='<span class="dot '+(s.pageConnected?'on':'')+'" title="PID '+s.pid+' · '+esc(s.mode)+'"></span>'+(s.pageConnected?'已连接 '+s.clients.length+' 个页面':'等待 Studio 网页连接');
    html+=(s.busy?' · '+(s.busy.status==='waiting_for_result'?'等待原指令回执':'正在执行')+' <b>'+esc(s.busy.method)+'</b>':'')+(s.queued?' · 排队 '+s.queued:'');
    document.getElementById('st').innerHTML=html;
    var rows=s.history.map(function(h){
      return '<tr><td>'+new Date(h.t).toLocaleTimeString()+'</td><td>'+esc(h.tool||'')+' → <code>'+esc(h.method)+'</code><br>'+esc(h.id)+'</td><td><code>'+esc(JSON.stringify(h.args))+'</code></td><td class="'+esc(h.status)+'">'+esc(h.status)+(h.error?'<br>'+esc(h.error):'')+'</td><td>'+(h.ms!=null?h.ms+' ms':'')+'</td></tr>';
    });
    document.getElementById('log').innerHTML=rows.join('')||'<tr><td colspan="5">还没有命令</td></tr>';
  }).catch(function(){document.getElementById('st').innerHTML='<span class="dot"></span>桥接服务没有运行';});
  fetch('/state',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
    document.getElementById('state').textContent=s.state?('更新于 '+new Date(s.at).toLocaleTimeString()+'\\n'+JSON.stringify(s.humanized,null,2)):'暂无数据';
  }).catch(function(){});
}
setInterval(tick,1000);tick();
</script></body></html>`;

// ───────────────────────────── main ─────────────────────────────

process.on('uncaughtException', e => log('uncaught exception:', e && e.stack ? e.stack : String(e)));
process.on('unhandledRejection', e => log('unhandled rejection:', e && e.stack ? e.stack : String(e)));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (!BRIDGE_ONLY) startStdio();
becomeOwner().then(m => {
  if (BRIDGE_ONLY && m !== 'owner') {
    log(`--bridge-only: could not own port ${PORT} (mode ${m}); exiting`);
    process.exit(1);
  }
});
