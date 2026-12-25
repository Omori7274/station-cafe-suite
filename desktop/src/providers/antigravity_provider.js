'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

// ---- Lightweight Protobuf Parser for Antigravity step_payload (zero dependencies) ----
function readVarint(buf, offset) {
  let val = 0n;
  let shift = 0n;
  let i = offset;
  while (i < buf.length && i - offset < 10) {
    const b = buf[i++];
    if (i - offset === 10 && b > 1) throw new RangeError('Invalid varint');
    val |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [Number(val), i];
    shift += 7n;
  }
  throw new RangeError('Truncated varint');
}

function parsePbMap(buf) {
  const fields = new Map();
  let i = 0;
  while (i < buf.length) {
    try {
      const [tag, ni] = readVarint(buf, i);
      i = ni;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (!fields.has(fn)) fields.set(fn, []);
      if (wt === 0) {
        const [val, ni2] = readVarint(buf, i);
        i = ni2;
        fields.get(fn).push(val);
      } else if (wt === 2) {
        const [len, ni2] = readVarint(buf, i);
        i = ni2;
        if (len < 0 || i + len > buf.length) break;
        fields.get(fn).push(buf.subarray(i, i + len));
        i += len;
      } else if (wt === 5) {
        if (i + 4 > buf.length) break;
        fields.get(fn).push(buf.subarray(i, i + 4));
        i += 4;
      } else if (wt === 1) {
        if (i + 8 > buf.length) break;
        fields.get(fn).push(buf.subarray(i, i + 8));
        i += 8;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return fields;
}

function readStepTimestamps(metadataBuf) {
  if (!metadataBuf) return { startMs: 0, endMs: 0 };
  try {
    const sm = parsePbMap(Buffer.isBuffer(metadataBuf) ? metadataBuf : Buffer.from(metadataBuf));
    const readTs = (fn) => {
      const raw = sm.get(fn)?.[0];
      if (!raw || !Buffer.isBuffer(raw)) return 0;
      const p = parsePbMap(raw);
      const sec = p.has(1) ? Number(p.get(1)[0]) : 0;
      const nano = p.has(2) ? Number(p.get(2)[0]) : 0;
      return sec > 0 ? sec * 1000 + Math.floor(nano / 1e6) : 0;
    };
    const ts1 = readTs(1);
    const ts7 = readTs(7);
    const ts8 = readTs(8);
    const startMs = ts1 || ts7 || ts8 || 0;
    const endMs = Math.max(ts8, ts7, ts1);
    return { startMs, endMs };
  } catch {
    return { startMs: 0, endMs: 0 };
  }
}

const PENDING_WORK_TTL_MS = 25 * 60 * 1000;
const UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SUBAGENT_TRANSCRIPT_RE = /brain\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/\.system_generated\/logs\/transcript\.jsonl/gi;
const SUBAGENT_CID_JSON_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

/**
 * Scan recent steps (oldest -> newest) for in-flight background commands/workflows
 * (`${cid}/task-${idx}`) and in-flight subagents (`invoke_subagent` child UUIDs).
 * While ANY background task or subagent is still open, interim `step_type=15` progress
 * messages ("正在构建...") MUST NOT trigger a task-completion bell!
 */
function extractPendingWorkFromSteps(recentAsc, cid, nowMs = Date.now()) {
  const normCid = String(cid || '').trim();
  const normCidLower = normCid.toLowerCase();
  const escapedCid = normCid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const taskIdRe = normCid ? new RegExp(`${escapedCid}/task-\\d+`, 'g') : null;
  const activeBgTasks = new Map();
  const activeSubagents = new Map();

  for (const row of recentAsc || []) {
    const s = row?.step_payload ? Buffer.from(row.step_payload).toString('utf8') : '';
    const stepType = Number(row?.step_type) || 0;
    const status = Number(row?.status) || 0;
    if (stepType === 132) {
      const ts = readStepTimestamps(row.metadata);
      const atMs = ts.endMs || ts.startMs || 0;

      // 1. Background shell commands / workflows (`${cid}/task-${idx}`)
      if (normCid) {
        const selfTaskId = `${normCid}/task-${row.idx}`;
        const selfTaskRe = new RegExp(`${escapedCid}/task-${row.idx}(?!\\d)`);
        const isDaemonOrTimer = /"IsDaemon"\s*:\s*true/i.test(s)
          || /"CronExpression"\s*:/i.test(s)
          || /"DurationSeconds"\s*:/i.test(s);
        if (status !== 6 && status !== 7 && !isDaemonOrTimer && selfTaskRe.test(s)) {
          activeBgTasks.set(selfTaskId, atMs);
        }
        if (/manage_task/i.test(s) && /"Action"\s*:\s*"kill"/i.test(s)) {
          const killed = (taskIdRe && s.match(taskIdRe)) || [];
          for (const tid of killed) activeBgTasks.delete(tid);
        }
      }

      // 2. Subagents launched via invoke_subagent
      if (status !== 6 && status !== 7 && /invoke_subagent/i.test(s)) {
        for (const re of [SUBAGENT_TRANSCRIPT_RE, SUBAGENT_CID_JSON_RE]) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(s)) !== null) {
            const subId = String(m[1] || '').toLowerCase();
            if (subId && subId !== normCidLower) {
              activeSubagents.set(subId, atMs);
            }
          }
        }
      }
      if (/manage_subagents/i.test(s)) {
        if (/"Action"\s*:\s*"kill_all"/i.test(s)) {
          activeSubagents.clear();
        } else if (/"Action"\s*:\s*"kill"/i.test(s)) {
          const uuids = s.match(UUID_GLOBAL_RE) || [];
          for (const u of uuids) activeSubagents.delete(u.toLowerCase());
        }
      }
    } else if (stepType === 101) {
      if (/background tasks have been stopped due to server restart/i.test(s)) {
        activeBgTasks.clear();
        activeSubagents.clear();
      }
      if (taskIdRe) {
        const matched = s.match(taskIdRe) || [];
        if (matched.length) {
          const isProgressOnlyPing = /still running/i.test(s)
            && !/finished|exited|stopped|failed|cancelled|canceled|terminated/i.test(s);
          if (!isProgressOnlyPing) {
            for (const tid of matched) activeBgTasks.delete(tid);
          }
        }
      }
      if (activeSubagents.size > 0) {
        const low = s.toLowerCase();
        for (const subId of [...activeSubagents.keys()]) {
          if (low.includes(subId)) activeSubagents.delete(subId);
        }
      }
    }
  }

  const pendingBackgroundTasks = [];
  for (const [tid, atMs] of activeBgTasks.entries()) {
    if (atMs > 0 && (nowMs - atMs) > PENDING_WORK_TTL_MS) continue;
    pendingBackgroundTasks.push(tid);
  }
  const pendingSubagents = [];
  for (const [subId, atMs] of activeSubagents.entries()) {
    if (atMs > 0 && (nowMs - atMs) > PENDING_WORK_TTL_MS) continue;
    pendingSubagents.push(subId);
  }

  return {
    pendingBackgroundTasks,
    pendingSubagents,
    hasPendingWork: pendingBackgroundTasks.length > 0 || pendingSubagents.length > 0,
  };
}

function formatReplyPreview(rawText, maxChars = 22) {
  const s = String(rawText || '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_~>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  const chars = Array.from(s);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : s;
}

/**
 * Inspect a step_type=15 (planner/assistant) protobuf payload to distinguish:
 * - Mid-turn tool-dispatch planner step: toolCallCount > 0 (or empty reply) -> NOT finished!
 * - True end-of-turn final reply: toolCallCount === 0 AND non-empty reply text -> FINISHED!
 */
function inspectPlannerStepPayload(payloadBuf) {
  if (!payloadBuf) return { hasPayload: false, toolCallCount: 0, replyText: '' };
  try {
    const buf = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
    if (!buf.length) return { hasPayload: false, toolCallCount: 0, replyText: '' };
    const top = parsePbMap(buf);
    const f20raw = top.get(20)?.[0];
    if (!Buffer.isBuffer(f20raw) || !f20raw.length) {
      return { hasPayload: true, toolCallCount: 0, replyText: '' };
    }
    const f20 = parsePbMap(f20raw);
    const readStr = (fn) => {
      const b = f20.get(fn)?.[0];
      return Buffer.isBuffer(b) && b.length ? b.toString('utf8').trim() : '';
    };
    const replyText = readStr(8) || readStr(1) || readStr(2);
    const toolCallCount = Array.isArray(f20.get(7)) ? f20.get(7).length : 0;
    return { hasPayload: true, toolCallCount, replyText };
  } catch {
    return { hasPayload: false, toolCallCount: 0, replyText: '' };
  }
}

/**
 * Plug-in Provider: Antigravity Background Task, Approval & Quota Monitor (v2.3)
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
    this.bridgeHint = { waitingReview: false, streaming: false, convId: '', updatedAt: 0 };
    this.quotaPrev = { fiveHour: null, weekly: null, group: '' };
    this.seeded = false;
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
    this.bridgeHint = {
      waitingReview: Boolean(payload.waitingReview),
      streaming: Boolean(payload.streaming),
      convId: String(payload.convId || ''),
      updatedAt: now,
    };

    if (this.bridgeHint.waitingReview && !prevWaiting) {
      this.bus?.emitSignal(this.id, 'notify', {
        kind: 'approval',
        badge: 'alert',
        title: '等待确认',
        focusAction: 'antigravity',
        conversationId: this.bridgeHint.convId,
      });
    }

    // 1. Authoritative ConversationService runStates from Antigravity LanguageServer
    if (Array.isArray(payload.runStates) && payload.runStates.length > 0) {
      const firstSeed = this.lsRunStatesUpdatedAt === 0;
      this.lsRunStatesUpdatedAt = now;
      let anyRunning = false;

      for (const item of payload.runStates) {
        const cid = String(item?.id || '').trim();
        const rs = String(item?.runState || '').trim();
        if (!cid || !rs) continue;
        const isRunning = rs === 'RUN_STATE_RUNNING';
        if (isRunning) anyRunning = true;

        const prev = this.lsRunStates.get(cid);
        if (!prev || firstSeed) {
          this.lsRunStates.set(cid, {
            runState: rs,
            runningSince: isRunning ? now : 0,
            lastDoneAt: 0,
          });
          continue;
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
              if (st.hasPendingWork) {
                okToRing = false;
                waitingOnPendingWork = true;
              } else if (st.isCancelled || st.running || st.waitingApproval || (st.hasPayload && !st.isFinalReply)) {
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
      }

      this.bus?.emitSignal(this.id, 'activity', {
        running: anyRunning || this.bridgeHint.streaming,
        waitingApproval: this.bridgeHint.waitingReview,
      });
    }

    // 2. Track quota reset celebrations forwarded from daemon.mjs
    if (payload.quota && typeof payload.quota === 'object') {
      const grp = String(payload.quota.group || '');
      if (grp && this.quotaPrev.group && grp !== this.quotaPrev.group) {
        this.quotaPrev = {
          group: grp,
          fiveHour: payload.quota.fiveHour || null,
          weekly: payload.quota.weekly || null,
        };
        return;
      }
      if (grp) this.quotaPrev.group = grp;
      for (const winKey of ['fiveHour', 'weekly']) {
        const cur = payload.quota[winKey];
        const prev = this.quotaPrev[winKey];
        if (cur && prev) {
          const resetAdvanced = cur.resetAtMs > 0 && prev.resetAtMs > 0 && cur.resetAtMs > prev.resetAtMs + 60000;
          const pctJumpedFull = prev.pct <= 95 && cur.pct >= 99;
          if ((resetAdvanced && cur.pct >= 98) || (prev.resetAtMs > 0 && now >= prev.resetAtMs && pctJumpedFull)) {
            this.bus?.emitSignal(this.id, 'celebrate', {
              kind: 'quota_reset',
              window: winKey,
              badge: winKey === 'weekly' ? 'fish_star' : 'lantern_star',
            });
          }
        }
        if (cur) this.quotaPrev[winKey] = cur;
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
      const activeRows = db.prepare(
        'SELECT idx, step_type, status FROM steps WHERE status IN (1, 2, 4) ORDER BY idx DESC LIMIT 8'
      ).all();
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
      const waitingApproval = activeRows.some((r) => Number(r.status) === 4);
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
          maxIdx: st.maxIdx,
          lastNotifiedIdx: st.isFinalReply ? st.maxIdx : 0,
          lastNotifiedDoneAt: 0,
          lastNotifiedApprovalAt: 0,
        });
        continue;
      }

      // Always report waiting-approval immediately if DB shows status=4
      if (st.waitingApproval && !prev.waitingApproval) {
        if (now - prev.lastNotifiedApprovalAt > 8000) {
          prev.lastNotifiedApprovalAt = now;
          this.bus?.emitSignal(this.id, 'notify', {
            kind: 'approval',
            badge: 'alert',
            title: '等待确认',
            focusAction: 'antigravity',
            conversationId: item.cid,
          });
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
      prev.maxIdx = st.maxIdx;
    }

    this.seeded = true;
    if (!lsAuthoritative) {
      const bridgeFresh = now - this.bridgeHint.updatedAt < 8000;
      const effectiveRunning = anyRunning || (bridgeFresh && this.bridgeHint.streaming);
      const effectiveApproval = anyApproval || (bridgeFresh && this.bridgeHint.waitingReview);
      this.bus?.emitSignal(this.id, 'activity', {
        running: effectiveRunning,
        waitingApproval: effectiveApproval,
      });
    }
  }
}

module.exports = { AntigravityProvider, inspectPlannerStepPayload, extractPendingWorkFromSteps, formatReplyPreview };
