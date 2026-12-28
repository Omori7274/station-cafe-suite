(function attachStationHandoffStage(root) {
  'use strict';

  function applyHandoffMode(state, settings, info, now, hooks) {
    const prev = state.handoffMode;
    const display = hooks.getDisplay();
    state.handoffMode = info.mode || 'standalone';
    hooks.closeWheel?.();

    if (state.handoffMode === 'hidden_fullscreen' || state.handoffMode === 'hidden_dnd' || state.handoffMode === 'hidden_manual') {
      hooks.setHoldingFish?.(false);
      state.visibleAlpha = 0;
      hooks.pauseLoop?.();
      return;
    }

    if (state.handoffMode === 'docked_in_antigravity') {
      if (state.surface === 'shelf' || state.surface === 'taskbar') {
        state.preReturnDock = {
          surface: state.surface,
          x: hooks.getClampX(state.x),
          shelfY: hooks.getClampShelfY(state.shelfY || state.y),
        };
      }
      if (info.returningToAg && prev !== 'docked_in_antigravity' && info.exitRect && !hooks.isSidePeeking()) {
        const er = info.exitRect;
        const exitX = state.x < (er.left + er.right) / 2
          ? Math.max(display.workLeft + 24, er.left + 16)
          : Math.min(display.workRight - 24, er.right - 16);
        const exitY = Math.max(display.workTop + 80, Math.min(display.taskbarY, er.bottom - 20));
        state.facing = exitX >= state.x ? 1 : -1;
        state.act = 'jump';
        state.transition = { kind: 'return', startAt: now, durMs: 380, sx: state.x, sy: state.y, ex: exitX, ey: exitY, arcH: 64 };
        hooks.resumeLoop?.();
      } else {
        state.visibleAlpha = 0;
        state.transition = null;
        if (state.act === 'jump' || state.act === 'fall') state.act = 'sit';
        hooks.pauseLoop?.();
      }
      return;
    }

    hooks.resumeLoop?.();
    const shouldRestoreShelf = !hooks.isSidePeeking() && (
      state.surface === 'shelf'
      || state.preReturnDock?.surface === 'shelf'
      || settings.dockSurface === 'shelf'
    );

    if (shouldRestoreShelf) {
      const savedX = hooks.getClampX(state.preReturnDock?.x ?? state.x);
      const savedY = hooks.getClampShelfY(state.preReturnDock?.shelfY ?? state.shelfY ?? state.y);
      state.shelfY = savedY;
      state.vx = 0;
      state.vy = 0;
      state.visibleAlpha = 1;
      state.alert = null;

      if (info.emergingFromAg) {
        const er = info.exitRect;
        let sx, sy;
        if (er && er.width > 120 && !info.agMinimized) {
          const emergeRight = savedX >= (er.left + er.right) / 2;
          sx = emergeRight ? Math.min(display.workRight - 24, er.right - 12) : Math.max(display.workLeft + 24, er.left + 12);
          sy = Math.min(display.taskbarY - 40, Math.max(display.workTop + 90, savedY + 24));
        } else {
          sx = hooks.getClampX(savedX + (savedX > (display.workLeft + display.workRight) / 2 ? -56 : 56));
          sy = Math.min(display.taskbarY - 24, savedY + 28);
        }
        state.surface = 'air';
        state.x = sx;
        state.y = sy;
        state.facing = savedX >= sx ? 1 : -1;
        state.act = 'jump';
        state.transition = {
          kind: 'emerge',
          startAt: now,
          durMs: 460,
          sx,
          sy,
          ex: savedX,
          ey: savedY,
          arcH: 66,
          targetSurface: 'shelf',
        };
        hooks.impulseSquash?.(0.84, 1.18);
      } else {
        state.transition = null;
        state.surface = 'shelf';
        state.x = savedX;
        state.y = savedY;
        state.act = hooks.isRingingAlert(state.alert) ? 'ring' : 'sit';
        hooks.spawnShelfPlank?.(savedX, savedY, 62 * hooks.getScale(), now, false);
      }
      hooks.syncHitRegions?.();
      return;
    }

    if (info.emergingFromAg && !hooks.isSidePeeking()) {
      state.visibleAlpha = 1;
      state.surface = 'air';
      state.alert = null;
      const er = info.exitRect;
      let sx, sy, ex;
      if (er && er.width > 120 && !info.agMinimized) {
        const emergeRight = er.right < display.workRight - 110;
        sx = emergeRight ? er.right - 12 : Math.max(display.workLeft + 30, er.left + 12);
        sy = Math.min(display.taskbarY - 40, Math.max(display.workTop + 110, er.bottom - 30));
        ex = hooks.getClampX(emergeRight ? sx + 88 : sx - 88);
      } else {
        sx = hooks.getClampX(display.workRight * 0.72);
        sy = display.taskbarY + 26;
        ex = hooks.getClampX(sx + 60);
      }
      state.x = sx;
      state.y = sy;
      state.facing = ex >= sx ? 1 : -1;
      state.act = 'jump';
      state.transition = { kind: 'emerge', startAt: now, durMs: 520, sx, sy, ex, ey: display.taskbarY, arcH: 88 };
      hooks.impulseSquash?.(0.84, 1.18);
    } else {
      state.visibleAlpha = 1;
      state.transition = null;
      state.vx = 0;
      state.vy = 0;
      if (!hooks.isSidePeeking()) {
        if (state.act === 'jump' || state.act === 'fall') state.act = hooks.isRingingAlert(state.alert) ? 'ring' : 'sit';
        if (state.y > display.taskbarY + 20 || state.y < display.workTop) {
          state.y = display.taskbarY;
          state.surface = 'taskbar';
        }
      }
    }
    hooks.syncHitRegions?.();
  }

  function stepTransition(state, now, hooks) {
    const tr = state.transition;
    if (!tr) return false;
    const display = hooks.getDisplay();
    const t = Math.min(1, (now - tr.startAt) / Math.max(1, tr.durMs));
    const ease = 1 - Math.pow(1 - t, 2.2);
    state.x = tr.sx + (tr.ex - tr.sx) * ease;
    state.y = (tr.sy + (tr.ey - tr.sy) * ease) - Math.sin(t * Math.PI) * tr.arcH;
    state.act = t < 0.55 ? 'jump' : 'fall';
    if (tr.kind === 'return') state.visibleAlpha = Math.max(0, 1 - t * 1.15);

    if (t >= 1) {
      state.transition = null;
      if (tr.kind === 'return') {
        state.visibleAlpha = 0;
        state.vx = 0;
        state.vy = 0;
        state.act = 'sit';
        if (state.preReturnDock) {
          state.surface = state.preReturnDock.surface;
          state.x = state.preReturnDock.x;
          state.shelfY = state.preReturnDock.shelfY;
          state.y = state.surface === 'shelf' ? state.shelfY : display.taskbarY;
        }
        hooks.pauseLoop?.();
        return true;
      }
      state.x = tr.ex;
      state.y = tr.ey;
      hooks.impulseSquash?.(1.22, 0.8);
      hooks.spawnLandingDust?.(state.x, state.y);
      if (tr.targetSurface === 'shelf') {
        state.surface = 'shelf';
        state.shelfY = tr.ey;
        state.preReturnDock = null;
        state.act = hooks.isRingingAlert(state.alert) ? 'ring' : 'sit';
        state.nextIdleDecisionAt = now + 4500 + Math.random() * 4500;
        hooks.spawnShelfPlank?.(state.x, state.shelfY, 62 * hooks.getScale(), now, false);
        hooks.scheduleSaveDockPosition?.();
        return true;
      }
      state.surface = 'taskbar';
      state.preReturnDock = null;
      state.act = hooks.isRingingAlert(state.alert) ? 'ring' : 'sit';
      state.nextIdleDecisionAt = now + 3500 + Math.random() * 4000;
      hooks.scheduleSaveDockPosition?.();
    }
    return true;
  }

  const api = {
    applyHandoffMode,
    stepTransition,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.StationHandoffStage = api;
})(typeof window !== 'undefined' ? window : globalThis);
