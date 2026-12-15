'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const { spawnSync } = require('child_process');

const PORT = Number(process.env.VIBECORDER_CDP_PORT || 9222);
const openConnections = new Set();

function fetchJson(pathname) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port: PORT, path: pathname }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          reject(new Error(`CDP HTTP ${response.statusCode}: ${body}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on('error', reject);
    request.setTimeout(3000, () => request.destroy(new Error('CDP HTTP request timed out')));
  });
}

class WebSocketConnection {
  constructor(url) {
    this.url = new URL(url);
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.handshakeBuffer = Buffer.alloc(0);
    this.handshakeComplete = false;
    this.nextId = 1;
    this.pending = new Map();
    this.fragmentOpcode = 0;
    this.fragments = [];
    this.closed = false;
    openConnections.add(this);
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const socket = net.connect({
        host: this.url.hostname,
        port: Number(this.url.port),
      });
      this.socket = socket;

      const fail = (error) => {
        if (!this.handshakeComplete) reject(error);
        else this.failAll(error);
      };

      socket.once('connect', () => {
        const path = `${this.url.pathname}${this.url.search}`;
        socket.write([
          `GET ${path} HTTP/1.1`,
          `Host: ${this.url.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'));
      });
      socket.on('data', (chunk) => {
        if (!this.handshakeComplete) {
          this.handshakeBuffer = Buffer.concat([this.handshakeBuffer, chunk]);
          const headerEnd = this.handshakeBuffer.indexOf('\r\n\r\n');
          if (headerEnd === -1) return;
          const header = this.handshakeBuffer.slice(0, headerEnd).toString('utf8');
          if (!/^HTTP\/1\.1 101/.test(header)) {
            fail(new Error(`WebSocket upgrade failed: ${header.split('\r\n')[0]}`));
            return;
          }
          this.handshakeComplete = true;
          this.buffer = this.handshakeBuffer.slice(headerEnd + 4);
          this.handshakeBuffer = Buffer.alloc(0);
          resolve();
          this.parseFrames();
          return;
        }
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.parseFrames();
      });
      socket.on('error', fail);
      socket.on('close', () => {
        this.closed = true;
        this.failAll(new Error('WebSocket closed'));
      });
    });
  }

  failAll(error) {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }

  parseFrames() {
    for (;;) {
      if (this.buffer.length < 2) return;
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = Boolean(first & 0x80);
      const opcode = first & 0x0f;
      const masked = Boolean(second & 0x80);
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < offset + 2) return;
        length = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (length === 127) {
        if (this.buffer.length < offset + 8) return;
        const bigLength = this.buffer.readBigUInt64BE(offset);
        if (bigLength > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('WebSocket frame is too large');
        length = Number(bigLength);
        offset += 8;
      }
      const maskLength = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLength + length) return;
      let payload = this.buffer.slice(offset + maskLength, offset + maskLength + length);
      if (masked) {
        const mask = this.buffer.slice(offset, offset + 4);
        payload = Buffer.from(payload.map((byte, index) => byte ^ mask[index % 4]));
      }
      this.buffer = this.buffer.slice(offset + maskLength + length);

      if (opcode === 0x9) {
        this.sendFrame(0xA, payload);
        continue;
      }
      if (opcode === 0x8) {
        this.close();
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        this.fragmentOpcode = opcode;
        this.fragments = [payload];
      } else if (opcode === 0x0) {
        this.fragments.push(payload);
      }
      if (fin && (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) && this.fragments.length) {
        const message = Buffer.concat(this.fragments).toString('utf8');
        this.fragments = [];
        this.fragmentOpcode = 0;
        this.handleMessage(message);
      }
    }
  }

  sendFrame(opcode, payload) {
    if (!this.socket || this.socket.destroyed) return;
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || '');
    let header;
    if (data.length < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | data.length;
    } else if (data.length <= 0xffff) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    header[0] = 0x80 | opcode;
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(data.length);
    for (let index = 0; index < data.length; index += 1) masked[index] = data[index] ^ mask[index % 4];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  handleMessage(message) {
    let parsed;
    try {
      parsed = JSON.parse(message);
    } catch (_error) {
      return;
    }
    if (!parsed.id) return;
    const pending = this.pending.get(parsed.id);
    if (!pending) return;
    this.pending.delete(parsed.id);
    clearTimeout(pending.timeout);
    if (parsed.error) pending.reject(new Error(`${parsed.error.message || 'CDP error'} (${parsed.error.code})`));
    else pending.resolve(parsed.result);
  }

  send(method, params = {}, timeoutMs = 10000) {
    if (this.closed) return Promise.reject(new Error('WebSocket is closed'));
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
      this.sendFrame(0x1, JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.closed = true;
    openConnections.delete(this);
    if (this.socket && !this.socket.destroyed) this.socket.destroy();
  }
}

async function evaluate(connection, expression, timeoutMs = 10000) {
  const result = await connection.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, timeoutMs);
  if (result.exceptionDetails) {
    throw new Error(`Evaluation failed: ${JSON.stringify(result.exceptionDetails)}`);
  }
  return result.result ? result.result.value : undefined;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(description, callback, timeoutMs = 10000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await callback();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

function pngDimensions(filePath) {
  const buffer = fs.readFileSync(filePath);
  const signature = buffer.slice(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') throw new Error(`${filePath} is not a PNG file`);
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length,
  };
}

function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync('powershell', ['-NoProfile', '-Sta', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    timeout: 5000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`PowerShell failed (${result.status}): ${result.stderr || result.stdout}`);
  return String(result.stdout || '').trim();
}

async function listPageTargets() {
  const targets = await fetchJson('/json/list');
  return targets.filter((target) => target.type === 'page');
}

function closeAllConnections() {
  for (const connection of [...openConnections]) connection.close();
}

function foregroundDebuggeeWindow() {
  return runPowerShell(
    "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Win32Fg { [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(System.IntPtr hWnd); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow); }'; "
    + "$proc = Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Where-Object { $_.CommandLine -like '*--remote-debugging-port=9222*' -and $_.CommandLine -notlike '*--type=*' } | Select-Object -First 1; "
    + 'if ($proc) { $hwnd = (Get-Process -Id $proc.ProcessId).MainWindowHandle; if ($hwnd -ne 0) { [Win32Fg]::ShowWindow($hwnd, 9) | Out-Null; [Win32Fg]::SetForegroundWindow($hwnd) | Out-Null; "foregrounded" } else { "no-hwnd" } } else { "no-proc" }',
  );
}

module.exports = {
  WebSocketConnection,
  closeAllConnections,
  delay,
  evaluate,
  fetchJson,
  foregroundDebuggeeWindow,
  listPageTargets,
  pngDimensions,
  runPowerShell,
  waitFor,
};
