'use strict';

// End-to-end CDP harness for configurable hotkeys and repeat-last-capture.
// Usage: launch Vibecorder with --remote-debugging-port=9222, then run:
//   node scripts/cdp-hotkey-repeat-smoke.js

const fs = require('fs');
const {
  WebSocketConnection,
  closeAllConnections,
  delay,
  evaluate,
  listPageTargets,
  pngDimensions,
  runPowerShell,
  waitFor,
} = require('./cdp-test-utils');

async function connectMainWindow() {
  const targets = await listPageTargets();
  const mainTarget = targets.find((target) => target.url.includes('/renderer/main/index.html'));
  if (!mainTarget) throw new Error('Could not find the Vibecorder main window target.');
  const connection = new WebSocketConnection(mainTarget.webSocketDebuggerUrl);
  await connection.connect();
  await connection.send('Page.enable').catch(() => {});
  return connection;
}

async function waitForMainReady(connection) {
  await waitFor('main window readiness', async () => evaluate(
    connection,
    `document.readyState === 'complete' && !!document.getElementById('new-snip') && !!window.vibecorder`,
  ));
}

async function reloadMainWindow(connection) {
  await connection.send('Page.bringToFront').catch(() => {});
  await connection.send('Page.reload', { ignoreCache: true }).catch(() => {});
  await waitForMainReady(connection);
  await connection.send('Page.bringToFront').catch(() => {});
  await delay(1000);
}

function hotkeyState(connection) {
  return evaluate(connection, 'window.vibecorder.getHotkeyState()');
}

function repeatState(connection) {
  return evaluate(connection, 'window.vibecorder.getRepeatState()');
}

function invokeAndCaptureError(connection, expression) {
  return evaluate(connection, `(async () => {
    try {
      await (${expression});
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) };
    }
  })()`);
}

function pressCtrlShift(keyCode) {
  runPowerShell(`Add-Type -Namespace VibecorderInput -Name Keyboard -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.IntPtr dwExtraInfo);'
[VibecorderInput.Keyboard]::keybd_event(0x11,0,0,[System.IntPtr]::Zero)
[VibecorderInput.Keyboard]::keybd_event(0x10,0,0,[System.IntPtr]::Zero)
[VibecorderInput.Keyboard]::keybd_event(${keyCode},0,0,[System.IntPtr]::Zero)
Start-Sleep -Milliseconds 35
[VibecorderInput.Keyboard]::keybd_event(${keyCode},0,2,[System.IntPtr]::Zero)
[VibecorderInput.Keyboard]::keybd_event(0x10,0,2,[System.IntPtr]::Zero)
[VibecorderInput.Keyboard]::keybd_event(0x11,0,2,[System.IntPtr]::Zero)`);
}

async function findOverlayChoice() {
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
    const preference = String(process.env.VIBECORDER_SNIP_DISPLAY || 'primary').toLowerCase();
    if (preference === 'negative') return choices.find((choice) => choice.config.display && choice.config.display.bounds.x < 0) || choices[0];
    if (preference === 'nonprimary') return choices.find((choice) => choice.config.display && !choice.config.display.primary) || choices[0];
    return choices.find((choice) => choice.config.display && choice.config.display.primary) || choices[0];
  }, 8000, 150);
}

async function dragOverlaySelection(overlayConnection, width, height) {
  const startX = 80;
  const startY = 80;
  const endX = startX + width;
  const endY = startY + height;
  await overlayConnection.send('Page.enable').catch(() => {});
  await overlayConnection.send('Page.bringToFront').catch(() => {});
  await delay(150);
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX, y: startY, button: 'none', buttons: 0, clickCount: 0 });
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1 });
  await delay(80);
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: endX, y: endY, button: 'left', buttons: 1, clickCount: 0 });
  await delay(80);
  await overlayConnection.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: endY, button: 'left', buttons: 0, clickCount: 1 });
}

async function captureInitialSnip(mainConnection) {
  await evaluate(mainConnection, `document.getElementById('new-snip').click(); true`);
  const overlayChoice = await findOverlayChoice();
  if (overlayChoice.config.mode !== 'snip') throw new Error(`Expected snip overlay mode, received ${overlayChoice.config.mode}`);
  const width = Math.min(210, Math.max(60, overlayChoice.config.display.bounds.width - 160));
  const height = Math.min(130, Math.max(60, overlayChoice.config.display.bounds.height - 160));
  await dragOverlaySelection(overlayChoice.connection, width, height);
  overlayChoice.connection.close();

  return waitFor('initial snip review', async () => {
    const state = await evaluate(mainConnection, `({
      path: document.getElementById('snip-path').textContent,
      hidden: document.getElementById('snip-card').classList.contains('hidden'),
      width: document.getElementById('snip-preview').naturalWidth,
      height: document.getElementById('snip-preview').naturalHeight,
      repeatDisabled: document.getElementById('repeat-last').disabled,
      repeatDetail: document.getElementById('repeat-detail').textContent,
    })`);
    return !state.hidden && state.path.endsWith('.png') && state.width > 0 ? state : null;
  }, 12000, 200);
}

async function restoreAssignments(connection, assignments) {
  if (!assignments) return;
  for (const [action, accelerator] of Object.entries(assignments)) {
    await evaluate(connection, `window.vibecorder.setHotkey(${JSON.stringify(action)}, ${JSON.stringify(accelerator)})`).catch(() => {});
  }
}

async function main() {
  const mainConnection = await connectMainWindow();
  let originalAssignments = null;
  try {
    await evaluate(mainConnection, `window.localStorage.removeItem('vibecorder.settingsOpen'); true`);
    await reloadMainWindow(mainConnection);

    const initialHotkeys = await hotkeyState(mainConnection);
    originalAssignments = Object.fromEntries(initialHotkeys.actions.map((action) => [action.action, action.accelerator]));
    if (initialHotkeys.actions.length !== 7) throw new Error(`Expected 7 configurable hotkey actions, found ${initialHotkeys.actions.length}`);
    const defaults = Object.fromEntries(initialHotkeys.actions.map((action) => [action.action, action.defaultAccelerator]));
    if (defaults.newRecording !== 'CommandOrControl+Shift+R' || defaults.newSnip !== 'CommandOrControl+Shift+S' || defaults.repeatLastCapture !== 'CommandOrControl+Shift+X' || defaults.markImportantMoment !== 'CommandOrControl+Shift+M') {
      throw new Error(`Unexpected capture hotkey defaults: ${JSON.stringify(defaults)}`);
    }
    if (new Set(initialHotkeys.actions.map((action) => action.accelerator).filter(Boolean)).size !== initialHotkeys.actions.filter((action) => action.accelerator).length) {
      throw new Error('Initial hotkey assignments contain duplicates.');
    }

    const initialRepeat = await repeatState(mainConnection);
    const repeatButtonState = await evaluate(mainConnection, `({
      disabled: document.getElementById('repeat-last').disabled,
      detail: document.getElementById('repeat-detail').textContent,
    })`);
    if (!initialRepeat.available && (!repeatButtonState.disabled || !repeatButtonState.detail.includes('No previous capture'))) {
      throw new Error('Repeat button is not disabled/explained when no previous capture exists.');
    }

    await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);
    const settingsLayout = await waitFor('expanded auto-saved settings layout', async () => {
      const state = await evaluate(mainConnection, `({
        height: window.innerHeight,
        settingsVisible: getComputedStyle(document.querySelector('.setup-settings')).display !== 'none',
        chips: document.querySelectorAll('.persisted-chip').length,
        horizontalOverflow: Array.from(document.querySelectorAll('.option-label-row')).some((row) => row.scrollWidth > row.clientWidth),
        noteBottom: document.querySelector('.settings-note').getBoundingClientRect().bottom,
        settingsBottom: document.querySelector('.setup-settings').getBoundingClientRect().bottom,
        footerTop: document.querySelector('.hud-footer').getBoundingClientRect().top,
      })`);
      return state.settingsVisible && state.height === 536 && state.chips === 3 && !state.horizontalOverflow && state.noteBottom <= state.settingsBottom + 1 && state.settingsBottom <= state.footerTop ? state : null;
    }, 5000, 100);
    await evaluate(mainConnection, `document.getElementById('toggle-capture-settings').click(); true`);

    await evaluate(mainConnection, `document.getElementById('help-button').click(); true`);
    const helpPanelState = await waitFor('expanded quick-help popover', async () => {
      const state = await evaluate(mainConnection, `({
        hidden: document.getElementById('help-popover').classList.contains('hidden'),
        height: window.innerHeight,
        shortcutRows: document.querySelectorAll('.help-shortcut-row').length,
        persistedChips: document.querySelectorAll('.persisted-chip').length,
        text: document.getElementById('help-popover').textContent,
      })`);
      return !state.hidden && state.height === 536 && state.shortcutRows === 7 && state.persistedChips === 3 && state.text.includes('Choose WebM once in Capture settings') ? state : null;
    }, 5000, 100);

    await evaluate(mainConnection, `document.getElementById('help-customize-shortcuts').click(); true`);
    const helpToHotkeysState = await waitFor('shortcut editor opened from quick help', async () => {
      const state = await evaluate(mainConnection, `({
        helpHidden: document.getElementById('help-popover').classList.contains('hidden'),
        hotkeysHidden: document.getElementById('hotkey-popover').classList.contains('hidden'),
        rows: document.querySelectorAll('.hotkey-row').length,
        height: window.innerHeight,
      })`);
      return state.helpHidden && !state.hotkeysHidden && state.rows === 7 && state.height === 536 ? state : null;
    }, 5000, 100);
    await evaluate(mainConnection, `document.getElementById('close-hotkeys').click(); true`);
    await waitFor('hotkeys resumed after quick-help handoff', async () => {
      const state = await hotkeyState(mainConnection);
      return !state.suspended ? state : null;
    }, 5000, 100);

    await evaluate(mainConnection, `document.getElementById('hotkeys-button').click(); true`);
    const suspendedState = await waitFor('hotkeys suspended while editor is open', async () => {
      const state = await hotkeyState(mainConnection);
      return state.suspended ? state : null;
    }, 5000, 100);
    const popoverState = await waitFor('expanded hotkey popover', async () => {
      const state = await evaluate(mainConnection, `({
        hidden: document.getElementById('hotkey-popover').classList.contains('hidden'),
        rows: document.querySelectorAll('.hotkey-row').length,
        height: window.innerHeight,
      })`);
      return !state.hidden && state.rows === 7 && state.height === 536 ? state : null;
    }, 5000, 100);
    if (!suspendedState.actions.every((action) => !action.registered)) {
      throw new Error('Global hotkeys were not suspended while the editor was open.');
    }

    const invalidResult = await invokeAndCaptureError(mainConnection, `window.vibecorder.setHotkey('newSnip', 'K')`);
    if (invalidResult.ok) throw new Error('A modifierless hotkey was incorrectly accepted.');
    const duplicateResult = await invokeAndCaptureError(mainConnection, `window.vibecorder.setHotkey('cancelSelection', 'CommandOrControl+Shift+S')`);
    if (duplicateResult.ok) throw new Error('A duplicate hotkey assignment was incorrectly accepted.');

    await evaluate(mainConnection, `document.querySelectorAll('.hotkey-key')[1].click(); true`);
    await evaluate(mainConnection, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); true`);
    const editedState = await waitFor('captured hotkey assignment', async () => {
      const state = await hotkeyState(mainConnection);
      const snip = state.actions.find((action) => action.action === 'newSnip');
      return snip && snip.accelerator === 'CommandOrControl+Shift+K' ? snip : null;
    }, 5000, 100);
    if (editedState.registered) throw new Error('Captured hotkey unexpectedly registered while shortcut editing was suspended.');

    await evaluate(mainConnection, `document.getElementById('close-hotkeys').click(); true`);
    const resumedState = await waitFor('hotkeys resumed after editor close', async () => {
      const state = await hotkeyState(mainConnection);
      return !state.suspended ? state : null;
    }, 5000, 100);
    const resumedSnip = resumedState.actions.find((action) => action.action === 'newSnip');
    if (!resumedSnip.registered) throw new Error(`Captured hotkey did not register globally after the editor closed: ${resumedSnip.error || 'unknown registration failure'}`);

    await evaluate(mainConnection, `window.vibecorder.resetHotkeys(); true`);
    await waitFor('hotkey defaults restored', async () => {
      const state = await hotkeyState(mainConnection);
      const snip = state.actions.find((action) => action.action === 'newSnip');
      return snip && snip.accelerator === snip.defaultAccelerator ? state : null;
    }, 5000, 100);

    const globalSnipHotkeyState = await evaluate(mainConnection, `window.vibecorder.setHotkey('newSnip', 'CommandOrControl+Shift+K')`);
    const globalSnipHotkey = globalSnipHotkeyState.actions.find((action) => action.action === 'newSnip');
    if (!globalSnipHotkey.registered) throw new Error(`The test-specific global snip hotkey did not register: ${globalSnipHotkey.error || 'unknown registration failure'}`);
    await evaluate(mainConnection, `window.vibecorder.setHotkey('cancelSelection', 'CommandOrControl+Shift+C')`);
    pressCtrlShift(0x4B);
    await waitFor('snip overlay opened by an operating-system global hotkey', async () => {
      const targets = await listPageTargets();
      return targets.some((target) => target.url.includes('/renderer/overlay/index.html')) ? true : null;
    }, 5000, 150);
    pressCtrlShift(0x43);
    await waitFor('selection overlay canceled by an operating-system global hotkey', async () => {
      const targets = await listPageTargets();
      return targets.some((target) => target.url.includes('/renderer/overlay/index.html')) ? null : true;
    }, 5000, 150);
    await evaluate(mainConnection, `window.vibecorder.setHotkey('cancelSelection', '')`);

    const firstSnip = await captureInitialSnip(mainConnection);
    if (firstSnip.repeatDisabled) throw new Error('Repeat remained disabled after the first snip.');
    if (!firstSnip.repeatDetail.includes('snip')) throw new Error(`Repeat detail did not describe the snip: ${firstSnip.repeatDetail}`);
    const firstRepeatState = await repeatState(mainConnection);
    if (!firstRepeatState.available || firstRepeatState.type !== 'snip') throw new Error(`Main process did not expose the snip repeat state: ${JSON.stringify(firstRepeatState)}`);

    await reloadMainWindow(mainConnection);
    const reloadedRepeatButton = await waitFor('repeat state after renderer reload', async () => {
      const state = await evaluate(mainConnection, `({
        disabled: document.getElementById('repeat-last').disabled,
        detail: document.getElementById('repeat-detail').textContent,
      })`);
      return !state.disabled && state.detail.includes('snip') ? state : null;
    }, 5000, 100);

    await evaluate(mainConnection, `document.getElementById('repeat-last').click(); true`);
    const repeatedSnip = await waitFor('repeated snip review', async () => {
      const state = await evaluate(mainConnection, `({
        path: document.getElementById('snip-path').textContent,
        hidden: document.getElementById('snip-card').classList.contains('hidden'),
        width: document.getElementById('snip-preview').naturalWidth,
        height: document.getElementById('snip-preview').naturalHeight,
        status: document.getElementById('status').textContent,
      })`);
      return !state.hidden && state.path.endsWith('.png') && state.path !== firstSnip.path && state.width > 0 ? state : null;
    }, 12000, 200);

    if (!fs.existsSync(firstSnip.path) || !fs.existsSync(repeatedSnip.path)) throw new Error('Original or repeated snip file is missing.');
    const firstPng = pngDimensions(firstSnip.path);
    const repeatedPng = pngDimensions(repeatedSnip.path);
    if (firstPng.width !== repeatedPng.width || firstPng.height !== repeatedPng.height) {
      throw new Error(`Repeated snip geometry changed: ${firstPng.width}x${firstPng.height} became ${repeatedPng.width}x${repeatedPng.height}`);
    }

    console.log(JSON.stringify({
      ok: true,
      quickHelp: {
        settingsExpandedHeight: settingsLayout.height,
        autoSavedLabelsFit: !settingsLayout.horizontalOverflow && settingsLayout.noteBottom <= settingsLayout.settingsBottom + 1 && settingsLayout.settingsBottom <= settingsLayout.footerTop,
        expandedHeight: helpPanelState.height,
        shortcutRows: helpPanelState.shortcutRows,
        persistedChips: helpPanelState.persistedChips,
        explainsWebmDefault: helpPanelState.text.includes('Choose WebM once in Capture settings'),
        customizeOpenedHotkeys: helpToHotkeysState.rows === 7 && !helpToHotkeysState.hotkeysHidden,
      },
      hotkeys: {
        actions: initialHotkeys.actions.length,
        suspendedWhileEditing: true,
        invalidRejected: true,
        duplicateRejected: true,
        capturedAccelerator: editedState.accelerator,
        capturedRegisteredAfterClose: resumedSnip.registered,
        resetDefaults: true,
        resumedAfterClose: true,
        globalSnipHotkeyOpenedOverlay: true,
        globalCancelHotkeyCanceledOverlay: true,
      },
      repeat: {
        initiallyAvailable: initialRepeat.available,
        original: { path: firstSnip.path, width: firstPng.width, height: firstPng.height },
        reloadedButtonDetail: reloadedRepeatButton.detail,
        repeated: { path: repeatedSnip.path, width: repeatedPng.width, height: repeatedPng.height },
        sameGeometry: true,
      },
    }, null, 2));
  } finally {
    await restoreAssignments(mainConnection, originalAssignments);
    closeAllConnections();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
