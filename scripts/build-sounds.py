#!/usr/bin/env python3
"""Build the recorded drum kits in public/sounds from their original sample libraries.

Usage: build-sounds.py <folder of sample libraries> [kit ...]

Needs numpy, scipy and ffmpeg with libmp3lame. This is not part of the app build: the kits it
makes are committed, and their sources and licences are listed in public/sounds/CREDITS.md.

Each sound is a set of strokes at different strengths. A stroke is mixed from the library's
microphones, cut to start on its attack, filtered, faded and levelled, then the strokes of one
instrument are joined into a single MP3. The manifest says where each stroke is and how loud it
measures, so the player can move smoothly from a whisper to a full stroke.
"""
import concurrent.futures as cf
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import signal

RATE = 44100
OUT = Path(__file__).resolve().parent.parent / 'public' / 'sounds'
MANIFEST = Path(__file__).resolve().parent.parent / 'src' / 'lib' / 'playback' / 'recorded.json'
# A click at a known time in every file. Decoders start an MP3 a few milliseconds early or late,
# so the player finds the click and measures from it.
SYNC = 0.1
GAP = 0.07
START = 0.3


def db(x):
    return 10 ** (x / 20)


def load(path):
    raw = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', str(path), '-f', 'f32le', '-ar', str(RATE), '-'],
        capture_output=True,
        check=True,
    ).stdout
    probe = subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', str(path)],
        capture_output=True,
        check=True,
        text=True,
    ).stdout
    x = np.frombuffer(raw, np.float32).reshape(-1, int(probe.strip().strip(',')))
    return x.astype(np.float64)


def k_weight(x):
    """The loudness filter of ITU-R BS.1770, which hears much as we do."""
    k = np.tan(np.pi * 1681.974450955533 / RATE)
    q, high = 0.7071752369554196, 10 ** (3.999843853973347 / 20)
    band = high**0.4996667741545416
    a0 = 1 + k / q + k * k
    b = [(high + band * k / q + k * k) / a0, 2 * (k * k - high) / a0, (high - band * k / q + k * k) / a0]
    y = signal.lfilter(b, [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], x, axis=0)
    k, q = np.tan(np.pi * 38.13547087602444 / RATE), 0.5003270373238773
    a0 = 1 + k / q + k * k
    return signal.lfilter([1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], y, axis=0)


def loudness(x, window=0.2):
    """The loudest fifth of a second, in decibels."""
    energy = np.sum(k_weight(x) ** 2, axis=1) * (2 / x.shape[1])
    n = int(window * RATE)
    total = np.cumsum(np.concatenate([[0], energy, np.zeros(n)]))
    return 10 * np.log10(np.max(total[n:] - total[:-n]) / n + 1e-12)


def trim(x, seconds, attack_db=-26):
    """Start one millisecond before the attack and fade out by `seconds`, or once it is silent."""
    level = np.max(np.abs(x), axis=1)
    first = int(np.argmax(level > level.max() * db(attack_db)))
    pre = int(0.001 * RATE)
    x = x[max(0, first - pre) :]
    if first < pre:
        x = np.concatenate([np.zeros((pre - first, x.shape[1])), x])
    smooth = np.sqrt(np.convolve(np.sum(x**2, axis=1), np.ones(882) / 882, 'same'))
    alive = np.nonzero(smooth > smooth.max() * db(-58))[0]
    end = min(int(seconds * RATE), int(alive[-1]) + 882, len(x))
    x = x[:end].copy()
    fade = int(end * 0.45)
    x[-fade:] *= (np.cos(np.linspace(0, np.pi, fade)) * 0.5 + 0.5)[:, None] ** 1.4
    x[: pre // 2] *= np.linspace(0, 1, pre // 2)[:, None]
    return x


def shift_pitch(x, ratio):
    """Retune by resampling, as a drummer would by turning the lugs."""
    if abs(ratio - 1) < 1e-3:
        return x
    n = int(len(x) / ratio)
    at = np.arange(n) * ratio
    return np.stack([np.interp(at, np.arange(len(x)), c) for c in x.T], axis=1)


class Sound:
    """Where a sound comes from. `strokes` maps a name for each stroke to its microphones, each a
    path with a level in decibels and a pan from -1 to 1 (None keeps a stereo pair)."""

    def __init__(self, strokes, seconds, strengths, takes, low=30, high=None, mono=False, pitch=1.0,
                 shape=40, tilt=None, attack=-26):
        self.__dict__.update(locals())

    def mixed(self, key):
        out = None
        for path, gain, pan in self.strokes[key]:
            x = load(path) * db(gain)
            if x.shape[1] == 1:
                angle = ((pan or 0) + 1) * np.pi / 4
                x = np.concatenate([x * np.cos(angle), x * np.sin(angle)], axis=1) * np.sqrt(2)
            elif pan is not None:
                x = x * np.array([min(1, 1 - pan), min(1, 1 + pan)])
            if out is None:
                out = x
            else:
                n = max(len(out), len(x))
                out = np.pad(out, ((0, n - len(out)), (0, 0))) + np.pad(x, ((0, n - len(x)), (0, 0)))
        if self.mono:
            out = out.mean(axis=1, keepdims=True)
        out = signal.sosfilt(signal.butter(2, self.low, 'hp', fs=RATE, output='sos'), out, axis=0)
        if self.high:
            out = signal.sosfilt(signal.butter(1, self.high, 'lp', fs=RATE, output='sos'), out, axis=0)
        if self.tilt:
            # A gentle shelf: brighten or darken above a corner frequency.
            corner, gain = self.tilt
            top = signal.sosfilt(signal.butter(1, corner, 'hp', fs=RATE, output='sos'), out, axis=0)
            out = out + top * (db(gain) - 1)
        return trim(shift_pitch(out, self.pitch), self.seconds, self.attack)

    def choose(self):
        """Strokes nearest the strengths asked for, never the same recording twice."""
        with cf.ThreadPoolExecutor(3) as pool:
            pool_strokes = list(pool.map(lambda key: (key, self.mixed(key)), sorted(self.strokes)))
        levels = {key: loudness(x) for key, x in pool_strokes}
        audio = dict(pool_strokes)
        top = np.quantile(list(levels.values()), 0.97)
        strength = {key: min(1.0, 10 ** ((v - top) / self.shape)) for key, v in levels.items()}
        left, chosen = set(audio), []
        for want in self.strengths:
            near = sorted(left, key=lambda key: abs(strength[key] - want))[: self.takes]
            left -= set(near)
            chosen += [(strength[key], key, audio[key]) for key in near]
        return sorted(chosen, key=lambda c: c[0])


def build(kit, sounds, quality=4):
    """Write one MP3 for each file name and return the manifest's part for this kit."""
    folder = OUT / kit
    folder.mkdir(parents=True, exist_ok=True)
    files = {}
    for (file, name), sound in sounds.items():
        files.setdefault(file, []).append((name, sound))
    result = {}
    for file, entries in files.items():
        stereo = any(not s.mono for _, s in entries)
        width = 2 if stereo else 1
        tape = [np.zeros((int(START * RATE), width))]
        tape[0][int(SYNC * RATE)] = 0.7
        at = int(START * RATE)
        for name, sound in entries:
            strokes = []
            for strength, key, x in sound.choose():
                if x.shape[1] < width:
                    x = np.repeat(x, width, axis=1)
                peak = np.abs(x).max()
                x = x * (0.8 / peak)
                strokes.append([round(at / RATE, 5), round(len(x) / RATE, 3), round(strength, 3),
                                round(loudness(x), 2)])
                gap = np.zeros((int(GAP * RATE), width))
                tape += [x, gap]
                at += len(x) + len(gap)
            result[name] = {'file': f'{kit}/{file}', 'strokes': strokes}
            print(f'  {kit}/{file} {name}: {len(strokes)} strokes,',
                  f'strengths {strokes[0][2]}–{strokes[-1][2]}, {sum(s[1] for s in strokes):.1f}s', flush=True)
        whole = np.concatenate(tape).astype(np.float32)
        path = folder / f'{file}.mp3'
        subprocess.run(
            ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', str(width), '-i', '-',
             '-c:a', 'libmp3lame', '-q:a', str(quality), '-map_metadata', '-1', '-id3v2_version', '0', str(path)],
            input=whole.tobytes(),
            check=True,
        )
        print(f'  {path.name}: {len(whole) / RATE:.0f}s, {path.stat().st_size / 1e6:.2f} MB', flush=True)
    return result


# ── The libraries ─────────────────────────────────────────────────────


def by_stroke(root, mics, match=''):
    """Strokes whose files share a name in one folder for each microphone."""
    strokes = {}
    for folder, gain, pan in mics:
        for path in sorted((root / folder).iterdir()):
            if re.search(match, path.name):
                strokes.setdefault(path.name, []).append((path, gain, pan))
    return {k: v for k, v in strokes.items() if len(v) == len(mics)}


def big_rusty(source):
    root = source / 'karoryfer.big-rusty-drums' / 'Samples'

    def pair(folder, close, over, pan=0, match=''):
        return by_stroke(root / folder, [('cl', close, pan), ('oh', over, None)], match)

    def tom(size, pan, **kw):
        return Sound(pair(f'tom_{size}/center', -2, 0, pan), low=45, seconds=1.7,
                     strengths=[0.25, 0.5, 0.75, 1], takes=2, **kw)

    drum = [0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1]
    snare = lambda folder: by_stroke(root / 'snare_14' / folder, [('top', 2, 0), ('btm', -5, 0), ('oh', 0, None)])
    hat = lambda folder: pair(f'hihat_14/{folder}', -2, 0, -0.35)
    return {
        ('kick', 'kick:hit'): Sound(
            by_stroke(root / 'kick_24' / 'kick', [('kick', 0, 0), ('oh', -3, 0)]), 0.8, drum, 2, low=28, mono=True),
        ('snare', 'snare:hit'): Sound(snare('center'), 0.7, drum, 3, low=70),
        ('snare', 'snare:rimshot'): Sound(snare('rimshot'), 0.7, [0.45, 0.95], 3, low=70),
        ('snare', 'snare:cross'): Sound(snare('sidestick'), 0.45, [0.4, 0.95], 3, low=120),
        ('hat', 'hat:hit'): Sound(hat('tc'), 0.35, [0.15, 0.35, 0.55, 0.75, 1], 4, low=250, shape=26),
        ('hat', 'hat:half'): Sound(hat('ho'), 1.1, [0.3, 0.65, 1], 3, low=250, shape=26),
        ('hat', 'hat:open'): Sound(hat('open'), 2.6, [0.3, 0.65, 1], 2, low=220, shape=26),
        ('hat', 'hat:pedal'): Sound(hat('chik'), 0.35, [0.4, 0.9], 3, low=200, shape=26),
        ('hat', 'hat:foot'): Sound(hat('footspl'), 2.0, [0.7], 2, low=200, shape=26),
        ('toms', 'high:hit'): tom(14, -0.25),
        ('toms', 'mid:hit'): tom(15, 0.05),
        ('toms', 'floor:hit'): tom(18, 0.35),
        ('toms', 'floor2:hit'): tom(22, 0.45),
        ('ride', 'ride:hit'): Sound(pair('ride_22/rd', -3, 0, 0.35), 2.8, [0.2, 0.4, 0.65, 0.95], 3, low=180, shape=26),
        ('ride', 'ride:bell'): Sound(pair('ride_22/bl', -3, 0, 0.35), 2.2, [0.4, 0.9], 3, low=180, shape=26),
        ('crash', 'crash:hit'): Sound(pair('crash_17/cr', -4, 0, -0.3), 4.6, [0.25, 0.6, 1], 2, low=120, shape=24),
        ('crash', 'crash2:hit'): Sound(pair('crash_sizzle_17/cr', -6, 0, 0.3), 4.2, [0.25, 0.6, 1], 2, low=120, shape=24),
        ('china', 'china:hit'): Sound(pair('china_18/cn', -5, 0, 0.5), 3.2, [0.35, 0.95], 2, low=140, shape=24),
        ('mallet', 'crash:mallet'): Sound(pair('crash_17/mallet', -6, 0, -0.2), 4.2, [0.25, 0.5, 1], 3, low=70, shape=24, attack=-18),
    }


KITS = {'vintage': big_rusty}

if __name__ == '__main__':
    source = Path(sys.argv[1])
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    for kit in sys.argv[2:] or KITS:
        print(kit, flush=True)
        manifest[kit] = build(kit, KITS[kit](source))
        MANIFEST.write_text(json.dumps(manifest, separators=(',', ':'), ensure_ascii=False) + '\n')
