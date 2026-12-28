import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 将本机最新的 station-cafe、station-cafe-cat、station-cafe-desktop 源码以及脱敏后的 Obsidian Prism 预设同步回本仓库
const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCAL_CONFIG = join(homedir(), '.gemini', 'config');
const LOCAL_PLUGINS = join(LOCAL_CONFIG, 'plugins');
const LOCAL_DESKTOP = join(homedir(), '.gemini', 'antigravity', 'scratch', 'station-cafe-desktop');
const REPO_PLUGINS = join(__dirname, 'plugins');
const REPO_DESKTOP = join(__dirname, 'desktop');
const REPO_PRISM_PRESET = join(__dirname, 'presets', 'obsidian-prism');

// 1. 同步主题插件 station-cafe
const themeSrc = join(LOCAL_PLUGINS, 'station-cafe');
const themeDst = join(REPO_PLUGINS, 'station-cafe');
if (!existsSync(themeSrc)) throw new Error(`未找到本机主题插件: ${themeSrc}`);
rmSync(themeDst, { recursive: true, force: true });
cpSync(themeSrc, themeDst, { recursive: true });

// 2. 同步对话框黑猫插件 station-cafe-cat
const catSrc = join(LOCAL_PLUGINS, 'station-cafe-cat');
const catDst = join(REPO_PLUGINS, 'station-cafe-cat');
if (!existsSync(catSrc)) throw new Error(`未找到本机桌宠插件: ${catSrc}`);
rmSync(catDst, { recursive: true, force: true });
mkdirSync(catDst, { recursive: true });

const catEntries = [
  'plugin.json',
  'README.md',
  join('assets', 'logo.svg'),
  join('assets', 'sprites_v11'),
  'scripts',
  join('sidecars', 'cat_daemon', 'sidecar.json'),
  join('sidecars', 'cat_daemon', 'daemon.mjs'),
  join('sidecars', 'cat_daemon', 'native_telemetry.mjs'),
  join('sidecars', 'cat_daemon', 'antigravity_step_parser.cjs'),
  join('sidecars', 'cat_daemon', 'cat_widget.js'),
];

for (const rel of catEntries) {
  const s = join(catSrc, rel);
  const d = join(catDst, rel);
  if (!existsSync(s)) continue;
  mkdirSync(dirname(d), { recursive: true });
  cpSync(s, d, {
    recursive: true,
    filter: (p) => !p.includes('__pycache__') && !p.endsWith('daemon.log') && !p.endsWith('.bak'),
  });
}

// 3. 同步独立 Windows 桌面伴侣 station-cafe-desktop 源码（排除 node_modules / dist / release / 日志）
if (existsSync(LOCAL_DESKTOP)) {
  rmSync(REPO_DESKTOP, { recursive: true, force: true });
  mkdirSync(REPO_DESKTOP, { recursive: true });

  const desktopEntries = [
    '.gitignore',
    'package.json',
    'package-lock.json',
    'README.md',
    'src',
    'scripts',
    'test',
    join('native', 'win_bridge.cs'),
    join('assets', 'desktop_sprites_bundle.json'),
    join('assets', 'icon.ico'),
    join('assets', 'tray_icon.png'),
    join('assets', 'drag_icons'),
  ];

  for (const rel of desktopEntries) {
    const s = join(LOCAL_DESKTOP, rel);
    const d = join(REPO_DESKTOP, rel);
    if (!existsSync(s)) continue;
    mkdirSync(dirname(d), { recursive: true });
    cpSync(s, d, {
      recursive: true,
      filter: (p) => {
        const name = basename(p);
        if (name === 'node_modules' || name === 'dist' || name === 'release' || name === '__pycache__') return false;
        if (name.endsWith('.log') || name.endsWith('.tmp') || name.endsWith('.bak') || name === 'Thumbs.db' || name === '.DS_Store') return false;
        return true;
      },
    });
  }
}

// 4. 同步脱敏后的 Obsidian Prism 壁纸与视觉配置预设（可选增强，将本机绝对路径替换为 {{WALLPAPER_PATH}}）
mkdirSync(REPO_PRISM_PRESET, { recursive: true });
const wpSrc = join(LOCAL_CONFIG, 'obsidian-prism-wallpaper.json');
if (existsSync(wpSrc)) {
  const wp = JSON.parse(readFileSync(wpSrc, 'utf8'));
  if (wp.mediaPath) wp.mediaPath = '{{WALLPAPER_PATH}}';
  if (wp.path) wp.path = '{{WALLPAPER_PATH}}';
  if (wp.steam && typeof wp.steam === 'object') wp.steam.authorizedRoot = '';
  if (Array.isArray(wp.library?.recent)) {
    wp.library.recent = wp.library.recent.slice(0, 1).map((item) => ({
      ...item,
      path: '{{WALLPAPER_PATH}}',
      name: 'station-cafe.jpg',
    }));
  }
  if (wp.slots?.dark?.source?.kind === 'local') {
    wp.slots.dark.source.path = '{{WALLPAPER_PATH}}';
  }
  writeFileSync(join(REPO_PRISM_PRESET, 'wallpaper.template.json'), JSON.stringify(wp, null, 2) + '\n', 'utf8');
}

const prismCfgSrc = join(LOCAL_PLUGINS, 'obsidian-prism', 'config.json');
const prismExampleSrc = join(LOCAL_PLUGINS, 'obsidian-prism', 'config.example.json');
if (existsSync(prismCfgSrc)) {
  const cur = JSON.parse(readFileSync(prismCfgSrc, 'utf8'));
  const base = existsSync(prismExampleSrc) ? JSON.parse(readFileSync(prismExampleSrc, 'utf8')) : {};
  const overrides = {};
  for (const [k, v] of Object.entries(cur)) {
    if (JSON.stringify(base[k]) !== JSON.stringify(v)) {
      overrides[k] = v;
    }
  }
  writeFileSync(join(REPO_PRISM_PRESET, 'config.overrides.json'), JSON.stringify(overrides, null, 2) + '\n', 'utf8');
}

// 校验双端共享 SQLite 解析器 antigravity_step_parser.cjs 字节级一致（单一事实来源）
const catParserPath = join(catDst, 'sidecars', 'cat_daemon', 'antigravity_step_parser.cjs');
const deskParserPath = join(REPO_DESKTOP, 'src', 'providers', 'antigravity_step_parser.cjs');
if (existsSync(catParserPath) && existsSync(deskParserPath)) {
  const a = readFileSync(catParserPath);
  const b = readFileSync(deskParserPath);
  if (!a.equals(b)) {
    throw new Error(`双端共享解析器内容不一致，请检查:\n  - ${catParserPath}\n  - ${deskParserPath}`);
  }
}

console.log('已将本机最新 station-cafe、station-cafe-cat、station-cafe-desktop 源码及脱敏预设同步到仓库！（已排除 source_sheets 与预编译 win_bridge.exe）');
