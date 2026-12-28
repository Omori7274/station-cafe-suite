'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, Tray, clipboard, ipcMain, nativeImage, powerMonitor, screen, shell } = require('electron');

const { DesktopEventBus } = require('../core/event_bus');
const { HandoffCoordinator } = require('../core/handoff_coordinator');
const { WinBridgeClient } = require('../bridge/win_bridge_client');
const { LocalEventServer } = require('../api/event_server');
const { ProviderRegistry } = require('../providers/registry');
const { AntigravityProvider } = require('../providers/antigravity_provider');
const { SystemIdleProvider } = require('../providers/system_idle_provider');
const { MediaAudioProvider } = require('../providers/media_audio_provider');
const { FileDropProvider, resolveDynamicSlot5 } = require('../providers/file_drop_provider');
const { SETTINGS_DIR, loadSettings, saveSettings, normalizeProcessName } = require('./settings_store');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SPRITES_PATH = path.join(ROOT_DIR, 'assets', 'desktop_sprites_bundle.json');
const TRAY_ICON_PATH = path.join(ROOT_DIR, 'assets', 'tray_icon.png');
const APP_ICON_PATH = path.join(ROOT_DIR, 'assets', 'icon.ico');
const RENDERER_HTML = path.join(ROOT_DIR, 'src', 'renderer', 'index.html');
const TIMER_PROMPT_HTML = path.join(ROOT_DIR, 'src', 'renderer', 'timer_prompt.html');
const LOG_FILE = path.join(SETTINGS_DIR, 'desktop.log');
const LAUNCHER_FILE = path.join(SETTINGS_DIR, 'launcher.json');
const MAX_LOG_BYTES = 200 * 1024;

function writeLauncherManifest() {
  try {
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    let prevExe = '';
    try {
      if (fs.existsSync(LAUNCHER_FILE)) {
        const old = JSON.parse(fs.readFileSync(LAUNCHER_FILE, 'utf8'));
        if (old && typeof old.exePath === 'string' && fs.existsSync(old.exePath)) prevExe = old.exePath;
      }
    } catch {}
    const exePath = app.isPackaged ? process.execPath : prevExe;
    const payload = {
      version: 1,
      exePath,
      devRootDir: app.isPackaged ? '' : ROOT_DIR,
      launchWithAntigravity: Boolean(settings.launchWithAntigravity),
      updatedAt: Date.now(),
    };
    const tmp = `${LAUNCHER_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, LAUNCHER_FILE);
  } catch {}
}

let rendererCrashTimestamps = [];
let rendererRecoveryCount = 0;

function appendDesktopLog(level, message, err = null) {
  try {
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    const ts = new Date().toISOString();
    const detail = err ? `\n${err.stack || err.message || String(err)}` : '';
    const line = `[${ts}] [${level}] ${message}${detail}\n`;
    try {
      if (fs.existsSync(LOG_FILE)) {
        const st = fs.statSync(LOG_FILE);
        if (st.size > MAX_LOG_BYTES) {
          const buf = fs.readFileSync(LOG_FILE);
          fs.writeFileSync(LOG_FILE, buf.subarray(Math.max(0, buf.length - Math.floor(MAX_LOG_BYTES / 2))));
        }
      }
    } catch {}
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch {}
}

process.on('uncaughtException', (err) => {
  appendDesktopLog('ERROR', 'uncaughtException in main process', err);
});

process.on('unhandledRejection', (reason) => {
  appendDesktopLog('ERROR', 'unhandledRejection in main process', reason instanceof Error ? reason : new Error(String(reason)));
});

app.on('child-process-gone', (_ev, details) => {
  appendDesktopLog('WARN', `child-process-gone type=${details?.type || '?'} reason=${details?.reason || '?'} exitCode=${details?.exitCode ?? '?'}`);
});

if (process.platform === 'win32') {
  app.setAppUserModelId('com.stationcafe.cat.desktop');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let settings = loadSettings();
const bus = new DesktopEventBus();
const handoff = new HandoffCoordinator({
  bus,
  autoHideFullscreen: settings.autoHideFullscreen,
  forceDesktopAlways: settings.forceDesktopAlways,
  dndBlacklist: settings.dndBlacklist,
});
const winBridge = new WinBridgeClient({ excludePid: process.pid, pollIntervalMs: 140 });
const providers = new ProviderRegistry(bus);

const agProvider = new AntigravityProvider({ bus });
const idleProvider = new SystemIdleProvider({
  bus,
  idleSleepMinutes: settings.idleSleepMinutes,
  breakEnabled: settings.breakEnabled,
  breakMinutes: settings.breakMinutes,
  lateNightCareEnabled: settings.lateNightCareEnabled,
});
const mediaProvider = new MediaAudioProvider({
  bus,
  enabled: settings.musicGrooveEnabled,
});
const fileDropProvider = new FileDropProvider({
  bus,
  clipboard,
  nativeImage,
  setClipboardFiles: (paths, mode) => winBridge.setClipboardFiles(paths, mode),
  focusAntigravity: () => winBridge.focusAntigravity(),
});

providers.register(agProvider);
providers.register(idleProvider);
providers.register(mediaProvider);
providers.register(fileDropProvider);

let eventServer = null;
let overlayWin = null;
let tray = null;
let spritesBundle = null;
let hitRegions = [];
let dragActive = false;
let holdingFishActive = false;
let altKeyDown = false;
let altGhostActive = false;
let lastDropZoneKey = '';
let timerPromptWin = null;
let hideOverlayTimer = null;
let resyncClickTimer = null;
let carryDragOutActive = false;
let carryDragOutEndedAt = 0;
let menuOpen = false;
let currentlyIgnoringMouse = true;
let cursorTimer = null;
let lastCursorSent = { x: -9999, y: -9999 };
let lastDipWinRects = [];
let activeDisplayId = null;
let lastDisplaySwitchAt = 0;
let lastWinBounds = { x: 0, y: 0, width: 1920, height: 1080 };
let lastWorkArea = { x: 0, y: 0, width: 1920, height: 1040 };
let lastExternalForegroundProc = '';
let isQuitting = false;

function isHiddenHandoffMode(mode) {
  return mode === 'docked_in_antigravity'
    || mode === 'hidden_fullscreen'
    || mode === 'hidden_dnd'
    || mode === 'hidden_manual';
}

// Shared state continuity between Antigravity composer cat & Windows desktop cat
const sharedCatState = {
  pretendSleep: false,
  sleepRevision: 0,
  lastPluginSleep: null,
  focusResetAt: 0,
};

function loadSpritesBundle() {
  if (!spritesBundle) {
    spritesBundle = JSON.parse(fs.readFileSync(SPRITES_PATH, 'utf8'));
  }
  return spritesBundle;
}

function getActiveDisplay() {
  const all = screen.getAllDisplays();
  if (activeDisplayId != null) {
    const found = all.find((d) => d.id === activeDisplayId);
    if (found) return found;
  }
  const primary = screen.getPrimaryDisplay();
  activeDisplayId = primary.id;
  return primary;
}

function getDisplayMetrics(dispOpt = null) {
  const disp = dispOpt || getActiveDisplay();
  const b = disp.bounds;
  const wa = disp.workArea;
  // Keep overlay cleanly shorter than full monitor height (workArea + 10px over top of taskbar)
  // so Windows 11 DWM & GPU overlays (e.g. NVIDIA) never treat it as a borderless-fullscreen surface.
  const overlayH = (wa.y === b.y && wa.height < b.height)
    ? Math.min(b.height - 2, wa.height + 10)
    : Math.max(200, b.height - 2);
  lastWinBounds = {
    x: b.x,
    y: b.y,
    width: b.width,
    height: overlayH,
  };
  lastWorkArea = { ...wa };
  return {
    id: disp.id,
    bounds: lastWinBounds,
    workArea: lastWorkArea,
    scaleFactor: disp.scaleFactor || 1,
    taskbarY: lastWorkArea.y + lastWorkArea.height - lastWinBounds.y,
    workLeft: lastWorkArea.x - lastWinBounds.x,
    workTop: lastWorkArea.y - lastWinBounds.y,
    workRight: lastWorkArea.x + lastWorkArea.width - lastWinBounds.x,
    workBottom: lastWorkArea.y + lastWorkArea.height - lastWinBounds.y,
  };
}

function getOverlayHwndString() {
  if (!overlayWin || overlayWin.isDestroyed()) return '';
  try {
    const buf = overlayWin.getNativeWindowHandle();
    if (!buf || buf.length < 4) return '';
    return (buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))).toString();
  } catch {
    return '';
  }
}

function hardenOverlayWin() {
  const hwnd = getOverlayHwndString();
  if (!hwnd) return Promise.resolve(false);
  return winBridge.hardenOverlayWindow(hwnd);
}

function resyncOverlayInteraction() {
  if (!overlayWin || overlayWin.isDestroyed() || isHiddenHandoffMode(handoff.mode)) return;
  try {
    // Bounce ignore-mouse state once so Electron's C++ cache always re-writes Win32 WS_EX_TRANSPARENT cleanly
    overlayWin.setIgnoreMouseEvents(true);
  } catch {}
  currentlyIgnoringMouse = null;
  updateClickThrough();
}

function syncOverlayWindowVisibility(info = null) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  if (hideOverlayTimer) {
    clearTimeout(hideOverlayTimer);
    hideOverlayTimer = null;
  }
  if (resyncClickTimer) {
    clearTimeout(resyncClickTimer);
    resyncClickTimer = null;
  }
  const hidden = isHiddenHandoffMode(handoff.mode);
  if (hidden) {
    dragActive = false;
    menuOpen = false;
    holdingFishActive = false;
    const delayMs = info?.returningToAg ? 460 : 0;
    if (delayMs > 0) {
      hideOverlayTimer = setTimeout(() => {
        hideOverlayTimer = null;
        if (overlayWin && !overlayWin.isDestroyed() && isHiddenHandoffMode(handoff.mode)) {
          try { overlayWin.hide(); } catch {}
        }
      }, delayMs);
    } else {
      try { overlayWin.hide(); } catch {}
    }
    return;
  }

  dragActive = false;
  menuOpen = false;
  holdingFishActive = false;
  carryDragOutActive = false;
  lastDropZoneKey = '';
  if (!overlayWin.isVisible()) {
    try {
      const nm = getDisplayMetrics();
      overlayWin.setBounds(nm.bounds, false);
    } catch {}
    try { overlayWin.showInactive(); } catch {}
    try { overlayWin.setAlwaysOnTop(true, 'screen-saver'); } catch {}
  }
  void hardenOverlayWin().then(() => {
    resyncOverlayInteraction();
  });
  resyncClickTimer = setTimeout(() => {
    resyncClickTimer = null;
    void hardenOverlayWin().then(() => {
      resyncOverlayInteraction();
    });
  }, 240);
}

function switchToDisplayIfNeeded(targetDisp, force = false) {
  if (!targetDisp || !overlayWin || overlayWin.isDestroyed()) return false;
  if (!force && !settings.followActiveDisplay) return false;
  if (targetDisp.id === activeDisplayId) return false;
  const now = Date.now();
  if (!force && now - lastDisplaySwitchAt < 900) return false;
  lastDisplaySwitchAt = now;
  activeDisplayId = targetDisp.id;
  const m = getDisplayMetrics(targetDisp);
  try {
    overlayWin.setBounds(m.bounds, false);
  } catch {}
  hardenOverlayWin();
  sendToRenderer('desktop:environment', {
    display: m,
    perchWindows: lastDipWinRects,
    displaySwitched: true,
  });
  return true;
}

function physRectToLocalDip(physRect) {
  if (!physRect || typeof physRect !== 'object') return null;
  const x = Math.round(Number(physRect.left) || 0);
  const y = Math.round(Number(physRect.top) || 0);
  const w = Math.round(Number(physRect.width) || ((Number(physRect.right) || 0) - x));
  const h = Math.round(Number(physRect.height) || ((Number(physRect.bottom) || 0) - y));
  if (w <= 0 || h <= 0) return null;
  try {
    const dip = screen.screenToDipRect(overlayWin || null, { x, y, width: w, height: h });
    return {
      left: dip.x - lastWinBounds.x,
      top: dip.y - lastWinBounds.y,
      right: dip.x + dip.width - lastWinBounds.x,
      bottom: dip.y + dip.height - lastWinBounds.y,
      width: dip.width,
      height: dip.height,
    };
  } catch {
    const sf = getActiveDisplay().scaleFactor || 1;
    return {
      left: Math.round(x / sf) - lastWinBounds.x,
      top: Math.round(y / sf) - lastWinBounds.y,
      right: Math.round((x + w) / sf) - lastWinBounds.x,
      bottom: Math.round((y + h) / sf) - lastWinBounds.y,
      width: Math.round(w / sf),
      height: Math.round(h / sf),
    };
  }
}

function physRectToDipGlobal(physRect) {
  if (!physRect || typeof physRect !== 'object') return null;
  const x = Math.round(Number(physRect.left) || 0);
  const y = Math.round(Number(physRect.top) || 0);
  const w = Math.round(Number(physRect.width) || ((Number(physRect.right) || 0) - x));
  const h = Math.round(Number(physRect.height) || ((Number(physRect.bottom) || 0) - y));
  if (w <= 0 || h <= 0) return null;
  try {
    return screen.screenToDipRect(overlayWin || null, { x, y, width: w, height: h });
  } catch {
    return null;
  }
}

function localDipRectToPhys(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const x = Math.round((Number(rect.left) || 0) + lastWinBounds.x);
  const y = Math.round((Number(rect.top) || 0) + lastWinBounds.y);
  const w = Math.max(1, Math.round((Number(rect.right) || 0) - (Number(rect.left) || 0)));
  const h = Math.max(1, Math.round((Number(rect.bottom) || 0) - (Number(rect.top) || 0)));
  try {
    const p = screen.dipToScreenRect(overlayWin || null, { x, y, width: w, height: h });
    return { left: p.x, top: p.y, right: p.x + p.width, bottom: p.y + p.height };
  } catch {
    const sf = getActiveDisplay().scaleFactor || 1;
    return {
      left: Math.round(x * sf),
      top: Math.round(y * sf),
      right: Math.round((x + w) * sf),
      bottom: Math.round((y + h) * sf),
    };
  }
}

function physPointToLocalDip(px, py) {
  try {
    const d = screen.screenToDipPoint({ x: Math.round(px), y: Math.round(py) });
    return { x: d.x - lastWinBounds.x, y: d.y - lastWinBounds.y };
  } catch {
    const sf = getActiveDisplay().scaleFactor || 1;
    return {
      x: Math.round(px / sf) - lastWinBounds.x,
      y: Math.round(py / sf) - lastWinBounds.y,
    };
  }
}

function sendToRenderer(channel, data) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  try {
    overlayWin.webContents.send(channel, data);
  } catch {}
}

function updateClickThrough(forceIgnore = null) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const hiddenMode = isHiddenHandoffMode(handoff.mode);
  if (hiddenMode && !dragActive) {
    if (!currentlyIgnoringMouse) {
      currentlyIgnoringMouse = true;
      overlayWin.setIgnoreMouseEvents(true);
    }
    return;
  }

  let shouldIgnore = true;
  if (forceIgnore !== null) {
    shouldIgnore = Boolean(forceIgnore);
  } else if (altKeyDown && !dragActive && !menuOpen && !holdingFishActive) {
    // Hold Alt -> instant click-through pass-through so user can click buttons/text behind the cat
    shouldIgnore = true;
  } else if (dragActive || menuOpen || holdingFishActive) {
    shouldIgnore = false;
  } else {
    const pt = screen.getCursorScreenPoint();
    const lx = pt.x - lastWinBounds.x;
    const ly = pt.y - lastWinBounds.y;
    for (const r of hitRegions) {
      if (lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom) {
        shouldIgnore = false;
        break;
      }
    }
  }

  if (shouldIgnore !== currentlyIgnoringMouse) {
    currentlyIgnoringMouse = shouldIgnore;
    overlayWin.setIgnoreMouseEvents(shouldIgnore);
  }
}

function syncAltGhostState(lxOpt = null, lyOpt = null) {
  let nearHit = false;
  if (altKeyDown && !dragActive && !menuOpen && !holdingFishActive && !isHiddenHandoffMode(handoff.mode)) {
    let lx = lxOpt;
    let ly = lyOpt;
    if (lx == null || ly == null) {
      const pt = screen.getCursorScreenPoint();
      lx = pt.x - lastWinBounds.x;
      ly = pt.y - lastWinBounds.y;
    }
    const pad = 140;
    for (const r of hitRegions) {
      if (lx >= r.left - pad && lx <= r.right + pad && ly >= r.top - pad && ly <= r.bottom + pad) {
        nearHit = true;
        break;
      }
    }
  }
  if (nearHit !== altGhostActive) {
    altGhostActive = nearHit;
    bus.sendStageCommand('alt_ghost', { active: altGhostActive });
  }
}

function startCursorTracker() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const hiddenMode = isHiddenHandoffMode(handoff.mode);
    if (hiddenMode && !dragActive) {
      updateClickThrough(true);
      return;
    }

    const pt = screen.getCursorScreenPoint();
    // Multi-monitor drag-across: switch overlay display cleanly when dragging cat to another monitor!
    if (dragActive && settings.followActiveDisplay) {
      const nearest = screen.getDisplayNearestPoint(pt);
      if (nearest && nearest.id !== activeDisplayId) {
        switchToDisplayIfNeeded(nearest, true);
      }
    }

    const lx = pt.x - lastWinBounds.x;
    const ly = pt.y - lastWinBounds.y;
    updateClickThrough();
    syncAltGhostState(lx, ly);

    if (Math.abs(lx - lastCursorSent.x) >= 1 || Math.abs(ly - lastCursorSent.y) >= 1) {
      lastCursorSent = { x: lx, y: ly };
      sendToRenderer('desktop:cursor', { x: lx, y: ly });
    }
  }, 33);
}

function applySettingsPatch(patch) {
  settings = saveSettings({ ...settings, ...patch });
  handoff.updateSettings({
    autoHideFullscreen: settings.autoHideFullscreen,
    forceDesktopAlways: settings.forceDesktopAlways,
    dndBlacklist: settings.dndBlacklist,
  });
  providers.broadcastSettings(settings);
  if (patch.musicGrooveEnabled !== undefined) {
    void winBridge.setAudioMonitor(Boolean(settings.musicGrooveEnabled));
  }
  if (patch.followActiveDisplay === false) {
    switchToDisplayIfNeeded(screen.getPrimaryDisplay(), true);
  }
  if (patch.launchAtLogin !== undefined && process.platform === 'win32') {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(settings.launchAtLogin),
        path: process.execPath,
        args: app.isPackaged ? [] : [ROOT_DIR],
      });
    } catch {}
  }
  if (patch.launchWithAntigravity !== undefined) {
    writeLauncherManifest();
  }
  bus.sendStageCommand('settings', { settings });
  rebuildTrayMenu();
}

function createOverlayWindow() {
  const m = getDisplayMetrics(screen.getPrimaryDisplay());
  overlayWin = new BrowserWindow({
    x: m.bounds.x,
    y: m.bounds.y,
    width: m.bounds.width,
    height: m.bounds.height,
    title: '',
    icon: fs.existsSync(APP_ICON_PATH) ? APP_ICON_PATH : undefined,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  overlayWin.removeMenu();
  overlayWin.setMenuBarVisibility(false);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  overlayWin.setIgnoreMouseEvents(true);
  currentlyIgnoringMouse = true;

  overlayWin.loadFile(RENDERER_HTML);
  overlayWin.once('ready-to-show', () => {
    hardenOverlayWin();
    if (!isHiddenHandoffMode(handoff.mode)) {
      overlayWin.showInactive();
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
      hardenOverlayWin();
    }
    bus.sendStageCommand('handoff_mode', {
      mode: handoff.mode,
      prevMode: handoff.mode,
      emergingFromAg: false,
      returningToAg: false,
      exitRect: handoff.lastAgRect ? physRectToLocalDip(handoff.lastAgRect) : null,
    });
    bus.sendStageCommand('settings', { settings });
  });

  overlayWin.on('closed', () => {
    overlayWin = null;
  });

  overlayWin.webContents.on('render-process-gone', (_ev, details) => {
    const reason = details?.reason || 'unknown';
    const exitCode = details?.exitCode ?? '?';
    appendDesktopLog('ERROR', `overlay render-process-gone reason=${reason} exitCode=${exitCode}`);
    if (isQuitting) return;
    const now = Date.now();
    rendererCrashTimestamps = rendererCrashTimestamps.filter((t) => now - t < 60_000);
    rendererCrashTimestamps.push(now);
    if (rendererCrashTimestamps.length <= 3) {
      rendererRecoveryCount++;
      appendDesktopLog('INFO', `Scheduling overlay renderer self-heal recovery #${rendererRecoveryCount}`);
      setTimeout(() => {
        if (isQuitting) return;
        try {
          if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy();
        } catch {}
        overlayWin = null;
        createOverlayWindow();
      }, 650);
    } else {
      appendDesktopLog('ERROR', 'Overlay renderer crashed >3 times in 60s; halting auto-reload');
    }
  });

  overlayWin.webContents.on('unresponsive', () => {
    appendDesktopLog('WARN', 'overlay renderer became unresponsive');
  });

  const refreshBounds = () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const nm = getDisplayMetrics();
    overlayWin.setBounds(nm.bounds, false);
    if (overlayWin.isVisible()) {
      try { overlayWin.setAlwaysOnTop(true, 'screen-saver'); } catch {}
    }
    void hardenOverlayWin().then(() => {
      resyncOverlayInteraction();
    });
    sendToRenderer('desktop:environment', { display: nm, perchWindows: lastDipWinRects });
  };
  screen.on('display-metrics-changed', refreshBounds);
  screen.on('display-added', refreshBounds);
  screen.on('display-removed', () => {
    activeDisplayId = screen.getPrimaryDisplay().id;
    refreshBounds();
  });
}

function buildTrayIcon() {
  try {
    if (fs.existsSync(TRAY_ICON_PATH)) {
      const img = nativeImage.createFromPath(TRAY_ICON_PATH);
      if (!img.isEmpty()) return img.resize({ width: 32, height: 32, quality: 'best' });
    }
    if (fs.existsSync(APP_ICON_PATH)) {
      const img = nativeImage.createFromPath(APP_ICON_PATH);
      if (!img.isEmpty()) return img;
    }
  } catch {}
  try {
    const bundle = loadSpritesBundle();
    const uri = bundle.sprites.happy_head || bundle.sprites.idle_head_open || bundle.sprites.bat_0;
    if (uri) {
      const img = nativeImage.createFromDataURL(uri);
      const sz = img.getSize();
      const crop = img.crop({
        x: Math.max(0, Math.round(sz.width * 0.24)),
        y: Math.max(0, Math.round(sz.height * 0.14)),
        width: Math.min(sz.width, Math.round(sz.width * 0.52)),
        height: Math.min(sz.height, Math.round(sz.height * 0.52)),
      });
      return crop.resize({ width: 32, height: 32, quality: 'good' });
    }
  } catch {}
  return nativeImage.createEmpty();
}

function getModeLabel(mode) {
  if (mode === 'hidden_manual') return '当前：已临时隐身（托盘可随时恢复）';
  if (mode === 'docked_in_antigravity') return '当前：对话框站台执勤中';
  if (mode === 'desktop_companion') return '当前：桌面伴随执勤中';
  if (mode === 'hidden_fullscreen') return '当前：全屏免打扰躲藏中';
  if (mode === 'hidden_dnd') return '当前：免打扰黑名单软件躲藏中';
  return '当前：独立桌面常驻中';
}

function collectDiagnostics() {
  const now = Date.now();
  const lsAgeSec = agProvider.lsRunStatesUpdatedAt > 0
    ? Math.max(0, Math.round((now - agProvider.lsRunStatesUpdatedAt) / 1000))
    : null;
  const lsConnected = lsAgeSec !== null && lsAgeSec <= 15;
  const bridgeAgeSec = agProvider.bridgeHint.updatedAt > 0
    ? Math.max(0, Math.round((now - agProvider.bridgeHint.updatedAt) / 1000))
    : null;
  const disp = getDisplayMetrics();
  return {
    appVersion: app.getVersion(),
    mode: handoff.mode,
    manualHidden: handoff.manualHidden,
    logFile: LOG_FILE,
    rendererRecoveries: rendererRecoveryCount,
    dockPose: {
      surface: settings.dockSurface,
      xRatio: settings.dockXRatio,
      peekYRatio: settings.dockPeekYRatio,
      shelfYRatio: settings.dockShelfYRatio,
    },
    winBridge: {
      running: Boolean(winBridge.child && !winBridge.child.killed),
      ready: Boolean(winBridge.ready),
    },
    antigravityBridge: {
      lsRunStatesConnected: lsConnected,
      lsRunStatesAgeSec: lsAgeSec,
      pluginBridgeAgeSec: bridgeAgeSec,
      monitoredConversations: agProvider.lsRunStates.size || agProvider.convStates.size,
    },
    eventApiPort: eventServer?.boundPort || 0,
    providers: providers.listIds(),
    display: {
      workArea: disp.workArea,
      taskbarY: disp.taskbarY,
    },
    interaction: {
      hitRegions: hitRegions.slice(0, 8),
      currentlyIgnoringMouse,
      altKeyDown,
      dragActive,
      menuOpen,
      holdingFishActive,
      overlayVisible: Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()),
    },
  };
}

async function recoverWorkspaceAndBridge(reason = 'manual') {
  if (isQuitting) return;
  try {
    if (overlayWin && !overlayWin.isDestroyed()) {
      const nm = getDisplayMetrics();
      overlayWin.setBounds(nm.bounds, false);
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
      hardenOverlayWin();
      sendToRenderer('desktop:environment', {
        display: nm,
        perchWindows: lastDipWinRects,
        workspaceRefreshed: true,
        reason,
      });
    }
  } catch {}

  let bridgeAlive = false;
  try {
    if (winBridge.child && !winBridge.child.killed) {
      await winBridge.call('capabilities', {}, 1200);
      bridgeAlive = true;
    }
  } catch {
    bridgeAlive = false;
  }

  if (!bridgeAlive) {
    try { winBridge.stop(); } catch {}
    winBridge.start();
    setTimeout(() => {
      void winBridge.setAudioMonitor(Boolean(settings.musicGrooveEnabled));
    }, 600);
  }
  rebuildTrayMenu();
}

function broadcastQuickTimerState() {
  bus.sendStageCommand('quick_timer_state', idleProvider.getQuickTimerSnapshot());
}

function openCustomTimerPrompt() {
  if (timerPromptWin && !timerPromptWin.isDestroyed()) {
    timerPromptWin.focus();
    return;
  }
  const disp = getActiveDisplay();
  const w = 320;
  const h = 216;
  const x = Math.round(disp.workArea.x + (disp.workArea.width - w) / 2);
  const y = Math.round(disp.workArea.y + (disp.workArea.height - h) / 2);
  timerPromptWin = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#1a1621',
    icon: fs.existsSync(APP_ICON_PATH) ? APP_ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  timerPromptWin.on('closed', () => { timerPromptWin = null; });
  const qSnap = idleProvider.getQuickTimerSnapshot();
  timerPromptWin.loadFile(TIMER_PROMPT_HTML, {
    query: {
      mode: settings.timerDisplayMode || 'always',
      active: qSnap.active ? '1' : '0',
    },
  });
}

function getDockPoseLabel() {
  if (settings.dockSurface === 'peek_left') return '左侧贴边探头';
  if (settings.dockSurface === 'peek_right') return '右侧贴边探头';
  if (settings.dockSurface === 'shelf') return '屏幕自由暗木小搁板';
  return '任务栏工位';
}

function rebuildTrayMenu() {
  if (!tray) return;
  const apiPort = eventServer?.boundPort || 0;
  const now = Date.now();
  const dndRemainMin = settings.muteUntil > now ? Math.ceil((settings.muteUntil - now) / 60000) : 0;
  const diag = collectDiagnostics();
  const focusSnap = idleProvider.getFocusTimerSnapshot();
  const focusRemainMin = Math.ceil((focusSnap.remainingMs || 0) / 60000);
  const quickSnap = idleProvider.getQuickTimerSnapshot();
  const quickRemainSec = Math.ceil((quickSnap.remainingMs || 0) / 1000);
  const quickMin = Math.floor(quickRemainSec / 60);
  const quickSec = quickRemainSec % 60;
  const quickLabel = quickSnap.active
    ? `站长报时（剩 ${quickMin > 0 ? `${quickMin}分${quickSec}秒` : `${quickSec}秒`}${quickSnap.label ? ` · ${quickSnap.label}` : ''}）`
    : '站长报时（快捷倒计时）';
  const agLinkText = diag.antigravityBridge.lsRunStatesConnected
    ? `Antigravity 桥接：已直连权威状态（${diag.antigravityBridge.lsRunStatesAgeSec}s 前）`
    : 'Antigravity 桥接：独立 SQLite 兜底模式';
  const wbText = diag.winBridge.running
    ? 'Win32 桥接：在线（60Hz 追踪 + Z序遮挡）'
    : 'Win32 桥接：未连接（可点击下方重连）';

  const menu = Menu.buildFromTemplate([
    { label: `深夜车站黑猫站长 · ${getModeLabel(handoff.mode)}`, enabled: false },
    {
      label: handoff.manualHidden ? '取消隐身（唤回黑猫执勤）' : '临时隐身（暂时躲起来）',
      click: () => {
        handoff.setManualHidden(!handoff.manualHidden);
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    { label: '拿一条小鱼干（随鼠标左键投喂）', click: () => bus.sendStageCommand('spawn_fish', {}) },
    { label: '放出萤火虫逗猫', click: () => bus.sendStageCommand('toggle_firefly', {}) },
    {
      label: '让黑猫叼住当前剪贴板（文本 / 截图）',
      click: () => {
        fileDropProvider.carryFromClipboard();
        rebuildTrayMenu();
      },
    },
    {
      label: quickLabel,
      submenu: [
        { label: '5 分钟倒计时', click: () => { idleProvider.startQuickTimer(5, '5 分钟倒计时'); broadcastQuickTimerState(); rebuildTrayMenu(); } },
        { label: '15 分钟倒计时', click: () => { idleProvider.startQuickTimer(15, '15 分钟倒计时'); broadcastQuickTimerState(); rebuildTrayMenu(); } },
        { label: '25 分钟番茄钟', click: () => { idleProvider.startQuickTimer(25, '番茄钟专注结束'); broadcastQuickTimerState(); rebuildTrayMenu(); } },
        { label: '45 分钟深度专注', click: () => { idleProvider.startQuickTimer(45, '深度专注结束'); broadcastQuickTimerState(); rebuildTrayMenu(); } },
        { type: 'separator' },
        { label: '自定义分钟与备注…', click: () => openCustomTimerPrompt() },
        ...(quickSnap.active ? [
          { label: '取消当前倒计时', click: () => { idleProvider.cancelQuickTimer(); broadcastQuickTimerState(); rebuildTrayMenu(); } },
        ] : []),
        { type: 'separator' },
        { label: '倒计时始终显示在猫身旁', type: 'radio', checked: settings.timerDisplayMode !== 'hover', click: () => applySettingsPatch({ timerDisplayMode: 'always' }) },
        { label: '仅悬停猫身时显示倒计时', type: 'radio', checked: settings.timerDisplayMode === 'hover', click: () => applySettingsPatch({ timerDisplayMode: 'hover' }) },
      ],
    },
    {
      label: focusSnap.active && focusRemainMin > 0
        ? `续杯咖啡（双端专注同步 · 剩 ${focusRemainMin} 分）`
        : '续杯咖啡（重置 45 分钟专注计时，双端同步）',
      click: () => {
        idleProvider.resetBreakTimer();
        sharedCatState.focusResetAt = Date.now();
        bus.emitSignal('tray', 'file_processed', { action: 'refill_coffee', count: 1, label: '已续杯 · 重计专注' });
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    { label: '摆出 / 收起屏幕自由暗木小搁板', click: () => bus.sendStageCommand('toggle_shelf', {}) },
    { label: '贴到屏幕侧边探头（微占屏）', click: () => bus.sendStageCommand('toggle_peek', { side: 'right' }) },
    { label: '回到任务栏工位', click: () => bus.sendStageCommand('return_taskbar', {}) },
    { label: '原地亮小夜灯打盹 / 唤醒', click: () => bus.sendStageCommand('toggle_nap', {}) },
    {
      label: '原地待命（不散步不乱跑，只做原地动作）',
      type: 'checkbox',
      checked: settings.stayInPlace,
      click: (item) => applySettingsPatch({ stayInPlace: item.checked }),
    },
    {
      label: `身体朝向（${settings.facingLock === 'left' ? '固定朝左' : (settings.facingLock === 'right' ? '固定朝右' : '自动')}）`,
      submenu: [
        { label: '自动（靠近边缘默认朝向屏幕内侧）', type: 'radio', checked: settings.facingLock === 'auto', click: () => applySettingsPatch({ facingLock: 'auto' }) },
        { label: '固定朝左（动作时自动转向，结束回正）', type: 'radio', checked: settings.facingLock === 'left', click: () => applySettingsPatch({ facingLock: 'left' }) },
        { label: '固定朝右（动作时自动转向，结束回正）', type: 'radio', checked: settings.facingLock === 'right', click: () => applySettingsPatch({ facingLock: 'right' }) },
      ],
    },
    { label: '测试摇铜铃提醒', click: () => bus.emitSignal('tray', 'notify', { kind: 'done', badge: 'envelope', title: '测试提醒', focusAction: 'antigravity' }) },
    { type: 'separator' },
    {
      label: dndRemainMin > 0 ? `铜铃音量与免打扰（静音剩 ${dndRemainMin} 分）` : '铜铃音量与免打扰',
      submenu: [
        { label: '标准音量', type: 'radio', checked: settings.bellVolume === 'normal' && dndRemainMin === 0, click: () => applySettingsPatch({ bellVolume: 'normal', bellSound: true, muteUntil: 0 }) },
        { label: '轻柔音量', type: 'radio', checked: settings.bellVolume === 'soft' && dndRemainMin === 0, click: () => applySettingsPatch({ bellVolume: 'soft', bellSound: true, muteUntil: 0 }) },
        { label: '静音', type: 'radio', checked: settings.bellVolume === 'mute', click: () => applySettingsPatch({ bellVolume: 'mute', bellSound: false, muteUntil: 0 }) },
        { type: 'separator' },
        dndRemainMin > 0
          ? { label: `取消临时静音（剩 ${dndRemainMin} 分钟）`, click: () => applySettingsPatch({ muteUntil: 0 }) }
          : { label: '开会免打扰：静音 1 小时', click: () => applySettingsPatch({ muteUntil: Date.now() + 60 * 60_000 }) },
        { type: 'separator' },
        ...(lastExternalForegroundProc ? [{
          label: settings.dndBlacklist.includes(lastExternalForegroundProc)
            ? `将 ${lastExternalForegroundProc}.exe 移出免打扰黑名单`
            : `将当前软件 (${lastExternalForegroundProc}.exe) 加入免打扰黑名单`,
          click: () => {
            const exists = settings.dndBlacklist.includes(lastExternalForegroundProc);
            const nextList = exists
              ? settings.dndBlacklist.filter((p) => p !== lastExternalForegroundProc)
              : [...settings.dndBlacklist, lastExternalForegroundProc];
            applySettingsPatch({ dndBlacklist: nextList });
          },
        }] : [{ label: '当前无外部前台软件可拉黑', enabled: false }]),
        {
          label: `免打扰软件黑名单（${settings.dndBlacklist.length}）`,
          submenu: settings.dndBlacklist.length > 0
            ? [
                ...settings.dndBlacklist.map((proc) => ({
                  label: `移除 ${proc}.exe`,
                  click: () => applySettingsPatch({ dndBlacklist: settings.dndBlacklist.filter((p) => p !== proc) }),
                })),
                { type: 'separator' },
                { label: '清空黑名单', click: () => applySettingsPatch({ dndBlacklist: [] }) },
              ]
            : [{ label: '暂无拉黑软件', enabled: false }],
        },
      ],
    },
    {
      label: '听歌踩节拍（静坐轻柔伴奏）',
      type: 'checkbox',
      checked: settings.musicGrooveEnabled,
      click: (item) => applySettingsPatch({ musicGrooveEnabled: item.checked }),
    },
    ...(fileDropProvider.getCarriedSummary().count > 0 ? [
      { label: `放下嘴里叼着的文件（${fileDropProvider.getCarriedSummary().count} 项）`, click: () => { fileDropProvider.clearCarried(); rebuildTrayMenu(); } },
    ] : []),
    {
      label: '多显示器自动跟随活跃屏幕',
      type: 'checkbox',
      checked: settings.followActiveDisplay,
      click: (item) => applySettingsPatch({ followActiveDisplay: item.checked }),
    },
    {
      label: '总是留在桌面（不自动钻回 Antigravity）',
      type: 'checkbox',
      checked: settings.forceDesktopAlways,
      click: (item) => applySettingsPatch({ forceDesktopAlways: item.checked }),
    },
    {
      label: '全屏看视频 / 游戏时自动躲藏',
      type: 'checkbox',
      checked: settings.autoHideFullscreen,
      click: (item) => applySettingsPatch({ autoHideFullscreen: item.checked }),
    },
    {
      label: '深夜护肝温和提醒（01:00 后每晚一次）',
      type: 'checkbox',
      checked: settings.lateNightCareEnabled,
      click: (item) => applySettingsPatch({ lateNightCareEnabled: item.checked }),
    },
    {
      label: '久坐休息提醒',
      submenu: [
        { label: '关闭', type: 'radio', checked: !settings.breakEnabled, click: () => applySettingsPatch({ breakEnabled: false }) },
        { label: '每 30 分钟', type: 'radio', checked: settings.breakEnabled && settings.breakMinutes === 30, click: () => applySettingsPatch({ breakEnabled: true, breakMinutes: 30 }) },
        { label: '每 45 分钟（默认）', type: 'radio', checked: settings.breakEnabled && settings.breakMinutes === 45, click: () => applySettingsPatch({ breakEnabled: true, breakMinutes: 45 }) },
        { label: '每 60 分钟', type: 'radio', checked: settings.breakEnabled && settings.breakMinutes === 60, click: () => applySettingsPatch({ breakEnabled: true, breakMinutes: 60 }) },
      ],
    },
    {
      label: '昼夜光影',
      submenu: [
        { label: '自动（19:00 入夜）', type: 'radio', checked: settings.dayNightMode === 'auto', click: () => applySettingsPatch({ dayNightMode: 'auto' }) },
        { label: '始终深夜暖光', type: 'radio', checked: settings.dayNightMode === 'night', click: () => applySettingsPatch({ dayNightMode: 'night' }) },
        { label: '始终日间清爽', type: 'radio', checked: settings.dayNightMode === 'day', click: () => applySettingsPatch({ dayNightMode: 'day' }) },
      ],
    },
    {
      label: '黑猫尺寸',
      submenu: [
        { label: '标准（1.5×）', type: 'radio', checked: settings.scale < 1.85, click: () => applySettingsPatch({ scale: 1.5 }) },
        { label: '大号（2.0×）', type: 'radio', checked: settings.scale >= 1.85, click: () => applySettingsPatch({ scale: 2.0 }) },
      ],
    },
    {
      label: '随 Antigravity 启动自动打开',
      type: 'checkbox',
      checked: settings.launchWithAntigravity,
      click: (item) => applySettingsPatch({ launchWithAntigravity: item.checked }),
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: settings.launchAtLogin,
      click: (item) => applySettingsPatch({ launchAtLogin: item.checked }),
    },
    { type: 'separator' },
    {
      label: '运行状态与诊断',
      submenu: [
        { label: agLinkText, enabled: false },
        { label: wbText, enabled: false },
        { label: `记忆停靠位置：${getDockPoseLabel()}`, enabled: false },
        { label: apiPort ? `本地 Event API：127.0.0.1:${apiPort}` : '本地 Event API：未就绪', enabled: false },
        { type: 'separator' },
        { label: '立即重连 Win32 桥接 & 刷新工作区', click: () => void recoverWorkspaceAndBridge('tray_manual') },
        {
          label: '打开运行日志 (desktop.log)',
          click: () => {
            if (!fs.existsSync(LOG_FILE)) appendDesktopLog('INFO', 'Opened desktop.log from tray');
            void shell.openPath(LOG_FILE);
          },
        },
        {
          label: '复制运行诊断信息到剪贴板',
          click: () => {
            clipboard.writeText(JSON.stringify(collectDiagnostics(), null, 2));
          },
        },
        {
          label: apiPort ? `复制 Open Event API 测试命令 (:${apiPort})` : 'Open Event API 未就绪',
          enabled: Boolean(apiPort),
          click: () => {
            const cmd = `Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:${apiPort}/api/event" -Headers @{ Authorization = "Bearer ${eventServer.token}" } -ContentType "application/json" -Body '{"type":"notify","kind":"done","badge":"envelope","source":"powershell"}'`;
            clipboard.writeText(cmd);
          },
        },
      ],
    },
    { label: '拉回 Antigravity 窗口', click: () => void winBridge.focusAntigravity() },
    { type: 'separator' },
    { label: '退出深夜车站黑猫站长', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`深夜车站黑猫站长 — ${getModeLabel(handoff.mode)}`);
}

function wireDomainBus() {
  bus.on('stage:command', (packet) => {
    sendToRenderer('desktop:stage-command', packet);
  });

  bus.on('handoff:mode', (info) => {
    syncOverlayWindowVisibility(info);
    const dipExit = info.exitRect ? physRectToLocalDip(info.exitRect) : null;
    bus.sendStageCommand('handoff_mode', { ...info, exitRect: dipExit });
    rebuildTrayMenu();
    updateClickThrough();
  });

  bus.on('provider:signal', (evt) => {
    const { type, payload, provider } = evt;
    if (type === 'notify') {
      if (payload.badge === 'timer') {
        broadcastQuickTimerState();
        rebuildTrayMenu();
      }
      bus.sendStageCommand('ring_bell', {
        kind: payload.kind || 'done',
        badge: payload.badge || 'envelope',
        title: payload.title || '',
        preview: payload.preview || '',
        focusAction: payload.focusAction || '',
        source: provider,
      });
    } else if (type === 'celebrate') {
      bus.sendStageCommand('celebrate', {
        kind: payload.kind || 'generic',
        badge: payload.badge || 'fish_star',
        title: payload.title || '',
        source: provider,
      });
    } else if (type === 'activity') {
      bus.sendStageCommand('remote_activity', {
        running: Boolean(payload.running),
        waitingApproval: Boolean(payload.waitingApproval),
        source: provider,
      });
    } else if (type === 'user_idle') {
      bus.sendStageCommand('user_idle', { idleMs: payload.idleMs || 0 });
    } else if (type === 'user_active') {
      bus.sendStageCommand('user_active', {});
    } else if (type === 'break_reminder') {
      bus.sendStageCommand('break_reminder', { minutes: payload.minutes || settings.breakMinutes });
    } else if (type === 'late_night_care') {
      bus.sendStageCommand('late_night_care', { hour: payload.hour || 1 });
    } else if (type === 'music_state') {
      bus.sendStageCommand('music_state', { active: Boolean(payload.active), energy: Number(payload.energy) || 0 });
    } else if (type === 'music_beat') {
      bus.sendStageCommand('music_beat', { peak: Number(payload.peak) || 0, intensity: Number(payload.intensity) || 0.5 });
    } else if (type === 'file_processed') {
      bus.sendStageCommand('file_processed', { action: payload.action, count: payload.count, label: payload.label || '' });
    } else if (type === 'carry_updated') {
      bus.sendStageCommand('carry_updated', payload);
      rebuildTrayMenu();
    } else if (type === 'spawn_fish') {
      bus.sendStageCommand('spawn_fish', { x: payload.x, y: payload.y });
    } else if (type === 'spawn_firefly' || type === 'toggle_firefly') {
      bus.sendStageCommand('toggle_firefly', {});
    } else if (type === 'react') {
      bus.sendStageCommand('react', { mood: payload.mood || 'happy' });
    }
  });

  winBridge.on('ready', () => {
    void winBridge.setAudioMonitor(Boolean(settings.musicGrooveEnabled));
    hardenOverlayWin();
  });

  winBridge.on('audio_meter', (sample) => {
    bus.emit('win:audio', sample);
  });

  // Global Alt modifier state -> instant ghost translucency + click-through pass-through behind cat
  winBridge.on('modifier_state', (ev) => {
    altKeyDown = Boolean(ev?.altDown);
    if (altKeyDown) {
      lastDropZoneKey = 'off';
      void winBridge.setDropZone({ active: false });
    }
    updateClickThrough();
    syncAltGhostState();
  });

  // Native Win32 OLE IDropTarget events (hides Explorer white preview box & extracts real extensions BEFORE drop!)
  winBridge.on('native_drag', (ev) => {
    if (!ev || !ev.phase) return;
    if (carryDragOutActive || (Date.now() - carryDragOutEndedAt) < 420) return;
    const phase = String(ev.phase);
    if (phase === 'leave') {
      bus.sendStageCommand('native_drag', { phase: 'leave' });
      return;
    }
    const pt = physPointToLocalDip(Number(ev.x) || 0, Number(ev.y) || 0);
    if (phase === 'over') {
      bus.sendStageCommand('native_drag', { phase: 'over', x: pt.x, y: pt.y });
      return;
    }
    const paths = Array.isArray(ev.paths) ? ev.paths.map((p) => String(p)).filter(Boolean) : [];
    const items = fileDropProvider.inspectPaths(paths);
    const first = items[0] || null;
    let primaryKind = first?.kind || 'default';
    if (items.length > 1 && !items.every((i) => i.kind === primaryKind)) {
      if (items.some((i) => i.kind === 'folder')) primaryKind = 'folder';
    }
    bus.sendStageCommand('native_drag', {
      phase,
      x: pt.x,
      y: pt.y,
      paths,
      count: items.length,
      kind: primaryKind,
      kindLabel: first?.kindLabel || '文件',
      name: first?.name || '',
      hasDir: items.some((i) => i.isDir),
      slot5: resolveDynamicSlot5(items),
    });
  });

  // External drag approaching within 240px -> freeze cat idle wandering immediately!
  winBridge.on('drag_approach', (ev) => {
    if (!ev) return;
    if (carryDragOutActive || (Date.now() - carryDragOutEndedAt) < 420) return;
    const active = Boolean(ev.active);
    const pt = active && typeof ev.x === 'number' && typeof ev.y === 'number'
      ? physPointToLocalDip(ev.x, ev.y)
      : null;
    bus.sendStageCommand('drag_approach', {
      active,
      x: pt ? pt.x : null,
      y: pt ? pt.y : null,
    });
  });

  // 60Hz zero-lag single-window rect stream when cat is perched on a moving window!
  winBridge.on('tracked_rect', (tr) => {
    if (!tr || !tr.hwnd) return;
    const dip = tr.rect ? physRectToLocalDip(tr.rect) : null;
    sendToRenderer('desktop:tracked-rect', {
      hwnd: tr.hwnd,
      visible: Boolean(tr.visible),
      minimized: Boolean(tr.minimized),
      rect: dip,
    });
  });

  winBridge.on('windows_state', (ws) => {
    bus.emit('win:state', ws);
    if (typeof ws.altDown === 'boolean' && ws.altDown !== altKeyDown) {
      altKeyDown = ws.altDown;
      if (altKeyDown) {
        lastDropZoneKey = 'off';
        void winBridge.setDropZone({ active: false });
      }
      updateClickThrough();
      syncAltGhostState();
    }
    const fgNorm = normalizeProcessName(ws.foreground?.processName);
    if (
      fgNorm
      && !ws.foreground?.isShell
      && !ws.foreground?.isAntigravity
      && fgNorm !== 'stationcafecat'
      && fgNorm !== 'electron'
      && fgNorm !== 'explorer'
      && fgNorm !== 'shellexperiencehost'
      && fgNorm !== 'searchhost'
    ) {
      lastExternalForegroundProc = fgNorm;
    }
    handoff.updateWinState(ws);

    // Multi-monitor adaptive following: follow the foreground normal window across monitors (when not dragging)
    if (settings.followActiveDisplay && !dragActive && ws.foreground?.rect && !ws.foreground.isShell && !ws.foreground.minimized) {
      const fgGlobal = physRectToDipGlobal(ws.foreground.rect);
      if (fgGlobal && fgGlobal.width > 120 && fgGlobal.height > 120) {
        const targetDisp = screen.getDisplayMatching(fgGlobal);
        if (targetDisp && targetDisp.id !== activeDisplayId) {
          switchToDisplayIfNeeded(targetDisp, false);
        }
      }
    }

    const perchWindows = [];
    // Preserve exact Z-order from win_bridge.exe so renderer can perform occlusion checks!
    let zIndex = 0;
    for (const w of ws.perchTargets || []) {
      const dip = physRectToLocalDip(w.rect);
      if (!dip || dip.width < 220) continue;
      perchWindows.push({
        zIndex: zIndex++,
        hwnd: w.hwnd,
        processName: w.processName,
        title: w.title,
        isForeground: Boolean(w.isForeground),
        isAntigravity: Boolean(w.isAntigravity),
        ...dip,
      });
    }
    lastDipWinRects = perchWindows;
    sendToRenderer('desktop:environment', {
      display: getDisplayMetrics(),
      perchWindows,
      agState: {
        running: Boolean(ws.antigravity?.running),
        foreground: Boolean(ws.antigravity?.foreground),
        minimized: Boolean(ws.antigravity?.minimized),
      },
    });
  });
}

function wireIpc() {
  ipcMain.handle('desktop:get-init', () => ({
    sprites: loadSpritesBundle(),
    settings,
    display: getDisplayMetrics(),
    quickTimer: idleProvider.getQuickTimerSnapshot(),
    handoff: {
      mode: handoff.mode,
      exitRect: handoff.lastAgRect ? physRectToLocalDip(handoff.lastAgRect) : null,
    },
    providers: providers.listIds(),
  }));

  ipcMain.on('desktop:hit-regions', (_ev, regions) => {
    hitRegions = Array.isArray(regions) ? regions : [];
    updateClickThrough();
  });

  ipcMain.on('desktop:drag-active', (_ev, active) => {
    dragActive = Boolean(active);
    updateClickThrough();
  });

  ipcMain.on('desktop:track-window', (_ev, hwnd) => {
    void winBridge.setTrackedHwnd(hwnd || '');
  });

  ipcMain.on('desktop:set-drop-zone', (_ev, zone) => {
    const hidden = isHiddenHandoffMode(handoff.mode);
    const active = Boolean(zone?.active) && !hidden && !dragActive && !carryDragOutActive && !holdingFishActive && !altKeyDown;
    if (!active) {
      if (lastDropZoneKey !== 'off') {
        lastDropZoneKey = 'off';
        void winBridge.setDropZone({ active: false });
      }
      return;
    }
    const physWheel = localDipRectToPhys(zone.wheelRect);
    const physCore = localDipRectToPhys(zone.coreRect);
    if (!physWheel || !physCore) return;
    const key = `${physWheel.left},${physWheel.top},${physWheel.right},${physWheel.bottom}|${physCore.left},${physCore.top},${physCore.right},${physCore.bottom}`;
    if (key === lastDropZoneKey) return;
    lastDropZoneKey = key;
    void winBridge.setDropZone({
      active: true,
      left: physWheel.left,
      top: physWheel.top,
      right: physWheel.right,
      bottom: physWheel.bottom,
      coreLeft: physCore.left,
      coreTop: physCore.top,
      coreRight: physCore.right,
      coreBottom: physCore.bottom,
    });
  });

  ipcMain.on('desktop:set-drag-effect', (_ev, effect) => {
    void winBridge.setDragEffect(effect === 'move' ? 'move' : 'copy');
  });

  ipcMain.handle('desktop:inspect-files', (_ev, filePaths) => {
    const items = fileDropProvider.inspectPaths(filePaths);
    const first = items[0] || null;
    let primaryKind = first?.kind || 'default';
    if (items.length > 1 && !items.every((i) => i.kind === primaryKind)) {
      if (items.some((i) => i.kind === 'folder')) primaryKind = 'folder';
    }
    return {
      items,
      hasImage: items.some((i) => i.isImage),
      hasDir: items.some((i) => i.isDir),
      primaryKind,
      count: items.length,
      slot5: resolveDynamicSlot5(items),
    };
  });

  ipcMain.handle('desktop:file-action', async (_ev, req) => {
    const res = await fileDropProvider.executeAction(req?.action, req?.paths);
    return res;
  });

  ipcMain.handle('desktop:clear-carried', () => fileDropProvider.clearCarried());
  ipcMain.handle('desktop:remove-carried-item', (_ev, idx) => fileDropProvider.removeCarriedItem(idx));

  function resolveDragIconForKind(kind) {
    const safeKind = String(kind || 'default').replace(/[^a-z0-9_]/gi, '') || 'default';
    const candidates = [
      path.join(ROOT_DIR, 'assets', 'drag_icons', `${safeKind}.png`),
      path.join(ROOT_DIR, 'assets', 'drag_icons', 'default.png'),
      TRAY_ICON_PATH,
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return buildTrayIcon();
  }

  ipcMain.on('desktop:start-carry-drag', (ev) => {
    const summary = fileDropProvider.getCarriedSummary();
    const livePaths = summary.items
      .map((i) => i.path)
      .filter((p) => { try { return fs.existsSync(p); } catch { return false; } });
    if (!livePaths.length) {
      fileDropProvider.clearCarried();
      return;
    }
    const bundleMeta = loadSpritesBundle()?.meta || {};
    const nativeKinds = Array.isArray(bundleMeta.nativeCarryKinds) ? bundleMeta.nativeCarryKinds : [];
    const dragIcon = resolveDragIconForKind(nativeKinds.includes(summary.kind) ? summary.kind : 'default');
    const startAt = Date.now();
    // Disarm Win32 DropOverlayForm BEFORE starting OLE drag-out so pulling a file
    // away from the cat's mouth never self-intercepts or re-drops onto the cat!
    carryDragOutActive = true;
    lastDropZoneKey = 'off';
    void winBridge.setDropZone({ active: false });
    try {
      // Native Windows OLE drag-out with custom per-file-type pixel prop cursor icon!
      ev.sender.startDrag({
        file: livePaths[0],
        files: livePaths,
        icon: dragIcon,
      });
    } catch {}
    carryDragOutActive = false;
    carryDragOutEndedAt = Date.now();
    const elapsedMs = carryDragOutEndedAt - startAt;
    const movedAway = livePaths.some((p) => {
      try { return !fs.existsSync(p); } catch { return true; }
    });
    // Release smoothly from cat's mouth when user actually dragged it out (>= 240ms or moved away)
    if (movedAway || elapsedMs >= 240) {
      bus.sendStageCommand('carry_drag_finished', {
        released: true,
        movedAway,
        elapsedMs,
        count: livePaths.length,
        kind: summary.kind,
      });
      fileDropProvider.clearCarried();
    } else {
      bus.sendStageCommand('carry_drag_finished', {
        released: false,
        movedAway: false,
        elapsedMs,
        count: livePaths.length,
        kind: summary.kind,
      });
    }
  });

  ipcMain.on('desktop:action', (_ev, msg) => {
    const action = msg?.action;
    const payload = msg?.payload || {};
    if (action === 'focus_antigravity') {
      void winBridge.focusAntigravity(payload.hwnd || '');
    } else if (action === 'menu_state') {
      menuOpen = Boolean(payload.open);
      updateClickThrough();
    } else if (action === 'holding_fish_state') {
      holdingFishActive = Boolean(payload.active);
      updateClickThrough();
    } else if (action === 'update_settings') {
      applySettingsPatch(payload);
    } else if (action === 'save_dock_pos') {
      settings = saveSettings({
        ...settings,
        dockSurface: payload.dockSurface,
        dockXRatio: payload.dockXRatio,
        dockPeekYRatio: payload.dockPeekYRatio,
        dockShelfYRatio: payload.dockShelfYRatio,
      });
    } else if (action === 'reset_break_timer') {
      idleProvider.resetBreakTimer();
      sharedCatState.focusResetAt = Date.now();
    } else if (action === 'carry_clipboard') {
      fileDropProvider.carryFromClipboard();
      rebuildTrayMenu();
    } else if (action === 'open_timer_prompt') {
      openCustomTimerPrompt();
    } else if (action === 'cancel_quick_timer') {
      idleProvider.cancelQuickTimer();
      broadcastQuickTimerState();
      bus.emitSignal('tray', 'file_processed', { action: 'cancel_timer', count: 1, label: '已取消倒计时' });
      rebuildTrayMenu();
    } else if (action === 'start_quick_timer') {
      if (payload.timerDisplayMode === 'always' || payload.timerDisplayMode === 'hover') {
        applySettingsPatch({ timerDisplayMode: payload.timerDisplayMode });
      }
      idleProvider.startQuickTimer(payload.minutes, payload.label || '');
      broadcastQuickTimerState();
      bus.emitSignal('tray', 'file_processed', {
        action: 'quick_timer',
        count: 1,
        label: `已定 ${Math.round(Number(payload.minutes) || 15)} 分钟报时`,
      });
      rebuildTrayMenu();
    } else if (action === 'nap_changed') {
      sharedCatState.pretendSleep = Boolean(payload.napping);
      sharedCatState.sleepRevision++;
    } else if (action === 'quit') {
      app.quit();
    }
  });
}

app.whenReady().then(async () => {
  wireIpc();
  wireDomainBus();

  eventServer = new LocalEventServer({
    bus,
    onAntigravityBridge: (body) => {
      handoff.updatePluginBridge(body);
      agProvider.onBridgePayload(body);
      if (body && body.focusTimer) {
        idleProvider.syncExternalFocusTimer(body.focusTimer);
      }
      if (body && typeof body.pretendSleep === 'boolean') {
        if (sharedCatState.lastPluginSleep !== null && body.pretendSleep !== sharedCatState.lastPluginSleep) {
          sharedCatState.pretendSleep = body.pretendSleep;
          bus.sendStageCommand('sync_sleep', { sleeping: body.pretendSleep });
        }
        sharedCatState.lastPluginSleep = body.pretendSleep;
      }
    },
    getStatus: () => ({
      ...collectDiagnostics(),
      desktopSync: {
        pretendSleep: sharedCatState.pretendSleep,
        sleepRevision: sharedCatState.sleepRevision,
        focusResetAt: sharedCatState.focusResetAt,
        focusTimer: idleProvider.getFocusTimerSnapshot(),
        quickTimer: idleProvider.getQuickTimerSnapshot(),
      },
      settings: {
        forceDesktopAlways: settings.forceDesktopAlways,
        stayInPlace: settings.stayInPlace,
        facingLock: settings.facingLock,
        timerDisplayMode: settings.timerDisplayMode,
        launchWithAntigravity: settings.launchWithAntigravity,
        musicGrooveEnabled: settings.musicGrooveEnabled,
        dockSurface: settings.dockSurface,
      },
    }),
  });
  await eventServer.start().catch(() => {});

  tray = new Tray(buildTrayIcon());
  rebuildTrayMenu();
  tray.on('right-click', () => {
    rebuildTrayMenu();
  });
  tray.on('double-click', () => {
    if (handoff.manualHidden) {
      handoff.setManualHidden(false);
      rebuildTrayMenu();
    } else if (handoff.mode === 'docked_in_antigravity') {
      applySettingsPatch({ forceDesktopAlways: true });
    } else {
      bus.sendStageCommand('spawn_fish', {});
    }
  });

  // Self-heal Win32 bridge & display workspace after system sleep/resume or screen unlock
  powerMonitor.on('resume', () => {
    appendDesktopLog('INFO', 'System power resume detected; recovering workspace & Win32 bridge');
    setTimeout(() => void recoverWorkspaceAndBridge('power_resume'), 1200);
  });
  powerMonitor.on('unlock-screen', () => {
    appendDesktopLog('INFO', 'Screen unlock detected; recovering workspace & Win32 bridge');
    setTimeout(() => void recoverWorkspaceAndBridge('screen_unlock'), 900);
  });

  writeLauncherManifest();
  appendDesktopLog('INFO', `StationCafeCat v${app.getVersion()} started (pid=${process.pid}, stayInPlace=${settings.stayInPlace})`);
  createOverlayWindow();
  winBridge.start();
  providers.startAll();
  startCursorTracker();
});

app.on('before-quit', async () => {
  if (isQuitting) return;
  isQuitting = true;
  if (cursorTimer) { clearInterval(cursorTimer); cursorTimer = null; }
  providers.stopAll();
  winBridge.stop();
  try { await eventServer?.stop(); } catch {}
});

app.on('window-all-closed', (e) => {
  if (!isQuitting) e.preventDefault();
});
