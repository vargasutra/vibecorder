'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  WebSocketConnection,
  closeAllConnections,
  evaluate,
  listPageTargets,
  waitFor,
} = require('./cdp-test-utils');

function rendererWavExpression() {
  return `(() => {
    const sampleRate = 16000;
    const samples = new Float32Array(sampleRate);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 0.2;
    }
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeAscii = (offset, text) => {
      for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
    };
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let index = 0; index < samples.length; index += 1) {
      view.setInt16(44 + index * 2, samples[index] * 32767, true);
    }
    return window.vibecorder.transcribeWav(buffer);
  })()`;
}

async function main() {
  const userDataDir = process.env.VIBECORDER_TEST_USER_DATA_DIR ? path.resolve(process.env.VIBECORDER_TEST_USER_DATA_DIR) : null;
  const targets = await listPageTargets();
  const mainTarget = targets.find((target) => target.url.includes('/renderer/main/index.html'));
  if (!mainTarget) throw new Error('Could not find the Vibecorder main window target.');

  const mainConnection = new WebSocketConnection(mainTarget.webSocketDebuggerUrl);
  await mainConnection.connect();

  try {
    await waitFor('main window readiness', async () => evaluate(
      mainConnection,
      `document.readyState === 'complete' && !!window.vibecorder && !!document.getElementById('dictate')`,
    ));

    if (userDataDir) {
      const decoderPath = path.join(userDataDir, 'whisper-models', 'Xenova', 'whisper-tiny.en', 'onnx', 'decoder_model_merged_quantized.onnx');
      const encoderPath = path.join(userDataDir, 'whisper-models', 'Xenova', 'whisper-tiny.en', 'onnx', 'encoder_model_quantized.onnx');
      assert.ok(fs.existsSync(decoderPath), `bundled quantized decoder was not seeded at ${decoderPath}`);
      assert.ok(fs.existsSync(encoderPath), `bundled quantized encoder was not seeded at ${encoderPath}`);
    }

    const result = await evaluate(mainConnection, rendererWavExpression(), 120000);
    assert.ok(result && typeof result === 'object', 'dictation transcription did not return a result object');
    assert.strictEqual(result.ok, true, `dictation transcription failed: ${result && result.error}`);
    assert.strictEqual(typeof result.text, 'string', 'dictation transcription did not return text');
    assert.ok(result.wavPath && fs.existsSync(result.wavPath), `preserved dictation WAV missing at ${result && result.wavPath}`);
    if (userDataDir) {
      assert.ok(path.resolve(result.wavPath).startsWith(userDataDir), 'dictation WAV was not written to the isolated user-data directory');
    }
    console.log(`Dictation smoke passed. Whisper returned ${JSON.stringify(result.text)}`);
  } finally {
    mainConnection.close();
    closeAllConnections();
  }
}

main().catch((error) => {
  closeAllConnections();
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
