#!/usr/bin/env python3
# Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
"""Speak the narration, Chinese or English, with Qwen3-TTS, on this machine, with no account or key.

    python -I narrate-qwen.py shorts.json out-dir --model <model dir> [--lang en] [--voice aiden]
        [--only lead-form | --only lead-form-2] [--seed 7]

The lines are what each scene of the short films says, or of platform.json; the result is out-dir/<film>-<n>.wav,
one per line, for `render-product-demo.mjs --voice out-dir`: 24 kHz mono, trimmed, and all at one level.
A CPU is enough, at two to three seconds of work for a second of speech. When a line comes out badly, take
that line again with another seed. The same seed, versions, thread count and kind of CPU give the same take.
"""
import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

# Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice at 0c0e3051f131929182e2c023b9537f8b1c68adfe
MODEL_SHA256 = '38b1d5971bdbd982b561cccec982669a53b0537c3cf5e9bd4778ed07bb2f5137'
LANGUAGES = {  # `say` maps what the captions write to what the voice reads
    'zh': {
        'name': 'Chinese',
        'voice': 'uncle_fu',
        'style': '用产品介绍的语气，清楚、自然、不夸张，语速适中。',
        'say': {
            'ObjectOS': 'Object O S',
            '赢单': '迎单',  # the same sound; the model misreads 赢, as 赔 or 负
        },
    },
    'en': {
        'name': 'English',
        'voice': 'aiden',
        'style': 'Speak like a product introduction: clear, natural and not exaggerated, at a moderate pace.',
        'say': {'ObjectOS': 'Object O S', 'HotCRM': 'Hot C R M'},
    },
}
PAD = 0.06  # seconds kept before the first sound and after the last
LEVEL, CEILING = 0.1, 0.89  # RMS while speaking, and the highest peak, as shares of full scale


def sha256(path):
    with open(path, 'rb') as fh:
        return hashlib.file_digest(fh, 'sha256').hexdigest()


def loudness(x, rate):
    """RMS of each 20 ms block."""
    n = rate // 50
    return np.sqrt((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(1)), n


def finish(x, rate):
    """Trim the silence at both ends and bring the line to the common level."""
    rms, n = loudness(x, rate)
    heard = np.flatnonzero(rms > rms.max() * 0.012)
    pad = int(PAD * rate)
    x = x[max(0, heard[0] * n - pad): (heard[-1] + 1) * n + pad].copy()
    fade = np.linspace(0, 1, pad // 4)
    x[: len(fade)] *= fade
    x[-len(fade):] *= fade[::-1]
    rms, _ = loudness(x, rate)
    x *= LEVEL / np.sqrt((rms[rms > rms.max() * 0.1] ** 2).mean())
    return x * min(1, CEILING / np.abs(x).max())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('storyboard')
    ap.add_argument('out')
    ap.add_argument('--model', required=True)
    ap.add_argument('--lang', choices=LANGUAGES, default='zh')
    ap.add_argument('--voice', help="uncle_fu, serena or vivian for Mandarin; aiden or ryan for English; the language's own by default")
    ap.add_argument('--only', action='append', help='only this film, or this line, such as lead-form-2; may be repeated')
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--threads', type=int, default=4, help='another count gives other takes')
    a = ap.parse_args()
    lang = LANGUAGES[a.lang]

    if sha256(os.path.join(a.model, 'model.safetensors')) != MODEL_SHA256:
        sys.exit('the Qwen3-TTS model does not match its pinned sha256')
    board = json.load(open(a.storyboard, encoding='utf-8'))
    stories = board.get('films') or {Path(a.storyboard).stem: board}
    films = {film: [scene['text'][a.lang]['say'] for scene in story['scenes']] for film, story in stories.items()}
    lines = [(film, f'{film}-{i}', line) for film in films for i, line in enumerate(films[film])]
    unknown = set(a.only or ()) - {name for film, take, _ in lines for name in (film, take)}
    if unknown:
        sys.exit(f'not in {a.storyboard}: {", ".join(sorted(unknown))}')
    os.makedirs(a.out, exist_ok=True)
    torch.set_num_threads(a.threads)
    tts = Qwen3TTSModel.from_pretrained(a.model, device_map='cpu', dtype=torch.bfloat16)

    for film, take, line in lines:
        if not a.only or film in a.only or take in a.only:
            text = line
            for written, spoken in lang['say'].items():
                text = text.replace(written, spoken)
            torch.manual_seed(a.seed)
            start = time.time()
            limit = 20 + (4 if a.lang == 'zh' else 2) * len(text)  # in tokens of 0.08 s; a line takes about 3 for a Chinese character, 1 for a letter
            (audio,), rate = tts.generate_custom_voice(
                text=text, language=lang['name'], speaker=a.voice or lang['voice'], instruct=lang['style'], max_new_tokens=limit)
            audio = np.asarray(audio, dtype=np.float64)
            if len(audio) / rate > (limit - 4) * 0.08:
                sys.exit(f'{take} ran on without an end; take it with another --seed: {line}')
            if len(audio) < rate * 0.5 or np.abs(audio).max() < 0.05:
                sys.exit(f'{take} came out silent: {line}')
            audio = finish(audio, rate)
            sf.write(os.path.join(a.out, f'{take}.wav'), audio, rate, subtype='PCM_16')
            print(f'{take}  {len(audio) / rate:5.2f} s, made in {time.time() - start:5.1f} s  {line}', flush=True)


if __name__ == '__main__':
    main()
