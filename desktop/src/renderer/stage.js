(function startDesktopCatStage() {
  'use strict';

  const bridge = window.stationDesktop;
  const AudioMod = window.StationAudio;
  const Matrix = window.StationActionMatrix;
  const ShelfPlanksMod = window.StationShelfPlanks;
  const FireflyHuntMod = window.StationFireflyHunt;
  const HandoffStageMod = window.StationHandoffStage;
  const WheelMod = window.StationWheelUI;
  const RendererMod = window.StationRenderer;
  if (!bridge || !AudioMod || !Matrix || !ShelfPlanksMod || !FireflyHuntMod || !HandoffStageMod || !WheelMod || !RendererMod) return;

  const canvas = document.getElementById('stage-canvas');
  const ctx = canvas.getContext('2d');
  const wheelMenu = document.getElementById('wheel-menu');
  const carryHandle = document.getElementById('carry-handle');
  const carryTooltip = document.getElementById('carry-tooltip');
  const dragGhost = document.getElementById('drag-ghost');
  const dragGhostImg = document.getElementById('drag-ghost-img');
  const dragGhostText = document.getElementById('drag-ghost-text');
  const dragGhostCount = document.getElementById('drag-ghost-count');

  const NIGHT_START_HOUR = 19;
  const NIGHT_END_HOUR = 6;
  const GRAVITY = 1650;

  let sprites = {};
  let meta = { catW: 112, catH: 88, ledgeY: 72, walkFrames: 4, runFrames: 8, lanW: 19, lanH: 38, fishW: 20, fishH: 9 };
  let settings = {
    bellSound: true,
    bellVolume: 'normal',
    muteUntil: 0,
    autoHideFullscreen: true,
    forceDesktopAlways: false,
    stayInPlace: false,
    facingLock: 'auto',
    timerDisplayMode: 'always',
    musicGrooveEnabled: true,
    lateNightCareEnabled: true,
    dayNightMode: 'auto',
    scale: 1.5,
    breakEnabled: true,
    breakMinutes: 45,
    dockSurface: 'taskbar',
    dockXRatio: 0.86,
    dockPeekYRatio: 0.62,
    dockShelfYRatio: 0.45,
  };

  let display = {
    bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
    workArea: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight - 40 },
    taskbarY: window.innerHeight - 40,
    workLeft: 0,
    workTop: 0,
    workRight: window.innerWidth,
    workBottom: window.innerHeight - 40,
  };
  let perchWindows = [];
  let agState = { running: false, foreground: false, minimized: false };

  let rafId = 0;
  let paused = false;
  let hitPushCounter = 0;
  let saveDockTimer = null;
  let carryHoverTimer = null;

  function hideCarryTooltip() {
    if (carryHoverTimer) { clearTimeout(carryHoverTimer); carryHoverTimer = null; }
    if (carryTooltip) carryTooltip.classList.remove('show');
  }

  function showCarryTooltip() {
    if (!carryTooltip || !state.carried.count || state.dragStarted || state.menuOpen || state.dragWheelOpen) return;
    if (state.handoffMode === 'docked_in_antigravity' || state.handoffMode === 'hidden_fullscreen' || state.handoffMode === 'hidden_dnd') return;
    const hb = getCatHitBox();
    const cx = Math.max(display.workLeft + 110, Math.min(display.workRight - 110, Math.round((hb.left + hb.right) / 2)));
    const topY = Math.max(display.workTop + 34, hb.top - 8);
    carryTooltip.textContent = '';
    const icon = state.carried.kind === 'folder' ? '📁 ' : (state.carried.kind === 'archive' ? '📦 ' : '📄 ');
    const nameNode = document.createTextNode(`${icon}${state.carried.label || '文件'}`);
    carryTooltip.appendChild(nameNode);
    if (state.carried.sizeLabel) {
      const sz = document.createElement('span');
      sz.className = 'ct-size';
      sz.textContent = `· ${state.carried.sizeLabel}`;
      carryTooltip.appendChild(sz);
    }
    carryTooltip.style.left = `${cx}px`;
    carryTooltip.style.top = `${topY}px`;
    carryTooltip.classList.add('show');
  }

  const state = {
    handoffMode: 'standalone',
    visibleAlpha: 1,
    altGhost: false,
    ghostAlphaMul: 1,
    transition: null,

    x: Math.round(window.innerWidth * 0.86),
    y: window.innerHeight - 40,
    vx: 0,
    vy: 0,
    facing: -1,

    surface: 'taskbar', // 'taskbar' | 'shelf' | 'air' | 'peek_left' | 'peek_right'
    shelfY: Math.round(window.innerHeight * 0.45),
    shelfAlpha: 0,
    shelfPlanks: [], // Dynamic stepping planks [{ id, x, y, w, targetW, bornAt, lastTouchedAt, fading, fadeStartAt, alpha, offsetY, moteSpawned }]
    nextPlankId: 1,
    preReturnDock: null, // Preserves shelf/taskbar position across Antigravity return/emerge handoffs
    peekY: Math.round(window.innerHeight * 0.62),
    peekLeanProgress: 0,

    act: 'sit',
    actUntil: 0,
    targetX: 0,
    nextIdleDecisionAt: performance.now() + 4000,

    manualNap: false,
    idleSleeping: false,
    nightLanternAlpha: 0,

    remoteRunning: false,
    remoteApproval: false,
    alert: null,
    celebrateUntil: 0,
    celebrateBadge: 'fish_star',

    musicActive: false,
    musicEnergy: 0,
    musicBeatUntil: 0,
    musicFrame: 0,
    lastNoteParticleAt: 0,

    fileDragHover: false,
    dragApproaching: false,
    dragWheelOpen: false,
    dragWheelCenter: { x: 0, y: 0 },
    dragWheelAction: 'carry',
    dragWheelButtons: [],
    dragWheelLabelEl: null,
    dragWheelLastOverAt: 0,
    nativeDrag: { active: false, x: 0, y: 0, kind: 'default', kindLabel: '', count: 0, paths: [] },
    carried: { items: [], count: 0, mode: 'copy', kind: 'default', label: '', sizeLabel: '' },
    carryAnim: null,
    carryAngle: 0,
    carryAngVel: 0,
    prevCatXForSwing: 0,
    carryHover: false,
    alertHovered: false,
    trackedHwndSent: '',

    scaleX: 1,
    scaleY: 1,
    velSX: 0,
    velSY: 0,

    lastTime: performance.now(),
    walkPhase: 0,
    runPhase: 0,
    tailPhase: 0,
    bellPhase: 0,
    nuzzlePhase: 0,
    groomPhase: 0,
    scruffSwing: 0,
    lanternPhase: 0,
    blinkTimer: 2600,
    blinkState: 'open',
    nightFactor: 0,

    cursorX: -9999,
    cursorY: -9999,
    hovered: false,
    pointerDown: false,
    dragStarted: false,
    downX: 0,
    downY: 0,
    lastDragX: 0,
    lastDragY: 0,
    lastStrokeX: null,
    lastStrokeDir: 0,
    strokeAccum: 0,
    heartAccum: 0,
    nuzzleUntil: 0,
    menuOpen: false,

    fish: null,
    holdingFish: false,
    quickTimer: { active: false, endsAt: 0, durationMs: 0, label: '' },
    fireflyActive: false,
    huntTargetX: 0,
    hunt: FireflyHuntMod.createInitialHuntState(),

    particles: [],
    ambientFireflies: [
      { ox: -36, oy: -48, ph: 0.4, spd: 1.1 },
      { ox: 34, oy: -34, ph: 2.7, spd: 0.85 },
    ],
  };

  function getScale() {
    return settings.scale >= 1.85 ? 2.0 : 1.5;
  }

  function isNightNow() {
    if (settings.dayNightMode === 'night') return true;
    if (settings.dayNightMode === 'day') return false;
    const h = new Date().getHours();
    return h >= NIGHT_START_HOUR || h < NIGHT_END_HOUR;
  }

  function isSidePeeking() {
    return Matrix.isSidePeekSurface(state.surface);
  }

  function isGroovingNow() {
    return Matrix.canPlayMusicGroove(state, settings);
  }

  function isUsingNativeCarrySprite() {
    return Matrix.isNativeCarryDisplayed(state, sprites, performance.now());
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  function loadImages(bundle) {
    meta = { ...meta, ...(bundle.meta || {}) };
    sprites = {};
    for (const [k, uri] of Object.entries(bundle.sprites || {})) {
      const im = new Image();
      im.src = uri;
      sprites[k] = im;
    }
  }

  function impulseSquash(sx, sy) {
    state.scaleX = sx;
    state.scaleY = sy;
  }

  // ---- DOCK POSE & POSITION PERSISTENCE ----
  function scheduleSaveDockPosition() {
    const workW = Math.max(100, display.workRight - display.workLeft);
    const workH = Math.max(100, display.taskbarY - display.workTop);
    const dockSurface = isSidePeeking() ? state.surface : (state.surface === 'shelf' ? 'shelf' : 'taskbar');
    const dockXRatio = Math.max(0.05, Math.min(0.95, (state.x - display.workLeft) / workW));
    const dockPeekYRatio = Math.max(0.12, Math.min(0.88, (state.peekY - display.workTop) / workH));
    const dockShelfYRatio = Math.max(0.14, Math.min(0.86, (state.shelfY - display.workTop) / workH));
    settings.dockSurface = dockSurface;
    settings.dockXRatio = Math.round(dockXRatio * 1000) / 1000;
    settings.dockPeekYRatio = Math.round(dockPeekYRatio * 1000) / 1000;
    settings.dockShelfYRatio = Math.round(dockShelfYRatio * 1000) / 1000;

    if (saveDockTimer) clearTimeout(saveDockTimer);
    saveDockTimer = setTimeout(() => {
      saveDockTimer = null;
      bridge.sendAction('save_dock_pos', {
        dockSurface: settings.dockSurface,
        dockXRatio: settings.dockXRatio,
        dockPeekYRatio: settings.dockPeekYRatio,
        dockShelfYRatio: settings.dockShelfYRatio,
      });
    }, 550);
  }

  function restorePersistedDockPosition() {
    const workW = Math.max(100, display.workRight - display.workLeft);
    const workH = Math.max(100, display.taskbarY - display.workTop);
    const savedX = getClampX(display.workLeft + workW * (settings.dockXRatio ?? 0.86));
    const savedPeekY = display.workTop + workH * (settings.dockPeekYRatio ?? 0.62);
    const savedShelfY = display.workTop + workH * (settings.dockShelfYRatio ?? 0.45);
    state.x = savedX;
    state.y = display.taskbarY;
    state.peekY = Math.max(display.workTop + Math.round(64 * getScale()), Math.min(display.taskbarY - Math.round(52 * getScale()), Math.round(savedPeekY)));
    state.shelfY = getClampShelfY(savedShelfY);
    if (settings.dockSurface === 'peek_left' || settings.dockSurface === 'peek_right') {
      enterSidePeek(settings.dockSurface === 'peek_left' ? 'left' : 'right', state.peekY, false);
    } else if (settings.dockSurface === 'shelf') {
      enterShelfAt(savedX, state.shelfY, false);
    } else {
      state.surface = 'taskbar';
      state.act = 'sit';
    }
  }

  // ---- PARTICLES ----
  function spawnParticle(kind, x, y, opts = {}) {
    state.particles.push({
      kind,
      x,
      y,
      vx: opts.vx ?? (Math.random() - 0.5) * 28,
      vy: opts.vy ?? (-22 - Math.random() * 24),
      born: performance.now(),
      life: opts.life ?? 950,
      size: opts.size ?? 1,
      color: opts.color || '#f4d38c',
    });
    if (state.particles.length > 48) state.particles.shift();
  }

  function spawnLandingDust(x, y) {
    for (let i = 0; i < 6; i++) {
      spawnParticle('dust', x + (Math.random() - 0.5) * 24, y - 2, {
        vx: (i < 3 ? -1 : 1) * (18 + Math.random() * 34),
        vy: -8 - Math.random() * 18,
        life: 420 + Math.random() * 180,
        color: 'rgba(236, 214, 178, 0.75)',
      });
    }
  }

  function spawnHearts(x, y, count = 2) {
    for (let i = 0; i < count; i++) {
      spawnParticle('heart', x + (Math.random() - 0.5) * 18, y - 48 * getScale() * 0.65, {
        vx: (Math.random() - 0.5) * 16,
        vy: -26 - Math.random() * 18,
        life: 950,
        color: '#f28b92',
      });
    }
  }

  function spawnGoldStars(x, y, count = 6) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      spawnParticle('star', x, y - 42, {
        vx: Math.cos(ang) * (28 + Math.random() * 26),
        vy: Math.sin(ang) * (22 + Math.random() * 22) - 18,
        life: 1100,
        color: i % 2 === 0 ? '#ffd876' : '#fff3c4',
      });
    }
  }

  // ---- GEOMETRY & HITBOXES ----
  function getGroundY() {
    return state.surface === 'shelf' ? state.shelfY : display.taskbarY;
  }

  function getClampX(x) {
    const margin = Math.round(42 * getScale());
    return Math.max(display.workLeft + margin, Math.min(display.workRight - margin, x));
  }

  function getClampShelfY(y) {
    const s = getScale();
    const minY = display.workTop + Math.round(74 * s);
    const maxY = display.taskbarY - Math.round(58 * s);
    return Math.max(minY, Math.min(maxY, Math.round(y)));
  }

  function getCatHitBox() {
    const s = getScale();
    const leaningOut = isSidePeeking() && (state.act === 'peek_ring' || state.peekLeanProgress > 0.15);
    if (state.surface === 'peek_right') {
      const w = Math.round((leaningOut ? 56 : 36) * s);
      const halfH = Math.round(28 * s);
      return { left: Math.round(display.workRight - w), right: Math.round(display.workRight), top: Math.round(state.peekY - halfH), bottom: Math.round(state.peekY + halfH) };
    }
    if (state.surface === 'peek_left') {
      const w = Math.round((leaningOut ? 56 : 36) * s);
      const halfH = Math.round(28 * s);
      return { left: Math.round(display.workLeft), right: Math.round(display.workLeft + w), top: Math.round(state.peekY - halfH), bottom: Math.round(state.peekY + halfH) };
    }
    const halfW = (state.surface === 'shelf' ? 32 : 28) * s;
    const topH = (state.act === 'sleep' ? 38 : 58) * s;
    const botPad = (state.surface === 'shelf' || state.act === 'scruff') ? 14 * s : 6 * s;
    return {
      left: Math.round(state.x - halfW),
      right: Math.round(state.x + halfW),
      top: Math.round(state.y - topH),
      bottom: Math.round(state.y + botPad),
    };
  }

  function getAlertBubbleBox() {
    if (!state.alert) return null;
    const s = getScale();
    const isTextToast = state.alert.badge === 'file';
    const bw = Math.round((isTextToast ? 116 : 46) * (s / 1.5));
    const bh = Math.round((isTextToast ? 28 : 32) * (s / 1.5));
    const leanIn = (state.act === 'peek_ring' || state.peekLeanProgress > 0.1) ? 40 : 30;
    const anchorX = state.surface === 'peek_right'
      ? display.workRight - leanIn * s
      : state.surface === 'peek_left'
        ? display.workLeft + leanIn * s
        : state.x;
    const anchorY = isSidePeeking() ? state.peekY - 30 * s : state.y - 68 * s;
    const bx = Math.max(display.workLeft + 8, Math.min(display.workRight - bw - 8, Math.round(anchorX - bw / 2)));
    const by = Math.max(display.workTop + 8, Math.round(anchorY - bh));
    return { left: bx, right: bx + bw, top: by, bottom: by + bh, width: bw, height: bh };
  }

  function getMouthAnchor() {
    const s = getScale();
    const dir = state.surface === 'peek_left' ? 1 : (state.surface === 'peek_right' ? -1 : state.facing);
    if (state.surface === 'peek_right') {
      return { x: Math.round(display.workRight - 12.5 * s), y: Math.round(state.peekY + 3 * s) };
    }
    if (state.surface === 'peek_left') {
      return { x: Math.round(display.workLeft + 12.5 * s), y: Math.round(state.peekY + 3 * s) };
    }
    let offX = 7.5;
    let offY = 26;
    if (state.act === 'walk' || state.act === 'run') { offX = 22; offY = 25; }
    else if (state.carryHover || state.hovered || state.carryAnim?.kind === 'tug') { offX = 9.5; offY = 24; }
    return { x: Math.round(state.x + dir * offX * s), y: Math.round(state.y - offY * s) };
  }

  function isRingingAlert(al) {
    return Boolean(al && (al.kind === 'done' || al.kind === 'approval'));
  }

  function getCarryParcelBox() {
    if (!state.carried.count || state.visibleAlpha <= 0.05) return null;
    if (!isUsingNativeCarrySprite()) return null;
    if (state.carryAnim && (state.carryAnim.kind === 'catch' || state.carryAnim.kind === 'release' || state.carryAnim.kind === 'drop_off')) {
      return null;
    }
    const s = getScale();
    const m = getMouthAnchor();
    const w = Math.round(18 * s);
    const h = Math.round(14 * s);
    return {
      left: Math.round(m.x - w / 2 - 5),
      right: Math.round(m.x + w / 2 + 5),
      top: Math.round(m.y - h / 2 - 5),
      bottom: Math.round(m.y + h / 2 + 5),
      cx: m.x, cy: m.y, mx: m.x, my: m.y, width: w, height: h,
    };
  }

  function updateCarryHandleDom() {
    if (!carryHandle) return;
    const box = getCarryParcelBox();
    if (!box || state.altGhost || state.dragStarted || state.menuOpen || state.dragWheelOpen || !isDesktopVisibleNow()) {
      carryHandle.classList.remove('active');
      hideCarryTooltip();
      return;
    }
    carryHandle.classList.add('active');
    carryHandle.style.left = `${box.left}px`;
    carryHandle.style.top = `${box.top}px`;
    carryHandle.style.width = `${box.right - box.left}px`;
    carryHandle.style.height = `${box.bottom - box.top}px`;
    carryHandle.title = '';
  }

  function updateDragGhostDom() {
    if (!dragGhost) return;
    const nd = state.nativeDrag;
    if (!nd || !nd.active || state.visibleAlpha <= 0.05) {
      dragGhost.classList.remove('active');
      return;
    }
    const spr = sprites[`file_prop_${nd.kind}`] || sprites.file_prop_default;
    if (spr && dragGhostImg && dragGhostImg.src !== spr.src) {
      dragGhostImg.src = spr.src;
    }
    if (dragGhostText) dragGhostText.textContent = nd.kindLabel || '文件';
    if (dragGhostCount) {
      if (nd.count > 1) {
        dragGhostCount.textContent = `×${Math.min(99, nd.count)}`;
        dragGhostCount.classList.add('show');
      } else {
        dragGhostCount.classList.remove('show');
      }
    }
    // Keep floating badge inside screen bounds cleanly near cursor
    const gx = Math.max(display.workLeft + 8, Math.min(display.workRight - 108, Math.round(nd.x)));
    const gy = Math.max(display.workTop + 44, Math.min(display.taskbarY - 8, Math.round(nd.y)));
    dragGhost.style.left = `${gx}px`;
    dragGhost.style.top = `${gy}px`;
    dragGhost.classList.add('active');
  }

  function syncHitRegions() {
    const regs = [];
    const catVisible = state.visibleAlpha > 0.05 && isDesktopVisibleNow();
    let hb = null;
    if (catVisible) {
      hb = getCatHitBox();
      regs.push(hb);
      const ab = getAlertBubbleBox();
      if (ab) regs.push(ab);
      const cb = getCarryParcelBox();
      if (cb) regs.push({ left: cb.left - 4, right: cb.right + 4, top: cb.top - 4, bottom: cb.bottom + 4 });
    }
    if (state.menuOpen || state.dragWheelOpen) {
      const mr = wheelMenu.getBoundingClientRect();
      regs.push({ left: mr.left - 18, right: mr.right + 18, top: mr.top - 42, bottom: mr.bottom + 44 });
      for (const extra of wheelMenu.querySelectorAll('.wheel-pocket-list, .wheel-facing-bar')) {
        const er = extra.getBoundingClientRect();
        regs.push({ left: er.left - 6, right: er.right + 6, top: er.top - 6, bottom: er.bottom + 6 });
      }
    }
    bridge.setHitRegions(regs);

    // Keep Win32 native IDropTarget overlay synchronized with cat body & radial wheel bounds!
    if (catVisible && hb && !state.dragStarted && !state.menuOpen) {
      const catCx = Math.round((hb.left + hb.right) / 2);
      const catCy = Math.round((hb.top + hb.bottom) / 2);
      let wheelRect;
      if (state.dragWheelOpen) {
        const mr = wheelMenu.getBoundingClientRect();
        wheelRect = {
          left: Math.round(mr.left - 36),
          top: Math.round(mr.top - 48),
          right: Math.round(mr.right + 36),
          bottom: Math.round(mr.bottom + 48),
        };
      } else {
        const half = 150;
        wheelRect = {
          left: Math.max(display.workLeft, catCx - half),
          top: Math.max(display.workTop, catCy - half),
          right: Math.min(display.workRight, catCx + half),
          bottom: Math.min(display.taskbarY, catCy + half),
        };
      }
      bridge.setDropZone?.({
        active: true,
        coreRect: hb,
        wheelRect,
      });
    } else {
      bridge.setDropZone?.({ active: false });
    }
  }

  // ---- MOVEMENT & FREE FLOATING SHELF PLACEMENT ----
  function startJumpTo(targetX, targetY, targetSurface) {
    const dx = targetX - state.x;
    const dy = targetY - state.y;
    const dist = Math.hypot(dx, dy);
    const dur = Math.max(340, Math.min(720, Math.round(340 + dist * 0.42)));
    state.facing = dx >= 0 ? 1 : -1;
    state.surface = 'air';
    state.act = 'jump';
    state.transition = {
      kind: 'leap',
      startAt: performance.now(),
      durMs: dur,
      sx: state.x,
      sy: state.y,
      ex: targetX,
      ey: targetY,
      arcH: Math.max(54, Math.min(168, Math.abs(dy) * 0.45 + 62)),
      targetSurface,
    };
    impulseSquash(0.84, 1.2);
  }

  const shelfPlankHooks = {
    getScale,
    getClampX,
    spawnParticle,
  };

  function spawnShelfPlank(x, y, targetW, now, immediate = false) {
    return ShelfPlanksMod.spawnShelfPlank(state, x, y, targetW, now, immediate, shelfPlankHooks);
  }

  function stepDynamicShelfPlanks(now, dtSec) {
    ShelfPlanksMod.stepDynamicShelfPlanks(state, now, dtSec, shelfPlankHooks);
  }

  function enterShelfAt(xOpt = null, yOpt = null, persist = true) {
    wheelUI.close();
    state.transition = null;
    state.preReturnDock = null;
    stopFireflyHunt(false);
    state.fish = null;
    state.manualNap = false;
    state.idleSleeping = false;
    state.vx = 0;
    state.vy = 0;
    const tx = getClampX(xOpt != null ? xOpt : state.x);
    const ty = getClampShelfY(yOpt != null ? yOpt : (state.shelfY || (display.workTop + (display.taskbarY - display.workTop) * 0.45)));
    state.x = tx;
    state.y = ty;
    state.shelfY = ty;
    state.surface = 'shelf';
    state.facing = settings.facingLock === 'left'
      ? -1
      : (settings.facingLock === 'right' ? 1 : Matrix.getInwardFacingForX(tx, display));
    state.act = isRingingAlert(state.alert) ? 'ring' : 'sit';
    state.nextIdleDecisionAt = performance.now() + 4500 + Math.random() * 4500;
    spawnShelfPlank(tx, ty, 62 * getScale(), performance.now(), !persist);
    impulseSquash(1.22, 0.8);
    spawnLandingDust(state.x, state.y);
    if (persist) scheduleSaveDockPosition();
  }

  function exitShelfToTaskbar() {
    if (state.surface !== 'shelf') return;
    dropToTaskbar(0);
    scheduleSaveDockPosition();
  }

  function enterSidePeek(side = 'right', yOpt = null, persist = true) {
    wheelUI.close();
    state.transition = null;
    state.preReturnDock = null;
    stopFireflyHunt(false);
    state.fish = null;
    state.manualNap = false;
    state.idleSleeping = false;
    state.surface = side === 'left' ? 'peek_left' : 'peek_right';
    const minY = display.workTop + Math.round(64 * getScale());
    const maxY = display.taskbarY - Math.round(52 * getScale());
    const desiredY = yOpt != null ? yOpt : Math.round(display.workTop + (display.taskbarY - display.workTop) * 0.65);
    state.peekY = Math.max(minY, Math.min(maxY, desiredY));
    state.x = side === 'left' ? display.workLeft + 24 : display.workRight - 24;
    state.y = state.peekY;
    state.act = 'peek';
    impulseSquash(0.92, 1.08);
    if (persist) scheduleSaveDockPosition();
  }

  function exitSidePeekToTaskbar() {
    if (!isSidePeeking()) return;
    const fromLeft = state.surface === 'peek_left';
    const sx = fromLeft ? display.workLeft + 22 : display.workRight - 22;
    const sy = state.peekY;
    const ex = getClampX(fromLeft ? display.workLeft + 120 : display.workRight - 130);
    state.x = sx;
    state.y = sy;
    startJumpTo(ex, display.taskbarY, 'taskbar');
    scheduleSaveDockPosition();
  }

  function dropToTaskbar(vxInit = 0) {
    state.preReturnDock = null;
    state.surface = 'air';
    state.act = 'fall';
    state.vx = Math.max(-360, Math.min(360, vxInit));
    state.vy = 0;
  }

  function wakeUpFromNap(notifyHost = false) {
    const wasManual = state.manualNap;
    if (state.manualNap || state.idleSleeping || state.act === 'sleep') {
      state.manualNap = false;
      state.idleSleeping = false;
      state.act = state.carried.count > 0 ? 'sit' : 'stretch';
      state.actUntil = performance.now() + 1400;
      impulseSquash(1.12, 0.9);
      if (notifyHost && wasManual) bridge.sendAction('nap_changed', { napping: false });
    }
  }

  function stopFireflyHunt(resetToSit = true) {
    FireflyHuntMod.stopFireflyHunt(state, resetToSit, performance.now());
  }

  function setHoldingFish(active) {
    const next = Boolean(active);
    if (state.holdingFish === next) return;
    state.holdingFish = next;
    if (next) {
      wheelUI.close();
      stopFireflyHunt(true);
      wakeUpFromNap(true);
      if ((state.surface === 'taskbar' || state.surface === 'shelf') && (state.act === 'walk' || state.act === 'run' || state.act === 'groom' || state.act === 'stretch')) {
        state.act = 'sit';
      }
      canvas.style.cursor = 'pointer';
    } else {
      canvas.style.cursor = '';
    }
    bridge.sendAction('holding_fish_state', { active: next });
  }

  function dropFishAt(xOpt, yOpt) {
    if (isSidePeeking()) exitSidePeekToTaskbar();
    wakeUpFromNap(true);
    const groundY = getGroundY();
    const tx = xOpt != null
      ? getClampX(Number(xOpt))
      : getClampX(state.x + (state.x > (display.workLeft + display.workRight) / 2 ? -1 : 1) * (160 + Math.random() * 240));
    const ty = yOpt != null
      ? Math.max(display.workTop + 20, Math.min(groundY - 6, Number(yOpt)))
      : Math.max(display.workTop + 48, groundY - 180);
    state.fish = { x: tx, y: ty, vx: (Math.random() - 0.5) * 70, vy: -85, landed: false, bounces: 0 };
  }

  function spawnFish(xOpt, yOpt) {
    // External API calls with explicit coordinates drop directly; interactive wheel/tray picks up a fish on cursor!
    if (typeof xOpt === 'number' || typeof yOpt === 'number') {
      setHoldingFish(false);
      dropFishAt(xOpt, yOpt);
      return;
    }
    setHoldingFish(true);
  }

  function triggerAlert(data) {
    const now = performance.now();
    wakeUpFromNap(false);
    stopFireflyHunt(false);
    const kind = data.kind || 'done';
    const badge = data.badge || (kind === 'approval' ? 'alert' : 'envelope');
    const title = data.title || (kind === 'approval' ? (badge === 'choice' ? '等待选择' : '等待确认') : '');
    const preview = data.preview || (kind === 'approval' ? title : '');
    state.alert = {
      kind,
      badge,
      title,
      preview,
      focusAction: data.focusAction || 'antigravity',
      bornAt: now,
      until: now + (kind === 'approval' ? 28000 : 14000),
    };
    state.bellPhase = 0;
    state.actUntil = state.alert.until;

    if (isSidePeeking()) {
      state.act = 'peek_ring';
      const s = getScale();
      const sparkX = state.surface === 'peek_right' ? display.workRight - 48 * s : display.workLeft + 48 * s;
      AudioMod.playStationBell(state.alert.kind, settings);
      spawnGoldStars(sparkX, state.peekY + 14 * s, 5);
      return;
    }

    if (state.surface === 'taskbar' || state.surface === 'shelf') state.act = 'ring';
    AudioMod.playStationBell(state.alert.kind, settings);
    spawnGoldStars(state.x, state.y, 5);
  }

  function triggerBreakReminder(isLateNight = false) {
    if (state.alert || state.act === 'scruff' || state.act === 'ring' || isSidePeeking()) return;
    const now = performance.now();
    wakeUpFromNap(false);
    state.alert = {
      kind: isLateNight ? 'late_night' : 'break',
      badge: 'coffee',
      title: isLateNight ? '早点休息' : '休息一下',
      focusAction: '',
      bornAt: now,
      until: now + (isLateNight ? 11000 : 9000),
    };
    if (Matrix.canStartRandomIdleAction('stretch', state.carried.count > 0)) {
      state.act = 'stretch';
      state.actUntil = now + 2400;
    }
    impulseSquash(1.08, 0.92);
  }

  function triggerSmoothDropOff() {
    if (!state.carried.count) return;
    const m = getMouthAnchor();
    const isFolder = state.carried.items.some((i) => i.isDir);
    state.carryAnim = {
      kind: 'drop_off',
      fileKind: String(state.carried.kind || (isFolder ? 'folder' : 'default')),
      startAt: performance.now(),
      durMs: 520,
      sx: m.x,
      sy: m.y,
      ex: m.x + (isSidePeeking() ? (state.surface === 'peek_left' ? 1 : -1) : state.facing) * 20 * getScale(),
      ey: isSidePeeking() ? state.peekY + 26 * getScale() : state.y - 4,
      isFolder,
      isCut: state.carried.mode === 'cut',
      count: state.carried.count,
    };
    void bridge.clearCarriedFiles();
  }

  // ---- SUB-MODULES INITIALIZATION ----
  const wheelUI = WheelMod.createWheelUI({
    wheelMenu,
    state,
    getDisplay: () => display,
    getAgState: () => agState,
    getSettings: () => settings,
    getCatHitBox,
    bridge,
    syncHitRegions,
    actions: {
      spawnFish: () => spawnFish(),
      toggleFirefly: () => handleStageCommand({ cmd: 'toggle_firefly' }),
      carryClipboard: () => bridge.sendAction('carry_clipboard'),
      openTimerPrompt: () => bridge.sendAction('open_timer_prompt'),
      toggleShelf: () => handleStageCommand({ cmd: 'toggle_shelf' }),
      toggleStayInPlace: () => {
        settings.stayInPlace = !settings.stayInPlace;
        if (settings.stayInPlace && !state.fish && !state.fireflyActive && (state.act === 'walk' || state.act === 'run')) {
          state.act = 'sit';
        }
        bridge.sendAction('update_settings', { stayInPlace: settings.stayInPlace });
      },
      setFacingLock: (lock) => {
        const nextLock = (lock === 'left' || lock === 'right') ? lock : 'auto';
        settings.facingLock = nextLock;
        if (nextLock === 'left') state.facing = -1;
        else if (nextLock === 'right') state.facing = 1;
        else state.facing = Matrix.getInwardFacingForX(state.x, display);
        impulseSquash(1.1, 0.92);
        bridge.sendAction('update_settings', { facingLock: nextLock });
      },
      togglePeek: () => handleStageCommand({ cmd: 'toggle_peek' }),
      toggleNap: () => handleStageCommand({ cmd: 'toggle_nap' }),
      dropOffCarry: () => triggerSmoothDropOff(),
    },
  });

  const renderer = RendererMod.createRenderer({
    ctx,
    state,
    getSprites: () => sprites,
    getMeta: () => meta,
    getDisplay: () => display,
    getSettings: () => settings,
    getScale,
    getCatHitBox,
    getAlertBubbleBox,
    getMouthAnchor,
    isSidePeeking,
    isGroovingNow,
    isUsingNativeCarrySprite,
  });

  const handoffHooks = {
    getDisplay: () => display,
    isSidePeeking,
    isRingingAlert,
    getScale,
    getClampX,
    getClampShelfY,
    closeWheel: () => wheelUI.close(),
    setHoldingFish,
    pauseLoop,
    resumeLoop,
    syncHitRegions,
    impulseSquash,
    spawnLandingDust,
    spawnShelfPlank,
    scheduleSaveDockPosition,
  };

  const fireflyHuntHooks = {
    getDisplay: () => display,
    getScale,
    getClampX,
    impulseSquash,
    spawnLandingDust,
    spawnGoldStars,
    spawnHearts,
  };

  // ---- HANDOFF & COMMAND DISPATCH ----
  function handleHandoffMode(info) {
    HandoffStageMod.applyHandoffMode(state, settings, info, performance.now(), handoffHooks);
  }

  function isDesktopVisibleNow() {
    return state.handoffMode !== 'docked_in_antigravity'
      && state.handoffMode !== 'hidden_fullscreen'
      && state.handoffMode !== 'hidden_dnd'
      && state.handoffMode !== 'hidden_manual';
  }

  function handleStageCommand(packet) {
    const cmd = packet?.cmd;
    if (!cmd) return;
    if (cmd === 'settings' && packet.settings) {
      settings = { ...settings, ...packet.settings };
      if (!settings.musicGrooveEnabled) state.musicActive = false;
      if (settings.stayInPlace && !state.fish && !state.fireflyActive && (state.act === 'walk' || state.act === 'run')) {
        state.act = 'sit';
        state.nextIdleDecisionAt = performance.now() + 3000 + Math.random() * 3000;
      }
    } else if (cmd === 'handoff_mode') {
      handleHandoffMode(packet);
    } else if (cmd === 'ring_bell') {
      if (isDesktopVisibleNow()) triggerAlert(packet);
    } else if (cmd === 'alt_ghost') {
      state.altGhost = Boolean(packet.active);
      if (state.altGhost) hideCarryTooltip();
      updateCarryHandleDom();
    } else if (cmd === 'quick_timer_state') {
      state.quickTimer = {
        active: Boolean(packet.active),
        endsAt: Number(packet.endsAt) || 0,
        durationMs: Number(packet.durationMs) || 0,
        label: String(packet.label || ''),
      };
    } else if (cmd === 'celebrate') {
      if (isDesktopVisibleNow()) {
        wakeUpFromNap(false);
        const now = performance.now();
        state.celebrateUntil = now + 4200;
        state.celebrateBadge = packet.badge || 'fish_star';
        if (packet.title && !state.alert) {
          state.alert = {
            kind: 'file',
            badge: 'file',
            title: String(packet.title),
            focusAction: '',
            bornAt: now,
            until: now + 4200,
          };
        }
        if (isSidePeeking()) {
          state.act = 'peek_ring';
          state.bellPhase = 0;
          state.actUntil = performance.now() + 3400;
          const s = getScale();
          const sparkX = state.surface === 'peek_right' ? display.workRight - 48 * s : display.workLeft + 48 * s;
          spawnGoldStars(sparkX, state.peekY + 14 * s, 7);
          AudioMod.playStationBell('celebrate', settings);
        } else {
          if (Matrix.canStartRandomIdleAction('stretch', state.carried.count > 0)) {
            state.act = 'stretch';
            state.actUntil = performance.now() + 1800;
          }
          spawnGoldStars(state.x, state.y, 7);
          AudioMod.playStationBell('celebrate', settings);
        }
      }
    } else if (cmd === 'remote_activity') {
      state.remoteRunning = Boolean(packet.running);
      state.remoteApproval = Boolean(packet.waitingApproval);
      // Auto-relax approval bell as soon as user confirms/answers in Antigravity!
      if (!state.remoteApproval && state.alert?.kind === 'approval' && (performance.now() - state.alert.bornAt) >= 1200) {
        state.alert = null;
        if (state.act === 'ring') state.act = 'sit';
        else if (state.act === 'peek_ring') state.act = 'peek';
      }
    } else if (cmd === 'user_idle') {
      if (Matrix.canAutoIdleSleep(state)) {
        state.idleSleeping = true;
        stopFireflyHunt(false);
        state.act = 'sleep';
      }
    } else if (cmd === 'user_active') {
      if (state.idleSleeping) {
        state.idleSleeping = false;
        if (!state.manualNap) {
          state.act = state.carried.count > 0 ? 'sit' : 'stretch';
          state.actUntil = performance.now() + 1300;
        }
      }
    } else if (cmd === 'break_reminder') {
      if (isDesktopVisibleNow()) triggerBreakReminder(false);
    } else if (cmd === 'late_night_care') {
      if (isDesktopVisibleNow()) triggerBreakReminder(true);
    } else if (cmd === 'music_state') {
      state.musicActive = Boolean(packet.active) && Boolean(settings.musicGrooveEnabled);
      state.musicEnergy = Number(packet.energy) || 0;
    } else if (cmd === 'music_beat') {
      if (settings.musicGrooveEnabled && state.musicActive) {
        const now = performance.now();
        state.musicBeatUntil = now + 260;
        state.musicFrame = state.musicFrame === 0 ? 1 : 0;
        if (isGroovingNow() && now - state.lastNoteParticleAt >= 1900) {
          state.lastNoteParticleAt = now;
          spawnParticle('note', state.x + (Math.random() - 0.5) * 20, state.y - 54 * getScale(), {
            vx: (Math.random() - 0.5) * 14, vy: -20, life: 1150, color: '#f2cf84',
          });
        }
      }
    } else if (cmd === 'file_processed') {
      const now = performance.now();
      impulseSquash(1.18, 0.85);
      spawnHearts(state.x, state.y, 2);
      state.alert = { kind: 'file', badge: 'file', title: packet.label || '已处理文件', focusAction: '', bornAt: now, until: now + 2600 };
    } else if (cmd === 'drag_approach') {
      const active = Boolean(packet.active);
      state.dragApproaching = active;
      if (active) {
        if (typeof packet.x === 'number' && !isSidePeeking() && Math.abs(packet.x - state.x) > 10) {
          state.facing = packet.x >= state.x ? 1 : -1;
        }
        // Hard anti-runaway rule: freeze walking/running immediately when user drags a file nearby!
        if ((state.surface === 'taskbar' || state.surface === 'shelf') && (state.act === 'walk' || state.act === 'run' || state.act === 'groom' || state.act === 'stretch')) {
          state.act = 'sit';
        }
        state.nextIdleDecisionAt = performance.now() + 4500;
      }
    } else if (cmd === 'native_drag') {
      const phase = packet.phase;
      if (phase === 'enter') {
        state.nativeDrag = {
          active: true,
          x: Number(packet.x) || state.x,
          y: Number(packet.y) || state.y - 30,
          kind: String(packet.kind || 'default'),
          kindLabel: String(packet.kindLabel || '文件'),
          count: Number(packet.count) || 1,
          paths: Array.isArray(packet.paths) ? packet.paths : [],
        };
        state.fileDragHover = true;
        if (!state.dragWheelOpen) wheelUI.openDragHoverWheel(packet.slot5 || null);
        wheelUI.updateDragHoverSelection(state.nativeDrag.x, state.nativeDrag.y);
        bridge.setDragEffect?.(state.dragWheelAction === 'cut_files' ? 'move' : 'copy');
        updateDragGhostDom();
        syncHitRegions();
      } else if (phase === 'over') {
        if (!state.nativeDrag.active) return;
        state.nativeDrag.x = Number(packet.x) || state.nativeDrag.x;
        state.nativeDrag.y = Number(packet.y) || state.nativeDrag.y;
        state.dragWheelLastOverAt = performance.now();
        wheelUI.updateDragHoverSelection(state.nativeDrag.x, state.nativeDrag.y);
        bridge.setDragEffect?.(state.dragWheelAction === 'cut_files' ? 'move' : 'copy');
        updateDragGhostDom();
      } else if (phase === 'leave') {
        state.nativeDrag.active = false;
        updateDragGhostDom();
        wheelUI.close();
      } else if (phase === 'drop') {
        const chosenAction = state.dragWheelAction || 'carry';
        const paths = Array.isArray(packet.paths) && packet.paths.length ? packet.paths : state.nativeDrag.paths;
        const dx = typeof packet.x === 'number' ? packet.x : state.nativeDrag.x;
        const dy = typeof packet.y === 'number' ? packet.y : state.nativeDrag.y;
        state.nativeDrag.active = false;
        updateDragGhostDom();
        wheelUI.close();
        void executeDroppedFiles(paths, dx, dy, chosenAction, true);
      }
    } else if (cmd === 'carry_updated') {
      const prevCount = state.carried.count;
      const nextCount = Number(packet.count) || 0;
      state.carried = {
        items: Array.isArray(packet.items) ? packet.items : [],
        count: nextCount,
        mode: packet.mode === 'cut' ? 'cut' : 'copy',
        kind: String(packet.kind || 'default'),
        label: String(packet.label || ''),
        sizeLabel: String(packet.sizeLabel || ''),
      };
      if (nextCount === 0) hideCarryTooltip();
      if (nextCount > 0 && Matrix.shouldCancelActOnCarryReceive(state.act, state.surface)) {
        state.act = 'sit';
      }
      if (nextCount > 0 && prevCount === 0 && !state.carryAnim) state.carryAngVel = -5.5;
      updateCarryHandleDom();
    } else if (cmd === 'carry_drag_finished') {
      if (packet.released) {
        const m = getMouthAnchor();
        const dir = isSidePeeking() ? (state.surface === 'peek_left' ? 1 : -1) : state.facing;
        const isFolder = state.carried.items.some((i) => i.isDir);
        state.carryAnim = {
          kind: 'release',
          fileKind: String(packet.kind || state.carried.kind || (isFolder ? 'folder' : 'default')),
          startAt: performance.now(),
          durMs: 560,
          sx: m.x, sy: m.y,
          ex: m.x + dir * 48 * getScale(),
          ey: m.y - 24 * getScale(),
          isFolder,
          isCut: state.carried.mode === 'cut',
          count: Math.max(1, packet.count || state.carried.count || 1),
        };
        impulseSquash(1.16, 0.86);
        spawnGoldStars(m.x, m.y + 18, 5);
        spawnHearts(state.x, state.y, 2);
      } else {
        state.carryAnim = null;
        state.carryAngVel = 6.0;
      }
      updateCarryHandleDom();
    } else if (cmd === 'sync_sleep') {
      if (packet.sleeping) {
        if (!isSidePeeking()) {
          state.manualNap = true;
          stopFireflyHunt(false);
          state.act = 'sleep';
        }
      } else {
        wakeUpFromNap(false);
      }
    } else if (cmd === 'spawn_fish') {
      spawnFish(packet.x, packet.y);
    } else if (cmd === 'toggle_firefly') {
      setHoldingFish(false);
      if (state.fireflyActive) {
        stopFireflyHunt(true);
      } else {
        if (isSidePeeking()) exitSidePeekToTaskbar();
        wakeUpFromNap(true);
        state.fireflyActive = true;
      }
    } else if (cmd === 'toggle_shelf') {
      if (state.surface === 'shelf') {
        exitShelfToTaskbar();
      } else {
        wakeUpFromNap(true);
        const targetY = getClampShelfY(state.shelfY || (display.workTop + (display.taskbarY - display.workTop) * 0.45));
        startJumpTo(getClampX(state.x), targetY, 'shelf');
      }
    } else if (cmd === 'toggle_peek') {
      if (isSidePeeking()) exitSidePeekToTaskbar();
      else enterSidePeek(packet.side || (state.x < (display.workLeft + display.workRight) / 2 ? 'left' : 'right'));
    } else if (cmd === 'return_taskbar') {
      if (isSidePeeking()) { exitSidePeekToTaskbar(); return; }
      if (state.surface === 'shelf') { exitShelfToTaskbar(); return; }
      wakeUpFromNap(true);
      stopFireflyHunt(false);
      state.targetX = getClampX(display.workRight - 140);
      state.act = 'run';
    } else if (cmd === 'toggle_nap') {
      if (state.manualNap || state.act === 'sleep') {
        wakeUpFromNap(true);
      } else {
        if (isSidePeeking()) exitSidePeekToTaskbar();
        state.manualNap = true;
        stopFireflyHunt(false);
        state.alert = null;
        state.act = 'sleep';
        bridge.sendAction('nap_changed', { napping: true });
      }
    } else if (cmd === 'react') {
      if (isSidePeeking()) exitSidePeekToTaskbar();
      wakeUpFromNap(false);
      if (packet.mood === 'stretch' && Matrix.canStartRandomIdleAction('stretch', state.carried.count > 0)) {
        state.act = 'stretch';
        state.actUntil = performance.now() + 1800;
      } else {
        state.nuzzleUntil = performance.now() + 2200;
        spawnHearts(state.x, state.y, 3);
      }
    }
  }

  // ---- CARRY HANDLE & FILE DRAG-DROP EVENTS ----
  if (carryHandle) {
    carryHandle.addEventListener('mouseenter', () => {
      state.carryHover = true;
      state.carryAngVel += (Math.random() > 0.5 ? 1 : -1) * 3.8;
      if (carryHoverTimer) clearTimeout(carryHoverTimer);
      carryHoverTimer = setTimeout(() => {
        carryHoverTimer = null;
        if (state.carryHover) showCarryTooltip();
      }, 400);
    });
    carryHandle.addEventListener('mouseleave', () => {
      state.carryHover = false;
      hideCarryTooltip();
    });
    carryHandle.addEventListener('dragstart', (e) => {
      e.preventDefault();
      hideCarryTooltip();
      wheelUI.close();
      const m = getMouthAnchor();
      const isFolder = state.carried.items.some((i) => i.isDir);
      state.carryAnim = {
        kind: 'tug',
        fileKind: String(state.carried.kind || (isFolder ? 'folder' : 'default')),
        startAt: performance.now(),
        durMs: 8000,
        sx: m.x, sy: m.y, isFolder,
        isCut: state.carried.mode === 'cut',
        count: state.carried.count,
      };
      impulseSquash(1.1, 0.92);
      bridge.startCarryDragOut();
    });
    carryHandle.addEventListener('click', (e) => {
      e.stopPropagation();
      hideCarryTooltip();
      wheelUI.openCarriedPocketWheel(e.clientX, e.clientY);
    });
    carryHandle.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideCarryTooltip();
      wheelUI.openCarriedPocketWheel(e.clientX, e.clientY);
    });
  }

  function isDraggingFiles(e) {
    const types = e.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('Files'));
  }

  window.addEventListener('dragenter', (e) => {
    if (!isDraggingFiles(e)) return;
    const hb = getCatHitBox();
    const nearCat = e.clientX >= hb.left - 44 && e.clientX <= hb.right + 44 && e.clientY >= hb.top - 44 && e.clientY <= hb.bottom + 44;
    if (nearCat || state.dragWheelOpen) {
      e.preventDefault();
      state.fileDragHover = true;
      if (!state.dragWheelOpen) wheelUI.openDragHoverWheel();
      wheelUI.updateDragHoverSelection(e.clientX, e.clientY);
    }
  });

  window.addEventListener('dragover', (e) => {
    if (!isDraggingFiles(e)) return;
    const hb = getCatHitBox();
    const nearCat = e.clientX >= hb.left - 44 && e.clientX <= hb.right + 44 && e.clientY >= hb.top - 44 && e.clientY <= hb.bottom + 44;
    if (nearCat || state.dragWheelOpen) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = state.dragWheelAction === 'cut_files' ? 'move' : 'copy';
      state.fileDragHover = true;
      if (!state.dragWheelOpen) wheelUI.openDragHoverWheel();
      wheelUI.updateDragHoverSelection(e.clientX, e.clientY);
    }
  });

  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) wheelUI.close();
  });

  window.addEventListener('drop', (e) => { e.preventDefault(); });

  async function executeDroppedFiles(paths, x, y, chosenAction, wasWheelOpen) {
    if (!Array.isArray(paths) || !paths.length) return;
    const hb = getCatHitBox();
    const nearCat = x >= hb.left - 140 && x <= hb.right + 140 && y >= hb.top - 140 && y <= hb.bottom + 140;
    if (!wasWheelOpen && !nearCat) return;

    const info = await bridge.inspectFilePaths(paths);
    if (!info || !info.count) return;
    if (!isSidePeeking() && Math.abs(x - state.x) > 12) state.facing = x >= state.x ? 1 : -1;

    const m = getMouthAnchor();
    const isFolder = Boolean(info.hasDir);
    const fileKind = String(info.primaryKind || (isFolder ? 'folder' : 'default'));
    const isCut = chosenAction === 'cut_files';

    if (chosenAction === 'carry') {
      wakeUpFromNap(true);
      stopFireflyHunt(true);
      if ((state.surface === 'taskbar' || state.surface === 'shelf') && state.act !== 'sit') state.act = 'sit';
      state.carryAnim = {
        kind: 'catch', fileKind, startAt: performance.now(), durMs: 680,
        sx: x, sy: y, ex: m.x, ey: m.y, isFolder, isCut: false, count: info.count, bittenSpark: false,
      };
      impulseSquash(0.92, 1.1);
      await bridge.executeFileAction('carry', paths);
    } else {
      state.carryAnim = {
        kind: 'quick_action', fileKind, startAt: performance.now(), durMs: 420,
        sx: x, sy: y, ex: m.x, ey: m.y, isFolder, isCut, count: info.count, bittenSpark: false,
      };
      impulseSquash(1.14, 0.88);
      await bridge.executeFileAction(chosenAction, paths);
    }
  }

  bridge.onNativeFileDrop?.(async (det) => {
    const wasWheelOpen = state.dragWheelOpen;
    const chosenAction = state.dragWheelAction || 'carry';
    const x = typeof det?.clientX === 'number' && det.clientX > 0 ? det.clientX : state.x;
    const y = typeof det?.clientY === 'number' && det.clientY > 0 ? det.clientY : state.y - 30;
    wheelUI.close();
    const paths = Array.isArray(det?.paths) ? det.paths : [];
    await executeDroppedFiles(paths, x, y, chosenAction, wasWheelOpen);
  });

  // ---- POINTER INTERACTIONS ----
  canvas.addEventListener('pointerdown', (e) => {
    if (state.holdingFish) {
      e.preventDefault();
      e.stopPropagation();
      if (e.button === 2) {
        setHoldingFish(false);
        return;
      }
      if (e.button !== 0) return;
      const x = e.clientX;
      const y = e.clientY;
      setHoldingFish(false);
      const hb = getCatHitBox();
      const onCat = x >= hb.left - 16 && x <= hb.right + 16 && y >= hb.top - 16 && y <= hb.bottom + 16;
      if (onCat && (state.surface === 'taskbar' || state.surface === 'shelf') && state.act !== 'ring' && state.act !== 'scruff') {
        state.fish = null;
        state.act = 'eat';
        state.actUntil = performance.now() + 2200;
        impulseSquash(1.16, 0.86);
        spawnHearts(state.x, state.y, 2);
        return;
      }
      dropFishAt(x, y);
      return;
    }

    if (state.menuOpen) { wheelUI.close(); return; }
    const x = e.clientX;
    const y = e.clientY;

    const ab = getAlertBubbleBox();
    if (e.button === 0 && ab && x >= ab.left && x <= ab.right && y >= ab.top && y <= ab.bottom) {
      const act = state.alert?.focusAction;
      state.alert = null;
      if (state.act === 'ring') state.act = 'sit';
      else if (state.act === 'peek_ring') state.act = 'peek';
      if (act === 'antigravity') bridge.sendAction('focus_antigravity');
      bridge.sendAction('reset_break_timer');
      return;
    }

    const hb = getCatHitBox();
    if (!(x >= hb.left && x <= hb.right && y >= hb.top && y <= hb.bottom)) return;

    if (e.button === 1) {
      // Middle-click on cat: 1-click flip & lock resting facing left <-> right!
      e.preventDefault();
      if (!isSidePeeking()) {
        const nextLock = state.facing > 0 ? 'left' : 'right';
        settings.facingLock = nextLock;
        state.facing = nextLock === 'left' ? -1 : 1;
        impulseSquash(1.12, 0.9);
        bridge.sendAction('update_settings', { facingLock: nextLock });
      }
      return;
    }
    if (e.button === 2) {
      e.preventDefault();
      wheelUI.openContextMenu(x, y);
      return;
    }
    if (e.button !== 0) return;

    state.pointerDown = true;
    state.dragStarted = false;
    state.downX = x;
    state.downY = y;
    state.lastDragX = x;
    state.lastDragY = y;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });

  canvas.addEventListener('pointermove', (e) => {
    const x = e.clientX;
    const y = e.clientY;
    state.cursorX = x;
    state.cursorY = y;

    if (state.pointerDown) {
      const dist = Math.hypot(x - state.downX, y - state.downY);
      if (!state.dragStarted && dist >= 7) {
        const wasNap = state.manualNap;
        state.dragStarted = true;
        state.transition = null;
        state.alert = null;
        stopFireflyHunt(false);
        state.manualNap = false;
        state.idleSleeping = false;
        if (wasNap) bridge.sendAction('nap_changed', { napping: false });
        state.surface = 'air';
        state.act = 'scruff';
        bridge.setDragActive(true);
      }
      if (state.dragStarted) {
        const dx = x - state.lastDragX;
        state.vx = dx * 18;
        state.scruffSwing = Math.max(-0.32, Math.min(0.32, state.scruffSwing * 0.8 + dx * 0.012));
        state.x = Math.max(display.workLeft + 10, Math.min(display.workRight - 10, x));
        state.y = Math.max(display.workTop + 44, Math.min(display.taskbarY + 12, y + 36 * getScale()));
        state.lastDragX = x;
        state.lastDragY = y;
      }
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!state.pointerDown) return;
    state.pointerDown = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}

    if (state.dragStarted) {
      state.dragStarted = false;
      bridge.setDragActive(false);
      if (e.clientX <= display.workLeft + 30) { enterSidePeek('left', e.clientY); return; }
      if (e.clientX >= display.workRight - 30) { enterSidePeek('right', e.clientY); return; }
      // Drop anywhere above the taskbar band -> land naturally on a floating dark-wood station shelf!
      if (state.y < display.taskbarY - Math.round(52 * getScale())) {
        enterShelfAt(state.x, state.y, true);
        return;
      }
      dropToTaskbar(state.vx * 0.45);
      return;
    }

    if (state.alert) {
      const focusAction = state.alert.focusAction;
      state.alert = null;
      if (state.act === 'ring') state.act = 'sit';
      else if (state.act === 'peek_ring') state.act = 'peek';
      if (focusAction === 'antigravity') bridge.sendAction('focus_antigravity');
      bridge.sendAction('reset_break_timer');
      return;
    }

    if (isSidePeeking()) { exitSidePeekToTaskbar(); return; }
    if (state.manualNap || state.idleSleeping || state.act === 'sleep') { wakeUpFromNap(true); return; }

    impulseSquash(1.16, 0.86);
    spawnHearts(state.x, state.y, 1);
  });

  canvas.addEventListener('dblclick', (e) => {
    const hb = getCatHitBox();
    if (e.clientX >= hb.left && e.clientX <= hb.right && e.clientY >= hb.top && e.clientY <= hb.bottom) {
      if (agState.running) bridge.sendAction('focus_antigravity');
      else handleStageCommand({ cmd: 'return_taskbar' });
    }
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { wheelUI.close(); stopFireflyHunt(true); setHoldingFish(false); }
  });

  // ---- PHYSICS & AI STATE MACHINE ----
  function handleCursorPetting(now) {
    const ab = getAlertBubbleBox();
    state.alertHovered = Boolean(ab && state.cursorX >= ab.left && state.cursorX <= ab.right && state.cursorY >= ab.top && state.cursorY <= ab.bottom);
    if (state.dragStarted || state.menuOpen || isSidePeeking() || state.act === 'scruff' || state.act === 'fall' || state.act === 'jump') {
      state.hovered = false;
      state.lastStrokeX = null;
      return;
    }
    const hb = getCatHitBox();
    const inside = state.cursorX >= hb.left && state.cursorX <= hb.right && state.cursorY >= hb.top && state.cursorY <= hb.bottom;
    state.hovered = inside;
    if (!inside) {
      state.lastStrokeX = null;
      state.strokeAccum = 0;
      state.heartAccum = 0;
      if (now > state.nuzzleUntil && state.act === 'nuzzle') state.act = 'sit';
      return;
    }
    if (state.manualNap || state.idleSleeping || state.act === 'sleep' || state.act === 'ring') return;

    if (state.lastStrokeX !== null) {
      const dx = state.cursorX - state.lastStrokeX;
      if (Math.abs(dx) >= 2) {
        const dir = Math.sign(dx);
        state.strokeAccum += Math.abs(dx);
        state.heartAccum += Math.abs(dx);
        if (state.lastStrokeDir && dir !== state.lastStrokeDir && state.strokeAccum >= 22) {
          state.nuzzleUntil = now + 900;
          if ((state.surface === 'taskbar' || state.surface === 'shelf') && !state.carried.count) state.act = 'nuzzle';
          if (state.heartAccum >= 52) {
            state.heartAccum = 0;
            spawnHearts(state.x, state.y, 1);
          }
        }
        state.lastStrokeDir = dir;
      }
    }
    state.lastStrokeX = state.cursorX;
  }

  function stepPhysicsAndAI(now, dtSec) {
    state.nightFactor += ((isNightNow() ? 1 : 0) - state.nightFactor) * Math.min(1, dtSec * 1.5);
    const targetGhost = state.altGhost ? 0.24 : 1;
    state.ghostAlphaMul += (targetGhost - state.ghostAlphaMul) * Math.min(1, dtSec * 15);
    if (Math.abs(targetGhost - state.ghostAlphaMul) < 0.005) state.ghostAlphaMul = targetGhost;
    const wantLantern = !isSidePeeking() && (state.act === 'sleep' || state.act === 'ring' || state.alert?.kind === 'late_night');
    state.nightLanternAlpha += ((wantLantern ? 1 : 0) - state.nightLanternAlpha) * Math.min(1, dtSec * 4.5);
    const wantShelf = state.surface === 'shelf' || (state.transition?.targetSurface === 'shelf');
    state.shelfAlpha += ((wantShelf ? 1 : 0) - state.shelfAlpha) * Math.min(1, dtSec * 9.5);
    stepDynamicShelfPlanks(now, dtSec);

    state.velSX += ((1 - state.scaleX) * 190 - state.velSX * 15) * dtSec;
    state.velSY += ((1 - state.scaleY) * 190 - state.velSY * 15) * dtSec;
    state.scaleX += state.velSX * dtSec;
    state.scaleY += state.velSY * dtSec;

    state.tailPhase += dtSec * 2.6;
    state.lanternPhase += dtSec * 5.2;
    state.nuzzlePhase += dtSec * 6.5;
    state.groomPhase += dtSec * 5.0;
    state.bellPhase += dtSec * 10.5;
    state.scruffSwing *= Math.pow(0.08, dtSec);

    state.blinkTimer -= dtSec * 1000;
    if (state.blinkTimer <= 0) {
      if (state.blinkState === 'open') { state.blinkState = 'half'; state.blinkTimer = 65; }
      else if (state.blinkState === 'half') { state.blinkState = 'closed'; state.blinkTimer = 95; }
      else { state.blinkState = 'open'; state.blinkTimer = 2400 + Math.random() * 3400; }
    }

    if (state.dragWheelOpen && !state.nativeDrag.active && now - state.dragWheelLastOverAt > 480) wheelUI.close();

    const catDx = state.x - (state.prevCatXForSwing || state.x);
    state.prevCatXForSwing = state.x;
    const drive = Math.max(-18, Math.min(18, -catDx * 1.15));
    state.carryAngVel += (drive - state.carryAngle * 46 - state.carryAngVel * 6.2) * dtSec;
    state.carryAngle = Math.max(-0.55, Math.min(0.55, state.carryAngle + state.carryAngVel * dtSec));

    if (state.carryAnim) {
      const ca = state.carryAnim;
      const elapsed = now - ca.startAt;
      if (ca.kind === 'catch' && !ca.bittenSpark && elapsed >= ca.durMs * 0.42) {
        ca.bittenSpark = true;
        const m = getMouthAnchor();
        impulseSquash(1.18, 0.84);
        spawnGoldStars(m.x, m.y + 18, 4);
        state.carryAngVel = -7.5 * state.facing;
      } else if (ca.kind === 'quick_action' && !ca.bittenSpark && elapsed >= ca.durMs * 0.58) {
        ca.bittenSpark = true;
        const m = getMouthAnchor();
        impulseSquash(1.18, 0.84);
        spawnGoldStars(m.x, m.y + 18, 5);
      }
      if (ca.kind !== 'tug' && elapsed >= ca.durMs) {
        if (ca.kind === 'drop_off') spawnGoldStars(ca.ex, ca.ey + 20, 4);
        state.carryAnim = null;
      }
    }

    if (state.alert && now > state.alert.until) {
      state.alert = null;
      if (state.act === 'ring') state.act = 'sit';
      else if (state.act === 'peek_ring') state.act = 'peek';
    }
    if (isSidePeeking() && state.act === 'peek_ring' && !state.alert && now > state.actUntil) state.act = 'peek';

    const wantPeekLean = isSidePeeking() && state.act === 'peek_ring' ? 1 : 0;
    state.peekLeanProgress += (wantPeekLean - state.peekLeanProgress) * Math.min(1, dtSec * 10.5);
    if (Math.abs(wantPeekLean - state.peekLeanProgress) < 0.01) state.peekLeanProgress = wantPeekLean;

    if (state.fish && !state.fish.landed) {
      const f = state.fish;
      const groundY = getGroundY();
      f.vy += GRAVITY * 0.75 * dtSec;
      f.x += f.vx * dtSec;
      f.y += f.vy * dtSec;
      if (f.x < display.workLeft + 24 || f.x > display.workRight - 24) {
        f.vx *= -0.6;
        f.x = Math.max(display.workLeft + 24, Math.min(display.workRight - 24, f.x));
      }
      if (f.y >= groundY - 4) {
        f.y = groundY - 4;
        if (Math.abs(f.vy) > 110 && f.bounces < 2) { f.vy = -Math.abs(f.vy) * 0.42; f.vx *= 0.65; f.bounces++; }
        else { f.vy = 0; f.vx = 0; f.landed = true; }
      }
    }

    if (HandoffStageMod.stepTransition(state, now, handoffHooks)) {
      return;
    }

    if (state.act === 'scruff' || isSidePeeking()) return;

    if (state.surface === 'air' || state.act === 'fall') {
      state.vy += GRAVITY * dtSec;
      state.x = getClampX(state.x + state.vx * dtSec);
      state.y += state.vy * dtSec;
      state.vx *= Math.pow(0.4, dtSec);

      if (state.y >= display.taskbarY) {
        state.y = display.taskbarY; state.vx = 0; state.vy = 0;
        state.surface = 'taskbar';
        state.facing = settings.facingLock === 'left'
          ? -1
          : (settings.facingLock === 'right' ? 1 : Matrix.getInwardFacingForX(state.x, display));
        state.act = isRingingAlert(state.alert) ? 'ring' : 'sit';
        impulseSquash(1.24, 0.78);
        spawnLandingDust(state.x, state.y);
        state.nextIdleDecisionAt = now + 3000;
        scheduleSaveDockPosition();
      }
      return;
    }

    // Grounded on Taskbar OR Floating Dark-Wood Station Shelf
    const onShelf = state.surface === 'shelf';
    state.y = onShelf ? state.shelfY : display.taskbarY;
    handleCursorPetting(now);

    const lockedFacing = Matrix.resolveRestingFacing(state, settings);
    if (lockedFacing !== null) state.facing = lockedFacing;

    if (state.act === 'sleep') {
      if (Math.random() < dtSec * 0.7) {
        spawnParticle('zzz', state.x + state.facing * -8, state.y - 34 * getScale(), { vx: 8, vy: -16, life: 1600, color: '#e8d5b5' });
      }
      return;
    }
    if (state.act === 'ring') return;

    if (state.fish) {
      const dx = state.fish.x - state.x;
      const dist = Math.abs(dx);
      if (dist > 26 * getScale() || !state.fish.landed) {
        state.facing = dx >= 0 ? 1 : -1;
        state.act = dist > 110 ? 'run' : 'walk';
        state.x = getClampX(state.x + Math.sign(dx) * Math.min(dist, (state.act === 'run' ? 245 : 105) * dtSec));
        state.runPhase += dtSec * 13;
        state.walkPhase += dtSec * 7.5;
        return;
      }
      state.fish = null;
      state.act = 'eat';
      state.actUntil = now + 2200;
      impulseSquash(1.12, 0.9);
      return;
    }

    if (FireflyHuntMod.stepFireflyHunt(state, now, dtSec, fireflyHuntHooks)) {
      return;
    }

    if (state.act === 'eat' || state.act === 'stretch' || state.act === 'groom') {
      if (now > state.actUntil) {
        if (state.act === 'eat') spawnHearts(state.x, state.y, 2);
        state.act = 'sit';
        state.nextIdleDecisionAt = now + 3500 + Math.random() * 4500;
      }
      return;
    }
    if (state.act === 'nuzzle') { if (now > state.nuzzleUntil) state.act = 'sit'; return; }

    if (state.act === 'walk' || state.act === 'run') {
      const dx = state.targetX - state.x;
      const dist = Math.abs(dx);
      if (dist <= 6) {
        state.x = state.targetX;
        state.act = 'sit';
        state.nextIdleDecisionAt = now + 4500 + Math.random() * 6500;
        scheduleSaveDockPosition();
        return;
      }
      state.facing = dx >= 0 ? 1 : -1;
      state.x = getClampX(state.x + Math.sign(dx) * Math.min(dist, (state.act === 'run' ? 210 : 88) * dtSec));
      state.walkPhase += dtSec * 7.2;
      state.runPhase += dtSec * 12.5;
      return;
    }

    // Hard anti-runaway freeze whenever user drags a file nearby (within 240px), holds a fish treat, or wheel is open!
    if (state.dragApproaching || state.fileDragHover || state.dragWheelOpen || state.holdingFish) {
      if (state.holdingFish && state.cursorX > -1000 && Math.abs(state.cursorX - state.x) > 10) {
        state.facing = state.cursorX >= state.x ? 1 : -1;
      }
      if (state.act === 'walk' || state.act === 'run') state.act = 'sit';
      return;
    }

    // Idle AI decision — full taskbar-equivalent behavior at ANY pinned altitude (`taskbar` OR `shelf`)!
    if (now > state.nextIdleDecisionAt) {
      const carrying = state.carried.count > 0;
      const canMove = Matrix.canStartAutonomousMove(state, settings);

      if (carrying) {
        if (canMove && !state.carryHover && !state.hovered && Matrix.canStartRandomIdleAction('walk', true) && Math.random() < 0.36) {
          const span = Math.min(220, (display.workRight - display.workLeft) * 0.22);
          state.targetX = getClampX(state.x + (Math.random() - 0.5) * span * 2);
          state.act = 'walk';
        } else {
          state.nextIdleDecisionAt = now + 5200 + Math.random() * 5500;
        }
        return;
      }

      if (!canMove) {
        // Stationary mode (stayInPlace): perform in-place animations only (groom, stretch, calm sit) — zero walking/running!
        const roll = Math.random();
        if (roll < 0.38 && Matrix.canStartRandomIdleAction('groom', carrying)) {
          state.act = 'groom'; state.groomPhase = 0; state.actUntil = now + 3400;
        } else if (roll < 0.64 && Matrix.canStartRandomIdleAction('stretch', carrying)) {
          state.act = 'stretch'; state.actUntil = now + 1850;
        } else {
          state.nextIdleDecisionAt = now + 4200 + Math.random() * 4800;
        }
        return;
      }

      const roll = Math.random();
      if (roll < 0.42) {
        const span = Math.min(340, (display.workRight - display.workLeft) * 0.35);
        state.targetX = getClampX(state.x + (Math.random() - 0.5) * span * 2);
        state.act = Math.abs(state.targetX - state.x) > 220 ? 'run' : 'walk';
      } else if (roll < 0.66 && Matrix.canStartRandomIdleAction('groom', carrying)) {
        state.act = 'groom'; state.groomPhase = 0; state.actUntil = now + 3400;
      } else if (roll < 0.8 && Matrix.canStartRandomIdleAction('stretch', carrying)) {
        state.act = 'stretch'; state.actUntil = now + 1850;
      } else {
        state.nextIdleDecisionAt = now + 4500 + Math.random() * 5000;
      }
    }
  }

  // ---- MAIN RAF LOOP ----
  function tick(now) {
    if (paused) return;
    const dtSec = Math.min(0.05, Math.max(0.001, (now - state.lastTime) / 1000));
    state.lastTime = now;
    stepPhysicsAndAI(now, dtSec);
    renderer.drawFrame(now);
    updateCarryHandleDom();

    hitPushCounter++;
    if (hitPushCounter % 3 === 0) syncHitRegions();
    rafId = window.requestAnimationFrame(tick);
  }

  function pauseLoop() {
    setHoldingFish(false);
    stopFireflyHunt(true);
    paused = true;
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    if (carryHandle) carryHandle.classList.remove('active');
    hideCarryTooltip();
    state.nativeDrag.active = false;
    state.dragApproaching = false;
    updateDragGhostDom();
    bridge.setDropZone?.({ active: false });
    bridge.setHitRegions([]);
  }

  function resumeLoop() {
    if (!paused && rafId) return;
    paused = false;
    hitPushCounter = 2; // Force fresh hitRegions push on the very first resumed frame
    state.lastTime = performance.now();
    syncHitRegions();
    rafId = window.requestAnimationFrame(tick);
  }

  // ---- BOOTSTRAP ----
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  bridge.onStageCommand(handleStageCommand);
  bridge.onCursorUpdate((pos) => {
    if (pos && typeof pos.x === 'number') { state.cursorX = pos.x; state.cursorY = pos.y; }
  });
  bridge.onEnvironmentUpdate((env) => {
    if (env?.display) {
      display = env.display;
      if ((env.displaySwitched || env.workspaceRefreshed) && !state.dragStarted) {
        if (isSidePeeking()) {
          enterSidePeek(state.surface === 'peek_left' ? 'left' : 'right', state.peekY, false);
        } else if (state.surface === 'shelf') {
          state.x = getClampX(state.x);
          state.shelfY = getClampShelfY(state.shelfY);
          state.y = state.shelfY;
        } else if (state.surface === 'taskbar') {
          state.x = getClampX(state.x);
          state.y = display.taskbarY;
        }
      }
    }
    if (Array.isArray(env?.perchWindows)) perchWindows = env.perchWindows;
    if (env?.agState) agState = env.agState;
  });

  bridge.getInitPayload().then((init) => {
    if (init.sprites) loadImages(init.sprites);
    if (init.settings) settings = { ...settings, ...init.settings };
    if (init.display) display = init.display;
    if (init.quickTimer) state.quickTimer = init.quickTimer;
    restorePersistedDockPosition();
    if (settings.facingLock === 'left') state.facing = -1;
    else if (settings.facingLock === 'right') state.facing = 1;
    else state.facing = Matrix.getInwardFacingForX(state.x, display);
    state.nightFactor = isNightNow() ? 1 : 0;
    if (init.handoff) {
      handleHandoffMode({ mode: init.handoff.mode, emergingFromAg: false, returningToAg: false, exitRect: init.handoff.exitRect });
    } else {
      resumeLoop();
    }
  });
})();
