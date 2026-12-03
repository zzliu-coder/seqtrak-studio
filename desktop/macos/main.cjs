const { app, BrowserWindow, Menu, dialog, session, shell, utilityProcess } = require('electron');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { repository, port, bridgePort } = require('./studio-location.json');

const name = 'SEQTRAK Studio';
const origin = 'http://127.0.0.1:' + port;
const bridgeContract = require(join(repository, 'mcp', 'bridge-contract.cjs'));
let boundPort;
const serviceEntry = join(repository, 'mcp', 'seqtrak-mcp.js');
const relayEntry = join(repository, 'tools', 'studio-desktop-relay.cjs');
let server;
let relay;
let bridgeStart;
let bridgeWatch;
let studioWindow;

app.setName(name);

function openExternal(url) {
  if (['https:', 'http:'].includes(new URL(url).protocol)) void shell.openExternal(url);
}

async function bridgeAvailable() {
  const response = await fetch('http://127.0.0.1:' + boundPort + '/status', {
    redirect: 'manual', signal: AbortSignal.timeout(1000)
  }).catch(error => {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    throw error;
  });
  if (!response) return false;
  const status = response.ok && await response.json().catch(() => null);
  if (status?.server !== 'seqtrak-mcp') throw new Error('端口 ' + boundPort + ' 已被其他程序占用。');
  if (!bridgeContract.compatible(status, bridgePort, boundPort)) throw new Error('SEQTRAK 桥接配置或版本已变化，请重新打开 Studio');
  return true;
}

function ensureBridge() {
  bridgeStart ??= (async () => {
    if (await bridgeAvailable()) return;
    if (!server) {
      server = utilityProcess.fork(serviceEntry, ['--bridge-only'], {
        cwd: repository,
        env: { ...process.env, SEQTRAK_PORT: String(bridgePort), SEQTRAK_BIND_PORT: String(boundPort) },
        stdio: 'inherit',
        serviceName: name + ' MCP'
      });
      server.once('exit', () => { server = undefined; });
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      await delay(250);
      if (await bridgeAvailable()) return;
      if (!server) break;
    }
    throw new Error('无法启动 SEQTRAK 的本机 MCP 服务。');
  })().finally(() => { bridgeStart = undefined; });
  return bridgeStart;
}

async function openStudio() {
  if (!existsSync(serviceEntry) || !existsSync(relayEntry)) {
    throw new Error('找不到 Studio 源码。请用安装脚本指定当前源码目录后重新安装。');
  }
  boundPort = await bridgeContract.selectPort(bridgePort);
  await ensureBridge();
  relay = require(relayEntry)(origin, 'http://127.0.0.1:' + boundPort);
  await new Promise((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(port, '127.0.0.1', resolve);
  });

  const localSession = session.defaultSession;
  const isDevicePermission = permission => permission === 'midi' || permission === 'midiSysex';
  localSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    contents === studioWindow?.webContents && requestingOrigin === origin &&
    details.isMainFrame && isDevicePermission(permission)
  );
  localSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(contents === studioWindow?.webContents && details.isMainFrame &&
      isDevicePermission(permission) && new URL(details.requestingUrl || contents.getURL()).origin === origin)
  );
  localSession.webRequest.onBeforeRequest({ urls: ['http://127.0.0.1/*'] }, (details, callback) =>
    callback({ cancel: new URL(details.url).origin !== origin })
  );

  studioWindow = new BrowserWindow({
    title: name, width: 1440, height: 940, minWidth: 760, minHeight: 560,
    backgroundColor: '#c7cacf', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  studioWindow.once('ready-to-show', () => studioWindow?.show());
  studioWindow.on('closed', () => { studioWindow = undefined; });
  studioWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  studioWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === origin) return;
    event.preventDefault();
    openExternal(url);
  });
  await studioWindow.loadURL(origin + '/studio/');
  bridgeWatch = setInterval(() => ensureBridge().catch(error => console.warn(error.message)), 3000);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (studioWindow?.isMinimized()) studioWindow.restore();
    studioWindow?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    clearInterval(bridgeWatch);
    relay?.close();
    server?.kill();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }] },
      { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: '显示', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
      { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'close' }] }
    ]));
    return openStudio();
  }).catch(error => {
    dialog.showErrorBox(name, error.message);
    app.quit();
  });
}
