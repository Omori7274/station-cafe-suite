'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SETTINGS_DIR = path.join(os.homedir(), '.gemini', 'station-cafe-desktop');
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json');

const DEFAULT_SETTINGS = {
  bellSound: true,
  bellVolume: 'normal',        // 'soft' | 'normal' | 'mute'
  muteUntil: 0,                // epoch ms for temporary DND (e.g. 1-hour meeting mute)
  dndBlacklist: [],            // lowercase process names (e.g. 'powerpnt', 'obs64') auto-hiding cat when foreground
  autoHideFullscreen: true,
  forceDesktopAlways: false,
  stayInPlace: false,          // keep cat stationary (in-place actions only; no autonomous walk/run)
  facingLock: 'auto',          // 'auto' | 'left' | 'right' (resting facing; directional actions turn freely)
  timerDisplayMode: 'always',  // 'always' | 'hover' (live quick-timer pill beside cat vs hover-only)
  followActiveDisplay: true,   // multi-monitor adaptive switching
  musicGrooveEnabled: true,    // gentle WASAPI beat groove (lowest priority)
  lateNightCareEnabled: true,  // gentle 01:00-04:59 once-per-night care
  dayNightMode: 'auto',        // 'auto' | 'night' | 'day'
  scale: 1.5,                  // 1.5 | 2.0
  breakEnabled: true,
  breakMinutes: 45,
  idleSleepMinutes: 5,
  launchAtLogin: false,
  launchWithAntigravity: true, // auto-launch StationCafeCat.exe when Antigravity starts (stays alive independently on close)
  // Persisted dock pose & relative position across restarts
  dockSurface: 'taskbar',      // 'taskbar' | 'shelf' | 'peek_left' | 'peek_right'
  dockXRatio: 0.86,            // 0.05 .. 0.95 along workArea width
  dockPeekYRatio: 0.62,        // 0.12 .. 0.88 along workArea height (side peek)
  dockShelfYRatio: 0.45,       // 0.14 .. 0.86 along workArea height (floating wooden shelf)
};

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeProcessName(name) {
  return String(name || '').trim().toLowerCase().replace(/\.exe$/i, '');
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = (src.dayNightMode === 'night' || src.dayNightMode === 'day') ? src.dayNightMode : 'auto';
  const facingLock = (src.facingLock === 'left' || src.facingLock === 'right') ? src.facingLock : 'auto';
  const timerDisplayMode = src.timerDisplayMode === 'hover' ? 'hover' : 'always';
  const scale = Number(src.scale) >= 1.85 ? 2.0 : 1.5;
  const bellVol = (src.bellVolume === 'soft' || src.bellVolume === 'mute' || src.bellVolume === 'normal')
    ? src.bellVolume
    : (src.bellSound === false ? 'mute' : DEFAULT_SETTINGS.bellVolume);
  const bellSound = bellVol !== 'mute';
  const muteUntil = Math.max(0, Number(src.muteUntil) || 0);
  const dndSet = new Set();
  for (const item of Array.isArray(src.dndBlacklist) ? src.dndBlacklist : []) {
    const norm = normalizeProcessName(item);
    if (norm && norm.length <= 64) dndSet.add(norm);
  }
  const dndBlacklist = [...dndSet];
  const dockSurface = (src.dockSurface === 'peek_left' || src.dockSurface === 'peek_right' || src.dockSurface === 'shelf')
    ? src.dockSurface
    : 'taskbar';
  const dockXRatio = Math.round(clampNum(src.dockXRatio, 0.05, 0.95, DEFAULT_SETTINGS.dockXRatio) * 1000) / 1000;
  const dockPeekYRatio = Math.round(clampNum(src.dockPeekYRatio, 0.12, 0.88, DEFAULT_SETTINGS.dockPeekYRatio) * 1000) / 1000;
  const dockShelfYRatio = Math.round(clampNum(src.dockShelfYRatio, 0.14, 0.86, DEFAULT_SETTINGS.dockShelfYRatio) * 1000) / 1000;

  return {
    bellSound,
    bellVolume: bellVol,
    muteUntil,
    dndBlacklist,
    autoHideFullscreen: src.autoHideFullscreen === undefined ? DEFAULT_SETTINGS.autoHideFullscreen : Boolean(src.autoHideFullscreen),
    forceDesktopAlways: Boolean(src.forceDesktopAlways),
    stayInPlace: Boolean(src.stayInPlace),
    facingLock,
    timerDisplayMode,
    followActiveDisplay: src.followActiveDisplay === undefined ? DEFAULT_SETTINGS.followActiveDisplay : Boolean(src.followActiveDisplay),
    musicGrooveEnabled: src.musicGrooveEnabled === undefined ? DEFAULT_SETTINGS.musicGrooveEnabled : Boolean(src.musicGrooveEnabled),
    lateNightCareEnabled: src.lateNightCareEnabled === undefined ? DEFAULT_SETTINGS.lateNightCareEnabled : Boolean(src.lateNightCareEnabled),
    dayNightMode: mode,
    scale,
    breakEnabled: src.breakEnabled === undefined ? DEFAULT_SETTINGS.breakEnabled : Boolean(src.breakEnabled),
    breakMinutes: Math.max(15, Math.min(120, Math.round(Number(src.breakMinutes) || DEFAULT_SETTINGS.breakMinutes))),
    idleSleepMinutes: Math.max(1, Math.min(60, Math.round(Number(src.idleSleepMinutes) || DEFAULT_SETTINGS.idleSleepMinutes))),
    launchAtLogin: Boolean(src.launchAtLogin),
    launchWithAntigravity: src.launchWithAntigravity === undefined ? DEFAULT_SETTINGS.launchWithAntigravity : Boolean(src.launchWithAntigravity),
    dockSurface,
    dockXRatio,
    dockPeekYRatio,
    dockShelfYRatio,
  };
}

function loadSettings(filePath = SETTINGS_FILE) {
  try {
    if (fs.existsSync(filePath)) {
      return normalizeSettings(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    }
  } catch {}
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(settings, filePath = SETTINGS_FILE) {
  const norm = normalizeSettings(settings);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(norm, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {}
  return norm;
}

module.exports = {
  DEFAULT_SETTINGS,
  SETTINGS_DIR,
  SETTINGS_FILE,
  normalizeProcessName,
  normalizeSettings,
  loadSettings,
  saveSettings,
};
