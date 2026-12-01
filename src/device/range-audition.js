/* Expand the editor's Patterns into an audition score. */
(function () {
  'use strict';
  const ST = window.ST, model = ST.model;
  const categories = ['Kick', 'Snare', 'Clap', 'Closed HiHat', 'Open HiHat', 'Percussion', 'Percussion'];
  const levels = [.65,.38,.31,.23,.23,.31,.31,.30,.24,.25,.35];

  function sequenceMuted(track) {
    return model.solo >= 0 ? model.solo !== track : !!model.tracks[track].muted;
  }

  function sequence() {
    const project = ST.project();
    const patterns = model.tracks.map(track => track.pattern);
    return [{
      start: 0, length: Math.max(...patterns.map((pattern, track) => project.len[track][pattern] || 16)), patterns,
      muted: []
    }];
  }

  function arrangement(rows) {
    const project = ST.project();
    let start = 0;
    return rows.map(row => {
      const length = row.length || Math.max(...row.patterns.map((pattern, track) => project.len[track][pattern] || 16));
      const part = { ...row, start, length };
      start += length;
      return part;
    });
  }

  function build(parts, range) {
    const project = ST.project(), catalog = window.SeqtrakLibrary.rows();
    const byNumber = new Map(catalog.map(asset => [asset.kind + ':' + asset.number, asset]));
    const voices = [], events = [], voiceSlots = new Map();
    const volume = model.masterVolume == null ? 1 : model.masterVolume / 127;
    for (const part of parts) {
      const from = Math.max(range.start, part.start), to = Math.min(range.end, part.start + part.length);
      if (from >= to) continue;
      for (let track = 0; track < model.tracks.length; track++) {
        if (part.muted[track]) continue;
        const pattern = part.patterns[track], length = project.len[track][pattern] || 16;
        const drum = ST.isDrum(track), kit = ST.isDrumKit(track), sampler = track === 10;
        const pitched = !drum && !kit && !sampler;
        const keys = kit ? ST.DRUMKIT_NOTES : sampler ? ST.SAMPLER_NOTES : null;
        const cc = model.tracks[track].cc;
        const level = levels[track] * (cc[7] ?? 100) / 100 * volume;
        if (level <= 0) continue;
        const mask = kit ? part.drumKitMuteMasks?.[track] : sampler ? part.samplerMuteMask : null;
        const notes = drum ? Object.entries(project.drum[track][pattern]).map(([step, vel]) => ({ step: Number(step), vel })) :
          project.notes[track][pattern] || [];
        for (const note of notes) {
          if (note.step >= length) continue;
          const first = part.start + note.step;
          const occurrence = first + Math.max(0, Math.ceil((from - first) / length)) * length;
          if (occurrence >= to) continue;
          const key = keys ? keys.indexOf(note.note) : -1;
          if (keys && (key < 0 || (mask == null ? ST.keyMute(track, key) : mask & (1 << key)))) continue;
          const voiceKey = track + ':' + key;
          let voice = voiceSlots.get(voiceKey);
          if (voice == null) {
            const sound = sampler ? model.samplerSounds[key] : kit ? project.kitSounds[track]?.[key] : model.tracks[track].sound;
            const kind = sampler ? 'sample' : 'sound';
            const type = sampler ? 'Sampler' : track === 9 ? 'DX' : pitched ? 'Synth' : 'Drum';
            const category = pitched ? 'Bass' : categories[track];
            const asset = sound && byNumber.get(kind + ':' + (128 * sound.bank + sound.program));
            const fallback = catalog.find(row => row.source === 'factory' && row.type === type && row.category === category) ||
              catalog.find(row => row.source === 'factory' && row.type === type);
            voice = voices.push({ asset, fallback, track, pitched }) - 1;
            voiceSlots.set(voiceKey, voice);
          }
          for (let step = occurrence; step < to; step += length) {
            const timing = drum ? project.drumDetails[track][pattern][note.step]?.microTiming || 0 : note.tickOffset || 0;
            const time = Math.max(from, step + (step % 2 ? model.swing / 120 : 0) + timing / 120);
            if (time >= to) continue;
            events.push({ voice, step: time - range.start, pitch: pitched ? note.note - 60 : 0,
              note: drum ? 60 : note.note, velocity: note.vel || 100,
              duration: Math.min(pitched || sampler ? (note.gate || 120) / 120 : 2, to - time),
              level: level * Math.max(1, note.vel || 100) / 127, pan: Math.max(-1, Math.min(1, ((cc[10] ?? 64) - 64) / 63)) });
          }
        }
      }
    }
    return { voices, events };
  }

  window.SeqtrakRangeAudition = { sequence, sequenceMuted, arrangement, build };
})();
