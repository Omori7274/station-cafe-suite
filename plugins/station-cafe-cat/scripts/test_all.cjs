'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const WIDGET_PATH = path.join(PLUGIN_ROOT, 'sidecars', 'cat_daemon', 'cat_widget.js');
const BUNDLE_PATH = path.join(PLUGIN_ROOT, 'assets', 'sprites_v11', 'master_v11_bundle.json');
const PLUGIN_JSON_PATH = path.join(PLUGIN_ROOT, 'plugin.json');

const pluginJson = JSON.parse(fs.readFileSync(PLUGIN_JSON_PATH, 'utf8'));
assert.strictEqual(pluginJson.version, '12.3.2', 'plugin.json synced to 12.3.2');
assert.ok(!pluginJson.description.includes('空杯塔'), 'plugin.json no longer mentions removed empty mug stack');

const rawCode = fs.readFileSync(WIDGET_PATH, 'utf8').replace('__SCC_CODE_HASH__', 'test-v12-hash');
const bundle = JSON.parse(fs.readFileSync(BUNDLE_PATH, 'utf8'));

class MockElement {
  constructor(tag, attrs = {}, rect = { left: 100, top: 680, width: 560, height: 132 }) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.id = attrs.id || '';
    this.className = attrs.class || '';
    this.textContent = attrs.textContent || '';
    this.disabled = Boolean(attrs.disabled);
    this.type = attrs.type || '';
    this.children = [];
    this.parentElement = null;
    this.style = { position: attrs.position || 'relative', display: 'block', visibility: 'visible', opacity: '1', removeProperty(k) { delete this[k]; } };
    this._rect = { ...rect };
    this._listeners = {};
    this.shadowRoot = null;
  }
  get isConnected() { let c = this; while (c) { if (c === doc.body || c === doc.head || c === doc.documentElement) return true; c = c.parentElement; } return false; }
  appendChild(ch) { if (ch.parentElement) ch.remove(); ch.parentElement = this; this.children.push(ch); return ch; }
  remove() { if (!this.parentElement) return; const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { if (k === 'id') return this.id || null; if (k === 'class') return this.className || null; return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  getBoundingClientRect() {
    if (this.id === 'station-cafe-cat-stage') drawStats.stageRectReads++;
    if (this.tagName === 'BUTTON') drawStats.buttonLayoutReads++;
    return { ...this._rect };
  }
  addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
  removeEventListener(ev, fn) { if (this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); }
  dispatchEvent(evObj) { for (const fn of [...(this._listeners[evObj.type] || [])]) fn(evObj); }
  contains(node) { let c = node; while (c) { if (c === this) return true; c = c.parentElement; } return false; }
  matchesSingle(sel) {
    sel = sel.trim(); if (!sel) return false;
    if (sel.includes(':has(')) {
      const m = /^([a-z0-9_-]*):has\(([^)]+)\)$/i.exec(sel);
      if (m) { if (m[1] && this.tagName !== m[1].toUpperCase()) return false; return this.querySelectorAll(m[2]).length > 0; }
    }
    if (/\s+/.test(sel)) {
      const parts = sel.split(/\s+/);
      if (!this.matchesSingle(parts[parts.length - 1])) return false;
      let c = this.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        let ok = false; while (c) { if (c.matchesSingle(parts[i])) { ok = true; c = c.parentElement; break; } c = c.parentElement; }
        if (!ok) return false;
      }
      return true;
    }
    let rest = sel;
    const tm = /^([a-z][a-z0-9-]*)/i.exec(rest);
    if (tm) { if (this.tagName !== tm[1].toUpperCase()) return false; rest = rest.slice(tm[0].length); }
    const re = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([^\]=*^$]+)(?:(\^|\*)?="([^"]*)"(?:\s*i)?)?\]/g;
    let m;
    while ((m = re.exec(rest)) !== null) {
      if (m[1]) { if (this.id !== m[1]) return false; }
      else if (m[2]) { if (!(this.className || '').split(/\s+/).includes(m[2])) return false; }
      else if (m[3]) {
        const a = this.getAttribute(m[3].trim()); if (a === null) return false;
        if (m[5] !== undefined) {
          const al = a.toLowerCase(), vl = m[5].toLowerCase();
          if (m[4] === '^') { if (!al.startsWith(vl)) return false; }
          else if (m[4] === '*') { if (!al.includes(vl)) return false; }
          else if (al !== vl) return false;
        }
      }
    }
    return true;
  }
  matches(s) { return s.split(',').some((x) => this.matchesSingle(x)); }
  closest(s) { let c = this; while (c) { if (c.matches && c.matches(s)) return c; c = c.parentElement; } return null; }
  querySelectorAll(s) { const o = []; const w = (n) => { for (const ch of n.children) { if (ch.matches(s)) o.push(ch); w(ch); } }; w(this); return o; }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  getElementById(id) { const w = (n) => { for (const ch of n.children) { if (ch.id === id) return ch; const h = w(ch); if (h) return h; } return null; }; return w(this); }
}

const drawStats = { sprites: new Map(), rotateCalls: 0, mainFillRects: 0, signalCacheBlits: 0, fireflyGlows: 0, audioOscCount: 0, stageRectReads: 0, buttonLayoutReads: 0 };
let mainCanvas = null;
function resetDrawStats() {
  drawStats.sprites.clear();
  drawStats.rotateCalls = 0;
  drawStats.mainFillRects = 0;
  drawStats.signalCacheBlits = 0;
  drawStats.fireflyGlows = 0;
  drawStats.stageRectReads = 0;
  drawStats.buttonLayoutReads = 0;
}

class MockCanvas extends MockElement {
  constructor() {
    super('canvas', {}, { left: 100, top: 572, width: 560, height: 132 });
    this.width = 0; this.height = 0;
    const self = this;
    this._ctx = {
      imageSmoothingEnabled: false, globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
      clearRect() {},
      fillRect() {
        if (self === mainCanvas) {
          drawStats.mainFillRects++;
          if (this.fillStyle && this.fillStyle.__isFirefly) drawStats.fireflyGlows++;
        }
      },
      save() {}, restore() {}, translate() {}, scale() {},
      rotate() { drawStats.rotateCalls++; },
      createRadialGradient(x0, y0, r0, x1, y1, r1) {
        const g = { addColorStop(pos, col) { if (pos === 0 && String(col).startsWith('rgba(255, 244, 170')) g.__isFirefly = true; } };
        return g;
      },
      createLinearGradient() { return { addColorStop() {} }; },
      drawImage(img) {
        if (img && img.__spriteKey) {
          drawStats.sprites.set(img.__spriteKey, (drawStats.sprites.get(img.__spriteKey) || 0) + 1);
          if (String(img.__spriteKey).startsWith('signal_cache_')) drawStats.signalCacheBlits++;
        }
      },
    };
  }
  getContext() { return this._ctx; }
}

class MockAudioContext {
  constructor() { this.state = 'running'; this.currentTime = 1.0; this.destination = {}; }
  createOscillator() {
    drawStats.audioOscCount++;
    return { type: 'sine', frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} };
  }
  createGain() {
    return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  resume() { return Promise.resolve(); }
  close() {}
}

const doc = {
  hidden: false, activeElement: null, documentElement: null, head: null, body: null,
  createElement(tag) {
    if (tag.toLowerCase() === 'canvas') {
      const c = new MockCanvas();
      if (!mainCanvas) mainCanvas = c;
      return c;
    }
    return new MockElement(tag, {}, { left: 100, top: 572, width: 560, height: 132 });
  },
  getElementById(id) { return this.documentElement.getElementById(id); },
  querySelector(s) { return this.documentElement.querySelector(s); },
  querySelectorAll(s) { return this.documentElement.querySelectorAll(s); },
};
doc.documentElement = new MockElement('html');
doc.head = new MockElement('head');
doc.body = new MockElement('body');
doc.documentElement.appendChild(doc.head);
doc.documentElement.appendChild(doc.body);

const convView = new MockElement('div', { 'data-testid': 'conversation-view' }, { left: 0, top: 0, width: 900, height: 800 });
const inputBox = new MockElement('div', { 'data-testid': 'agent-input-box' }, { left: 100, top: 680, width: 560, height: 96 });
const composerCard = new MockElement('div', { class: 'surface-composer-card' }, { left: 100, top: 680, width: 560, height: 96 });
inputBox.appendChild(composerCard);
convView.appendChild(inputBox);
doc.body.appendChild(convView);

// Controllable mock clock hour for testing 19:00 day/night transition!
let mockHour = 14; // Start in daytime (14:00)
class MockDate extends Date {
  getHours() { return mockHour; }
}

let nowMs = 10000, nextRafId = 1, nextIntervalId = 1, nextTimeoutId = 1;
const rafQueue = new Map(), intervals = new Map(), timeouts = new Map(), winCapture = {}, winBubble = {}, storage = new Map(), loadedImages = [];

class MockImage {
  constructor() { this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; this.onload = null; this._src = ''; loadedImages.push(this); }
  set src(val) { this._src = val; this.complete = true; this.naturalWidth = 112; this.naturalHeight = 88; if (this.onload) this.onload(); }
  get src() { return this._src; }
}

function makeEvent(type, props = {}) {
  return { type, target: props.target || composerCard, defaultPrevented: false, propagationStopped: false, immediateStopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; },
    stopImmediatePropagation() { this.propagationStopped = true; this.immediateStopped = true; }, ...props };
}
function dispatchBrowserEvent(ev) {
  for (const fn of [...(winCapture[ev.type] || [])]) { if (ev.immediateStopped) break; fn(ev); }
  if (!ev.propagationStopped) for (const fn of [...(winBubble[ev.type] || [])]) { if (ev.immediateStopped) break; fn(ev); }
}

const sandbox = {
  console, Math, Date: MockDate, Number, String, Boolean, Array, Object, Set, Map, RegExp, JSON, Error,
  PointerEvent: function PointerEvent() {},
  performance: { now: () => nowMs },
  document: doc, Image: MockImage, AudioContext: MockAudioContext,
  setInterval(fn, ms) { const id = nextIntervalId++; intervals.set(id, { fn, ms }); return id; },
  clearInterval(id) { intervals.delete(id); },
  setTimeout(fn, ms) { const id = nextTimeoutId++; timeouts.set(id, { fn, at: nowMs + (ms || 0) }); return id; },
  clearTimeout(id) { timeouts.delete(id); },
  requestAnimationFrame(fn) { const id = nextRafId++; rafQueue.set(id, fn); return id; },
  cancelAnimationFrame(id) { rafQueue.delete(id); },
  localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
  getComputedStyle: (el) => el.style,
  ResizeObserver: class { observe() {} disconnect() {} },
  addEventListener(t, fn, cap) { (cap ? (winCapture[t] ||= []) : (winBubble[t] ||= [])).push(fn); },
  removeEventListener(t, fn, cap) { const b = cap ? winCapture : winBubble; if (b[t]) b[t] = b[t].filter((f) => f !== fn); },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;

vm.runInNewContext(rawCode, sandbox);
const api = sandbox.__stationCafeCat;
assert.ok(api && api.isAlive(), 'v12.3.2 mounted cleanly');
assert.strictEqual(api.version, '12.3.2', 'version is 12.3.2');
assert.strictEqual(api.getState().pointerMode, 'pointer', 'Uses PointerEvent only when available (no duplicate mouse listeners)');
assert.strictEqual((winBubble.mousemove || []).length, 0, 'Zero duplicate mousemove listeners when PointerEvent exists');
assert.strictEqual((winBubble.pointermove || []).length, 1, 'Exactly one pointermove listener');
assert.strictEqual(api.getState().minPatrolX, 76, 'Left patrol bound hugs signal post cleanly without wide-screen 16% margin waste');
assert.strictEqual(api.getSettings().amberThreshold, 70, 'Default amber threshold is 70%');
assert.strictEqual(api.getSettings().redThreshold, 90, 'Default red threshold is 90%');

// ---- TEST 0: Zero hover tooltip DOM elements exist for full immersion ----
assert.strictEqual(doc.querySelector('.scc-tip'), null, 'No cat hover tooltip');
assert.strictEqual(doc.querySelector('.scc-jar-tip'), null, 'No jar hover tooltip');
assert.strictEqual(doc.querySelector('.scc-lantern-tip'), null, 'No lantern hover tooltip');
assert.strictEqual(doc.querySelector('.scc-cup-tip'), null, 'No cup hover tooltip');
assert.strictEqual(doc.querySelector('.scc-signal-tip'), null, 'No signal hover tooltip');

const uriToKey = new Map(Object.entries(bundle.sprites).map(([k, v]) => [v, k]));
for (const img of loadedImages) {
  const k = uriToKey.get(img.src);
  if (k) img.__spriteKey = k;
}

function stepMs(totalMs, frameMs = 16) {
  const steps = Math.max(1, Math.round(totalMs / frameMs));
  for (let i = 0; i < steps; i++) {
    nowMs += frameMs;
    for (const [id, t] of [...timeouts.entries()]) { if (nowMs >= t.at) { timeouts.delete(id); t.fn(); } }
    for (const [, it] of [...intervals.entries()]) { if (Math.floor(nowMs / it.ms) !== Math.floor((nowMs - frameMs) / it.ms)) it.fn(); }
    const q = [...rafQueue.entries()]; rafQueue.clear();
    for (const [, fn] of q) fn(nowMs);
  }
}

// ---- TEST 1: Missing agy-beautify dock detection + settings footer status ----
stepMs(400, 16);
const stNoDock = api.getState();
assert.strictEqual(stNoDock.contextDetected, false, 'contextDetected=false when beautify dock absent');
const settingsFootText = doc.querySelector('.scc-set-foot span')?.textContent || '';
assert.ok(settingsFootText.includes('监控面板：未检测到'), `Settings panel reports missing dock cleanly, got: ${settingsFootText}`);

// ---- TEST 2: Offscreen signal post cache + DOM dirty checking + idle FPS throttling ----
assert.strictEqual(stNoDock.signalCacheReady, true, 'Offscreen signal post 3-state cache built');
resetDrawStats();
const domWritesBefore = api.getState().domWrites;
const renderedBefore = api.getState().renderedFrames;
const skippedBefore = api.getState().skippedFrames;
stepMs(1600, 16); // 100 rAF ticks while calmly sitting idle!
const stAfterIdle = api.getState();
assert.strictEqual(stAfterIdle.domWrites, domWritesBefore, 'Zero redundant DOM style writes while stationary!');
assert.ok(stAfterIdle.skippedFrames > skippedBefore + 25, `Idle FPS throttling skipped frames (${stAfterIdle.skippedFrames - skippedBefore})`);
assert.ok(drawStats.signalCacheBlits > 10, `Signal post drawn via offscreen cache blit (${drawStats.signalCacheBlits})`);
assert.ok(drawStats.mainFillRects < 40 * (stAfterIdle.renderedFrames - renderedBefore), `Low main-canvas fillRects/frame thanks to offscreen signal cache (${drawStats.mainFillRects})`);

// ---- TEST 2B: Single stageRect read per pointermove + hidden short-circuits + D.hidden poll skip + tail-only review button scan ----
drawStats.stageRectReads = 0;
dispatchBrowserEvent(makeEvent('pointermove', { clientX: 220, clientY: 640 }));
assert.strictEqual(drawStats.stageRectReads, 1, `Pointermove must read stageEl.getBoundingClientRect ONCE (got ${drawStats.stageRectReads})`);

// Populate 80 historical code-block copy buttons in conversation-view -> detectWaitingReview must NOT trigger layout on them!
const histWrap = new MockElement('div', { class: 'hist-msgs' });
for (let i = 0; i < 80; i++) {
  histWrap.appendChild(new MockElement('button', { textContent: 'Copy' }, { left: 120, top: 100 + i * 20, width: 48, height: 24 }));
}
convView.appendChild(histWrap);
drawStats.buttonLayoutReads = 0;
stepMs(400, 40);
assert.strictEqual(drawStats.buttonLayoutReads, 0, `Text pre-filter + tail scan must skip layout reads on Copy buttons (got ${drawStats.buttonLayoutReads})`);
histWrap.remove();

// D.hidden skips polling completely
doc.hidden = true;
const prevR = api.getState().renderedFrames;
stepMs(500, 50);
assert.strictEqual(api.getState().renderedFrames, prevR, 'D.hidden skips rendering & polling');
doc.hidden = false;

// ---- TEST 3: Attach Obsidian Prism pulse bar -> ignores '—' placeholder, aligns silently on first real pct (78% -> amber), debounces 1.5s, holds on '—', silently re-aligns on chat switch! ----
convView.setAttribute('data-cascade-id', '11111111-1111-4111-8111-111111111111');
const prismBar = new MockElement('div', { id: 'ag-prism-pulse-bar', 'data-ag-prism-pulse-bar': 'true' });
const prismShadow = new MockElement('div');
const prismPctEl = new MockElement('span', { id: 'context-percent', textContent: '—' });
const prismRateEl = new MockElement('span', { id: 'latest-rate', textContent: '63.5 tok/s' });
prismShadow.appendChild(prismPctEl);
prismShadow.appendChild(prismRateEl);
prismBar.shadowRoot = prismShadow;
convView.appendChild(prismBar);
stepMs(450, 25);
assert.strictEqual(api.getState().contextDetected, false, 'Obsidian Prism em-dash placeholder does NOT falsely trigger contextDetected');
assert.strictEqual(api.getState().tokPerSec, 63.5, 'Reads tok/s from Obsidian Prism #latest-rate');

// First real percentage arrives from Obsidian Prism -> silently aligns to amber on initial load!
prismPctEl.textContent = '78%';
stepMs(500, 25);
assert.strictEqual(api.getState().contextDetected, true, 'Detects Obsidian Prism pulse bar dynamically');
assert.strictEqual(api.getState().contextSource, 'obsidian-prism', 'Reports contextSource=obsidian-prism');
assert.strictEqual(api.getState().signalInitialized, true, 'Initial mount aligns signal state');
assert.strictEqual(api.getState().displayedSignalAspect, 'amber', 'Initial 78% aligns silently to amber on mount');
assert.strictEqual(api.getState().propTaskKind, null, 'No redundant mount-time sprint on initial load!');

// Brief glitch (< 1.5s) does NOT trigger cat sprint!
prismPctEl.textContent = '40%';
stepMs(600, 25);
assert.strictEqual(api.getState().propTaskKind, null, 'Brief drop (< 1.5s debounce) does NOT trigger signal pat!');
assert.strictEqual(api.getState().displayedSignalAspect, 'amber', 'Lamp stays amber during brief glitch!');

// Hold 40% past 1.5s stability debounce -> cat alerts (!), sprints over, and pats lamp to GREEN!
stepMs(1400, 25);
assert.strictEqual(api.getState().desiredSignalAspect, 'green', 'Desired green at 40%');
assert.strictEqual(api.getState().displayedSignalAspect, 'amber', 'Lamp stays amber until cat physically pats it!');
assert.strictEqual(api.getState().propTaskKind, 'signal_switch', 'Cat alerts to pat signal green after 1.5s stability!');
let sawSignalPat = false;
let signalPatRots = 0;
for (let i = 0; i < 200; i++) {
  resetDrawStats();
  stepMs(40, 20);
  const st = api.getState();
  if (st.act === 'prop_bat') { sawSignalPat = true; signalPatRots += drawStats.rotateCalls; }
  if (st.displayedSignalAspect === 'green' && st.propTaskKind === null) break;
}
assert.ok(sawSignalPat, 'Cat physically patted signal post!');
assert.strictEqual(signalPatRots, 0, 'Zero whole-body rotation while patting signal post!');
assert.strictEqual(api.getState().displayedSignalAspect, 'green', 'Signal lamp switched to GREEN on paw tap!');

// Jump to 72% (>= 70%) held >= 1.5s -> cat alerts (!) and pats lamp to AMBER!
prismPctEl.textContent = '72%';
stepMs(1950, 25);
assert.strictEqual(api.getState().displayedSignalAspect, 'green', 'Lamp stays green before cat pat!');
for (let i = 0; i < 160; i++) {
  stepMs(40, 20);
  if (api.getState().displayedSignalAspect === 'amber' && api.getState().propTaskKind === null) break;
}
assert.strictEqual(api.getState().displayedSignalAspect, 'amber', 'Signal lamp switched to AMBER upon cat paw tap!');

// Jump to 92% (>= 90%) held >= 1.5s -> cat alerts (!) and pats lamp to RED!
prismPctEl.textContent = '92%';
stepMs(1950, 25);
assert.strictEqual(api.getState().displayedSignalAspect, 'amber', 'Lamp stays amber until cat pats it to red!');
for (let i = 0; i < 160; i++) {
  stepMs(40, 20);
  if (api.getState().displayedSignalAspect === 'red' && api.getState().propTaskKind === null) break;
}
assert.strictEqual(api.getState().displayedSignalAspect, 'red', 'Signal lamp switched to RED upon cat paw tap!');

// Transient '—' placeholder while on RED (92%) MUST hold RED and NOT send cat to pat green!
prismPctEl.textContent = '—';
stepMs(2000, 25);
assert.strictEqual(api.getState().contextDetected, false, 'Temporarily undetected during Prism em-dash');
assert.strictEqual(api.getState().displayedSignalAspect, 'red', 'Holds RED lamp aspect during transient em-dash');
assert.strictEqual(api.getState().desiredSignalAspect, 'red', 'Desired aspect holds current lamp aspect when undetected');
assert.strictEqual(api.getState().propTaskKind, null, 'ZERO spurious pat when Prism shows em-dash!');
prismPctEl.textContent = '92%';
stepMs(500, 25);
assert.strictEqual(api.getState().displayedSignalAspect, 'red', 'Still RED after Prism recovers 92%');

// Switching conversation (92% RED chat -> '—' -> new 25% chat) MUST silently align to GREEN with ZERO cat pat!
convView.setAttribute('data-cascade-id', '22222222-2222-4222-8222-222222222222');
prismPctEl.textContent = '—';
stepMs(450, 25);
assert.strictEqual(api.getState().propTaskKind, null, 'No pat during conversation switch em-dash');
prismPctEl.textContent = '25%';
stepMs(600, 25);
assert.strictEqual(api.getState().displayedSignalAspect, 'green', 'New conversation silently aligns to GREEN!');
assert.strictEqual(api.getState().propTaskKind, null, 'ZERO redundant sprint/pat on conversation switch!');
stepMs(1500, 25); // clear conversation-switch silent align grace window

// Raise back to 92% briefly so TEST 3A can verify Prism telemetry snapshot priority -> 40%
prismPctEl.textContent = '92%';
stepMs(1950, 25);
for (let i = 0; i < 160; i++) {
  stepMs(40, 20);
  if (api.getState().displayedSignalAspect === 'red' && api.getState().propTaskKind === null) break;
}
assert.strictEqual(api.getState().displayedSignalAspect, 'red', 'Back at RED before TEST 3A');

// TEST 3A: Obsidian Prism telemetry snapshot API takes priority & beats agy-beautify dock when both exist!
const beautifyDock = new MockElement('div', { id: 'agy-beautify-sidebar-dock' });
const beautifyShadow = new MockElement('div');
const pctEl = new MockElement('span', { id: 'dkPctVal', textContent: '55%' });
beautifyShadow.appendChild(pctEl);
beautifyDock.shadowRoot = beautifyShadow;
doc.body.appendChild(beautifyDock);
sandbox.window.__agPrismTelemetry = {
  getSnapshotForBar: () => ({ speed: { latestTps: 88.4, context: { usedFraction: 0.4, maxTokens: 200000 } } }),
};
stepMs(1950, 25);
assert.strictEqual(api.getState().contextSource, 'obsidian-prism', 'Obsidian Prism takes priority over agy-beautify');
assert.strictEqual(api.getState().contextPct, 40, 'Reads usedFraction=0.4 from __agPrismTelemetry.getSnapshotForBar');
assert.strictEqual(api.getState().tokPerSec, 88.4, 'Reads latestTps=88.4 from __agPrismTelemetry.getSnapshotForBar');
for (let i = 0; i < 160; i++) {
  stepMs(40, 20);
  if (api.getState().displayedSignalAspect === 'green' && api.getState().propTaskKind === null) break;
}
assert.strictEqual(api.getState().displayedSignalAspect, 'green', 'Signal lamp switched back to GREEN upon cat paw tap!');

// TEST 3A2: __agCsPulseBridgeInst.getDebugState() works even if pulse bar DOM is temporarily absent; removing Prism falls back cleanly to agy-beautify!
delete sandbox.window.__agPrismTelemetry;
prismBar.remove();
sandbox.window.__agCsPulseBridgeInst = {
  getDebugState: () => ({ attached: true, usedFraction: 0.42, maxTokens: 200000, latestTps: 51.2 }),
};
stepMs(420, 25);
assert.strictEqual(api.getState().contextSource, 'obsidian-prism', 'Reads Obsidian Prism via __agCsPulseBridgeInst.getDebugState()');
assert.strictEqual(api.getState().contextPct, 42, 'Reads 42% from __agCsPulseBridgeInst');

delete sandbox.window.__agCsPulseBridgeInst;
stepMs(420, 25);
assert.strictEqual(api.getState().contextSource, 'agy-beautify', 'Falls back cleanly to agy-beautify when Obsidian Prism is absent');
assert.strictEqual(api.getState().contextPct, 55, 'Reads 55% from agy-beautify fallback');

// Restore Obsidian Prism pulse bar at 40% for remaining tests
prismPctEl.textContent = '40%';
convView.appendChild(prismBar);
stepMs(420, 25);
assert.strictEqual(api.getState().contextSource, 'obsidian-prism', 'Switches right back to obsidian-prism when restored');

// ---- TEST 3B: Coffee cup & stretch zero-overlap spacing check ----
const stClear = api.getState();
const cupRight = stClear.cupX + bundle.meta.cupW;
assert.ok(stClear.coffeeSitX - 30 >= cupRight + 1, `sniff_1 paws (${stClear.coffeeSitX - 30}) clear cup right (${cupRight})`);
assert.ok(stClear.coffeeSitX - 24 >= cupRight + 7, `recoil paws (${stClear.coffeeSitX - 24}) clear cup right (${cupRight})`);
assert.ok(stClear.homeX - 29 >= cupRight + 8, `stretch_2 paws at homeX (${stClear.homeX - 29}) clear cup right (${cupRight})`);

// ---- TEST 3C: New Chat top-left pill bar avoidance (shift right when space allows, hide when ultra-narrow, snap back left when pills disappear!) ----
assert.strictEqual(api.getState().jarX, 10, 'Default jarX is 10 when no top-left pills exist');
assert.strictEqual(api.getState().leftObstructionLogX, 0, 'No left obstruction in normal chat');

const topPillBar = new MockElement('div', { 'data-testid': 'input-box-bottom-toolbar' }, { left: 100, top: 644, width: 220, height: 32 });
const hostPill = new MockElement('button', { textContent: '这台电脑' }, { left: 100, top: 644, width: 105, height: 30 });
const projPill = new MockElement('button', { textContent: 'PSCAD' }, { left: 213, top: 644, width: 83, height: 30 });
topPillBar.appendChild(hostPill);
topPillBar.appendChild(projPill);
// Insert BEFORE composerCard inside inputBox (exact Antigravity New Chat DOM structure!)
topPillBar.parentElement = inputBox;
inputBox.children.unshift(topPillBar);

stepMs(420, 25);
const stShifted = api.getState();
assert.ok(stShifted.leftObstructionLogX >= Math.ceil((196 + 8) / 1.5), `Detected top-left pill right edge (${stShifted.leftObstructionLogX})`);
assert.strictEqual(stShifted.jarVisible, true, 'Jar remains visible and shifts right of New Chat pills');
assert.strictEqual(stShifted.signalVisible, true, 'Signal post remains visible and shifts right of New Chat pills');
assert.strictEqual(stShifted.jarX, stShifted.leftObstructionLogX, 'Jar shifted cleanly to right of pills');
assert.strictEqual(stShifted.signalX, stShifted.jarX + bundle.meta.jarW + 7, 'Signal post shifted right alongside jar');
assert.ok(stShifted.signalX + 15 + 12 <= stShifted.homeX - 92, 'Shifted signal post stays cleanly clear of oil lantern');
assert.ok(stShifted.minPatrolX >= stShifted.signalX + 15 + 15, 'Cat patrol minX stays clear of shifted props & pills');

// Ultra-wide pills (cannot fit jar+signal before oil lantern) -> graceful hide fallback!
projPill._rect = { left: 213, top: 644, width: 165, height: 30 }; // right = 378 -> relRight = 278px -> logX = 191, lanX = 237 -> 191 + 41 + 12 = 244 > 237
stepMs(420, 25);
const stNarrow = api.getState();
assert.strictEqual(stNarrow.jarVisible, false, 'Jar gracefully hides when space between wide pills & lantern is too tight');
assert.strictEqual(stNarrow.signalVisible, false, 'Signal post gracefully hides alongside jar (never stranded on pills)');

// Remove top pill bar (entering an active conversation) -> snaps smoothly back to classic left corner!
topPillBar.remove();
stepMs(420, 25);
const stBackLeft = api.getState();
assert.strictEqual(stBackLeft.leftObstructionLogX, 0, 'Obstruction clears when pills disappear');
assert.strictEqual(stBackLeft.jarVisible, true, 'Jar restored on entering chat');
assert.strictEqual(stBackLeft.signalVisible, true, 'Signal post restored on entering chat');
assert.strictEqual(stBackLeft.jarX, 10, 'Jar returned to classic left x=10');
assert.strictEqual(stBackLeft.signalX, 10 + bundle.meta.jarW + 7, 'Signal post returned to classic left');
assert.strictEqual(stBackLeft.minPatrolX, 76, 'Full left patrol bound restored');

// Move cat back to homeX cleanly for day/night & settings tests
const catScreenX = 100 + api.getState().catX * 1.5;
dispatchBrowserEvent(makeEvent('click', { button: 0, clientX: catScreenX, clientY: 640 }));
stepMs(60, 20);
dispatchBrowserEvent(makeEvent('click', { button: 0, clientX: catScreenX, clientY: 640 }));
stepMs(3500, 25);
assert.strictEqual(api.getState().catX, api.getState().homeX, 'Cat returned to homeX');

// ---- TEST 4: 19:00 Day/Night ambience transition (18:59 Day vs 19:00 Night!) ----
mockHour = 18;
stepMs(2500, 50);
assert.strictEqual(api.getState().isNight, false, '18:00 is daytime');
assert.ok(api.getState().nightFactor < 0.05, `Daytime nightFactor near 0 (${api.getState().nightFactor})`);
resetDrawStats();
stepMs(64, 32);
const dayFireflies = drawStats.fireflyGlows;

mockHour = 19;
stepMs(2500, 50);
assert.strictEqual(api.getState().isNight, true, '19:00 enters nighttime ambience!');
assert.ok(api.getState().nightFactor > 0.95, `Nighttime nightFactor near 1 (${api.getState().nightFactor})`);
resetDrawStats();
stepMs(64, 32);
const nightFireflies = drawStats.fireflyGlows;
assert.ok(nightFireflies > dayFireflies, `More glowing fireflies at 19:00+ night (${nightFireflies}) than daytime (${dayFireflies})`);

// Manual day/night override
api.updateSettings({ dayNightMode: 'day' });
assert.strictEqual(api.getState().isNight, false, 'Manual day override works even at 19:00');
api.updateSettings({ dayNightMode: 'auto' });

// ---- TEST 5: Right-click signal post opens settings popover + Escape closes + Hide/Restore pill ----
const sigHit = doc.querySelector('.scc-signal-hitbox');
const sigScreenX = 100 + (api.getState().signalX + 7.5) * 1.5;
const rcSig = makeEvent('contextmenu', { button: 2, clientX: sigScreenX, clientY: 645, target: sigHit });
dispatchBrowserEvent(rcSig);
assert.strictEqual(rcSig.defaultPrevented, true);
assert.strictEqual(rcSig.immediateStopped, true);
assert.strictEqual(api.getState().settingsOpen, true, 'Right-click on signal post opens settings popover');
assert.ok((doc.querySelector('.scc-set-foot span')?.textContent || '').includes('(Prism)'), 'Settings footer shows (Prism) source');

// Collapsible interaction cheat sheet inside settings popover
const helpToggle = doc.querySelector('.scc-set-help-toggle');
assert.ok(helpToggle, 'Collapsible help toggle exists in settings');
helpToggle.dispatchEvent(makeEvent('click', { target: helpToggle }));
assert.strictEqual(api.getState().helpOpen, true, 'Help cheat sheet expands cleanly');
assert.ok(doc.querySelector('.scc-set-help-body'), 'Help body rendered');

dispatchBrowserEvent(makeEvent('keydown', { key: 'Escape' }));
assert.strictEqual(api.getState().settingsOpen, false, 'Escape closes settings popover');

// Hide pet cleanly -> skips rendering & pointermove rect reads completely -> click restore pill brings back!
api.updateSettings({ hidden: true });
assert.strictEqual(api.getState().hidden, true);
const rBeforeHide = api.getState().renderedFrames;
drawStats.stageRectReads = 0;
dispatchBrowserEvent(makeEvent('pointermove', { clientX: 250, clientY: 640 }));
assert.strictEqual(drawStats.stageRectReads, 0, 'Hidden short-circuits pointermove with 0 layout reads');
stepMs(400, 20);
assert.strictEqual(api.getState().renderedFrames, rBeforeHide, 'Zero canvas renders while hidden');
const restorePill = doc.querySelector('.scc-restore-pill');
assert.ok(restorePill, 'Restore pill exists');
restorePill.dispatchEvent(makeEvent('click', { target: restorePill }));
assert.strictEqual(api.getState().hidden, false, '1-click restore pill brings cat back!');

// ---- TEST 6: Station Bell Chime (default OFF, opt-in ON on task done & waiting approval!) ----
assert.strictEqual(api.getSettings().bellSound, false, 'Bell sound defaults to OFF');
const stopBtn = new MockElement('button', { 'data-testid': 'stop-button' }, { left: 500, top: 700, width: 28, height: 28 });
inputBox.appendChild(stopBtn);
stepMs(1400, 50); // streaming for 1.4s
stopBtn.remove();
stepMs(500, 50); // finished -> done!
assert.strictEqual(drawStats.audioOscCount, 0, 'Silent when bellSound is OFF!');

// Enable bellSound -> task finish triggers Web Audio chime!
api.updateSettings({ bellSound: true });
inputBox.appendChild(stopBtn);
stepMs(1400, 50);
stopBtn.remove();
stepMs(500, 50);
assert.ok(drawStats.audioOscCount >= 3, `Web Audio bell synthesized on task done (${drawStats.audioOscCount} oscs)`);
assert.strictEqual(api.getState().lastBellKind, 'done');

// Waiting approval triggers double-note chime!
const prevOsc = drawStats.audioOscCount;
const approveCard = new MockElement('div', { 'data-testid': 'interaction-takeover-card' }, { left: 200, top: 300, width: 300, height: 100 });
convView.appendChild(approveCard);
stepMs(500, 50);
assert.ok(drawStats.audioOscCount >= prevOsc + 6, 'Double-note chime synthesized on approval waiting');
assert.strictEqual(api.getState().lastBellKind, 'waiting');
approveCard.remove();
stepMs(500, 50);

// ---- TEST 7: Multi-window storage event sync (pretendSleep + settings) ----
dispatchBrowserEvent(makeEvent('storage', { key: 'station-cafe-cat:pretend-sleep', newValue: '1' }));
assert.strictEqual(api.getState().pretendSleep, true, 'Cross-window sleep synced immediately');
dispatchBrowserEvent(makeEvent('storage', { key: 'station-cafe-cat:pretend-sleep', newValue: '0' }));
assert.strictEqual(api.getState().pretendSleep, false, 'Cross-window wake synced immediately');

const remoteSettings = JSON.stringify({ ...api.getSettings(), focusMode: true, amberThreshold: 65, redThreshold: 85 });
dispatchBrowserEvent(makeEvent('storage', { key: 'station-cafe-cat:settings:v2', newValue: remoteSettings }));
assert.strictEqual(api.getSettings().focusMode, true, 'Cross-window focusMode synced');
assert.strictEqual(api.getSettings().amberThreshold, 65, 'Cross-window amberThreshold synced');

// ---- TEST 8: Torso-locked zero-rotation local animation regression check ----
api.updateSettings({ focusMode: false });
stepMs(7500, 50); // wait past 7s task-complete chime & wake stretch
const lanHit = doc.querySelector('.scc-lantern-hitbox');
const lanScreenX = 100 + (api.getState().homeX - 92 + 10) * 1.5;
dispatchBrowserEvent(makeEvent('click', { button: 0, clientX: lanScreenX, clientY: 640, target: lanHit }));
assert.strictEqual(api.getState().lanternOff, true, 'Lantern extinguished cleanly');
let batRots = 0;
let sawBat = false;
for (let i = 0; i < 160; i++) {
  resetDrawStats();
  stepMs(50, 25);
  if (api.getState().act === 'prop_bat') {
    sawBat = true;
    batRots += drawStats.rotateCalls;
  }
  if (!api.getState().lanternOff && api.getState().act === 'sit') break;
}
assert.ok(sawBat, 'Lantern patting still works cleanly in v12.0');
assert.strictEqual(api.getState().lanternOff, false, 'Cat patted lantern back ON');
assert.strictEqual(batRots, 0, 'Zero unwanted whole-body rotation during prop_bat');

api.destroy();
console.log('ALL v12.3 OBSIDIAN PRISM + ARCHITECTURE + PERF + IMMERSIVE SUITE TESTS PASSED!', {
  version: pluginJson.version,
  pointerDedup: 'pointer-only, 1 stageRect read/move, 0 when hidden',
  reviewTailScan: '0 layout reads on 80 historical Copy buttons',
  initialMountSignalSync: '78% -> amber silently, then live crossings pat!',
  collapsibleHelpAndReadme: 'verified',
  cupClearance: {
    sniff1PawsGap: (stClear.coffeeSitX - 30) - cupRight,
    recoilPawsGap: (stClear.coffeeSitX - 24) - cupRight,
    stretch2PawsGap: (stClear.homeX - 29) - cupRight,
  },
  dayNight19hCutoff: { dayFireflies, nightFireflies },
  bellChimeDefaultOffAndOptIn: 'verified',
  multiWindowStorageSync: 'verified',
  torsoLockedZeroRotations: batRots,
});
