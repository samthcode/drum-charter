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
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage, signal

RATE = 44100
OUT = Path(__file__).resolve().parent.parent / 'public' / 'sounds'
MANIFEST = Path(__file__).resolve().parent.parent / 'src' / 'lib' / 'playback' / 'recorded.json'
# A click at a known time in every file. Decoders start an MP3 a few milliseconds early or late,
# so the player finds the click and measures from it.
SYNC = 0.1
GAP = 0.07
# How long the start of a recording that was cut off takes to rise.
LEAD_IN = 0.002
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


def lead_in(x):
    """Draw the start a recording lacks. DrumGizmo's begin once the drum passes a set level, so a soft
    stroke starts partway up its first wave. That jump from silence would be a loud click. `trim`
    takes this off again where there was nothing to mend."""
    rise = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, int(LEAD_IN * RATE), endpoint=False))
    # The first two samples are the edge of the cut.
    return np.concatenate([rise[:, None] * x[2], x[2:]])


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


def first_arrival(x, below=-26):
    level = np.max(np.abs(x), axis=1)
    return int(np.argmax(level > level.max() * db(below)))


METAL = ('hat', 'ride', 'crash', 'crash2', 'china', 'splash')


def tame(x, over=5):
    """Hold the tick of the stick to a few decibels above the cymbal it strikes. A close microphone
    catches a spike that lasts a tenth of a millisecond and would sound like a click."""
    level = np.max(np.abs(x), axis=1)
    ceiling = level[int(0.005 * RATE) : int(0.08 * RATE)].max() * db(over)
    gain = np.minimum(1, ceiling / np.maximum(level, 1e-9))
    n = int(0.0008 * RATE) | 1
    gain = ndimage.uniform_filter1d(ndimage.minimum_filter1d(gain, 2 * n + 1), n)
    return x * gain[:, None]


def add(a, b):
    n = max(len(a), len(b))
    return np.pad(a, ((0, n - len(a)), (0, 0))) + np.pad(b, ((0, n - len(b)), (0, 0)))


class Sound:
    """Where a sound comes from. `strokes` maps a name for each stroke to its microphones: a path,
    a group and a pan from -1 to 1 (None keeps a stereo pair). `mix` gives each group's loudness
    beside the first one's. Groups are lined up with the first, and turned over where they would
    cancel it, except 'room', whose lateness is what makes it a room."""

    def __init__(self, strokes, seconds, strengths, takes, mix=None, low=30, high=None, mono=False,
                 pitch=1.0, shape=40, tilt=None, attack=-26, soften=0, layer=None, floor=-50):
        self.__dict__.update({k: v for k, v in locals().items() if k != 'self'})
        self.mix = mix or {}
        self.setup = None

    def groups(self, key):
        found = {}
        for path, group, pan in self.strokes[key]:
            x = load(path)
            if x.shape[1] == 1:
                angle = ((pan or 0) + 1) * np.pi / 4
                x = np.concatenate([x * np.cos(angle), x * np.sin(angle)], axis=1) * np.sqrt(2)
            elif pan is not None:
                x = x * np.array([min(1, 1 - pan), min(1, 1 + pan)])
            found[group] = add(found[group], x) if group in found else x
        return found

    def calibrate(self):
        """Work out each group's gain, delay and polarity from the loudest strokes."""
        first = lambda key: loudness(load(self.strokes[key][0][0]))
        with cf.ThreadPoolExecutor(4) as pool:
            level = dict(zip(self.strokes, pool.map(first, self.strokes)))
        top = max(level.values())
        self.strokes = {k: v for k, v in self.strokes.items() if level[k] > top + self.floor}
        seen = {}
        for key in sorted(self.strokes, key=lambda k: -level[k])[:4]:
            groups = self.groups(key)
            main = next(iter(groups))
            ref = groups[main]
            band = signal.butter(2, [60, 1200], 'bp', fs=RATE, output='sos')
            body = lambda x: signal.sosfilt(band, x.mean(axis=1))[: int(0.12 * RATE)]
            for group, x in groups.items():
                gain = 0 if group == main else self.mix.get(group, 0) + loudness(ref) - loudness(x)
                late, sign = 0, 1
                if group not in (main, 'room'):
                    late = int(np.clip(first_arrival(x) - first_arrival(ref), 0, 0.012 * RATE))
                    a, b = body(ref), body(x[late:])
                    n, reach = min(len(a), len(b)), int(0.0007 * RATE)
                    near = signal.correlate(b[:n], a[:n])[n - 1 - reach : n + reach]
                    sign = np.sign(near[np.argmax(np.abs(near))])
                seen.setdefault(group, []).append((gain, late, sign))
        self.setup = {g: (float(np.median([v[0] for v in vs])), int(np.median([v[1] for v in vs])),
                          1 if sum(v[2] for v in vs) >= 0 else -1) for g, vs in seen.items()}

    def mixed(self, key):
        out = np.zeros((1, 2))
        for group, x in self.groups(key).items():
            gain, late, sign = self.setup[group]
            out = add(out, x[late:] * db(gain) * sign)
        out = lead_in(out)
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
        out = trim(shift_pitch(out, self.pitch), self.seconds, self.attack)
        if self.soften:
            # Round the stick away, for metal that is opened or rubbed rather than struck.
            n = int(self.soften * RATE)
            out[:n] *= (np.sin(np.linspace(0, np.pi / 2, n)) ** 2)[:, None]
        return out

    def choose(self):
        """Strokes nearest the strengths asked for, never the same recording twice."""
        self.calibrate()
        with cf.ThreadPoolExecutor(3) as pool:
            pool_strokes = list(pool.map(lambda key: (key, self.mixed(key)), sorted(self.strokes, key=str)))
        levels = {key: loudness(x) for key, x in pool_strokes}
        audio = dict(pool_strokes)
        top = np.quantile(list(levels.values()), 0.97)
        strength = {key: min(1.0, 10 ** ((v - top) / self.shape)) for key, v in levels.items()}
        left, chosen = set(audio), []
        for want in self.strengths:
            near = sorted(left, key=lambda key: abs(strength[key] - want))[: self.takes]
            left -= set(near)
            chosen += [(strength[key], key, audio[key]) for key in near]
        chosen.sort(key=lambda c: c[0])
        if self.layer:
            # A second sound struck at the same moment, such as the rim under a rimshot.
            other, under = self.layer
            for i, (_, _, extra) in enumerate(other.choose()[-len(chosen):]):
                s, key, x = chosen[i]
                chosen[i] = (s, key, add(x, extra * db(loudness(x) - loudness(extra) + under)))
        return chosen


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
                if name.split(':')[0] in METAL:
                    x = tame(x)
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

DRUM = [0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1]
TOM = [0.25, 0.5, 0.75, 1]
HAT = [0.12, 0.3, 0.5, 0.75, 1]
WASH = [0.25, 0.6, 1]


def drum_gizmo(root):
    """DrumGizmo libraries number each stroke of an instrument and name its microphones."""

    def strokes(inst, close=(), pan=0, over=True, room=False, keep=lambda n: True):
        mics = [(m, 'close' if i == 0 else 'under', pan) for i, m in enumerate(close)]
        mics += [('OHL', 'over', -0.9), ('OHR', 'over', 0.9)] if over else []
        mics += [('AmbL', 'room', -1), ('AmbR', 'room', 1)] if room else []
        numbers = sorted({int(p.name.split('-')[0]) for p in (root / inst).iterdir()})
        return {n: [(root / inst / f'{n}-{inst}-{mic}.flac', group, p) for mic, group, p in mics]
                for n in numbers if keep(n)}

    return strokes


def karoryfer(root):
    def strokes(folder, mics, match=''):
        """Strokes whose files share a name in one folder for each microphone."""
        found = {}
        for mic, group, pan in mics:
            for path in sorted((root / folder / mic).iterdir()):
                if re.search(match, path.name):
                    found.setdefault(path.name, []).append((path, group, pan))
        return {k: v for k, v in found.items() if len(v) == len(mics)}

    return strokes


def studio(source):
    """DRSKit by DRSDrums, with a china from the MuldjordKit."""
    drs = drum_gizmo(source / 'DrumGizmo.DRSKit' / 'DrumGizmo' / 'DRSKit' / 'Samples')
    heavy = drum_gizmo(source / 'DrumGizmo.MuldjordKit' / 'DrumGizmo' / 'MuldjordKit' / 'Samples')
    hat = lambda inst, **kw: drs(inst, ['Hihat'], pan=-0.35, **kw)
    rim = lambda: drs('Snare_rim', ['Snare_top', 'Snare_bottom'])

    def tom(inst, pan, pitch=1.0):
        return Sound(drs(inst, [inst], pan=pan, room=True), 1.9, TOM, 2, low=45, pitch=pitch,
                     mix={'over': -4, 'room': -11})

    snare = lambda: drs('Snare', ['Snare_top', 'Snare_bottom'], room=True)
    snare_mix = {'under': -9, 'over': -3, 'room': -11}
    return {
        ('kick', 'kick:hit'): Sound(drs('Kdrum_with_contact', ['Kdrum_front', 'Kdrum_back'], room=True), 0.7,
                                    DRUM, 2, low=28, mono=True, mix={'under': -5, 'over': -14, 'room': -13}),
        ('snare', 'snare:hit'): Sound(snare(), 0.75, DRUM, 3, low=70, mix=snare_mix),
        ('snare', 'snare:rimshot'): Sound(snare(), 0.75, [0.72, 1], 3, low=90, mix=snare_mix, tilt=(900, 3),
                                          layer=(Sound(rim(), 0.35, [1], 6, low=300), -5)),
        ('snare', 'snare:cross'): Sound(rim(), 0.35, [0.35, 0.95], 3, low=120, mix={'under': -9, 'over': -4}),
        ('hat', 'hat:hit'): Sound(hat('Hihat_closed') | {f's{k}': v for k, v in hat('Hihat_closed_shank').items() if k > 6},
                                  0.42, HAT, 4, low=250, shape=26, mix={'over': -1}),
        ('hat', 'hat:half'): Sound(hat('Hihat_semi_open'), 1.4, WASH, 3, low=230, shape=26, mix={'over': -1}),
        ('hat', 'hat:open'): Sound(hat('Hihat_open'), 2.8, WASH, 2, low=220, shape=26, mix={'over': -1}),
        ('hat', 'hat:pedal'): Sound(hat('Hihat_foot'), 0.25, [0.5, 1], 3, low=200, shape=26, mix={'over': -4}),
        ('hat', 'hat:foot'): Sound(hat('Hihat_open', keep=lambda n: 3 <= n <= 6), 1.8, [0.7], 2, low=250,
                                   shape=26, soften=0.012, mix={'over': 1}),
        ('toms', 'high:hit'): tom('Tom1', -0.25),
        ('toms', 'mid:hit'): tom('Tom1', 0.05, 0.82),
        ('toms', 'floor:hit'): tom('Tom2', 0.3),
        ('toms', 'floor2:hit'): tom('Tom3', 0.45),
        ('ride', 'ride:hit'): Sound(drs('Ride_tip', ['Ride'], pan=0.35), 3.0, [0.2, 0.45, 0.7, 1], 2, low=170,
                                    shape=26, mix={'over': 0}),
        ('ride', 'ride:bell'): Sound(drs('Ride_shank_bell', ['Ride'], pan=0.35), 2.6, [0.4, 0.9], 3, low=170,
                                     shape=26, mix={'over': -1}),
        ('crash', 'crash:hit'): Sound(drs('Crash_left_shank', room=True), 4.2, WASH, 2, low=130, shape=24,
                                      mix={'room': -10}),
        ('crash', 'crash2:hit'): Sound(drs('Crash_right_shank', room=True), 4.6, WASH, 2, low=120, shape=24,
                                       mix={'room': -10}),
        ('china', 'china:hit'): Sound(heavy('China', room=True), 3.0, [0.4, 0.95], 2, low=150, shape=24,
                                      mix={'room': -10}),
        ('splash', 'splash:hit'): Sound(drs('Crash_left_shank'), 1.5, [0.45, 0.95], 2, low=350, shape=24, pitch=1.6),
    }


def heavy(source):
    """The MuldjordKit, with a hi-hat pedal and cross-stick from DRSKit."""
    kit = drum_gizmo(source / 'DrumGizmo.MuldjordKit' / 'DrumGizmo' / 'MuldjordKit' / 'Samples')
    drs = drum_gizmo(source / 'DrumGizmo.DRSKit' / 'DrumGizmo' / 'DRSKit' / 'Samples')
    hat = lambda inst, **kw: kit(inst, ['Hihat'], pan=-0.35, **kw)
    snare = lambda: kit('Snare', ['Snare_top', 'Snare_bottom'], room=True)
    snare_mix = {'under': -8, 'over': -8, 'room': -8}
    tom = lambda inst, pan, pitch=1.0: Sound(kit(inst, [inst], pan=pan, room=True), 1.9, TOM, 2, low=45,
                                             pitch=pitch, mix={'over': -8, 'room': -8})
    kick = lambda inst: Sound(kit(inst, [inst], over=False, room=True), 0.6, DRUM, 2, low=28, mono=True,
                              mix={'room': -10})
    ride = lambda inst, mic, strengths, takes, seconds: Sound(
        kit(inst, [mic], pan=0.35), seconds, strengths, takes, low=170, shape=26, mix={'over': -1})
    return {
        ('kick', 'kick:hit'): kick('KdrumR'),
        ('kick', 'kick2:hit'): kick('KdrumL'),
        ('snare', 'snare:hit'): Sound(snare(), 0.8, DRUM, 3, low=70, mix=snare_mix),
        ('snare', 'snare:rimshot'): Sound(snare(), 0.8, [0.75, 1], 3, low=90, mix=snare_mix, tilt=(900, 3), layer=(
            Sound(drs('Snare_rim', ['Snare_top', 'Snare_bottom']), 0.35, [1], 6, low=300), -5)),
        ('snare', 'snare:cross'): Sound(drs('Snare_rim', ['Snare_top', 'Snare_bottom']), 0.35, [0.35, 0.95], 3,
                                        low=120, mix={'under': -9, 'over': -4}),
        ('hat', 'hat:hit'): Sound(hat('HihatClosed'), 0.4, HAT, 4, low=250, shape=26, mix={'over': -1}),
        ('hat', 'hat:half'): Sound(hat('HihatOpen'), 0.75, WASH, 3, low=230, shape=26, mix={'over': -1}),
        ('hat', 'hat:open'): Sound(hat('HihatOpen'), 1.4, WASH, 3, low=220, shape=26, mix={'over': 0}),
        ('hat', 'hat:pedal'): Sound(drs('Hihat_foot', ['Hihat'], pan=-0.35), 0.25, [0.5, 1], 3, low=200, shape=26,
                                    pitch=0.95, mix={'over': -4}),
        ('hat', 'hat:foot'): Sound(hat('HihatOpen', keep=lambda n: 3 <= n <= 7), 1.4, [0.7], 2, low=250,
                                   shape=26, soften=0.012, mix={'over': 1}),
        ('toms', 'high:hit'): tom('Tom1', -0.3),
        ('toms', 'mid:hit'): tom('Tom2', 0),
        ('toms', 'floor:hit'): tom('Tom3', 0.3, 0.9),
        ('toms', 'floor2:hit'): tom('Tom4', 0.45),
        ('ride', 'ride:hit'): ride('RideR', 'RideR', [0.2, 0.45, 0.7, 1], 2, 3.0),
        ('ride', 'ride:bell'): ride('RideRBell', 'RideR', [0.4, 0.95], 3, 2.6),
        ('crash', 'crash:hit'): Sound(kit('CrashL', room=True), 4.2, WASH, 2, low=130, shape=24, mix={'room': -6}),
        ('crash', 'crash2:hit'): Sound(kit('CrashR', room=True), 4.2, WASH, 2, low=130, shape=24, mix={'room': -6}),
        ('china', 'china:hit'): Sound(kit('China', room=True), 3.0, [0.4, 0.95], 2, low=150, shape=24,
                                      mix={'room': -6}),
        ('splash', 'splash:hit'): Sound(kit('CrashR'), 1.4, [0.45, 0.95], 2, low=350, shape=24, pitch=1.62),
    }


def jazz(source):
    """Virtuosity Drums: a small jazz kit heard mostly from above."""
    root = source / 'virtuosity_drums' / 'Samples'

    def mics(folder, match, *names):
        found = {}
        for name, group in names:
            for path in sorted((root / name / folder).iterdir()):
                stroke = path.name[len(name) + 1 :]
                if re.match(match, stroke):
                    found.setdefault(stroke, []).append((path, group, None))
        return {k: v for k, v in found.items() if len(v) == len(names)}

    above = [('oh', 'over'), ('mid', 'mid')]
    snare = lambda art: mics('snare', f'snare_{art}_', *above, ('snaremic', 'close'))
    snare_mix = {'mid': -5, 'close': -1}
    hat = lambda art: mics('hh', f'hh_{art}_', *above)

    def tom(folder, pitch=1.0):
        return Sound(mics(folder, f'{folder}_center', *above), 1.8, TOM, 2, low=45, pitch=pitch, mix={'mid': -1})

    cymbal = lambda folder, art, seconds, strengths, takes, **kw: Sound(
        mics(folder, f'{folder}_{art}_', *above), seconds, strengths, takes, mix={'mid': -5}, **kw)
    return {
        ('kick', 'kick:hit'): Sound(mics('kick', 'kick_snon', ('kickmic', 'close'), ('oh', 'over'), ('mid', 'mid')),
                                    0.9, DRUM, 2, low=28, mono=True, mix={'over': -7, 'mid': -8}),
        ('snare', 'snare:hit'): Sound(snare('center'), 0.75, DRUM, 3, low=70, mix=snare_mix),
        ('snare', 'snare:rimshot'): Sound(snare('rimshot'), 0.75, [0.45, 0.95], 3, low=70, mix=snare_mix),
        ('snare', 'snare:cross'): Sound(snare('crossstick'), 0.4, [0.4, 0.95], 3, low=120, mix=snare_mix),
        ('snare', 'snare:buzz'): Sound(snare('buzz'), 1.0, [0.25, 0.55, 0.9], 2, low=70, mix=snare_mix),
        ('hat', 'hat:hit'): Sound(hat('closed'), 0.45, HAT, 3, low=230, shape=26, mix={'mid': -4}),
        ('hat', 'hat:half'): Sound(hat('half'), 1.4, WASH, 3, low=210, shape=26, mix={'mid': -4}),
        ('hat', 'hat:open'): Sound(hat('open'), 2.8, WASH, 2, low=200, shape=26, mix={'mid': -4}),
        ('hat', 'hat:pedal'): Sound(hat('pedal'), 0.4, [0.45, 0.95], 3, low=200, shape=26, mix={'mid': -4}, attack=-14),
        ('hat', 'hat:foot'): Sound(hat('splash'), 2.0, [0.8], 3, low=210, shape=26, mix={'mid': -4}),
        ('toms', 'high:hit'): tom('htom'),
        ('toms', 'mid:hit'): tom('htom', 0.8),
        ('toms', 'floor:hit'): tom('ltom'),
        ('toms', 'floor2:hit'): tom('ltom', 0.82),
        ('ride', 'ride:hit'): cymbal('ride', 'ride', 3.4, [0.3, 0.6, 1], 4, low=150, shape=26),
        ('ride', 'ride:bell'): cymbal('ride', 'bell', 2.6, [0.4, 0.9], 3, low=150, shape=26),
        ('crash', 'crash:hit'): cymbal('crash', 'crash', 4.8, WASH, 2, low=110, shape=24),
        ('crash', 'crash2:hit'): cymbal('crash', 'sizzle', 4.8, WASH, 2, low=110, shape=24),
        ('splash', 'splash:hit'): cymbal('crash', 'crash', 1.6, [0.4, 0.9], 2, low=330, shape=24, pitch=1.75),
    }


def vintage(source):
    """Big Rusty Drums: a large, old kit with a deep kick."""
    kit = karoryfer(source / 'karoryfer.big-rusty-drums' / 'Samples')
    snare = lambda art: kit(f'snare_14/{art}', [('top', 'close', 0), ('btm', 'under', 0), ('oh', 'over', None)])
    pair = lambda folder, pan: kit(folder, [('cl', 'close', pan), ('oh', 'over', None)])
    snare_mix = {'under': -8, 'over': -3}

    def hat(art, seconds, strengths, takes, **kw):
        return Sound(pair(f'hihat_14/{art}', -0.35), seconds, strengths, takes, shape=26, mix={'over': 0}, **kw)

    tom = lambda size, pan, pitch: Sound(pair(f'tom_{size}/center', pan), 1.7, TOM, 2, low=45, pitch=pitch,
                                         mix={'over': -3})
    cymbal = lambda folder, pan, seconds, strengths, takes, **kw: Sound(
        pair(folder, pan), seconds, strengths, takes, mix={'over': 2}, **kw)
    return {
        ('kick', 'kick:hit'): Sound(kit('kick_24/kick', [('kick', 'close', 0), ('oh', 'over', 0)]), 0.8, DRUM, 2,
                                    low=28, mono=True, mix={'over': -8}),
        ('snare', 'snare:hit'): Sound(snare('center'), 0.7, DRUM, 3, low=70, mix=snare_mix),
        ('snare', 'snare:rimshot'): Sound(snare('rimshot'), 0.7, [0.45, 0.95], 3, low=70, mix=snare_mix),
        ('snare', 'snare:cross'): Sound(snare('sidestick'), 0.45, [0.4, 0.95], 3, low=120, mix=snare_mix),
        ('hat', 'hat:hit'): hat('tc', 0.35, HAT, 4, low=250),
        ('hat', 'hat:half'): hat('ho', 1.1, WASH, 3, low=250),
        ('hat', 'hat:open'): hat('open', 2.6, WASH, 2, low=220),
        ('hat', 'hat:pedal'): hat('chik', 0.35, [0.4, 0.9], 3, low=200),
        ('hat', 'hat:foot'): hat('footspl', 2.0, [0.7], 2, low=200),
        ('toms', 'high:hit'): tom(14, -0.25, 1.1),
        ('toms', 'mid:hit'): tom(15, 0.05, 0.95),
        ('toms', 'floor:hit'): tom(18, 0.35, 1.0),
        ('toms', 'floor2:hit'): tom(22, 0.45, 1.1),
        ('ride', 'ride:hit'): cymbal('ride_22/rd', 0.35, 2.8, [0.2, 0.45, 0.7, 1], 3, low=180, shape=26),
        ('ride', 'ride:bell'): cymbal('ride_22/bl', 0.35, 2.2, [0.4, 0.9], 3, low=180, shape=26),
        ('crash', 'crash:hit'): cymbal('crash_17/cr', -0.3, 4.6, WASH, 2, low=120, shape=24),
        ('crash', 'crash2:hit'): cymbal('crash_sizzle_17/cr', 0.3, 4.2, WASH, 2, low=120, shape=24),
        ('china', 'china:hit'): cymbal('china_18/cn', 0.5, 3.2, [0.35, 0.95], 2, low=140, shape=24),
        ('splash', 'splash:hit'): cymbal('crash_17/cr', -0.1, 1.5, [0.4, 0.9], 2, low=350, shape=24, pitch=1.7),
    }


def brushes(source):
    """Swirly Drums, played with brushes. A buzz is a stir of the brush on the snare."""
    root = source / 'karoryfer.swirly-drums' / 'Samples'

    def dry(folder, pan=0, match=''):
        return {p.name: [(p, 'close', pan)] for p in sorted((root / folder).iterdir()) if re.search(match, p.name)}

    def both(folder, *ends):
        names = {re.sub('_(top|btm|beater|reso).wav', '', p.name) for p in (root / folder).iterdir()}
        return {n: [(root / folder / f'{n}_{end}.wav', end, 0) for end in ends] for n in names}

    tom = lambda size, pan: Sound(dry(f'tom_{size}', pan), 1.6, TOM, 2, low=45)
    hat = lambda art, *rest, **kw: Sound(dry(f'hat_{art}', -0.35), *rest, low=220, shape=26, **kw)
    snare_mix = {'btm': -9}
    return {
        ('kick', 'kick:hit'): Sound(both('marching_kick', 'beater', 'reso'), 0.8, DRUM, 2, low=28, mono=True,
                                    mix={'reso': -4}),
        ('snare', 'snare:hit'): Sound(both('snare_main', 'top', 'btm'), 0.7, DRUM, 3, low=70, mix=snare_mix),
        ('snare', 'snare:rimshot'): Sound(both('snare_edge', 'top', 'btm'), 0.7, [0.5, 1], 3, low=90, mix=snare_mix),
        ('snare', 'snare:buzz'): Sound(dry('snare_stir', match='stir_dl[23]'), 0.9, [0.6, 1], 2, low=150, soften=0.03),
        ('hat', 'hat:hit'): hat('tight', 0.45, HAT, 4),
        ('hat', 'hat:half'): hat('half', 1.4, WASH, 3),
        ('hat', 'hat:open'): hat('open', 2.6, WASH, 2),
        ('hat', 'hat:pedal'): hat('foot', 0.35, [0.45, 0.95], 3),
        ('hat', 'hat:foot'): hat('footsplash', 1.8, [0.7], 3),
        ('toms', 'high:hit'): tom('mhi', -0.25),
        ('toms', 'mid:hit'): tom('xmed', 0.05),
        ('toms', 'floor:hit'): tom('mlow', 0.3),
        ('toms', 'floor2:hit'): tom('floor', 0.4),
        ('ride', 'ride:hit'): Sound(dry('ride', 0.35), 3.2, [0.2, 0.45, 0.7, 1], 2, low=170, shape=26),
        ('crash', 'crash:hit'): Sound(dry('crash', -0.3), 3.8, WASH, 2, low=130, shape=24),
        ('crash', 'crash2:hit'): Sound(dry('crash', 0.3), 3.8, WASH, 2, low=120, shape=24, pitch=0.86),
        ('china', 'china:hit'): Sound(dry('china', 0.45), 3.0, [0.4, 0.95], 2, low=150, shape=24),
        ('splash', 'splash:hit'): Sound(dry('splash', -0.1), 1.5, [0.4, 0.95], 2, low=300, shape=24),
        ('cowbell', 'cowbell:hit'): Sound(dry('cowbell', 0.15), 0.6, [0.4, 0.95], 2, low=200),
    }


def shared(source):
    """Sounds that any kit may borrow: soft mallets for swells, and a cowbell."""
    kit = karoryfer(source / 'karoryfer.big-rusty-drums' / 'Samples')
    bells = source / 'virtuosity_drums' / 'Samples' / 'perc'

    def mallet(folder, pan, seconds, low):
        return Sound(kit(f'{folder}/mallet', [('cl', 'close', pan), ('oh', 'over', None)]), seconds,
                     [0.25, 0.5, 1], 3, low=low, shape=24, attack=-18, mix={'over': 2})

    cowbell = {}
    for path in sorted((bells / 'close' / 'cowbell').iterdir()):
        name = path.name.replace('_Close.wav', '')
        cowbell[name] = [(path, 'close', None), (bells / 'oh' / 'cowbell' / f'{name}_Overhead.wav', 'over', None)]
    return {
        ('cowbell', 'cowbell:hit'): Sound(cowbell, 0.7, [0.45, 0.95], 3, low=200, mix={'over': -4}),
        ('mallet', 'crash:mallet'): mallet('crash_17', -0.2, 4.2, 70),
        ('ride-mallet', 'ride:mallet'): mallet('ride_22', 0.35, 4.2, 70),
    }


KITS = {'studio': studio, 'heavy': heavy, 'jazz': jazz, 'vintage': vintage, 'brushes': brushes, 'shared': shared}

def index():
    """Each file's fingerprint and size. The fingerprint is part of its address, so a device that
    saved an older recording fetches the new one."""
    files = {}
    for path in sorted(OUT.glob('*/*.mp3')):
        data = path.read_bytes()
        files[f'{path.parent.name}/{path.stem}'] = [hashlib.sha256(data).hexdigest()[:8], len(data)]
    return files


if __name__ == '__main__':
    source = Path(sys.argv[1])
    for kit in sys.argv[2:] or KITS:
        print(kit, flush=True)
        sounds = build(kit, KITS[kit](source))
        manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
        manifest |= {kit: sounds, 'files': index()}
        MANIFEST.write_text(json.dumps(manifest, separators=(',', ':'), ensure_ascii=False) + '\n')
