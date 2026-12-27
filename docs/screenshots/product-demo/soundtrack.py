#!/usr/bin/env python3
# Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
"""Make the sound: the spoken lines, an original score and the interface sounds, in one WAV.

    python -I soundtrack.py timeline.json out.wav

The score and the sounds are synthesised here from sine waves and noise, so no sample or recording with
a licence of its own is involved. Cuts already fall on the beat (see timeline.mjs); this file follows them.
"""
import json
import sys

import numpy as np
import soundfile as sf

SR = 48_000
RNG = np.random.default_rng(11)

# One bar each, as MIDI notes: Am9, Fmaj9, Cadd9, Gadd9.
CHORDS = [(45, 57, 60, 64, 67, 71), (41, 57, 60, 64, 65, 67), (48, 55, 60, 62, 64, 67), (43, 55, 59, 62, 67, 69)]

FLIP = (71, 74, 78, 83)


def hz(note):
    return 440.0 * 2 ** ((note - 69) / 12)


def span(seconds):
    return np.arange(int(seconds * SR)) / SR


def shape(x, low=None, high=None):
    """Zero-phase filter with gentle slopes."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.ones_like(f)
    if high:
        g *= 1 / np.sqrt(1 + (f / high) ** 6)
    if low:
        g *= 1 / np.sqrt(1 + (low / np.maximum(f, 1e-3)) ** 6)
    return np.fft.irfft(np.fft.rfft(x) * g, len(x))


def convolve(x, ir):
    n = 1 << (len(x) + len(ir) - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(ir, n), n)[: len(x)]


class Mix:
    def __init__(self, seconds):
        self.n = int(seconds * SR)
        self.buses = {}

    def add(self, bus, sound, at, gain=1.0, pan=0.0):
        b = self.buses.setdefault(bus, np.zeros((2, self.n + SR * 8)))
        i = int(at * SR)
        if i < 0:
            sound, i = sound[-i:], 0
        sound = sound[: max(b.shape[1] - i, 0)]
        b[0, i:i + len(sound)] += sound * gain * np.cos((pan + 1) * np.pi / 4)
        b[1, i:i + len(sound)] += sound * gain * np.sin((pan + 1) * np.pi / 4)

    def get(self, bus):
        return self.buses.get(bus, np.zeros((2, self.n + SR * 8)))[:, : self.n]


def pluck(note, seconds=0.9):
    t = span(seconds)
    f = hz(note)
    x = sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (5 + 3.2 * k)) / k ** 1.25 for k in range(1, 7) if f * k < 14_000)
    return x * np.minimum(t / 0.003, 1)


def pad(note, seconds):
    t = span(seconds + 0.8)
    env = np.minimum(t / 0.5, 1) * np.clip((seconds + 0.8 - t) / 0.8, 0, 1)
    x = np.zeros_like(t)
    for detune in (-0.0032, 0.0, 0.0035):
        f = hz(note) * (1 + detune)
        phase = RNG.random() * 6.28
        x += sum(np.sin(2 * np.pi * f * k * t + phase * k) / k ** 1.7 for k in range(1, 6))
    return x * env / 3


def bass(note, seconds):
    t = span(seconds)
    f = hz(note)
    x = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) + 0.12 * np.sin(6 * np.pi * f * t)
    return np.tanh(1.4 * x) * np.minimum(t / 0.006, 1) * np.exp(-t * 2.4) * np.clip((seconds - t) / 0.03, 0, 1)


def kick():
    t = span(0.34)
    return np.sin(2 * np.pi * (46 * t + 9.5 * (1 - np.exp(-t * 34)) / 3.4)) * np.exp(-t * 11) + 0.25 * RNG.normal(size=len(t)) * np.exp(-t * 420)


def clap():
    t = span(0.28)
    env = sum(np.where(t >= d, np.exp(-(t - d) * r), 0) for d, r in ((0, 160), (0.011, 160), (0.022, 24)))
    return shape(RNG.normal(size=len(t)), 900, 7000) * env


def hat(decay):
    t = span(0.16)
    return shape(RNG.normal(size=len(t)), 7000, None) * np.exp(-t * decay)


def sweep(seconds, rising):
    """Filtered noise that opens up (a rise) or passes by (a whoosh)."""
    t = span(seconds)
    p = t / seconds
    noise = RNG.normal(size=len(t))
    lo, mid, hi = shape(noise, 150, 700), shape(noise, 500, 2600), shape(noise, 2200, 9000)
    env = p ** 2.4 if rising else np.sin(np.pi * np.clip(p, 0, 1) ** 0.62) ** 2.2
    x = lo * (1 - p) + mid * np.sin(np.pi * p) + hi * (p ** 2 if rising else 0.35 * np.sin(np.pi * p))
    return x * env


def impact():
    t = span(2.6)
    boom = np.sin(2 * np.pi * (38 * t + 22 * (1 - np.exp(-t * 9)) / 9)) * np.exp(-t * 2.3)
    return boom + 0.18 * shape(RNG.normal(size=len(t)), 300, 5000) * np.exp(-t * 5)


def click():
    t = span(0.07)
    return np.sin(2 * np.pi * 2100 * t) * np.exp(-t * 130) + 0.5 * shape(RNG.normal(size=len(t)), 2500, 9000) * np.exp(-t * 260)


def lift():
    t = span(0.5)
    return (np.sin(2 * np.pi * hz(76) * t) + 0.6 * np.sin(2 * np.pi * hz(83) * t)) * np.exp(-t * 9) * np.minimum(t / 0.004, 1)


def room(x, seconds, amount):
    t = span(seconds)
    out = x.copy()
    for ch in (0, 1):
        ir = shape(RNG.normal(size=len(t)), 250, 6500) * np.exp(-t * 6.5 / seconds)
        ir /= np.sqrt((ir ** 2).sum())
        out[ch] += amount * convolve(x.mean(0) * 0.6 + x[ch] * 0.4, ir)
    return out


def score(mix, tl):
    beat = 60 / tl['bpm']
    bar = 4 * beat
    scenes = tl['scenes']
    drums_in, drums_out = scenes[1]['start'], scenes[-1]['start']
    lifted = scenes[len(scenes) // 2]['start']  # the second half gets the full arpeggio
    chords = (tl.get('music') or {}).get('chords', CHORDS)
    k, c, h_short, h_long = kick(), clap(), hat(70), hat(26)
    for b in range(int(np.ceil(tl['total'] / bar))):
        t0 = b * bar
        root, *notes = chords[b % len(chords)]
        for i, n in enumerate(notes):
            mix.add('pad', pad(n, bar), t0, 0.09, (-0.7, 0.6, -0.3, 0.4, 0.0)[i])
        for s in range(16):
            t = t0 + s * beat / 4
            if t >= tl['total'] - 1.5:
                break
            driving = drums_in <= t < drums_out
            if driving or s % 2 == 0:
                n = notes[(s * 3 + b) % len(notes)] + (12 if s % 4 != 3 else 24)
                level = 0.15 if t >= lifted else 0.11
                mix.add('arp', pluck(n), t, level * (1.0 if s % 4 == 0 else 0.7), 0.65 * np.sin(s * 1.9))
            if not driving:
                continue
            if s % 4 == 0:
                mix.add('drums', k, t, 0.62)
            if s in (4, 12):
                mix.add('drums', c, t, 0.20, 0.1)
            if s % 4 == 2:
                mix.add('drums', h_long, t, 0.10, -0.25)
            elif t >= lifted:
                mix.add('drums', h_short, t, 0.05, 0.3)
            if s % 4 != 0 and s % 2 == 0 or s % 16 == 15:
                mix.add('bass', bass(root, beat * 0.45), t, 0.34)


def effects(mix, tl):
    scenes = tl['scenes']
    mix.add('fx', impact(), 0.0, 0.45)
    rise = sweep(1.6, True)
    for s in scenes[1:]:
        if s['enter'] == 'dive':
            mix.add('fx', rise, s['start'] - 1.6, 0.16)
            mix.add('fx', impact(), s['start'], 0.55)
        elif s['enter'] == 'whip':
            mix.add('fx', sweep(0.75, False), s['start'] - 0.32, 0.17)
        if s['kind'] == 'title':
            mix.add('fx', rise, s['start'] - 1.2, 0.12)
            mix.add('fx', impact(), s['start'] + 0.45, 0.5)
        for c in s.get('clicks', []):
            mix.add('fx', click(), s['start'] + c * s['dur'], 0.30)
        for x in s.get('lifts', []):
            mix.add('fx', lift(), s['start'] + x['from'] * s['dur'] + 0.05, 0.055, 0.2)
        for item in (s, *s.get('panels', [])):
            for n, (f, name) in enumerate(item.get('states', [])[1:]):
                t = s['start'] + f * s['dur']
                if item.get('turn'):  # each turn of the screen is a step higher
                    mix.add('fx', pluck(FLIP[n % len(FLIP)], 1.2), t, 0.30, -0.2)
                    mix.add('fx', sweep(0.4, False), t - 0.18, 0.09)
                elif 'size' in tl['shots'][name]:  # a card prints a line
                    mix.add('fx', click(), t, 0.10, -0.4)
        for th in s.get('threads', []):
            for n in range(5):
                mix.add('fx', pluck(FLIP[n % len(FLIP)] + 12, 0.3), s['start'] + th['at'] * s['dur'] + 0.09 * n, 0.07, -0.6 + 0.3 * n)
        if 'mood' in s:
            mix.add('fx', impact(), s['start'] + s['mood']['at'] * s['dur'], 0.8)
        for item in s['titles']:
            if isinstance(item.get('at'), list):  # words that land one by one, each on a note of its own
                for n, at in enumerate(item['at']):
                    mix.add('fx', pluck(FLIP[n % len(FLIP)], 1.6) + 0.5 * pluck(FLIP[n % len(FLIP)] - 12, 1.6), s['start'] + at, 0.26)


def main():
    tl = json.load(open(sys.argv[1]))
    mix = Mix(tl['total'])
    voice = np.zeros(mix.n)
    for s in tl['scenes']:
        x, sr = sf.read(s['voice']['file'], dtype='float64', always_2d=True)
        x = x.mean(1)
        x = np.interp(np.arange(int(len(x) * SR / sr)) * sr / SR, np.arange(len(x)), x)
        i = int(s['voice']['at'] * SR)
        if i + len(x) > mix.n:
            raise SystemExit(f"the spoken line of scene \"{s['id']}\" runs past the end of the film")
        voice[i:i + len(x)] += x
    voice = shape(voice, 75, None)
    speaking = np.abs(voice) > 0.02
    voice *= 0.125 / np.sqrt((voice[speaking] ** 2).mean())

    score(mix, tl)
    effects(mix, tl)

    beat = int(60 / tl['bpm'] * SR)
    phase = (np.arange(mix.n) % beat) / beat
    driving = np.zeros(mix.n)
    driving[int(tl['scenes'][1]['start'] * SR): int(tl['scenes'][-1]['start'] * SR)] = 1
    pump = 1 - 0.45 * driving * np.exp(-phase * 5.5)
    arp = mix.get('arp')
    echo = np.zeros_like(arp)
    for n, g in ((1, 0.42), (2, 0.22), (3, 0.11)):
        d = int(n * beat * 0.75)
        echo[n % 2, d:] += arp[:, :-d].mean(0) * g
    music = room(mix.get('pad') * pump + (arp + echo) * (0.4 + 0.6 * pump), 2.4, 0.35) + mix.get('bass') * pump + mix.get('drums')

    # While a scene's mood holds, the band stops and only a low note is left.
    for s in tl['scenes']:
        if 'mood' in s:
            a, b = [s['start'] + s['mood'][k] * s['dur'] for k in ('at', 'until')]
            t = np.arange(mix.n) / SR
            held = np.clip((t - a) / 0.03, 0, 1) * np.clip((b - t) / 0.05, 0, 1)
            music = music * (1 - held) + 0.5 * held * (np.sin(2 * np.pi * hz(40) * t) + 0.4 * np.sin(2 * np.pi * hz(28) * t))

    # The score steps back while someone speaks.
    block = SR // 100
    level = np.abs(voice[: mix.n // block * block]).reshape(-1, block).max(1)
    env = np.convolve((level > 0.02).astype(float), np.ones(30) / 30, 'same')
    duck = 1 - 0.58 * np.interp(np.arange(mix.n), np.arange(len(env)) * block, np.clip(env * 1.6, 0, 1))
    out = music * 0.30 * duck + room(mix.get('fx'), 1.6, 0.25) * 0.62 * (0.35 + 0.65 * duck) + voice

    t = np.arange(mix.n) / SR
    out *= np.clip((tl['total'] - t) / 1.4, 0, 1) ** 1.3
    out *= min(1.0, 0.99 / np.abs(np.tanh(out)).max())
    sf.write(sys.argv[2], np.tanh(out).T, SR, subtype='PCM_24')


if __name__ == '__main__':
    main()
