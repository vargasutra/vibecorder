'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const MODEL_REVISION = '79fb389fc764e7c395bd330e9531d9d32ada7049';
const MODEL_ROOT = path.join(__dirname, '..', 'build', 'whisper-models', 'Xenova', 'whisper-tiny.en');
const MODEL_BASE_URL = `https://huggingface.co/Xenova/whisper-tiny.en/resolve/${MODEL_REVISION}`;

const REQUIRED_FILES = [
  ['config.json', 2202, '37a1073be00d19118c06557896c7c148598f4d8277edc0f5bc07c9f5554839f1'],
  ['generation_config.json', 1590, '132c95ba9db45f4498f2eab3fea7c1d6a174005010f8f6b7d20cfd5e9795996b'],
  ['preprocessor_config.json', 339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
  ['tokenizer.json', 2128494, 'c6ee8f089220a5b1188f6426456772572671c6141ae007eecb83c6a8349f5deb'],
  ['tokenizer_config.json', 835, 'e082c1ad251541bf277967a703252cddd4bb37a71a43737e03d050c22ec08238'],
  ['onnx/encoder_model_quantized.onnx', 10124913, '8cc3c6f8563d1b3fbd2c5af9f64c2bed8b020bc593c402d1ef53b9f08fbf1b90'],
  ['onnx/decoder_model_merged_quantized.onnx', 30727382, 'dbb2e063b7fbc41d9803b9698f93ecb035c50cbb3fb87b56cb131e4a5eb99059'],
];

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function fileMatches(filePath, expectedSize, expectedSha256) {
  try {
    const stat = fs.statSync(filePath);
    return stat.size === expectedSize && sha256File(filePath) === expectedSha256;
  } catch (_error) {
    return false;
  }
}

async function downloadFile(relativePath, expectedSize, expectedSha256) {
  const destination = path.join(MODEL_ROOT, relativePath);
  if (fileMatches(destination, expectedSize, expectedSha256)) {
    console.log(`Whisper model file already verified: ${relativePath}`);
    return;
  }

  const temporaryPath = `${destination}.tmp-${process.pid}`;
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  const url = `${MODEL_BASE_URL}/${relativePath}?download=true`;
  console.log(`Downloading ${relativePath}…`);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${relativePath}: HTTP ${response.status}`);
  }

  try {
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temporaryPath));
    const stat = await fsp.stat(temporaryPath);
    if (stat.size !== expectedSize) {
      throw new Error(`Downloaded ${relativePath} has size ${stat.size}, expected ${expectedSize}`);
    }
    const actualSha256 = sha256File(temporaryPath);
    if (actualSha256 !== expectedSha256) {
      throw new Error(`Downloaded ${relativePath} failed SHA-256 verification`);
    }
    await fsp.rm(destination, { force: true });
    await fsp.rename(temporaryPath, destination);
    console.log(`Verified ${relativePath}`);
  } catch (error) {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function main() {
  for (const [relativePath, expectedSize, expectedSha256] of REQUIRED_FILES) {
    await downloadFile(relativePath, expectedSize, expectedSha256);
  }
  const projectRoot = path.join(__dirname, '..');
  await fsp.copyFile(path.join(projectRoot, 'licenses', 'Apache-2.0.txt'), path.join(MODEL_ROOT, 'Apache-2.0.txt'));
  await fsp.copyFile(path.join(projectRoot, 'licenses', 'whisper-model-notice.txt'), path.join(MODEL_ROOT, 'whisper-model-notice.txt'));
  console.log(`Bundled Whisper model is ready at ${MODEL_ROOT}`);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
