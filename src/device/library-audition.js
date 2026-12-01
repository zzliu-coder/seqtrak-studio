(function () {
  'use strict';

  var ST = window.ST, context, active, generation = 0;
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

  function soundTarget(asset, preferred) {
    var library = window.SeqtrakLibrary;
    var compatible = target => target && !target.kit && library.compatible(asset, target);
    if (compatible(preferred)) return preferred;
    return ST.TRACKS.map((_, track) => library.target(track)).find(compatible);
  }

  function canPlay(asset, target) {
    return ST.hasUsbMidi() && ST.isDuplex() && stopped() && !ST.model.busy && !!soundTarget(asset, target);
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

  async function playReference(voices, events, bpm, options = {}) {
    stop();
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
    if (!canPlay(asset, target)) throw new Error('请用 USB 连接并停播后试听预置音色');
    var to = soundTarget(asset, target);
    return ST.previewTrackSound({
      project: to.project, track: to.track, key: to.key,
      bank: asset.bank ?? Math.floor(asset.number / 128), program: asset.program ?? asset.number % 128
    });
  }

  window.SeqtrakLibraryAudition = { canPlay: canPlay, play: play, playReference: playReference, stop: stop };
})();
