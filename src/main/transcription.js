'use strict';

const TARGET_SAMPLE_RATE = 16000;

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

function createTranscriptionService({ cacheDir, modelName }) {
  let transcriberPromise = null;

  async function getTranscriber() {
    if (!transcriberPromise) {
      transcriberPromise = (async () => {
        const transformers = await import('@huggingface/transformers');
        if (transformers.env) {
          transformers.env.cacheDir = cacheDir;
          transformers.env.allowRemoteModels = true;
          transformers.env.allowLocalModels = true;
        }
        return transformers.pipeline('automatic-speech-recognition', modelName);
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
    const result = await transcriber(samples, {
      chunk_length_s: 30,
      stride_length_s: 5,
      task: 'transcribe',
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
  decodeWavToMono16k,
  resampleLinear,
  createTranscriptionService,
};
