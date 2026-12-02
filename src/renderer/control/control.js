(() => {
  'use strict';

  const timer = document.getElementById('timer');
  const stateLabel = document.getElementById('state');
  const pauseButton = document.getElementById('pause');
  const stopButton = document.getElementById('stop');
  let recordingState = 'recording';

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
    stopButton.disabled = stopping;
    stateLabel.textContent = stopping ? 'Finishing…' : paused ? 'Paused' : 'Recording';
    stateLabel.style.color = paused ? '#fde68a' : stopping ? '#bfdbfe' : '#a7f3d0';
  }

  pauseButton.addEventListener('click', () => {
    window.vibecorderControl.action(recordingState === 'paused' ? 'resume' : 'pause');
  });
  stopButton.addEventListener('click', () => {
    recordingState = 'stopping';
    updateUi(Number.parseInt(timer.dataset.ms || '0', 10));
    window.vibecorderControl.action('stop');
  });

  window.vibecorderControl.onEvent(({ name, data }) => {
    if (name === 'recording-progress') {
      recordingState = data.state || recordingState;
      timer.dataset.ms = String(data.elapsedMs || 0);
      updateUi(data.elapsedMs || 0);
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
