"""Build the static bilingual narration for a course-lesson-pack lesson.

Copy this file to <lesson>/build_audio.py and keep it in sync with
authoring/scenes.json. Contract: see references/narration-sync.md.

Pipeline:
  authoring/scenes.json holds utterances per scene:
    id / displayText (captions, math) / speechText (what TTS reads)
    / cues anchored to a phrase inside one utterance.
  synthesize per scene on the JOINED speechText (edge-tts, WordBoundary events,
  cache key = speechText + voice + rate + reading-rules version)
  -> per-scene wav (24k mono) + lead 0.22s / tail 0.45s padding
  -> concat -> media/<lang>.m4a
  -> utterance captions re-timed from measured word boundaries
  -> cue actions resolved to the real start time of their anchor phrase.

Run:  python -X utf8 build_audio.py [--only zh|en] [--no-net]
"""
from __future__ import annotations

import argparse, asyncio, hashlib, html, json, subprocess, sys, wave
from pathlib import Path

import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
AUTH = ROOT / "authoring"
SCENES = AUTH / "scenes.json"
CLIPS = AUTH / "clips"
MEDIA = ROOT / "media"
JS = ROOT / "js"
LEAD, TAIL = 0.22, 0.45
READING_DICT_VERSION = "reading-rules-2026-12-12.1"

FF = imageio_ffmpeg.get_ffmpeg_exe()


def read(p: Path):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def save(p: Path, d):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def clean(text: str) -> str:
    return "".join(c.lower() for c in html.unescape(text) if c.isalnum())


def run(args):
    subprocess.run([FF, "-v", "error", "-threads", "2", "-y", *map(str, args)], check=True)


def wav_duration(p: Path) -> float:
    with wave.open(str(p), "rb") as f:
        return f.getnframes() / f.getframerate()


def clip_paths(key: str, lang: str, text: str, voices: dict, rate: str):
    stamp = hashlib.sha256(
        json.dumps([text, voices[lang], rate, READING_DICT_VERSION], ensure_ascii=False).encode()
    ).hexdigest()[:16]
    base = CLIPS / lang / f"{key}-{stamp}"
    return base.with_suffix(".mp3"), base.with_suffix(".json")


def scene_speech(scene: dict, lang: str):
    utts = scene["utterances"][lang]
    assert utts, (scene["key"], lang, "no utterances")
    for u in utts:
        assert u["speechText"].strip()[-1] in "。！？.!?", (u["id"], "utterance must end a sentence")
    return " ".join(u["speechText"] for u in utts), utts


async def synthesize(spec: dict, langs: list[str]):
    import edge_tts

    voices, rate = spec["voices"], spec["rate"]
    sem = asyncio.Semaphore(2)
    todo = [(s, lang) for s in spec["scenes"] for lang in langs]

    async def one(scene, lang):
        text, _ = scene_speech(scene, lang)
        audio, meta = clip_paths(scene["key"], lang, text, voices, rate)
        if audio.exists() and meta.exists() and read(meta).get("sha256") == sha(audio):
            return
        async with sem:
            for attempt in range(3):
                audio.parent.mkdir(parents=True, exist_ok=True)
                temp = audio.with_suffix(".part")

                async def generate():
                    marks = []
                    talk = edge_tts.Communicate(text, voices[lang], rate=rate, boundary="WordBoundary")
                    with temp.open("wb") as f:
                        async for event in talk.stream():
                            if event["type"] == "audio":
                                f.write(event["data"])
                            elif event["type"] == "WordBoundary":
                                marks.append(event)
                    if not marks or temp.stat().st_size < 1000:
                        raise ValueError(f"empty audio or missing word boundaries: {scene['key']}/{lang}")
                    temp.replace(audio)
                    save(meta, {"voice": voices[lang], "rate": rate, "dictVersion": READING_DICT_VERSION,
                                "text": text, "sha256": sha(audio), "events": marks})

                try:
                    await asyncio.wait_for(generate(), 90)
                    print(f"generated {scene['key']}/{lang}", flush=True)
                    return
                except Exception as e:
                    print(f"retry {attempt+1} {scene['key']}/{lang}: {type(e).__name__}", flush=True)
                    if attempt == 2:
                        raise
                    await asyncio.sleep(1 + attempt)

    await asyncio.gather(*(one(s, lang) for s, lang in todo))


def word_list(meta: dict, cursor: float) -> list[dict]:
    words = []
    for e in meta["events"]:
        start = cursor + LEAD + e["offset"] / 1e7
        words.append({"text": e["text"], "start": round(start, 6), "end": round(start + e["duration"] / 1e7, 6)})
    return words


def span_of(stream, words, lo, hi):
    hit = [s for s in stream if s[0] < hi and s[1] > lo]
    if not hit:
        raise ValueError("empty span")
    return words[hit[0][2]]["start"], words[hit[-1][2]]["end"]


def phrase_time_in(words: list[dict], lo: int, hi: int, phrase: str):
    target = clean(phrase)
    if not target:
        raise ValueError("empty cue phrase")
    stream, pos = [], 0
    for i, w in enumerate(words):
        c = clean(w["text"])
        stream.append((pos, pos + len(c), i))
        pos += len(c)
    full = "".join(clean(w["text"]) for w in words)
    idx = full.find(target, lo, hi)
    if idx < 0:
        raise ValueError(f"cue phrase not found in utterance speech: {phrase!r}")
    hit = [s for s in stream if s[0] < idx + len(target) and s[1] > idx]
    return words[hit[0][2]]["start"], words[hit[-1][2]]["end"]


def build(spec: dict, langs: list[str], ui: dict):
    for lang in langs:
        cursor = 0.0
        scenes_out, captions, wavs = [], [], []
        for scene in spec["scenes"]:
            text, utts = scene_speech(scene, lang)
            audio, meta = clip_paths(scene["key"], lang, text, spec["voices"], spec["rate"])
            info = read(meta)
            assert sha(audio) == info["sha256"], f"cache mismatch {scene['key']}/{lang}"
            tmp = AUTH / "assembled" / lang
            tmp.mkdir(parents=True, exist_ok=True)
            wav, padded = tmp / f"{scene['key']}.wav", tmp / f"{scene['key']}.pad.wav"
            run(["-i", audio, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", wav])
            run(["-i", wav, "-af", f"adelay={int(LEAD*1000)},apad=pad_dur={TAIL}", "-c:a", "pcm_s16le", padded])
            total = wav_duration(padded)
            wavs.append(padded)
            words = word_list(info, cursor)
            assert words[-1]["end"] <= cursor + total + 0.02, (scene["key"], lang)
            assert "".join(clean(w["text"]) for w in words) == clean(text), (scene["key"], lang, "WordBoundary speech mismatch")

            stream, pos = [], 0
            for i, w in enumerate(words):
                c = clean(w["text"])
                stream.append((pos, pos + len(c), i))
                pos += len(c)
            utt_out, offset = [], 0
            for u in utts:
                lo, hi = offset, offset + len(clean(u["speechText"]))
                start, end = span_of(stream, words, lo, hi)
                # Caption text is what the voice actually says (speechText), so the
                # subtitle never drifts from the narration. displayText is kept for
                # display variants only.
                captions.append({"start": start, "end": end, "text": u["speechText"],
                                 "sourceKey": scene["key"], "utteranceId": u["id"]})
                utt_out.append({"id": u["id"], "start": start, "end": end})
                offset = hi
            assert offset == pos, (scene["key"], lang, "utterance coverage")

            cues = []
            for spec_cue in scene["cues"][lang]:
                u = next(x for x in utts if x["id"] == spec_cue["utterance"])
                lo = sum(len(clean(x["speechText"])) for x in utts[:utts.index(u)])
                hi = lo + len(clean(u["speechText"]))
                frm, _ = phrase_time_in(words, lo, hi, spec_cue["phrase"])
                at = frm
                if spec_cue.get("window"):
                    _, at = phrase_time_in(words, lo, hi, spec_cue["window"])
                cues.append({"action": spec_cue["action"], "from": round(frm, 6), "at": round(at, 6)})
            start, end = round(cursor, 6), round(cursor + total, 6)
            item = {
                "key": scene["key"], "chapter": scene["chapter"], "title": scene["title"][lang],
                "view": scene["view"], "params": scene.get("params", {}),
                "start": start, "end": end, "speechStart": words[0]["start"], "speechEnd": words[-1]["end"],
                "cues": cues, "utterances": utt_out,
            }
            # Optional in-video checkpoint: the player stops at the scene boundary,
            # holds the frame, and offers the choices before the next chapter starts.
            if scene.get("question"):
                q = scene["question"]
                item["question"] = {
                    "prompt": q[lang]["prompt"], "choices": q[lang]["choices"],
                    "answer": q["answer"], "replies": q[lang]["replies"],
                }
            scenes_out.append(item)
            cursor += total

        list_file = AUTH / "assembled" / f"{lang}.txt"
        list_file.write_text("".join(f"file '{w.as_posix()}'\n" for w in wavs), encoding="utf-8")
        concat_wav = AUTH / "assembled" / f"{lang}-all.wav"
        run(["-f", "concat", "-safe", "0", "-i", list_file, "-c:a", "pcm_s16le", concat_wav])
        MEDIA.mkdir(parents=True, exist_ok=True)
        out_m4a = MEDIA / f"{lang}.m4a"
        run(["-i", concat_wav, "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out_m4a])
        duration = wav_duration(concat_wav)
        assert abs(duration - cursor) < 0.05, (lang, duration, cursor)

        chapters = [{"id": c["id"], "title": c["title"][lang]} for c in spec["chapters"]]
        data = {
            "id": spec["id"], "lang": lang, "title": spec["title"][lang], "duration": round(duration, 6),
            "voices": spec["voices"], "rate": spec["rate"], "audioSha256": sha(out_m4a),
            "readingRules": READING_DICT_VERSION,
            "chapters": chapters, "scenes": scenes_out, "captions": captions, "ui": ui[lang],
        }
        JS.mkdir(parents=True, exist_ok=True)
        (JS / f"data-{lang}.mjs").write_text(
            "export default " + json.dumps(data, ensure_ascii=False) + ";\n", encoding="utf-8")
        save(AUTH / f"timing-{lang}.json", {
            "lang": lang, "duration": round(duration, 6),
            "scenes": [{k: s[k] for k in ("key", "start", "end", "speechStart", "speechEnd")} for s in scenes_out],
            "utterances": len(captions), "cueCount": sum(len(s["cues"]) for s in scenes_out),
        })
        print(f"{lang}: {duration:.2f}s, {len(scenes_out)} scenes, {len(captions)} utterance captions", flush=True)


UI = {
    "zh": {
        "play": "播放", "pause": "暂停", "holdPlay": "留在本题", "ready": "准备中",
        "trialIdle": "", "trialPrefix": "讲解停在", "trialSuffix": "。",
        "question": {
            "thinking": "秒后显示答案。", "explanationPrefix": "答案已显示，",
            "explanationSuffix": "秒后继续。", "held": "已暂停自动继续。", "seekNote": "播放到这里会留时间想一想。",
        },
        "audioError": "音频读取失败，请刷新后重试。",
        "playFail": "播放未能开始，请再点一次播放。",
        "mute": "静音", "unmute": "开启声音", "return": "回到讲解",
    },
    "en": {
        "play": "Play", "pause": "Pause", "holdPlay": "Stay here", "ready": "Loading",
        "trialIdle": "", "trialPrefix": "Paused at ", "trialSuffix": ".",
        "question": {
            "thinking": "s until the answer shows.", "explanationPrefix": "Answer shown; ",
            "explanationSuffix": "s until we continue.", "held": "Auto-continue paused.", "seekNote": "Playback pauses here for a moment to think.",
        },
        "audioError": "Audio failed to load; refresh and try again.",
        "playFail": "Playback did not start; press play again.",
        "mute": "Mute", "unmute": "Unmute", "return": "Back to the lesson",
    },
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["zh", "en"], default=None)
    ap.add_argument("--no-net", action="store_true", help="reuse cached clips only")
    args = ap.parse_args()
    spec = read(SCENES)
    langs = [args.only] if args.only else list(spec["voices"])
    CLIPS.mkdir(parents=True, exist_ok=True)
    if not args.no_net:
        asyncio.run(synthesize(spec, langs))
    ui = spec.get("ui") or UI
    build(spec, langs, ui)
    save(AUTH / "provenance.json", {
        "voices": spec["voices"], "rate": spec["rate"],
        "readingDictVersion": READING_DICT_VERSION,
        "captionMode": "utterance-sentence-real",
        "scenes": sha(SCENES), "script": sha(Path(__file__)),
        "media": {lang: sha(MEDIA / f"{lang}.m4a") for lang in ("zh", "en") if (MEDIA / f"{lang}.m4a").exists()},
        "lead": LEAD, "tail": TAIL,
    })
    print("provenance written")


if __name__ == "__main__":
    main()
