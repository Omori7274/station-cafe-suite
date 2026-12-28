'use strict';

/**
 * Shared Antigravity SQLite Step & Protobuf Parser (Single Source of Truth)
 *
 * Used identically by:
 * - station-cafe-cat/sidecars/cat_daemon/native_telemetry.mjs (ESM import)
 * - station-cafe-desktop/src/providers/antigravity_provider.js (CJS require)
 *
 * Byte-for-byte parity between both copies is enforced by sync_from_local.mjs and CI.
 */

const PENDING_WORK_TTL_MS = 25 * 60 * 1000;
const UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SUBAGENT_TRANSCRIPT_RE = /brain\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/\.system_generated\/logs\/transcript\.jsonl/gi;
const SUBAGENT_CID_JSON_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;
const TOOL_CALL_NAME_RE = /call_[0-9a-zA-Z_-]+[\x00-\x20]+([a-zA-Z0-9_:-]{2,48})/;
const WAITING_RUN_STATE_RE = /WAIT|INPUT|APPROV|CONFIRM|REVIEW|FEEDBACK|ACTION_REQUIRED|PAUSED_FOR_USER/i;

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

function extractAskQuestionPrompt(payloadStr, maxChars = 18) {
  const m = /"question"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(payloadStr);
  if (!m) return '';
  try {
    return formatReplyPreview(JSON.parse(`"${m[1]}"`), maxChars);
  } catch {
    return formatReplyPreview(m[1], maxChars);
  }
}

/**
 * Scan recent steps (oldest -> newest) for in-flight background commands/workflows
 * (`${cid}/task-${idx}`) and in-flight subagents (`invoke_subagent` child UUIDs).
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

/**
 * Inspect active SQLite steps (`status IN (1, 2, 4)`) to detect ANY user-action gate:
 * - `ask_question` tool call in progress -> multiple-choice options waiting for user selection
 * - `status === 4` -> explicit permission / approval / confirmation gate
 * - `"RequestFeedback":true` in active step -> executable plan waiting for Proceed confirmation
 */
function detectWaitingUserFromSteps(activeRows) {
  for (const row of activeRows || []) {
    const status = Number(row?.status) || 0;
    const stepType = Number(row?.step_type) || 0;
    const idx = Number(row?.idx) || 0;
    if (status !== 1 && status !== 2 && status !== 4) continue;
    const txt = row?.step_payload ? Buffer.from(row.step_payload).toString('utf8') : '';
    const toolMatch = stepType === 132 ? TOOL_CALL_NAME_RE.exec(txt) : null;
    const toolName = (toolMatch?.[1] || '').toLowerCase();

    if (stepType === 132 && (toolName === 'ask_question' || toolName === 'ask_question2')) {
      const q = extractAskQuestionPrompt(txt, 18);
      return {
        waiting: true,
        reason: 'choice',
        label: '等待选择',
        title: '等待选择',
        preview: q ? `请选择：${q}` : '等待选择选项',
        stepIdx: idx,
      };
    }
    if (status === 4) {
      let preview = '等待确认操作';
      if (toolName.startsWith('run_command')) preview = '等待确认运行命令';
      else if (toolName.includes('browser') || /browser/i.test(txt.slice(0, 260))) preview = '等待浏览器确认';
      else if (toolName.startsWith('write_file') || toolName.startsWith('edit_file')) preview = '等待确认修改';
      else if (toolName.startsWith('call_mcp_tool')) preview = '等待确认工具调用';
      return {
        waiting: true,
        reason: 'approval',
        label: '等待确认',
        title: '等待确认',
        preview,
        stepIdx: idx,
      };
    }
    if (stepType === 132 && /"RequestFeedback"\s*:\s*true/i.test(txt)) {
      return {
        waiting: true,
        reason: 'approval',
        label: '等待确认方案',
        title: '等待确认方案',
        preview: '等待确认方案',
        stepIdx: idx,
      };
    }
  }
  return { waiting: false, reason: '', label: '', title: '', preview: '', stepIdx: 0 };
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

module.exports = {
  PENDING_WORK_TTL_MS,
  WAITING_RUN_STATE_RE,
  readVarint,
  parsePbMap,
  readStepTimestamps,
  formatReplyPreview,
  extractAskQuestionPrompt,
  extractPendingWorkFromSteps,
  detectWaitingUserFromSteps,
  inspectPlannerStepPayload,
};
