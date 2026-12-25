(function attachStationActionMatrix(root) {
  'use strict';

  /**
   * Centralized Action Priority & Compatibility Matrix.
   *
   * Every action explicitly declares:
   * - priority                 : higher priority interrupts lower priority
   * - carryMode                : 'native' (hand-drawn mouth-carry sprite exists) | 'tuck' (cleanly tucked away, zero floating)
   * - allowRandomWhileCarrying : whether idle AI may pick this action while holding a file
   * - allowMusicGroove         : whether lowest-priority headphone beat groove may layer onto this pose
   * - cancelOnCarryReceive     : whether receiving a new file on taskbar snaps back to 'sit'
   */
  const ACTION_RULES = Object.freeze({
    scruff:      Object.freeze({ priority: 100, carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    ring:        Object.freeze({ priority: 90,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    peek_ring:   Object.freeze({ priority: 90,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    eat:         Object.freeze({ priority: 80,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    hunt_leap:   Object.freeze({ priority: 74,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    hunt_catch:  Object.freeze({ priority: 73,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    hunt_wiggle: Object.freeze({ priority: 72,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    hunt_crouch: Object.freeze({ priority: 70,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    sleep:       Object.freeze({ priority: 65,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    jump:        Object.freeze({ priority: 60,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    fall:        Object.freeze({ priority: 60,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    nuzzle:      Object.freeze({ priority: 50,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: true  }),
    perch:       Object.freeze({ priority: 40,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: true,  cancelOnCarryReceive: false }),
    peek:        Object.freeze({ priority: 35,  carryMode: 'native', allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    run:         Object.freeze({ priority: 30,  carryMode: 'native', allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: false }),
    walk:        Object.freeze({ priority: 30,  carryMode: 'native', allowRandomWhileCarrying: true,  allowMusicGroove: false, cancelOnCarryReceive: false }),
    groom:       Object.freeze({ priority: 20,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: true  }),
    stretch:     Object.freeze({ priority: 20,  carryMode: 'tuck',   allowRandomWhileCarrying: false, allowMusicGroove: false, cancelOnCarryReceive: true  }),
    sit:         Object.freeze({ priority: 10,  carryMode: 'native', allowRandomWhileCarrying: true,  allowMusicGroove: true,  cancelOnCarryReceive: false }),
  });

  const DEFAULT_RULE = ACTION_RULES.sit;

  function getActionRule(act) {
    return ACTION_RULES[act] || DEFAULT_RULE;
  }

  function isSidePeekSurface(surface) {
    return surface === 'peek_left' || surface === 'peek_right';
  }

  function isGroundedSurface(surface) {
    return surface === 'taskbar' || surface === 'shelf';
  }

  function canStartRandomIdleAction(act, hasCarried) {
    if (!hasCarried) return true;
    return Boolean(getActionRule(act).allowRandomWhileCarrying);
  }

  function canStartAutonomousMove(state, settings) {
    if (settings?.stayInPlace) return false;
    if (state?.dragApproaching || state?.fileDragHover || state?.dragWheelOpen || state?.holdingFish) return false;
    return true;
  }

  const RESTING_FACING_ACTS = new Set(['sit', 'groom', 'stretch', 'sleep', 'ring', 'nuzzle', 'eat']);

  /**
   * Resolves locked resting facing ('left' -> -1, 'right' -> 1) WITHOUT interfering
   * with directional actions (walk/run/hunt/chase/jump/peek/cursor-approach).
   * Returns -1, 1, or null (keep current natural facing).
   */
  function resolveRestingFacing(state, settings) {
    const lock = settings?.facingLock;
    if (lock !== 'left' && lock !== 'right') return null;
    if (!state || !isGroundedSurface(state.surface)) return null;
    if (state.transition || state.fish || state.fireflyActive || state.dragApproaching || state.holdingFish) return null;
    if (!RESTING_FACING_ACTS.has(state.act)) return null;
    return lock === 'left' ? -1 : 1;
  }

  function getInwardFacingForX(x, display) {
    const left = Number(display?.workLeft) || 0;
    const right = Number(display?.workRight) || 1920;
    return x > (left + right) / 2 ? -1 : 1;
  }

  function shouldCancelActOnCarryReceive(act, surface) {
    if (!isGroundedSurface(surface)) return false;
    return Boolean(getActionRule(act).cancelOnCarryReceive);
  }

  function canAutoIdleSleep(state) {
    if (!state) return false;
    if (state.alert || state.dragStarted || state.dragApproaching || state.fileDragHover || state.holdingFish || isSidePeekSurface(state.surface)) return false;
    if ((state.carried?.count || 0) > 0) return false;
    if (state.handoffMode === 'docked_in_antigravity') return false;
    return true;
  }

  function canPlayMusicGroove(state, settings) {
    if (!settings?.musicGrooveEnabled || !state?.musicActive) return false;
    if ((state.carried?.count || 0) > 0) return false;
    if (state.alert || state.fish || state.fireflyActive || state.dragStarted || state.fileDragHover || state.dragApproaching || state.holdingFish) return false;
    if (state.manualNap || state.idleSleeping || state.transition || isSidePeekSurface(state.surface)) return false;
    return Boolean(getActionRule(state.act).allowMusicGroove);
  }

  function isNativeCarryDisplayed(state, sprites, nowMs) {
    if (!state || !(state.carried?.count > 0)) return false;
    const spr = sprites || {};
    const sidePeek = isSidePeekSurface(state.surface);
    const grounded = isGroundedSurface(state.surface);

    if (state.carryAnim) {
      if (state.carryAnim.kind === 'tug') {
        return sidePeek ? Boolean(spr.peek_carry_0) : (grounded && Boolean(spr.carry_bite_0));
      }
      if (state.carryAnim.kind === 'catch') {
        const now = typeof nowMs === 'number' ? nowMs : Date.now();
        const t = (now - state.carryAnim.startAt) / Math.max(1, state.carryAnim.durMs);
        if (t < 0.44) return false;
        return sidePeek ? Boolean(spr.peek_carry_0) : (grounded && Boolean(spr.carry_bite_0));
      }
      return false;
    }

    if (sidePeek) {
      return state.act !== 'peek_ring' && (state.peekLeanProgress || 0) <= 0.14 && Boolean(spr.peek_carry_0);
    }
    if (!grounded) return false;
    const rule = getActionRule(state.act);
    if (rule.carryMode !== 'native') return false;
    if (state.act === 'sit') return Boolean(spr.carry_hold_0);
    if (state.act === 'walk' || state.act === 'run') return Boolean(spr.carry_walk_0);
    return false;
  }

  const api = {
    ACTION_RULES,
    getActionRule,
    isSidePeekSurface,
    isGroundedSurface,
    canStartRandomIdleAction,
    canStartAutonomousMove,
    resolveRestingFacing,
    getInwardFacingForX,
    shouldCancelActOnCarryReceive,
    canAutoIdleSleep,
    canPlayMusicGroove,
    isNativeCarryDisplayed,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.StationActionMatrix = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
