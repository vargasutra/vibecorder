'use strict';

const { app, BrowserWindow, ipcMain, screen, desktopCapturer, session, dialog, shell, clipboard } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { createTranscriptionService } = require('./transcription');
const { intersectRect, virtualBounds, displaysForRegion } = require('./geometry');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const CONTROL_WIDTH = 318;
const CONTROL_HEIGHT = 58;
const MIN_SELECTION_SIZE = 8;

let mainWindow = null;
let overlayWindow = null;
let controlWindow = null;
let recorderWindow = null;
let recorderLoadPromise = null;
let activeSelection = null;
let activeSession = null;
let stoppingSession = false;
let adjustingControlPosition = false;
let recorderRequestSequence = 0;
const recorderRequests = new Map();
const captureRequests = [];

let tempRoot = null;
let transcriptionService = null;

function displayInfo(display) {
  return {
    id: display.id,
    label: display.label || `Display ${display.id}`,
    bounds: { ...display.bounds },
    scaleFactor: display.scaleFactor,
    size: { ...display.size },
    primary: display.primary === true,
  };
}

function getDisplays() {
  return screen.getAllDisplays().map(displayInfo);
}

function sendToWindow(window, channel, payload) {
  if (window && !window.isDestroyed()) {
    window.webContents.send(channel, payload);
  }
}

function broadcastEvent(name, data = {}) {
  const payload = { name, data };
  sendToWindow(mainWindow, 'app-event', payload);
  sendToWindow(controlWindow, 'control-event', payload);
}

function showMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function hideMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
}

function serializeError(error) {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  return error.message || String(error);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 940,
    height: 830,
    minWidth: 790,
    minHeight: 680,
    show: false,
    backgroundColor: '#0b0f16',
    title: 'Vibecorder',
    webPreferences: {
      preload: path.join(__dirname, 'preload-main.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/main/index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function ensureRecorderWindow() {
  if (recorderWindow && !recorderWindow.isDestroyed()) return recorderWindow;
  if (recorderLoadPromise) return recorderLoadPromise;

  recorderLoadPromise = new Promise((resolve, reject) => {
    recorderWindow = new BrowserWindow({
      width: 640,
      height: 360,
      show: false,
      skipTaskbar: true,
      title: 'Vibecorder Recorder',
      webPreferences: {
        preload: path.join(__dirname, 'preload-recorder.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    recorderWindow.webContents.once('did-finish-load', () => resolve(recorderWindow));
    recorderWindow.webContents.once('did-fail-load', (_event, code, description) => {
      reject(new Error(`Recorder window failed to load: ${description} (${code})`));
    });
    recorderWindow.on('closed', () => {
      recorderWindow = null;
      recorderLoadPromise = null;
      for (const [, request] of recorderRequests) {
        clearTimeout(request.timeout);
        request.reject(new Error('The recorder window closed unexpectedly.'));
      }
      recorderRequests.clear();
    });
    recorderWindow.loadFile(path.join(__dirname, '../renderer/recorder/index.html'));
  });

  try {
    return await recorderLoadPromise;
  } finally {
    if (recorderWindow) recorderLoadPromise = null;
  }
}

function sendRecorderCommand(command, payload = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    if (!recorderWindow || recorderWindow.isDestroyed()) {
      reject(new Error('The recorder is not running.'));
      return;
    }

    const id = `rec-${Date.now()}-${recorderRequestSequence += 1}`;
    const timeout = setTimeout(() => {
      recorderRequests.delete(id);
      reject(new Error(`Recorder command "${command}" timed out.`));
    }, timeoutMs);

    recorderRequests.set(id, { resolve, reject, timeout });
    recorderWindow.webContents.send('recorder-command', { id, command, payload });
  });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function rectOverlaps(a, b) {
  return Boolean(intersectRect(a, b));
}

function findControlPlacement(region, displays) {
  const bounds = virtualBounds(displays);
  const maxX = bounds.x + bounds.width - CONTROL_WIDTH;
  const maxY = bounds.y + bounds.height - CONTROL_HEIGHT;
  const idealX = clamp(region.x + Math.round((region.width - CONTROL_WIDTH) / 2), bounds.x, maxX);
  const candidates = [
    { x: idealX, y: region.y + region.height + 10 },
    { x: idealX, y: region.y - CONTROL_HEIGHT - 10 },
    { x: region.x + region.width + 10, y: clamp(region.y, bounds.y, maxY) },
    { x: region.x - CONTROL_WIDTH - 10, y: clamp(region.y, bounds.y, maxY) },
  ];

  for (const display of displays) {
    const db = display.bounds;
    candidates.push(
      { x: db.x + 12, y: db.y + 12 },
      { x: db.x + db.width - CONTROL_WIDTH - 12, y: db.y + 12 },
      { x: db.x + 12, y: db.y + db.height - CONTROL_HEIGHT - 12 },
      { x: db.x + db.width - CONTROL_WIDTH - 12, y: db.y + db.height - CONTROL_HEIGHT - 12 },
    );
  }

  for (const candidate of candidates) {
    const x = clamp(Math.round(candidate.x), bounds.x, maxX);
    const y = clamp(Math.round(candidate.y), bounds.y, maxY);
    const controlRect = { x, y, width: CONTROL_WIDTH, height: CONTROL_HEIGHT };
    if (!rectOverlaps(controlRect, region)) return { x, y, width: CONTROL_WIDTH, height: CONTROL_HEIGHT };
  }

  return {
    x: clamp(Math.round(idealX), bounds.x, maxX),
    y: clamp(Math.round(region.y + region.height + 10), bounds.y, maxY),
    width: CONTROL_WIDTH,
    height: CONTROL_HEIGHT,
  };
}

function createControlWindow(session) {
  closeControlWindow();
  const placement = findControlPlacement(session.region, session.displays);
  controlWindow = new BrowserWindow({
    ...placement,
    frame: false,
    transparent: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    backgroundColor: '#111827',
    title: 'Vibecorder controls',
    webPreferences: {
      preload: path.join(__dirname, 'preload-control.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  controlWindow.setAlwaysOnTop(true, 'screen-saver');
  controlWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  try {
    controlWindow.setContentProtection(true);
  } catch (_error) {
    // Content protection is best-effort. The placement logic keeps controls outside the crop.
  }

  controlWindow.on('move', () => {
    if (!controlWindow || controlWindow.isDestroyed() || adjustingControlPosition || !activeSession) return;
    const bounds = controlWindow.getBounds();
    if (!rectOverlaps(bounds, activeSession.region)) return;
    adjustingControlPosition = true;
    const placement = findControlPlacement(activeSession.region, activeSession.displays);
    controlWindow.setBounds(placement, false);
    setTimeout(() => {
      adjustingControlPosition = false;
    }, 120);
  });
  controlWindow.on('closed', () => {
    controlWindow = null;
  });
  controlWindow.loadFile(path.join(__dirname, '../renderer/control/index.html'));
}


function closeControlWindow() {
  if (controlWindow && !controlWindow.isDestroyed()) controlWindow.close();
  controlWindow = null;
}

function validateRegion(rawRegion) {
  if (!rawRegion || typeof rawRegion !== 'object') return null;
  const region = {
    x: Math.round(rawRegion.x),
    y: Math.round(rawRegion.y),
    width: Math.round(rawRegion.width),
    height: Math.round(rawRegion.height),
  };
  if (region.width < MIN_SELECTION_SIZE || region.height < MIN_SELECTION_SIZE) return null;
  return region;
}

function closeOverlayWindow() {
  if (!activeSelection || !activeSelection.windows) {
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    overlayWindow = null;
    return;
  }
  for (const window of activeSelection.windows.values()) {
    if (window && !window.isDestroyed()) window.close();
  }
  activeSelection.windows.clear();
  overlayWindow = null;
}

async function selectRegionOnScreen() {
  const displays = getDisplays();
  if (!displays.length) throw new Error('No displays were detected.');
  const bounds = virtualBounds(displays);
  hideMainWindow();

  return new Promise((resolve) => {
    let finished = false;
    const finish = (region) => {
      if (finished) return;
      finished = true;
      const selection = activeSelection;
      activeSelection = null;
      if (selection) {
        for (const window of selection.windows.values()) {
          if (window && !window.isDestroyed()) window.close();
        }
        selection.windows.clear();
      }
      resolve(region);
    };

    activeSelection = {
      config: { displays, origin: { x: bounds.x, y: bounds.y }, virtualBounds: bounds },
      finish,
      windows: new Map(),
      windowRoles: new Map(),
    };

    for (const display of displays) {
      const overlay = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: Math.max(1, display.bounds.width),
        height: Math.max(1, display.bounds.height),
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        enableLargerThanScreen: true,
        hasShadow: false,
        webPreferences: {
          preload: path.join(__dirname, 'preload-overlay.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });

      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      activeSelection.windows.set(display.id, overlay);
      activeSelection.windowRoles.set(overlay.webContents.id, display.id);
      overlay.on('closed', () => {
        if (!activeSelection) return;
        activeSelection.windows.delete(display.id);
        if (!finished && activeSelection.windows.size === 0) finish(null);
      });
      overlay.loadFile(path.join(__dirname, '../renderer/overlay/index.html'));
    }

    const firstOverlay = activeSelection.windows.get(displays[0].id);
    if (firstOverlay) {
      firstOverlay.once('ready-to-show', () => firstOverlay.focus());
    }
  });
}

function makeTimestamp(date = new Date()) {
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

async function ensureDirectory(directory) {
  await fsp.mkdir(directory, { recursive: true });
  return directory;
}

function uniqueFilePath(directory, baseName, extension) {
  let candidate = path.join(directory, `${baseName}${extension}`);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${baseName} (${counter})${extension}`);
    counter += 1;
  }
  return candidate;
}

function endWriteStream(stream) {
  return new Promise((resolve, reject) => {
    if (!stream || stream.destroyed) {
      resolve();
      return;
    }
    stream.once('error', reject);
    stream.end(() => resolve());
  });
}

async function waitForExpectedBytes(session, expectedBytes, timeoutMs = 5000) {
  if (!expectedBytes) return;
  const deadline = Date.now() + timeoutMs;
  while (session.bytesWritten < expectedBytes && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function resolveFfmpegPath() {
  const ffmpegStatic = require('ffmpeg-static');
  if (!ffmpegStatic) throw new Error('The bundled ffmpeg executable is missing.');
  if (ffmpegStatic.includes('app.asar')) return ffmpegStatic.replace('app.asar', 'app.asar.unpacked');
  return ffmpegStatic;
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const ffmpegPath = resolveFfmpegPath();
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 12000) stderr = stderr.slice(-12000);
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim() || 'no error output'}`));
    });
  });
}

async function convertCaptureToMp4(inputPath, outputPath) {
  await runFfmpeg([
    '-hide_banner',
    '-y',
    '-i', inputPath,
    '-map', '0:v:0?',
    '-map', '0:a:0?',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '21',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-movflags', '+faststart',
    outputPath,
  ]);
}

function getVideoDirectory() {
  try {
    return path.join(app.getPath('videos'), 'Vibecorder');
  } catch (_error) {
    return path.join(app.getPath('userData'), 'recordings');
  }
}

async function promoteMp4(session) {
  if (!session.mp4Path) throw new Error('No MP4 file has been produced yet.');
  const videosDirectory = await ensureDirectory(getVideoDirectory());
  const targetPath = uniqueFilePath(videosDirectory, `Vibecorder ${makeTimestamp(session.createdAt)}`, '.mp4');
  try {
    await fsp.copyFile(session.mp4Path, targetPath);
    session.finalPath = targetPath;
    session.autoSaved = true;
    session.autoSaveError = null;
  } catch (error) {
    session.finalPath = session.mp4Path;
    session.autoSaved = false;
    session.autoSaveError = serializeError(error);
  }
}

async function finalizeStoppedSession(session, stopResult) {
  session.state = 'finalizing';
  session.stopResult = stopResult;
  broadcastEvent('recording-finalizing', { sessionId: session.id });

  await waitForExpectedBytes(session, stopResult.byteCount || 0);
  await endWriteStream(session.writeStream);
  session.writeStream = null;

  if (!fs.existsSync(session.partPath) || fs.statSync(session.partPath).size === 0) {
    throw new Error('The recorder did not produce any video data.');
  }

  const extension = stopResult.extension || '.webm';
  session.captureExtension = extension;
  session.capturePath = path.join(session.directory, `capture${extension}`);
  if (session.partPath !== session.capturePath) {
    await fsp.rename(session.partPath, session.capturePath);
  }

  session.mp4Path = path.join(session.directory, 'recording.mp4');
  if (extension.toLowerCase() === '.mp4') {
    await fsp.copyFile(session.capturePath, session.mp4Path);
    session.converted = false;
    session.conversionError = null;
  } else {
    try {
      await convertCaptureToMp4(session.capturePath, session.mp4Path);
      session.converted = true;
      session.conversionError = null;
    } catch (error) {
      session.mp4Path = null;
      session.converted = false;
      session.conversionError = serializeError(error);
    }
  }

  if (session.mp4Path) await promoteMp4(session);
  session.state = 'ready';
  session.finishedAt = new Date();
  closeControlWindow();
  showMainWindow();

  const payload = sessionPayload(session);
  broadcastEvent('recording-ready', payload);
  return payload;
}

function sessionPayload(session) {
  const finalPath = session.finalPath || session.mp4Path || null;
  return {
    sessionId: session.id,
    state: session.state,
    videoPath: finalPath,
    fileUrl: finalPath ? pathToFileURL(finalPath).href : null,
    mp4Path: session.mp4Path || null,
    capturePath: session.capturePath || null,
    captureExtension: session.captureExtension || null,
    autoSaved: Boolean(session.autoSaved),
    autoSaveError: session.autoSaveError || null,
    converted: Boolean(session.converted),
    conversionError: session.conversionError || null,
    durationMs: session.stopResult ? session.stopResult.durationMs : 0,
    mimeType: session.stopResult ? session.stopResult.mimeType : null,
    warnings: session.stopResult ? session.stopResult.warnings || [] : [],
    createdAt: session.createdAt.toISOString(),
  };
}

async function startRecording(region, rawOptions = {}) {
  if (activeSession && ['recording', 'paused', 'stopping', 'finalizing'].includes(activeSession.state)) {
    throw new Error('A recording is already in progress.');
  }

  const displays = getDisplays();
  const affectedEntries = displaysForRegion(region, displays);
  if (!affectedEntries.length) throw new Error('The selected rectangle does not intersect a display.');

  captureRequests.length = 0;
  await ensureDirectory(tempRoot);
  const directory = await fsp.mkdtemp(path.join(tempRoot, 'session-'));
  const id = crypto.randomUUID();
  const fps = [15, 20, 24, 30].includes(Number(rawOptions.fps)) ? Number(rawOptions.fps) : 20;

  const sessionState = {
    id,
    directory,
    partPath: path.join(directory, 'capture.part'),
    writeStream: null,
    bytesWritten: 0,
    region,
    displays,
    affectedDisplays: affectedEntries.map((entry) => ({
      ...entry.display,
      captureIndex: displays.findIndex((display) => display.id === entry.display.id),
    })),
    options: {
      microphone: Boolean(rawOptions.microphone),
      systemAudio: Boolean(rawOptions.systemAudio),
      micDeviceId: typeof rawOptions.micDeviceId === 'string' ? rawOptions.micDeviceId : '',
      fps,
    },
    state: 'starting',
    createdAt: new Date(),
    capturePath: null,
    captureExtension: null,
    mp4Path: null,
    finalPath: null,
    autoSaved: false,
    autoSaveError: null,
    conversionError: null,
  };
  sessionState.writeStream = fs.createWriteStream(sessionState.partPath, { flags: 'w' });
  activeSession = sessionState;

  try {
    await ensureRecorderWindow();
    const result = await sendRecorderCommand('start', {
      sessionId: id,
      region,
      displays: sessionState.affectedDisplays,
      options: sessionState.options,
    }, 45000);

    sessionState.state = 'recording';
    sessionState.mimeType = result.mimeType;
    createControlWindow(sessionState);
    broadcastEvent('recording-started', {
      sessionId: id,
      mimeType: result.mimeType,
      warnings: result.warnings || [],
      elapsedMs: 0,
      state: 'recording',
    });
    return result;
  } catch (error) {
    sessionState.state = 'error';
    try {
      await endWriteStream(sessionState.writeStream);
    } catch (_streamError) {
      // Preserve the original startup error.
    }
    activeSession = null;
    throw error;
  }
}

async function stopActiveRecording() {
  if (!activeSession || stoppingSession) return null;
  if (!['recording', 'paused'].includes(activeSession.state)) return null;

  stoppingSession = true;
  const sessionToStop = activeSession;
  sessionToStop.state = 'stopping';
  broadcastEvent('recording-stopping', { sessionId: sessionToStop.id, state: 'stopping' });

  try {
    const result = await sendRecorderCommand('stop', { sessionId: sessionToStop.id }, 60000);
    return await finalizeStoppedSession(sessionToStop, result);
  } catch (error) {
    sessionToStop.state = 'error';
    closeControlWindow();
    showMainWindow();
    broadcastEvent('recording-error', {
      sessionId: sessionToStop.id,
      error: serializeError(error),
      capturePath: sessionToStop.capturePath || sessionToStop.partPath,
    });
    return null;
  } finally {
    stoppingSession = false;
  }
}

function configureCapturePipeline() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (['media', 'microphone', 'audioCapture', 'display-capture'].includes(permission)) {
      callback(true);
    } else {
      callback(false);
    }
  });

  defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const captureRequest = captureRequests.shift();
    if (!captureRequest) {
      callback(null);
      return;
    }

    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => {
        const source = sources.find((candidate) => String(candidate.display_id) === String(captureRequest.displayId))
          || sources[captureRequest.displayIndex]
          || sources[0];
        if (!source) {
          callback(null);
          return;
        }
        const result = { video: source, enableLocalEcho: false };
        if (captureRequest.withSystemAudio) result.audio = 'loopback';
        callback(result);
      })
      .catch(() => callback(null));
  }, { useSystemPicker: false });
}

function registerIpcHandlers() {
  ipcMain.handle('selection:get-config', (event) => {
    if (!activeSelection) return null;
    const displayId = activeSelection.windowRoles.get(event.sender.id);
    const display = activeSelection.config.displays.find((candidate) => candidate.id === displayId) || activeSelection.config.displays[0];
    return {
      ...activeSelection.config,
      display,
      localOrigin: { x: display.bounds.x, y: display.bounds.y },
    };
  });

  ipcMain.on('selection-preview', (_event, rect) => {
    if (!activeSelection) return;
    for (const window of activeSelection.windows.values()) {
      if (window && !window.isDestroyed()) window.webContents.send('selection-update', rect);
    }
  });

  ipcMain.on('selection-complete', (_event, rawRegion) => {
    if (!activeSelection) return;
    activeSelection.finish(validateRegion(rawRegion));
  });

  ipcMain.on('selection-cancel', () => {
    if (!activeSelection) return;
    activeSelection.finish(null);
  });

  ipcMain.handle('capture-prepare', (_event, payload) => {
    captureRequests.push({
      displayId: payload.displayId,
      displayIndex: payload.displayIndex || 0,
      withSystemAudio: Boolean(payload.withSystemAudio),
    });
    return true;
  });

  ipcMain.handle('ui:new-recording', async (_event, options) => {
    if (activeSession && ['recording', 'paused', 'stopping', 'finalizing'].includes(activeSession.state)) {
      throw new Error('Finish the current recording before starting another one.');
    }

    const region = await selectRegionOnScreen();
    if (!region) {
      showMainWindow();
      return { cancelled: true };
    }

    try {
      const result = await startRecording(region, options || {});
      return { cancelled: false, started: true, result };
    } catch (error) {
      showMainWindow();
      throw error;
    }
  });

  ipcMain.on('control-action', async (_event, action) => {
    if (!activeSession) return;
    try {
      if (action === 'pause') {
        const result = await sendRecorderCommand('pause', { sessionId: activeSession.id }, 10000);
        activeSession.state = 'paused';
        broadcastEvent('recording-progress', { sessionId: activeSession.id, ...result, state: 'paused' });
      } else if (action === 'resume') {
        const result = await sendRecorderCommand('resume', { sessionId: activeSession.id }, 10000);
        activeSession.state = 'recording';
        broadcastEvent('recording-progress', { sessionId: activeSession.id, ...result, state: 'recording' });
      } else if (action === 'stop') {
        await stopActiveRecording();
      }
    } catch (error) {
      broadcastEvent('recording-error', { sessionId: activeSession.id, error: serializeError(error) });
    }
  });

  ipcMain.on('recorder-response', (_event, message) => {
    const pending = recorderRequests.get(message.id);
    if (!pending) return;
    recorderRequests.delete(message.id);
    clearTimeout(pending.timeout);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error || 'Recorder command failed.'));
  });

  ipcMain.on('recorder-file-chunk', (_event, message) => {
    if (!activeSession || !message || message.sessionId !== activeSession.id || !activeSession.writeStream) return;
    const buffer = Buffer.from(message.buffer);
    activeSession.bytesWritten += buffer.length;
    activeSession.writeStream.write(buffer);
  });

  ipcMain.on('recorder-event', (_event, message) => {
    if (!message || !activeSession || message.sessionId !== activeSession.id) return;
    if (message.name === 'progress') {
      if (activeSession.state === 'recording' || activeSession.state === 'paused') {
        activeSession.state = message.data.state || activeSession.state;
      }
      broadcastEvent('recording-progress', { sessionId: activeSession.id, ...message.data });
    } else if (message.name === 'warning') {
      broadcastEvent('recording-warning', { sessionId: activeSession.id, ...message.data });
    }
  });

  ipcMain.handle('video:save-as', async () => {
    if (!activeSession || !activeSession.mp4Path) throw new Error('There is no completed MP4 recording to save.');
    const defaultDirectory = getVideoDirectory();
    const defaultPath = path.join(defaultDirectory, `Vibecorder ${makeTimestamp(activeSession.createdAt)}.mp4`);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save recording as MP4',
      defaultPath,
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true, path: activeSession.finalPath };

    let targetPath = result.filePath;
    if (!targetPath.toLowerCase().endsWith('.mp4')) targetPath += '.mp4';
    if (path.resolve(targetPath) !== path.resolve(activeSession.mp4Path)) {
      await fsp.copyFile(activeSession.mp4Path, targetPath);
    }
    activeSession.finalPath = targetPath;
    activeSession.autoSaved = true;
    activeSession.autoSaveError = null;
    const payload = sessionPayload(activeSession);
    broadcastEvent('video-saved', payload);
    return { cancelled: false, ...payload };
  });

  ipcMain.handle('video:open-folder', async () => {
    const target = activeSession && (activeSession.finalPath || activeSession.mp4Path || activeSession.capturePath);
    if (!target) throw new Error('There is no recording file to show.');
    shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle('video:retry-finalize', async () => {
    if (!activeSession || !activeSession.capturePath) throw new Error('There is no captured recording to convert.');
    if (activeSession.mp4Path) return sessionPayload(activeSession);
    activeSession.mp4Path = path.join(activeSession.directory, 'recording.mp4');
    try {
      await convertCaptureToMp4(activeSession.capturePath, activeSession.mp4Path);
      activeSession.converted = true;
      activeSession.conversionError = null;
      await promoteMp4(activeSession);
      const payload = sessionPayload(activeSession);
      broadcastEvent('recording-ready', payload);
      return payload;
    } catch (error) {
      activeSession.mp4Path = null;
      activeSession.conversionError = serializeError(error);
      throw error;
    }
  });

  ipcMain.handle('prompt:copy', async (_event, text) => {
    if (!text || !String(text).trim()) throw new Error('There is no prompt text to copy.');
    clipboard.writeText(String(text));
    return true;
  });

  ipcMain.handle('dictation:transcribe', async (_event, audioBuffer) => {
    const dictationDirectory = await ensureDirectory(path.join(app.getPath('userData'), 'dictation-audio'));
    const wavPath = path.join(dictationDirectory, `dictation-${Date.now()}.wav`);
    const buffer = Buffer.from(audioBuffer);
    await fsp.writeFile(wavPath, buffer);

    try {
      const text = await transcriptionService.transcribeWavBuffer(buffer);
      return { ok: true, text, wavPath };
    } catch (error) {
      return { ok: false, error: serializeError(error), wavPath };
    }
  });

  ipcMain.handle('dictation:retry', async (_event, wavPath) => {
    if (!wavPath || typeof wavPath !== 'string') throw new Error('No saved dictation audio is available to retry.');
    const dictationDirectory = path.join(app.getPath('userData'), 'dictation-audio');
    if (!path.resolve(wavPath).startsWith(path.resolve(dictationDirectory))) {
      throw new Error('The dictation audio path is not valid.');
    }
    const buffer = await fsp.readFile(wavPath);
    try {
      const text = await transcriptionService.transcribeWavBuffer(buffer);
      return { ok: true, text, wavPath };
    } catch (error) {
      return { ok: false, error: serializeError(error), wavPath };
    }
  });
}

function configureAppLifecycle() {
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (!mainWindow) createMainWindow();
  });

  screen.on('display-metrics-changed', () => {
    if (activeSession && controlWindow && !controlWindow.isDestroyed()) {
      const placement = findControlPlacement(activeSession.region, activeSession.displays);
      controlWindow.setBounds(placement, false);
    }
  });
}

async function initialize() {
  tempRoot = path.join(app.getPath('temp'), 'vibecorder');
  await ensureDirectory(tempRoot);
  transcriptionService = createTranscriptionService({
    cacheDir: path.join(app.getPath('userData'), 'whisper-models'),
    modelName: process.env.VIBECORDER_WHISPER_MODEL || 'Xenova/whisper-tiny.en',
  });

  configureCapturePipeline();
  registerIpcHandlers();
  configureAppLifecycle();
  createMainWindow();
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(initialize).catch((error) => {
    console.error(error);
    dialog.showErrorBox('Vibecorder failed to start', serializeError(error));
    app.quit();
  });
}
