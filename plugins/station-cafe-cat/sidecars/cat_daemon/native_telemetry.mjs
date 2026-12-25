import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}

export function isSqliteAvailable() {
  return typeof DatabaseSync === 'function';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_DECODE_TOKENS = 50;
const MIN_DECODE_STREAM_SEC = 0.35;
const MAX_SANE_TOK_PER_SEC = 800;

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

export function parsePbMap(buf) {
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

function formatFallbackModelId(rawId) {
  const s = String(rawId || '').trim();
  if (!s) return '';
  if (/^gemini-4-neon/i.test(s)) return 'Gemini Neon';
  if (/^gemini-4-carbon/i.test(s)) return 'Gemini Carbon';
  if (/^gemini-4-helium/i.test(s)) return 'Gemini Helium';
  if (/^gemini-4-hydrogen/i.test(s)) return 'Gemini Hydrogen';
  if (/^gemini-pro-coordinator|^gemini-pro-orchestrator/i.test(s)) return 'Orchestrator';
  return s
    .replace(/-preview.*$/i, '')
    .replace(/-n\d*$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function computeDecodeSpeed(totalOut, streaming) {
  const out = Number(totalOut) || 0;
  const stream = typeof streaming === 'number' && Number.isFinite(streaming) && streaming > 0 ? streaming : null;
  if (out < MIN_DECODE_TOKENS || stream === null || stream < MIN_DECODE_STREAM_SEC) return null;
  const spd = out / stream;
  if (!Number.isFinite(spd) || spd <= 0 || spd > MAX_SANE_TOK_PER_SEC) return null;
  return Math.round(spd * 10) / 10;
}

export function parseGenMetadataRow(idx, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || []);
  const top = parsePbMap(buf);
  if (!top.has(1)) return null;

  const stepIndices = [];
  for (const val of top.get(2) || []) {
    if (typeof val === 'number') {
      stepIndices.push(val);
    } else if (Buffer.isBuffer(val)) {
      for (let off = 0; off < val.length;) {
        try {
          const [n, next] = readVarint(val, off);
          stepIndices.push(n);
          off = next;
        } catch {
          break;
        }
      }
    }
  }

  const m1 = parsePbMap(top.get(1)[0]);
  const usage = parsePbMap(m1.get(4)?.[0] || Buffer.alloc(0));
  const uncachedIn = usage.get(2)?.[0] || 0;
  const cachedIn = usage.get(5)?.[0] || 0;
  const totalOut = usage.get(3)?.[0] || 0;
  const thinkTokens = usage.get(9)?.[0] || 0;
  const replyTokens = usage.get(10)?.[0] || Math.max(0, totalOut - thinkTokens);
  const contextTokens = uncachedIn + cachedIn;

  const readDuration = (fn) => {
    const raw = m1.get(fn)?.[0];
    if (!raw || !Buffer.isBuffer(raw)) return null;
    const d = parsePbMap(raw);
    const sec = (d.get(1)?.[0] || 0) + (d.get(2)?.[0] || 0) / 1e9;
    return Number.isFinite(sec) && sec >= 0 && sec < 3600 ? sec : null;
  };
  const streaming = readDuration(12);
  const speed = computeDecodeSpeed(totalOut, streaming);

  let maxContextTokens = 0;
  const m9 = m1.get(9)?.[0] ? parsePbMap(m1.get(9)[0]) : null;
  const m10 = m9?.get(10)?.[0] ? parsePbMap(m9.get(10)[0]) : null;
  if (m10?.has(4)) maxContextTokens = m10.get(4)[0] || 0;

  const rawDisplay = Buffer.isBuffer(m1.get(21)?.[0]) ? m1.get(21)[0].toString('utf8').trim() : '';
  const rawModelId = Buffer.isBuffer(m1.get(19)?.[0]) ? m1.get(19)[0].toString('utf8').trim() : '';
  const modelDisplayName = rawDisplay || formatFallbackModelId(rawModelId);

  return {
    idx,
    stepIndices,
    contextTokens,
    replyTokens,
    totalOut,
    maxContextTokens,
    streaming,
    speed,
    modelDisplayName,
    rawModelId,
  };
}

function parseCompactStepTokens(metadataBuf, payloadBuf) {
  let summaryTokens = 0;
  let summaryBytes = 0;
  let extraBytes = 0;

  if (metadataBuf) {
    const mm = parsePbMap(Buffer.isBuffer(metadataBuf) ? metadataBuf : Buffer.from(metadataBuf));
    const u9 = mm.get(9)?.[0];
    if (Buffer.isBuffer(u9)) {
      const um = parsePbMap(u9);
      const replyTok = um.get(10)?.[0] || 0;
      const totalOut = um.get(3)?.[0] || 0;
      const thinkTok = um.get(9)?.[0] || 0;
      summaryTokens = replyTok || Math.max(0, totalOut - thinkTok) || 0;
    }
  }

  if (payloadBuf) {
    const pm = parsePbMap(Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf));
    const f30 = pm.get(30)?.[0];
    if (Buffer.isBuffer(f30)) {
      const m30 = parsePbMap(f30);
      const sumBuf = m30.get(5)?.[0];
      if (Buffer.isBuffer(sumBuf)) summaryBytes = sumBuf.length;
      for (const fn of [14, 30]) {
        for (const v of m30.get(fn) || []) {
          if (Buffer.isBuffer(v)) extraBytes += v.length;
        }
      }
    }
  }

  if (!summaryTokens && summaryBytes > 0) {
    summaryTokens = Math.round(summaryBytes / 3.2);
  }
  const extraTokens = extraBytes > 0 ? Math.min(8_000, Math.round(extraBytes / 3.5)) : 0;
  return { summaryTokens, extraTokens };
}

function estimatePostCompactContext({
  firstGenCtx = 0,
  learnedBaseTokens = 0,
  maxContext = 200_000,
  prevUsedContext = 0,
  compactMetaBuf = null,
  compactPayloadBuf = null,
}) {
  const { summaryTokens, extraTokens } = parseCompactStepTokens(compactMetaBuf, compactPayloadBuf);
  const baseCap = Math.max(16_000, Math.round((maxContext || 200_000) * 0.25));
  const baseSystemTokens = learnedBaseTokens > 0
    ? Math.min(learnedBaseTokens, baseCap)
    : firstGenCtx > 0
      ? Math.min(firstGenCtx, baseCap)
      : 16_000;
  const est = Math.max(summaryTokens + extraTokens, baseSystemTokens + summaryTokens + extraTokens);
  return prevUsedContext > 0 ? Math.min(prevUsedContext, est) : est;
}

const PENDING_WORK_TTL_MS = 25 * 60 * 1000;
const UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SUBAGENT_TRANSCRIPT_RE = /brain\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/\.system_generated\/logs\/transcript\.jsonl/gi;
const SUBAGENT_CID_JSON_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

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
    return { startMs: ts1 || ts7 || ts8 || 0, endMs: Math.max(ts8, ts7, ts1) };
  } catch {
    return { startMs: 0, endMs: 0 };
  }
}

function detectPendingBackgroundWork(db, cid, nowMs = Date.now()) {
  try {
    const active = db.prepare('SELECT idx FROM steps WHERE status IN (1, 2) ORDER BY idx DESC LIMIT 1').get();
    if (active) return true;
    let recentDesc = [];
    try {
      recentDesc = db.prepare('SELECT idx, step_type, status, metadata, step_payload FROM steps ORDER BY idx DESC LIMIT 120').all();
    } catch {
      recentDesc = db.prepare('SELECT idx, step_type, status, step_payload FROM steps ORDER BY idx DESC LIMIT 120').all();
    }
    const normCid = String(cid || '').trim();
    const normCidLower = normCid.toLowerCase();
    const escapedCid = normCid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const taskIdRe = normCid ? new RegExp(`${escapedCid}/task-\\d+`, 'g') : null;
    const activeBgTasks = new Map();
    const activeSubagents = new Map();

    for (const row of [...recentDesc].reverse()) {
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
              if (subId && subId !== normCidLower) activeSubagents.set(subId, atMs);
            }
          }
        }
        if (/manage_subagents/i.test(s)) {
          if (/"Action"\s*:\s*"kill_all"/i.test(s)) activeSubagents.clear();
          else if (/"Action"\s*:\s*"kill"/i.test(s)) {
            for (const u of s.match(UUID_GLOBAL_RE) || []) activeSubagents.delete(u.toLowerCase());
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

    for (const atMs of activeBgTasks.values()) {
      if (!atMs || (nowMs - atMs) <= PENDING_WORK_TTL_MS) return true;
    }
    for (const atMs of activeSubagents.values()) {
      if (!atMs || (nowMs - atMs) <= PENDING_WORK_TTL_MS) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getNativeConversationDirs(dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
  const dirs = [];
  const push = (p) => {
    if (p && !dirs.includes(p)) dirs.push(p);
  };
  if (dataDir && String(dataDir).trim()) {
    const trimmed = String(dataDir).trim();
    if (basename(trimmed) === 'sidecar_data') {
      push(join(dirname(trimmed), 'conversations'));
    } else {
      push(join(trimmed, 'conversations'));
    }
  }
  const home = homedir();
  for (const name of ['antigravity', 'antigravity-ide', 'antigravity-cli']) {
    push(join(home, '.gemini', name, 'conversations'));
  }
  return dirs;
}

function parseIsoMs(raw) {
  if (raw == null || raw === '') return 0;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw > 1e11 ? raw : (raw > 1e8 ? raw * 1000 : 0);
  }
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function parseNativeQuotaResponse(data) {
  const rawGroups = data?.response?.groups ?? data?.groups ?? [];
  if (!Array.isArray(rawGroups)) return [];

  return rawGroups
    .filter((g) => g && typeof g === 'object')
    .map((g) => {
      const buckets = Array.isArray(g.buckets)
        ? g.buckets
        : Array.isArray(g.quotaWindows)
          ? g.quotaWindows
          : Array.isArray(g.windows)
            ? g.windows
            : [];

      let fiveHour = null;
      let weekly = null;

      for (const b of buckets) {
        if (!b || typeof b !== 'object') continue;
        const winKey = String(b.window || b.windowType || b.bucketId || b.id || '').toLowerCase();
        const frac = typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
          ? Math.max(0, Math.min(1, b.remainingFraction))
          : null;
        if (frac === null) continue;
        const resetTime = typeof b.resetTime === 'string' ? b.resetTime : '';
        const resetAtMs = parseIsoMs(resetTime);
        const norm = {
          id: String(b.bucketId || b.id || winKey),
          window: String(b.window || b.windowType || ''),
          remainingFraction: frac,
          resetTime,
          resetAtMs,
        };
        if (winKey.includes('5h') || winKey.includes('five')) {
          fiveHour = norm;
        } else if (winKey.includes('week')) {
          weekly = norm;
        }
      }

      const id = String(g.id || g.groupId || g.groupName || g.displayName || 'default');
      const name = String(g.displayName || g.groupName || g.name || id);
      const description = String(g.description || '');
      return {
        id,
        name,
        description,
        windows: {
          '5h': fiveHour,
          weekly,
        },
        fiveHour,
        weekly,
      };
    });
}

export function createNativeTelemetryReader(opts = {}) {
  const conversationDirs = Array.isArray(opts.conversationDirs)
    ? opts.conversationDirs
    : getNativeConversationDirs(opts.dataDir);
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const env = opts.env || process.env;
  const fileCache = new Map(); // dbPath -> { sig, data }
  let quotaCache = { groups: [], fetchedAt: 0, ok: false };
  let runStatesCache = { list: [], fetchedAt: 0 };

  function resolveDbPath(conversationId) {
    const cid = String(conversationId || '').trim();
    if (!UUID_RE.test(cid)) return null;
    for (const dir of conversationDirs) {
      const p = join(dir, `${cid}.db`);
      if (existsSync(p)) return p;
    }
    return null;
  }

  function readConversation(conversationId) {
    const cid = String(conversationId || '').trim();
    if (!UUID_RE.test(cid)) {
      return {
        detected: false,
        isNewConversation: true,
        conversationId: '',
        contextPct: 0,
        usedContext: 0,
        maxContext: 0,
        tokPerSec: 0,
        modelName: '',
        compacted: false,
      };
    }

    const dbPath = resolveDbPath(cid);
    if (!dbPath || !DatabaseSync) {
      return {
        detected: false,
        isNewConversation: !dbPath,
        conversationId: cid,
        contextPct: 0,
        usedContext: 0,
        maxContext: 0,
        tokPerSec: 0,
        modelName: '',
        compacted: false,
      };
    }

    const st = statSync(dbPath, { throwIfNoEntry: false });
    if (!st) {
      return {
        detected: false,
        isNewConversation: true,
        conversationId: cid,
        contextPct: 0,
        usedContext: 0,
        maxContext: 0,
        tokPerSec: 0,
        modelName: '',
        compacted: false,
      };
    }
    const walSt = statSync(`${dbPath}-wal`, { throwIfNoEntry: false });
    const sig = `${st.mtimeMs}:${st.size}:${walSt?.mtimeMs || 0}:${walSt?.size || 0}`;
    const hit = fileCache.get(dbPath);
    if (hit && hit.sig === sig) return hit.data;

    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const genRows = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx ASC').all();
      const parsed = [];
      for (const row of genRows) {
        const item = parseGenMetadataRow(row.idx, row.data);
        if (item) parsed.push(item);
      }

      if (!parsed.length) {
        const emptyData = {
          detected: false,
          isNewConversation: true,
          conversationId: cid,
          contextPct: 0,
          usedContext: 0,
          maxContext: 0,
          tokPerSec: 0,
          modelName: '',
          compacted: false,
        };
        fileCache.set(dbPath, { sig, data: emptyData });
        return emptyData;
      }

      const revParsed = [...parsed].reverse();
      const lastWithContext = revParsed.find((r) => r.contextTokens > 0) || parsed[parsed.length - 1];
      const firstWithContext = parsed.find((r) => r.contextTokens > 0) || null;
      const lastWithSpeed =
        revParsed.find((r) => r.speed !== null && r.totalOut >= 80 && (r.streaming || 0) >= 1.0) ||
        revParsed.find((r) => r.speed !== null) ||
        null;

      const maxContext = lastWithContext?.maxContextTokens || 200_000;
      const rawUsedContext = lastWithContext ? (lastWithContext.contextTokens + lastWithContext.replyTokens) : 0;
      const lastGenMaxStep = lastWithContext?.stepIndices?.length ? Math.max(...lastWithContext.stepIndices) : -1;

      let completedCompacts = [];
      try {
        completedCompacts = db
          .prepare('SELECT idx, metadata, step_payload AS payload FROM steps WHERE step_type = 23 AND status = 3 ORDER BY idx ASC')
          .all()
          .map((r) => ({ idx: Number(r.idx) || 0, metadata: r.metadata || null, payload: r.payload || null }));
      } catch {}

      let usedContext = rawUsedContext;
      let compacted = false;
      const latestCompact = completedCompacts.length ? completedCompacts[completedCompacts.length - 1] : null;
      if (latestCompact && latestCompact.idx > lastGenMaxStep) {
        let learnedBaseTokens = 0;
        for (let ci = completedCompacts.length - 1; ci >= 0; ci--) {
          const prevCp = completedCompacts[ci];
          if (prevCp.idx >= latestCompact.idx) continue;
          const afterGen = parsed.find((g) => g.contextTokens > 0 && g.stepIndices.length && Math.min(...g.stepIndices) > prevCp.idx);
          if (afterGen) {
            const prevTok = parseCompactStepTokens(prevCp.metadata, prevCp.payload);
            const base = afterGen.contextTokens - prevTok.summaryTokens - prevTok.extraTokens;
            if (base >= 4_000 && base <= maxContext * 0.35) {
              learnedBaseTokens = base;
              break;
            }
          }
        }
        compacted = true;
        usedContext = estimatePostCompactContext({
          firstGenCtx: firstWithContext?.contextTokens || 0,
          learnedBaseTokens,
          maxContext,
          prevUsedContext: rawUsedContext,
          compactMetaBuf: latestCompact.metadata,
          compactPayloadBuf: latestCompact.payload,
        });
      }

      const contextPct = maxContext > 0
        ? Math.min(100, Math.max(0, Math.round((usedContext / maxContext) * 100)))
        : 0;
      const hasPendingWork = detectPendingBackgroundWork(db, cid);

      const data = {
        detected: true,
        isNewConversation: false,
        conversationId: cid,
        contextPct,
        usedContext,
        maxContext,
        tokPerSec: lastWithSpeed?.speed || 0,
        modelName: lastWithContext?.modelDisplayName || '',
        compacted,
        hasPendingWork,
      };
      if (fileCache.size > 32) {
        const firstKey = fileCache.keys().next().value;
        if (firstKey) fileCache.delete(firstKey);
      }
      fileCache.set(dbPath, { sig, data });
      return data;
    } catch {
      return {
        detected: false,
        isNewConversation: false,
        conversationId: cid,
        contextPct: 0,
        usedContext: 0,
        maxContext: 0,
        tokPerSec: 0,
        modelName: '',
        compacted: false,
      };
    } finally {
      try { db?.close(); } catch {}
    }
  }

  function hasImminentQuotaReset(now) {
    for (const g of quotaCache.groups) {
      for (const win of [g.fiveHour, g.weekly]) {
        if (!win || !win.resetAtMs) continue;
        const delta = win.resetAtMs - now;
        if (delta <= 15_000 && (delta >= -60_000 || win.remainingFraction < 0.99)) {
          return true;
        }
      }
    }
    return false;
  }

  async function fetchQuota(force = false) {
    const now = Date.now();
    const minIntervalMs = hasImminentQuotaReset(now) ? 5_000 : 30_000;
    if (!force && quotaCache.fetchedAt > 0 && now - quotaCache.fetchedAt < minIntervalMs) {
      return quotaCache;
    }

    const addr = env.ANTIGRAVITY_LS_ADDRESS;
    const csrf = env.ANTIGRAVITY_CSRF_TOKEN;
    if (!addr || !csrf || typeof fetchFn !== 'function') {
      return quotaCache;
    }

    try {
      const res = await fetchFn(
        `http://${addr}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': csrf,
          },
          body: '{}',
          signal: AbortSignal.timeout(3000),
        }
      );
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          quotaCache = { groups: [], fetchedAt: now, ok: false };
        }
        return quotaCache;
      }
      const raw = await res.json();
      const groups = parseNativeQuotaResponse(raw);
      quotaCache = { groups, fetchedAt: now, ok: true };
      return quotaCache;
    } catch {
      return quotaCache;
    }
  }

  async function fetchConversationRunStates(force = false) {
    const now = Date.now();
    if (!force && runStatesCache.fetchedAt > 0 && now - runStatesCache.fetchedAt < 1800) {
      return runStatesCache.list;
    }
    const addr = env.ANTIGRAVITY_LS_ADDRESS;
    const csrf = env.ANTIGRAVITY_CSRF_TOKEN;
    if (!addr || !csrf || typeof fetchFn !== 'function') {
      return runStatesCache.list;
    }
    try {
      const res = await fetchFn(
        `http://${addr}/product.v1.ConversationService/ListConversations`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrf,
          },
          body: JSON.stringify({ pageSize: 10, includeArchived: false }),
          signal: AbortSignal.timeout(1500),
        }
      );
      if (!res.ok) return runStatesCache.list;
      const raw = await res.json();
      const list = (Array.isArray(raw?.conversations) ? raw.conversations : [])
        .map((c) => ({
          id: String(c?.id || ''),
          runState: String(c?.state?.runState || ''),
        }))
        .filter((c) => c.id && c.runState);
      runStatesCache = { list, fetchedAt: now };
      return list;
    } catch {
      return runStatesCache.list;
    }
  }

  async function buildSnapshot(conversationId, optsSnap = {}) {
    const conv = readConversation(conversationId);
    const quota = await fetchQuota(Boolean(optsSnap.forceQuota));
    return {
      source: 'antigravity-native',
      conversationId: conv.conversationId,
      isNewConversation: conv.isNewConversation,
      contextDetected: conv.detected,
      contextPct: conv.contextPct,
      usedContext: conv.usedContext,
      maxContext: conv.maxContext,
      tokPerSec: conv.tokPerSec,
      modelName: conv.modelName,
      compacted: conv.compacted,
      hasPendingWork: Boolean(conv.hasPendingWork),
      groups: quota.groups,
      quotaOk: quota.ok,
      quotaFetchedAt: quota.fetchedAt,
    };
  }

  return {
    readConversation,
    fetchQuota,
    fetchConversationRunStates,
    buildSnapshot,
  };
}
