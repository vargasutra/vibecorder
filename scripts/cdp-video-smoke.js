'use strict';

const fs = require('fs');
const path = require('path');
const {
  WebSocketConnection,
  closeAllConnections,
  delay,
  evaluate,
  foregroundDebuggeeWindow,
  listPageTargets,
  runPowerShell,
  waitFor,
} = require('./cdp-test-utils');

async function main() {
  const outputFormat = ['mp4', 'webm', 'both'].includes(process.env.VIBECORDER_OUTPUT_FORMAT) ? process.env.VIBECORDER_OUTPUT_FORMAT : 'mp4';
  const expectedExtension = outputFormat === 'webm' ? '.webm' : '.mp4';
  const initialTargets = await listPageTargets();
  const mainTarget = initialTargets.find((target) => target.url.includes('/renderer/main/index.html'));
  if (!mainTarget) throw new Error('Could not find the Vibecorder main window target.');

  const mainConnection = new WebSocketConnection(mainTarget.webSocketDebuggerUrl);
  await mainConnection.connect();
  let controlConnection = null;
  let overlayConnection = null;

  try {
    await mainConnection.send('Page.enable').catch(() => {});
    await mainConnection.send('Page.bringToFront').catch(() => {});
    await evaluate(mainConnection, `window.localStorage.removeItem('vibecorder.settingsOpen'); window.localStorage.removeItem('vibecorder.handoffMode'); true`);
    await mainConnection.send('Page.reload', { ignoreCache: true }).catch(() => {});
    await waitFor('main window readiness', async () => evaluate(
      mainConnection,
      `document.readyState === 'complete' && !!document.getElementById('new-recording')`,
    ));

    foregroundDebuggeeWindow();
    await waitFor('main window OS visibility', async () => {
      foregroundDebuggeeWindow();
      return (await evaluate(mainConnection, `document.visibilityState`)) === 'visible' ? true : null;
    }, 8000, 400);

    const micDeviceCount = await evaluate(mainConnection, `navigator.mediaDevices.enumerateDevices().then((devices) => devices.filter((device) => device.kind === 'audioinput').length)`);
    const micValidation = { devices: micDeviceCount, skipped: micDeviceCount === 0 };
    if (micDeviceCount > 0) {
      await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);
      await waitFor('expanded settings window for mic meter', async () => evaluate(
        mainConnection,
        `window.innerHeight === 554 && document.body.classList.contains('settings-open')`,
      ), 5000, 100);
      await evaluate(mainConnection, `(()=>{const box=document.getElementById('record-mic');box.checked=true;box.dispatchEvent(new Event('change'));return true})()`);
      const meterLive = await waitFor('live microphone meter in capture settings', async () => {
        const state = await evaluate(mainConnection, `({
          status: document.getElementById('mic-meter-status').textContent,
          live: document.getElementById('mic-meter-row').classList.contains('mic-live'),
          width: document.getElementById('mic-meter-fill').style.width,
        })`);
        return state.live && state.status === 'Live' && state.width ? state : null;
      }, 6000, 150);
      const widthSamples = [];
      for (let index = 0; index < 4; index += 1) {
        widthSamples.push(await evaluate(mainConnection, `document.getElementById('mic-meter-fill').style.width`));
        await delay(500);
      }
      micValidation.hudMeterLive = true;
      micValidation.hudMeterWidthSamples = widthSamples;
      micValidation.hudMeterUpdating = new Set(widthSamples).size > 1;
      micValidation.initialWidth = meterLive.width;
    }

    await evaluate(mainConnection, `(()=>{const select=document.getElementById('output-format-select');select.value='${outputFormat}';select.dispatchEvent(new Event('change'));document.getElementById('new-recording').click();return true})()`);

    const overlayChoice = await waitFor('selection overlay windows', async () => {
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
      const preference = String(process.env.VIBECORDER_VIDEO_DISPLAY || 'primary').toLowerCase();
      if (preference === 'negative') {
        return choices.find((choice) => choice.config.display && choice.config.display.bounds.x < 0) || choices[0];
      }
      if (preference === 'nonprimary') {
        return choices.find((choice) => choice.config.display && !choice.config.display.primary) || choices[0];
      }
      return choices.find((choice) => choice.config.display && choice.config.display.primary) || choices[0];
    }, 8000, 150);

    overlayConnection = overlayChoice.connection;
    if (overlayChoice.config.mode !== 'recording') {
      throw new Error(`Selection overlay used mode ${overlayChoice.config.mode || '(missing)'} instead of recording mode.`);
    }

    const width = Math.min(260, Math.max(80, overlayChoice.config.display.bounds.width - 160));
    const height = Math.min(170, Math.max(80, overlayChoice.config.display.bounds.height - 160));
    const startX = 80;
    const startY = 80;
    const endX = startX + width;
    const endY = startY + height;

    await overlayConnection.send('Page.enable').catch(() => {});
    await overlayConnection.send('Page.bringToFront').catch(() => {});
    await delay(150);
    await overlayConnection.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: startX, y: startY, button: 'none', buttons: 0, clickCount: 0,
    });
    await overlayConnection.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1,
    });
    await delay(80);
    await overlayConnection.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: endX, y: endY, button: 'left', buttons: 1, clickCount: 0,
    });
    await delay(80);
    await overlayConnection.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: endX, y: endY, button: 'left', buttons: 0, clickCount: 1,
    });

    const controlTarget = await waitFor('recording control window', async () => {
      const targets = await listPageTargets();
      return targets.find((target) => target.url.includes('/renderer/control/index.html')) || null;
    }, 10000, 150);
    controlConnection = new WebSocketConnection(controlTarget.webSocketDebuggerUrl);
    await controlConnection.connect();

    await waitFor('control window readiness', async () => evaluate(
      controlConnection,
      `document.readyState === 'complete' && !!document.getElementById('stop') && !!document.getElementById('mark')`,
    ));
    const controlLayout = await evaluate(controlConnection, `({
      innerWidth: window.innerWidth,
      barScrollWidth: document.getElementById('bar').scrollWidth,
      markRight: document.getElementById('mark').getBoundingClientRect().right,
      stopRight: document.getElementById('stop').getBoundingClientRect().right,
    })`);
    if (controlLayout.barScrollWidth > controlLayout.innerWidth || controlLayout.markRight > controlLayout.innerWidth || controlLayout.stopRight > controlLayout.innerWidth) {
      throw new Error(`Recording controls overflow their window: ${JSON.stringify(controlLayout)}`);
    }

    if (micDeviceCount > 0) {
      const controlMeter = await waitFor('control bar live microphone level', async () => {
        const state = await evaluate(controlConnection, `({
          hidden: document.getElementById('mic-meter').classList.contains('hidden'),
          level: document.getElementById('mic-meter-fill').dataset.level,
          width: document.getElementById('mic-meter-fill').style.width,
        })`);
        return !state.hidden && state.level !== '' && Number.isFinite(Number(state.level)) ? state : null;
      }, 6000, 150);
      micValidation.controlMeterLevel = Number(controlMeter.level);
      micValidation.controlMeterWidth = controlMeter.width;
      micValidation.hudMeterStoppedDuringRecording = await evaluate(
        mainConnection,
        `document.getElementById('mic-meter-status').textContent`,
      ) === 'Mic off';
    }
    await delay(800);
    await evaluate(controlConnection, `document.getElementById('mark').click(); true`);
    await waitFor('first important mark', async () => evaluate(
      controlConnection,
      `document.getElementById('state').textContent.includes('1 mark')`,
    ), 4000, 100);
    await evaluate(controlConnection, `document.getElementById('pause').click(); true`);
    await waitFor('paused control state', async () => evaluate(
      controlConnection,
      `document.getElementById('pause').textContent === 'Resume'`,
    ), 4000, 100);
    await delay(700);
    await evaluate(controlConnection, `document.getElementById('pause').click(); true`);
    await waitFor('resumed control state', async () => evaluate(
      controlConnection,
      `document.getElementById('pause').textContent === 'Pause'`,
    ), 4000, 100);
    await delay(1100);
    await evaluate(controlConnection, `document.getElementById('mark').click(); true`);
    await waitFor('second important mark', async () => evaluate(
      controlConnection,
      `document.getElementById('state').textContent.includes('2 marks')`,
    ), 4000, 100);
    await delay(500);
    await evaluate(controlConnection, `document.getElementById('stop').click(); true`);

    const domState = await waitFor('video review UI', async () => {
      const state = await evaluate(mainConnection, `({
        status: document.getElementById('status').textContent,
        modeVideo: document.body.classList.contains('mode-video'),
        hidden: document.getElementById('result-card').classList.contains('hidden'),
        path: document.getElementById('video-path').textContent,
        src: document.getElementById('preview').src,
        readyState: document.getElementById('preview').readyState,
        saveDisabled: document.getElementById('save-as').disabled,
        folderDisabled: document.getElementById('open-folder').disabled,
        copyPromptDisabled: document.getElementById('copy-prompt').disabled,
        prompt: document.getElementById('prompt-preview').value,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      })`);
      return !state.hidden && state.path.endsWith(expectedExtension) && state.src && state.modeVideo && state.innerWidth === 380 && state.innerHeight === 512 ? state : null;
    }, 20000, 250);

    if (!fs.existsSync(domState.path)) throw new Error(`Video file does not exist: ${domState.path}`);
    const videoBytes = fs.statSync(domState.path).size;
    if (videoBytes <= 0) throw new Error(`Video file is empty: ${domState.path}`);
    if (!domState.prompt.includes('Windows desktop region') || !domState.prompt.includes(domState.path)) {
      throw new Error('The copied prompt text does not correctly reference the video.');
    }
    const importantMomentLine = domState.prompt.split('\n').find((line) => line.startsWith('Important moments: '));
    if (!importantMomentLine) throw new Error('The video prompt does not include the marked important moments.');
    const importantMoments = importantMomentLine.slice('Important moments: '.length).split(',').map((value) => value.trim()).filter(Boolean);
    if (importantMoments.length !== 2 || importantMoments.some((value) => !/^\d+:\d{2}(?::\d{2})?$/.test(value))) {
      throw new Error(`Expected two timestamp-formatted important moments, received: ${importantMomentLine}`);
    }
    if (domState.saveDisabled || domState.folderDisabled || domState.copyPromptDisabled) {
      throw new Error('One or more video review actions remained disabled.');
    }
    if (domState.innerWidth !== 380 || domState.innerHeight !== 512) {
      throw new Error(`Video review window size was ${domState.innerWidth}x${domState.innerHeight}, expected 380x512.`);
    }

    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    await waitFor('Copy prompt button', () => {
      const text = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()');
      return text.includes('Windows desktop region') && text.includes(domState.path);
    }, 5000, 150);

    const handoffValidation = await evaluate(mainConnection, `(() => {
      const localPrompt = document.getElementById('prompt-preview').value;
      document.getElementById('handoff-cloud').click();
      const cloudPrompt = document.getElementById('prompt-preview').value;
      const cloudActive = document.getElementById('handoff-cloud').classList.contains('active');
      const localActiveInCloudMode = document.getElementById('handoff-local').classList.contains('active');
      document.getElementById('handoff-local').click();
      const restoredPrompt = document.getElementById('prompt-preview').value;
      return {
        localHasPath: localPrompt.includes(document.getElementById('video-path').textContent),
        cloudOmitsPath: !cloudPrompt.includes(document.getElementById('video-path').textContent),
        cloudExplainsAttachment: cloudPrompt.includes('separate attachment in this chat'),
        cloudKeepsDuration: cloudPrompt.includes('Recording duration:'),
        cloudKeepsMoments: cloudPrompt.includes('Important moments:'),
        cloudActive,
        localActiveInCloudMode,
        restoredToLocal: restoredPrompt === localPrompt,
        persisted: window.localStorage.getItem('vibecorder.handoffMode'),
      };
    })()`);
    if (!handoffValidation.localHasPath || !handoffValidation.cloudOmitsPath || !handoffValidation.cloudExplainsAttachment || !handoffValidation.cloudKeepsDuration || !handoffValidation.cloudKeepsMoments || !handoffValidation.cloudActive || handoffValidation.localActiveInCloudMode || !handoffValidation.restoredToLocal || handoffValidation.persisted !== 'local') {
      throw new Error(`Handoff mode validation failed: ${JSON.stringify(handoffValidation)}`);
    }
    const reviewLayout = await evaluate(mainConnection, `({
      panelOverflow: document.querySelector('.review-panel').scrollHeight - document.querySelector('.review-panel').clientHeight,
      handoffVisible: document.querySelector('.handoff-mode-row').getBoundingClientRect().height > 0,
    })`);

    const handoffButtons = await evaluate(mainConnection, `({
      promptEnabled: !document.getElementById('copy-prompt').disabled,
      dictationEnabled: !document.getElementById('copy-dictation').disabled,
    })`);
    if (!handoffButtons.promptEnabled || !handoffButtons.dictationEnabled) {
      throw new Error(`Video handoff buttons are wrong: ${JSON.stringify(handoffButtons)}`);
    }
    await evaluate(mainConnection, `document.getElementById('handoff-cloud').click(); true`);
    await evaluate(mainConnection, `document.getElementById('copy-prompt').click(); true`);
    const bundleStatus = await waitFor('cloud copy-prompt zip clipboard copy', () => {
      const text = runPowerShell('Add-Type -AssemblyName System.Windows.Forms; $files = [System.Windows.Forms.Clipboard]::GetFileDropList(); if ($files -and $files.Count -gt 0) { $files[0] } else { \"\" }');
      return text.toLowerCase().endsWith('.zip') && fs.existsSync(text.trim()) ? text.trim() : null;
    }, 25000, 300);
    const bundleStatusText = await evaluate(mainConnection, `document.getElementById('status').textContent`);
    if (!bundleStatusText.includes('copied to the clipboard')) {
      throw new Error(`Zip bundle status did not report clipboard copy: ${bundleStatusText}`);
    }
    const bundlePrompt = fs.readFileSync(path.join(bundleStatus.replace(/\.zip$/, ''), 'prompt.md'), 'utf8');
    if (!bundlePrompt.includes('included in this bundle as recording.')) {
      throw new Error(`Video bundle prompt.md is not bundle-aware: ${bundlePrompt.slice(0, 120)}`);
    }
    try { fs.unlinkSync(bundleStatus); } catch (_error) {}
    try { fs.rmSync(bundleStatus.replace(/\.zip$/, ''), { recursive: true, force: true }); } catch (_error) {}
    await evaluate(mainConnection, `document.getElementById('handoff-local').click(); true`);

    const repeatState = await evaluate(mainConnection, 'window.vibecorder.getRepeatState()');
    if (!repeatState.available || repeatState.type !== 'video') {
      throw new Error(`Video repeat state was not exposed after recording: ${JSON.stringify(repeatState)}`);
    }
    if (repeatState.region.width !== width || repeatState.region.height !== height) {
      throw new Error(`Video repeat geometry ${repeatState.region.width}x${repeatState.region.height} did not match the original selection ${width}x${height}`);
    }

    await evaluate(mainConnection, `(()=>{const box=document.getElementById('instructions');box.value='stale instructions from the first capture';box.dispatchEvent(new Event('input'));return true})()`);
    const staleInstructionsPresent = await evaluate(mainConnection, `document.getElementById('prompt-preview').value.includes('stale instructions from the first capture')`);
    if (!staleInstructionsPresent) throw new Error('Could not seed stale instructions for the reset validation.');

    const repeatStart = await evaluate(mainConnection, `window.vibecorder.repeatLastCapture({ microphone: false, systemAudio: false, micDeviceId: '', fps: 20, outputFormat: '${outputFormat}' })`, 20000);
    if (!repeatStart.started || !repeatStart.repeated) throw new Error(`Repeat-last-capture did not start a repeated video: ${JSON.stringify(repeatStart)}`);
    const repeatedControlTarget = await waitFor('repeated recording control window', async () => {
      const targets = await listPageTargets();
      return targets.find((target) => target.url.includes('/renderer/control/index.html')) || null;
    }, 10000, 150);
    const repeatedControlConnection = new WebSocketConnection(repeatedControlTarget.webSocketDebuggerUrl);
    await repeatedControlConnection.connect();
    await waitFor('repeated control window readiness', async () => evaluate(
      repeatedControlConnection,
      `document.readyState === 'complete' && !!document.getElementById('stop')`,
    ));
    await delay(1000);
    if (micDeviceCount > 0) {
      const miclessMeter = await evaluate(repeatedControlConnection, `({
        hidden: document.getElementById('mic-meter').classList.contains('hidden'),
        level: document.getElementById('mic-meter-fill').dataset.level || '',
      })`);
      micValidation.hiddenWithoutMicrophone = miclessMeter.hidden && miclessMeter.level === '';
    }
    await evaluate(repeatedControlConnection, `document.getElementById('stop').click(); true`);

    const repeatedVideoState = await waitFor('repeated video review UI', async () => {
      const state = await evaluate(mainConnection, `({
        path: document.getElementById('video-path').textContent,
        readyState: document.getElementById('preview').readyState,
        hidden: document.getElementById('result-card').classList.contains('hidden'),
        modeVideo: document.body.classList.contains('mode-video'),
      })`);
      return !state.hidden && state.modeVideo && state.path.endsWith(expectedExtension) && state.path !== domState.path ? state : null;
    }, 20000, 250);
    if (!fs.existsSync(repeatedVideoState.path) || fs.statSync(repeatedVideoState.path).size <= 0) {
      throw new Error(`Repeated video file is missing or empty: ${repeatedVideoState.path}`);
    }
    const instructionsReset = await evaluate(mainConnection, `({
      instructions: document.getElementById('instructions').value,
      promptHasStale: document.getElementById('prompt-preview').value.includes('stale instructions from the first capture'),
    })`);
    if (instructionsReset.instructions !== '' || instructionsReset.promptHasStale) {
      throw new Error(`Instructions were not reset for the new capture: ${JSON.stringify(instructionsReset)}`);
    }
    repeatedControlConnection.close();

    console.log(JSON.stringify({
      ok: true,
      path: domState.path,
      outputFormat,
      videoBytes,
      readyState: domState.readyState,
      windowSize: { width: domState.innerWidth, height: domState.innerHeight },
      copyPrompt: true,
      controlLayout,
      importantMoments,
      micValidation,
      handoffValidation,
      reviewLayout,
      display: {
        id: overlayChoice.config.display.id,
        bounds: overlayChoice.config.display.bounds,
        primary: Boolean(overlayChoice.config.display.primary),
      },
      status: domState.status,
      promptStartsWith: domState.prompt.split('\n')[0],
      repeatVideo: {
        started: true,
        sameGeometry: true,
        path: repeatedVideoState.path,
        bytes: fs.statSync(repeatedVideoState.path).size,
        readyState: repeatedVideoState.readyState,
        instructionsReset: instructionsReset.instructions === '' && !instructionsReset.promptHasStale,
      },
    }, null, 2));
  } finally {
    closeAllConnections();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
