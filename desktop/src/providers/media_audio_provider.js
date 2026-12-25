'use strict';

/**
 * Plug-in Provider: Music Beat Groove (WASAPI Real-Time Master Peak)
 *
 * Strictly engineered for non-distracting ambient vibes:
 * - Filters out brief OS/chat notification chimes (requires >= 1.5s sustained audio energy)
 * - Releases cleanly after 2.2s of silence
 * - Caps beat pulses to >= 380ms spacing so head-bobbing stays calm & rhythmic
 * - Stage renderer treats music groove as LOWEST-priority overlay on sit/perch only
 *   (never interrupts walking, petting, feeding, bell alerts, dragging, or napping!)
 */
class MediaAudioProvider {
  constructor(opts = {}) {
    this.id = 'media-audio';
    this.bus = opts.bus;
    this.enabled = opts.enabled !== false;
    this.sustainStartMs = opts.sustainStartMs || 1500;
    this.silenceStopMs = opts.silenceStopMs || 2200;
    this.minPeakThreshold = opts.minPeakThreshold || 0.022;
    this.minBeatIntervalMs = opts.minBeatIntervalMs || 380;

    this.active = false;
    this.soundSince = 0;
    this.lastSoundAt = 0;
    this.ema = 0.04;
    this.lastBeatAt = 0;
    this.silenceTimer = null;
    this._onAudio = this._handleAudioSample.bind(this);
  }

  start() {
    this.bus?.on('win:audio', this._onAudio);
    if (!this.silenceTimer) {
      this.silenceTimer = setInterval(() => this._checkSilence(), 700);
    }
  }

  stop() {
    this.bus?.off('win:audio', this._onAudio);
    if (this.silenceTimer) {
      clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
    this._setInactive();
  }

  updateSettings(patch = {}) {
    if (patch.musicGrooveEnabled !== undefined) {
      this.enabled = Boolean(patch.musicGrooveEnabled);
      if (!this.enabled) this._setInactive();
    }
  }

  _setInactive() {
    this.soundSince = 0;
    if (this.active) {
      this.active = false;
      this.bus?.emitSignal(this.id, 'music_state', { active: false, energy: 0 });
    }
  }

  _checkSilence(now = Date.now()) {
    if (!this.enabled) {
      this._setInactive();
      return;
    }
    if (this.active && this.lastSoundAt > 0 && (now - this.lastSoundAt) >= this.silenceStopMs) {
      this._setInactive();
    } else if (!this.active && this.soundSince > 0 && (now - this.lastSoundAt) >= 900) {
      this.soundSince = 0;
    }
  }

  _handleAudioSample(sample) {
    if (!this.enabled || !sample) return;
    const now = Number(sample.ts) || Date.now();
    const peak = Math.max(0, Math.min(1, Number(sample.peak) || 0));

    if (peak >= this.minPeakThreshold) {
      this.lastSoundAt = now;
      if (!this.soundSince) this.soundSince = now;

      // Update slow exponential moving average for adaptive beat detection across quiet/loud tracks
      this.ema = this.ema * 0.84 + peak * 0.16;

      if (!this.active && (now - this.soundSince) >= this.sustainStartMs) {
        this.active = true;
        this.bus?.emitSignal(this.id, 'music_state', { active: true, energy: peak });
      }

      if (this.active && (now - this.lastBeatAt) >= this.minBeatIntervalMs) {
        const beatThreshold = Math.max(0.05, this.ema * 1.18);
        if (peak >= beatThreshold) {
          this.lastBeatAt = now;
          const intensity = Math.max(0.25, Math.min(1, (peak - this.ema * 0.7) * 2.2));
          this.bus?.emitSignal(this.id, 'music_beat', { peak, intensity });
        }
      }
    } else {
      this._checkSilence(now);
    }
  }
}

module.exports = { MediaAudioProvider };
