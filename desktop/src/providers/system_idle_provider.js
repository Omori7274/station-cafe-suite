'use strict';

/**
 * Plug-in Provider: System Idle, Synchronized Focus Break Timer & Late-Night Care
 *
 * - Detects prolonged inactivity (default 5 min) -> cozy nap; wakes on return
 * - Synchronizes focus break timer with Antigravity coffee cup timer (unified single-cat continuity!)
 * - Gentle late-night care egg between 01:00-04:59 (max once per night after 20 min active work)
 */
class SystemIdleProvider {
  constructor(opts = {}) {
    this.id = 'system-idle';
    this.bus = opts.bus;
    this.idleSleepMs = (opts.idleSleepMinutes || 5) * 60_000;
    this.breakEnabled = opts.breakEnabled !== false;
    this.breakIntervalMs = (opts.breakMinutes || 45) * 60_000;
    this.lateNightCareEnabled = opts.lateNightCareEnabled !== false;
    this.lateNightThresholdMs = (opts.lateNightMinutes || 20) * 60_000;
    this.restResetMs = 3 * 60_000;
    this.getNow = opts.getNow || (() => new Date());

    this.isIdle = false;
    this.activeWorkStartAt = this.getNow().getTime();
    this.lastBreakNotifiedAt = 0;
    this.externalFocusTimer = null; // { active, startedAt, durationMs, ended, syncedAt }
    this.quickTimer = null;         // { active, startedAt, durationMs, endsAt, minutes, label }
    this._quickInterval = null;
    this.lastLateNightDateKey = '';
    this._onWinState = this._handleWinState.bind(this);
  }

  start() {
    this.bus?.on('win:state', this._onWinState);
  }

  stop() {
    this.bus?.off('win:state', this._onWinState);
    if (this._quickInterval) {
      clearInterval(this._quickInterval);
      this._quickInterval = null;
    }
  }

  updateSettings(patch = {}) {
    if (patch.idleSleepMinutes !== undefined) {
      this.idleSleepMs = Math.max(1, Math.min(60, Number(patch.idleSleepMinutes) || 5)) * 60_000;
    }
    if (patch.breakEnabled !== undefined) {
      this.breakEnabled = Boolean(patch.breakEnabled);
    }
    if (patch.breakMinutes !== undefined) {
      this.breakIntervalMs = Math.max(15, Math.min(120, Number(patch.breakMinutes) || 45)) * 60_000;
      this.activeWorkStartAt = this.getNow().getTime();
    }
    if (patch.lateNightCareEnabled !== undefined) {
      this.lateNightCareEnabled = Boolean(patch.lateNightCareEnabled);
    }
  }

  syncExternalFocusTimer(ft) {
    if (!ft || typeof ft !== 'object') return;
    const now = this.getNow().getTime();
    if (ft.active && Number(ft.startedAt) > 0 && Number(ft.durationMs) > 0) {
      const prevStart = this.externalFocusTimer?.startedAt || 0;
      const prevEnded = Boolean(this.externalFocusTimer?.ended);
      const nextEnded = Boolean(ft.ended);
      this.externalFocusTimer = {
        active: true,
        startedAt: Number(ft.startedAt),
        durationMs: Number(ft.durationMs),
        ended: nextEnded,
        syncedAt: now,
      };
      // Align local continuous work start to coffee cup start so countdown is seamless across handoff!
      if (Math.abs(prevStart - Number(ft.startedAt)) > 2000) {
        this.activeWorkStartAt = Number(ft.startedAt);
        this.lastBreakNotifiedAt = 0;
      }
      // Edge-trigger break reminder the moment Antigravity's coffee cup cools down!
      if (!prevEnded && nextEnded && this.breakEnabled && (now - this.lastBreakNotifiedAt) > 60_000) {
        this.lastBreakNotifiedAt = now;
        this.bus?.emitSignal(this.id, 'break_reminder', {
          minutes: Math.round(Number(ft.durationMs) / 60_000),
          fromAntigravity: true,
        });
      }
    } else if (ft.active === false) {
      this.externalFocusTimer = null;
    }
  }

  startQuickTimer(minutes, label = '', now = this.getNow().getTime()) {
    const mins = Math.max(0.05, Math.min(480, Number(minutes) || 5));
    const durationMs = Math.round(mins * 60_000);
    const cleanLabel = String(label || '').trim().slice(0, 28);
    this.quickTimer = {
      active: true,
      startedAt: now,
      durationMs,
      endsAt: now + durationMs,
      minutes: mins,
      label: cleanLabel,
    };
    if (this._quickInterval) clearInterval(this._quickInterval);
    this._quickInterval = setInterval(() => this.checkQuickTimer(), 1000);
    if (typeof this._quickInterval.unref === 'function') this._quickInterval.unref();
    return this.getQuickTimerSnapshot(now);
  }

  cancelQuickTimer() {
    this.quickTimer = null;
    if (this._quickInterval) {
      clearInterval(this._quickInterval);
      this._quickInterval = null;
    }
  }

  getQuickTimerSnapshot(now = this.getNow().getTime()) {
    if (!this.quickTimer || !this.quickTimer.active) {
      return { active: false, durationMs: 0, remainingMs: 0, endsAt: 0, minutes: 0, label: '' };
    }
    return {
      active: true,
      durationMs: this.quickTimer.durationMs,
      remainingMs: Math.max(0, this.quickTimer.endsAt - now),
      endsAt: this.quickTimer.endsAt,
      minutes: this.quickTimer.minutes,
      label: this.quickTimer.label,
    };
  }

  checkQuickTimer(now = this.getNow().getTime()) {
    if (!this.quickTimer || !this.quickTimer.active) return false;
    if (now < this.quickTimer.endsAt) return false;
    const qt = this.quickTimer;
    this.cancelQuickTimer();
    const minStr = Number.isInteger(qt.minutes) ? `${qt.minutes}` : qt.minutes.toFixed(1);
    const preview = qt.label ? `⏰ ${qt.label}` : `⏰ ${minStr} 分钟倒计时到点啦`;
    this.bus?.emitSignal(this.id, 'notify', {
      kind: 'done',
      badge: 'timer',
      title: qt.label || '站长报时',
      preview,
      focusAction: '',
    });
    return true;
  }

  getFocusTimerSnapshot() {
    const now = this.getNow().getTime();
    const durationMs = this.externalFocusTimer?.durationMs || this.breakIntervalMs;
    const startedAt = this.externalFocusTimer?.startedAt || this.activeWorkStartAt;
    const remainingMs = Math.max(0, startedAt + durationMs - now);
    return {
      active: Boolean(this.breakEnabled),
      startedAt,
      durationMs,
      remainingMs,
    };
  }

  resetBreakTimer(now = this.getNow().getTime()) {
    this.activeWorkStartAt = now;
    this.lastBreakNotifiedAt = 0;
    this.externalFocusTimer = null;
  }

  _handleWinState(ws) {
    if (!ws || typeof ws !== 'object') return;
    const nowDate = this.getNow();
    const now = nowDate.getTime();
    this.checkQuickTimer(now);
    const idleMs = Number(ws.idleMs) || 0;

    if (!this.isIdle && idleMs >= this.idleSleepMs) {
      this.isIdle = true;
      this.bus?.emitSignal(this.id, 'user_idle', { idleMs });
    } else if (this.isIdle && idleMs < 2000) {
      this.isIdle = false;
      this.bus?.emitSignal(this.id, 'user_active', { idleMs });
    }

    if (idleMs >= this.restResetMs) {
      this.activeWorkStartAt = now;
      return;
    }

    const effDuration = (this.externalFocusTimer?.active && this.externalFocusTimer.durationMs > 0)
      ? this.externalFocusTimer.durationMs
      : this.breakIntervalMs;
    const effStart = (this.externalFocusTimer?.active && this.externalFocusTimer.startedAt > 0)
      ? this.externalFocusTimer.startedAt
      : this.activeWorkStartAt;

    if (this.breakEnabled && !ws.fullscreenActive) {
      const workedMs = now - effStart;
      if (workedMs >= effDuration && (now - this.lastBreakNotifiedAt) >= effDuration) {
        this.lastBreakNotifiedAt = now;
        this.activeWorkStartAt = now;
        if (this.externalFocusTimer) this.externalFocusTimer.ended = true;
        this.bus?.emitSignal(this.id, 'break_reminder', {
          minutes: Math.round(effDuration / 60_000),
        });
      }
    }

    // Gentle late-night care egg: 01:00 ~ 04:59, max once per night after >= 20 min active work
    if (this.lateNightCareEnabled && !ws.fullscreenActive) {
      const hour = nowDate.getHours();
      if (hour >= 1 && hour < 5) {
        const dateKey = `${nowDate.getFullYear()}-${nowDate.getMonth() + 1}-${nowDate.getDate()}`;
        const activeMs = now - this.activeWorkStartAt;
        if (this.lastLateNightDateKey !== dateKey && activeMs >= this.lateNightThresholdMs) {
          this.lastLateNightDateKey = dateKey;
          this.bus?.emitSignal(this.id, 'late_night_care', { hour });
        }
      }
    }
  }
}

module.exports = { SystemIdleProvider };
