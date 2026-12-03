(() => {
  'use strict';

  const selection = document.getElementById('selection');
  const dimensions = document.getElementById('dimensions');
  const initialShade = document.getElementById('initial-shade');
  const hint = document.getElementById('hint');
  let config = null;
  let startX = 0;
  let startY = 0;
  let currentX = 0;
  let currentY = 0;
  let dragging = false;
  let latestRect = null;

  function globalX(clientX) {
    return config.localOrigin.x + clientX;
  }

  function globalY(clientY) {
    return config.localOrigin.y + clientY;
  }

  function normalized() {
    return {
      x: Math.min(startX, currentX),
      y: Math.min(startY, currentY),
      width: Math.abs(currentX - startX),
      height: Math.abs(currentY - startY),
    };
  }

  function intersection(rect, bounds) {
    const x1 = Math.max(rect.x, bounds.x);
    const y1 = Math.max(rect.y, bounds.y);
    const x2 = Math.min(rect.x + rect.width, bounds.x + bounds.width);
    const y2 = Math.min(rect.y + rect.height, bounds.y + bounds.height);
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }

  function renderSelection(rect) {
    latestRect = rect;
    if (!config || !rect) {
      selection.style.display = 'none';
      initialShade.style.display = 'block';
      return;
    }

    const local = intersection(rect, config.display.bounds);
    if (!local) {
      selection.style.display = 'none';
      initialShade.style.display = 'block';
      return;
    }

    initialShade.style.display = 'none';
    selection.style.display = 'block';
    selection.style.left = `${local.x - config.localOrigin.x}px`;
    selection.style.top = `${local.y - config.localOrigin.y}px`;
    selection.style.width = `${local.width}px`;
    selection.style.height = `${local.height}px`;
    dimensions.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  }

  function publishPreview() {
    const rect = normalized();
    window.vibecorderSelection.preview(rect);
    renderSelection(rect);
  }

  window.addEventListener('mousedown', (event) => {
    if (!config) return;
    if (event.button === 2) {
      window.vibecorderSelection.cancel();
      return;
    }
    if (event.button !== 0) return;
    if (config.mode === 'window-snip') {
      const x = globalX(event.clientX);
      const y = globalY(event.clientY);
      window.vibecorderSelection.complete({ x: x - 6, y: y - 6, width: 12, height: 12 });
      return;
    }
    dragging = true;
    startX = globalX(event.clientX);
    startY = globalY(event.clientY);
    currentX = startX;
    currentY = startY;
    hint.style.display = 'none';
    publishPreview();
  });

  window.addEventListener('mousemove', (event) => {
    if (!dragging) return;
    currentX = globalX(event.clientX);
    currentY = globalY(event.clientY);
    publishPreview();
  });

  window.addEventListener('mouseup', (event) => {
    if (!dragging || event.button !== 0) return;
    dragging = false;
    currentX = globalX(event.clientX);
    currentY = globalY(event.clientY);
    const rect = normalized();
    if (rect.width < 8 || rect.height < 8) {
      window.vibecorderSelection.cancel();
      return;
    }
    window.vibecorderSelection.complete(rect);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.vibecorderSelection.cancel();
  });

  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    window.vibecorderSelection.cancel();
  });

  window.vibecorderSelection.onUpdate((rect) => renderSelection(rect));
  window.vibecorderSelection.getConfig().then((loadedConfig) => {
    config = loadedConfig;
    if (!config) {
      window.vibecorderSelection.cancel();
      return;
    }
    const isWindowSnip = config.mode === 'window-snip';
    const action = config.mode === 'snip' || isWindowSnip ? 'snip' : 'record';
    document.title = isWindowSnip ? 'Click a window to snip' : config.mode === 'snip' ? 'Select snip area' : 'Select recording area';
    hint.textContent = isWindowSnip
      ? 'Click the window to snip · Esc or right-click to cancel'
      : `Drag a rectangle over the area to ${action} · Esc or right-click to cancel`;
    if (config.display.id !== config.displays[0].id) hint.style.display = 'none';
  });
})();
