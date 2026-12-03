const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function load(name, env = {}) {
  const context = { window: {}, ...env };
  const file = path.join(__dirname, '../src', name + '.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return context.window;
}

test('only a device focus report can share a panel group across routes', () => {
  // The desktop slot 8 cache: another route last saw SYNTH 2, Bluetooth only saw KICK.
  const storage = {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    'seqtrak-panel-selection:["usb-in","usb-out"]:7': '{"drum":1,"synth":8}',
    'seqtrak-panel-selection:["ble-in","ble-out"]:7': '{"drum":0,"synth":null}',
    'seqtrak-project-panel:7': '{"drum":0,"synth":8}'
  };
  const usb = { inId: 'usb-in', outId: 'usb-out' }, ble = { inId: 'ble-in', outId: 'ble-out' };
  const model = { project: 7 };
  const open = ports => {
    const panel = load('machine/panel-state', { localStorage: storage }).createSeqtrakPanelState({ model, trackCount: 11 });
    panel.bind(ports);
    panel.selectProject(7, true);
    return panel;
  };
  const panel = open(ble);
  assert.equal(panel.snapshot().selection.synth, null);
  panel.confirmTrack(0);
  assert.equal(open(ble).snapshot().selection.synth, null);
  assert.equal(open(usb).snapshot().selection.synth, 8);
  assert.equal(open(ble).snapshot().selection.synth, null); // Reading the USB hint promotes nothing.

  // A real report matching the USB hint can now legitimately travel to Bluetooth.
  open(usb).confirmTrack(8);
  assert.equal(open(ble).snapshot().selection.synth, 8);
  panel.bind(ble);
  panel.confirmTrack(7); // Reports may precede the first project reply.
  panel.confirmTrack(0);
  panel.selectProject(7, true);
  assert.equal(panel.snapshot().track, 0);
  assert.equal(panel.snapshot().selection.synth, 7);
  assert.equal(open(usb).snapshot().selection.synth, 7);
  panel.selectProject(model.project = 6);
  assert.equal(panel.snapshot().selection.synth, null);
});

test('a content-mode read interrupted during entry sends no follow-up or exit to the new route', async () => {
  const sent = [];
  let session = 1, wake;
  const transfer = load('project/project-transfer', { setTimeout: callback => { wake = callback; } })
    .createSeqtrakProjectTransfer(packet => sent.push(packet), () => {}, () => {}, { getSession: () => session });
  const read = transfer.withContent(() => assert.fail('read started after switching ports'));
  assert.equal(sent.length, 1);
  session++;
  wake();
  await assert.rejects(read, /连接已切换/);
  assert.equal(sent.length, 1);
});

test('MCP and the inspector disregard stale or late device catalogs after a route change', async () => {
  let onEvent;
  const reads = [];
  const ST = {
    connection: { session: 1 }, model: { transportKnown: true }, isDuplex: () => true,
    on(listener) { onEvent = listener; },
    readContentCatalog() { return new Promise(resolve => reads.push(resolve)); }
  };
  const { SeqtrakLibrary: library } = load('library/asset-library', { window: { ST }, localStorage: { getItem: () => null } });
  const catalog = (name, number) => ({ sounds: [{ name, number, uuid: name, tags: [] }], elements: [] });
  const changeRoute = () => { ST.connection.session++; onEvent({ type: 'change', what: 'connection' }); };
  const initial = library.refresh();
  reads.shift()(catalog('old', 4096));
  await initial;
  const old = library.rows()[0];
  assert.equal(library.usable(old), true);
  const obsolete = library.refresh(true);
  changeRoute();
  ST.model.playing = true;
  assert.equal(library.usable(old), false);
  const cached = await ST.readMediaLibrary({});
  assert.equal(cached.deviceVerified, false);
  assert.equal(cached.total, 0);
  ST.model.playing = false;
  const fresh = library.refresh();
  reads.pop()(catalog('new', 4096));
  await fresh;
  reads.pop()(catalog('late', 4096));
  await obsolete;
  assert.equal(library.usable(old), false);
  const current = await ST.readMediaLibrary({});
  assert.equal(current.deviceVerified, true);
  assert.equal(current.entries[0].name, 'new');
});
