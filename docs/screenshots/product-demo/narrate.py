#!/usr/bin/env python3
# Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
"""Speak the storyboard's lines with Kokoro-82M, on this machine, with no account or key.

    python -I narrate.py lines.json out-dir --shards <kokoro-q8-shards> --voices <voice-kokoro/voices>

`lines.json` is a list of sentences; the result is out-dir/line-<n>.wav, one per sentence.
"""
import argparse
import hashlib
import json
import os
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

MODEL_SHA256 = 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478'
PARTS = 6


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('lines')
    ap.add_argument('out')
    ap.add_argument('--shards', required=True)
    ap.add_argument('--voices', required=True)
    ap.add_argument('--voice', default='af_heart')
    ap.add_argument('--speed', type=float, default=1.08)
    a = ap.parse_args()

    model = b''.join(open(os.path.join(a.shards, f'kokoro-q8.part{i}.bin'), 'rb').read() for i in range(PARTS))
    if hashlib.sha256(model).hexdigest() != MODEL_SHA256:
        sys.exit('the joined Kokoro model does not match its pinned sha256')
    os.makedirs(a.out, exist_ok=True)
    model_file = os.path.join(a.out, 'kokoro.onnx')
    with open(model_file, 'wb') as fh:
        fh.write(model)
    style = np.fromfile(os.path.join(a.voices, f'{a.voice}.bin'), np.float32).reshape(-1, 1, 256)
    voices_file = os.path.join(a.out, 'voices.npz')
    np.savez(voices_file, **{a.voice: style})

    kokoro = Kokoro(model_file, voices_file)
    for i, line in enumerate(json.load(open(a.lines))):
        audio, rate = kokoro.create(line, voice=a.voice, speed=a.speed, lang='en-us')
        if len(audio) < rate * 0.5 or np.abs(audio).max() < 0.05:
            sys.exit(f'line {i} came out silent: {line}')
        sf.write(os.path.join(a.out, f'line-{i}.wav'), audio, rate)
    os.unlink(model_file)


if __name__ == '__main__':
    main()
