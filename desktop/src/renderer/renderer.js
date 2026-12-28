(function attachStationRenderer(globalScope) {
  'use strict';

  const CAT_W = 112;
  const CAT_H = 88;
  const LEDGE_Y = 72;

  function createRenderer(deps) {
    const {
      ctx,
      state,
      getSprites,
      getMeta,
      getDisplay,
      getSettings,
      getScale,
      getCatHitBox,
      getAlertBubbleBox,
      getMouthAnchor,
      isSidePeeking,
      isGroovingNow,
      isUsingNativeCarrySprite,
    } = deps;

    function getEffectiveAlpha() {
      return state.visibleAlpha * (state.ghostAlphaMul ?? 1);
    }

    function drawSprite(key, cx, baseY, scale, flipRight = false, rot = 0) {
      const im = getSprites()[key];
      if (!im || !im.complete || !im.naturalWidth) return;
      const w = CAT_W * scale;
      const h = CAT_H * scale;
      const footOffsetY = LEDGE_Y * scale;

      ctx.save();
      ctx.translate(Math.round(cx), Math.round(baseY));
      if (rot) ctx.rotate(rot);
      ctx.scale((flipRight ? -1 : 1) * state.scaleX, state.scaleY);
      ctx.drawImage(im, -w / 2, -footOffsetY, w, h);
      ctx.restore();
    }

    function getActiveCarryKind() {
      return String(state.carryAnim?.fileKind || state.carried.kind || 'default');
    }

    function drawNativeCarryPose(poseType, frameIdx, cx, baseY, scale, flipRight = false) {
      const sprites = getSprites();
      const fk = getActiveCarryKind();
      const kindKey = poseType === 'hold'
        ? `carry_${fk}_hold_0`
        : poseType === 'bite'
          ? `carry_${fk}_bite_0`
          : `carry_${fk}_walk_${frameIdx}`;
      const fallbackKey = poseType === 'hold'
        ? 'carry_hold_0'
        : poseType === 'bite'
          ? 'carry_bite_0'
          : `carry_walk_${frameIdx}`;
      drawSprite(sprites[kindKey] ? kindKey : fallbackKey, cx, baseY, scale, flipRight);
    }

    function drawSidePeekCat(now) {
      const sprites = getSprites();
      const meta = getMeta();
      const display = getDisplay();
      const s = getScale();
      const w = CAT_W * s;
      const h = CAT_H * s;
      const isLeft = state.surface === 'peek_left';
      const ringing = state.act === 'peek_ring' || state.peekLeanProgress > 0.14;

      let im;
      let slideOutPx = 0;
      if (ringing && sprites.peek_ring_0) {
        const rFrames = meta.peekRingFrames || 4;
        const rIdx = Math.floor(state.bellPhase * 0.72) % rFrames;
        im = sprites[`peek_ring_${rIdx}`] || sprites.peek_ring_0;
        const p = Math.max(0, Math.min(1, state.peekLeanProgress));
        const easeOut = 1 - Math.pow(1 - p, 3);
        slideOutPx = Math.round((1 - easeOut) * 20 * s);
      } else {
        const idx = (Math.floor(now / 2600) % 5 === 4) ? 1 : 0;
        const showCarryPeek = isUsingNativeCarrySprite() && Boolean(sprites.peek_carry_0);
        if (showCarryPeek) {
          const fk = getActiveCarryKind();
          im = sprites[`peek_carry_${fk}_${idx}`] || sprites[`peek_carry_${idx}`] || sprites.peek_carry_0;
        } else {
          im = sprites[`peek_${idx}`] || sprites.peek_0;
        }
      }
      if (!im || !im.complete) return;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha();
      if (isLeft) {
        ctx.translate(Math.round(display.workLeft - slideOutPx), Math.round(state.peekY));
        ctx.scale(-1, 1);
        ctx.drawImage(im, -w, -h / 2, w, h);
      } else {
        ctx.translate(Math.round(display.workRight + slideOutPx), Math.round(state.peekY));
        ctx.drawImage(im, -w, -h / 2, w, h);
      }
      ctx.restore();
    }

    function drawOneWoodenPlank(cx, baseY, shelfW, alpha, offsetY) {
      if (alpha <= 0.015) return;
      const s = getScale();
      const px = (x, y, w, h, col) => {
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
      };

      const topY = baseY - 2 * s + offsetY;
      const leftX = cx - shelfW / 2;
      const plankH = 6.2 * s;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha() * alpha;

      // Soft warm ambient glow underneath at night / when lantern is lit
      const glowStrength = Math.max(state.nightFactor * 0.26, state.nightLanternAlpha * 0.40);
      if (glowStrength > 0.03) {
        const gr = shelfW * 0.58;
        const g = ctx.createRadialGradient(cx, topY + plankH, 2, cx, topY + plankH + 4 * s, gr);
        g.addColorStop(0, `rgba(255, 198, 108, ${(glowStrength * 0.52).toFixed(3)})`);
        g.addColorStop(1, 'rgba(240, 152, 68, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - gr, topY - 4 * s, gr * 2, gr * 0.85);
      }

      // Drop shadow beneath the wooden plank
      px(leftX + 3 * s, topY + plankH + 1 * s, shelfW - 6 * s, 2.4 * s, 'rgba(10, 8, 14, 0.30)');

      // Two compact vintage brass L-brackets under left & right ends
      const brOff = Math.min(9 * s, shelfW * 0.16);
      const brW = 3.8 * s;
      const brH = 6 * s;
      for (const bx of [leftX + brOff, leftX + shelfW - brOff - brW]) {
        px(bx - 1, topY + plankH, brW + 2, brH + 1, '#1b151c');
        px(bx, topY + plankH, brW, brH, '#8c6030');
        px(bx + 1, topY + plankH + 1, Math.max(1, brW - 2), Math.max(1, brH - 2), '#c89248');
        px(bx + 1, topY + plankH + 1, Math.max(1, brW * 0.45), Math.max(1, 1.4 * s), '#f4d388');
      }

      // Outer dark pixel ink border around wooden plank
      px(leftX - 1.5, topY - 1.5, shelfW + 3, plankH + 3, '#1a141c');
      // Main dark mahogany wood body
      px(leftX, topY, shelfW, plankH, '#4a3124');
      // Top bevel lit edge (warms slightly at night / lantern)
      const topHi = (state.nightFactor > 0.3 || state.nightLanternAlpha > 0.2) ? '#8f6544' : '#73513a';
      px(leftX + 1, topY, shelfW - 2, 1.7 * s, topHi);
      // Lower shadow underside of plank
      px(leftX, topY + plankH - 1.7 * s, shelfW, 1.7 * s, '#2e1d17');
      // Subtle pixel wood-grain & corner brass rivets
      if (shelfW >= 46 * s) {
        px(leftX + 9 * s, topY + 2.7 * s, Math.min(14 * s, shelfW * 0.22), 1 * s, '#5b3d2d');
        px(leftX + shelfW - 20 * s, topY + 3.3 * s, Math.min(12 * s, shelfW * 0.18), 1 * s, '#3b251c');
      }
      px(leftX + 3.2 * s, topY + 2.3 * s, 1.7 * s, 1.7 * s, '#dfaf5e');
      px(leftX + shelfW - 4.9 * s, topY + 2.3 * s, 1.7 * s, 1.7 * s, '#dfaf5e');

      ctx.restore();
    }

    function drawFloatingShelf() {
      const planks = state.shelfPlanks;
      if (!Array.isArray(planks) || !planks.length) return;
      // Draw fading trailing planks behind active planks so transitions layer cleanly without harsh seams
      for (const p of planks) {
        if (p.fading) drawOneWoodenPlank(p.x, p.y, p.w, p.alpha, p.offsetY);
      }
      for (const p of planks) {
        if (!p.fading) drawOneWoodenPlank(p.x, p.y, p.w, p.alpha, p.offsetY);
      }
    }

    function drawOnDemandNightLantern(now) {
      if (state.nightLanternAlpha <= 0.02 || isSidePeeking()) return;
      const sprites = getSprites();
      const meta = getMeta();
      const s = getScale();
      const lanX = state.x + (state.facing > 0 ? -42 : 42) * s;
      const lanY = state.y;
      const fIdx = Math.floor(state.lanternPhase) % 6;
      const im = sprites[`lantern_${fIdx}`] || sprites.lantern_0;
      if (!im || !im.complete) return;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha() * state.nightLanternAlpha;
      const glowR = (42 + Math.sin(now * 0.004) * 3) * s;
      const g = ctx.createRadialGradient(lanX, lanY - 19 * s, 2, lanX, lanY - 19 * s, glowR);
      g.addColorStop(0, 'rgba(255, 206, 118, 0.42)');
      g.addColorStop(0.5, 'rgba(240, 152, 68, 0.16)');
      g.addColorStop(1, 'rgba(240, 152, 68, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(lanX - glowR, lanY - 19 * s - glowR, glowR * 2, glowR * 2);

      const lw = (meta.lanW || 19) * s;
      const lh = (meta.lanH || 38) * s;
      ctx.drawImage(im, Math.round(lanX - lw / 2), Math.round(lanY - lh), lw, lh);
      ctx.restore();
    }

    function drawCat(now) {
      if (isSidePeeking()) {
        drawSidePeekCat(now);
        return;
      }

      const sprites = getSprites();
      const meta = getMeta();
      const s = getScale();
      const flip = state.facing > 0;
      const grooving = isGroovingNow();

      if (state.surface !== 'air') {
        const airLift = state.act === 'hunt_leap' ? (state.hunt?.airY || 0) : 0;
        const airScale = Math.max(0.32, 1 - airLift / (95 * s));
        ctx.save();
        ctx.globalAlpha = getEffectiveAlpha() * 0.34 * airScale;
        ctx.fillStyle = '#0e0b12';
        ctx.beginPath();
        ctx.ellipse(state.x, state.y - 1, 20 * s * airScale, 3.5 * s * airScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha();

      if (state.act === 'scruff') {
        const idx = Math.floor(now / 260) % 2;
        drawSprite(`scruff_${idx}`, state.x, state.y, s, flip, state.scruffSwing);
      } else if (state.act === 'perch') {
        const idx = (Math.floor(now / 2200) % 4 === 3) ? 1 : 0;
        const bobY = (grooving && now < state.musicBeatUntil) ? 1 : 0;
        drawSprite(`perch_${idx}`, state.x, state.y + bobY, s, flip);
      } else if (state.act === 'jump') {
        drawSprite('jump_0', state.x, state.y, s, flip);
      } else if (state.act === 'fall') {
        drawSprite('fall_0', state.x, state.y, s, flip);
      } else if (state.act === 'walk') {
        if (isUsingNativeCarrySprite()) {
          const idx = Math.floor(state.walkPhase) % (meta.carryWalkFrames || 4);
          drawNativeCarryPose('walk', idx, state.x, state.y, s, flip);
        } else {
          const idx = Math.floor(state.walkPhase) % (meta.walkFrames || 4);
          drawSprite(`walk_${idx}`, state.x, state.y, s, flip);
        }
      } else if (state.act === 'run') {
        if (isUsingNativeCarrySprite()) {
          const idx = Math.floor(state.runPhase * 0.72) % (meta.carryWalkFrames || 4);
          drawNativeCarryPose('walk', idx, state.x, state.y, s, flip);
        } else {
          const idx = Math.floor(state.runPhase) % (meta.runFrames || 8);
          drawSprite(`run_${idx}`, state.x, state.y, s, flip);
        }
      } else if (state.act === 'sleep') {
        const tIdx = Math.floor(state.tailPhase * 0.8) % 6;
        drawSprite(`sleep_tail_${tIdx}`, state.x, state.y, s, flip);
        drawSprite('sleep_body', state.x, state.y, s, flip);
      } else if (state.act === 'ring') {
        const bIdx = Math.floor(state.bellPhase) % 8;
        drawSprite(`bell_body_${bIdx}`, state.x, state.y, s, flip);
        drawSprite('bell_head', state.x, state.y, s, flip);
      } else if (state.act === 'nuzzle') {
        const idx = Math.floor(state.nuzzlePhase) % 4;
        drawSprite(`nuzzle_${idx}`, state.x, state.y, s, flip);
      } else if (state.act === 'eat') {
        const idx = Math.floor(now / 190) % 4;
        drawSprite(`eat_${idx}`, state.x, state.y, s, flip);
      } else if (state.act === 'stretch') {
        const idx = Math.min(3, Math.floor(((state.actUntil - now) < 600 ? 3 : ((now / 360) % 4))));
        drawSprite(`stretch_${idx}`, state.x, state.y, s, flip);
      } else if (state.act === 'groom') {
        const seq = ['groom_l0', 'groom_l1', 'groom_l2', 'groom_l_mid', 'groom_pause', 'groom_r0', 'groom_r1', 'groom_r2'];
        drawSprite(seq[Math.floor(state.groomPhase) % seq.length], state.x, state.y, s, flip);
      } else if (state.act === 'hunt_crouch') {
        drawSprite('hunt_crouch', state.x, state.y + Math.sin(now * 0.0075) * 0.75 * s, s, flip);
      } else if (state.act === 'hunt_wiggle') {
        drawSprite(`hunt_wiggle_${Math.floor(now / 110) % 4}`, state.x, state.y, s, flip);
      } else if (state.act === 'hunt_leap') {
        drawSprite('hunt_leap', state.x, state.y - (state.hunt?.airY || 0), s, flip, state.hunt?.tiltRad || 0);
      } else if (state.act === 'hunt_catch') {
        drawSprite('hunt_catch', state.x, state.y, s, flip);
        if (state.hunt?.caught && state.hunt?.trapped) {
          const fx = state.x + state.facing * 16 * s;
          const fy = state.y - 4 * s;
          const p = 0.65 + 0.35 * Math.sin(now * 0.022);
          const r = 11 * s * p;
          const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, r);
          g.addColorStop(0, 'rgba(255, 250, 178, 0.92)');
          g.addColorStop(0.55, 'rgba(240, 184, 68, 0.42)');
          g.addColorStop(1, 'rgba(240, 184, 68, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(fx - r, fy - r, r * 2, r * 2);
          ctx.fillStyle = '#FFFCE0';
          ctx.fillRect(Math.round(fx - s), Math.round(fy - s), Math.max(2, Math.round(2 * s)), Math.max(2, Math.round(2 * s)));
        } else if (state.hunt && !state.hunt.caught) {
          drawConfusedQuestion(now, state.x + state.facing * 8 * s, state.y - 52 * s, s);
        }
      } else if (state.carryAnim && state.carryAnim.kind === 'catch') {
        const t = Math.min(1, (now - state.carryAnim.startAt) / Math.max(1, state.carryAnim.durMs));
        if (t < 0.44) {
          const tIdx = Math.floor(state.tailPhase) % 10;
          drawSprite(`tail_${tIdx}`, state.x, state.y, s, flip);
          drawSprite('idle_torso', state.x, state.y, s, flip);
          drawSprite('idle_head_look_u', state.x, state.y, s, flip);
        } else if (t < 0.72 && sprites.carry_bite_0) {
          drawNativeCarryPose('bite', 0, state.x, state.y, s, flip);
        } else if (sprites.carry_hold_0) {
          drawNativeCarryPose('hold', 0, state.x, state.y, s, flip);
        }
      } else if (state.carryAnim && state.carryAnim.kind === 'tug' && sprites.carry_bite_0) {
        drawNativeCarryPose('bite', 0, state.x, state.y, s, flip);
      } else if (state.carryAnim && state.carryAnim.kind === 'quick_action') {
        const tIdx = Math.floor(state.tailPhase) % 10;
        drawSprite(`tail_${tIdx}`, state.x, state.y, s, flip);
        drawSprite('idle_torso', state.x, state.y, s, flip);
        drawSprite('happy_head', state.x, state.y, s, flip);
      } else if (state.carryAnim && state.carryAnim.kind === 'drop_off') {
        const t = Math.min(1, (now - state.carryAnim.startAt) / state.carryAnim.durMs);
        if (t < 0.45) {
          drawSprite('eat_1', state.x, state.y, s, flip);
        } else {
          const tIdx = Math.floor(state.tailPhase) % 10;
          drawSprite(`tail_${tIdx}`, state.x, state.y, s, flip);
          drawSprite('idle_torso', state.x, state.y, s, flip);
          drawSprite('idle_head_open', state.x, state.y, s, flip);
        }
      } else if (state.carryAnim && state.carryAnim.kind === 'release') {
        const tIdx = Math.floor(state.tailPhase) % 10;
        drawSprite(`tail_${tIdx}`, state.x, state.y, s, flip);
        drawSprite('idle_torso', state.x, state.y, s, flip);
        drawSprite('happy_head', state.x, state.y, s, flip);
      } else if (state.carried.count > 0 && state.act === 'sit' && sprites.carry_hold_0) {
        const pose = (state.carryHover && sprites.carry_bite_0) ? 'bite' : 'hold';
        drawNativeCarryPose(pose, 0, state.x, state.y, s, flip);
      } else if (grooving && sprites.music_0 && sprites.music_1) {
        const mIdx = now < state.musicBeatUntil ? 1 : (Math.floor(now / 650) % 2);
        drawSprite(`music_${mIdx}`, state.x, state.y, s, flip);
      } else {
        const tIdx = Math.floor(state.tailPhase) % 10;
        drawSprite(`tail_${tIdx}`, state.x, state.y, s, flip);
        drawSprite('idle_torso', state.x, state.y, s, flip);

        let headKey = 'idle_head_open';
        if (state.fileDragHover || state.dragApproaching || state.holdingFish) headKey = 'idle_head_look_u';
        else if (now < state.celebrateUntil) headKey = 'happy_head';
        else if (state.blinkState === 'closed') headKey = 'idle_head_closed';
        else if (state.blinkState === 'half') headKey = 'idle_head_half';
        else if (Math.hypot(state.cursorX - state.x, state.cursorY - (state.y - 40)) < 260) {
          const dx = state.cursorX - state.x;
          const dy = state.cursorY - (state.y - 40);
          if (dy < -75) headKey = 'idle_head_look_u';
          else if ((flip ? -dx : dx) < -36) headKey = 'idle_head_look_l';
          else if ((flip ? -dx : dx) > 36) headKey = 'idle_head_look_r';
        } else if (state.remoteRunning && Math.floor(now / 1400) % 3 === 0) {
          headKey = 'idle_head_ear';
        }
        drawSprite(headKey, state.x, state.y, s, flip);
      }

      ctx.restore();
    }

    function drawConfusedQuestion(now, cx, cy, s) {
      const bob = Math.sin(now * 0.01) * 2.0 * s;
      const ps = Math.max(1.5, s * 1.15);
      const qx = cx;
      const qy = cy + bob;
      const px = (x, y, w, h, col) => {
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(qx + x * ps), Math.round(qy + y * ps), Math.max(1, Math.round(w * ps)), Math.max(1, Math.round(h * ps)));
      };
      px(-3, 0, 7, 1, '#161116');
      px(-4, 1, 9, 8, '#161116');
      px(-3, 9, 7, 1, '#161116');
      px(-3, 1, 7, 8, '#F6ECD8');
      px(-1, 2, 3, 1, '#2E2328');
      px(1, 3, 1, 2, '#2E2328');
      px(0, 4, 1, 2, '#2E2328');
      px(0, 7, 1, 1, '#2E2328');
    }

    function drawAlertBubble(now) {
      const ab = getAlertBubbleBox();
      if (!ab || !state.alert) return;
      const bob = Math.sin(now * 0.0065) * 3;
      const x = ab.left;
      const y = Math.round(ab.top + bob);
      const w = ab.width;
      const h = ab.height;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha();

      if (state.alert.badge === 'file') {
        ctx.fillStyle = 'rgba(26, 23, 31, 0.94)';
        ctx.strokeStyle = '#d9a962';
        ctx.lineWidth = 1.5;
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = '#f5e8cf';
        ctx.font = '12px "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.alert.title || '已处理', Math.round(x + w / 2), Math.round(y + h / 2 + 0.5));
        ctx.restore();
        return;
      }

      const isChoiceAlert = state.alert.badge === 'choice';
      const isApproval = state.alert.kind === 'approval';
      const bubbleBorder = isChoiceAlert ? '#e58b4c' : (isApproval ? '#d9534f' : '#c9934c');
      ctx.fillStyle = isChoiceAlert ? '#fff4e2' : (isApproval ? '#fff0dd' : '#fff8e8');
      ctx.strokeStyle = bubbleBorder;
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = bubbleBorder;
      ctx.fillRect(Math.round(x + w / 2 - 3), y + h, 6, 4);

      const cx = Math.round(x + w / 2);
      const cy = Math.round(y + h / 2);

      if (state.alert.badge === 'choice') {
        // Warm amber-coral pixel `?` icon for multiple-choice / ask_question prompts!
        ctx.fillStyle = '#cf5a26';
        ctx.fillRect(cx - 5, cy - 8, 10, 3);
        ctx.fillRect(cx + 2, cy - 5, 3, 4);
        ctx.fillRect(cx - 2, cy - 2, 7, 3);
        ctx.fillRect(cx - 2, cy + 1, 3, 3);
        ctx.fillRect(cx - 2, cy + 6, 3, 3);
      } else if (state.alert.badge === 'alert') {
        ctx.fillStyle = '#cf3c3a';
        ctx.fillRect(cx - 2, cy - 8, 4, 10);
        ctx.fillRect(cx - 2, cy + 5, 4, 4);
      } else if (state.alert.badge === 'coffee') {
        ctx.fillStyle = '#6f4c32';
        ctx.fillRect(cx - 6, cy - 1, 12, 8);
        ctx.fillStyle = '#c89b6e';
        ctx.fillRect(cx + 6, cy + 1, 3, 4);
        ctx.fillStyle = '#b9a896';
        ctx.fillRect(cx - 3, cy - 6, 2, 4);
        ctx.fillRect(cx + 2, cy - 7, 2, 5);
      } else if (state.alert.badge === 'timer') {
        // Vintage station pocket-watch clock icon
        ctx.fillStyle = '#c98e3a';
        ctx.fillRect(cx - 3, cy - 9, 6, 2);
        ctx.fillRect(cx - 1, cy - 11, 2, 2);
        ctx.strokeStyle = '#6d4c2c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy + 1, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#fff9ee';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#cf3c3a';
        ctx.fillRect(cx - 1, cy - 4, 2, 5);
        ctx.fillStyle = '#3b2416';
        ctx.fillRect(cx, cy, 4, 2);
      } else {
        ctx.strokeStyle = '#6d4c2c';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - 9, cy - 6, 18, 12);
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy - 6);
        ctx.lineTo(cx, cy + 1);
        ctx.lineTo(cx + 9, cy - 6);
        ctx.stroke();
        ctx.fillStyle = '#e06652';
        ctx.fillRect(cx - 2, cy - 1, 4, 4);
      }

      // Context-aware summary capsule: always visible for waiting-user/timer alerts, or on hover for task completion!
      if (state.alert.preview && (state.hovered || state.alertHovered || state.alert.badge === 'timer' || state.alert.kind === 'approval')) {
        const display = getDisplay();
        const text = String(state.alert.preview);
        ctx.font = '600 11.5px "Microsoft YaHei UI", sans-serif';
        const tw = Math.min(236, Math.max(76, Math.ceil(ctx.measureText(text).width) + 20));
        const th = 24;
        const px = Math.max(display.workLeft + 8, Math.min(display.workRight - tw - 8, Math.round(cx - tw / 2)));
        const py = Math.max(display.workTop + 6, y - th - 7);
        ctx.fillStyle = 'rgba(22, 19, 28, 0.94)';
        ctx.strokeStyle = state.alert.badge === 'choice' ? '#e58b4c' : (state.alert.kind === 'approval' ? '#e36b67' : '#e6b86a');
        ctx.lineWidth = 1.5;
        ctx.fillRect(px, py, tw, th);
        ctx.strokeRect(px, py, tw, th);
        ctx.fillStyle = '#fff3d8';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, Math.round(px + tw / 2), Math.round(py + th / 2 + 0.5), tw - 12);
      }
      ctx.restore();
    }

    function drawFishProp() {
      const im = getSprites().fish_treat;
      if (!im || !im.complete) return;
      const meta = getMeta();
      const s = getScale();
      const w = (meta.fishW || 20) * s;
      const h = (meta.fishH || 9) * s;

      if (state.fish) {
        ctx.save();
        ctx.globalAlpha = getEffectiveAlpha();
        ctx.drawImage(im, Math.round(state.fish.x - w / 2), Math.round(state.fish.y - h / 2), w, h);
        ctx.restore();
      }
    }

    function drawCursorFish(now) {
      if (!state.holdingFish || state.cursorX < -1000) return;
      const im = getSprites().fish_treat;
      if (!im || !im.complete) return;
      const meta = getMeta();
      const s = getScale();
      const w = (meta.fishW || 20) * s;
      const h = (meta.fishH || 9) * s;
      const fx = state.cursorX + 6;
      const fy = state.cursorY + 10 + Math.sin(now * 0.0075) * 2;
      const tilt = Math.sin(now * 0.0065) * 0.14;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha();
      const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, 20 * (s / 1.5));
      g.addColorStop(0, 'rgba(255, 224, 140, 0.42)');
      g.addColorStop(1, 'rgba(255, 198, 92, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(fx - 26, fy - 26, 52, 52);

      ctx.translate(Math.round(fx), Math.round(fy));
      ctx.rotate(tilt);
      ctx.drawImage(im, Math.round(-w / 2), Math.round(-h / 2), w, h);
      ctx.restore();
    }

    function drawFirefliesAndParticles(now) {
      if (state.nightFactor > 0.05 && !isSidePeeking()) {
        for (const ff of state.ambientFireflies) {
          const fx = state.x + ff.ox * getScale() + Math.sin(now * 0.0014 * ff.spd + ff.ph) * 18;
          const fy = state.y + ff.oy * getScale() + Math.cos(now * 0.0019 * ff.spd + ff.ph) * 10;
          const a = state.visibleAlpha * state.nightFactor * (0.45 + 0.45 * Math.sin(now * 0.004 + ff.ph));
          const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, 12);
          g.addColorStop(0, `rgba(255, 244, 170, ${a.toFixed(3)})`);
          g.addColorStop(1, 'rgba(255, 210, 110, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(fx - 12, fy - 12, 24, 24);
        }
      }

      if (state.fireflyActive && !state.hunt?.trapped && state.cursorX > -1000) {
        const fx = state.cursorX;
        const fy = state.cursorY;
        const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, 18);
        g.addColorStop(0, 'rgba(255, 248, 185, 0.95)');
        g.addColorStop(0.45, 'rgba(255, 212, 110, 0.42)');
        g.addColorStop(1, 'rgba(255, 190, 80, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(fx - 18, fy - 18, 36, 36);
      }

      const alive = [];
      for (const p of state.particles) {
        const age = now - p.born;
        if (age >= p.life) continue;
        alive.push(p);
        const t = age / p.life;
        const px = p.x + p.vx * (age / 1000);
        const py = p.y + p.vy * (age / 1000);
        const a = state.visibleAlpha * (1 - t);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        if (p.kind === 'heart') {
          ctx.fillRect(Math.round(px - 3), Math.round(py - 2), 2, 2);
          ctx.fillRect(Math.round(px + 1), Math.round(py - 2), 2, 2);
          ctx.fillRect(Math.round(px - 4), Math.round(py), 8, 2);
          ctx.fillRect(Math.round(px - 2), Math.round(py + 2), 4, 2);
          ctx.fillRect(Math.round(px - 1), Math.round(py + 4), 2, 2);
        } else if (p.kind === 'star') {
          ctx.fillRect(Math.round(px - 1), Math.round(py - 4), 2, 8);
          ctx.fillRect(Math.round(px - 4), Math.round(py - 1), 8, 2);
        } else if (p.kind === 'note') {
          ctx.fillRect(Math.round(px), Math.round(py - 5), 2, 7);
          ctx.fillRect(Math.round(px + 2), Math.round(py - 5), 3, 2);
          ctx.fillRect(Math.round(px - 2), Math.round(py + 1), 4, 3);
        } else if (p.kind === 'zzz') {
          ctx.font = 'bold 11px monospace';
          ctx.fillText('z', Math.round(px), Math.round(py));
        } else {
          ctx.fillRect(Math.round(px - 2), Math.round(py - 2), 4, 4);
        }
        ctx.restore();
      }
      state.particles = alive;
    }

    function drawMiniEnvelope(pinX, pinY, angle, scaleMul, alpha, isCut, count, fileKind = 'default') {
      const sprites = getSprites();
      const meta = getMeta();
      const s = getScale() * scaleMul;
      const hasNativeKind = Array.isArray(meta.nativeCarryKinds) && meta.nativeCarryKinds.includes(fileKind);
      const propIm = (hasNativeKind && sprites[`file_prop_${fileKind}`]) || sprites.file_prop_default;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha() * alpha;
      ctx.translate(Math.round(pinX), Math.round(pinY));
      ctx.rotate(angle);

      const pw = Math.round((meta.filePropW || 22) * s);
      const ph = Math.round((meta.filePropH || 18) * s);
      if (propIm && propIm.complete && propIm.naturalWidth) {
        ctx.drawImage(propIm, -Math.round(pw / 2), -Math.round(ph / 2), pw, ph);
      } else {
        const w = Math.round(12 * s);
        const h = Math.round(9 * s);
        ctx.fillStyle = '#3b2416';
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.fillStyle = isCut ? '#f8dcd4' : '#f6e4c4';
        ctx.fillRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2);
      }

      if (count > 1) {
        const bx = Math.round(pw * 0.34);
        const by = Math.round(ph * 0.34);
        ctx.fillStyle = '#c84b42';
        ctx.beginPath();
        ctx.arc(bx, by, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff9ee';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.min(99, count)), bx, by + 0.5);
      }
      ctx.restore();
    }

    function drawCarriedParcel(now) {
      const dir = state.surface === 'peek_left' ? 1 : (state.surface === 'peek_right' ? -1 : state.facing);
      const baseTilt = dir > 0 ? 0.14 : -0.14;

      if (state.carryAnim) {
        const ca = state.carryAnim;
        const fk = ca.fileKind || state.carried.kind || 'default';
        const t = Math.min(1, (now - ca.startAt) / Math.max(1, ca.durMs));
        const m = getMouthAnchor();

        if (ca.kind === 'catch') {
          if (t < 0.44) {
            const p = t / 0.44;
            const ease = 1 - Math.pow(1 - p, 2);
            const px = ca.sx + (m.x - ca.sx) * ease;
            const py = ca.sy + (m.y - ca.sy) * ease - Math.sin(p * Math.PI) * 34;
            drawMiniEnvelope(px, py, (1 - p) * 0.6 + baseTilt, 1.15 - p * 0.15, 1, ca.isCut, ca.count, fk);
          }
          return;
        }
        if (ca.kind === 'quick_action') {
          if (t < 0.62) {
            const p = t / 0.62;
            const ease = 1 - Math.pow(1 - p, 2);
            const px = ca.sx + (m.x - ca.sx) * ease;
            const py = ca.sy + (m.y - ca.sy) * ease - Math.sin(p * Math.PI) * 26;
            drawMiniEnvelope(px, py, p * 0.7, 1.12 - p * 0.3, 1 - p * 0.2, ca.isCut, ca.count, fk);
          }
          return;
        }
        if (ca.kind === 'tug') {
          const s = getScale();
          ctx.save();
          ctx.globalAlpha = state.visibleAlpha * (0.45 + 0.3 * Math.sin(now * 0.015));
          ctx.strokeStyle = '#ffd982';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(m.x, m.y, 10 * s, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          return;
        }
        if (ca.kind === 'release') {
          const ease = 1 - Math.pow(1 - t, 2.2);
          const px = ca.sx + (ca.ex - ca.sx) * ease;
          const py = ca.sy + (ca.ey - ca.sy) * ease - Math.sin(t * Math.PI) * 18;
          drawMiniEnvelope(px, py, baseTilt - dir * t * 0.5, 1 + t * 0.15, Math.max(0, 1 - t * 1.15), ca.isCut, ca.count, fk);
          return;
        }
        if (ca.kind === 'drop_off') {
          const px = ca.sx + (ca.ex - ca.sx) * t;
          const bounce = t < 0.65 ? Math.pow(t / 0.65, 2) : (1 - Math.sin(((t - 0.65) / 0.35) * Math.PI) * 0.25);
          const py = ca.sy + (ca.ey - ca.sy) * bounce;
          drawMiniEnvelope(px, py, t * dir * 0.45, 1 - t * 0.2, Math.max(0, 1 - Math.max(0, t - 0.55) * 2.2), ca.isCut, ca.count, fk);
          return;
        }
      }

      if (!state.carried.count || !isUsingNativeCarrySprite()) return;
      if (state.carried.count > 1) {
        const m = getMouthAnchor();
        const s = getScale();
        const bx = Math.round(m.x + dir * 6 * s);
        const by = Math.round(m.y + 5 * s);
        ctx.save();
        ctx.globalAlpha = getEffectiveAlpha();
        ctx.fillStyle = '#c84b42';
        ctx.beginPath();
        ctx.arc(bx, by, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff9ee';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.min(99, state.carried.count)), bx, by + 0.5);
        ctx.restore();
      }
    }

    function drawFileDropHalo(now) {
      if (!state.fileDragHover || state.dragWheelOpen) return;
      const hb = getCatHitBox();
      const cx = (hb.left + hb.right) / 2;
      const cy = (hb.top + hb.bottom) / 2;
      const r = Math.max(hb.right - hb.left, hb.bottom - hb.top) * 0.64 + Math.sin(now * 0.01) * 3;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 214, 128, 0.88)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    function drawQuickTimerBadge(now) {
      const qt = state.quickTimer;
      if (!qt || !qt.active || !qt.endsAt || state.alert) return;
      const curSet = getSettings ? getSettings() : {};
      const mode = curSet.timerDisplayMode === 'hover' ? 'hover' : 'always';
      if (mode === 'hover' && !state.hovered) return;

      const remainMs = Math.max(0, qt.endsAt - Date.now());
      if (remainMs <= 0 && Date.now() > qt.endsAt + 2000) return;
      const totalSec = Math.ceil(remainMs / 1000);
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      const pad2 = (n) => String(n).padStart(2, '0');
      const timeStr = hrs > 0 ? `${hrs}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
      const showNote = Boolean(qt.label && state.hovered);
      const text = showNote ? `${timeStr} · ${qt.label}` : timeStr;

      const display = getDisplay();
      const s = getScale();
      const hb = getCatHitBox();
      const catCx = (hb.left + hb.right) / 2;
      const onRightHalf = catCx > (display.workLeft + display.workRight) / 2;

      ctx.save();
      ctx.globalAlpha = getEffectiveAlpha();
      ctx.font = '700 11px "Consolas", "Microsoft YaHei UI", monospace';
      const tw = Math.min(200, Math.max(54, Math.ceil(ctx.measureText(text).width) + 22));
      const th = 21;

      let bx;
      let by;
      if (state.surface === 'peek_right') {
        bx = hb.left - tw - 8;
        by = Math.round(state.peekY - th / 2);
      } else if (state.surface === 'peek_left') {
        bx = hb.right + 8;
        by = Math.round(state.peekY - th / 2);
      } else {
        bx = onRightHalf ? (hb.left - tw - 6) : (hb.right + 6);
        by = Math.round(state.y - 44 * s);
      }
      bx = Math.max(display.workLeft + 6, Math.min(display.workRight - tw - 6, Math.round(bx)));
      by = Math.max(display.workTop + 6, Math.min(display.taskbarY - th - 6, Math.round(by)));

      // Dark-cafe crisp pixel pill
      ctx.fillStyle = 'rgba(22, 19, 28, 0.90)';
      ctx.strokeStyle = totalSec <= 10 ? '#e36b67' : 'rgba(235, 184, 110, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(bx, by, tw, th);
      ctx.strokeRect(bx, by, tw, th);

      // Tiny warm clock indicator dot on left
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.008);
      ctx.fillStyle = totalSec <= 10
        ? `rgba(242, 108, 104, ${pulse.toFixed(2)})`
        : `rgba(248, 206, 118, ${pulse.toFixed(2)})`;
      ctx.fillRect(bx + 6, by + 8, 5, 5);

      ctx.fillStyle = '#fff3d8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + 15, by + th / 2 + 0.5, tw - 20);
      ctx.restore();
    }

    function drawFrame(now) {
      ctx.clearRect(0, 0, globalScope.innerWidth, globalScope.innerHeight);
      if (state.visibleAlpha <= 0.01) return;
      drawFileDropHalo(now);
      drawFloatingShelf(now);
      drawOnDemandNightLantern(now);
      drawFishProp();
      drawCat(now);
      drawCarriedParcel(now);
      drawQuickTimerBadge(now);
      drawAlertBubble(now);
      drawFirefliesAndParticles(now);
      drawCursorFish(now);
    }

    return { drawFrame };
  }

  globalScope.StationRenderer = { createRenderer, CAT_W, CAT_H, LEDGE_Y };
})(typeof window !== 'undefined' ? window : globalThis);
