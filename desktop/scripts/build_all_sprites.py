"""
Single idempotent sprite pipeline for Station Cafe Cat Desktop.

Deterministically builds the complete 171-frame `assets/desktop_sprites_bundle.json`
and 12 high-resolution `assets/drag_icons/*.png` files from:
  - Base Antigravity plugin bundle (`master_v11_bundle.json`, 125 frames)
  - Archived source sheets in `assets/source_sheets/`:
      * desktop_poses6.jpg   -> scruff_0/1, perch_0/1, jump_0, fall_0 (6)
      * (procedural overlay) -> music_0/1 (2)
      * v24_peek.jpg         -> peek_0/1 (2)
      * v24_peek_ring.jpg    -> peek_ring_0..3 (4)
      * v24_carry_walk.jpg   -> carry_walk_0..3 (4)
      * v25_carry_sit.jpg    -> carry_hold_0, carry_bite_0 (2)
      * v26_file_props.jpg   -> file_prop_* (12) + carry_*_base (6) + carry_*_lip (6) + drag_icons (12)
      * v27_peek_carry.jpg   -> peek_carry_0/1 (2)
Total: 171 frames. Safe to re-run at any time with identical deterministic output.
"""

import base64
import io
import json
import math
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

DESKTOP_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = DESKTOP_ROOT / 'assets' / 'source_sheets'
DRAG_ICONS_DIR = DESKTOP_ROOT / 'assets' / 'drag_icons'
OUT_BUNDLE = DESKTOP_ROOT / 'assets' / 'desktop_sprites_bundle.json'

PLUGIN_ROOT = Path(r'C:\Users\R9000P\.gemini\config\plugins\station-cafe-cat')
BASE_BUNDLE = PLUGIN_ROOT / 'assets' / 'sprites_v11' / 'master_v11_bundle.json'
CORE_REF_SHEET = PLUGIN_ROOT / 'assets' / 'source_sheets' / '01_core_poses.jpg'

CAT_W = 112
CAT_H = 88
LEDGE_Y = 72
PROP_W = 22
PROP_H = 18

FILE_PROP_KINDS = [
    'folder', 'image', 'archive', 'pdf',
    'doc', 'sheet', 'ppt', 'code',
    'audio', 'video', 'app', 'default',
]


def decode_uri(uri):
    raw = base64.b64decode(uri.split(',', 1)[1])
    return Image.open(io.BytesIO(raw)).convert('RGBA')


def to_data_uri(im):
    buf = io.BytesIO()
    im.save(buf, format='WEBP', lossless=True, quality=75, method=3)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


def keep_main_component(pil_rgba):
    arr = np.array(pil_rgba)
    mask = arr[..., 3] > 20
    H, W = mask.shape
    vis = np.zeros((H, W), dtype=bool)
    comps = []
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            if mask[y, x] and not vis[y, x]:
                q = deque([(y, x)])
                vis[y, x] = True
                pts = []
                while q:
                    cy, cx = q.popleft()
                    pts.append((cy, cx))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            q.append((ny, nx))
                comps.append(pts)
    if comps:
        comps.sort(key=len, reverse=True)
        keep = np.zeros((H, W), dtype=bool)
        ys, xs = zip(*comps[0])
        keep[ys, xs] = True
        padded = np.pad(keep, 2)
        dil = np.zeros_like(keep)
        for dy in range(5):
            for dx in range(5):
                dil |= padded[dy:dy + H, dx:dx + W]
        arr[~dil, 3] = 0
    res = Image.fromarray(arr, 'RGBA')
    bb = res.getbbox()
    return res.crop(bb) if bb else res


def pre_shrink(pil_img, max_side=384):
    """Downscale ultra-high-res AI source cells to <=384px (~6-7x supersampling for 50-60px pixel art) for 30x faster BFS."""
    w, h = pil_img.size
    m = max(w, h)
    if m <= max_side:
        return pil_img
    scale = max_side / float(m)
    return pil_img.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.LANCZOS)


def chroma_key(pil_img, keep_small_sparkles=False):
    pil_img = pre_shrink(pil_img, 420)
    arr = np.array(pil_img.convert('RGBA'), dtype=np.float32)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    max_rb = np.maximum(r, b)
    g_ex = g - max_rb
    alpha = np.clip((108.0 - g_ex) / 68.0, 0.0, 1.0)
    alpha[g_ex > 108.0] = 0.0
    g_c = np.where(g > max_rb, np.minimum(g, max_rb + 2.0), g)
    fringe = (alpha > 0.01) & (alpha < 0.94) & (g_ex > 12.0)
    is_bright = (r > 180) & (g > 150)
    dark_fringe = fringe & (~is_bright)
    r_c = np.where(dark_fringe, r * 0.45, r)
    g_c = np.where(dark_fringe, g_c * 0.45, g_c)
    b_c = np.where(dark_fringe, b * 0.52, b)
    out = np.stack([
        np.clip(r_c, 0, 255),
        np.clip(g_c, 0, 255),
        np.clip(b_c, 0, 255),
        np.clip(alpha * 255, 0, 255),
    ], axis=-1).astype(np.uint8)
    im = Image.fromarray(out, 'RGBA')
    if not keep_small_sparkles:
        return keep_main_component(im)
    bb = im.getbbox()
    return im.crop(bb) if bb else im


def chroma_key_prop_flood(pil_img):
    """Border flood-fill chroma key so green/cyan interior colors (sheet, code '</>') stay intact."""
    pil_img = pre_shrink(pil_img, 360)
    arr = np.array(pil_img.convert('RGBA'), dtype=np.float32)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    max_rb = np.maximum(r, b)
    g_ex = g - max_rb
    is_bg = (g > 155.0) & (g_ex > 88.0) & (r < 115.0) & (b < 115.0)
    H, W = is_bg.shape
    bg_flood = np.zeros((H, W), dtype=bool)
    q = deque()
    for x in range(W):
        for y in (0, H - 1):
            if is_bg[y, x] and not bg_flood[y, x]:
                bg_flood[y, x] = True
                q.append((y, x))
    for y in range(H):
        for x in (0, W - 1):
            if is_bg[y, x] and not bg_flood[y, x]:
                bg_flood[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < H and 0 <= nx < W and not bg_flood[ny, nx]:
                if (g[ny, nx] > 125.0) and (g_ex[ny, nx] > 48.0) and (r[ny, nx] < 135.0) and (b[ny, nx] < 135.0):
                    bg_flood[ny, nx] = True
                    q.append((ny, nx))

    alpha = np.where(bg_flood, 0.0, 255.0)
    padded = np.pad(bg_flood, 1, constant_values=True)
    touches_bg = (~bg_flood) & (padded[0:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, 0:-2] | padded[1:-1, 2:])
    green_spill = touches_bg & (g_ex > 16.0)
    r_c = np.where(green_spill, r * 0.6, r)
    g_c = np.where(green_spill, np.minimum(g, max_rb + 2.0) * 0.6, g)
    b_c = np.where(green_spill, b * 0.65, b)
    out = np.stack([np.clip(r_c, 0, 255), np.clip(g_c, 0, 255), np.clip(b_c, 0, 255), alpha], axis=-1).astype(np.uint8)
    im = Image.fromarray(out, 'RGBA')
    bb = im.getbbox()
    return im.crop(bb) if bb else im


def build_station_palette(sample_imgs, n_colors=64):
    strips = []
    for im in sample_imgs:
        arr = np.array(im.convert('RGBA'))
        fg = arr[arr[..., 3] > 140][:, :3]
        if len(fg) > 0:
            step = max(1, len(fg) // 1600)
            strips.append(fg[::step])
            r, g, b = fg[:, 0].astype(float), fg[:, 1].astype(float), fg[:, 2].astype(float)
            is_pink = (r > 135) & (r - g > 28) & (b > 75) & (r - b < 95)
            is_cream = (r > 195) & (g > 175) & (b > 130)
            is_gold = (r > 180) & (g > 130) & (b < 110)
            # Protect rich prop accents (crimson PDF, forest-green Excel, mint-cyan Code, orange PPT)
            is_accent = ((r > 140) & (r - g > 45)) | ((g > 110) & (g - r > 18)) | ((b > 120) & (g > 120) & (r < 120))
            for mask_col, rep in ((is_pink, 4), (is_cream, 4), (is_gold, 3), (is_accent, 4)):
                sub = fg[mask_col]
                if len(sub) > 0:
                    sstep = max(1, len(sub) // 240)
                    strips.append(np.repeat(sub[::sstep], rep, axis=0))
    all_px = np.concatenate(strips, axis=0)
    px_f = (all_px.astype(np.float32) - 128.0) * 1.04 + 128.0
    px_f[:, 0] += 2.5
    px_f[:, 1] += 0.6
    px_f[:, 2] -= 1.8
    px_u8 = np.clip(px_f, 0, 255).astype(np.uint8)
    side = int(math.ceil(math.sqrt(len(px_u8))))
    padded = np.zeros((side * side, 3), dtype=np.uint8)
    padded[:len(px_u8)] = px_u8
    return Image.fromarray(padded.reshape(side, side, 3), 'RGB').quantize(
        colors=n_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    )


def hibit_pixelize(pil_rgba, target_w, target_h, pal_img, preserve_bright_sparkles=False):
    small = pil_rgba.resize((target_w, target_h), Image.LANCZOS)
    arr = np.array(small, dtype=np.float32)
    mask = arr[..., 3] >= (88 if preserve_bright_sparkles else 108)
    rgb = (arr[..., :3].copy() - 128.0) * 1.04 + 128.0
    rgb[..., 0] += 2.5
    rgb[..., 1] += 0.6
    rgb[..., 2] -= 1.8
    rgb_u8 = np.clip(rgb, 0, 255).astype(np.uint8)
    fg_img = Image.fromarray(np.where(mask[..., None], rgb_u8, np.array([18, 15, 20], dtype=np.uint8)), 'RGB')
    quant = fg_img.quantize(palette=pal_img, dither=Image.Dither.NONE).convert('RGB')
    q_arr = np.array(quant, dtype=np.uint8)
    padded = np.pad(mask, 1, constant_values=False)
    eroded = padded[0:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, 0:-2] & padded[1:-1, 2:]
    edge = mask & (~eroded)
    lum = 0.299 * q_arr[..., 0] + 0.587 * q_arr[..., 1] + 0.114 * q_arr[..., 2]
    ink = edge & (lum < 145)
    q_arr[ink] = (q_arr[ink].astype(np.float32) * 0.56).astype(np.uint8)
    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    out[..., :3] = q_arr
    out[..., 3] = np.where(mask, 255, 0)
    return Image.fromarray(out, 'RGBA')


def pixelize_prop(pil_rgba, max_w, max_h):
    scale = min(max_w / pil_rgba.width, max_h / pil_rgba.height)
    tw = max(8, int(round(pil_rgba.width * scale)))
    th = max(8, int(round(pil_rgba.height * scale)))
    small = pil_rgba.resize((tw, th), Image.LANCZOS)
    arr = np.array(small, dtype=np.float32)
    mask = arr[..., 3] >= 112
    rgb = np.clip((arr[..., :3] - 128.0) * 1.06 + 128.0, 0, 255).astype(np.uint8)
    padded = np.pad(mask, 1, constant_values=False)
    eroded = padded[0:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, 0:-2] & padded[1:-1, 2:]
    edge = mask & (~eroded)
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    dark_edge = edge & (lum < 175)
    rgb[dark_edge] = (rgb[dark_edge].astype(np.float32) * 0.52).astype(np.uint8)
    out = np.zeros((th, tw, 4), dtype=np.uint8)
    out[..., :3] = rgb
    out[..., 3] = np.where(mask, 255, 0)
    return Image.fromarray(out, 'RGBA')


def find_head_cx(im, frac=0.42):
    arr = np.array(im)
    mask = arr[..., 3] > 0
    h, w = mask.shape
    ys, xs = np.where(mask[:max(4, int(h * frac)), :])
    return float(xs.mean()) if len(xs) else w / 2.0


def find_vertical_cut_edge_x(rgba_im):
    arr = np.array(rgba_im)
    alpha = arr[..., 3] > 120
    H, W = alpha.shape
    min_x = int(W * 0.72)
    counts = {}
    for y in range(H):
        xs = np.where(alpha[y])[0]
        if len(xs) > 0:
            rx = int(xs[-1])
            if rx >= min_x:
                counts[rx] = counts.get(rx, 0) + 1
    if not counts:
        return W - 1
    return max(counts.keys(), key=lambda cx: sum(counts.get(k, 0) for k in range(cx - 2, cx + 3)))


def crisp_2x_sprite(pil_rgba, target_w_1x, target_h_1x, alpha_th=116):
    """
    Clean 2x-resolution downsample (no 64-color MEDIANCUT re-quantization, no double
    outline darkening, no warm color shift) for source sheets that are already drawn
    in crisp pixel art. Preserves bright amber eyes, clean outlines, and fine mouth-prop details.
    """
    tw2 = max(16, int(round(target_w_1x * 2)))
    th2 = max(16, int(round(target_h_1x * 2)))
    small = pil_rgba.resize((tw2, th2), Image.LANCZOS)
    arr = np.array(small, dtype=np.uint8)
    mask = arr[..., 3] >= alpha_th
    out = np.zeros((th2, tw2, 4), dtype=np.uint8)
    out[..., :3] = arr[..., :3]
    out[..., 3] = np.where(mask, 255, 0)
    return Image.fromarray(out, 'RGBA')


def place_on_canvas_2x(spr_2x, x0_1x, y0_1x):
    canvas = Image.new('RGBA', (CAT_W * 2, CAT_H * 2), (0, 0, 0, 0))
    canvas.alpha_composite(spr_2x, (int(round(x0_1x * 2)), int(round(y0_1x * 2))))
    return canvas


def place_on_canvas(spr, x0, y0):
    canvas = Image.new('RGBA', (CAT_W, CAT_H), (0, 0, 0, 0))
    canvas.alpha_composite(spr, (int(round(x0)), int(round(y0))))
    return canvas


def draw_pixel_headphones(canvas, head_cx, head_cy, y_shift=0):
    d = ImageDraw.Draw(canvas)
    ink = (22, 17, 22, 255)
    brass_dk = (142, 88, 42, 255)
    brass = (212, 154, 78, 255)
    brass_hi = (248, 216, 144, 255)
    pad_dk = (58, 36, 32, 255)
    pad_mid = (96, 60, 48, 255)
    cy = head_cy + y_shift - 2
    lx = head_cx - 12
    d.ellipse([lx - 3, cy - 5, lx + 3, cy + 5], fill=ink)
    d.ellipse([lx - 2, cy - 4, lx + 2, cy + 4], fill=pad_dk)
    d.ellipse([lx - 2, cy - 3, lx + 1, cy + 3], fill=brass_dk)
    d.rectangle([lx - 1, cy - 2, lx, cy + 2], fill=brass)
    d.point((lx - 1, cy - 2), fill=brass_hi)
    d.point((lx, cy - 1), fill=brass_hi)
    d.point((lx + 1, cy + 1), fill=pad_mid)
    rx = head_cx + 12
    d.ellipse([rx - 2, cy - 4, rx + 3, cy + 4], fill=ink)
    d.ellipse([rx - 1, cy - 3, rx + 2, cy + 3], fill=pad_dk)
    d.rectangle([rx, cy - 2, rx + 2, cy + 2], fill=brass_dk)
    d.rectangle([rx + 1, cy - 2, rx + 1, cy + 1], fill=brass)
    d.point((rx + 1, cy - 2), fill=brass_hi)
    for dx, dy in ((-12, -5), (-11, -6), (-11, -7), (12, -5), (11, -6)):
        d.point((head_cx + dx, cy + dy), fill=ink)
        d.point((head_cx + dx + (1 if dx < 0 else -1), cy + dy), fill=brass_dk)


def extract_clean_base_and_lip(cat_im, search_box, mouth_xy):
    arr = np.array(cat_im.copy())
    H, W = arr.shape[:2]
    x0, y0, x1, y1 = search_box
    r, g, b, a = arr[..., 0].astype(int), arr[..., 1].astype(int), arr[..., 2].astype(int), arr[..., 3]
    cream = np.zeros((H, W), dtype=bool)
    for y in range(y0, y1):
        for x in range(x0, x1):
            if a[y, x] > 120 and r[y, x] > 175 and g[y, x] > 148 and b[y, x] > 105:
                cream[y, x] = True
    padded_c = np.pad(cream, 3, constant_values=False)
    near_cream = np.zeros_like(cream)
    for dy in range(7):
        for dx in range(7):
            near_cream |= padded_c[dy:dy + H, dx:dx + W]
    env = np.zeros((H, W), dtype=bool)
    for y in range(y0, y1):
        for x in range(x0, x1):
            if not near_cream[y, x] or a[y, x] < 120:
                continue
            if cream[y, x]:
                env[y, x] = True
            elif r[y, x] > 120 and (r[y, x] - b[y, x]) > 25:
                if cream[max(0, y - 2):min(H, y + 3), max(0, x - 2):min(W, x + 3)].sum() >= 3:
                    env[y, x] = True
    pad1 = np.pad(env, 1, constant_values=False)
    dil1 = pad1[0:-2, 1:-1] | pad1[2:, 1:-1] | pad1[1:-1, 0:-2] | pad1[1:-1, 2:]
    env_outline = dil1 & (~env) & (a > 120)
    mx, my = mouth_xy
    for y in range(y0, min(H, y1 + 2)):
        for x in range(max(0, x0 - 1), min(W, x1 + 1)):
            if env_outline[y, x] and y >= my + 1:
                lum = 0.299 * r[y, x] + 0.587 * g[y, x] + 0.114 * b[y, x]
                is_gold_bell = (r[y, x] > 160 and g[y, x] > 110 and b[y, x] < 85)
                if not is_gold_bell and lum < 125:
                    env[y, x] = True
    base = arr.copy()
    base[env] = [0, 0, 0, 0]
    for _ in range(3):
        cur_a = base[..., 3] > 120
        to_fill = []
        for y in range(y0, min(H, y1 + 2)):
            for x in range(x0, min(W, x1 + 1)):
                if not env[y, x] or cur_a[y, x] or x < mx - 3:
                    continue
                has_above = cur_a[max(0, y - 3):y, x].any()
                has_below = cur_a[y + 1:min(H, y + 4), x].any()
                has_right = cur_a[y, x + 1:min(W, x + 5)].any()
                if has_right and (has_above or has_below):
                    for dy, dx in ((0, 1), (-1, 0), (1, 0), (-1, 1), (1, 1), (0, 2)):
                        ny, nx = y + dy, x + dx
                        if 0 <= ny < H and 0 <= nx < W and cur_a[ny, nx]:
                            nr, ng, nb, _ = base[ny, nx]
                            if not (nr > 175 and ng > 125 and nb < 95):
                                to_fill.append((y, x, (nr, ng, nb, 255)))
                                break
        for y, x, col in to_fill:
            base[y, x] = col
    lip = np.zeros((H, W, 4), dtype=np.uint8)
    for y in range(max(0, my - 3), min(H, my + 2)):
        for x in range(max(0, mx - 4), min(W, mx + 5)):
            if a[y, x] > 120 and not env[y, x]:
                is_amber_eye = (r[y, x] > 145 and g[y, x] > 95 and b[y, x] < 70)
                if not is_amber_eye:
                    lip[y, x] = arr[y, x]
    return Image.fromarray(base, 'RGBA'), Image.fromarray(lip, 'RGBA')


def build_all():
    bundle = json.loads(BASE_BUNDLE.read_text(encoding='utf-8'))
    # Re-encode base 125 plugin sprites as bit-exact lossless WebP for smaller bundle & faster decode
    for k, uri in list(bundle.get('sprites', {}).items()):
        if isinstance(uri, str) and uri.startswith('data:image/png;base64,'):
            bundle['sprites'][k] = to_data_uri(decode_uri(uri))
    bundle.setdefault('meta', {})['encoding'] = 'webp-lossless'
    core_ref = chroma_key(Image.open(CORE_REF_SHEET).crop((0, 0, 512, 512)))

    # 1. Core 6 desktop poses (scruff_0/1, perch_0/1, jump_0, fall_0)
    poses_sheet = Image.open(SRC_DIR / 'desktop_poses6.jpg').convert('RGB')
    W, H = poses_sheet.size
    cw, ch = W // 3, H // 2
    raw_poses = {}
    for name, r, c in (
        ('scruff_0', 0, 0), ('scruff_1', 0, 1), ('perch_0', 0, 2),
        ('perch_1', 1, 0),  ('jump_0', 1, 1),   ('fall_0', 1, 2),
    ):
        box = (c * cw, r * ch, (c + 1) * cw if c < 2 else W, (r + 1) * ch if r < 1 else H)
        raw_poses[name] = chroma_key(poses_sheet.crop(box))
    pal_poses = build_station_palette([core_ref] + list(raw_poses.values()), n_colors=64)
    for name in ('scruff_0', 'scruff_1'):
        im = raw_poses[name]
        px = hibit_pixelize(im, max(12, int(round(im.width * (62 / im.height)))), 62, pal_poses)
        bundle['sprites'][name] = to_data_uri(place_on_canvas(px, 56.0 - find_head_cx(px, 0.35), 16))
    for name in ('perch_0', 'perch_1'):
        im = raw_poses[name]
        px = hibit_pixelize(im, max(12, int(round(im.width * (52 / im.height)))), 52, pal_poses)
        bundle['sprites'][name] = to_data_uri(place_on_canvas(px, 44.0 - find_head_cx(px, 0.35), 33))
    for name in ('jump_0', 'fall_0'):
        im = raw_poses[name]
        tw = max(12, int(round(im.width * (54 / im.height))))
        px = hibit_pixelize(im, tw, 54, pal_poses)
        bundle['sprites'][name] = to_data_uri(place_on_canvas(px, (CAT_W - tw) / 2.0, 18))

    # 2. Music groove frames (music_0/1)
    torso = decode_uri(bundle['sprites']['idle_torso'])
    head_closed = decode_uri(bundle['sprites']['idle_head_closed'])
    hb = head_closed.getbbox()
    hcx, hcy = (hb[0] + hb[2]) // 2, (hb[1] + hb[3]) // 2 + 2
    for idx, (tail_k, dx, dy) in enumerate((('tail_1', 0, 0), ('tail_5', -1, 2))):
        m = Image.new('RGBA', (CAT_W, CAT_H), (0, 0, 0, 0))
        m.alpha_composite(decode_uri(bundle['sprites'][tail_k]))
        m.alpha_composite(torso)
        m.alpha_composite(head_closed, (dx, dy))
        draw_pixel_headphones(m, hcx + dx, hcy, y_shift=dy)
        bundle['sprites'][f'music_{idx}'] = to_data_uri(m)

    # 3. Native side-peek (peek_0/1), peek-ring (peek_ring_0..3), and carry-walk (carry_walk_0..3)
    im_peek = Image.open(SRC_DIR / 'v24_peek.jpg').convert('RGB')
    pw, ph = im_peek.size
    raw_peeks = [chroma_key(im_peek.crop((0, 0, pw // 2, ph))), chroma_key(im_peek.crop((pw // 2, 0, pw, ph)))]

    im_ring = Image.open(SRC_DIR / 'v24_peek_ring.jpg').convert('RGB')
    rw, rh = im_ring.size
    raw_rings = [
        chroma_key(im_ring.crop((0, 0, rw // 2, rh // 2)), keep_small_sparkles=True),
        chroma_key(im_ring.crop((rw // 2, 0, rw, rh // 2)), keep_small_sparkles=True),
        chroma_key(im_ring.crop((0, rh // 2, rw // 2, rh)), keep_small_sparkles=True),
        chroma_key(im_ring.crop((rw // 2, rh // 2, rw, rh)), keep_small_sparkles=True),
    ]

    im_walk = Image.open(SRC_DIR / 'v24_carry_walk.jpg').convert('RGB')
    ww, wh = im_walk.size
    raw_walks = [
        chroma_key(im_walk.crop((0, 0, ww // 2, wh // 2))),
        chroma_key(im_walk.crop((ww // 2, 0, ww, wh // 2))),
        chroma_key(im_walk.crop((0, wh // 2, ww // 2, wh))),
        chroma_key(im_walk.crop((ww // 2, wh // 2, ww, wh))),
    ]

    pal_v24 = build_station_palette([core_ref] + raw_peeks + raw_rings + raw_walks, n_colors=64)
    for idx, raw in enumerate(raw_peeks):
        cut_x = find_vertical_cut_edge_x(raw)
        tr = raw.crop((0, 0, min(raw.width, cut_x + 1), raw.height))
        tw = max(16, int(round(tr.width * (50 / tr.height))))
        px_1x = hibit_pixelize(tr, tw, 50, pal_v24)
        bundle['sprites'][f'peek_{idx}'] = to_data_uri(place_on_canvas(px_1x, CAT_W - tw, (CAT_H - 50) // 2))

    ring_trimmed = [r.crop((0, 0, min(r.width, find_vertical_cut_edge_x(r) + 1), r.height)) for r in raw_rings]
    ring_scale = 53.0 / ring_trimmed[0].height
    for idx, tr in enumerate(ring_trimmed):
        tw, th = max(20, int(round(tr.width * ring_scale))), max(20, int(round(tr.height * ring_scale)))
        px_1x = hibit_pixelize(tr, tw, th, pal_v24, preserve_bright_sparkles=True)
        y0 = max(2, min(CAT_H - th - 2, 17 if idx != 2 else 16))
        bundle['sprites'][f'peek_ring_{idx}'] = to_data_uri(place_on_canvas(px_1x, CAT_W - tw, y0))

    carry_walk_ims = {}
    for idx, raw in enumerate(raw_walks):
        tw = max(24, int(round(raw.width * (50 / raw.height))))
        px_1x = hibit_pixelize(raw, tw, 50, pal_v24)
        placed = place_on_canvas(px_1x, 27, LEDGE_Y - 50)
        carry_walk_ims[f'carry_walk_{idx}'] = placed
        bundle['sprites'][f'carry_walk_{idx}'] = to_data_uri(placed)

    # 4. Seated & offering carry poses (carry_hold_0, carry_bite_0) — unified 1x hibit_pixelize matching base cat!
    im_sit = Image.open(SRC_DIR / 'v25_carry_sit.jpg').convert('RGB')
    sw, sh = im_sit.size
    raw_hold = chroma_key(im_sit.crop((0, 0, sw // 2, sh)))
    raw_bite = chroma_key(im_sit.crop((sw // 2, 0, sw, sh)))
    pal_sit = build_station_palette([core_ref, raw_hold, raw_bite], n_colors=64)

    tw_h = max(20, int(round(raw_hold.width * (59 / raw_hold.height))))
    px_hold_1x = hibit_pixelize(raw_hold, tw_h, 59, pal_sit)
    im_hold = place_on_canvas(px_hold_1x, 55.0 - find_head_cx(px_hold_1x), LEDGE_Y - 59 + 4)
    bundle['sprites']['carry_hold_0'] = to_data_uri(im_hold)

    tw_b = max(20, int(round(raw_bite.width * (55 / raw_bite.height))))
    px_bite_1x = hibit_pixelize(raw_bite, tw_b, 55, pal_sit)
    im_bite = place_on_canvas(px_bite_1x, 53.0 - find_head_cx(px_bite_1x), LEDGE_Y - 55)
    bundle['sprites']['carry_bite_0'] = to_data_uri(im_bite)

    # 5. 12 File-type pixel props + 44x44 drag icons + clean empty-mouth bases & ':3' lips (kept intact)
    DRAG_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    im_props = Image.open(SRC_DIR / 'v26_file_props.jpg').convert('RGB')
    prw, prh = im_props.size
    pcw, pch = prw / 4.0, prh / 3.0
    for idx, kind in enumerate(FILE_PROP_KINDS):
        row, col = divmod(idx, 4)
        cell = im_props.crop((int(round(col * pcw)), int(round(row * pch)), int(round((col + 1) * pcw)), int(round((row + 1) * pch))))
        raw = chroma_key_prop_flood(cell)
        drag_im = Image.new('RGBA', (44, 44), (0, 0, 0, 0))
        d_scale = min(38.0 / raw.width, 38.0 / raw.height)
        dw, dh = max(12, int(round(raw.width * d_scale))), max(12, int(round(raw.height * d_scale)))
        drag_im.alpha_composite(raw.resize((dw, dh), Image.LANCZOS), ((44 - dw) // 2, (44 - dh) // 2))
        drag_im.save(DRAG_ICONS_DIR / f'{kind}.png', format='PNG', optimize=True)

        px_prop = pixelize_prop(raw, 16, 14)
        c_prop = Image.new('RGBA', (PROP_W, PROP_H), (0, 0, 0, 0))
        c_prop.alpha_composite(px_prop, ((PROP_W - px_prop.width) // 2, (PROP_H - px_prop.height) // 2))
        bundle['sprites'][f'file_prop_{kind}'] = to_data_uri(c_prop)

    for im_src, base_k, lip_k, sbox, mxy in (
        (im_hold, 'carry_hold_base', 'carry_hold_lip', (38, 39, 59, 54), (52, 42)),
        (im_bite, 'carry_bite_base', 'carry_bite_lip', (36, 40, 58, 56), (49, 44)),
        (carry_walk_ims['carry_walk_0'], 'carry_walk_base_0', 'carry_walk_lip_0', (25, 40, 44, 54), (36, 43)),
        (carry_walk_ims['carry_walk_1'], 'carry_walk_base_1', 'carry_walk_lip_1', (25, 40, 44, 54), (36, 43)),
        (carry_walk_ims['carry_walk_2'], 'carry_walk_base_2', 'carry_walk_lip_2', (25, 40, 44, 54), (36, 43)),
        (carry_walk_ims['carry_walk_3'], 'carry_walk_base_3', 'carry_walk_lip_3', (25, 40, 44, 54), (36, 43)),
    ):
        base_im, lip_im = extract_clean_base_and_lip(im_src, sbox, mxy)
        bundle['sprites'][base_k] = to_data_uri(base_im)
        bundle['sprites'][lip_k] = to_data_uri(lip_im)

    # 6. Native side-peek carry poses (peek_carry_0/1) — unified 1x hibit_pixelize matching base cat!
    im_pc = Image.open(SRC_DIR / 'v27_peek_carry.jpg').convert('RGB')
    pcw2, pch2 = im_pc.size
    raw_pcs = [
        keep_main_component(chroma_key_prop_flood(im_pc.crop((0, 0, pcw2 // 2, pch2)))),
        keep_main_component(chroma_key_prop_flood(im_pc.crop((pcw2 // 2, 0, pcw2, pch2)))),
    ]
    pal_pc = build_station_palette([core_ref] + raw_pcs, n_colors=64)
    for idx, raw in enumerate(raw_pcs):
        cut_x = find_vertical_cut_edge_x(raw)
        tr = raw.crop((0, 0, min(raw.width, cut_x + 1), raw.height))
        tw = max(16, int(round(tr.width * (50 / tr.height))))
        px_1x = hibit_pixelize(tr, tw, 50, pal_pc)
        bundle['sprites'][f'peek_carry_{idx}'] = to_data_uri(place_on_canvas(px_1x, CAT_W - tw, (CAT_H - 50) // 2))

    # 7. Auto-discovered native per-file-kind carry variants in assets/source_sheets/carry_variants/<kind>/{sit,walk,peek}.jpg
    variants_root = SRC_DIR / 'carry_variants'
    native_carry_kinds = []
    if variants_root.is_dir():
        for kind_dir in sorted(variants_root.iterdir()):
            if not kind_dir.is_dir():
                continue
            kind = kind_dir.name.strip().lower()
            sit_p, walk_p, peek_p = kind_dir / 'sit.jpg', kind_dir / 'walk.jpg', kind_dir / 'peek.jpg'
            if not (sit_p.exists() and walk_p.exists() and peek_p.exists()):
                continue

            im_vsit = Image.open(sit_p).convert('RGB')
            vsw, vsh = im_vsit.size
            v_hold = keep_main_component(chroma_key_prop_flood(im_vsit.crop((0, 0, vsw // 2, vsh))))
            v_bite = keep_main_component(chroma_key_prop_flood(im_vsit.crop((vsw // 2, 0, vsw, vsh))))

            im_vwalk = Image.open(walk_p).convert('RGB')
            vww, vwh = im_vwalk.size
            v_walks = [
                keep_main_component(chroma_key_prop_flood(im_vwalk.crop((0, 0, vww // 2, vwh // 2)))),
                keep_main_component(chroma_key_prop_flood(im_vwalk.crop((vww // 2, 0, vww, vwh // 2)))),
                keep_main_component(chroma_key_prop_flood(im_vwalk.crop((0, vwh // 2, vww // 2, vwh)))),
                keep_main_component(chroma_key_prop_flood(im_vwalk.crop((vww // 2, vwh // 2, vww, vwh)))),
            ]

            im_vpeek = Image.open(peek_p).convert('RGB')
            vpw, vph = im_vpeek.size
            v_peeks = [
                keep_main_component(chroma_key_prop_flood(im_vpeek.crop((0, 0, vpw // 2, vph)))),
                keep_main_component(chroma_key_prop_flood(im_vpeek.crop((vpw // 2, 0, vpw, vph)))),
            ]

            pal_v = build_station_palette([core_ref, v_hold, v_bite] + v_walks + v_peeks, n_colors=64)

            tw_vh = max(20, int(round(v_hold.width * (59 / v_hold.height))))
            px_vh = hibit_pixelize(v_hold, tw_vh, 59, pal_v)
            bundle['sprites'][f'carry_{kind}_hold_0'] = to_data_uri(
                place_on_canvas(px_vh, 55.0 - find_head_cx(px_vh), LEDGE_Y - 59 + 4)
            )
            tw_vb = max(20, int(round(v_bite.width * (55 / v_bite.height))))
            px_vb = hibit_pixelize(v_bite, tw_vb, 55, pal_v)
            bundle['sprites'][f'carry_{kind}_bite_0'] = to_data_uri(
                place_on_canvas(px_vb, 53.0 - find_head_cx(px_vb), LEDGE_Y - 55)
            )
            for idx, raw in enumerate(v_walks):
                tw = max(24, int(round(raw.width * (50 / raw.height))))
                px_vw = hibit_pixelize(raw, tw, 50, pal_v)
                bundle['sprites'][f'carry_{kind}_walk_{idx}'] = to_data_uri(place_on_canvas(px_vw, 27, LEDGE_Y - 50))
            for idx, raw in enumerate(v_peeks):
                cut_x = find_vertical_cut_edge_x(raw)
                tr = raw.crop((0, 0, min(raw.width, cut_x + 1), raw.height))
                tw = max(16, int(round(tr.width * (50 / tr.height))))
                px_vp = hibit_pixelize(tr, tw, 50, pal_v)
                bundle['sprites'][f'peek_carry_{kind}_{idx}'] = to_data_uri(place_on_canvas(px_vp, CAT_W - tw, (CAT_H - 50) // 2))
            native_carry_kinds.append(kind)

    # 8. Finalize metadata & write bundle
    bundle['meta']['desktopPoses'] = sorted([
        'scruff_0', 'scruff_1', 'perch_0', 'perch_1', 'jump_0', 'fall_0',
        'music_0', 'music_1', 'peek_0', 'peek_1', 'peek_carry_0', 'peek_carry_1',
        'peek_ring_0', 'peek_ring_1', 'peek_ring_2', 'peek_ring_3',
        'carry_hold_0', 'carry_bite_0',
        'carry_walk_0', 'carry_walk_1', 'carry_walk_2', 'carry_walk_3',
    ])
    bundle['meta']['peekRingFrames'] = 4
    bundle['meta']['carryWalkFrames'] = 4
    bundle['meta']['nativeCarrySit'] = True
    bundle['meta']['nativeCarryKinds'] = native_carry_kinds
    bundle['meta']['filePropKinds'] = FILE_PROP_KINDS
    bundle['meta']['filePropW'] = PROP_W
    bundle['meta']['filePropH'] = PROP_H

    OUT_BUNDLE.parent.mkdir(parents=True, exist_ok=True)
    OUT_BUNDLE.write_text(json.dumps(bundle, separators=(',', ':')), encoding='utf-8')
    print(f'Deterministically built {OUT_BUNDLE.name}: {len(bundle["sprites"])} sprites ({OUT_BUNDLE.stat().st_size / 1024:.1f} KB), {len(FILE_PROP_KINDS)} drag icons, nativeCarryKinds={native_carry_kinds}')


if __name__ == '__main__':
    build_all()
