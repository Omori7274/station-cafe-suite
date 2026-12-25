(function attachStationFireflyHunt(root) {
  'use strict';

  function isHuntAct(act) {
    return act === 'hunt_crouch' || act === 'hunt_wiggle' || act === 'hunt_leap' || act === 'hunt_catch';
  }

  function createInitialHuntState() {
    return {
      fromX: 0,
      toX: 0,
      startAt: 0,
      durMs: 420,
      peakLift: 36,
      airY: 0,
      tiltRad: 0,
      midAirHit: false,
      caught: false,
      trapped: false,
    };
  }

  function stopFireflyHunt(state, resetToSit = true, now = Date.now()) {
    state.fireflyActive = false;
    if (!state.hunt) state.hunt = createInitialHuntState();
    state.hunt.airY = 0;
    state.hunt.tiltRad = 0;
    state.hunt.trapped = false;
    state.hunt.caught = false;
    state.hunt.midAirHit = false;
    if (resetToSit && isHuntAct(state.act)) {
      state.act = 'sit';
      state.nextIdleDecisionAt = now + 2200 + Math.random() * 2600;
    }
  }

  /**
   * Advances firefly hunting state machine.
   * Returns true if firefly hunt is active and consumed the tick;
   * otherwise runs the defensive recovery guard and returns false.
   */
  function stepFireflyHunt(state, now, dtSec, hooks) {
    if (!state.fireflyActive) {
      if (isHuntAct(state.act)) {
        stopFireflyHunt(state, true, now);
      }
      return false;
    }

    const s = hooks.getScale();
    const display = hooks.getDisplay();
    const dx = state.cursorX - state.x;
    const dist = Math.abs(dx);
    if (state.act !== 'hunt_leap' && state.act !== 'hunt_catch') {
      state.facing = dx >= 0 ? 1 : -1;
    }

    if (state.act === 'hunt_leap') {
      const h = state.hunt;
      const t = Math.min(1, (now - h.startAt) / Math.max(1, h.durMs));
      state.x = hooks.getClampX(h.fromX + (h.toX - h.fromX) * t);
      h.airY = 4 * t * (1 - t) * h.peakLift;
      const rawTilt = (t - 0.45) * 0.36;
      h.tiltRad = state.facing < 0 ? -rawTilt : rawTilt;

      const pawAirX = state.x + state.facing * 20 * s;
      const pawAirY = (state.y - 16 * s) - h.airY;
      if (Math.hypot(state.cursorX - pawAirX, state.cursorY - pawAirY) <= 34 * s) {
        h.midAirHit = true;
      }

      if (t >= 1) {
        state.x = h.toX;
        h.airY = 0;
        h.tiltRad = 0;
        const pawGroundX = state.x + state.facing * 18 * s;
        const closeAtLanding = Math.abs(state.cursorX - pawGroundX) <= 40 * s
          && state.cursorY >= state.y - 68 * s
          && state.cursorY <= state.y + 32 * s;
        h.caught = h.midAirHit || closeAtLanding;
        state.act = 'hunt_catch';
        hooks.impulseSquash?.(1.2, 0.82);
        if (h.caught) {
          h.trapped = true;
          state.actUntil = now + 1350;
          hooks.spawnGoldStars?.(pawGroundX, state.y - 6 * s, 5);
          hooks.spawnHearts?.(state.x, state.y, 2);
        } else {
          h.trapped = false;
          state.actUntil = now + 1020;
          hooks.spawnLandingDust?.(state.x, state.y);
        }
      }
      return true;
    }

    if (state.act === 'hunt_catch') {
      state.hunt.airY = 0;
      state.hunt.tiltRad = 0;
      if (now > state.actUntil) {
        if (state.hunt.trapped) {
          state.hunt.trapped = false;
          hooks.spawnGoldStars?.(state.x + state.facing * 16 * s, state.y - 8 * s, 4);
        }
        state.hunt.caught = false;
        state.act = 'hunt_crouch';
      }
      return true;
    }

    if (state.act === 'hunt_wiggle') {
      if (now > state.actUntil) {
        const pDir = state.cursorX >= state.x ? 1 : -1;
        state.facing = pDir;
        const rawDist = Math.abs(state.cursorX - state.x);
        const jumpDist = Math.max(40 * s, Math.min(200 * s, rawDist > 12 ? rawDist : 64 * s));
        const destX = hooks.getClampX(state.x + pDir * jumpDist);
        const targetHAboveGround = Math.max(0, state.y - Math.max(display.workTop + 20, Math.min(state.y, state.cursorY)));
        state.hunt.fromX = state.x;
        state.hunt.toX = destX;
        state.hunt.startAt = now;
        state.hunt.durMs = 420;
        state.hunt.peakLift = Math.max(22 * s, Math.min(62 * s, 20 * s + targetHAboveGround * 0.48));
        state.hunt.airY = 0;
        state.hunt.tiltRad = 0;
        state.hunt.midAirHit = false;
        state.hunt.caught = false;
        state.hunt.trapped = false;
        state.huntTargetX = destX;
        state.act = 'hunt_leap';
        state.actUntil = now + state.hunt.durMs;
        hooks.impulseSquash?.(0.84, 1.2);
        hooks.spawnLandingDust?.(state.x, state.y);
      }
      return true;
    }

    if (dist > 65 && dist < 340) {
      state.act = 'hunt_wiggle';
      state.actUntil = now + 720;
    } else if (dist >= 340) {
      state.act = 'run';
      state.x = hooks.getClampX(state.x + Math.sign(dx) * 210 * dtSec);
      state.runPhase += dtSec * 12;
    } else {
      state.act = 'hunt_crouch';
    }
    return true;
  }

  const api = {
    isHuntAct,
    createInitialHuntState,
    stopFireflyHunt,
    stepFireflyHunt,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.StationFireflyHunt = api;
})(typeof window !== 'undefined' ? window : globalThis);
