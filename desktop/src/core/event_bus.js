'use strict';

const { EventEmitter } = require('node:events');

/**
 * Station Cafe Desktop — Central Domain Event Bus
 *
 * Decouples all plug-in providers (antigravity, system-idle, future media/vscode/file-drop)
 * and external Local Event API callers from the Canvas pet stage.
 *
 * Standard Channels:
 * - 'win:state'        (Windows Bridge snapshot: foreground, antigravity, perchTargets, idleMs, fullscreen)
 * - 'provider:signal'  (Normalized domain signal from any provider: { provider, type, payload, ts })
 * - 'stage:command'    (Renderer-agnostic command sent to Canvas pet: { cmd, ...args })
 * - 'handoff:mode'     (Desktop visibility/handoff transitions: { mode, prevMode, exitRect, reason })
 * - 'settings:changed' (User settings patch)
 */
class DesktopEventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(64);
    this.recentSignals = [];
  }

  emitSignal(provider, type, payload = {}) {
    const evt = {
      provider: String(provider || 'unknown'),
      type: String(type || ''),
      payload,
      ts: Date.now(),
    };
    this.recentSignals.push(evt);
    if (this.recentSignals.length > 50) this.recentSignals.shift();
    this.emit('provider:signal', evt);
    return evt;
  }

  sendStageCommand(cmd, data = {}) {
    const packet = { cmd: String(cmd), ...data, ts: Date.now() };
    this.emit('stage:command', packet);
    return packet;
  }
}

module.exports = { DesktopEventBus };
