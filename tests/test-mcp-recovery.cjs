const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { test } = require('node:test');

test('The MCP bridge recovers timed-out operations and relays native Studio actions', { timeout: 45000 }, async t => {
  const reservation = http.createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const bridge = spawn(process.execPath, [path.join(__dirname, '../mcp/seqtrak-mcp.js')], {
    env: { ...process.env, SEQTRAK_PORT: String(port) },
  });
  t.after(() => bridge.kill());
  const logs = createInterface({ input: bridge.stderr });
  for await (const line of logs) {
    if (line.includes('bridge listening')) break;
  }

  let rpcId = 0;
  const replies = new Map();
  createInterface({ input: bridge.stdout }).on('line', line => {
    const reply = JSON.parse(line);
    replies.get(reply.id)?.(reply);
    replies.delete(reply.id);
  });
  async function call(name, args = {}) {
    const reply = await new Promise(resolve => {
      const id = ++rpcId;
      replies.set(id, resolve);
      bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
        params: { name, arguments: args } }) + '\n');
    });
    return { ...JSON.parse(reply.result.content[0].text), isError: reply.result.isError };
  }

  const clientId = 'recovery-test-page';
  async function post(route, body) {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(response.status, 204);
  }
  async function connect() {
    const request = http.get(base + '/events?client=' + clientId);
    t.after(() => request.destroy());
    const [response] = await once(request, 'response');
    const commands = [];
    const lines = createInterface({ input: response });
    lines.on('error', error => {
      if (error.code !== 'ECONNRESET' || !request.destroyed) throw error;
    });
    let event, waitForCommand;
    lines.on('line', line => {
      if (line.startsWith('event: ')) event = line.slice(7);
      if (event === 'command' && line.startsWith('data: ')) {
        const command = JSON.parse(line.slice(6));
        commands.push(command);
        waitForCommand?.(command);
      }
    });
    await post('/state', { clientId, ready: true, state: { midiConnected: true, project: 6, bpm: 95, tracks: [] } });
    return {
      request, commands,
      next: () => new Promise(resolve => { waitForCommand = resolve; }),
    };
  }

  const page = await connect();
  let next = page.next();
  const write = call('set_drum_steps', { track: 1, pattern: 2, steps: [1, 7] });
  const command = await next;
  assert.equal(command.method, 'setDrumSteps');
  const queued = call('set_swing', { swing: 12 });
  const snapshot = await call('get_state');
  assert.equal(snapshot.cached, true);
  assert.equal(snapshot.state.project, 7);
  assert.equal(snapshot.operation.status, 'running');
  assert.equal(snapshot.operation.id, command.id);

  const timeout = await write;
  assert.equal(timeout.isError, true);
  assert.equal(timeout.code, 'OPERATION_TIMEOUT');
  assert.equal(timeout.operation.status, 'waiting_for_result');
  assert.deepEqual(timeout.operation.target, { track: 1, pattern: 2 });
  assert.equal((await queued).code, 'OPERATION_PENDING');
  assert.equal((await call('set_drum_steps', { track: 1, pattern: 2, steps: [1, 7] })).code, 'OPERATION_PENDING');
  assert.equal((await call('get_operation_status')).active.id, command.id);
  assert.equal((await call('get_operation_status', { operation_id: command.id })).operation.status, 'waiting_for_result');
  assert.equal(page.commands.length, 1);

  await post('/result', { id: command.id, clientId, ok: true, result: { written: 2 } });
  const resolved = (await call('get_operation_status', { operation_id: command.id })).operation;
  assert.equal(resolved.status, 'succeeded');
  assert.deepEqual(resolved.result, { written: 2 });
  assert.equal((await call('get_operation_status')).active, null);
  assert.equal(page.commands.length, 1);

  next = page.next();
  const followup = call('set_swing', { swing: 12 });
  const second = await next;
  assert.equal(second.method, 'setSwing');
  page.request.destroy();
  const disconnected = await followup;
  assert.equal(disconnected.code, 'OPERATION_UNKNOWN');
  assert.equal(disconnected.operation.status, 'unknown');
  const reconnect = await connect();
  await post('/result', { id: second.id, clientId, ok: true, result: { swing: 12 } });
  assert.equal((await call('get_operation_status', { operation_id: second.id })).operation.status, 'succeeded');
  assert.equal(reconnect.commands.length, 0);

  for (const [name, method, args, wireArgs, deviceResult, expected] of [
    ['set_key', 'setKey', { key: 'Bb' }, { key: 10 }, { key: 10 }, { key: 'A#' }],
    ['save_temporary_project', 'saveTemporaryProject', { project: 7 }, { project: 6 }, { project: 6 }, { project: 7, temporarySaved: true }],
    ['restore_temporary_project', 'restoreTemporaryProject', { project: 7 }, { project: 6 }, { project: 6 }, { project: 7, restored: true, readBack: true }],
    ['play_pattern', 'playPattern', { project: 7 }, { project: 6 }, { playing: true }, { playing: true }],
    ['clear_drum_locks', 'clearDrumLocks', { project: 7, track: 'kick', pattern: 1, field: 'cutoffLock' },
      { project: 6, track: 0, pattern: 0, field: 'cutoffLock' }, { cleared: 3 },
      { project: 7, track: 1, pattern: 1, field: 'cutoffLock', cleared: 3 }],
    ['preview_drum_step', 'previewDrumStep', { project: 7, track: 'kick', pattern: 1, step: 8 },
      { project: 6, track: 0, pattern: 0, step: 7 }, { restored: true },
      { project: 7, track: 1, pattern: 1, step: 8, restored: true }],
    ['preview_track_sound', 'previewTrackSound', { project: 7, track: 'kick', bank: 0, program: 1 },
      { project: 6, track: 0, bank: 0, program: 1 }, { restored: true },
      { project: 7, track: 1, bank: 0, program: 1, restored: true }],
    ['read_sound_history', 'readSoundHistory', {}, {}, { project: 6, undo: '调整 KICK 声像' },
      { project: 7, undo: '调整 KICK 声像', redo: null }],
    ['replay_sound_history', 'replaySoundHistory', { project: 7, action: 'undo' },
      { project: 6, action: 'undo' }, { applied: true, label: '调整 KICK 声像' },
      { project: 7, action: 'undo', applied: true, label: '调整 KICK 声像' }],
  ]) {
    next = reconnect.next();
    const result = call(name, args);
    const message = await next;
    assert.equal(message.method, method);
    assert.deepEqual(message.args, wireArgs);
    await post('/result', { id: message.id, clientId, ok: true, result: deviceResult });
    assert.deepEqual(await result, { ok: true, ...expected, isError: undefined });
  }
});
