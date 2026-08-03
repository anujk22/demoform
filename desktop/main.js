const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow } = require('electron');

const repositoryRoot = path.resolve(__dirname, '..');
const children = new Set();
let shutdownStarted = false;

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function sidecarRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'demoform-sidecar')
    : path.join(repositoryRoot, 'packaging', 'dist', 'demoform-sidecar');
}

function runtimeEnvironment(launchId, launchToken) {
  const userData = app.getPath('userData');
  const internalRoot = path.join(sidecarRoot(), '_internal');
  const directories = {
    data: path.join(userData, 'db'),
    objects: path.join(userData, 'objects'),
    temp: path.join(userData, 'tmp', launchId),
    logs: app.getPath('logs'),
    bootstrap: path.join(userData, 'bootstrap'),
  };
  Object.values(directories).forEach((directory) => fs.mkdirSync(directory, { recursive: true }));
  return {
    ...process.env,
    APP_ENV: 'production',
    RUNTIME_MODE: 'demo',
    DEMO_MODE: 'true',
    PACKAGED_MODE: 'true',
    USE_LOCAL_STORAGE: 'true',
    MAX_EXTERNAL_SPEND_USD: '0',
    API_HOST: '127.0.0.1',
    API_PORT: '0',
    SQLITE_PATH: path.join(directories.data, 'demoform.sqlite3'),
    LOCAL_STORAGE_PATH: directories.objects,
    TEMP_ROOT: directories.temp,
    LOG_ROOT: directories.logs,
    BOOTSTRAP_ROOT: directories.bootstrap,
    FRONTEND_DIST_PATH: path.join(internalRoot, 'frontend', 'dist'),
    MUSIC_PATH: path.join(internalRoot, 'backend', 'assets', 'music.mp3'),
    FFMPEG_BIN: path.join(internalRoot, 'bin', 'ffmpeg'),
    FFPROBE_BIN: path.join(internalRoot, 'bin', 'ffprobe'),
    LAUNCH_ID: launchId,
    LAUNCH_TOKEN: launchToken,
  };
}

function launchSidecar(command, environment, logName) {
  const executable = path.join(sidecarRoot(), 'demoform-sidecar');
  if (!fs.existsSync(executable)) {
    throw new Error(`Sidecar is missing: ${executable}. Run make sidecar first.`);
  }
  const logPath = path.join(environment.LOG_ROOT, logName);
  const log = fs.openSync(logPath, 'a');
  const child = spawn(executable, [command, ...(command === 'api' ? ['--port', '0'] : [])], {
    env: environment,
    stdio: ['ignore', log, log],
  });
  fs.closeSync(log);
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

async function waitForBootstrap(filePath, apiProcess) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (apiProcess.exitCode !== null) throw new Error('Backend exited before startup completed.');
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    await delay(100);
  }
  throw new Error('Timed out waiting for the backend bootstrap file.');
}

async function waitForHealth(port, apiProcess) {
  const deadline = Date.now() + 15_000;
  const url = `http://127.0.0.1:${port}/api/health`;
  while (Date.now() < deadline) {
    if (apiProcess.exitCode !== null) throw new Error('Backend exited before it became healthy.');
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The server socket can exist briefly before Uvicorn accepts requests.
    }
    await delay(100);
  }
  throw new Error('Timed out waiting for backend health.');
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function stopSidecars() {
  await Promise.all([...children].map(stopChild));
}

async function launch() {
  const launchId = randomUUID();
  const launchToken = randomBytes(32).toString('base64url');
  const environment = runtimeEnvironment(launchId, launchToken);
  const bootstrapPath = path.join(environment.BOOTSTRAP_ROOT, `${launchId}.json`);
  const apiProcess = launchSidecar('api', environment, 'api.log');
  const bootstrap = await waitForBootstrap(bootstrapPath, apiProcess);
  await waitForHealth(bootstrap.port, apiProcess);
  launchSidecar('worker', environment, 'worker.log');

  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#080808',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const origin = `http://127.0.0.1:${bootstrap.port}`;
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await window.loadURL(`${origin}/?bootstrap=${encodeURIComponent(launchToken)}`);
  await window.webContents.insertCSS(`
    body { padding-top: 32px; }
    body::before {
      -webkit-app-region: drag;
      background: var(--bg);
      content: '';
      height: 32px;
      left: 0;
      position: fixed;
      right: 0;
      top: 0;
      z-index: 2147483647;
    }
  `);
  window.show();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(launch).catch(async (error) => {
    console.error(error);
    await stopSidecars();
    app.exit(1);
  });
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (shutdownStarted || children.size === 0) return;
  event.preventDefault();
  shutdownStarted = true;
  stopSidecars().finally(() => app.quit());
});
