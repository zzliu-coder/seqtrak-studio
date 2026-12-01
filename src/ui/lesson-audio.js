/* Browser instrument for hearing the score before writing to SEQTRAK. */
(function () {
  'use strict';
  let context, output, space, echo, motionFilter, masterFilter, noise, timer, after, frame;
  const pulse = 15 / 108;
  function voice(track, note, vel, start, duration, mix) {
    const level = [.58,.23,.14,.09,.12,.15,.1,.26,.14,.13,.17][track] * vel / 127 *
      ((mix.find(([t,c]) => t===track && c===7)?.[2] ?? 100) / 100);
    const gain = context.createGain(), filter = context.createBiquadFilter(), pan = context.createStereoPanner();
    gain.connect(filter).connect(pan).connect(track === 9 && motionFilter ? motionFilter : output);
    if (track === 9 && !motionFilter) {
      if (space) pan.connect(space);
      if (echo) pan.connect(echo);
    }
    const panValue = mix.find(([t,c]) => t===track && c===10)?.[2];
    pan.pan.value = panValue == null ? track === 3 ? -.15 : track === 4 ? .2 : 0 : (panValue-64)/64;
    filter.type = 'lowpass';
    filter.frequency.value = track === 7 ? 400 : track === 8 ? 1700 : track === 9 ? 3400 : 12000;
    gain.gain.setValueAtTime(.0001,start);
    gain.gain.exponentialRampToValueAtTime(level, start + (track === 8 ? .035 : .006));
    const length = [.24,.18,.14,.054,.22,.14,.12,duration+.07,duration+.23,duration+.1,Math.min(duration,.32)][track];
    if (track >= 7 && track <= 9) gain.gain.exponentialRampToValueAtTime(level * .45,start + duration * .85);
    gain.gain.exponentialRampToValueAtTime(.0001,start + length);
    if ([1,2,3,4,6,10].includes(track)) {
      const source = context.createBufferSource();
      source.buffer = noise;
      source.connect(gain);
      filter.type = 'bandpass';
      filter.frequency.value = [0,2100,1400,7900,6900,0,5400,0,0,0,900][track];
      filter.Q.value = track === 10 ? .8 : .5;
      source.start(start, (track * .029) % .4);
      source.stop(start + length);
    }
    if ([0,1,5,7,8,9,10].includes(track)) {
      const osc = context.createOscillator();
      osc.type = track >= 7 && track <= 9 ? 'triangle' : 'sine';
      const f = track === 0 ? 153 : track === 1 ? 195 : track === 5 ? 180 * 2 ** ((note - 60) / 12) : track === 10 ? 675 : 440 * Math.pow(2, (note - 69) / 12);
      osc.frequency.setValueAtTime(f, start);
      if (track === 0 || track === 5 || track === 10) osc.frequency.exponentialRampToValueAtTime(f * (track === 0 ? .31 : .65), start + .09);
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + length + .01);
    }
  }
  function stop() {
    clearInterval(timer); cancelAnimationFrame(frame);
    if (output) { output.disconnect(); output = null; }
    if (space) { space.disconnect(); space = null; }
    if (echo) { echo.disconnect(); echo = null; }
    if (motionFilter) { motionFilter.disconnect(); motionFilter = null; }
    if (masterFilter) { masterFilter.disconnect(); masterFilter = null; }
    if (after) { const end = after; after = null; end(); }
  }
  async function play(sections, options) {
    stop();
    context ||= new AudioContext();
    after = options.end;
    try { await context.resume(); }
    catch (error) { if (after === options.end) stop(); throw error; }
    if (after !== options.end) return;
    if (!noise) {
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    output = context.createGain();
    output.gain.value = .7;
    const comp = context.createDynamicsCompressor();
    masterFilter = context.createBiquadFilter();
    masterFilter.type = 'highpass';
    masterFilter.frequency.value = 20;
    output.connect(comp).connect(masterFilter).connect(context.destination);
    if (options.fx) {
      space = context.createConvolver();
      space.buffer = context.createBuffer(1, Math.round(context.sampleRate * .55), context.sampleRate);
      const impulse = space.buffer.getChannelData(0), source = noise.getChannelData(0);
      for (let i=0; i<impulse.length; i++) impulse[i] = source[i] * (1 - i / impulse.length) ** 3;
      const returnLevel = context.createGain();
      returnLevel.gain.value = .36;
      space.connect(returnLevel).connect(output);
    }
    const dxDelay = options.mix.find(([track, cc]) => track === 9 && cc === 94)?.[2];
    if (dxDelay) {
      echo = context.createDelay();
      echo.delayTime.value = 3 * pulse;
      const returnLevel = context.createGain();
      returnLevel.gain.value = dxDelay / 127;
      echo.connect(returnLevel).connect(output);
    }
    if (options.motion) {
      motionFilter = context.createBiquadFilter();
      motionFilter.type = 'lowpass';
      motionFilter.frequency.value = 3400;
      motionFilter.connect(output);
      if (space) motionFilter.connect(space);
      if (echo) motionFilter.connect(echo);
    }
    const begin = context.currentTime + .07;
    const length = sections.reduce((n, part) => n + part.length,0), events = [];
    let offset = 0, cursor = 0;
    for (const part of sections) {
      if (motionFilter) {
        const freq = motionFilter.frequency;
        freq.setValueAtTime(3400, begin + offset * pulse);
        if (part.p !== 2) {
          for (let pos = 0; pos + 16 <= part.length; pos += 16) {
            const bar = begin + (offset + pos) * pulse;
            freq.setValueAtTime(3400, bar);
            freq.setValueAtTime(3400, bar + 6 * pulse);
            freq.exponentialRampToValueAtTime(480, bar + 10 * pulse);
            freq.exponentialRampToValueAtTime(3400, bar + 16 * pulse);
          }
        }
      }
      part.rows.forEach(row => {
        const size = row.length || 16;
        for (let step = 0; step < part.length; step++) {
          const local = step % size;
          for (const event of row.hits || row.notes) {
            if (event.step !== local) continue;
            const detail = part.details.filter(d => d[0] === row.track && d[1] === local);
            const param = key => detail.find(d => d[2] === key)?.[3];
            // A/B switches keep the same hits. Later repeats can still leave a gap.
            const probability = param('probability');
            const draw = (Math.floor((offset + step) / 16) * 5 + local * 3 + row.track) % 8;
            if (probability && draw < probability) continue;
            const time = offset + step + (step % 2 ? options.swing / 120 : 0) + (param('microTiming') || 0) / 120;
            const n = event.note ?? 60 + ((param('pitchLock') ?? 64) - 64);
            events.push({ time, note:n, track:row.track, vel:event.vel, duration:(event.gate || 120) / 120 * pulse });
            if (param('substep')) events.push({ time:time + .5, note:n, track:row.track, vel:event.vel * .64, duration:pulse / 2 });
          }
        }
      });
      offset += part.length;
    }
    events.sort((a,b) => a.time - b.time);
    function ahead() {
      while (events[cursor] && begin + events[cursor].time * pulse < context.currentTime + .15) {
        const e = events[cursor++];
        voice(e.track,e.note,e.vel,Math.max(context.currentTime,begin + e.time * pulse),e.duration,options.mix);
      }
    }
    function draw() {
      const step = Math.floor((context.currentTime - begin) / pulse);
      if (step >= length + 4) { stop(); return; }
      options.step(Math.max(-1,step));
      frame = requestAnimationFrame(draw);
    }
    timer = setInterval(ahead,25);
    ahead(); draw();
  }
  window.UI.lessonAudio = {
    play, stop,
    tap() { if (output) voice(10,66,116,context.currentTime + .01,.25,[]); },
    highPass(on) { if (masterFilter) masterFilter.frequency.setTargetAtTime(on ? 720 : 20,context.currentTime,.04); }
  };
})();
