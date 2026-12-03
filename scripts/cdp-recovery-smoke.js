'use strict';

process.env.VIBECORDER_CDP_PORT = process.env.VIBECORDER_CDP_PORT || '9224';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const electron = require('electron');
const { scanRecoverySessions, writeRecoveryMetadata } = require('../src/main/recovery');
const {
  WebSocketConnection,
  closeAllConnections,
  delay,
  evaluate,
  listPageTargets,
  runPowerShell,
  waitFor,
} = require('./cdp-test-utils');

const PORT = Number(process.env.VIBECORDER_CDP_PORT);
const LAUNCH_TIMEOUT_MS = Number(process.env.VIBECORDER_CDP_LAUNCH_TIMEOUT_MS || (process.env.VIBECORDER_EXECUTABLE ? 60000 : 15000));
const CONTROL_TIMEOUT_MS = Number(process.env.VIBECORDER_CDP_CONTROL_TIMEOUT_MS || (process.env.VIBECORDER_EXECUTABLE ? 45000 : 10000));
const root = path.join(__dirname, '..');
const tempRoot = path.join(os.tmpdir(), 'vibecorder');

function launchApp() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const executable = process.env.VIBECORDER_EXECUTABLE;
  const args = executable
    ? [`--remote-debugging-port=${PORT}`]
    : [`--remote-debugging-port=${PORT}`, '.'];
  return spawn(executable || electron, args, {
    cwd: root,
    env,
    stdio: 'ignore',
    windowsHide: false,
  });
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}

async function connectMainWindow() {
  const target = await waitFor('Vibecorder main window target', async () => {
    const targets = await listPageTargets();
    return targets.find((candidate) => candidate.url.includes('/renderer/main/index.html')) || null;
  }, LAUNCH_TIMEOUT_MS, 200);
  const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
  await connection.connect();
  await connection.send('Page.enable').catch(() => {});
  await waitFor('main window document readiness', () => evaluate(
    connection,
    `document.readyState === 'complete' && !!document.getElementById('new-recording')`,
  ), 10000, 150);
  return connection;
}

async function prepareMainWindow(connection) {
  await evaluate(connection, `window.localStorage.removeItem('vibecorder.settingsOpen'); true`);
  await connection.send('Page.reload', { ignoreCache: true }).catch(() => {});
  await waitFor('main window reload', () => evaluate(
    connection,
    `document.readyState === 'complete' && !!document.getElementById('new-recording')`,
  ), 10000, 150);
}

async function chooseOverlay() {
  return waitFor('selection overlay windows', async () => {
    const targets = await listPageTargets();
    const overlayTargets = targets.filter((target) => target.url.includes('/renderer/overlay/index.html'));
    if (!overlayTargets.length) return null;
    const choices = [];
    for (const target of overlayTargets) {
      const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
      try {
        await connection.connect();
        const config = await evaluate(connection, 'window.vibecorderSelection && window.vibecorderSelection.getConfig()', 3000);
        if (config) choices.push({ target, connection, config });
        else connection.close();
      } catch (_error) {
        connection.close();
      }
    }
    if (!choices.length) return null;
    return choices.find((choice) => choice.config.display && choice.config.display.primary) || choices[0];
  }, 8000, 150);
}

async function dragRecordingSelection(overlayChoice) {
  const width = Math.min(260, Math.max(80, overlayChoice.config.display.bounds.width - 160));
  const height = Math.min(170, Math.max(80, overlayChoice.config.display.bounds.height - 160));
  const startX = 80;
  const startY = 80;
  const endX = startX + width;
  const endY = startY + height;
  const connection = overlayChoice.connection;

  await connection.send('Page.enable').catch(() => {});
  await connection.send('Page.bringToFront').catch(() => {});
  await delay(150);
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: startX, y: startY, button: 'none', buttons: 0, clickCount: 0,
  });
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1,
  });
  await delay(80);
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: endX, y: endY, button: 'left', buttons: 1, clickCount: 0,
  });
  await delay(80);
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: endX, y: endY, button: 'left', buttons: 0, clickCount: 1,
  });
}

async function waitForControlWindow() {
  const target = await waitFor('recording control window', async () => {
    const targets = await listPageTargets();
    return targets.find((candidate) => candidate.url.includes('/renderer/control/index.html')) || null;
  }, CONTROL_TIMEOUT_MS, 150);
  const connection = new WebSocketConnection(target.webSocketDebuggerUrl);
  await connection.connect();
  await waitFor('control window readiness', () => evaluate(
    connection,
    `document.readyState === 'complete' && !!document.getElementById('stop')`,
  ), 8000, 150);
  return connection;
}

async function main() {
  const preexisting = await scanRecoverySessions(tempRoot);
  if (preexisting.length) {
    throw new Error(`Recovery smoke test requires a clean recovery queue; found ${preexisting.length} existing candidate(s).`);
  }

  const testStartedAt = Date.now();
  let child = launchApp();
  let mainConnection = null;
  let overlayConnection = null;
  let controlConnection = null;

  try {
    mainConnection = await connectMainWindow();
    await prepareMainWindow(mainConnection);
    if (process.env.VIBECORDER_EXECUTABLE) await delay(2500);
    await evaluate(mainConnection, `document.getElementById('new-recording').click(); true`);
    const overlayChoice = await chooseOverlay();
    overlayConnection = overlayChoice.connection;
    if (overlayChoice.config.mode !== 'recording') {
      throw new Error(`Selection overlay used mode ${overlayChoice.config.mode || '(missing)'} instead of recording mode.`);
    }
    await dragRecordingSelection(overlayChoice);
    controlConnection = await waitForControlWindow();
    await delay(2100);

    const recordingCandidate = await waitFor('recording recovery metadata', async () => {
      const candidates = await scanRecoverySessions(tempRoot);
      return candidates.find((candidate) => Date.parse(candidate.createdAt) >= testStartedAt - 1000 && candidate.partBytes > 0) || null;
    }, 6000, 150);
    if (!recordingCandidate.captureExtension || !recordingCandidate.mimeType) {
      throw new Error('Recovery metadata did not record the capture container and MIME type.');
    }

    killProcessTree(child);
    await delay(1400);
    closeAllConnections();

    const crashedCandidates = await scanRecoverySessions(tempRoot);
    const crashedCandidate = crashedCandidates.find((candidate) => candidate.sessionId === recordingCandidate.sessionId);
    if (!crashedCandidate || crashedCandidate.partBytes <= 0) {
      throw new Error('The interrupted recording did not leave recoverable capture data behind.');
    }

    child = launchApp();
    mainConnection = await connectMainWindow();
    const bannerState = await waitFor('recovery banner', async () => {
      const state = await evaluate(mainConnection, `({
        hidden: document.getElementById('recovery-banner').classList.contains('hidden'),
        detail: document.getElementById('recovery-detail').textContent,
        recoverDisabled: document.getElementById('recover-recording').disabled,
        discardDisabled: document.getElementById('discard-recovery').disabled,
        recoveryOpen: document.body.classList.contains('recovery-open'),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      })`);
      return !state.hidden && state.recoveryOpen && state.innerWidth === 380 && state.innerHeight === 304 ? state : null;
    }, 10000, 150);

    if (bannerState.innerWidth !== 380 || bannerState.innerHeight !== 304) {
      throw new Error(`Recovery setup window size was ${bannerState.innerWidth}x${bannerState.innerHeight}, expected 380x304.`);
    }
    if (bannerState.recoverDisabled || bannerState.discardDisabled) {
      throw new Error('Recovery actions were disabled before recovery started.');
    }

    await evaluate(mainConnection, `document.getElementById('recover-recording').click(); true`);
    const reviewState = await waitFor('recovered video review', async () => {
      const state = await evaluate(mainConnection, `({
        status: document.getElementById('status').textContent,
        modeVideo: document.body.classList.contains('mode-video'),
        resultHidden: document.getElementById('result-card').classList.contains('hidden'),
        recoveryHidden: document.getElementById('recovery-banner').classList.contains('hidden'),
        path: document.getElementById('video-path').textContent,
        src: document.getElementById('preview').src,
        readyState: document.getElementById('preview').readyState,
        warnings: document.getElementById('recording-warnings').textContent,
        prompt: document.getElementById('prompt-preview').value,
        copyPromptDisabled: document.getElementById('copy-prompt').disabled,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      })`);
      return state.modeVideo && !state.resultHidden && state.path.endsWith('.mp4') && state.src && state.innerWidth === 380 && state.innerHeight === 512 ? state : null;
    }, 30000, 250);

    if (!fs.existsSync(reviewState.path)) throw new Error(`Recovered MP4 does not exist: ${reviewState.path}`);
    const videoBytes = fs.statSync(reviewState.path).size;
    if (videoBytes <= 0) throw new Error(`Recovered MP4 is empty: ${reviewState.path}`);
    if (!path.basename(reviewState.path).startsWith('Recovered-Vibecorder')) {
      throw new Error(`Recovered MP4 did not use the recovered filename prefix: ${reviewState.path}`);
    }
    if (!reviewState.warnings.includes('recovered from an interrupted recording')) {
      throw new Error('The recovered video review does not warn that the end may be missing.');
    }
    if (!reviewState.prompt.includes(reviewState.path)) {
      throw new Error('The copied prompt does not reference the recovered MP4 path.');
    }
    if (reviewState.copyPromptDisabled) throw new Error('Copy Agent Prompt remained disabled after recovery.');
    if (reviewState.innerWidth !== 380 || reviewState.innerHeight !== 512) {
      throw new Error(`Recovered video review window size was ${reviewState.innerWidth}x${reviewState.innerHeight}, expected 380x512.`);
    }

    const readyState = await waitFor('recovered video decodability', async () => {
      const value = await evaluate(mainConnection, `document.getElementById('preview').readyState`);
      return value >= 2 ? value : null;
    }, 8000, 200);

    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    await waitFor('recovered prompt clipboard copy', () => {
      const text = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()');
      return text.includes('Windows desktop region') && text.includes(reviewState.path);
    }, 5000, 150);

    const remaining = await scanRecoverySessions(tempRoot);
    if (remaining.some((candidate) => candidate.sessionId === recordingCandidate.sessionId)) {
      throw new Error('Recovery metadata remained active after successful recovery.');
    }

    const discardDirectory = path.join(tempRoot, `session-discard-${Date.now()}`);
    fs.mkdirSync(discardDirectory, { recursive: true });
    const discardPartPath = path.join(discardDirectory, 'capture.part');
    fs.copyFileSync(crashedCandidate.partPath, discardPartPath);
    const discardBytes = fs.statSync(discardPartPath).size;
    await writeRecoveryMetadata({
      id: 'discard-test-session',
      directory: discardDirectory,
      partPath: discardPartPath,
      state: 'recording',
      createdAt: new Date(),
      capturePath: null,
      mp4Path: path.join(discardDirectory, 'recording.mp4'),
      captureExtension: recordingCandidate.captureExtension,
      mimeType: recordingCandidate.mimeType,
      bytesWritten: discardBytes,
      region: recordingCandidate.region,
      options: recordingCandidate.options || {},
    });

    await evaluate(mainConnection, `window.vibecorder.closeWindow(); true`).catch(() => {});
    await delay(1400);
    closeAllConnections();
    child = launchApp();
    mainConnection = await connectMainWindow();

    await waitFor('discard recovery banner', async () => evaluate(
      mainConnection,
      `!document.getElementById('recovery-banner').classList.contains('hidden')`,
    ), 10000, 150);
    await evaluate(mainConnection, `document.getElementById('discard-recovery').click(); true`);
    await waitFor('discard confirmation state', async () => evaluate(
      mainConnection,
      `document.getElementById('discard-recovery').textContent === 'Confirm'`,
    ), 3000, 100);
    await evaluate(mainConnection, `document.getElementById('discard-recovery').click(); true`);
    const compactState = await waitFor('recovery banner removal after discard', async () => {
      const state = await evaluate(mainConnection, `({
        hidden: document.getElementById('recovery-banner').classList.contains('hidden'),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      })`);
      return state.hidden && state.innerWidth === 380 && state.innerHeight === 240 ? state : null;
    }, 8000, 150);

    if (fs.existsSync(discardDirectory)) throw new Error('Discard did not remove the interrupted capture directory.');
    if ((await scanRecoverySessions(tempRoot)).some((candidate) => candidate.sessionId === 'discard-test-session')) {
      throw new Error('Discard did not remove the recovery candidate.');
    }
    if (compactState.innerWidth !== 380 || compactState.innerHeight !== 240) {
      throw new Error(`Setup window size after discard was ${compactState.innerWidth}x${compactState.innerHeight}, expected 380x240.`);
    }

    console.log(JSON.stringify({
      ok: true,
      path: reviewState.path,
      videoBytes,
      readyState,
      crashedBytes: crashedCandidate.partBytes,
      captureExtension: recordingCandidate.captureExtension,
      mimeType: recordingCandidate.mimeType,
      recoveryWindowSize: { width: bannerState.innerWidth, height: bannerState.innerHeight },
      reviewWindowSize: { width: reviewState.innerWidth, height: reviewState.innerHeight },
      discardVerified: true,
      detail: bannerState.detail,
      status: reviewState.status,
    }, null, 2));
  } finally {
    closeAllConnections();
    if (child) {
      killProcessTree(child);
      child = null;
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
