const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setImmediate } = require('node:timers/promises');
const { test } = require('node:test');

const bridgeCode = fs.readFileSync(path.join(__dirname, '../mcp/bridge-client.js'), 'utf8');

function startBridge({ studio, ui, scripts = [], post }) {
  const listeners = new Map();
  let poll;
  const window = {
    ST: studio,
    UI: ui,
    addEventListener() {},
    SEQTRAK_BRIDGE_OVERLAY: false,
    dispatchEvent() {},
  };
  const context = vm.createContext({
    window,
    location: { origin: 'http://studio.test' },
    document: { readyState: 'complete', addEventListener() {} },
    navigator: { platform: 'MacIntel' },
    fetch(url, { body }) { return Promise.resolve(post(new URL(url).pathname, JSON.parse(body))); },
    EventSource: class {
      addEventListener(type, listener) { listeners.set(type, listener); }
    },
    console: { warn() {} },
    setInterval(callback) { poll = callback; },
    setTimeout() {},
    clearTimeout() {},
    URL,
  });
  for (const script of scripts) {
    const source = fs.readFileSync(path.join(__dirname, '..', script), 'utf8');
    vm.runInContext(source, context, { filename: script });
  }
  vm.runInContext(bridgeCode, context, { filename: 'mcp/bridge-client.js' });
  listeners.get('hello')();
  return {
    poll,
    command(cmd) { listeners.get('command')({ data: JSON.stringify(cmd) }); },
  };
}

test('the browser bridge retries a failed state update without replaying a device command', async () => {
  let bpm = 90, fail = false, writes = 0;
  const snapshots = [], delivered = [], receipts = [];
  const bridge = startBridge({
    studio: {
      getState: () => ({ bpm }),
      isDuplex: () => true,
      hasCurrentProject: () => true,
      setBpm(args) { writes++; bpm = args.bpm; return { bpm }; },
    },
    post(route, packet) {
      if (route === '/result') {
        receipts.push(packet);
        return { ok: true };
      }
      assert.equal(route, '/state');
      assert.equal(packet.ready, true);
      snapshots.push(packet.state.bpm);
      if (fail) return { ok: false, status: 503 };
      delivered.push(packet.state.bpm);
      return { ok: true };
    },
  });
  await setImmediate();
  const command = { id: 'tempo', method: 'setBpm', args: { bpm: 91 } };
  bridge.command(command);
  await setImmediate();
  assert.deepEqual(delivered, [90]);
  assert.equal(writes, 1);
  assert.equal(receipts.length, 1);

  fail = true;
  bridge.poll();
  await setImmediate();
  assert.deepEqual(snapshots, [90, 91]);
  assert.deepEqual(delivered, [90]);

  fail = false;
  bridge.command(command);
  bridge.poll();
  await setImmediate();
  bridge.poll();
  await setImmediate();
  assert.deepEqual(snapshots, [90, 91, 91]);
  assert.deepEqual(delivered, [90, 91]);
  assert.equal(writes, 1);
  assert.equal(receipts.length, 1);
});

test('MCP sound writes are available to Studio undo and Studio changes are visible to MCP', async () => {
  const receipts = [], notices = [], writes = [];
  const track = { sound: { track: 0, bank: 0, program: 3 }, cc: { 10: 64 } };
  let kitSound = { track: 0, key: 0, bank: 0, program: 4 };
  let effect = { type: 3, template: 1 };
  const ui = {
    $: () => ({}),
    ccVal: (_, cc) => track.cc[cc],
    success: message => notices.push(message),
    error: message => assert.fail(message),
  };
  const bridge = startBridge({
    ui,
    scripts: ['src/project/project-image.js', 'src/sequencer/pattern-steps.js', 'src/arrangement/arrangement-edit.js', 'src/sound/sound-history.js'],
    studio: {
      model: { project: 6, tracks: [track] },
      connection: { session: 1 },
      TRACKS: [{ name: 'KICK' }],
      on() {},
      getState: () => ({ project: 6 }),
      isConnected: () => true,
      isDuplex: () => true,
      hasCurrentProject: () => true,
      readTrackSound: () => track.sound,
      changeSound(args) { writes.push('sound'); return track.sound = args; },
      readDrumKitSound: () => kitSound,
      changeDrumKitSound(args) { writes.push('kit'); return kitSound = args; },
      readTrackParameter: ({ cc }) => Promise.resolve(track.cc[cc]),
      setParam({ track: id, cc, value }) {
        writes.push('parameter');
        track.cc[cc] = value;
        return { track: id, cc, value };
      },
      readEffect: () => effect,
      setEffect(args) { writes.push('effect'); return effect = { type: args.effect, template: args.template }; },
    },
    post(route, packet) {
      if (route === '/result') receipts.push(packet);
      return { ok: true };
    },
  });

  async function command(method, args) {
    const id = String(receipts.length);
    bridge.command({ id, method, args });
    await setImmediate();
    const receipt = receipts.at(-1);
    assert.equal(receipt.id, id);
    assert.equal(receipt.ok, true);
    return receipt.result;
  }

  assert.deepEqual(await command('changeSound', { track: 0, bank: 0, program: 31 }), { track: 0, bank: 0, program: 31 });
  assert.equal(ui.soundHistory.undoLabel(), '更换 KICK 音色');
  await ui.soundHistory.undo();
  assert.equal(track.sound.program, 3);
  assert.deepEqual(notices, ['已撤销 更换 KICK 音色']);
  assert.deepEqual(await command('readSoundHistory'), { project: 6, redo: '更换 KICK 音色' });
  assert.deepEqual(await command('replaySoundHistory', { action: 'redo', project: 6 }),
    { applied: true, label: '更换 KICK 音色' });
  assert.equal(track.sound.program, 31);

  await ui.soundHistory.sound({ track: 0, bank: 0, program: 42 });
  assert.equal(track.sound.program, 42);
  assert.deepEqual(await command('readSoundHistory'), { project: 6, undo: '更换 KICK 音色' });
  assert.deepEqual(await command('replaySoundHistory', { action: 'undo' }), { applied: true, label: '更换 KICK 音色' });
  assert.equal(track.sound.program, 31);

  assert.deepEqual(await command('changeDrumKitSound', { track: 0, key: 0, bank: 2, program: 19 }),
    { track: 0, key: 0, bank: 2, program: 19 });
  assert.equal(ui.soundHistory.undoLabel(), '更换 KICK 琴键 1 音色');
  assert.deepEqual(await command('setParam', { track: 0, cc: 10, value: 72 }),
    { track: 0, cc: 10, value: 72, historyRecorded: true, verified: true });
  assert.equal(ui.soundHistory.undoLabel(), '调整 KICK 声像');
  assert.deepEqual(await command('setEffect', { scope: 'master', effect: 4, template: 2 }), { type: 4, template: 2 });
  assert.equal(ui.soundHistory.undoLabel(), '更换 整机效果');
  assert.deepEqual(writes, ['sound', 'sound', 'sound', 'sound', 'sound', 'kit', 'parameter', 'effect']);
});
