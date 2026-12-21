"""Export word-level karaoke timings from cached WordBoundary JSONs
and synthesize short voiced reaction clips for the checkpoint options.
"""
from __future__ import annotations

import asyncio, hashlib, html, json, subprocess
from pathlib import Path
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent.parent
AUTH = ROOT / "authoring"
CLIPS = AUTH / "clips"
REAX_DIR = ROOT / "media" / "reax"
JS = ROOT / "js"
LEAD = 0.22
READING_DICT_VERSION = "reading-rules-2026-12-12.1"
FF = imageio_ffmpeg.get_ffmpeg_exe()


def read(p: Path):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def clean(text: str) -> str:
    return "".join(c.lower() for c in html.unescape(text) if c.isalnum())


def clip_meta_path(key: str, lang: str, text: str, voices: dict, rate: str) -> Path:
    stamp = hashlib.sha256(
        json.dumps([text, voices[lang], rate, READING_DICT_VERSION], ensure_ascii=False).encode()
    ).hexdigest()[:16]
    return CLIPS / lang / f"{key}-{stamp}.json"


def export_words(spec: dict):
    for lang in ("zh", "en"):
        timing = read(AUTH / f"timing-{lang}.json")
        scene_starts = {s["key"]: s["start"] for s in timing["scenes"]}
        out = {}
        for scene in spec["scenes"]:
            utts = scene["utterances"][lang]
            joined = " ".join(u["speechText"] for u in utts)
            meta = read(clip_meta_path(scene["key"], lang, joined, spec["voices"], spec["rate"]))
            base_t = scene_starts[scene["key"]] + LEAD
            raw_words = [
                {
                    "text": html.unescape(ev["text"]),
                    "start": round(base_t + ev["offset"] / 1e7, 3),
                    "end": round(base_t + (ev["offset"] + ev["duration"]) / 1e7, 3),
                }
                for ev in meta["events"]
                if ev.get("type") == "WordBoundary"
            ]
            w_idx = 0
            for u in utts:
                target = len(clean(u["speechText"]))
                acc, bucket = 0, []
                while w_idx < len(raw_words) and acc < target:
                    w = raw_words[w_idx]
                    bucket.append([w["text"], w["start"], w["end"]])
                    acc += len(clean(w["text"]))
                    w_idx += 1
                out[u["id"]] = bucket
        (JS / f"words-{lang}.mjs").write_text(
            "export default " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n",
            encoding="utf-8",
        )
        print(f"words-{lang}.mjs: {len(out)} utterances exported")


async def synth_reax(spec: dict):
    import edge_tts

    REAX_DIR.mkdir(parents=True, exist_ok=True)
    tmp_dir = AUTH / "reax_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for scene in spec["scenes"]:
        q = scene.get("question")
        if not q:
            continue
        key = scene["key"]
        manifest[key] = {"zh": [], "en": []}
        for lang in ("zh", "en"):
            voice = spec["voices"][lang]
            for idx, reply in enumerate(q[lang]["replies"]):
                spoken = reply.replace("XOR", "异或" if lang == "zh" else "X O R")
                mp3 = tmp_dir / f"{key}-o{idx}-{lang}.mp3"
                m4a = REAX_DIR / f"{key}-o{idx}-{lang}.m4a"
                comm = edge_tts.Communicate(spoken, voice, rate=spec["rate"])
                await comm.save(str(mp3))
                subprocess.run(
                    [FF, "-v", "error", "-y", "-i", str(mp3), "-ar", "24000", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", str(m4a)],
                    check=True,
                )
                h = hashlib.sha256(m4a.read_bytes()).hexdigest()[:10]
                manifest[key][lang].append(f"media/reax/{m4a.name}?v={h}")
                print(f"reax {key}-o{idx}-{lang}.m4a ok")
    (JS / "reax-meta.mjs").write_text(
        "export default " + json.dumps(manifest, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )


def main():
    spec = read(AUTH / "scenes.json")
    export_words(spec)
    asyncio.run(synth_reax(spec))


if __name__ == "__main__":
    main()
