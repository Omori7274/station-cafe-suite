import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync, appendFileSync, watch } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createNativeTelemetryReader } from './native_telemetry.mjs';

// Ensure loopback CDP traffic never routes through system HTTP proxies.
process.env.NO_PROXY = '127.0.0.1,localhost,::1';
process.env.no_proxy = '127.0.0.1,localhost,::1';
delete process.env.HTTP_PROXY;
delete process.env.HTTPS_PROXY;
delete process.env.ALL_PROXY;
delete process.env.http_proxy;
delete process.env.https_proxy;
delete process.env.all_proxy;

const __dirname = dirname(fileURLToPath(import.meta.url));
const DAEMON_PATH = fileURLToPath(import.meta.url);
const TELEMETRY_PATH = join(__dirname, 'native_telemetry.mjs');
const STEP_PARSER_PATH = join(__dirname, 'antigravity_step_parser.cjs');
const WIDGET_PATH = join(__dirname, 'cat_widget.js');
const LOG_PATH = join(__dirname, 'daemon.log');
const DESKTOP_DIR = join(homedir(), '.gemini', 'station-cafe-desktop');
const DESKTOP_BRIDGE_PATH = join(DESKTOP_DIR, 'bridge.json');
const DESKTOP_LAUNCHER_PATH = join(DESKTOP_DIR, 'launcher.json');
const DESKTOP_SETTINGS_PATH = join(DESKTOP_DIR, 'settings.json');
const DESKTOP_FALLBACK_EXE = join(homedir(), '.gemini', 'antigravity', 'scratch', 'station-cafe-desktop', 'dist', 'StationCafeCat', 'StationCafeCat.exe');
const RETRY_POLL_MS = 2500;   // Fast discovery while connecting / recovering
const STEADY_POLL_MS = 12000; // Low-overhead steady heartbeat once cleanly mounted (~80% fewer wakeups)
const TELEMETRY_POLL_MS = 2500; // Native Antigravity SQLite + LanguageServer quota sync
const WATCH_DEBOUNCE_MS = 180;
const TEARDOWN_EXPR = '(() => { try { window.__stationCafeCat?.destroy?.(); } catch {} return true; })()';
let nativeTelemetry = createNativeTelemetryReader();
let daemonBootHash = '';
let telemetryBootHash = '';
let stepParserBootHash = '';
let telemetryReloadInFlight = false;

function fileSha256(filePath) {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

daemonBootHash = fileSha256(DAEMON_PATH);
telemetryBootHash = fileSha256(TELEMETRY_PATH);
stepParserBootHash = fileSha256(STEP_PARSER_PATH);

async function hotReloadTelemetryModule(reason = 'fs-watch') {
  if (stopping || telemetryReloadInFlight) return false;
  const nextHash = fileSha256(TELEMETRY_PATH);
  if (!nextHash || nextHash === telemetryBootHash) return false;
  telemetryReloadInFlight = true;
  try {
    const modUrl = `${pathToFileURL(TELEMETRY_PATH).href}?v=${Date.now()}`;
    const mod = await import(modUrl);
    if (typeof mod?.createNativeTelemetryReader === 'function') {
      nativeTelemetry = mod.createNativeTelemetryReader();
      telemetryBootHash = nextHash;
      for (const entry of sessions.values()) entry.lastTelemetrySig = '';
      log(`Hot-reloaded native_telemetry.mjs in-place (${reason}, hash=${nextHash})`);
      return true;
    }
  } catch (err) {
    log(`Failed to hot-reload native_telemetry.mjs: ${err?.message || err}`);
  } finally {
    telemetryReloadInFlight = false;
  }
  return false;
}

function checkBackendCodeUpdates(reason = 'heartbeat') {
  if (stopping) return;
  const curDaemonHash = fileSha256(DAEMON_PATH);
  if (daemonBootHash && curDaemonHash && curDaemonHash !== daemonBootHash) {
    log(`Detected real daemon.mjs content change (${reason}: ${daemonBootHash} -> ${curDaemonHash}); exiting cleanly for seamless host auto-restart`);
    void shutdown('code-updated');
    return;
  }
  const curParserHash = fileSha256(STEP_PARSER_PATH);
  if (stepParserBootHash && curParserHash && curParserHash !== stepParserBootHash) {
    log(`Detected real antigravity_step_parser.cjs content change (${reason}: ${stepParserBootHash} -> ${curParserHash}); exiting cleanly for seamless host auto-restart`);
    void shutdown('code-updated');
    return;
  }
  const curTeleHash = fileSha256(TELEMETRY_PATH);
  if (telemetryBootHash && curTeleHash && curTeleHash !== telemetryBootHash) {
    void hotReloadTelemetryModule(reason);
  }
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    if (existsSync(LOG_PATH) && statSync(LOG_PATH).size > 96 * 1024) {
      writeFileSync(LOG_PATH, line, 'utf8');
    } else {
      appendFileSync(LOG_PATH, line, 'utf8');
    }
  } catch {}
}

function getDevToolsPortFileCandidates() {
  const home = homedir();
  const candidates = [];
  if (process.env.AGY_BROWSER_ACTIVE_PORT_FILE) {
    candidates.push(process.env.AGY_BROWSER_ACTIVE_PORT_FILE);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
    candidates.push(
      join(appData, 'Antigravity', 'DevToolsActivePort'),
      join(appData, 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(appData, 'Antigravity IDE', 'DevToolsActivePort')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Antigravity - Insiders', 'DevToolsActivePort'),
      join(home, 'Library', 'Application Support', 'Google', 'Antigravity', 'DevToolsActivePort')
    );
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config');
    candidates.push(
      join(xdg, 'Antigravity', 'DevToolsActivePort'),
      join(xdg, 'antigravity', 'DevToolsActivePort'),
      join(home, '.config', 'Antigravity', 'DevToolsActivePort')
    );
  }
  return candidates
    .filter((p) => {
      try { return existsSync(p); } catch { return false; }
    })
    .map((p) => {
      let mtimeMs = 0;
      try { mtimeMs = statSync(p).mtimeMs || 0; } catch {}
      return { path: p, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map((x) => x.path);
}

function discoverCdpPorts() {
  const ports = [];
  const seen = new Set();
  const push = (val) => {
    const n = Number.parseInt(String(val || '').trim(), 10);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535 && !seen.has(n)) {
      seen.add(n);
      ports.push(n);
    }
  };

  if (process.env.AG_CDP_PORT) push(process.env.AG_CDP_PORT);
  for (const file of getDevToolsPortFileCandidates()) {
    try {
      const firstLine = readFileSync(file, 'utf8').split(/\r?\n/)[0];
      push(firstLine);
    } catch {}
  }
  for (const fallback of [9222, 9223, 9229]) push(fallback);
  return ports;
}

function isEligibleTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;

  const lowUrl = url.toLowerCase();
  if (/^(?:devtools:\/\/|(?:data|about|chrome(?:-extension)?|edge|blob|plugin|agy-(?:mcp-app|browser-stream|favicon)):)/.test(lowUrl)) {
    return false;
  }
  if (/^(?:untitled|launchpad)$/i.test(title) || /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(lowUrl)) {
    return false;
  }
  if (lowUrl.startsWith('vscode-file://') || lowUrl.startsWith('app://')) return true;
  if (lowUrl.startsWith('file://')) {
    return /workbench|antigravity/i.test(lowUrl) || /\bantigravity\b/i.test(title);
  }
  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m) return false;
  const pathname = (m[3] || '/').toLowerCase();
  if (/^\/(?:viewer(?:\/|$)|sandbox(?:\/|$)|stream(?:\/|$)|api(?:\/|$))/.test(pathname)) return false;
  if (/\bantigravity\b/i.test(title)) return true;
  if (m[1].toLowerCase() === 'https' && (!title || /^127\.0\.0\.1(?::\d+)?/.test(title))) return true;
  if (m[1].toLowerCase() === 'http' && (pathname === '/' || pathname === '/index.html')) return true;
  return false;
}

async function listEligiblePages() {
  for (const port of discoverCdpPorts()) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1800),
      });
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list)) continue;
      const pages = list.filter(isEligibleTarget);
      if (pages.length > 0) return { port, pages };
    } catch {}
  }
  return { port: null, pages: [] };
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.onLoad = null;
    this.onClose = null;

    ws.addEventListener('message', (evt) => {
      let msg;
      try { msg = JSON.parse(String(evt.data)); } catch { return; }
      if (msg.method === 'Page.loadEventFired' && this.onLoad) {
        try { this.onLoad(); } catch {}
        return;
      }
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
      else p.resolve(msg.result);
    });

    const closeHandler = () => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP closed'));
      }
      this.pending.clear();
      if (this.onClose) {
        try { this.onClose(); } catch {}
      }
    };
    ws.addEventListener('close', closeHandler);
    ws.addEventListener('error', closeHandler);
  }

  static connect(wsUrl, timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP connect timeout'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new CdpSession(ws));
      }, { once: true });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP connect error'));
      }, { once: true });
    });
  }

  send(method, params = {}, timeoutMs = 3500) {
    if (this.closed) return Promise.reject(new Error('CDP closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false,
    });
    return res?.result?.value;
  }

  close() {
    this.closed = true;
    try { this.ws.close(); } catch {}
  }
}

let cachedWidget = { mtimeMs: 0, codeHash: '', payload: '' };
function loadWidgetPayload() {
  const st = statSync(WIDGET_PATH);
  if (st.mtimeMs === cachedWidget.mtimeMs && cachedWidget.payload) {
    return cachedWidget;
  }
  const raw = readFileSync(WIDGET_PATH, 'utf8');
  const codeHash = createHash('sha256').update(raw).digest('hex').slice(0, 12);
  const payload = raw.replace(/__SCC_CODE_HASH__/g, codeHash);
  cachedWidget = { mtimeMs: st.mtimeMs, codeHash, payload };
  return cachedWidget;
}

const sessions = new Map(); // targetId -> { session, lastHash, lastTelemetrySig }
let stopping = false;
let syncInFlight = false;
let telemetryInFlight = false;
let pollTimer = null;
let telemetryTimer = null;
let watchTimer = null;
let fsWatcher = null;
let pendingSync = false;

function buildTelemetryDedupSig(snap) {
  return JSON.stringify({
    cid: snap.conversationId,
    isNew: snap.isNewConversation,
    cd: snap.contextDetected,
    cp: snap.contextPct,
    tps: snap.tokPerSec,
    mn: snap.modelName,
    cmp: snap.compacted,
    pw: Boolean(snap.hasPendingWork),
    wf: Boolean(snap.waitingForUser),
    wr: snap.waitingReason || '',
    ws: Number(snap.waitingStepIdx) || 0,
    qok: snap.quotaOk,
    g: (snap.groups || []).map((g) => [
      g.id,
      g.fiveHour ? [Math.round(g.fiveHour.remainingFraction * 10000), g.fiveHour.resetAtMs] : null,
      g.weekly ? [Math.round(g.weekly.remainingFraction * 10000), g.weekly.resetAtMs] : null,
    ]),
  });
}

let lastDesktopBridgeReportAt = 0;
let lastDesktopSleepRev = 0;
let lastDesktopFocusResetAt = 0;

async function reportToDesktopBridge(probe, entry) {
  if (!probe || !existsSync(DESKTOP_BRIDGE_PATH)) return;
  const now = Date.now();
  if (now - lastDesktopBridgeReportAt < 1800) return;
  lastDesktopBridgeReportAt = now;
  try {
    const cfg = JSON.parse(readFileSync(DESKTOP_BRIDGE_PATH, 'utf8'));
    if (!cfg || !cfg.port || !cfg.token) return;
    const runStates = await nativeTelemetry.fetchConversationRunStates();
    const res = await fetch(`http://127.0.0.1:${cfg.port}/api/bridge/antigravity`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({
        alive: Boolean(probe.alive),
        visible: Boolean(probe.visible),
        hiddenByUser: Boolean(probe.hiddenByUser),
        pretendSleep: Boolean(probe.pretendSleep),
        focusTimer: probe.focusTimer || null,
        streaming: Boolean(probe.streaming),
        waitingReview: Boolean(probe.waitingReview),
        waitingReason: String(probe.waitingReason || ''),
        waitingLabel: String(probe.waitingLabel || ''),
        waitingPreview: String(probe.waitingPreview || ''),
        convId: String(probe.convId || ''),
        runStates,
        quota: probe.quota || null,
      }),
      signal: AbortSignal.timeout(800),
    });
    if (res.ok && entry && !entry.session.closed) {
      const data = await res.json().catch(() => null);
      const ds = data?.desktopSync;
      if (ds && typeof ds === 'object') {
        const patch = {};
        if (Number(ds.sleepRevision) > lastDesktopSleepRev) {
          lastDesktopSleepRev = Number(ds.sleepRevision);
          patch.pretendSleep = Boolean(ds.pretendSleep);
        }
        if (Number(ds.focusResetAt) > lastDesktopFocusResetAt) {
          lastDesktopFocusResetAt = Number(ds.focusResetAt);
          patch.focusResetAt = Number(ds.focusResetAt);
        }
        if (Object.keys(patch).length > 0) {
          await entry.session.evaluate(`window.__stationCafeCat?.syncFromDesktop?.(${JSON.stringify(patch)})`).catch(() => {});
        }
      }
    }
  } catch {}
}

async function pushTelemetryForEntry(entry, forcePush = false) {
  if (stopping || !entry || entry.session.closed) return;
  try {
    const probe = await entry.session.evaluate('window.__stationCafeCat?.getHostProbe?.() || null');
    if (!probe || !probe.alive) return;
    void reportToDesktopBridge(probe, entry);
    if (!probe.visible) return;
    const snap = await nativeTelemetry.buildSnapshot(probe.convId || '', {
      forceQuota: forcePush || !entry.lastTelemetrySig,
    });
    const sig = buildTelemetryDedupSig(snap);
    if (!forcePush && entry.lastTelemetrySig === sig) return;
    await entry.session.evaluate(`window.__stationCafeCat?.setNativeTelemetry?.(${JSON.stringify(snap)})`);
    entry.lastTelemetrySig = sig;
  } catch {}
}

function scheduleTelemetryPoll() {
  if (stopping) return;
  if (telemetryTimer) clearTimeout(telemetryTimer);
  telemetryTimer = setTimeout(async () => {
    telemetryTimer = null;
    if (stopping) return;
    if (telemetryInFlight) {
      scheduleTelemetryPoll();
      return;
    }
    telemetryInFlight = true;
    try {
      for (const entry of sessions.values()) {
        if (stopping) break;
        await pushTelemetryForEntry(entry, false);
      }
    } finally {
      telemetryInFlight = false;
      scheduleTelemetryPoll();
    }
  }, TELEMETRY_POLL_MS);
}

async function injectIntoSession(targetId, entry) {
  if (stopping || !entry || entry.session.closed) return false;
  try {
    const { codeHash, payload } = loadWidgetPayload();
    const res = await entry.session.evaluate(payload);
    if (res?.ok && res.status === 'mounted') {
      log(`Mounted black cat on target=${targetId} hash=${codeHash}`);
    }
    entry.lastHash = codeHash;
    entry.lastTelemetrySig = '';
    void pushTelemetryForEntry(entry, true);
    return true;
  } catch (err) {
    log(`Inject error target=${targetId}: ${err?.message || err}`);
    return false;
  }
}

function scheduleNextPoll(allHealthy) {
  if (stopping) return;
  if (pollTimer) clearTimeout(pollTimer);
  const delay = allHealthy ? STEADY_POLL_MS : RETRY_POLL_MS;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void syncOnce();
  }, delay);
}

async function syncOnce() {
  if (stopping) return;
  if (syncInFlight) {
    pendingSync = true;
    return;
  }
  syncInFlight = true;
  let allHealthy = false;
  try {
    checkBackendCodeUpdates();
    if (stopping) return;
    const { pages } = await listEligiblePages();
    const liveIds = new Set(pages.map((p) => p.id));

    for (const [id, entry] of sessions.entries()) {
      if (!liveIds.has(id) || entry.session.closed) {
        entry.session.close();
        sessions.delete(id);
      }
    }

    const { codeHash } = loadWidgetPayload();
    let mountedCount = 0;

    for (const page of pages) {
      let entry = sessions.get(page.id);
      if (!entry || entry.session.closed) {
        try {
          const session = await CdpSession.connect(page.webSocketDebuggerUrl);
          entry = { session, lastHash: '', lastTelemetrySig: '' };
          sessions.set(page.id, entry);
          session.onClose = () => {
            if (sessions.get(page.id) === entry) sessions.delete(page.id);
          };
          session.onLoad = () => {
            setTimeout(() => void injectIntoSession(page.id, entry), 400);
          };
          await session.send('Page.enable').catch(() => {});
          if (await injectIntoSession(page.id, entry)) mountedCount++;
        } catch {}
      } else if (entry.lastHash !== codeHash) {
        if (await injectIntoSession(page.id, entry)) mountedCount++;
      } else {
        // Light heartbeat: re-inject if page reloaded or widget was cleared
        try {
          const alive = await entry.session.evaluate('Boolean(window.__stationCafeCat?.isAlive?.())');
          if (!alive) {
            if (await injectIntoSession(page.id, entry)) mountedCount++;
          } else {
            mountedCount++;
          }
        } catch {}
      }
    }
    allHealthy = pages.length > 0 && mountedCount === pages.length;
  } finally {
    syncInFlight = false;
    if (pendingSync && !stopping) {
      pendingSync = false;
      void syncOnce();
    } else {
      scheduleNextPoll(allHealthy);
    }
  }
}

function startWidgetWatcher() {
  let daemonDebounce = null;
  let teleDebounce = null;
  try {
    fsWatcher = watch(__dirname, (_eventType, filename) => {
      if (stopping) return;
      if (filename === 'daemon.mjs' || filename === 'antigravity_step_parser.cjs') {
        if (daemonDebounce) clearTimeout(daemonDebounce);
        daemonDebounce = setTimeout(() => {
          daemonDebounce = null;
          checkBackendCodeUpdates('fs-watch');
        }, WATCH_DEBOUNCE_MS);
        return;
      }
      if (filename === 'native_telemetry.mjs') {
        if (teleDebounce) clearTimeout(teleDebounce);
        teleDebounce = setTimeout(() => {
          teleDebounce = null;
          void hotReloadTelemetryModule('fs-watch');
        }, WATCH_DEBOUNCE_MS);
        return;
      }
      if (!filename) {
        checkBackendCodeUpdates('fs-watch');
      }
      if (filename && filename !== 'cat_widget.js') return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        if (!stopping) void syncOnce();
      }, WATCH_DEBOUNCE_MS);
    });
    fsWatcher.on('error', () => {});
  } catch (err) {
    log(`fs.watch unavailable, falling back to timer only: ${err?.message || err}`);
  }
}

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  if (telemetryTimer) { clearTimeout(telemetryTimer); telemetryTimer = null; }
  if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; }
  try { fsWatcher?.close(); } catch {}
  fsWatcher = null;
  const keepWidgetMounted = signal === 'code-updated';
  log(`Shutting down (${signal})...`);
  const tasks = [];
  for (const [, entry] of sessions.entries()) {
    tasks.push(
      (keepWidgetMounted
        ? Promise.resolve()
        : entry.session.evaluate(TEARDOWN_EXPR).catch(() => {})
      ).finally(() => entry.session.close())
    );
  }
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
  sessions.clear();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('uncaughtException', (err) => log(`uncaughtException: ${err?.message || err}`));
process.on('unhandledRejection', (err) => log(`unhandledRejection: ${err?.message || err}`));

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isDesktopCompanionRunning() {
  try {
    if (!existsSync(DESKTOP_BRIDGE_PATH)) return false;
    const cfg = JSON.parse(readFileSync(DESKTOP_BRIDGE_PATH, 'utf8'));
    return isPidAlive(cfg?.pid);
  } catch {
    return false;
  }
}

function maybeAutoLaunchDesktopCompanion() {
  if (process.platform !== 'win32') return false;
  try {
    let enabled = true;
    let exePath = '';

    if (existsSync(DESKTOP_SETTINGS_PATH)) {
      try {
        const st = JSON.parse(readFileSync(DESKTOP_SETTINGS_PATH, 'utf8'));
        if (st && st.launchWithAntigravity === false) enabled = false;
      } catch {}
    }
    if (existsSync(DESKTOP_LAUNCHER_PATH)) {
      try {
        const ln = JSON.parse(readFileSync(DESKTOP_LAUNCHER_PATH, 'utf8'));
        if (ln && ln.launchWithAntigravity === false) enabled = false;
        if (ln && typeof ln.exePath === 'string' && ln.exePath.trim() && existsSync(ln.exePath.trim())) {
          exePath = ln.exePath.trim();
        }
      } catch {}
    }

    if (!enabled) return false;
    if (isDesktopCompanionRunning()) return false;

    if (!exePath && existsSync(DESKTOP_FALLBACK_EXE)) {
      exePath = DESKTOP_FALLBACK_EXE;
    }
    if (!exePath) return false;

    // Antigravity runs this sidecar via Electron with ELECTRON_RUN_AS_NODE=1 & a Job Object.
    // 1) Strip Electron/Node injection env vars so StationCafeCat.exe never boots in Node mode.
    // 2) Hand off launch to Windows Desktop Shell (explorer.exe) so StationCafeCat.exe runs
    //    in Explorer's clean desktop environment & process tree (survives Antigravity exit!).
    const cleanEnv = { ...process.env };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    delete cleanEnv.ELECTRON_NO_ASAR;
    delete cleanEnv.ATOM_SHELL_INTERNAL_RUN_AS_NODE;
    delete cleanEnv.NODE_OPTIONS;

    const child = spawn('explorer.exe', [exePath], {
      cwd: dirname(exePath),
      env: cleanEnv,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    log(`Auto-launched desktop companion via explorer.exe -> ${exePath}`);
    return true;
  } catch (err) {
    log(`Failed to auto-launch desktop companion: ${err?.message || err}`);
    return false;
  }
}

log('Station Cafe Cat Daemon started (native telemetry + 12s steady heartbeat + fs.watch hot-reload)');
maybeAutoLaunchDesktopCompanion();
startWidgetWatcher();
scheduleTelemetryPoll();
void syncOnce();
