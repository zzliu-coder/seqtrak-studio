'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ToolError } = require('../runtime');
const { PROJECT_PROP, DRUM_TRACK_PROP, parseTrack, int, localPath } = require('./model');
const invoke = require('../bridge/invoke');
const { captureUsb } = require('../usb-audio');

function trimDrumHit(wav, { preroll_frames: preroll, preroll_peak: noise }) {
  // Core Audio may put a padded chunk between fmt and data.
  let offset = 12, pcm;
  while (offset + 8 <= wav.length) {
    const length = wav.readUInt32LE(offset + 4);
    if (wav.toString('ascii', offset, offset + 4) === 'data') {
      pcm = wav.subarray(offset + 8, offset + 8 + length);
      break;
    }
    offset += 8 + length + (length % 2);
  }
  if (!pcm || !Number.isInteger(preroll) || preroll < 1 || preroll * 4 >= pcm.length) {
    throw new ToolError('The SEQTRAK recorder returned no complete post-trigger audio.');
  }
  const rate = 44100, total = Math.floor(pcm.length / 4), floor = Math.max(3, noise * 2 + 1);
  let first = -1, last = -1, peak = 0;
  for (let frame = preroll; frame < total; frame++) {
    const amplitude = Math.max(Math.abs(pcm.readInt16LE(frame * 4)), Math.abs(pcm.readInt16LE(frame * 4 + 2)));
    if (amplitude > floor) {
      if (first < 0) first = frame;
      last = frame;
    }
    peak = Math.max(peak, amplitude);
  }
  if (peak < Math.max(96, noise * 5) || first < 0) throw new ToolError('No distinct drum hit reached the SEQTRAK USB input. Check the track volume and velocity.');
  if (first - preroll > rate) throw new ToolError('The first sound arrived over one second after arming. Capture the isolated hit again.');
  if (total - last < rate * 0.025) throw new ToolError('Audio was still sounding at the end. Increase seconds or shorten the effect tail.');
  const start = Math.max(0, first - Math.round(rate * 0.002));
  const end = Math.min(total, last + 1 + Math.round(rate * 0.05));
  const frames = end - start, bytes = frames * 4;
  const output = Buffer.alloc(44 + bytes);
  output.write('RIFF'); output.writeUInt32LE(36 + bytes, 4); output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16); output.writeUInt16LE(1, 20); output.writeUInt16LE(2, 22);
  output.writeUInt32LE(rate, 24); output.writeUInt32LE(rate * 4, 28);
  output.writeUInt16LE(4, 32); output.writeUInt16LE(16, 34);
  output.write('data', 36); output.writeUInt32LE(bytes, 40);
  pcm.copy(output, 44, start * 4, end * 4);
  return { output, frames, seconds: frames / rate, peak_dbfs: 20 * Math.log10(peak / 32768),
    trimmed_lead_ms: start * 1000 / rate, trimmed_tail_ms: (total - end) * 1000 / rate };
}

async function captureDrumSample(a, { liveTool = invoke, record = captureUsb } = {}) {
  if (process.platform !== 'darwin') throw new ToolError('SEQTRAK USB capture requires macOS.');
  const project = int(a.project, 'project', 1, 8), track = parseTrack(a.track, 'drum') + 1;
  const velocity = int(a.velocity, 'velocity', 1, 127, 100), seconds = int(a.seconds, 'seconds', 1, 12, 4);
  const outputPath = localPath(a.path, 'path', /\.wav$/i);
  if (fs.existsSync(outputPath)) throw new ToolError('Choose a new WAV path.');
  async function stopped() {
    const { cached, state } = await liveTool('get_state', {});
    if (cached || !state?.midiConnected) throw new ToolError('Connect the SEQTRAK by USB and connect MIDI in Studio to capture a real drum hit.');
    if (state.project !== project || state.playing !== false || state.recording !== false || state.recordPending ||
        state.transportKnown === false || state.sampling || state.busy) throw new ToolError('Select the requested project, stop playback and finish recording or sampling first.');
    const row = state.tracks.find(t => t.track === track);
    if (row?.type !== 'drum') throw new ToolError('Choose an ordinary Drum track, 1–7.');
    if (row.muted || (state.solo && Number.parseInt(state.solo, 10) !== track)) throw new ToolError('Unmute the selected drum and allow it through the current solo mix.');
  }
  await stopped();
  const temp = await fs.promises.mkdtemp(path.join(path.dirname(outputPath), '.seqtrak-hit-'));
  const take = path.join(temp, 'take.wav'), sample = path.join(temp, 'sample.wav');
  try {
    let sound;
    const captured = await record(take, seconds, {
      beforeHit: async () => {
        sound = await liveTool('read_track_sound', { track, project });
        await stopped();
      },
      onReady: () => liveTool('preview_note', { track, velocity, durationMs: 180 }),
    });
    await stopped();
    const { output, ...stats } = trimDrumHit(await fs.promises.readFile(take), captured);
    await fs.promises.writeFile(sample, output);
    await fs.promises.link(sample, outputPath);
    return { ok: true, path: outputPath, source: 'SEQTRAK USB stereo', project, track, velocity,
      sound: { name: sound.name, bank: sound.bank, program: sound.program },
      sample_rate: 44100, channels: 2, bits_per_sample: 16, bytes: output.length, ...stats };
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true });
  }
}

const tool = {
  name: 'capture_drum_sample', local: true,
  description: 'Capture exactly one MIDI hit from an ordinary drum in the already selected, stopped SEQTRAK project through its Mac USB audio input. Uses the current sound, mix and effects. Silence other USB or external input. Saves a trimmed stereo PCM WAV to a new path for OpenDrum. Returns the assigned sound, velocity, duration and peak.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['project', 'track', 'path'], properties: {
    project: PROJECT_PROP, track: DRUM_TRACK_PROP, path: { type: 'string', description: 'Absolute path to a new .wav file.' },
    velocity: { type: 'integer', minimum: 1, maximum: 127, default: 100 },
    seconds: { type: 'integer', minimum: 1, maximum: 12, default: 4, description: 'Seconds to collect the decay after the hit.' },
  } },
  handler: captureDrumSample,
};
module.exports = { tool, captureDrumSample };
