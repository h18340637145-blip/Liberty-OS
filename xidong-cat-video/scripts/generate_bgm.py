#!/usr/bin/env python3
"""Synthesize a warm, copyright-free winter healing lo-fi electric piano + music-box BGM track."""

import json
import math
import subprocess
import wave
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "public" / "audio"
DATA_DIR = ROOT / "src" / "data"

SR = 44100
BPM = 76.0
BEAT = 60.0 / BPM


def midi_to_freq(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def synth_felt_piano(freq: float, dur: float, velocity: float = 0.7) -> np.ndarray:
    """Warm felt-piano / Rhodes tone with decaying upper harmonics and gentle stereo warmth."""
    n = int((dur + 1.2) * SR)
    t = np.arange(n, dtype=np.float64) / SR

    # Soft hammer attack (14ms) + warm natural decay
    attack = np.clip(t / 0.014, 0.0, 1.0) ** 1.4
    release_start = dur
    rel = np.where(t > release_start, np.exp(-(t - release_start) * 4.2), 1.0)

    # Harmonics decay faster for higher partials -> genuine warm felt tone
    h1 = np.sin(2 * np.pi * freq * t) * np.exp(-t * 1.05)
    h2 = 0.34 * np.sin(2 * np.pi * freq * 2.0 * t + 0.15) * np.exp(-t * 2.1)
    h3 = 0.11 * np.sin(2 * np.pi * freq * 3.0 * t + 0.3) * np.exp(-t * 3.8)
    h4 = 0.04 * np.sin(2 * np.pi * freq * 4.0 * t) * np.exp(-t * 5.8)

    # Slight organic shimmer detune on second stereo oscillator
    h1_r = np.sin(2 * np.pi * (freq * 1.0014) * t + 0.4) * np.exp(-t * 1.05)
    h2_r = 0.34 * np.sin(2 * np.pi * (freq * 2.0014) * t + 0.2) * np.exp(-t * 2.1)

    # Gentle soft-felt thump at attack
    thump = 0.03 * np.sin(2 * np.pi * min(freq * 0.5, 160.0) * t) * np.exp(-t * 28.0)

    env = attack * rel * velocity
    left = (h1 + h2 + h3 + h4 + thump) * env
    right = (h1_r + h2_r + h3 + h4 + thump) * env
    return np.stack([left, right], axis=1)


def synth_celesta(freq: float, dur: float, velocity: float = 0.35, pan: float = 0.0) -> np.ndarray:
    """Delicate music-box / celesta sparkle for cozy winter atmosphere."""
    n = int((dur + 1.4) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    attack = np.clip(t / 0.005, 0.0, 1.0)
    body = (
        np.sin(2 * np.pi * freq * t) * np.exp(-t * 2.4)
        + 0.22 * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t * 4.5)
        + 0.05 * np.sin(2 * np.pi * freq * 3.98 * t) * np.exp(-t * 8.5)
    )
    sig = body * attack * velocity
    l_gain = math.cos((pan + 1.0) * math.pi / 4.0)
    r_gain = math.sin((pan + 1.0) * math.pi / 4.0)
    return np.stack([sig * l_gain, sig * r_gain], axis=1)


def synth_warm_pad(freqs: list[float], dur: float, velocity: float = 0.14) -> np.ndarray:
    """Airy warm low-passed pad supporting chord transitions."""
    n = int((dur + 1.0) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    fade_in = np.clip(t / 0.85, 0.0, 1.0) ** 1.5
    fade_out = np.where(t > dur - 0.5, np.clip((dur + 0.6 - t) / 1.1, 0.0, 1.0), 1.0)
    lfo = 1.0 + 0.03 * np.sin(2 * np.pi * 0.45 * t)

    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    for idx, f in enumerate(freqs):
        det = 1.0 + (idx - len(freqs) / 2.0) * 0.0016
        left += np.sin(2 * np.pi * f * det * t) + 0.18 * np.sin(2 * np.pi * f * 2.0 * det * t)
        right += np.sin(2 * np.pi * f / det * t + 0.7) + 0.18 * np.sin(2 * np.pi * f * 2.0 / det * t + 0.4)

    scale = velocity * fade_in * fade_out * lfo / max(len(freqs), 1)
    return np.stack([left * scale, right * scale], axis=1)


def add_stereo(buf: np.ndarray, clip: np.ndarray, start_sec: float) -> None:
    s = int(start_sec * SR)
    if s >= len(buf):
        return
    e = min(len(buf), s + len(clip))
    buf[s:e] += clip[: e - s]


def main():
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    timings_path = DATA_DIR / "timings.json"
    if timings_path.exists():
        total_sec = json.loads(timings_path.read_text(encoding="utf-8"))["totalDurationSec"] + 4.0
    else:
        total_sec = 52.0

    total_samples = int(total_sec * SR)
    mix = np.zeros((total_samples, 2), dtype=np.float64)

    # Cozy Japanese healing cafe progression in F Major (8 bars = 32 beats)
    # Bar 0: Bbmaj7 | Bar 1: C6/9 | Bar 2: Am7 | Bar 3: Dm9
    # Bar 4: Gm9    | Bar 5: C9sus4 | Bar 6: Fmaj7 | Bar 7: Fmaj9 (warm gentle breath)
    chords = [
        {"bass": 46, "notes": [58, 62, 65, 69], "mel": [(0.5, 74), (2.0, 77), (3.0, 76)]},
        {"bass": 48, "notes": [60, 64, 67, 74], "mel": [(0.0, 72), (1.5, 74), (3.0, 79)]},
        {"bass": 45, "notes": [57, 60, 64, 67], "mel": [(0.5, 76), (2.0, 72), (3.0, 74)]},
        {"bass": 50, "notes": [62, 65, 69, 72], "mel": [(0.0, 77), (1.5, 76), (2.5, 74)]},
        {"bass": 43, "notes": [55, 58, 62, 65], "mel": [(0.5, 74), (2.0, 72), (3.0, 70)]},
        {"bass": 48, "notes": [60, 65, 67, 70], "mel": [(0.0, 72), (1.5, 74), (3.0, 76)]},
        {"bass": 41, "notes": [57, 60, 64, 65], "mel": [(0.0, 77), (2.0, 81), (3.0, 79)]},
        {"bass": 41, "notes": [57, 60, 64, 67], "mel": [(0.5, 77), (2.5, 72)]},
    ]

    bar_sec = 4.0 * BEAT
    num_bars = int(math.ceil(total_sec / bar_sec)) + 1

    for bar in range(num_bars):
        ch = chords[bar % len(chords)]
        t0 = bar * bar_sec
        if t0 >= total_sec - 1.5:
            break

        # Soft warm pad per bar
        pad = synth_warm_pad([midi_to_freq(m) for m in ch["notes"]], bar_sec, velocity=0.11)
        add_stereo(mix, pad, t0)

        # Warm bass root on beat 0 and gentle fifth/octave breath on beat 2.5
        bass1 = synth_felt_piano(midi_to_freq(ch["bass"]), bar_sec * 0.72, velocity=0.40)
        add_stereo(mix, bass1, t0)
        bass2 = synth_felt_piano(midi_to_freq(ch["bass"] + 7), bar_sec * 0.38, velocity=0.22)
        add_stereo(mix, bass2, t0 + 2.5 * BEAT)

        # Rolled cozy felt piano chord on beat 0
        for i, m in enumerate(ch["notes"]):
            note = synth_felt_piano(midi_to_freq(m), bar_sec * 0.85, velocity=0.24 - i * 0.015)
            add_stereo(mix, note, t0 + i * 0.042)

        # Gentle broken arpeggio pattern on beats 1.5, 2.0, 3.0, 3.5
        arp_pattern = [
            (1.5, ch["notes"][1], 0.17),
            (2.0, ch["notes"][2], 0.19),
            (3.0, ch["notes"][3], 0.18),
            (3.5, ch["notes"][1] + 12, 0.13),
        ]
        for b_off, m, vel in arp_pattern:
            n_clip = synth_felt_piano(midi_to_freq(m), BEAT * 1.4, velocity=vel)
            add_stereo(mix, n_clip, t0 + b_off * BEAT)

        # Sparse shimmering celesta / music-box melody notes
        for idx, (b_off, m) in enumerate(ch["mel"]):
            # Vary octave gently on second pass for freshness
            m_use = m + (12 if (bar // 8) % 2 == 1 and idx == 1 else 0)
            pan = -0.35 if idx % 2 == 0 else 0.35
            c_clip = synth_celesta(midi_to_freq(m_use), BEAT * 1.6, velocity=0.14, pan=pan)
            add_stereo(mix, c_clip, t0 + b_off * BEAT)

    # Gentle soft-clip & normalize peak to -3dB before ffmpeg studio mastering
    peak = np.max(np.abs(mix)) + 1e-9
    mix = np.tanh((mix / peak) * 0.92) * 0.82

    raw_wav = AUDIO_DIR / "bgm_raw.wav"
    pcm = (np.clip(mix, -1.0, 1.0) * 32767.0).astype(np.int16)
    with wave.open(str(raw_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

    out_mp3 = AUDIO_DIR / "bgm_healing.mp3"
    # Warm room reverb + soft top-end smoothing + slight speech-band dip for effortless mix
    af_chain = (
        "aecho=0.8:0.88:55|85:0.24|0.16,"
        "lowpass=f=6800,"
        "equalizer=f=2200:t=q:w=1.2:g=-2.5,"
        "loudnorm=I=-16:TP=-1.5:LRA=9"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            str(raw_wav),
            "-af",
            af_chain,
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            "192k",
            str(out_mp3),
        ],
        check=True,
    )
    raw_wav.unlink(missing_ok=True)
    print(f"Generated warm healing BGM: {out_mp3} ({total_sec:.1f}s)")


if __name__ == "__main__":
    main()
