(() => {
  'use strict';

  const bridge = window.recorderBridge;
  const captureHost = document.getElementById('capture-host');
  let active = null;

  function errorText(error) {
    if (!error) return 'Unknown recorder error';
    if (typeof error === 'string') return error;
    const prefix = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    return `${prefix}${error.message || String(error)}`;
  }

  function waitForEvent(target, eventName, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        target.removeEventListener(eventName, onEvent);
        reject(new Error(`Timed out waiting for ${eventName}.`));
      }, timeoutMs);
      function onEvent(event) {
        clearTimeout(timeout);
        target.removeEventListener(eventName, onEvent);
        resolve(event);
      }
      target.addEventListener(eventName, onEvent, { once: true });
    });
  }

  function evenSize(value) {
    return Math.max(2, Math.floor(Math.round(value) / 2) * 2);
  }

  function chooseMimeType() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4;codecs="avc1.640032,mp4a.40.2"',
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
      'video/mp4',
    ];
    const mimeType = candidates.find((candidate) => window.MediaRecorder && MediaRecorder.isTypeSupported(candidate));
    if (!mimeType) throw new Error('This system does not expose a supported MediaRecorder video format.');
    return mimeType;
  }

  function extensionForMimeType(mimeType) {
    return mimeType && mimeType.toLowerCase().startsWith('video/mp4') ? '.mp4' : '.webm';
  }

  async function captureDisplay(display, displayIndex, includeSystemAudio, fps) {
    await bridge.prepareCapture(display.id, displayIndex, includeSystemAudio);
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: fps, max: fps },
      },
      audio: includeSystemAudio ? {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } : false,
    });

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;
    captureHost.appendChild(video);

    if (!video.videoWidth || !video.videoHeight) {
      await waitForEvent(video, 'loadedmetadata', 10000).catch(() => {});
    }
    await video.play();

    const track = stream.getVideoTracks()[0];
    const settings = track ? track.getSettings() : {};
    return {
      display,
      stream,
      video,
      videoWidth: video.videoWidth || settings.width || display.size.width,
      videoHeight: video.videoHeight || settings.height || display.size.height,
      systemAudioTrack: includeSystemAudio ? stream.getAudioTracks()[0] || null : null,
    };
  }

  async function createMixedAudioTrack(captures, options, warnings) {
    const audioStreams = [];
    let microphoneStream = null;
    const systemTrack = captures.map((capture) => capture.systemAudioTrack).find(Boolean);

    if (options.systemAudio) {
      if (systemTrack) {
        audioStreams.push({ stream: new MediaStream([systemTrack]), label: 'system audio' });
      } else {
        warnings.push('System audio was requested, but Windows/Electron did not provide a loopback audio track. Video recording continued without it.');
      }
    }

    if (options.microphone) {
      try {
        const audioConstraint = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        if (options.micDeviceId) audioConstraint.deviceId = { exact: options.micDeviceId };
        microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
        audioStreams.push({ stream: microphoneStream, label: 'microphone' });
      } catch (error) {
        warnings.push(`Microphone recording was requested but could not be started (${errorText(error)}). Video recording continued without microphone audio.`);
      }
    }

    if (!audioStreams.length) {
      return { audioTrack: null, audioContext: null, microphoneStream: null, micAnalyser: null };
    }

    const audioContext = new AudioContext();
    await audioContext.resume().catch(() => {});
    const destination = audioContext.createMediaStreamDestination();
    const sources = [];
    for (const entry of audioStreams) {
      const source = audioContext.createMediaStreamSource(entry.stream);
      source.connect(destination);
      sources.push({ label: entry.label, source });
    }
    let micAnalyser = null;
    const micEntry = sources.find((entry) => entry.label === 'microphone');
    if (micEntry) {
      micAnalyser = audioContext.createAnalyser();
      micAnalyser.fftSize = 1024;
      micEntry.source.connect(micAnalyser);
    }
    const audioTrack = destination.stream.getAudioTracks()[0] || null;
    return { audioTrack, audioContext, microphoneStream, micAnalyser };
  }

  function computeIntersection(region, bounds) {
    const x1 = Math.max(region.x, bounds.x);
    const y1 = Math.max(region.y, bounds.y);
    const x2 = Math.min(region.x + region.width, bounds.x + bounds.width);
    const y2 = Math.min(region.y + region.height, bounds.y + bounds.height);
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }

  function drawFrame(state) {
    const { context, captures, region, outputScale, canvas } = state;
    context.fillStyle = '#000000';
    context.fillRect(0, 0, canvas.width, canvas.height);

    for (const capture of captures) {
      const intersection = computeIntersection(region, capture.display.bounds);
      if (!intersection || capture.video.readyState < 2) continue;

      const displayBounds = capture.display.bounds;
      const sourceScaleX = capture.videoWidth / displayBounds.width;
      const sourceScaleY = capture.videoHeight / displayBounds.height;
      const sx = (intersection.x - displayBounds.x) * sourceScaleX;
      const sy = (intersection.y - displayBounds.y) * sourceScaleY;
      const sw = intersection.width * sourceScaleX;
      const sh = intersection.height * sourceScaleY;
      const dx = (intersection.x - region.x) * outputScale;
      const dy = (intersection.y - region.y) * outputScale;
      const dw = intersection.width * outputScale;
      const dh = intersection.height * outputScale;
      context.drawImage(capture.video, sx, sy, sw, sh, dx, dy, dw, dh);
    }
  }

  function elapsedMs(state) {
    const now = state.pausedAt || performance.now();
    return Math.max(0, Math.round(now - state.startedAt - state.pausedTotalMs));
  }

  function readMicLevel(state) {
    if (!state.micAnalyser || !state.micLevelBuffer) return null;
    state.micAnalyser.getFloatTimeDomainData(state.micLevelBuffer);
    let sumSquares = 0;
    for (let index = 0; index < state.micLevelBuffer.length; index += 1) {
      sumSquares += state.micLevelBuffer[index] * state.micLevelBuffer[index];
    }
    const rms = Math.sqrt(sumSquares / state.micLevelBuffer.length);
    if (!rms) return 0;
    return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 60));
  }

  function sendProgress(state) {
    bridge.sendEvent(state.sessionId, 'progress', {
      elapsedMs: elapsedMs(state),
      state: state.pausedAt ? 'paused' : 'recording',
      micLevel: readMicLevel(state),
    });
  }

  function cleanupActive() {
    if (!active) return;
    const state = active;
    active = null;

    clearInterval(state.drawTimer);
    clearInterval(state.progressTimer);
    if (state.outputStream) state.outputStream.getTracks().forEach((track) => track.stop());
    if (state.microphoneStream) state.microphoneStream.getTracks().forEach((track) => track.stop());
    for (const capture of state.captures || []) {
      capture.stream.getTracks().forEach((track) => track.stop());
      if (capture.video.parentNode) capture.video.parentNode.removeChild(capture.video);
      capture.video.srcObject = null;
    }
    if (state.audioContext && state.audioContext.state !== 'closed') {
      state.audioContext.close().catch(() => {});
    }
  }

  async function startRecording(payload) {
    if (active) throw new Error('The hidden recorder is already busy.');
    const warnings = [];
    const captures = [];
    const fps = payload.options.fps || 20;

    try {
      for (let index = 0; index < payload.displays.length; index += 1) {
        const display = payload.displays[index];
        const includeSystemAudio = Boolean(payload.options.systemAudio) && index === 0;
        captures.push(await captureDisplay(display, display.captureIndex == null ? index : display.captureIndex, includeSystemAudio, fps));
      }

      const outputScale = Math.max(...captures.map((capture) => capture.videoWidth / capture.display.bounds.width), 1);
      const outputWidth = evenSize(payload.region.width * outputScale);
      const outputHeight = evenSize(payload.region.height * outputScale);
      const canvas = document.createElement('canvas');
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context = canvas.getContext('2d', { alpha: false });

      const state = {
        sessionId: payload.sessionId,
        region: payload.region,
        captures,
        canvas,
        context,
        outputScale,
        outputStream: null,
        recorder: null,
        audioContext: null,
        microphoneStream: null,
        micAnalyser: null,
        micLevelBuffer: null,
        drawTimer: null,
        progressTimer: null,
        startedAt: 0,
        pausedAt: 0,
        pausedTotalMs: 0,
        bytesSent: 0,
        chunkChain: Promise.resolve(),
        warnings,
      };

      drawFrame(state);
      state.drawTimer = setInterval(() => drawFrame(state), Math.max(10, Math.round(1000 / fps)));
      const outputStream = canvas.captureStream(fps);
      state.outputStream = outputStream;

      const mixed = await createMixedAudioTrack(captures, payload.options, warnings);
      state.audioContext = mixed.audioContext;
      state.microphoneStream = mixed.microphoneStream;
      state.micAnalyser = mixed.micAnalyser;
      state.micLevelBuffer = mixed.micAnalyser ? new Float32Array(mixed.micAnalyser.fftSize) : null;
      if (mixed.audioTrack) outputStream.addTrack(mixed.audioTrack);

      const mimeType = chooseMimeType();
      const bitsPerSecond = Math.min(12000000, Math.max(1800000, Math.round(outputWidth * outputHeight * fps * 0.11)));
      const recorder = new MediaRecorder(outputStream, {
        mimeType,
        videoBitsPerSecond: bitsPerSecond,
        audioBitsPerSecond: 160000,
      });
      state.recorder = recorder;

      recorder.ondataavailable = (event) => {
        if (!event.data || !event.data.size) return;
        state.chunkChain = state.chunkChain.then(async () => {
          const buffer = await event.data.arrayBuffer();
          state.bytesSent += buffer.byteLength;
          bridge.sendChunk(state.sessionId, buffer);
        });
      };
      recorder.onerror = (event) => {
        const message = event.error ? errorText(event.error) : 'MediaRecorder reported an unknown error.';
        bridge.sendEvent(state.sessionId, 'warning', { warning: message });
      };

      active = state;
      recorder.start(1000);
      state.startedAt = performance.now();
      state.progressTimer = setInterval(() => sendProgress(state), 250);
      sendProgress(state);

      return {
        mimeType,
        extension: extensionForMimeType(mimeType),
        width: outputWidth,
        height: outputHeight,
        warnings,
      };
    } catch (error) {
      for (const capture of captures) {
        capture.stream.getTracks().forEach((track) => track.stop());
        if (capture.video.parentNode) capture.video.parentNode.removeChild(capture.video);
      }
      cleanupActive();
      throw error;
    }
  }

  function pauseRecording(payload) {
    if (!active || active.sessionId !== payload.sessionId) throw new Error('No matching recording is active.');
    if (active.recorder.state !== 'recording') return { elapsedMs: elapsedMs(active), state: 'paused' };
    active.recorder.pause();
    active.pausedAt = performance.now();
    sendProgress(active);
    return { elapsedMs: elapsedMs(active), state: 'paused' };
  }

  function resumeRecording(payload) {
    if (!active || active.sessionId !== payload.sessionId) throw new Error('No matching recording is active.');
    if (active.recorder.state !== 'paused') return { elapsedMs: elapsedMs(active), state: 'recording' };
    active.pausedTotalMs += performance.now() - active.pausedAt;
    active.pausedAt = 0;
    active.recorder.resume();
    sendProgress(active);
    return { elapsedMs: elapsedMs(active), state: 'recording' };
  }

  function markRecording(payload) {
    if (!active || active.sessionId !== payload.sessionId) throw new Error('No matching recording is active.');
    return { elapsedMs: elapsedMs(active), state: active.pausedAt ? 'paused' : 'recording' };
  }

  async function stopRecording(payload) {
    if (!active || active.sessionId !== payload.sessionId) throw new Error('No matching recording is active.');
    const state = active;
    const recorder = state.recorder;

    if (state.pausedAt) {
      state.pausedTotalMs += performance.now() - state.pausedAt;
      state.pausedAt = 0;
    }

    if (recorder.state !== 'inactive') {
      const stopped = waitForEvent(recorder, 'stop', 15000);
      recorder.stop();
      await stopped;
    }
    await state.chunkChain;

    const result = {
      mimeType: recorder.mimeType,
      extension: extensionForMimeType(recorder.mimeType),
      byteCount: state.bytesSent,
      durationMs: elapsedMs(state),
      warnings: state.warnings,
    };
    cleanupActive();
    return result;
  }

  bridge.onCommand(async (message) => {
    try {
      let result;
      if (message.command === 'start') result = await startRecording(message.payload);
      else if (message.command === 'pause') result = pauseRecording(message.payload);
      else if (message.command === 'resume') result = resumeRecording(message.payload);
      else if (message.command === 'mark') result = markRecording(message.payload);
      else if (message.command === 'stop') result = await stopRecording(message.payload);
      else throw new Error(`Unknown recorder command: ${message.command}`);
      bridge.sendResponse(message.id, { ok: true, result });
    } catch (error) {
      bridge.sendResponse(message.id, { ok: false, error: errorText(error) });
    }
  });
})();
