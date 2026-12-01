/* Generate an editable Song using the Patterns and sounds already in the project. */
(function () {
  'use strict';

  function build(project, source, bars, samplerKey) {
    const counts = { 16: [2, 4, 2, 4, 4], 24: [4, 6, 2, 8, 4], 32: [4, 8, 4, 12, 4] }[bars];
    if (!counts) throw new Error('请选择 16、24 或 32 小节');
    const active = source.patterns.map((pattern, track) => {
      if (source.muted[track]) return false;
      return project.types[track] === 'drum' ? Object.keys(project.drum[track][pattern]).length > 0 :
        (project.notes[track][pattern]?.length || 0) > 0;
    });
    if (!active.includes(true)) throw new Error('当前循环没有可用的音符。先到音序里放几格，再来编排。');
    const bass = active.findIndex((on, track) => on && track >= 7 && track <= 9);
    const choose = tracks => {
      const selected = tracks.filter(track => active[track]);
      return selected.length ? selected : [active.findIndex(Boolean)];
    };
    const names = ['前奏', '主段', '留白', '回归', '收尾'];
    const full = active.flatMap((on, track) => on ? [track] : []);
    const groups = [choose([0, bass]), full, choose([3, 4, 7, 8, 9]), full, choose([0, bass, 3])];
    const base = {
      patterns: source.patterns.slice(),
      flags: source.flags ?? 0,
      samplerMuteMask: source.samplerMuteMask ?? 0,
      drumKitMuteMasks: source.drumKitMuteMasks?.slice() ?? Array(7).fill(0)
    };
    return names.map((name, i) => {
      const scene = { ...structuredClone(base), name, length: counts[i] * 16, muted: active.map((_, track) => !groups[i].includes(track)) };
      if (i === 3 && samplerKey != null && !source.muted[10] && !(base.samplerMuteMask & (1 << samplerKey))) {
        scene.muted[10] = false;
        scene.cue = '回归第一拍，按一下 SAMPLER 琴键 ' + (samplerKey + 1);
      }
      if (i === 2) scene.cue = '听两小节的留白，准备回到主节奏';
      if (i === 2 && counts[i] !== 2) scene.cue = '听底鼓留出的空间，准备回到主节奏';
      return scene;
    });
  }

  window.SeqtrakArrangementWorkflow = { build };
})();
