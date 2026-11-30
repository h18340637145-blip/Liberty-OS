#!/usr/bin/env python3
"""Mix scene voiceovers with healing BGM using gentle sidechain ducking and exact duration."""

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "public" / "audio"
DATA_DIR = ROOT / "src" / "data"


def main():
    timings = json.loads((DATA_DIR / "timings.json").read_text(encoding="utf-8"))
    total_dur = timings["totalDurationSec"]
    scenes = timings["scenes"]
    bgm_path = AUDIO_DIR / "bgm_healing.mp3"

    # 1. Build pure-BGM master trimmed to exact video duration with smooth fade-in/out
    bgm_only_out = AUDIO_DIR / "master_bgm_only.mp3"
    fade_out_start = max(0.0, total_dur - 2.4)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            str(bgm_path),
            "-t",
            f"{total_dur:.3f}",
            "-af",
            f"afade=t=in:st=0:d=1.1,afade=t=out:st={fade_out_start:.3f}:d=2.4,loudnorm=I=-16:TP=-1.5:LRA=8",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            "192k",
            str(bgm_only_out),
        ],
        check=True,
    )
    print(f"Created BGM-only master: {bgm_only_out}")

    # 2. Stitch all per-scene voiceovers at exact global timestamps into one clean voice bus
    inputs = ["-i", str(bgm_path)]
    filter_parts = []
    vo_labels = []

    for idx, scene in enumerate(scenes, start=1):
        vo_file = ROOT / "public" / scene["audioFile"]
        inputs.extend(["-i", str(vo_file)])
        delay_ms = int(round(scene["voiceGlobalStartSec"] * 1000))
        lbl = f"v{idx}"
        # Warm gentle voice EQ & subtle compression so narration feels studio-recorded
        filter_parts.append(
            f"[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            f"highpass=f=90,equalizer=f=3200:t=q:w=1.4:g=1.5,"
            f"adelay={delay_ms}|{delay_ms}[{lbl}]"
        )
        vo_labels.append(f"[{lbl}]")

    # Combine voice clips with normalize=0 so overlapping silence doesn't halve loudness
    filter_parts.append(
        f"{''.join(vo_labels)}amix=inputs={len(scenes)}:duration=longest:normalize=0,"
        f"apad=whole_dur={total_dur:.3f},atrim=0:{total_dur:.3f},asplit=2[vo_mix][vo_sc]"
    )

    # Gently duck BGM beneath narration using sidechaincompress (-14 dB bed, further tucked during speech)
    filter_parts.append(
        f"[0:a]atrim=0:{total_dur:.3f},aformat=sample_rates=48000:channel_layouts=stereo,"
        f"volume=0.34,afade=t=in:st=0:d=1.0,afade=t=out:st={fade_out_start:.3f}:d=2.4[bgm_bed]"
    )
    filter_parts.append(
        "[bgm_bed][vo_sc]sidechaincompress=threshold=0.025:ratio=4.5:attack=40:release=320:makeup=1[bgm_ducked]"
    )
    filter_parts.append(
        "[bgm_ducked][vo_mix]amix=inputs=2:duration=first:normalize=0,"
        "loudnorm=I=-15.5:TP=-1.2:LRA=8[out]"
    )

    voiced_out = AUDIO_DIR / "master_voiced.mp3"
    cmd = [
        "ffmpeg",
        "-y",
        "-v",
        "error",
        *inputs,
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        "[out]",
        "-t",
        f"{total_dur:.3f}",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "192k",
        str(voiced_out),
    ]
    subprocess.run(cmd, check=True)
    print(f"Created Voiced+BGM master: {voiced_out}")


if __name__ == "__main__":
    main()
