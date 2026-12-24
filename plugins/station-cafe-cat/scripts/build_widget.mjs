import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '..');
const SRC_PATH = join(__dirname, 'cat_widget.src.js');
const BUNDLE_PATH = join(PLUGIN_ROOT, 'assets', 'sprites_v11', 'master_v11_bundle.json');
const OUT_WIDGET = join(PLUGIN_ROOT, 'sidecars', 'cat_daemon', 'cat_widget.js');

const src = readFileSync(SRC_PATH, 'utf8');
const bundle = JSON.parse(readFileSync(BUNDLE_PATH, 'utf8'));
const bundleJson = JSON.stringify(bundle);
const finalJs = src.replace('__BUNDLE_JSON__', bundleJson);

writeFileSync(OUT_WIDGET, finalJs, 'utf8');
console.log(`Built cat_widget.js (${(finalJs.length / 1024).toFixed(1)} KB, ${Object.keys(bundle.sprites).length} sprites)`);
