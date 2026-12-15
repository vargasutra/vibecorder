(() => {
  'use strict';

  const api = window.vibecorder;
  const elements = {
    newRecording: document.getElementById('new-recording'),
    newSnip: document.getElementById('new-snip'),
    repeatLast: document.getElementById('repeat-last'),
    repeatDetail: document.getElementById('repeat-detail'),
    recordingHotkeyLabel: document.getElementById('recording-hotkey-label'),
    snipHotkeyLabel: document.getElementById('snip-hotkey-label'),
    hotkeysButton: document.getElementById('hotkeys-button'),
    helpButton: document.getElementById('help-button'),
    helpPopover: document.getElementById('help-popover'),
    closeHelp: document.getElementById('close-help'),
    helpShortcutSummary: document.getElementById('help-shortcut-summary'),
    helpCustomizeShortcuts: document.getElementById('help-customize-shortcuts'),
    hotkeyPopover: document.getElementById('hotkey-popover'),
    closeHotkeys: document.getElementById('close-hotkeys'),
    hotkeyList: document.getElementById('hotkey-list'),
    resetHotkeys: document.getElementById('reset-hotkeys'),
    hotkeyMessage: document.getElementById('hotkey-message'),
    recordMic: document.getElementById('record-mic'),
    recordSystem: document.getElementById('record-system'),
    micSelect: document.getElementById('mic-select'),
    enableMic: document.getElementById('enable-mic'),
    refreshMics: document.getElementById('refresh-mics'),
    micMeterRow: document.getElementById('mic-meter-row'),
    micMeterFill: document.getElementById('mic-meter-fill'),
    micMeterStatus: document.getElementById('mic-meter-status'),
    fpsSelect: document.getElementById('fps-select'),
    outputFormatSelect: document.getElementById('output-format-select'),
    snipModeSelect: document.getElementById('snip-mode-select'),
    snipDelaySelect: document.getElementById('snip-delay-select'),
    status: document.getElementById('status'),
    statusDot: document.getElementById('status-dot'),
    footerHint: document.getElementById('footer-hint'),
    recoveryBanner: document.getElementById('recovery-banner'),
    recoveryDetail: document.getElementById('recovery-detail'),
    recoverRecording: document.getElementById('recover-recording'),
    discardRecovery: document.getElementById('discard-recovery'),
    setupButton: document.getElementById('setup-button'),
    settingsToggle: document.getElementById('toggle-capture-settings'),
    windowMinimize: document.getElementById('window-minimize'),
    windowClose: document.getElementById('window-close'),
    reviewNewVideo: document.getElementById('review-new-video'),
    reviewNewSnip: document.getElementById('review-new-snip'),
    savedKind: document.getElementById('saved-kind'),
    savedDetail: document.getElementById('saved-detail'),
    resultCard: document.getElementById('result-card'),
    preview: document.getElementById('preview'),
    videoPath: document.getElementById('video-path'),
    saveAs: document.getElementById('save-as'),
    copyVideoFile: document.getElementById('copy-video-file'),
    openFolder: document.getElementById('open-folder'),
    retryConvert: document.getElementById('retry-convert'),
    recordingWarnings: document.getElementById('recording-warnings'),
    snipCard: document.getElementById('snip-card'),
    snipPreview: document.getElementById('snip-preview'),
    snipPath: document.getElementById('snip-path'),
    copyImage: document.getElementById('copy-image'),
    annotateSnip: document.getElementById('annotate-snip'),
    saveSnipAs: document.getElementById('save-snip-as'),
    openSnipFolder: document.getElementById('open-snip-folder'),
    snipWarnings: document.getElementById('snip-warnings'),
    promptCard: document.getElementById('prompt-card'),
    dictate: document.getElementById('dictate'),
    dictateLabel: document.getElementById('dictate-label'),
    retryTranscription: document.getElementById('retry-transcription'),
    dictationStatus: document.getElementById('dictation-status'),
    dictationMeter: document.getElementById('dictation-meter'),
    dictationMeterFill: document.getElementById('dictation-meter-fill'),
    instructions: document.getElementById('instructions'),
    promptPreview: document.getElementById('prompt-preview'),
    copyPrompt: document.getElementById('copy-prompt'),
    agentBundle: document.getElementById('agent-bundle'),
    copyDictation: document.getElementById('copy-dictation'),
    handoffLocal: document.getElementById('handoff-local'),
    handoffCloud: document.getElementById('handoff-cloud'),
  };

  let currentRecording = null;
  let currentSnip = null;
  let currentEvidenceType = null;
  let currentView = 'setup';
  let settingsOpen = false;
  let microphoneDevices = [];
  let dictation = null;
  let handoffMode = 'local';
  let evidenceGeneration = 0;
  let transcriptionInProgress = false;
  let lastFailedDictationPath = null;
  let recoveryState = null;
  let discardRecoveryArmed = false;
  let discardRecoveryResetTimer = null;
  let repeatCaptureState = { available: false, type: null, region: null, updatedAt: null };
  let captureActionsDisabled = false;
  let hotkeyState = null;
  let hotkeyCaptureAction = null;
  let hotkeyPopoverOpen = false;
  let helpPopoverOpen = false;
  let micMonitor = null;
  let micMonitorStarting = false;
  let micMonitorRetryPending = false;
  let micMonitorToken = 0;

  function errorText(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    return error.message || String(error);
  }

  function loadSettingsOpenPreference() {
    try {
      settingsOpen = window.localStorage.getItem('vibecorder.settingsOpen') === 'true';
    } catch (_error) {
      settingsOpen = false;
    }
  }

  function saveSettingsOpenPreference() {
    try {
      window.localStorage.setItem('vibecorder.settingsOpen', String(settingsOpen));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function hasReviewEvidence() {
    return Boolean((currentEvidenceType === 'video' && currentRecording) || (currentEvidenceType === 'snip' && currentSnip));
  }

  function syncHudState() {
    const effectiveSettingsOpen = currentView === 'setup' && settingsOpen;
    const recoveryVisible = currentView === 'setup' && Boolean(recoveryState && recoveryState.candidate);
    document.body.classList.remove('mode-setup', 'mode-video', 'mode-snip');
    document.body.classList.add(`mode-${currentView}`);
    document.body.classList.toggle('settings-open', effectiveSettingsOpen);
    document.body.classList.toggle('recovery-open', recoveryVisible);
    elements.settingsToggle.setAttribute('aria-expanded', String(effectiveSettingsOpen));
    const setupTitle = currentView === 'setup' && hasReviewEvidence() ? 'Return to capture review' : 'Capture setup';
    elements.setupButton.title = setupTitle;
    elements.setupButton.setAttribute('aria-label', setupTitle);
    elements.footerHint.textContent = currentView === 'setup' ? 'Compact mode' : currentView === 'video' ? 'Video review' : 'Snip review';
    api.setHudState({ view: currentView, settingsOpen: effectiveSettingsOpen, recoveryVisible, hotkeysOpen: hotkeyPopoverOpen, helpOpen: helpPopoverOpen }).catch(() => {});
    syncMicMonitor();
  }

  function setView(view) {
    if (!['setup', 'video', 'snip'].includes(view)) return;
    currentView = view;
    syncHudState();
  }

  function toggleCaptureSettings() {
    if (currentView !== 'setup') {
      currentView = 'setup';
      settingsOpen = true;
    } else {
      settingsOpen = !settingsOpen;
    }
    saveSettingsOpenPreference();
    syncHudState();
  }

  function setStatus(message, type = 'idle') {
    elements.status.textContent = message;
    elements.status.className = `status ${type}`;
    elements.statusDot.className = `status-dot ${type}`;
  }

  function setDictationStatus(message, isError = false) {
    elements.dictationStatus.textContent = message;
    elements.dictationStatus.style.color = isError ? '#f87171' : '#96a3b8';
  }

  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.round((ms || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return minutes ? `${minutes} min ${seconds} sec` : `${seconds} sec`;
  }

  function formatTimestamp(ms) {
    const totalSeconds = Math.max(0, Math.floor((ms || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const ss = String(seconds).padStart(2, '0');
    if (hours) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
    return `${minutes}:${ss}`;
  }

  function formatBytes(bytes) {
    if (!bytes) return 'size unknown';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${bytes} bytes`;
  }

  function resetDiscardRecoveryArmed() {
    discardRecoveryArmed = false;
    if (discardRecoveryResetTimer) clearTimeout(discardRecoveryResetTimer);
    discardRecoveryResetTimer = null;
    elements.discardRecovery.textContent = 'Discard';
  }

  function updateRecoveryState(payload) {
    recoveryState = payload && payload.candidate ? payload : null;
    resetDiscardRecoveryArmed();
    if (!recoveryState) {
      elements.recoveryBanner.classList.add('hidden');
      syncHudState();
      return;
    }

    const candidate = recoveryState.candidate;
    const createdAt = candidate.createdAt && !Number.isNaN(Date.parse(candidate.createdAt))
      ? new Date(candidate.createdAt).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : 'unknown time';
    const extraCount = recoveryState.count > 1 ? ` · ${recoveryState.count - 1} more` : '';
    elements.recoveryDetail.textContent = `${createdAt} · ${formatBytes(candidate.bytes)}${extraCount}`;
    elements.recoverRecording.disabled = Boolean(recoveryState.busy);
    elements.discardRecovery.disabled = Boolean(recoveryState.busy);
    elements.recoverRecording.textContent = recoveryState.busy ? 'Working…' : 'Recover';
    elements.recoveryBanner.classList.remove('hidden');
    syncHudState();
  }

  async function recoverRecording() {
    try {
      elements.recoverRecording.disabled = true;
      elements.discardRecovery.disabled = true;
      elements.recoverRecording.textContent = 'Working…';
      setStatus('Recovering the interrupted recording. This can take a moment…', 'busy');
      const result = await api.recoverRecording();
      updateRecording(result);
      setStatus(`Recovered recording saved to ${result.videoPath}. Review it before copying your prompt.`, 'ok');
    } catch (error) {
      setStatus(`Recovery failed: ${errorText(error)}. You can retry or discard the interrupted capture.`, 'error');
    }
  }

  async function discardRecovery() {
    if (!discardRecoveryArmed) {
      discardRecoveryArmed = true;
      elements.discardRecovery.textContent = 'Confirm';
      discardRecoveryResetTimer = setTimeout(resetDiscardRecoveryArmed, 3500);
      return;
    }

    try {
      elements.recoverRecording.disabled = true;
      elements.discardRecovery.disabled = true;
      await api.discardRecovery();
      resetDiscardRecoveryArmed();
      setStatus('Interrupted recording discarded.', 'idle');
    } catch (error) {
      elements.recoverRecording.disabled = false;
      elements.discardRecovery.disabled = false;
      resetDiscardRecoveryArmed();
      setStatus(`Could not discard the interrupted recording: ${errorText(error)}`, 'error');
    }
  }

  function escapeNone(value) {
    return value || '';
  }

  async function refreshMicrophones() {
    const previousValue = elements.micSelect.value;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      microphoneDevices = devices.filter((device) => device.kind === 'audioinput');
      elements.micSelect.innerHTML = '';

      if (!microphoneDevices.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'No microphone detected';
        elements.micSelect.appendChild(option);
        elements.micSelect.disabled = true;
        elements.recordMic.checked = false;
        elements.recordMic.disabled = true;
        elements.dictate.disabled = true;
        return;
      }

      microphoneDevices.forEach((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId || '';
        option.textContent = device.label || `Microphone ${index + 1}`;
        elements.micSelect.appendChild(option);
      });
      elements.micSelect.disabled = false;
      elements.recordMic.disabled = false;
      elements.dictate.disabled = false;
      if (previousValue && microphoneDevices.some((device) => device.deviceId === previousValue)) {
        elements.micSelect.value = previousValue;
      }
    } catch (error) {
      setStatus(`Could not enumerate microphones: ${errorText(error)}`, 'error');
    }
    restartMicMonitor();
  }

  async function enableMicrophoneAccess() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getTracks().forEach((track) => track.stop());
      await refreshMicrophones();
      setStatus('Microphone access is available.', 'ok');
      syncMicMonitor();
    } catch (error) {
      setStatus(`Microphone access failed: ${errorText(error)}. You can still record video and system audio.`, 'error');
    }
  }

  function setMicMeterState(statusText, mode, coverPercent) {
    elements.micMeterRow.classList.toggle('mic-live', mode === 'live');
    elements.micMeterRow.classList.toggle('mic-error', mode === 'error');
    elements.micMeterStatus.textContent = statusText;
    elements.micMeterStatus.title = statusText;
    if (Number.isFinite(coverPercent)) elements.micMeterFill.style.width = `${coverPercent}%`;
  }

  function micMonitorWanted() {
    return currentView === 'setup'
      && settingsOpen
      && elements.recordMic.checked
      && !elements.recordMic.disabled
      && microphoneDevices.length > 0;
  }

  function stopMicMonitor() {
    micMonitorToken += 1;
    if (!micMonitor) {
      setMicMeterState('Mic off', 'off', 100);
      return;
    }
    const monitor = micMonitor;
    micMonitor = null;
    clearInterval(monitor.timerId);
    monitor.stream.getTracks().forEach((track) => track.stop());
    if (monitor.audioContext.state !== 'closed') monitor.audioContext.close().catch(() => {});
    setMicMeterState('Mic off', 'off', 100);
  }

  async function startMicMonitor() {
    if (micMonitor) return;
    if (micMonitorStarting) {
      micMonitorRetryPending = true;
      return;
    }
    micMonitorStarting = true;
    micMonitorRetryPending = false;
    const token = ++micMonitorToken;
    try {
      const audioConstraint = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (elements.micSelect.value) audioConstraint.deviceId = { exact: elements.micSelect.value };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
      if (token !== micMonitorToken || !micMonitorWanted()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const audioContext = new AudioContext();
      await audioContext.resume().catch(() => {});
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize);
      const monitor = {
        stream,
        audioContext,
        analyser,
        buffer,
        smoothed: 0,
        timerId: 0,
      };
      micMonitor = monitor;
      setMicMeterState('Live', 'live');

      const updateMeter = () => {
        if (micMonitor !== monitor) return;
        analyser.getFloatTimeDomainData(buffer);
        let sumSquares = 0;
        for (let index = 0; index < buffer.length; index += 1) sumSquares += buffer[index] * buffer[index];
        const rms = Math.sqrt(sumSquares / buffer.length);
        const level = rms > 0 ? Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 60)) : 0;
        monitor.smoothed = Math.max(level, monitor.smoothed * 0.82);
        elements.micMeterFill.style.width = `${Math.round((1 - monitor.smoothed) * 1000) / 10}%`;
      };
      updateMeter();
      monitor.timerId = setInterval(updateMeter, 50);
    } catch (error) {
      if (token === micMonitorToken) setMicMeterState('Unavailable', 'error', 100);
    } finally {
      micMonitorStarting = false;
      if (micMonitorRetryPending) {
        micMonitorRetryPending = false;
        syncMicMonitor();
      }
    }
  }

  function syncMicMonitor() {
    if (micMonitorWanted()) startMicMonitor();
    else stopMicMonitor();
  }

  function restartMicMonitor() {
    if (!micMonitor) {
      syncMicMonitor();
      return;
    }
    stopMicMonitor();
    syncMicMonitor();
  }

  function recordingOptions() {
    return {
      microphone: elements.recordMic.checked,
      systemAudio: elements.recordSystem.checked,
      micDeviceId: elements.micSelect.value,
      fps: Number(elements.fpsSelect.value),
      outputFormat: elements.outputFormatSelect.value,
    };
  }

  function loadSnipCapturePreferences() {
    try {
      const mode = window.localStorage.getItem('vibecorder.snipMode');
      const delayMs = Number(window.localStorage.getItem('vibecorder.snipDelayMs'));
      const outputFormat = window.localStorage.getItem('vibecorder.outputFormat');
      if (['rectangle', 'window', 'fullscreen'].includes(mode)) elements.snipModeSelect.value = mode;
      if ([0, 3000, 5000, 10000].includes(delayMs)) elements.snipDelaySelect.value = String(delayMs);
      if (['mp4', 'webm', 'both'].includes(outputFormat)) elements.outputFormatSelect.value = outputFormat;
    } catch (_error) {}
  }

  function saveSnipCapturePreferences() {
    try {
      window.localStorage.setItem('vibecorder.snipMode', elements.snipModeSelect.value);
      window.localStorage.setItem('vibecorder.snipDelayMs', elements.snipDelaySelect.value);
      window.localStorage.setItem('vibecorder.outputFormat', elements.outputFormatSelect.value);
    } catch (_error) {}
  }

  function loadHandoffModePreference() {
    try {
      const saved = window.localStorage.getItem('vibecorder.handoffMode');
      handoffMode = saved === 'cloud' ? 'cloud' : 'local';
    } catch (_error) {
      handoffMode = 'local';
    }
  }

  function setHandoffMode(mode) {
    handoffMode = mode === 'cloud' ? 'cloud' : 'local';
    elements.handoffLocal.classList.toggle('active', handoffMode === 'local');
    elements.handoffCloud.classList.toggle('active', handoffMode === 'cloud');
    try {
      window.localStorage.setItem('vibecorder.handoffMode', handoffMode);
    } catch (_error) {}
    updatePromptPreview();
  }

  function snipCaptureOptions() {
    return {
      mode: elements.snipModeSelect.value,
      delayMs: Number(elements.snipDelaySelect.value) || 0,
    };
  }

  function setCaptureButtonsDisabled(disabled) {
    captureActionsDisabled = disabled;
    for (const button of [elements.newRecording, elements.newSnip, elements.reviewNewVideo, elements.reviewNewSnip]) {
      button.disabled = disabled;
    }
    updateRepeatButton();
  }

  function updateRepeatButton() {
    const available = Boolean(repeatCaptureState && repeatCaptureState.available);
    elements.repeatLast.disabled = captureActionsDisabled || !available;
    if (!available) {
      elements.repeatDetail.textContent = 'No previous capture';
      elements.repeatLast.title = 'Record or snip a region first';
      return;
    }
    const region = repeatCaptureState.region;
    const typeLabel = repeatCaptureState.type === 'video' ? 'video' : 'snip';
    elements.repeatDetail.textContent = region ? typeLabel + ' · ' + region.width + ' × ' + region.height : typeLabel;
    elements.repeatLast.title = 'Repeat the last ' + typeLabel + ' capture region';
  }

  function updateRepeatState(payload) {
    repeatCaptureState = payload && payload.available ? payload : { available: false, type: null, region: null, updatedAt: null };
    updateRepeatButton();
  }

  async function repeatLastCapture() {
    closeCapturePopovers();
    if (!repeatCaptureState || !repeatCaptureState.available) {
      setStatus('There is no previous capture region to repeat yet.', 'error');
      return;
    }
    if (repeatCaptureState.type === 'video' && elements.recordMic.checked && !microphoneDevices.length) {
      setStatus('No microphone is available. Uncheck microphone recording or connect a microphone first.', 'error');
      return;
    }

    setCaptureButtonsDisabled(true);
    setStatus(repeatCaptureState.type === 'video' ? 'Repeating the last video region…' : 'Repeating the last snip region…', 'busy');
    try {
      const result = await api.repeatLastCapture(recordingOptions());
      if (repeatCaptureState.type === 'snip' && result.result) {
        updateSnip(result.result);
        setStatus('Repeated snip captured and copied to the clipboard. Saved PNG: ' + result.result.width + ' × ' + result.result.height + '.', 'ok');
      } else {
        setStatus('Recording started from the previous region. Use the floating controls to pause, resume, or stop.', 'busy');
      }
    } catch (error) {
      setStatus('Could not repeat the last capture: ' + errorText(error), 'error');
    } finally {
      setCaptureButtonsDisabled(false);
    }
  }

  async function startNewRecording() {
    closeCapturePopovers();
    if (elements.recordMic.checked && !microphoneDevices.length) {
      setStatus('No microphone is available. Uncheck microphone recording or connect a microphone first.', 'error');
      return;
    }

    setCaptureButtonsDisabled(true);
    setStatus('Drag a rectangle over the desktop area to record. Esc or right-click cancels.', 'busy');
    try {
      const result = await api.startNewRecording(recordingOptions());
      if (result.cancelled) {
        setStatus('Selection canceled. Nothing was recorded.', 'idle');
      } else {
        setStatus('Recording started. Use the floating controls to pause, resume, or stop.', 'busy');
      }
    } catch (error) {
      setStatus(`Could not start recording: ${errorText(error)}`, 'error');
    } finally {
      setCaptureButtonsDisabled(false);
    }
  }

  async function startNewSnip() {
    closeCapturePopovers();
    const options = snipCaptureOptions();
    setCaptureButtonsDisabled(true);
    const delayText = options.delayMs ? ' after the ' + Math.round(options.delayMs / 1000) + '-second delay' : '';
    const statusByMode = {
      rectangle: 'Drag a rectangle over the desktop area to snip' + delayText + '. Esc or right-click cancels.',
      window: 'Click the window to snip' + delayText + '. Esc or right-click cancels.',
      fullscreen: 'Capturing the full monitor under the cursor' + delayText + '…',
    };
    setStatus(statusByMode[options.mode] || statusByMode.rectangle, 'busy');
    try {
      const result = await api.startNewSnip(options);
      if (result.cancelled) {
        setStatus('Selection canceled. Nothing was captured.', 'idle');
      } else {
        updateSnip(result.result);
        if (result.result.copyError) {
          setStatus(`Snip captured and saved, but automatic clipboard copy failed: ${result.result.copyError}`, 'error');
        } else {
          setStatus(`Snip captured and copied to the clipboard. Saved PNG: ${result.result.width} × ${result.result.height}.`, 'ok');
        }
      }
    } catch (error) {
      setStatus(`Could not capture snip: ${errorText(error)}`, 'error');
    } finally {
      setCaptureButtonsDisabled(false);
    }
  }

  function buildWarnings(payload) {
    const warnings = [...(payload.warnings || [])];
    if (payload.autoSaveError) {
      warnings.push(`Automatic save failed (${payload.autoSaveError}). The recovered MP4 remains at the path shown; use Save as… immediately.`);
    }
    if (payload.conversionError) {
      warnings.push(`MP4 conversion failed: ${payload.conversionError}. The original capture was preserved at ${payload.capturePath || 'the temporary capture path'}.`);
    }
    elements.recordingWarnings.textContent = warnings.join('\n');
  }

  function updateCopyPromptState() {
    const hasVideo = currentEvidenceType === 'video' && currentRecording && currentRecording.videoPath;
    const hasSnip = currentEvidenceType === 'snip' && currentSnip && currentSnip.imagePath;
    elements.copyPrompt.disabled = !(hasVideo || hasSnip);
    elements.agentBundle.disabled = !(hasVideo || hasSnip);
    elements.copyDictation.disabled = !(hasVideo || hasSnip);
  }

  function updateRecording(payload) {
    currentRecording = { ...(currentRecording || {}), ...payload };
    currentEvidenceType = 'video';
    elements.resultCard.classList.remove('hidden');
    elements.snipCard.classList.add('hidden');
    elements.promptCard.classList.remove('hidden');
    const primaryIsWebm = payload.videoPath && String(payload.videoPath).toLowerCase().endsWith('.webm');
    elements.savedKind.textContent = payload.outputFormat === 'both' && payload.webmPath ? 'Saved MP4 + WebM' : primaryIsWebm ? 'Saved WebM' : 'Saved MP4';
    elements.savedDetail.textContent = payload.durationMs ? formatDuration(payload.durationMs) : 'Ready';
    setView('video');

    if (payload.fileUrl && payload.videoPath) {
      elements.preview.src = payload.fileUrl;
      elements.videoPath.textContent = payload.videoPath;
      elements.videoPath.title = payload.videoPath;
      elements.saveAs.disabled = false;
      elements.openFolder.disabled = false;
      elements.copyVideoFile.disabled = false;
    } else {
      elements.preview.removeAttribute('src');
      elements.videoPath.textContent = payload.capturePath ? `MP4 unavailable; capture preserved at ${payload.capturePath}` : 'No MP4 file yet';
      elements.videoPath.title = elements.videoPath.textContent;
      elements.saveAs.disabled = true;
      elements.copyVideoFile.disabled = true;
    }

    elements.retryConvert.classList.toggle('hidden', !payload.conversionError);
    buildWarnings(payload);
    updateCopyPromptState();
    updatePromptPreview();
  }

  function updateSnip(payload) {
    if (!payload) return;
    currentSnip = { ...(currentSnip || {}), ...payload };
    currentEvidenceType = 'snip';
    elements.snipCard.classList.remove('hidden');
    elements.resultCard.classList.add('hidden');
    elements.promptCard.classList.remove('hidden');
    elements.savedKind.textContent = 'Saved PNG';
    elements.savedDetail.textContent = payload.width && payload.height ? `${payload.width} × ${payload.height}` : 'Ready';
    setView('snip');

    if (payload.fileUrl && payload.imagePath) {
      elements.snipPreview.src = payload.fileUrl;
      elements.snipPreview.alt = `Captured screenshot preview, ${payload.width} by ${payload.height} pixels`;
      elements.snipPath.textContent = payload.imagePath;
      elements.snipPath.title = payload.imagePath;
      elements.copyImage.disabled = false;
      elements.saveSnipAs.disabled = false;
      elements.openSnipFolder.disabled = false;
    } else {
      elements.snipPreview.removeAttribute('src');
      elements.snipPath.textContent = 'No PNG file yet';
      elements.snipPath.title = 'No PNG file yet';
      elements.copyImage.disabled = true;
      elements.saveSnipAs.disabled = true;
      elements.openSnipFolder.disabled = true;
    }

    elements.snipWarnings.textContent = payload.copyError
      ? `Automatic clipboard copy failed (${payload.copyError}). Use Copy image to try again.`
      : '';
    updateCopyPromptState();
    updatePromptPreview();
  }

  function buildVideoPromptText(instructions) {
    const webmPath = currentRecording && currentRecording.webmPath ? String(currentRecording.webmPath) : null;
    const primaryPath = currentRecording && currentRecording.videoPath ? String(currentRecording.videoPath) : null;
    const videoPath = webmPath || primaryPath || '(no saved video path available yet)';
    const duration = currentRecording && currentRecording.durationMs ? formatDuration(currentRecording.durationMs) : 'unknown duration';

    const videoFormat = String(videoPath).toLowerCase().endsWith('.webm') ? 'WebM' : 'MP4';
    const additionalMp4Line = primaryPath && primaryPath !== videoPath && primaryPath.toLowerCase().endsWith('.mp4')
      ? `Additional MP4 file path: ${primaryPath}`
      : null;
    const importantMomentsMs = currentRecording && Array.isArray(currentRecording.importantMomentsMs)
      ? currentRecording.importantMomentsMs.filter((value) => Number.isFinite(value) && value >= 0)
      : [];
    const importantMomentsLine = importantMomentsMs.length
      ? `Important moments: ${importantMomentsMs.map((value) => formatTimestamp(value)).join(', ')}`
      : null;
    if (handoffMode === 'cloud') {
      return [
        'I recorded a Windows desktop region to provide visual context for this request. I am providing the video file as a separate attachment in this chat.',
        '',
        `Video format: ${videoFormat}`,
        `Recording duration: ${duration}`,
        ...(importantMomentsLine ? [importantMomentsLine] : []),
        '',
        'Important attachment note: the video is only available to you if you can see an attached or pasted video file in this conversation. If no video is attached, ask me to provide it instead of guessing what it shows.',
        '',
        'Instructions:',
        instructions,
      ].join('\n');
    }
    return [
      'I recorded a Windows desktop region to provide visual context for this request.',
      '',
      `Saved ${videoFormat} file path: ${videoPath}`,
      ...(additionalMp4Line ? [additionalMp4Line] : []),
      `Recording duration: ${duration}`,
      ...(importantMomentsLine ? [importantMomentsLine] : []),
      '',
      `Important attachment note: this text prompt only references the video path. Pasting this text does not upload, transfer, or attach the video by itself. If the agent chat supports file attachments, attach the ${videoFormat} file separately in that chat. If it does not, tell the agent how you are providing the file instead of assuming the paste transferred it.`,
      '',
      'Instructions:',
      instructions,
    ].join('\n');
  }

  function buildSnipPromptText(instructions) {
    const imagePath = currentSnip && currentSnip.imagePath ? currentSnip.imagePath : '(no saved PNG path available yet)';
    const dimensions = currentSnip && currentSnip.width && currentSnip.height ? `${currentSnip.width} × ${currentSnip.height} pixels` : 'unknown dimensions';

    if (handoffMode === 'cloud') {
      return [
        'I captured a Windows desktop screenshot to provide visual context for this request. I am providing the PNG image as a separate attachment or pasted image in this chat.',
        '',
        `Image dimensions: ${dimensions}`,
        '',
        'Important attachment note: the screenshot is only available to you if you can see an attached or pasted image in this conversation. If no image is attached, ask me to provide it instead of guessing what it shows.',
        '',
        'Instructions:',
        instructions,
      ].join('\n');
    }
    return [
      'I captured a Windows desktop screenshot to provide visual context for this request.',
      '',
      `Saved PNG file path: ${imagePath}`,
      `Image dimensions: ${dimensions}`,
      '',
      'Important attachment note: this text prompt only references the screenshot path. Pasting this text does not upload, transfer, or attach the screenshot by itself. If the agent chat supports image attachments or pasted images, provide the PNG separately in that chat. If it does not, tell the agent how you are providing the file instead of assuming the paste transferred it.',
      '',
      'Instructions:',
      instructions,
    ].join('\n');
  }

  function buildPromptText() {
    const instructions = elements.instructions.value.trim() || '(No instructions have been written yet. Edit this section before or after copying.)';
    if (currentEvidenceType === 'snip') return buildSnipPromptText(instructions);
    return buildVideoPromptText(instructions);
  }

  function buildBundlePromptText(instructions) {
    if (currentEvidenceType === 'snip') {
      const dimensions = currentSnip && currentSnip.width && currentSnip.height ? `${currentSnip.width} × ${currentSnip.height} pixels` : 'unknown dimensions';
      return [
        'I captured a Windows desktop screenshot to provide visual context for this request. The screenshot is included in this bundle as screenshot.png, with capture details in metadata.json.',
        '',
        `Image dimensions: ${dimensions}`,
        '',
        'Instructions:',
        instructions,
      ].join('\n');
    }
    const webmPath = currentRecording && currentRecording.webmPath ? String(currentRecording.webmPath) : null;
    const primaryPath = currentRecording && currentRecording.videoPath ? String(currentRecording.videoPath) : null;
    const agentPath = webmPath || primaryPath || '';
    const extension = agentPath.toLowerCase().endsWith('.webm') ? '.webm' : '.mp4';
    const videoFormat = extension === '.webm' ? 'WebM' : 'MP4';
    const duration = currentRecording && currentRecording.durationMs ? formatDuration(currentRecording.durationMs) : 'unknown duration';
    const importantMomentsMs = currentRecording && Array.isArray(currentRecording.importantMomentsMs)
      ? currentRecording.importantMomentsMs.filter((value) => Number.isFinite(value) && value >= 0)
      : [];
    const importantMomentsLine = importantMomentsMs.length
      ? `Important moments: ${importantMomentsMs.map((value) => formatTimestamp(value)).join(', ')}`
      : null;
    return [
      `I recorded a Windows desktop region to provide visual context for this request. The recording is included in this bundle as recording${extension}, with extracted frame images in the frames folder and capture details in metadata.json.`,
      '',
      `Video format: ${videoFormat}`,
      `Recording duration: ${duration}`,
      ...(importantMomentsLine ? [importantMomentsLine] : []),
      '',
      'Instructions:',
      instructions,
    ].join('\n');
  }

  function updatePromptPreview() {
    elements.promptPreview.value = buildPromptText();
  }

  function formatAccelerator(accelerator) {
    if (!accelerator) return 'Not assigned';
    return accelerator.replace(/CommandOrControl/g, 'Ctrl');
  }

  function hotkeyDefinition(action) {
    return hotkeyState && hotkeyState.actions
      ? hotkeyState.actions.find((candidate) => candidate.action === action)
      : null;
  }

  function updateHeroHotkeyLabels() {
    const recording = hotkeyDefinition('newRecording');
    const snip = hotkeyDefinition('newSnip');
    elements.recordingHotkeyLabel.textContent = recording && recording.accelerator
      ? formatAccelerator(recording.accelerator) + ' · Video region'
      : 'Video region';
    elements.snipHotkeyLabel.textContent = snip && snip.accelerator
      ? formatAccelerator(snip.accelerator) + ' · PNG screenshot'
      : 'PNG screenshot';
  }

  function setHotkeyMessage(message, isError = false) {
    elements.hotkeyMessage.textContent = message || '';
    elements.hotkeyMessage.style.color = isError ? '#fca5a5' : '';
  }

  function renderHotkeyList() {
    elements.hotkeyList.textContent = '';
    if (!hotkeyState || !hotkeyState.actions) return;
    for (const action of hotkeyState.actions) {
      const row = document.createElement('div');
      row.className = 'hotkey-row';

      const copy = document.createElement('div');
      copy.className = 'hotkey-copy';
      const title = document.createElement('strong');
      title.textContent = action.label;
      const detail = document.createElement('small');
      if (action.error) {
        detail.textContent = action.error;
        detail.className = 'error';
      } else {
        detail.textContent = action.accelerator
          ? action.description + (action.registered ? ' · active' : ' · unavailable')
          : 'Not assigned';
      }
      copy.append(title, detail);

      const keyButton = document.createElement('button');
      keyButton.type = 'button';
      keyButton.className = 'hotkey-key' + (hotkeyCaptureAction === action.action ? ' capturing' : '');
      keyButton.textContent = hotkeyCaptureAction === action.action ? 'Press keys…' : formatAccelerator(action.accelerator);
      keyButton.title = 'Click to change this shortcut';
      keyButton.addEventListener('click', () => {
        hotkeyCaptureAction = action.action;
        setHotkeyMessage('Press a new shortcut for ' + action.label + '.');
        renderHotkeyList();
      });

      const clearButton = document.createElement('button');
      clearButton.type = 'button';
      clearButton.className = 'hotkey-clear';
      clearButton.textContent = '×';
      clearButton.title = 'Clear this shortcut';
      clearButton.addEventListener('click', () => saveHotkey(action.action, ''));

      row.append(copy, keyButton, clearButton);
      elements.hotkeyList.appendChild(row);
    }
  }

  function renderHelpShortcutSummary() {
    elements.helpShortcutSummary.textContent = '';
    if (!hotkeyState || !hotkeyState.actions || !hotkeyState.actions.length) {
      elements.helpShortcutSummary.textContent = 'Shortcut state unavailable.';
      return;
    }
    for (const action of hotkeyState.actions) {
      const row = document.createElement('div');
      row.className = 'help-shortcut-row';
      const label = document.createElement('span');
      label.textContent = action.label;
      const key = document.createElement('span');
      key.className = 'help-shortcut-key';
      key.textContent = formatAccelerator(action.accelerator);
      row.append(label, key);
      elements.helpShortcutSummary.appendChild(row);
    }
  }

  function updateHotkeyState(payload) {
    hotkeyState = payload || null;
    updateHeroHotkeyLabels();
    renderHelpShortcutSummary();
    if (hotkeyPopoverOpen) renderHotkeyList();
  }

  function keyNameFromEvent(event) {
    const key = event.key;
    if (/^[a-zA-Z0-9]$/.test(key)) return key.toUpperCase();
    if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(key)) return key.toUpperCase();
    const named = {
      ' ': 'Space', Spacebar: 'Space', Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End',
      PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    };
    return named[key] || null;
  }

  function acceleratorFromEvent(event) {
    const key = keyNameFromEvent(event);
    if (!key) return null;
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('CommandOrControl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (!parts.some((part) => part !== 'Shift')) return null;
    parts.push(key);
    return parts.join('+');
  }

  async function saveHotkey(action, accelerator) {
    try {
      setHotkeyMessage('Saving shortcut…');
      const payload = await api.setHotkey(action, accelerator);
      hotkeyCaptureAction = null;
      updateHotkeyState(payload);
      setHotkeyMessage(accelerator ? 'Shortcut saved.' : 'Shortcut cleared.');
    } catch (error) {
      hotkeyCaptureAction = null;
      renderHotkeyList();
      setHotkeyMessage(errorText(error), true);
    }
  }

  function handleHotkeyCaptureKeydown(event) {
    if (!hotkeyCaptureAction) {
      if (event.key === 'Escape') closeCapturePopovers();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      hotkeyCaptureAction = null;
      setHotkeyMessage('Shortcut editing canceled.');
      renderHotkeyList();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      saveHotkey(hotkeyCaptureAction, '');
      return;
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const accelerator = acceleratorFromEvent(event);
    if (!accelerator) {
      setHotkeyMessage('Use Ctrl or Alt plus a letter, number, function key, or navigation key.', true);
      return;
    }
    saveHotkey(hotkeyCaptureAction, accelerator);
  }

  async function openHotkeyPopover() {
    if (helpPopoverOpen) closeHelpPopover();
    hotkeyPopoverOpen = true;
    syncHudState();
    elements.hotkeyPopover.classList.remove('hidden');
    renderHotkeyList();
    try {
      updateHotkeyState(await api.setHotkeysSuspended(true));
    } catch (_error) {
    }
  }

  async function closeHotkeyPopover() {
    hotkeyPopoverOpen = false;
    syncHudState();
    hotkeyCaptureAction = null;
    elements.hotkeyPopover.classList.add('hidden');
    setHotkeyMessage('');
    try {
      updateHotkeyState(await api.setHotkeysSuspended(false));
    } catch (_error) {
    }
  }

  function toggleHotkeyPopover() {
    if (hotkeyPopoverOpen) closeHotkeyPopover();
    else openHotkeyPopover();
  }

  function openHelpPopover() {
    if (hotkeyPopoverOpen) closeHotkeyPopover();
    helpPopoverOpen = true;
    syncHudState();
    elements.helpPopover.classList.remove('hidden');
    renderHelpShortcutSummary();
  }

  function closeHelpPopover() {
    helpPopoverOpen = false;
    syncHudState();
    elements.helpPopover.classList.add('hidden');
  }

  function toggleHelpPopover() {
    if (helpPopoverOpen) closeHelpPopover();
    else openHelpPopover();
  }

  function closeCapturePopovers() {
    if (hotkeyPopoverOpen) closeHotkeyPopover();
    if (helpPopoverOpen) closeHelpPopover();
  }

  function handleApplicationEvent(event) {
    const { name, data } = event;
    if (name === 'recording-started') {
      stopMicMonitor();
      setStatus('Recording in progress. Use the floating controls; they are kept out of the captured area when possible.', 'busy');
    } else if (name === 'recording-progress') {
      const elapsed = Math.floor((data.elapsedMs || 0) / 1000);
      const state = data.state === 'paused' ? 'Paused' : 'Recording';
      setStatus(`${state} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')} elapsed`, 'busy');
    } else if (name === 'recording-marked') {
      if (data.added) setStatus(`Important moment marked at ${formatTimestamp(data.elapsedMs)}.`, 'busy');
    } else if (name === 'recording-stopping') {
      setStatus('Stopping recording and finalizing the video file…', 'busy');
    } else if (name === 'recording-finalizing') {
      setStatus('Finalizing and converting the recording to MP4…', 'busy');
    } else if (name === 'recording-ready') {
      resetInstructionsForNewCapture();
      updateRecording(data);
      if (data.recovered && data.videoPath) {
        setStatus(`Recovered recording saved to ${data.videoPath}. Review it before copying your prompt.`, 'ok');
      } else if (data.videoPath) {
        setStatus(`Recording ready. Preview it below, save it if needed, then dictate or edit your prompt. Duration: ${formatDuration(data.durationMs)}.`, 'ok');
      } else {
        setStatus('The recording was captured, but MP4 conversion failed. The original capture was preserved; retry conversion below.', 'error');
      }
    } else if (name === 'hotkey-action') {
      if (data.action === 'newRecording') startNewRecording();
      else if (data.action === 'newSnip') startNewSnip();
      else if (data.action === 'repeatLastCapture') repeatLastCapture();
    } else if (name === 'hotkey-error') {
      setStatus('Hotkey action failed: ' + (data.error || 'Unknown error'), 'error');
    } else if (name === 'repeat-state') {
      updateRepeatState(data);
    } else if (name === 'hotkeys-state') {
      updateHotkeyState(data);
    } else if (name === 'recovery-state') {
      updateRecoveryState(data);
    } else if (name === 'recovery-error') {
      setStatus(`Recovery failed: ${data.error || 'Unknown error'}. You can retry or discard the interrupted capture.`, 'error');
    } else if (name === 'video-saved') {
      updateRecording(data);
      setStatus(`Saved MP4 to ${data.videoPath}`, 'ok');
    } else if (name === 'snip-ready') {
      resetInstructionsForNewCapture();
      updateSnip(data);
      if (!data.copyError) setStatus(`Snip captured and copied to the clipboard. Saved PNG: ${data.width} × ${data.height}.`, 'ok');
    } else if (name === 'snip-saved') {
      updateSnip(data);
      setStatus(`Saved PNG to ${data.imagePath}`, 'ok');
    } else if (name === 'dictation-progress') {
      if (!transcriptionInProgress) return;
      if (data.phase === 'download') {
        const percent = Math.max(0, Math.min(100, Math.round(data.percent || 0)));
        setDictationStatus(`Preparing the local Whisper speech model… ${percent}%. A one-time download may be needed if the bundled model is unavailable.`);
      } else if (data.phase === 'loading') {
        setDictationStatus('Loading the local Whisper speech model…');
      } else if (data.phase === 'transcribing') {
        setDictationStatus('Transcribing your dictation…');
      }
    } else if (name === 'recording-warning') {
      if (data.warning) setStatus(data.warning, 'error');
    } else if (name === 'recording-error') {
      setStatus(`Recording error: ${data.error || 'Unknown error'}${data.capturePath ? ` · partial capture path: ${data.capturePath}` : ''}`, 'error');
    }
  }

  async function saveVideoAs() {
    try {
      const result = await api.saveVideoAs();
      if (!result.cancelled) {
        updateRecording(result);
        setStatus(`Saved MP4 to ${result.videoPath}`, 'ok');
      }
    } catch (error) {
      setStatus(`Save failed: ${errorText(error)}. The original MP4 was not deleted.`, 'error');
    }
  }

  async function openVideoFolder() {
    try {
      await api.openVideoFolder();
    } catch (error) {
      setStatus(errorText(error), 'error');
    }
  }

  async function retryConversion() {
    try {
      elements.retryConvert.disabled = true;
      setStatus('Retrying MP4 conversion…', 'busy');
      const result = await api.retryFinalize();
      updateRecording(result);
      setStatus('MP4 conversion succeeded.', 'ok');
    } catch (error) {
      setStatus(`MP4 conversion failed again: ${errorText(error)}. The original capture is still preserved.`, 'error');
    } finally {
      elements.retryConvert.disabled = false;
    }
  }

  async function saveSnipAs() {
    try {
      const result = await api.saveSnipAs();
      if (!result.cancelled) {
        updateSnip(result);
        setStatus(`Saved PNG to ${result.imagePath}`, 'ok');
      }
    } catch (error) {
      setStatus(`Save failed: ${errorText(error)}. The original PNG was not deleted.`, 'error');
    }
  }

  async function openSnipFolder() {
    try {
      await api.openSnipFolder();
    } catch (error) {
      setStatus(errorText(error), 'error');
    }
  }

  async function openSnipEditor() {
    if (!currentSnip) return;
    try {
      await api.openSnipEditor();
      setStatus('Annotation editor opened. Copy or save the annotated image to update this snip.', 'busy');
    } catch (error) {
      setStatus('Could not open the annotation editor: ' + errorText(error), 'error');
    }
  }

  async function copySnipImage() {
    try {
      await api.copySnipImage();
      setStatus('Snip image copied to the clipboard.', 'ok');
    } catch (error) {
      setStatus(`Copy image failed: ${errorText(error)}`, 'error');
    }
  }

  function mergeChunks(chunks) {
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const merged = new Float32Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  }

  function writeAscii(view, offset, text) {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  }

  function encodeWavPcm16(samples, sampleRate) {
    const bytesPerSample = 2;
    const blockAlign = bytesPerSample;
    const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
    const view = new DataView(buffer);

    writeAscii(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * bytesPerSample, true);
    writeAscii(view, 8, 'WAVE');
    writeAscii(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeAscii(view, 36, 'data');
    view.setUint32(40, samples.length * bytesPerSample, true);

    let offset = 44;
    for (let index = 0; index < samples.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
      offset += 2;
    }
    return buffer;
  }

  function abortDictationCapture() {
    if (!dictation) return;
    const activeDictation = dictation;
    dictation = null;
    try {
      activeDictation.processor.disconnect();
      activeDictation.silentGain.disconnect();
      activeDictation.source.disconnect();
    } catch (_error) {}
    activeDictation.stream.getTracks().forEach((track) => track.stop());
    activeDictation.audioContext.close().catch(() => {});
    elements.dictationMeter.classList.add('hidden');
  }

  function resetInstructionsForNewCapture() {
    evidenceGeneration += 1;
    abortDictationCapture();
    elements.instructions.value = '';
    lastFailedDictationPath = null;
    elements.retryTranscription.classList.add('hidden');
    elements.dictate.disabled = false;
    elements.dictateLabel.textContent = 'Dictate';
    elements.dictate.classList.remove('recording');
    setDictationStatus('Dictation uses your microphone and is separate from recording audio.');
    updatePromptPreview();
  }

  async function startDictation() {
    if (dictation) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setDictationStatus('This system does not expose microphone capture to the app.', true);
      return;
    }

    try {
      const audioConstraint = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (elements.micSelect.value) audioConstraint.deviceId = { exact: elements.micSelect.value };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
      const audioContext = new AudioContext();
      await audioContext.resume().catch(() => {});
      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      const silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      const chunks = [];

      let smoothedLevel = 0;
      processor.onaudioprocess = (event) => {
        const samples = event.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(samples));
        let sumSquares = 0;
        for (let index = 0; index < samples.length; index += 1) sumSquares += samples[index] * samples[index];
        const rms = Math.sqrt(sumSquares / samples.length);
        const level = rms > 0 ? Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 60)) : 0;
        smoothedLevel = Math.max(level, smoothedLevel * 0.72);
        elements.dictationMeterFill.style.width = `${Math.round((1 - smoothedLevel) * 1000) / 10}%`;
        elements.dictationMeterFill.dataset.level = String(Math.round(smoothedLevel * 1000) / 1000);
      };
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioContext.destination);

      dictation = {
        stream,
        audioContext,
        source,
        processor,
        silentGain,
        chunks,
        sampleRate: audioContext.sampleRate,
        startedAt: performance.now(),
      };
      elements.dictateLabel.textContent = 'Stop';
      elements.dictate.classList.add('recording');
      elements.dictationMeterFill.style.width = '100%';
      elements.dictationMeterFill.dataset.level = '';
      elements.dictationMeter.classList.remove('hidden');
      setDictationStatus('Listening… click Stop when finished.');
    } catch (error) {
      elements.dictationMeter.classList.add('hidden');
      setDictationStatus(`Could not start dictation: ${errorText(error)}. Your existing text was not changed.`, true);
    }
  }

  async function stopDictation() {
    if (!dictation) return;
    const activeDictation = dictation;
    dictation = null;
    elements.dictate.disabled = true;
    elements.dictateLabel.textContent = 'Dictate';
    elements.dictate.classList.remove('recording');
    elements.dictationMeter.classList.add('hidden');
    setDictationStatus('Processing dictation audio…');

    try {
      activeDictation.processor.disconnect();
      activeDictation.silentGain.disconnect();
      activeDictation.source.disconnect();
      activeDictation.stream.getTracks().forEach((track) => track.stop());
      await activeDictation.audioContext.close().catch(() => {});

      const samples = mergeChunks(activeDictation.chunks);
      if (!samples.length || samples.length / activeDictation.sampleRate < 0.25) {
        setDictationStatus('Dictation was too short to transcribe. Your existing text was not changed.', true);
        return;
      }

      const wavBuffer = encodeWavPcm16(samples, activeDictation.sampleRate);
      transcriptionInProgress = true;
      setDictationStatus('Preparing local Whisper transcription…');
      const generationAtStop = evidenceGeneration;
      const result = await api.transcribeWav(wavBuffer);
      if (generationAtStop !== evidenceGeneration) return;
      if (result.ok) {
        appendTranscription(result.text);
        lastFailedDictationPath = null;
        elements.retryTranscription.classList.add('hidden');
        setDictationStatus('Transcription added. You can edit the text before copying.');
      } else {
        lastFailedDictationPath = result.wavPath;
        elements.retryTranscription.classList.remove('hidden');
        setDictationStatus(`Transcription failed: ${result.error}. The audio was preserved at ${result.wavPath}; existing text was not changed.`, true);
      }
    } catch (error) {
      setDictationStatus(`Dictation failed: ${errorText(error)}. Your existing text was not changed.`, true);
    } finally {
      transcriptionInProgress = false;
      elements.dictate.disabled = false;
    }
  }

  function appendTranscription(text) {
    const cleanText = escapeNone(text).trim();
    if (!cleanText) {
      setDictationStatus('Whisper returned empty text. Try speaking again or type the instructions manually.', true);
      return;
    }
    const existing = elements.instructions.value.trimEnd();
    elements.instructions.value = existing ? `${existing}\n\n${cleanText}` : cleanText;
    updatePromptPreview();
  }

  async function retryTranscription() {
    if (!lastFailedDictationPath) return;
    try {
      elements.retryTranscription.disabled = true;
      setDictationStatus('Retrying transcription…');
      const generationAtRetry = evidenceGeneration;
      const result = await api.retryTranscription(lastFailedDictationPath);
      if (generationAtRetry !== evidenceGeneration) return;
      if (result.ok) {
        appendTranscription(result.text);
        lastFailedDictationPath = null;
        elements.retryTranscription.classList.add('hidden');
        setDictationStatus('Transcription retry succeeded. Edit the text as needed.');
      } else {
        setDictationStatus(`Transcription retry failed: ${result.error}. The audio file is still preserved.`, true);
      }
    } catch (error) {
      setDictationStatus(`Transcription retry failed: ${errorText(error)}. The audio file is still preserved.`, true);
    } finally {
      elements.retryTranscription.disabled = false;
    }
  }

  async function copyVideoFile() {
    try {
      await api.copyVideoFile();
      setStatus('Video file copied. You can paste it into Explorer or a chat that accepts file pastes.', 'ok');
    } catch (error) {
      setStatus('Could not copy the video file: ' + errorText(error), 'error');
    }
  }

  async function createAgentBundle() {
    updatePromptPreview();
    if (currentEvidenceType === 'snip' && !elements.instructions.value.trim()) {
      try {
        await api.copySnipImage();
        flashButtonCopied(elements.agentBundle, 'Image copied');
        setStatus('No instructions, so no zip needed — the PNG was copied instead. Paste it directly into the chat.', 'ok');
      } catch (error) {
        setStatus(`Copy failed: ${errorText(error)}`, 'error');
      }
      return;
    }
    elements.agentBundle.disabled = true;
    setStatus('Creating an agent-ready bundle…', 'busy');
    try {
      const result = await api.createAgentBundle({
        type: currentEvidenceType,
        prompt: buildBundlePromptText(elements.instructions.value.trim() || '(No instructions have been written yet.)'),
        instructions: elements.instructions.value,
      });
      const frames = result.frameCount ? ' with ' + result.frameCount + ' extracted frame(s)' : '';
      if (result.zipPath) {
        let zipCopied = false;
        try {
          await api.copyFilePath(result.zipPath);
          zipCopied = true;
        } catch (_copyError) {}
        if (zipCopied) flashButtonCopied(elements.agentBundle, 'Zip copied!');
        setStatus(zipCopied
          ? 'Zip bundle created' + frames + ' and copied to the clipboard. Paste it into your chat or Explorer.'
          : 'Zip bundle created' + frames + ' in Documents\\Vibecorder Agent Bundles, but copying it to the clipboard failed.', zipCopied ? 'ok' : 'error');
      } else {
        setStatus('Agent bundle created' + frames + ' in Documents\\Vibecorder Agent Bundles. Zip creation failed, but the folder is available.', 'error');
      }
    } catch (error) {
      setStatus('Could not create the agent bundle: ' + errorText(error), 'error');
    } finally {
      updateCopyPromptState();
    }
  }

  function flashButtonCopied(button, flashText) {
    const label = button.querySelector('.copy-prompt-label') || button;
    const original = label.textContent;
    if (button.dataset.flashOriginal) return;
    button.dataset.flashOriginal = original;
    label.textContent = flashText || 'Copied!';
    setTimeout(() => {
      label.textContent = button.dataset.flashOriginal;
      delete button.dataset.flashOriginal;
    }, 1600);
  }

  async function copyPrompt() {
    updatePromptPreview();
    try {
      await api.copyPrompt(elements.promptPreview.value);
      flashButtonCopied(elements.copyPrompt);
      if (handoffMode === 'local') {
        setStatus('Prompt copied. Paste it into your agent — it reads the capture from the referenced path itself.', 'ok');
      } else {
        setStatus('Prompt text copied. For a complete one-file handoff, use Zip bundle and paste the zip into the chat instead.', 'ok');
      }
    } catch (error) {
      setStatus(`Copy failed: ${errorText(error)}`, 'error');
    }
  }

  async function copyDictationText() {
    const text = elements.instructions.value.trim();
    if (!text) {
      setStatus('There is no dictation text to copy yet. Dictate or type instructions first.', 'error');
      return;
    }
    try {
      await api.copyPrompt(text);
      flashButtonCopied(elements.copyDictation);
      setStatus('Dictation text copied without the prompt context.', 'ok');
    } catch (error) {
      setStatus(`Copy failed: ${errorText(error)}`, 'error');
    }
  }

  elements.newRecording.addEventListener('click', startNewRecording);
  elements.newSnip.addEventListener('click', startNewSnip);
  elements.repeatLast.addEventListener('click', repeatLastCapture);
  elements.hotkeysButton.addEventListener('click', toggleHotkeyPopover);
  elements.helpButton.addEventListener('click', toggleHelpPopover);
  elements.closeHelp.addEventListener('click', closeHelpPopover);
  elements.helpCustomizeShortcuts.addEventListener('click', () => {
    closeHelpPopover();
    openHotkeyPopover();
  });
  elements.closeHotkeys.addEventListener('click', closeHotkeyPopover);
  elements.resetHotkeys.addEventListener('click', async () => {
    try {
      updateHotkeyState(await api.resetHotkeys());
      setHotkeyMessage('Default shortcuts restored.');
    } catch (error) {
      setHotkeyMessage(errorText(error), true);
    }
  });
  document.addEventListener('keydown', handleHotkeyCaptureKeydown, true);
  elements.reviewNewVideo.addEventListener('click', startNewRecording);
  elements.reviewNewSnip.addEventListener('click', startNewSnip);
  elements.setupButton.addEventListener('click', () => {
    if (currentView === 'setup') {
      if (hasReviewEvidence()) setView(currentEvidenceType);
      else toggleCaptureSettings();
    } else {
      setView('setup');
    }
  });
  elements.settingsToggle.addEventListener('click', toggleCaptureSettings);
  elements.windowMinimize.addEventListener('click', () => api.minimizeWindow());
  elements.windowClose.addEventListener('click', () => api.closeWindow());
  elements.recoverRecording.addEventListener('click', recoverRecording);
  elements.discardRecovery.addEventListener('click', discardRecovery);
  elements.snipModeSelect.addEventListener('change', saveSnipCapturePreferences);
  elements.snipDelaySelect.addEventListener('change', saveSnipCapturePreferences);
  elements.outputFormatSelect.addEventListener('change', saveSnipCapturePreferences);
  elements.enableMic.addEventListener('click', enableMicrophoneAccess);
  elements.refreshMics.addEventListener('click', refreshMicrophones);
  elements.recordMic.addEventListener('change', syncMicMonitor);
  elements.micSelect.addEventListener('change', restartMicMonitor);
  elements.saveAs.addEventListener('click', saveVideoAs);
  elements.openFolder.addEventListener('click', openVideoFolder);
  elements.copyVideoFile.addEventListener('click', copyVideoFile);
  elements.retryConvert.addEventListener('click', retryConversion);
  elements.copyImage.addEventListener('click', copySnipImage);
  elements.annotateSnip.addEventListener('click', openSnipEditor);
  elements.saveSnipAs.addEventListener('click', saveSnipAs);
  elements.openSnipFolder.addEventListener('click', openSnipFolder);
  elements.dictate.addEventListener('click', () => {
    if (dictation) stopDictation();
    else startDictation();
  });
  elements.retryTranscription.addEventListener('click', retryTranscription);
  elements.copyPrompt.addEventListener('click', copyPrompt);
  elements.copyDictation.addEventListener('click', copyDictationText);
  elements.agentBundle.addEventListener('click', createAgentBundle);
  elements.handoffLocal.addEventListener('click', () => setHandoffMode('local'));
  elements.handoffCloud.addEventListener('click', () => setHandoffMode('cloud'));
  elements.instructions.addEventListener('input', updatePromptPreview);
  navigator.mediaDevices && navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', refreshMicrophones);
  api.onEvent(handleApplicationEvent);

  loadSettingsOpenPreference();
  loadSnipCapturePreferences();
  loadHandoffModePreference();
  setHandoffMode(handoffMode);
  api.getRecoveryState()
    .then(updateRecoveryState)
    .catch(() => syncHudState());
  api.getRepeatState().then(updateRepeatState).catch(() => updateRepeatButton());
  api.getHotkeyState().then(updateHotkeyState).catch(() => {});
  refreshMicrophones();
  updatePromptPreview();
})();
