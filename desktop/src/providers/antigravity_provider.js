'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  WAITING_RUN_STATE_RE,
  extractPendingWorkFromSteps,
  detectWaitingUserFromSteps: detectWaitingStepFromActiveRows,
  inspectPlannerStepPayload,
  formatReplyPreview,
} = require('./antigravity_step_parser.cjs');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

function getConversationDirs() {
  const home = os.homedir();
  const dirs = [];
  for (const name of ['antigravity', 'antigravity-ide', 'antigravity-cli']) {
    const p = path.join(home, '.gemini', name, 'conversations');
    if (fs.existsSync(p)) dirs.push(p);
  }
  return dirs;
}

/**
 * Plug-in Provider: Antigravity Background Task, Approval & Quota Monitor (v2.4)
 *
 * Eliminates premature mid-task bell-ringing completely via strict 2-tier verification:
 * 1. Authoritative ConversationService `runState` (`RUN_STATE_RUNNING` -> `RUN_STATE_IDLE`)
 *    synced from station-cafe-cat daemon.mjs, cross-checked against SQLite to ignore cancellations.
 * 2. Read-only SQLite protobuf payload inspector: parses `step_type=15` `step_payload` (`field 20`)
 *    and ONLY treats a turn as finished when `status=3`, `toolCallCount === 0`, AND `replyText.length > 0`
 *    (mid-turn tool-dispatch steps have `toolCallCount > 0, replyText === ''` and will NEVER ring!).
 */
class AntigravityProvider {
  constructor(opts = {}) {
    this.id = 'antigravity';
    this.bus = opts.bus;
    this.conversationDirs = opts.conversationDirs || null;
    this.pollIntervalMs = opts.pollIntervalMs || 1800;
    this.sqliteQuietMs = opts.sqliteQuietMs ?? 3500;
    this.timer = null;
    this.fileSigCache = new Map();
    this.convStates = new Map();       // SQLite fallback per-conversation tracker
    this.lsRunStates = new Map();      // Authoritative LS runState per conversation
    this.lsRunStatesUpdatedAt = 0;
    this.bridgeHint = {
      waitingReview: false,
      waitingReason: '',
      waitingLabel: '',
      waitingPreview: '',
      streaming: false,
      convId: '',
      updatedAt: 0,
    };
    this.lastApprovalNotify = new Map(); // cid|'__bridge__' -> { at, sig }
    this.quotaPrevByGroup = new Map();   // group -> { fiveHour, weekly, lastCelebrateAt: { fiveHour, weekly } }
    this.seeded = false;
  }

  _emitApprovalAlert(cid, info, now = Date.now()) {
    const key = String(cid || '__bridge__').trim() || '__bridge__';
    const reason = info?.reason === 'choice' ? 'choice' : 'approval';
    const title = String(info?.title || (reason === 'choice' ? '等待选择' : '等待确认'));
    const preview = String(info?.preview || title);
    const sig = `${reason}:${info?.stepIdx || ''}:${preview}`;
    const prev = this.lastApprovalNotify.get(key);
    if (prev) {
      const elapsed = now - prev.at;
      if (elapsed < 6000 && prev.sig === sig) return false;
      if (elapsed < 2200) return false;
    }
    this.lastApprovalNotify.set(key, { at: now, sig });
    this.bus?.emitSignal(this.id, 'notify', {
      kind: 'approval',
      badge: reason === 'choice' ? 'choice' : 'alert',
      title,
      preview,
      focusAction: 'antigravity',
      conversationId: String(cid || ''),
    });
    return true;
  }

  start() {
    if (this.timer) return;
    this._scan(true);
    this.timer = setInterval(() => this._scan(false), this.pollIntervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  _findDbByCid(cid) {
    if (!cid) return null;
    const dirs = this.conversationDirs || getConversationDirs();
    for (const dir of dirs) {
      const p = path.join(dir, `${cid}.db`);
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  onBridgePayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    const now = Date.now();
    const prevWaiting = this.bridgeHint.waitingReview;
    const prevBridgePreview = this.bridgeHint.waitingPreview;
    const waitingReason = String(payload.waitingReason || '');
    const waitingLabel = String(payload.waitingLabel || '');
    const waitingPreview = String(payload.waitingPreview || '');
    this.bridgeHint = {
      waitingReview: Boolean(payload.waitingReview),
      waitingReason,
      waitingLabel,
      waitingPreview,
      streaming: Boolean(payload.streaming),
      convId: String(payload.convId || ''),
      updatedAt: now,
    };

    if (this.bridgeHint.waitingReview && (!prevWaiting || (waitingPreview && waitingPreview !== prevBridgePreview))) {
      this._emitApprovalAlert(this.bridgeHint.convId, {
        reason: waitingReason || 'approval',
        title: waitingLabel || (waitingReason === 'choice' ? '等待选择' : '等待确认'),
        preview: waitingPreview || waitingLabel || (waitingReason === 'choice' ? '等待选择选项' : '等待确认操作'),
      }, now);
    }

    // 1. Authoritative ConversationService runStates from Antigravity LanguageServer
    if (Array.isArray(payload.runStates) && payload.runStates.length > 0) {
      const firstSeed = this.lsRunStatesUpdatedAt === 0;
      this.lsRunStatesUpdatedAt = now;
      let anyRunning = false;
      let anyApproval = this.bridgeHint.waitingReview;

      for (const item of payload.runStates) {
        const cid = String(item?.id || '').trim();
        const rs = String(item?.runState || '').trim();
        if (!cid || !rs) continue;
        const isWaitingRs = Boolean(item?.waitingForUser || WAITING_RUN_STATE_RE.test(rs));
        const isRunning = rs === 'RUN_STATE_RUNNING';
        if (isRunning) anyRunning = true;
        if (isWaitingRs) anyApproval = true;

        const prev = this.lsRunStates.get(cid);
        if (!prev || firstSeed) {
          this.lsRunStates.set(cid, {
            runState: rs,
            waitingForUser: isWaitingRs,
            runningSince: isRunning ? now : 0,
            lastDoneAt: 0,
          });
          continue;
        }

        const wasWaitingRs = Boolean(prev.waitingForUser);
        if (isWaitingRs && !wasWaitingRs) {
          let waitMeta = { reason: 'approval', title: '等待确认', preview: '等待确认操作', stepIdx: 0 };
          const dbPath = this._findDbByCid(cid);
          if (dbPath) {
            const st = this._inspectDb(dbPath, now);
            if (st?.waitingApproval) {
              waitMeta = {
                reason: st.waitingReason || 'approval',
                title: st.waitingTitle || '等待确认',
                preview: st.waitingPreview || st.waitingTitle || '等待确认操作',
                stepIdx: st.waitingStepIdx || 0,
              };
            }
          }
          this._emitApprovalAlert(cid, waitMeta, now);
        }

        const wasRunning = prev.runState === 'RUN_STATE_RUNNING';
        if (wasRunning && rs === 'RUN_STATE_IDLE') {
          const ranMs = prev.runningSince > 0 ? (now - prev.runningSince) : 0;
          // Cross-check SQLite so cancelled turns, mid-turn pauses, or open background tasks/subagents NEVER trigger a false bell
          let okToRing = true;
          let waitingOnPendingWork = false;
          let replyPreview = '';
          const dbPath = this._findDbByCid(cid);
          if (dbPath) {
            const st = this._inspectDb(dbPath, now);
            if (st) {
              replyPreview = st.replyPreview || '';
              if (st.waitingApproval) {
                okToRing = false;
                anyApproval = true;
                this._emitApprovalAlert(cid, {
                  reason: st.waitingReason,
                  title: st.waitingTitle,
                  preview: st.waitingPreview,
                  stepIdx: st.waitingStepIdx,
                }, now);
              } else if (st.hasPendingWork) {
                okToRing = false;
                waitingOnPendingWork = true;
              } else if (st.isCancelled || st.running || (st.hasPayload && !st.isFinalReply)) {
                okToRing = false;
              }
            }
          }
          if (okToRing && ranMs >= 1500 && !this.bridgeHint.waitingReview && (now - prev.lastDoneAt) > 6000) {
            prev.lastDoneAt = now;
            this.bus?.emitSignal(this.id, 'notify', {
              kind: 'done',
              badge: 'envelope',
              title: '任务完成',
              preview: replyPreview,
              focusAction: 'antigravity',
              conversationId: cid,
            });
          }
          // Preserve turn start time when paused on pending background tasks/subagents so final wrap-up rings reliably
          if (!waitingOnPendingWork) prev.runningSince = 0;
        } else if (!wasRunning && isRunning) {
          if (!prev.runningSince) prev.runningSince = now;
        } else if (rs === 'RUN_STATE_CANCELLING') {
          prev.runningSince = 0;
        }
        prev.runState = rs;
        prev.waitingForUser = isWaitingRs;
      }

      // Include any SQLite-detected waiting state across active conversations so remoteApproval stays synced
      for (const cs of this.convStates.values()) {
        if (cs.waitingApproval) anyApproval = true;
      }

      this.bus?.emitSignal(this.id, 'activity', {
        running: anyRunning || this.bridgeHint.streaming,
        waitingApproval: anyApproval,
      });
    }

    // 2. Track quota reset celebrations forwarded from daemon.mjs (strictly per-group + resetAtMs rollover!)
    if (payload.quota && typeof payload.quota === 'object') {
      const grp = String(payload.quota.group || '').trim();
      if (!grp) return;
      let rec = this.quotaPrevByGroup.get(grp);
      if (!rec) {
        rec = {
          fiveHour: payload.quota.fiveHour ? { ...payload.quota.fiveHour } : null,
          weekly: payload.quota.weekly ? { ...payload.quota.weekly } : null,
          lastCelebrateAt: { fiveHour: 0, weekly: 0 },
        };
        this.quotaPrevByGroup.set(grp, rec);
        return;
      }

      for (const winKey of ['fiveHour', 'weekly']) {
        const cur = payload.quota[winKey];
        const prev = rec[winKey];
        if (cur && typeof cur.pct === 'number') {
          if (prev && typeof prev.pct === 'number') {
            const curReset = Number(cur.resetAtMs) || 0;
            const prevReset = Number(prev.resetAtMs) || 0;
            const resetAdvanced = curReset > 0 && prevReset > 0 && curReset > prevReset + 60_000;
            const expiredAndRefilled = prevReset > 0 && now >= (prevReset - 15_000) && prev.pct <= 95 && cur.pct >= 98;
            const pctJumpedFull = prev.pct <= 95 && cur.pct >= 98;
            const cooldownOk = (now - (rec.lastCelebrateAt[winKey] || 0)) >= 10 * 60_000;
            if (cooldownOk && ((resetAdvanced && cur.pct >= 98) || (expiredAndRefilled && pctJumpedFull))) {
              rec.lastCelebrateAt[winKey] = now;
              this.bus?.emitSignal(this.id, 'celebrate', {
                kind: 'quota_reset',
                window: winKey,
                badge: winKey === 'weekly' ? 'fish_star' : 'lantern_star',
                title: winKey === 'weekly' ? '周额度已回满！' : '5h 额度已回满！',
              });
            }
          }
          rec[winKey] = { pct: cur.pct, resetAtMs: Number(cur.resetAtMs) || 0 };
        }
      }
    }
  }

  _inspectDb(dbPath, nowMs = Date.now()) {
    if (!DatabaseSync) return null;
    const st = fs.statSync(dbPath, { bigint: true, throwIfNoEntry: false });
    if (!st) return null;
    const walSt = fs.statSync(`${dbPath}-wal`, { bigint: true, throwIfNoEntry: false });
    const sig = `${st.mtimeNs}:${st.size}:${walSt?.mtimeNs || 0n}:${walSt?.size || 0n}`;
    const hit = this.fileSigCache.get(dbPath);
    if (hit && hit.sig === sig && (!hit.data.hasPendingWork || (nowMs - hit.checkedAt) < 30000)) {
      return hit.data;
    }

    const cid = path.basename(dbPath, '.db');
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      let activeRows = [];
      try {
        activeRows = db.prepare(
          'SELECT idx, step_type, status, step_payload FROM steps WHERE status IN (1, 2, 4) ORDER BY idx DESC LIMIT 10'
        ).all();
      } catch {
        activeRows = db.prepare(
          'SELECT idx, step_type, status FROM steps WHERE status IN (1, 2, 4) ORDER BY idx DESC LIMIT 10'
        ).all();
      }
      let recentDesc = [];
      try {
        recentDesc = db.prepare(
          'SELECT idx, step_type, status, metadata, step_payload FROM steps ORDER BY idx DESC LIMIT 120'
        ).all();
      } catch {
        try {
          recentDesc = db.prepare(
            'SELECT idx, step_type, status, step_payload FROM steps ORDER BY idx DESC LIMIT 120'
          ).all();
        } catch {
          recentDesc = db.prepare(
            'SELECT idx, step_type, status FROM steps ORDER BY idx DESC LIMIT 120'
          ).all();
        }
      }
      const latestRow = recentDesc[0] || { idx: 0, step_type: 0, status: 0, step_payload: null };
      const recentAsc = [...recentDesc].reverse();
      const pending = extractPendingWorkFromSteps(recentAsc, cid, nowMs);

      const lastStepType = Number(latestRow.step_type) || 0;
      const lastStepStatus = Number(latestRow.status) || 0;
      const waitInfo = detectWaitingStepFromActiveRows(activeRows);
      const waitingApproval = Boolean(waitInfo.waiting);
      const running = activeRows.some((r) => Number(r.status) === 1 || Number(r.status) === 2);
      const isCancelled = lastStepStatus === 7;

      let hasPayload = false;
      let toolCallCount = 0;
      let hasReplyText = false;
      let replyPreview = '';
      let isFinalReply = false;

      if (lastStepType === 15 && (lastStepStatus === 3 || lastStepStatus === 5)) {
        const parsed = inspectPlannerStepPayload(latestRow.step_payload);
        hasPayload = parsed.hasPayload;
        toolCallCount = parsed.toolCallCount;
        hasReplyText = parsed.replyText.length > 0;
        replyPreview = formatReplyPreview(parsed.replyText);
        // CRITICAL: Only a planner step with ZERO tool calls, actual reply text, AND ZERO pending
        // background tasks / subagents is a true end-of-turn reply!
        const replyReady = hasPayload ? (toolCallCount === 0 && hasReplyText) : true;
        isFinalReply = Boolean(replyReady && !running && !waitingApproval && !pending.hasPendingWork);
      }

      const data = {
        running,
        waitingApproval,
        waitingReason: waitInfo.reason || '',
        waitingTitle: waitInfo.title || '',
        waitingPreview: waitInfo.preview || '',
        waitingStepIdx: Number(waitInfo.stepIdx) || 0,
        maxIdx: Number(latestRow.idx) || 0,
        lastStepType,
        lastStepStatus,
        isCancelled,
        hasPayload,
        toolCallCount,
        hasReplyText,
        replyPreview,
        pendingBackgroundTasks: pending.pendingBackgroundTasks,
        pendingSubagents: pending.pendingSubagents,
        hasPendingWork: pending.hasPendingWork,
        isFinalReply,
        mtimeMs: Math.max(Number(st.mtimeMs), Number(walSt?.mtimeMs || 0)),
      };
      if (this.fileSigCache.size > 48) {
        const first = this.fileSigCache.keys().next().value;
        if (first) this.fileSigCache.delete(first);
      }
      this.fileSigCache.set(dbPath, { sig, data, checkedAt: nowMs });
      return data;
    } catch {
      return null;
    } finally {
      try { db?.close(); } catch {}
    }
  }

  _listRecentDbs(now) {
    const dirs = this.conversationDirs || getConversationDirs();
    const list = [];
    for (const dir of dirs) {
      let entries;
      try { entries = fs.readdirSync(dir); } catch { continue; }
      for (const file of entries) {
        if (!file.endsWith('.db')) continue;
        const p = path.join(dir, file);
        const st = fs.statSync(p, { throwIfNoEntry: false });
        if (!st) continue;
        const walSt = fs.statSync(`${p}-wal`, { throwIfNoEntry: false });
        const mtime = Math.max(st.mtimeMs, walSt?.mtimeMs || 0);
        if (now - mtime <= 20 * 60 * 1000) {
          list.push({ path: p, cid: path.basename(file, '.db'), mtime });
        }
      }
    }
    return list.sort((a, b) => b.mtime - a.mtime).slice(0, 6);
  }

  _scan(isSeed, nowOverride = null) {
    const now = nowOverride ?? Date.now();
    const lsAuthoritative = this.lsRunStatesUpdatedAt > 0 && (now - this.lsRunStatesUpdatedAt) < 9000;
    const recent = this._listRecentDbs(now);
    let anyRunning = false;
    let anyApproval = false;

    for (const item of recent) {
      const st = this._inspectDb(item.path, now);
      if (!st) continue;
      const midTurnBusy = st.running || st.hasPendingWork || (st.lastStepType === 15 && st.toolCallCount > 0) || st.lastStepType === 132 || st.lastStepType === 14 || st.lastStepType === 101;
      if (st.running || st.hasPendingWork) anyRunning = true;
      if (st.waitingApproval) anyApproval = true;

      const prev = this.convStates.get(item.cid);
      if (!prev || isSeed || !this.seeded) {
        this.convStates.set(item.cid, {
          running: st.running || st.hasPendingWork,
          wasActiveTurn: st.running || st.hasPendingWork || (st.lastStepType === 15 && st.toolCallCount > 0) || st.lastStepType === 132,
          runningSince: (st.running || st.hasPendingWork) ? now : 0,
          idleSince: st.isFinalReply ? now : 0,
          waitingApproval: st.waitingApproval,
          waitingStepIdx: st.waitingStepIdx || 0,
          maxIdx: st.maxIdx,
          lastNotifiedIdx: st.isFinalReply ? st.maxIdx : 0,
          lastNotifiedDoneAt: 0,
          lastNotifiedApprovalAt: 0,
        });
        continue;
      }

      // Always report waiting-for-user immediately (status=4 approval, ask_question choices, or RequestFeedback)
      const isNewWaitStep = st.waitingApproval && (
        !prev.waitingApproval || (st.waitingStepIdx > 0 && st.waitingStepIdx !== prev.waitingStepIdx)
      );
      if (isNewWaitStep) {
        if (this._emitApprovalAlert(item.cid, {
          reason: st.waitingReason,
          title: st.waitingTitle,
          preview: st.waitingPreview,
          stepIdx: st.waitingStepIdx,
        }, now)) {
          prev.lastNotifiedApprovalAt = now;
        }
      }

      // Track active turn across all intermediate planner/tool/background-task/subagent steps
      if (st.running || st.hasPendingWork || st.maxIdx > prev.maxIdx) {
        if (!prev.wasActiveTurn) {
          prev.wasActiveTurn = true;
          prev.runningSince = now;
        }
        prev.idleSince = st.isFinalReply ? now : 0;
      } else if (st.isFinalReply && prev.idleSince === 0) {
        prev.idleSince = now;
      } else if (midTurnBusy) {
        prev.idleSince = 0;
      }

      // If user explicitly cancelled the turn, reset active turn without ringing!
      if (st.isCancelled) {
        prev.wasActiveTurn = false;
        prev.runningSince = 0;
        prev.idleSince = 0;
      }

      // Fallback SQLite completion detection ONLY when authoritative LS runStates is unavailable!
      const bridgeSaysStreaming = (now - this.bridgeHint.updatedAt < 8000) && this.bridgeHint.streaming;
      if (!lsAuthoritative && !bridgeSaysStreaming && prev.wasActiveTurn && !st.running && !st.hasPendingWork && !st.waitingApproval && !st.isCancelled) {
        // STRICT GATE: Must be a genuine final-reply step (type=15, status=3|5, toolCallCount=0, replyText!=='', hasPendingWork=false)
        // and stay quiet for >= sqliteQuietMs!
        const quietFor = prev.idleSince > 0 ? (now - prev.idleSince) : 0;
        const ranFor = prev.runningSince > 0 ? (now - prev.runningSince) : 0;
        const freshIdx = st.maxIdx > prev.lastNotifiedIdx;
        if (st.isFinalReply && freshIdx && ranFor >= 1200 && quietFor >= this.sqliteQuietMs && (now - prev.lastNotifiedDoneAt) > 8000) {
          prev.wasActiveTurn = false;
          prev.runningSince = 0;
          prev.lastNotifiedIdx = st.maxIdx;
          prev.lastNotifiedDoneAt = now;
          this.bus?.emitSignal(this.id, 'notify', {
            kind: 'done',
            badge: 'envelope',
            title: '任务完成',
            preview: st.replyPreview || '',
            focusAction: 'antigravity',
            conversationId: item.cid,
          });
        }
      }

      if (lsAuthoritative) {
        const ls = this.lsRunStates.get(item.cid);
        if (ls && ls.runState === 'RUN_STATE_IDLE' && !st.hasPendingWork) {
          prev.wasActiveTurn = false;
          if (st.isFinalReply) prev.lastNotifiedIdx = Math.max(prev.lastNotifiedIdx, st.maxIdx);
        }
      }

      prev.running = st.running || st.hasPendingWork;
      prev.waitingApproval = st.waitingApproval;
      prev.waitingStepIdx = st.waitingApproval ? (st.waitingStepIdx || 0) : 0;
      prev.maxIdx = st.maxIdx;
    }

    this.seeded = true;
    const bridgeFresh = now - this.bridgeHint.updatedAt < 8000;
    const effectiveRunning = anyRunning || (bridgeFresh && this.bridgeHint.streaming);
    const effectiveApproval = anyApproval || (bridgeFresh && this.bridgeHint.waitingReview);
    this.bus?.emitSignal(this.id, 'activity', {
      running: effectiveRunning,
      waitingApproval: effectiveApproval,
    });
  }
}

module.exports = { AntigravityProvider, inspectPlannerStepPayload, extractPendingWorkFromSteps, detectWaitingStepFromActiveRows, formatReplyPreview };
