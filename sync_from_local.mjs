import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 将本机 ~/.gemini/config/plugins/ 下最新的 station-cafe 与 station-cafe-cat 同步回本仓库（自动剔除日志和旧备份）
const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCAL_PLUGINS = join(homedir(), '.gemini', 'config', 'plugins');
const REPO_PLUGINS = join(__dirname, 'plugins');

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

console.log('已将本机最新 station-cafe 与 station-cafe-cat 同步到仓库 plugins/ 目录！');
