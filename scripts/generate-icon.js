'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const buildDirectory = path.join(root, 'build');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="32" y1="20" x2="224" y2="236" gradientUnits="userSpaceOnUse">
      <stop stop-color="#172238"/>
      <stop offset="1" stop-color="#080d18"/>
    </linearGradient>
    <linearGradient id="blue" x1="72" y1="126" x2="198" y2="206" gradientUnits="userSpaceOnUse">
      <stop stop-color="#38bdf8"/>
      <stop offset="1" stop-color="#2563eb"/>
    </linearGradient>
  </defs>
  <rect x="14" y="14" width="228" height="228" rx="54" fill="url(#bg)"/>
  <rect x="31" y="31" width="194" height="194" rx="40" fill="none" stroke="#334155" stroke-width="5" opacity=".78"/>
  <rect x="55" y="67" width="146" height="96" rx="22" fill="#101927" stroke="#607086" stroke-width="6"/>
  <circle cx="101" cy="115" r="29" fill="#ef4444"/>
  <path d="M94 99v32l29-16z" fill="#fff7ed"/>
  <path d="M139 93h35c8 0 14 6 14 14v16" fill="none" stroke="#7c8da6" stroke-width="7" stroke-linecap="round" opacity=".72"/>
  <g fill="none" stroke="url(#blue)" stroke-width="15" stroke-linecap="round" stroke-linejoin="round">
    <path d="M78 192 178 151"/>
    <path d="M78 151 178 192"/>
  </g>
  <circle cx="70" cy="149" r="17" fill="#0b1220" stroke="#38bdf8" stroke-width="10"/>
  <circle cx="70" cy="194" r="17" fill="#0b1220" stroke="#2563eb" stroke-width="10"/>
</svg>`;

function pngIconDirectoryEntry(pngBuffer) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); // 256 pixels
  entry.writeUInt8(0, 1); // 256 pixels
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuffer.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBuffer]);
}

async function main() {
  fs.mkdirSync(buildDirectory, { recursive: true });
  const pngPath = path.join(buildDirectory, 'icon.png');
  const icoPath = path.join(buildDirectory, 'icon.ico');
  const svgPath = path.join(buildDirectory, 'icon.svg');
  fs.writeFileSync(svgPath, svg);
  const png = await sharp(Buffer.from(svg)).resize(256, 256).png().toBuffer();
  fs.writeFileSync(pngPath, png);
  fs.writeFileSync(icoPath, pngIconDirectoryEntry(png));
  console.log(JSON.stringify({ pngPath, icoPath, pngBytes: png.length }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
