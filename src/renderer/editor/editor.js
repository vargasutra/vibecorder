'use strict';

(() => {
  const api = window.vibecorderEditor;
  const viewport = document.getElementById('viewport');
  const wrap = document.getElementById('canvas-wrap');
  const canvas = document.getElementById('editor-canvas');
  const ctx = canvas.getContext('2d');
  const status = document.getElementById('editor-status');
  const zoomLabel = document.getElementById('zoom-label');

  let snip = null;
  let image = null;
  let strokes = [];
  let cropRect = null;
  let undoStack = [];
  let tool = 'pen';
  let color = '#ef4444';
  let zoom = 1;
  let pan = { x: 24, y: 24 };
  let drawing = false;
  let panning = false;
  let panStart = null;
  let currentStroke = null;
  let activeCrop = null;
  let eraserChanged = false;
  let busy = false;

  function setStatus(message) {
    status.textContent = message;
  }

  function snapshot() {
    return JSON.stringify({ strokes, cropRect });
  }

  function pushUndo() {
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
  }

  function applySnapshot(value) {
    const state = JSON.parse(value);
    strokes = Array.isArray(state.strokes) ? state.strokes : [];
    cropRect = state.cropRect || null;
    render();
  }

  function undo() {
    const previous = undoStack.pop();
    if (!previous) {
      setStatus('Nothing to undo.');
      return;
    }
    applySnapshot(previous);
    setStatus('Undid the last annotation change.');
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function normalizeRect(rect) {
    if (!rect || !image) return null;
    const x1 = clamp(Math.min(rect.x1, rect.x2), 0, image.width);
    const y1 = clamp(Math.min(rect.y1, rect.y2), 0, image.height);
    const x2 = clamp(Math.max(rect.x1, rect.x2), 0, image.width);
    const y2 = clamp(Math.max(rect.y1, rect.y2), 0, image.height);
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }

  function strokeWidth(stroke) {
    return stroke.tool === 'highlighter' ? 22 : 5;
  }

  function drawStroke(targetCtx, stroke) {
    if (!stroke.points || stroke.points.length < 2) return;
    targetCtx.save();
    targetCtx.globalAlpha = stroke.tool === 'highlighter' ? 0.36 : 1;
    targetCtx.strokeStyle = stroke.color;
    targetCtx.lineWidth = strokeWidth(stroke);
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.beginPath();
    targetCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (const point of stroke.points.slice(1)) targetCtx.lineTo(point.x, point.y);
    targetCtx.stroke();
    targetCtx.restore();
  }

  function drawCropOverlay(targetCtx, rect) {
    if (!rect) return;
    targetCtx.save();
    targetCtx.fillStyle = 'rgba(0,0,0,.52)';
    targetCtx.beginPath();
    targetCtx.rect(0, 0, image.width, image.height);
    targetCtx.rect(rect.x, rect.y, rect.width, rect.height);
    targetCtx.fill('evenodd');
    targetCtx.strokeStyle = '#60a5fa';
    targetCtx.lineWidth = Math.max(2, 2 / zoom);
    targetCtx.setLineDash([8, 5]);
    targetCtx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    targetCtx.restore();
  }

  function render() {
    if (!image) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    for (const stroke of strokes) drawStroke(ctx, stroke);
    drawCropOverlay(ctx, activeCrop || cropRect);
  }

  function layout() {
    if (!image) return;
    canvas.style.width = `${image.width * zoom}px`;
    canvas.style.height = `${image.height * zoom}px`;
    wrap.style.transform = `translate(${pan.x}px, ${pan.y}px)`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  }

  function fitImage() {
    if (!image) return;
    const bounds = viewport.getBoundingClientRect();
    zoom = Math.max(0.03, Math.min((bounds.width - 48) / image.width, (bounds.height - 48) / image.height, 1));
    pan = {
      x: Math.max(12, (bounds.width - image.width * zoom) / 2),
      y: Math.max(12, (bounds.height - image.height * zoom) / 2),
    };
    layout();
  }

  function setZoom(nextZoom, center) {
    if (!image) return;
    const oldZoom = zoom;
    zoom = clamp(nextZoom, 0.03, 8);
    if (center) {
      pan.x = center.x - ((center.x - pan.x) * zoom / oldZoom);
      pan.y = center.y - ((center.y - pan.y) * zoom / oldZoom);
    }
    layout();
  }

  function imagePoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / zoom, 0, image.width),
      y: clamp((event.clientY - rect.top) / zoom, 0, image.height),
    };
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function eraseAt(point) {
    const radius = 24;
    const before = strokes.length;
    strokes = strokes.filter((stroke) => !stroke.points.some((strokePoint) => distance(strokePoint, point) <= radius));
    if (strokes.length !== before) {
      eraserChanged = true;
      render();
    }
  }

  function setTool(nextTool) {
    tool = nextTool;
    for (const button of document.querySelectorAll('.tool')) {
      button.classList.toggle('active', button.dataset.tool === tool);
    }
    viewport.classList.toggle('pan-tool', tool === 'pan');
  }

  function composeImage() {
    const base = document.createElement('canvas');
    base.width = image.width;
    base.height = image.height;
    const baseCtx = base.getContext('2d');
    baseCtx.drawImage(image, 0, 0);
    for (const stroke of strokes) drawStroke(baseCtx, stroke);

    const crop = cropRect && cropRect.width >= 2 && cropRect.height >= 2
      ? cropRect
      : { x: 0, y: 0, width: image.width, height: image.height };
    const output = document.createElement('canvas');
    output.width = Math.max(1, Math.round(crop.width));
    output.height = Math.max(1, Math.round(crop.height));
    const outputCtx = output.getContext('2d');
    outputCtx.drawImage(base, crop.x, crop.y, crop.width, crop.height, 0, 0, output.width, output.height);
    return output;
  }

  async function finish(copyToClipboard) {
    if (busy || !image) return;
    busy = true;
    setStatus(copyToClipboard ? 'Saving and copying annotated image…' : 'Saving annotated copy…');
    try {
      const dataUrl = composeImage().toDataURL('image/png');
      const payload = await api.finish(dataUrl, copyToClipboard);
      setStatus(copyToClipboard ? 'Annotated image copied and saved.' : 'Annotated copy saved.');
      if (payload && payload.imagePath) window.setTimeout(() => api.close(), 250);
    } catch (error) {
      busy = false;
      setStatus(`Could not save annotation: ${error.message || error}`);
    }
  }

  viewport.addEventListener('pointerdown', (event) => {
    if (!image || busy) return;
    viewport.setPointerCapture(event.pointerId);
    if (tool === 'pan' || event.button === 1) {
      panning = true;
      panStart = { clientX: event.clientX, clientY: event.clientY, x: pan.x, y: pan.y };
      viewport.classList.add('panning');
      return;
    }
    if (event.button !== 0) return;
    const point = imagePoint(event);
    pushUndo();
    drawing = true;
    eraserChanged = false;
    if (tool === 'crop') {
      activeCrop = { x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    } else if (tool === 'eraser') {
      eraseAt(point);
    } else {
      currentStroke = { tool, color, points: [point] };
      strokes.push(currentStroke);
    }
    render();
  });

  viewport.addEventListener('pointermove', (event) => {
    if (panning && panStart) {
      pan.x = panStart.x + event.clientX - panStart.clientX;
      pan.y = panStart.y + event.clientY - panStart.clientY;
      layout();
      return;
    }
    if (!drawing || !image) return;
    const point = imagePoint(event);
    if (tool === 'crop' && activeCrop) {
      activeCrop.x2 = point.x;
      activeCrop.y2 = point.y;
    } else if (tool === 'eraser') {
      eraseAt(point);
    } else if (currentStroke) {
      const last = currentStroke.points[currentStroke.points.length - 1];
      if (!last || distance(last, point) >= 1.5 / zoom) currentStroke.points.push(point);
    }
    render();
  });

  viewport.addEventListener('pointerup', () => {
    if (panning) {
      panning = false;
      panStart = null;
      viewport.classList.remove('panning');
      return;
    }
    if (!drawing) return;
    drawing = false;
    if (tool === 'crop' && activeCrop) {
      const rect = normalizeRect(activeCrop);
      if (rect && rect.width >= 8 && rect.height >= 8) {
        cropRect = rect;
        setStatus(`Crop set to ${Math.round(rect.width)} × ${Math.round(rect.height)}.`);
      } else {
        undoStack.pop();
      }
      activeCrop = null;
    } else if (tool === 'eraser' && !eraserChanged) {
      undoStack.pop();
    } else if (currentStroke && currentStroke.points.length < 2) {
      strokes.pop();
      undoStack.pop();
    }
    currentStroke = null;
    render();
  });

  viewport.addEventListener('wheel', (event) => {
    if (!image) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    const center = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    setZoom(zoom * (event.deltaY < 0 ? 1.16 : 0.86), center);
  }, { passive: false });

  window.addEventListener('resize', () => layout());

  for (const button of document.querySelectorAll('.tool')) {
    button.addEventListener('click', () => setTool(button.dataset.tool));
  }
  for (const button of document.querySelectorAll('.color')) {
    button.addEventListener('click', () => {
      color = button.dataset.color;
      for (const candidate of document.querySelectorAll('.color')) candidate.classList.toggle('active', candidate === button);
      if (tool === 'eraser' || tool === 'crop' || tool === 'pan') setTool('pen');
    });
  }

  document.getElementById('zoom-out').addEventListener('click', () => {
    const bounds = viewport.getBoundingClientRect();
    setZoom(zoom / 1.25, { x: bounds.width / 2, y: bounds.height / 2 });
  });
  document.getElementById('zoom-in').addEventListener('click', () => {
    const bounds = viewport.getBoundingClientRect();
    setZoom(zoom * 1.25, { x: bounds.width / 2, y: bounds.height / 2 });
  });
  document.getElementById('zoom-fit').addEventListener('click', fitImage);
  document.getElementById('zoom-100').addEventListener('click', () => {
    const bounds = viewport.getBoundingClientRect();
    setZoom(1, { x: bounds.width / 2, y: bounds.height / 2 });
  });
  document.getElementById('undo').addEventListener('click', undo);
  document.getElementById('clear-crop').addEventListener('click', () => {
    if (!cropRect) return;
    pushUndo();
    cropRect = null;
    render();
    setStatus('Crop cleared.');
  });
  document.getElementById('clear-annotations').addEventListener('click', () => {
    if (!strokes.length) return;
    pushUndo();
    strokes = [];
    render();
    setStatus('Annotations cleared.');
  });
  document.getElementById('copy-annotated').addEventListener('click', () => finish(true));
  document.getElementById('save-annotated').addEventListener('click', () => finish(false));
  document.getElementById('close-editor').addEventListener('click', () => api.close());

  async function initialize() {
    try {
      snip = await api.getState();
      if (!snip || !snip.fileUrl) throw new Error('There is no active snip to edit.');
      image = new Image();
      image.src = snip.fileUrl;
      await image.decode();
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      fitImage();
      render();
      setStatus(`Editing ${snip.width} × ${snip.height} snip. Annotations export at the original image resolution.`);
    } catch (error) {
      setStatus(error.message || String(error));
    }
  }

  initialize();
})();
