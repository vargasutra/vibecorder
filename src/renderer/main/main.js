(() => {
  'use strict';

  const api = window.vibecorder;
  const elements = {
    newRecording: document.getElementById('new-recording'),
    recordMic: document.getElementById('record-mic'),
    recordSystem: document.getElementById('record-system'),
    micSelect: document.getElementById('mic-select'),
    enableMic: document.getElementById('enable-mic'),
    refreshMics: document.getElementById('refresh-mics'),
    fpsSelect: document.getElementById('fps-select'),
    status: document.getElementById('status'),
    resultCard: document.getElementById('result-card'),
    preview: document.getElementById('preview'),
    videoPath: document.getElementById('video-path'),
    saveAs: document.getElementById('save-as'),
    openFolder: document.getElementById('open-folder'),
    retryConvert: document.getElementById('retry-convert'),
    recordingWarnings: document.getElementById('recording-warnings'),
    promptCard: document.getElementById('prompt-card'),
    dictate: document.getElementById('dictate'),
    retryTranscription: document.getElementById('retry-transcription'),
    dictationStatus: document.getElementById('dictation-status'),
    instructions: document.getElementById('instructions'),
    promptPreview: document.getElementById('prompt-preview'),
    copyPrompt: document.getElementById('copy-prompt'),
  };

  let currentRecording = null;
  let microphoneDevices = [];
  let dictation = null;
  let lastFailedDictationPath = null;

  function errorText(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    return error.message || String(error);
  }

  function setStatus(message, type = 'idle') {
    elements.status.textContent = message;
    elements.status.className = `status ${type}`;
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
  }

  async function enableMicrophoneAccess() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getTracks().forEach((track) => track.stop());
      await refreshMicrophones();
      setStatus('Microphone access is available.', 'ok');
    } catch (error) {
      setStatus(`Microphone access failed: ${errorText(error)}. You can still record video and system audio.`, 'error');
    }
  }

  function recordingOptions() {
    return {
      microphone: elements.recordMic.checked,
      systemAudio: elements.recordSystem.checked,
      micDeviceId: elements.micSelect.value,
      fps: Number(elements.fpsSelect.value),
    };
  }

  async function startNewRecording() {
    if (elements.recordMic.checked && !microphoneDevices.length) {
      setStatus('No microphone is available. Uncheck microphone recording or connect a microphone first.', 'error');
      return;
    }

    elements.newRecording.disabled = true;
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
      elements.newRecording.disabled = false;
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

  function updateRecording(payload) {
    currentRecording = { ...(currentRecording || {}), ...payload };
    elements.resultCard.classList.remove('hidden');
    elements.promptCard.classList.remove('hidden');

    if (payload.fileUrl && payload.videoPath) {
      elements.preview.src = payload.fileUrl;
      elements.videoPath.textContent = payload.videoPath;
      elements.saveAs.disabled = false;
      elements.openFolder.disabled = false;
      elements.copyPrompt.disabled = false;
    } else {
      elements.preview.removeAttribute('src');
      elements.videoPath.textContent = payload.capturePath ? `MP4 unavailable; capture preserved at ${payload.capturePath}` : 'No MP4 file yet';
      elements.saveAs.disabled = true;
      elements.copyPrompt.disabled = true;
    }

    elements.retryConvert.classList.toggle('hidden', !payload.conversionError);
    buildWarnings(payload);
    updatePromptPreview();
  }

  function buildPromptText() {
    const videoPath = currentRecording && currentRecording.videoPath ? currentRecording.videoPath : '(no saved MP4 path available yet)';
    const duration = currentRecording && currentRecording.durationMs ? formatDuration(currentRecording.durationMs) : 'unknown duration';
    const instructions = elements.instructions.value.trim() || '(No instructions have been written yet. Edit this section before or after copying.)';

    return [
      'I recorded a Windows desktop region to provide visual context for this request.',
      '',
      `Saved MP4 file path: ${videoPath}`,
      `Recording duration: ${duration}`,
      '',
      'Important attachment note: this text prompt only references the video path. Pasting this text does not upload, transfer, or attach the video by itself. If the agent chat supports file attachments, attach the MP4 file separately in that chat. If it does not, tell the agent how you are providing the file instead of assuming the paste transferred it.',
      '',
      'Instructions:',
      instructions,
    ].join('\n');
  }

  function updatePromptPreview() {
    elements.promptPreview.value = buildPromptText();
  }

  function handleApplicationEvent(event) {
    const { name, data } = event;
    if (name === 'recording-started') {
      setStatus('Recording in progress. Use the floating controls; they are kept out of the captured area when possible.', 'busy');
    } else if (name === 'recording-progress') {
      const elapsed = Math.floor((data.elapsedMs || 0) / 1000);
      const state = data.state === 'paused' ? 'Paused' : 'Recording';
      setStatus(`${state} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')} elapsed`, 'busy');
    } else if (name === 'recording-stopping') {
      setStatus('Stopping recording and finalizing the video file…', 'busy');
    } else if (name === 'recording-finalizing') {
      setStatus('Finalizing and converting the recording to MP4…', 'busy');
    } else if (name === 'recording-ready') {
      updateRecording(data);
      if (data.videoPath) {
        setStatus(`Recording ready. Preview it below, save it if needed, then dictate or edit your prompt. Duration: ${formatDuration(data.durationMs)}.`, 'ok');
      } else {
        setStatus('The recording was captured, but MP4 conversion failed. The original capture was preserved; retry conversion below.', 'error');
      }
    } else if (name === 'video-saved') {
      updateRecording(data);
      setStatus(`Saved MP4 to ${data.videoPath}`, 'ok');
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

      processor.onaudioprocess = (event) => {
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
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
      elements.dictate.textContent = 'Stop dictation';
      setDictationStatus('Listening… click Stop dictation when finished.');
    } catch (error) {
      setDictationStatus(`Could not start dictation: ${errorText(error)}. Your existing text was not changed.`, true);
    }
  }

  async function stopDictation() {
    if (!dictation) return;
    const activeDictation = dictation;
    dictation = null;
    elements.dictate.disabled = true;
    elements.dictate.textContent = 'Describe what you want';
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
      setDictationStatus('Transcribing locally with Whisper. The first use can take longer because the speech model must download.');
      const result = await api.transcribeWav(wavBuffer);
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
      const result = await api.retryTranscription(lastFailedDictationPath);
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

  async function copyPrompt() {
    updatePromptPreview();
    try {
      await api.copyPrompt(elements.promptPreview.value);
      setStatus('Prompt copied to the clipboard. Paste it into your agent chat, then attach the MP4 separately if supported.', 'ok');
    } catch (error) {
      setStatus(`Copy failed: ${errorText(error)}`, 'error');
    }
  }

  elements.newRecording.addEventListener('click', startNewRecording);
  elements.enableMic.addEventListener('click', enableMicrophoneAccess);
  elements.refreshMics.addEventListener('click', refreshMicrophones);
  elements.saveAs.addEventListener('click', saveVideoAs);
  elements.openFolder.addEventListener('click', openVideoFolder);
  elements.retryConvert.addEventListener('click', retryConversion);
  elements.dictate.addEventListener('click', () => {
    if (dictation) stopDictation();
    else startDictation();
  });
  elements.retryTranscription.addEventListener('click', retryTranscription);
  elements.copyPrompt.addEventListener('click', copyPrompt);
  elements.instructions.addEventListener('input', updatePromptPreview);
  navigator.mediaDevices && navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', refreshMicrophones);
  api.onEvent(handleApplicationEvent);

  refreshMicrophones();
  updatePromptPreview();
})();
