'use strict';

/**
 * Handoff Coordinator v2.1 — strict zero-duplicate guarantee between
 * the Antigravity composer cat and the Windows desktop cat.
 *
 * Key rule (fixes double-cat when clicking desktop/side window while Antigravity is still visible):
 * - Whenever Antigravity is NOT minimized and its composer area is visible (unoccluded by higher windows),
 *   the composer cat is right in front of the user's eyes -> desktop cat stays docked/hidden!
 * - Desktop cat emerges ONLY when Antigravity is minimized, occluded over its composer area,
 *   closed completely, or the user explicitly enabled `forceDesktopAlways` / hid the composer cat.
 */
class HandoffCoordinator {
  constructor(opts = {}) {
    this.bus = opts.bus;
    this.autoHideFullscreen = opts.autoHideFullscreen !== false;
    this.forceDesktopAlways = Boolean(opts.forceDesktopAlways);
    this.manualHidden = Boolean(opts.manualHidden);
    this.dndBlacklist = new Set(
      (Array.isArray(opts.dndBlacklist) ? opts.dndBlacklist : [])
        .map((s) => String(s || '').trim().toLowerCase().replace(/\.exe$/i, ''))
        .filter(Boolean)
    );
    this.mode = 'standalone';
    this.lastAgRect = null;
    this.lastWinState = null;
    this.pluginBridge = {
      alive: false,
      visible: false,
      hiddenByUser: false,
      streaming: false,
      waitingReview: false,
      convId: '',
      updatedAt: 0,
    };
  }

  updateSettings(patch = {}) {
    if (patch.autoHideFullscreen !== undefined) this.autoHideFullscreen = Boolean(patch.autoHideFullscreen);
    if (patch.forceDesktopAlways !== undefined) this.forceDesktopAlways = Boolean(patch.forceDesktopAlways);
    if (patch.manualHidden !== undefined) this.manualHidden = Boolean(patch.manualHidden);
    if (Array.isArray(patch.dndBlacklist)) {
      this.dndBlacklist = new Set(
        patch.dndBlacklist
          .map((s) => String(s || '').trim().toLowerCase().replace(/\.exe$/i, ''))
          .filter(Boolean)
      );
    }
    this.evaluate('settings');
  }

  setManualHidden(hidden) {
    this.manualHidden = Boolean(hidden);
    return this.evaluate('manual_hide');
  }

  updateWinState(winState) {
    this.lastWinState = winState || null;
    if (winState?.antigravity?.rect && winState.antigravity.rect.width > 100) {
      this.lastAgRect = { ...winState.antigravity.rect };
    }
    return this.evaluate('win_state');
  }

  updatePluginBridge(payload) {
    if (!payload || typeof payload !== 'object') return this.mode;
    this.pluginBridge = {
      alive: Boolean(payload.alive),
      visible: Boolean(payload.visible),
      hiddenByUser: Boolean(payload.hiddenByUser),
      streaming: Boolean(payload.streaming),
      waitingReview: Boolean(payload.waitingReview),
      convId: String(payload.convId || ''),
      updatedAt: Date.now(),
    };
    return this.evaluate('plugin_bridge');
  }

  isPluginBridgeFresh(now = Date.now()) {
    return this.pluginBridge.updatedAt > 0 && (now - this.pluginBridge.updatedAt) < 9000;
  }

  evaluate(reason = 'tick', now = Date.now()) {
    const ws = this.lastWinState;
    const ag = ws?.antigravity || {
      running: false,
      foreground: false,
      visible: false,
      composerVisible: false,
      minimized: false,
      rect: null,
    };
    const bridgeFresh = this.isPluginBridgeFresh(now);
    const composerCatHiddenByUser = bridgeFresh && this.pluginBridge.hiddenByUser;
    // Is the Antigravity composer cat actually visible on screen (foreground OR unoccluded side-by-side)?
    const agComposerOnScreen = Boolean(
      ag.running && !ag.minimized && (
        ag.foreground ||
        (ag.composerVisible !== undefined ? ag.composerVisible : ag.visible)
      )
    );

    const fgProc = String(ws?.foreground?.processName || '').trim().toLowerCase().replace(/\.exe$/i, '');
    const fgBlacklisted = Boolean(fgProc && !ws?.foreground?.isShell && this.dndBlacklist.has(fgProc));

    let nextMode = 'standalone';
    if (this.manualHidden) {
      nextMode = 'hidden_manual';
    } else if (this.autoHideFullscreen && ws?.fullscreenActive) {
      nextMode = 'hidden_fullscreen';
    } else if (fgBlacklisted) {
      nextMode = 'hidden_dnd';
    } else if (!ag.running && !bridgeFresh) {
      nextMode = 'standalone';
    } else if (!this.forceDesktopAlways && agComposerOnScreen && !composerCatHiddenByUser) {
      nextMode = 'docked_in_antigravity';
    } else {
      nextMode = 'desktop_companion';
    }

    if (nextMode !== this.mode) {
      const prevMode = this.mode;
      this.mode = nextMode;
      const emergingFromAg = prevMode === 'docked_in_antigravity' && (nextMode === 'desktop_companion' || nextMode === 'standalone');
      const returningToAg = (prevMode === 'desktop_companion' || prevMode === 'standalone') && nextMode === 'docked_in_antigravity';
      this.bus?.emit('handoff:mode', {
        mode: nextMode,
        prevMode,
        emergingFromAg,
        returningToAg,
        exitRect: this.lastAgRect ? { ...this.lastAgRect } : null,
        agMinimized: Boolean(ag.minimized),
        reason,
        ts: now,
      });
    }
    return this.mode;
  }

  getSnapshot() {
    return {
      mode: this.mode,
      manualHidden: this.manualHidden,
      lastAgRect: this.lastAgRect,
      pluginBridgeFresh: this.isPluginBridgeFresh(),
      agRunning: Boolean(this.lastWinState?.antigravity?.running),
      agForeground: Boolean(this.lastWinState?.antigravity?.foreground),
      agComposerVisible: Boolean(this.lastWinState?.antigravity?.composerVisible),
      agMinimized: Boolean(this.lastWinState?.antigravity?.minimized),
    };
  }
}

module.exports = { HandoffCoordinator };
