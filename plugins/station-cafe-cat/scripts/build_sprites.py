import os
import io
import json
import math
import base64
from pathlib import Path
from collections import deque
import numpy as np
from PIL import Image, ImageDraw

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = PLUGIN_ROOT / 'assets' / 'source_sheets'
OUT_DIR = PLUGIN_ROOT / 'assets' / 'sprites_v11'

sheet_core1 = str(SRC_DIR / '01_core_poses.jpg')
sheet_core2 = str(SRC_DIR / '02_props_alerts.jpg')
sheet_walk8 = str(SRC_DIR / '03_walk8.jpg')
sheet_str_nuz = str(SRC_DIR / '04_stretch_nuzzle.jpg')
sheet_eat_grm = str(SRC_DIR / '05_eat_groom.jpg')
sheet_v9_jar = str(SRC_DIR / '06_treat_jar.jpg')
sheet_v9_hunt = str(SRC_DIR / '07_hunting_pounce.jpg')
sheet_v9_run8 = str(SRC_DIR / '08_run8.jpg')
sheet_v10_props = str(SRC_DIR / '09_prop_warm.jpg')
sheet_v11_props = str(SRC_DIR / '10_prop_anim8.jpg')
sheet_v11_groom = str(SRC_DIR / '11_groom_anim8.jpg')

out_dir = str(OUT_DIR)
scratch = str(OUT_DIR / 'verify')
os.makedirs(out_dir, exist_ok=True)
os.makedirs(scratch, exist_ok=True)


def keep_components(pil_rgba, keep_secondary_min_px=0):
    arr = np.array(pil_rgba)
    mask = arr[..., 3] > 20
    H, W = mask.shape
    visited = np.zeros((H, W), dtype=bool)
    comps = []
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            if mask[y, x] and not visited[y, x]:
                q = deque([(y, x)])
                visited[y, x] = True
                comp = []
                while q:
                    cy, cx = q.popleft()
                    comp.append((cy, cx))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            q.append((ny, nx))
                comps.append(comp)
    comps.sort(key=len, reverse=True)
    keep = np.zeros((H, W), dtype=bool)
    if comps:
        for idx, comp in enumerate(comps):
            if idx == 0 or (keep_secondary_min_px > 0 and len(comp) >= keep_secondary_min_px):
                ys, xs = zip(*comp)
                keep[ys, xs] = True
        padded = np.pad(keep, 2)
        dil = np.zeros_like(keep)
        for dy in range(5):
            for dx in range(5):
                dil |= padded[dy:dy + H, dx:dx + W]
        arr[~dil, 3] = 0
    res = Image.fromarray(arr, 'RGBA')
    bbox = res.getbbox()
    return res.crop(bbox) if bbox else res


def chroma_key(pil_img, keep_crumbs=False):
    arr = np.array(pil_img.convert('RGBA'), dtype=np.float32)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    max_rb = np.maximum(r, b)
    g_ex = g - max_rb
    alpha = np.clip((112.0 - g_ex) / 72.0, 0.0, 1.0)
    alpha[g_ex > 112.0] = 0.0
    g_c = np.where(g > max_rb, np.minimum(g, max_rb + 2.0), g)
    fringe = (alpha > 0.01) & (alpha < 0.94) & (g_ex > 14.0)
    r_c = np.where(fringe, r * 0.45, r)
    g_c = np.where(fringe, g_c * 0.45, g_c)
    b_c = np.where(fringe, b * 0.52, b)
    out = np.stack([
        np.clip(r_c, 0, 255),
        np.clip(g_c, 0, 255),
        np.clip(b_c, 0, 255),
        np.clip(alpha * 255, 0, 255),
    ], axis=-1).astype(np.uint8)
    return keep_components(Image.fromarray(out, 'RGBA'), keep_secondary_min_px=10 if keep_crumbs else 0)


def slice_4x2(img, keep_crumbs_row0=False):
    W, H = img.size
    cw, ch = W // 4, H // 2
    cells = []
    for r in range(2):
        row = []
        for c in range(4):
            box = (c * cw, r * ch, (c + 1) * cw if c < 3 else W, (r + 1) * ch if r < 1 else H)
            row.append(chroma_key(img.crop(box), keep_crumbs=(keep_crumbs_row0 and r == 0)))
        cells.append(row)
    return cells


def slice_2x2(img):
    W, H = img.size
    cw, ch = W // 2, H // 2
    return [
        [chroma_key(img.crop((0, 0, cw, ch))), chroma_key(img.crop((cw, 0, W, ch)))],
        [chroma_key(img.crop((0, ch, cw, H))), chroma_key(img.crop((cw, ch, W, H)))],
    ]


def build_station_palette(sample_imgs, n_colors=64):
    strips = []
    for im in sample_imgs:
        arr = np.array(im.convert('RGBA'))
        fg = arr[arr[..., 3] > 140][:, :3]
        if len(fg) > 0:
            step = max(1, len(fg) // 1300)
            strips.append(fg[::step])
            r, g, b = fg[:, 0].astype(float), fg[:, 1].astype(float), fg[:, 2].astype(float)
            is_pink = (r > 135) & (r - g > 28) & (b > 75) & (r - b < 95)
            pink_px = fg[is_pink]
            if len(pink_px) > 0:
                pstep = max(1, len(pink_px) // 260)
                strips.append(np.repeat(pink_px[::pstep], 4, axis=0))
    all_px = np.concatenate(strips, axis=0)
    px_f = all_px.astype(np.float32)
    px_f = (px_f - 128.0) * 1.05 + 128.0
    px_f[:, 0] += 3.0
    px_f[:, 1] += 0.8
    px_f[:, 2] -= 2.0
    px_u8 = np.clip(px_f, 0, 255).astype(np.uint8)
    side = int(math.ceil(math.sqrt(len(px_u8))))
    padded = np.zeros((side * side, 3), dtype=np.uint8)
    padded[:len(px_u8)] = px_u8
    return Image.fromarray(padded.reshape(side, side, 3), 'RGB').quantize(
        colors=n_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    )


def hibit_pixelize(pil_rgba, target_w, target_h, shared_pal_img, ink_outline=True):
    small = pil_rgba.resize((target_w, target_h), Image.LANCZOS)
    arr = np.array(small, dtype=np.float32)
    alpha = arr[..., 3]
    mask = alpha >= 108
    rgb = arr[..., :3].copy()
    rgb = (rgb - 128.0) * 1.05 + 128.0
    rgb[..., 0] += 3.0
    rgb[..., 1] += 0.8
    rgb[..., 2] -= 2.0
    rgb_u8 = np.clip(rgb, 0, 255).astype(np.uint8)
    fg_img = Image.fromarray(np.where(mask[..., None], rgb_u8, np.array([18, 15, 20], dtype=np.uint8)), 'RGB')
    quant = fg_img.quantize(palette=shared_pal_img, dither=Image.Dither.NONE).convert('RGB')
    q_arr = np.array(quant, dtype=np.uint8)
    if ink_outline:
        padded = np.pad(mask, 1, constant_values=False)
        eroded = padded[0:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, 0:-2] & padded[1:-1, 2:]
        edge = mask & (~eroded)
        lum = 0.299 * q_arr[..., 0] + 0.587 * q_arr[..., 1] + 0.114 * q_arr[..., 2]
        ink = edge & (lum < 150)
        q_arr[ink] = (q_arr[ink].astype(np.float32) * 0.54).astype(np.uint8)
    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    out[..., :3] = q_arr
    out[..., 3] = np.where(mask, 255, 0)
    return Image.fromarray(out, 'RGBA')


def split_tail_and_body(im, tail_x, tail_y, paw_bottom_y, min_tail_x=0):
    arr = np.array(im.convert('RGBA'))
    H, W = arr.shape[:2]
    ys, xs = np.mgrid[0:H, 0:W]
    is_tail = (xs >= min_tail_x) & (((xs >= tail_x) & (ys >= tail_y)) | (ys > paw_bottom_y))
    is_tail_overlap = (xs >= max(0, min_tail_x - 4)) & (((xs >= tail_x - 8) & (ys >= tail_y)) | (ys > paw_bottom_y - 3))
    body, tail = arr.copy(), arr.copy()
    body[is_tail, 3] = 0
    tail[~is_tail_overlap, 3] = 0
    return Image.fromarray(body, 'RGBA'), Image.fromarray(tail, 'RGBA')


def generate_tail_wave_frames(tail_im, pivot_x, pivot_y, n_frames=10, amp_deg=11.5, wave_px=10.0):
    arr = np.array(tail_im.convert('RGBA'))
    H, W = arr.shape[:2]
    frames = []
    pad = 44
    CW, CH = W + pad * 2, H + pad * 2
    px_c, py_c = pivot_x + pad, pivot_y + pad
    for i in range(n_frames):
        phase = (2.0 * math.pi * i) / n_frames
        sway, sway2 = math.sin(phase), math.sin(phase - 0.9)
        dst = np.zeros((CH, CW, 4), dtype=np.uint8)
        yy, xx = np.mgrid[0:CH, 0:CW].astype(np.float32)
        dx, dy = xx - px_c, yy - py_c
        t = np.clip(np.sqrt(dx * dx + dy * dy) / 135.0, 0.0, 1.35)
        ang = np.radians(amp_deg * (0.45 * t * sway + 0.55 * (t ** 1.6) * sway2))
        ca, sa = np.cos(-ang), np.sin(-ang)
        sxi = np.round(px_c + dx * ca - dy * sa - pad).astype(np.int32)
        syi = np.round(py_c + dx * sa + dy * ca - pad + (t * t) * wave_px * 0.18 * math.cos(phase)).astype(np.int32)
        valid = (sxi >= 0) & (sxi < W) & (syi >= 0) & (syi < H)
        dst[valid] = arr[syi[valid], sxi[valid]]
        frames.append((Image.fromarray(dst, 'RGBA'), pad))
    return frames


def generate_butt_wiggle_frames(wiggle_im, n_frames=4):
    arr = np.array(wiggle_im.convert('RGBA'))
    H, W = arr.shape[:2]
    pad = 24
    CW, CH = W + pad * 2, H + pad * 2
    yy, xx = np.mgrid[0:CH, 0:CW].astype(np.float32)
    xn = (xx - pad) / float(W)
    yn = (yy - pad) / float(H)
    rear_w = np.clip((xn - 0.44) / 0.34, 0.0, 1.0)
    rear_w = rear_w * rear_w * (3.0 - 2.0 * rear_w)
    foot_anchor = np.clip((0.94 - yn) / 0.24, 0.0, 1.0)
    hip_w = rear_w * (0.35 + 0.65 * foot_anchor)
    tail_w = np.clip((xn - 0.62) / 0.28, 0.0, 1.0) * np.clip((0.68 - yn) / 0.48, 0.0, 1.0)

    frames = []
    for i in range(n_frames):
        phase = (2.0 * math.pi * i) / n_frames
        sway = math.sin(phase)
        tail_sway = math.sin(phase - 0.65)
        bob = math.cos(phase * 2.0)
        dx = sway * 11.5 * hip_w + tail_sway * 14.0 * tail_w
        dy = (bob * 6.0 * hip_w) + (tail_sway * 5.5 * tail_w)
        sxi = np.round(xx - pad - dx).astype(np.int32)
        syi = np.round(yy - pad - dy).astype(np.int32)
        valid = (sxi >= 0) & (sxi < W) & (syi >= 0) & (syi < H)
        dst = np.zeros((CH, CW, 4), dtype=np.uint8)
        dst[valid] = arr[syi[valid], sxi[valid]]
        frames.append((Image.fromarray(dst, 'RGBA'), pad))
    return frames


def make_head_lick_lift(groom_im, dy_up=-13.0, tilt_deg=3.5):
    """Articulate ONLY the head & raised paw cleanly upward for the lick-up stroke, keeping the planted sitting torso/paws/tail 100% FROZEN!"""
    arr = np.array(groom_im.convert('RGBA'))
    H, W = arr.shape[:2]
    # Find red collar Y to anchor exact neck seam!
    a = arr[..., 3] > 128
    red = a & (arr[..., 0] > 135) & (arr[..., 1] < 75) & (arr[..., 2] < 75)
    ry, rx = np.where(red)
    collar_y = float(ry.mean()) if len(ry) else (H * 0.50)
    collar_x = float(rx.mean()) if len(rx) else (W * 0.42)

    pad = 22
    CW, CH = W + pad * 2, H + pad * 2
    yy, xx = np.mgrid[0:CH, 0:CW].astype(np.float32)
    y_raw = yy - pad
    x_raw = xx - pad

    # Smooth mask: 1.0 above collar (head + raised licking paw near mouth), 0.0 below collar+18 (planted chest, front paw, hind paws, tail 100% STATIC!)
    w = np.clip((collar_y + 18.0 - y_raw) / 36.0, 0.0, 1.0)
    w = w * w * (3.0 - 2.0 * w)

    # Rotate head gently around neck pivot + lift slightly upward
    rad = np.radians(-tilt_deg * w)
    dx_p = x_raw - collar_x
    dy_p = y_raw - (collar_y + 8.0)
    ca, sa = np.cos(rad), np.sin(rad)
    sxi = np.round(collar_x + dx_p * ca - dy_p * sa).astype(np.int32)
    syi = np.round((collar_y + 8.0) + dx_p * sa + dy_p * ca - dy_up * w).astype(np.int32)

    valid = (sxi >= 0) & (sxi < W) & (syi >= 0) & (syi < H)
    dst = np.zeros((CH, CW, 4), dtype=np.uint8)
    dst[valid] = arr[syi[valid], sxi[valid]]
    return Image.fromarray(dst, 'RGBA'), pad


def split_head_body(body_im, seam_y):
    arr = np.array(body_im.convert('RGBA'))
    H, W = arr.shape[:2]
    ys, xs = np.mgrid[0:H, 0:W]
    curve_y = seam_y + 12.0 * np.exp(-((xs - W * 0.42) / 72.0) ** 2)
    head, torso = arr.copy(), arr.copy()
    head[ys > curve_y, 3] = 0
    torso[ys < curve_y - 12, 3] = 0
    return Image.fromarray(head, 'RGBA'), Image.fromarray(torso, 'RGBA')


def synthesize_eye_variants(head_im, eyes_boxes):
    base = np.array(head_im.convert('RGBA'))
    fur_samples = []
    for (x0, y0, x1, y1) in eyes_boxes:
        patch = base[max(0, y0 - 14):max(1, y0 - 4), x0 + 6:x1 - 6]
        fg = patch[patch[..., 3] > 200][:, :3]
        if len(fg): fur_samples.append(np.median(fg, axis=0))
    fur_col = np.mean(fur_samples, axis=0).astype(np.uint8) if fur_samples else np.array([44, 42, 50], dtype=np.uint8)
    lid_col = np.array([19, 15, 22], dtype=np.uint8)
    half_im, closed_im = head_im.copy(), head_im.copy()
    dh, dc = ImageDraw.Draw(half_im), ImageDraw.Draw(closed_im)
    for (x0, y0, x1, y1) in eyes_boxes:
        eh = y1 - y0
        dh.rectangle([x0 - 2, y0 - 2, x1 + 2, y0 + int(eh * 0.56)], fill=(*fur_col.tolist(), 255))
        dh.arc([x0 - 1, y0 + int(eh * 0.28), x1 + 1, y1 + 4], start=190, end=350, fill=(*lid_col.tolist(), 255), width=6)
        dc.ellipse([x0 - 3, y0 - 3, x1 + 3, y1 + 3], fill=(*fur_col.tolist(), 255))
        dc.arc([x0 + 2, y0 + int(eh * 0.12), x1 - 2, y1 - int(eh * 0.14)], start=18, end=162, fill=(*lid_col.tolist(), 255), width=7)

    def shift_pupils(dx, dy):
        out = base.copy()
        for (x0, y0, x1, y1) in eyes_boxes:
            sub = base[y0:y1, x0:x1].copy()
            r, g, b, a = sub[..., 0].astype(float), sub[..., 1].astype(float), sub[..., 2].astype(float), sub[..., 3]
            eh, ew = sub.shape[:2]
            yy, xx = np.mgrid[0:eh, 0:ew]
            in_eye = (((xx - ew / 2.0) / (ew * 0.44)) ** 2 + ((yy - eh / 2.0) / (eh * 0.44)) ** 2) <= 1.0
            is_iris = in_eye & (r > 135) & (g > 90) & (b < 110) & (a > 200)
            is_ps = in_eye & (~is_iris) & (a > 200) & (((r < 85) & (g < 80) & (b < 90)) | ((r > 195) & (g > 185) & (b > 170)))
            if not np.any(is_iris) or not np.any(is_ps): continue
            iris_col = np.median(sub[is_iris][:, :3], axis=0).astype(np.uint8)
            new_sub = sub.copy()
            new_sub[is_ps, :3] = iris_col
            py, px = np.where(is_ps)
            ny, nx = py + dy, px + dx
            ok = (ny >= 0) & (ny < eh) & (nx >= 0) & (nx < ew)
            ny, nx, py, px = ny[ok], nx[ok], py[ok], px[ok]
            ins = in_eye[ny, nx]
            new_sub[ny[ins], nx[ins]] = sub[py[ins], px[ins]]
            out[y0:y1, x0:x1] = new_sub
        return Image.fromarray(out, 'RGBA')

    return {'open': head_im, 'half': half_im, 'closed': closed_im, 'look_l': shift_pupils(-7, -1), 'look_r': shift_pupils(7, -1), 'look_u': shift_pupils(-3, -6)}


def make_ear_twitch(head_im, ear_box):
    x0, y0, x1, y1 = ear_box
    base = head_im.copy()
    ear = head_im.crop((x0, y0, x1, y1))
    arr = np.array(base)
    arr[y0:y0 + int((y1 - y0) * 0.72), x0 + int((x1 - x0) * 0.25):x1, 3] = 0
    base = Image.fromarray(arr, 'RGBA')
    rot = ear.rotate(-9, resample=Image.BICUBIC, expand=False, center=(int((x1 - x0) * 0.25), int((y1 - y0) * 0.85)))
    base.alpha_composite(rot, (x0, y0 + 2))
    return base


def build_typing_frames(typing_im):
    body_no_tail, tail = split_tail_and_body(typing_im, 358, 292, 368, min_tail_x=285)
    head, lower = split_head_body(body_no_tail, 198)
    base_arr = np.array(lower.convert('RGBA'))
    H, W = base_arr.shape[:2]
    lum = 0.299 * base_arr[..., 0] + 0.587 * base_arr[..., 1] + 0.114 * base_arr[..., 2]
    is_dark_fur = (base_arr[..., 3] > 140) & (lum < 92)
    yy, xx = np.mgrid[0:H, 0:W]

    def make_paw(cx, cy, rx, ry):
        m = is_dark_fur & ((((xx - cx) / float(rx)) ** 2 + ((yy - cy) / float(ry)) ** 2) <= 1.0)
        pa = np.zeros_like(base_arr)
        pa[m] = base_arr[m]
        return Image.fromarray(pa, 'RGBA'), m

    paw_l, mask_l = make_paw(134, 272, 26, 26)
    paw_r, mask_r = make_paw(216, 286, 27, 26)
    cleaned = base_arr.copy()
    for mask, cx, cy, rx, ry in [(mask_l, 134, 272, 26, 26), (mask_r, 216, 286, 27, 26)]:
        for y in range(cy + 6, cy + ry + 1):
            row_kb = [base_arr[y, x] for x in range(max(0, cx - rx - 16), min(W, cx + rx + 16))
                      if base_arr[y, x, 3] > 200 and lum[y, x] > 150]
            if not row_kb: continue
            med = np.median(np.array(row_kb), axis=0).astype(np.uint8)
            for x in range(cx - rx, cx + rx + 1):
                if 0 <= y < H and 0 <= x < W and mask[y, x]: cleaned[y, x] = med
    lower_clean = Image.fromarray(cleaned, 'RGBA')
    strokes = [(-9, 2, (214, 304)), (-4, 0, None), (1, -5, None), (2, -10, (132, 290)), (0, -4, None), (-5, 1, (214, 304))]
    frames = []
    for dy_l, dy_r, glow_pt in strokes:
        fr = lower_clean.copy()
        if glow_pt:
            gd = ImageDraw.Draw(fr)
            gx, gy = glow_pt
            gd.ellipse([gx - 15, gy - 8, gx + 15, gy + 8], fill=(255, 226, 130, 140))
        fr.alpha_composite(paw_l, (0, dy_l))
        fr.alpha_composite(paw_r, (0, dy_r))
        frames.append(fr)
    return head, frames, tail


def build_bell_frames(bell_im):
    body_no_tail, tail = split_tail_and_body(bell_im, 312, 325, 396)
    head, lower = split_head_body(body_no_tail, 204)
    arr = np.array(lower.convert('RGBA'))
    H, W = arr.shape[:2]
    ys, xs = np.mgrid[0:H, 0:W]
    is_ab = (xs < 134) & (ys > 180) & (ys < 320)
    torso = arr.copy()
    torso[is_ab, 3] = 0
    torso_im = Image.fromarray(torso, 'RGBA')
    arm_only = arr.copy()
    arm_only[~is_ab, 3] = 0
    lum = 0.299 * arm_only[..., 0] + 0.587 * arm_only[..., 1] + 0.114 * arm_only[..., 2]
    is_bell = is_ab & (ys > 216) & (xs < 102) & ((lum > 92) | (ys > 236))
    bell_only = np.zeros_like(arr)
    bell_only[is_bell] = arr[is_bell]
    paw_only = arm_only.copy()
    paw_only[is_bell, 3] = 0
    paw_im, bell_im_part = Image.fromarray(paw_only, 'RGBA'), Image.fromarray(bell_only, 'RGBA')
    frames = []
    for i in range(8):
        phase = (2.0 * math.pi * i) / 8
        arm_ang = math.sin(phase) * 14.0
        bell_ang = math.sin(phase - 0.85) * 24.0
        fr = torso_im.copy()
        rot_paw = paw_im.rotate(arm_ang, resample=Image.BICUBIC, center=(132, 248))
        rad = math.radians(-arm_ang)
        hx = 132 + (64 - 132) * math.cos(rad) - (216 - 248) * math.sin(rad)
        hy = 248 + (64 - 132) * math.sin(rad) + (216 - 248) * math.cos(rad)
        rot_bell = bell_im_part.rotate(bell_ang, resample=Image.BICUBIC, center=(64, 218))
        fr.alpha_composite(rot_bell, (int(round(hx - 64)), int(round(hy - 216))))
        fr.alpha_composite(rot_paw, (0, 0))
        frames.append(fr)
    return head, frames, tail


def build_lantern_flame_frames(lantern_im, n_frames=6):
    W, H = lantern_im.size
    cx, cy = int(W * 0.50), int(H * 0.63)
    frames = []
    for i in range(n_frames):
        phase = (2.0 * math.pi * i) / n_frames
        im = lantern_im.copy()
        ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(ov)
        fx = cx + int(round(math.sin(phase) * 4.0))
        fy = cy + int(round(math.cos(phase * 2.0) * 3.0))
        rx = int(W * (0.14 + 0.025 * math.sin(phase + 0.6)))
        ry = int(H * (0.085 + 0.015 * math.cos(phase)))
        od.ellipse([fx - rx - 6, fy - ry - 6, fx + rx + 6, fy + ry + 6], fill=(255, 226, 118, 85))
        od.ellipse([fx - rx, fy - ry, fx + rx, fy + ry], fill=(255, 250, 210, 175))
        im.alpha_composite(ov)
        frames.append(im)
    return frames


def build_lantern_off_ember(lantern_im):
    arr = np.array(lantern_im.convert('RGBA'), dtype=np.float32)
    H, W = arr.shape[:2]
    ys, xs = np.mgrid[0:H, 0:W]
    lum = 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    in_glass = (ys >= int(H * 0.42)) & (ys <= int(H * 0.77)) & (xs >= int(W * 0.22)) & (xs <= int(W * 0.78)) & (arr[..., 3] > 120)
    is_glow = in_glass & (lum > 128)
    out = arr.copy()
    out[..., 0] *= 0.78
    out[..., 1] *= 0.76
    out[..., 2] *= 0.84
    out[is_glow, 0] = 38.0 + (lum[is_glow] - 128.0) * 0.16
    out[is_glow, 1] = 40.0 + (lum[is_glow] - 128.0) * 0.14
    out[is_glow, 2] = 52.0 + (lum[is_glow] - 128.0) * 0.18
    im = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGBA')
    d = ImageDraw.Draw(im)
    cx, cy = int(W * 0.50), int(H * 0.67)
    r_outer = max(6, int(W * 0.09))
    r_inner = max(3, int(W * 0.045))
    d.ellipse([cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer], fill=(210, 96, 38, 175))
    d.ellipse([cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner], fill=(255, 198, 108, 255))
    return im


def extract_saucerless_empty_mug(cup_raw):
    arr = np.array(cup_raw.convert('RGBA'))
    H, W = arr.shape[:2]
    out = arr.copy()
    ys, xs = np.mgrid[0:H, 0:W]
    cup_cx = W * 0.48
    drop_saucer = (
        (ys > int(H * 0.75))
        | ((xs < int(W * 0.19)) & (ys > int(H * 0.44)))
        | ((xs > int(W * 0.87)) & (ys > int(H * 0.54)))
        | ((ys > int(H * 0.60)) & (np.abs(xs - cup_cx) > W * (0.31 - 0.10 * ((ys - H * 0.60) / (H * 0.16)))))
    )
    out[drop_saucer, 3] = 0
    sub_rim = (ys < int(H * 0.28)) & (out[..., 3] > 180) & (out[..., 0] < 110) & (out[..., 1] < 85)
    out[sub_rim, 0] = np.clip(out[sub_rim, 0].astype(int) + 70, 0, 255)
    out[sub_rim, 1] = np.clip(out[sub_rim, 1].astype(int) + 64, 0, 255)
    out[sub_rim, 2] = np.clip(out[sub_rim, 2].astype(int) + 56, 0, 255)
    res = Image.fromarray(out, 'RGBA')
    bbox = res.getbbox()
    return res.crop(bbox) if bbox else res


# ---- LOAD ALL NATIVE HIGH-RES SPRITES ----
s1 = Image.open(sheet_core1)
s2 = Image.open(sheet_core2)
w1, h1 = s1.size
w2, h2 = s2.size

raw = {
    'idle': chroma_key(s1.crop((0, 0, w1 // 2, 526))),
    'happy': chroma_key(s1.crop((w1 // 2, 0, w1, 526))),
    'typing': chroma_key(s1.crop((0, 526, w1 // 2, h1))),
    'sleep': chroma_key(s1.crop((w1 // 2, 526, w1, h1))),
    'bell': chroma_key(s2.crop((0, 0, w2 // 2, h2 // 2))),
    'focus': chroma_key(s2.crop((w2 // 2, 0, w2, h2 // 2))),
    'lantern': chroma_key(s2.crop((0, h2 // 2, w2 // 2, h2))),
    'cup': chroma_key(s2.crop((w2 // 2, h2 // 2, w2, h2))),
}

walk_grid = slice_4x2(Image.open(sheet_walk8))
for r in range(2):
    for c in range(4):
        raw[f'walk_{r * 4 + c}'] = walk_grid[r][c]

sn_grid = slice_4x2(Image.open(sheet_str_nuz))
for c in range(4):
    raw[f'stretch_{c}'] = sn_grid[0][c]
    raw[f'nuzzle_{c}'] = sn_grid[1][c]

eg_grid = slice_4x2(Image.open(sheet_eat_grm), keep_crumbs_row0=True)
for c in range(4):
    raw[f'eat_{c}'] = eg_grid[0][c]

jar_grid = slice_2x2(Image.open(sheet_v9_jar))
raw['jar_closed'] = jar_grid[0][0]
raw['jar_open'] = jar_grid[0][1]
raw['fish_treat'] = jar_grid[1][0]
raw['beg'] = jar_grid[1][1]

hunt_grid = slice_2x2(Image.open(sheet_v9_hunt))
raw['hunt_crouch'] = hunt_grid[0][0]
raw['hunt_wiggle'] = hunt_grid[0][1]
raw['hunt_leap'] = hunt_grid[1][0]
raw['hunt_catch'] = hunt_grid[1][1]

run_grid = slice_4x2(Image.open(sheet_v9_run8))
for r in range(2):
    for c in range(4):
        raw[f'run_{r * 4 + c}'] = run_grid[r][c]

# v10 cozy warm pose (warm_0) + v11 4x2 multi-frame prop animations!
p10_grid = slice_2x2(Image.open(sheet_v10_props))
raw['warm_0'] = p10_grid[1][1]

p11_grid = slice_4x2(Image.open(sheet_v11_props))
raw['sniff_0'] = p11_grid[0][0]
raw['sniff_1'] = p11_grid[0][1]
raw['recoil_0'] = p11_grid[0][2]
raw['recoil_1'] = p11_grid[0][3]
raw['bat_0'] = p11_grid[1][0]
raw['bat_1'] = p11_grid[1][1]
raw['bat_2'] = p11_grid[1][2]
raw['warm_1'] = p11_grid[1][3]

# v11 4x2 multi-frame left & right paw grooming!
g11_grid = slice_4x2(Image.open(sheet_v11_groom))
raw['g_r0'] = g11_grid[0][0]   # Right paw lick down
raw['g_r1'] = g11_grid[0][1]   # Right paw lick up (enhanced with torso-locked local head lift!)
raw['g_r2'] = g11_grid[0][2]   # Right paw cheek wipe high (pink toe beans)
raw['g_l_mid'] = g11_grid[0][3]  # Left paw wiping lower cheek
raw['g_l0'] = g11_grid[1][0]   # Left paw lick down
raw['g_l1'] = g11_grid[1][1]   # Left paw lick up (enhanced with torso-locked local head lift!)
raw['g_l2'] = g11_grid[1][2]   # Left paw cheek wipe high (pink toe beans)
raw['g_pause'] = g11_grid[1][3]  # Calm paws-lowered transition pause!

shared_pal = build_station_palette(list(raw.values()), n_colors=64)

CAT_LW, CAT_LH, LEDGE_LY = 112, 88, 72
STAND_LH = 56.0
BODY_LCX = 56.0
sc_idle = STAND_LH / 397.0


def pack(im_raw, scale, paw_y_raw, body_cx_frac, pad_offset=0):
    rw, rh = im_raw.size
    lw = max(1, int(round(rw * scale)))
    lh = max(1, int(round(rh * scale)))
    pix = hibit_pixelize(im_raw, lw, lh, shared_pal, ink_outline=True)
    canvas = Image.new('RGBA', (CAT_LW, CAT_LH), (0, 0, 0, 0))
    orig_w = rw - pad_offset * 2
    px = int(round(BODY_LCX - (orig_w * body_cx_frac + pad_offset) * scale))
    py = int(round(LEDGE_LY - (paw_y_raw + pad_offset) * scale))
    canvas.alpha_composite(pix, (px, py))
    return canvas


def measure_rump_and_head(im_raw, paw_y_frac=0.99):
    """Measure exact anatomical head height (cap top -> red collar) & planted hindquarter/rump X (anchored at bottom paws) so sitting body stays 100% GLUED to the border!"""
    arr = np.array(im_raw.convert('RGBA'))
    H, W = arr.shape[:2]
    a = arr[..., 3] > 128
    red = a & (arr[..., 0] > 135) & (arr[..., 1] < 75) & (arr[..., 2] < 75)
    ry, rx = np.where(red)
    collar_y = float(ry.mean()) if len(ry) else (H * 0.48)
    head_top = float(np.where(a[:int(H * 0.50), :].any(axis=1))[0][0]) if np.any(a[:int(H * 0.50), :]) else 0.0
    head_h = max(100.0, collar_y - head_top)
    # Planted bottom-paws horizontal band (strictly excluding rightmost overhanging tail tip!)
    y_bot = min(H - 1, int(round(H * paw_y_frac)))
    max_x_scan = int(W * 0.84) if paw_y_frac < 0.90 else W
    band = a[max(0, y_bot - int(H * 0.10)):y_bot + 1, :max_x_scan]
    xs = np.where(band.any(axis=0))[0]
    hind_x = float(xs.max()) if len(xs) else (W * 0.72)
    return head_h, hind_x, y_bot


def pack_planted(im_raw, scale, hind_x_raw, paw_y_raw, target_hind_lx, pad_offset=0):
    rw, rh = im_raw.size
    lw = max(1, int(round(rw * scale)))
    lh = max(1, int(round(rh * scale)))
    pix = hibit_pixelize(im_raw, lw, lh, shared_pal, ink_outline=True)
    canvas = Image.new('RGBA', (CAT_LW, CAT_LH), (0, 0, 0, 0))
    px = int(round(target_hind_lx - (hind_x_raw + pad_offset) * scale))
    py = int(round(LEDGE_LY - (paw_y_raw + pad_offset) * scale))
    canvas.alpha_composite(pix, (px, py))
    return canvas


sprites = {}

# 1. IDLE / HAPPY / EYES / TAIL
idle_body_no_tail, idle_tail = split_tail_and_body(raw['idle'], 236, 332, 398)
idle_head, idle_torso = split_head_body(idle_body_no_tail, 206)
happy_body_no_tail, _ = split_tail_and_body(raw['happy'], 236, 332, 397)
happy_head, _ = split_head_body(happy_body_no_tail, 206)
idle_eyes = synthesize_eye_variants(idle_head, [(31, 120, 73, 171), (118, 124, 170, 178)])
idle_head_ear = make_ear_twitch(idle_head, (172, 42, 226, 126))

sprites['idle_torso'] = pack(idle_torso, sc_idle, 397, 0.43)
for vk, vim in idle_eyes.items():
    sprites[f'idle_head_{vk}'] = pack(vim, sc_idle, 397, 0.43)
sprites['idle_head_ear'] = pack(idle_head_ear, sc_idle, 397, 0.43)
sprites['happy_head'] = pack(happy_head, sc_idle, 396, 0.43)
for idx, (tf, pad) in enumerate(generate_tail_wave_frames(idle_tail, 236, 356, 10, 11.5)):
    sprites[f'tail_{idx}'] = pack(tf, sc_idle, 397, 0.43, pad_offset=pad)

# 2. SILKY 4-FRAME WALK & 8-FRAME BOUNDING RUN (collar & head locked!)
WALK_GAIT_ORDER = [6, 5, 7, 4]
TARGET_HEAD_H_L = 27.6
TARGET_COLLAR_LCX = BODY_LCX - 10.5


def pack_by_collar(im_raw, lift_ly=0.0):
    arr = np.array(im_raw.convert('RGBA'))
    H, W = arr.shape[:2]
    a = arr[..., 3] > 128
    red = a & (arr[..., 0] > 135) & (arr[..., 1] < 75) & (arr[..., 2] < 75)
    ry, rx = np.where(red)
    head_mask = a[:int(H * 0.55), :int(W * 0.55)]
    hy, _ = np.where(head_mask)
    collar_x = float(rx.mean()) if len(rx) else (W * 0.31)
    collar_y = float(ry.mean()) if len(ry) else (H * 0.54)
    head_top = float(hy.min()) if len(hy) else 0.0
    head_h = max(120.0, collar_y - head_top)
    sc = TARGET_HEAD_H_L / head_h

    lw = max(1, int(round(W * sc)))
    lh = max(1, int(round(H * sc)))
    pix = hibit_pixelize(im_raw, lw, lh, shared_pal, ink_outline=True)
    canvas = Image.new('RGBA', (CAT_LW, CAT_LH), (0, 0, 0, 0))
    px = int(round(TARGET_COLLAR_LCX - collar_x * sc))
    py = int(round(LEDGE_LY - lift_ly - (H - 1) * sc))
    canvas.alpha_composite(pix, (px, py))
    return canvas


for out_i, src_i in enumerate(WALK_GAIT_ORDER):
    sprites[f'walk_{out_i}'] = pack_by_collar(raw[f'walk_{src_i}'], lift_ly=0.0)

RUN_LIFT_LY = [0.0, 1.0, 6.0, 0.5, 0.0, 1.0, 6.0, 0.0]
for i in range(8):
    sprites[f'run_{i}'] = pack_by_collar(raw[f'run_{i}'], lift_ly=RUN_LIFT_LY[i])

# 3. STRETCH / NUZZLE / EAT
sc_str_uniform = 52.0 / float(raw['stretch_0'].height)
for i in range(4):
    im = raw[f'stretch_{i}']
    sprites[f'stretch_{i}'] = pack(im, sc_str_uniform, im.height - 1, 0.48)

for i in range(4):
    im = raw[f'nuzzle_{i}']
    sc_n = 57.0 / float(im.height)
    cx_n = 0.56 if i == 1 else 0.44
    sprites[f'nuzzle_{i}'] = pack(im, sc_n, im.height - 1, cx_n)

eat_ref_h = max(raw[f'eat_{i}'].height for i in range(4))
sc_eat_uniform = 49.0 / float(eat_ref_h)
for i in range(4):
    im = raw[f'eat_{i}']
    sprites[f'eat_{i}'] = pack(im, sc_eat_uniform, int(im.height * 0.93), 0.50)

# 4. NEW v11 MULTI-FRAME GROOMING (LEFT & RIGHT PAW, PLANTED BODY 100% LOCKED ON HIND PAWS — ZERO ROCKING!)
# Measure uniform reference scale from g_pause (upright sitting cat, front paws end at 84.5% of height, tail overhangs below!)
TARGET_GROOM_HIND_LX = BODY_LCX + 12.0
g_ref_h, g_ref_hind, g_ref_paw = measure_rump_and_head(raw['g_pause'], paw_y_frac=0.845)
sc_groom_ref = STAND_LH / float(g_ref_paw)

# Local head+paw lift variants for crisp lick-up motion with 100% FROZEN planted torso & paws!
g_r1_lift, g_r1_pad = make_head_lick_lift(raw['g_r1'], dy_up=-9.5, tilt_deg=2.8)
g_l1_lift, g_l1_pad = make_head_lick_lift(raw['g_l1'], dy_up=-9.5, tilt_deg=-2.8)

groom_specs = [
    ('groom_r0', raw['g_r0'], raw['g_r0'], 0),
    ('groom_r1', g_r1_lift, raw['g_r1'], g_r1_pad),
    ('groom_r2', raw['g_r2'], raw['g_r2'], 0),
    ('groom_l0', raw['g_l0'], raw['g_l0'], 0),
    ('groom_l1', g_l1_lift, raw['g_l1'], g_l1_pad),
    ('groom_l_mid', raw['g_l_mid'], raw['g_l_mid'], 0),
    ('groom_l2', raw['g_l2'], raw['g_l2'], 0),
    ('groom_pause', raw['g_pause'], raw['g_pause'], 0),
]
for gname, draw_im, ref_im, pad_off in groom_specs:
    _, hind_x, paw_y = measure_rump_and_head(ref_im, paw_y_frac=0.845)
    # Uniform sitting scale matching STAND_LH on paw_y so torso height NEVER changes across any grooming frame!
    sc_g = STAND_LH / float(paw_y)
    sprites[gname] = pack_planted(draw_im, sc_g, hind_x, paw_y, TARGET_GROOM_HIND_LX, pad_offset=pad_off)

# 5. NEW v11 MULTI-FRAME PROP INTERACTIONS (PLANTED HIND PAWS 100% LOCKED — ZERO WHOLE-BODY ROCKING!)
# 5a. Coffee Sniff -> Recoil (4 frames: sniff_0, sniff_1, recoil_0, recoil_1) anchored on planted hind paws!
# Calibrate all 4 frames to exact same head height (matching recoil_1 upright sitting height = STAND_LH!)
recoil1_head_h, _, _ = measure_rump_and_head(raw['recoil_1'], paw_y_frac=0.985)
TARGET_PROP_HEAD_H_L = STAND_LH * (recoil1_head_h / float(raw['recoil_1'].height))
TARGET_PROP_HIND_LX = BODY_LCX + 16.0

for pname in ['sniff_0', 'sniff_1', 'recoil_0', 'recoil_1']:
    im = raw[pname]
    hh, hind_x, paw_y = measure_rump_and_head(im, paw_y_frac=0.985)
    sc_p = TARGET_PROP_HEAD_H_L / hh
    sprites[pname] = pack_planted(im, sc_p, hind_x, paw_y, TARGET_PROP_HIND_LX)

# 5b. Paw Tap / Swat (3 frames: bat_0 poised up -> bat_1 extended forward -> bat_2 swatted down!) anchored on planted hind paws!
for pname in ['bat_0', 'bat_1', 'bat_2']:
    im = raw[pname]
    hh, hind_x, paw_y = measure_rump_and_head(im, paw_y_frac=0.985)
    sc_p = STAND_LH / float(im.height)
    sprites[pname] = pack_planted(im, sc_p, hind_x, paw_y, TARGET_PROP_HIND_LX)

# 5c. Cozy Lantern Paw-Warming (2 frames: warm_0 <-> warm_1) anchored on planted hind paws!
for pname in ['warm_0', 'warm_1']:
    im = raw[pname]
    _, hind_x, paw_y = measure_rump_and_head(im, paw_y_frac=0.985)
    sc_p = STAND_LH / float(im.height)
    sprites[pname] = pack_planted(im, sc_p, hind_x, paw_y, TARGET_PROP_HIND_LX)

# 6. FOCUS / TYPING / BELL / SLEEP / BEG / HUNTING
sc_focus = STAND_LH / 380.0
focus_body_no_tail, _ = split_tail_and_body(raw['focus'], 254, 316, 381)
focus_head, focus_torso = split_head_body(focus_body_no_tail, 198)
focus_eyes = synthesize_eye_variants(focus_head, [(31, 124, 75, 172), (120, 124, 168, 174)])
sprites['focus_torso'] = pack(focus_torso, sc_focus, 380, 0.48)
sprites['focus_head_open'] = pack(focus_eyes['open'], sc_focus, 380, 0.48)
sprites['focus_head_half'] = pack(focus_eyes['half'], sc_focus, 380, 0.48)
sprites['focus_head_closed'] = pack(focus_eyes['closed'], sc_focus, 380, 0.48)

sc_typing = (STAND_LH * 0.96) / 378.0
t_head, t_frames, t_tail = build_typing_frames(raw['typing'])
sprites['typing_head'] = pack(t_head, sc_typing, 378, 0.62)
for idx, tf in enumerate(t_frames):
    sprites[f'typing_body_{idx}'] = pack(tf, sc_typing, 378, 0.62)
for idx, (tf, pad) in enumerate(generate_tail_wave_frames(t_tail, 358, 318, 8, 14.0)):
    sprites[f'typing_tail_{idx}'] = pack(tf, sc_typing, 378, 0.62, pad_offset=pad)

sc_bell = STAND_LH / 395.0
b_head, b_frames, _ = build_bell_frames(raw['bell'])
sprites['bell_head'] = pack(b_head, sc_bell, 395, 0.56)
for idx, bf in enumerate(b_frames):
    sprites[f'bell_body_{idx}'] = pack(bf, sc_bell, 395, 0.56)

sc_sleep = (STAND_LH * 0.68) / 266.0
sleep_body, sleep_tail = split_tail_and_body(raw['sleep'], 330, 210, 268)
sprites['sleep_body'] = pack(sleep_body, sc_sleep, 266, 0.48)
for idx, (tf, pad) in enumerate(generate_tail_wave_frames(sleep_tail, 330, 235, 6, 5.5)):
    sprites[f'sleep_tail_{idx}'] = pack(tf, sc_sleep, 266, 0.48, pad_offset=pad)

beg_im = raw['beg']
sprites['beg'] = pack(beg_im, STAND_LH / float(beg_im.height), beg_im.height - 1, 0.53)

hc = raw['hunt_crouch']
sprites['hunt_crouch'] = pack(hc, 78.0 / float(hc.width), hc.height - 1, 0.44)
hw = raw['hunt_wiggle']
sc_hw = 58.5 / float(hw.width)
for idx, (wf, pad) in enumerate(generate_butt_wiggle_frames(hw, n_frames=4)):
    sprites[f'hunt_wiggle_{idx}'] = pack(wf, sc_hw, hw.height - 1, 0.46, pad_offset=pad)
hl = raw['hunt_leap']
sprites['hunt_leap'] = pack(hl, 71.0 / float(hl.width), hl.height - 1, 0.48)
hcat = raw['hunt_catch']
sprites['hunt_catch'] = pack(hcat, 59.5 / float(hcat.width), hcat.height - 1, 0.46)

# 7. LANTERN (6 flame + ember off), CUP, EMPTY MUG, TREAT JAR, FISH
lan_lh = 38
lan_lw = int(round(raw['lantern'].width * (lan_lh / float(raw['lantern'].height))))
for idx, lf in enumerate(build_lantern_flame_frames(raw['lantern'], 6)):
    sprites[f'lantern_{idx}'] = hibit_pixelize(lf, lan_lw, lan_lh, shared_pal, ink_outline=True)
sprites['lantern_off'] = hibit_pixelize(build_lantern_off_ember(raw['lantern']), lan_lw, lan_lh, shared_pal, ink_outline=True)

cup_lh = 18
cup_lw = int(round(raw['cup'].width * (cup_lh / float(raw['cup'].height))))
sprites['cup'] = hibit_pixelize(raw['cup'], cup_lw, cup_lh, shared_pal, ink_outline=True)

mug_raw = extract_saucerless_empty_mug(raw['cup'])
mug_lh = 13
mug_lw = int(round(mug_raw.width * (mug_lh / float(mug_raw.height))))
sprites['empty_mug'] = hibit_pixelize(mug_raw, mug_lw, mug_lh, shared_pal, ink_outline=True)

jc_raw, jo_raw = raw['jar_closed'], raw['jar_open']


def measure_jar_body_bounds(im):
    a = np.array(im)[..., 3] > 140
    H, W = a.shape
    lower = a[int(H * 0.50):int(H * 0.92), :]
    xs = np.where(lower.any(axis=0))[0]
    return int(xs[0]), int(xs[-1]), H


jc_x0, jc_x1, jc_h = measure_jar_body_bounds(jc_raw)
jo_x0, jo_x1, jo_h = measure_jar_body_bounds(jo_raw)
JAR_CLOSED_LH = 31.0
sc_jc = JAR_CLOSED_LH / float(jc_h)
sc_jo = sc_jc * (float(jc_x1 - jc_x0 + 1) / float(jo_x1 - jo_x0 + 1))

jc_pix = hibit_pixelize(jc_raw, max(1, int(round(jc_raw.width * sc_jc))), max(1, int(round(jc_raw.height * sc_jc))), shared_pal, ink_outline=True)
jo_pix = hibit_pixelize(jo_raw, max(1, int(round(jo_raw.width * sc_jo))), max(1, int(round(jo_raw.height * sc_jo))), shared_pal, ink_outline=True)

jc_bx0, jo_bx0 = int(round(jc_x0 * sc_jc)), int(round(jo_x0 * sc_jo))
jar_pad_left = max(jc_bx0, jo_bx0) + 1
jar_w = max(jar_pad_left - jc_bx0 + jc_pix.width, jar_pad_left - jo_bx0 + jo_pix.width) + 1
jar_h = max(jc_pix.height, jo_pix.height) + 1

jar_closed_canvas = Image.new('RGBA', (jar_w, jar_h), (0, 0, 0, 0))
jar_closed_canvas.alpha_composite(jc_pix, (jar_pad_left - jc_bx0, jar_h - jc_pix.height))
jar_open_canvas = Image.new('RGBA', (jar_w, jar_h), (0, 0, 0, 0))
jar_open_canvas.alpha_composite(jo_pix, (jar_pad_left - jo_bx0, jar_h - jo_pix.height))
sprites['jar_closed'] = jar_closed_canvas
sprites['jar_open'] = jar_open_canvas

fish_raw = raw['fish_treat']
fish_lw = 20
fish_lh = max(1, int(round(fish_raw.height * (fish_lw / float(fish_raw.width)))))
sprites['fish_treat'] = hibit_pixelize(fish_raw, fish_lw, fish_lh, shared_pal, ink_outline=True)

# Save v11 bundle
bundle = {
    'meta': {
        'catW': CAT_LW, 'catH': CAT_LH, 'ledgeY': LEDGE_LY,
        'lanW': lan_lw, 'lanH': lan_lh,
        'cupW': cup_lw, 'cupH': cup_lh,
        'mugW': mug_lw, 'mugH': mug_lh,
        'jarW': jar_w, 'jarH': jar_h,
        'fishW': fish_lw, 'fishH': fish_lh,
        'walkFrames': len(WALK_GAIT_ORDER),
        'runFrames': 8,
    },
    'sprites': {},
}
total_kb = 0.0
for k, im in sprites.items():
    buf = io.BytesIO()
    im.save(buf, 'WEBP', lossless=True, quality=100, method=4)
    b64 = base64.b64encode(buf.getvalue()).decode('ascii')
    bundle['sprites'][k] = f'data:image/webp;base64,{b64}'
    total_kb += len(b64) / 1024.0

with open(os.path.join(out_dir, 'master_v11_bundle.json'), 'w', encoding='utf-8') as f:
    json.dump(bundle, f)
print(f'Packed {len(sprites)} v11 sprites -> {total_kb:.1f} KB')


# ---- 3x ALIGNMENT VERIFICATION SHEETS WITH HIND-PAW LOCK GUIDES ----
def render_verify(filename, items, guide_x_l):
    ZOOM = 3
    CW_C, CH_C = CAT_LW * ZOOM, CAT_LH * ZOOM + 24
    cols = 4
    rows = math.ceil(len(items) / cols)
    sh = Image.new('RGBA', (CW_C * cols, CH_C * rows), (24, 28, 36, 255))
    sd = ImageDraw.Draw(sh)
    for idx, (label, key) in enumerate(items):
        ox, oy = (idx % cols) * CW_C, (idx // cols) * CH_C
        ledge = oy + 24 + LEDGE_LY * ZOOM
        sd.rectangle([ox, oy + 24, ox + CW_C - 1, oy + CH_C - 1], fill=(24, 28, 36, 255))
        sd.rectangle([ox, ledge, ox + CW_C - 1, oy + CH_C - 1], fill=(42, 38, 38, 255))
        sd.line([(ox, ledge), (ox + CW_C - 1, ledge)], fill=(214, 180, 137, 150), width=2)
        gx = ox + int(round(guide_x_l * ZOOM))
        sd.line([(gx, oy + 24), (gx, oy + CH_C - 1)], fill=(90, 210, 255, 95), width=1)
        sh.alpha_composite(sprites[key].resize((CAT_LW * ZOOM, CAT_LH * ZOOM), Image.NEAREST), (ox, oy + 24))
        sd.text((ox + 8, oy + 5), label, fill=(245, 235, 215, 255))
    p = os.path.join(scratch, filename)
    sh.save(p)
    print('Saved:', p)


render_verify('v11_verify_props_anim.png', [
    ('SNIFF 0 (LEAN)', 'sniff_0'),
    ('SNIFF 1 (DEEP)', 'sniff_1'),
    ('RECOIL 0 (EW!)', 'recoil_0'),
    ('RECOIL 1 (AIRPLANE)', 'recoil_1'),
    ('BAT 0 (PAW UP)', 'bat_0'),
    ('BAT 1 (REACH)', 'bat_1'),
    ('BAT 2 (SWAT DOWN)', 'bat_2'),
    ('WARM 1 (RUB PAWS)', 'warm_1'),
], TARGET_PROP_HIND_LX)

render_verify('v11_verify_groom8.png', [
    ('R-PAW LICK DOWN', 'groom_r0'),
    ('R-PAW LICK UP', 'groom_r1'),
    ('R-PAW CHEEK WIPE', 'groom_r2'),
    ('SWITCH PAUSE', 'groom_pause'),
    ('L-PAW LICK DOWN', 'groom_l0'),
    ('L-PAW LICK UP', 'groom_l1'),
    ('L-PAW CHEEK LOW', 'groom_l_mid'),
    ('L-PAW CHEEK HIGH', 'groom_l2'),
], TARGET_GROOM_HIND_LX)
