import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '..');
const DIST_ROOT = process.argv[2] ? resolve(process.argv[2]) : join(tmpdir(), 'station-cafe-cat-release');

// Minimal runtime-only files (~300 KB total — excludes source_sheets, sprites_v11, backups, scripts & daemon.log)
const RUNTIME_FILES = [
  'plugin.json',
  'README.md',
  join('assets', 'logo.svg'),
  join('sidecars', 'cat_daemon', 'sidecar.json'),
  join('sidecars', 'cat_daemon', 'daemon.mjs'),
  join('sidecars', 'cat_daemon', 'native_telemetry.mjs'),
  join('sidecars', 'cat_daemon', 'cat_widget.js'),
];

if (existsSync(DIST_ROOT)) {
  rmSync(DIST_ROOT, { recursive: true, force: true });
}
mkdirSync(DIST_ROOT, { recursive: true });

let totalBytes = 0;
for (const rel of RUNTIME_FILES) {
  const src = join(PLUGIN_ROOT, rel);
  const dst = join(DIST_ROOT, rel);
  if (!existsSync(src)) {
    throw new Error(`Missing required runtime file: ${src}`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst);
  totalBytes += statSync(dst).size;
}

console.log(`Packed minimal release -> ${DIST_ROOT} (${RUNTIME_FILES.length} files, ${(totalBytes / 1024).toFixed(1)} KB)`);
