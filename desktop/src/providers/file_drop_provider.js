'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.tif', '.tiff', '.avif', '.heic', '.psd']);
const COMPRESSIBLE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const ARCHIVE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.zst', '.cab', '.iso']);
const PDF_EXTS = new Set(['.pdf']);
const DOC_EXTS = new Set(['.doc', '.docx', '.rtf', '.odt', '.txt', '.md', '.markdown', '.log', '.tex', '.epub', '.pages']);
const PLAIN_TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.log', '.csv', '.tsv', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml', '.sql', '.graphql',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.pyw', '.java', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.cs', '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.kts', '.scala', '.lua', '.r', '.m',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.ini', '.cfg', '.conf', '.env', '.tex',
]);
const SHEET_EXTS = new Set(['.xls', '.xlsx', '.xlsm', '.csv', '.tsv', '.ods', '.numbers']);
const PPT_EXTS = new Set(['.ppt', '.pptx', '.ppsx', '.odp', '.key']);
const CODE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.pyw', '.java', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.cs', '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.kts', '.scala', '.lua', '.r', '.m',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
  '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml', '.sql', '.graphql',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.ini', '.cfg', '.conf', '.env',
]);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma', '.opus', '.mid', '.midi']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.mpeg', '.mpg']);
const APP_EXTS = new Set(['.exe', '.msi', '.msix', '.appx', '.dll', '.lnk', '.url', '.apk', '.dmg', '.deb', '.rpm']);

const MAX_COPY_TEXT_BYTES = 2 * 1024 * 1024;

const KIND_LABELS = {
  folder: '文件夹',
  image: '图片',
  archive: '压缩包',
  pdf: 'PDF 文档',
  doc: '文档',
  sheet: '表格',
  ppt: '演示文稿',
  code: '代码',
  audio: '音频',
  video: '视频',
  app: '程序',
  default: '文件',
};

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function classifyFileKind(filePath, isDir = false) {
  if (isDir) return 'folder';
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile' || base === '.gitignore' || base === '.env') return 'code';
  const ext = path.extname(base);
  if (!ext) return 'default';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (PDF_EXTS.has(ext)) return 'pdf';
  if (DOC_EXTS.has(ext)) return 'doc';
  if (SHEET_EXTS.has(ext)) return 'sheet';
  if (PPT_EXTS.has(ext)) return 'ppt';
  if (CODE_EXTS.has(ext)) return 'code';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (APP_EXTS.has(ext)) return 'app';
  return 'default';
}

function isPlainTextPath(filePath, isDir = false) {
  if (isDir) return false;
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile' || base === '.gitignore' || base === '.env' || base === 'license' || base === 'readme') {
    return true;
  }
  return PLAIN_TEXT_EXTS.has(path.extname(base));
}

function resolvePrimaryKind(items) {
  if (!Array.isArray(items) || !items.length) return 'default';
  if (items.length === 1) return items[0].kind || 'default';
  const firstKind = items[0].kind || 'default';
  if (items.every((i) => (i.kind || 'default') === firstKind)) return firstKind;
  if (items.some((i) => i.kind === 'folder')) return 'folder';
  return firstKind;
}

function resolveDynamicSlot5(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length > 0 && list.every((i) => i.isImage)) {
    return {
      action: 'compress_image',
      tag: '压缩',
      icon: 'compress',
      label: '松手：压缩图片并复制',
    };
  }
  if (list.length === 1 && list[0].isTextReadable) {
    return {
      action: 'copy_content',
      tag: '内容',
      icon: 'copyText',
      label: '松手：抄录纯文本内容到剪贴板',
    };
  }
  return {
    action: 'zip_files',
    tag: '打包',
    icon: 'zipBox',
    label: '松手：打包为 .zip 并叼在嘴里',
  };
}

function createZipViaDotNet(paths, outZipPath) {
  return new Promise((resolve, reject) => {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$outZip = $env:SCC_ZIP_OUT',
      '$srcList = ($env:SCC_ZIP_SOURCES | ConvertFrom-Json)',
      'if ($srcList -is [string]) { $srcList = @($srcList) }',
      'if (Test-Path -LiteralPath $outZip) { Remove-Item -LiteralPath $outZip -Force }',
      '$fs = [System.IO.File]::Open($outZip, [System.IO.FileMode]::Create)',
      '$zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create, $false)',
      'try {',
      '  foreach ($p in $srcList) {',
      '    if (Test-Path -LiteralPath $p -PathType Container) {',
      '      $dirInfo = Get-Item -LiteralPath $p',
      '      $baseName = $dirInfo.Name',
      '      $prefixLen = $dirInfo.FullName.TrimEnd("\\","/").Length',
      '      $files = Get-ChildItem -LiteralPath $p -Recurse -File -Force -ErrorAction SilentlyContinue',
      '      if (-not $files -or $files.Count -eq 0) { $zip.CreateEntry($baseName + "/") | Out-Null }',
      '      foreach ($f in $files) {',
      '        $rel = $f.FullName.Substring($prefixLen).TrimStart("\\","/").Replace("\\","/")',
      '        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, ($baseName + "/" + $rel), [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
      '      }',
      '    } elseif (Test-Path -LiteralPath $p -PathType Leaf) {',
      '      $fInfo = Get-Item -LiteralPath $p',
      '      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $fInfo.FullName, $fInfo.Name, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
      '    }',
      '  }',
      '} finally {',
      '  $zip.Dispose()',
      '  $fs.Dispose()',
      '}',
    ].join('; ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      {
        windowsHide: true,
        timeout: 45000,
        env: {
          ...process.env,
          SCC_ZIP_OUT: outZipPath,
          SCC_ZIP_SOURCES: JSON.stringify(paths),
        },
      },
      (err) => {
        if (err) reject(err);
        else resolve(outZipPath);
      }
    );
  });
}

function buildUniqueZipPath(items) {
  const first = items[0];
  const dir = path.dirname(first.path);
  const rawBase = first.isDir ? path.basename(first.path) : path.basename(first.path, path.extname(first.path));
  const cleanBase = (rawBase || 'archive').replace(/[<>:"/\\|?*]+/g, '_');
  const suffix = items.length > 1 ? `_${items.length}items` : '';
  const now = new Date();
  const pad2 = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  const candidate = path.join(dir, `${cleanBase}${suffix}_${stamp}.zip`);
  if (!fs.existsSync(candidate)) return candidate;
  return path.join(dir, `${cleanBase}${suffix}_${stamp}_${Math.floor(Math.random() * 900 + 100)}.zip`);
}

/**
 * Plug-in Provider: Drag-and-Drop File & Folder Quick Actions + Cat Mouth Carry Pocket (v3.1)
 *
 * Classifies dropped files/folders into 12 station-cafe pixel prop types:
 * folder / image / archive / pdf / doc / sheet / ppt / code / audio / video / app / default
 * Supports dynamic 5th slot: compress_image (images), copy_content (text/code), zip_files (folders/multi/other).
 */
class FileDropProvider {
  constructor(opts = {}) {
    this.id = 'file-drop';
    this.bus = opts.bus;
    this.clipboard = opts.clipboard || null;
    this.nativeImage = opts.nativeImage || null;
    this.setClipboardFiles = opts.setClipboardFiles || null;
    this.focusAntigravity = opts.focusAntigravity || null;
    this.zipBuilder = opts.zipBuilder || createZipViaDotNet;
    this.clipCacheDir = opts.clipCacheDir || path.join(os.tmpdir(), 'station-cafe-clip');
    this.carriedItems = [];
    this.carryMode = 'copy'; // 'copy' | 'cut'
  }

  start() {
    this._pruneOldClipFiles();
  }
  stop() {}

  _pruneOldClipFiles() {
    try {
      if (!fs.existsSync(this.clipCacheDir)) return;
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      for (const name of fs.readdirSync(this.clipCacheDir)) {
        const fp = path.join(this.clipCacheDir, name);
        try {
          const st = fs.statSync(fp);
          if (st.isFile() && st.mtimeMs < cutoff) fs.unlinkSync(fp);
        } catch {}
      }
    } catch {}
  }

  carryFromClipboard() {
    if (!this.clipboard) return { ok: false, empty: true };
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp = `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}_${Math.floor(Math.random() * 90 + 10)}`;

    // Priority 1: Clipboard image / screenshot -> materialize PNG & carry as Polaroid 'image' prop
    try {
      const img = this.clipboard.readImage?.();
      if (img && !img.isEmpty()) {
        fs.mkdirSync(this.clipCacheDir, { recursive: true });
        const buf = img.toPNG();
        const fileName = `截图_${stamp}.png`;
        const filePath = path.join(this.clipCacheDir, fileName);
        fs.writeFileSync(filePath, buf);
        const item = {
          path: filePath,
          name: fileName,
          isDir: false,
          exists: true,
          sizeBytes: buf.length,
          sizeLabel: formatBytes(buf.length),
          childCount: 0,
          isImage: true,
          isTextReadable: false,
          kind: 'image',
          kindLabel: '截图',
          clipType: 'image',
        };
        if (this.carriedItems.length >= 8) this.carriedItems.shift();
        this.carriedItems.push(item);
        this.carryMode = 'copy';
        const summary = this.getCarriedSummary();
        this.bus?.emitSignal(this.id, 'carry_updated', summary);
        this.bus?.emitSignal(this.id, 'file_processed', {
          action: 'carry_clipboard',
          count: 1,
          kind: 'image',
          label: `已叼住截图（${item.sizeLabel}）`,
        });
        return { ok: true, clipType: 'image', item, ...summary };
      }
    } catch {}

    // Priority 2: Clipboard plain text -> materialize UTF-8 .txt & carry as 'doc' letter prop
    try {
      const rawText = String(this.clipboard.readText?.() || '');
      if (rawText.trim().length > 0) {
        fs.mkdirSync(this.clipCacheDir, { recursive: true });
        const buf = Buffer.from(rawText, 'utf8');
        const filePath = path.join(this.clipCacheDir, `剪贴文本_${stamp}.txt`);
        fs.writeFileSync(filePath, buf);
        const firstLine = rawText.trim().split(/\r?\n/)[0].trim();
        const snippet = firstLine.length > 16 ? `${firstLine.slice(0, 16)}…` : firstLine;
        const item = {
          path: filePath,
          name: `剪贴：${snippet}`,
          isDir: false,
          exists: true,
          sizeBytes: buf.length,
          sizeLabel: `${rawText.length} 字`,
          childCount: 0,
          isImage: false,
          isTextReadable: true,
          kind: 'doc',
          kindLabel: '剪贴文本',
          clipType: 'text',
          clipText: rawText,
        };
        if (this.carriedItems.length >= 8) this.carriedItems.shift();
        this.carriedItems.push(item);
        this.carryMode = 'copy';
        const summary = this.getCarriedSummary();
        this.bus?.emitSignal(this.id, 'carry_updated', summary);
        this.bus?.emitSignal(this.id, 'file_processed', {
          action: 'carry_clipboard',
          count: 1,
          kind: 'doc',
          label: `已叼住文本（${rawText.length} 字）`,
        });
        return { ok: true, clipType: 'text', item, ...summary };
      }
    } catch {}

    this.bus?.emitSignal(this.id, 'file_processed', {
      action: 'carry_clipboard',
      count: 0,
      label: '剪贴板为空（无文本或截图）',
    });
    return { ok: false, empty: true };
  }

  restoreCarriedClipToClipboard(filePath) {
    const it = this.carriedItems.find((x) => x.path === filePath) || (this.carriedItems.length === 1 ? this.carriedItems[0] : null);
    if (!it) return { ok: false };
    if (it.clipType === 'text' && typeof it.clipText === 'string') {
      try { this.clipboard?.writeText(it.clipText); } catch {}
      this.bus?.emitSignal(this.id, 'file_processed', {
        action: 'copy_clip_item',
        count: 1,
        label: `已写回文本（${it.clipText.length} 字）`,
      });
      return { ok: true, clipType: 'text' };
    }
    if (it.clipType === 'image' && this.nativeImage && fs.existsSync(it.path)) {
      try {
        const img = this.nativeImage.createFromPath(it.path);
        if (img && !img.isEmpty()) {
          this.clipboard?.writeImage?.(img);
          this.bus?.emitSignal(this.id, 'file_processed', {
            action: 'copy_clip_item',
            count: 1,
            label: '已写回剪贴板截图',
          });
          return { ok: true, clipType: 'image' };
        }
      } catch {}
    }
    return { ok: false };
  }

  inspectPaths(filePaths) {
    const items = [];
    for (const raw of Array.isArray(filePaths) ? filePaths : []) {
      const p = String(raw || '').trim();
      if (!p) continue;
      let isDir = false;
      let exists = false;
      let sizeBytes = 0;
      let childCount = 0;
      try {
        const st = fs.statSync(p);
        exists = true;
        isDir = st.isDirectory();
        if (isDir) {
          try { childCount = fs.readdirSync(p).length; } catch {}
        } else {
          sizeBytes = Number(st.size) || 0;
        }
      } catch {}
      const ext = path.extname(p).toLowerCase();
      const kind = classifyFileKind(p, isDir);
      const isTextReadable = !isDir && isPlainTextPath(p, isDir) && (!exists || sizeBytes <= MAX_COPY_TEXT_BYTES);
      items.push({
        path: p,
        name: path.basename(p) || p,
        isDir,
        exists,
        sizeBytes,
        sizeLabel: isDir ? `${childCount} 项` : formatBytes(sizeBytes),
        childCount,
        isImage: !isDir && COMPRESSIBLE_IMAGE_EXTS.has(ext),
        isTextReadable,
        kind,
        kindLabel: KIND_LABELS[kind] || '文件',
      });
    }
    return items;
  }

  getCarriedSummary() {
    const kind = resolvePrimaryKind(this.carriedItems);
    const totalSizeBytes = this.carriedItems.reduce((acc, it) => acc + (it.isDir ? 0 : (Number(it.sizeBytes) || 0)), 0);
    const hasDir = this.carriedItems.some((it) => it.isDir);
    let sizeLabel = '';
    if (this.carriedItems.length === 1) {
      sizeLabel = this.carriedItems[0].sizeLabel || '';
    } else if (this.carriedItems.length > 1) {
      sizeLabel = hasDir
        ? (totalSizeBytes > 0 ? `含文件夹 · ${formatBytes(totalSizeBytes)}` : '含文件夹')
        : formatBytes(totalSizeBytes);
    }
    return {
      items: this.carriedItems.map((it) => ({ ...it })),
      count: this.carriedItems.length,
      mode: this.carryMode,
      kind,
      kindLabel: KIND_LABELS[kind] || '文件',
      totalSizeBytes,
      sizeLabel,
      label: this.carriedItems.length === 1
        ? this.carriedItems[0].name
        : this.carriedItems.length > 1
          ? `${this.carriedItems[0].name} 等 ${this.carriedItems.length} 项`
          : '',
    };
  }

  clearCarried() {
    this.carriedItems = [];
    this.carryMode = 'copy';
    this.bus?.emitSignal(this.id, 'carry_updated', this.getCarriedSummary());
    return this.getCarriedSummary();
  }

  async removeCarriedItem(index) {
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.carriedItems.length) {
      return this.getCarriedSummary();
    }
    this.carriedItems.splice(idx, 1);
    if (this.carriedItems.length > 0 && typeof this.setClipboardFiles === 'function') {
      await this.setClipboardFiles(this.carriedItems.map((i) => i.path), this.carryMode).catch(() => {});
    }
    const summary = this.getCarriedSummary();
    this.bus?.emitSignal(this.id, 'carry_updated', summary);
    return summary;
  }

  setCarryMode(mode) {
    this.carryMode = mode === 'cut' ? 'cut' : 'copy';
    this.bus?.emitSignal(this.id, 'carry_updated', this.getCarriedSummary());
    return this.getCarriedSummary();
  }

  async executeAction(action, filePaths) {
    if (action === 'copy_clip_item') {
      const targetPath = Array.isArray(filePaths) ? filePaths[0] : '';
      const res = this.restoreCarriedClipToClipboard(targetPath);
      if (res.ok) return res;
    }

    const items = this.inspectPaths(filePaths);
    const paths = items.map((i) => i.path);
    if (!paths.length) return { ok: false, action, count: 0 };

    if (action === 'carry' || action === 'carry_cut') {
      this.carriedItems = items;
      this.carryMode = action === 'carry_cut' ? 'cut' : 'copy';
      if (typeof this.setClipboardFiles === 'function') {
        await this.setClipboardFiles(paths, this.carryMode).catch(() => {});
      }
      const summary = this.getCarriedSummary();
      this.bus?.emitSignal(this.id, 'carry_updated', summary);
      this.bus?.emitSignal(this.id, 'file_processed', {
        action,
        count: paths.length,
        kind: summary.kind,
        label: this.carryMode === 'cut'
          ? `已叼住${summary.kindLabel}${paths.length > 1 ? ` ×${paths.length}` : ''}（剪切）`
          : `已叼住${summary.kindLabel}${paths.length > 1 ? ` ×${paths.length}` : ''}`,
      });
      return { ok: true, action, ...summary };
    }

    if (action === 'copy_files' || action === 'cut_files') {
      const mode = action === 'cut_files' ? 'cut' : 'copy';
      let ok = false;
      if (typeof this.setClipboardFiles === 'function') {
        ok = await this.setClipboardFiles(paths, mode).catch(() => false);
      }
      if (!ok) {
        try { this.clipboard?.writeText(paths.join('\n')); } catch {}
      }
      const primaryLabel = KIND_LABELS[resolvePrimaryKind(items)] || '文件';
      this.bus?.emitSignal(this.id, 'file_processed', {
        action,
        count: paths.length,
        label: ok
          ? (mode === 'cut' ? `已剪切 ${paths.length} 项${primaryLabel}` : `已复制 ${paths.length} 项${primaryLabel}`)
          : `已复制 ${paths.length} 个路径`,
      });
      return { ok, action, count: paths.length, mode };
    }

    if (action === 'copy_content') {
      const chunks = [];
      let totalBytes = 0;
      for (const it of items) {
        if (!it.exists || it.isDir || !it.isTextReadable) continue;
        if (totalBytes + it.sizeBytes > MAX_COPY_TEXT_BYTES) continue;
        try {
          const buf = fs.readFileSync(it.path);
          if (buf.includes(0)) continue; // skip binary files
          totalBytes += buf.length;
          const text = buf.toString('utf8');
          chunks.push(items.length > 1 ? `// === ${it.name} ===\n${text}` : text);
        } catch {}
      }
      if (chunks.length > 0) {
        const joined = chunks.join('\n\n');
        try { this.clipboard?.writeText(joined); } catch {}
        this.bus?.emitSignal(this.id, 'file_processed', {
          action: 'copy_content',
          count: chunks.length,
          label: `已抄录文本（${joined.length} 字）`,
        });
        return { ok: true, action: 'copy_content', count: chunks.length, charCount: joined.length };
      }
      // Fallback: copy paths if no readable plain text
      try { this.clipboard?.writeText(paths.join('\n')); } catch {}
      this.bus?.emitSignal(this.id, 'file_processed', {
        action: 'copy_content',
        count: paths.length,
        label: '非纯文本 · 已复制路径',
      });
      return { ok: true, action: 'copy_content', count: paths.length, fallbackPath: true };
    }

    if (action === 'zip_files') {
      const existing = items.filter((it) => it.exists);
      if (existing.length > 0) {
        const outZip = buildUniqueZipPath(existing);
        try {
          await this.zipBuilder(existing.map((i) => i.path), outZip);
          const zipItems = this.inspectPaths([outZip]);
          this.carriedItems = zipItems;
          this.carryMode = 'copy';
          if (typeof this.setClipboardFiles === 'function') {
            await this.setClipboardFiles([outZip], 'copy').catch(() => {});
          }
          const summary = this.getCarriedSummary();
          this.bus?.emitSignal(this.id, 'carry_updated', summary);
          this.bus?.emitSignal(this.id, 'file_processed', {
            action: 'zip_files',
            count: existing.length,
            kind: 'archive',
            outPath: outZip,
            label: `已打包 .zip 并叼在嘴里`,
          });
          return { ok: true, action: 'zip_files', outPath: outZip, ...summary };
        } catch {
          this.bus?.emitSignal(this.id, 'file_processed', {
            action: 'zip_files',
            count: 0,
            label: '打包 .zip 失败',
          });
          return { ok: false, action: 'zip_files', count: 0 };
        }
      }
    }

    if (action === 'compress_image' && this.nativeImage) {
      let compressedCount = 0;
      const outPaths = [];
      for (const it of items) {
        if (!it.isImage || !it.exists) continue;
        try {
          const img = this.nativeImage.createFromPath(it.path);
          if (img.isEmpty()) continue;
          const jpgBuf = img.toJPEG(82);
          const dir = path.dirname(it.path);
          const ext = path.extname(it.path);
          const base = path.basename(it.path, ext);
          const outPath = path.join(dir, `${base}_compressed.jpg`);
          fs.writeFileSync(outPath, jpgBuf);
          outPaths.push(outPath);
          compressedCount++;
        } catch {}
      }
      if (compressedCount > 0) {
        if (typeof this.setClipboardFiles === 'function') {
          await this.setClipboardFiles(outPaths, 'copy').catch(() => {});
        } else {
          try { this.clipboard?.writeText(outPaths.join('\n')); } catch {}
        }
        this.bus?.emitSignal(this.id, 'file_processed', {
          action: 'compress_image',
          count: compressedCount,
          label: `已压缩 ${compressedCount} 张图`,
        });
        return { ok: true, action: 'compress_image', count: compressedCount, outPaths };
      }
    }

    try { this.clipboard?.writeText(paths.join('\n')); } catch {}
    if (action === 'copy_and_focus_ag' && typeof this.focusAntigravity === 'function') {
      void this.focusAntigravity();
    }
    this.bus?.emitSignal(this.id, 'file_processed', {
      action: action || 'copy_path',
      count: paths.length,
      label: action === 'copy_and_focus_ag' ? '已复制路径并切回' : `已复制 ${paths.length} 个路径`,
    });
    return { ok: true, action: action || 'copy_path', count: paths.length };
  }
}

module.exports = {
  FileDropProvider,
  classifyFileKind,
  resolvePrimaryKind,
  resolveDynamicSlot5,
  formatBytes,
  KIND_LABELS,
};
