/* Record Studio edits and supported changes reported by the instrument. */
(function () {
  'use strict';
  const UI = window.UI, ST = window.ST, M = ST.model;
  const history = UI.arrangementEdit.history();
  const equal = (a, b) => a?.bank === b?.bank && a?.program === b?.program;
  const parameterNames = { 5: '滑音时间', 7: '音量', 10: '声像', 71: '共振', 73: '起音',
    74: '截止', 75: '衰减', 91: '混响', 94: '延迟' };
  let generation = 0, physical, physicalTimer, nativeUndoAt = -Infinity;
  let pageGesture;
  function remember(context, label, before, after, read, write, matches = Object.is, parameter) {
    if (context !== generation || matches(before, after)) return;
    history.record({ label, before, after, parameter, write: async function (value, expected) {
      if (context !== generation || M.busy) throw new Error('请等待工程同步后再操作');
      if (!matches(await read(), expected)) throw new Error('真机上的值已变化，请按当前值重新编辑');
      if (context !== generation) throw new Error('工程已切换，请重新选择');
      await write(value);
    } });
  }
  function finishPhysical() {
    clearTimeout(physicalTimer);
    if (!physical) return;
    const { track, cc, before, after, context } = physical;
    physical = null;
    remember(context, '调整 ' + ST.TRACKS[track].name + ' ' + parameterNames[cc], before, after,
      () => M.tracks[track].cc[cc], value => ST.setParam({ track, cc, value }), Object.is, track + ':' + cc);
  }
  function finishPageGesture() {
    if (!pageGesture) return;
    const { context, label, before, read, write, key } = pageGesture;
    pageGesture = null;
    if (before != null) remember(context, label, before, read(), read, write, Object.is, key);
  }
  ST.on(function (e) {
    if (e.type === 'ports' || e.type === 'change' && ['project', 'trackType', 'projectRestored'].includes(e.what)) {
      generation++;
      clearTimeout(physicalTimer);
      physical = pageGesture = null;
      nativeUndoAt = -Infinity;
      history.clear();
      return;
    }
    if (e.type === 'rx' && e.kind === 'param' && e.addr.join() === '1,16,31' && e.data[0] === 1) {
      finishPhysical();
      finishPageGesture();
      nativeUndoAt = performance.now();
      return;
    }
    if (e.type !== 'change' || e.what !== 'cc' || e.src !== 'machine' || !parameterNames[e.cc] ||
        e.previous == null || e.previous === e.value || !ST.isDuplex() || !ST.hasCurrentProject() || M.busy ||
        M.recording || M.recordPending || M.sampling) return;
    const { track, cc, previous: before, value: after } = e, key = track + ':' + cc;
    if (pageGesture && pageGesture.key !== key) finishPageGesture();
    else if (pageGesture) {
      const { context, label, before: initial, read, write } = pageGesture;
      pageGesture = null;
      if (initial != null) remember(context, label, initial, before, read, write, Object.is, key);
    }
    if (performance.now() - nativeUndoAt < 120) {
      nativeUndoAt = -Infinity;
      const reconciled = history.reconcile((entry, undo) => entry?.parameter === key &&
        (undo ? entry.after === before && entry.before === after : entry.before === before && entry.after === after));
      if (!reconciled) remember(generation, '机身撤销键 · ' + ST.TRACKS[track].name + ' ' + parameterNames[cc], before, after,
        () => M.tracks[track].cc[cc], value => ST.setParam({ track, cc, value }), Object.is, key);
      return;
    }
    if (physical && (physical.track !== track || physical.cc !== cc)) finishPhysical();
    physical ??= { track, cc, before, context: generation };
    physical.after = after;
    clearTimeout(physicalTimer);
    physicalTimer = setTimeout(finishPhysical, 450);
  });
  UI.soundHistory = {
    canUndo: () => !!physical || history.canUndo(),
    canRedo: () => !physical && history.canRedo(),
    undoLabel: () => physical ? '调整 ' + ST.TRACKS[physical.track].name + ' ' + parameterNames[physical.cc] : history.undoLabel(),
    redoLabel: () => physical ? undefined : history.redoLabel(),
    onChange: history.onChange,
    undo: async function () { finishPhysical(); finishPageGesture(); if (await history.undo()) UI.success('已撤销音色或效果改动'); },
    redo: async function () { finishPhysical(); finishPageGesture(); if (await history.redo()) UI.success('已重做音色或效果改动'); },
    parameter(track, cc, name) {
      const label = '调整 ' + ST.TRACKS[track].name + ' ' + name;
      const key = track + ':' + cc;
      const read = () => ST.isConnected() ? M.tracks[track].cc[cc] : UI.ccVal(track, cc);
      const write = value => ST.setParam({ track, cc, value, _local: !ST.isConnected() });
      return function (value, final) {
        if (M.busy || history.busy()) return;
        finishPhysical();
        if (pageGesture?.key !== key) finishPageGesture();
        pageGesture ??= { key, context: generation, label, before: read(), read, write };
        if (read() !== value) write(value);
        if (final) finishPageGesture();
      };
    },
    async sound(args, kit = false, apply) {
      finishPhysical(); finishPageGesture();
      const context = generation, {track} = args;
      const key = args.key ?? (kit ? M.tracks[track].drumKitKey : M.samplerKey);
      const read = () => ST.isDuplex() ? (kit ? ST.readDrumKitSound({ track, key }) : ST.readTrackSound({ track, key }))
        : kit ? ST.project().kitSounds[track][key] : track === 10 ? M.samplerSounds[key] : M.tracks[track].sound;
      const write = apply ?? (sound => ST[kit ? 'changeDrumKitSound' : 'changeSound']({ ...args, bank: sound.bank, program: sound.program }));
      if (history.busy()) throw new Error('请等待撤销或重做结束');
      const before = await read();
      if (context !== generation) throw new Error('工程已切换，请重新选择音色');
      const after = await write(args);
      const target = ST.TRACKS[track].name + (kit || track === 10 ? ' 琴键 ' + (key + 1) : '');
      if (before) remember(context, '更换 ' + target + ' ' + (track === 10 ? '采样' : '音色'), before, after, read, write, equal);
      return after;
    },
    async effect(args) {
      finishPhysical(); finishPageGesture();
      const context = generation;
      const read = () => ST.readEffect(args);
      const write = effect => ST.setEffect({ ...args, effect: effect.type, template: effect.template });
      if (history.busy()) throw new Error('请等待撤销或重做结束');
      const before = await read();
      if (context !== generation) throw new Error('工程已切换，请重新选择效果');
      const after = await ST.setEffect(args);
      const target = args.scope === 'single' ? ST.TRACKS[args.track].name + ' 单轨' :
        args.scope === 'reverb' ? '发送混响' : args.scope === 'delay' ? '发送延迟' : '整机';
      remember(context, '更换 ' + target + '效果', before, after, read, write, (a, b) => a.type === b.type && a.template === b.template);
      return after;
    }
  };
})();
