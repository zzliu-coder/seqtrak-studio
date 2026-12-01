(function () {
  'use strict';

  var ST = window.ST, context, active, generation = 0, cached;
  var factoryPreviews = new Set();
  var factoryReady = location.protocol === 'http:' ? fetch('/preview/factory/catalog').then(function (response) {
    return response.ok ? response.json() : { entries: [] };
  }).then(function (catalog) { factoryPreviews = new Set(catalog.entries); }).catch(function () {}) : Promise.resolve();

  function stop() {
    generation++;
    var previous = active;
    active = null;
    previous?.stop();
  }

  function stopped() {
    var model = ST.model;
    return model.transportKnown && !model.playing && !model.recording && !model.recordPending && !model.sampling;
  }

  function matches(asset, assigned) {
    return assigned?.bank === (asset.bank ?? Math.floor(asset.number / 128)) &&
      assigned.program === (asset.program ?? asset.number % 128);
  }

  function assignedTarget(asset, target) {
    var model = ST.model;
    if (asset.kind === 'sample') {
      var preferred = target?.track === 10 ? target.key : model.samplerKey;
      var key = matches(asset, model.samplerSounds[preferred]) ? preferred : model.samplerSounds.findIndex(function (sound) { return matches(asset, sound); });
      return key < 0 ? null : { track: 10, key: key };
    }
    var tracks = model.tracks, project = model.projects[model.project], library = window.SeqtrakLibrary;
    if (target && target.track !== 10) {
      var preferredSound = ST.isDrumKit(target.track) ? project?.kitSounds[target.track]?.[target.key] : tracks[target.track].sound;
      if (matches(asset, preferredSound)) return target;
    }
    for (var track = 0; track < 10; track++) {
      if (library.target(track).type !== asset.type) continue;
      if (ST.isDrumKit(track)) {
        var kitKey = project?.kitSounds[track]?.findIndex(function (sound) { return matches(asset, sound); });
        if (kitKey >= 0) return { track: track, key: kitKey };
      } else if (matches(asset, tracks[track].sound)) return { track: track };
    }
    return null;
  }

  function canPlay(asset, target) {
    if (asset.source === 'factory' && factoryPreviews.has(asset.key)) return true;
    if (asset.source !== 'factory') {
      if (cached?.asset === asset && cached.buffer) return true;
      if (cached?.asset !== asset && ST.isDuplex() && stopped() && !ST.model.busy) return true;
    }
    if (!ST.isDuplex() || !stopped() || ST.model.busy) return false;
    return !!assignedTarget(asset, target) || asset.kind === 'sample' && ST.SAMPLER_NOTES.some(function (_, key) { return !ST.model.samplerSounds[key]; });
  }

  async function waveform(asset) {
    var frames, wifi = window.SeqtrakWifi;
    if (wifi && !ST.hasUsbMidi()) {
      var file = await wifi.exportFile({ kind: asset.kind, number: asset.number });
      var bytes = new Uint8Array(await file.arrayBuffer());
      if (file.type === 'audio/wav') return bytes;
      frames = [];
      for (var start = 0, end; start < bytes.length; start = end + 1) {
        end = bytes.indexOf(0xf7, start);
        if (end === -1) throw new Error('音色文件不完整');
        frames.push(bytes.subarray(start, end + 1));
      }
    } else {
      frames = await (asset.kind === 'sample' ? ST.exportElement : ST.exportSound)({ number: asset.number });
    }
    // A layered preset is rendered by the instrument. Only play exported audio
    // when it represents a single whole waveform (mono or stereo).
    var streams = frames.filter(function (frame) { return frame[8] === 0x0a && frame[13] === 0 && frame[14] === 0; });
    if (!streams.length || streams.length > 2 || streams.some(function (frame, index) {
      return frame[9] !== streams[0][9] || frame[10] !== streams[0][10] || frame[15] !== 0 || frame[16] !== index;
    })) return null;
    return window.SeqtrakSampleWaveform.wav(frames);
  }

  async function factoryBuffer(asset) {
    var response = await fetch('/preview/factory/' + asset.kind + '/' + asset.number);
    if (!response.ok) throw new Error('未读到本机试听文件');
    return context.decodeAudioData(await response.arrayBuffer());
  }

  var guides = new Map();
  function guideBuffer(track, pitched) {
    var key = track + ':' + pitched;
    if (guides.has(key)) return guides.get(key);
    var duration = pitched ? 1.25 : [0.28, 0.16, 0.13, 0.06, 0.21, 0.18, 0.10, 0.26][track] || 0.18;
    var buffer = context.createBuffer(1, Math.ceil(duration * context.sampleRate), context.sampleRate);
    var wave = buffer.getChannelData(0), phase = 0, lastNoise = 0;
    for (var i = 0; i < wave.length; i++) {
      var t = i / context.sampleRate, noise = Math.random() * 2 - 1;
      var frequency = pitched ? 261.626 : track === 0 ? 48 + 100 * Math.exp(-36 * t) : 110 + track * 42;
      phase += 2 * Math.PI * frequency / context.sampleRate;
      var tone = Math.sin(phase), texture = noise - lastNoise;
      lastNoise = noise;
      var signal = pitched ? tone * .8 + Math.sin(phase * 2) * .15 :
        track === 0 ? tone * .9 + noise * .08 : track === 3 || track === 4 ? texture * .55 : tone * .24 + noise * .76;
      wave[i] = signal * Math.min(1, t / .003) * Math.exp(-(pitched ? 2.5 : 8) * t / duration);
    }
    guides.set(key, buffer);
    return buffer;
  }

  function playDeviceScore(voices, events, bpm, options) {
    const playing = new Map();
    const stepMs = 15000 / bpm, period = options.length * stepMs;
    const start = performance.now();
    let sorted = events.slice().sort((a, b) => a.step - b.step), selected = null, index = 0, round = 0, lastStep = -1;
    return new Promise(resolve => {
      const clip = { stop() {
        clearInterval(timer);
        if (active === clip) active = null;
        playing.forEach(args => ST.noteOff(args));
        resolve('device-preview');
      } };
      active = clip;
      options.trackMix(tracks => {
        selected = tracks;
        for (const [key, args] of playing) {
          if (!tracks || tracks.has(args.track)) continue;
          ST.noteOff(args);
          playing.delete(key);
        }
      });
      const timer = setInterval(function () {
        if (!ST.isDuplex() || !stopped() || ST.model.busy) { clip.stop(); return; }
        const now = performance.now() - start;
        for (const [key, args] of playing) {
          if (args.until > now) continue;
          ST.noteOff(args);
          playing.delete(key);
        }
        if (now >= (round + 1) * period) {
          if (!options.loop) { clip.stop(); return; }
          round = Math.floor(now / period);
          index = 0;
          if (options.refreshScore) {
            const score = options.refreshScore();
            voices = score.voices;
            sorted = score.events.sort((a, b) => a.step - b.step);
          }
        }
        while (sorted[index]) {
          const event = sorted[index], at = round * period + event.step * stepMs;
          if (at > now) break;
          const until = at + event.duration * stepMs, track = voices[event.voice].track;
          if (until > now && (!selected || selected.has(track))) {
            const key = track * 128 + event.note;
            if (playing.has(key)) ST.noteOff(playing.get(key));
            const args = { track, note: event.note, vel: event.velocity, until };
            ST.noteOn(args);
            playing.set(key, args);
          }
          index++;
        }
        const step = Math.floor((now - round * period) / stepMs);
        if (step !== lastStep) { lastStep = step; options.step(step); }
      }, 8);
    });
  }

  async function playReference(voices, events, bpm, options = {}) {
    stop();
    if (options.device) return playDeviceScore(voices, events, bpm, options);
    var current = generation;
    context ??= new AudioContext();
    await context.resume();
    await factoryReady;
    if (current !== generation) return null;
    if (!options.guide && voices.some(function (voice) { return !factoryPreviews.has(voice.key); })) {
      throw new Error('找不到电脑试听文件。请从本机 Studio 打开，并确认出厂音色试听已就绪。');
    }
    var buffers = await Promise.all(voices.map(function (voice) {
      if (!options.guide) return factoryBuffer(voice);
      // Pitched catalog previews can contain several notes or whole chords.
      if (voice.pitched) return guideBuffer(voice.track, true);
      if (voice.asset && cached?.asset?.key === voice.asset.key && cached.buffer) return cached.buffer;
      var asset = [voice.asset, voice.fallback].find(candidate => candidate && factoryPreviews.has(candidate.key));
      var guide = () => guideBuffer(voice.track, voice.pitched);
      return asset ? factoryBuffer(asset).catch(guide) : guide();
    }));
    if (current !== generation) return null;
    events = events.slice().sort((a, b) => a.step - b.step);
    var secondsPerStep = 15 / bpm, length = options.length ?? 32;
    var start = context.currentTime + .045, period = length * secondsPerStep;
    return new Promise(function (resolve) {
      var nodes = new Set(), timer, frame, index = 0, round = 0, lastStep = -1;
      var trackOutputs = new Map();
      if (options.trackMix) {
        for (var { track } of voices) {
          if (trackOutputs.has(track)) continue;
          var output = context.createGain();
          output.connect(context.destination);
          trackOutputs.set(track, output);
        }
        options.trackMix(function (selected) {
          var at = context.currentTime;
          for (var [track, output] of trackOutputs) {
            output.gain.setTargetAtTime(!selected || selected.has(track) ? 1 : 0, at, .008);
          }
        });
      }
      var clip = { stop: function () {
        clearInterval(timer);
        cancelAnimationFrame(frame);
        if (active === clip) active = null;
        nodes.forEach(node => node.stop());
        trackOutputs.forEach(output => output.disconnect());
        resolve(current === generation ? 'factory-preview' : null);
      }};
      active = clip;

      function schedule() {
        var now = context.currentTime;
        while (events[index]) {
          var event = events[index], cycle = start + round * period;
          var at = cycle + event.step * secondsPerStep;
          if (at >= now + .12) break;
          if (at >= now - .12) {
            at = Math.max(now, at);
            var off = Math.min(at + event.duration * secondsPerStep, cycle + period);
            if (off > at) {
              var source = context.createBufferSource(), gain = context.createGain();
              source.buffer = buffers[event.voice];
              source.playbackRate.value = Math.pow(2, event.pitch / 12);
              gain.gain.setValueAtTime(event.level, at);
              gain.gain.setValueAtTime(event.level, Math.max(at, off - .028));
              gain.gain.linearRampToValueAtTime(0, off);
              var pan = event.pan == null ? null : context.createStereoPanner();
              var destination = trackOutputs.get(voices[event.voice].track) ?? context.destination;
              if (pan) { pan.pan.value = event.pan; gain.connect(pan).connect(destination); }
              else gain.connect(destination);
              source.connect(gain);
              source.onended = function (node, envelope, panner) {
                return function () { nodes.delete(node); node.disconnect(); envelope.disconnect(); panner?.disconnect(); };
              }(source, gain, pan);
              source.start(at);
              source.stop(off);
              nodes.add(source);
            }
          }
          if (++index === events.length && options.loop) { index = 0; round++; }
        }
        if (!options.loop && now >= start + period) clip.stop();
      }
      function draw() {
        var elapsed = context.currentTime - start;
        if (elapsed >= 0) {
          var step = Math.min(length - 1, Math.floor((options.loop ? elapsed % period : elapsed) / secondsPerStep));
          if (step !== lastStep) { lastStep = step; options.step(step); }
        }
        frame = requestAnimationFrame(draw);
      }
      timer = setInterval(schedule, 25);
      schedule();
      if (options.step) frame = requestAnimationFrame(draw);
    });
  }

  async function play(asset, target) {
    stop();
    var current = generation;
    var localFactory = asset.source === 'factory' && factoryPreviews.has(asset.key);
    if (localFactory || asset.source !== 'factory' && (cached?.asset === asset && cached.buffer || ST.isDuplex() && stopped() && !ST.model.busy)) {
      context ??= new AudioContext();
      await context.resume();
      if (current !== generation) return null;
      if (cached?.asset !== asset) {
        var bytes;
        try {
          var buffer;
          if (localFactory) buffer = await factoryBuffer(asset);
          else {
            bytes = await waveform(asset);
            buffer = bytes ? await context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) : null;
          }
        }
        catch (error) { if (current !== generation) return null; throw error; }
        if (current !== generation) return null;
        cached = { asset: asset, buffer: buffer };
      }
      if (cached.buffer) {
        var source = context.createBufferSource();
        source.buffer = cached.buffer;
        source.connect(context.destination);
        return new Promise(function (resolve) {
          active = source;
          source.onended = function () {
            if (active === source) active = null;
            source.disconnect();
            resolve(current === generation ? localFactory ? 'factory-preview' : 'waveform' : null);
          };
          source.start();
        });
      }
    }

    if (!ST.isDuplex()) throw new Error('请先连接真机，再试听音色');
    if (!stopped()) throw new Error('停止播放或录音后可试听');
    var assigned = assignedTarget(asset, target);
    if (!assigned && asset.kind === 'sample') {
      var keys = ST.SAMPLER_NOTES.map(function (_, key) { return key; }).filter(function (key) { return !ST.model.samplerSounds[key]; });
      await Promise.allSettled(keys.map(function (key) { return ST.readTrackSound({ track: 10, key: key }); }));
      if (current !== generation) return null;
      assigned = assignedTarget(asset, target);
    }
    if (!assigned) throw new Error('先把音色用到轨道或琴键，再由真机试听');
    var track = assigned.track, key = assigned.key;
    var isKit = ST.isDrumKit(track), isSample = track === 10;
    if (((isKit || isSample) && key == null) || (asset.kind === 'sample') !== isSample) {
      throw new Error('请先选择使用此音色的轨道或琴键');
    }
    var confirmed = await (isKit ? ST.readDrumKitSound : ST.readTrackSound)(assigned);
    if (current !== generation) return null;
    if (!matches(asset, confirmed)) throw new Error('先把音色用到轨道或琴键，再由真机试听');
    if (!stopped()) throw new Error('停止播放或录音后可试听');
    var note = isSample ? ST.SAMPLER_NOTES[key] : isKit ? ST.DRUMKIT_NOTES[key] : 60;
    return new Promise(function (resolve) {
      var end = function () {
        clearTimeout(timer);
        if (active?.stop === end) active = null;
        ST.noteOff({ track: track, note: note });
        resolve(current === generation ? 'device' : null);
      };
      var timer = setTimeout(end, isSample ? 1200 : 420);
      active = { stop: end };
      ST.noteOn({ track: track, note: note, vel: 100 });
    });
  }

  window.SeqtrakLibraryAudition = { canPlay: canPlay, play: play, playReference: playReference, stop: stop, factoryReady: factoryReady };
})();
