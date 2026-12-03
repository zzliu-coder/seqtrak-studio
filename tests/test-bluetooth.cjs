const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const { test } = require('node:test');

test('Bluetooth pairing brings the existing picker forward and opens a new one after close',
  { skip: process.platform !== 'darwin' }, async t => {
    const children = [], commands = [];
    t.mock.method(require('node:child_process'), 'spawn', (_command, _args, options) => {
      assert.equal(options.stdio[0], 'pipe');
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stdin = new Writable({
        write(chunk, _encoding, done) { commands.push(chunk.toString()); done(); }
      });
      children.push(child);
      setImmediate(() => child.stdout.write('ready\n'));
      return child;
    });
    const route = require('../platform/bluetooth/studio-bluetooth.cjs')(() => true);
    async function openPicker() {
      let code;
      const res = { writeHead(status) { code = status; return this; }, end() {} };
      await route({ method: 'POST' }, res, { pathname: '/devices/bluetooth' });
      assert.equal(code, 204);
    }
    await openPicker();
    await openPicker();
    assert.equal(children.length, 1);
    assert.deepEqual(commands, ['show\n']);
    children[0].emit('close');
    await openPicker();
    assert.equal(children.length, 2);
  });
