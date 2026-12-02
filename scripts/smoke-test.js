'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { decodeWavToMono16k, TARGET_SAMPLE_RATE } = require('../src/main/transcription');
const { intersectRect, displaysForRegion, virtualBounds } = require('../src/main/geometry');

const root = path.join(__dirname, '..');

function checkSyntax(relativePath) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, relativePath)], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, `${relativePath} failed syntax check:\n${result.stderr}`);
}

[
  'src/main/main.js',
  'src/main/transcription.js',
  'src/main/geometry.js',
  'src/main/preload-main.js',
  'src/main/preload-control.js',
  'src/main/preload-overlay.js',
  'src/main/preload-recorder.js',
  'src/renderer/main/main.js',
  'src/renderer/control/control.js',
  'src/renderer/overlay/overlay.js',
  'src/renderer/recorder/recorder.js',
].forEach(checkSyntax);

for (const file of [
  'src/renderer/main/index.html',
  'src/renderer/control/index.html',
  'src/renderer/overlay/index.html',
  'src/renderer/recorder/index.html',
]) {
  assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
}

assert.deepStrictEqual(
  intersectRect({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 50, width: 100, height: 100 }),
  { x: 50, y: 50, width: 50, height: 50 },
);
assert.strictEqual(intersectRect({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 20, width: 5, height: 5 }), null);

const displays = [
  { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
];
assert.deepStrictEqual(virtualBounds(displays), { x: 0, y: 0, width: 3840, height: 1080 });
assert.strictEqual(displaysForRegion({ x: 1800, y: 100, width: 300, height: 200 }, displays).length, 2, 'cross-monitor regions must be detected');

function makeWavPcm16(samples, sampleRate) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, 44 + index * 2));
  return buffer;
}

const sourceRate = 8000;
const sourceSamples = Array.from({ length: sourceRate }, (_, index) => Math.round(Math.sin(index / 10) * 10000));
const decoded = decodeWavToMono16k(makeWavPcm16(sourceSamples, sourceRate));
assert.ok(decoded instanceof Float32Array);
assert.strictEqual(decoded.length, TARGET_SAMPLE_RATE, '8 kHz one-second audio should resample to 16 kHz');

const ffmpegPath = require('ffmpeg-static');
assert.ok(ffmpegPath && fs.existsSync(ffmpegPath), `ffmpeg binary missing at ${ffmpegPath}`);
assert.ok(fs.existsSync(path.join(root, 'node_modules/onnxruntime-node')), 'onnxruntime-node dependency is missing');

const mainRenderer = fs.readFileSync(path.join(root, 'src/renderer/main/main.js'), 'utf8');
assert.ok(mainRenderer.includes('does not upload, transfer, or attach the video by itself'), 'copy-prompt disclaimer is missing');

const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.strictEqual(packageJson.build.disableAsarIntegrity, true, 'Windows packaging must skip the ASAR integrity resource update that breaks the packaged renderer');
assert.notStrictEqual(packageJson.build.nsis.artifactName, packageJson.build.portable.artifactName, 'NSIS and portable artifacts must use distinct filenames');

console.log('Smoke tests passed.');
