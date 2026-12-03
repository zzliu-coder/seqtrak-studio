// Run with Playwright on the Node module path and desktop Chrome installed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright');

test('Machine lamps and hints follow the real mode, track type and operation', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    userAgent: 'Mozilla/5.0 SEQTRAKStudio/1.0.5 Electron/45.5.0'
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.addInitScript(() => {
    const input = { id: 'in', name: 'SEQTRAK', state: 'connected' };
    let pan = 64;
    window.panelNotesSent = [];
    window.panelTransportSent = [];
    window.panelFocusWrites = [];
    const output = { id: 'out', name: 'SEQTRAK', state: 'connected', send(data) {
      if (window.drumRead && data[0] === 0xf0 && data[2] === 0x30) {
        const address = data.slice(6, 9);
        if (address.join() === '48,80,15') panelResponse(address, 0);
        if (address[0] === 0x70) { drumRead.push(address); panelResponse(address); }
      }
      if (data[0] === 0xb0 && data[1] === 10) pan = data[2];
      if (data[0] === 0xf0 && data[2] === 0x10 && data.slice(6, 9).join() === '1,16,39') panelFocusWrites.push(data[9]);
      if (data[0] === 0xf0 && data[2] === 0x30 && data.slice(6, 9).join() === '48,80,1') panelResponse([48, 80, 1], pan);
      if (data[2] === 0x30 && data.slice(6, 9).join() === '113,64,0') panelResponse([0x71, 0x40, 0]);
      if ((data[0] & 0xf0) === 0x90) window.panelNotesSent.push(Array.from(data));
      if (data[0] === 0xf0 && data[6] === 1 && data[7] === 0x10 && data[8] === 0x20) {
        if (data[2] === 0x10) panelTransportSent.push(data[9]);
        else if (panelTransportSent.length) panelResponse([1, 0x10, 0x20], panelTransportSent.at(-1));
      }
    } };
    const bleIn = { ...input, id: 'ble-in', name: 'SEQTRAK_ABC123' };
    const bleOut = { ...output, id: 'ble-out', name: bleIn.name };
    window.panelPorts = {
      outputs: new Map([[output.id, output], [bleOut.id, bleOut]]),
      inputs: new Map([[input.id, input], [bleIn.id, bleIn]]),
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => panelPorts });
    window.panelMidi = (...data) => {
      if (data[0] === 0xb0 && data[1] === 10) pan = data[2];
      [input, bleIn].find(port => port.onmidimessage).onmidimessage({ data });
    };
    window.panelResponse = (address, ...values) =>
      window.panelMidi(0xf0, 0x43, 0x10, 0x7f, 0x1c, 0x0c, ...address, ...values, 0xf7);
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  assert.equal(await page.getByTitle('SEQTRAK Studio 软件版本').innerText(), 'v1.0.5');
  const connectPanel = () => page.evaluate(() => { ST.readProjectSynth = async () => ({}); return ST.connect(); });
  await connectPanel();
  await page.locator('[data-tab=machine]').click();
  assert.equal(await page.locator('#machine .mled.focused').count(), 0);
  assert.equal(await page.locator('#machine #led-0-0.on').count(), 0);
  // Project 6, Song playback, KICK focus, no prior keyboard selection for the slot.
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x15], 5);
    panelResponse([1, 0x10, 0x17], 2);
    panelResponse([1, 0x10, 0x27], 0);
    for (const track of [0, 7, 8]) panelResponse([0x30, 0x50 + track, 0x0f], 0);
    panelResponse([0x30, 0x40, 0x7f], 0x40);
    panelResponse([0x30, 0x40, 0x7e], 0);
    for (const track of [7, 8]) panelResponse([0x30, 0x50 + track, 0x0c], 0x40);
  });
  // A cold start has no authoritative keyboard selection. The first note is only a hint.
  assert.equal(await page.evaluate(() => ST.panelReadback().keyboardTarget), null);
  await page.evaluate(() => { panelMidi(0xfa); panelMidi(0x98, 62, 88); panelMidi(0x97, 60, 88); });
  await page.locator('#machine #hw-key1.sounding').waitFor();
  assert.deepEqual(await page.evaluate(() => ST.panelReadback().keyboardTarget), { track: 8, source: 'playback' });
  assert.equal(await page.locator('#machine #hw-key0.sounding').count(), 0);
  await page.evaluate(() => panelMidi(0xfc));
  assert.equal(await page.evaluate(() => ST.panelReadback().keyboardTarget), null);
  const playedKeys = await page.evaluate(() => {
    panelMidi(0xfa);
    const keys = new Set();
    for (const note of [60, 62, 67]) {
      panelMidi(0x97, note, 100);
      for (const key of document.querySelectorAll('#machine .mkey.sounding')) keys.add(key.id);
      panelMidi(0x87, note, 0);
    }
    panelMidi(0xfc);
    return [...keys].sort();
  });
  assert.deepEqual(playedKeys, ['hw-key0', 'hw-key1', 'hw-key4']);
  assert.equal(await page.locator('#machine .mkey.sounding').count(), 0);
  await page.evaluate(() => {
    panelResponse([0x30, 0x40, 0x7e], 1);
    panelMidi(0xfa);
    panelMidi(0x97, 60, 100);
    panelMidi(0x97, 65, 100);
    panelMidi(0x98, 64, 100);
  });
  await page.waitForFunction(() => document.getElementById('led-7-0').style.fill === 'rgb(255, 210, 26)');
  const litKeys = () => page.locator('#machine .mkey.sounding').evaluateAll(keys => keys.map(key => key.id));
  assert.deepEqual(await litKeys(), ['hw-key0', 'hw-key3']);
  assert.equal(await page.locator('#panelKeysPending').isVisible(), true);
  assert.deepEqual(await page.evaluate(() => [ST.panelReadback().track, ST.panelReadback().selection.synth,
    localStorage.getItem('seqtrak-panel-observed:5:synth'), panelFocusWrites]), [0, null, null, []]);
  await page.evaluate(() => { panelMidi(0x87, 60, 0); panelMidi(0x97, 65, 0); });
  assert.deepEqual(await litKeys(), []);
  await page.evaluate(() => { panelResponse([1, 0x10, 0x27], 8); panelResponse([1, 0x10, 0x27], 0); });
  await page.locator('#machine #hw-key2.sounding').waitFor();
  assert.deepEqual(await litKeys(), ['hw-key2']);
  assert.equal(await page.locator('#panelKeysPending').isVisible(), false);
  await page.evaluate(() => panelMidi(0xfc));

  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x15], 7);
    panelResponse([1, 0x10, 0x17], 0);
    panelResponse([1, 0x10, 0x27], 0);
    for (let track = 0; track < 11; track++) panelResponse([0x30, 0x50 + track, 0x0f], 0);
    panelResponse([0x30, 0x50, 0x16], 0, 16);
    panelResponse([1, 0x10, 0x36], 0);
    const project = ST.project();
    project.drum[0][0] = { 0: 100, 4: 124, 8: 100, 12: 100 };
    project.drumDetails[0][0] = { 0: { microTiming: -4 }, 4: { microTiming: -4 },
      8: { microTiming: 12 }, 12: { microTiming: -4, pitchLock: 78 } };
    ST.hasPatternContent = () => true;
  });
  await page.locator('[data-tab=machine]').click();
  const lamps = () => page.evaluate(() => ({
    steps: [0, 4, 8, 12].map(step => document.getElementById('hw-pad' + step).dataset.lamp),
    focus: document.getElementById('led-0-0').style.fill,
    blinking: document.getElementById('led-0-0').classList.contains('focused'),
    other: document.getElementById('led-1-0').style.fill,
    clap: document.getElementById('led-2-1').style.fill,
  }));
  assert.deepEqual(await lamps(), {
    steps: ['drum', 'locked', 'drum', 'locked'], focus: 'rgb(255, 210, 26)', blinking: true, other: 'rgb(245, 244, 238)', clap: '',
  });
  const synthLamps = () => page.locator('#machine').locator('#led-7-0, #led-8-0').evaluateAll(leds =>
    leds.map(led => [led.style.fill, led.classList.contains('focused')]));
  // Another project had a confirmed SYNTH 2. This new slot has only a session hint.
  assert.deepEqual(await synthLamps(), [['rgb(245, 244, 238)', false], ['rgb(255, 210, 26)', false]]);
  assert.match(await page.locator('#machine #hw-k8').getAttribute('aria-label'), /暂按 SYNTH 2 显示/);
  assert.deepEqual(await page.evaluate(() => ST.panelReadback().keyboardTarget), { track: 8, source: 'session' });
  assert.equal(await page.evaluate(() => localStorage.getItem('seqtrak-panel-observed:7:synth')), null);
  assert.equal(await page.locator('#panelKeysPending').isVisible(), true);
  for (const synth of [7, 8]) {
    await page.evaluate(track => panelResponse([1, 0x10, 0x27], track), synth);
    await page.locator('#machine #led-' + synth + '-0.focused').waitFor();
    assert.equal((await lamps()).focus, 'rgb(255, 210, 26)');
    assert.equal((await lamps()).blinking, false);
    await page.evaluate(() => panelResponse([1, 0x10, 0x27], 0));
    await page.locator('#machine #led-0-0.focused').waitFor();
    const yellow = ['rgb(255, 210, 26)', false], white = ['rgb(245, 244, 238)', false];
    assert.deepEqual(await synthLamps(), synth === 7 ? [yellow, white] : [white, yellow]);
    assert.equal((await lamps()).blinking, true);
    assert.equal(await page.locator('#panelKeysPending').isVisible(), false);
  }
  const machine = page.locator('#machine');
  const mute = machine.locator('#hw-MUTE');
  await mute.press('Enter');
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => {
    ST.hasPatternContent = () => false;
    panelResponse([0x30, 0x40, 0x7f], 0x45);
    panelResponse([0x30, 0x40, 0x7e], 0);
    panelResponse([0x30, 0x58, 0x0c], 0x40);
    panelResponse([0x30, 0x50, 0x16], 0, 32);
    panelResponse([1, 0x10, 0x36], 0);
    panelMidi(0xfa);
    panelMidi(0xf8);
    panelMidi(0x93, 60, 100);
    panelMidi(0x99, 60, 100);
    panelMidi(0x97, 68, 70);
    panelMidi(0x98, 65, 70);
    panelMidi(0x98, 67, 70);
  });
  await machine.locator('#hw-pad0.ph').waitFor();
  assert.equal(await machine.locator('#hw-pad0').getAttribute('data-lamp'), '');
  assert.equal(await machine.locator('#hw-k3.ping, #hw-k9.ping').count(), 0);
  assert.deepEqual(await machine.locator('.mkey.sounding').evaluateAll(keys => keys.map(key => key.id)), ['hw-key0', 'hw-key1']);
  assert.equal(await machine.locator('#hw-key0 .kdash').evaluate(node => getComputedStyle(node).fill), 'rgb(255, 210, 26)');
  const inventory = await page.evaluate(() => {
    const session = ST.connection.session, events = [];
    const off = ST.on(event => { if (event.type === 'ports' || event.what === 'connection') events.push(event.what || event.type); });
    panelPorts.inputs.set('controller', { id: 'controller', name: 'Keyboard' });
    panelPorts.onstatechange();
    off();
    return [events, session === ST.connection.session, ST.hasCurrentProject()];
  });
  assert.deepEqual(inventory, [['ports'], true, true]);
  assert.deepEqual(await machine.locator('.mkey.sounding').evaluateAll(keys => keys.map(key => key.id)), ['hw-key0', 'hw-key1']);
  await page.evaluate(() => panelMidi(0x88, 65, 0));
  assert.deepEqual(await machine.locator('.mkey.sounding').evaluateAll(keys => keys.map(key => key.id)), ['hw-key1']);
  assert.equal(await machine.locator('#hw-pad0 .kdash').evaluate(node => getComputedStyle(node).fill), 'rgb(255, 252, 242)');
  assert.equal(await machine.locator('#hw-PLAY').getAttribute('aria-label'), 'PLAY · 停止播放');
  await page.evaluate(() => { for (let i = 0; i < 6; i++) panelMidi(0xf8); });
  await machine.locator('#hw-pad1.ph').waitFor();
  await page.evaluate(() => { for (let i = 0; i < 90; i++) panelMidi(0xf8); });
  await machine.locator('#hw-pad1.ph').waitFor({ state: 'detached' });
  assert.equal(await machine.locator('.mkey.ph').count(), 0);
  await page.evaluate(() => panelResponse([1, 0x10, 0x36], 1));
  await machine.locator('#hw-pad0.ph').waitFor();
  await page.evaluate(() => {
    panelMidi(0xfc);
    ST.hasPatternContent = () => true;
    panelResponse([0x30, 0x50, 0x16], 0, 16);
    panelResponse([1, 0x10, 0x36], 0);
  });
  await machine.locator('#hw-pad0.ph').waitFor({ state: 'detached' });
  assert.equal(await machine.locator('.mkey.sounding').count(), 0);
  await mute.press('Enter');
  assert.equal(await mute.getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x17], 2);
    panelResponse([0x30, 0x52, 0x29], 0x7d);
    panelResponse([0x71, 0x10, 4], 0);
  });
  await page.waitForFunction(() => document.getElementById('led-1-0').style.fill === 'var(--lock-light)');
  assert.deepEqual(await lamps(), {
    steps: ['scene-current', '', '', ''], focus: 'rgb(255, 210, 26)', blinking: true, other: 'var(--lock-light)', clap: 'rgb(71, 185, 124)',
  });
  assert.deepEqual(await synthLamps(), [['var(--lock-light)', false], ['rgb(255, 210, 26)', false]]);
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x17], 0);
    panelResponse([1, 0x10, 0x20], 0);
  });
  await page.locator('[data-tab=seq]').click();
  assert.equal(await page.getByRole('group', { name: '试听输出' }).count(), 0);
  await page.evaluate(() => {
    ST.project().drumLoaded = ST.project().synthLoaded = true;
    ST.project().drum[1][0][4] = 93;
    panelResponse([1, 0x10, 0x27], 1);
    ST.project().notes[7][0] = [{ step: 3, note: 60, vel: 86, gate: 120 }, { step: 3, note: 64, vel: 90, gate: 120 }];
  });
  const loop = page.getByRole('button', { name: '循环播放', exact: true });
  assert.equal(await loop.getAttribute('aria-pressed'), 'true');
  const snareStep = page.getByRole('button', { name: 'SNARE 第 5 格', exact: true });
  await snareStep.click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: '试听', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await snareStep.click({ modifiers: ['Shift'] });
  const audition = page.getByRole('button', { name: '试听 SNARE 第 5 格', exact: true });
  const notesBeforeLoop = await page.evaluate(() => panelNotesSent.length);
  await audition.click();
  await page.waitForFunction(n => panelNotesSent.length >= n + 2, notesBeforeLoop);
  assert.deepEqual(await page.evaluate(n => panelNotesSent.slice(n, n + 2), notesBeforeLoop), [[0x91, 60, 93], [0x91, 60, 93]]);
  await page.getByRole('button', { name: '停止播放', exact: true }).click();
  await page.waitForFunction(() => !ST.isAuditioning());
  await loop.click();
  assert.equal(await loop.getAttribute('aria-pressed'), 'false');
  const notesBeforeAudition = await page.evaluate(() => panelNotesSent.length);
  await audition.click();
  await page.waitForFunction(n => panelNotesSent.length === n + 1 && !ST.isAuditioning(), notesBeforeAudition);
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x91, 60, 93]);
  assert.deepEqual(await page.evaluate(() => panelTransportSent), []);
  const clear = page.getByRole('button', { name: '清除选区', exact: true });
  await clear.click();
  await page.locator('.audition-ruler [data-audition-start="4"]').click();
  await page.getByRole('button', { name: '试听 第 5 格', exact: true }).waitFor();
  await page.keyboard.press('Space');
  await page.waitForFunction(n => panelNotesSent.length === n + 3 && !ST.isAuditioning(), notesBeforeAudition);
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x91, 60, 93]);

  await page.getByRole('button', { name: 'SYNTH 1 第 4 格', exact: true }).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: '试听 SYNTH 1 第 4 格', exact: true }).click();
  await page.waitForFunction(n => panelNotesSent.length === n + 5 && !ST.isAuditioning(), notesBeforeAudition);
  assert.deepEqual(await page.evaluate(() => panelNotesSent.slice(-2)), [[0x97, 60, 86], [0x97, 64, 90]]);
  await page.getByRole('button', { name: 'SNARE 第 6 格', exact: true }).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: '试听 SNARE 第 6 格', exact: true }).click();
  await page.getByText('这一格没有鼓点', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => panelTransportSent), []);
  await clear.click();
  assert.equal(await snareStep.getAttribute('aria-current'), null);
  await page.locator('#tPlay').click();
  const fromPatternStart = page.getByText('真机从 Pattern 开头播放', { exact: true });
  await page.waitForFunction(() => panelTransportSent.length === 1);
  assert.equal(await fromPatternStart.isVisible(), false);
  const tracks = page.locator('.audition-tools:visible .audition-tracks');
  await tracks.locator('summary').click();
  await tracks.getByRole('button', { name: '清除全部', exact: true }).click();
  await tracks.getByRole('checkbox', { name: 'KICK', exact: true }).check();
  await page.evaluate(() => {
    panelResponse([0x30, 0x50, 0x0f], 0);
    panelResponse([0x30, 0x50, 0x16], 0, 16);
    panelResponse([0x30, 0x50, 0x29], 0);
  });
  const stop = page.getByRole('button', { name: '停止播放', exact: true });
  assert.equal(await stop.isVisible(), true);
  await tracks.getByRole('checkbox', { name: 'SNARE', exact: true }).check();
  assert.equal(await tracks.getByRole('checkbox', { name: 'SNARE', exact: true }).isVisible(), true);
  await page.locator('label[for=tBpm]').click();
  assert.equal(await tracks.locator('.audition-track-menu').isVisible(), false);
  assert.equal(await stop.isVisible(), true);
  await stop.click();
  assert.equal(await stop.isVisible(), false);
  const ruler = page.locator('.audition-ruler');
  await page.evaluate(() => { ST.project().drum[0][0][7] = 88; });
  await ruler.locator('[data-audition-start="4"]').click();
  await ruler.locator('[data-audition-start="7"]').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: '试听 第 5–8 格', exact: true }).waitFor();
  const beforeRange = await page.evaluate(() => panelNotesSent.length);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('.cell.ph[data-step="5"]'));
  await stop.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(n => panelNotesSent.slice(n), beforeRange),
    [[0x90, 60, 124], [0x91, 60, 93], [0x90, 60, 88]]);
  assert.deepEqual(await page.evaluate(() => panelTransportSent), [1, 0]);

  await loop.click();
  await page.locator('#tPlay').click();
  await page.waitForFunction(n => panelNotesSent.length >= n + 6, beforeRange);
  await tracks.locator('summary').click();
  await tracks.getByRole('button', { name: '清除全部', exact: true }).click();
  await page.waitForTimeout(650);
  assert.equal(await stop.isVisible(), true);
  const duringMute = await page.evaluate(() => panelNotesSent.length);
  await tracks.getByRole('checkbox', { name: 'SNARE', exact: true }).check();
  await page.waitForFunction(n => panelNotesSent.length > n, duringMute);
  await stop.click();
  await stop.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(n => panelNotesSent.slice(n), duringMute), [[0x91, 60, 93]]);
  assert.deepEqual(await page.evaluate(() => panelTransportSent), [1, 0]);

  await clear.click();
  await loop.click();
  await page.locator('#tPlay').click();
  await page.waitForFunction(() => panelTransportSent.length === 3);
  await page.evaluate(() => { for (let tick = 0; tick < 16 * 6; tick++) panelMidi(0xf8); });
  await stop.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => panelTransportSent), [1, 0, 1, 0]);
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x27], 7);
    panelResponse([0x30, 0x57, 0x16], 0, 64);
    UI.pianoRoll.show();
    panelMidi(0xfa);
    for (let tick = 0; tick < 32 * 6; tick++) panelMidi(0xf8);
  });
  await page.waitForFunction(() => {
    const upper = document.querySelector('.cell.ph[data-track="7"][data-step="32"]');
    const lower = document.querySelector('.prph');
    return upper && lower.style.display === 'block' &&
      Math.abs(upper.getBoundingClientRect().left - lower.getBoundingClientRect().left) < 2;
  });
  assert.ok(await page.locator('.gridbox').evaluate(element => element.scrollLeft > 0));
  await page.evaluate(() => {
    for (let tick = 0; tick < 32 * 6; tick++) panelMidi(0xf8);
  });
  await page.waitForFunction(() => document.querySelector('.prph').style.left === '0px' && document.querySelector('.gridbox').scrollLeft === 0);
  await page.evaluate(() => panelMidi(0xfc));
  await page.locator('.prph').waitFor({ state: 'hidden' });
  await page.locator('.prbody').evaluate(element => { element.scrollLeft = 300; });
  await page.waitForFunction(() => document.querySelector('.gridbox').scrollLeft === 300);
  await page.locator('.gridbox').evaluate(element => { element.scrollLeft = 150; });
  await page.waitForFunction(() => document.querySelector('.prbody').scrollLeft === 150);
  const cue = page.locator('.audition-ruler');
  await cue.locator('[data-audition-start="24"]').click();
  await cue.locator('[data-audition-start="27"]').click({ modifiers: ['Shift'] });
  await page.locator('#tPlay').click();
  await page.waitForFunction(() => {
    const cell = document.querySelector('.cell.ph[data-track="7"]');
    const roll = document.querySelector('.prph');
    return cell && Number(cell.dataset.step) >= 24 && Number(cell.dataset.step) <= 27 &&
      roll.style.display === 'block' && Math.abs(cell.getBoundingClientRect().left - roll.getBoundingClientRect().left) < 2;
  });
  await page.locator('.prph').waitFor({ state: 'hidden' });
  await clear.click();
  await page.evaluate(() => {
    UI.pianoRoll.hide();
    panelResponse([1, 0x10, 0x27], 8);
    panelResponse([1, 0x10, 0x27], 0);
  });
  const panHistory = await page.evaluate(async () => {
    panelMidi(0xb0, 10, 64);
    const edit = UI.soundHistory.parameter(0, 10, '声像');
    edit(74, true);
    panelMidi(0xb0, 10, 76);
    panelMidi(0xb0, 10, 78);
    await UI.soundHistory.applyParameter({ track: 0, cc: 10, value: 94 });
    const values = [];
    for (const action of ['undo', 'redo']) {
      for (let i = 0; i < 3; i++) {
        await UI.soundHistory.replay(action, { project: 7 });
        values.push(ST.model.tracks[0].cc[10]);
      }
    }
    panelMidi(0xb0, 10, 92);
    panelResponse([1, 0x10, 0x1f], 1);
    panelMidi(0xb0, 10, 94);
    const redoLabel = UI.soundHistory.redoLabel();
    panelResponse([1, 0x10, 0x1f], 1);
    panelMidi(0xb0, 10, 92);
    return { values, redoLabel, canRedo: UI.soundHistory.canRedo(), final: ST.model.tracks[0].cc[10] };
  });
  assert.deepEqual(panHistory, {
    values: [78, 74, 64, 74, 78, 94], redoLabel: '调整 KICK 声像', canRedo: false, final: 92
  });
  const rebound = await page.evaluate(async () => {
    const session = ST.connection.session;
    await ST.connect();
    const history = UI.soundHistory.canUndo() && ST.connection.session === session;
    const pending = [7, 91].map(cc => ST.readTrackParameter({ track: 0, cc }).then(() => 'finished', e => e.message));
    ST.bind('ble-out', 'ble-in');
    const unconfirmed = !ST.hasCurrentProject() && ST.panelReadback().track == null;
    panelResponse([1, 0x10, 0x27], 0); // Focus can arrive before the project on a fresh connection.
    panelResponse([1, 0x10, 0x15], 7);
    const panel = ST.panelReadback();
    await UI.soundHistory.replay('undo', { project: 7 });
    const value = ST.model.tracks[0].cc[10];
    await UI.soundHistory.replay('redo', { project: 7 });
    return { history, unconfirmed, interrupted: await Promise.all(pending), track: panel.track, synth: panel.selection.synth,
      kind: ST.connection.capabilities().midi, changedSession: ST.connection.session !== session, value, restored: ST.model.tracks[0].cc[10] };
  });
  assert.deepEqual(rebound, { history: true, unconfirmed: true, interrupted: Array(2).fill('连接已切换，原操作已中止'),
    track: 0, synth: 8, kind: 'bluetooth', changedSession: true, value: 94, restored: 92 });
  await page.evaluate(() => panelResponse([1, 0x10, 0x15], 6));
  assert.equal(await page.evaluate(() => UI.soundHistory.canUndo()), false);
  await page.reload();
  await connectPanel();
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x15], 7);
    panelResponse([1, 0x10, 0x17], 0);
    panelResponse([1, 0x10, 0x27], 0);
  });
  await page.locator('[data-tab=machine]').click();
  assert.deepEqual(await synthLamps(), [['', false], ['', false]]);
  await page.evaluate(() => {
    for (const track of [7, 8]) panelResponse([0x30, 0x50 + track, 0x0f], 0);
  });
  await page.locator('#machine #led-8-0.on').waitFor();
  assert.deepEqual(await synthLamps(), [['rgb(245, 244, 238)', false], ['rgb(255, 210, 26)', false]]);
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x15], 6);
    panelResponse([1, 0x10, 0x17], 0);
    panelResponse([1, 0x10, 0x27], 0);
  });
  await page.waitForFunction(() => document.getElementById('led-8-0').style.fill === '');
  assert.deepEqual(await synthLamps(), [['', false], ['', false]]);
  await page.evaluate(() => {
    // Slot 7 and slot 8 remember independent keyboard targets.
    panelResponse([1, 0x10, 0x27], 7);
    panelResponse([1, 0x10, 0x27], 0);
    ST.bind('ble-out', 'ble-in'); // Reconnect via Bluetooth before returning to slot 8.
    panelResponse([1, 0x10, 0x15], 7);
    panelResponse([1, 0x10, 0x17], 2);
    panelResponse([1, 0x10, 0x27], 0);
    for (const track of [7, 8]) panelResponse([0x30, 0x50 + track, 0x0f], 0);
    panelResponse([0x30, 0x40, 0x7f], 0x45);
    panelResponse([0x30, 0x40, 0x7e], 0);
    panelResponse([0x30, 0x58, 0x0c], 0x40);
    panelMidi(0xfa);
    panelResponse([0x30, 0x57, 0x0c], 0x40);
    panelMidi(0x97, 70, 100); // SYNTH 1 plays the first lower-row key, SYNTH 2 the first upper-row key.
    panelMidi(0x98, 65, 100);
  });
  await machine.locator('#hw-key0.sounding').waitFor();
  await page.waitForFunction(() => document.getElementById('led-8-0').style.fill === 'rgb(255, 210, 26)');
  assert.equal(await machine.locator('#hw-key3.sounding').count(), 0);
  assert.deepEqual(await synthLamps(), [['var(--lock-light)', false], ['rgb(255, 210, 26)', false]]);
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x27], 7);
    panelResponse([1, 0x10, 0x27], 0);
  });
  await machine.locator('#hw-key3.sounding').waitFor();
  assert.deepEqual(await machine.locator('.mkey.sounding').evaluateAll(keys => keys.map(key => key.id)), ['hw-key3']);
  assert.deepEqual(await synthLamps(), [['rgb(255, 210, 26)', false], ['var(--lock-light)', false]]);
  await page.evaluate(() => {
    panelMidi(0xfc);
    const { inId, outId } = ST.listPorts();
    ST.bind('', '');
    ST.bind(outId, inId);
    panelResponse([1, 0x10, 0x15], 6);
    panelResponse([1, 0x10, 0x17], 0);
    panelResponse([1, 0x10, 0x27], 0);
    for (const track of [7, 8]) panelResponse([0x30, 0x50 + track, 0x0f], 0);
  });
  await page.waitForFunction(() => document.getElementById('led-8-0').style.fill === 'rgb(245, 244, 238)');
  assert.deepEqual(await synthLamps(), [['rgb(255, 210, 26)', false], ['rgb(245, 244, 238)', false]]);
  assert.equal(await machine.locator('.mkey.sounding').count(), 0);

  // Reopening project 7 and pressing PLAY must follow the remembered SYNTH 1 without selecting it again.
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x17], 2);
    panelResponse([0x30, 0x40, 0x7f], 0x40);
    panelResponse([0x30, 0x40, 0x7e], 1);
    for (const track of [7, 8]) panelResponse([0x30, 0x50 + track, 0x0c], 0x40);
    panelMidi(0xfa);
    panelMidi(0x97, 65, 100);
    panelMidi(0x98, 60, 100);
  });
  await machine.locator('#hw-key3.sounding').waitFor();
  assert.equal(await machine.locator('#hw-key0.sounding').count(), 0);
  assert.equal(await page.locator('#panelKeysPending').isVisible(), false);
  await page.evaluate(() => {
    panelMidi(0xfc);
    panelResponse([1, 0x10, 0x17], 0);
  });

  const kick = machine.locator('#hw-k0');
  const key = machine.locator('#hw-key1');
  const cap = page.locator('#noticeTitle');
  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x20], 1);
    panelResponse([0x30, 0x50, 0x0f], 0);
    panelResponse([0x30, 0x50, 0x16], 0, 16);
    panelResponse([1, 0x10, 0x36], 0);
    panelResponse([0x30, 0x40, 0x7e], 0);
    panelResponse([0x30, 0x40, 0x7f], 0x45);
  });
  await kick.press('Enter');
  assert.equal(await cap.textContent(), 'KICK · 已选中');
  assert.equal(await page.evaluate(() => panelNotesSent.length), 0);
  assert.equal(await kick.locator('.klbl').evaluate(node => getComputedStyle(node).fill), 'rgb(75, 79, 85)');
  assert.equal(await kick.evaluate(node => getComputedStyle(node).filter), 'none');
  assert.match(await kick.locator('.kside').evaluate(node => getComputedStyle(node).filter), /drop-shadow/);
  await key.click();
  assert.equal(await cap.textContent(), '琴键 2 · KICK 鼓声');
  assert.equal(await key.locator('title').textContent(), '琴键 2 · KICK 鼓声');
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x90, 67, 100]);
  await page.evaluate(() => {
    window.drumRead = [];
    ST.editPatternRange = async ({ target, track, pattern, content }) => {
      if (target !== 'device') throw new Error('机器视图应直接编辑真机');
      ST.project().drum[track][pattern] = content.steps;
      ST.project().drumDetails[track][pattern] = content.details;
    };
  });
  await machine.locator('#hw-pad1').click();
  assert.equal(await cap.textContent(), 'KICK · Pattern A · 第 2 格 已点亮');
  assert.deepEqual(await page.evaluate(() => drumRead), [[112, 64, 1], [112, 80, 1], [112, 96, 1]]);
  await machine.locator('#hw-pad1').click();
  assert.equal(await cap.textContent(), 'KICK · Pattern A · 第 2 格 已熄灭');

  await page.evaluate(() => {
    const project = ST.project();
    project.types[0] = 'drumkit';
    project.kitSounds[0][1] = { name: 'Studio <Snare>' };
    UI.paintMachine();
  });
  await key.click();
  assert.equal(await cap.textContent(), '琴键 2 · Studio <Snare>');
  assert.equal(await key.locator('title').textContent(), '琴键 2 · Studio <Snare>');
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x90, 61, 100]);

  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x27], 10);
    ST.model.samplerSounds[1] = { name: 'Laser - Blast 2' };
    UI.paintMachine();
  });
  await key.click();
  assert.equal(await cap.textContent(), '琴键 2 · Laser - Blast 2');
  assert.equal(await key.locator('title').textContent(), '琴键 2 · Laser - Blast 2');
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x9a, 61, 100]);

  await page.evaluate(() => {
    panelResponse([1, 0x10, 0x27], 7);
    panelResponse([0x30, 0x57, 0x0c], 0x40);
    panelResponse([0x30, 0x57, 0x0f], 0);
    panelResponse([0x30, 0x57, 0x16], 0, 16);
    panelResponse([1, 0x17, 0x36], 0);
    UI.paintMachine();
  });
  await key.click();
  assert.equal(await cap.textContent(), '琴键 2 · SYNTH 1 G3');
  assert.deepEqual(await page.evaluate(() => panelNotesSent.at(-1)), [0x97, 67, 100]);
  await machine.locator('#hw-pad1').click();
  assert.match(await cap.textContent(), /Shift.*PAGE.*SYNTH 1.*开启步进输入/);
  await page.evaluate(() => {
    ST.hasPatternContent = () => true;
    ST.project().notes[7][0] = [{ step: 0, note: 65, vel: 100, gate: 120 }];
    panelMidi(0xfa);
    panelMidi(0x97, 65, 100);
    UI.paintMachine();
  });
  const storedSynthStep = machine.locator('#hw-pad0.on.ph .kdash');
  await storedSynthStep.waitFor();
  assert.equal(await storedSynthStep.evaluate(node => getComputedStyle(node).fill), 'rgb(255, 210, 26)');
  assert.equal(await machine.locator('#hw-key0.sounding').count(), 1);
  await page.evaluate(() => panelMidi(0x87, 65, 0));
  assert.equal(await machine.locator('#hw-key0.sounding').count(), 0);
  assert.equal(await machine.locator('#hw-pad0.on').count(), 1);
  await page.evaluate(() => panelMidi(0xfc));
  await machine.locator('#hw-PAGE').press('Enter');
  assert.equal(await cap.textContent(), '当前 Pattern 只有一页');
  await page.evaluate(() => { ST.setPattern = async () => { throw new Error('测试中拒绝切换'); }; });
  await machine.locator('#hw-k7').press('ArrowRight');
  const notice = page.locator('#studioNotice');
  await notice.getByText('测试中拒绝切换', { exact: true }).waitFor();
  assert.equal(await notice.getAttribute('data-kind'), 'error');
  await notice.getByRole('button', { name: '关闭提醒' }).click();
  await notice.waitFor({ state: 'hidden' });
});

test('Studio startup connects over USB first and reads the active project when stopped', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: 'Mozilla/5.0 SEQTRAKStudio/1.0.5 Electron/45.5.0' });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.permissions, 'query', { value: async () => ({ state: 'prompt' }) });
    const usb = !new URLSearchParams(location.search).has('bluetooth');
    const names = usb ? ['SEQTRAK_TEST01', 'SEQTRAK'] : ['SEQTRAK_TEST01'];
    const inputs = new Map(), outputs = new Map();
    window.startupReads = [];
    for (const name of names) {
      const input = { id: name + ' in', name, state: 'connected' };
      const reply = (address, value) => input.onmidimessage({ data: [0xf0, 0x43, 0x10, 0x7f, 0x1c, 0x0c, ...address, value, 0xf7] });
      inputs.set(input.id, input);
      outputs.set(name + ' out', { id: name + ' out', name, state: 'connected', send(data) {
        if (data[2] !== 0x30) return;
        if (data.slice(6, 9).join() === '1,16,21') reply([1, 16, 21], 6);
        if (data.slice(6, 9).join() === '1,16,32') reply([1, 16, 32], usb ? 1 : 0);
      } });
      if (name === 'SEQTRAK') window.stopStartupMachine = () => reply([1, 16, 32], 0);
    }
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs, outputs }) });
    Object.defineProperty(window, 'ST', { configurable: true, set(st) {
      Object.defineProperty(window, 'ST', { value: st });
      st.readProjectSynth = async options => {
        window.startupReads.push({ project: st.model.project, port: st.midiInputPort(), idleOnly: options.idleOnly });
        return {};
      };
    } });
  });
  const url = 'http://studio.test/seqtrak-studio.html';
  await page.goto(url);
  await page.waitForFunction(() => ST.model.playing && ST.hasCurrentProject());
  assert.equal(await page.locator('#connText').textContent(), 'SEQTRAK · USB');
  assert.deepEqual(await page.evaluate(() => startupReads), []);
  await page.evaluate(() => stopStartupMachine());
  await page.waitForFunction(() => startupReads.length === 1);
  assert.deepEqual(await page.evaluate(() => startupReads), [{ project: 6, port: 'usb', idleOnly: true }]);

  await page.goto(url + '?bluetooth');
  await page.waitForFunction(() => startupReads.length === 1);
  assert.equal(await page.locator('#connText').textContent(), 'SEQTRAK · 蓝牙');
  assert.deepEqual(await page.evaluate(() => startupReads), [{ project: 6, port: 'bluetooth', idleOnly: true }]);

  await page.goto(url + '?nomidi');
  assert.equal(await page.evaluate(() => ST.isDuplex()), false);
});

test('one click continues from the system Bluetooth picker into Wi-Fi setup', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage(), root = path.join(__dirname, '..');
  let pairingRequests = 0;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/seqtrak-studio.html') {
      const html = fs.readFileSync(path.join(root, url.pathname), 'utf8').replace('</head>',
        '<meta name="seqtrak-local-bluetooth"><meta name="seqtrak-local-wifi" content="discover"><meta name="seqtrak-local-wifi-scan"></head>');
      return route.fulfill({ body: html, contentType: 'text/html' });
    }
    if (url.pathname === '/devices/bluetooth') { pairingRequests++; return route.fulfill({ status: 204 }); }
    if (url.pathname === '/devices/wifi/scan') return route.fulfill({ json: { state: 'ok', networks: [{ name: 'Home', current: true }] } });
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(root, url.pathname) });
  });
  await page.addInitScript(() => {
    const ports = { inputs: new Map(), outputs: new Map() };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ports });
    window.attachInstrument = () => {
      const name = 'SEQTRAK_TEST蓝牙', input = { id: 'i', name, state: 'connected' };
      ports.inputs.set(input.id, input);
      ports.outputs.set('o', { id: 'o', name, state: 'connected', send(data) {
        if (data[2] === 0x30 && data.slice(6, 9).join() === '1,16,32')
          input.onmidimessage({ data: [0xf0, 0x43, 0x10, 0x7f, 0x1c, 0x0c, 1, 16, 32, 0, 0xf7] });
      } });
      ports.onstatechange();
    };
  });
  await page.goto('https://studio.test/seqtrak-studio.html?nomidi');
  await page.evaluate(() => { ST.readWifiConnection = async () => ({ network: '', address: '', radioOn: false }); });
  const connect = page.getByRole('button', { name: '一键连接', exact: true });
  await connect.click();
  const details = page.getByRole('dialog', { name: '设备连接' });
  await details.getByText(/短按 SWING/).waitFor();
  await details.getByRole('button', { name: '关闭' }).click();
  await connect.click();
  await details.getByText(/短按 SWING/).waitFor();
  await page.evaluate(() => attachInstrument());
  await page.getByRole('dialog', { name: '连接 Wi-Fi' }).getByRole('radio', { name: /Home/ }).waitFor();
  assert.equal(await details.isVisible(), false);
  assert.equal(await page.locator('#wifiSetupKey').isVisible(), true);
  assert.equal(pairingRequests, 2);
});

for (const nativePicker of [true, false]) test('Wi-Fi panel rechecks reachability with native picker ' + nativePicker, async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const root = path.join(__dirname, '..');
  let reachable = true, finishProbe;
  const pausedProbe = new Promise(resolve => { finishProbe = resolve; });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/seqtrak-studio.html') {
      const html = fs.readFileSync(path.join(root, url.pathname), 'utf8').replace('</head>',
        (nativePicker ? '<meta name="seqtrak-local-bluetooth"><meta name="seqtrak-local-wifi-scan">' : '') +
        '<meta name="seqtrak-local-wifi" content="discover"></head>');
      return route.fulfill({ body: html, contentType: 'text/html' });
    }
    if (url.pathname === '/wifi/status') {
      assert.equal(route.request().headers()['x-seqtrak-host'], '192.168.0.20');
      return reachable ? route.fulfill({ status: 204 }) : pausedProbe.then(() => route.fulfill({ status: 503 }));
    }
    if (url.pathname === '/devices/wifi/scan') return route.fulfill({ json: {
      state: 'ok', networks: [{ name: 'Nearby but not connected', current: false }]
    } });
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(root, url.pathname) });
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ST', {
      configurable: true, set(st) {
        Object.defineProperty(this, 'ST', { configurable: true, value: st });
        st.isDuplex = () => true;
        st.connection.capabilities = () => ({ midi: 'bluetooth', wifiSetup: true });
        st.model.deviceName = 'SEQTRAK_TEST蓝牙';
        st.readWifiConnection = async () => {
          if (window.testWifiReadError) throw new Error('未收到真机状态');
          return { radioOn: !window.testWifiOffline, address: '192.168.0.20', network: 'Home' };
        };
        st.reconnectWifi = async () => {
          window.reconnects = (window.reconnects || 0) + 1;
          window.testWifiOffline = false;
          return { address: '192.168.0.20', network: 'Home' };
        };
      }
    });
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.locator('#openWireless').click();
  const wifi = page.locator('#wirelessWifi');
  await page.getByRole('button', { name: '已连接，更换 Wi-Fi 网络' }).waitFor();
  assert.equal(await wifi.textContent(), '已连接');
  assert.equal(await page.locator('#pairBluetooth').isVisible(), nativePicker);
  assert.ok(await wifi.isEnabled());
  await wifi.click();
  const setup = page.getByRole('dialog', { name: '连接 Wi-Fi' });
  await setup.waitFor();
  await setup.getByRole('radio', { name: /Home/ }).waitFor();
  if (nativePicker) await setup.getByRole('radio', { name: /Nearby but not connected/ }).waitFor();
  assert.equal(await setup.getByText('真机当前').count(), 1);

  reachable = false;
  const recheck = page.waitForRequest('http://studio.test/wifi/status');
  await page.locator('#wifiSetupClose').click();
  await recheck;
  await page.getByRole('button', { name: '正在检查 Wi-Fi 连接' }).waitFor();
  finishProbe();
  await page.getByRole('button', { name: '重连已保存的 Wi-Fi' }).waitFor();
  await page.getByText('电脑未连通真机的文件传输').waitFor();

  reachable = true;
  await page.getByRole('dialog', { name: '设备连接' }).getByRole('button', { name: '关闭' }).click();
  await page.evaluate(() => { window.testWifiOffline = true; });
  await page.locator('#openWireless').click();
  await page.getByText('Wi-Fi 未开启').waitFor();
  await page.getByRole('button', { name: '重连已保存的 Wi-Fi' }).click();
  await page.getByRole('button', { name: '已连接，更换 Wi-Fi 网络' }).waitFor();
  assert.equal(await page.evaluate(() => window.reconnects), 1);
  assert.equal(await setup.isVisible(), false);
  await page.getByRole('dialog', { name: '设备连接' }).getByRole('button', { name: '关闭' }).click();
  await page.locator('#openWireless').click();
  await page.getByRole('button', { name: '已连接，更换 Wi-Fi 网络' }).waitFor();
  await wifi.click();
  await page.evaluate(() => { window.testWifiReadError = true; });
  await page.locator('#wifiSetupClose').click();
  await page.getByRole('button', { name: '重新检查 Wi-Fi' }).waitFor();
});

// The hardware tests cover MIDI writes. These fixtures keep the UI suites focused on editing
// gestures and legacy recovery without connecting the test browser to the instrument.
function simulateRangeWrites() {
  const writeRange = ST.editPatternRange;
  ST.editPatternRange = ({ target, ...args }) => writeRange({ ...args, _local: true, draft: ST.isNote(args.track), stage: true });
}
function simulateSongWrites(initial = []) {
  ST.hasPatternContent = () => true;
  ST.isConnected = ST.isDuplex = ST.hasCurrentProject = () => true;
  ST.model.transportKnown = true;
  for (const method of ['setPattern', 'selectTrack']) {
    const original = ST[method];
    ST[method] = args => original({ ...args, _local: true });
  }
  ST.project().song = structuredClone(initial);
  ST.syncTestSong = structuredClone(initial);
  ST.writeSong = async ({ project, scenes }) => {
    ST.syncTestSong = structuredClone(scenes);
    ST.project().song = ST.syncTestSong;
    sessionStorage.setItem('test-song', JSON.stringify(scenes));
    return { project, song: ST.syncTestSong };
  };
}

test('Sequence toolbar describes and reverses a whole move, clear or step edit', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.evaluate(simulateRangeWrites);
  await page.evaluate(() => {
    ST.isDuplex = () => true;
    for (const method of ['clearTrack', 'restorePatternHistory']) {
      const original = ST[method];
      ST[method] = args => original({ ...args, _local: true });
    }
  });
  await page.locator('[data-tab=seq]').click();
  const undo = page.getByRole('button', { name: '撤销音序改动' });
  const redo = page.getByRole('button', { name: '重做音序改动' });
  const cell = (track, step) => page.locator('#grid .cell[data-track="' + track + '"][data-step="' + step + '"]');
  const waitFor = (expression, value) => page.waitForFunction(expression, value);
  assert.ok(await undo.isDisabled());
  assert.ok(await redo.isDisabled());
  await cell(0, 0).click();
  await cell(0, 2).click();
  assert.match(await undo.getAttribute('title'), /撤销 点亮 KICK A 第 3 格/);
  await cell(0, 0).click({ modifiers: ['Shift'] });
  await cell(0, 0).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '向后移一格' }).click();
  await waitFor(steps => String(Object.keys(ST.project().drum[0][0])) === steps, '1,3');
  await undo.click();
  await waitFor(steps => String(Object.keys(ST.project().drum[0][0])) === steps, '0,2');
  assert.equal(await cell(0, 0).getAttribute('aria-current'), 'true');
  assert.match(await redo.getAttribute('title'), /重做 移动 KICK A 第 1–3 格/);
  await redo.click();
  await waitFor(steps => String(Object.keys(ST.project().drum[0][0])) === steps, '1,3');
  assert.equal(await cell(0, 1).getAttribute('aria-current'), 'true');

  await page.getByRole('button', { name: 'KICK Pattern' }).click();
  await page.getByRole('menuitem', { name: '清空此 Pattern…' }).click();
  const confirmClear = page.getByRole('dialog', { name: '清空 KICK Pattern A？' });
  await confirmClear.getByRole('button', { name: '清空 Pattern' }).click();
  await waitFor(() => Object.keys(ST.project().drum[0][0]).length === 0);
  assert.match(await undo.getAttribute('title'), /清空 KICK Pattern A/);
  await undo.click();
  await waitFor(steps => String(Object.keys(ST.project().drum[0][0])) === steps, '1,3');

  await page.evaluate(() => { ST.project().types[6] = 'drumkit'; });
  await cell(6, 0).click();
  await page.locator('#detail').getByRole('button', { name: '琴键 2', exact: true }).click();
  await waitFor(() => ST.project().notes[6][0].length === 1);
  assert.match(await undo.getAttribute('title'), /PERC 2 A 第 1 格的琴键 2/);
  await undo.click();
  await waitFor(() => ST.project().notes[6][0].length === 0);
  await redo.click();
  await waitFor(() => ST.project().notes[6][0].length === 1);

  await page.evaluate(() => ST.editSynthLocal({ track: 7, pattern: 0, notes: [{step: 0, note: 60, vel: 100, gate: 120}] }));
  await cell(7, 0).click();
  const detail = page.locator('#detail');
  await detail.getByRole('slider', { name: '力度' }).press('ArrowRight');
  await waitFor(() => UI.synthNotes(7)[0].vel === 101);
  assert.match(await undo.getAttribute('title'), /调整力度 · SYNTH 1/);
  await detail.getByRole('slider', { name: '音长' }).press('ArrowRight');
  await waitFor(() => UI.synthNotes(7)[0].gate === 135);
  assert.match(await undo.getAttribute('title'), /调整音长 · SYNTH 1/);
  await undo.click();
  await waitFor(() => UI.synthNotes(7)[0].gate === 120);
  assert.equal(await page.evaluate(() => UI.synthNotes(7)[0].vel), 101);
  await undo.click();
  await waitFor(() => UI.synthNotes(7)[0].vel === 100);
  await redo.click();
  await redo.click();
  await waitFor(() => UI.synthNotes(7)[0].vel === 101 && UI.synthNotes(7)[0].gate === 135);

  const shortcuts = page.getByRole('button', { name: '快捷键', exact: true });
  await shortcuts.click();
  const reference = page.getByRole('dialog', { name: '音序快捷键' });
  await reference.getByText('把选区前移或后移一格').waitFor();
  assert.match(await reference.locator('kbd').allTextContents().then(keys => keys.join(' ')), /Option\+← \/ →|Alt\+← \/ →/);
  await page.keyboard.press('Escape');
  assert.ok(await shortcuts.evaluate(button => document.activeElement === button));
  await page.getByRole('button', { name: '编排', exact: true }).click();
  await shortcuts.click();
  await page.getByRole('dialog', { name: '编排快捷键' }).getByText('移动段落').waitFor();
});

test('Studio editing, draft recovery and offline read controls', async t => {
  const root = path.resolve(__dirname, '..');
  const origin = 'http://studio.test';
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(root, url.pathname) });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/seqtrak-studio.html?nomidi');

  for (const [navigate, read] of [
    ['[data-tab=machine]', '#lessonRead'],
    ['[data-tab=seq]', '#seqRead'],
    ['[data-workspace=arrangement]', '#arrangementRead']
  ]) {
    await page.locator(navigate).click();
    await page.locator(read).click();
    assert.ok(await page.locator('#wirelessConnection').isVisible());
    await page.keyboard.press('Escape');
  }
  await page.locator('[data-workspace=sequence]').click();
  const cell = page.locator('#grid button[data-track="7"][data-step="0"]');
  await cell.click({ modifiers: ['Alt'] });
  await page.evaluate(() => {
    window.originalConnected = ST.isConnected;
    ST.isConnected = () => true;
    ST.readProjectSynth = async () => { throw Error('模拟工程读回失败'); };
  });
  await page.locator('.pop [data-n="64"]').click();
  assert.equal(await page.evaluate(() => ST.pendingWrites()), 0);
  assert.deepEqual(await page.evaluate(() => UI.synthNotes(7)), []);
  await page.evaluate(() => { ST.isConnected = window.originalConnected; });
  await page.locator('.pop [data-n="64"]').click();
  assert.equal(await page.evaluate(() => ST.pendingWrites()), 0);
  await page.evaluate(() => ST.editPatternRange({ track: 7, pattern: 0, start: 0, length: 1,
    draft: true, stage: true, _local: true, content: { notes: [{ step: 0, note: 64, vel: 100, gate: 120 }] } }));

  await page.reload();
  await page.evaluate(simulateRangeWrites);
  assert.deepEqual(await page.evaluate(() => UI.synthNotes(7).map(n => n.note)), [64]);
  assert.equal(await page.evaluate(() => ST.hasRecoveredDrafts()), true);
  await page.locator('#studioNotice:popover-open [role=status]').getByText(/工程 1 有未写草稿/).waitFor();
  assert.equal(await page.locator('#seqDraftStatus').count(), 0);
  await page.evaluate(() => {
    window.originalDraftRead = { isDuplex: ST.isDuplex, hasCurrentProject: ST.hasCurrentProject, readProjectSynth: ST.readProjectSynth };
    window.draftReads = 0;
    ST.isDuplex = ST.hasCurrentProject = () => true;
    ST.readProjectSynth = () => { window.draftReads++; };
  });
  await page.locator('#seqRead').click();
  const readConfirm = page.getByRole('dialog', { name: '用真机音序替换网页草稿？' });
  await readConfirm.getByText(/工程 1 有 1 个 Pattern/).waitFor();
  await readConfirm.getByText(/SYNTH 1 Pattern A/).waitFor();
  assert.equal(await readConfirm.getByRole('button', { name: '保留网页草稿' }).evaluate(button => document.activeElement === button), true);
  assert.equal(await page.locator('#studioNotice:popover-open').count(), 0);
  await page.keyboard.press('Escape');
  await readConfirm.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => [draftReads, ST.pendingWrites()]), [0, 1]);
  await page.evaluate(() => Object.assign(ST, window.originalDraftRead));

  await page.locator('#pianoToggle').click();
  const roll = page.locator('#proll');
  const firstNote = roll.locator('.prn').first();
  await firstNote.scrollIntoViewIfNeeded();
  const note = await firstNote.boundingBox();
  const stepWidth = await roll.locator('.prgrid').evaluate(grid =>
    Number.parseFloat(grid.style.getPropertyValue('--single-step')));
  const addX = note.x + 3 * stepWidth + 4;
  const addY = note.y + note.height / 2;
  await page.mouse.click(addX, addY);
  await page.waitForFunction(() => UI.synthNotes(7).length === 2);
  assert.equal(await page.evaluate(() => ST.pendingWrites()), 1);

  await page.keyboard.down('Shift');
  await page.mouse.move(note.x + 2, note.y - 5);
  await page.mouse.down();
  await page.mouse.move(addX + 6, addY + 5, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await roll.locator('.prn.selected').count(), 2);
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => UI.synthNotes(7).length === 0);
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(() => UI.synthNotes(7).length === 2);
  await page.keyboard.press('Meta+Shift+z');
  await page.waitForFunction(() => UI.synthNotes(7).length === 0);
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(() => UI.synthNotes(7).length === 2);
  await page.reload();
  assert.deepEqual(await page.evaluate(() => UI.synthNotes(7).map(n => n.step)), [0, 3]);
  assert.equal(await page.evaluate(() => ST.pendingWrites()), 1);

  await page.locator('#seqbar').getByRole('button', { name: '128', exact: true }).click();
  const grid = page.locator('#grid');
  const mutations = await grid.evaluate(async node => {
    const unrelated = node.querySelector('button[data-track="5"][data-step="0"]');
    const changes = [];
    const observer = new MutationObserver(records => changes.push(...records));
    observer.observe(unrelated, { subtree: true, attributes: true, childList: true });
    node.querySelector('button[data-track="0"][data-step="0"]').click();
    node.querySelector('button[data-track="0"][data-step="1"]').click();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    return { unrelated: changes.length, current: node.querySelectorAll('.cell[aria-current=true]').length };
  });
  assert.deepEqual(mutations, { unrelated: 0, current: 1 });
  await page.locator('[data-tab=library]').click();
  const keptCards = await page.locator('#libraryPage').evaluate(root => {
    const rows = [...root.querySelectorAll('.library-row')];
    rows[1].querySelector('.library-name').click();
    return rows.length > 1 && rows.every(row => row.isConnected);
  });
  assert.ok(keptCards);
  await page.locator('[data-tab=seq]').click();
  await page.locator('[data-workspace=sequence]').click();
  await page.evaluate(simulateRangeWrites);
  const kick = step => page.locator('#grid button[data-track="0"][data-step="' + step + '"]');
  await kick(0).click();
  await kick(3).click({ modifiers: ['Shift'] });
  await kick(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '编辑旋钮变化…' }).click();
  await page.locator('#drumMotionStart').fill('32');
  await page.locator('#drumMotionEnd').fill('92');
  await page.getByRole('button', { name: '应用变化' }).click();
  const motion = () => page.evaluate(() => [0, 1, 2, 3].map(s => ST.project().drumDetails[0][0][s]?.cutoffLock ?? null));
  assert.deepEqual(await motion(), [32, 52, 72, 92]);
  await page.keyboard.press('Meta+z');
  assert.deepEqual(await motion(), [null, null, null, null]);
  await page.evaluate(() => {
    const change = UI.soundHistory.parameter(0, 10, '声像');
    change(66, false);
    change(75, true);
  });
  await page.evaluate(() => UI.soundHistory.undo());
  assert.equal(await page.evaluate(() => ST.model.tracks[0].cc[10]), 64);
  await page.evaluate(() => UI.soundHistory.redo());
  assert.equal(await page.evaluate(() => ST.model.tracks[0].cc[10]), 75);

  await page.evaluate(async () => {
    UI.clearSequenceSelection();
    await ST.selectTrack({ track: 7, _local: true });
    await ST.changeSound({ track: 7, bank: 0, program: 0, _local: true });
    UI.openSoundEditor();
  });
  const history = page.locator('.inspector-head .inspector-history');
  const soundUndo = history.locator('button').first(), soundRedo = history.locator('button').last();
  const toSound = page.locator('[data-inspector=soundPane]');
  const toFx = page.locator('[data-inspector=drawer]');
  const toStep = page.locator('[data-inspector=detail]');
  await page.locator('#soundPane').getByLabel('音色选项', { exact: true }).click();
  await page.locator('#soundPane').getByText('音色编号', { exact: true }).click();
  await page.locator('#soundPane').getByRole('button', { name: '下一个音色' }).click();
  await page.waitForFunction(() => ST.model.tracks[7].sound?.program === 1);
  await soundUndo.hover();
  assert.equal(await soundUndo.getAttribute('title'), '撤销：更换 SYNTH 1 音色');
  const toolbarPosition = await soundUndo.boundingBox();
  await toFx.click();
  assert.deepEqual(await soundUndo.boundingBox(), toolbarPosition);
  await soundUndo.click();
  assert.equal(await page.evaluate(() => ST.model.tracks[7].sound.program), 0);
  assert.equal(await soundRedo.getAttribute('title'), '重做：更换 SYNTH 1 音色');

  await toSound.click();
  await soundRedo.click();
  assert.equal(await page.evaluate(() => ST.model.tracks[7].sound.program), 1);
  await toFx.click();
  const cutoff = page.locator('#drawerBody [data-cc="74"] [role="slider"]');
  const before = Number(await cutoff.getAttribute('aria-valuenow'));
  await cutoff.press('ArrowRight');
  assert.equal(await soundUndo.getAttribute('title'), '撤销：调整 SYNTH 1 截止');
  await toSound.click();
  await soundUndo.click();
  assert.equal(await page.evaluate(() => ST.model.tracks[7].cc[74]), before);
  await toStep.click();
  assert.equal(await history.isVisible(), false);
  assert.equal(await page.getByRole('button', { name: '撤销音序改动' }).isVisible(), true);
  await page.locator('[data-workspace=arrangement]').click();
  await page.evaluate(simulateSongWrites);
  await page.locator('[data-workspace=sequence]').click();
  await page.locator('[data-workspace=arrangement]').click();
  await page.getByRole('button', { name: '存为一段' }).click();
  const arrangement = page.locator('#arrangement');
  assert.equal(await arrangement.locator('.scene-column').count(), 1);
  assert.equal(await arrangement.getByRole('button', { name: '写入机器' }).count(), 0);
  const generate = arrangement.getByRole('button', { name: '生成编排…' });
  async function previewArrangement() {
    await generate.click();
    await page.getByRole('button', { name: '预览编排' }).click();
    assert.match(await arrangement.locator('.scene-preview').innerText(), /5 段 · 16 小节/);
    assert.deepEqual(await arrangement.locator('.scene-name').allTextContents(), ['前奏', '主段', '留白', '回归', '收尾']);
  }
  await previewArrangement();
  assert.equal(await page.evaluate(() => UI.arrangementRows().length), 1);
  await arrangement.locator('.scene-preview').getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await arrangement.locator('.scene-column').count(), 1);
  await previewArrangement();
  await arrangement.getByRole('button', { name: '应用到真机' }).click();
  assert.equal(await page.evaluate(() => UI.arrangementRows().length), 5);
  await arrangement.getByRole('button', { name: '撤销编排改动' }).click();
  assert.equal(await arrangement.locator('.scene-column').count(), 1);
  await arrangement.getByRole('button', { name: '重做编排改动' }).click();
  assert.equal(await arrangement.locator('.scene-column').count(), 5);
  const firstKick = arrangement.getByRole('button', { name: /^前奏 KICK/ });
  await firstKick.click();
  await firstKick.press('Delete');
  assert.ok(await firstKick.evaluate(el => el.classList.contains('scene-muted')));
  await firstKick.click({ button: 'right' });
  await page.getByRole('menuitemradio', { name: 'A', exact: true }).click();
  assert.ok(await firstKick.evaluate(el => !el.classList.contains('scene-muted')));
  const length = arrangement.getByRole('spinbutton', { name: '第 1 段步数' });
  await length.focus();
  await length.fill('48');
  await page.keyboard.press('Tab');
  assert.equal(await arrangement.locator('.scene-column').first().locator('.scene-length-text').innerText(), '3 小节');
  await arrangement.getByRole('button', { name: '编辑第 2 段' }).click();
  assert.ok(await page.getByRole('menuitem', { name: '琴键静音' }).isVisible());
  await page.keyboard.press('Escape');
  await arrangement.getByText('播放设置', { exact: true }).click();
  await arrangement.getByRole('button', { name: '配器对比…' }).click();
  await page.getByRole('button', { name: 'B · 粗粝电子' }).click();
  assert.match(await page.locator('#paletteVoices').innerText(), /Analog Bullet Bass/);
  assert.equal(await page.getByRole('button', { name: '试听 B' }).isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#paletteComparison').isVisible(), false);
  await page.waitForFunction(() => document.activeElement.matches('.scene-play-settings summary'));
  await arrangement.getByText('播放设置', { exact: true }).click();
  await page.keyboard.press('Escape');
  assert.equal(await arrangement.locator('.scene-play-settings').getAttribute('open'), null);
  await page.evaluate(() => { ST.isDuplex = () => false; });
  await page.locator('#projectCheckpoint').click();
  await page.getByText('连接真机后可以暂存工程', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('Timeline selections use the native Song transport after rearranging sections', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.evaluate(() => {
    const project = ST.project();
    project.len[0][0] = project.len[0][1] = 16;
    project.drum[0][0] = { 4: 100 };
    project.drum[0][1] = { 1: 100 };
    project.drum[1][0] = { 6: 100 };
    project.drum[1][1] = { 3: 100 };
    const scene = (name, length, pattern) => ({
      name, length, flags: 0, patterns: Array.from({ length: 11 }, (_, track) => track <= 1 ? pattern : 0),
      muted: Array.from({ length: 11 }, (_, track) => track > 1)
    });
    return [scene('前奏', 32, 0), scene('主段', 16, 1)];
  }).then(rows => page.evaluate(simulateSongWrites, rows));
  await page.evaluate(() => {
    window.scheduledNotes = [];
    ST.noteOn = args => window.scheduledNotes.push(args);
    const project = ST.project();
    project.notes[7][0] = [{ step: 4, note: 60, vel: 48, gate: 240 }, { step: 4, note: 64, vel: 72, gate: 240 }];
    const playSong = ST.play, stop = ST.stop;
    ST.playSong = async args => {
      window.songPlay = args;
      return playSong({ _local: true });
    };
    ST.stop = () => stop({ _local: true });
    const mute = ST.mute;
    ST.mute = args => mute({ ...args, _local: true });
  });
  await page.locator('[data-tab=seq]').click();
  await page.locator('[data-workspace=arrangement]').click();
  const board = page.locator('.scene-board');
  const intro = board.getByRole('button', { name: '前奏', exact: true });
  const names = () => board.locator('.scene-name').allTextContents();
  await intro.click();
  assert.equal(await board.locator('.audition-selected').count(), 0);
  assert.equal(await intro.getAttribute('aria-pressed'), 'true');
  const mainColumn = board.locator('.scene-column').filter({ has: page.getByRole('button', { name: '主段', exact: true }) });
  const mainBounds = await mainColumn.boundingBox();
  await intro.dragTo(mainColumn, { targetPosition: { x: mainBounds.width - 12, y: 50 } });
  assert.deepEqual(await names(), ['主段', '前奏']);
  await page.waitForFunction(() => UI.arrangementRows()[0]?.name === '主段');
  assert.deepEqual(await page.evaluate(() => UI.arrangementRows().map(row => row.name)), ['主段', '前奏']);
  const firstBar = board.locator('.scene-bar').nth(0);
  const secondBar = board.locator('.scene-bar').nth(1);
  const first = await firstBar.boundingBox();
  const second = await secondBar.boundingBox();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.equal(await board.locator('.audition-selected').count(), 2);
  const full = page.getByRole('button', { name: '播放', exact: true });
  const stop = page.getByRole('button', { name: '停止播放', exact: true });
  const clear = page.getByRole('button', { name: '清除选区', exact: true });
  const repeat = page.getByRole('button', { name: '循环所在段落', exact: true });
  assert.equal(await repeat.isVisible(), false);
  await full.click();
  assert.deepEqual(await page.evaluate(() => window.songPlay), { scene: 0, loop: false });
  await stop.click();
  await clear.click();
  assert.equal(await clear.isVisible(), false);
  assert.equal(await board.locator('.audition-selected').count(), 0);

  await secondBar.click();
  assert.equal(await repeat.getAttribute('aria-pressed'), 'true');
  await full.click();
  assert.deepEqual(await page.evaluate(() => window.songPlay), { scene: 1, loop: true });
  await stop.click();
  await repeat.click();
  await full.click();
  assert.deepEqual(await page.evaluate(() => window.songPlay), { scene: 1, loop: false });
  assert.deepEqual(await page.evaluate(() => window.scheduledNotes), []);
  const hideTab = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  await hideTab();
  await full.waitFor();
  await page.evaluate(() => { ST.model.transportKnown = false; });
  await full.click();
  await page.getByText('连接并同步真机后可播放', { exact: true }).waitFor();
  await page.evaluate(() => { ST.model.transportKnown = true; });
  await page.evaluate(() => ST.play({ _local: true }));
  await hideTab();
  await stop.waitFor();
  await stop.click();
  await page.getByRole('button', { name: '撤销编排改动' }).click();
  assert.deepEqual(await names(), ['前奏', '主段']);
  await intro.press('Alt+ArrowRight');
  assert.deepEqual(await names(), ['主段', '前奏']);
  await page.locator('[data-workspace=sequence]').click();
  const drumStep = page.getByRole('button', { name: 'KICK 第 5 格', exact: true });
  const synthStep = page.getByRole('button', { name: 'SYNTH 1 第 5 格', exact: true });
  assert.equal(await drumStep.locator('.v').evaluate(el => el.style.width), '79%');
  assert.equal(await synthStep.locator('.v').evaluate(el => el.style.width), '57%');
  assert.equal(await synthStep.getAttribute('aria-description'), '最高力度 72');
  const tracks = page.locator('.audition-tools:visible .audition-tracks');
  const menu = tracks.locator('.audition-track-menu');
  const kick = menu.getByRole('checkbox', { name: 'KICK', exact: true });
  const silence = menu.getByRole('button', { name: '清除全部', exact: true });
  await page.evaluate(() => { ST.model.tracks[2].muted = true; });
  await tracks.locator('summary').click();
  await silence.click();
  await kick.check();
  const mutes = page.locator('#grid button.ms.m');
  assert.equal(await mutes.nth(0).getAttribute('aria-pressed'), 'false');
  assert.equal(await mutes.nth(1).getAttribute('aria-pressed'), 'true');
  await mutes.nth(1).click();
  assert.equal(await menu.isVisible(), false);
  await tracks.locator('summary').click();
  assert.equal(await menu.getByRole('checkbox', { name: 'SNARE', exact: true }).isChecked(), true);
  assert.equal(await mutes.nth(1).getAttribute('aria-pressed'), 'false');
  await silence.click();
  assert.equal(await mutes.nth(0).getAttribute('aria-pressed'), 'true');
  await menu.getByRole('button', { name: '恢复全部', exact: true }).click();
  assert.equal(await mutes.nth(0).getAttribute('aria-pressed'), 'false');
  assert.equal(await mutes.nth(2).getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => ST.model.tracks[1].muted), false);
  await page.reload();
  const song = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-song')));
  await page.evaluate(simulateSongWrites, song);
  await page.locator('[data-tab=seq]').click();
  await page.locator('[data-workspace=arrangement]').click();
  assert.deepEqual(await names(), ['主段', '前奏']);
});

test('Arrangement clips select, replace, open the exact Pattern and undo removal', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 840 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'studio.test') return route.abort();
    if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.evaluate(() => {
    const project = ST.project();
    project.drum[4][0] = { 1: 100 };
    project.drum[4][5] = { 6: 90 };
    return Array.from({ length: 9 }, (_, index) => ({
      name: index === 8 ? '收尾' : '', length: 128, flags: 0, patterns: Array(11).fill(0),
      muted: Array(11).fill(false)
    }));
  }).then(rows => page.evaluate(simulateSongWrites, rows));
  await page.locator('[data-tab=seq]').click();
  const arrangementTab = page.locator('[data-workspace=arrangement]');
  await arrangementTab.click();
  const arrangement = page.locator('#arrangement');
  const scroller = arrangement.locator('.scene-scroll');
  const scrollLeft = () => scroller.evaluate(el => el.scrollLeft);
  const ending = arrangement.getByRole('button', { name: /^收尾 HAT 2 · / });
  await ending.click();
  assert.equal(await ending.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('menu').count(), 0);
  assert.equal(await page.evaluate(() => UI.arrangementRows()[8].patterns[4]), 0);
  const position = await scrollLeft();
  assert.ok(position > 0);

  await ending.click({ button: 'right' });
  const letters = page.getByRole('group', { name: '更换 Pattern' }).getByRole('menuitemradio');
  assert.deepEqual(await letters.allTextContents(), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.equal(await letters.first().getAttribute('aria-checked'), 'true');
  const bounds = await letters.evaluateAll(items => items.map(item => {
    const { x, y } = item.getBoundingClientRect();
    return { x, y };
  }));
  assert.ok(bounds.every(({ x, y }, i) => y === bounds[0].y && (i === 0 || x > bounds[i - 1].x)));
  await letters.last().click();
  await page.getByRole('button', { name: '收尾 HAT 2 · Pattern F', exact: true }).waitFor();

  const cursor = page.locator('#grid [data-track="4"][data-step="0"]');
  await ending.dblclick();
  await cursor.waitFor();
  assert.equal(await cursor.getAttribute('aria-current'), 'true');
  assert.equal(await page.getByRole('button', { name: 'HAT 2 Pattern', exact: true }).textContent(), 'F');
  assert.ok(await page.locator('#grid [data-track="4"][data-step="6"]').evaluate(el => el.classList.contains('on')));
  await arrangementTab.click();
  assert.equal(await scrollLeft(), position);
  assert.equal(await ending.getAttribute('aria-pressed'), 'true');
  await ending.press('Enter');
  await cursor.waitFor();
  assert.equal(await cursor.evaluate(el => el === document.activeElement), true);
  await arrangementTab.click();

  await ending.press('Delete');
  await page.getByRole('button', { name: '收尾 HAT 2 · 空', exact: true }).waitFor();
  const result = await page.evaluate(() => ({
    scenes: UI.arrangementRows().length,
    firstMuted: UI.arrangementRows()[0].muted[4],
    endingMuted: UI.arrangementRows()[8].muted[4],
    pattern: ST.project().drum[4][5]
  }));
  assert.deepEqual(result, { scenes: 9, firstMuted: false, endingMuted: true, pattern: { 6: 90 } });
  await arrangement.getByRole('button', { name: '撤销编排改动' }).click();
  await page.getByRole('button', { name: '收尾 HAT 2 · Pattern F', exact: true }).waitFor();
  assert.equal(await ending.getAttribute('aria-pressed'), 'true');
});

test('Beginner lessons keep the diagrams, listening comparisons and song in step', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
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
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      if (destination === this.context.destination) {
        window.lessonAnalyser = this.context.createAnalyser();
        connect.call(this, window.lessonAnalyser);
      }
      return connect.call(this, destination, ...args);
    };
  });
  await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
  await page.locator('[data-tab=machine]').click();
  await page.evaluate(() => {
    const play = UI.lessonAudio.play;
    UI.lessonAudio.play = (sections, options) => {
      window.lessonPlayback = { sections, options };
      return play(sections, options);
    };
  });
  const listen = page.locator('#lessonListen');
  const compare = page.locator('#lessonCompare');
  const demo = page.locator('#lessonListenSong');
  await demo.click();
  await page.locator('[data-example-scene].on').first().waitFor();
  await page.waitForFunction(() => {
    const samples = new Float32Array(lessonAnalyser.fftSize);
    lessonAnalyser.getFloatTimeDomainData(samples);
    return samples.some(sample => Math.abs(sample) > .02);
  });
  const song = await page.evaluate(() => lessonPlayback.sections);
  assert.deepEqual(song.map(scene => [scene.title, scene.length]), [
    ['引子', 32], ['主段', 32], ['变化', 32], ['留白', 16], ['回归', 32], ['尾声', 16],
  ]);
  assert.deepEqual(song.at(-1).rows.map(row => row.track), [8, 9]);
  assert.equal(song.at(-1).rows.at(-1).notes.at(-1).note, 69);
  assert.ok(song[2].details.some(([track, step, field]) => track === 5 && step === 31 && field === 'substep'));
  assert.deepEqual(song[3].details, []);
  await demo.click();
  assert.equal(await demo.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('[data-example-scene]').count(), 0);

  const stages = page.locator('.lesson-action-nav button');
  assert.equal(await listen.textContent(), '听一下底鼓');
  await listen.click();
  await page.locator('[data-preview-step="0"].ph').waitFor();
  assert.equal(await page.locator('.lesson-example-steps .on').count(), 1);
  await stages.nth(3).click();
  assert.equal(await page.locator('.lesson-example-steps').count(), 0);
  await listen.click();
  await page.locator('.lesson-example-steps .on').last().waitFor();
  assert.deepEqual(await page.evaluate(() => lessonPlayback.sections[0].rows[0].hits.map(hit => hit.step)), [0, 8]);
  await compare.click();
  await page.waitForFunction(() => document.querySelector('#lessonCompare').getAttribute('aria-pressed') === 'true');
  assert.deepEqual(await page.evaluate(() => lessonPlayback.sections[0].rows[0].hits.map(hit => hit.step)), [0, 6, 8, 10]);
  await page.locator('#stepper').getByRole('button', { name: '给音乐做变化', exact: true }).click();
  assert.equal(await listen.textContent(), '听原版');
  await listen.click();
  await page.locator('.lesson-example-steps').waitFor();
  const original = await page.evaluate(() => lessonPlayback.sections[0].rows[0]);
  await compare.click();
  await page.waitForFunction(() => document.querySelector('#lessonCompare').getAttribute('aria-pressed') === 'true');
  const variation = await page.evaluate(() => lessonPlayback.sections[0].rows[0]);
  assert.deepEqual(variation.hits.slice(0, -1), original.hits);
  assert.deepEqual(variation.hits.at(-1), { step: 14, vel: 84 });
  await page.locator('#stepper').getByRole('button', { name: '做鼓点', exact: true }).click();

  const walk = await page.evaluate(() => {
    const entries = UI.lessonScore.chapters.flatMap(chapter => chapter.steps.map(step => UI.lessonWalkthrough[step.id]));
    let visited = 0;
    for (const [index, actions] of entries.entries()) {
      for (let i = 0; i < actions.length; i++) {
        document.querySelectorAll('.lesson-action-nav button')[i].click();
        const svg = document.querySelector('#lessonDiagram').shadowRoot.querySelector('svg');
        if (document.querySelector('.lesson-action-text').textContent !== actions[i].action ||
            document.querySelector('#lessonOutcome').textContent !== actions[i].expect ||
            actions[i].controls.some(id => !svg.querySelector('#hw-' + id))) return { index, i };
        if (actions[i].preview?.steps) {
          const preview = actions[i].preview, page = preview.page ?? Math.floor((preview.steps[0] - 1) / 16);
          if (preview.steps.filter(s => Math.floor((s - 1) / 16) === page)
            .some(s => svg.querySelector('#hw-pad' + ((s - 1) % 16))?.dataset.lamp !== preview.lamp)) return { index, i };
        }
        visited++;
      }
      if (index < entries.length - 1) document.querySelector('#lessonNext').click();
    }
    return visited;
  });
  assert.equal(walk, 97);

  await page.locator('#stepper').getByRole('button', { name: '加低音和旋律', exact: true }).click();
  await listen.click();
  await page.waitForFunction(() => document.querySelector('#lessonListen').getAttribute('aria-pressed') === 'true');
  const short = await page.evaluate(() => lessonPlayback.sections[0].rows);
  await compare.click();
  await page.waitForFunction(() => document.querySelector('#lessonCompare').getAttribute('aria-pressed') === 'true');
  const long = await page.evaluate(() => lessonPlayback.sections[0].rows);
  assert.deepEqual(short.map(row => row.track), [0, 7]);
  assert.deepEqual(short[0], long[0]);
  assert.deepEqual(short[1].notes.map(note => note.gate), [480, 180, 360, 240]);
  assert.deepEqual(long[1].notes.map(note => note.gate), [720, 240, 600, 360]);
  assert.deepEqual(short[1].notes.map(({gate, ...event}) => event), long[1].notes.map(({gate, ...event}) => event));

  await page.locator('#stepper').getByRole('button', { name: '调声音和收尾', exact: true }).click();
  for (let i = 0; i < 2; i++) await page.locator('#lessonNext').click();
  await listen.click();
  await page.waitForFunction(() => !document.querySelector('#lessonHighPass').disabled);
  await page.locator('#lessonHighPass').click();
  assert.equal(await page.locator('#lessonHighPass').getAttribute('aria-pressed'), 'true');
  await compare.click();
  await page.waitForFunction(() => document.querySelector('#lessonCompare').getAttribute('aria-pressed') === 'true');
  assert.equal(await page.evaluate(() => lessonPlayback.options.fx), false);
  assert.equal(await page.locator('#lessonHighPass').getAttribute('aria-pressed'), 'false');

  await page.locator('#stepper').getByRole('button', { name: '给音乐做变化', exact: true }).click();
  await page.locator('#lessonNext').click();
  await page.locator('#lessonApply').click();
  await page.waitForFunction(() => ST.project().notes[9][1].length === 8 && ST.project().drumDetails[5][1][31]?.pitchLock === 71);
  assert.equal(await page.evaluate(() => ST.project().len[9][1]), 32);
  await page.locator('#stepper').getByRole('button', { name: '排成一首歌', exact: true }).click();
  await page.evaluate(simulateSongWrites);
  await page.getByRole('button', { name: '预览课程编排' }).click();
  await page.getByRole('button', { name: '应用到真机' }).click();
  await page.waitForFunction(() => ST.syncTestSong.length > 0);
  const rows = await page.evaluate(() => ST.syncTestSong);
  assert.deepEqual(rows.map(row => [row.patterns[0], row.length]), song.map(scene => [scene.p, scene.length]));
  assert.deepEqual(rows.at(-1).muted.map((isMuted, track) => isMuted ? -1 : track).filter(track => track >= 0), [8, 9]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-tab=machine]').click();
  await page.locator('#stepper').getByRole('button', { name: '做鼓点', exact: true }).click();
  const guide = await page.locator('#learnMachine').boundingBox();
  await page.getByRole('button', { name: '选练习工程', exact: true }).click();
  const reference = page.locator('#lessonReference');
  await reference.locator('.ref-row[open] .ref-diagram svg').waitFor();
  assert.match(await reference.locator('.ref-row[open] .ref-result').textContent(), /第 1 格/);
  await reference.getByRole('searchbox').fill('复制整段 Pattern');
  await reference.getByText('复制整段 Pattern', {exact:true}).click();
  await reference.getByRole('button', { name: '到课程里练', exact: true }).click();
  assert.equal(await reference.isVisible(), false);
  assert.equal(await page.locator('#lessonInstructionTitle').textContent(), '给底鼓做个变化');
  assert.match(await page.locator('.lesson-action-text').textContent(), /同时按住 KICK 和左侧 PAGE/);
  await page.reload();
  await page.locator('[data-tab=machine]').click();
  assert.equal(await page.locator('#lessonInstructionTitle').textContent(), '给底鼓做个变化');
  assert.match(await page.locator('.lesson-action-text').textContent(), /同时按住 KICK 和左侧 PAGE/);
  assert.ok(guide.width <= 390);
  assert.deepEqual(errors, []);
});

test('Song playback keeps the panel, arrangement, sequence and piano roll in sync over USB and Bluetooth MIDI', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  for (const [port, name] of [['usb', 'SEQTRAK'], ['bluetooth', 'SEQTRAK_Test蓝牙']]) {
    const page = await browser.newPage({ reducedMotion: 'no-preference' });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'studio.test') return route.abort();
      if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
      if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
    });
    await page.addInitScript(name => {
      const input = { id: 'in', name, state: 'connected' };
      const params = new Map([
        ['1,16,1', 0], ['1,16,47', 0], ['1,16,23', 0], ['1,16,32', 0],
        ['113,80,0', 1], ['113,16,4', 3], ['113,16,6', 0], ['113,16,7', 1]
      ]);
      window.songTransportWrites = [];
      window.respondToSongTransport = false;
      const output = { id: 'out', name, state: 'connected', send(data) {
        if (data[0] !== 0xf0) return;
        const address = data.slice(6, 9), key = address.join();
        if (params.has(key)) {
          if (!window.respondToSongTransport) return;
          if (data[2] === 0x10) {
            params.set(key, data[9]);
            songTransportWrites.push([key, data[9]]);
          } else if (data[2] !== 0x30) return;
          queueMicrotask(() => reportSong(address, params.get(key)));
          return;
        }
        if (data[2] !== 0x30 || data[6] !== 0x71 || data[7] !== 0x40) return;
        const row = Array(data[8] < 5 ? 33 : 0).fill(0);
        if (data[8] === 0) row[1] = 64;
        if (data[8] === 1) { row[1] = 64; row[2] = row[2 + 7] = 1; }
        if (data[8] === 2) { row[1] = 16; row[2 + 7] = 1; }
        if (data[8] === 3) { row[1] = 48; row[2] = 1; row[2 + 7] = 5; }
        queueMicrotask(() => reportSong(address, ...row));
      } };
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({
        inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]])
      }) });
      window.reportSong = (address, ...values) => input.onmidimessage({
        data: [0xf0, 0x43, 0x10, 0x7f, 0x1c, 0x0c, ...address, ...values, 0xf7]
      });
      window.reportRealtime = (status, count = 1) => {
        for (let i = 0; i < count; i++) input.onmidimessage({ data: [status] });
      };
    }, name);
    await page.goto('http://studio.test/seqtrak-studio.html?nomidi');
    await page.locator('[data-tab=machine]').click();
    assert.equal(await page.evaluate(async () => {
      // This fixture supplies Pattern content and MIDI Song rows separately.
      ST.readProjectSynth = async () => ({});
      await ST.connect();
      reportSong([1, 0x10, 0x15], 6);
      reportSong([1, 0x10, 0x27], 7);
      reportSong([0x30, 0x57, 0x0f], 0);
      reportSong([1, 0x10, 0x27], 0);
      reportSong([1, 0x10, 0x17], 2);
      reportSong([0x71, 0x50, 0], 0);
      reportSong([0x71, 0x10, 4], 2);
      reportSong([1, 0x10, 0x20], 0);
      reportSong([1, 0x10, 2], 100);
      return ST.midiInputPort();
    }), port);
    const machine = page.locator('#machine');
    await machine.locator('#hw-pad1[data-lamp="scene"]').waitFor();
    await page.locator('#deviceBattery:visible').waitFor();
    assert.equal(await page.locator('#deviceBattery').textContent(), '电量 100%');
    await page.evaluate(() => reportSong([1, 0x10, 0x20], 1));
    const kick = machine.locator('#led-0-2');
    const synth = machine.locator('#led-7-0');
    const scene = machine.locator('#hw-pad2');
    const frames = target => target.evaluate(node => {
      const animation = node.getAnimations()[0];
      animation.pause();
      animation.currentTime = 0;
      const lit = getComputedStyle(node).fill;
      animation.currentTime = 390;
      return [lit, getComputedStyle(node).fill];
    });
    // Pattern C is the bottom light, regardless of the current scene number.
    await page.evaluate(() => reportSong([0x30, 0x50, 0x0f], 2));
    await machine.locator('#led-0-2.focused').waitFor();
    await machine.locator('#hw-pad2.scene-playing').waitFor();
    assert.deepEqual(await frames(kick), ['rgb(255, 210, 26)', 'rgb(178, 181, 186)']);
    const [purple, dark] = await frames(scene.locator('.kdash'));
    assert.notEqual(purple, dark);
    assert.equal(dark, 'rgb(108, 112, 118)');
    assert.deepEqual(await synth.evaluate(node => [node.style.fill, node.getAnimations().length]), ['rgb(255, 210, 26)', 0]);

    await page.waitForFunction(() => ST.project().song?.length === 5);
    await page.evaluate(() => {
      const project = ST.project();
      project.drumLoaded = project.synthLoaded = true;
      ST.hasPatternContent = track => ST.isDrum(track) ? project.drumLoaded : project.synthLoaded;
      project.drum[0][0] = { 0: 100 };
      project.drum[0][1] = { 3: 100 };
      project.len[0][1] = 24;
      project.len[7][5] = 32;
      project.notes[7][1] = [{ step: 0, note: 60, vel: 100, gate: 120 }];
      project.notes[7][5] = [{ step: 6, note: 67, vel: 100, gate: 120 }];
      reportRealtime(0xfa);
      reportRealtime(0xf8, 6 * 14);
    });
    await page.locator('[data-tab=seq]').click();
    await page.locator('[data-workspace=arrangement]').click();
    await page.locator('.scene-column[data-scene-column="2"].playing-scene').waitFor();
    await page.locator('[data-workspace=sequence]').click();
    const grid = page.locator('#grid');
    const step = (track, n) => grid.locator(`.cell[data-track="${track}"][data-step="${n}"]`);
    const pattern = track => grid.getByRole('button', { name: track + ' Pattern', exact: true });
    assert.equal(await pattern('KICK').textContent(), 'A');
    assert.equal(await pattern('SYNTH 1').textContent(), 'B');
    await step(7, 0).click();
    await page.locator('#proll .prtitle').filter({ hasText: 'SYNTH 1 · B' }).waitFor();
    assert.match(await page.locator('#proll .prn').getAttribute('title'), /C3/);
    await page.evaluate(() => {
      reportSong([0x71, 0x10, 5], 3);
      reportRealtime(0xf8, 24);
    });
    assert.equal(await pattern('KICK').textContent(), 'A');
    await page.evaluate(() => {
      // Polling returns the new section two steps after the actual boundary.
      reportSong([0x71, 0x10, 4], 3);
      reportRealtime(0xf8, 6);
    });
    await page.locator('#proll .prtitle').filter({ hasText: 'SYNTH 1 · F' }).waitFor();
    assert.match(await page.locator('#proll .prn').getAttribute('title'), /G3/);
    assert.equal(await pattern('KICK').textContent(), 'B');
    assert.equal(await step(0, 0).evaluate(node => node.classList.contains('on')), false);
    await step(0, 3).and(grid.locator('.cell.on.ph')).waitFor();
    assert.equal(await step(7, 6).evaluate(node => node.classList.contains('on')), true);
    assert.equal(await step(7, 3).evaluate(node => node.classList.contains('ph')), true);
    assert.equal(await page.evaluate(() => Math.abs(parseFloat(document.querySelector('.prph').style.left) -
      3 * UI.pianoRoll.timeline().stepWidth) < 0.01), true);
    // The scene is authoritative even while the individual track reports the old selection.
    await page.evaluate(() => reportSong([0x30, 0x50, 0x0f], 2));
    await step(0, 3).click();
    await page.locator('#detail .step-heading').filter({ hasText: 'B · 第 4 格' }).waitFor();
    assert.deepEqual(await page.evaluate(() => [ST.model.tracks[0].pattern, ST.project().drum[0][1]]), [2, { 3: 100 }]);
    await page.locator('[data-tab=machine]').click();
    await machine.locator('#hw-pad3.scene-playing').waitFor();
    assert.equal(await scene.evaluate(node => node.classList.contains('scene-playing')), false);
    await page.evaluate(() => reportSong([0x71, 0x10, 7], 1));
    await machine.locator('#hw-pad3[data-lamp="scene-hold"]').waitFor();
    assert.equal(await machine.locator('.scene-playing').count(), 0);

    await page.evaluate(() => reportSong([1, 0x10, 0x20], 0));
    await machine.locator('#hw-pad3[data-lamp="scene-current"]').waitFor();
    assert.equal(await machine.locator('.scene-playing').count(), 0);
    assert.equal(await machine.locator('#led-0-2.focused').count(), 1);
    await page.locator('[data-tab=seq]').click();
    assert.equal(await pattern('KICK').textContent(), 'C');
    assert.equal(await pattern('KICK').isEnabled(), true);

    // The same global Play button starts the Song while the sequence is visible,
    // even if the instrument was last left in Pattern mode with a scene loop set.
    await page.evaluate(() => {
      reportSong([1, 0x10, 0x17], 0);
      reportSong([0x71, 0x50, 0], 1);
      ST.project().song = null;
      window.respondToSongTransport = true;
    });
    const play = page.getByRole('button', { name: '播放', exact: true });
    await play.click();
    await page.getByText('正在播放 · 第 1 段', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => songTransportWrites.slice(0, 5)), [
      ['1,16,23', 2], ['113,80,0', 0], ['113,16,7', 0], ['113,16,4', 0], ['1,16,32', 1]
    ]);
    const repeatSong = page.locator('#auditionTransport').getByRole('button', { name: '循环整曲', exact: true });
    assert.equal(await repeatSong.isVisible(), true);
    assert.equal(await repeatSong.getAttribute('aria-pressed'), 'false');
    await repeatSong.click();
    await page.waitForFunction(() => ST.model.songPlayMode === 1);
    assert.equal(await repeatSong.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.evaluate(() => songTransportWrites.at(-1)), ['113,16,6', 1]);
    assert.equal(await page.evaluate(() => ST.model.sceneLoop), false);
    await page.evaluate(() => {
      reportRealtime(0xf8, 64 * 6);
      reportSong([0x71, 0x10, 4], 1);
      window.respondToSongTransport = false;
    });
    await page.getByText('正在播放 · 第 2 段', { exact: true }).waitFor();
    assert.equal(await pattern('SYNTH 1').textContent(), 'B');
    await page.close();
  }
});

test('Wi-Fi setup remembers the last ten successful networks across a restart', async t => {
  const os = require('node:os');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'seqtrak-wifi-test-'));
  let context;
  t.after(async () => {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  });
  let nearbyNetworks = [];
  async function start() {
    context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true });
    const page = context.pages()[0];
    const html = fs.readFileSync(path.join(__dirname, '../seqtrak-studio.html'), 'utf8')
      .replace('</head>', '<meta name="seqtrak-local-wifi" content="discover"><meta name="seqtrak-local-wifi-scan"></head>');
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'studio.test') return route.abort();
      if (url.pathname === '/seqtrak-studio.html') return route.fulfill({ body: html, contentType: 'text/html' });
      if (url.pathname === '/devices/wifi/scan') return route.fulfill({ json: { state: 'ok', networks: nearbyNetworks } });
      if (url.pathname === '/wifi/status') return route.fulfill({ status: 204 });
      if (url.pathname === '/mcp/bridge-client.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
      if (url.pathname === '/preview/factory/catalog') return route.fulfill({ json: { entries: [] } });
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
    });
    await page.goto('https://studio.test/seqtrak-studio.html?nomidi');
    await page.evaluate(() => {
      ST.configureWifi = async (network, password) => {
        window.testJoin = { network, password };
        if (window.failJoin) throw new Error('模拟入网失败');
        return { network, radioOn: true, address: '192.168.1.11' };
      };
    });
    return page;
  }
  let page = await start();
  async function open() {
    await page.evaluate(() => UI.openWifiSetup());
    await page.waitForFunction(() => !document.getElementById('wifiRescan').disabled);
  }
  async function submit() {
    await page.locator('#wifiSetupSubmit').click();
    await page.locator('#wifiSetupDialog').waitFor({ state: 'hidden' });
  }

  await open();
  await page.locator('#wifiSetupName').fill('Studio');
  await page.locator('#wifiSetupKey').fill('first-password');
  await submit();
  await page.evaluate(async () => {
    for (let i = 1; i <= 9; i++) await SeqtrakWifiProfiles.remember('Test-' + i, 'fixture-password');
  });
  await context.close();
  nearbyNetworks = [{ name: 'Studio', current: true, rssi: -48 }, { name: '测试网络', current: false, rssi: -67 }];
  page = await start();
  await open();
  assert.equal(await page.locator('#wifiNearbyNetwork input:checked').inputValue(), 'Studio');
  assert.equal(await page.locator('#wifiNearbyNetwork input[value="Studio"]').count(), 1);
  assert.equal(await page.locator('#wifiSetupKey').inputValue(), '');
  await submit();
  assert.deepEqual(await page.evaluate(() => testJoin), { network: 'Studio', password: 'first-password' });
  await open();
  const chinese = page.getByRole('radio', { name: /测试网络/ });
  await chinese.check();
  assert.equal(await page.locator('#wifiSetupSubmit').isDisabled(), true);
  assert.equal(await page.locator('#wifiSetupKey').isVisible(), false);
  assert.equal(await page.getByTitle('Mac 测得 -67 dBm').locator('.lit').count(), 2);
  await page.locator('#wifiNearbyNetwork input[value="Studio"]').check();
  assert.equal(await page.locator('#wifiSetupKey').isVisible(), false);
  await page.getByRole('button', { name: '修改密码' }).click();
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'wrong-password');
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.locator('#wifiSetupKey').inputValue(), 'wrong-password');
  assert.equal(await page.evaluate(() => document.activeElement.id === 'wifiSetupKey'), false);
  await page.evaluate(() => { window.failJoin = true; });
  await page.locator('#wifiSetupSubmit').click();
  await page.waitForFunction(() => window.testJoin.password === 'wrong-password' && !document.getElementById('wifiSetupSubmit').disabled);
  assert.equal(await page.evaluate(() => SeqtrakWifiProfiles.password('Studio')), 'first-password');
  await page.evaluate(() => { window.failJoin = false; });
  await page.locator('#wifiSetupKey').fill('updated-password');
  await submit();
  await open();
  await page.getByRole('radio', { name: '其他网络…' }).check();
  await page.locator('#wifiSetupName').fill('Newest');
  await page.locator('#wifiSetupKey').fill('new-network-password');
  await submit();
  nearbyNetworks = [];
  await open();
  assert.equal(await page.locator('#wifiNearbyNetwork input:checked').inputValue(), 'Newest');
  assert.equal(await page.locator('#wifiNearbyNetwork input:not([value=""])').count(), 10);
  assert.equal(await page.locator('#wifiNearbyNetwork input[value="Test-1"]').count(), 0);
  await page.locator('#wifiNearbyNetwork input[value="Studio"]').check();
  await submit();
  assert.deepEqual(await page.evaluate(() => testJoin), { network: 'Studio', password: 'updated-password' });
});
