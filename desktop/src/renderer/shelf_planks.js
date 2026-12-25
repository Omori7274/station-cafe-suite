(function attachStationShelfPlanks(root) {
  'use strict';

  function spawnShelfPlank(state, x, y, targetW, now, immediate, hooks) {
    const s = hooks.getScale();
    const clampedX = hooks.getClampX(x);
    const p = {
      id: state.nextPlankId++,
      x: clampedX,
      y,
      w: targetW,
      targetW,
      bornAt: now,
      lastTouchedAt: now,
      fading: false,
      fadeStartAt: 0,
      alpha: immediate ? 1 : 0.02,
      offsetY: immediate ? 0 : 6 * s,
      moteSpawned: false,
      forFish: false,
    };
    state.shelfPlanks.push(p);
    if (!immediate && hooks.spawnParticle) {
      for (let i = 0; i < 2; i++) {
        hooks.spawnParticle('dust', clampedX + (Math.random() - 0.5) * targetW * 0.6, y + 3, {
          vx: (Math.random() - 0.5) * 18,
          vy: -10 - Math.random() * 14,
          life: 420,
          color: 'rgba(244, 212, 146, 0.72)',
        });
      }
    }
    return p;
  }

  function stepDynamicShelfPlanks(state, now, dtSec, hooks) {
    const s = hooks.getScale();
    const tr = state.transition;
    const onShelf = state.surface === 'shelf' && !tr;
    const emergingToShelf = Boolean(tr && tr.targetSurface === 'shelf');
    const baseW = 62 * s;
    const extraLantern = state.nightLanternAlpha > 0.05 ? 24 * state.nightLanternAlpha * s : 0;
    const lanShift = state.nightLanternAlpha > 0.05 ? (state.facing > 0 ? -12 : 12) * state.nightLanternAlpha * s : 0;

    if (emergingToShelf) {
      const prog = Math.min(1, (now - tr.startAt) / Math.max(1, tr.durMs));
      if (prog >= 0.56) {
        const landX = hooks.getClampX(tr.ex);
        let landPlank = null;
        for (const p of state.shelfPlanks) {
          if (Math.abs(p.y - tr.ey) > 12) continue;
          if (Math.abs(p.x - landX) <= p.w * 0.55) { landPlank = p; break; }
        }
        if (!landPlank) spawnShelfPlank(state, landX, tr.ey, baseW, now, false, hooks);
        else { landPlank.fading = false; landPlank.lastTouchedAt = now; landPlank.targetW = baseW; }
      }
    } else if (onShelf) {
      const y = state.shelfY;
      const leaping = state.act === 'hunt_leap';
      const walking = state.act === 'walk' || state.act === 'run';
      const isRun = state.act === 'run';
      const catDesiredW = baseW + ((walking || leaping) ? 0 : extraLantern);
      const catAnchorX = (walking || leaping) ? state.x : (state.x + lanShift);

      if (leaping) {
        // Airborne pounce: NEVER lay a mid-air bridge! Let takeoff plank fade naturally and
        // materialize ONE landing plank right at the destination just before touchdown (~175ms lead).
        const leapProg = Math.min(1, (now - state.hunt.startAt) / Math.max(1, state.hunt.durMs));
        if (leapProg >= 0.58) {
          const landX = hooks.getClampX(state.hunt.toX);
          let landPlank = null;
          for (const p of state.shelfPlanks) {
            if (Math.abs(p.y - y) > 12) continue;
            if (Math.abs(p.x - landX) <= p.w * 0.48) {
              landPlank = p;
              break;
            }
          }
          if (!landPlank) {
            spawnShelfPlank(state, landX, y, baseW, now, false, hooks);
          } else {
            landPlank.fading = false;
            landPlank.lastTouchedAt = now;
            landPlank.targetW = baseW;
          }
        }
      } else if (walking) {
        // Flush edge-to-edge stepping boards: ZERO air gap under paws, ZERO overlapping brackets,
        // and brisk behind-cat fade so sprinting only shows ~2 solid boards + 1 fading behind.
        const plankW = isRun ? 74 * s : 64 * s;

        let underPlank = null;
        let bestDist = Infinity;
        for (const p of state.shelfPlanks) {
          if (Math.abs(p.y - y) > 12) continue;
          const d = Math.abs(p.x - state.x);
          if (d <= p.w * 0.52 && d < bestDist) {
            bestDist = d;
            underPlank = p;
          }
        }
        if (!underPlank) {
          const spawnX = hooks.getClampX(state.x + state.facing * plankW * 0.14);
          underPlank = spawnShelfPlank(state, spawnX, y, plankW, now, false, hooks);
        } else {
          underPlank.fading = false;
          underPlank.lastTouchedAt = now;
          underPlank.forFish = false;
        }

        // Trigger ONE flush board ahead right before front paws near the seam
        const forwardProgress = (state.x - underPlank.x) * state.facing;
        const triggerOffset = underPlank.w * (isRun ? -0.06 : 0.04);
        if (forwardProgress >= triggerOffset) {
          const seamX = underPlank.x + state.facing * (underPlank.w * 0.5 + 3 * s);
          const nextCenterX = hooks.getClampX(underPlank.x + state.facing * (underPlank.w * 0.5 + plankW * 0.5 - 1));
          if (Math.abs(nextCenterX - underPlank.x) >= underPlank.w * 0.55) {
            let seamCovered = false;
            for (const p of state.shelfPlanks) {
              if (p.id === underPlank.id || Math.abs(p.y - y) > 12) continue;
              if (Math.abs(p.x - seamX) <= p.w * 0.52) {
                p.fading = false;
                p.lastTouchedAt = now;
                seamCovered = true;
                break;
              }
            }
            if (!seamCovered) {
              // Retire any standalone mini fish plank that this new full flush plank overlaps so brackets never double up
              const newL = nextCenterX - plankW * 0.5;
              const newR = nextCenterX + plankW * 0.5;
              state.shelfPlanks = state.shelfPlanks.filter((p) => {
                if (!p.forFish || p.id === underPlank.id) return true;
                return (p.x + p.w * 0.5) < newL - 2 || (p.x - p.w * 0.5) > newR + 2;
              });
              spawnShelfPlank(state, nextCenterX, y, plankW, now, false, hooks);
            }
          }
        }
      } else {
        // Calm idle/sitting/eating/sleeping on shelf: single centered plank under cat (+ optional lantern)
        let underPlank = null;
        let bestDist = Infinity;
        for (const p of state.shelfPlanks) {
          if (Math.abs(p.y - y) > 12) continue;
          const d = Math.abs(p.x - state.x);
          if (d <= p.w * 0.52 && d < bestDist) {
            bestDist = d;
            underPlank = p;
          }
        }
        if (!underPlank) {
          underPlank = spawnShelfPlank(state, catAnchorX, y, catDesiredW, now, false, hooks);
        } else {
          underPlank.fading = false;
          underPlank.lastTouchedAt = now;
          underPlank.targetW = catDesiredW;
          underPlank.x += (catAnchorX - underPlank.x) * Math.min(1, dtSec * 7.5);
        }
      }

      // If a fish treat is active on shelfY, give it a cozy mini stepping plank too so it never floats on air!
      if (state.fish && state.fish.landed) {
        let fishCovered = false;
        for (const p of state.shelfPlanks) {
          if (Math.abs(p.y - y) > 12) continue;
          if (Math.abs(p.x - state.fish.x) <= p.w * 0.46) {
            p.fading = false;
            p.lastTouchedAt = now;
            fishCovered = true;
            break;
          }
        }
        if (!fishCovered) {
          const fp = spawnShelfPlank(state, state.fish.x, y, 42 * s, now, false, hooks);
          fp.forFish = true;
        }
      }
    }

    // Animate rise-in, width easing, graceful linger, and natural sink+fade-out for all planks
    const alive = [];
    const walkingNow = onShelf && (state.act === 'walk' || state.act === 'run');
    const isRunNow = onShelf && state.act === 'run';
    for (const p of state.shelfPlanks) {
      const isBehindCat = walkingNow && ((state.x - p.x) * state.facing > p.w * 0.5);
      const graceMs = !onShelf
        ? (emergingToShelf ? 320 : 40)
        : (isBehindCat ? (isRunNow ? 55 : 120) : (state.act === 'hunt_leap' ? 140 : 250));
      if (!p.fading && ((!onShelf && !emergingToShelf) || (now - p.lastTouchedAt) > graceMs)) {
        p.fading = true;
        p.fadeStartAt = now;
        p.fadeStartAlpha = p.alpha;
        if (!p.moteSpawned && hooks.spawnParticle) {
          p.moteSpawned = true;
          for (let i = 0; i < 2; i++) {
            hooks.spawnParticle('dust', p.x + (Math.random() - 0.5) * p.w * 0.65, p.y + 4, {
              vx: (Math.random() - 0.5) * 14,
              vy: 8 + Math.random() * 14,
              life: 440,
              color: 'rgba(235, 198, 134, 0.62)',
            });
          }
        }
      }

      p.w += (p.targetW - p.w) * Math.min(1, dtSec * 8.5);

      if (p.fading) {
        const fadeDur = isRunNow ? 220 : 320;
        const ft = Math.min(1, (now - p.fadeStartAt) / fadeDur);
        const ease = ft * ft * (3 - 2 * ft);
        p.alpha = Math.max(0, (p.fadeStartAlpha ?? 1) * (1 - ease));
        p.offsetY = ease * 7.5 * s;
        if (ft < 1 && p.alpha > 0.015) alive.push(p);
      } else {
        const rt = Math.min(1, (now - p.bornAt) / 165);
        const easeOut = 1 - Math.pow(1 - rt, 3);
        p.alpha = Math.min(1, Math.max(p.alpha, easeOut));
        p.offsetY = (1 - easeOut) * 6 * s;
        alive.push(p);
      }
    }
    state.shelfPlanks = alive;
  }

  const api = {
    spawnShelfPlank,
    stepDynamicShelfPlanks,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.StationShelfPlanks = api;
})(typeof window !== 'undefined' ? window : globalThis);
