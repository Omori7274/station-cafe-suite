'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Structured NDJSON JSON-RPC client for native/bin/win_bridge.exe.
 * Runs out-of-process so Electron upgrades never break native ABI.
 */
class WinBridgeClient extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.exePath = opts.exePath || path.resolve(__dirname, '..', '..', 'native', 'bin', 'win_bridge.exe');
    this.excludePid = opts.excludePid || process.pid;
    this.pollIntervalMs = opts.pollIntervalMs || 150;
    this.child = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map();
    this.stopping = false;
    this.ready = false;
    this.lastState = null;
    this.restartTimer = null;
  }

  start() {
    this.stopping = false;
    if (!fs.existsSync(this.exePath)) {
      this.emit('error_log', `win_bridge.exe not found at ${this.exePath}`);
      return false;
    }
    if (this.child) return true;

    const child = spawn(this.exePath, ['--exclude-pid', String(this.excludePid)], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.buf = '';
    this.ready = false;

    child.stdout.on('data', (chunk) => {
      this.buf += chunk.toString('utf8');
      const lines = this.buf.split(/\r?\n/);
      this.buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          this._handleLine(line);
        } catch (err) {
          this.emit('error_log', `handleLine error: ${err?.message || err}`);
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      this.emit('error_log', chunk.toString('utf8').trim());
    });

    child.on('exit', (code) => {
      this.child = null;
      this.ready = false;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(`win_bridge exited (${code})`));
      }
      this.pending.clear();
      if (!this.stopping) {
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          if (!this.stopping) this.start();
        }, 1500);
      }
    });

    return true;
  }

  _handleLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }

    if (msg.event === 'ready') {
      this.ready = true;
      this.emit('ready', msg.data || {});
      this.call('subscribe_windows', {
        intervalMs: this.pollIntervalMs,
        excludePid: this.excludePid,
      }).catch(() => {});
      return;
    }

    if (msg.event === 'windows_state' && msg.data) {
      this.lastState = msg.data;
      this.emit('windows_state', msg.data);
      return;
    }

    if (msg.event === 'audio_meter' && msg.data) {
      this.emit('audio_meter', msg.data);
      return;
    }

    if (msg.event === 'tracked_rect' && msg.data) {
      this.emit('tracked_rect', msg.data);
      return;
    }

    if (msg.event === 'native_drag' && msg.data) {
      this.emit('native_drag', msg.data);
      return;
    }

    if (msg.event === 'drag_approach' && msg.data) {
      this.emit('drag_approach', msg.data);
      return;
    }

    if (msg.event === 'modifier_state' && msg.data) {
      this.emit('modifier_state', msg.data);
      return;
    }

    if (msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error || 'win_bridge rpc error'));
    }
  }

  call(method, params = {}, timeoutMs = 2500) {
    if (!this.child || !this.child.stdin || this.child.killed) {
      return Promise.reject(new Error('win_bridge not running'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`win_bridge ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async focusAntigravity(hwnd = '') {
    try {
      const res = await this.call('focus_antigravity', { hwnd: String(hwnd || '') });
      return Boolean(res?.focused);
    } catch {
      return false;
    }
  }

  async focusHwnd(hwnd) {
    try {
      const res = await this.call('focus_hwnd', { hwnd: String(hwnd || '') });
      return Boolean(res?.focused);
    } catch {
      return false;
    }
  }

  async setAudioMonitor(enabled) {
    try {
      const res = await this.call('set_audio_monitor', { enabled: Boolean(enabled) });
      return Boolean(res?.audioEnabled);
    } catch {
      return false;
    }
  }

  async setTrackedHwnd(hwnd = '') {
    try {
      const res = await this.call('set_tracked_hwnd', { hwnd: String(hwnd || '') });
      return String(res?.trackedHwnd || '0');
    } catch {
      return '0';
    }
  }

  async hardenOverlayWindow(hwnd = '') {
    try {
      if (!hwnd) return false;
      const res = await this.call('harden_overlay_window', { hwnd: String(hwnd) });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async setClipboardFiles(paths, mode = 'copy') {
    try {
      const res = await this.call('clipboard_set_files', {
        paths: Array.isArray(paths) ? paths : [],
        mode: mode === 'cut' ? 'cut' : 'copy',
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async setDropZone(zone) {
    try {
      const res = await this.call('set_drop_zone', zone || { active: false }, 1200);
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async setDragEffect(effect = 'copy') {
    try {
      const res = await this.call('set_drag_effect', { effect: effect === 'move' ? 'move' : 'copy' }, 1000);
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  stop() {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      try { this.child.stdin?.end(); } catch {}
      try { this.child.kill(); } catch {}
      this.child = null;
    }
    this.ready = false;
  }
}

module.exports = { WinBridgeClient };
