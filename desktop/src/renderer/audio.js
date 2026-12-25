(function attachStationAudio(globalScope) {
  'use strict';

  let audioCtx = null;

  function playStationBell(kind, settings) {
    if (!settings || !settings.bellSound || settings.bellVolume === 'mute') return;
    if (settings.muteUntil && Date.now() < settings.muteUntil) return;
    const volMul = settings.bellVolume === 'soft' ? 0.42 : 1.0;
    try {
      const AC = globalScope.AudioContext || globalScope.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') void audioCtx.resume();
      const t0 = audioCtx.currentTime + 0.02;
      const notes = kind === 'approval'
        ? [[880, 0, 0.28, 0.075], [1174.66, 0.14, 0.34, 0.08], [880, 0.34, 0.3, 0.065]]
        : kind === 'celebrate'
          ? [[783.99, 0, 0.25, 0.06], [1046.5, 0.11, 0.35, 0.07], [1318.5, 0.22, 0.48, 0.065]]
          : [[1046.5, 0, 0.38, 0.07], [1318.5, 0.12, 0.55, 0.065]];

      for (const [freq, off, dur, peak] of notes) {
        const osc = audioCtx.createOscillator();
        const over = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        over.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t0 + off);
        over.frequency.setValueAtTime(freq * 2.01, t0 + off);
        gain.gain.setValueAtTime(0.0001, t0 + off);
        gain.gain.linearRampToValueAtTime(peak * volMul, t0 + off + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + off + dur);
        osc.connect(gain);
        over.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0 + off);
        over.start(t0 + off);
        osc.stop(t0 + off + dur + 0.02);
        over.stop(t0 + off + dur + 0.02);
      }
    } catch {}
  }

  globalScope.StationAudio = { playStationBell };
})(typeof window !== 'undefined' ? window : globalThis);
