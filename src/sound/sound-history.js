/* Record Studio edits and supported changes reported by the instrument. */
(function () {
  'use strict';
  const UI = window.UI, ST = window.ST, M = ST.model;
  const history = UI.arrangementEdit.history();
  const equal = (a, b) => a?.bank === b?.bank && a?.program === b?.program;
  const parameterNames = { 5: '滑音时间', 7: '音量', 10: '声像', 20: 'EQ 高', 21: 'EQ 低', 25: '音高',
    71: '共振', 73: '起音', 74: '截止', 75: '衰减', 91: '混响', 94: '延迟' };
  let generation = 0, physical, physicalTimer, nativeUndoAt = -Infinity;
  let pageGesture;
  function remember(context, label, before, after, read, write, matches = Object.is, parameter) {
    if (context !== generation || matches(before, after)) return;
    const online = ST.isConnected();
    history.record({ label, before, after, parameter, write: async function (value, expected) {
      if (online !== ST.isConnected() || online && (!ST.isDuplex() || !ST.hasCurrentProject())) throw new Error('连接真机并同步工程后可操作');
      const session = ST.connection.session, activeGeneration = generation;
      if (M.busy) throw new Error('请等待工程同步后再操作');
      if (!matches(await read(), expected)) throw new Error('真机上的值已变化，请按当前值重新编辑');
      if (activeGeneration !== generation || session !== ST.connection.session) throw new Error('工程或连接已切换，请重新选择');
      await write(value);
    } });
  }
  function readParameter(track, cc) {
    return ST.isDuplex() ? ST.readTrackParameter({ track, cc }) ?? M.tracks[track].cc[cc] : UI.ccVal(track, cc);
  }
  async function writeParameter(track, cc, value) {
    const result = ST.setParam({ track, cc, value, _local: !ST.isConnected() });
    const readback = ST.isDuplex() && ST.readTrackParameter({ track, cc });
    if (readback && await readback !== value) throw new Error('真机读回的参数与修改不同');
    return result;
  }
  function finishPhysical() {
    clearTimeout(physicalTimer);
    if (!physical) return;
    const { track, cc, before, after, context } = physical;
    physical = null;
    remember(context, '调整 ' + ST.TRACKS[track].name + ' ' + parameterNames[cc], before, after,
      () => readParameter(track, cc), value => writeParameter(track, cc, value), Object.is, track + ':' + cc);
  }
  function finishPageGesture() {
    if (!pageGesture) return;
    const { context, label, before, track, cc, key } = pageGesture;
    pageGesture = null;
    if (before != null) remember(context, label, before, UI.ccVal(track, cc),
      () => readParameter(track, cc), value => writeParameter(track, cc, value), Object.is, key);
  }
  ST.on(function (e) {
    if (e.what === 'connection') {
      generation++;
      history.interrupt();
      clearTimeout(physicalTimer);
      physical = pageGesture = null;
      nativeUndoAt = -Infinity;
      return;
    }
    if (e.type === 'change' && !e.reconnected && ['project', 'trackType', 'projectRestored'].includes(e.what)) {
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
        M.recording || M.recordPending || M.sampling || ST.isAuditioning()) return;
    const { track, cc, previous: before, value: after } = e, key = track + ':' + cc;
    if (pageGesture && pageGesture.key !== key) finishPageGesture();
    else if (pageGesture) {
      const { context, label, before: initial } = pageGesture;
      pageGesture = null;
      if (initial != null) remember(context, label, initial, before,
        () => readParameter(track, cc), value => writeParameter(track, cc, value), Object.is, key);
    }
    if (performance.now() - nativeUndoAt < 120) {
      nativeUndoAt = -Infinity;
      const reconciled = history.reconcile((entry, undo) => entry?.parameter === key &&
        (undo ? entry.after === before && entry.before === after : entry.before === before && entry.after === after));
      if (!reconciled) remember(generation, '机身撤销键 · ' + ST.TRACKS[track].name + ' ' + parameterNames[cc], before, after,
        () => readParameter(track, cc), value => writeParameter(track, cc, value), Object.is, key);
      return;
    }
    if (physical && (physical.track !== track || physical.cc !== cc)) finishPhysical();
    physical ??= { track, cc, before, context: generation };
    physical.after = after;
    clearTimeout(physicalTimer);
    physicalTimer = setTimeout(finishPhysical, 450);
  });
  const soundHistory = UI.soundHistory = {
    canUndo: () => !!physical || history.canUndo(),
    canRedo: () => !physical && history.canRedo(),
    undoLabel: () => physical ? '调整 ' + ST.TRACKS[physical.track].name + ' ' + parameterNames[physical.cc] : history.undoLabel(),
    redoLabel: () => physical ? undefined : history.redoLabel(),
    onChange: history.onChange,
    async replay(action, { project = M.project } = {}) {
      if (project !== M.project) throw new Error('工程已切换，请重新选择');
      finishPhysical(); finishPageGesture();
      const label = history[action + 'Label']();
      if (!label) return { applied: false };
      if (!await history[action](true)) throw new Error('未能' + (action === 'undo' ? '撤销' : '重做') + '「' + label + '」');
      UI.success((action === 'undo' ? '已撤销 ' : '已重做 ') + label);
      return { applied: true, label };
    },
    undo: () => soundHistory.replay('undo').catch(error => UI.error(error.message)),
    redo: () => soundHistory.replay('redo').catch(error => UI.error(error.message)),
    async applyParameter(args) {
      if (M.busy || history.busy()) throw new Error('请等待正在进行的声音操作');
      finishPhysical(); finishPageGesture();
      const context = generation, { track, cc, value } = args;
      const label = parameterNames[cc];
      const reading = label && ST.readTrackParameter({ track, cc });
      if (!reading && label && ST.connection.capabilities().instrumentMidi && track < 10 && !ST.isDrumKit(track) && !M.playing) {
        const project = M.project;
        const { before, after, changed } = await ST.setSoundParameterWithHistory({ project, track, cc, value });
        if (changed && generation === context) history.record({
          label: '调整 ' + ST.TRACKS[track].name + ' ' + label, before, after,
          write: (state, expected) => ST.replaySoundParameter({ project, track, cc, state, expected })
        });
        return { track, cc, value, historyRecorded: changed };
      }
      if (!reading) return { ...ST.setParam(args), historyRecorded: false };
      const before = await reading;
      if (context !== generation) throw new Error('工程已切换，请重新操作');
      const result = before === value ? { track, cc, value } : await writeParameter(track, cc, value);
      remember(context, '调整 ' + ST.TRACKS[track].name + ' ' + label, before, value,
        () => readParameter(track, cc), next => writeParameter(track, cc, next), Object.is, track + ':' + cc);
      return { ...result, historyRecorded: before !== value, verified: true };
    },
    parameter(track, cc, name) {
      const label = '调整 ' + ST.TRACKS[track].name + ' ' + name;
      const key = track + ':' + cc;
      const read = () => ST.isConnected() ? M.tracks[track].cc[cc] : UI.ccVal(track, cc);
      return function (value, final) {
        if (M.busy || history.busy()) return;
        finishPhysical();
        if (pageGesture?.key !== key) finishPageGesture();
        pageGesture ??= { key, context: generation, label, before: read(), track, cc };
        if (read() !== value) ST.setParam({ track, cc, value, _local: !ST.isConnected() });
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
  // Mutations from the bridge and the editor share this session's sound history.
  window.SeqtrakStudioCommands = {
    __proto__: null,
    changeSound: args => soundHistory.sound(args),
    changeDrumKitSound: args => soundHistory.sound(args, true),
    setParam: soundHistory.applyParameter,
    setEffect: soundHistory.effect,
    readSoundHistory: () => ({ project: M.project, undo: soundHistory.undoLabel(), redo: soundHistory.redoLabel() }),
    replaySoundHistory: args => soundHistory.replay(args.action, args)
  };
})();
