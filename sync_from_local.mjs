import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 将本机 ~/.gemini/config/ 下最新的 station-cafe、station-cafe-cat 以及脱敏后的 Obsidian Prism 预设同步回本仓库
const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCAL_CONFIG = join(homedir(), '.gemini', 'config');
const LOCAL_PLUGINS = join(LOCAL_CONFIG, 'plugins');
const REPO_PLUGINS = join(__dirname, 'plugins');
const REPO_PRISM_PRESET = join(__dirname, 'presets', 'obsidian-prism');

const themeSrc = join(LOCAL_PLUGINS, 'station-cafe');
const themeDst = join(REPO_PLUGINS, 'station-cafe');
if (!existsSync(themeSrc)) throw new Error(`未找到本机主题插件: ${themeSrc}`);
rmSync(themeDst, { recursive: true, force: true });
cpSync(themeSrc, themeDst, { recursive: true });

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
  join('assets', 'source_sheets'),
  'scripts',
  join('sidecars', 'cat_daemon', 'sidecar.json'),
  join('sidecars', 'cat_daemon', 'daemon.mjs'),
  join('sidecars', 'cat_daemon', 'cat_widget.js'),
];

for (const rel of catEntries) {
  const s = join(catSrc, rel);
  const d = join(catDst, rel);
  if (!existsSync(s)) continue;
  mkdirSync(dirname(d), { recursive: true });
  cpSync(s, d, {
    recursive: true,
    filter: (p) => !p.includes('__pycache__') && !p.endsWith('daemon.log'),
  });
}

// 同步脱敏后的 Obsidian Prism 壁纸与视觉配置预设（将本机绝对路径替换为 {{WALLPAPER_PATH}} 占位符）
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

console.log('已将本机最新 station-cafe、station-cafe-cat 及脱敏后的 Obsidian Prism 预设同步到仓库！');
