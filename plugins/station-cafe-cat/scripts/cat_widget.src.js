(function mountStationCafeCat(globalObj) {
  'use strict';

  const VERSION = '12.5.0';
  const CODE_HASH = '__SCC_CODE_HASH__';
  const GLOBAL_KEY = '__stationCafeCat';
  const STAGE_ID = 'station-cafe-cat-stage';
  const STYLE_ID = 'station-cafe-cat-style';
  const OVERLAY_ID = 'station-cafe-cat-overlay';
  const SLEEP_STORAGE_KEY = 'station-cafe-cat:pretend-sleep';
  const SETTINGS_STORAGE_KEY = 'station-cafe-cat:settings:v2';
  const LEGACY_SETTINGS_KEY = 'station-cafe-cat:settings:v1';
  const NIGHT_START_HOUR = 19; // 19:00 - 05:59 local nighttime ambience
  const NIGHT_END_HOUR = 6;

  const BUNDLE = __BUNDLE_JSON__;
  const META = BUNDLE.meta;
  const SPRITE_URIS = BUNDLE.sprites;

  const existing = globalObj[GLOBAL_KEY];
  if (existing && existing.version === VERSION && existing.codeHash === CODE_HASH && existing.isAlive?.()) {
    return { ok: true, status: 'already-mounted', version: VERSION };
  }
  try { existing?.destroy?.(); } catch {}

  const D = document;
  const W = window;
  const USE_POINTER = typeof W.PointerEvent === 'function';

  const PIXEL_SCALE = 1.5;
  const BACK_S = 2;
  const LOG_H = 88;
  const LEDGE_LY = 72;
  const CSS_H = Math.round(LOG_H * PIXEL_SCALE); // 132px
  const LEDGE_CSS = Math.round(LEDGE_LY * PIXEL_SCALE); // 108px
  const FAR_RUN_DIST = 56;
  const WALK_STRIDE_PX = 20;
  const RUN_STRIDE_PX = 76;

  let destroyed = false;
  let stageEl = null;
  let canvasEl = null;
  let ctx = null;
  // Offscreen scratch canvas for silhouette-clipped dynamic lantern rim-light (ZERO background bleed!)
  let rimCanvas = null;
  let rimCtx = null;

  let hitboxEl = null;
  let jarHitboxEl = null;
  let lanternHitboxEl = null;
  let cupHitboxEl = null;
  let signalHitboxEl = null;
  let settingsEl = null;
  let restorePillEl = null;
  let audioCtx = null;

  // Pre-rendered offscreen cache for the 3-aspect railway signal post (green / amber / red)
  const signalCache = { green: null, amber: null, red: null, ready: false };

  // DOM style dirty-checking cache to eliminate redundant style writes every animation frame
  const domCache = {
    catLeft: null,
    jarDisplay: null,
    jarLeft: null,
    lanLeft: null,
    cupLeft: null,
    sigDisplay: null,
    sigLeft: null,
    writes: 0,
  };

  function setStyleCached(el, prop, cacheKey, value) {
    if (!el || domCache[cacheKey] === value) return;
    domCache[cacheKey] = value;
    el.style[prop] = value;
    domCache.writes++;
  }

  let overlayEl = null;
  let dragFishEl = null;
  let lureCursorEl = null;
  let anchorEl = null;
  let anchorHadStaticPos = false;
  let resizeObs = null;
  let rafId = 0;
  let pollTimer = 0;
  let leftClickTimer = 0;
  let lastLeftClickAt = 0;
  let suppressClicksUntil = 0;

  let cssW = 480;
  let logW = Math.round(cssW / PIXEL_SCALE);
  let jarVisible = true;
  let signalVisible = true;
  let jarX = 10;
  let leftObstructionLogX = 0;

  let pretendSleep = false;
  try {
    pretendSleep = W.localStorage?.getItem(SLEEP_STORAGE_KEY) === '1';
  } catch {}

  const DEFAULT_SETTINGS = {
    focusMode: false,
    bellSound: false, // Opt-in gentle Web Audio station bell chime (default OFF)
    amberThreshold: 70,
    redThreshold: 90,
    dayNightMode: 'auto', // 'auto' (19:00-05:59 night) | 'night' | 'day'
    focusTimerEnabled: true, // Coffee cup focus/break timer (default ON, 45 min)
    focusMinutes: 45,
    hidden: false,
  };

  function normalizeSettings(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const amber = Math.max(40, Math.min(90, Math.round(Number(src.amberThreshold) || DEFAULT_SETTINGS.amberThreshold)));
    const red = Math.max(amber + 5, Math.min(99, Math.round(Number(src.redThreshold) || DEFAULT_SETTINGS.redThreshold)));
    const mode = (src.dayNightMode === 'night' || src.dayNightMode === 'day') ? src.dayNightMode : 'auto';
    const focusTimerEnabled = src.focusTimerEnabled === undefined ? DEFAULT_SETTINGS.focusTimerEnabled : Boolean(src.focusTimerEnabled);
    const focusMinutes = Math.max(15, Math.min(90, Math.round(Number(src.focusMinutes) || DEFAULT_SETTINGS.focusMinutes)));
    return {
      focusMode: Boolean(src.focusMode),
      bellSound: Boolean(src.bellSound),
      amberThreshold: amber,
      redThreshold: red,
      dayNightMode: mode,
      focusTimerEnabled,
      focusMinutes,
      hidden: Boolean(src.hidden),
    };
  }

  let settings = { ...DEFAULT_SETTINGS };
  try {
    const rawSet = W.localStorage?.getItem(SETTINGS_STORAGE_KEY);
    if (rawSet) {
      settings = normalizeSettings(JSON.parse(rawSet));
    } else {
      // One-time migration from v1 settings preserving user preferences while applying new 70/90 defaults
      const legacyRaw = W.localStorage?.getItem(LEGACY_SETTINGS_KEY);
      if (legacyRaw) {
        const leg = JSON.parse(legacyRaw);
        settings = normalizeSettings({
          focusMode: leg.focusMode,
          bellSound: leg.bellSound,
          dayNightMode: leg.dayNightMode,
          hidden: leg.hidden,
          amberThreshold: DEFAULT_SETTINGS.amberThreshold,
          redThreshold: DEFAULT_SETTINGS.redThreshold,
        });
      }
    }
  } catch {}

  function saveSettings() {
    try { W.localStorage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings)); } catch {}
  }

  function isNightNow() {
    if (settings.dayNightMode === 'night') return true;
    if (settings.dayNightMode === 'day') return false;
    const h = new Date().getHours();
    return h >= NIGHT_START_HOUR || h < NIGHT_END_HOUR;
  }

  const imgs = {};
  let loadedCount = 0;
  const totalSprites = Object.keys(SPRITE_URIS).length;
  for (const [key, uri] of Object.entries(SPRITE_URIS)) {
    const im = new Image();
    im.decoding = 'sync';
    im.onload = () => { loadedCount++; };
    im.src = uri;
    imgs[key] = im;
  }

  const WALK_FRAME_COUNT = META.walkFrames || 4;
  const HAS_RUN_SPRITES = Boolean(META.runFrames && META.runFrames >= 4 && SPRITE_URIS.run_0);
  const RUN_FRAME_COUNT = HAS_RUN_SPRITES ? META.runFrames : WALK_FRAME_COUNT;

  const state = {
    hostMode: pretendSleep ? 'sleep' : 'idle',
    act: pretendSleep ? 'sleep' : 'sit',

    inputFocused: false,
    streaming: false,
    streamingSince: 0,
    streamingConvKey: '',
    pendingDoneAt: 0,
    waitingReview: false,
    waitingReason: '',
    waitingLabel: '',
    waitingPreview: '',
    waitingSig: '',
    doneUntil: 0,
    tokPerSec: 0,
    contextPct: 0,
    contextDetected: false,
    contextSource: null,
    // v12.4 Quota, Model/Effort & Focus Timer Telemetry
    fiveHourPct: 100,
    fiveHourResetAt: 0,
    fiveHourEtaMs: null,
    fiveHourDetected: false,
    fiveHourTier: 3, // 3: >=70%, 2: 30-69%, 1: 10-29%, 0: <10%
    pendingFiveHourTier: null,
    pendingFiveHourSince: 0,
    fiveHourLastSeenAt: 0,
    weeklyPct: 100,
    weeklyResetAt: 0,
    weeklyEtaMs: null,
    weeklyDetected: false,
    weeklyTier: 4, // 4: >=75%, 3: 50-74%, 2: 25-49%, 1: 5-24%, 0: <5%
    pendingWeeklyTier: null,
    pendingWeeklySince: 0,
    weeklyLastSeenAt: 0,
    quotaGroup: '',
    quotaHistory: { fiveHour: null, weekly: null },
    lastFiveHourResetCelebrationAt: 0,
    lastWeeklyResetCelebrationAt: 0,
    modelName: '',
    modelBrand: 'default', // 'neon' | 'carbon' | 'helium' | 'hydrogen' | 'orchestrator' | 'claude' | 'gemini' | 'default'
    effortTier: 'normal', // 'xhigh' | 'high' | 'medium' | 'low' | 'auto' | 'normal'
    modelDetected: false,
    pendingModelSig: '',
    pendingModelSince: 0,
    jarShakeUntil: 0,
    jarHardShakeUntil: 0,
    jarRefillAnim: null, // { startAt, fromLevel, toLevel, durMs }
    lanternResetFlashUntil: 0,
    focusTimer: {
      active: false,
      startedAt: 0,
      durationMs: settings.focusMinutes * 60000,
      ended: false,
      reminded: false,
    },
    pendingEvents: [], // Priority-2 ambient event queue: { kind, queuedAt }
    pausedByVisibility: false,
    conversationKey: '',
    convSwitchedAt: 0,
    signalInitialized: false,
    pendingSignalAspect: null,
    pendingSignalSince: 0,
    nightFactor: isNightNow() ? 1 : 0,
    settingsOpen: false,
    helpOpen: false,
    lastBellPlayedAt: 0,
    lastBellKind: null,
    lastWaitingBellAt: 0,
    lastRenderAt: 0,
    renderedFrames: 0,
    skippedFrames: 0,

    catX: 0,
    homeX: 0,
    minPatrolX: 50,
    maxPatrolX: 300,
    targetX: 0,
    facing: -1, // -1 = left (native), +1 = right (mirrored)
    walkSpeed: 0,
    initializedPos: false,

    scaleX: 1,
    scaleY: 1,
    velScaleX: 0,
    velScaleY: 0,
    cupOffsetX: 0,
    headY: 0,
    headRot: 0,
    glowAlpha: 0.84,

    lastTime: performance.now(),
    tailPhase: 0,
    walkPhase: 0,
    runPhase: 0,
    nuzzlePhase: 0,
    groomPhase: 0,
    groomStartAt: 0,
    typingPhase: 0,
    bellPhase: 0,
    lanternPhase: 0,
    wigglePhase: 0,
    lastRunDustAt: 0,
    lastRunFrameIdx: -1,
    runSpeedCur: 0,
    speedLines: [],

    hovered: false,
    jarHovered: false,
    lanternHovered: false,
    cupHovered: false,
    signalHovered: false,
    mouseRelSide: 0,
    nuzzleUntil: 0,
    lastStrokeX: null,
    lastStrokeDir: 0,
    strokeAccum: 0,
    heartStrokeAccum: 0,
    returningHome: false,
    returnRun: false,
    sleepApproaching: false,

    // v11.2 Interactive Props State (Lantern toggle + Coffee refill + Vintage Railway Signal Post!)
    lanternOff: false,
    lanternWobbleUntil: 0,
    cupJiggleUntil: 0,
    cupRefillSteamUntil: 0,
    watchSteamUntil: 0,
    cupClickCount: 0,
    propTask: null, // { kind: 'relight'|'signal_switch'|'coffee_sniff'|'steam_bat'|'lantern_warm', phase, targetX, faceDir, startedAt, subAt, tapsDone, targetAspect }
    nextPropEggAt: performance.now() + 42000 + Math.random() * 26000,
    propEggIdx: 0,
    displayedSignalAspect: 'green', // Physically switched ONLY when the cat runs over & pats the signal lamp!
    signalTestAspect: null, // null | 'green' | 'amber' | 'red' (click-to-test preview!)
    signalTestUntil: 0,
    nextSignalGlanceAt: performance.now() + 9000,
    signalGlanceUntil: 0,
    lastRimAlpha: 0,

    drag: null,
    treat: null,

    lure: {
      active: false,
      trapped: false,
      clientX: 0,
      clientY: 0,
      renderX: 0,
      renderY: 0,
      lx: 0,
      ly: 28,
      lastMoveAt: 0,
      lastSparkAt: 0,
      inRange: true,
    },
    hunt: {
      focusMs: 0,
      wiggleMs: 0,
      wiggleNeedMs: 1850,
      pounceStartAt: 0,
      pounceDurMs: 420,
      pounceFromX: 0,
      pounceToX: 0,
      pouncePeakLift: 24,
      pounceAirY: 0,
      pounceTiltDeg: 0,
      midAirHit: false,
      landUntil: 0,
      caught: false,
      lastTrackLx: 0,
    },

    actStartedAt: performance.now(),
    actEndsAt: 0,
    nextAutoActAt: performance.now() + 9000,
    postWalkAct: 'sit',

    blinkStart: 0,
    nextBlinkAt: performance.now() + 2600,
    earFlickUntil: 0,
    nextEarFlickAt: performance.now() + 5200,
  };

  const particles = [];
  const steamPuffs = [];
  const lanternSmokePuffs = [];
  let nextSteamAt = performance.now();
  let nextLanternSmokeAt = performance.now();

  const fireflies = [
    { relX: -64, baseY: 22, ampX: 22, ampY: 9, sx: 0.00058, sy: 0.00086, p: 0.3, x: 0, y: 22, r: 6.5 },
    { relX: -14, baseY: 14, ampX: 18, ampY: 7, sx: 0.00044, sy: 0.00068, p: 2.4, x: 0, y: 14, r: 5.5 },
    { relX: 28, baseY: 24, ampX: 14, ampY: 8, sx: 0.00052, sy: 0.00078, p: 4.5, x: 0, y: 24, r: 5.2 },
  ];

  function getLanternPos() {
    const lanX = state.homeX - 92;
    const lanY = LEDGE_LY - META.lanH + 2;
    return { lanX, lanY, lanCenterX: lanX + META.lanW * 0.5 };
  }

  function getCupPos() {
    const cupX = state.homeX - 63 + state.cupOffsetX;
    const cupY = LEDGE_LY - META.cupH + 2;
    return { cupX, cupY, cupCenterX: cupX + META.cupW * 0.44 };
  }

  // Vintage 3-aspect Japanese railway signal post standing cleanly beside the left treat jar.
  // Completely clear of the oil lantern's left patting spot!
  const SIGNAL_W = 15;
  const SIGNAL_H = 37;
  function getSignalPos() {
    const visible = signalVisible && logW >= 188;
    const sigX = jarVisible ? (jarX + META.jarW + 7) : Math.max(12, leftObstructionLogX);
    const sigY = LEDGE_LY - SIGNAL_H + 2;
    return { visible, sigX, sigY, sigCenterX: sigX + 7.5 };
  }

  const SIGNAL_DEBOUNCE_MS = 1500;
  const CONV_SILENT_ALIGN_MS = 1800;
  const QUOTA_TIER_DEBOUNCE_MS = 1000;
  const QUOTA_MISSING_GRACE_MS = 3500;
  const QUOTA_RESET_COOLDOWN_MS = 30000;
  const MODEL_DEBOUNCE_MS = 320;

  function getWeeklyJarTier(pct) {
    if (!Number.isFinite(pct)) return 4;
    if (pct >= 75) return 4;
    if (pct >= 50) return 3;
    if (pct >= 25) return 2;
    if (pct >= 5) return 1;
    return 0;
  }

  function getFiveHourLanternTier(pct) {
    if (!Number.isFinite(pct)) return 3;
    if (pct >= 70) return 3;
    if (pct >= 30) return 2;
    if (pct >= 10) return 1;
    return 0;
  }

  function isWeeklyJarEmpty() {
    return Boolean(state.weeklyDetected && state.weeklyTier === 0);
  }

  function getFocusTimerRatio(nowWall = Date.now()) {
    if (!settings.focusTimerEnabled) return null;
    const ft = state.focusTimer;
    if (!ft.active && !ft.ended) return null;
    if (ft.ended) return 0;
    const dur = Math.max(60000, ft.durationMs || settings.focusMinutes * 60000);
    const rem = Math.max(0, dur - Math.max(0, nowWall - ft.startedAt));
    return Math.min(1, rem / dur);
  }

  function getFocusRemainingMs(nowWall = Date.now()) {
    if (!settings.focusTimerEnabled || !state.focusTimer.active || state.focusTimer.ended) return 0;
    const dur = Math.max(60000, state.focusTimer.durationMs || settings.focusMinutes * 60000);
    return Math.max(0, dur - Math.max(0, nowWall - state.focusTimer.startedAt));
  }

  function queueAmbientEvent(kind, now = performance.now()) {
    if (pretendSleep || settings.hidden) return;
    if (state.pendingEvents.some((ev) => ev.kind === kind)) return;
    state.pendingEvents.push({ kind, queuedAt: now });
  }

  function popNextAmbientEvent(now = performance.now()) {
    while (state.pendingEvents.length) {
      const ev = state.pendingEvents.shift();
      if ((now - ev.queuedAt) <= 60000) return ev;
    }
    return null;
  }

  function isPlayerActionActive() {
    if (state.drag || state.lure.active || state.treat || state.returningHome || state.act === 'nuzzle') return true;
    const k = state.propTask?.kind;
    return k === 'empty_jar_sad' || k === 'relight' || k === 'coffee_sniff' || k === 'steam_bat';
  }

  let nativeTelemetry = {
    source: 'antigravity-native',
    conversationId: '',
    isNewConversation: false,
    contextDetected: false,
    contextPct: 0,
    usedContext: 0,
    maxContext: 0,
    tokPerSec: 0,
    modelName: '',
    compacted: false,
    hasPendingWork: false,
    waitingForUser: false,
    waitingReason: '',
    waitingLabel: '',
    waitingPreview: '',
    waitingStepIdx: 0,
    groups: [],
    quotaOk: false,
    quotaFetchedAt: 0,
    receivedAt: 0,
  };

  function readReactFiberProp(el, predicate) {
    if (!el || typeof el !== 'object') return null;
    try {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (!key) return null;
      let node = el[key];
      let hops = 0;
      while (node && hops < 40) {
        const props = node.memoizedProps;
        if (props && typeof props === 'object') {
          const hit = predicate(props);
          if (hit !== undefined && hit !== null && hit !== '') return hit;
        }
        node = node.return;
        hops++;
      }
    } catch {}
    return null;
  }

  function readActiveConversationId(card) {
    const conv = card?.closest?.('[data-testid="conversation-view"]') || D.querySelector?.('[data-testid="conversation-view"]') || null;
    const domCid =
      conv?.getAttribute?.('data-cascade-id') ||
      conv?.closest?.('[data-cascade-id]')?.getAttribute?.('data-cascade-id') ||
      '';
    if (domCid && /^[0-9a-f-]{36}$/i.test(String(domCid).trim())) {
      return String(domCid).trim().toLowerCase();
    }
    const pathname = String(W.location?.pathname || '');
    const m = /\/c\/([0-9a-f-]{36})/i.exec(pathname);
    if (m) return m[1].toLowerCase();
    const fiberCid = readReactFiberProp(card || conv, (p) =>
      typeof p.conversationId === 'string' && /^[0-9a-f-]{36}$/i.test(p.conversationId)
        ? p.conversationId.toLowerCase()
        : null
    );
    return fiberCid || '';
  }

  function detectConversationKey(card) {
    const cid = readActiveConversationId(card);
    if (cid) return `cid:${cid}`;
    const conv = card?.closest?.('[data-testid="conversation-view"]') || D.querySelector?.('[data-testid="conversation-view"]') || null;
    const shortCid = conv?.getAttribute?.('data-cascade-id') || '';
    if (shortCid && String(shortCid).trim()) return `cid:${String(shortCid).trim().toLowerCase()}`;
    const pathname = String(W.location?.pathname || '');
    const m = /\/c\/([0-9a-f-]{8,})/i.exec(pathname);
    if (m) return `url:${m[1].toLowerCase()}`;
    return 'new';
  }

  function getDesiredSignalAspect() {
    // Hold current lamp aspect when metrics temporarily disappear during reload/transition
    if (!state.contextDetected) return state.displayedSignalAspect;
    if (state.contextPct >= settings.redThreshold) return 'red';
    if (state.contextPct >= settings.amberThreshold) return 'amber';
    return 'green';
  }

  function getActiveSignalAspect(now = performance.now()) {
    if (state.signalTestAspect && now < state.signalTestUntil) {
      return state.signalTestAspect;
    }
    if (state.signalTestAspect && now >= state.signalTestUntil) {
      state.signalTestAspect = null;
    }
    return state.displayedSignalAspect;
  }

  // Synthesized gentle vintage brass station bell chime via Web Audio API (zero external audio files, default OFF!)
  function playStationBell(kind = 'done', force = false) {
    if (!force && (!settings.bellSound || pretendSleep || settings.hidden)) return false;
    const now = performance.now();
    if (!force && kind === 'waiting' && (now - state.lastWaitingBellAt) < 10000) return false;
    if (kind === 'waiting') state.lastWaitingBellAt = now;
    state.lastBellPlayedAt = now;
    state.lastBellKind = kind;

    try {
      const AudioCtor = W.AudioContext || W.webkitAudioContext;
      if (typeof AudioCtor !== 'function') return true;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch?.(() => {});
      }
      const t0 = audioCtx.currentTime + 0.01;
      const strike = (startSec, baseHz, peakGain, durSec) => {
        const partials = [
          [1.0, 1.0, durSec],
          [2.006, 0.34, durSec * 0.62],
          [3.018, 0.14, durSec * 0.36],
        ];
        for (const [ratio, weight, decay] of partials) {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(baseHz * ratio, startSec);
          gain.gain.setValueAtTime(0.0001, startSec);
          gain.gain.linearRampToValueAtTime(peakGain * weight, startSec + 0.014);
          gain.gain.exponentialRampToValueAtTime(0.0001, startSec + decay);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(startSec);
          osc.stop(startSec + decay + 0.03);
        }
      };
      if (kind === 'waiting') {
        strike(t0, 1318.5, 0.072, 0.62);
        strike(t0 + 0.17, 987.8, 0.064, 0.72);
      } else {
        strike(t0, 1318.5, 0.075, 0.78);
      }
      return true;
    } catch {
      return false;
    }
  }

  function impulseSquash(sx, sy) {
    state.scaleX = sx;
    state.scaleY = sy;
    state.velScaleX = 0;
    state.velScaleY = 0;
  }

  function setAct(nextAct) {
    if (state.act === nextAct) return;
    state.act = nextAct;
    if (nextAct === 'walk' || nextAct === 'feed_approach' || nextAct === 'return_walk' || nextAct === 'prop_walk' || nextAct === 'sleep_walk') impulseSquash(1.05, 0.95);
    else if (nextAct === 'run' || nextAct === 'feed_run' || nextAct === 'return_run' || nextAct === 'prop_run' || nextAct === 'sleep_run') impulseSquash(1.08, 0.92);
    else if (nextAct === 'sit' || nextAct === 'focus') impulseSquash(1.04, 0.96);
    else if (nextAct === 'nuzzle' || nextAct === 'beg') impulseSquash(0.95, 1.05);
    else if (nextAct === 'feed_eat' || nextAct === 'prop_sniff') impulseSquash(1.05, 0.95);
    else if (nextAct === 'prop_recoil') impulseSquash(0.92, 1.09);
    else if (nextAct === 'prop_bat') impulseSquash(0.96, 1.05);
    else if (nextAct === 'prop_warm') impulseSquash(1.05, 0.95);
    else if (nextAct === 'sleep') impulseSquash(1.08, 0.92);
    else if (nextAct === 'stretch') impulseSquash(1.05, 0.96);
    else if (nextAct === 'hunt_crouch') impulseSquash(1.09, 0.90);
    else if (nextAct === 'hunt_wiggle') impulseSquash(1.04, 0.96);
    else if (nextAct === 'hunt_pounce') impulseSquash(0.90, 1.12);
    else if (nextAct === 'hunt_land') impulseSquash(1.13, 0.87);
  }

  function ensureStyle() {
    let style = D.getElementById(STYLE_ID);
    if (!style) {
      style = D.createElement('style');
      style.id = STYLE_ID;
      D.head?.appendChild(style);
    }
    const fishCssW = Math.round(META.fishW * PIXEL_SCALE);
    const fishCssH = Math.round(META.fishH * PIXEL_SCALE);
    const lanCssW = Math.round(META.lanW * PIXEL_SCALE) + 12;
    const lanCssH = Math.round(META.lanH * PIXEL_SCALE) + 10;
    const cupCssW = Math.round(META.cupW * PIXEL_SCALE) + 10;
    const cupCssH = Math.round(META.cupH * PIXEL_SCALE) + 12;
    style.textContent = `
      [data-scc-anchor="1"] {
        overflow: visible !important;
      }
      #${STAGE_ID} {
        position: absolute;
        left: 0;
        right: 0;
        top: -${LEDGE_CSS}px;
        height: ${CSS_H}px;
        z-index: 90;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
      }
      #${STAGE_ID} canvas.scc-canvas {
        display: block;
        width: 100%;
        height: ${CSS_H}px;
        image-rendering: pixelated;
        image-rendering: crisp-edges;
        pointer-events: none;
      }
      #${STAGE_ID} .scc-hitbox {
        position: absolute;
        top: 10px;
        width: 72px;
        height: 106px;
        pointer-events: auto;
        cursor: pointer;
        border-radius: 18px;
        z-index: 93;
      }
      #${STAGE_ID} .scc-jar-hitbox {
        position: absolute;
        top: ${Math.max(12, LEDGE_CSS - Math.round(META.jarH * PIXEL_SCALE) - 6)}px;
        width: ${Math.round(META.jarW * PIXEL_SCALE) + 14}px;
        height: ${Math.round(META.jarH * PIXEL_SCALE) + 14}px;
        pointer-events: auto;
        cursor: grab;
        border-radius: 10px;
        z-index: 92;
      }
      #${STAGE_ID} .scc-jar-hitbox:active {
        cursor: grabbing;
      }
      #${STAGE_ID} .scc-lantern-hitbox {
        position: absolute;
        top: ${Math.max(12, LEDGE_CSS - lanCssH + 6)}px;
        width: ${lanCssW}px;
        height: ${lanCssH}px;
        pointer-events: auto;
        cursor: pointer;
        border-radius: 10px;
        z-index: 91;
      }
      #${STAGE_ID} .scc-cup-hitbox {
        position: absolute;
        top: ${Math.max(12, LEDGE_CSS - cupCssH + 6)}px;
        width: ${cupCssW}px;
        height: ${cupCssH}px;
        pointer-events: auto;
        cursor: pointer;
        border-radius: 8px;
        z-index: 91;
      }
      #${STAGE_ID} .scc-signal-hitbox {
        position: absolute;
        top: ${Math.max(12, LEDGE_CSS - Math.round(SIGNAL_H * PIXEL_SCALE) - 4)}px;
        width: ${Math.round(SIGNAL_W * PIXEL_SCALE) + 12}px;
        height: ${Math.round(SIGNAL_H * PIXEL_SCALE) + 10}px;
        pointer-events: auto;
        cursor: pointer;
        border-radius: 10px;
        z-index: 91;
      }
      #${STAGE_ID}[data-hidden="1"] canvas.scc-canvas,
      #${STAGE_ID}[data-hidden="1"] .scc-hitbox,
      #${STAGE_ID}[data-hidden="1"] .scc-jar-hitbox,
      #${STAGE_ID}[data-hidden="1"] .scc-lantern-hitbox,
      #${STAGE_ID}[data-hidden="1"] .scc-cup-hitbox,
      #${STAGE_ID}[data-hidden="1"] .scc-signal-hitbox,
      #${STAGE_ID}[data-hidden="1"] .scc-settings {
        display: none !important;
      }
      #${STAGE_ID} .scc-restore-pill {
        position: absolute;
        right: 12px;
        bottom: ${CSS_H - LEDGE_CSS + 4}px;
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(21, 27, 38, 0.88);
        border: 1px solid rgba(223, 166, 84, 0.45);
        color: #E7DAC4;
        font-size: 11px;
        line-height: 1.3;
        cursor: pointer;
        pointer-events: auto;
        opacity: 0.62;
        transition: opacity 140ms ease, border-color 140ms ease;
        display: none;
        z-index: 97;
      }
      #${STAGE_ID}[data-hidden="1"] .scc-restore-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #${STAGE_ID} .scc-restore-pill:hover {
        opacity: 1;
        border-color: rgba(242, 194, 108, 0.85);
      }
      #${STAGE_ID} .scc-settings {
        position: absolute;
        bottom: ${CSS_H - 18}px;
        width: 248px;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(20, 25, 35, 0.97);
        border: 1px solid rgba(223, 166, 84, 0.55);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
        color: #E5D9C4;
        font-size: 11.5px;
        line-height: 1.4;
        pointer-events: auto;
        display: none;
        z-index: 99;
      }
      #${STAGE_ID}[data-settings-open="1"] .scc-settings {
        display: block;
      }
      #${STAGE_ID} .scc-set-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 6px;
        margin-bottom: 7px;
        border-bottom: 1px solid rgba(223, 166, 84, 0.22);
        font-weight: 600;
        color: #F2DFC0;
      }
      #${STAGE_ID} .scc-set-close {
        background: transparent;
        border: none;
        color: #B4A692;
        cursor: pointer;
        font-size: 13px;
        padding: 0 4px;
        line-height: 1;
      }
      #${STAGE_ID} .scc-set-close:hover {
        color: #FFF0D4;
      }
      #${STAGE_ID} .scc-set-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 6px 0;
      }
      #${STAGE_ID} .scc-set-sub {
        font-size: 10px;
        color: #9D9284;
        margin-top: -3px;
        margin-bottom: 5px;
      }
      #${STAGE_ID} .scc-set-btn,
      #${STAGE_ID} .scc-set-seg button {
        background: rgba(255, 232, 190, 0.08);
        border: 1px solid rgba(223, 166, 84, 0.34);
        color: #E5D9C4;
        border-radius: 6px;
        padding: 2px 7px;
        font-size: 11px;
        cursor: pointer;
        line-height: 1.35;
      }
      #${STAGE_ID} .scc-set-btn:hover,
      #${STAGE_ID} .scc-set-seg button:hover {
        background: rgba(232, 180, 96, 0.22);
        border-color: rgba(242, 194, 108, 0.65);
      }
      #${STAGE_ID} .scc-set-btn[data-active="1"],
      #${STAGE_ID} .scc-set-seg button[data-active="1"] {
        background: rgba(223, 166, 84, 0.32);
        border-color: #E5B460;
        color: #FFF4DC;
      }
      #${STAGE_ID} .scc-set-seg {
        display: inline-flex;
        gap: 3px;
      }
      #${STAGE_ID} .scc-set-step {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #${STAGE_ID} .scc-set-val {
        min-width: 30px;
        text-align: center;
        font-variant-numeric: tabular-nums;
        color: #F4DFBC;
      }
      #${STAGE_ID} .scc-set-foot {
        margin-top: 8px;
        padding-top: 7px;
        border-top: 1px solid rgba(223, 166, 84, 0.18);
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      #${STAGE_ID} .scc-set-help-toggle {
        width: 100%;
        text-align: left;
        background: rgba(255, 232, 190, 0.05);
        border: 1px solid rgba(223, 166, 84, 0.2);
        border-radius: 6px;
        color: #C7B9A2;
        font-size: 10.5px;
        padding: 3px 7px;
        margin-top: 6px;
        cursor: pointer;
      }
      #${STAGE_ID} .scc-set-help-toggle:hover {
        color: #F4DFBC;
        border-color: rgba(223, 166, 84, 0.45);
      }
      #${STAGE_ID} .scc-set-help-body {
        margin-top: 5px;
        padding: 6px 7px;
        border-radius: 6px;
        background: rgba(12, 16, 24, 0.65);
        border: 1px solid rgba(223, 166, 84, 0.16);
        font-size: 10px;
        line-height: 1.55;
        color: #B8AA95;
      }
      #${OVERLAY_ID} {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 99999;
        overflow: hidden;
      }
      #${OVERLAY_ID} .scc-drag-fish {
        position: fixed;
        width: ${fishCssW}px;
        height: ${fishCssH}px;
        margin-left: -${Math.round(fishCssW / 2)}px;
        margin-top: -${Math.round(fishCssH / 2)}px;
        image-rendering: pixelated;
        image-rendering: crisp-edges;
        filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.5));
        transform-origin: center center;
        display: none;
        pointer-events: none;
      }
      #${OVERLAY_ID} .scc-lure-firefly {
        position: fixed;
        width: 28px;
        height: 28px;
        margin-left: -14px;
        margin-top: -14px;
        display: none;
        pointer-events: none;
      }
      #${OVERLAY_ID} .scc-lure-firefly::before {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(255, 250, 185, 0.92) 0%, rgba(255, 212, 92, 0.46) 40%, rgba(235, 166, 56, 0) 74%);
      }
      #${OVERLAY_ID} .scc-lure-firefly::after {
        content: '';
        position: absolute;
        left: 11px;
        top: 11px;
        width: 6px;
        height: 6px;
        background: #FFFCE0;
        box-shadow: 0 0 8px 2px rgba(255, 232, 128, 0.95);
        image-rendering: pixelated;
      }
    `;
  }

  function ensureOverlay() {
    if (overlayEl && overlayEl.isConnected) return;
    overlayEl = D.getElementById(OVERLAY_ID);
    if (!overlayEl) {
      overlayEl = D.createElement('div');
      overlayEl.id = OVERLAY_ID;
      overlayEl.setAttribute('data-ag-ext-plugin', '1');
      overlayEl.setAttribute('data-ag-no-i18n', '');
      overlayEl.setAttribute('data-agi18n-ignore', 'true');
      overlayEl.setAttribute('aria-hidden', 'true');

      dragFishEl = D.createElement('img');
      dragFishEl.className = 'scc-drag-fish';
      dragFishEl.src = SPRITE_URIS.fish_treat;
      dragFishEl.draggable = false;

      lureCursorEl = D.createElement('div');
      lureCursorEl.className = 'scc-lure-firefly';

      overlayEl.appendChild(dragFishEl);
      overlayEl.appendChild(lureCursorEl);
      D.body?.appendChild(overlayEl);
    } else {
      dragFishEl = overlayEl.querySelector('.scc-drag-fish');
      lureCursorEl = overlayEl.querySelector('.scc-lure-firefly');
    }
  }

  function isElemVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = W.getComputedStyle?.(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) return false;
    const rect = el.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  }

  function isComposerVisible(el) {
    if (!isElemVisible(el)) return false;
    const rect = el.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 120 && rect.height > 24);
  }

  function isOverModalOverlay(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]'));
  }

  function getStageRect() {
    return (stageEl && stageEl.isConnected) ? stageEl.getBoundingClientRect() : null;
  }

  function getCatScreenRect(cachedSr) {
    const sr = cachedSr || getStageRect();
    if (!sr) return null;
    const cx = sr.left + state.catX * PIXEL_SCALE;
    // Tight accurate hitbox (±34px) covering full cat without overlapping adjacent coffee cup or oil lantern!
    return { left: cx - 34, right: cx + 34, top: sr.top + 10, bottom: sr.top + 116 };
  }

  function getJarScreenRect(cachedSr) {
    if (!jarVisible) return null;
    const sr = cachedSr || getStageRect();
    if (!sr) return null;
    const left = sr.left + jarX * PIXEL_SCALE - 6;
    const width = META.jarW * PIXEL_SCALE + 14;
    const height = META.jarH * PIXEL_SCALE + 14;
    const top = sr.top + Math.max(12, LEDGE_CSS - META.jarH * PIXEL_SCALE - 6);
    return { left, right: left + width, top, bottom: top + height };
  }

  function getLanternScreenRect(cachedSr) {
    const sr = cachedSr || getStageRect();
    if (!sr) return null;
    const { lanX } = getLanternPos();
    const width = META.lanW * PIXEL_SCALE + 12;
    const height = META.lanH * PIXEL_SCALE + 10;
    const left = sr.left + lanX * PIXEL_SCALE - 6;
    const top = sr.top + Math.max(12, LEDGE_CSS - height + 6);
    return { left, right: left + width, top, bottom: top + height };
  }

  function getCupScreenRect(cachedSr) {
    const sr = cachedSr || getStageRect();
    if (!sr) return null;
    const { cupX } = getCupPos();
    const width = META.cupW * PIXEL_SCALE + 10;
    const height = META.cupH * PIXEL_SCALE + 12;
    const left = sr.left + cupX * PIXEL_SCALE - 5;
    const top = sr.top + Math.max(12, LEDGE_CSS - height + 6);
    return { left, right: left + width, top, bottom: top + height };
  }

  function getSignalScreenRect(cachedSr) {
    const sig = getSignalPos();
    if (!sig.visible) return null;
    const sr = cachedSr || getStageRect();
    if (!sr) return null;
    const width = SIGNAL_W * PIXEL_SCALE + 12;
    const height = SIGNAL_H * PIXEL_SCALE + 10;
    const left = sr.left + sig.sigX * PIXEL_SCALE - 6;
    const top = sr.top + Math.max(12, LEDGE_CSS - height + 6);
    return { left, right: left + width, top, bottom: top + height };
  }

  function isPointInRect(x, y, r) {
    return Boolean(r && typeof x === 'number' && typeof y === 'number' && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  }

  function isPointInCat(x, y, sr) { return isPointInRect(x, y, getCatScreenRect(sr)); }
  function isPointInJar(x, y, sr) { return isPointInRect(x, y, getJarScreenRect(sr)); }
  function isPointInLantern(x, y, sr) { return isPointInRect(x, y, getLanternScreenRect(sr)); }
  function isPointInCup(x, y, sr) { return isPointInRect(x, y, getCupScreenRect(sr)); }
  function isPointInSignal(x, y, sr) { return isPointInRect(x, y, getSignalScreenRect(sr)); }

  function findPrimaryComposerCard() {
    const candidates = Array.from(
      D.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card, .surface-composer-card')
    ).filter(isComposerVisible);

    if (!candidates.length) {
      const fallback = Array.from(D.querySelectorAll('[data-testid="agent-input-box"]')).filter(isComposerVisible);
      return fallback[0] || null;
    }

    const active = D.activeElement;
    if (active) {
      for (const c of candidates) {
        if (c.contains(active) || c.closest('[data-testid="agent-input-box"]')?.contains(active)) {
          return c;
        }
      }
    }
    const nonDialog = candidates.filter((c) => !c.closest('[role="dialog"]'));
    return nonDialog[0] || candidates[0];
  }

  function syncPropHitboxes() {
    if (!stageEl) return;
    if (jarHitboxEl) {
      setStyleCached(jarHitboxEl, 'display', 'jarDisplay', jarVisible ? 'block' : 'none');
      setStyleCached(jarHitboxEl, 'left', 'jarLeft', `${Math.round(jarX * PIXEL_SCALE) - 6}px`);
    }
    const { lanX } = getLanternPos();
    const { cupX } = getCupPos();
    if (lanternHitboxEl) {
      setStyleCached(lanternHitboxEl, 'left', 'lanLeft', `${Math.round(lanX * PIXEL_SCALE) - 6}px`);
    }
    if (cupHitboxEl) {
      setStyleCached(cupHitboxEl, 'left', 'cupLeft', `${Math.round(cupX * PIXEL_SCALE) - 5}px`);
    }
    if (signalHitboxEl) {
      const sig = getSignalPos();
      if (sig.visible) {
        setStyleCached(signalHitboxEl, 'display', 'sigDisplay', 'block');
        setStyleCached(signalHitboxEl, 'left', 'sigLeft', `${Math.round(sig.sigX * PIXEL_SCALE) - 6}px`);
      } else {
        setStyleCached(signalHitboxEl, 'display', 'sigDisplay', 'none');
        if (state.signalHovered) {
          state.signalHovered = false;
          stageEl.removeAttribute('data-signal-hovered');
        }
      }
    }
  }

  function measureLeftTopObstruction(card) {
    if (!card) return 0;
    const cardRect = card.getBoundingClientRect?.();
    if (!cardRect || cardRect.width <= 0) return 0;

    const bandTop = cardRect.top - 58;
    const bandBottom = cardRect.top + 8;
    const maxPillStartX = cardRect.left + cardRect.width * 0.72;

    const scopes = [];
    const ib = card.closest?.('[data-testid="agent-input-box"]') || null;
    const stopAt = ib?.parentElement || card.parentElement || null;
    let cur = card;
    for (let depth = 0; cur && depth < 5; depth++) {
      const parent = cur.parentElement;
      if (!parent || parent === D.body || parent === D.documentElement) break;
      for (const ch of parent.children || []) {
        if (ch === cur) break;
        if (ch.id === STAGE_ID || ch.hidden || ch.style?.display === 'none') continue;
        if (ch.getAttribute?.('data-testid') === 'autoscroll-viewport') continue;
        scopes.push(ch);
      }
      if (parent === stopAt) break;
      cur = parent;
    }

    let maxRightCss = 0;
    const pillSel = 'button, [role="button"], [role="combobox"], a';
    for (const root of scopes) {
      const rr = root.getBoundingClientRect?.();
      const rrBottom = rr ? (rr.bottom ?? (rr.top + rr.height)) : 0;
      if (rr && rr.height > 0 && (rrBottom < bandTop || rr.top > bandBottom)) continue;
      const elems = [];
      if (root.matches?.(pillSel)) elems.push(root);
      for (const b of root.querySelectorAll?.(pillSel) || []) elems.push(b);
      for (const b of elems) {
        if (b.closest?.('#' + STAGE_ID + ', [id^="agy-beautify-"], [data-ag-owned="1"]')) continue;
        if (!isElemVisible(b)) continue;
        const r = b.getBoundingClientRect?.();
        if (!r || r.width <= 1 || r.height <= 1) continue;
        const rRight = r.right ?? (r.left + r.width);
        const rBottom = r.bottom ?? (r.top + r.height);
        if (rBottom < bandTop || r.top > bandBottom) continue;
        if (rRight <= cardRect.left + 2 || r.left >= maxPillStartX) continue;
        if (r.width >= cardRect.width * 0.85) continue;
        const relRight = rRight - cardRect.left;
        if (relRight > maxRightCss) maxRightCss = relRight;
      }
    }

    if (maxRightCss <= 0) return 0;
    return Math.ceil((maxRightCss + 8) / PIXEL_SCALE);
  }

  function updateStageGeometry() {
    if (!anchorEl || !canvasEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const newCssW = Math.max(220, Math.round(rect.width));
    const newLogW = Math.max(146, Math.round(newCssW / PIXEL_SCALE));
    if (newCssW !== cssW || canvasEl.width !== newLogW * BACK_S) {
      cssW = newCssW;
      logW = newLogW;
      canvasEl.width = logW * BACK_S;
      canvasEl.height = LOG_H * BACK_S;
      if (ctx) ctx.imageSmoothingEnabled = false;
    }

    leftObstructionLogX = measureLeftTopObstruction(anchorEl);

    const prevHome = state.homeX;
    state.homeX = logW - 44;
    state.maxPatrolX = state.homeX;
    const lanX = state.homeX - 92;

    const baseLeftX = leftObstructionLogX > 0 ? Math.max(10, leftObstructionLogX) : 10;
    const propPairWidth = META.jarW + 7 + SIGNAL_W;
    const fitsBeforeLantern = (baseLeftX + propPairWidth + 12) <= lanX;

    if (leftObstructionLogX > 0) {
      // Shift jar & signal post right of top-left pills (e.g. New Chat host/workspace selectors);
      // gracefully hide only if too narrow to fit between the pills and the right-side oil lantern.
      jarVisible = logW >= 188 && fitsBeforeLantern;
      signalVisible = jarVisible;
      jarX = baseLeftX;
    } else {
      jarVisible = logW >= 188;
      signalVisible = logW >= 188;
      jarX = 10;
    }

    const jarSafeMin = jarVisible
      ? (jarX + META.jarW + SIGNAL_W + 25)
      : (leftObstructionLogX > 0 ? (leftObstructionLogX + 20) : 48);
    state.minPatrolX = Math.min(state.homeX - 24, jarSafeMin);

    if (!state.initializedPos) {
      state.catX = state.homeX;
      state.targetX = state.homeX;
      state.initializedPos = true;
    } else if (prevHome > 0) {
      const delta = state.homeX - prevHome;
      state.catX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, state.catX + delta));
      state.targetX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, state.targetX + delta));
      if (state.treat) {
        state.treat.x = Math.max(24, Math.min(logW - 24, state.treat.x + delta));
        if (typeof state.treat.stopX === 'number') {
          state.treat.stopX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, state.treat.stopX + delta));
        }
      }
      if (state.propTask && typeof state.propTask.targetX === 'number') {
        state.propTask.targetX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, state.propTask.targetX + delta));
      }
    }
    syncPropHitboxes();
  }

  function detachAnchor() {
    if (resizeObs) { try { resizeObs.disconnect(); } catch {} resizeObs = null; }
    if (anchorEl) {
      try { anchorEl.removeAttribute('data-scc-anchor'); } catch {}
      if (anchorHadStaticPos) { try { anchorEl.style.removeProperty('position'); } catch {} }
    }
    anchorEl = null;
    anchorHadStaticPos = false;
  }

  function ensureMounted() {
    if (destroyed) return false;
    const target = findPrimaryComposerCard();
    if (!target) {
      if (stageEl?.isConnected) stageEl.remove();
      detachAnchor();
      return false;
    }
    ensureOverlay();

    if (!stageEl) {
      stageEl = D.createElement('div');
      stageEl.id = STAGE_ID;
      stageEl.setAttribute('data-ag-ext-plugin', '1');
      stageEl.setAttribute('data-ag-no-i18n', '');
      stageEl.setAttribute('data-agi18n-ignore', 'true');
      stageEl.setAttribute('aria-hidden', 'true');

      canvasEl = D.createElement('canvas');
      canvasEl.className = 'scc-canvas';
      ctx = canvasEl.getContext('2d');
      if (ctx) ctx.imageSmoothingEnabled = false;

      rimCanvas = D.createElement('canvas');
      rimCanvas.width = META.catW * BACK_S;
      rimCanvas.height = META.catH * BACK_S;
      rimCtx = rimCanvas.getContext('2d');
      if (rimCtx) rimCtx.imageSmoothingEnabled = false;

      hitboxEl = D.createElement('div');
      hitboxEl.className = 'scc-hitbox';
      hitboxEl.setAttribute('data-ag-ext-plugin', '1');

      jarHitboxEl = D.createElement('div');
      jarHitboxEl.className = 'scc-jar-hitbox';
      jarHitboxEl.setAttribute('data-ag-ext-plugin', '1');

      lanternHitboxEl = D.createElement('div');
      lanternHitboxEl.className = 'scc-lantern-hitbox';
      lanternHitboxEl.setAttribute('data-ag-ext-plugin', '1');

      cupHitboxEl = D.createElement('div');
      cupHitboxEl.className = 'scc-cup-hitbox';
      cupHitboxEl.setAttribute('data-ag-ext-plugin', '1');

      signalHitboxEl = D.createElement('div');
      signalHitboxEl.className = 'scc-signal-hitbox';
      signalHitboxEl.setAttribute('data-ag-ext-plugin', '1');

      settingsEl = D.createElement('div');
      settingsEl.className = 'scc-settings';
      settingsEl.setAttribute('data-ag-ext-plugin', '1');
      settingsEl.setAttribute('data-ag-no-i18n', '');
      settingsEl.setAttribute('data-agi18n-ignore', 'true');

      restorePillEl = D.createElement('button');
      restorePillEl.className = 'scc-restore-pill';
      restorePillEl.type = 'button';
      restorePillEl.setAttribute('data-ag-ext-plugin', '1');
      restorePillEl.setAttribute('data-ag-no-i18n', '');
      restorePillEl.setAttribute('data-agi18n-ignore', 'true');
      restorePillEl.textContent = '唤回黑猫站长';
      restorePillEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applySettingsPatch({ hidden: false });
      });

      stageEl.appendChild(canvasEl);
      stageEl.appendChild(lanternHitboxEl);
      stageEl.appendChild(cupHitboxEl);
      stageEl.appendChild(signalHitboxEl);
      stageEl.appendChild(hitboxEl);
      stageEl.appendChild(jarHitboxEl);
      stageEl.appendChild(settingsEl);
      stageEl.appendChild(restorePillEl);

      bindJarInteractions(jarHitboxEl);
      applyHiddenUiState();
      renderSettingsPanel();
    }

    if (anchorEl !== target || !stageEl.isConnected || stageEl.parentElement !== target) {
      detachAnchor();
      const computedPos = W.getComputedStyle?.(target)?.position;
      if (!computedPos || computedPos === 'static') {
        target.style.position = 'relative';
        anchorHadStaticPos = true;
      }
      target.setAttribute('data-scc-anchor', '1');
      target.appendChild(stageEl);
      anchorEl = target;
      updateStageGeometry();
      if (typeof W.ResizeObserver === 'function') {
        resizeObs = new W.ResizeObserver(() => updateStageGeometry());
        resizeObs.observe(target);
      }
    }
    return true;
  }

  function clientToStageLogical(clientX, clientY) {
    if (!stageEl) return { lx: state.catX, ly: LEDGE_LY - 10 };
    const sr = stageEl.getBoundingClientRect();
    return {
      lx: (clientX - sr.left) / PIXEL_SCALE,
      ly: (clientY - sr.top) / PIXEL_SCALE,
    };
  }

  function spawnHearts(cx, cy, count = 3) {
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 9;
      particles.push({
        kind: i === 2 ? 'note' : 'heart',
        x: cx + spread + (Math.random() - 0.5) * 4,
        y: cy - 22 - Math.random() * 8,
        vx: spread * 0.0008 + (Math.random() - 0.5) * 0.005,
        vy: -0.016 - Math.random() * 0.006,
        born: now + i * 90,
        life: 1180,
      });
    }
  }

  function spawnCrumbs(cx, cy) {
    const now = performance.now();
    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI * (0.2 + Math.random() * 0.6);
      const spd = 0.014 + Math.random() * 0.02;
      particles.push({
        kind: 'crumb',
        color: i % 2 === 0 ? '#E8C07A' : '#C99652',
        x: cx + (Math.random() - 0.5) * 6,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        g: 0.00011,
        born: now,
        life: 520,
      });
    }
  }

  function spawnSparkles(cx, cy, count = 7) {
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + 0.25;
      particles.push({
        kind: 'spark',
        x: cx,
        y: cy,
        vx: Math.cos(ang) * 0.022,
        vy: Math.sin(ang) * 0.022 - 0.01,
        born: now,
        life: 620,
      });
    }
  }

  function spawnDustPuffs(cx, cy, dir, count = 4) {
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      particles.push({
        kind: 'dust',
        x: cx + (Math.random() - 0.5) * 8,
        y: cy - Math.random() * 3,
        vx: (-dir * 0.012) + (Math.random() - 0.5) * 0.012,
        vy: -0.008 - Math.random() * 0.008,
        born: now,
        life: 420,
      });
    }
  }

  function spawnSighPuff(cx, cy, dir) {
    const now = performance.now();
    for (let i = 0; i < 3; i++) {
      particles.push({
        kind: 'sigh',
        x: cx + dir * (10 + i * 2),
        y: cy - i * 2,
        vx: dir * (0.009 + i * 0.002),
        vy: -0.006 - i * 0.002,
        born: now + i * 70,
        life: 820,
      });
    }
  }

  function spawnEmberSparks(cx, cy, count = 8) {
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * (0.12 + Math.random() * 0.76);
      const spd = 0.016 + Math.random() * 0.022;
      particles.push({
        kind: 'ember',
        color: i % 3 === 0 ? '#FFE28A' : i % 2 === 0 ? '#FF8A3D' : '#F04E2A',
        x: cx + (Math.random() - 0.5) * 4,
        y: cy + (Math.random() - 0.5) * 3,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        g: 0.00008,
        born: now + i * 24,
        life: 520 + Math.random() * 180,
      });
    }
  }

  function spawnRefillSparkles(cx, cy, count = 10) {
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      const spd = 0.018 + Math.random() * 0.016;
      particles.push({
        kind: 'spark',
        x: cx + (Math.random() - 0.5) * 10,
        y: cy + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.014,
        born: now + i * 45,
        life: 720,
      });
    }
  }

  function spawnSleepZ() {
    particles.push({ kind: 'sleepZ', x: state.catX + 12, y: 40, vx: 0.005, vy: -0.011, born: performance.now(), life: 1500 });
  }

  function cancelPropTask() {
    state.propTask = null;
    state.watchSteamUntil = 0;
  }

  function wakeFromSleepIfNeeded() {
    if (!pretendSleep) return;
    pretendSleep = false;
    state.sleepApproaching = false;
    try { W.localStorage?.setItem(SLEEP_STORAGE_KEY, '0'); } catch {}
    computeHostMode(performance.now());
  }

  // Hover tooltips intentionally disabled for full visual immersion (v12.1).
  function updateLanternTipText() {}
  function updateSignalTipText() {}
  function updateTooltipText() {}

  function applyHiddenUiState() {
    if (!stageEl) return;
    if (settings.hidden) {
      closeSettingsPanel();
      stopFireflyLure();
      cancelFishDrag();
      stageEl.setAttribute('data-hidden', '1');
    } else {
      stageEl.removeAttribute('data-hidden');
      state.lastTime = performance.now();
      state.lastRenderAt = 0;
    }
  }

  function applySettingsPatch(patch, persist = true) {
    const prevFocus = settings.focusMode;
    settings = normalizeSettings({ ...settings, ...patch });
    if (persist) saveSettings();
    applyHiddenUiState();
    if (settings.focusMode && !prevFocus) {
      cancelPropTask();
      if (state.act === 'walk') {
        state.targetX = state.homeX;
      }
    }
    state.focusTimer.durationMs = settings.focusMinutes * 60000;
    if (!settings.focusTimerEnabled) {
      state.focusTimer.active = false;
      state.focusTimer.ended = false;
      state.focusTimer.reminded = false;
    }
    state.nightFactor = isNightNow() ? 1 : 0;
    renderSettingsPanel();
    updateSignalTipText();
    updateTooltipText();
  }

  function closeSettingsPanel() {
    if (!state.settingsOpen) return;
    state.settingsOpen = false;
    stageEl?.removeAttribute('data-settings-open');
  }

  function openSettingsPanel() {
    if (!stageEl || !settingsEl || settings.hidden) return;
    const sig = getSignalPos();
    const leftCss = Math.max(8, Math.min(cssW - 258, Math.round(sig.sigX * PIXEL_SCALE) - 10));
    settingsEl.style.left = `${leftCss}px`;
    state.settingsOpen = true;
    renderSettingsPanel();
    stageEl.setAttribute('data-settings-open', '1');
  }

  function toggleSettingsPanel() {
    if (state.settingsOpen) closeSettingsPanel();
    else openSettingsPanel();
  }

  function renderSettingsPanel() {
    if (!settingsEl) return;
    while (settingsEl.children.length) settingsEl.children[0].remove();

    const mk = (tag, cls, text) => {
      const el = D.createElement(tag);
      if (cls) el.className = cls;
      if (text !== undefined) el.textContent = text;
      el.setAttribute('data-ag-ext-plugin', '1');
      return el;
    };

    const head = mk('div', 'scc-set-head');
    head.appendChild(mk('span', '', '站台信号灯 · 桌宠设置'));
    const closeBtn = mk('button', 'scc-set-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeSettingsPanel(); });
    head.appendChild(closeBtn);
    settingsEl.appendChild(head);

    // 1. Focus mode
    const rowFocus = mk('div', 'scc-set-row');
    rowFocus.appendChild(mk('span', '', '专注免打扰'));
    const btnFocus = mk('button', 'scc-set-btn', settings.focusMode ? '已开启' : '关闭');
    btnFocus.type = 'button';
    btnFocus.setAttribute('data-active', settings.focusMode ? '1' : '0');
    btnFocus.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ focusMode: !settings.focusMode }); });
    rowFocus.appendChild(btnFocus);
    settingsEl.appendChild(rowFocus);
    settingsEl.appendChild(mk('div', 'scc-set-sub', '屏蔽自主溜达与道具彩蛋，保留手动交互'));

    // 2. Station bell sound (default OFF) + preview button
    const rowBell = mk('div', 'scc-set-row');
    rowBell.appendChild(mk('span', '', '站台小铜铃提示音'));
    const bellGrp = mk('span', 'scc-set-step');
    const btnTestBell = mk('button', 'scc-set-btn', '试听');
    btnTestBell.type = 'button';
    btnTestBell.addEventListener('click', (e) => { e.stopPropagation(); playStationBell('done', true); });
    const btnBell = mk('button', 'scc-set-btn', settings.bellSound ? '开启' : '静音');
    btnBell.type = 'button';
    btnBell.setAttribute('data-active', settings.bellSound ? '1' : '0');
    btnBell.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !settings.bellSound;
      applySettingsPatch({ bellSound: next });
      if (next) playStationBell('done', true);
    });
    bellGrp.appendChild(btnTestBell);
    bellGrp.appendChild(btnBell);
    rowBell.appendChild(bellGrp);
    settingsEl.appendChild(rowBell);
    settingsEl.appendChild(mk('div', 'scc-set-sub', '任务完成 / 等待审批时轻响一声'));

    // 3. Amber threshold stepper
    const rowAmb = mk('div', 'scc-set-row');
    rowAmb.appendChild(mk('span', '', '黄灯阈值'));
    const ambStep = mk('span', 'scc-set-step');
    const ambDec = mk('button', 'scc-set-btn', '−');
    ambDec.type = 'button';
    ambDec.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ amberThreshold: settings.amberThreshold - 5 }); });
    const ambVal = mk('span', 'scc-set-val', `${settings.amberThreshold}%`);
    const ambInc = mk('button', 'scc-set-btn', '+');
    ambInc.type = 'button';
    ambInc.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ amberThreshold: settings.amberThreshold + 5 }); });
    ambStep.appendChild(ambDec); ambStep.appendChild(ambVal); ambStep.appendChild(ambInc);
    rowAmb.appendChild(ambStep);
    settingsEl.appendChild(rowAmb);

    // 4. Red threshold stepper
    const rowRed = mk('div', 'scc-set-row');
    rowRed.appendChild(mk('span', '', '红灯阈值'));
    const redStep = mk('span', 'scc-set-step');
    const redDec = mk('button', 'scc-set-btn', '−');
    redDec.type = 'button';
    redDec.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ redThreshold: settings.redThreshold - 5 }); });
    const redVal = mk('span', 'scc-set-val', `${settings.redThreshold}%`);
    const redInc = mk('button', 'scc-set-btn', '+');
    redInc.type = 'button';
    redInc.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ redThreshold: settings.redThreshold + 5 }); });
    redStep.appendChild(redDec); redStep.appendChild(redVal); redStep.appendChild(redInc);
    rowRed.appendChild(redStep);
    settingsEl.appendChild(rowRed);

    // 5. Day/Night ambience selector (auto = 19:00 nighttime!)
    const rowDn = mk('div', 'scc-set-row');
    rowDn.appendChild(mk('span', '', '昼夜光影'));
    const dnSeg = mk('span', 'scc-set-seg');
    for (const [mKey, mLbl] of [['auto', '19:00自动'], ['night', '深夜'], ['day', '日间']]) {
      const b = mk('button', '', mLbl);
      b.type = 'button';
      b.setAttribute('data-active', settings.dayNightMode === mKey ? '1' : '0');
      b.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ dayNightMode: mKey }); });
      dnSeg.appendChild(b);
    }
    rowDn.appendChild(dnSeg);
    settingsEl.appendChild(rowDn);
    settingsEl.appendChild(mk('div', 'scc-set-sub', isNightNow() ? '当前：深夜暖光氛围（萤火虫与提灯全亮）' : '当前：日间柔和氛围（19:00 后自动入夜）'));

    // 6. Coffee cup focus/break timer (toggle + duration stepper + quick presets)
    const rowFt = mk('div', 'scc-set-row');
    rowFt.appendChild(mk('span', '', '咖啡专注计时'));
    const btnFt = mk('button', 'scc-set-btn', settings.focusTimerEnabled ? '已开启' : '关闭');
    btnFt.type = 'button';
    btnFt.setAttribute('data-active', settings.focusTimerEnabled ? '1' : '0');
    btnFt.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextEn = !settings.focusTimerEnabled;
      if (!nextEn) {
        state.focusTimer.active = false;
        state.focusTimer.ended = false;
        state.focusTimer.reminded = false;
      }
      applySettingsPatch({ focusTimerEnabled: nextEn });
    });
    rowFt.appendChild(btnFt);
    settingsEl.appendChild(rowFt);

    if (settings.focusTimerEnabled) {
      const rowFtDur = mk('div', 'scc-set-row');
      rowFtDur.appendChild(mk('span', '', '专注时长'));
      const ftStep = mk('span', 'scc-set-step');
      const ftDec = mk('button', 'scc-set-btn', '−');
      ftDec.type = 'button';
      ftDec.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ focusMinutes: settings.focusMinutes - 5 }); });
      const ftVal = mk('span', 'scc-set-val', `${settings.focusMinutes}m`);
      const ftInc = mk('button', 'scc-set-btn', '+');
      ftInc.type = 'button';
      ftInc.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ focusMinutes: settings.focusMinutes + 5 }); });
      ftStep.appendChild(ftDec); ftStep.appendChild(ftVal); ftStep.appendChild(ftInc);
      rowFtDur.appendChild(ftStep);
      settingsEl.appendChild(rowFtDur);

      const rowFtPre = mk('div', 'scc-set-row');
      rowFtPre.appendChild(mk('span', '', '快捷档位'));
      const ftSeg = mk('span', 'scc-set-seg');
      for (const mins of [25, 45, 60]) {
        const pb = mk('button', '', `${mins}m`);
        pb.type = 'button';
        pb.setAttribute('data-active', settings.focusMinutes === mins ? '1' : '0');
        pb.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ focusMinutes: mins }); });
        ftSeg.appendChild(pb);
      }
      rowFtPre.appendChild(ftSeg);
      settingsEl.appendChild(rowFtPre);

      const remMs = getFocusRemainingMs(Date.now());
      const ftHint = state.focusTimer.ended
        ? '咖啡已变凉，点击咖啡杯续杯开启新一轮'
        : state.focusTimer.active
          ? `进行中：约剩余 ${Math.max(1, Math.ceil(remMs / 60000))} 分钟（热气随余量渐弱）`
          : '点击咖啡杯续杯后开始计时，变凉时猫会伸懒腰提醒';
      settingsEl.appendChild(mk('div', 'scc-set-sub', ftHint));
    } else {
      settingsEl.appendChild(mk('div', 'scc-set-sub', '已关闭计时，咖啡杯保持常驻柔和热气'));
    }

    // 6b. Collapsible Interaction Cheat Sheet (keeps main canvas 100% tooltip-free while preventing forgetting!)
    const helpBtn = mk('button', 'scc-set-help-toggle', state.helpOpen ? '▾ 交互速查（点击收起）' : '▸ 交互速查（完整玩法指南）');
    helpBtn.type = 'button';
    helpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.helpOpen = !state.helpOpen;
      renderSettingsPanel();
    });
    settingsEl.appendChild(helpBtn);
    if (state.helpOpen) {
      const helpBody = mk('div', 'scc-set-help-body');
      const items = [
        '• 猫咪：滑动抚摸 / 单击萤火虫逗猫 / 双击回工位 / 右键假睡',
        '• 小鱼干罐（周额度）：按住拖出喂猫；空罐(<5%)点击触发委屈扒罐，右键晃罐强行掉一条',
        '• 煤油提灯（5h额度）：随余量变暗至余烬飘烟；点击熄灭后猫仍会拍亮',
        '• 咖啡杯（模型+专注）：茶签/奶泡随模型档位变化；点击续杯开启专注计时',
        '• 信号灯（上下文）：左键试灯 / 右键打开本设置菜单',
      ];
      for (const line of items) helpBody.appendChild(mk('div', '', line));
      settingsEl.appendChild(helpBody);
    }

    // 7. Footer: Hide pet cleanly (with 1-click restore pill!)
    const foot = mk('div', 'scc-set-foot');
    const qParts = [];
    if (state.fiveHourDetected) qParts.push(`5h:${state.fiveHourPct}%`);
    if (state.weeklyDetected) qParts.push(`周:${state.weeklyPct}%`);
    const qSuffix = qParts.length ? ` · ${qParts.join(' ')}` : '';
    const ctxText = state.contextDetected
      ? `上下文：${state.contextPct}%${qSuffix}`
      : (qParts.length ? `原生额度：${qParts.join(' ')}` : '原生遥测：等待会话');
    foot.appendChild(mk('span', '', ctxText));
    const btnHide = mk('button', 'scc-set-btn', '临时隐藏桌宠');
    btnHide.type = 'button';
    btnHide.addEventListener('click', (e) => { e.stopPropagation(); applySettingsPatch({ hidden: true }); });
    foot.appendChild(btnHide);
    settingsEl.appendChild(foot);
  }

  // ---- v12.1 INTERACTIVE LANTERN, COFFEE & RAILWAY SIGNAL POST TRIGGERS ----
  function getLanternSitSpot() {
    const { lanX } = getLanternPos();
    // Completely unblocked! Railway signal post stands beside the left treat jar.
    const leftX = lanX - 22;
    if (leftX >= state.minPatrolX) return { x: leftX, faceDir: 1 };
    return { x: Math.min(state.maxPatrolX, lanX + META.lanW + 20), faceDir: -1 };
  }

  function getCoffeeSitSpot() {
    const { cupX } = getCupPos();
    // Calibrated from exact sprite paw bounds (sniff_1 paws=-30, recoil paws=-24, cupW=24):
    // At cupX + cupW + 32, front paws sit >= +2px outside saucer during deep sniff and +8px clear during bitter recoil!
    return { x: Math.min(state.maxPatrolX, Math.max(state.minPatrolX, cupX + META.cupW + 32)), faceDir: -1 };
  }

  function getSignalSitSpot() {
    const sig = getSignalPos();
    // Calibrated from bat_0/1/2 paw bounds (-26/-30/-28): body clears signal post by +9px while extended paw taps post cleanly!
    return { x: Math.min(state.maxPatrolX, Math.max(state.minPatrolX, sig.sigX + SIGNAL_W + 24)), faceDir: -1 };
  }

  function getJarSitSpot() {
    // Positioned right next to the treat jar so cat can paw/lean against the glass when empty or pat it happily on refill!
    const ideal = jarX + META.jarW + 24;
    return { x: Math.min(state.maxPatrolX, Math.max(jarX + META.jarW + 18, ideal)), faceDir: -1 };
  }

  // Checks whether stretching at (cx, faceDir) would overlap the coffee cup, oil lantern, or signal post!
  // stretch_0..3 extends 30px forward (paws) and 31px backward (rump/tail).
  function wouldStretchOverlapProp(cx, faceDir) {
    const leftEdge = cx - (faceDir < 0 ? 30 : 31);
    const rightEdge = cx + (faceDir < 0 ? 31 : 30);
    const { cupX } = getCupPos();
    const { lanX } = getLanternPos();
    const sig = getSignalPos();
    const overlaps = (a0, a1, b0, b1) => a0 < b1 && a1 > b0;
    if (overlaps(leftEdge, rightEdge, cupX - 1, cupX + META.cupW + 1)) return true;
    if (overlaps(leftEdge, rightEdge, lanX - 1, lanX + META.lanW + 1)) return true;
    if (sig.visible && overlaps(leftEdge, rightEdge, sig.sigX - 1, sig.sigX + SIGNAL_W + 1)) return true;
    return false;
  }

  // Safe stretch starter: never stretches front paws through the coffee cup or oil lantern!
  function beginSafeStretch(now, allowWalkAway = true) {
    if (!wouldStretchOverlapProp(state.catX, state.facing)) {
      setAct('stretch');
      state.actStartedAt = now;
      state.actEndsAt = now + 2400;
      return;
    }
    if (!wouldStretchOverlapProp(state.catX, -state.facing)) {
      state.facing = -state.facing;
      setAct('stretch');
      state.actStartedAt = now;
      state.actEndsAt = now + 2400;
      return;
    }
    if (allowWalkAway) {
      // Step clear to homeX (which is +10px clear of cup!) and stretch there cleanly
      state.targetX = state.homeX;
      state.walkSpeed = 28;
      state.postWalkAct = 'stretch';
      setAct('walk');
    } else {
      // Immediate wake fallback: gently sit cleanly if cramped
      setAct('sit');
      state.nextAutoActAt = now + 7000;
    }
  }

  function startPropTask(kind, now, extra = null) {
    if (pretendSleep || settings.hidden || state.lure.active || state.drag || state.treat) return false;
    const isPlayerTriggered = (kind === 'empty_jar_sad' || kind === 'relight');
    if (!isPlayerTriggered && (state.hostMode === 'busy' || state.hostMode === 'waiting')) return false;
    if (isPlayerTriggered && (state.hostMode === 'busy' || state.hostMode === 'waiting')) return false;
    state.returningHome = false;
    state.nuzzleUntil = 0;

    if (kind === 'empty_jar_sad') {
      if (!jarVisible) return false;
      const spot = getJarSitSpot();
      const dist = Math.abs(spot.x - state.catX);
      state.propTask = {
        kind: 'empty_jar_sad',
        phase: dist > 6 ? 'move' : 'sad',
        targetX: spot.x,
        faceDir: spot.faceDir,
        startedAt: now,
        subAt: now,
        tapsDone: 0,
      };
      if (dist > 6) {
        setAct(dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk');
      } else {
        state.catX = spot.x;
        state.facing = spot.faceDir;
        setAct('prop_jar_sad');
        spawnSighPuff(state.catX, 40, -1);
      }
      updateTooltipText();
      return true;
    }

    if (kind === 'weekly_reset_celebrate') {
      if (!jarVisible) {
        spawnHearts(state.catX, 34, 3);
        spawnSparkles(state.catX, 36, 7);
        return true;
      }
      const spot = getJarSitSpot();
      const dist = Math.abs(spot.x - state.catX);
      state.propTask = {
        kind: 'weekly_reset_celebrate',
        phase: dist > 6 ? 'move' : 'pat',
        targetX: spot.x,
        faceDir: spot.faceDir,
        startedAt: now,
        subAt: now,
        tapsDone: 0,
      };
      if (dist > 6) {
        setAct(dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk');
      } else {
        state.catX = spot.x;
        state.facing = spot.faceDir;
        setAct('prop_bat');
      }
      return true;
    }

    if (kind === 'five_hour_reset_celebrate') {
      const { lanCenterX } = getLanternPos();
      state.facing = lanCenterX < state.catX ? -1 : 1;
      spawnHearts(state.catX, 34, 2);
      spawnSparkles(state.catX, 36, 7);
      beginSafeStretch(now, true);
      return true;
    }

    if (kind === 'focus_break_stretch') {
      const { cupCenterX } = getCupPos();
      state.facing = cupCenterX < state.catX ? -1 : 1;
      beginSafeStretch(now, true);
      return true;
    }

    if (kind === 'signal_switch') {
      const sig = getSignalPos();
      if (!sig.visible) {
        if (extra?.targetAspect) state.displayedSignalAspect = extra.targetAspect;
        return false;
      }
      const spot = getSignalSitSpot();
      state.facing = sig.sigCenterX < state.catX ? -1 : 1;
      state.earFlickUntil = now + 260;
      state.propTask = {
        kind: 'signal_switch',
        phase: 'notice',
        targetX: spot.x,
        faceDir: spot.faceDir,
        targetAspect: extra?.targetAspect || getDesiredSignalAspect(),
        startedAt: now,
        subAt: now + 620,
        tapsDone: 0,
      };
      setAct('focus');
      return true;
    }

    if (kind === 'relight') {
      const spot = getLanternSitSpot();
      const { lanCenterX } = getLanternPos();
      state.facing = lanCenterX < state.catX ? -1 : 1;
      state.propTask = {
        kind: 'relight',
        phase: 'notice',
        targetX: spot.x,
        faceDir: spot.faceDir,
        startedAt: now,
        subAt: now + 1250,
        tapsDone: 0,
      };
      setAct('focus');
      updateTooltipText();
      return true;
    }

    if (kind === 'coffee_sniff' || kind === 'steam_bat') {
      const spot = getCoffeeSitSpot();
      const dist = Math.abs(spot.x - state.catX);
      state.propTask = {
        kind,
        phase: dist > 6 ? 'move' : 'action',
        targetX: spot.x,
        faceDir: spot.faceDir,
        startedAt: now,
        subAt: now,
        tapsDone: 0,
      };
      if (dist > 6) {
        setAct(dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk');
      } else {
        state.catX = spot.x;
        state.facing = spot.faceDir;
        setAct(kind === 'coffee_sniff' ? 'prop_sniff' : 'prop_bat');
      }
      updateTooltipText();
      return true;
    }

    if (kind === 'lantern_warm') {
      if (state.lanternOff) return false;
      const spot = getLanternSitSpot();
      const dist = Math.abs(spot.x - state.catX);
      state.propTask = {
        kind: 'lantern_warm',
        phase: dist > 6 ? 'move' : 'action',
        targetX: spot.x,
        faceDir: spot.faceDir,
        startedAt: now,
        subAt: now,
        tapsDone: 0,
      };
      if (dist > 6) {
        setAct(dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk');
      } else {
        state.catX = spot.x;
        state.facing = spot.faceDir;
        setAct('prop_warm');
      }
      updateTooltipText();
      return true;
    }
    return false;
  }

  function handleLanternClick(now) {
    const { lanCenterX, lanY } = getLanternPos();
    state.lanternWobbleUntil = now + 260;
    if (state.lanternOff) {
      state.lanternOff = false;
      if (state.fiveHourTier === 0) spawnEmberSparks(lanCenterX, lanY + META.lanH * 0.56, 7);
      else spawnSparkles(lanCenterX, lanY + META.lanH * 0.55, 7);
      if (state.propTask?.kind === 'relight') {
        cancelPropTask();
        setAct('sit');
      }
    } else {
      state.lanternOff = true;
      spawnDustPuffs(lanCenterX, lanY + 4, 1, 3);
      if (state.propTask?.kind === 'lantern_warm') {
        cancelPropTask();
        setAct('sit');
      }
      // Priority: right-click sleep > player active interactions (relight works at ALL 5h tiers, never locked!)
      if (!pretendSleep && !state.lure.active && !state.drag && !state.treat && state.hostMode !== 'busy' && state.hostMode !== 'waiting') {
        startPropTask('relight', now);
      }
    }
    updateLanternTipText();
    updateTooltipText();
  }

  function handleCupClick(now) {
    const { cupCenterX } = getCupPos();
    state.cupJiggleUntil = now + 280;
    state.cupRefillSteamUntil = now + 4200;
    state.cupClickCount++;

    // Start or reset focus/break timer when enabled (uses wall-clock Date.now() to stay accurate across background tabs)
    if (settings.focusTimerEnabled) {
      state.focusTimer.active = true;
      state.focusTimer.startedAt = Date.now();
      state.focusTimer.durationMs = settings.focusMinutes * 60000;
      state.focusTimer.ended = false;
      state.focusTimer.reminded = false;
      if (state.settingsOpen) renderSettingsPanel();
    }

    // Immediate rich rising burst of warm coffee steam!
    for (let i = 0; i < 5; i++) {
      steamPuffs.push({
        x: cupCenterX + (Math.random() - 0.5) * 6,
        y: LEDGE_LY - META.cupH + 1 - i * 2.5,
        vx: (Math.random() - 0.5) * 0.004,
        vy: -0.0155 - Math.random() * 0.004,
        swayPhase: Math.random() * Math.PI * 2,
        born: now + i * 55,
        life: 2200,
        thick: true,
      });
    }

    if (!pretendSleep && !state.lure.active && !state.drag && !state.treat && state.hostMode !== 'busy' && state.hostMode !== 'waiting') {
      const spot = getCoffeeSitSpot();
      const nearCup = Math.abs(state.catX - spot.x) <= 44;
      state.watchSteamUntil = now + 3400;
      const canPreemptTask = !state.propTask || state.propTask.kind === 'lantern_warm' || state.propTask.kind === 'weekly_reset_celebrate';
      if (nearCup && canPreemptTask) {
        if (state.propTask) cancelPropTask();
        // Alternate delightful nearby reactions on cup click: watch -> bat steam -> sniff & bitter recoil!
        const mode = state.cupClickCount % 3;
        if (mode === 2) startPropTask('steam_bat', now);
        else if (mode === 0) startPropTask('coffee_sniff', now);
        else {
          state.facing = cupCenterX < state.catX ? -1 : 1;
          setAct('sit');
          updateTooltipText();
        }
      } else if (!state.propTask) {
        state.facing = cupCenterX < state.catX ? -1 : 1;
        updateTooltipText();
      }
    }
  }

  function handleJarRightClick(now) {
    if (!jarVisible) return;
    const jarY = LEDGE_LY - META.jarH + 2;
    const jarCenterX = jarX + META.jarW * 0.5;
    if (!isWeeklyJarEmpty()) {
      // Gentle playful rattle when jar still has treats
      state.jarShakeUntil = now + 220;
      return;
    }
    // Empty jar (<5% weekly quota): right-click shakes jar vigorously to force-drop 1 emergency fish treat!
    state.jarHardShakeUntil = now + 520;
    spawnCrumbs(jarCenterX, jarY + 8);
    spawnSparkles(jarCenterX, jarY + 6, 5);
    if (pretendSleep) return; // Priority: right-click pretend sleep > player interactions
    if (state.hostMode === 'busy' || state.hostMode === 'waiting') return;
    dropTreatOnGround(jarX + META.jarW + 20, jarY + 6);
  }

  function handleSignalClick(now) {
    const sig = getSignalPos();
    if (!sig.visible) return;
    const cur = getActiveSignalAspect(now);
    const order = ['green', 'amber', 'red'];
    const next = order[(order.indexOf(cur) + 1) % order.length];
    state.signalTestAspect = next;
    state.signalTestUntil = now + 4500;
    const lensY = sig.sigY + (next === 'red' ? 6 : next === 'amber' ? 10 : 14);
    spawnSparkles(sig.sigCenterX, lensY, 4);
    if (!pretendSleep && !state.lure.active && !state.drag && !state.treat && !state.propTask && (state.act === 'sit' || state.act === 'focus')) {
      state.signalGlanceUntil = now + 2200;
      state.earFlickUntil = now + 220;
    }
    updateSignalTipText();
    updateTooltipText();
  }

  function scatterSteamNear(cx, dir) {
    for (const s of steamPuffs) {
      if (Math.abs(s.x - cx) < 28) {
        s.vx = (s.vx || 0) + dir * (0.014 + Math.random() * 0.01);
        s.vy -= 0.004;
      }
    }
  }

  // ---- FIREFLY LURE ----
  function startFireflyLure(clientX, clientY) {
    // Priority: right-click pretend sleep > player interactions (right-click cat to wake)
    if (pretendSleep) return;
    cancelFishDrag();
    cancelPropTask();
    state.returningHome = false;
    state.treat = null;
    state.nuzzleUntil = 0;
    state.strokeAccum = 0;
    state.doneUntil = 0;
    computeHostMode(performance.now());

    const now = performance.now();
    const pos = clientToStageLogical(clientX, clientY);
    state.lure.active = true;
    state.lure.trapped = false;
    state.lure.clientX = clientX;
    state.lure.clientY = clientY;
    state.lure.renderX = clientX;
    state.lure.renderY = clientY;
    state.lure.lx = pos.lx;
    state.lure.ly = pos.ly;
    state.lure.lastMoveAt = now;
    state.lure.inRange = true;

    state.hunt.focusMs = 0;
    state.hunt.wiggleMs = 0;
    state.hunt.wiggleNeedMs = 1750 + Math.random() * 450;
    state.hunt.pounceAirY = 0;
    state.hunt.pounceTiltDeg = 0;
    state.hunt.caught = false;
    state.hunt.lastTrackLx = pos.lx;

    ensureOverlay();
    if (lureCursorEl) {
      lureCursorEl.style.display = 'block';
      lureCursorEl.style.left = `${Math.round(clientX)}px`;
      lureCursorEl.style.top = `${Math.round(clientY)}px`;
    }
    setAct('hunt_crouch');
    spawnSparkles(pos.lx, Math.max(6, Math.min(LEDGE_LY - 4, pos.ly)), 6);
    updateTooltipText();
  }

  function stopFireflyLure() {
    if (!state.lure.active) return;
    state.lure.active = false;
    state.lure.trapped = false;
    state.hunt.pounceAirY = 0;
    state.hunt.pounceTiltDeg = 0;
    if (lureCursorEl) lureCursorEl.style.display = 'none';
    if (state.act.startsWith('hunt_')) {
      setAct('sit');
      state.nextAutoActAt = performance.now() + 7000;
    }
    updateTooltipText();
  }

  function recallCatHome(now) {
    if (pretendSleep) return;
    stopFireflyLure();
    cancelFishDrag();
    cancelPropTask();
    state.treat = null;
    state.nuzzleUntil = 0;
    state.doneUntil = 0;
    state.strokeAccum = 0;
    computeHostMode(now);

    const dist = Math.abs(state.homeX - state.catX);
    if (dist <= 4) {
      state.catX = state.homeX;
      state.facing = -1;
      state.returningHome = false;
      setAct(state.hostMode === 'focused' ? 'focus' : 'sit');
      impulseSquash(1.07, 0.93);
      state.nextAutoActAt = now + 24000;
      spawnSparkles(state.catX, 34, 5);
      updateTooltipText();
      return;
    }

    state.returningHome = true;
    state.returnRun = dist >= FAR_RUN_DIST;
    state.targetX = state.homeX;
    state.facing = state.homeX < state.catX ? -1 : 1;
    state.runSpeedCur = 0;
    state.lastRunFrameIdx = -1;
    setAct(state.returnRun ? 'return_run' : 'return_walk');
    updateTooltipText();
  }

  function feedDirectlyAtCat(now, sourceLx) {
    wakeFromSleepIfNeeded();
    stopFireflyLure();
    cancelPropTask();
    state.returningHome = false;
    state.doneUntil = 0;
    computeHostMode(now);
    state.nuzzleUntil = 0;

    if (typeof sourceLx === 'number' && Math.abs(sourceLx - state.catX) > 4) {
      state.facing = sourceLx < state.catX ? -1 : 1;
    }
    const fishX = Math.max(18, Math.min(logW - 18, state.catX + state.facing * 12));
    state.treat = {
      x: fishX,
      landX: fishX,
      stopX: state.catX,
      shouldRun: false,
      y: LEDGE_LY - 1,
      vx: 0,
      vy: 0,
      bounces: 2,
      grounded: true,
      eatStart: now,
      lickStart: 0,
      lastCrumbTick: -1,
    };
    setAct('feed_eat');
    spawnSparkles(state.catX + state.facing * 10, LEDGE_LY - 10, 6);
    updateTooltipText();
  }

  function dropTreatOnGround(landLx, startLy) {
    wakeFromSleepIfNeeded();
    stopFireflyLure();
    cancelPropTask();
    state.returningHome = false;
    state.doneUntil = 0;
    computeHostMode(performance.now());
    state.nuzzleUntil = 0;

    const minTreatX = jarVisible ? (jarX + META.jarW + 10) : 20;
    const maxTreatX = logW - 22;
    const landX = Math.max(minTreatX, Math.min(maxTreatX, landLx));
    const dropY = Math.max(6, Math.min(LEDGE_LY - 2, typeof startLy === 'number' ? startLy : 20));
    const alreadyOnGround = dropY >= LEDGE_LY - 3;

    const dir = landX < state.catX ? -1 : 1;
    const rawStopX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, landX - dir * 13));
    const travelDist = (rawStopX - state.catX) * dir;
    const needsMove = travelDist > 2.5;
    const stopX = needsMove ? rawStopX : state.catX;
    const shouldRun = needsMove && travelDist >= FAR_RUN_DIST;

    state.treat = {
      x: landX,
      landX,
      stopX,
      shouldRun,
      y: dropY,
      vx: 0,
      vy: alreadyOnGround ? 0 : -0.015,
      bounces: alreadyOnGround ? 2 : 0,
      grounded: alreadyOnGround,
      eatStart: 0,
      lickStart: 0,
      lastCrumbTick: -1,
    };
    state.facing = dir;
    if (!needsMove && alreadyOnGround) {
      setAct('feed_eat');
      state.treat.eatStart = performance.now();
    } else {
      setAct(shouldRun ? 'feed_run' : 'feed_approach');
    }
    updateTooltipText();
  }

  function cancelFishDrag() {
    if (!state.drag) return;
    state.drag = null;
    suppressClicksUntil = performance.now() + 360;
    if (leftClickTimer) {
      clearTimeout(leftClickTimer);
      leftClickTimer = 0;
      lastLeftClickAt = 0;
    }
    if (dragFishEl) dragFishEl.style.display = 'none';
    if (state.act === 'beg') {
      setAct('sit');
      state.nextAutoActAt = performance.now() + 8000;
    }
    updateTooltipText();
  }

  function startFishDrag(e) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();

    // Empty jar (<5% weekly quota): no fish dragged out; triggers sad empty-jar pawing Easter egg!
    if (isWeeklyJarEmpty()) {
      state.jarShakeUntil = now + 280;
      spawnDustPuffs(jarX + META.jarW * 0.5, LEDGE_LY - META.jarH + 10, 1, 2);
      if (pretendSleep) return; // Priority: right-click pretend sleep > player interactions
      stopFireflyLure();
      state.treat = null;
      if (state.hostMode !== 'busy' && state.hostMode !== 'waiting') {
        cancelPropTask();
        startPropTask('empty_jar_sad', now);
      }
      return;
    }

    if (pretendSleep) return; // Priority: right-click pretend sleep > player interactions
    stopFireflyLure();
    cancelPropTask();
    state.doneUntil = 0;
    computeHostMode(now);

    const pos = clientToStageLogical(e.clientX, e.clientY);
    state.drag = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      lx: pos.lx,
      ly: pos.ly,
      moved: false,
      pointerId: e.pointerId ?? null,
    };
    ensureOverlay();
    if (dragFishEl) {
      dragFishEl.style.display = 'block';
      dragFishEl.style.left = `${Math.round(e.clientX)}px`;
      dragFishEl.style.top = `${Math.round(e.clientY)}px`;
      dragFishEl.style.transform = 'rotate(-10deg)';
    }
    if (state.hostMode !== 'busy' && state.hostMode !== 'waiting') {
      state.treat = null;
      state.nuzzleUntil = 0;
      state.facing = pos.lx < state.catX ? -1 : 1;
      setAct('beg');
    }
    updateTooltipText();
  }

  function togglePretendSleep(now, persist = true) {
    stopFireflyLure();
    cancelFishDrag();
    cancelPropTask();
    state.returningHome = false;
    pretendSleep = !pretendSleep;
    if (persist) {
      try { W.localStorage?.setItem(SLEEP_STORAGE_KEY, pretendSleep ? '1' : '0'); } catch {}
    }
    if (pretendSleep) {
      state.treat = null;
      state.nuzzleUntil = 0;
      state.strokeAccum = 0;
      state.hostMode = 'sleep';
      // Walk/run back to cozy home spot beside the dimmed nightlight lantern before curling into a loaf!
      const distHome = Math.abs(state.homeX - state.catX);
      if (distHome > 6) {
        state.sleepApproaching = true;
        state.runSpeedCur = 0;
        state.lastRunFrameIdx = -1;
        setAct(distHome >= FAR_RUN_DIST ? 'sleep_run' : 'sleep_walk');
      } else {
        state.catX = state.homeX;
        state.facing = -1;
        state.sleepApproaching = false;
        setAct('sleep');
        spawnSleepZ();
      }
    } else {
      state.sleepApproaching = false;
      state.hostMode = 'idle';
      state.facing = -1;
      beginSafeStretch(now, false);
      state.nextAutoActAt = now + 11000;
      spawnSparkles(state.catX, 34);
    }
    updateTooltipText();
  }

  // ---- CAPTURE-PHASE WINDOW INPUT HANDLERS ----
  function isEventInSettingsUi(target) {
    return Boolean(target && typeof target.closest === 'function' && target.closest('.scc-settings, .scc-restore-pill'));
  }

  function handleWindowPointerDownCapture(e) {
    if (destroyed || isOverModalOverlay(e.target)) return;
    if (isEventInSettingsUi(e.target)) return;
    const sr = getStageRect();
    if (state.settingsOpen && !isPointInSignal(e.clientX, e.clientY, sr)) {
      closeSettingsPanel();
    }
    if (settings.hidden || !sr) return;
    if (e.button === 2 && (isPointInCat(e.clientX, e.clientY, sr) || isPointInJar(e.clientX, e.clientY, sr) || isPointInLantern(e.clientX, e.clientY, sr) || isPointInCup(e.clientX, e.clientY, sr) || isPointInSignal(e.clientX, e.clientY, sr))) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      return;
    }
    if (e.button === 0 && (e.detail || 0) >= 2 && isPointInCat(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      return;
    }
    if (e.button === 0 && !state.drag && isPointInJar(e.clientX, e.clientY, sr)) {
      startFishDrag(e);
    }
  }

  function handleWindowMouseUpCapture(e) {
    if (destroyed || settings.hidden || isOverModalOverlay(e.target) || isEventInSettingsUi(e.target)) return;
    if (e.button !== 2) return;
    const sr = getStageRect();
    if (!sr) return;
    if (isPointInCat(e.clientX, e.clientY, sr) || isPointInJar(e.clientX, e.clientY, sr) || isPointInLantern(e.clientX, e.clientY, sr) || isPointInCup(e.clientX, e.clientY, sr) || isPointInSignal(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    }
  }

  function handleWindowDblClickCapture(e) {
    if (destroyed || settings.hidden || isOverModalOverlay(e.target) || isEventInSettingsUi(e.target)) return;
    if (isPointInCat(e.clientX, e.clientY)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    }
  }

  function handleWindowClickCapture(e) {
    if (destroyed || settings.hidden || state.drag || isOverModalOverlay(e.target) || isEventInSettingsUi(e.target)) return;
    if (performance.now() < suppressClicksUntil) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      return;
    }
    if (e.button !== undefined && e.button !== 0) return;
    const sr = getStageRect();
    if (!sr) return;

    // Priority 1: Cat hitbox (single click = firefly lure, double click = recall home)
    if (isPointInCat(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();

      const now = performance.now();
      if (leftClickTimer && now - lastLeftClickAt <= 280) {
        clearTimeout(leftClickTimer);
        leftClickTimer = 0;
        lastLeftClickAt = 0;
        recallCatHome(now);
        return;
      }
      lastLeftClickAt = now;
      const cx = e.clientX;
      const cy = e.clientY;
      if (leftClickTimer) clearTimeout(leftClickTimer);
      leftClickTimer = setTimeout(() => {
        leftClickTimer = 0;
        lastLeftClickAt = 0;
        if (destroyed) return;
        if (state.lure.active) stopFireflyLure();
        else startFireflyLure(cx, cy);
      }, 240);
      return;
    }

    // Priority 2: Antique Oil Lantern click (extinguish/relight + cat pats back on!)
    if (isPointInLantern(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      handleLanternClick(performance.now());
      return;
    }

    // Priority 3: Steaming Coffee Cup click (refill steam burst + cat watches/interacts!)
    if (isPointInCup(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      handleCupClick(performance.now());
      return;
    }

    // Priority 4: Vintage Railway Signal Post click (cycle lamp check green -> amber -> red!)
    if (isPointInSignal(e.clientX, e.clientY, sr)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      handleSignalClick(performance.now());
    }
  }

  function handleWindowContextMenuCapture(e) {
    if (destroyed || settings.hidden || isOverModalOverlay(e.target) || isEventInSettingsUi(e.target)) return;
    const sr = getStageRect();
    if (!sr) return;
    const onCat = isPointInCat(e.clientX, e.clientY, sr);
    const onSignal = isPointInSignal(e.clientX, e.clientY, sr);
    const onJar = isPointInJar(e.clientX, e.clientY, sr);
    const onProp = onSignal || onJar || isPointInLantern(e.clientX, e.clientY, sr) || isPointInCup(e.clientX, e.clientY, sr);
    if (onCat || onProp) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      if (onCat) {
        closeSettingsPanel();
        if (state.lure.active) stopFireflyLure();
        else togglePretendSleep(performance.now());
      } else if (onSignal) {
        toggleSettingsPanel();
      } else if (onJar) {
        closeSettingsPanel();
        handleJarRightClick(performance.now());
      }
      return;
    }
    if (state.settingsOpen) closeSettingsPanel();
    if (state.lure.active) stopFireflyLure();
  }

  function updateHoverAndPetting(clientX, clientY, target, cachedSr) {
    const sr = cachedSr || getStageRect();
    if (!sr) return;
    const blocked = isOverModalOverlay(target);
    const inJar = !blocked && isPointInJar(clientX, clientY, sr);
    if (inJar !== state.jarHovered) {
      state.jarHovered = inJar;
      if (inJar) stageEl?.setAttribute('data-jar-hovered', '1');
      else stageEl?.removeAttribute('data-jar-hovered');
    }

    const inCat = !blocked && !state.drag && isPointInCat(clientX, clientY, sr);
    const inLantern = !blocked && !state.drag && !inCat && isPointInLantern(clientX, clientY, sr);
    const inCup = !blocked && !state.drag && !inCat && !inLantern && isPointInCup(clientX, clientY, sr);
    const inSignal = !blocked && !state.drag && !inCat && !inLantern && !inCup && !inJar && isPointInSignal(clientX, clientY, sr);

    if (inLantern !== state.lanternHovered) {
      state.lanternHovered = inLantern;
      if (inLantern) { updateLanternTipText(); stageEl?.setAttribute('data-lantern-hovered', '1'); }
      else stageEl?.removeAttribute('data-lantern-hovered');
    }
    if (inCup !== state.cupHovered) {
      state.cupHovered = inCup;
      if (inCup) stageEl?.setAttribute('data-cup-hovered', '1');
      else stageEl?.removeAttribute('data-cup-hovered');
    }
    if (inSignal !== state.signalHovered) {
      state.signalHovered = inSignal;
      if (inSignal) { updateSignalTipText(); stageEl?.setAttribute('data-signal-hovered', '1'); }
      else stageEl?.removeAttribute('data-signal-hovered');
    }

    if (inCat !== state.hovered) {
      state.hovered = inCat;
      if (inCat) {
        stageEl?.setAttribute('data-hovered', '1');
        state.lastStrokeX = null;
        state.lastStrokeDir = 0;
        state.strokeAccum = 0;
        state.heartStrokeAccum = 0;
        updateTooltipText();
      } else {
        stageEl?.removeAttribute('data-hovered');
        state.lastStrokeX = null;
        state.lastStrokeDir = 0;
        state.strokeAccum = 0;
        state.heartStrokeAccum = 0;
        if (state.act === 'nuzzle') {
          state.nuzzleUntil = 0;
          setAct(state.hostMode === 'focused' ? 'focus' : 'sit');
          state.nextAutoActAt = performance.now() + 7000;
          updateTooltipText();
        }
      }
    }

    if (!inCat || pretendSleep || state.lure.active || state.drag) return;
    if (state.hostMode === 'busy' || state.hostMode === 'waiting') return;
    if (state.treat) return;

    const pos = clientToStageLogical(clientX, clientY);
    const rel = (pos.lx - state.catX) / 26;
    state.mouseRelSide = Math.max(-1, Math.min(1, rel));

    if (state.lastStrokeX !== null) {
      const rawDx = pos.lx - state.lastStrokeX;
      const absDx = Math.abs(rawDx);
      if (absDx > 0.8 && absDx < 24) {
        const dir = Math.sign(rawDx);
        const reversed = state.lastStrokeDir !== 0 && dir !== state.lastStrokeDir;
        state.lastStrokeDir = dir;
        state.strokeAccum += absDx + (reversed ? 8 : 0);

        const now = performance.now();
        if (state.act !== 'nuzzle' && state.strokeAccum >= 14) {
          cancelPropTask();
          state.doneUntil = 0;
          computeHostMode(now);
          setAct('nuzzle');
          state.nuzzleUntil = now + 1250;
          state.heartStrokeAccum = 0;
          spawnHearts(state.catX + state.mouseRelSide * 8, 36, 3);
          updateTooltipText();
        } else if (state.act === 'nuzzle') {
          state.nuzzleUntil = Math.max(state.nuzzleUntil, now + 1100);
          state.heartStrokeAccum += absDx;
          if (state.heartStrokeAccum >= 26) {
            state.heartStrokeAccum = 0;
            spawnHearts(state.catX + state.mouseRelSide * 8, 34, 1);
          }
        }
      }
    }
    state.lastStrokeX = pos.lx;
  }

  function handleWindowPointerMove(e) {
    if (destroyed || settings.hidden) return;
    const sr = getStageRect();
    if (!sr) return;
    const lx = (e.clientX - sr.left) / PIXEL_SCALE;
    const ly = (e.clientY - sr.top) / PIXEL_SCALE;
    if (state.drag) {
      const dx = e.clientX - state.drag.startClientX;
      const dy = e.clientY - state.drag.startClientY;
      if (Math.hypot(dx, dy) > 6) state.drag.moved = true;
      const vx = e.clientX - state.drag.clientX;
      state.drag.clientX = e.clientX;
      state.drag.clientY = e.clientY;
      state.drag.lx = lx;
      state.drag.ly = ly;
      if (dragFishEl) {
        const tilt = Math.max(-28, Math.min(28, -10 + vx * 0.9));
        dragFishEl.style.left = `${Math.round(e.clientX)}px`;
        dragFishEl.style.top = `${Math.round(e.clientY)}px`;
        dragFishEl.style.transform = `rotate(${tilt.toFixed(1)}deg)`;
      }
      if (state.act === 'beg') {
        state.facing = lx < state.catX ? -1 : 1;
      }
    }

    if (state.lure.active) {
      state.lure.clientX = e.clientX;
      state.lure.clientY = e.clientY;
      state.lure.lx = lx;
      state.lure.ly = ly;
      state.lure.lastMoveAt = performance.now();
      state.lure.inRange = (lx >= -32 && lx <= logW + 32 && ly >= -110 && ly <= LOG_H + 64);
    }

    updateHoverAndPetting(e.clientX, e.clientY, e.target, sr);
  }

  function handleWindowPointerUp(e) {
    if (destroyed || !state.drag) return;
    const d = state.drag;
    const pos = clientToStageLogical(e.clientX ?? d.clientX, e.clientY ?? d.clientY);
    state.drag = null;
    suppressClicksUntil = performance.now() + 360;
    if (leftClickTimer) {
      clearTimeout(leftClickTimer);
      leftClickTimer = 0;
      lastLeftClickAt = 0;
    }
    if (dragFishEl) dragFishEl.style.display = 'none';

    if (!d.moved) {
      dropTreatOnGround(jarX + META.jarW + 18, 22);
      return;
    }

    const backInJar = jarVisible && pos.lx <= jarX + META.jarW + 4 && pos.ly >= -20 && pos.ly <= LOG_H + 24;
    const outOfBounds = pos.lx < -24 || pos.lx > logW + 24 || pos.ly > LOG_H + 65 || pos.ly < -180;
    if (backInJar || outOfBounds) {
      if (state.act === 'beg') setAct('sit');
      updateTooltipText();
      return;
    }

    const overCat = Math.abs(pos.lx - state.catX) <= 32 && pos.ly >= -45 && pos.ly <= LOG_H + 26;
    if (overCat) {
      feedDirectlyAtCat(performance.now(), pos.lx);
      return;
    }

    dropTreatOnGround(pos.lx, pos.ly);
  }

  function handleWindowKeyDown(e) {
    if (destroyed) return;
    if (e.key === 'Escape') {
      if (state.settingsOpen) closeSettingsPanel();
      if (state.drag) cancelFishDrag();
      if (state.lure.active) stopFireflyLure();
    }
  }

  // Multi-window live state synchronization via localStorage 'storage' events!
  function handleWindowStorage(e) {
    if (destroyed || !e) return;
    if (e.key === SLEEP_STORAGE_KEY) {
      const nextSleep = e.newValue === '1';
      if (nextSleep !== pretendSleep) {
        togglePretendSleep(performance.now(), false);
      }
    } else if (e.key === SETTINGS_STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        applySettingsPatch(parsed, false);
      } catch {}
    }
  }

  function bindJarInteractions(el) {
    if (USE_POINTER) {
      el.addEventListener('pointerdown', startFishDrag);
    } else {
      el.addEventListener('mousedown', (e) => {
        if (!state.drag && e.button === 0) startFishDrag(e);
      });
    }
  }

  function parseResetTimestampMs(raw) {
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw > 1e11 ? raw : (raw > 1e8 ? raw * 1000 : 0);
    }
    const parsed = Date.parse(String(raw));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  function parseModelBrandAndEffort(rawLabel, explicitEffort = '') {
    const label = String(rawLabel || '').replace(/\s+/g, ' ').trim();
    const effortSrc = `${String(explicitEffort || '').trim()} ${label}`.trim();
    // Exact Antigravity model roster: Orchestrator checked BEFORE Gemini Neon since "Orchestrator Gemini Neon" contains both!
    let brand = 'default';
    if (/orchestrator/i.test(label)) brand = 'orchestrator';
    else if (/claude|opus|sonnet|haiku|anthropic/i.test(label)) brand = 'claude';
    else if (/\bneon\b/i.test(label)) brand = 'neon';
    else if (/\bcarbon\b/i.test(label)) brand = 'carbon';
    else if (/\bhelium\b/i.test(label)) brand = 'helium';
    else if (/\bhydrogen\b/i.test(label)) brand = 'hydrogen';
    else if (/gemini|flash|pro/i.test(label)) brand = 'gemini';

    let effort = 'normal';
    if (/xhigh|extra[\s-]*high|ultra|超高|极高|超深/i.test(effortSrc)) effort = 'xhigh';
    else if (/\b(?:high|max|thinking)\b|(?:^|[\s(（·\-/])(?:深度思考|高思考|思考|高)(?:[\s)）·\-/]|$)/i.test(effortSrc)) effort = 'high';
    else if (/\b(?:low|lite|minimal)\b|(?:^|[\s(（·\-/])(?:低思考|极低|最低|低)(?:[\s)）·\-/]|$)/i.test(effortSrc)) effort = 'low';
    else if (/\b(?:medium|med)\b|(?:^|[\s(（·\-/])(?:中思考|中等|中)(?:[\s)）·\-/]|$)/i.test(effortSrc)) effort = 'medium';
    else if (/\bauto\b|(?:^|[\s(（·\-/])自动(?:[\s)）·\-/]|$)/i.test(effortSrc)) effort = 'auto';

    return { label, brand, effort };
  }

  function extractCleanTriggerText(el) {
    if (!el) return '';
    const attrLabel = el.getAttribute?.('data-model-label');
    if (attrLabel && String(attrLabel).trim()) return String(attrLabel).trim();
    const raw = String(el.textContent || el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
    return raw.replace(/^\d{1,2}[A-Z][a-z]?\s+/, '').trim();
  }

  function readModelAndEffort(card) {
    let rawLabel = '';
    let explicitEffort = '';

    const inputBox = card?.closest?.('[data-testid="agent-input-box"]') || card || null;
    const conv = card?.closest?.('[data-testid="conversation-view"]') || D.querySelector?.('[data-testid="conversation-view"]') || null;
    const trigger =
      inputBox?.querySelector?.('[data-testid="model-selector-trigger"]') ||
      conv?.querySelector?.('[data-testid="model-selector-trigger"]') ||
      D.querySelector?.('[data-testid="model-selector-trigger"]') ||
      null;

    if (trigger) {
      // 1. Prefer native Antigravity React selector state when present, then clean DOM text
      const fiberModel = readReactFiberProp(trigger, (p) => {
        const cand = p.value && typeof p.value === 'object' ? p.value : p;
        const sm = cand.selectedModel;
        if (typeof sm === 'string' && sm.trim()) return sm.trim();
        if (sm && typeof sm === 'object') {
          const lbl = sm.label || sm.displayName || sm.name || '';
          if (lbl) return String(lbl).trim();
        }
        return null;
      });
      rawLabel = fiberModel || extractCleanTriggerText(trigger);
    }

    const effBar =
      inputBox?.querySelector?.('[data-testid="orchestrator-effort-bar"]') ||
      conv?.querySelector?.('[data-testid="orchestrator-effort-bar"]') ||
      D.querySelector?.('[data-testid="orchestrator-effort-bar"]') ||
      null;
    if (effBar) {
      const activeEff = effBar.querySelector?.('[aria-pressed="true"], [data-state="on"], [data-active="true"]');
      if (activeEff) explicitEffort = activeEff.getAttribute?.('data-effort') || activeEff.textContent || '';
    }

    // 2. Fallback to native Antigravity conversation SQLite model metadata
    if (!rawLabel && nativeTelemetry.modelName) {
      rawLabel = String(nativeTelemetry.modelName).trim();
    }

    if (!rawLabel || rawLabel === '—' || rawLabel === '-') {
      return { modelName: '', modelBrand: 'default', effortTier: 'normal', modelDetected: false };
    }
    const parsed = parseModelBrandAndEffort(rawLabel, explicitEffort);
    return {
      modelName: parsed.label,
      modelBrand: parsed.brand,
      effortTier: parsed.effort,
      modelDetected: true,
    };
  }

  function readQuotaWindowObj(b, nowWall) {
    if (!b || typeof b !== 'object' || b.available === false || b.disabled) return null;
    const resetAtMs = parseResetTimestampMs(b.resetAtMs ?? b.resetAt ?? b.resetTime);
    if (b.expired || (resetAtMs > 0 && resetAtMs <= nowWall)) {
      return { pct: 100, resetAtMs, etaMs: 0, expired: true };
    }
    const raw = Number(b.remaining ?? b.remainingFraction);
    if (!Number.isFinite(raw)) return null;
    const frac = raw > 1.0001 ? Math.min(1, raw / 100) : Math.max(0, Math.min(1, raw));
    const pct = Math.round(frac * 100);
    const etaMs = resetAtMs > 0 ? Math.max(0, resetAtMs - nowWall) : null;
    return { pct, resetAtMs, etaMs, expired: false };
  }

  function classifyQuotaGroupKind(g) {
    if (!g || typeof g !== 'object') return 'other';
    const text = [
      g.id, g.groupId, g.name, g.label, g.displayName, g.description,
      g.windows?.['5h']?.id || g.fiveHour?.id,
      g.windows?.weekly?.id || g.weekly?.id,
    ].filter(Boolean).join(' ');
    if (/claude|opus|sonnet|haiku|anthropic|3p-/i.test(text)) return 'claude';
    if (/gemini|google|neon|carbon|hydrogen|helium|orchestrator|wtu/i.test(text)) return 'gemini';
    return 'other';
  }

  function resolveActiveQuotaGroup(groups, modelLabel) {
    if (!Array.isArray(groups) || !groups.length) return null;
    const list = groups.filter((g) => g && typeof g === 'object');
    if (!list.length) return null;
    const ms = String(modelLabel || '').toLowerCase();
    // Exact token match against native group description (e.g. "Models within this group: Gemini Neon, ...")
    if (ms) {
      const modelCore = ms.replace(/\s*(?:\([^)]*\)|高|中|低|超高|high|medium|low|xhigh)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
      if (modelCore.length >= 4) {
        const byDesc = list.find((g) => String(g.description || '').toLowerCase().includes(modelCore));
        if (byDesc) return byDesc;
      }
    }
    const byKind = (k) => list.find((g) => classifyQuotaGroupKind(g) === k);
    if (/claude|opus|sonnet|haiku|anthropic/.test(ms)) {
      const cl = byKind('claude');
      if (cl) return cl;
    } else if (/gemini|carbon|hydrogen|neon|helium|orchestrator|pro|flash/.test(ms)) {
      const gm = byKind('gemini');
      if (gm) return gm;
    }
    return list.find((g) => (g.windows?.['5h'] || g.fiveHour || g.windows?.weekly || g.weekly)) || byKind('gemini') || list[0];
  }

  function readQuotaMetrics(modelLabel) {
    const nowWall = Date.now();
    const groups = Array.isArray(nativeTelemetry.groups) ? nativeTelemetry.groups : [];
    let fiveHour = null;
    let weekly = null;
    let quotaGroup = '';

    if (groups.length) {
      const grp = resolveActiveQuotaGroup(groups, modelLabel);
      if (grp) {
        quotaGroup = String(grp.id || grp.name || classifyQuotaGroupKind(grp) || 'default');
        fiveHour = readQuotaWindowObj(grp.windows?.['5h'] || grp.fiveHour, nowWall);
        weekly = readQuotaWindowObj(grp.windows?.weekly || grp.weekly, nowWall);
      }
    }

    return { fiveHour, weekly, quotaGroup };
  }

  function readHostMetrics(card) {
    const model = readModelAndEffort(card);
    const quota = readQuotaMetrics(model.modelName);
    const activeCid = readActiveConversationId(card);
    const teleCid = String(nativeTelemetry.conversationId || '').toLowerCase();
    const isNewConversation = !activeCid || (teleCid === activeCid && Boolean(nativeTelemetry.isNewConversation));
    const cidMatches = Boolean(activeCid && teleCid && activeCid === teleCid);
    const contextDetected = cidMatches && Boolean(nativeTelemetry.contextDetected);
    const contextPct = contextDetected ? Math.min(100, Math.max(0, Math.round(Number(nativeTelemetry.contextPct) || 0))) : 0;
    const tokPerSec = cidMatches && Number.isFinite(Number(nativeTelemetry.tokPerSec)) ? Math.max(0, Number(nativeTelemetry.tokPerSec)) : 0;

    return {
      tokPerSec,
      contextPct,
      contextDetected,
      isNewConversation,
      contextSource: contextDetected ? 'antigravity-native' : null,
      ...model,
      ...quota,
    };
  }

  function detectStreaming(card) {
    if (!card) return false;
    const inputBox = card.closest('[data-testid="agent-input-box"]') || card;
    const conv = card.closest('[data-testid="conversation-view"]') || D.querySelector('[data-testid="conversation-view"]');

    const stopSel = '[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"], button:has(.lucide-square)';
    try {
      for (const btn of inputBox.querySelectorAll(stopSel)) {
        if (isElemVisible(btn) && !btn.disabled) return true;
      }
    } catch {
      for (const btn of inputBox.querySelectorAll('[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"]')) {
        if (isElemVisible(btn) && !btn.disabled) return true;
      }
    }

    const globalCancel = D.querySelector('button[data-testid="input-cancel-button"]');
    if (globalCancel && isElemVisible(globalCancel) && !globalCancel.disabled) return true;

    for (const btn of inputBox.querySelectorAll('button[aria-label], button[title]')) {
      if (!isElemVisible(btn) || btn.disabled) continue;
      const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`;
      if (/\b(?:stop|cancel)\b|停止|取消生成|中止/i.test(label)) return true;
    }

    if (conv) {
      const spinSel = '[data-testid="status-loading-spinner"], [data-testid="agent-loading"], [data-testid*="subagent"] .animate-spin, [data-testid*="background-task"] .animate-spin';
      for (const el of conv.querySelectorAll(spinSel)) {
        if (el.closest?.('[id^="agy-beautify-"], [data-ag-owned="1"], [data-ag-prism-pulse-bar], #' + STAGE_ID)) continue;
        if (isElemVisible(el)) return true;
      }
    }

    // Detect Antigravity live "Waiting for N background task(s)/subagent(s)" queue banner &
    // tail "Working..." / "Thinking..." status lines (which remain visible even when Stop button hides!).
    const excludeBodySel = '[id^="agy-beautify-"], [data-ag-owned="1"], [data-ag-prism-pulse-bar], [data-testid="planner-response-text"], [data-testid="user-message"], .prose, pre, code, textarea, input, #' + STAGE_ID;
    const waitingBgRe = /正在等待\s*\d+\s*(?:个)?\s*(?:background\s*task|后台任务|subagent|子代理)|waiting\s+for\s+\d+\s*(?:background\s*task|subagent)/i;
    const liveStatusRe = /^(?:[.…·•\s]*)?(?:正在工作|正在思考|思考中|处理中|生成中|working|thinking|generating)(?:[.…\s]*)$/i;

    // 1. Check composer & queued-message wrapper right above the input box
    const queueRoot = inputBox.parentElement?.parentElement || inputBox.parentElement || inputBox;
    if (queueRoot && typeof queueRoot.querySelectorAll === 'function') {
      const qNodes = queueRoot.querySelectorAll('div, span, p');
      const qLimit = Math.min(qNodes.length, 64);
      for (let i = 0; i < qLimit; i++) {
        const el = qNodes[i];
        if (el.children && el.children.length > 3) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 220) continue;
        if (!waitingBgRe.test(txt)) continue;
        if (el.closest?.(excludeBodySel)) continue;
        if (isElemVisible(el)) return true;
      }
    }

    // 2. Check only the tail of conversation-view for active "... 正在工作" / "正在思考" / waiting indicators
    if (conv && typeof conv.querySelectorAll === 'function') {
      const allNodes = conv.querySelectorAll('div, span, p, button');
      const startIdx = Math.max(0, allNodes.length - 48);
      for (let i = allNodes.length - 1; i >= startIdx; i--) {
        const el = allNodes[i];
        if (el.children && el.children.length > 2) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 220) continue;
        const isWait = waitingBgRe.test(txt);
        const isLive = !isWait && txt.length <= 28 && liveStatusRe.test(txt);
        if (!isWait && !isLive) continue;
        if (el.closest?.(excludeBodySel)) continue;
        if (isElemVisible(el)) return true;
      }
    }
    return false;
  }

  function detectWaitingReview(card) {
    const scope = card?.closest('[data-testid="conversation-view"]') || D.querySelector('[data-testid="conversation-view"]') || D;
    const ignoredSel = '[id^="agy-beautify-"], [data-ag-owned="1"], [data-ag-prism-pulse-bar], [data-testid="planner-response-text"], pre, code, #' + STAGE_ID;
    const inputBox = card?.closest('[data-testid="agent-input-box"]') || card;

    for (const el of scope.querySelectorAll('[data-testid="interaction-takeover-card"], .agy-takeover-frame')) {
      if (isElemVisible(el)) return { waiting: true, reason: 'approval', label: '等待确认', preview: '等待接管确认' };
    }

    // 1. Multiple-choice / ask_question interactive cards in conversation view
    const choiceBoxSel = '[data-testid*="ask-question" i], [data-testid*="ask_question" i], [data-testid*="question-card" i], [data-testid*="choice-card" i], [role="radiogroup"]';
    const choiceBoxes = scope.querySelectorAll(choiceBoxSel);
    for (let i = Math.max(0, choiceBoxes.length - 8); i < choiceBoxes.length; i++) {
      const box = choiceBoxes[i];
      if (!box || (inputBox && inputBox.contains(box)) || box.closest?.(ignoredSel)) continue;
      if (box.closest?.('[role="menu"], [role="menubar"], nav, aside')) continue;
      if (!isElemVisible(box)) continue;
      const hasInteractiveOpts = box.querySelector('input[type="radio"]:not(:disabled), input[type="checkbox"]:not(:disabled), [role="radio"]:not([aria-disabled="true"]), button:not(:disabled)');
      if (hasInteractiveOpts) {
        return { waiting: true, reason: 'choice', label: '等待选择', preview: '等待选择选项' };
      }
    }

    const approveRe = /^(?:allow(?:\s+(?:once|always|all))?|always\s+allow|accept(?:\s+all)?|approve|proceed|confirm|run(?:\s+command)?|review|yes|submit|continue|resume|permit|trust|authorize|grant|retry|允许(?:一次)?|始终允许|本次允许|全部允许|批准|确认|继续(?:执行)?|接受|同意(?:并继续)?|运行|放行|执行(?:计划)?|审查|提交|信任|授权)(?:\b|\s|$)/i;
    const strongStandaloneRe = /^(?:proceed|allow\s+(?:once|always|all)|always\s+allow|approve|authorize|permit|执行计划|始终允许|本次允许|允许一次|全部允许|批准|同意并继续)(?:\b|\s|$)/i;
    const choiceSubmitRe = /^(?:submit|next|done|confirm|提交|下一步|确认选择|完成选择)(?:\b|\s|$)/i;
    const rejectRe = /^(?:deny|reject|decline|cancel|dismiss|skip|no|abort|stop|edit|modify|拒绝|取消|不允许|跳过|否|中止|修改|驳回)(?:\b|\s|$)/i;
    const approvalBoxSel = '[role="dialog"], [role="alertdialog"], [data-testid*="approval" i], [data-testid*="permission" i], [data-testid*="confirm" i], [data-testid*="consent" i], [data-testid*="feedback" i], [data-testid*="question" i]';

    // Collect candidate buttons: all active dialog buttons + ONLY the tail 40 buttons of conversation-view
    // (avoids scanning hundreds of historical code-block copy buttons in long chats!).
    const candidates = [];
    if (scope !== D) {
      for (const dlg of D.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
        if (!dlg.closest?.('[id^="agy-beautify-"], [data-ag-owned="1"], #' + STAGE_ID) && isElemVisible(dlg)) {
          for (const b of dlg.querySelectorAll('button')) candidates.push(b);
        }
      }
    }
    const convBtns = Array.from(scope.querySelectorAll('button'));
    const tailStart = Math.max(0, convBtns.length - 40);
    for (let i = tailStart; i < convBtns.length; i++) candidates.push(convBtns[i]);

    for (const btn of candidates) {
      // Cheap text filter FIRST before any layout-forcing getComputedStyle / getBoundingClientRect!
      const text = (btn.textContent || '').trim();
      if (!text || text.length > 28) continue;
      const isChoiceSubmit = choiceSubmitRe.test(text);
      const isApprove = approveRe.test(text);
      if (!isApprove && !isChoiceSubmit) continue;
      // Note: Choice `Submit` buttons start disabled until user picks an option; allow disabled ONLY for choice-submit!
      if (btn.disabled && !isChoiceSubmit) continue;
      if (inputBox && inputBox.contains(btn)) continue;
      if (btn.closest?.(ignoredSel)) continue;
      if (!isElemVisible(btn)) continue;

      const bar = btn.parentElement?.parentElement || btn.parentElement;
      if (isChoiceSubmit && bar) {
        const cardRoot = bar.parentElement || bar;
        const hasRadioOrChoice = Boolean(cardRoot.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="radiogroup"]'));
        let hasSkipOrOther = false;
        for (const other of bar.querySelectorAll('button')) {
          if (other === btn || other.disabled) continue;
          const ot = (other.textContent || '').trim();
          if (ot && ot.length <= 28 && /^(?:skip|other|cancel|dismiss|跳过|其他|取消)(?:\b|\s|$)/i.test(ot) && isElemVisible(other)) {
            hasSkipOrOther = true;
            break;
          }
        }
        if (hasRadioOrChoice || (btn.disabled && hasSkipOrOther)) {
          return { waiting: true, reason: 'choice', label: '等待选择', preview: '等待选择选项' };
        }
      }

      if (btn.disabled) continue;
      if (btn.closest?.(approvalBoxSel)) {
        const isChoiceCtx = Boolean(btn.closest?.('[data-testid*="question" i], [data-testid*="choice" i]'));
        return {
          waiting: true,
          reason: isChoiceCtx ? 'choice' : 'approval',
          label: isChoiceCtx ? '等待选择' : '等待确认',
          preview: isChoiceCtx ? '等待选择选项' : `等待确认：${text}`,
        };
      }
      if (strongStandaloneRe.test(text)) {
        return { waiting: true, reason: 'approval', label: '等待确认', preview: `等待确认：${text}` };
      }
      if (bar) {
        for (const other of bar.querySelectorAll('button')) {
          if (other === btn || other.disabled) continue;
          const ot = (other.textContent || '').trim();
          if (!ot || ot.length > 28 || !rejectRe.test(ot)) continue;
          if (isElemVisible(other)) {
            return { waiting: true, reason: 'approval', label: '等待确认', preview: `等待确认：${text}` };
          }
        }
      }
    }
    return { waiting: false, reason: '', label: '', preview: '' };
  }

  function computeHostMode(now) {
    if (pretendSleep) { state.hostMode = 'sleep'; return; }
    if (state.waitingReview) { state.hostMode = 'waiting'; return; }
    if (state.streaming) { state.hostMode = 'busy'; return; }
    if (now < state.doneUntil) { state.hostMode = 'done'; return; }
    if (state.inputFocused) { state.hostMode = 'focused'; return; }
    state.hostMode = 'idle';
  }

  function triggerWeeklyResetCelebration(now, prevVisualTier) {
    state.lastWeeklyResetCelebrationAt = now;
    const fromLevel = Math.max(0, Math.min(4, prevVisualTier));
    state.weeklyTier = 4;
    state.pendingWeeklyTier = null;
    state.pendingWeeklySince = 0;
    const jarY = LEDGE_LY - META.jarH + 2;
    const jarCenterX = jarX + META.jarW * 0.5;
    state.jarRefillAnim = {
      startAt: now,
      fromLevel,
      toLevel: 4,
      durMs: fromLevel < 4 ? 1450 : 950,
      effectsOnly: fromLevel >= 4,
    };
    if (jarVisible) {
      spawnRefillSparkles(jarCenterX, jarY + META.jarH * 0.45, fromLevel < 4 ? 12 : 9);
    }
    queueAmbientEvent('weekly_reset', now);
  }

  function triggerFiveHourResetCelebration(now) {
    state.lastFiveHourResetCelebrationAt = now;
    state.fiveHourTier = 3;
    state.pendingFiveHourTier = null;
    state.pendingFiveHourSince = 0;
    state.lanternOff = false;
    state.lanternResetFlashUntil = now + 1150;
    const { lanCenterX, lanY } = getLanternPos();
    spawnRefillSparkles(lanCenterX, lanY + META.lanH * 0.55, 11);
    queueAmbientEvent('five_hour_reset', now);
  }

  function stepFocusTimer(now = performance.now()) {
    if (!settings.focusTimerEnabled) return;
    const ft = state.focusTimer;
    if (!ft.active || ft.ended) return;
    const dur = Math.max(60000, ft.durationMs || settings.focusMinutes * 60000);
    if ((Date.now() - ft.startedAt) >= dur) {
      ft.ended = true;
      ft.active = false;
      if (!ft.reminded) {
        ft.reminded = true;
        queueAmbientEvent('focus_break_stretch', now);
      }
      if (state.settingsOpen) renderSettingsPanel();
    }
  }

  function checkWindowResetEvent(prev, next, nowWall) {
    if (!prev || !prev.initialized || !next || next.pct < 95) return false;
    const countdownRolledOver =
      (prev.resetAtMs > 0 && nowWall >= prev.resetAtMs - 5000 && (next.resetAtMs === 0 || next.resetAtMs > prev.resetAtMs + 60000 || next.expired)) ||
      (prev.etaMs !== null && prev.etaMs <= 90000 && (next.etaMs === null || next.etaMs > prev.etaMs + 60000 || next.expired));
    const jumpedBackToFull =
      prev.pct <= 90 &&
      next.pct >= 98 &&
      (
        (next.resetAtMs > 0 && prev.resetAtMs > 0 && next.resetAtMs > prev.resetAtMs + 60000) ||
        (next.etaMs !== null && prev.etaMs !== null && next.etaMs > prev.etaMs + 60000) ||
        next.expired
      );
    return Boolean(countdownRolledOver || jumpedBackToFull);
  }

  function syncQuotaAndModelState(metrics, now) {
    const nowWall = Date.now();
    let changedForUi = false;

    // 1. Model brand & thinking effort (debounced briefly to avoid flicker while menu renders)
    if (metrics.modelDetected) {
      const sig = `${metrics.modelBrand}|${metrics.effortTier}|${metrics.modelName}`;
      if (!state.modelDetected) {
        state.modelName = metrics.modelName;
        state.modelBrand = metrics.modelBrand;
        state.effortTier = metrics.effortTier;
        state.modelDetected = true;
        state.pendingModelSig = '';
        state.pendingModelSince = 0;
      } else if (`${state.modelBrand}|${state.effortTier}|${state.modelName}` !== sig) {
        if (state.pendingModelSig !== sig) {
          state.pendingModelSig = sig;
          state.pendingModelSince = now;
        } else if ((now - state.pendingModelSince) >= MODEL_DEBOUNCE_MS) {
          state.modelName = metrics.modelName;
          state.modelBrand = metrics.modelBrand;
          state.effortTier = metrics.effortTier;
          state.pendingModelSig = '';
          state.pendingModelSince = 0;
        }
      } else {
        state.pendingModelSig = '';
        state.pendingModelSince = 0;
      }
    }

    // 2. Quota group switch guard: switching Claude <-> Gemini silently updates baselines without firing reset celebrations!
    const nextGroup = String(metrics.quotaGroup || '');
    const groupSwitched = Boolean(nextGroup && state.quotaGroup && nextGroup !== state.quotaGroup);
    if (nextGroup) state.quotaGroup = nextGroup;
    if (groupSwitched) {
      state.quotaHistory.fiveHour = null;
      state.quotaHistory.weekly = null;
      state.pendingFiveHourTier = null;
      state.pendingFiveHourSince = 0;
      state.pendingWeeklyTier = null;
      state.pendingWeeklySince = 0;
    }

    // 3. 5h quota sync (oil lantern)
    if (metrics.fiveHour) {
      const fh = metrics.fiveHour;
      const prevHist = state.quotaHistory.fiveHour;
      const isReset = !groupSwitched && checkWindowResetEvent(prevHist, fh, nowWall);
      if (state.fiveHourPct !== fh.pct || !state.fiveHourDetected) changedForUi = true;
      state.fiveHourPct = fh.pct;
      state.fiveHourResetAt = fh.resetAtMs || 0;
      state.fiveHourEtaMs = fh.etaMs;
      state.fiveHourDetected = true;
      state.fiveHourLastSeenAt = now;

      const desiredTier = getFiveHourLanternTier(fh.pct);
      if (isReset && (!state.lastFiveHourResetCelebrationAt || (now - state.lastFiveHourResetCelebrationAt) >= QUOTA_RESET_COOLDOWN_MS)) {
        triggerFiveHourResetCelebration(now);
      } else if (!prevHist || groupSwitched) {
        state.fiveHourTier = desiredTier;
        state.pendingFiveHourTier = null;
        state.pendingFiveHourSince = 0;
      } else if (desiredTier !== state.fiveHourTier) {
        if (state.pendingFiveHourTier !== desiredTier) {
          state.pendingFiveHourTier = desiredTier;
          state.pendingFiveHourSince = now;
        } else if ((now - state.pendingFiveHourSince) >= QUOTA_TIER_DEBOUNCE_MS) {
          state.fiveHourTier = desiredTier;
          state.pendingFiveHourTier = null;
          state.pendingFiveHourSince = 0;
        }
      } else {
        state.pendingFiveHourTier = null;
        state.pendingFiveHourSince = 0;
      }

      state.quotaHistory.fiveHour = {
        initialized: true,
        pct: fh.pct,
        resetAtMs: fh.resetAtMs || 0,
        etaMs: fh.etaMs,
      };
    } else if (state.fiveHourDetected && (now - state.fiveHourLastSeenAt) >= QUOTA_MISSING_GRACE_MS) {
      // Graceful fallback to full/default state if telemetry vanishes cleanly
      state.fiveHourDetected = false;
      state.fiveHourPct = 100;
      state.fiveHourTier = 3;
      state.fiveHourResetAt = 0;
      state.fiveHourEtaMs = null;
      state.pendingFiveHourTier = null;
      state.pendingFiveHourSince = 0;
      changedForUi = true;
    }

    // 4. Weekly quota sync (treat jar)
    if (metrics.weekly) {
      const wk = metrics.weekly;
      const prevHist = state.quotaHistory.weekly;
      const prevVisualTier = state.weeklyTier;
      const isReset = !groupSwitched && checkWindowResetEvent(prevHist, wk, nowWall);
      if (state.weeklyPct !== wk.pct || !state.weeklyDetected) changedForUi = true;
      state.weeklyPct = wk.pct;
      state.weeklyResetAt = wk.resetAtMs || 0;
      state.weeklyEtaMs = wk.etaMs;
      state.weeklyDetected = true;
      state.weeklyLastSeenAt = now;

      const desiredTier = getWeeklyJarTier(wk.pct);
      if (isReset && (!state.lastWeeklyResetCelebrationAt || (now - state.lastWeeklyResetCelebrationAt) >= QUOTA_RESET_COOLDOWN_MS)) {
        triggerWeeklyResetCelebration(now, prevVisualTier);
      } else if (!prevHist || groupSwitched) {
        state.weeklyTier = desiredTier;
        state.pendingWeeklyTier = null;
        state.pendingWeeklySince = 0;
      } else if (desiredTier !== state.weeklyTier) {
        if (state.pendingWeeklyTier !== desiredTier) {
          state.pendingWeeklyTier = desiredTier;
          state.pendingWeeklySince = now;
        } else if ((now - state.pendingWeeklySince) >= QUOTA_TIER_DEBOUNCE_MS) {
          state.weeklyTier = desiredTier;
          state.pendingWeeklyTier = null;
          state.pendingWeeklySince = 0;
        }
      } else {
        state.pendingWeeklyTier = null;
        state.pendingWeeklySince = 0;
      }

      state.quotaHistory.weekly = {
        initialized: true,
        pct: wk.pct,
        resetAtMs: wk.resetAtMs || 0,
        etaMs: wk.etaMs,
      };
    } else if (state.weeklyDetected && (now - state.weeklyLastSeenAt) >= QUOTA_MISSING_GRACE_MS) {
      state.weeklyDetected = false;
      state.weeklyPct = 100;
      state.weeklyTier = 4;
      state.weeklyResetAt = 0;
      state.weeklyEtaMs = null;
      state.pendingWeeklyTier = null;
      state.pendingWeeklySince = 0;
      changedForUi = true;
    }

    if (changedForUi && state.settingsOpen) renderSettingsPanel();
  }

  function pollHostState() {
    if (destroyed || D.hidden) return;
    const prevAnchor = anchorEl;
    if (!ensureMounted()) return;
    if (settings.hidden) return;

    const now = performance.now();
    const anchorChanged = Boolean(prevAnchor && anchorEl && prevAnchor !== anchorEl);
    const nextObs = measureLeftTopObstruction(anchorEl);
    if (nextObs !== leftObstructionLogX) {
      updateStageGeometry();
    }
    const active = D.activeElement;
    const inputBox = anchorEl?.closest('[data-testid="agent-input-box"]') || anchorEl;
    state.inputFocused = Boolean(active && inputBox && inputBox.contains(active));

    const nextConvKey = detectConversationKey(anchorEl);
    const convChanged = Boolean(
      anchorChanged || (nextConvKey && state.conversationKey && nextConvKey !== state.conversationKey)
    );
    if (convChanged) {
      if (nextConvKey) state.conversationKey = nextConvKey;
      state.signalInitialized = false;
      state.convSwitchedAt = now;
      state.pendingSignalAspect = null;
      state.pendingSignalSince = 0;
      if (state.propTask?.kind === 'signal_switch') cancelPropTask();
    } else if (nextConvKey && !state.conversationKey) {
      state.conversationKey = nextConvKey;
    }

    const prevStreaming = state.streaming;
    const prevWaiting = state.waitingReview;
    const prevWaitingSig = state.waitingSig;
    const activeCidNow = readActiveConversationId(anchorEl);
    const teleCidNow = String(nativeTelemetry.conversationId || '').toLowerCase();
    const teleMatchesActive = Boolean(activeCidNow && teleCidNow && activeCidNow === teleCidNow);
    const nativePendingWork = Boolean(teleMatchesActive && nativeTelemetry.hasPendingWork);
    const nativeWaiting = Boolean(teleMatchesActive && nativeTelemetry.waitingForUser);
    const nowStreaming = detectStreaming(anchorEl) || nativePendingWork;
    const domWait = detectWaitingReview(anchorEl);
    const nowWaiting = Boolean(domWait.waiting || nativeWaiting);
    const nextReason = nativeWaiting
      ? (nativeTelemetry.waitingReason || domWait.reason || 'approval')
      : (domWait.reason || '');
    const nextLabel = nativeWaiting
      ? (nativeTelemetry.waitingLabel || domWait.label || (nextReason === 'choice' ? '等待选择' : '等待确认'))
      : (domWait.label || '');
    const nextPreview = nativeWaiting
      ? (nativeTelemetry.waitingPreview || domWait.preview || nextLabel)
      : (domWait.preview || nextLabel);
    const nextWaitingSig = nowWaiting
      ? `${nextReason}:${nativeWaiting ? nativeTelemetry.waitingStepIdx : nextPreview}`
      : '';
    state.waitingReview = nowWaiting;
    state.waitingReason = nowWaiting ? nextReason : '';
    state.waitingLabel = nowWaiting ? nextLabel : '';
    state.waitingPreview = nowWaiting ? nextPreview : '';
    state.waitingSig = nextWaitingSig;

    if (convChanged) {
      // Switched conversations (or composer re-mounted): align silently without false completion bell!
      state.streaming = nowStreaming;
      state.streamingSince = nowStreaming ? now : 0;
      state.streamingConvKey = nowStreaming ? (state.conversationKey || '') : '';
      state.pendingDoneAt = 0;
      state.doneUntil = 0;
    } else {
      if (nowWaiting && (!prevWaiting || (nextWaitingSig && nextWaitingSig !== prevWaitingSig))) {
        playStationBell('waiting');
      }

      if (nowStreaming) {
        if (!prevStreaming && !state.streamingSince) {
          state.streamingSince = now;
          state.streamingConvKey = state.conversationKey || '';
        }
        state.pendingDoneAt = 0;
        state.doneUntil = 0;
        state.streaming = true;
      } else {
        if (prevStreaming && !state.pendingDoneAt) {
          state.pendingDoneAt = now;
        }
        // Require a 2.6s quiet confirmation when nativeTelemetry is active so background tasks /
        // subagents picked up by the 2.5s SQLite poll never trigger premature mid-task bells!
        const hasLiveTele = Boolean(activeCidNow && teleCidNow && activeCidNow === teleCidNow && nativeTelemetry.receivedAt > 0);
        const confirmDelayMs = hasLiveTele ? 2600 : 0;
        if (state.pendingDoneAt > 0 && (now - state.pendingDoneAt) >= confirmDelayMs) {
          const sameConv = !state.streamingConvKey || !state.conversationKey || state.streamingConvKey === state.conversationKey;
          if (sameConv && state.streamingSince > 0 && (state.pendingDoneAt - state.streamingSince) >= 900 && !nowWaiting && !pretendSleep) {
            state.doneUntil = now + 7000;
            playStationBell('done');
          }
          state.streamingSince = 0;
          state.streamingConvKey = '';
          state.pendingDoneAt = 0;
        }
        state.streaming = false;
      }
    }

    const metrics = readHostMetrics(anchorEl);
    if (metrics.tokPerSec > 0) state.tokPerSec = metrics.tokPerSec;
    const metricsChanged =
      metrics.contextPct !== state.contextPct ||
      metrics.contextDetected !== state.contextDetected ||
      metrics.contextSource !== state.contextSource;
    if (metricsChanged) {
      state.contextPct = metrics.contextPct;
      state.contextDetected = metrics.contextDetected;
      state.contextSource = metrics.contextSource;
      if (state.settingsOpen) renderSettingsPanel();
    }

    syncQuotaAndModelState(metrics, now);
    stepFocusTimer(now);

    if (state.contextDetected) {
      const desired = getDesiredSignalAspect();
      if (!state.signalInitialized) {
        // Silent alignment on initial load OR immediately after switching conversations
        state.signalInitialized = true;
        state.convSwitchedAt = 0;
        state.displayedSignalAspect = desired;
        state.pendingSignalAspect = null;
        state.pendingSignalSince = 0;
      } else if (state.convSwitchedAt > 0 && (now - state.convSwitchedAt) < CONV_SILENT_ALIGN_MS) {
        // Still inside conversation-switch settle grace window -> keep silent alignment cleanly
        state.displayedSignalAspect = desired;
        state.pendingSignalAspect = null;
        state.pendingSignalSince = 0;
      } else if (desired !== state.displayedSignalAspect) {
        if (state.pendingSignalAspect !== desired) {
          state.pendingSignalAspect = desired;
          state.pendingSignalSince = now;
        }
      } else {
        state.pendingSignalAspect = null;
        state.pendingSignalSince = 0;
      }
    } else if (metrics.isNewConversation) {
      // Fresh empty conversation: align signal lamp silently back to green
      state.signalInitialized = true;
      state.displayedSignalAspect = 'green';
      state.pendingSignalAspect = null;
      state.pendingSignalSince = 0;
    } else {
      // Metrics temporarily unavailable while waiting for native snapshot: hold current lamp aspect
      state.pendingSignalAspect = null;
      state.pendingSignalSince = 0;
    }

    computeHostMode(now);
    if (state.hovered) updateTooltipText();
  }

  function spawnSpeedStreaks(cx, cy, dir) {
    const now = performance.now();
    for (let i = 0; i < 3; i++) {
      state.speedLines.push({
        x: cx - dir * (16 + i * 5),
        y: cy - 8 - i * 8 + (Math.random() - 0.5) * 3,
        len: 9 + Math.random() * 8,
        dir,
        born: now + i * 25,
        life: 240,
      });
    }
  }

  function stepBoundingRun(now, dt, distToTarget, targetSpeed) {
    const absDist = Math.abs(distToTarget);
    const desired = absDist < 22 ? Math.max(40, targetSpeed * (absDist / 22)) : targetSpeed;
    if (state.runSpeedCur < 34) state.runSpeedCur = 34;
    state.runSpeedCur += (desired - state.runSpeedCur) * Math.min(1, dt * 0.014);
    const step = Math.sign(distToTarget) * Math.min(absDist, (state.runSpeedCur * dt) / 1000);
    state.catX += step;
    state.runPhase += (Math.abs(step) / RUN_STRIDE_PX) * Math.PI * 2;
    const rIdx = cycleIdx(state.runPhase, RUN_FRAME_COUNT);

    if (rIdx !== state.lastRunFrameIdx) {
      state.lastRunFrameIdx = rIdx;
      if (rIdx === 1 || rIdx === 5) {
        spawnDustPuffs(state.catX - state.facing * 18, LEDGE_LY - 1, state.facing, 3);
      } else if (rIdx === 2 || rIdx === 6) {
        spawnSpeedStreaks(state.catX, LEDGE_LY - 12, state.facing);
      }
    }
    return step;
  }

  function stepHuntingBrain(now, dt) {
    const lure = state.lure;
    const hunt = state.hunt;

    if (lureCursorEl) {
      if (lure.trapped) {
        lureCursorEl.style.display = 'none';
      } else {
        lureCursorEl.style.display = 'block';
        const follow = Math.min(1, dt * 0.022);
        lure.renderX += (lure.clientX - lure.renderX) * follow;
        lure.renderY += (lure.clientY - lure.renderY) * follow;
        const flx = Math.sin(now * 0.0085) * 4.5;
        const fly = Math.cos(now * 0.0115) * 3.8;
        lureCursorEl.style.left = `${(lure.renderX + flx).toFixed(1)}px`;
        lureCursorEl.style.top = `${(lure.renderY + fly).toFixed(1)}px`;
      }
    }

    if (!lure.trapped && lure.lx >= 4 && lure.lx <= logW - 4 && lure.ly >= 4 && lure.ly <= LEDGE_LY + 6 && now - lure.lastSparkAt > 180) {
      lure.lastSparkAt = now;
      particles.push({
        kind: 'spark',
        x: lure.lx + (Math.random() - 0.5) * 4,
        y: lure.ly + (Math.random() - 0.5) * 4,
        vx: (Math.random() - 0.5) * 0.006,
        vy: -0.006 - Math.random() * 0.006,
        born: now,
        life: 420,
      });
    }

    const clampedTargetX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, lure.lx));

    if (state.act === 'hunt_land') {
      hunt.pounceAirY = 0;
      hunt.pounceTiltDeg = 0;
      if (now >= hunt.landUntil) {
        if (lure.trapped) {
          lure.trapped = false;
          spawnSparkles(state.catX + state.facing * 14, LEDGE_LY - 8, 7);
        }
        hunt.focusMs = 0;
        hunt.wiggleMs = 0;
        hunt.wiggleNeedMs = 1650 + Math.random() * 550;
        hunt.caught = false;
        setAct('hunt_crouch');
        updateTooltipText();
      }
      return;
    }

    if (state.act === 'hunt_pounce') {
      const t = Math.min(1, (now - hunt.pounceStartAt) / hunt.pounceDurMs);
      state.catX = hunt.pounceFromX + (hunt.pounceToX - hunt.pounceFromX) * t;
      hunt.pounceAirY = 4 * t * (1 - t) * hunt.pouncePeakLift;
      const rawTilt = (t - 0.45) * 22;
      hunt.pounceTiltDeg = state.facing < 0 ? -rawTilt : rawTilt;

      const pawAirX = state.catX + state.facing * 16;
      const pawAirY = (LEDGE_LY - 14) - hunt.pounceAirY;
      if (Math.hypot(lure.lx - pawAirX, lure.ly - pawAirY) <= 24) {
        hunt.midAirHit = true;
      }

      if (t >= 1) {
        state.catX = hunt.pounceToX;
        hunt.pounceAirY = 0;
        hunt.pounceTiltDeg = 0;
        const pawGroundX = state.catX + state.facing * 15;
        const closeAtLanding = Math.abs(lure.lx - pawGroundX) <= 28 && lure.ly >= -20 && lure.ly <= LEDGE_LY + 28;
        hunt.caught = hunt.midAirHit || closeAtLanding;
        if (hunt.caught) {
          lure.trapped = true;
          hunt.landUntil = now + 1450;
          spawnSparkles(pawGroundX, LEDGE_LY - 6, 9);
          spawnHearts(state.catX, 34, 2);
        } else {
          hunt.landUntil = now + 980;
          spawnDustPuffs(state.catX, LEDGE_LY - 1, state.facing);
        }
        setAct('hunt_land');
        updateTooltipText();
      }
      return;
    }

    const dxToLure = clampedTargetX - state.catX;
    if (Math.abs(dxToLure) > 4) state.facing = dxToLure < 0 ? -1 : 1;

    if (Math.abs(dxToLure) > 84 && state.act !== 'hunt_wiggle') {
      setAct('hunt_stalk_walk');
      state.walkSpeed = 26;
      const step = Math.sign(dxToLure) * Math.min(Math.abs(dxToLure) - 62, (state.walkSpeed * dt) / 1000);
      state.catX += step;
      state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
      hunt.focusMs = Math.max(0, hunt.focusMs - dt * 0.4);
      return;
    }

    const lureJump = Math.abs(lure.lx - hunt.lastTrackLx);
    hunt.lastTrackLx = lure.lx;

    if (state.act !== 'hunt_wiggle') {
      setAct('hunt_crouch');
      if (lure.inRange) hunt.focusMs += lureJump > 32 ? dt * 0.35 : dt;
      else hunt.focusMs = Math.max(0, hunt.focusMs - dt * 0.5);
      if (hunt.focusMs >= 750) {
        hunt.wiggleMs = 0;
        state.wigglePhase = 0;
        setAct('hunt_wiggle');
        updateTooltipText();
      }
      return;
    }

    if (!lure.inRange) {
      hunt.wiggleMs = Math.max(0, hunt.wiggleMs - dt * 0.6);
      if (hunt.wiggleMs <= 0) setAct('hunt_crouch');
      return;
    }

    hunt.wiggleMs += lureJump > 42 ? dt * 0.4 : dt;
    const charge = Math.min(1, hunt.wiggleMs / hunt.wiggleNeedMs);
    state.wigglePhase += dt * (0.010 + charge * 0.011);

    if (hunt.wiggleMs >= hunt.wiggleNeedMs) {
      const pDir = clampedTargetX < state.catX ? -1 : (clampedTargetX > state.catX ? 1 : state.facing);
      state.facing = pDir;
      const rawDist = Math.abs(clampedTargetX - state.catX);
      const jumpDist = Math.max(20, Math.min(86, rawDist > 8 ? rawDist : 32));
      const destX = Math.max(state.minPatrolX, Math.min(state.maxPatrolX, state.catX + pDir * jumpDist));
      const targetHAboveLedge = Math.max(0, LEDGE_LY - Math.max(4, Math.min(LEDGE_LY, lure.ly)));

      hunt.pounceFromX = state.catX;
      hunt.pounceToX = destX;
      hunt.pouncePeakLift = Math.max(16, Math.min(44, 14 + targetHAboveLedge * 0.58));
      hunt.pounceStartAt = now;
      hunt.pounceDurMs = 410;
      hunt.pounceAirY = 0;
      hunt.midAirHit = false;
      spawnDustPuffs(state.catX, LEDGE_LY - 1, pDir);
      setAct('hunt_pounce');
      updateTooltipText();
    }
  }

  function stepPropTask(now, dt) {
    const task = state.propTask;
    if (!task) return;

    // 0. Railway Signal Switch Duty: context crosses 70% / 90% -> cat snaps alert (!) -> sprints over -> pats signal lamp to flip its color!
    if (task.kind === 'signal_switch') {
      const sig = getSignalPos();
      if (!sig.visible) {
        state.displayedSignalAspect = task.targetAspect;
        cancelPropTask();
        setAct('sit');
        return;
      }
      // Keep targetAspect fresh if context jumped from amber straight to red mid-run!
      task.targetAspect = getDesiredSignalAspect();
      if (task.phase === 'notice') {
        state.facing = sig.sigCenterX < state.catX ? -1 : 1;
        setAct('focus');
        if (now >= task.subAt) {
          const spot = getSignalSitSpot();
          task.targetX = spot.x;
          task.faceDir = spot.faceDir;
          const dist = Math.abs(spot.x - state.catX);
          task.phase = dist > 4 ? 'move' : 'pat';
          task.subAt = now;
          state.runSpeedCur = 0;
          state.lastRunFrameIdx = -1;
          setAct(task.phase === 'move' ? (dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk') : 'prop_bat');
        }
        return;
      }
      if (task.phase === 'move') {
        const dx = task.targetX - state.catX;
        const absDx = Math.abs(dx);
        if (absDx > 2.5) {
          const isRun = (state.act === 'prop_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
          setAct(isRun ? 'prop_run' : 'prop_walk');
          state.facing = dx < 0 ? -1 : 1;
          if (isRun) stepBoundingRun(now, dt, dx, 94);
          else {
            state.runSpeedCur = 0;
            const step = Math.sign(dx) * Math.min(absDx, (30 * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else {
          state.catX = task.targetX;
          state.facing = task.faceDir;
          state.runSpeedCur = 0;
          task.phase = 'pat';
          task.subAt = now;
          task.tapsDone = 0;
          setAct('prop_bat');
        }
        return;
      }
      if (task.phase === 'pat') {
        const elapsed = now - task.subAt;
        if (elapsed >= 330 && task.tapsDone === 0) {
          task.tapsDone = 1;
          state.displayedSignalAspect = task.targetAspect;
          const lensY = sig.sigY + (task.targetAspect === 'red' ? 6 : task.targetAspect === 'amber' ? 10 : 14);
          spawnSparkles(sig.sigCenterX, lensY, 8);
          if (task.targetAspect === 'amber' || task.targetAspect === 'red') {
            spawnSighPuff(state.catX, 42, -1);
          } else {
            spawnHearts(state.catX, 34, 2);
          }
          task.phase = 'done_settle';
          task.subAt = now + 560;
        }
        return;
      }
      if (task.phase === 'done_settle' && now >= task.subAt) {
        cancelPropTask();
        if (settings.focusMode) {
          state.returningHome = true;
          state.returnRun = Math.abs(state.homeX - state.catX) >= FAR_RUN_DIST;
          setAct(state.returnRun ? 'return_run' : 'return_walk');
        } else {
          setAct('sit');
          state.nextAutoActAt = now + 7500;
        }
      }
      return;
    }

    // 0b. Empty Treat Jar Sad Reaction (<5% weekly quota): walk/run to jar -> paw & plead sadly -> return to idle
    if (task.kind === 'empty_jar_sad') {
      if (task.phase === 'move') {
        const dx = task.targetX - state.catX;
        const absDx = Math.abs(dx);
        if (absDx > 2.5) {
          const isRun = (state.act === 'prop_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
          setAct(isRun ? 'prop_run' : 'prop_walk');
          state.facing = dx < 0 ? -1 : 1;
          if (isRun) stepBoundingRun(now, dt, dx, 86);
          else {
            state.runSpeedCur = 0;
            const step = Math.sign(dx) * Math.min(absDx, (30 * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else {
          state.catX = task.targetX;
          state.facing = task.faceDir;
          state.runSpeedCur = 0;
          task.phase = 'sad';
          task.subAt = now;
          task.tapsDone = 0;
          setAct('prop_jar_sad');
          state.jarShakeUntil = now + 260;
          spawnSighPuff(state.catX, 40, -1);
        }
        return;
      }
      if (task.phase === 'sad') {
        const elapsed = now - task.subAt;
        if (elapsed >= 1200 && task.tapsDone === 0) {
          task.tapsDone = 1;
          state.jarShakeUntil = now + 220;
        }
        if (elapsed >= 3400) {
          cancelPropTask();
          setAct('sit');
          state.nextAutoActAt = now + 8500;
        }
        return;
      }
      return;
    }

    // 0c. Weekly Quota Reset Celebration: run to freshly filled jar -> pat jar happily -> burst hearts & sparkles!
    if (task.kind === 'weekly_reset_celebrate') {
      if (task.phase === 'move') {
        const dx = task.targetX - state.catX;
        const absDx = Math.abs(dx);
        if (absDx > 2.5) {
          const isRun = (state.act === 'prop_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
          setAct(isRun ? 'prop_run' : 'prop_walk');
          state.facing = dx < 0 ? -1 : 1;
          if (isRun) stepBoundingRun(now, dt, dx, 94);
          else {
            state.runSpeedCur = 0;
            const step = Math.sign(dx) * Math.min(absDx, (32 * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else {
          state.catX = task.targetX;
          state.facing = task.faceDir;
          state.runSpeedCur = 0;
          task.phase = 'pat';
          task.subAt = now;
          task.tapsDone = 0;
          setAct('prop_bat');
        }
        return;
      }
      if (task.phase === 'pat') {
        const elapsed = now - task.subAt;
        const jarY = LEDGE_LY - META.jarH + 2;
        const jarCenterX = jarX + META.jarW * 0.5;
        if (elapsed >= 330 && task.tapsDone === 0) {
          task.tapsDone = 1;
          state.jarShakeUntil = now + 240;
          spawnSparkles(jarCenterX, jarY + 12, 8);
          spawnHearts(state.catX, 34, 3);
        }
        if (elapsed >= 980) {
          cancelPropTask();
          setAct('sit');
          state.nextAutoActAt = now + 9000;
        }
        return;
      }
      return;
    }

    // 1. Relight extinguished lantern: notice curiously -> walk/run over -> pat twice -> light flares back ON!
    if (task.kind === 'relight') {
      if (!state.lanternOff && task.phase !== 'done_celebrate') {
        cancelPropTask();
        setAct('sit');
        return;
      }
      if (task.phase === 'notice') {
        const { lanCenterX } = getLanternPos();
        state.facing = lanCenterX < state.catX ? -1 : 1;
        setAct('focus');
        if (now >= task.subAt) {
          const spot = getLanternSitSpot();
          task.targetX = spot.x;
          task.faceDir = spot.faceDir;
          const dist = Math.abs(spot.x - state.catX);
          task.phase = dist > 4 ? 'move' : 'pat';
          task.subAt = now;
          state.runSpeedCur = 0;
          state.lastRunFrameIdx = -1;
          setAct(task.phase === 'move' ? (dist >= FAR_RUN_DIST ? 'prop_run' : 'prop_walk') : 'prop_bat');
          updateTooltipText();
        }
        return;
      }
      if (task.phase === 'move') {
        const dx = task.targetX - state.catX;
        const absDx = Math.abs(dx);
        if (absDx > 2.5) {
          const isRun = (state.act === 'prop_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
          setAct(isRun ? 'prop_run' : 'prop_walk');
          state.facing = dx < 0 ? -1 : 1;
          if (isRun) stepBoundingRun(now, dt, dx, 90);
          else {
            state.runSpeedCur = 0;
            const step = Math.sign(dx) * Math.min(absDx, (30 * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else {
          state.catX = task.targetX;
          state.facing = task.faceDir;
          state.runSpeedCur = 0;
          task.phase = 'pat';
          task.subAt = now;
          task.tapsDone = 0;
          setAct('prop_bat');
          updateTooltipText();
        }
        return;
      }
      if (task.phase === 'pat') {
        // Synced directly to 3-frame paw-tap cycle (540ms per tap: bat_0 poised -> bat_1 reach -> bat_2 downward tap at 320ms!)
        const elapsed = now - task.subAt;
        const { lanCenterX, lanY } = getLanternPos();
        if (elapsed >= 330 && task.tapsDone === 0) {
          task.tapsDone = 1;
          state.lanternWobbleUntil = now + 200;
          spawnSparkles(lanCenterX, lanY + META.lanH * 0.55, 3);
        }
        if (elapsed >= 870 && task.tapsDone === 1) {
          task.tapsDone = 2;
          state.lanternOff = false;
          state.lanternWobbleUntil = now + 260;
          if (state.fiveHourTier === 0) {
            // Soft binding (<10%): pat out warm sparks to sustain weak glowing ember — interaction is never locked!
            spawnEmberSparks(lanCenterX, lanY + META.lanH * 0.58, 10);
            spawnHearts(state.catX, 34, 1);
          } else {
            spawnSparkles(lanCenterX, lanY + META.lanH * 0.55, 9);
            spawnHearts(state.catX, 34, 2);
          }
          updateLanternTipText();
          task.phase = 'done_celebrate';
          task.subAt = now + 680;
          updateTooltipText();
        }
        return;
      }
      if (task.phase === 'done_celebrate' && now >= task.subAt) {
        cancelPropTask();
        setAct('sit');
        state.nextAutoActAt = now + 9000;
        updateTooltipText();
      }
      return;
    }

    // Common move phase for coffee_sniff, steam_bat, lantern_warm
    if (task.phase === 'move') {
      const dx = task.targetX - state.catX;
      const absDx = Math.abs(dx);
      if (absDx > 2.5) {
        const isRun = (state.act === 'prop_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
        setAct(isRun ? 'prop_run' : 'prop_walk');
        state.facing = dx < 0 ? -1 : 1;
        if (isRun) stepBoundingRun(now, dt, dx, 88);
        else {
          state.runSpeedCur = 0;
          const step = Math.sign(dx) * Math.min(absDx, (28 * dt) / 1000);
          state.catX += step;
          state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
        }
      } else {
        state.catX = task.targetX;
        state.facing = task.faceDir;
        state.runSpeedCur = 0;
        task.phase = 'action';
        task.subAt = now;
        task.tapsDone = 0;
        if (task.kind === 'coffee_sniff') setAct('prop_sniff');
        else if (task.kind === 'steam_bat') setAct('prop_bat');
        else if (task.kind === 'lantern_warm') setAct('prop_warm');
        updateTooltipText();
      }
      return;
    }

    // 2. Coffee Sniff (2-frame curious lean/deep sniff) -> Bitter Airplane-Ear Recoil (2-frame EW! -> full airplane ears)!
    if (task.kind === 'coffee_sniff') {
      const elapsed = now - task.subAt;
      if (task.phase === 'action') {
        if (elapsed >= 1360) {
          task.phase = 'recoil';
          task.subAt = now;
          setAct('prop_recoil');
          const { cupCenterX } = getCupPos();
          spawnDustPuffs(cupCenterX + 8, LEDGE_LY - META.cupH - 4, 1, 3);
          updateTooltipText();
        }
        return;
      }
      if (task.phase === 'recoil' && elapsed >= 1350) {
        cancelPropTask();
        setAct('sit');
        state.nextAutoActAt = now + 9500;
        updateTooltipText();
      }
      return;
    }

    // 3. Playful Steam Swat (3-frame paw-only swat, synced to bat_2 downward stroke at 330ms / 870ms / 1410ms!)
    if (task.kind === 'steam_bat') {
      const elapsed = now - task.subAt;
      const { cupCenterX } = getCupPos();
      const swatTick = elapsed >= 330 ? Math.floor((elapsed - 330) / 540) + 1 : 0;
      if (swatTick > task.tapsDone && swatTick <= 3) {
        task.tapsDone = swatTick;
        scatterSteamNear(cupCenterX, state.facing);
        spawnSparkles(cupCenterX, LEDGE_LY - META.cupH - 8, 3);
      }
      if (elapsed >= 1820) {
        cancelPropTask();
        setAct('sit');
        state.nextAutoActAt = now + 9000;
        updateTooltipText();
      }
      return;
    }

    // 4. Cozy Lantern Paw-Warming!
    if (task.kind === 'lantern_warm') {
      if (state.lanternOff || now - task.subAt >= 6200) {
        cancelPropTask();
        setAct('sit');
        state.nextAutoActAt = now + 10000;
        updateTooltipText();
      }
    }
  }

  function stepCatBrain(now, dt) {
    if (state.hostMode === 'sleep') {
      cancelPropTask();
      state.treat = null;
      if (state.sleepApproaching) {
        const dxHome = state.homeX - state.catX;
        const absDx = Math.abs(dxHome);
        if (absDx > 2.5) {
          const isRun = (state.act === 'sleep_run' && absDx > 14) || absDx >= FAR_RUN_DIST;
          setAct(isRun ? 'sleep_run' : 'sleep_walk');
          state.facing = dxHome < 0 ? -1 : 1;
          if (isRun) stepBoundingRun(now, dt, dxHome, 86);
          else {
            state.runSpeedCur = 0;
            const step = Math.sign(dxHome) * Math.min(absDx, (28 * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
          return;
        }
        state.catX = state.homeX;
        state.facing = -1;
        state.sleepApproaching = false;
        state.runSpeedCur = 0;
        spawnSleepZ();
        updateTooltipText();
      }
      setAct('sleep');
      return;
    }

    if (state.hostMode === 'waiting' || state.hostMode === 'busy' || state.hostMode === 'done') {
      cancelPropTask();
      if (state.hostMode === 'waiting') stopFireflyLure();
      if (!state.lure.active) {
        state.treat = null;
        state.nuzzleUntil = 0;
        const distHome = state.homeX - state.catX;
        const absDist = Math.abs(distHome);
        if (absDist > 2.5) {
          const isRunning = (state.act === 'run' && absDist > 14) || absDist >= FAR_RUN_DIST;
          setAct(isRunning ? 'run' : 'walk');
          state.targetX = state.homeX;
          state.facing = distHome < 0 ? -1 : 1;
          if (isRunning) {
            state.walkSpeed = 98;
            stepBoundingRun(now, dt, distHome, 98);
          } else {
            state.runSpeedCur = 0;
            state.walkSpeed = 30;
            const step = Math.sign(distHome) * Math.min(absDist, (state.walkSpeed * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else {
          state.catX = state.homeX;
          state.facing = -1;
          state.lastRunFrameIdx = -1;
          state.runSpeedCur = 0;
          setAct(state.hostMode === 'busy' ? 'typing' : 'bell');
        }
        return;
      }
    }

    if (state.drag) {
      cancelPropTask();
      setAct('beg');
      state.facing = state.drag.lx < state.catX ? -1 : 1;
      return;
    }

    if (state.lure.active) {
      cancelPropTask();
      stepHuntingBrain(now, dt);
      return;
    }

    if (state.returningHome) {
      cancelPropTask();
      const dxHome = state.homeX - state.catX;
      const absDx = Math.abs(dxHome);
      if (absDx > 2.5) {
        const isRunning = state.returnRun && absDx > 14;
        setAct(isRunning ? 'return_run' : 'return_walk');
        state.facing = dxHome < 0 ? -1 : 1;
        if (isRunning) {
          state.walkSpeed = 94;
          stepBoundingRun(now, dt, dxHome, 94);
        } else {
          state.runSpeedCur = 0;
          state.walkSpeed = 30;
          const step = Math.sign(dxHome) * Math.min(absDx, (state.walkSpeed * dt) / 1000);
          state.catX += step;
          state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
        }
      } else {
        state.catX = state.homeX;
        state.facing = -1;
        state.returningHome = false;
        state.returnRun = false;
        state.runSpeedCur = 0;
        state.lastRunFrameIdx = -1;
        setAct(state.hostMode === 'focused' ? 'focus' : 'sit');
        state.nextAutoActAt = now + 24000;
        updateTooltipText();
      }
      return;
    }

    if (state.treat) {
      cancelPropTask();
      const tr = state.treat;
      if (!tr.grounded) {
        tr.vy += 0.00024 * dt;
        tr.x += tr.vx * dt;
        tr.y += tr.vy * dt;
        if (tr.y >= LEDGE_LY - 1) {
          tr.y = LEDGE_LY - 1;
          if (tr.bounces < 1 && Math.abs(tr.vy) > 0.022) {
            tr.vy = -tr.vy * 0.34;
            tr.bounces++;
          } else {
            tr.vy = 0;
            tr.vx = 0;
            tr.grounded = true;
          }
        }
      }

      if (state.act === 'feed_approach' || state.act === 'feed_run') {
        const stopX = typeof tr.stopX === 'number'
          ? tr.stopX
          : Math.max(state.minPatrolX, Math.min(state.maxPatrolX, tr.x - (tr.x < state.catX ? -1 : 1) * 13));
        const dx = stopX - state.catX;
        const absDx = Math.abs(dx);
        if (absDx > 2.0) {
          const isRunning = Boolean(tr.shouldRun) && absDx > 14;
          setAct(isRunning ? 'feed_run' : 'feed_approach');
          state.facing = dx < 0 ? -1 : 1;
          state.targetX = stopX;
          if (isRunning) {
            state.walkSpeed = 92;
            stepBoundingRun(now, dt, dx, 92);
          } else {
            state.runSpeedCur = 0;
            state.walkSpeed = 30;
            const step = Math.sign(dx) * Math.min(absDx, (state.walkSpeed * dt) / 1000);
            state.catX += step;
            state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
          }
        } else if (tr.grounded) {
          state.catX = stopX;
          state.lastRunFrameIdx = -1;
          state.runSpeedCur = 0;
          state.facing = tr.x < state.catX ? -1 : 1;
          setAct('feed_eat');
          tr.eatStart = now;
          tr.lastCrumbTick = -1;
          updateTooltipText();
        } else {
          state.facing = tr.x < state.catX ? -1 : 1;
        }
        return;
      }

      if (state.act === 'feed_eat') {
        const elapsed = now - tr.eatStart;
        const crumbTick = Math.floor((elapsed - 550) / 700);
        if (elapsed >= 550 && crumbTick > tr.lastCrumbTick && crumbTick < 4) {
          tr.lastCrumbTick = crumbTick;
          spawnCrumbs(state.catX + state.facing * 14, LEDGE_LY - 3);
        }
        if (elapsed >= 3200) {
          setAct('feed_lick');
          tr.lickStart = now;
          state.groomStartAt = now;
          state.groomPhase = 0;
          spawnSparkles(state.catX + state.facing * 4, 34);
          spawnHearts(state.catX, 34, 2);
          updateTooltipText();
        }
        return;
      }

      if (state.act === 'feed_lick') {
        if (now - tr.lickStart >= 2550) {
          state.treat = null;
          setAct('sit');
          state.nextAutoActAt = now + 9000 + Math.random() * 8000;
          updateTooltipText();
        }
        return;
      }
    }

    if (state.act === 'nuzzle') {
      if (!state.hovered || now >= state.nuzzleUntil) {
        setAct(state.hostMode === 'focused' ? 'focus' : 'sit');
        state.nextAutoActAt = now + 8000 + Math.random() * 8000;
        updateTooltipText();
      }
      return;
    }

    // Active coffee/lantern/signal prop interaction task!
    if (state.propTask) {
      stepPropTask(now, dt);
      return;
    }

    // Context threshold alert duty (70% amber / 90% red / return to green):
    // Signal lamp does NOT change by itself — once the new aspect stays steady for 1.5s in the active conversation,
    // the cat notices (!), runs over, and physically pats the signal post!
    const desiredSig = getDesiredSignalAspect();
    const signalDebounceReady =
      state.contextDetected &&
      state.signalInitialized &&
      state.displayedSignalAspect !== desiredSig &&
      state.pendingSignalAspect === desiredSig &&
      state.pendingSignalSince > 0 &&
      (now - state.pendingSignalSince) >= SIGNAL_DEBOUNCE_MS;
    if (signalDebounceReady && (state.act === 'sit' || state.act === 'focus' || state.act === 'walk')) {
      if (startPropTask('signal_switch', now, { targetAspect: desiredSig })) return;
    }

    // Priority-2 ambient event queue (quota reset celebrations & focus-break silent stretch reminder):
    // Runs strictly AFTER right-click sleep & active player interactions, and strictly BEFORE random idle!
    if (state.pendingEvents.length && !isPlayerActionActive() && (state.act === 'sit' || state.act === 'focus' || state.act === 'walk')) {
      const nextEv = popNextAmbientEvent(now);
      if (nextEv) {
        if (nextEv.kind === 'weekly_reset' && startPropTask('weekly_reset_celebrate', now)) return;
        if (nextEv.kind === 'five_hour_reset' && startPropTask('five_hour_reset_celebrate', now)) return;
        if (nextEv.kind === 'focus_break_stretch' && startPropTask('focus_break_stretch', now)) return;
      }
    }

    if (state.hostMode === 'focused') {
      if (state.act !== 'stretch') {
        setAct('focus');
        state.facing = -1;
      }
      return;
    }

    if (state.act === 'walk') {
      const dx = state.targetX - state.catX;
      if (Math.abs(dx) <= 2.0) {
        state.catX = state.targetX;
        state.facing = Math.abs(state.catX - state.homeX) < 6 ? -1 : (Math.random() < 0.72 ? -1 : 1);
        const nextA = state.postWalkAct || 'sit';
        if (nextA === 'stretch') {
          beginSafeStretch(now, false);
        } else {
          setAct(nextA);
          state.actStartedAt = now;
          if (nextA === 'groom') { state.groomStartAt = now; state.groomPhase = 0; state.actEndsAt = now + 5200; }
        }
        state.nextAutoActAt = now + 7500 + Math.random() * 9500;
      } else {
        state.facing = dx < 0 ? -1 : 1;
        const step = Math.sign(dx) * Math.min(Math.abs(dx), (state.walkSpeed * dt) / 1000);
        state.catX += step;
        state.walkPhase += (Math.abs(step) / WALK_STRIDE_PX) * Math.PI * 2;
      }
      return;
    }

    if (state.act === 'groom' || state.act === 'stretch') {
      if (now >= state.actEndsAt) {
        setAct('sit');
        state.nextAutoActAt = now + 8000 + Math.random() * 10000;
      }
      return;
    }

    if (state.act === 'focus' || state.act === 'typing' || state.act === 'bell' || state.act === 'beg' || state.act === 'run' || state.act.startsWith('hunt_') || state.act.startsWith('prop_')) {
      setAct('sit');
      state.nextAutoActAt = now + 8000 + Math.random() * 8000;
    }

    // Context >= amberThreshold causal storyline: occasionally glance worriedly toward the amber/red railway signal lamp & sigh!
    if ((state.displayedSignalAspect === 'amber' || state.displayedSignalAspect === 'red') && state.act === 'sit' && now >= state.nextSignalGlanceAt) {
      state.nextSignalGlanceAt = now + 10500 + Math.random() * 5000;
      state.signalGlanceUntil = now + 2400;
      state.earFlickUntil = now + 220;
      const sig = getSignalPos();
      spawnSighPuff(state.catX, 42, sig.sigCenterX < state.catX ? -1 : 1);
    }

    // Focus mode shields autonomous strolling & autonomous coffee/lantern Easter eggs!
    if (settings.focusMode) {
      if (Math.abs(state.catX - state.homeX) > 6 && state.act === 'sit') {
        state.targetX = state.homeX;
        state.walkSpeed = 26;
        state.postWalkAct = 'sit';
        setAct('walk');
      }
      return;
    }

    // Low-frequency restrained autonomous coffee & lantern Easter eggs (~every 55-95s when idle!)
    if (state.act === 'sit' && now >= state.nextPropEggAt) {
      state.nextPropEggAt = now + 55000 + Math.random() * 40000;
      const eggs = state.lanternOff ? ['relight'] : ['coffee_sniff', 'lantern_warm', 'steam_bat'];
      const chosen = eggs[state.propEggIdx % eggs.length];
      state.propEggIdx++;
      if (startPropTask(chosen, now)) return;
    }

    if (now >= state.nextAutoActAt) {
      const canStroll = (state.maxPatrolX - state.minPatrolX) >= 56;
      const awayFromHome = Math.abs(state.catX - state.homeX) > 22;
      const roll = Math.random();

      if (canStroll && (awayFromHome ? roll < 0.56 : roll < 0.45)) {
        if (awayFromHome && Math.random() < 0.40) {
          state.targetX = state.homeX;
        } else {
          // Pick a stroll target strictly on the open central platform (never standing inside lantern or coffee cup!)
          const { lanX } = getLanternPos();
          const openMax = Math.max(state.minPatrolX, lanX - 30);
          const openSpan = openMax - state.minPatrolX;
          if (openSpan >= 24) {
            let tx = state.minPatrolX + Math.random() * openSpan;
            if (Math.abs(tx - state.catX) < 32 && openSpan >= 48) {
              tx = state.catX > (state.minPatrolX + openSpan * 0.5)
                ? state.minPatrolX + Math.random() * (openSpan * 0.35)
                : openMax - Math.random() * (openSpan * 0.35);
            }
            state.targetX = Math.max(state.minPatrolX, Math.min(openMax, tx));
          } else {
            state.targetX = state.homeX;
          }
        }
        state.walkSpeed = 24 + Math.random() * 6;
        state.postWalkAct = Math.random() < 0.28 ? 'groom' : 'sit';
        setAct('walk');
      } else if (roll < 0.72) {
        setAct('groom');
        state.groomStartAt = now;
        state.groomPhase = 0;
        state.actStartedAt = now;
        state.actEndsAt = now + 5200;
      } else {
        beginSafeStretch(now, true);
      }
    }
  }

  function px(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x * BACK_S), Math.round(y * BACK_S), Math.round(w * BACK_S), Math.round(h * BACK_S));
  }

  function drawSpriteOn(targetCtx, key, lx, ly, scaleMul = 1, flipX = false, flipCenterX = 0) {
    const im = imgs[key];
    if (!im || !im.complete || !im.naturalWidth) return;
    if (!flipX) {
      targetCtx.drawImage(
        im,
        Math.round(lx * BACK_S),
        Math.round(ly * BACK_S),
        Math.round(im.naturalWidth * BACK_S * scaleMul),
        Math.round(im.naturalHeight * BACK_S * scaleMul)
      );
      return;
    }
    targetCtx.save();
    targetCtx.translate(Math.round(flipCenterX * BACK_S), 0);
    targetCtx.scale(-1, 1);
    targetCtx.imageSmoothingEnabled = false;
    targetCtx.drawImage(
      im,
      Math.round((lx - flipCenterX) * BACK_S),
      Math.round(ly * BACK_S),
      Math.round(im.naturalWidth * BACK_S * scaleMul),
      Math.round(im.naturalHeight * BACK_S * scaleMul)
    );
    targetCtx.restore();
  }

  function drawSpriteRotatedOn(targetCtx, key, lx, ly, pivotLx, pivotLy, deg, flipX = false, flipCenterX = 0) {
    const im = imgs[key];
    if (!im || !im.complete || !im.naturalWidth) return;
    targetCtx.save();
    if (flipX) {
      targetCtx.translate(Math.round(flipCenterX * BACK_S), 0);
      targetCtx.scale(-1, 1);
      targetCtx.translate(Math.round((lx - flipCenterX + pivotLx) * BACK_S), Math.round((ly + pivotLy) * BACK_S));
    } else {
      targetCtx.translate(Math.round((lx + pivotLx) * BACK_S), Math.round((ly + pivotLy) * BACK_S));
    }
    targetCtx.rotate((deg * Math.PI) / 180);
    targetCtx.imageSmoothingEnabled = false;
    targetCtx.drawImage(
      im,
      Math.round(-pivotLx * BACK_S),
      Math.round(-pivotLy * BACK_S),
      im.naturalWidth * BACK_S,
      im.naturalHeight * BACK_S
    );
    targetCtx.restore();
  }

  function drawSprite(key, lx, ly, scaleMul = 1, flipX = false, flipCenterX = 0) {
    drawSpriteOn(ctx, key, lx, ly, scaleMul, flipX, flipCenterX);
  }

  function drawRadialGlow(cx, cy, radius, innerRgba, midRgba) {
    const g = ctx.createRadialGradient(cx * BACK_S, cy * BACK_S, 1 * BACK_S, cx * BACK_S, cy * BACK_S, radius * BACK_S);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.45, midRgba);
    g.addColorStop(1, 'rgba(232, 160, 58, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(
      Math.round((cx - radius) * BACK_S),
      Math.round((cy - radius) * BACK_S),
      Math.round(radius * 2 * BACK_S),
      Math.round(radius * 2 * BACK_S)
    );
  }

  function updateAndDrawSteam(now, cupCenterX, isSleep, isBusy) {
    const focusRatio = getFocusTimerRatio(Date.now());
    const isRefill = now < state.cupRefillSteamUntil;
    const isCold = focusRatio === 0;

    if (!isCold) {
      let interval = isRefill ? 190 : isSleep ? 950 : isBusy ? 340 : 540;
      let vy = isRefill ? -0.0145 : isBusy ? -0.014 : -0.0095;
      let life = isRefill ? 2200 : isSleep ? 1500 : 1900;
      let thick = isRefill;
      let alphaScale = 1.0;

      if (focusRatio !== null && focusRatio > 0) {
        // Focus timer active: fresh refill (>65%) = tall dense steam; smoothly tapers down toward cold!
        const r = focusRatio;
        interval = isRefill ? 190 : Math.round(960 - r * 720); // 240ms at 100% -> 960ms near 0%
        vy = -(0.0068 + r * 0.0087); // -0.0155 tall -> -0.0068 low
        life = Math.round(1100 + r * 1150); // 2250ms -> 1100ms
        thick = isRefill || r > 0.65;
        alphaScale = 0.36 + r * 0.78;
      }

      if (now >= nextSteamAt) {
        nextSteamAt = now + interval;
        steamPuffs.push({
          x: cupCenterX + (Math.random() - 0.5) * (thick ? 6 : 3.5),
          y: LEDGE_LY - META.cupH + 1,
          vx: 0,
          vy,
          swayPhase: Math.random() * Math.PI * 2,
          born: now,
          life,
          thick,
          alphaScale,
        });
      }
    }

    for (let i = steamPuffs.length - 1; i >= 0; i--) {
      const s = steamPuffs[i];
      const age = now - s.born;
      if (age < 0) continue;
      if (age >= s.life) { steamPuffs.splice(i, 1); continue; }
      const p = age / s.life;
      const sx = s.x + (s.vx || 0) * age + Math.sin(age * 0.0042 + s.swayPhase) * (1.2 + p * 2.6);
      const sy = s.y + s.vy * age;
      const baseA = (s.thick ? 0.72 : (isSleep ? 0.24 : isBusy ? 0.64 : 0.48)) * (s.alphaScale ?? 1);
      ctx.globalAlpha = Math.max(0, Math.min(0.88, Math.sin(p * Math.PI) * baseA));
      if (p < 0.35) px(sx, sy, s.thick ? 2 : 1.5, 1.5, '#F5ECE0');
      else if (p < 0.72) { px(sx - 0.5, sy, s.thick ? 2.5 : 2, 1.5, '#EADCC8'); px(sx + 0.5, sy - 1, 1.5, 1, '#FFF5E8'); }
      else { px(sx - 1, sy, 1.5, 1, '#D8CBB8'); px(sx + 1, sy - 1, 1, 1, '#D8CBB8'); }
      ctx.globalAlpha = 1;
    }
  }

  function updateAndDrawLanternSmoke(now, lanCenterX, lanY, active) {
    if (active && now >= nextLanternSmokeAt) {
      nextLanternSmokeAt = now + 420 + Math.random() * 240;
      lanternSmokePuffs.push({
        x: lanCenterX + (Math.random() - 0.5) * 2.2,
        y: lanY + 3,
        vy: -0.0082 - Math.random() * 0.0025,
        swayPhase: Math.random() * Math.PI * 2,
        born: now,
        life: 1750 + Math.random() * 350,
      });
    }
    for (let i = lanternSmokePuffs.length - 1; i >= 0; i--) {
      const s = lanternSmokePuffs[i];
      const age = now - s.born;
      if (age < 0) continue;
      if (age >= s.life) { lanternSmokePuffs.splice(i, 1); continue; }
      const p = age / s.life;
      const sx = s.x + Math.sin(age * 0.0038 + s.swayPhase) * (0.9 + p * 2.4);
      const sy = s.y + s.vy * age;
      ctx.globalAlpha = Math.max(0, Math.sin(p * Math.PI) * 0.46);
      if (p < 0.45) px(sx, sy, 1.5, 1.5, '#9BA3B0');
      else px(sx - 0.5, sy, 2, 1, '#79818E');
      ctx.globalAlpha = 1;
    }
  }

  function drawEmptyJarBubble(now, cx) {
    const bob = Math.sin(now * 0.0075) * 1.1;
    const bx = Math.round(cx);
    const by = Math.round(4 + bob);
    // Crisp cream pixel thought bubble (15x11) with pixel fishbone inside + teardrop
    px(bx - 6, by, 13, 1, '#181316');
    px(bx - 7, by + 1, 15, 8, '#181316');
    px(bx - 6, by + 9, 13, 1, '#181316');
    px(bx - 6, by + 1, 13, 8, '#F6ECD8');
    px(bx - 5, by + 1, 11, 1, '#FFF9EC');
    // Bubble tail dots
    px(bx - 2, by + 10, 2, 1, '#181316');
    px(bx - 1, by + 10, 1, 1, '#F6ECD8');
    px(bx - 3, by + 11, 1, 1, '#181316');
    // Tiny pixel fishbone icon inside bubble (expresses "快断粮了" with zero cluttered text!)
    px(bx - 4, by + 4, 2, 2, '#6A5B52'); // fish head skull
    px(bx - 4, by + 4, 1, 1, '#2B211E'); // eye socket
    px(bx - 2, by + 5, 6, 1, '#7D6E64'); // spine
    px(bx - 1, by + 4, 1, 3, '#7D6E64'); // rib 1
    px(bx + 1, by + 4, 1, 3, '#7D6E64'); // rib 2
    px(bx + 4, by + 4, 1, 1, '#7D6E64'); // tail fork top
    px(bx + 4, by + 6, 1, 1, '#7D6E64'); // tail fork bottom
    // Delicate blue teardrop at right cheek of bubble
    const dropOff = ((now % 1400) / 1400) * 2.5;
    px(bx + 7, by + 2 + dropOff, 1.5, 2, '#88C4EE');
    px(bx + 7, by + 2 + dropOff, 1, 1, '#E8F7FF');
  }

  function drawCoffeeCupGarnish(now, cupX, cupY) {
    // Tea-bag paper tag palette tailored to Antigravity's actual model lineup:
    // Gemini Neon / Carbon / Helium / Hydrogen / Orchestrator / Claude Opus
    const brandColors = {
      neon:         { main: '#66B8FF', hi: '#C7E8FF', dark: '#387EC7' },
      carbon:       { main: '#9AA4B2', hi: '#DFE6F0', dark: '#646E7C' },
      helium:       { main: '#F2C96B', hi: '#FFF2C2', dark: '#B58A32' },
      hydrogen:     { main: '#58D4B8', hi: '#C2FAEC', dark: '#2E9680' },
      orchestrator: { main: '#B084F8', hi: '#E5D2FF', dark: '#7A4FD1' },
      claude:       { main: '#E88258', hi: '#FFD1BA', dark: '#B25430' },
      gemini:       { main: '#7B9BFF', hi: '#C7D8FF', dark: '#4763C4' },
      default:      { main: '#E5D5BC', hi: '#FFF8EB', dark: '#A89476' },
    };

    // 1. Model brand -> hanging colored tea-bag string & paper tag draped cleanly over right exterior rim
    if (state.modelDetected) {
      const pal = brandColors[state.modelBrand] || brandColors.default;
      const sway = Math.sin(now * 0.0032) * 0.35;
      // Twine over rim
      px(cupX + 13, cupY + 3, 2, 1, '#E6D6BC');
      px(cupX + 15, cupY + 4, 1, 3, '#D1BE9E');
      // Outlined 5x6 hanging paper tag on exterior side of cup
      const tx = cupX + 14 + sway;
      const ty = cupY + 7;
      px(tx, ty, 5, 6, '#181316');
      px(tx + 1, ty + 1, 3, 4, pal.main);
      px(tx + 1, ty + 1, 2, 1, pal.hi);
      px(tx + 3, ty + 4, 1, 1, pal.dark);
    }

    // 2. Thinking effort tier -> external top-of-cup café garnish (whipped cream / foam / spoon / glint)
    const eff = state.effortTier;
    if (eff === 'xhigh' || eff === 'high') {
      // Fluffy whipped cream dome resting above the porcelain rim
      px(cupX + 5, cupY - 1, 9, 3, '#181316');
      px(cupX + 7, cupY - 3, 5, 2, '#181316');
      px(cupX + 6, cupY, 7, 2, '#EDE0CC');
      px(cupX + 6, cupY - 1, 7, 1, '#FFF8EE');
      px(cupX + 8, cupY - 2, 3, 2, '#FFFDF7');
      if (eff === 'xhigh') {
        px(cupX + 9, cupY - 3, 1, 1, '#FFFDF7');
      }
      // Angled mini café spoon sticking out the left rim (golden for xhigh, warm brass/silver for high)
      const spHi = eff === 'xhigh' ? '#FFE89A' : '#E6DFD2';
      const spMid = eff === 'xhigh' ? '#E4B24E' : '#B5ADA0';
      px(cupX + 2, cupY - 4, 2, 2, '#181316');
      px(cupX + 3, cupY - 3, 2, 2, '#181316');
      px(cupX + 4, cupY - 2, 2, 2, '#181316');
      px(cupX + 2, cupY - 3, 1, 1, spHi);
      px(cupX + 3, cupY - 2, 1, 1, spHi);
      px(cupX + 4, cupY - 1, 1, 1, spMid);
      // Extra subtle sparkle glint above whipped cream on xhigh tier
      if (eff === 'xhigh' && Math.sin(now * 0.008) > -0.15) {
        px(cupX + 12, cupY - 4, 1, 1, '#FFE88C');
      }
    } else if (eff === 'medium') {
      // Subtle warm latte micro-foam rim cap
      px(cupX + 6, cupY, 7, 2, '#181316');
      px(cupX + 7, cupY, 5, 1, '#FFF6E8');
      px(cupX + 8, cupY + 1, 3, 1, '#E6D6BE');
    }
  }

  function drawFireflies(now, isSleep) {
    if (isSleep) return;
    // Day/Night ambience (19:00 cutoff):
    // Night (nightFactor=1): all 3 luminous golden fireflies drift softly.
    // Day (nightFactor=0): only 1 subtle pale floating mote at 0.30x alpha.
    const nf = state.nightFactor;
    for (let idx = 0; idx < fireflies.length; idx++) {
      const f = fireflies[idx];
      const anchor = Math.max(36, Math.min(logW - 22, state.catX + f.relX));
      f.x = anchor + Math.sin(now * f.sx + f.p) * f.ampX;
      f.y = f.baseY + Math.cos(now * f.sy + f.p * 1.3) * f.ampY;
      const visWeight = idx === 0 ? (0.30 + 0.70 * nf) : nf;
      if (visWeight < 0.04) continue;
      const pulse = 0.48 + 0.52 * Math.sin(now * 0.0038 + f.p * 2.1);
      drawRadialGlow(
        f.x + 0.75,
        f.y + 0.75,
        f.r * (0.72 + 0.28 * nf) * (0.85 + pulse * 0.35),
        `rgba(255, 244, 170, ${(0.58 * pulse * visWeight).toFixed(3)})`,
        `rgba(235, 176, 68, ${(0.28 * pulse * visWeight).toFixed(3)})`
      );
      ctx.globalAlpha = (0.78 + pulse * 0.22) * visWeight;
      px(f.x, f.y, 1.5, 1.5, '#FFF9CC');
      ctx.globalAlpha = 1;
    }
  }

  function drawDroppedFish(tr) {
    if (!tr || state.act === 'feed_eat' || state.act === 'feed_lick') return;
    const fx = tr.x - META.fishW * 0.5;
    const fy = tr.y - META.fishH + 2;
    drawSprite('fish_treat', fx, fy);
  }

  function drawAlertFx(now, cx) {
    const bob = Math.sin(now * 0.009) * 1.8;
    const ax = cx;
    const ay = 3 + bob;
    const isWaiting = state.hostMode === 'waiting';
    const isChoice = isWaiting && state.waitingReason === 'choice';

    if (isChoice) {
      // Warm coral-amber `?` badge when waiting for the user to pick an option!
      px(ax - 3, ay, 7, 1, '#161116');
      px(ax - 4, ay + 1, 9, 8, '#161116');
      px(ax - 3, ay + 9, 7, 1, '#161116');
      px(ax - 3, ay + 1, 7, 8, '#FFBE78');
      px(ax - 2, ay + 1, 5, 1, '#FFE4BE');
      px(ax - 1, ay + 2, 3, 1, '#26140D');
      px(ax + 1, ay + 3, 1, 2, '#26140D');
      px(ax, ay + 4, 1, 2, '#26140D');
      px(ax, ay + 7, 1, 1, '#26140D');
    } else {
      const bg = isWaiting ? '#FF8F7A' : '#FFE082';
      const hi = isWaiting ? '#FFC8BC' : '#FFF7C4';
      px(ax - 2, ay, 5, 1, '#161116');
      px(ax - 3, ay + 1, 7, 7, '#161116');
      px(ax - 2, ay + 8, 5, 1, '#161116');
      px(ax - 2, ay + 1, 5, 7, bg);
      px(ax - 1, ay + 1, 3, 1, hi);
      px(ax, ay + 2, 1, 3, '#26180E');
      px(ax, ay + 6, 1, 1, '#26180E');
    }

    if (Math.abs(Math.sin(state.bellPhase)) > 0.45) {
      const bx = cx - 34;
      const by = 44;
      const waveA = isWaiting ? '#FFAD96' : '#FFE68C';
      const waveB = isWaiting ? '#E0725E' : '#DFA654';
      px(bx, by - 2, 1, 1, waveA);
      px(bx - 1, by - 1, 1, 3, waveA);
      px(bx, by + 2, 1, 1, waveA);
      px(bx - 3, by - 1, 1, 3, waveB);
    }
  }

  function drawConfusedQuestion(now, cx) {
    const bob = Math.sin(now * 0.01) * 1.4;
    const qx = cx;
    const qy = 14 + bob;
    px(qx - 3, qy, 7, 1, '#161116');
    px(qx - 4, qy + 1, 9, 8, '#161116');
    px(qx - 3, qy + 9, 7, 1, '#161116');
    px(qx - 3, qy + 1, 7, 8, '#F6ECD8');
    px(qx - 1, qy + 2, 3, 1, '#2E2328');
    px(qx + 1, qy + 3, 1, 2, '#2E2328');
    px(qx, qy + 4, 1, 2, '#2E2328');
    px(qx, qy + 7, 1, 1, '#2E2328');
  }

  function drawAlertExclamation(now, cx, targetAspect) {
    const bob = Math.sin(now * 0.016) * 1.4;
    const ax = cx;
    const ay = 13 + bob;
    const fill = targetAspect === 'red' ? '#FF7466' : targetAspect === 'amber' ? '#FFD466' : '#74E5B2';
    const hi = targetAspect === 'red' ? '#FFD6CF' : targetAspect === 'amber' ? '#FFF6CC' : '#D9FFEC';
    px(ax - 2, ay, 5, 1, '#161116');
    px(ax - 3, ay + 1, 7, 8, '#161116');
    px(ax - 2, ay + 9, 5, 1, '#161116');
    px(ax - 2, ay + 1, 5, 8, fill);
    px(ax - 1, ay + 1, 3, 1, hi);
    px(ax, ay + 2, 1, 4, '#1D1418');
    px(ax, ay + 7, 1, 1, '#1D1418');
  }

  function drawSweatDrop(now, cx) {
    const cyc = (now % 1900) / 1900;
    const sx = cx - 16;
    const sy = 24 + cyc * 7;
    ctx.globalAlpha = Math.max(0.15, 1 - cyc * 0.65);
    px(sx, sy, 1, 1, '#151118');
    px(sx - 1, sy + 1, 3, 2, '#151118');
    px(sx, sy + 1, 1, 2, '#99C7EB');
    px(sx, sy + 1, 1, 1, '#EFF9FF');
    ctx.globalAlpha = 1;
  }

  function drawSpeedLines(now) {
    for (let i = state.speedLines.length - 1; i >= 0; i--) {
      const s = state.speedLines[i];
      const age = now - s.born;
      if (age < 0) continue;
      if (age >= s.life) { state.speedLines.splice(i, 1); continue; }
      const p = age / s.life;
      const sx = s.x - s.dir * (age * 0.032);
      const curLen = Math.max(2, s.len * (1 - p * 0.7));
      ctx.globalAlpha = (1 - p) * 0.58;
      px(s.dir > 0 ? sx - curLen : sx, s.y, curLen, 1, '#F5E7CC');
      ctx.globalAlpha = 1;
    }
  }

  function drawParticles(now) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      const age = now - p.born;
      if (age < 0) continue;
      if (age >= p.life) { particles.splice(i, 1); continue; }
      const prog = age / p.life;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + (p.g ? 0.5 * p.g * age * age : 0);
      ctx.globalAlpha = Math.max(0, 1 - prog);
      if (p.kind === 'heart') {
        px(x, y, 2, 1, '#EE7B6E'); px(x + 3, y, 2, 1, '#EE7B6E');
        px(x, y + 1, 5, 1, '#EE7B6E'); px(x + 1, y + 2, 3, 1, '#F8A99D'); px(x + 2, y + 3, 1, 1, '#FFE082');
      } else if (p.kind === 'note') {
        px(x + 1, y, 3, 1, '#FFE28A'); px(x + 1, y + 1, 1, 3, '#FFE28A'); px(x, y + 3, 2, 2, '#FFE28A');
      } else if (p.kind === 'crumb') {
        px(x, y, 1.5, 1.5, p.color || '#DFB67E');
      } else if (p.kind === 'spark') {
        px(x, y, 1.5, 1.5, '#FFF2A6');
      } else if (p.kind === 'ember') {
        px(x, y, 1.5, 1.5, p.color || '#FF8A3D');
      } else if (p.kind === 'dust') {
        px(x, y, 2, 2, '#C8BCA8');
      } else if (p.kind === 'sigh') {
        px(x, y, 2, 1.5, '#C4D7EC');
      } else if (p.kind === 'sleepZ') {
        px(x, y, 3, 1, '#C4D7EC'); px(x + 1, y + 1, 1, 1, '#C4D7EC'); px(x, y + 2, 3, 1, '#C4D7EC');
      }
      ctx.globalAlpha = 1;
    }
  }

  function pickIdleHead(now) {
    if (now >= state.nextBlinkAt) {
      state.blinkStart = now;
      state.nextBlinkAt = now + 2900 + Math.random() * 3200;
    }
    const blinkAge = now - state.blinkStart;
    if (blinkAge >= 0 && blinkAge < 250) {
      if (blinkAge < 55 || blinkAge >= 195) return 'idle_head_half';
      return 'idle_head_closed';
    }
    if (now >= state.nextEarFlickAt) {
      state.earFlickUntil = now + 170;
      state.nextEarFlickAt = now + 5000 + Math.random() * 5200;
    }
    if (now < state.earFlickUntil) return 'idle_head_ear';

    // Watching freshly refilled rising coffee steam!
    if (now < state.watchSteamUntil) {
      return Math.sin(now * 0.005) > -0.2 ? 'idle_head_look_u' : 'idle_head_look_l';
    }
    // Glancing toward the vintage railway signal lamp (on amber/red alert or lamp test click!)
    if (now < state.signalGlanceUntil) {
      const sig = getSignalPos();
      const relSig = (sig.sigCenterX - state.catX) * (-state.facing);
      return relSig < 0 ? 'idle_head_look_l' : 'idle_head_look_r';
    }

    if (state.hovered) {
      const rel = state.mouseRelSide * (-state.facing);
      if (rel < -0.25) return 'idle_head_look_l';
      if (rel > 0.25) return 'idle_head_look_r';
      return 'idle_head_open';
    }
    const ff = fireflies[0];
    const relF = (ff.x - state.catX) * (-state.facing);
    if (relF < -12) return 'idle_head_look_l';
    if (relF > 12) return 'idle_head_look_r';
    return 'idle_head_open';
  }

  function pickFocusHead(now) {
    if (now >= state.nextBlinkAt) {
      state.blinkStart = now;
      state.nextBlinkAt = now + 3400 + Math.random() * 3200;
    }
    const blinkAge = now - state.blinkStart;
    if (blinkAge >= 0 && blinkAge < 240) {
      if (blinkAge < 55 || blinkAge >= 185) return 'focus_head_half';
      return 'focus_head_closed';
    }
    return 'focus_head_open';
  }

  function cycleIdx(phaseRad, count) {
    return Math.floor(((((phaseRad / (Math.PI * 2)) % 1) + 1) % 1) * count) % count;
  }

  // Draw the cat into our 112x88 offscreen scratch canvas, apply silhouette-clipped warm lantern rim-light, then blit!
  // Hand-crafted studio hi-bit pixel art: Vintage 3-Aspect Japanese Nighttime Railway Signal Post (15x37).
  // Exact stature twin to the antique brass oil lantern on the right (38px tall), standing beside the left treat jar.
  // Green (<85% calm track clear), Amber (85-94% caution), Red (>=95% slow-breathing stop beacon).
  const SIGNAL_POST_GRID = [
    '......KKK......',
    '.....KKBKK.....',
    '...KKTTBTTKK...',
    '..KTTLLLLLTTK..',
    '.KTLMKLLLKMDSK.',
    '.KTLMK111KMDSK.',
    '.KTMMK111KDDSK.',
    '.KTMMK111KDDSK.',
    '.KTLMKLLLKMDSK.',
    '.KTLMK222KMDSK.',
    '.KTMMK222KDDSK.',
    '.KTMMK222KDDSK.',
    '.KTLMKLLLKMDSK.',
    '.KTLMK333KMDSK.',
    '.KTMMK333KDDSK.',
    '.KTMMK333KDDSK.',
    '.KTMMKKKKKDDSK.',
    '..KTTMMMDDSSK..',
    '...KKTTSSSKK...',
    '....KKGBGKK....',
    '.....KLMDK.....',
    '.....KLMDK.....',
    '....KKLMDKK....',
    '.....KLMDK.....',
    '....KKKKKKK....',
    '....KPPNPQK....',
    '....KPQNNQK....',
    '....KKKKKKK....',
    '.....KLMDK.....',
    '.....KLMDK.....',
    '....KKLMDKK....',
    '.....KLMDK.....',
    '....KKLMDKK....',
    '...KLLMMMDDK...',
    '...KGBMMMDGK...',
    '..KLLMMMMDDDK..',
    '..KKKKKKKKKKK..',
  ];

  function getJarSpriteKey(jarOpen, displayTier) {
    const base = jarOpen ? 'jar_open' : 'jar_closed';
    if (displayTier >= 4) return base;
    const tiered = `${base}_${Math.max(0, Math.min(3, displayTier))}`;
    return SPRITE_URIS[tiered] ? tiered : base;
  }

  function drawTreatJar(now) {
    if (!jarVisible) return;
    const jarY = LEDGE_LY - META.jarH + 2;
    const isEmpty = isWeeklyJarEmpty();
    const jarOpen = !isEmpty && Boolean(state.jarHovered || state.drag);

    let shakeX = 0;
    let shakeY = 0;
    if (now < state.jarHardShakeUntil) {
      shakeX = Math.sin(now * 0.085) * 2.4;
      shakeY = -Math.abs(Math.sin(now * 0.042)) * 1.4;
    } else if (now < state.jarShakeUntil) {
      shakeX = Math.sin(now * 0.065) * 1.2;
    }

    let displayTier = state.weeklyTier;
    let refillPulse = 0;
    if (state.jarRefillAnim) {
      const a = state.jarRefillAnim;
      const p = Math.min(1, Math.max(0, (now - a.startAt) / Math.max(1, a.durMs)));
      if (!a.effectsOnly) {
        displayTier = Math.min(4, Math.max(0, Math.floor(a.fromLevel + (a.toLevel - a.fromLevel) * p + 0.001)));
      } else {
        displayTier = 4;
      }
      refillPulse = Math.sin(p * Math.PI);
      if (p >= 1) state.jarRefillAnim = null;
    }

    if (refillPulse > 0.02) {
      drawRadialGlow(
        jarX + META.jarW * 0.5 + shakeX,
        jarY + META.jarH * 0.5 + shakeY,
        22 + refillPulse * 8,
        `rgba(255, 232, 148, ${(0.58 * refillPulse).toFixed(3)})`,
        `rgba(235, 178, 72, ${(0.24 * refillPulse).toFixed(3)})`
      );
    } else if (jarOpen) {
      drawRadialGlow(jarX + META.jarW * 0.45, jarY + META.jarH * 0.55, 19, 'rgba(255, 224, 134, 0.38)', 'rgba(232, 168, 68, 0.14)');
    }

    drawSprite(getJarSpriteKey(jarOpen, displayTier), jarX + shakeX, jarY + shakeY);
  }

  function drawOilLantern(now, isSleep, isAlert, nf) {
    const { lanX, lanY, lanCenterX } = getLanternPos();
    const lanWobbleX = now < state.lanternWobbleUntil ? Math.sin(now * 0.05) * 1.1 : 0;
    const tier = state.fiveHourTier; // 3: 70-100%, 2: 30-69%, 1: 10-29%, 0: <10%
    const isOff = state.lanternOff;

    const resetFlash = now < state.lanternResetFlashUntil
      ? Math.sin(Math.min(1, Math.max(0, (state.lanternResetFlashUntil - now) / 1150)) * Math.PI)
      : 0;

    const tierGlowMul = tier === 3 ? 1.0 : tier === 2 ? 0.68 : tier === 1 ? 0.38 : 0.16;
    const tierRadiusMul = tier === 3 ? 1.0 : tier === 2 ? 0.76 : tier === 1 ? 0.52 : 0.34;
    const dimJitter = tier === 1 ? (Math.sin(now * 0.028) * 0.14 + Math.sin(now * 0.061) * 0.07) : 0;
    const emberPulse = tier === 0 ? (0.65 + 0.35 * Math.sin(now * 0.008)) : 1.0;

    const flicker = isOff
      ? Math.sin(now * 0.009) * 0.02
      : (Math.sin(now * 0.0062) * 0.08 + Math.sin(now * 0.0137) * 0.04) * (0.65 + 0.35 * nf);
    const dayNightR = 16 + 9 * nf;
    const baseR = isAlert ? (dayNightR + 5) + Math.sin(now * 0.009) * 3.0 : dayNightR + flicker * 8;
    const glowR = isOff ? 9.5 : Math.max(8, baseR * tierRadiusMul + resetFlash * 14);
    const glowA = isOff
      ? Math.max(0.05, state.glowAlpha + flicker)
      : Math.max(0.06, (state.glowAlpha + flicker + dimJitter) * tierGlowMul * emberPulse + resetFlash * 0.45);

    const innerColor = isOff
      ? `rgba(255, 146, 62, ${(glowA * 1.6).toFixed(3)})`
      : tier <= 1
        ? `rgba(255, 134, 58, ${(Math.min(0.85, glowA * 1.15)).toFixed(3)})`
        : `rgba(255, 224, 126, ${(Math.min(0.95, glowA * 0.78)).toFixed(3)})`;
    const midColor = isOff
      ? 'rgba(200, 84, 34, 0.08)'
      : tier <= 1
        ? `rgba(214, 74, 32, ${(Math.min(0.45, glowA * 0.46)).toFixed(3)})`
        : `rgba(232, 160, 58, ${(Math.min(0.55, glowA * 0.32)).toFixed(3)})`;

    drawRadialGlow(lanCenterX + lanWobbleX, lanY + META.lanH * 0.60, glowR, innerColor, midColor);

    if (isOff) {
      drawSprite('lantern_off', lanX + lanWobbleX, lanY);
      updateAndDrawLanternSmoke(now, lanCenterX + lanWobbleX, lanY, false);
    } else if (tier >= 2) {
      drawSprite(`lantern_${Math.floor(state.lanternPhase) % 6}`, lanX + lanWobbleX, lanY);
      if (tier === 2) {
        // Slightly mellowed flame core for 30-69% medium tier
        ctx.globalAlpha = 0.24;
        px(lanX + lanWobbleX + 7, lanY + 18, 5, 7, '#6B3A18');
        ctx.globalAlpha = 1;
      }
      updateAndDrawLanternSmoke(now, lanCenterX + lanWobbleX, lanY, false);
    } else if (tier === 1) {
      // 10-29%: dim flickering orange-red small flame inside lantern chamber
      drawSprite('lantern_off', lanX + lanWobbleX, lanY);
      const flH = Math.sin(now * 0.025) > -0.2 ? 4 : 3;
      const fx = lanX + lanWobbleX + 8;
      const fy = lanY + 24 - flH;
      px(fx, fy + 1, 3, flH - 1, '#D94B24');
      px(fx + 1, fy, 1, flH, '#FF8A38');
      if (flH >= 4) px(fx + 1, fy + 2, 1, 1, '#FFE084');
      updateAndDrawLanternSmoke(now, lanCenterX + lanWobbleX, lanY, false);
    } else {
      // <10%: weak glowing ember + thin grey smoke wisp rising from top!
      drawSprite('lantern_off', lanX + lanWobbleX, lanY);
      const ex = lanX + lanWobbleX + 8.5;
      const ey = lanY + 23;
      ctx.globalAlpha = 0.65 + 0.35 * emberPulse;
      px(ex, ey, 2, 2, '#D94222');
      px(ex + 0.5, ey, 1, 1, '#FFA44A');
      ctx.globalAlpha = 1;
      updateAndDrawLanternSmoke(now, lanCenterX + lanWobbleX, lanY, true);
    }

    return { lanCenterX, lanLight: isOff ? 0.0 : Math.min(1, state.glowAlpha) * tierGlowMul * (0.55 + 0.45 * nf) };
  }

  function ensureSignalPostCache() {
    if (signalCache.ready) return true;
    const pal = {
      K: '#181316',
      M: '#342D33',
      L: '#594E54',
      D: '#241F25',
      T: '#C2AF92',
      S: '#827366',
      B: '#E2B25C',
      G: '#996D30',
      P: '#E6D4B5',
      Q: '#BC9F7B',
      N: '#3D2E2A',
    };
    const offColors = {
      '1': ['#3A1E21', '#4C272A', '#6A3F42'],
      '2': ['#382B1B', '#4B3923', '#6A5539'],
      '3': ['#1A2E28', '#25423A', '#3D6257'],
    };
    const onColors = {
      red:   ['#E23C35', '#FF6C5E', '#FFEBE0'],
      amber: ['#E69524', '#FFCA57', '#FFF8D6'],
      green: ['#29A472', '#64E0AA', '#E2FFF0'],
    };
    for (const aspect of ['green', 'amber', 'red']) {
      const c = D.createElement('canvas');
      c.width = SIGNAL_W * BACK_S;
      c.height = SIGNAL_H * BACK_S;
      c.__spriteKey = `signal_cache_${aspect}`;
      const cctx = c.getContext('2d');
      if (!cctx) return false;
      cctx.imageSmoothingEnabled = false;
      for (let gy = 0; gy < SIGNAL_POST_GRID.length; gy++) {
        const row = SIGNAL_POST_GRID[gy];
        for (let gx = 0; gx < row.length; gx++) {
          const ch = row[gx];
          if (ch === '.') continue;
          let col = pal[ch];
          if (ch === '1' || ch === '2' || ch === '3') {
            const isLit = (ch === '1' && aspect === 'red') || (ch === '2' && aspect === 'amber') || (ch === '3' && aspect === 'green');
            const ly = ch === '1' ? gy - 5 : ch === '2' ? gy - 9 : gy - 13;
            const lx = gx - 6;
            if (isLit) {
              const set = onColors[aspect];
              if ((lx === 0 && ly === 0) || (lx === 1 && ly === 1)) col = set[2];
              else if (ly === 0 || lx === 0) col = set[1];
              else col = set[0];
            } else {
              const set = offColors[ch];
              if (lx === 0 && ly === 0) col = set[2];
              else if (lx === 1 && ly === 1) col = set[1];
              else col = set[0];
            }
          }
          cctx.fillStyle = col;
          cctx.fillRect(gx * BACK_S, gy * BACK_S, BACK_S, BACK_S);
        }
      }
      signalCache[aspect] = c;
    }
    signalCache.ready = true;
    return true;
  }

  function drawRailwaySignalPost(now, isSleep) {
    const sig = getSignalPos();
    if (!sig.visible) return;
    const { sigX, sigY, sigCenterX } = sig;
    const aspect = getActiveSignalAspect(now);
    const sleepDim = isSleep ? 0.45 : 1.0;
    const haloDim = (0.72 + 0.28 * state.nightFactor) * sleepDim;

    const pulse = aspect === 'red'
      ? (0.78 + 0.22 * Math.sin(now * 0.0045))
      : aspect === 'amber'
        ? (0.88 + 0.12 * Math.sin(now * 0.0032))
        : (0.94 + 0.06 * Math.sin(now * 0.0022));

    const lensCenterY = sigY + (aspect === 'red' ? 6.5 : aspect === 'amber' ? 10.5 : 14.5);

    // 1. Subtle back-glow halo behind the signal head
    if (aspect === 'red') {
      drawRadialGlow(
        sigCenterX,
        lensCenterY,
        20 + pulse * 4,
        `rgba(255, 84, 72, ${(0.64 * pulse * haloDim).toFixed(3)})`,
        `rgba(218, 44, 38, ${(0.24 * pulse * haloDim).toFixed(3)})`
      );
    } else if (aspect === 'amber') {
      drawRadialGlow(
        sigCenterX,
        lensCenterY,
        17 + pulse * 2.5,
        `rgba(255, 198, 78, ${(0.50 * pulse * haloDim).toFixed(3)})`,
        `rgba(225, 136, 36, ${(0.18 * pulse * haloDim).toFixed(3)})`
      );
    } else {
      drawRadialGlow(
        sigCenterX,
        lensCenterY,
        13.5,
        `rgba(72, 224, 158, ${(0.34 * pulse * haloDim).toFixed(3)})`,
        `rgba(34, 148, 102, ${(0.11 * pulse * haloDim).toFixed(3)})`
      );
    }

    // 2. Grounded contact shadow on the composer border
    ctx.globalAlpha = 0.28;
    px(sigX + 1, LEDGE_LY + 1, 13, 1, '#0B090E');
    ctx.globalAlpha = 1;

    // 3. Single GPU blit from pre-rendered offscreen canvas (zero 555-iter per-frame pixel loop!)
    if (ensureSignalPostCache() && signalCache[aspect]) {
      ctx.drawImage(signalCache[aspect], Math.round(sigX * BACK_S), Math.round(sigY * BACK_S));
    }

    // 4. Subtle front glass bloom right over the active lens + delicate light spill below base
    if (aspect === 'red') {
      drawRadialGlow(sigCenterX, lensCenterY, 5.8 + pulse * 1.8, `rgba(255, 165, 148, ${(0.58 * pulse * haloDim).toFixed(3)})`, 'rgba(255, 68, 56, 0)');
      ctx.globalAlpha = 0.22 * pulse * haloDim;
      px(sigX - 1, LEDGE_LY + 2, 17, 1, '#FF6A5C');
      ctx.globalAlpha = 1;
    } else if (aspect === 'amber') {
      drawRadialGlow(sigCenterX, lensCenterY, 5.2 + pulse * 1.2, `rgba(255, 232, 152, ${(0.48 * pulse * haloDim).toFixed(3)})`, 'rgba(245, 164, 46, 0)');
      ctx.globalAlpha = 0.18 * pulse * haloDim;
      px(sigX - 1, LEDGE_LY + 2, 17, 1, '#FFCA57');
      ctx.globalAlpha = 1;
    } else {
      drawRadialGlow(sigCenterX, lensCenterY, 4.4, `rgba(166, 255, 214, ${(0.36 * pulse * haloDim).toFixed(3)})`, 'rgba(54, 184, 130, 0)');
      ctx.globalAlpha = 0.13 * pulse * haloDim;
      px(sigX, LEDGE_LY + 2, 15, 1, '#58D69E');
      ctx.globalAlpha = 1;
    }
  }

  function renderCatLayer(now, catDrawX, catDrawY, flip, speedMult, lanCenterX, lanLight) {
    const useRim = Boolean(rimCanvas && rimCtx);
    const tCtx = useRim ? rimCtx : ctx;
    const ox = useRim ? 0 : catDrawX;
    const oy = useRim ? 0 : catDrawY;
    const fcx = useRim ? 56 : state.catX;

    if (useRim) {
      rimCtx.clearRect(0, 0, rimCanvas.width, rimCanvas.height);
      rimCtx.globalCompositeOperation = 'source-over';
      rimCtx.imageSmoothingEnabled = false;
    }

    if (state.act === 'run' || state.act === 'feed_run' || state.act === 'return_run' || state.act === 'prop_run' || state.act === 'sleep_run') {
      const rIdx = cycleIdx(state.runPhase, RUN_FRAME_COUNT);
      drawSpriteOn(tCtx, HAS_RUN_SPRITES ? `run_${rIdx}` : `walk_${rIdx % WALK_FRAME_COUNT}`, ox, oy, 1, flip, fcx);
    } else if (state.act === 'walk' || state.act === 'feed_approach' || state.act === 'return_walk' || state.act === 'prop_walk' || state.act === 'sleep_walk' || state.act === 'hunt_stalk_walk') {
      const wIdx = cycleIdx(state.walkPhase, WALK_FRAME_COUNT);
      const bobY = -Math.abs(Math.sin(state.walkPhase)) * 0.7;
      drawSpriteOn(tCtx, `walk_${wIdx}`, ox, oy + bobY, 1, flip, fcx);
    } else if (state.act === 'beg') {
      drawSpriteOn(tCtx, 'beg', ox, oy + Math.sin(now * 0.009) * 0.9, 1, flip, fcx);
    } else if (state.act === 'prop_sniff') {
      // PURE multi-frame forward sniff (planted hind paws 100% STILL, ZERO whole-body rocking!):
      const el = state.propTask ? Math.max(0, now - state.propTask.subAt) : 0;
      const sKey = (Math.floor(el / 340) % 2 === 0) ? 'sniff_0' : 'sniff_1';
      drawSpriteOn(tCtx, sKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'prop_recoil') {
      // PURE multi-frame startled recoil (recoil_0 "EW!" -> recoil_1 full airplane ears, planted base 100% STILL!):
      const el = state.propTask ? Math.max(0, now - state.propTask.subAt) : 0;
      const rKey = el < 420 ? 'recoil_0' : 'recoil_1';
      drawSpriteOn(tCtx, rKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'prop_bat') {
      // PURE 3-frame paw-only tap/swat (bat_0 poised up -> bat_1 reach -> bat_2 tap down, torso 100% STILL!):
      const el = state.propTask ? Math.max(0, now - state.propTask.subAt) : 0;
      const phaseMs = el % 540;
      const bKey = phaseMs < 170 ? 'bat_0' : phaseMs < 320 ? 'bat_1' : 'bat_2';
      drawSpriteOn(tCtx, bKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'prop_warm') {
      // PURE 2-frame cozy paw-warming rub by the lantern (torso 100% STILL, ZERO whole-body swaying!):
      const el = state.propTask ? Math.max(0, now - state.propTask.subAt) : 0;
      const wKey = (Math.floor(el / 780) % 2 === 0) ? 'warm_0' : 'warm_1';
      drawSpriteOn(tCtx, wKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'prop_jar_sad') {
      // Empty jar (<5% weekly quota): dedicated torso-locked sad expression (droopy ears, teary eyes, frown) gently pawing empty glass!
      const el = state.propTask ? Math.max(0, now - state.propTask.subAt) : 0;
      const useFrame1 = (Math.floor(el / 620) % 2 === 1);
      const jKey = useFrame1
        ? (SPRITE_URIS.jar_sad_1 ? 'jar_sad_1' : 'bat_2')
        : (SPRITE_URIS.jar_sad_0 ? 'jar_sad_0' : 'bat_0');
      drawSpriteOn(tCtx, jKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'hunt_crouch') {
      drawSpriteOn(tCtx, 'hunt_crouch', ox, oy + Math.sin(now * 0.0075) * 0.5, 1, flip, fcx);
    } else if (state.act === 'hunt_wiggle') {
      drawSpriteOn(tCtx, `hunt_wiggle_${cycleIdx(state.wigglePhase, 4)}`, ox, oy, 1, flip, fcx);
    } else if (state.act === 'hunt_pounce') {
      drawSpriteRotatedOn(tCtx, 'hunt_leap', ox, oy, 56, 46, state.hunt.pounceTiltDeg, flip, fcx);
    } else if (state.act === 'hunt_land') {
      drawSpriteOn(tCtx, 'hunt_catch', ox, oy, 1, flip, fcx);
    } else if (state.act === 'nuzzle') {
      let nKey = 'nuzzle_0';
      if (state.mouseRelSide < -0.22) nKey = Math.sin(state.nuzzlePhase * 2) > 0 ? 'nuzzle_3' : 'nuzzle_0';
      else if (state.mouseRelSide > 0.22) nKey = Math.sin(state.nuzzlePhase * 2) > 0 ? 'nuzzle_1' : 'nuzzle_2';
      else nKey = ['nuzzle_0', 'nuzzle_3', 'nuzzle_2', 'nuzzle_1'][cycleIdx(state.nuzzlePhase, 4)];
      drawSpriteOn(tCtx, nKey, ox, oy);
    } else if (state.act === 'feed_eat' && state.treat) {
      const elapsed = now - state.treat.eatStart;
      let eKey = 'eat_0';
      if (elapsed < 600) eKey = 'eat_0';
      else if (elapsed < 1450) eKey = (Math.floor(elapsed / 260) % 2 === 0) ? 'eat_1' : 'eat_0';
      else if (elapsed < 2350) eKey = (Math.floor(elapsed / 280) % 2 === 0) ? 'eat_2' : 'eat_1';
      else eKey = (Math.floor(elapsed / 240) % 2 === 0) ? 'eat_3' : 'eat_2';
      drawSpriteOn(tCtx, eKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'feed_lick' || state.act === 'groom') {
      // PURE multi-frame torso-locked real-cat grooming (planted body 100% STILL — ONLY paw + head + tongue move!):
      // 0..1500ms: Right paw 3 rhythmic licks (groom_r0 down <-> groom_r1 head-lift up, 500ms/lick)
      // 1500..2350ms: Same right paw washes left cheek (groom_r2 -> groom_r1 -> groom_r2)
      // 2350..2750ms: Calm paws-lowered transition pause (groom_pause) before switching paws!
      // 2750..4250ms: Left paw 3 rhythmic licks (groom_l0 down <-> groom_l1 head-lift up, cap stays same tilt!)
      // 4250..5000ms: Same left paw washes right cheek (groom_l_mid -> groom_l2 -> groom_l_mid)
      // 5000..5200ms: Calm finish (groom_pause)
      const gElapsed = Math.max(0, now - (state.groomStartAt || state.actStartedAt)) % 5200;
      let gKey = 'groom_r0';
      if (gElapsed < 1500) {
        gKey = ((gElapsed % 500) < 250) ? 'groom_r0' : 'groom_r1';
      } else if (gElapsed < 2350) {
        const sub = gElapsed - 1500;
        gKey = sub < 320 ? 'groom_r2' : sub < 540 ? 'groom_r1' : 'groom_r2';
      } else if (gElapsed < 2750) {
        gKey = 'groom_pause';
      } else if (gElapsed < 4250) {
        gKey = (((gElapsed - 2750) % 500) < 250) ? 'groom_l0' : 'groom_l1';
      } else if (gElapsed < 5000) {
        const sub = gElapsed - 4250;
        gKey = sub < 240 ? 'groom_l_mid' : sub < 540 ? 'groom_l2' : 'groom_l_mid';
      } else {
        gKey = 'groom_pause';
      }
      drawSpriteOn(tCtx, gKey, ox, oy, 1, flip, fcx);
    } else if (state.act === 'stretch') {
      const prog = Math.min(1, Math.max(0, (now - state.actStartedAt) / Math.max(1, state.actEndsAt - state.actStartedAt)));
      const sIdx = prog < 0.18 ? 0 : prog < 0.36 ? 1 : prog < 0.78 ? 2 : 3;
      drawSpriteOn(tCtx, `stretch_${sIdx}`, ox, oy, 1, flip, fcx);
    } else if (state.act === 'sleep') {
      drawSpriteOn(tCtx, `sleep_tail_${cycleIdx(state.tailPhase, 6)}`, ox, oy, 1, flip, fcx);
      drawSpriteOn(tCtx, 'sleep_body', ox, oy + Math.sin(now * 0.0017) * 0.7, 1, flip, fcx);
    } else if (state.act === 'typing') {
      const tBodyIdx = Math.floor(state.typingPhase * 6) % 6;
      drawSpriteOn(tCtx, `typing_tail_${cycleIdx(state.tailPhase, 8)}`, ox, oy);
      drawSpriteOn(tCtx, `typing_body_${tBodyIdx}`, ox, oy);
      drawSpriteRotatedOn(tCtx, 'typing_head', ox, oy + state.headY, 54, 34, state.headRot);
    } else if (state.act === 'bell') {
      drawSpriteOn(tCtx, `tail_${cycleIdx(state.tailPhase, 10)}`, ox, oy);
      drawSpriteOn(tCtx, `bell_body_${cycleIdx(state.bellPhase, 8)}`, ox, oy);
      drawSpriteRotatedOn(tCtx, 'bell_head', ox, oy + state.headY, 52, 34, state.headRot);
    } else if (state.act === 'focus') {
      drawSpriteOn(tCtx, `tail_${cycleIdx(state.tailPhase, 10)}`, ox, oy, 1, flip, fcx);
      drawSpriteOn(tCtx, 'focus_torso', ox, oy, 1, flip, fcx);
      drawSpriteRotatedOn(tCtx, pickFocusHead(now), ox, oy + state.headY, 52, 34, state.headRot, flip, fcx);
    } else {
      drawSpriteOn(tCtx, `tail_${cycleIdx(state.tailPhase, 10)}`, ox, oy, 1, flip, fcx);
      drawSpriteOn(tCtx, 'idle_torso', ox, oy, 1, flip, fcx);
      drawSpriteRotatedOn(tCtx, pickIdleHead(now), ox, oy + state.headY, 52, 34, state.headRot, flip, fcx);
    }

    // Dynamic Lantern Rim Lighting clipped strictly to the cat's exact silhouette via source-atop!
    const dLan = state.catX - lanCenterX;
    const prox = Math.max(0, 1 - Math.abs(dLan) / 145) * lanLight;
    const rimBoost = state.act === 'prop_warm' ? 1.28 : 1.0;
    const rimAlpha = Math.min(0.38, prox * 0.30 * rimBoost);
    state.lastRimAlpha = Number(rimAlpha.toFixed(3));

    if (useRim) {
      if (rimAlpha > 0.02 && typeof rimCtx.createLinearGradient === 'function') {
        rimCtx.save();
        rimCtx.globalCompositeOperation = 'source-atop';
        // Light sweeps strictly from whichever side of the cat faces the lantern!
        const litFromLeft = dLan >= 0;
        const x0 = litFromLeft ? 24 * BACK_S : 88 * BACK_S;
        const x1 = litFromLeft ? 78 * BACK_S : 34 * BACK_S;
        const grad = rimCtx.createLinearGradient(x0, 28 * BACK_S, x1, 66 * BACK_S);
        grad.addColorStop(0, `rgba(255, 214, 126, ${rimAlpha.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(244, 178, 78, ${(rimAlpha * 0.38).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(232, 160, 58, 0)');
        rimCtx.fillStyle = grad;
        rimCtx.fillRect(0, 0, rimCanvas.width, rimCanvas.height);
        rimCtx.restore();
      }
      ctx.drawImage(rimCanvas, Math.round(catDrawX * BACK_S), Math.round(catDrawY * BACK_S));
    }

    // Overlays drawn cleanly on top of the lit cat
    if (state.act === 'typing') {
      const tBodyIdx = Math.floor(state.typingPhase * 6) % 6;
      if (tBodyIdx === 0 || tBodyIdx === 3) {
        const sx = tBodyIdx === 0 ? catDrawX + 46 : catDrawX + 34;
        const sy = catDrawY + 46 - ((state.typingPhase * 6) % 1) * 8;
        px(sx, sy, 1.5, 1.5, '#FFE892');
        if (speedMult > 1.35) px(sx + 3, sy - 2, 1, 1, '#FFF8CC');
      }
    } else if (state.act === 'bell') {
      drawAlertFx(now, state.catX);
    } else if (state.act === 'hunt_land') {
      if (state.hunt.caught) {
        const fx = state.catX + state.facing * 15;
        const fy = LEDGE_LY - 3;
        const p = 0.65 + 0.35 * Math.sin(now * 0.022);
        drawRadialGlow(fx, fy, 8.5 * p, 'rgba(255, 250, 178, 0.85)', 'rgba(240, 184, 68, 0.38)');
        px(fx - 1, fy - 1, 2, 2, '#FFFCE0');
      } else {
        drawConfusedQuestion(now, state.catX + state.facing * 8);
      }
    } else if (state.propTask?.kind === 'relight' && state.propTask.phase === 'notice') {
      drawConfusedQuestion(now, state.catX + state.facing * 6);
    } else if (state.propTask?.kind === 'signal_switch' && state.propTask.phase === 'notice') {
      drawAlertExclamation(now, state.catX + state.facing * 4, state.propTask.targetAspect);
    } else if (state.act === 'prop_jar_sad') {
      drawEmptyJarBubble(now, state.catX + state.facing * 4);
    }
  }

  function getDesiredMinFrameMs(now) {
    const hasLiveFx = Boolean(
      state.hovered || state.jarHovered || state.lanternHovered || state.cupHovered || state.signalHovered
      || state.drag || state.lure.active || state.treat || state.propTask
      || state.jarRefillAnim || particles.length > 0 || state.speedLines.length > 0
      || now < state.lanternWobbleUntil || now < state.cupJiggleUntil
      || now < state.jarShakeUntil || now < state.jarHardShakeUntil || now < state.lanternResetFlashUntil
      || Math.abs(state.scaleX - 1) > 0.008 || Math.abs(state.scaleY - 1) > 0.008
    );
    if (hasLiveFx) return 0; // Full 60fps during any interaction/particles/spring
    if (state.act === 'sleep' && !state.sleepApproaching) return 48; // ~20fps calm sleep
    if (state.act === 'sit' || state.act === 'focus') return 32; // ~30fps calm idle
    return 0; // Full 60fps for walk/run/typing/bell/groom/stretch/nuzzle/hunt/props
  }

  function tick(now) {
    if (destroyed) return;
    rafId = W.requestAnimationFrame(tick);
    if (D.hidden || settings.hidden || !ctx || !stageEl?.isConnected || loadedCount < 16) return;

    const minFrameMs = getDesiredMinFrameMs(now);
    if (minFrameMs > 0 && state.lastRenderAt > 0 && (now - state.lastRenderAt) < minFrameMs) {
      state.skippedFrames++;
      return;
    }
    state.lastRenderAt = now;
    state.renderedFrames++;

    const dt = Math.min(80, Math.max(1, now - state.lastTime));
    state.lastTime = now;
    const dtSec = dt / 1000;
    const lerp = Math.min(1, dt * 0.012);

    const targetNight = isNightNow() ? 1.0 : 0.0;
    state.nightFactor += (targetNight - state.nightFactor) * Math.min(1, dt * 0.004);

    stepFocusTimer(now);
    stepCatBrain(now, dt);

    const stiffness = 180;
    const damping = 18;
    state.velScaleX += ((1 - state.scaleX) * stiffness - state.velScaleX * damping) * dtSec;
    state.velScaleY += ((1 - state.scaleY) * stiffness - state.velScaleY * damping) * dtSec;
    state.scaleX += state.velScaleX * dtSec;
    state.scaleY += state.velScaleY * dtSec;

    const isSleep = state.act === 'sleep';
    const isBusy = state.act === 'typing';
    const isAlert = state.act === 'bell';
    const isNuzzle = state.act === 'nuzzle';

    const effectiveTps = state.tokPerSec > 0 ? state.tokPerSec : 45;
    const speedMult = Math.max(0.85, Math.min(2.8, 0.72 + effectiveTps / 62));

    const tailRate = isSleep ? 0.0014 : isBusy ? 0.0062 * speedMult : (isAlert || isNuzzle) ? 0.0072 : 0.0022;
    state.tailPhase += dt * tailRate;
    if (isBusy) state.typingPhase += dt * 0.0028 * speedMult;
    if (isAlert) state.bellPhase += dt * 0.0115;
    if (isNuzzle) state.nuzzlePhase += dt * 0.0052;
    if (state.act === 'groom' || state.act === 'feed_lick') state.groomPhase += dt * 0.0058;
    state.lanternPhase += dt * (isSleep ? 0.003 : isAlert ? 0.0085 : 0.0055);

    const targetCupOff = (isBusy || isAlert) ? -7 : 0;
    state.cupOffsetX += (targetCupOff - state.cupOffsetX) * lerp;

    let targetHeadY = Math.sin(now * 0.0022) * 0.8;
    let targetHeadRot = Math.sin(now * 0.0013) * 1.4;
    if (isBusy) {
      targetHeadY = Math.sin(state.typingPhase * Math.PI * 2) * 1.1;
      targetHeadRot = Math.sin(state.typingPhase * Math.PI) * 2.5;
    } else if (isAlert) {
      targetHeadY = -Math.abs(Math.sin(state.bellPhase * 0.5)) * 1.2;
      targetHeadRot = Math.sin(state.bellPhase) * 2.6;
    } else if (state.act === 'focus') {
      targetHeadY = 1.0 + Math.sin(now * 0.0025) * 0.5;
      targetHeadRot = -2.2;
    }
    state.headY += (targetHeadY - state.headY) * Math.min(1, dt * 0.018);
    state.headRot += (targetHeadRot - state.headRot) * Math.min(1, dt * 0.018);

    const nf = state.nightFactor;
    const baseIdleGlow = 0.44 + 0.44 * nf;
    const baseSleepGlow = 0.20 + 0.14 * nf;
    const baseAlertGlow = 0.78 + 0.22 * nf;
    const baseOffGlow = 0.06 + 0.03 * nf;
    const targetGlow = state.lanternOff ? baseOffGlow : isSleep ? baseSleepGlow : isAlert ? baseAlertGlow : baseIdleGlow;
    state.glowAlpha += (targetGlow - state.glowAlpha) * lerp;

    if (hitboxEl) {
      const catCssCenter = state.catX * PIXEL_SCALE;
      setStyleCached(hitboxEl, 'left', 'catLeft', `${Math.round(catCssCenter - 36)}px`);
    }
    syncPropHitboxes();

    // ---- RENDER FULL-WIDTH ADAPTIVE HI-BIT SCENE ----
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    ctx.imageSmoothingEnabled = false;

    drawTreatJar(now);
    drawRailwaySignalPost(now, isSleep);

    const { lanCenterX, lanLight } = drawOilLantern(now, isSleep, isAlert, nf);
    const { cupX, cupY, cupCenterX } = getCupPos();
    const cupJiggleY = now < state.cupJiggleUntil ? -Math.abs(Math.sin(now * 0.035)) * 1.2 : 0;

    drawSprite('cup', cupX, cupY + cupJiggleY);
    drawCoffeeCupGarnish(now, cupX, cupY + cupJiggleY);
    updateAndDrawSteam(now, cupCenterX, isSleep, isBusy);

    const showCtxWarn = !isSleep && (state.displayedSignalAspect === 'amber' || state.displayedSignalAspect === 'red');

    drawFireflies(now, isSleep);
    drawSpeedLines(now);
    if (state.treat) drawDroppedFish(state.treat);

    // Subtle directional cast shadow away from the oil lantern right on the composer border!
    const airLift = state.act === 'hunt_pounce' ? state.hunt.pounceAirY : 0;
    const dLan = state.catX - lanCenterX;
    const shadowProx = Math.max(0, 1 - Math.abs(dLan) / 145) * lanLight;
    if (shadowProx > 0.06 && airLift < 16) {
      const shDir = dLan >= 0 ? 1 : -1;
      const shW = 24 + shadowProx * 10;
      const shX = state.catX + shDir * (4 + shadowProx * 8) - shW * 0.5;
      const shA = shadowProx * 0.28 * Math.max(0, 1 - airLift / 16);
      ctx.globalAlpha = shA;
      px(shX, LEDGE_LY - 1, shW, 2, '#0B090E');
      ctx.globalAlpha = 1;
    }

    const catDrawX = state.catX - 56;
    const catDrawY = LEDGE_LY - META.ledgeY - airLift;
    const flip = state.facing > 0;
    const hasSpring = Math.abs(state.scaleX - 1) > 0.003 || Math.abs(state.scaleY - 1) > 0.003;

    ctx.save();
    if (hasSpring) {
      const ax = Math.round(state.catX * BACK_S);
      const ay = Math.round(LEDGE_LY * BACK_S);
      ctx.translate(ax, ay);
      ctx.scale(state.scaleX, state.scaleY);
      ctx.translate(-ax, -ay);
      ctx.imageSmoothingEnabled = false;
    }
    renderCatLayer(now, catDrawX, catDrawY, flip, speedMult, lanCenterX, lanLight);
    ctx.restore();

    if (showCtxWarn) drawSweatDrop(now, state.catX);
    drawParticles(now);
  }

  function pauseForVisibility() {
    state.pausedByVisibility = true;
    if (rafId) { W.cancelAnimationFrame(rafId); rafId = 0; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
  }

  function resumeFromVisibility() {
    if (destroyed) return;
    state.pausedByVisibility = false;
    state.lastTime = performance.now();
    state.lastRenderAt = 0;
    pollHostState();
    if (!pollTimer) pollTimer = setInterval(pollHostState, 350);
    if (!rafId) rafId = W.requestAnimationFrame(tick);
  }

  function handleVisibilityChange() {
    if (destroyed) return;
    if (D.hidden) pauseForVisibility();
    else resumeFromVisibility();
  }

  function destroy() {
    destroyed = true;
    if (rafId) { W.cancelAnimationFrame(rafId); rafId = 0; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    if (leftClickTimer) { clearTimeout(leftClickTimer); leftClickTimer = 0; }
    try { D.removeEventListener?.('visibilitychange', handleVisibilityChange); } catch {}
    try { W.removeEventListener(USE_POINTER ? 'pointerdown' : 'mousedown', handleWindowPointerDownCapture, true); } catch {}
    try { W.removeEventListener(USE_POINTER ? 'pointerup' : 'mouseup', handleWindowMouseUpCapture, true); } catch {}
    try { W.removeEventListener('click', handleWindowClickCapture, true); } catch {}
    try { W.removeEventListener('dblclick', handleWindowDblClickCapture, true); } catch {}
    try { W.removeEventListener('contextmenu', handleWindowContextMenuCapture, true); } catch {}
    try { W.removeEventListener(USE_POINTER ? 'pointermove' : 'mousemove', handleWindowPointerMove); } catch {}
    try { W.removeEventListener(USE_POINTER ? 'pointerup' : 'mouseup', handleWindowPointerUp); } catch {}
    if (USE_POINTER) { try { W.removeEventListener('pointercancel', cancelFishDrag); } catch {} }
    try { W.removeEventListener('keydown', handleWindowKeyDown); } catch {}
    try { W.removeEventListener('storage', handleWindowStorage); } catch {}
    try { audioCtx?.close?.(); } catch {}
    audioCtx = null;
    particles.length = 0;
    steamPuffs.length = 0;
    lanternSmokePuffs.length = 0;
    state.speedLines.length = 0;
    state.pendingEvents.length = 0;
    try { stageEl?.remove(); } catch {}
    try { overlayEl?.remove(); } catch {}
    detachAnchor();
    try { D.getElementById(STYLE_ID)?.remove(); } catch {}
    if (globalObj[GLOBAL_KEY] === api) {
      try { delete globalObj[GLOBAL_KEY]; } catch {}
    }
  }

  function setNativeTelemetry(payload) {
    if (destroyed || !payload || typeof payload !== 'object') return false;
    nativeTelemetry = {
      source: 'antigravity-native',
      conversationId: String(payload.conversationId || '').toLowerCase(),
      isNewConversation: Boolean(payload.isNewConversation),
      contextDetected: Boolean(payload.contextDetected),
      contextPct: Number.isFinite(Number(payload.contextPct)) ? Math.min(100, Math.max(0, Math.round(Number(payload.contextPct)))) : 0,
      usedContext: Number(payload.usedContext) || 0,
      maxContext: Number(payload.maxContext) || 0,
      tokPerSec: Number.isFinite(Number(payload.tokPerSec)) ? Math.max(0, Number(payload.tokPerSec)) : 0,
      modelName: String(payload.modelName || '').trim(),
      compacted: Boolean(payload.compacted),
      hasPendingWork: Boolean(payload.hasPendingWork),
      waitingForUser: Boolean(payload.waitingForUser),
      waitingReason: String(payload.waitingReason || ''),
      waitingLabel: String(payload.waitingLabel || ''),
      waitingPreview: String(payload.waitingPreview || ''),
      waitingStepIdx: Number(payload.waitingStepIdx) || 0,
      groups: Array.isArray(payload.groups) ? payload.groups : [],
      quotaOk: Boolean(payload.quotaOk),
      quotaFetchedAt: Number(payload.quotaFetchedAt) || Date.now(),
      receivedAt: Date.now(),
    };
    if (!state.pausedByVisibility) {
      pollHostState();
    }
    return true;
  }

  function getHostProbe() {
    return {
      alive: !destroyed,
      visible: !D.hidden,
      hiddenByUser: Boolean(settings.hidden),
      pretendSleep: Boolean(pretendSleep),
      focusTimer: {
        active: Boolean(state.focusTimer.active),
        startedAt: Number(state.focusTimer.startedAt) || 0,
        durationMs: Number(state.focusTimer.durationMs) || (settings.focusMinutes * 60000),
        ended: Boolean(state.focusTimer.ended),
      },
      convId: readActiveConversationId(anchorEl),
      streaming: state.streaming,
      waitingReview: state.waitingReview,
      waitingReason: state.waitingReason,
      waitingLabel: state.waitingLabel,
      waitingPreview: state.waitingPreview,
      quota: {
        group: state.quotaGroup,
        fiveHour: state.fiveHourDetected ? { pct: state.fiveHourPct, resetAtMs: state.fiveHourResetAt } : null,
        weekly: state.weeklyDetected ? { pct: state.weeklyPct, resetAtMs: state.weeklyResetAt } : null,
      },
    };
  }

  function syncFromDesktop(sync) {
    if (destroyed || !sync || typeof sync !== 'object') return false;
    if (typeof sync.pretendSleep === 'boolean' && sync.pretendSleep !== pretendSleep) {
      togglePretendSleep(performance.now(), true);
    }
    if (sync.focusResetAt && Number(sync.focusResetAt) > (state.focusTimer.startedAt || 0) && settings.focusTimerEnabled) {
      state.focusTimer.active = true;
      state.focusTimer.startedAt = Number(sync.focusResetAt);
      state.focusTimer.durationMs = settings.focusMinutes * 60000;
      state.focusTimer.ended = false;
      state.focusTimer.reminded = false;
      state.cupRefillSteamUntil = performance.now() + 3600;
    }
    return true;
  }

  const api = {
    version: VERSION,
    codeHash: CODE_HASH,
    destroy,
    isAlive: () => !destroyed,
    setNativeTelemetry,
    getHostProbe,
    syncFromDesktop,
    triggerPropEgg: (kind) => startPropTask(kind, performance.now()),
    getSettings: () => ({ ...settings }),
    updateSettings: (patch) => applySettingsPatch(patch, true),
    triggerBellTest: (kind = 'done') => playStationBell(kind, true),
    getState: () => ({
      hostMode: state.hostMode,
      act: state.act,
      catX: Math.round(state.catX),
      homeX: Math.round(state.homeX),
      facing: state.facing,
      streaming: state.streaming,
      waitingReview: state.waitingReview,
      tokPerSec: state.tokPerSec,
      contextPct: state.contextPct,
      contextDetected: state.contextDetected,
      contextSource: state.contextSource,
      fiveHourPct: state.fiveHourPct,
      fiveHourResetAt: state.fiveHourResetAt,
      fiveHourEtaMs: state.fiveHourEtaMs,
      fiveHourDetected: state.fiveHourDetected,
      fiveHourTier: state.fiveHourTier,
      weeklyPct: state.weeklyPct,
      weeklyResetAt: state.weeklyResetAt,
      weeklyEtaMs: state.weeklyEtaMs,
      weeklyDetected: state.weeklyDetected,
      weeklyTier: state.weeklyTier,
      weeklyJarEmpty: isWeeklyJarEmpty(),
      jarTierSpritesReady: Boolean(SPRITE_URIS.jar_closed_0 && SPRITE_URIS.jar_open_0),
      jarSpriteKey: getJarSpriteKey(false, state.weeklyTier),
      jarRefillActive: Boolean(state.jarRefillAnim),
      lanternSmokeCount: lanternSmokePuffs.length,
      lanternResetFlashActive: performance.now() < state.lanternResetFlashUntil,
      quotaGroup: state.quotaGroup,
      modelName: state.modelName,
      modelBrand: state.modelBrand,
      effortTier: state.effortTier,
      modelDetected: state.modelDetected,
      focusTimerActive: state.focusTimer.active,
      focusTimerEnded: state.focusTimer.ended,
      focusTimerRatio: getFocusTimerRatio(Date.now()),
      steamCount: steamPuffs.length,
      pendingEventCount: state.pendingEvents.length,
      pausedByVisibility: state.pausedByVisibility,
      pretendSleep,
      sleepApproaching: state.sleepApproaching,
      lanternOff: state.lanternOff,
      propTaskKind: state.propTask?.kind || null,
      propTaskPhase: state.propTask?.phase || null,
      lastRimAlpha: state.lastRimAlpha,
      watchingSteam: performance.now() < state.watchSteamUntil,
      signalVisible: getSignalPos().visible,
      signalAspect: getActiveSignalAspect(performance.now()),
      displayedSignalAspect: state.displayedSignalAspect,
      desiredSignalAspect: getDesiredSignalAspect(),
      signalTestActive: Boolean(state.signalTestAspect && performance.now() < state.signalTestUntil),
      signalX: getSignalPos().sigX,
      minPatrolX: Math.round(state.minPatrolX),
      signalSitX: Math.round(getSignalSitSpot().x),
      coffeeSitX: Math.round(getCoffeeSitSpot().x),
      cupX: Math.round(getCupPos().cupX),
      signalCacheReady: signalCache.ready,
      lanternSitX: Math.round(getLanternSitSpot().x),
      isNight: isNightNow(),
      nightFactor: Number(state.nightFactor.toFixed(3)),
      signalInitialized: state.signalInitialized,
      conversationKey: state.conversationKey,
      pendingSignalAspect: state.pendingSignalAspect,
      settings: { ...settings },
      settingsOpen: state.settingsOpen,
      helpOpen: state.helpOpen,
      pointerMode: USE_POINTER ? 'pointer' : 'mouse',
      hidden: settings.hidden,
      domWrites: domCache.writes,
      renderedFrames: state.renderedFrames,
      skippedFrames: state.skippedFrames,
      lastBellPlayedAt: state.lastBellPlayedAt,
      lastBellKind: state.lastBellKind,
      jarVisible,
      jarX,
      leftObstructionLogX,
      draggingFish: Boolean(state.drag),
      lureActive: state.lure.active,
      lureTrapped: state.lure.trapped,
      huntCaught: state.hunt.caught,
      hasRunSprites: HAS_RUN_SPRITES,
      loadedSprites: `${loadedCount}/${totalSprites}`,
      mounted: Boolean(stageEl?.isConnected),
    }),
  };

  globalObj[GLOBAL_KEY] = api;
  ensureStyle();
  ensureOverlay();
  if (USE_POINTER) {
    W.addEventListener('pointerdown', handleWindowPointerDownCapture, true);
    W.addEventListener('pointerup', handleWindowMouseUpCapture, true);
    W.addEventListener('pointermove', handleWindowPointerMove);
    W.addEventListener('pointerup', handleWindowPointerUp);
    W.addEventListener('pointercancel', cancelFishDrag);
  } else {
    W.addEventListener('mousedown', handleWindowPointerDownCapture, true);
    W.addEventListener('mouseup', handleWindowMouseUpCapture, true);
    W.addEventListener('mousemove', handleWindowPointerMove);
    W.addEventListener('mouseup', handleWindowPointerUp);
  }
  W.addEventListener('click', handleWindowClickCapture, true);
  W.addEventListener('dblclick', handleWindowDblClickCapture, true);
  W.addEventListener('contextmenu', handleWindowContextMenuCapture, true);
  W.addEventListener('keydown', handleWindowKeyDown);
  W.addEventListener('storage', handleWindowStorage);
  D.addEventListener?.('visibilitychange', handleVisibilityChange);
  if (D.hidden) {
    pauseForVisibility();
  } else {
    pollHostState();
    pollTimer = setInterval(pollHostState, 350);
    rafId = W.requestAnimationFrame(tick);
  }

  return { ok: true, status: 'mounted', version: VERSION, codeHash: CODE_HASH };
})(typeof window !== 'undefined' ? window : globalThis);
