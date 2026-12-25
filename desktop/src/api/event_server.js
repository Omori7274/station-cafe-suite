'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_BRIDGE_FILE = path.join(os.homedir(), '.gemini', 'station-cafe-desktop', 'bridge.json');

/**
 * Local Open Event API & Bridge Server (127.0.0.1 only, bearer-token protected).
 *
 * Allows:
 * 1. Original `station-cafe-cat` daemon.mjs to report live docked status, quota, & approval state.
 * 2. Any future external script / CLI / IDE / browser extension / AI agent to trigger cat reactions
 *    without modifying desktop app source code:
 *
 *    POST http://127.0.0.1:<port>/api/event
 *    Authorization: Bearer <token>
 *    Body: { "type": "notify" | "react" | "spawn_fish" | "spawn_firefly", ... }
 */
class LocalEventServer {
  constructor(opts = {}) {
    this.bus = opts.bus;
    this.bridgeFile = opts.bridgeFile === undefined ? DEFAULT_BRIDGE_FILE : opts.bridgeFile;
    this.onAntigravityBridge = opts.onAntigravityBridge || null;
    this.getStatus = opts.getStatus || (() => ({ ok: true }));
    this.port = opts.port || 0; // 0 = OS ephemeral free loopback port
    this.token = opts.token || crypto.randomBytes(24).toString('hex');
    this.server = null;
    this.boundPort = 0;
  }

  _writeBridgeFile() {
    if (!this.bridgeFile || !this.boundPort) return;
    try {
      fs.mkdirSync(path.dirname(this.bridgeFile), { recursive: true });
      const payload = {
        version: 1,
        pid: process.pid,
        host: '127.0.0.1',
        port: this.boundPort,
        token: this.token,
        updatedAt: Date.now(),
      };
      const tmp = `${this.bridgeFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, this.bridgeFile);
    } catch {}
  }

  _removeBridgeFile() {
    if (!this.bridgeFile) return;
    try {
      if (fs.existsSync(this.bridgeFile)) {
        const cur = JSON.parse(fs.readFileSync(this.bridgeFile, 'utf8'));
        if (cur && cur.pid === process.pid) fs.unlinkSync(this.bridgeFile);
      }
    } catch {}
  }

  _isAuthorized(req) {
    const auth = String(req.headers['authorization'] || '');
    const headerTok = String(req.headers['x-station-cafe-token'] || '');
    const supplied = auth.startsWith('Bearer ') ? auth.slice(7).trim() : headerTok.trim();
    if (!supplied || supplied.length !== this.token.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(this.token));
    } catch {
      return false;
    }
  }

  _readJsonBody(req, limitBytes = 65536) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limitBytes) {
          reject(new Error('payload_too_large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          reject(new Error('invalid_json'));
        }
      });
      req.on('error', reject);
    });
  }

  start() {
    if (this.server) return Promise.resolve(this.boundPort);
    return new Promise((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        const send = (code, obj) => {
          const body = JSON.stringify(obj);
          res.writeHead(code, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(body);
        };

        const urlPath = (req.url || '/').split('?')[0];

        if (req.method === 'GET' && urlPath === '/health') {
          return send(200, { ok: true, service: 'station-cafe-desktop', ...this.getStatus() });
        }

        if (!this._isAuthorized(req)) {
          return send(401, { ok: false, error: 'unauthorized' });
        }

        if (req.method === 'POST' && urlPath === '/api/bridge/antigravity') {
          try {
            const body = await this._readJsonBody(req);
            if (typeof this.onAntigravityBridge === 'function') {
              this.onAntigravityBridge(body);
            }
            return send(200, { ok: true, ...this.getStatus() });
          } catch (err) {
            return send(400, { ok: false, error: err.message });
          }
        }

        if (req.method === 'POST' && urlPath === '/api/event') {
          try {
            const body = await this._readJsonBody(req);
            const type = String(body.type || '').trim();
            if (!type) return send(400, { ok: false, error: 'missing_type' });
            const source = String(body.source || 'external-api');
            this.bus?.emitSignal(source, type, body);
            return send(200, { ok: true, accepted: type });
          } catch (err) {
            return send(400, { ok: false, error: err.message });
          }
        }

        return send(404, { ok: false, error: 'not_found' });
      });

      srv.on('error', reject);
      srv.listen(this.port, '127.0.0.1', () => {
        const addr = srv.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.server = srv;
        this._writeBridgeFile();
        resolve(this.boundPort);
      });
    });
  }

  stop() {
    this._removeBridgeFile();
    if (!this.server) return Promise.resolve();
    const s = this.server;
    this.server = null;
    this.boundPort = 0;
    return new Promise((resolve) => {
      try { s.close(() => resolve()); } catch { resolve(); }
    });
  }
}

module.exports = { LocalEventServer, DEFAULT_BRIDGE_FILE };
