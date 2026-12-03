'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ToolError } = require('../runtime');
const { int, num, localPath, parseTrack, parseNote, REFERENCE, PROJECT_PROP, PATTERN_PROP, TRACK_PROP } = require('./model');
const archive = require('../../src/project/project-archive');
const ProjectImage = require('../../src/project/project-image');
const liveTool = require('../bridge/invoke');
const parseMidi = require('../vendor/midi-file/midi-parser');
const writeMidi = require('../vendor/midi-file/midi-writer');

const percussion = { 1: 36, 2: 38, 3: 39, 4: 42, 5: 46, 6: 47, 7: 49 };
const drumNames = ['BD', 'SN', 'RM', 'CH', 'OH', 'Crash', 'Ride', 'HT', 'LT', 'FT'];
const defaultInstruments = { 1: 'BD', 2: 'SN', 4: 'CH', 5: 'OH' };
const sixteenth = 120;
const substeps = [[0], [0, 60], [0, 80, 160], [0, 40, 80], [0, 30, 60, 90]];
const trackList = { type: 'array', uniqueItems: true, minItems: 1, items: { type: 'integer', minimum: 1, maximum: 11 } };
const patternSources = {
  source: { type: 'string', enum: ['device', 'archive', 'draft'], description: 'device reads a new backup of the active stopped project. archive reads a Studio backup file. draft uses supplied notes without touching the device.' },
  project: PROJECT_PROP, pattern: PATTERN_PROP, tracks: trackList,
  archive_path: { type: 'string', description: 'Absolute .json.gz or .json Studio project archive (source=archive).' },
  draft: { type: 'object', description: 'write_project_draft arguments, e.g. export_seqtrak_draft.draft. Multiple pattern slots require a pattern filter.' },
  bpm: { type: 'number', minimum: 5, maximum: 300, description: 'Required for archive/draft. Device source reads the active project tempo.' },
};
const drumNoteMap = { type: 'object', additionalProperties: { type: 'integer', minimum: 0, maximum: 127 },
  description: 'Physical drum track number -> GM instrument note. Default 1=36,2=38,3=39,4=42,5=46,6=47,7=49. Supply the instrument actually assigned to a changed track.' };

async function patternSource(a) {
  const tracks = a.tracks?.map(t => parseTrack(t) + 1);
  if (a.source === 'draft') {
    const input = a.draft?.patterns;
    if (!Array.isArray(input)) throw new ToolError('Supply draft.patterns from write_project_draft.');
    const patterns = input.filter(p => (!tracks || tracks.includes(parseTrack(p.track) + 1)) && (!a.pattern || p.pattern === a.pattern))
      .map(p => ({ ...p, track: parseTrack(p.track) + 1 }));
    if (!patterns.length || new Set(patterns.map(p => p.pattern)).size !== 1) throw new ToolError('Choose one nonempty Pattern slot.');
    return { source: 'draft', project: a.draft.project, bpm: num(a.bpm, 'bpm', 5, 300), swing: 0, patterns };
  }

  if (!['device','archive'].includes(a.source)) throw new ToolError('Select source=device, archive, or draft.');
  const project = int(a.project, 'project', 1, 8), pattern = int(a.pattern, 'pattern', 1, 6);
  let data, bpm, swing = 0;
  if (a.source === 'archive') {
    data = await fs.readFile(localPath(a.archive_path, 'archive_path', /\.json(?:\.gz)?$/i));
    bpm = num(a.bpm, 'bpm', 5, 300);
  } else {
    const status = await liveTool('get_state', {});
    if (status.cached || !status.state?.midiConnected || status.state.project !== project ||
        status.state.playing || status.state.recording) throw new ToolError('Connect MIDI and stop the requested active SEQTRAK project for fresh readback.');
    bpm = status.state.bpm;
    swing = status.state.swing || 0;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seqtrak-pattern-read-'));
    try {
      const target = path.join(dir, 'project.json.gz');
      await liveTool('backup_projects', { project, path: target });
      data = await fs.readFile(target);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
  const entries = await archive.read(new Blob([data]));
  const entry = entries.find(e => e.slot === project);
  if (!entry) throw new ToolError('The archive does not contain the requested project.');
  const image = archive.image(entry, ProjectImage);
  const patterns = (tracks || REFERENCE.tracks.map(t => t.track)).map(track => {
    const t = track - 1, p = pattern - 1, type = image.patternType(t, p), length = image.patternLength(t, p);
    if (!type || length < 1 || length > 128) throw new ToolError('Cannot decode track ' + track + ' Pattern ' + pattern);
    if (type === 'drum') {
      const drum = image.readDrumPattern(t, p);
      if (!drum) throw new ToolError('Unknown drum record format on track ' + track);
      const steps = Object.entries(drum.steps).filter(([i]) => Number(i) < length)
        .map(([i, vel]) => ({ step: Number(i) + 1, vel, ...drum.details[i] }));
      return { track, pattern, type, length, steps };
    }
    const segment = image.readNotePattern(t, p);
    if (!segment) throw new ToolError('Unknown note record format on track ' + track);
    const notes = segment.notes.filter(n => n.step < length)
      .map(n => ({ step: n.step + 1, note: n.note, vel: n.vel, tickOffset: n.tickOffset || 0, len: n.gate / sixteenth }));
    return { track, pattern, type, length, notes };
  });
  return { source: a.source, project, bpm, swing, patterns };
}

function sourceLength(row) {
  const events = row.steps || row.notes;
  if (!Array.isArray(events)) throw new ToolError('Supply steps or notes for each Pattern.');
  const lastStep = Math.max(1, ...events.map(e => typeof e === 'number' ? e : e.step));
  const length = int(row.length, 'length', 1, 128, Math.ceil(lastStep / 16) * 16);
  if (lastStep > length) throw new ToolError('A source event exceeds its Pattern length.');
  return length;
}

function importMidi(a, bytes) {
  let midi;
  try { midi = parseMidi(bytes); } catch (e) { throw new ToolError('Cannot read MIDI: ' + String(e)); }
  const ppq = midi.header.ticksPerBeat;
  if (![0,1].includes(midi.header.format) || !ppq || midi.tracks.length !== midi.header.numTracks) {
    throw new ToolError('Use a complete Standard MIDI File type 0 or 1 with ticks per quarter note.');
  }
  const tempos = [], meters = [], warnings = new Set();
  const parts = midi.tracks.map((events, i) => {
    let tick = 0, name = '', controls = false;
    const notes = [], pending = new Map();
    for (const e of events) {
      tick += e.deltaTime;
      if (e.type === 'trackName') {
        const decoded = Buffer.from(e.text, 'latin1').toString('utf8');
        name = decoded.includes('\ufffd') ? e.text : decoded;
      } else if (e.type === 'setTempo') tempos.push({ tick, bpm: 60000000 / e.microsecondsPerBeat });
      else if (e.type === 'timeSignature') meters.push({ tick, numerator: e.numerator, denominator: e.denominator });
      else if (e.type === 'noteOn' || e.type === 'noteOff') {
        const id = e.channel * 128 + e.noteNumber;
        if (e.type === 'noteOn' && e.velocity > 0) {
          const note = { start: tick, end: null, channel: e.channel + 1, note: e.noteNumber, vel: e.velocity };
          if (!pending.has(id)) pending.set(id, []);
          pending.get(id).push(note); notes.push(note);
        } else {
          const note = pending.get(id)?.shift();
          if (note) note.end = tick;
        }
      } else if (['controller','pitchBend','programChange','channelAftertouch','noteAftertouch'].includes(e.type)) controls = true;
    }
    const orphan = notes.filter(n => n.end == null);
    for (const n of orphan) n.end = Math.max(n.start + 1, tick);
    if (orphan.length) warnings.add('Track ' + (i + 1) + ': notes without a release end at track end.');
    return { index: i + 1, name, tick, notes, controls };
  });
  const tracks = parts.map(p => ({ track: p.index, name: p.name, notes: p.notes.length,
    channels: [...new Set(p.notes.map(n => n.channel))], pitches: [...new Set(p.notes.map(n => n.note))].sort((x,y) => x-y) }));
  const firstBar = int(a.first_bar, 'first_bar', 1, 1000000, 1), start = (firstBar - 1) * ppq * 4;
  tempos.sort((x,y) => x.tick - y.tick);
  const bpm = tempos.filter(t => t.tick <= start).at(-1)?.bpm || 120;
  const overview = { source: 'midi', format: midi.header.format, ticksPerBeat: ppq, bpm, tempoMap: tempos, timeSignatures: meters, tracks };
  if (!a.mappings?.length) return { ...overview, warnings: [...warnings] };
  const project = int(a.project, 'project', 1, 8), pattern = int(a.pattern, 'pattern', 1, 6, 1);
  const mappings = a.mappings.map(m => {
    const source = parts[int(m.source_track, 'source_track', 1, parts.length) - 1];
    const channel = int(m.channel, 'channel', 1, 16, null);
    const target = m.target === 'gm_drums' ? 'gm_drums' : parseTrack(m.target) + 1;
    if (source.controls) warnings.add('Track ' + source.index + ': controller, bend, pressure or program messages are not part of a note Pattern.');
    return { source, channel, target };
  });
  const span = Math.max(...mappings.map(m => m.source.tick)) - start;
  const bars = int(a.bar_count ?? Math.max(1, Math.ceil(span / ppq / 4)), 'bar_count (select a window of at most 8 bars)', 1, 8);
  const end = start + bars * ppq * 4, length = bars * 16;
  if (meters.some(m => m.tick < end && (m.numerator !== 4 || m.denominator !== 4))) throw new ToolError('Bar selection currently supports 4/4 only.');
  if (tempos.some(t => t.tick > start && t.tick < end && t.bpm !== bpm)) warnings.add('Several tempos fall in the selected bars. A Studio project uses one BPM.');
  const noteMap = { ...percussion, ...a.drum_notes };
  const drumTracks = new Map([[35,1],[40,2],[44,4]]);
  for (const [track, pitch] of Object.entries(noteMap)) drumTracks.set(pitch, int(track,'drum track',1,7));
  const rows = new Map(), seen = new Set();
  for (const {source, channel, target} of mappings) {
    let matched = 0;
    for (const n of source.notes) {
      if ((channel && n.channel !== channel) || n.start >= end || n.end <= start) continue;
      const isDrum = target === 'gm_drums', track = isDrum ? drumTracks.get(n.note) : target;
      if (!track) { warnings.add('Unmapped GM drum note ' + n.note + ' was omitted.'); continue; }
      const tick = Math.round((Math.max(n.start, start) - start) * 480 / ppq);
      let step = Math.floor((tick + 60) / sixteenth) + 1;
      if (step > length) {
        // Late last-step hits beyond +59 cannot live on this Pattern.
        step = length; warnings.add('A hit in the last half-step was limited to the SEQTRAK timing range.');
      }
      const offset = Math.min(59, tick - (step - 1) * sixteenth);
      if (!rows.has(track)) rows.set(track, { track, pattern, length, replace: true, [isDrum ? 'steps' : 'notes']: [] });
      const row = rows.get(track);
      if (Boolean(row.steps) !== isDrum) throw new ToolError('A target track cannot hold both drum steps and pitched notes.');
      if (isDrum) {
        const id = track + ':' + step;
        if (seen.has(id)) throw new ToolError('Several hits map to drum track ' + track + ' step ' + step + '. Split them across tracks or select a smaller range.');
        seen.add(id); row.steps.push({ step, vel: n.vel, microTiming: offset });
      } else {
        const gate = Math.max(1, Math.round((Math.min(n.end,end) - Math.max(n.start,start)) * 480 / ppq));
        row.notes.push({ step, note: n.note, vel: n.vel, len: gate / sixteenth, tickOffset: offset });
      }
      if (n.start < start || n.end > end) warnings.add('Notes crossing the selection boundary were trimmed.');
      matched++;
    }
    if (!matched) warnings.add('No mapped notes in the selected window on MIDI track ' + source.index + '.');
  }
  if (!rows.size) throw new ToolError('No mapped notes in the selection. ' + [...warnings].join(' '));
  const patterns = [...rows.values()].sort((x,y) => x.track - y.track);
  for (const row of patterns) {
    const events = row.steps || row.notes;
    events.sort((x,y) => x.step - y.step || (x.tickOffset || 0) - (y.tickOffset || 0));
    if (events.length > 1024) throw new ToolError('Too many notes for one Pattern. Select fewer bars.');
  }
  return { ...overview, firstBar, bars, draft: { project, dry_run: true, patterns }, warnings: [...warnings],
    next: 'Use write_project_draft with the returned draft to preflight the target track types. Set the project BPM separately if wanted.' };
}

module.exports = [
  {
    name: 'import_midi_draft', local: true,
    description: 'Read a local SMF type 0/1. Without mappings list source tracks, channels and pitches. With mappings, preview selected 4/4 bars as write_project_draft arguments without connecting or writing to a device.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: {
      path: { type:'string', description:'Absolute path to .mid or .midi' }, project: PROJECT_PROP, pattern: PATTERN_PROP,
      first_bar: { type:'integer', minimum:1 }, bar_count: { type:'integer', minimum:1, maximum:8 }, drum_notes: drumNoteMap,
      mappings: { type:'array', items: { type:'object', additionalProperties:false, required:['source_track','target'], properties: {
        source_track:{type:'integer',minimum:1,description:'1-based physical SMF track, including the conductor track.'},
        channel:{type:'integer',minimum:1,maximum:16},target:{ ...TRACK_PROP, description:'Pitched destination track/name or gm_drums to distribute by GM percussion note.' },
      } } },
    } },
    handler: async a => importMidi(a, await fs.readFile(localPath(a.path, 'path', /\.midi?$/i))),
  },
  {
    name:'export_opendrum_course', local:true,
    description:'Convert the selected fresh device, archived or draft drum Pattern to ready-to-use OpenDrum save_course arguments, without modifying courses or the instrument. Explicitly reports unassigned instruments, off-grid timing and omitted locks.',
    inputSchema: { type:'object', additionalProperties:false, required:['source','course_id','title'], properties: {
      ...patternSources, course_id:{type:'string',minLength:1},title:{type:'string',minLength:1},
      track_map:{type:'object',description:'Physical drum track -> OpenDrum instrument, e.g. {"1":"BD","2":"SN","4":"CH","5":"OH"}.',
        additionalProperties:{type:'string',enum:drumNames}},
    } },
    handler: async a => {
      const source = await patternSource(a);
      const courseId = a.course_id?.trim(), title = a.title?.trim();
      if (!courseId || !title) throw new ToolError('Choose a fresh course_id and a title.');
      const instruments = { ...defaultInstruments, ...a.track_map };
      for (const name of Object.values(instruments)) if (!drumNames.includes(name)) throw new ToolError('Unknown OpenDrum instrument ' + name);
      const events = [], warnings = new Set(), occupied = new Set();
      let length = 0;
      if (source.swing) warnings.add('The course uses straight score positions; SEQTRAK swing is not encoded.');
      for (const row of source.patterns) {
        if (!row.steps) { if (row.notes?.length) warnings.add('Track ' + row.track + ' contains pitched or kit notes and was skipped.'); continue; }
        const instrument = instruments[row.track];
        if (!instrument) { if (row.steps.length) warnings.add('Unassigned drum track ' + row.track + ' was omitted; supply track_map.'); continue; }
        const rowLength = sourceLength(row);
        length = Math.max(length, rowLength);
        for (const raw of row.steps) {
          const e = typeof raw === 'number' ? {step:raw} : raw;
          const step = int(e.step,'step',1,rowLength) - 1, vel = int(e.vel ?? e.velocity,'velocity',1,127,100);
          if (e.microTiming) warnings.add('Microtiming is represented by the nearest nominal drum grid.');
          if (e.probability || Object.keys(e).some(k => k.endsWith('Lock'))) warnings.add('Sound locks and chance settings do not transfer to a practice score.');
          // 12 divisions/beat permits straight 16ths, 32nds and 16th triplets; 1/64 subdivisions may need rounding.
          for (const offset of substeps[e.substep ?? 0] || [0]) {
            const exact = step * 3 + offset / 40, position = Math.round(exact);
            if (position !== exact) warnings.add('Some roll subdivisions were rounded to the course grid (1/48 note).');
            if (position >= rowLength * 3) { warnings.add('A roll tail extending past its Pattern was omitted.'); continue; }
            const key = instrument + ':' + position;
            if (occupied.has(key)) { warnings.add('Coincident hits mapped to the same drum and grid cell were combined.'); continue; }
            occupied.add(key); events.push({ step:position, instrument, state:vel >= 110 ? 2 : vel <= 54 ? 3 : 1 });
          }
        }
      }
      if (!events.length) throw new ToolError('No teachable drum hits. ' + [...warnings].join(' '));
      if (length % 16) warnings.add('The final incomplete 4/4 bar is padded with rests.');
      if (source.bpm < 30) throw new ToolError('OpenDrum requires a course tempo of at least 30 BPM.');
      const bpm = Math.round(source.bpm);
      if (bpm !== source.bpm) warnings.add('Course BPM rounded to ' + bpm + '.');
      const divisionsPerBeat = events.every(e => e.step % 3 === 0) ? 4 : 12;
      if (divisionsPerBeat === 4) events.forEach(e => { e.step /= 3; });
      events.sort((x,y) => x.step - y.step);
      return { source:source.source, project:source.project, pattern:source.patterns[0].pattern, warnings:[...warnings],
        save_course:{ courseId, title, summary:'来自 SEQTRAK Pattern 的指鼓练习。', stages:[{
          title, instruction:'听示范，按谱演奏并保留重音和轻音。',
          variants:[{title,bpm,bars:Math.ceil(length/16),beatsPerBar:4,divisionsPerBeat,events}],
        }] } };
    },
  },
  {
    name:'export_pattern_midi', local:true,
    description:'Save a new editable type-1 MIDI from a selected fresh device Pattern, Studio backup or draft. One instrument track per physical track, GM drum pitches on channel 10. Includes note timing, gate and velocity; a single cycle per track.',
    inputSchema:{ type:'object', additionalProperties:false, required:['source','path'], properties:{
      ...patternSources, path:{type:'string',description:'Absolute path to a new .mid file; existing files are preserved.'}, drum_notes:drumNoteMap,
    } },
    handler:async a => {
      const output = localPath(a.path, 'path', /\.midi?$/i);
      const source = await patternSource(a), warnings = new Set(), map = {...percussion, ...a.drum_notes};
      const midiTracks = source.patterns.map(row => {
        const name = REFERENCE.tracks[row.track-1].name, length = sourceLength(row), duration = length * sixteenth;
        const events = [];
        const isDrum = Array.isArray(row.steps), channel = isDrum ? 9 : row.track <= 9 ? row.track - 1 : row.track;
        if (row.type === 'drumkit' || row.type === 'sampler') warnings.add(name + ': key numbers retained, assign the matching sounds in the destination.');
        for (const raw of row.steps || row.notes) {
          const e = typeof raw === 'number' ? { step:raw } : raw;
          const step = int(e.step,'step',1,length) - 1;
          const noteNumber = isDrum ? int(map[row.track],'drum note',0,127) : parseNote(e.note,'note');
          const velocity = int(e.vel ?? e.velocity,'velocity',1,127,100);
          const tickOffset = int(isDrum ? e.microTiming : e.tickOffset,'timing offset',-60,59,0);
          const gate = isDrum ? 60 : Math.max(1, Math.round(num(e.len ?? e.length,'length',1/120,128,1)*sixteenth));
          if (e.probability || Object.keys(e).some(k => k.endsWith('Lock'))) warnings.add('Sound/parameter locks are not embedded; probability hits are included once per trigger.');
          for (const delta of isDrum ? (substeps[e.substep || 0] || [0]) : [0]) {
            const at = Math.max(0, step * sixteenth + tickOffset + (step % 2 ? source.swing : 0) + delta);
            if (at >= duration) continue;
            events.push({at, channel, noteNumber, velocity, type:'noteOn'},
              {at:at + gate, channel, noteNumber, velocity:0, type:'noteOff'});
          }
        }
        events.sort((x,y) => x.at - y.at || Number(x.type === 'noteOn') - Number(y.type === 'noteOn'));
        let previous = 0;
        const timed = events.map(({at,...e}) => {
          const deltaTime = at - previous; previous = at; return { ...e, deltaTime };
        });
        return [{type:'trackName',text:name,deltaTime:0}, ...timed, {type:'endOfTrack',deltaTime:Math.max(0,duration-previous)}];
      });
      const conductor = [{type:'setTempo',microsecondsPerBeat:Math.round(60000000 / source.bpm),deltaTime:0},
        {type:'timeSignature',numerator:4,denominator:4,metronome:24,thirtyseconds:8,deltaTime:0},{type:'endOfTrack',deltaTime:0}];
      const bytes = Buffer.from(writeMidi({header:{format:1,ticksPerBeat:480},tracks:[conductor,...midiTracks]}));
      await fs.writeFile(output, bytes, {flag:'wx'});
      return { source:source.source, project:source.project, path:output, bytes:bytes.length, bpm:source.bpm,
        tracks:source.patterns.map(p => ({track:p.track, pattern:p.pattern, length:sourceLength(p)})), warnings:[...warnings] };
    },
  },
];
