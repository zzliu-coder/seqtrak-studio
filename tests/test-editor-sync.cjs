const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function editor() {
  const events = {}, reads = [], confirmed = new Set(), timers = new Set();
  const model = { project: 7, transportKnown: true, tracks: Array.from({ length: 11 }, () => ({ pattern: 0 })) };
  const panel = { track: 7, patterns: [] };
  let tab = 'machine', sequence = true, online = true, known = true, full = false, blocked;
  const ST = {
    model, on(fn) { events.device = fn; }, isDuplex: () => online, isConnected: () => online,
    connection: { capabilities: () => ({}) },
    hasCurrentProject: () => known, panelReadback: () => panel, pendingWrites: () => 0, hasRecoveredDrafts: () => false,
    project: () => ({ drumLoaded: full, synthLoaded: full }), hasPendingPatternEdits: () => false,
    canReadPatternDirectly: (track, pattern) => track !== 2 && model.tracks[track].pattern === pattern,
    hasPatternContent: (track, pattern) => confirmed.has(track + ':' + pattern),
    async ensurePatternContent(track, pattern, refresh, signal) {
      reads.push([track, pattern]);
      if (blocked) await blocked;
      if (!signal.aborted) confirmed.add(track + ':' + pattern);
    },
    async readProjectSynth() {
      reads.push('full');
      if (blocked) await blocked;
      return {};
    }
  };
  const UI = { sequenceEditTrack: () => 8, error(message) { throw Error(message); },
    $(id) { return { classList: { contains: () => id === 'tab-' + tab }, hidden: !sequence }; } };
  const ctx = { ST, UI, AbortController, addEventListener(name, fn) { events[name] = fn; },
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/sequencer/editor.js'), 'utf8'), ctx);
  const change = (what, fields) => events.device({ type: 'change', src: 'machine', what, ...fields });
  return { reads, UI, ST, model, panel, change,
    disconnect() { known = online = full = false; panel.patterns = []; confirmed.clear(); change('connection'); },
    connect(reconnected) { online = known = true; full = false; change('project', { reconnected }); },
    pattern(track, pattern = 0) { model.tracks[track].pattern = panel.patterns[track] = pattern; change('pattern', { track, pattern }); },
    tab(name, grid = true) { tab = name; sequence = grid; events['ui-tab']({ detail: name }); },
    block() { let resolve; blocked = new Promise(done => { resolve = done; }); return () => { blocked = null; resolve(); }; },
    async flush() {
      for (let step = 0; timers.size; step++) {
        assert.ok(step < 30, 'sync did not settle');
        const [fn] = timers; timers.delete(fn); await fn();
      }
    }
  };
}

test('first or different slot and explicit requests still sync the complete project', async () => {
  const d = editor();
  d.connect(false); await d.flush();
  d.disconnect(); d.connect(false); await d.flush();
  d.UI.syncProject(); await d.flush();
  assert.deepEqual(d.reads, ['full', 'full', 'full']);
});

test('same slot rebind uses fresh panel reports, never a cached Pattern or a type-triggered file read', async () => {
  const d = editor();
  d.connect(false); await d.flush();
  d.disconnect(); d.connect(true); d.change('trackType', { track: 2 }); await d.flush();
  assert.deepEqual(d.reads, ['full']);
  d.pattern(7, 4); d.pattern(8, 1); d.pattern(2); d.pattern(1, 3); await d.flush();
  assert.deepEqual(d.reads, ['full', [7, 4]]);
  d.tab('seq', false); await d.flush();
  assert.equal(d.reads.length, 2);
  d.tab('seq'); await d.flush();
  assert.deepEqual(d.reads, ['full', [7, 4], [8, 1], [1, 3]]);
  d.disconnect(); d.connect(true); d.pattern(7, 4); await d.flush();
  assert.deepEqual(d.reads.at(-1), [7, 4]);
});

test('pending full sync survives a disconnect and an interrupted scoped read cannot confirm the new session', async () => {
  const d = editor();
  d.connect(false); await d.flush();
  d.disconnect(); d.connect(true); d.pattern(7);
  const unblock = d.block(), old = d.flush();
  await Promise.resolve();
  d.disconnect(); d.connect(true);
  unblock(); await old;
  assert.equal(d.ST.hasPatternContent(7, 0), false);
  d.model.playing = true; d.UI.syncProject(); d.disconnect(); d.connect(true); d.pattern(7); await d.flush();
  d.model.playing = false; d.change('playing'); await d.flush();
  assert.deepEqual(d.reads, ['full', [7, 0], 'full']);
});

test('an initial auto read blocked on the previous binding does not replay after switching ports', async () => {
  const d = editor();
  d.model.playing = true;
  d.connect(false); await d.flush();
  d.disconnect(); d.model.playing = false;
  d.connect(true); d.pattern(7, 2); await d.flush();
  assert.deepEqual(d.reads, [[7, 2]]);
});
