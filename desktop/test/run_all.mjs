import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const { DesktopEventBus } = require(path.join(ROOT, 'src', 'core', 'event_bus.js'));
const { HandoffCoordinator } = require(path.join(ROOT, 'src', 'core', 'handoff_coordinator.js'));
const { WinBridgeClient } = require(path.join(ROOT, 'src', 'bridge', 'win_bridge_client.js'));
const { LocalEventServer } = require(path.join(ROOT, 'src', 'api', 'event_server.js'));
const { ProviderRegistry } = require(path.join(ROOT, 'src', 'providers', 'registry.js'));
const { AntigravityProvider, detectWaitingStepFromActiveRows } = require(path.join(ROOT, 'src', 'providers', 'antigravity_provider.js'));
const { SystemIdleProvider } = require(path.join(ROOT, 'src', 'providers', 'system_idle_provider.js'));
const { MediaAudioProvider } = require(path.join(ROOT, 'src', 'providers', 'media_audio_provider.js'));
const { FileDropProvider, classifyFileKind, resolveDynamicSlot5, formatBytes } = require(path.join(ROOT, 'src', 'providers', 'file_drop_provider.js'));
const { normalizeSettings, saveSettings, loadSettings } = require(path.join(ROOT, 'src', 'main', 'settings_store.js'));
const ActionMatrix = require(path.join(ROOT, 'src', 'renderer', 'action_matrix.js'));
const ShelfPlanks = require(path.join(ROOT, 'src', 'renderer', 'shelf_planks.js'));
const FireflyHunt = require(path.join(ROOT, 'src', 'renderer', 'firefly_hunt.js'));
const HandoffStage = require(path.join(ROOT, 'src', 'renderer', 'handoff_stage.js'));

async function run() {
  // ---- TEST 1: Desktop Sprite Bundle (259 frames lossless WebP: 171 base + ALL 11 native carry variants x 8 frames!) ----
  const bundlePath = path.join(ROOT, 'assets', 'desktop_sprites_bundle.json');
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
  const keys = Object.keys(bundle.sprites || {});
  assert.strictEqual(keys.length, 259, `Expected 259 desktop sprites (all 12 file kinds native!), got ${keys.length}`);
  assert.strictEqual(bundle.meta?.encoding, 'webp-lossless', 'Uses bit-exact lossless WebP encoding for smaller bundle & faster decode');
  assert.match(String(bundle.sprites.idle_torso || ''), /^data:image\/webp;base64,/, 'Base sprites encoded as lossless WebP');
  const nativeKindsExpected = ['app', 'archive', 'audio', 'code', 'doc', 'folder', 'image', 'pdf', 'ppt', 'sheet', 'video'];
  assert.deepStrictEqual(bundle.meta?.nativeCarryKinds, nativeKindsExpected, 'All 11 non-default file kinds have native carry sprites!');
  const allKinds = [...nativeKindsExpected, 'default'];
  for (const kind of allKinds) {
    assert.match(String(bundle.sprites[`file_prop_${kind}`] || ''), /^data:image\/(png|webp);base64,/, `Missing file_prop_${kind}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'drag_icons', `${kind}.png`)), `Missing drag icon ${kind}.png`);
  }
  for (const kind of nativeKindsExpected) {
    for (const rk of [`carry_${kind}_hold_0`, `carry_${kind}_bite_0`, `carry_${kind}_walk_0`, `carry_${kind}_walk_3`, `peek_carry_${kind}_0`, `peek_carry_${kind}_1`]) {
      assert.match(String(bundle.sprites[rk] || ''), /^data:image\/(png|webp);base64,/, `Missing native carry sprite ${rk}`);
    }
  }

  // ---- TEST 2: Settings Normalization & Persistence (dock pose memory + cleaned legacy fileDropMode) ----
  const tmpCfg = path.join(os.tmpdir(), `scc-desk-set-${Date.now()}.json`);
  const saved = saveSettings({
    scale: 2.0, breakMinutes: 30, bellVolume: 'soft', muteUntil: 1800000000000,
    musicGrooveEnabled: false, followActiveDisplay: true, stayInPlace: true,
    facingLock: 'left', timerDisplayMode: 'hover', launchWithAntigravity: false,
    dndBlacklist: ['PowerPNT.EXE', 'obs64', 'powerpnt'],
    dockSurface: 'shelf', dockXRatio: 0.72, dockPeekYRatio: 0.48, dockShelfYRatio: 0.36,
  }, tmpCfg);
  assert.strictEqual(saved.scale, 2.0);
  assert.strictEqual(saved.breakMinutes, 30);
  assert.strictEqual(saved.bellVolume, 'soft');
  assert.strictEqual(saved.bellSound, true);
  assert.strictEqual(saved.musicGrooveEnabled, false);
  assert.strictEqual(saved.stayInPlace, true, 'Persists stayInPlace stationary mode');
  assert.strictEqual(saved.facingLock, 'left', 'Persists facingLock preference');
  assert.strictEqual(saved.timerDisplayMode, 'hover', 'Persists timerDisplayMode preference');
  assert.strictEqual(saved.launchWithAntigravity, false, 'Persists launchWithAntigravity opt-out');
  assert.strictEqual(normalizeSettings({}).launchWithAntigravity, true, 'Defaults launchWithAntigravity to true');
  assert.deepStrictEqual(saved.dndBlacklist, ['powerpnt', 'obs64'], 'Normalizes & deduplicates per-app DND blacklist');
  assert.strictEqual('fileDropMode' in saved, false, 'Removed legacy unused fileDropMode');
  assert.strictEqual('allowWindowPerch' in saved, false, 'Removed obsolete auto-window-perch setting');
  assert.strictEqual(saved.dockSurface, 'shelf', 'Persists free floating wooden shelf dock pose');
  assert.strictEqual(saved.dockXRatio, 0.72);
  assert.strictEqual(saved.dockPeekYRatio, 0.48);
  assert.strictEqual(saved.dockShelfYRatio, 0.36);
  const reloaded = loadSettings(tmpCfg);
  assert.strictEqual(reloaded.bellVolume, 'soft');
  assert.strictEqual(reloaded.dockSurface, 'shelf');
  assert.strictEqual(reloaded.dockShelfYRatio, 0.36);
  assert.strictEqual(normalizeSettings({ bellVolume: 'mute' }).bellSound, false);
  assert.strictEqual(normalizeSettings({ dockXRatio: 5, dockPeekYRatio: -2 }).dockXRatio, 0.95, 'Clamps out-of-range dockXRatio');
  fs.rmSync(tmpCfg, { force: true });

  // ---- TEST 2B: Centralized Action Priority & Carry Compatibility Matrix ----
  assert.strictEqual(ActionMatrix.canStartRandomIdleAction('groom', true), false, 'Forbids random groom while carrying file');
  assert.strictEqual(ActionMatrix.canStartRandomIdleAction('stretch', true), false, 'Forbids random stretch while carrying file');
  assert.strictEqual(ActionMatrix.canStartRandomIdleAction('perch', true), false, 'Forbids random window perch while carrying file');
  assert.strictEqual(ActionMatrix.canStartRandomIdleAction('walk', true), true, 'Allows gentle walk patrol while carrying file');
  assert.strictEqual(ActionMatrix.shouldCancelActOnCarryReceive('groom', 'taskbar'), true, 'Cancels groom when receiving a file on taskbar');
  assert.strictEqual(ActionMatrix.canAutoIdleSleep({ carried: { count: 1 }, surface: 'taskbar' }), false, 'Forbids auto-sleep while carrying file');
  assert.strictEqual(ActionMatrix.canPlayMusicGroove({ carried: { count: 1 }, musicActive: true, act: 'sit', surface: 'taskbar' }, { musicGrooveEnabled: true }), false, 'Forbids music groove while carrying file');
  assert.strictEqual(ActionMatrix.isNativeCarryDisplayed({ carried: { count: 1 }, surface: 'peek_right', act: 'peek', peekLeanProgress: 0 }, { peek_carry_0: {} }), true, 'Displays native peek_carry on calm side-edge peek');
  assert.strictEqual(ActionMatrix.isNativeCarryDisplayed({ carried: { count: 1 }, surface: 'peek_right', act: 'peek_ring', peekLeanProgress: 1 }, { peek_carry_0: {} }), false, 'Tucks letter away cleanly during side-edge bell ringing');
  assert.strictEqual(ActionMatrix.isNativeCarryDisplayed({ carried: { count: 1 }, surface: 'taskbar', act: 'ring' }, { carry_hold_0: {} }), false, 'Tucks letter away cleanly during taskbar bell ringing');
  assert.strictEqual(ActionMatrix.isNativeCarryDisplayed({ carried: { count: 1 }, surface: 'shelf', act: 'sit' }, { carry_hold_0: {} }), true, 'Displays native mouth-carry seamlessly on floating dark-wood shelf');
  assert.strictEqual(ActionMatrix.canAutoIdleSleep({ carried: { count: 0 }, surface: 'taskbar', dragApproaching: true }), false, 'Freezes auto-sleep when file drag approaches within 240px');
  assert.strictEqual(ActionMatrix.canPlayMusicGroove({ carried: { count: 0 }, musicActive: true, act: 'sit', surface: 'shelf', dragApproaching: true }, { musicGrooveEnabled: true }), false, 'Freezes music groove when file drag approaches');
  assert.strictEqual(ActionMatrix.canAutoIdleSleep({ carried: { count: 0 }, surface: 'taskbar', holdingFish: true }), false, 'Forbids auto-sleep while user is holding a fish treat on cursor');
  assert.strictEqual(ActionMatrix.canPlayMusicGroove({ carried: { count: 0 }, musicActive: true, act: 'sit', surface: 'shelf', holdingFish: true }, { musicGrooveEnabled: true }), false, 'Forbids music groove while user is holding a fish treat on cursor');
  assert.strictEqual(ActionMatrix.canStartAutonomousMove({ dragApproaching: false, holdingFish: false }, { stayInPlace: false }), true, 'Allows autonomous walk/run when stayInPlace is off');
  assert.strictEqual(ActionMatrix.canStartAutonomousMove({ dragApproaching: false, holdingFish: false }, { stayInPlace: true }), false, 'Blocks autonomous walk/run when stayInPlace is enabled');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'shelf', act: 'sit' }, { facingLock: 'left' }), -1, 'Locks resting sit facing left');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'taskbar', act: 'groom' }, { facingLock: 'right' }), 1, 'Locks resting groom facing right');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'shelf', act: 'walk' }, { facingLock: 'left' }), null, 'Does NOT override facing while walking');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'shelf', act: 'run' }, { facingLock: 'left' }), null, 'Does NOT override facing while running');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'shelf', act: 'sit', fireflyActive: true }, { facingLock: 'left' }), null, 'Does NOT override facing during firefly hunt');
  assert.strictEqual(ActionMatrix.resolveRestingFacing({ surface: 'shelf', act: 'sit', holdingFish: true }, { facingLock: 'left' }), null, 'Does NOT override facing while tracking held fish');
  assert.strictEqual(ActionMatrix.getInwardFacingForX(2200, { workLeft: 0, workRight: 2560 }), -1, 'Right-side placement defaults to facing inward (left)');
  assert.strictEqual(ActionMatrix.getInwardFacingForX(300, { workLeft: 0, workRight: 2560 }), 1, 'Left-side placement defaults to facing inward (right)');

  // ---- TEST 3: Handoff Coordinator (Zero Double-Cat + Emerge/Return + Standalone + Fullscreen) ----
  const bus = new DesktopEventBus();
  const handoffEvents = [];
  bus.on('handoff:mode', (e) => handoffEvents.push(e));
  const handoff = new HandoffCoordinator({ bus, autoHideFullscreen: true, forceDesktopAlways: false });

  const agRect = { left: 200, top: 100, right: 1200, bottom: 900, width: 1000, height: 800 };
  handoff.updatePluginBridge({ alive: true, visible: true, hiddenByUser: false });
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: true, foreground: true, visible: true, composerVisible: true, minimized: false, rect: agRect },
  });
  assert.strictEqual(handoff.mode, 'docked_in_antigravity', 'Docked when Antigravity is foreground');

  // Clicking desktop or side window while Antigravity composer is STILL visible (unoccluded) MUST stay docked (NO DOUBLE CAT!)
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: true, foreground: false, visible: true, composerVisible: true, minimized: false, rect: agRect },
  });
  assert.strictEqual(handoff.mode, 'docked_in_antigravity', 'Stays docked when Antigravity composer is still visibly unoccluded on screen (zero double cat!)');

  // Another window covers Antigravity composer area (composerVisible=false) -> desktop cat emerges!
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: true, foreground: false, visible: true, composerVisible: false, minimized: false, rect: agRect },
  });
  assert.strictEqual(handoff.mode, 'desktop_companion', 'Switches to desktop_companion once Antigravity composer is actually occluded');
  const emergeEv = handoffEvents[handoffEvents.length - 1];
  assert.strictEqual(emergeEv.emergingFromAg, true, 'Flags emergingFromAg=true for jump-out animation');
  assert.deepStrictEqual(emergeEv.exitRect, agRect, 'Preserves Antigravity edge rect');

  // Return to Antigravity -> desktop cat hops back in!
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: true, foreground: true, visible: true, composerVisible: true, minimized: false, rect: agRect },
  });
  assert.strictEqual(handoff.mode, 'docked_in_antigravity');
  assert.strictEqual(handoffEvents[handoffEvents.length - 1].returningToAg, true, 'Flags returningToAg=true');

  // Minimize Antigravity -> emerges again even though rect is null while minimized!
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: true, foreground: false, visible: false, composerVisible: false, minimized: true, rect: null },
  });
  assert.strictEqual(handoff.mode, 'desktop_companion');
  assert.deepStrictEqual(handoff.lastAgRect, agRect, 'Keeps cached lastAgRect across minimization');

  // Fullscreen video / game -> hides automatically
  handoff.updateWinState({
    fullscreenActive: true,
    antigravity: { running: true, foreground: false, visible: false, composerVisible: false, minimized: true, rect: null },
  });
  assert.strictEqual(handoff.mode, 'hidden_fullscreen', 'Hides cleanly during fullscreen apps');

  // Per-app DND blacklist -> hides cleanly when blacklisted process is foreground!
  handoff.updateSettings({ dndBlacklist: ['powerpnt', 'obs64'] });
  handoff.updateWinState({
    fullscreenActive: false,
    foreground: { processName: 'POWERPNT.EXE', isShell: false },
    antigravity: { running: false, foreground: false, visible: false, composerVisible: false, minimized: false, rect: null },
  });
  assert.strictEqual(handoff.mode, 'hidden_dnd', 'Hides cleanly when a DND-blacklisted app is foreground');
  handoff.updateSettings({ dndBlacklist: [] });

  // Close Antigravity completely -> standalone desktop pet mode!
  handoff.pluginBridge.updatedAt = 0;
  handoff.updateWinState({
    fullscreenActive: false,
    antigravity: { running: false, foreground: false, visible: false, composerVisible: false, minimized: false, rect: null },
  });
  assert.strictEqual(handoff.mode, 'standalone', 'Stays alive in standalone mode when Antigravity exits');

  // Temporary manual hide toggle -> overrides standalone/companion immediately and restores cleanly!
  handoff.setManualHidden(true);
  assert.strictEqual(handoff.mode, 'hidden_manual', 'Temporary hide switches coordinator to hidden_manual');
  handoff.setManualHidden(false);
  assert.strictEqual(handoff.mode, 'standalone', 'Cancelling temporary hide restores previous desktop mode');

  // ---- TEST 4: Open Local Event API (Auth + External Script Trigger + Bridge Sync) ----
  const signals = [];
  bus.on('provider:signal', (s) => signals.push(s));
  let bridgeCalls = 0;
  const tmpBridgeFile = path.join(os.tmpdir(), `scc-bridge-${Date.now()}.json`);
  const srv = new LocalEventServer({
    bus,
    bridgeFile: tmpBridgeFile,
    onAntigravityBridge: () => { bridgeCalls++; },
  });
  const port = await srv.start();
  assert.ok(port > 0, 'Local Event Server bound on loopback port');
  const bf = JSON.parse(fs.readFileSync(tmpBridgeFile, 'utf8'));
  assert.strictEqual(bf.port, port);

  // Unauthenticated request rejected
  const unauth = await fetch(`http://127.0.0.1:${port}/api/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'notify', kind: 'done' }),
  });
  assert.strictEqual(unauth.status, 401, 'Rejects unauthorized local API requests');

  // Authenticated external trigger accepted & routed to Event Bus
  const authRes = await fetch(`http://127.0.0.1:${port}/api/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bf.token}` },
    body: JSON.stringify({ type: 'notify', kind: 'done', badge: 'envelope', source: 'build-script' }),
  });
  assert.strictEqual(authRes.status, 200);
  assert.ok(signals.some((s) => s.provider === 'build-script' && s.type === 'notify'), 'External script signal delivered to bus');

  const brRes = await fetch(`http://127.0.0.1:${port}/api/bridge/antigravity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bf.token}` },
    body: JSON.stringify({ alive: true, visible: true }),
  });
  assert.strictEqual(brRes.status, 200);
  assert.strictEqual(bridgeCalls, 1, 'Antigravity plugin bridge endpoint wired cleanly');
  await srv.stop();
  assert.strictEqual(fs.existsSync(tmpBridgeFile), false, 'Cleans up bridge.json on clean stop');

  // ---- TEST 5: Antigravity Task Completion (Protobuf step_payload check -> ZERO premature rings on mid-turn planner steps!) ----
  const { DatabaseSync } = await import('node:sqlite');
  const tmpConvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scc-ag-db-'));
  const cid = '12345678-1234-4123-8123-1234567890ab';
  const dbPath = path.join(tmpConvDir, `${cid}.db`);

  // Proper varint protobuf builder for step_type=15 field 20 (field 7 = toolCall, field 8 = final reply text)
  const encVarint = (n) => {
    const out = [];
    let v = n >>> 0;
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
    out.push(v);
    return Buffer.from(out);
  };
  const pbFieldBytes = (fn, buf) => Buffer.concat([encVarint((fn << 3) | 2), encVarint(buf.length), buf]);
  const makePlannerPayload = ({ toolCalls = 0, reply = '' }) => {
    const parts = [];
    for (let i = 0; i < toolCalls; i++) parts.push(pbFieldBytes(7, Buffer.from(`tc${i}`)));
    if (reply) parts.push(pbFieldBytes(8, Buffer.from(reply, 'utf8')));
    return pbFieldBytes(20, Buffer.concat(parts));
  };

  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB);');
  db.prepare('INSERT INTO steps VALUES (1, 14, 3, NULL)').run();
  db.close();

  const agProv = new AntigravityProvider({ bus, conversationDirs: [tmpConvDir], pollIntervalMs: 50000, sqliteQuietMs: 3500 });
  const tBase = Date.now();
  agProv._scan(true, tBase);

  // Mid-turn planner step (step_type=15, status=3) dispatching 3 tool calls with NO final reply!
  const dbMid = new DatabaseSync(dbPath);
  dbMid.prepare('INSERT INTO steps VALUES (2, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 3, reply: '' }));
  dbMid.close();
  const doneBeforeMid = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  agProv._scan(false, tBase + 1000);
  agProv._scan(false, tBase + 18000); // Even after 18s pause, mid-turn planner step MUST NOT ring!
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeMid,
    'Mid-turn step_type=15 with toolCallCount > 0 MUST NEVER prematurely ring completion bell!'
  );

  // Tool step running (step_type=132, status=2)
  const db2 = new DatabaseSync(dbPath);
  db2.prepare('INSERT INTO steps VALUES (3, 132, 2, NULL)').run();
  db2.close();
  agProv._scan(false, tBase + 19000);

  // Step enters waiting-approval (status=4) -> immediate approval alert!
  const db3 = new DatabaseSync(dbPath);
  db3.prepare('UPDATE steps SET status = 4 WHERE idx = 3').run();
  db3.close();
  agProv._scan(false, tBase + 20000);
  assert.ok(
    signals.some((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'approval'),
    'Detects waiting-approval (status=4) from native SQLite without UI!'
  );

  // Tool step finishes (step_type=132, status=3) -> inter-step gap MUST NOT ring completion bell!
  const doneBeforeGap = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  const db4 = new DatabaseSync(dbPath);
  db4.prepare('UPDATE steps SET status = 3 WHERE idx = 3').run();
  db4.close();
  agProv._scan(false, tBase + 23000);
  agProv._scan(false, tBase + 35000);
  const doneAfterToolGap = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  assert.strictEqual(doneAfterToolGap, doneBeforeGap, 'Tool step finishing (step_type=132) MUST NOT prematurely ring completion bell!');

  // True final reply step finishes (step_type=15, status=3, toolCalls=0, reply='Done!'): waits quiet >= 3.5s -> rings once!
  const db5 = new DatabaseSync(dbPath);
  db5.prepare('INSERT INTO steps VALUES (4, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: 'Done!' }));
  db5.close();
  agProv._scan(false, tBase + 36000);
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeGap,
    'Waits for quiet confirmation after true final reply step before ringing'
  );
  agProv._scan(false, tBase + 41000);
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeGap + 1,
    'Rings once after true final reply step settles quietly!'
  );

  // Authoritative LS runState transition (RUN_STATE_RUNNING -> RUN_STATE_IDLE) triggers exact single completion ring!
  const doneBeforeLs = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] }); // seed
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.lsRunStates.get(cid).runningSince = Date.now() - 3000;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeLs + 1,
    'Authoritative ConversationService RUN_STATE_RUNNING -> RUN_STATE_IDLE rings cleanly!'
  );

  // ---- TEST 5B: Mid-Task Background Command & Subagent Wait MUST NEVER Ring Prematurely! ----
  const doneBeforeBg = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  // Step 5 starts a background task `${cid}/task-5`, Step 6 sends an interim status reply while waiting!
  const dbBg1 = new DatabaseSync(dbPath);
  dbBg1.prepare('INSERT INTO steps VALUES (5, 132, 3, ?)').run(Buffer.from(`Tool is running as a background task with task id: ${cid}/task-5`, 'utf8'));
  dbBg1.prepare('INSERT INTO steps VALUES (6, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: '正在打包 StationCafeCat.exe，稍后汇报。' }));
  dbBg1.close();
  // Both SQLite fallback (even after 15s quiet) AND authoritative RUN_STATE_RUNNING->IDLE MUST stay silent!
  agProv._scan(false, tBase + 50000);
  agProv._scan(false, tBase + 66000);
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.lsRunStates.get(cid).runningSince = Date.now() - 4000;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeBg,
    'Interim reply while background task is open MUST NEVER prematurely ring!'
  );
  // Step 7 is a "still running" progress ping (type=101) + Step 8 another interim reply -> STILL MUST NOT ring!
  const dbBg2 = new DatabaseSync(dbPath);
  dbBg2.prepare('INSERT INTO steps VALUES (7, 101, 3, ?)').run(Buffer.from(`Task id "${cid}/task-5" is still running after 120s`, 'utf8'));
  dbBg2.prepare('INSERT INTO steps VALUES (8, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: '仍在构建中...' }));
  dbBg2.close();
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeBg,
    'Still-running progress ping MUST NOT clear pending background task!'
  );
  // Step 9 background task finishes + Step 10 true final reply -> rings cleanly ONCE!
  const dbBg3 = new DatabaseSync(dbPath);
  dbBg3.prepare('INSERT INTO steps VALUES (9, 101, 3, ?)').run(Buffer.from(`Task id "${cid}/task-5" finished with result: ok`, 'utf8'));
  dbBg3.prepare('INSERT INTO steps VALUES (10, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: '全部打包并验证完成！' }));
  dbBg3.close();
  agProv.lsRunStates.get(cid).lastDoneAt = 0;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeBg + 1,
    'Rings cleanly ONCE after background task finishes and true final reply lands!'
  );
  const lastDoneSig = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').at(-1);
  assert.strictEqual(lastDoneSig?.payload?.preview, '全部打包并验证完成！', 'Includes clean context-aware reply summary preview on bell signal');

  // Subagent launch (invoke_subagent) + interim reply -> MUST NOT ring until subagent completion step_type=101 arrives!
  const subCid = '6ce0ac7e-45c9-480b-9aea-2cb1237fc7bb';
  const doneBeforeSub = signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length;
  const dbSub1 = new DatabaseSync(dbPath);
  dbSub1.prepare('INSERT INTO steps VALUES (11, 132, 3, ?)').run(
    Buffer.from(`invoke_subagent brain/${subCid}/.system_generated/logs/transcript.jsonl`, 'utf8')
  );
  dbSub1.prepare('INSERT INTO steps VALUES (12, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: '已派发画师子代理，等待出图...' }));
  dbSub1.close();
  agProv.lsRunStates.get(cid).lastDoneAt = 0;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.lsRunStates.get(cid).runningSince = Date.now() - 4000;
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeSub,
    'Interim reply while subagent is running MUST NEVER prematurely ring!'
  );
  const dbSub2 = new DatabaseSync(dbPath);
  dbSub2.prepare('INSERT INTO steps VALUES (13, 101, 3, ?)').run(Buffer.from(`sender=${subCid} subagent finished`, 'utf8'));
  dbSub2.prepare('INSERT INTO steps VALUES (14, 15, 3, ?)').run(makePlannerPayload({ toolCalls: 0, reply: '子代理出图已完成！' }));
  dbSub2.close();
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_RUNNING' }] });
  agProv.onBridgePayload({ runStates: [{ id: cid, runState: 'RUN_STATE_IDLE' }] });
  assert.strictEqual(
    signals.filter((s) => s.provider === 'antigravity' && s.type === 'notify' && s.payload.kind === 'done').length,
    doneBeforeSub + 1,
    'Rings cleanly ONCE after subagent finishes and true final reply lands!'
  );
  fs.rmSync(tmpConvDir, { recursive: true, force: true });

  // ---- TEST 6: SystemIdleProvider (Idle Sleep + External Coffee Timer Sync + Late-Night Care) ----
  let fakeNow = new Date(2026, 11, 25, 2, 30, 0); // 02:30 AM for late-night care test
  const registry = new ProviderRegistry(bus);
  const idleProv = new SystemIdleProvider({
    bus, idleSleepMinutes: 5, breakEnabled: true, breakMinutes: 45,
    lateNightCareEnabled: true, lateNightMinutes: 20, getNow: () => fakeNow,
  });
  registry.register(idleProv);
  registry.startAll();
  bus.emit('win:state', { idleMs: 6 * 60_000, fullscreenActive: false });
  assert.ok(signals.some((s) => s.provider === 'system-idle' && s.type === 'user_idle'), 'Triggers user_idle after 5m');
  bus.emit('win:state', { idleMs: 200, fullscreenActive: false });
  assert.ok(signals.some((s) => s.provider === 'system-idle' && s.type === 'user_active'), 'Triggers user_active on return');

  // External coffee timer sync (started 36 min ago, 45m duration -> 9 min left, then advance 10 min -> triggers break!)
  idleProv.syncExternalFocusTimer({ active: true, startedAt: fakeNow.getTime() - 36 * 60_000, durationMs: 45 * 60_000, ended: false });
  assert.ok(idleProv.getFocusTimerSnapshot().remainingMs <= 9 * 60_000 + 500, 'Synced external coffee cup focus timer remaining time');
  fakeNow = new Date(fakeNow.getTime() + 10 * 60_000);
  bus.emit('win:state', { idleMs: 200, fullscreenActive: false });
  assert.ok(signals.some((s) => s.provider === 'system-idle' && s.type === 'break_reminder'), 'Triggers synchronized focus break reminder');

  // Late-night care egg triggers ONCE per night at 02:40 AM after >= 20 min active work!
  idleProv.activeWorkStartAt = fakeNow.getTime() - 25 * 60_000;
  bus.emit('win:state', { idleMs: 200, fullscreenActive: false });
  const lateCount1 = signals.filter((s) => s.type === 'late_night_care').length;
  assert.strictEqual(lateCount1, 1, 'Triggers gentle late_night_care once between 01:00-04:59');
  bus.emit('win:state', { idleMs: 200, fullscreenActive: false });
  const lateCount2 = signals.filter((s) => s.type === 'late_night_care').length;
  assert.strictEqual(lateCount2, 1, 'Does NOT spam late_night_care more than once per night');

  // ---- TEST 6B: MediaAudioProvider (Filters brief OS chime, activates on sustained music, emits rate-limited beats) ----
  const mediaProv = new MediaAudioProvider({ bus, sustainStartMs: 1200, silenceStopMs: 2000, minBeatIntervalMs: 380 });
  registry.register(mediaProv);
  const t0 = 100000;
  // Single brief notification beep (200ms) MUST NOT trigger music groove!
  bus.emit('win:audio', { peak: 0.4, ts: t0 });
  bus.emit('win:audio', { peak: 0.0, ts: t0 + 250 });
  assert.strictEqual(mediaProv.active, false, 'Ignores brief OS/chat notification chime');
  // Sustained music energy for >= 1.2s -> activates smoothly + emits beat!
  for (let dt = 0; dt <= 1600; dt += 200) {
    bus.emit('win:audio', { peak: dt % 400 === 0 ? 0.35 : 0.09, ts: t0 + 2000 + dt });
  }
  assert.strictEqual(mediaProv.active, true, 'Activates music groove on sustained playback');
  assert.ok(signals.some((s) => s.provider === 'media-audio' && s.type === 'music_beat'), 'Emits beat pulse on musical peak');
  mediaProv._checkSilence(t0 + 6500);
  assert.strictEqual(mediaProv.active, false, 'Deactivates cleanly after silence');

  // ---- TEST 6C: FileDropProvider (12-Type Extension Classification + Wheel Actions + Copy/Cut + Carry) ----
  assert.strictEqual(classifyFileKind('C:\\docs\\work', true), 'folder');
  assert.strictEqual(classifyFileKind('C:\\a\\photo.PNG', false), 'image');
  assert.strictEqual(classifyFileKind('C:\\a\\backup.7z', false), 'archive');
  assert.strictEqual(classifyFileKind('C:\\a\\paper.pdf', false), 'pdf');
  assert.strictEqual(classifyFileKind('C:\\a\\notes.docx', false), 'doc');
  assert.strictEqual(classifyFileKind('C:\\a\\budget.xlsx', false), 'sheet');
  assert.strictEqual(classifyFileKind('C:\\a\\deck.pptx', false), 'ppt');
  assert.strictEqual(classifyFileKind('C:\\a\\app.ts', false), 'code');
  assert.strictEqual(classifyFileKind('C:\\a\\song.flac', false), 'audio');
  assert.strictEqual(classifyFileKind('C:\\a\\clip.mp4', false), 'video');
  assert.strictEqual(classifyFileKind('C:\\a\\setup.exe', false), 'app');
  assert.strictEqual(classifyFileKind('C:\\a\\mystery.bin', false), 'default');

  let copiedText = '';
  let copiedImage = null;
  let mockClipText = '重要会议纪要\n下午三点同步';
  let mockClipImagePng = null;
  let focusedAg = false;
  let lastClipFiles = null;
  const tmpClipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scc-clip-test-'));
  const dropProv = new FileDropProvider({
    bus,
    clipCacheDir: tmpClipDir,
    clipboard: {
      writeText: (t) => { copiedText = t; },
      writeImage: (img) => { copiedImage = img; },
      readText: () => mockClipText,
      readImage: () => ({
        isEmpty: () => !mockClipImagePng,
        toPNG: () => mockClipImagePng,
      }),
    },
    nativeImage: {
      createFromPath: (p) => ({
        isEmpty: () => !fs.existsSync(p),
        path: p,
      }),
    },
    setClipboardFiles: async (paths, mode) => { lastClipFiles = { paths, mode }; return true; },
    focusAntigravity: () => { focusedAg = true; },
  });
  registry.register(dropProv);

  // Clipboard text & screenshot carry -> reuses native 'doc' / 'image' props + restores exact content!
  const clipTextRes = dropProv.carryFromClipboard();
  assert.strictEqual(clipTextRes.ok, true);
  assert.strictEqual(clipTextRes.clipType, 'text');
  assert.strictEqual(clipTextRes.kind, 'doc', 'Clipboard text maps to native doc carry prop');
  assert.ok(fs.existsSync(clipTextRes.item.path), 'Materializes .txt file for drag-out');
  copiedText = '';
  const restoreTxtRes = await dropProv.executeAction('copy_clip_item', [clipTextRes.item.path]);
  assert.strictEqual(restoreTxtRes.ok, true);
  assert.strictEqual(copiedText, mockClipText, 'Restores exact original clipboard text cleanly');

  mockClipImagePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const clipImgRes = dropProv.carryFromClipboard();
  assert.strictEqual(clipImgRes.ok, true);
  assert.strictEqual(clipImgRes.clipType, 'image');
  assert.strictEqual(clipImgRes.item.kind, 'image', 'Clipboard screenshot maps to native Polaroid image carry prop');
  assert.ok(fs.existsSync(clipImgRes.item.path), 'Materializes .png file for drag-out to folders');
  copiedImage = null;
  const restoreImgRes = await dropProv.executeAction('copy_clip_item', [clipImgRes.item.path]);
  assert.strictEqual(restoreImgRes.ok, true);
  assert.strictEqual(copiedImage?.path, clipImgRes.item.path, 'Restores bitmap image directly back to clipboard');
  dropProv.clearCarried();
  fs.rmSync(tmpClipDir, { recursive: true, force: true });

  const carryRes = await dropProv.executeAction('carry', [ROOT]);
  assert.strictEqual(carryRes.ok, true);
  assert.strictEqual(carryRes.count, 1, 'Carries folder cleanly in mouth pocket');
  assert.strictEqual(carryRes.kind, 'folder', 'Classifies carried folder as folder prop');
  assert.strictEqual(carryRes.items[0].isDir, true, 'Identifies dropped folder accurately');
  assert.deepStrictEqual(lastClipFiles, { paths: [ROOT], mode: 'copy' }, 'Arms Windows CF_HDROP clipboard on carry');

  const cutRes = await dropProv.executeAction('cut_files', [ROOT]);
  assert.strictEqual(cutRes.ok, true);
  assert.strictEqual(lastClipFiles.mode, 'cut', 'Supports native cut mode (DROPEFFECT_MOVE)');

  // Dynamic 5th wheel slot routing + copy_content + zip_files + multi-file pocket item removal + sizeLabel!
  const tmpDropDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scc-drop-v31-'));
  const txtFile = path.join(tmpDropDir, 'notes.md');
  const txtFile2 = path.join(tmpDropDir, 'snippet.js');
  fs.writeFileSync(txtFile, '# Hello Station Cat\nLine 2', 'utf8');
  fs.writeFileSync(txtFile2, 'console.log("meow");', 'utf8');
  assert.strictEqual(resolveDynamicSlot5(dropProv.inspectPaths([txtFile])).action, 'copy_content', 'Single text/code file maps slot 5 -> copy_content');
  assert.strictEqual(resolveDynamicSlot5(dropProv.inspectPaths([tmpDropDir])).action, 'zip_files', 'Folder maps slot 5 -> zip_files');
  assert.strictEqual(resolveDynamicSlot5(dropProv.inspectPaths([txtFile, txtFile2])).action, 'zip_files', 'Multi-file maps slot 5 -> zip_files');
  assert.strictEqual(resolveDynamicSlot5([{ isImage: true, isTextReadable: false }]).action, 'compress_image', 'Images map slot 5 -> compress_image');
  assert.strictEqual(formatBytes(1536), '1.5 KB');

  const copyContentRes = await dropProv.executeAction('copy_content', [txtFile]);
  assert.strictEqual(copyContentRes.ok, true);
  assert.strictEqual(copiedText, '# Hello Station Cat\nLine 2', 'copy_content copies UTF-8 file text directly to clipboard');

  // Multi-file carry + individual item removal
  const multiCarry = await dropProv.executeAction('carry', [txtFile, txtFile2]);
  assert.strictEqual(multiCarry.count, 2);
  assert.ok(multiCarry.sizeLabel.length > 0, 'Populates formatted total sizeLabel for hover capsule');
  const afterRemove = await dropProv.removeCarriedItem(0);
  assert.strictEqual(afterRemove.count, 1, 'Removes single item cleanly from multi-file carry pocket');
  assert.strictEqual(afterRemove.items[0].name, 'snippet.js');

  // Real .zip creation via Windows .NET ZipArchive -> auto-carries the resulting archive!
  const zipRes = await dropProv.executeAction('zip_files', [txtFile, txtFile2]);
  assert.strictEqual(zipRes.ok, true, 'Creates real .zip archive cleanly');
  assert.ok(zipRes.outPath && fs.existsSync(zipRes.outPath) && zipRes.outPath.endsWith('.zip'), 'Output .zip exists on disk');
  assert.strictEqual(zipRes.kind, 'archive', 'Auto-carries newly created .zip as archive prop');
  fs.rmSync(tmpDropDir, { recursive: true, force: true });

  await dropProv.executeAction('copy_and_focus_ag', ['C:\\demo\\a.png', 'C:\\demo\\b.txt']);
  assert.strictEqual(copiedText, 'C:\\demo\\a.png\nC:\\demo\\b.txt', 'Copies dropped file paths cleanly');
  assert.strictEqual(focusedAg, true, 'Brings Antigravity foreground in copy_and_focus_ag mode');
  dropProv.clearCarried();
  assert.strictEqual(dropProv.getCarriedSummary().count, 0, 'Clears carried pocket cleanly');

  registry.stopAll();

  // ---- TEST 7: Live Native Win32 JSON-RPC Bridge v2.1 (Occlusion + 60Hz Track + Native CF_HDROP Clipboard) ----
  const wb = new WinBridgeClient({ excludePid: process.pid, pollIntervalMs: 200 });
  const started = wb.start();
  assert.strictEqual(started, true, 'win_bridge.exe spawned cleanly');
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('win_bridge ready timeout')), 4000);
    wb.once('ready', () => { clearTimeout(t); resolve(); });
  });
  const caps = await wb.call('capabilities');
  assert.ok(caps.features.includes('windows.track_60hz'), 'win_bridge exposes 60Hz perch tracker');
  assert.ok(caps.features.includes('windows.occlusion'), 'win_bridge exposes composer occlusion detection');
  assert.ok(caps.features.includes('clipboard.files'), 'win_bridge exposes native CF_HDROP file/folder clipboard');
  assert.ok(caps.features.includes('drag.native_drop_target'), 'win_bridge v2.2 exposes native Win32 IDropTarget overlay');
  assert.ok(caps.features.includes('input.modifier_alt'), 'win_bridge exposes global Alt modifier for ghost pass-through');
  const st = await wb.call('poll_state');
  assert.strictEqual(typeof st.antigravity.composerVisible, 'boolean', 'win_bridge returns antigravity.composerVisible');
  assert.strictEqual(typeof st.altDown, 'boolean', 'win_bridge returns altDown for modifier self-healing');
  const trackedRes = await wb.setTrackedHwnd('0');
  assert.strictEqual(trackedRes, '0', 'set_tracked_hwnd RPC responds cleanly');
  const dzOk = await wb.setDropZone({ active: true, left: 100, top: 100, right: 360, bottom: 360, coreLeft: 180, coreTop: 180, coreRight: 260, coreBottom: 260 });
  assert.strictEqual(dzOk, true, 'set_drop_zone RPC responds cleanly');
  assert.strictEqual(await wb.setDragEffect('move'), true, 'set_drag_effect RPC responds cleanly');
  assert.strictEqual(await wb.setDropZone({ active: false }), true, 'set_drop_zone disable responds cleanly');
  wb.stop();

  // ---- TEST 8: Renderer Pure State Machines (FireflyHunt + ShelfPlanks + HandoffStage Frame-Level Regression Suite) ----
  {
    const disp = { workLeft: 0, workTop: 0, workRight: 2560, taskbarY: 1392 };
    const getScale = () => 1.5;
    const getClampX = (x) => Math.max(63, Math.min(2497, x));
    const getClampShelfY = (y) => Math.max(111, Math.min(1305, Math.round(y)));

    // 8A. Firefly hunt: dismissing in ANY hunt phase recovers cleanly to 'sit' (no crouch lock!)
    for (const stuckAct of ['hunt_crouch', 'hunt_wiggle', 'hunt_leap', 'hunt_catch']) {
      const hs = {
        x: 900, y: 600, facing: 1, act: stuckAct, actUntil: 5000,
        fireflyActive: true, cursorX: 960, cursorY: 560, runPhase: 0,
        hunt: { ...FireflyHunt.createInitialHuntState(), airY: 28, tiltRad: 0.14, trapped: true, caught: true },
        nextIdleDecisionAt: 0,
      };
      FireflyHunt.stopFireflyHunt(hs, true, 1000);
      assert.strictEqual(hs.fireflyActive, false);
      assert.strictEqual(hs.act, 'sit', `stopFireflyHunt resets ${stuckAct} cleanly to sit`);
      assert.strictEqual(hs.hunt.airY, 0);
      assert.strictEqual(hs.hunt.trapped, false);
    }
    // Defensive guard inside stepFireflyHunt when fireflyActive flipped false directly
    {
      const hs = { x: 900, y: 600, facing: 1, act: 'hunt_crouch', fireflyActive: false, hunt: FireflyHunt.createInitialHuntState() };
      const consumed = FireflyHunt.stepFireflyHunt(hs, 1000, 0.016, { getDisplay: () => disp, getScale, getClampX });
      assert.strictEqual(consumed, false);
      assert.strictEqual(hs.act, 'sit', 'Defensive guard recovers stale hunt_crouch when fireflyActive=false');
    }

    // 8B. Firefly parabolic pounce: missed catch triggers confused state (caught=false), direct catch traps firefly
    {
      const huntHooks = { getDisplay: () => disp, getScale, getClampX };
      const hs = {
        x: 900, y: 600, facing: 1, act: 'sit', actUntil: 0,
        fireflyActive: true, cursorX: 1080, cursorY: 540, runPhase: 0,
        hunt: FireflyHunt.createInitialHuntState(),
      };
      let tNow = 1000;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks);
      assert.strictEqual(hs.act, 'hunt_wiggle', 'Starts wiggle charge when firefly is in pounce range');
      tNow += 760;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks);
      assert.strictEqual(hs.act, 'hunt_leap', 'Launches parabolic leap after wiggle');
      // Move cursor far away mid-flight so the cat misses!
      hs.cursorX = 1600;
      hs.cursorY = 300;
      tNow += 210;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks);
      assert.ok(hs.hunt.airY > 15, `Parabolic leap lifts cat into the air (airY=${hs.hunt.airY.toFixed(1)})`);
      tNow += 240;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks);
      assert.strictEqual(hs.act, 'hunt_catch');
      assert.strictEqual(hs.hunt.airY, 0, 'Resets airY to 0 on landing');
      assert.strictEqual(hs.hunt.caught, false, 'Marks missed pounce as caught=false for pixel ? bubble');
      assert.strictEqual(hs.hunt.trapped, false);

      // Next pounce with cursor kept right at landing zone -> caught=true & trapped=true!
      tNow += 1100;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks);
      assert.strictEqual(hs.act, 'hunt_crouch');
      hs.cursorX = hs.x + 150;
      hs.cursorY = hs.y - 16;
      tNow += 20;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks); // -> wiggle
      tNow += 760;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks); // -> leap
      tNow += 450;
      FireflyHunt.stepFireflyHunt(hs, tNow, 0.016, huntHooks); // -> land on cursor
      assert.strictEqual(hs.act, 'hunt_catch');
      assert.strictEqual(hs.hunt.caught, true, 'Detects direct firefly catch');
      assert.strictEqual(hs.hunt.trapped, true, 'Traps firefly under paws while celebrating');
    }

    // 8C. Dynamic Shelf Planks: airborne leap spawns ONLY 1 landing plank; sprinting stays flush & absorbs fish plank
    {
      const plankHooks = { getScale, getClampX };
      // Leap test: takeoff plank only until leapProg >= 0.58, then 1 landing plank at toX
      const ps = {
        x: 800, y: 500, shelfY: 500, facing: 1, surface: 'shelf', act: 'hunt_leap',
        transition: null, nightLanternAlpha: 0, fish: null,
        shelfPlanks: [], nextPlankId: 1,
        hunt: { ...FireflyHunt.createInitialHuntState(), fromX: 800, toX: 1120, startAt: 1000, durMs: 420 },
      };
      ShelfPlanks.spawnShelfPlank(ps, 800, 500, 93, 950, true, plankHooks);
      ps.x = 920;
      ShelfPlanks.stepDynamicShelfPlanks(ps, 1180, 0.016, plankHooks); // prog = 0.43 < 0.58
      assert.strictEqual(ps.shelfPlanks.length, 1, 'Airborne pounce spawns ZERO mid-air bridge planks before 58%');
      ps.x = 1040;
      ShelfPlanks.stepDynamicShelfPlanks(ps, 1280, 0.016, plankHooks); // prog = 0.67 >= 0.58
      assert.ok(ps.shelfPlanks.some((p) => Math.abs(p.x - 1120) < 2), 'Materializes single landing plank at destination toX');
      assert.ok(ps.shelfPlanks.length <= 2, 'At most takeoff + landing plank during airborne pounce');

      // Sprint + fish-plank absorption test: flush joints (no air chasm, no overlapping bracket train)
      const rs = {
        x: 1200, y: 500, shelfY: 500, facing: -1, surface: 'shelf', act: 'run',
        transition: null, nightLanternAlpha: 0,
        fish: { x: 960, y: 496, landed: true },
        shelfPlanks: [], nextPlankId: 1,
        hunt: FireflyHunt.createInitialHuntState(),
      };
      ShelfPlanks.spawnShelfPlank(rs, 1200, 500, 111, 1000, true, plankHooks);
      let tRun = 1000;
      let maxPlanks = 0;
      for (let i = 0; i < 90; i++) {
        tRun += 16;
        rs.x -= 240 * 0.016;
        ShelfPlanks.stepDynamicShelfPlanks(rs, tRun, 0.016, plankHooks);
        maxPlanks = Math.max(maxPlanks, rs.shelfPlanks.length);
        // Check non-fading walking planks (excluding standalone distant fish plank) never heavily overlap or leave a chasm
        const solidWalk = rs.shelfPlanks.filter((p) => !p.fading && !p.forFish).sort((a, b) => a.x - b.x);
        for (let j = 1; j < solidWalk.length; j++) {
          const prevRight = solidWalk[j - 1].x + solidWalk[j - 1].w * 0.5;
          const nextLeft = solidWalk[j].x - solidWalk[j].w * 0.5;
          const gapPx = nextLeft - prevRight;
          assert.ok(gapPx >= -4 && gapPx <= 4, `Flush sprint planks keep tight butt joint (gap=${gapPx.toFixed(1)}px)`);
        }
        // Cat's current x must always be supported by an active plank
        assert.ok(rs.shelfPlanks.some((p) => Math.abs(p.x - rs.x) <= p.w * 0.56), 'Cat paws stay supported while sprinting');
      }
      assert.ok(maxPlanks <= 4, `No runaway plank train while sprinting (maxPlanks=${maxPlanks})`);
    }

    // 8D. Handoff Stage: shelf pose survives Antigravity return ('fall' end) + emerge + rapid Alt-Tab!
    {
      let pausedFlag = false;
      let savedDockCount = 0;
      const agRect = { left: 200, top: 100, right: 1200, bottom: 900, width: 1000, height: 800 };
      const hs = {
        handoffMode: 'desktop_companion', visibleAlpha: 1, transition: null,
        x: 1320, y: 520, vx: 0, vy: 0, facing: -1,
        surface: 'shelf', shelfY: 520, shelfPlanks: [], nextPlankId: 1,
        preReturnDock: null, act: 'sit', alert: null, nextIdleDecisionAt: 0,
      };
      const stSettings = { dockSurface: 'shelf' };
      const hHooks = {
        getDisplay: () => disp,
        isSidePeeking: () => false,
        isRingingAlert: () => false,
        getScale,
        getClampX,
        getClampShelfY,
        pauseLoop: () => { pausedFlag = true; },
        resumeLoop: () => { pausedFlag = false; },
        spawnShelfPlank: (x, y, w, now, imm) => ShelfPlanks.spawnShelfPlank(hs, x, y, w, now, imm, { getScale, getClampX }),
        scheduleSaveDockPosition: () => { savedDockCount++; },
      };

      // Step 1: Switch back to Antigravity -> starts return jump, finishes at t=1 (must NOT leave act='fall'!)
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'docked_in_antigravity', returningToAg: true, exitRect: agRect }, 1000, hHooks);
      assert.strictEqual(hs.transition.kind, 'return');
      HandoffStage.stepTransition(hs, 1260, hHooks); // t=0.68 -> act='fall' mid-return
      assert.strictEqual(hs.act, 'fall');
      HandoffStage.stepTransition(hs, 1400, hHooks); // t=1.0 -> finished!
      assert.strictEqual(hs.transition, null);
      assert.strictEqual(hs.act, 'sit', 'Completing return jump resets act to sit (never leaves stale fall!)');
      assert.strictEqual(hs.surface, 'shelf', 'Preserves shelf surface after return completes');
      assert.strictEqual(hs.x, 1320, 'Restores pre-return shelf X coordinate');
      assert.strictEqual(hs.shelfY, 520, 'Restores pre-return shelf Y coordinate');
      assert.strictEqual(pausedFlag, true);

      // Step 2: Switch back out to desktop -> emerges onto remembered shelf (1320, 520)
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'desktop_companion', emergingFromAg: true, exitRect: agRect }, 2000, hHooks);
      assert.strictEqual(hs.transition.kind, 'emerge');
      assert.strictEqual(hs.transition.targetSurface, 'shelf', 'Emerges straight back onto shelf');
      assert.strictEqual(hs.transition.ex, 1320);
      assert.strictEqual(hs.transition.ey, 520);

      // Step 3: Rapid Alt-Tab interrupting mid-emerge -> STILL preserves shelf on next emerge!
      HandoffStage.stepTransition(hs, 2150, hHooks);
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'docked_in_antigravity', returningToAg: false, exitRect: agRect }, 2180, hHooks);
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'desktop_companion', emergingFromAg: true, exitRect: agRect }, 2300, hHooks);
      assert.strictEqual(hs.transition.targetSurface, 'shelf', 'Rapid Alt-Tab preserves shelf targetSurface');
      HandoffStage.stepTransition(hs, 2800, hHooks);
      assert.strictEqual(hs.surface, 'shelf', 'Lands solidly back on shelf');
      assert.strictEqual(hs.x, 1320);
      assert.strictEqual(hs.y, 520);
      assert.strictEqual(hs.act, 'sit');
      assert.ok(savedDockCount >= 1);

      // Step 4: Temporary manual hide -> pauses & hides cleanly, then unhide restores exact shelf pose!
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'hidden_manual' }, 3000, hHooks);
      assert.strictEqual(hs.visibleAlpha, 0, 'hidden_manual sets visibleAlpha to 0');
      assert.strictEqual(pausedFlag, true, 'hidden_manual pauses render loop');
      HandoffStage.applyHandoffMode(hs, stSettings, { mode: 'standalone', emergingFromAg: false }, 3500, hHooks);
      assert.strictEqual(hs.visibleAlpha, 1, 'Unhiding restores visibleAlpha');
      assert.strictEqual(pausedFlag, false, 'Unhiding resumes render loop');
      assert.strictEqual(hs.surface, 'shelf', 'Unhiding preserves shelf surface');
      assert.strictEqual(hs.x, 1320);
      assert.strictEqual(hs.y, 520);
    }

    // 8E. Quick Countdown Timer ("站长报时") + Synced Antigravity Focus End Edge-Trigger
    {
      let fakeNow = 10_000_000;
      const timerBus = new DesktopEventBus();
      const timerSignals = [];
      timerBus.on('provider:signal', (s) => timerSignals.push(s));
      const idleProv = new SystemIdleProvider({ bus: timerBus, getNow: () => new Date(fakeNow), breakEnabled: true });

      const qt = idleProv.startQuickTimer(5, '看外卖', fakeNow);
      assert.strictEqual(qt.active, true);
      assert.strictEqual(qt.label, '看外卖');
      assert.strictEqual(idleProv.checkQuickTimer(fakeNow + 120_000), false, 'Does not fire before target duration');
      assert.strictEqual(idleProv.checkQuickTimer(fakeNow + 300_000), true, 'Fires stationmaster timer on time');
      const timerSig = timerSignals.find((s) => s.type === 'notify' && s.payload?.badge === 'timer');
      assert.ok(timerSig, 'Emits notify with pocket-watch timer badge');
      assert.match(timerSig.payload.preview, /看外卖/, 'Carries custom timer label into bubble preview');

      // Synced Antigravity coffee cup cools down -> triggers desktop break_reminder on edge transition!
      idleProv.syncExternalFocusTimer({ active: true, startedAt: fakeNow, durationMs: 45 * 60_000, ended: false });
      fakeNow += 45 * 60_000;
      idleProv.syncExternalFocusTimer({ active: true, startedAt: fakeNow - 45 * 60_000, durationMs: 45 * 60_000, ended: true });
      const breakSig = timerSignals.find((s) => s.type === 'break_reminder' && s.payload?.fromAntigravity === true);
      assert.ok(breakSig, 'Triggers desktop coffee stretch reminder the moment Antigravity focus timer ends');
      idleProv.stop();
    }

    // 8F. Waiting-for-User Choice (`ask_question`) & Approval (`status=4` / `RequestFeedback` / `RUN_STATE_WAITING_FOR_USER`) Alerts
    {
      const askPayload = Buffer.from(
        'call_123456 ask_question {"questions":[{"question":"选择要部署的环境？","options":["生产","测试"]}]}',
        'utf8'
      );
      const wChoice = detectWaitingStepFromActiveRows([{ idx: 501, step_type: 132, status: 2, step_payload: askPayload }]);
      assert.strictEqual(wChoice.waiting, true, 'Detects active ask_question tool call as waiting for user choice');
      assert.strictEqual(wChoice.reason, 'choice');
      assert.strictEqual(wChoice.title, '等待选择');
      assert.match(wChoice.preview, /选择要部署的环境/);

      const cmdPayload = Buffer.from('call_999 run_command {"CommandLine":"npm publish"}', 'utf8');
      const wCmd = detectWaitingStepFromActiveRows([{ idx: 502, step_type: 132, status: 4, step_payload: cmdPayload }]);
      assert.strictEqual(wCmd.waiting, true, 'Detects status=4 run_command as approval gate');
      assert.strictEqual(wCmd.reason, 'approval');
      assert.strictEqual(wCmd.preview, '等待确认运行命令');

      const planPayload = Buffer.from('call_888 write_file {"ArtifactMetadata":{"RequestFeedback":true}}', 'utf8');
      const wPlan = detectWaitingStepFromActiveRows([{ idx: 503, step_type: 132, status: 2, step_payload: planPayload }]);
      assert.strictEqual(wPlan.waiting, true, 'Detects RequestFeedback=true as plan confirmation gate');
      assert.strictEqual(wPlan.title, '等待确认方案');

      const normalRead = Buffer.from('call_777 read_file {"Path":"C:\\\\foo.js"}', 'utf8');
      const wNormal = detectWaitingStepFromActiveRows([{ idx: 504, step_type: 132, status: 2, step_payload: normalRead }]);
      assert.strictEqual(wNormal.waiting, false, 'Normal running read_file NEVER triggers false waiting alert');

      // Provider bridge + LS runState alert & deduplication
      const agBus = new DesktopEventBus();
      const agEvts = [];
      agBus.on('provider:signal', (s) => agEvts.push(s));
      const agProv = new AntigravityProvider({ bus: agBus, conversationDirs: [] });

      agProv.onBridgePayload({
        waitingReview: true,
        waitingReason: 'choice',
        waitingLabel: '等待选择',
        waitingPreview: '请选择：确认方案',
        streaming: true,
        convId: 'conv-choice-1',
        runStates: [{ id: 'conv-choice-1', runState: 'RUN_STATE_RUNNING' }],
      });
      const choiceNotifies = agEvts.filter((e) => e.type === 'notify' && e.payload?.kind === 'approval');
      assert.strictEqual(choiceNotifies.length, 1, 'Emits choice approval notify once');
      assert.strictEqual(choiceNotifies[0].payload.badge, 'choice');
      assert.strictEqual(choiceNotifies[0].payload.preview, '请选择：确认方案');

      // Duplicate payload with same preview must be deduplicated
      agProv.onBridgePayload({
        waitingReview: true,
        waitingReason: 'choice',
        waitingLabel: '等待选择',
        waitingPreview: '请选择：确认方案',
        streaming: true,
        convId: 'conv-choice-1',
        runStates: [{ id: 'conv-choice-1', runState: 'RUN_STATE_RUNNING' }],
      });
      assert.strictEqual(
        agEvts.filter((e) => e.type === 'notify' && e.payload?.kind === 'approval').length,
        1,
        'Deduplicates identical waitingReview heartbeat'
      );

      // Background conversation entering RUN_STATE_WAITING_FOR_USER triggers approval notify immediately
      agProv.onBridgePayload({
        waitingReview: false,
        streaming: true,
        convId: 'conv-choice-1',
        runStates: [
          { id: 'conv-choice-1', runState: 'RUN_STATE_RUNNING' },
          { id: 'conv-bg-2', runState: 'RUN_STATE_RUNNING' },
        ],
      });
      agProv.onBridgePayload({
        waitingReview: false,
        streaming: true,
        convId: 'conv-choice-1',
        runStates: [
          { id: 'conv-choice-1', runState: 'RUN_STATE_RUNNING' },
          { id: 'conv-bg-2', runState: 'RUN_STATE_WAITING_FOR_USER', waitingForUser: true },
        ],
      });
      const bgNotify = agEvts.find((e) => e.type === 'notify' && e.payload?.conversationId === 'conv-bg-2');
      assert.ok(bgNotify, 'Background conversation RUN_STATE_WAITING_FOR_USER rings approval bell');
      assert.strictEqual(bgNotify.payload.kind, 'approval');

      // Quota refill isolation: switching model groups or transient pct jumps WITHOUT resetAtMs rollover MUST NOT celebrate!
      const qBus = new DesktopEventBus();
      const qEvts = [];
      qBus.on('provider:signal', (s) => qEvts.push(s));
      const qProv = new AntigravityProvider({ bus: qBus, conversationDirs: [] });
      const baseReset = Date.now() + 3600_000;
      qProv.onBridgePayload({ quota: { group: 'claude', fiveHour: { pct: 45, resetAtMs: baseReset }, weekly: { pct: 80, resetAtMs: baseReset + 86400_000 } } });
      qProv.onBridgePayload({ quota: { group: 'gemini-pro', fiveHour: { pct: 100, resetAtMs: baseReset + 7200_000 }, weekly: { pct: 100, resetAtMs: baseReset + 86400_000 } } });
      qProv.onBridgePayload({ quota: { group: 'claude', fiveHour: { pct: 100, resetAtMs: baseReset }, weekly: { pct: 80, resetAtMs: baseReset + 86400_000 } } });
      qProv.onBridgePayload({ quota: { group: '', fiveHour: { pct: 100, resetAtMs: 0 }, weekly: { pct: 100, resetAtMs: 0 } } });
      assert.strictEqual(qEvts.filter((e) => e.type === 'celebrate').length, 0, 'Model-group switches & same-window pct bumps NEVER falsely trigger 5h refill celebration');

      // Genuine same-group resetAtMs rollover (+5h) DOES celebrate once with proper title & respects 10m cooldown!
      qProv.onBridgePayload({ quota: { group: 'claude', fiveHour: { pct: 100, resetAtMs: baseReset + 5 * 3600_000 }, weekly: { pct: 80, resetAtMs: baseReset + 86400_000 } } });
      qProv.onBridgePayload({ quota: { group: 'claude', fiveHour: { pct: 100, resetAtMs: baseReset + 10 * 3600_000 }, weekly: { pct: 80, resetAtMs: baseReset + 86400_000 } } });
      const qCels = qEvts.filter((e) => e.type === 'celebrate');
      assert.strictEqual(qCels.length, 1, 'Genuine resetAtMs rollover triggers exactly one celebration within cooldown');
      assert.strictEqual(qCels[0].payload.title, '5h 额度已回满！');
    }
  }

  console.log('ALL STATION-CAFE-DESKTOP v3.2 PLATFORM & RENDERER TESTS PASSED!', {
    sprites: keys.length,
    dragIcons: allKinds.length,
    nativeCarryKinds: nativeKindsExpected.length + 1,
    winBridgeFeatures: caps.features,
    milestone: 'Modular renderer state machines + frame-level regression suite + flush shelf planks + 12-kind native carry',
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
