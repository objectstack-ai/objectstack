#!/usr/bin/env python3
# Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
"""Compose the film: real screenshots in a lit 3D space, with camera, lifts, cursor and titles.

    python -I compose.py timeline.json out.mp4 [--size 3840] [--fps 60] [--still 1.5,7 --still-dir DIR]

Every pixel of product UI is a screenshot named in the timeline. What this file adds is the stage: a
dark backdrop, perspective, a lift (the same pixels, enlarged above the dimmed screen), a drawn cursor,
click ripples, a thread of light and the title text. Coordinates in the timeline are CSS pixels of a
1600 x 900 screen, or of a card, which has a size of its own.
"""
import argparse
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache

import cv2
import numpy as np

UW, UH = 1600, 900  # a screen, in CSS pixels
FILL = 0.80  # width of an untilted screen at zoom 1, as a share of the frame
RADIUS = 14
THEME = {  # a storyboard may replace any of these
    'accent': (249, 115, 22),
    'glows': [(249, 115, 22), (104, 70, 232), (200, 40, 120)],
    'dust': (255, 190, 140),
    'bounce': (120, 66, 44),
}
GAP_X, GAP_Y = 110, 100  # between screens on the wall
WHIP_OUT, WHIP_IN, DIVE = 0.22, 0.55, 1.15  # seconds
TURN_OUT, TURN_IN = 0.15, 0.32
MARK_Y = 0.188  # the mark on a closing scene, as a share of the frame's height


def clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, v))


def ease(t):
    t = clamp(t)
    return t * t * t * (t * (6 * t - 15) + 10)


def out_expo(t):
    t = clamp(t)
    return 1 - 2 ** (-10 * t) if t < 1 else 1.0


def out_back(t):
    t = clamp(t) - 1
    return 1 + 2.2 * t ** 3 + 1.2 * t ** 2


def lerp(a, b, t):
    return a + (b - a) * t


CAM_KEYS = ('cx', 'cy', 'zoom', 'rx', 'ry', 'rz', 'ox', 'oy')
FLAT = dict(cx=UW / 2, cy=UH / 2, zoom=1.0, rx=0.0, ry=0.0, rz=0.0, ox=0.0, oy=0.0)


def mix_cam(a, b, t):
    out = {k: lerp(a[k], b[k], t) for k in CAM_KEYS}
    out['zoom'] = math.exp(lerp(math.log(a['zoom']), math.log(b['zoom']), t))
    return out


def track(keys, f, mix):
    if f <= keys[0][0]:
        return keys[0][1]
    for (f0, v0), (f1, v1) in zip(keys, keys[1:]):
        if f <= f1:
            return mix(v0, v1, ease((f - f0) / max(f1 - f0, 1e-6)))
    return keys[-1][1]


def mix_point(a, b, t):
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]


def rounded_mask(w, h, r):
    ss = 4
    r = max(1, int(r * ss))
    m = np.zeros((h * ss, w * ss), np.uint8)
    cv2.rectangle(m, (r, 0), (w * ss - r - 1, h * ss - 1), 255, -1)
    cv2.rectangle(m, (0, r), (w * ss - 1, h * ss - r - 1), 255, -1)
    for x in (r, w * ss - r - 1):
        for y in (r, h * ss - r - 1):
            cv2.circle(m, (x, y), r, 255, -1)
    return cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA)


def premultiply(rgb, mask):
    m3 = cv2.merge([mask] * 3)
    return cv2.merge([*cv2.split(cv2.multiply(rgb, m3, scale=1 / 255)), mask])


def pyramid(rgba):
    """The image at 1, 1/2, 1/4 … so a small screen is averaged down, not point-sampled."""
    levels = [rgba]
    while min(levels[-1].shape[:2]) > 160 and len(levels) < 5:
        h, w = levels[-1].shape[:2]
        levels.append(cv2.resize(levels[-1], (w // 2, h // 2), interpolation=cv2.INTER_AREA))
    return levels


class Film:
    def __init__(self, timeline, width, fps):
        self.t = timeline
        self.W, self.H, self.fps = width, width * 9 // 16, fps
        self.k = width / 3840  # layout constants below are written for a 3840-wide frame
        self.base = FILL * width / UW
        self.scenes = timeline['scenes']
        self.starts = [s['start'] for s in self.scenes]
        self.total = timeline['total']
        self.wall_names = timeline['wall']
        self.theme = {**THEME, **(timeline.get('theme') or {})}
        self.accent = tuple(self.theme['accent'])
        rng = np.random.default_rng(7)
        self.noise = rng.integers(0, 4, (self.H, self.W, 3), np.uint8)
        self.dust = rng.random((46, 5))
        self.low = (self.W // 8, self.H // 8)
        yy, xx = np.mgrid[0:self.low[1], 0:self.low[0]].astype(np.float32)
        self.grain = rng.random((self.low[1], self.low[0], 3), np.float32)  # dither, so dark gradients do not band
        self.xx, self.yy = xx / self.low[0], yy / self.low[1] * 9 / 16
        n = int(self.H * 0.36)
        ramp = 255 - 225 * np.array([ease(i / (n * 0.62)) for i in range(n)], np.float32)
        self.scrim = np.repeat(np.repeat(ramp[:, None, None], self.W, 1), 3, 2).astype(np.uint8)
        self.radial = None

    # ── sources ──────────────────────────────────────────────────────────────

    @lru_cache(maxsize=16)
    def shot(self, name):
        img = cv2.imread(self.t['shots'][name]['file'], cv2.IMREAD_COLOR)
        if img is None:
            raise SystemExit(f'cannot read the screenshot of "{name}"')
        return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

    @lru_cache(maxsize=6)
    def screen(self, name):
        img = self.shot(name)
        h, w = img.shape[:2]
        return pyramid(premultiply(img, rounded_mask(w, h, RADIUS * w / self.size(name)[0])))

    def size(self, name):
        """Width and height in CSS pixels: a whole screen, unless the shot says otherwise."""
        return self.t['shots'][name].get('size', (UW, UH))

    @lru_cache(maxsize=16)
    def wall_tile(self, name):
        img = self.shot(name)
        small = cv2.resize(img, (UW, UH), interpolation=cv2.INTER_AREA)
        return pyramid(premultiply(small, rounded_mask(UW, UH, RADIUS)))

    @lru_cache(maxsize=12)
    def region(self, name, box, color):
        img = self.shot(name)
        q = img.shape[1] / self.size(name)[0]
        x, y, w, h = [int(round(v * q)) for v in box]
        x, y = max(x, 0), max(y, 0)
        crop = img[y:y + h, x:x + w]
        h, w = crop.shape[:2]
        rim = max(2, round(1.6 * q))
        mask = rounded_mask(w, h, 10 * q)
        inner = np.zeros_like(mask)
        inner[rim:h - rim, rim:w - rim] = rounded_mask(w - 2 * rim, h - 2 * rim, 10 * q - rim)
        m3 = cv2.merge([inner] * 3)
        edge = np.empty_like(crop)
        edge[:] = color
        lit = cv2.add(cv2.multiply(crop, m3, scale=1 / 255), cv2.multiply(edge, 255 - m3, scale=1 / 255))
        return pyramid(premultiply(lit, mask))

    @lru_cache(maxsize=40)
    def layer(self, path):
        img = cv2.imread(path, cv2.IMREAD_UNCHANGED)
        if img is None or img.shape[2] != 4:
            raise SystemExit(f'cannot read the title layer {path}')
        if self.k != 1:
            img = cv2.resize(img, None, fx=self.k, fy=self.k, interpolation=cv2.INTER_AREA)
        img = cv2.cvtColor(img, cv2.COLOR_BGRA2RGBA)
        return premultiply(img[..., :3], img[..., 3])

    # ── projection and drawing ───────────────────────────────────────────────

    def homography(self, cam):
        s = self.base * cam['zoom']
        rx, ry, rz = (math.radians(cam[a]) for a in ('rx', 'ry', 'rz'))
        cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
        rot = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
        f = 1.7 * self.W
        px, py = self.W * (0.5 + cam['ox']), self.H * (0.465 + cam['oy'])
        plane = np.array([[s, 0, -cam['cx'] * s], [0, s, -cam['cy'] * s], [0, 0, 1]])
        r = np.column_stack([rot[:, 0], rot[:, 1], [0, 0, f]])
        lens = np.array([[f, 0, px], [0, f, py], [0, 0, 1]])
        return lens @ r @ plane

    @staticmethod
    def project(H, pts):
        p = np.asarray(pts, np.float64)
        q = np.column_stack([p, np.ones(len(p))]) @ H.T
        if (q[:, 2] <= 1).any():
            return None
        return q[:, :2] / q[:, 2:3]

    def draw(self, frame, levels, H, rect, alpha=1.0, dim=1.0):
        """Paste an image that covers `rect` (x, y, w, h in CSS pixels) through H."""
        x, y, w, h = rect
        quad = self.project(H, [(x, y), (x + w, y), (x + w, y + h), (x, y + h)])
        if quad is None or alpha <= 0.003:
            return
        x0, y0 = np.floor(quad.min(0)).astype(int) - 1
        x1, y1 = np.ceil(quad.max(0)).astype(int) + 2
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, self.W), min(y1, self.H)
        if x1 - x0 < 2 or y1 - y0 < 2:
            return
        width = max(np.linalg.norm(quad[1] - quad[0]), np.linalg.norm(quad[2] - quad[3]))
        level = int(clamp(math.floor(math.log2(max(levels[0].shape[1] / max(width, 1), 1)) + 0.15), 0, len(levels) - 1))
        src = levels[level]
        q = np.array([[w / src.shape[1], 0, x], [0, h / src.shape[0], y], [0, 0, 1]])
        M = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]]) @ H @ q
        out = cv2.warpPerspective(src, M, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
        self.over(frame[y0:y1, x0:x1], out, alpha, dim)

    @staticmethod
    def over(roi, rgba, alpha=1.0, dim=1.0):
        r, g, b, a = cv2.split(rgba)
        rgb = cv2.merge([r, g, b])
        if alpha < 0.999:
            a = cv2.convertScaleAbs(a, alpha=alpha)
        if alpha * dim < 0.999:
            rgb = cv2.convertScaleAbs(rgb, alpha=alpha * dim)
        keep = cv2.merge([cv2.bitwise_not(a)] * 3)
        roi[:] = cv2.add(cv2.multiply(roi, keep, scale=1 / 255), rgb)

    def halo(self, frame, quad, spread, color, amount, shadow):
        """Light and shadow under a lifted region, computed at 1/8 size."""
        pad = spread * 3
        x0, y0 = np.maximum(np.floor(quad.min(0) - pad), 0).astype(int) // 8 * 8
        x1, y1 = np.minimum(np.ceil(quad.max(0) + pad), (self.W, self.H)).astype(int)
        if x1 - x0 < 16 or y1 - y0 < 16:
            return
        size = ((x1 - x0 + 7) // 8, (y1 - y0 + 7) // 8)
        m = np.zeros((size[1], size[0]), np.float32)
        cv2.fillConvexPoly(m, np.round((quad - (x0, y0)) / 8).astype(np.int32), 1.0, cv2.LINE_AA)
        soft = cv2.GaussianBlur(m, (0, 0), spread / 8)
        roi = frame[y0:y1, x0:x1]
        keep = cv2.resize(255 - 255 * shadow * soft, (x1 - x0, y1 - y0)).astype(np.uint8)
        light = cv2.resize(soft[..., None] * np.array(color, np.float32) * amount, (x1 - x0, y1 - y0))
        roi[:] = cv2.add(cv2.multiply(roi, cv2.merge([keep] * 3), scale=1 / 255), np.clip(light, 0, 255).astype(np.uint8))

    def backdrop(self, t, quads=(), power=1.0, mood=0.0, tint=None):
        xx, yy = self.xx, self.yy
        beat = math.exp(-6 * ((t * self.t['bpm'] / 60) % 1))
        img = np.zeros((*xx.shape, 3), np.float32) + np.array([11, 10, 17], np.float32)

        def glow(x, y, r, color, a):
            if mood:
                color = [lerp(c, m, mood) for c, m in zip(color, tint)]
            d = ((xx - x) ** 2 + (yy - y) ** 2) / (r * r)
            img[:] += np.exp(-d)[..., None] * np.array(color, np.float32) * a

        glow(0.22 + 0.10 * math.sin(t * 0.33), 0.10 + 0.05 * math.cos(t * 0.41), 0.27, self.theme['glows'][0], (0.26 + 0.05 * beat) * power)
        glow(0.84 + 0.08 * math.cos(t * 0.27), 0.46 + 0.05 * math.sin(t * 0.31), 0.36, self.theme['glows'][1], 0.30 * power)
        glow(0.55 + 0.12 * math.sin(t * 0.21 + 2), 0.60, 0.26, self.theme['glows'][2], 0.10 * power)
        for x, y, z, p, s in self.dust:
            px = (x + 0.02 * math.sin(t * 0.4 + p * 6.28)) % 1
            py = ((y - t * (0.010 + 0.022 * z)) % 1.1) * 9 / 16
            glow_r = 0.0022 + 0.005 * z
            ix, iy = int(px * self.low[0]), int(py / (9 / 16) * self.low[1])
            r = max(2, int(glow_r * self.low[0] * 3))
            ys, xs = slice(max(iy - r, 0), iy + r + 1), slice(max(ix - r, 0), ix + r + 1)
            if img[ys, xs].size:
                d = ((xx[ys, xs] - px) ** 2 + (yy[ys, xs] - py) ** 2) / (glow_r ** 2)
                img[ys, xs] += np.exp(-d)[..., None] * np.array(self.theme['dust'], np.float32) * (0.10 + 0.22 * s)
        for quad in quads:
            m = np.zeros(xx.shape, np.float32)
            cv2.fillConvexPoly(m, np.clip(np.round(quad / 8 + (0, 5)), -20000, 20000).astype(np.int32), 1.0)
            img += cv2.GaussianBlur(m, (0, 0), 26)[..., None] * np.array(self.theme['bounce'], np.float32) * 0.55
            img *= 1 - 0.5 * cv2.GaussianBlur(m, (0, 0), 7)[..., None]
        small = np.clip(img + self.grain, 0, 250).astype(np.uint8)
        return cv2.add(cv2.resize(small, (self.W, self.H), interpolation=cv2.INTER_LINEAR), self.noise)

    # ── the story ────────────────────────────────────────────────────────────

    def camera(self, scene, T, keys=None):
        cam = dict(track(keys or scene['camera'], T / scene['dur'], mix_cam))
        t = scene['start'] + T
        cam['ry'] += 1.3 * math.sin(t * 0.62)
        cam['rx'] += 0.8 * math.sin(t * 0.47 + 1)
        cam['zoom'] *= 1 + 0.012 * T / scene['dur']
        return cam

    def wall_camera(self, t0, t):
        """The tilted wall of screens behind the titles; it never stops moving."""
        d = t - t0
        return dict(cx=800 + 62 * d, cy=520 - 30 * d, zoom=0.50, rx=30.0, ry=-15.0 + 0.6 * d, rz=11.0, ox=0.0, oy=0.03)

    def wall(self, frame, H, centre, alpha, dim, loose=0.0, gather=0.0, eye=(0, 0)):
        """`loose` pushes the screens out of their rows; `gather` draws them all into the point `eye`."""
        names = self.wall_names
        rng = np.random.default_rng(3)
        for j in range(-4, 5):
            for i in range(-4, 5):
                sx, sy, sk = rng.uniform(-1, 1, 3)
                if i == 0 and j == 0:
                    continue
                name = names[(i * 3 + j * 5) % len(names)]
                if name == centre and abs(i) + abs(j) == 1:
                    name = names[(i * 3 + j * 5 + 1) % len(names)]
                shift = (UW + GAP_X) // 2 if j % 2 else 0
                x, y, k = i * (UW + GAP_X) + shift + 330 * sx * loose, j * (UH + GAP_Y) + 260 * sy * loose, (1 + 0.12 * sk * loose) * (1 - gather)
                rect = (lerp(x, eye[0] - UW * k / 2, gather), lerp(y, eye[1] - UH * k / 2, gather), UW * k, UH * k)
                self.draw(frame, self.wall_tile(name), H, rect, alpha, dim)

    def titles(self, frame, items, T, dur, rise=54, hold_first=False):
        """Each word or character slides up into place, one after the other."""
        for item in items:
            img = self.layer(item['file'])
            at = item.get('at', 0.15)
            for n, (x, y, w, h) in enumerate(item['units']):
                p = 1.0 if hold_first and not item.get('later') else out_expo((T - (at[n] if isinstance(at, list) else at + n * item.get('stagger', 0.03))) / 0.6)
                left = clamp((min(dur, item.get('until', dur)) - T) / 0.22)
                a = min(p, left)
                if a <= 0.004:
                    continue
                X, Y, X2, Y2 = [int(round(v * self.k)) for v in (x, y, x + w, y + h)]
                crop = img[Y:Y2, X:X2]
                dy = int(round(((1 - p) * rise - (1 - left) * rise * 0.6) * self.k))
                fy, fx = int(round(item['y'] * self.k)) + Y + dy, int(round(item['x'] * self.k)) + X
                h2, w2 = min(crop.shape[0], self.H - fy), min(crop.shape[1], self.W - fx)
                if h2 > 0 and w2 > 0 and fy >= 0 and fx >= 0:
                    self.over(frame[fy:fy + h2, fx:fx + w2], crop[:h2, :w2], a)

    def vignette(self, frame, amount):
        if self.radial is None:
            r = np.sqrt(((self.xx - 0.5) / 0.62) ** 2 + ((self.yy - 9 / 32) / 0.36) ** 2)
            self.radial = np.clip(1.15 - r, 0, 1).astype(np.float32)
        m = cv2.resize(255 - 255 * amount * self.radial, (self.W, self.H)).astype(np.uint8)
        frame[:] = cv2.multiply(frame, cv2.merge([m] * 3), scale=1 / 255)

    def title_scene(self, i, t):
        s = self.scenes[i]
        T = t - s['start']
        last = i == len(self.scenes) - 1
        side = self.scenes[i - 1 if last else i + 1]
        name = side['states'][-1 if last else 0][1]
        t0 = s['start']
        wall = self.wall_camera(t0, t)
        if last:
            p = ease(T / DIVE)
            cam = mix_cam(self.camera(side, side['dur']), wall, p)
        else:
            p = 1 - ease((T - (s['dur'] - DIVE)) / DIVE)
            cam = mix_cam(self.camera(side, 0), wall, p)
        H = self.homography(cam)
        frame = self.backdrop(t)
        w, h = self.size(name)
        loose = 1 - ease((T - s['snap']) / 0.8) if 'snap' in s else 0.0
        gather = clamp((T - DIVE * 0.5) / 1.1) ** 1.7 if s.get('gather') else 0.0
        # The point on the wall that lies behind the mark, which is where a closing scene gathers its screens.
        eye = np.linalg.inv(H) @ (self.W / 2, self.H * MARK_Y, 1)
        eye = eye[:2] / eye[2]
        self.wall(frame, H, name, p * clamp((1 - gather) / 0.12), lerp(1.0, 0.50, p), loose, gather, eye)
        if gather < 0.98:
            k = 1 - gather
            rect = (lerp(0, eye[0] - w * k / 2, gather), lerp(0, eye[1] - h * k / 2, gather), w * k, h * k)
            self.draw(frame, self.screen(name), H, rect, clamp((1 - gather) / 0.12), lerp(1.0, 0.62, p))
        if s.get('gather'):  # a flash where the screens meet
            d = T - DIVE * 0.5 - 1.0
            flash = clamp(d / 0.12) * math.exp(-max(d, 0) * 2.6)
            if flash > 0.01:
                x, y, r = self.W / 2, self.H * MARK_Y, 120 * self.k
                self.halo(frame, np.array([(x - 3 * r, y - r), (x + 3 * r, y - r), (x + 3 * r, y + r), (x - 3 * r, y + r)]), 200 * self.k, self.accent, 1.7 * flash, 0.0)
        # Lines with moments of their own run on the scene's clock; the others wait for the camera to arrive.
        text_t = T - DIVE * 0.55 if last and 'later' not in s['titles'][0] else T
        shown = clamp(text_t / 0.5) if last else clamp((s['dur'] - DIVE * 0.75 - T) / 0.3)
        if shown > 0:
            self.vignette(frame, 0.72 * shown)
            self.titles(frame, s['titles'], text_t, s['dur'] - DIVE * 0.75 if not last else 1e9, rise=90, hold_first=not last)
        if last:
            fade = clamp((s['dur'] - T) / 0.5)
            if fade < 1:
                frame = cv2.convertScaleAbs(frame, alpha=fade)
        return frame

    def lifts(self, frame, scene, T, H, name):
        for lift in scene.get('lifts', []):
            if lift['shot'] != name:
                continue
            a, b = lift['from'] * scene['dur'], lift['to'] * scene['dur']
            if not a <= T <= b:
                continue
            p = min(out_back((T - a) / 0.5), 1 - ease((T - (b - 0.3)) / 0.3))
            vis = clamp(min((T - a) / 0.16, (b - T) / 0.12))
            x, y, w, h = lift['box']
            k = lerp(1.0, lift['scale'], p)
            cx, cy = x + w / 2, y + h / 2
            tx, ty = cx + lift.get('dx', 0) * p, cy + lift.get('dy', 0) * p
            up = H @ np.array([[k, 0, tx - k * cx], [0, k, ty - k * cy], [0, 0, 1]])
            quad = self.project(up, [(x, y), (x + w, y), (x + w, y + h), (x, y + h)])
            if quad is None:
                continue
            q = clamp(p)
            color = tuple(lift.get('color', self.accent))
            self.halo(frame, quad + (0, 18 * self.k * q), 70 * self.k, color, 0.42 * q * vis, 0.55 * q * vis)
            self.draw(frame, self.region(name, tuple(lift['box']), color), up, (x, y, w, h), vis)

    def pointer(self, frame, scene, T, H):
        keys = scene.get('cursor') or []
        f = T / scene['dur']
        if not keys or f < keys[0][0]:
            return
        x, y = self.project(H, [track(keys, f, mix_point)])[0]
        press = 0.0
        for c in scene.get('clicks', []):
            d = T - c * scene['dur']
            press = max(press, 1 - abs(d) / 0.12)
            if 0 <= d <= 0.6:
                for lag in (0.0, 0.12):
                    q = (d - lag) / 0.48
                    if 0 <= q <= 1:
                        r = int((26 + 120 * out_expo(q)) * self.k)
                        x0, y0, x1, y1 = [int(v) for v in (max(x - r - 12, 0), max(y - r - 12, 0), min(x + r + 12, self.W), min(y + r + 12, self.H))]
                        if x1 > x0 and y1 > y0:
                            roi = frame[y0:y1, x0:x1]
                            ring = roi.copy()
                            cv2.circle(ring, (int((x - x0) * 16), int((y - y0) * 16)), r * 16, self.accent, max(2, int(9 * self.k)), cv2.LINE_AA, 4)
                            cv2.addWeighted(ring, 1 - q, roi, q, 0, roi)
        size = 5.0 * self.k * (1 - 0.16 * clamp(press))
        arrow = np.array([(0, 0), (0, 17.5), (4.1, 13.6), (6.9, 20), (9.9, 18.7), (7.1, 12.4), (12.6, 12.2)]) * size
        show = clamp((f - keys[0][0]) * scene['dur'] / 0.2)
        if keys[-1][0] < 0.99:
            show *= clamp(1 - (f - keys[-1][0]) * scene['dur'] / 0.25)
        x0, y0 = int(x - 30 * self.k), int(y - 30 * self.k)
        x1, y1 = int(x + 120 * self.k), int(y + 160 * self.k)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, self.W), min(y1, self.H)
        if x1 - x0 < 4 or y1 - y0 < 4:
            return
        roi = frame[y0:y1, x0:x1]
        shade = np.zeros(roi.shape[:2], np.uint8)
        cv2.fillPoly(shade, [np.round(arrow + (x - x0 + 5 * self.k, y - y0 + 9 * self.k)).astype(np.int32)], 150)
        shade = cv2.GaussianBlur(shade, (0, 0), 9 * self.k)
        img = cv2.multiply(roi, cv2.merge([255 - shade] * 3), scale=1 / 255)
        pts = np.round((arrow + (x - x0, y - y0)) * 16).astype(np.int32)
        cv2.fillPoly(img, [pts], (18, 18, 22), cv2.LINE_AA, 4)
        cv2.polylines(img, [pts], True, (255, 255, 255), max(1, int(round(6 * self.k))), cv2.LINE_AA, 4)
        cv2.addWeighted(img, show, roi, 1 - show, 0, roi)

    def place(self, scene, item, cam, sway, T, dim):
        """Where a screen or card is at `T`, and which shots of it to draw; None while it is not there."""
        a, b = [v * scene['dur'] for v in item.get('show', (0, 1))]
        if a > 0 and T < a or b < scene['dur'] and T > b:
            return None
        p = out_expo((T - a) / 0.7) if a > 0 else 1.0
        q = ease((T - (b - 0.3)) / 0.3) if b < scene['dur'] else 0.0
        dx, dy = item.get('enters', (0, 0))
        cam['ry'] += sway[1]
        cam['ox'] += sway[0] + dx * (1 - p)
        cam['oy'] += dy * (1 - p) - 0.10 * q
        states = item['states']
        f = T / scene['dur']
        j = max(n for n, st in enumerate(states) if f >= st[0])
        since = (f - states[j][0]) * scene['dur']
        draws = [(states[j][1], 1.0)]
        if item.get('turn'):
            until = (states[j + 1][0] - f) * scene['dur'] if j + 1 < len(states) else 9
            if j > 0 and since < TURN_IN:
                cam['ry'] -= 88 * (1 - out_expo(since / TURN_IN))
            elif until < TURN_OUT:
                cam['ry'] += 88 * (1 - until / TURN_OUT) ** 2
        else:  # a state that is gone sooner than a cross-fade takes, such as a frame of a terminal, comes in as a cut
            until = ((states[j + 1][0] if j + 1 < len(states) else 1) - f) * scene['dur']
            if j > 0 and since < 0.22 <= since + until:
                draws = [(states[j - 1][1], 1.0), (states[j][1], since / 0.22)]
        if 'shake' in item:
            d = T - item['shake'] * scene['dur']
            if 0 <= d < 0.5:
                cam['ox'] += 0.007 * math.sin(d * 62) * (1 - d / 0.5) ** 2
        H = self.homography(cam)
        w, h = self.size(states[j][1])
        quad = self.project(H, [(0, 0), (w, 0), (w, h), (0, h)])
        if quad is None:
            return None
        return dict(H=H, quad=quad, draws=draws, name=states[j][1], alpha=min(clamp((T - a) / 0.2) if a > 0 else 1.0, 1 - q), dim=dim, glow=self.t['shots'][states[j][1]].get('glow'))

    def thread(self, frame, th, d, layers):
        """A line of light that runs from a point on one layer to a point on another, then fades."""
        (i, a), (j, b) = th['from'], th['to']
        if not 0 <= d <= th['seconds'] or not layers[i] or not layers[j]:
            return
        p0, p1 = self.project(layers[i]['H'], [a])[0], self.project(layers[j]['H'], [b])[0]
        head = ease(d / 0.55)
        fade = clamp((th['seconds'] - d) / 0.35)
        bend = np.array([(p0[0] + p1[0]) / 2, min(p0[1], p1[1]) - 120 * self.k])
        u = np.linspace(0, head, 48)[:, None]
        pts = (1 - u) ** 2 * p0 + 2 * u * (1 - u) * bend + u ** 2 * p1
        pad = 90 * self.k
        x0, y0 = np.maximum(np.floor(pts.min(0) - pad), 0).astype(int)
        x1, y1 = np.minimum(np.ceil(pts.max(0) + pad), (self.W, self.H)).astype(int)
        if x1 - x0 < 8 or y1 - y0 < 8:
            return
        roi = frame[y0:y1, x0:x1]
        color = np.array(th.get('color', self.accent), np.float32)
        core = np.zeros(roi.shape[:2], np.uint8)
        xy = np.round((pts - (x0, y0)) * 16).astype(np.int32)
        cv2.polylines(core, [xy], False, 255, max(2, int(round(9 * self.k))), cv2.LINE_AA, 4)
        cv2.circle(core, tuple(int(v) for v in xy[-1]), int(20 * self.k * 16), 255, -1, cv2.LINE_AA, 4)
        small = cv2.resize(core, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
        soft = cv2.resize(cv2.GaussianBlur(small, (0, 0), 7 * self.k), (roi.shape[1], roi.shape[0]))
        for mask, tone, amount in ((soft, color, 1.6), (core, color * 0.55 + 115, 1.0)):
            light = cv2.merge([cv2.convertScaleAbs(mask, alpha=amount * fade * c / 255) for c in tone])
            roi[:] = cv2.add(roi, light)

    def screen_scene(self, i, t):
        s = self.scenes[i]
        T = t - s['start']
        f = T / s['dur']
        sway = [0.0, 0.0]
        blur = 0.0
        way = 1 if i % 2 else -1
        if s['enter'] == 'whip' and T < WHIP_IN:
            p = 1 - out_expo(T / WHIP_IN)
            sway = [way * 1.05 * p, way * 42 * p]
            blur = p
        leaves = i + 1 < len(self.scenes) and self.scenes[i + 1]['enter'] == 'whip'
        if leaves and s['dur'] - T < WHIP_OUT:
            p = (1 - (s['dur'] - T) / WHIP_OUT) ** 3
            # `way` of the next scene is the opposite sign, so motion carries on
            sway = [sway[0] + way * 1.05 * p, sway[1] + way * 30 * p]
            blur = max(blur, p)
        mood = min(ease((T - s['mood']['at'] * s['dur']) / 0.25), ease((s['mood']['until'] * s['dur'] - T) / 0.4)) if 'mood' in s else 0.0
        tint = s['mood']['color'] if mood else None
        focus = 0.0
        for lift in s.get('lifts', []):
            a, b = lift['from'] * s['dur'], lift['to'] * s['dur']
            focus = max(focus, min(ease((T - a) / 0.35), ease((b + 0.12 - T) / 0.35)))
        dim = lerp(1.0, s.get('dim', 0.36), focus)
        # The screen, and the cards that share the frame with it.
        layers = [self.place(s, item, self.camera(s, T, item['camera']), sway, T, dim) for item in (s, *s.get('panels', []))]
        shown = [p for p in layers if p]
        frame = self.backdrop(t, [p['quad'] for p in shown], mood=mood, tint=tint)
        for p in shown:
            if p.get('glow'):
                self.halo(frame, p['quad'], 90 * self.k, p['glow'], 0.55 * p['alpha'], 0.0)
            for name, alpha in p['draws']:
                self.draw(frame, self.screen(name), p['H'], (0, 0, *self.size(name)), alpha * p['alpha'], p['dim'])
        for th in s.get('threads', []):
            self.thread(frame, th, T - th['at'] * s['dur'], layers)
        for p in shown:
            self.lifts(frame, s, T, p['H'], p['name'])
        if layers[0]:
            self.pointer(frame, s, T, layers[0]['H'])
        if blur > 0.03:
            n = int(blur * 0.10 * self.W) | 1
            if n > 2:
                frame = cv2.blur(frame, (n, 1))
        n = self.scrim.shape[0]
        frame[-n:] = cv2.multiply(frame[-n:], self.scrim, scale=1 / 255)
        self.titles(frame, s['titles'], T, s['dur'])
        return frame

    def frame(self, t):
        t = min(t, self.total - 1e-4)
        i = max(n for n, s in enumerate(self.starts) if t >= s - 1e-9)
        return (self.title_scene if self.scenes[i]['kind'] == 'title' else self.screen_scene)(i, t)


def encode_part(args):
    path, width, fps, first, last, out = args
    cv2.setNumThreads(1)
    film = Film(json.load(open(path)), width, fps)
    p = subprocess.Popen(
        ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{film.W}x{film.H}', '-r', str(fps), '-i', '-',
         '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-threads', '1', '-pix_fmt', 'yuv420p',
         '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-bf', '2', '-g', str(fps * 2), out],
        stdin=subprocess.PIPE)
    for n in range(first, last):
        p.stdin.write(film.frame(n / fps).tobytes())
    p.stdin.close()
    if p.wait():
        raise SystemExit(f'ffmpeg failed on frames {first}-{last}')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('timeline')
    ap.add_argument('out')
    ap.add_argument('--audio')
    ap.add_argument('--size', type=int, default=3840)
    ap.add_argument('--fps', type=int, default=60)
    ap.add_argument('--still')
    a = ap.parse_args()
    if a.still:
        film = Film(json.load(open(a.timeline)), a.size, a.fps)
        for t in a.still.split(','):
            cv2.imwrite(os.path.join(a.out, f'still-{float(t):06.2f}.png'), cv2.cvtColor(film.frame(float(t)), cv2.COLOR_RGB2BGR))
        return
    total = json.load(open(a.timeline))['total']
    frames = round(total * a.fps)
    jobs = max(1, os.cpu_count() or 1)
    # Parts are cut on whole seconds, and small, so a slow scene does not hold up the rest.
    step = max(a.fps, math.ceil(frames / (jobs * 4) / a.fps) * a.fps)
    parts = [(a.timeline, a.size, a.fps, n, min(n + step, frames), f'{a.out}.part{n:06d}.mp4') for n in range(0, frames, step)]
    with ProcessPoolExecutor(jobs) as pool:
        files = list(pool.map(encode_part, parts))
    listing = f'{a.out}.parts.txt'
    with open(listing, 'w') as fh:
        fh.writelines(f"file '{os.path.abspath(p)}'\n" for p in files)
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listing]
    if a.audio:
        cmd += ['-i', a.audio, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest']
    # The parts are near lossless and fast to write; this pass brings the film to a size a browser can stream.
    code = subprocess.call(cmd + ['-c:v', 'libx264', '-preset', 'faster', '-crf', '22', '-colorspace', 'bt709', '-color_primaries', 'bt709',
                                  '-color_trc', 'bt709', '-movflags', '+faststart', a.out])
    for p in [*files, listing]:
        os.unlink(p)
    sys.exit(code)


if __name__ == '__main__':
    main()
