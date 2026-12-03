'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const TARGET_SAMPLE_RATE = 16000;
const DEFAULT_WHISPER_MODEL = 'Xenova/whisper-tiny.en';
const BUNDLED_WHISPER_FILES = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
];

function readString(buffer, start, end) {
  return buffer.toString('ascii', start, end);
}

function decodeWavToMono16k(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 44 || readString(buffer, 0, 4) !== 'RIFF' || readString(buffer, 8, 12) !== 'WAVE') {
    throw new Error('The dictation audio is not a WAV file.');
  }

  let offset = 12;
  let format = null;
  let data = null;

  while (offset + 8 <= buffer.length) {
    const chunkId = readString(buffer, offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + chunkSize > buffer.length) break;

    if (chunkId === 'fmt ') {
      format = {
        audioFormat: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitsPerSample: buffer.readUInt16LE(body + 14),
      };
    } else if (chunkId === 'data') {
      data = buffer.subarray(body, body + chunkSize);
    }
    offset = body + chunkSize + (chunkSize % 2);
  }

  if (!format || !data) throw new Error('The WAV file is missing audio format or sample data.');
  if (!format.channels || format.channels < 1) throw new Error('The WAV file has no audio channels.');

  let samples;
  if (format.audioFormat === 1 && format.bitsPerSample === 16) {
    const frameCount = Math.floor(data.length / (2 * format.channels));
    samples = new Float32Array(frameCount);
    for (let frame = 0; frame < frameCount; frame += 1) {
      let sum = 0;
      for (let channel = 0; channel < format.channels; channel += 1) {
        sum += data.readInt16LE((frame * format.channels + channel) * 2) / 32768;
      }
      samples[frame] = sum / format.channels;
    }
  } else if (format.audioFormat === 3 && format.bitsPerSample === 32) {
    const frameCount = Math.floor(data.length / (4 * format.channels));
    samples = new Float32Array(frameCount);
    for (let frame = 0; frame < frameCount; frame += 1) {
      let sum = 0;
      for (let channel = 0; channel < format.channels; channel += 1) {
        sum += data.readFloatLE((frame * format.channels + channel) * 4);
      }
      samples[frame] = sum / format.channels;
    }
  } else {
    throw new Error(`Unsupported WAV encoding: format ${format.audioFormat}, ${format.bitsPerSample}-bit.`);
  }

  if (!samples.length) throw new Error('The WAV file contains no samples.');
  if (format.sampleRate === TARGET_SAMPLE_RATE) return samples;
  return resampleLinear(samples, format.sampleRate, TARGET_SAMPLE_RATE);
}

function resampleLinear(samples, sourceRate, targetRate) {
  if (sourceRate <= 0) throw new Error('The WAV file has an invalid sample rate.');
  const ratio = sourceRate / targetRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const fraction = position - left;
    output[i] = samples[left] * (1 - fraction) + samples[right] * fraction;
  }
  return output;
}

async function seedBundledWhisperModel({ bundleDir, cacheDir, modelName = DEFAULT_WHISPER_MODEL }) {
  if (!bundleDir || !fs.existsSync(bundleDir) || modelName !== DEFAULT_WHISPER_MODEL) {
    return { seeded: false, copied: 0, verified: 0 };
  }

  const modelPathParts = modelName.split('/');
  const sourceRoot = path.join(bundleDir, ...modelPathParts);
  const targetRoot = path.join(cacheDir, ...modelPathParts);
  if (!fs.existsSync(sourceRoot)) return { seeded: false, copied: 0, verified: 0 };

  let copied = 0;
  let verified = 0;
  for (const relativeFile of BUNDLED_WHISPER_FILES) {
    const sourcePath = path.join(sourceRoot, relativeFile);
    const targetPath = path.join(targetRoot, relativeFile);
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`The bundled Whisper model is missing ${relativeFile}.`);
    }
    const sourceStat = await fsp.stat(sourcePath);
    let targetStat = null;
    try {
      targetStat = await fsp.stat(targetPath);
    } catch (_error) {
    }
    if (targetStat && targetStat.size === sourceStat.size) {
      verified += 1;
      continue;
    }
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.copyFile(sourcePath, targetPath);
    copied += 1;
  }

  return { seeded: true, copied, verified };
}

function createTranscriptionService({ cacheDir, modelName, dtype = 'q8', onProgress }) {
  let transcriberPromise = null;

  function reportProgress(progress) {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress(progress);
    } catch (_error) {
    }
  }

  function createProgressCallback() {
    const onnxProgress = new Map();
    let lastDownloadReportAt = 0;

    return (event) => {
      if (!event || !event.file) {
        if (event && event.status === 'ready') reportProgress({ phase: 'loading' });
        return;
      }

      const file = event.file;
      if (event.status === 'progress' && file.endsWith('.onnx')) {
        let percent = typeof event.progress === 'number' ? event.progress : 0;
        if (!percent && event.loaded && event.total) percent = (event.loaded / event.total) * 100;
        onnxProgress.set(file, Math.max(0, Math.min(100, percent)));
        const values = Array.from(onnxProgress.values());
        const aggregatePercent = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
        const now = Date.now();
        if (aggregatePercent >= 100 || now - lastDownloadReportAt >= 500) {
          lastDownloadReportAt = now;
          reportProgress({ phase: 'download', percent: aggregatePercent, file });
        }
      } else if (event.status === 'done' && file.endsWith('.onnx')) {
        onnxProgress.set(file, 100);
        const values = Array.from(onnxProgress.values());
        const aggregatePercent = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 100;
        reportProgress({ phase: 'download', percent: aggregatePercent, file });
      } else if (event.status === 'ready') {
        reportProgress({ phase: 'loading' });
      }
    };
  }

  async function getTranscriber() {
    if (!transcriberPromise) {
      transcriberPromise = (async () => {
        const transformers = await import('@huggingface/transformers');
        if (transformers.env) {
          transformers.env.cacheDir = cacheDir;
          transformers.env.allowRemoteModels = true;
          transformers.env.allowLocalModels = true;
        }
        return transformers.pipeline('automatic-speech-recognition', modelName, {
          dtype,
          progress_callback: createProgressCallback(),
        });
      })();
      transcriberPromise.catch(() => {
        transcriberPromise = null;
      });
    }
    return transcriberPromise;
  }

  async function transcribeWavBuffer(buffer) {
    const samples = decodeWavToMono16k(buffer);
    const transcriber = await getTranscriber();
    reportProgress({ phase: 'transcribing' });
    const result = await transcriber(samples, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });
    return (result && result.text ? result.text : '').trim();
  }

  return {
    transcribeWavBuffer,
    decodeWavToMono16k,
  };
}

module.exports = {
  TARGET_SAMPLE_RATE,
  DEFAULT_WHISPER_MODEL,
  BUNDLED_WHISPER_FILES,
  decodeWavToMono16k,
  resampleLinear,
  seedBundledWhisperModel,
  createTranscriptionService,
};
