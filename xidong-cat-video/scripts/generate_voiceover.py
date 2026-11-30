#!/usr/bin/env python3
"""Generate warm Mandarin Chinese voiceover segments with edge-tts and compute exact frame timings."""

import asyncio
import json
import math
import subprocess
from pathlib import Path
import edge_tts

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / "public" / "audio"
DATA_DIR = ROOT / "src" / "data"

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "+10%"
PITCH = "+0Hz"
FPS = 30
TRANSITION_FRAMES = 15  # 0.5s crossfade between consecutive scenes

SCENES = [
    {
        "id": "scene1",
        "minDurationSec": 5.8,
        "leadInSec": 0.40,
        "tailPadSec": 0.65,
        "subtitles": [
            "元旦出门玩，家里毛孩子没人照看？",
            "别担心，无锡锡东夫妻双人组来啦！",
        ],
    },
    {
        "id": "scene2",
        "minDurationSec": 6.5,
        "leadInSec": 0.40,
        "tailPadSec": 0.65,
        "subtitles": [
            "我们定居锡东，自养狸花猫和英短，",
            "已有六年养猫经验，懂猫咪的小脾气。",
        ],
    },
    {
        "id": "scene3",
        "minDurationSec": 11.5,
        "leadInSec": 0.40,
        "tailPadSec": 0.90,
        "subtitles": [
            "玖里映月及周边一公里内，15元一只、25元两只；",
            "周边三公里内，30元一只、50元两只。",
            "三公里外报销路费可接，主接无锡锡山区，",
            "梁溪、滨湖地铁沿线也可以私信商量。",
        ],
    },
    {
        "id": "scene4",
        "minDurationSec": 6.2,
        "leadInSec": 0.40,
        "tailPadSec": 0.65,
        "subtitles": [
            "可提供上门实时拍摄，在外随时看看毛孩子；",
            "如需额外较长时间陪玩，提前说明哦。",
        ],
    },
    {
        "id": "scene5",
        "minDurationSec": 6.5,
        "leadInSec": 0.40,
        "tailPadSec": 0.65,
        "subtitles": [
            "请自备猫粮、猫碗、猫砂和零食等基础用品，",
            "提前发猫咪照片，告知性格习惯及是否需自备鞋套。",
        ],
    },
    {
        "id": "scene6",
        "minDurationSec": 7.2,
        "leadInSec": 0.40,
        "tailPadSec": 1.30,
        "subtitles": [
            "认真对待每一次上门，尊重每只小猫的性格与习惯，",
            "让你少一份牵挂，让小猫多一份安心。",
            "无锡锡东附近的铲屎官，元旦档期欢迎私信约单！",
        ],
    },
]


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


async def synth_scene(scene: dict) -> dict:
    full_text = "".join(scene["subtitles"])
    raw_mp3 = AUDIO_DIR / f"vo_{scene['id']}.mp3"

    communicate = edge_tts.Communicate(
        full_text, voice=VOICE, rate=RATE, pitch=PITCH, boundary="WordBoundary"
    )
    word_events = []
    with open(raw_mp3, "wb") as f:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                word_events.append(
                    {
                        "text": chunk["text"],
                        "start": chunk["offset"] / 10_000_000.0,
                        "end": (chunk["offset"] + chunk["duration"]) / 10_000_000.0,
                    }
                )

    audio_dur = probe_duration(raw_mp3)

    lines = scene["subtitles"]
    clean_total_chars = sum(len(line.strip("，。？！；：、")) for line in lines)

    sub_items = []
    if word_events:
        char_times = []
        for ev in word_events:
            txt = ev["text"].strip()
            if not txt:
                continue
            per_char = (ev["end"] - ev["start"]) / max(len(txt), 1)
            for idx, ch in enumerate(txt):
                char_times.append(
                    (ch, ev["start"] + idx * per_char, ev["start"] + (idx + 1) * per_char)
                )

        cursor = 0
        for line in lines:
            stripped = "".join(ch for ch in line if ch not in "，。？！；：、 ")
            matched_start = None
            matched_end = None
            for ch in stripped:
                while cursor < len(char_times) and char_times[cursor][0] != ch:
                    cursor += 1
                if cursor < len(char_times):
                    if matched_start is None:
                        matched_start = char_times[cursor][1]
                    matched_end = char_times[cursor][2]
                    cursor += 1
            if matched_start is not None and matched_end is not None:
                sub_items.append(
                    {
                        "text": line,
                        "relStartSec": round(matched_start, 3),
                        "relEndSec": round(matched_end + 0.16, 3),
                    }
                )

    if len(sub_items) != len(lines):
        sub_items = []
        acc = 0.0
        for line in lines:
            weight = len(line.strip("，。？！；：、")) / max(clean_total_chars, 1)
            dur = audio_dur * weight
            sub_items.append(
                {
                    "text": line,
                    "relStartSec": round(acc, 3),
                    "relEndSec": round(acc + dur, 3),
                }
            )
            acc += dur

    for i in range(len(sub_items) - 1):
        if sub_items[i]["relEndSec"] > sub_items[i + 1]["relStartSec"]:
            sub_items[i]["relEndSec"] = sub_items[i + 1]["relStartSec"]
    if sub_items:
        sub_items[-1]["relEndSec"] = round(min(audio_dur + 0.35, sub_items[-1]["relEndSec"] + 0.2), 3)

    needed_dur = scene["leadInSec"] + audio_dur + scene["tailPadSec"]
    scene_dur_sec = max(scene["minDurationSec"], needed_dur)
    duration_frames = int(math.ceil(scene_dur_sec * FPS))

    return {
        "id": scene["id"],
        "audioFile": f"audio/vo_{scene['id']}.mp3",
        "voiceDurationSec": round(audio_dur, 3),
        "leadInSec": scene["leadInSec"],
        "durationFrames": duration_frames,
        "durationSec": round(duration_frames / FPS, 3),
        "subtitles": sub_items,
    }


async def main():
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    results = []
    for scene in SCENES:
        print(f"Synthesizing {scene['id']}...")
        info = await synth_scene(scene)
        results.append(info)
        print(
            f"  -> voice={info['voiceDurationSec']}s, scene={info['durationSec']}s ({info['durationFrames']}f)"
        )

    global_cursor_frames = 0
    for idx, item in enumerate(results):
        start_frame = global_cursor_frames
        item["globalStartFrame"] = start_frame
        item["globalStartSec"] = round(start_frame / FPS, 3)
        item["voiceGlobalStartSec"] = round(start_frame / FPS + item["leadInSec"], 3)
        if idx < len(results) - 1:
            global_cursor_frames += item["durationFrames"] - TRANSITION_FRAMES
        else:
            global_cursor_frames += item["durationFrames"]

    total_frames = global_cursor_frames
    payload = {
        "fps": FPS,
        "transitionFrames": TRANSITION_FRAMES,
        "totalFrames": total_frames,
        "totalDurationSec": round(total_frames / FPS, 3),
        "voice": VOICE,
        "scenes": results,
    }

    out_json = DATA_DIR / "timings.json"
    out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved timings to {out_json} (total={payload['totalDurationSec']}s, {total_frames} frames)")


if __name__ == "__main__":
    asyncio.run(main())
