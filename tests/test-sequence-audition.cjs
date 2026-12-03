// Exercise the real toolbar, selection gestures and MIDI replies together. No hardware access.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

test('a cold selection owns transport until stopped or its Pattern changes', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.addInitScript(() => {
    const name = 'SEQTRAK_ABC123蓝牙';
    const input = { id: 'in', name, state: 'connected' };
    window.reply = (addr, ...values) => input.onmidimessage({ data: [240, 67, 16, 127, 28, 12, ...addr, ...values, 247] });
    window.notes = [];
    window.reads = [];
    window.starts = [];
    const output = { id: 'out', name, state: 'connected', send(frame) {
      if ((frame[0] & 0xf0) === 0x90 && frame[2]) notes.push(frame[0] & 15);
      if (frame[0] !== 240) return;
      const addr = frame.slice(6, 9), [hi, mid, lo] = addr;
      if (frame[2] === 16 && addr.join() === '1,16,32') starts.push(frame[9]);
      if (frame[2] !== 48) return;
      if (hi === 0x30 && mid >= 0x50 && mid <= 0x5a && lo === 0x0f) reply(addr, 0);
      if (hi === 0x30 && mid >= 0x50 && mid <= 0x5a && lo === 0x16) reply(addr, 0, 16);
      if (hi === 0x75) {
        reads.push(addr);
        if (lo === 0) reply(addr, 0, 0, 0, 60, 90, 0, 0, 120);
        else reply(addr);
      }
      if (hi === 0x70) {
        reads.push(addr);
        if (mid === 0x40 && lo === 0) window.finishHit = () => reply(addr);
        else reply(addr);
      }
    } };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({
      inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]])
    }) });
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.evaluate(async () => {
    await ST.connect();
    reply([1, 16, 21], 7);
    reply([1, 16, 32], 0);
    reply([1, 16, 23], 0);
    reply([48, 64, 104], 8);
    ST.model.bpm = 240;
  });
  await page.locator('[data-tab="seq"]').click();
  const play = page.locator('#tPlay'), loop = page.locator('#auditionTransport .audition-repeat:visible');
  const ruler = page.locator('#grid [data-audition-start="0"]');
  const cell = (track, step) => page.locator('#grid .cell[data-track="' + track + '"][data-step="' + step + '"]');
  await ruler.click();
  assert.equal(await loop.getAttribute('aria-pressed'), 'true');
  await play.click();
  await page.waitForFunction(() => notes.length >= 2);
  assert.deepEqual(await page.evaluate(() => reads), [[117, 0, 0], [117, 0, 1]]);
  await page.evaluate(() => {
    reply([48, 87, 15], 0); // Same Pattern confirmation.
    reply([48, 64, 104], 9); // Newly audible lane joins on the next pass.
  });
  await page.waitForFunction(() => notes.includes(8));
  await loop.click();
  await page.waitForFunction(() => !UI.isSequenceAuditioning());
  assert.deepEqual(await page.evaluate(() => reads.slice(2)), [[117, 16, 0], [117, 16, 1]]);

  // A cold row drag takes ownership from the ruler and never starts the whole song.
  await page.evaluate(() => reply([48, 64, 104], 10));
  await cell(9, 0).dragTo(cell(9, 2));
  assert.deepEqual(await page.evaluate(() => UI.sequencePlaybackSelection().tracks), [{ track: 9, pattern: 0 }]);
  assert.equal(await page.evaluate(() => UI.sequencePlaybackSelection().end), 3);
  await loop.click();
  await play.click();
  await page.waitForFunction(() => notes.includes(9));
  await page.evaluate(() => { reply([48, 87, 15], 1); reply([48, 89, 15], 0); });
  await page.waitForFunction(() => notes.filter(t => t === 9).length >= 2);
  await page.evaluate(() => reply([48, 89, 15], 1));
  await page.waitForFunction(() => !UI.isSequenceAuditioning());

  // Stop while the first three drum tables are in flight.
  await page.evaluate(() => { reply([48, 64, 104], 1); reads.length = 0; });
  await ruler.click();
  await play.click();
  await page.waitForFunction(() => !!window.finishHit);
  await play.click();
  await page.evaluate(() => finishHit());
  await page.waitForFunction(() => !UI.isSequenceAuditioning());
  assert.equal(await page.evaluate(() => reads.length), 3);
  assert.equal(await page.evaluate(() => ST.hasPatternContent(0, 0)), false);
  // Shift-click starts an inspector read before Play. Stop cancels both consumers.
  await page.evaluate(() => { reads.length = 0; window.finishHit = null; });
  await cell(0, 0).click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => !!window.finishHit);
  await play.click();
  await play.click();
  await page.evaluate(() => finishHit());
  await page.waitForFunction(() => !UI.isSequenceAuditioning());
  assert.equal(await page.evaluate(() => reads.length), 3);
  assert.equal(await page.evaluate(() => ST.hasPatternContent(0, 0)), false);

  await page.evaluate(() => { reply([48, 64, 104], 9); notes.length = 0; });
  await cell(8, 0).click({ modifiers: ['Shift'] });
  await play.click();
  await page.waitForFunction(() => notes.length >= 2);
  await page.evaluate(() => reply([1, 16, 21], 6));
  await page.waitForFunction(() => !UI.isSequenceAuditioning());
  assert.equal(await page.evaluate(() => UI.sequencePlaybackSelection()), null);
  assert.deepEqual(await page.evaluate(() => starts), []);
  assert.deepEqual(errors, []);
});
