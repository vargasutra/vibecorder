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

module.exports = {
  intersectRect,
  rectArea,
  normalizeRect,
  virtualBounds,
  displaysForRegion,
  isInsideRect,
};
