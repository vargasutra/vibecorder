(() => {
  'use strict';

  const timer = document.getElementById('timer');
  const stateLabel = document.getElementById('state');
  const pauseButton = document.getElementById('pause');
  const markButton = document.getElementById('mark');
  const stopButton = document.getElementById('stop');
  const micMeter = document.getElementById('mic-meter');
  const micMeterFill = document.getElementById('mic-meter-fill');
  let recordingState = 'recording';
  let importantMarkCount = 0;

  function formatElapsed(ms) {
    const totalSeconds = Math.floor((ms || 0) / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function updateUi(elapsedMs) {
    timer.textContent = formatElapsed(elapsedMs);
    const paused = recordingState === 'paused';
    const stopping = recordingState === 'stopping' || recordingState === 'finalizing';
    pauseButton.textContent = paused ? 'Resume' : 'Pause';
    pauseButton.disabled = stopping;
    markButton.disabled = stopping;
    stopButton.disabled = stopping;
    const markSuffix = importantMarkCount ? ` · ${importantMarkCount} mark${importantMarkCount === 1 ? '' : 's'}` : '';
    stateLabel.textContent = (stopping ? 'Finishing…' : paused ? 'Paused' : 'Recording') + markSuffix;
    stateLabel.style.color = paused ? '#fde68a' : stopping ? '#bfdbfe' : '#a7f3d0';
  }

  pauseButton.addEventListener('click', () => {
    window.vibecorderControl.action(recordingState === 'paused' ? 'resume' : 'pause');
  });
  markButton.addEventListener('click', () => {
    window.vibecorderControl.action('mark');
  });
  stopButton.addEventListener('click', () => {
    recordingState = 'stopping';
    updateUi(Number.parseInt(timer.dataset.ms || '0', 10));
    window.vibecorderControl.action('stop');
  });

  function updateMicMeter(level) {
    if (typeof level === 'number' && Number.isFinite(level)) {
      micMeter.classList.remove('hidden');
      const clamped = Math.max(0, Math.min(1, level));
      micMeterFill.style.width = `${Math.round((1 - clamped) * 1000) / 10}%`;
      micMeterFill.dataset.level = String(Math.round(clamped * 1000) / 1000);
    } else if (level === null) {
      micMeter.classList.add('hidden');
      micMeterFill.style.width = '100%';
      micMeterFill.dataset.level = '';
    }
  }

  window.vibecorderControl.onEvent(({ name, data }) => {
    if (name === 'recording-progress') {
      recordingState = data.state || recordingState;
      if (Number.isFinite(data.markCount)) importantMarkCount = data.markCount;
      timer.dataset.ms = String(data.elapsedMs || 0);
      updateMicMeter(data.micLevel);
      updateUi(data.elapsedMs || 0);
    } else if (name === 'recording-marked') {
      if (Number.isFinite(data.count)) importantMarkCount = data.count;
      recordingState = data.state || recordingState;
      updateUi(Number.parseInt(timer.dataset.ms || '0', 10));
    } else if (name === 'recording-stopping' || name === 'recording-finalizing') {
      recordingState = 'stopping';
      updateUi(Number.parseInt(timer.dataset.ms || '0', 10));
    } else if (name === 'recording-error') {
      stateLabel.textContent = 'Error';
      stateLabel.style.color = '#fecaca';
    }
  });

  updateUi(0);
})();
