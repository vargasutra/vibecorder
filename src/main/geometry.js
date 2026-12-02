'use strict';

function intersectRect(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const width = x2 - x1;
  const height = y2 - y1;
  if (width <= 0 || height <= 0) return null;
  return { x: x1, y: y1, width, height };
}

function rectArea(rect) {
  return rect ? rect.width * rect.height : 0;
}

function normalizeRect(rect) {
  const x1 = Math.min(rect.x1, rect.x2);
  const y1 = Math.min(rect.y1, rect.y2);
  const x2 = Math.max(rect.x1, rect.x2);
  const y2 = Math.max(rect.y1, rect.y2);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function virtualBounds(displays) {
  if (!displays.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x1 = Math.min(...displays.map((display) => display.bounds.x));
  const y1 = Math.min(...displays.map((display) => display.bounds.y));
  const x2 = Math.max(...displays.map((display) => display.bounds.x + display.bounds.width));
  const y2 = Math.max(...displays.map((display) => display.bounds.y + display.bounds.height));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function displaysForRegion(region, displays) {
  return displays
    .map((display) => ({ display, intersection: intersectRect(region, display.bounds) }))
    .filter((entry) => entry.intersection)
    .sort((a, b) => rectArea(b.intersection) - rectArea(a.intersection));
}

function isInsideRect(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function regionEqualsIntersection(region, intersection) {
  return Boolean(intersection)
    && intersection.x === region.x
    && intersection.y === region.y
    && intersection.width === region.width
    && intersection.height === region.height;
}

function cropRectForRegion(region, display, imageSize) {
  if (!region || !display || !imageSize || !imageSize.width || !imageSize.height) return null;
  const bounds = display.bounds;
  if (!bounds || !bounds.width || !bounds.height) return null;

  const scaleX = imageSize.width / bounds.width;
  const scaleY = imageSize.height / bounds.height;
  const x1 = Math.floor((region.x - bounds.x) * scaleX);
  const y1 = Math.floor((region.y - bounds.y) * scaleY);
  const x2 = Math.ceil((region.x + region.width - bounds.x) * scaleX);
  const y2 = Math.ceil((region.y + region.height - bounds.y) * scaleY);

  const x = clampNumber(x1, 0, imageSize.width - 1);
  const y = clampNumber(y1, 0, imageSize.height - 1);
  const width = clampNumber(x2 - x1, 1, imageSize.width - x);
  const height = clampNumber(y2 - y1, 1, imageSize.height - y);
  return { x, y, width, height };
}

module.exports = {
  intersectRect,
  rectArea,
  normalizeRect,
  virtualBounds,
  displaysForRegion,
  isInsideRect,
  clampNumber,
  regionEqualsIntersection,
  cropRectForRegion,
};
