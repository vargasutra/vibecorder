'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const RECOVERY_VERSION = 1;
const RECOVERY_FILE_NAME = 'recovery.json';
const MAX_IMPORTANT_MARKS = 200;
const TERMINAL_STATES = new Set(['completed', 'discarded']);

function normalizeImportantMomentsMs(value) {
  if (!Array.isArray(value)) return [];
  const normalized = [];
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) continue;
    const elapsedMs = Math.round(entry);
    if (!normalized.includes(elapsedMs)) normalized.push(elapsedMs);
  }
  normalized.sort((a, b) => a - b);
  return normalized.slice(0, MAX_IMPORTANT_MARKS);
}

function recoveryFilePath(directory) {
  return path.join(directory, RECOVERY_FILE_NAME);
}

function safeSessionFile(directory, fileName) {
  if (!fileName || typeof fileName !== 'string') return null;
  if (path.basename(fileName) !== fileName) return null;
  return path.join(directory, fileName);
}

function fileNameInsideDirectory(directory, filePath, fallback) {
  if (!filePath || typeof filePath !== 'string') return fallback;
  if (path.dirname(path.resolve(filePath)) !== path.resolve(directory)) return fallback;
  return path.basename(filePath);
}

function metadataForSession(session) {
  return {
    version: RECOVERY_VERSION,
    sessionId: session.id,
    state: session.state || 'recording',
    createdAt: session.createdAt instanceof Date ? session.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    directoryName: path.basename(session.directory),
    partFile: fileNameInsideDirectory(session.directory, session.partPath, 'capture.part'),
    captureFile: fileNameInsideDirectory(session.directory, session.capturePath, null),
    mp4File: fileNameInsideDirectory(session.directory, session.mp4Path, 'recording.mp4'),
    captureExtension: session.captureExtension || null,
    mimeType: session.mimeType || (session.stopResult && session.stopResult.mimeType) || null,
    bytesWritten: session.bytesWritten || 0,
    durationMs: session.stopResult && session.stopResult.durationMs ? session.stopResult.durationMs : 0,
    importantMomentsMs: normalizeImportantMomentsMs(session.importantMomentsMs),
    region: session.region || null,
    options: session.options || {},
  };
}

async function writeRecoveryMetadata(session) {
  const metadata = metadataForSession(session);
  const targetPath = recoveryFilePath(session.directory);
  const temporaryPath = `${targetPath}.tmp`;
  await fsp.writeFile(temporaryPath, `${JSON.stringify(metadata, null, 2)}\n`);
  await fsp.rename(temporaryPath, targetPath);
  return metadata;
}

async function removeRecoveryMetadata(directory) {
  await fsp.rm(recoveryFilePath(directory), { force: true });
  await fsp.rm(`${recoveryFilePath(directory)}.tmp`, { force: true });
}

function validateMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return null;
  if (metadata.version !== RECOVERY_VERSION) return null;
  if (!metadata.sessionId || typeof metadata.sessionId !== 'string') return null;
  if (!metadata.directoryName || typeof metadata.directoryName !== 'string') return null;
  return metadata;
}

async function readRecoveryMetadata(directory) {
  try {
    const raw = await fsp.readFile(recoveryFilePath(directory), 'utf8');
    return validateMetadata(JSON.parse(raw));
  } catch (_error) {
    return null;
  }
}

async function statNonEmpty(filePath) {
  if (!filePath) return { exists: false, bytes: 0 };
  try {
    const stat = await fsp.stat(filePath);
    return { exists: stat.isFile() && stat.size > 0, bytes: stat.isFile() ? stat.size : 0 };
  } catch (_error) {
    return { exists: false, bytes: 0 };
  }
}

async function inspectRecoveryDirectory(directory, metadata) {
  const partPath = safeSessionFile(directory, metadata.partFile || 'capture.part');
  const capturePath = safeSessionFile(directory, metadata.captureFile);
  const mp4Path = safeSessionFile(directory, metadata.mp4File || 'recording.mp4');
  const [part, capture, mp4] = await Promise.all([
    statNonEmpty(partPath),
    statNonEmpty(capturePath),
    statNonEmpty(mp4Path),
  ]);
  const bytes = Math.max(part.bytes, capture.bytes, mp4.bytes);
  return {
    sessionId: metadata.sessionId,
    directory,
    state: metadata.state || 'recording',
    createdAt: metadata.createdAt,
    updatedAt: metadata.updatedAt,
    mimeType: metadata.mimeType || null,
    captureExtension: metadata.captureExtension || null,
    bytesWritten: metadata.bytesWritten || 0,
    durationMs: metadata.durationMs || 0,
    importantMomentsMs: normalizeImportantMomentsMs(metadata.importantMomentsMs),
    region: metadata.region || null,
    options: metadata.options || {},
    partPath,
    capturePath,
    mp4Path,
    partBytes: part.bytes,
    captureBytes: capture.bytes,
    mp4Bytes: mp4.bytes,
    bytes,
    hasRecoverableData: Boolean((capturePath && capture.exists) || (partPath && part.exists) || (mp4Path && mp4.exists)),
  };
}

async function scanRecoverySessions(tempRoot) {
  let entries = [];
  try {
    entries = await fsp.readdir(tempRoot, { withFileTypes: true });
  } catch (_error) {
    return [];
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('session-')) continue;
    const directory = path.join(tempRoot, entry.name);
    const metadata = await readRecoveryMetadata(directory);
    if (!metadata) continue;
    if (metadata.directoryName !== entry.name || TERMINAL_STATES.has(metadata.state)) {
      await removeRecoveryMetadata(directory).catch(() => {});
      continue;
    }
    const candidate = await inspectRecoveryDirectory(directory, metadata);
    if (!candidate.hasRecoverableData) continue;
    candidates.push(candidate);
  }

  candidates.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return candidates;
}

async function inferCaptureExtension(filePath) {
  try {
    const handle = await fsp.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(32);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return '.webm';
      if (bytesRead >= 12 && buffer.slice(4, 8).toString('ascii') === 'ftyp') return '.mp4';
    } finally {
      await handle.close();
    }
  } catch (_error) {
  }
  return '.webm';
}

module.exports = {
  MAX_IMPORTANT_MARKS,
  RECOVERY_FILE_NAME,
  RECOVERY_VERSION,
  inferCaptureExtension,
  metadataForSession,
  normalizeImportantMomentsMs,
  readRecoveryMetadata,
  removeRecoveryMetadata,
  scanRecoverySessions,
  writeRecoveryMetadata,
};
