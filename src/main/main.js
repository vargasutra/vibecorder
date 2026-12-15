'use strict';

const { app, BrowserWindow, ipcMain, screen, desktopCapturer, session, dialog, shell, clipboard, nativeImage, ClipboardItem, globalShortcut } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { DEFAULT_WHISPER_MODEL, createTranscriptionService, seedBundledWhisperModel } = require('./transcription');
const { intersectRect, virtualBounds, displaysForRegion, regionEqualsIntersection, cropRectForRegion } = require('./geometry');
const { MAX_IMPORTANT_MARKS, inferCaptureExtension, normalizeImportantMomentsMs, removeRecoveryMetadata, scanRecoverySessions, writeRecoveryMetadata } = require('./recovery');
const { HOTKEY_DEFINITIONS, defaultHotkeyAssignments, findHotkeyConflict, mergeHotkeyAssignments, normalizeAccelerator } = require('./hotkeys');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const CONTROL_WIDTH = 340;
const CONTROL_HEIGHT = 58;
const HUD_WIDTH = 380;
const HUD_SIZES = {
  setup: { width: HUD_WIDTH, height: 240 },
  setupExpanded: { width: HUD_WIDTH, height: 554 },
  setupRecovery: { width: HUD_WIDTH, height: 304 },
  setupRecoveryExpanded: { width: HUD_WIDTH, height: 618 },
  video: { width: HUD_WIDTH, height: 512 },
  snip: { width: HUD_WIDTH, height: 560 },
};
const MIN_SELECTION_SIZE = 8;
const SNIP_CAPTURE_SETTLE_MS = 180;
const CLIPBOARD_WRITE_TIMEOUT_MS = 3000;

let mainWindow = null;
let overlayWindow = null;
let controlWindow = null;
let editorWindow = null;
let recorderWindow = null;
let recorderLoadPromise = null;
let activeSelection = null;
let activeSession = null;
let activeSnip = null;
let stoppingSession = false;
let adjustingControlPosition = false;
let recorderRequestSequence = 0;
let currentHudSizeKey = 'setup';
const recorderRequests = new Map();
const captureRequests = [];

let tempRoot = null;
let transcriptionService = null;
let recoveryCandidates = [];
let recoveryBusy = false;
let lastCapture = null;
let hotkeyAssignments = defaultHotkeyAssignments();
let hotkeyRegistrationState = {};
let hotkeysSuspended = false;

function displayInfo(display) {
  return {
    id: display.id,
    label: display.label || `Display ${display.id}`,
    bounds: { ...display.bounds },
    scaleFactor: display.scaleFactor,
    size: { ...display.size },
  };
}

function getDisplays() {
  const primaryDisplay = screen.getPrimaryDisplay();
  return screen.getAllDisplays().map((display) => ({
    ...displayInfo(display),
    primary: Boolean(primaryDisplay && display.id === primaryDisplay.id),
  }));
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
  const initialSize = recoveryCandidates.length ? HUD_SIZES.setupRecovery : HUD_SIZES.setup;
  currentHudSizeKey = recoveryCandidates.length ? 'setupRecovery' : 'setup';
  mainWindow = new BrowserWindow({
    width: initialSize.width,
    height: initialSize.height,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#00000000',
    title: 'Vibecorder',
    icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload-main.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenu(null);
  mainWindow.loadFile(path.join(__dirname, '../renderer/main/index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    closeControlWindow();
    closeEditorWindow();
    closeOverlayWindow();
    activeSelection = null;
    if (recorderWindow && !recorderWindow.isDestroyed()) recorderWindow.close();
  });
}

function keepMainWindowWithinWorkArea() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const workArea = display.workArea;
  let x = bounds.x;
  let y = bounds.y;
  if (bounds.width <= workArea.width) {
    x = clamp(x, workArea.x, workArea.x + workArea.width - bounds.width);
  }
  if (bounds.height <= workArea.height) {
    y = clamp(y, workArea.y, workArea.y + workArea.height - bounds.height);
  }
  if (x !== bounds.x || y !== bounds.y) mainWindow.setPosition(x, y);
}

function resizeMainWindowForHudState(rawState) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const view = rawState && typeof rawState.view === 'string' ? rawState.view : 'setup';
  if (!['setup', 'video', 'snip'].includes(view)) return false;
  const settingsOpen = Boolean(rawState && rawState.settingsOpen);
  const hotkeysOpen = Boolean(rawState && rawState.hotkeysOpen);
  const helpOpen = Boolean(rawState && rawState.helpOpen);
  const recoveryVisible = Boolean(rawState && rawState.recoveryVisible);
  let key = view;
  if (view === 'setup') {
    if ((settingsOpen || hotkeysOpen || helpOpen) && recoveryVisible) key = 'setupRecoveryExpanded';
    else if (settingsOpen || hotkeysOpen || helpOpen) key = 'setupExpanded';
    else if (recoveryVisible) key = 'setupRecovery';
  }
  const size = HUD_SIZES[key];
  if (!size) return false;

  const currentSize = mainWindow.getContentSize();
  currentHudSizeKey = key;
  if (currentSize[0] !== size.width || currentSize[1] !== size.height) {
    mainWindow.setContentSize(size.width, size.height);
    keepMainWindowWithinWorkArea();
  }
  return true;
}

function isMainWindowSender(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id);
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

function closeEditorWindow() {
  if (editorWindow && !editorWindow.isDestroyed()) editorWindow.close();
  editorWindow = null;
}

function createEditorWindow() {
  closeEditorWindow();
  editorWindow = new BrowserWindow({
    width: 1100,
    height: 740,
    minWidth: 700,
    minHeight: 480,
    frame: true,
    resizable: true,
    maximizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#0b1020',
    title: 'Vibecorder snip editor',
    icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload-editor.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  editorWindow.setMenu(null);
  const windowReference = editorWindow;
  editorWindow.on('closed', () => {
    if (editorWindow === windowReference) editorWindow = null;
    showMainWindow();
  });
  editorWindow.loadFile(path.join(__dirname, '../renderer/editor/index.html'));
}

function pngBufferFromDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('The editor did not provide a valid PNG image.');
  }
  if (dataUrl.length > 80 * 1024 * 1024) throw new Error('The annotated image is too large to save.');
  const buffer = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  if (!buffer.length) throw new Error('The annotated PNG was empty.');
  return buffer;
}

async function finishAnnotatedSnip(dataUrl, copyToClipboard) {
  if (!activeSnip || !activeSnip.filePath) throw new Error('There is no active snip to annotate.');
  const buffer = pngBufferFromDataUrl(dataUrl);
  const image = nativeImage.createFromBuffer(buffer);
  if (image.isEmpty()) throw new Error('The annotated image could not be decoded.');
  const size = image.getSize();
  const imageDirectory = await ensureDirectory(getImageDirectory());
  const sourceBase = path.basename(activeSnip.filePath, '.png');
  const filePath = uniqueFilePath(imageDirectory, sourceBase + ' annotated', '.png');
  await fsp.writeFile(filePath, buffer);

  activeSnip.filePath = filePath;
  activeSnip.width = size.width;
  activeSnip.height = size.height;
  if (copyToClipboard) {
    await writeImageToClipboard(image);
    activeSnip.copied = true;
    activeSnip.copyError = null;
  }
  const payload = snipPayload(activeSnip);
  broadcastEvent('snip-saved', payload);
  closeEditorWindow();
  return payload;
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

function normalizeSnipCaptureOptions(rawOptions = {}) {
  const mode = ['rectangle', 'window', 'fullscreen'].includes(rawOptions.mode) ? rawOptions.mode : 'rectangle';
  const requestedDelay = Number(rawOptions.delayMs) || 0;
  const delayMs = [0, 3000, 5000, 10000].includes(requestedDelay) ? requestedDelay : 0;
  return { mode, delayMs };
}

function normalizeOutputFormat(value) {
  return ['mp4', 'webm', 'both'].includes(value) ? value : 'webm';
}

function fullscreenRegionAtCursor() {
  const point = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(point);
  return {
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
  };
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

async function selectRegionOnScreen(mode = 'recording') {
  if (activeSelection) throw new Error('Finish or cancel the current screen selection first.');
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
      config: { mode, displays, origin: { x: bounds.x, y: bounds.y }, virtualBounds: bounds },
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

function closeCaptureFile(sessionState) {
  if (!sessionState || sessionState.fileDescriptor == null) return;
  try {
    fs.closeSync(sessionState.fileDescriptor);
  } finally {
    sessionState.fileDescriptor = null;
  }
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

function runWindowsPowerShell(script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn('powershell', ['-NoProfile', '-Sta', '-EncodedCommand', encoded], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Windows clipboard/file operation timed out.'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || stdout.trim() || 'PowerShell operation failed.'));
    });
  });
}

function powerShellSingleQuoted(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

async function findWindowRegionAtPoint(point) {
  const script = `
$definition = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class VibecorderWindowLookup {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder className, int maxCount);

  private static int targetX;
  private static int targetY;
  private static int excludedProcessId;
  private static RECT foundRect;
  private static string foundClassName = "";
  private static bool found;

  private static bool IsIgnoredShellClass(string className) {
    return className == "Progman"
      || className == "WorkerW"
      || className == "Shell_TrayWnd"
      || className == "Shell_SecondaryTrayWnd"
      || className == "Windows.UI.Core.CoreWindow";
  }

  private static bool Callback(IntPtr hwnd, IntPtr lParam) {
    if (!IsWindowVisible(hwnd)) return true;
    uint processId;
    GetWindowThreadProcessId(hwnd, out processId);
    if ((int)processId == excludedProcessId) return true;
    RECT rect;
    if (!GetWindowRect(hwnd, out rect)) return true;
    int width = rect.Right - rect.Left;
    int height = rect.Bottom - rect.Top;
    if (width < 20 || height < 20) return true;
    if (targetX < rect.Left || targetX >= rect.Right || targetY < rect.Top || targetY >= rect.Bottom) return true;

    StringBuilder builder = new StringBuilder(256);
    GetClassName(hwnd, builder, builder.Capacity);
    string className = builder.ToString();
    if (IsIgnoredShellClass(className)) return true;

    foundRect = rect;
    foundClassName = className;
    found = true;
    return false;
  }

  public static string Lookup(int x, int y, int processId) {
    targetX = x;
    targetY = y;
    excludedProcessId = processId;
    found = false;
    foundClassName = "";
    EnumWindows(Callback, IntPtr.Zero);
    if (!found) return "";
    return foundRect.Left + "|" + foundRect.Top + "|" + (foundRect.Right - foundRect.Left) + "|" + (foundRect.Bottom - foundRect.Top) + "|" + foundClassName;
  }
}
'@
Add-Type -TypeDefinition $definition
[VibecorderWindowLookup]::Lookup(${Math.round(point.x)}, ${Math.round(point.y)}, ${process.pid})
`;
  const output = await runWindowsPowerShell(script, 10000);
  const parts = String(output || '').trim().split('|');
  if (parts.length < 4) throw new Error('No visible application window was found at the clicked point. Try Window snip again or use Full screen.');
  const region = {
    x: Number(parts[0]),
    y: Number(parts[1]),
    width: Number(parts[2]),
    height: Number(parts[3]),
  };
  if (![region.x, region.y, region.width, region.height].every(Number.isFinite) || region.width < 20 || region.height < 20) {
    throw new Error('The clicked window bounds could not be determined.');
  }
  return region;
}

async function copyTextAndImageToClipboard(text, imagePath) {
  const textFile = path.join(os.tmpdir(), `vibecorder-clipboard-${process.pid}-${Date.now()}.txt`);
  await fsp.writeFile(textFile, String(text), 'utf8');
  const script = 'Add-Type -AssemblyName System.Windows.Forms; '
    + 'Add-Type -AssemblyName System.Drawing; '
    + '$text = [System.IO.File]::ReadAllText(' + powerShellSingleQuoted(textFile) + '); '
    + '$data = New-Object System.Windows.Forms.DataObject; '
    + '$data.SetText($text, [System.Windows.Forms.TextDataFormat]::UnicodeText); '
    + '$image = [System.Drawing.Image]::FromFile(' + powerShellSingleQuoted(imagePath) + '); '
    + '$data.SetImage($image); '
    + '[System.Windows.Forms.Clipboard]::SetDataObject($data, $true); '
    + '$image.Dispose()';
  try {
    await runWindowsPowerShell(script, 10000);
  } finally {
    await fsp.unlink(textFile).catch(() => {});
  }
}

async function copyFilePathsToClipboard(filePaths) {
  const paths = Array.isArray(filePaths) ? filePaths.filter(Boolean) : [];
  if (!paths.length) throw new Error('There is no file to copy.');
  for (const filePath of paths) await fsp.access(filePath);
  const pathList = paths.map(powerShellSingleQuoted).join(', ');
  await runWindowsPowerShell(
    'Add-Type -AssemblyName System.Windows.Forms; '
    + '$files = New-Object System.Collections.Specialized.StringCollection; '
    + 'foreach ($item in @(' + pathList + ')) { [void]$files.Add($item) }; '
    + '[System.Windows.Forms.Clipboard]::SetFileDropList($files)',
    10000,
  );
}

function uniqueDirectoryPath(parentDirectory, baseName) {
  let candidate = path.join(parentDirectory, baseName);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(parentDirectory, baseName + ' (' + counter + ')');
    counter += 1;
  }
  return candidate;
}

function getAgentBundleDirectory() {
  try {
    return path.join(app.getPath('documents'), 'Vibecorder Agent Bundles');
  } catch (_error) {
    return path.join(app.getPath('userData'), 'agent-bundles');
  }
}

async function extractVideoFramesForBundle(videoPath, framesDirectory, durationMs) {
  await ensureDirectory(framesDirectory);
  const durationSeconds = Math.max(0.15, (Number(durationMs) || 1000) / 1000);
  const times = [...new Set([
    0,
    Math.max(0, durationSeconds / 2),
    Math.max(0, durationSeconds - 0.12),
  ].map((value) => Number(value.toFixed(2))))];
  const framePaths = [];
  const warnings = [];
  for (let index = 0; index < times.length; index += 1) {
    const framePath = path.join(framesDirectory, 'frame-' + (index + 1) + '.png');
    try {
      await runFfmpeg([
        '-hide_banner',
        '-y',
        '-ss', String(times[index]),
        '-i', videoPath,
        '-frames:v', '1',
        '-q:v', '2',
        framePath,
      ]);
      if (fs.existsSync(framePath) && fs.statSync(framePath).size > 0) framePaths.push(framePath);
      else warnings.push('Frame ' + (index + 1) + ' did not produce image data.');
    } catch (error) {
      warnings.push('Frame ' + (index + 1) + ': ' + serializeError(error));
    }
  }
  return { framePaths, warnings };
}

async function createZipArchive(directoryPath, zipPath) {
  await runWindowsPowerShell(
    'Compress-Archive -Path ' + powerShellSingleQuoted(path.join(directoryPath, '*'))
    + ' -DestinationPath ' + powerShellSingleQuoted(zipPath) + ' -Force',
    60000,
  );
}

async function createAgentBundle(rawOptions = {}) {
  const type = rawOptions.type === 'snip' ? 'snip' : 'video';
  let sourcePath = null;
  let mediaFileName = null;
  const mediaMetadata = { type };

  if (type === 'video') {
    sourcePath = activeSession && (activeSession.finalPath || activeSession.mp4Path || activeSession.webmPath);
    if (!sourcePath || !fs.existsSync(sourcePath)) throw new Error('There is no completed video recording to bundle.');
    const videoExtension = path.extname(sourcePath).toLowerCase() === '.webm' ? '.webm' : '.mp4';
    mediaFileName = 'recording' + videoExtension;
    mediaMetadata.durationMs = activeSession.stopResult ? activeSession.stopResult.durationMs || 0 : 0;
    mediaMetadata.importantMomentsMs = normalizeImportantMomentsMs(activeSession.importantMomentsMs);
    mediaMetadata.region = activeSession.region || null;
    mediaMetadata.warnings = activeSession.stopResult ? activeSession.stopResult.warnings || [] : [];
    mediaMetadata.recovered = Boolean(activeSession.recovered);
  } else {
    sourcePath = activeSnip && activeSnip.filePath;
    if (!sourcePath || !fs.existsSync(sourcePath)) throw new Error('There is no snip image to bundle.');
    mediaFileName = 'screenshot.png';
    mediaMetadata.width = activeSnip.width;
    mediaMetadata.height = activeSnip.height;
    mediaMetadata.region = activeSnip.region || null;
  }

  const createdAt = new Date();
  const parentDirectory = await ensureDirectory(getAgentBundleDirectory());
  const bundlePath = uniqueDirectoryPath(parentDirectory, 'Vibecorder Agent Bundle ' + makeTimestamp(createdAt));
  await ensureDirectory(bundlePath);
  const mediaPath = path.join(bundlePath, mediaFileName);
  await fsp.copyFile(sourcePath, mediaPath);
  let secondaryWebmFileName = null;
  if (type === 'video' && activeSession && activeSession.webmPath && path.resolve(activeSession.webmPath) !== path.resolve(sourcePath) && fs.existsSync(activeSession.webmPath)) {
    secondaryWebmFileName = 'recording.webm';
    await fsp.copyFile(activeSession.webmPath, path.join(bundlePath, secondaryWebmFileName));
  }

  const promptText = typeof rawOptions.prompt === 'string' ? rawOptions.prompt.slice(0, 120000) : '';
  const instructions = typeof rawOptions.instructions === 'string' ? rawOptions.instructions.slice(0, 60000) : '';
  await fsp.writeFile(path.join(bundlePath, 'prompt.md'), promptText + '\n', 'utf8');
  await fsp.writeFile(path.join(bundlePath, 'instructions.txt'), instructions + '\n', 'utf8');

  let framePaths = [];
  const warnings = [];
  if (type === 'video') {
    const frameResult = await extractVideoFramesForBundle(sourcePath, path.join(bundlePath, 'frames'), mediaMetadata.durationMs);
    framePaths = frameResult.framePaths;
    warnings.push(...frameResult.warnings);
  }

  const metadata = {
    createdAt: createdAt.toISOString(),
    sourcePath,
    mediaFileName,
    secondaryWebmFileName,
    frameCount: framePaths.length,
    warnings,
    ...mediaMetadata,
  };
  await writeJsonFile(path.join(bundlePath, 'metadata.json'), metadata);

  let zipPath = null;
  try {
    zipPath = uniqueFilePath(parentDirectory, path.basename(bundlePath), '.zip');
    await createZipArchive(bundlePath, zipPath);
  } catch (error) {
    warnings.push('Zip creation failed: ' + serializeError(error));
    zipPath = null;
    await writeJsonFile(path.join(bundlePath, 'metadata.json'), metadata);
  }

  return {
    bundlePath,
    zipPath,
    mediaPath,
    frameCount: framePaths.length,
    warnings,
  };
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

async function recoverCaptureToMp4(inputPath, outputPath) {
  await runFfmpeg([
    '-hide_banner',
    '-y',
    '-max_error_rate', '1',
    '-err_detect', 'ignore_err',
    '-fflags', '+genpts+igndts',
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

async function persistRecoveryMetadata(sessionState) {
  try {
    await writeRecoveryMetadata(sessionState);
  } catch (_error) {
  }
}

function recoveryStatePayload() {
  const candidate = recoveryCandidates[0] || null;
  return {
    count: recoveryCandidates.length,
    busy: recoveryBusy,
    candidate: candidate ? {
      sessionId: candidate.sessionId,
      state: candidate.state,
      createdAt: candidate.createdAt,
      updatedAt: candidate.updatedAt,
      bytes: candidate.bytes,
      mimeType: candidate.mimeType,
      captureExtension: candidate.captureExtension,
      durationMs: candidate.durationMs,
    } : null,
  };
}

function broadcastRecoveryState() {
  sendToWindow(mainWindow, 'app-event', { name: 'recovery-state', data: recoveryStatePayload() });
}

async function refreshRecoveryCandidates(broadcast = false) {
  recoveryCandidates = await scanRecoverySessions(tempRoot);
  if (broadcast) broadcastRecoveryState();
  return recoveryCandidates;
}

async function promoteRecoveredMp4(sessionState) {
  if (!sessionState.mp4Path || !fs.existsSync(sessionState.mp4Path) || fs.statSync(sessionState.mp4Path).size === 0) {
    throw new Error('Recovery did not produce a usable MP4 file.');
  }
  const videosDirectory = await ensureDirectory(getVideoDirectory());
  const targetPath = uniqueFilePath(videosDirectory, `Recovered-Vibecorder ${makeTimestamp(sessionState.createdAt)}`, '.mp4');
  await fsp.copyFile(sessionState.mp4Path, targetPath);
  sessionState.finalPath = targetPath;
  sessionState.autoSaved = true;
  sessionState.autoSaveError = null;
}

function recoveryCaptureSource(candidate) {
  if (candidate.capturePath && candidate.captureBytes > 0) return candidate.capturePath;
  if (candidate.partPath && candidate.partBytes > 0) return candidate.partPath;
  return null;
}

async function buildRecoveredSession(candidate) {
  const createdAt = candidate.createdAt && !Number.isNaN(Date.parse(candidate.createdAt))
    ? new Date(candidate.createdAt)
    : new Date();
  const captureSource = recoveryCaptureSource(candidate);
  const mp4Path = path.join(candidate.directory, 'recording.mp4');

  if (captureSource) {
    await recoverCaptureToMp4(captureSource, mp4Path);
  } else if (!candidate.mp4Path || candidate.mp4Bytes <= 0) {
    throw new Error('The interrupted recording does not contain recoverable video data.');
  }

  if (!fs.existsSync(mp4Path) || fs.statSync(mp4Path).size === 0) {
    throw new Error('The interrupted recording could not be converted into a usable MP4.');
  }

  const captureExtension = candidate.captureExtension || (captureSource ? await inferCaptureExtension(captureSource) : '.mp4');
  const sessionState = {
    id: candidate.sessionId,
    directory: candidate.directory,
    partPath: candidate.partPath,
    fileDescriptor: null,
    bytesWritten: candidate.bytesWritten || candidate.bytes || 0,
    region: candidate.region || { x: 0, y: 0, width: 0, height: 0 },
    displays: [],
    affectedDisplays: [],
    options: candidate.options || {},
    state: 'ready',
    createdAt,
    capturePath: captureSource || candidate.capturePath || candidate.partPath,
    captureExtension,
    mp4Path,
    finalPath: null,
    autoSaved: false,
    autoSaveError: null,
    conversionError: null,
    converted: Boolean(captureSource),
    recovered: true,
    mimeType: candidate.mimeType,
    importantMomentsMs: normalizeImportantMomentsMs(candidate.importantMomentsMs),
    stopResult: {
      durationMs: candidate.durationMs || 0,
      mimeType: candidate.mimeType,
      warnings: ['This video was recovered from an interrupted recording. The end of the original recording may be missing.'],
    },
    finishedAt: new Date(),
  };

  await promoteRecoveredMp4(sessionState);
  return sessionState;
}

async function recoverLatestCandidate() {
  if (recoveryBusy) throw new Error('Recovery is already in progress.');
  if (activeSession && ['recording', 'paused', 'stopping', 'finalizing'].includes(activeSession.state)) {
    throw new Error('Finish the active recording before recovering an older one.');
  }
  const candidate = recoveryCandidates[0];
  if (!candidate) throw new Error('There is no interrupted recording to recover.');

  recoveryBusy = true;
  broadcastRecoveryState();
  try {
    const recoveredSession = await buildRecoveredSession(candidate);
    activeSession = recoveredSession;
    await removeRecoveryMetadata(candidate.directory);
    recoveryCandidates = recoveryCandidates.filter((entry) => entry.directory !== candidate.directory);
    const payload = { ...sessionPayload(recoveredSession), recovered: true };
    broadcastEvent('recording-ready', payload);
    broadcastRecoveryState();
    return payload;
  } catch (error) {
    broadcastEvent('recovery-error', {
      sessionId: candidate.sessionId,
      error: serializeError(error),
    });
    broadcastRecoveryState();
    throw error;
  } finally {
    recoveryBusy = false;
    broadcastRecoveryState();
  }
}

async function discardLatestCandidate() {
  if (recoveryBusy) throw new Error('Wait for the current recovery attempt to finish.');
  const candidate = recoveryCandidates[0];
  if (!candidate) throw new Error('There is no interrupted recording to discard.');
  await fsp.rm(candidate.directory, { recursive: true, force: true });
  recoveryCandidates = recoveryCandidates.filter((entry) => entry.directory !== candidate.directory);
  broadcastRecoveryState();
  return true;
}

async function readJsonFile(filePath, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch (_error) {
    return fallback;
  }
}

async function writeJsonFile(filePath, value) {
  const temporaryPath = filePath + '.tmp';
  await fsp.writeFile(temporaryPath, JSON.stringify(value, null, 2) + '\n');
  await fsp.rename(temporaryPath, filePath);
}

function repeatCapturePayload() {
  return {
    available: Boolean(lastCapture),
    type: lastCapture ? lastCapture.type : null,
    region: lastCapture ? lastCapture.region : null,
    updatedAt: lastCapture ? lastCapture.updatedAt : null,
  };
}

function broadcastRepeatCaptureState() {
  sendToWindow(mainWindow, 'app-event', { name: 'repeat-state', data: repeatCapturePayload() });
}

async function setLastCapture(type, region) {
  if (!['video', 'snip'].includes(type)) return;
  const validRegion = validateRegion(region);
  if (!validRegion) return;
  lastCapture = { type, region: validRegion, updatedAt: new Date().toISOString() };
  try {
    await writeJsonFile(path.join(app.getPath('userData'), 'last-capture.json'), lastCapture);
  } catch (_error) {
  }
  broadcastRepeatCaptureState();
}

async function loadLastCapture() {
  const stored = await readJsonFile(path.join(app.getPath('userData'), 'last-capture.json'));
  if (!stored || !['video', 'snip'].includes(stored.type)) return;
  const region = validateRegion(stored.region);
  if (!region) return;
  lastCapture = { type: stored.type, region, updatedAt: stored.updatedAt || null };
}

function hotkeyStatePayload() {
  return {
    suspended: hotkeysSuspended,
    actions: HOTKEY_DEFINITIONS.map((definition) => {
      const registration = hotkeyRegistrationState[definition.action] || {};
      return {
        action: definition.action,
        label: definition.label,
        description: definition.description,
        target: definition.target,
        defaultAccelerator: definition.defaultAccelerator,
        accelerator: hotkeyAssignments[definition.action] || '',
        registered: Boolean(registration.registered),
        error: registration.error || null,
      };
    }),
  };
}

function broadcastHotkeyState() {
  sendToWindow(mainWindow, 'app-event', { name: 'hotkeys-state', data: hotkeyStatePayload() });
}

async function saveHotkeyAssignments() {
  await writeJsonFile(path.join(app.getPath('userData'), 'hotkeys.json'), hotkeyAssignments);
}

async function loadHotkeyAssignments() {
  const stored = await readJsonFile(path.join(app.getPath('userData'), 'hotkeys.json'));
  hotkeyAssignments = mergeHotkeyAssignments(stored);
}

function triggerHotkeyAction(action) {
  const definition = HOTKEY_DEFINITIONS.find((candidate) => candidate.action === action);
  if (!definition) return;
  if (definition.target === 'renderer') {
    sendToWindow(mainWindow, 'app-event', { name: 'hotkey-action', data: { action } });
    return;
  }
  performGlobalControlHotkey(action).catch((error) => {
    broadcastEvent('hotkey-error', { action, error: serializeError(error) });
  });
}

function registerGlobalHotkeys() {
  globalShortcut.unregisterAll();
  hotkeyRegistrationState = {};
  const seen = new Map();
  for (const definition of HOTKEY_DEFINITIONS) {
    const accelerator = hotkeyAssignments[definition.action] || '';
    const state = { registered: false, error: null };
    hotkeyRegistrationState[definition.action] = state;
    if (!accelerator || hotkeysSuspended) continue;
    if (seen.has(accelerator)) {
      state.error = 'This shortcut is assigned more than once.';
      continue;
    }
    seen.set(accelerator, definition.action);
    try {
      state.registered = globalShortcut.register(accelerator, () => triggerHotkeyAction(definition.action));
      if (!state.registered) state.error = 'Windows or another application is already using this shortcut.';
    } catch (error) {
      state.error = serializeError(error);
    }
  }
}

async function updateHotkeyAssignment(action, rawAccelerator) {
  const definition = HOTKEY_DEFINITIONS.find((candidate) => candidate.action === action);
  if (!definition) throw new Error('Unknown hotkey action.');
  const accelerator = normalizeAccelerator(rawAccelerator);
  if (accelerator == null) throw new Error('Use a modifier such as Ctrl or Alt plus a letter, number, function key, or named key.');
  const conflict = accelerator ? findHotkeyConflict(hotkeyAssignments, action, accelerator) : null;
  if (conflict) {
    const conflictDefinition = HOTKEY_DEFINITIONS.find((candidate) => candidate.action === conflict);
    throw new Error('That shortcut is already assigned to ' + (conflictDefinition ? conflictDefinition.label : 'another action') + '.');
  }
  hotkeyAssignments[action] = accelerator;
  await saveHotkeyAssignments();
  registerGlobalHotkeys();
  broadcastHotkeyState();
  return hotkeyStatePayload();
}

async function resetHotkeyAssignments() {
  hotkeyAssignments = defaultHotkeyAssignments();
  await saveHotkeyAssignments();
  registerGlobalHotkeys();
  broadcastHotkeyState();
  return hotkeyStatePayload();
}

async function setHotkeysSuspended(suspended) {
  hotkeysSuspended = Boolean(suspended);
  registerGlobalHotkeys();
  broadcastHotkeyState();
  return hotkeyStatePayload();
}

function cancelActiveSelection() {
  if (!activeSelection) return false;
  activeSelection.finish(null);
  showMainWindow();
  return true;
}

async function performGlobalControlHotkey(action) {
  if (action === 'pauseResumeRecording') {
    if (!activeSession) return false;
    if (activeSession.state === 'recording') return performControlAction('pause');
    if (activeSession.state === 'paused') return performControlAction('resume');
    return false;
  }
  if (action === 'markImportantMoment') return performControlAction('mark');
  if (action === 'stopRecording') return performControlAction('stop');
  if (action === 'cancelSelection') return cancelActiveSelection();
  return false;
}

function defaultCopyPath(filePath, fallbackDirectory, fallbackBaseName, extension) {
  if (filePath) {
    const directory = path.dirname(filePath);
    const baseName = path.basename(filePath, extension);
    return path.join(directory, baseName + ' copy' + extension);
  }
  return path.join(fallbackDirectory, fallbackBaseName + ' copy' + extension);
}

function getVideoDirectory() {
  try {
    return path.join(app.getPath('videos'), 'Vibecorder');
  } catch (_error) {
    return path.join(app.getPath('userData'), 'recordings');
  }
}

function getImageDirectory() {
  try {
    return path.join(app.getPath('pictures'), 'Vibecorder');
  } catch (_error) {
    return path.join(app.getPath('userData'), 'snips');
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout(promise, timeoutMs, message) {
  let timeout = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function writeImageToClipboard(image) {
  if (typeof clipboard.writeImage === 'function') {
    clipboard.writeImage(image);
    return;
  }
  if (typeof clipboard.write === 'function' && typeof ClipboardItem === 'function' && typeof Blob !== 'undefined') {
    const pngBuffer = image.toPNG();
    await withTimeout(clipboard.write([
      new ClipboardItem({
        'image/png': new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }),
      }),
    ]), CLIPBOARD_WRITE_TIMEOUT_MS, 'Timed out while writing the snip image to the clipboard.');
    return;
  }
  throw new Error('This Electron build does not expose image clipboard writes.');
}

async function captureSourceForDisplay(display, displayIndex) {
  const targetWidth = Math.max(1, Math.round(display.size.width * display.scaleFactor));
  const targetHeight = Math.max(1, Math.round(display.size.height * display.scaleFactor));
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: targetWidth, height: targetHeight },
  });
  const source = sources.find((candidate) => String(candidate.display_id) === String(display.id))
    || sources[displayIndex]
    || sources[0];
  if (!source || !source.thumbnail || source.thumbnail.isEmpty()) {
    throw new Error(`Could not capture ${display.label || 'the selected display'}.`);
  }
  return source;
}

function snipPayload(snip) {
  return {
    snipId: snip.id,
    state: 'ready',
    imagePath: snip.filePath,
    fileUrl: pathToFileURL(snip.filePath).href,
    width: snip.width,
    height: snip.height,
    region: snip.region,
    copied: Boolean(snip.copied),
    copyError: snip.copyError || null,
    createdAt: snip.createdAt.toISOString(),
  };
}

async function captureRectangularSnip(region, rawOptions = {}) {
  let captureRegion = { ...region };
  const displays = getDisplays();
  let affectedEntries = displaysForRegion(captureRegion, displays);
  if (!affectedEntries.length) throw new Error('The selected rectangle does not intersect a display.');
  if (affectedEntries.length !== 1 || !regionEqualsIntersection(captureRegion, affectedEntries[0].intersection)) {
    if (!rawOptions.clipToDisplay) {
      throw new Error('Snips that span multiple displays are not supported yet. Select a rectangle within one display.');
    }
    const largestEntry = [...affectedEntries].sort((a, b) => (
      (b.intersection.width * b.intersection.height) - (a.intersection.width * a.intersection.height)
    ))[0];
    captureRegion = { ...largestEntry.intersection };
    affectedEntries = [largestEntry];
  }

  const entry = affectedEntries[0];
  const displayIndex = displays.findIndex((display) => display.id === entry.display.id);
  const source = await captureSourceForDisplay(entry.display, Math.max(0, displayIndex));
  const imageSize = source.thumbnail.getSize();
  const cropRect = cropRectForRegion(captureRegion, entry.display, imageSize);
  if (!cropRect || cropRect.width < 1 || cropRect.height < 1) {
    throw new Error('The selected rectangle could not be mapped to the screen capture.');
  }

  const cropped = source.thumbnail.crop(cropRect);
  const pngBuffer = cropped.toPNG();
  if (!pngBuffer.length) throw new Error('The screenshot encoder did not produce PNG data.');

  const createdAt = new Date();
  const imageDirectory = await ensureDirectory(getImageDirectory());
  const filePath = uniqueFilePath(imageDirectory, `Vibecorder Snip ${makeTimestamp(createdAt)}`, '.png');
  await fsp.writeFile(filePath, pngBuffer);

  let copied = true;
  let copyError = null;
  try {
    await writeImageToClipboard(cropped);
  } catch (error) {
    copied = false;
    copyError = serializeError(error);
  }

  await setLastCapture('snip', captureRegion);
  activeSnip = {
    id: crypto.randomUUID(),
    filePath,
    width: cropRect.width,
    height: cropRect.height,
    region: captureRegion,
    createdAt,
    copied,
    copyError,
  };
  return snipPayload(activeSnip);
}

async function repeatLastCapture(rawOptions = {}) {
  if (!lastCapture) throw new Error('There is no previous capture region to repeat.');
  if (activeSelection) throw new Error('Finish or cancel the current screen selection first.');
  if (activeSession && ['recording', 'paused', 'stopping', 'finalizing'].includes(activeSession.state)) {
    throw new Error('Finish the current recording before repeating a capture.');
  }

  const snapshot = {
    type: lastCapture.type,
    region: { ...lastCapture.region },
  };
  const affectedEntries = displaysForRegion(snapshot.region, getDisplays());
  if (!affectedEntries.length) {
    throw new Error('The previous capture region no longer intersects an available display.');
  }

  hideMainWindow();
  try {
    if (snapshot.type === 'video') {
      const result = await startRecording(snapshot.region, rawOptions || {});
      return { cancelled: false, started: true, repeated: true, result };
    }

    await delay(SNIP_CAPTURE_SETTLE_MS);
    const result = await captureRectangularSnip(snapshot.region);
    showMainWindow();
    broadcastEvent('snip-ready', result);
    return { cancelled: false, captured: true, repeated: true, result };
  } catch (error) {
    showMainWindow();
    throw error;
  }
}

async function convertCaptureToWebm(inputPath, outputPath) {
  await runFfmpeg([
    '-hide_banner',
    '-y',
    '-i', inputPath,
    '-c:v', 'libvpx-vp9',
    '-crf', '34',
    '-b:v', '0',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'libopus',
    '-b:a', '128k',
    outputPath,
  ]);
}

async function prepareWebmSource(session) {
  if ((session.captureExtension || '').toLowerCase() === '.webm') return session.capturePath;
  if (!session.webmCapturePath) session.webmCapturePath = path.join(session.directory, 'recording.webm');
  if (!fs.existsSync(session.webmCapturePath) || fs.statSync(session.webmCapturePath).size === 0) {
    await convertCaptureToWebm(session.capturePath, session.webmCapturePath);
  }
  return session.webmCapturePath;
}

async function promoteVideoOutputs(session) {
  const outputFormat = normalizeOutputFormat(session.options && session.options.outputFormat);
  const videosDirectory = await ensureDirectory(getVideoDirectory());
  const baseName = `Vibecorder ${makeTimestamp(session.createdAt)}`;
  const copyFailures = [];
  let mp4FinalPath = null;
  let webmFinalPath = null;

  async function copyOutput(sourcePath, extension) {
    const targetPath = uniqueFilePath(videosDirectory, baseName, extension);
    try {
      await fsp.copyFile(sourcePath, targetPath);
      return targetPath;
    } catch (error) {
      copyFailures.push(serializeError(error));
      return sourcePath;
    }
  }

  if (outputFormat !== 'webm' && session.mp4Path) {
    mp4FinalPath = await copyOutput(session.mp4Path, '.mp4');
  }

  if (outputFormat !== 'mp4' && session.capturePath) {
    try {
      const webmSource = await prepareWebmSource(session);
      if (webmSource && fs.existsSync(webmSource) && fs.statSync(webmSource).size > 0) {
        webmFinalPath = await copyOutput(webmSource, '.webm');
      }
    } catch (error) {
      copyFailures.push('WebM export failed: ' + serializeError(error));
    }
  }

  if (outputFormat === 'webm') session.finalPath = webmFinalPath;
  else if (outputFormat === 'both') session.finalPath = mp4FinalPath || webmFinalPath;
  else session.finalPath = mp4FinalPath;

  session.webmPath = webmFinalPath;
  session.outputFormat = outputFormat;
  session.autoSaved = Boolean(session.finalPath) && copyFailures.length === 0;
  session.autoSaveError = copyFailures.length ? copyFailures.join('; ') : null;
  if (!session.finalPath) throw new Error('No usable video output file was produced. The original capture remains in the temporary session folder.');
}

async function finalizeStoppedSession(session, stopResult) {
  session.state = 'finalizing';
  session.stopResult = stopResult;
  await persistRecoveryMetadata(session);
  broadcastEvent('recording-finalizing', { sessionId: session.id });

  await waitForExpectedBytes(session, stopResult.byteCount || 0);
  closeCaptureFile(session);

  if (!fs.existsSync(session.partPath) || fs.statSync(session.partPath).size === 0) {
    throw new Error('The recorder did not produce any video data.');
  }

  const extension = stopResult.extension || '.webm';
  session.captureExtension = extension;
  session.capturePath = path.join(session.directory, `capture${extension}`);
  if (session.partPath !== session.capturePath) {
    await fsp.rename(session.partPath, session.capturePath);
  }
  await persistRecoveryMetadata(session);

  const outputFormat = normalizeOutputFormat(session.options && session.options.outputFormat);
  session.outputFormat = outputFormat;
  if (outputFormat === 'webm') {
    session.mp4Path = null;
    session.converted = false;
    session.conversionError = null;
  } else {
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
  }

  await promoteVideoOutputs(session);
  session.state = 'ready';
  session.finishedAt = new Date();
  if (session.finalPath && session.autoSaved) await removeRecoveryMetadata(session.directory);
  else await persistRecoveryMetadata(session);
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
    webmPath: session.webmPath || null,
    outputFormat: session.outputFormat || normalizeOutputFormat(session.options && session.options.outputFormat),
    capturePath: session.capturePath || null,
    captureExtension: session.captureExtension || null,
    autoSaved: Boolean(session.autoSaved),
    autoSaveError: session.autoSaveError || null,
    converted: Boolean(session.converted),
    conversionError: session.conversionError || null,
    recovered: Boolean(session.recovered),
    durationMs: session.stopResult ? session.stopResult.durationMs : 0,
    importantMomentsMs: normalizeImportantMomentsMs(session.importantMomentsMs),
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
    fileDescriptor: null,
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
      outputFormat: normalizeOutputFormat(rawOptions.outputFormat),
    },
    state: 'starting',
    createdAt: new Date(),
    capturePath: null,
    captureExtension: null,
    mp4Path: null,
    webmPath: null,
    webmCapturePath: null,
    outputFormat: normalizeOutputFormat(rawOptions.outputFormat),
    finalPath: null,
    autoSaved: false,
    autoSaveError: null,
    conversionError: null,
    importantMomentsMs: [],
  };
  sessionState.fileDescriptor = fs.openSync(sessionState.partPath, 'w');
  activeSession = sessionState;
  await persistRecoveryMetadata(sessionState);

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
    sessionState.captureExtension = result.extension || null;
    await persistRecoveryMetadata(sessionState);
    await setLastCapture('video', region);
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
    await persistRecoveryMetadata(sessionState);
    try {
      closeCaptureFile(sessionState);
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
  await persistRecoveryMetadata(sessionToStop);
  broadcastEvent('recording-stopping', { sessionId: sessionToStop.id, state: 'stopping' });

  try {
    const result = await sendRecorderCommand('stop', { sessionId: sessionToStop.id }, 60000);
    return await finalizeStoppedSession(sessionToStop, result);
  } catch (error) {
    sessionToStop.state = 'error';
    await persistRecoveryMetadata(sessionToStop);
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

async function performControlAction(action) {
  if (!activeSession) return false;
  if (action === 'pause') {
    const result = await sendRecorderCommand('pause', { sessionId: activeSession.id }, 10000);
    activeSession.state = 'paused';
    broadcastEvent('recording-progress', {
      sessionId: activeSession.id,
      ...result,
      state: 'paused',
      markCount: normalizeImportantMomentsMs(activeSession.importantMomentsMs).length,
    });
    return true;
  }
  if (action === 'resume') {
    const result = await sendRecorderCommand('resume', { sessionId: activeSession.id }, 10000);
    activeSession.state = 'recording';
    broadcastEvent('recording-progress', {
      sessionId: activeSession.id,
      ...result,
      state: 'recording',
      markCount: normalizeImportantMomentsMs(activeSession.importantMomentsMs).length,
    });
    return true;
  }
  if (action === 'mark') {
    if (!['recording', 'paused'].includes(activeSession.state)) return false;
    const result = await sendRecorderCommand('mark', { sessionId: activeSession.id }, 10000);
    const elapsedMs = Math.max(0, Math.round(Number(result.elapsedMs) || 0));
    if (!Array.isArray(activeSession.importantMomentsMs)) activeSession.importantMomentsMs = [];
    if (activeSession.importantMomentsMs.length >= MAX_IMPORTANT_MARKS) {
      throw new Error(`A recording can contain at most ${MAX_IMPORTANT_MARKS} important moments.`);
    }
    const previousCount = activeSession.importantMomentsMs.length;
    activeSession.importantMomentsMs.push(elapsedMs);
    activeSession.importantMomentsMs = normalizeImportantMomentsMs(activeSession.importantMomentsMs);
    const added = activeSession.importantMomentsMs.length > previousCount;
    if (added) await persistRecoveryMetadata(activeSession).catch(() => {});
    broadcastEvent('recording-marked', {
      sessionId: activeSession.id,
      elapsedMs,
      state: activeSession.state,
      count: activeSession.importantMomentsMs.length,
      added,
    });
    return true;
  }
  if (action === 'stop') {
    await stopActiveRecording();
    return true;
  }
  return false;
}

function registerIpcHandlers() {
  ipcMain.handle('ui:set-hud-state', (event, payload) => {
    if (!isMainWindowSender(event)) return false;
    return resizeMainWindowForHudState(payload || {});
  });

  ipcMain.handle('window:minimize', (event) => {
    if (isMainWindowSender(event)) mainWindow.minimize();
  });

  ipcMain.handle('window:close', (event) => {
    if (isMainWindowSender(event)) mainWindow.close();
  });

  ipcMain.handle('capture:get-repeat-state', (event) => {
    if (!isMainWindowSender(event)) return { available: false, type: null, region: null, updatedAt: null };
    return repeatCapturePayload();
  });

  ipcMain.handle('ui:repeat-last-capture', async (event, options) => {
    if (!isMainWindowSender(event)) throw new Error('Repeat capture can only be controlled from the Vibecorder window.');
    return repeatLastCapture(options || {});
  });

  ipcMain.handle('hotkeys:get-state', (event) => {
    if (!isMainWindowSender(event)) return { suspended: false, actions: [] };
    return hotkeyStatePayload();
  });

  ipcMain.handle('hotkeys:set', async (event, action, accelerator) => {
    if (!isMainWindowSender(event)) throw new Error('Hotkeys can only be configured from the Vibecorder window.');
    return updateHotkeyAssignment(action, accelerator);
  });

  ipcMain.handle('hotkeys:reset', async (event) => {
    if (!isMainWindowSender(event)) throw new Error('Hotkeys can only be configured from the Vibecorder window.');
    return resetHotkeyAssignments();
  });

  ipcMain.handle('hotkeys:set-suspended', async (event, suspended) => {
    if (!isMainWindowSender(event)) throw new Error('Hotkeys can only be configured from the Vibecorder window.');
    return setHotkeysSuspended(suspended);
  });

  ipcMain.handle('recovery:get-state', (event) => {
    if (!isMainWindowSender(event)) return { count: 0, busy: false, candidate: null };
    return recoveryStatePayload();
  });

  ipcMain.handle('recovery:recover', async (event) => {
    if (!isMainWindowSender(event)) throw new Error('Recovery can only be controlled from the Vibecorder window.');
    return recoverLatestCandidate();
  });

  ipcMain.handle('recovery:discard', async (event) => {
    if (!isMainWindowSender(event)) throw new Error('Recovery can only be controlled from the Vibecorder window.');
    return discardLatestCandidate();
  });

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

    let region = null;
    try {
      region = await selectRegionOnScreen('recording');
    } catch (error) {
      showMainWindow();
      throw error;
    }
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

  ipcMain.handle('ui:new-snip', async (_event, rawOptions) => {
    if (activeSession && ['recording', 'paused', 'stopping', 'finalizing'].includes(activeSession.state)) {
      throw new Error('Finish the current recording before capturing a snip.');
    }

    const options = normalizeSnipCaptureOptions(rawOptions || {});
    if (activeSelection) throw new Error('Finish or cancel the current screen selection first.');
    if (options.delayMs) {
      hideMainWindow();
      await delay(options.delayMs);
    }

    let region = null;
    if (options.mode === 'fullscreen') {
      hideMainWindow();
      await delay(SNIP_CAPTURE_SETTLE_MS);
      region = fullscreenRegionAtCursor();
    } else {
      try {
        region = await selectRegionOnScreen(options.mode === 'window' ? 'window-snip' : 'snip');
      } catch (error) {
        showMainWindow();
        throw error;
      }
      if (!region) {
        showMainWindow();
        return { cancelled: true };
      }
      if (options.mode === 'window') {
        const point = { x: region.x + Math.floor(region.width / 2), y: region.y + Math.floor(region.height / 2) };
        await delay(SNIP_CAPTURE_SETTLE_MS);
        try {
          region = await findWindowRegionAtPoint(point);
        } catch (error) {
          showMainWindow();
          throw error;
        }
      }
    }

    try {
      await delay(SNIP_CAPTURE_SETTLE_MS);
      const result = await captureRectangularSnip(region, { clipToDisplay: options.mode === 'window' });
      showMainWindow();
      broadcastEvent('snip-ready', result);
      return { cancelled: false, captured: true, result };
    } catch (error) {
      showMainWindow();
      throw error;
    }
  });

  ipcMain.on('control-action', async (_event, action) => {
    if (!activeSession) return;
    try {
      await performControlAction(action);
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
    if (!activeSession || !message || message.sessionId !== activeSession.id || activeSession.fileDescriptor == null) return;
    const buffer = Buffer.from(message.buffer);
    try {
      let offset = 0;
      while (offset < buffer.length) {
        offset += fs.writeSync(activeSession.fileDescriptor, buffer, offset, buffer.length - offset);
      }
      fs.fsyncSync(activeSession.fileDescriptor);
      activeSession.bytesWritten += buffer.length;
    } catch (error) {
      broadcastEvent('recording-warning', {
        sessionId: activeSession.id,
        warning: `A recording chunk could not be written to disk: ${serializeError(error)}`,
      });
    }
  });

  ipcMain.on('recorder-event', (_event, message) => {
    if (!message || !activeSession || message.sessionId !== activeSession.id) return;
    if (message.name === 'progress') {
      if (activeSession.state === 'recording' || activeSession.state === 'paused') {
        activeSession.state = message.data.state || activeSession.state;
      }
      broadcastEvent('recording-progress', {
        sessionId: activeSession.id,
        ...message.data,
        markCount: normalizeImportantMomentsMs(activeSession.importantMomentsMs).length,
      });
    } else if (message.name === 'warning') {
      broadcastEvent('recording-warning', { sessionId: activeSession.id, ...message.data });
    }
  });

  ipcMain.handle('video:copy-file', async (event) => {
    if (!isMainWindowSender(event)) throw new Error('Video files can only be copied from the Vibecorder window.');
    const target = activeSession && (activeSession.webmPath || activeSession.finalPath || activeSession.mp4Path);
    if (!target || !fs.existsSync(target)) throw new Error('There is no completed video recording to copy.');
    await copyFilePathsToClipboard([target]);
    return true;
  });

  ipcMain.handle('agent:create-bundle', async (event, options) => {
    if (!isMainWindowSender(event)) throw new Error('Agent bundles can only be created from the Vibecorder window.');
    return createAgentBundle(options || {});
  });

  ipcMain.handle('video:save-as', async () => {
    const sourcePath = activeSession && (activeSession.finalPath || activeSession.mp4Path || activeSession.webmPath);
    if (!activeSession || !sourcePath) throw new Error('There is no completed video recording to save.');
    const extension = path.extname(sourcePath).toLowerCase() === '.webm' ? '.webm' : '.mp4';
    const formatName = extension === '.webm' ? 'WebM' : 'MP4';
    const defaultDirectory = getVideoDirectory();
    const fallbackName = `Vibecorder ${makeTimestamp(activeSession.createdAt)}`;
    const defaultPath = defaultCopyPath(sourcePath, defaultDirectory, fallbackName, extension);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save a copy of the recording as ' + formatName,
      defaultPath,
      filters: [{ name: formatName + ' video', extensions: [extension.slice(1)] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true, path: activeSession.finalPath };

    let targetPath = result.filePath;
    if (!targetPath.toLowerCase().endsWith(extension)) targetPath += extension;
    if (path.resolve(targetPath) !== path.resolve(sourcePath)) {
      await fsp.copyFile(sourcePath, targetPath);
    }
    activeSession.finalPath = targetPath;
    activeSession.autoSaved = true;
    activeSession.autoSaveError = null;
    await removeRecoveryMetadata(activeSession.directory);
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
    if (normalizeOutputFormat(activeSession.options && activeSession.options.outputFormat) === 'webm') {
      throw new Error('WebM recordings do not require MP4 conversion.');
    }
    activeSession.mp4Path = path.join(activeSession.directory, 'recording.mp4');
    try {
      await convertCaptureToMp4(activeSession.capturePath, activeSession.mp4Path);
      activeSession.converted = true;
      activeSession.conversionError = null;
      await promoteVideoOutputs(activeSession);
      if (activeSession.autoSaved) await removeRecoveryMetadata(activeSession.directory);
      else await persistRecoveryMetadata(activeSession);
      const payload = sessionPayload(activeSession);
      broadcastEvent('recording-ready', payload);
      return payload;
    } catch (error) {
      activeSession.mp4Path = null;
      activeSession.conversionError = serializeError(error);
      await persistRecoveryMetadata(activeSession);
      throw error;
    }
  });

  ipcMain.handle('editor:open', async (event) => {
    if (!isMainWindowSender(event)) throw new Error('The snip editor can only be opened from the Vibecorder window.');
    if (!activeSnip || !activeSnip.filePath) throw new Error('Take a snip before opening the annotation editor.');
    createEditorWindow();
    return true;
  });

  ipcMain.handle('editor:get-state', (event) => {
    if (!editorWindow || editorWindow.isDestroyed() || event.sender.id !== editorWindow.webContents.id) return null;
    return activeSnip ? snipPayload(activeSnip) : null;
  });

  ipcMain.handle('editor:finish', async (event, dataUrl, copyToClipboard) => {
    if (!editorWindow || editorWindow.isDestroyed() || event.sender.id !== editorWindow.webContents.id) {
      throw new Error('Annotated snips can only be saved from the snip editor.');
    }
    return finishAnnotatedSnip(dataUrl, copyToClipboard);
  });

  ipcMain.handle('editor:close', (event) => {
    if (editorWindow && !editorWindow.isDestroyed() && event.sender.id === editorWindow.webContents.id) closeEditorWindow();
  });

  ipcMain.handle('snip:save-as', async () => {
    if (!activeSnip || !activeSnip.filePath) throw new Error('There is no snip to save.');
    const defaultDirectory = getImageDirectory();
    const fallbackName = `Vibecorder Snip ${makeTimestamp(activeSnip.createdAt)}`;
    const defaultPath = defaultCopyPath(activeSnip.filePath, defaultDirectory, fallbackName, '.png');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save a copy of the snip as PNG',
      defaultPath,
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true, imagePath: activeSnip.filePath };

    let targetPath = result.filePath;
    if (!targetPath.toLowerCase().endsWith('.png')) targetPath += '.png';
    if (path.resolve(targetPath) !== path.resolve(activeSnip.filePath)) {
      await fsp.copyFile(activeSnip.filePath, targetPath);
    }
    activeSnip.filePath = targetPath;
    const payload = snipPayload(activeSnip);
    broadcastEvent('snip-saved', payload);
    return { cancelled: false, ...payload };
  });

  ipcMain.handle('snip:open-folder', async () => {
    if (!activeSnip || !activeSnip.filePath) throw new Error('There is no snip file to show.');
    shell.showItemInFolder(activeSnip.filePath);
    return true;
  });

  ipcMain.handle('snip:copy-image', async () => {
    if (!activeSnip || !activeSnip.filePath) throw new Error('There is no snip image to copy.');
    const buffer = await fsp.readFile(activeSnip.filePath);
    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) throw new Error('The saved snip could not be decoded as an image.');
    await writeImageToClipboard(image);
    activeSnip.copied = true;
    activeSnip.copyError = null;
    return true;
  });

  ipcMain.handle('prompt:copy', async (_event, payload) => {
    const text = payload && typeof payload === 'object' ? payload.text : payload;
    const imagePath = payload && typeof payload === 'object' && typeof payload.imagePath === 'string' ? payload.imagePath : null;
    if (!text || !String(text).trim()) throw new Error('There is no prompt text to copy.');
    if (imagePath && fs.existsSync(imagePath)) {
      await copyTextAndImageToClipboard(String(text), imagePath);
      return true;
    }
    await withTimeout(clipboard.writeText(String(text)), CLIPBOARD_WRITE_TIMEOUT_MS, 'Timed out while writing the prompt to the clipboard.');
    return true;
  });

  ipcMain.handle('file:copy-path', async (event, filePath) => {
    if (!isMainWindowSender(event)) throw new Error('Files can only be copied from the Vibecorder window.');
    if (!filePath || typeof filePath !== 'string' || !fs.existsSync(filePath)) throw new Error('There is no file to copy.');
    await copyFilePathsToClipboard([filePath]);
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

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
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

function findBundledWhisperModelDir() {
  const candidates = [];
  if (app.isPackaged && process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'whisper-models'));
  candidates.push(path.join(__dirname, '..', '..', 'build', 'whisper-models'));
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

async function initialize() {
  tempRoot = path.join(app.getPath('temp'), 'vibecorder');
  await ensureDirectory(tempRoot);
  const whisperCacheDir = path.join(app.getPath('userData'), 'whisper-models');
  const whisperModelName = process.env.VIBECORDER_WHISPER_MODEL || DEFAULT_WHISPER_MODEL;
  const whisperDtype = process.env.VIBECORDER_WHISPER_DTYPE || 'q8';
  if (whisperModelName === DEFAULT_WHISPER_MODEL && whisperDtype === 'q8') {
    try {
      await seedBundledWhisperModel({
        bundleDir: findBundledWhisperModelDir(),
        cacheDir: whisperCacheDir,
        modelName: whisperModelName,
      });
    } catch (error) {
      console.warn('Could not seed the bundled Whisper model; runtime download remains available.', error);
    }
  }
  transcriptionService = createTranscriptionService({
    cacheDir: whisperCacheDir,
    modelName: whisperModelName,
    dtype: whisperDtype,
    onProgress: (progress) => broadcastEvent('dictation-progress', progress),
  });
  await refreshRecoveryCandidates(false);
  await loadLastCapture();
  await loadHotkeyAssignments();

  configureCapturePipeline();
  registerIpcHandlers();
  configureAppLifecycle();
  createMainWindow();
  registerGlobalHotkeys();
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
