"""Better times for the English words Whisper wrote.

    python -s -E -X utf8 -u time_english.py <16 kHz mono wav> <words.json> <models folder> <times.json> [placed | listen | again <answers.json>]

words.json: [{text, start, end, sentence: [start, end]}]. Prints "device = cuda" (the NVIDIA card) or
"device = cpu" when it aligns, and writes {aligned, why, score, spread, moved, times: [[start, end], ...]},
one time per word in the same order. The words themselves are not touched.

Words that are in the audio are found there by wav2vec2 alignment (cfx_engine/english.py). When Whisper heard another
language and wrote it in English they are not: then the words are spread over the voice in their sentence
(cfx_engine/spread.py), all of them, or in a video with both languages only the ones that were not found.
placed: the sentences are phrases with exact times (server/speech/translate.js): the words are only spread inside them.

Words Whisper left out (cfx_engine/takes.py), in two rounds:
listen: also writes `again`, the spots with speech but no words for it: [{wav, at}], a file for each beside times.json and
where in the audio it begins. What wav2vec2 heard is kept beside times.json (letters.npy), so that the next round needs no
model: loading it again took longer than everything else in that round.
again: answers.json is what Whisper heard in those files, [[{text, start, end}, ...], ...] with times in the whole audio. Words
that fit the sound better are taken in: then `from` says for every time which word it is, its number in words.json or
[spot, number in that answer]. `used` is how many spots were.
"""
import json
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the portable Python doesn't add a script's own folder

import numpy as np

from cfx_engine.audio import SAMPLE_RATE, read_wav
from cfx_engine.settings import Settings
from cfx_engine.spread import PAUSE_S, spread_words
from cfx_engine.vad import SileroVad, speech_regions, split_quiet
from cfx_engine.words import Word


def voice(audio, s):
    """Where someone speaks, without the pauses."""
    total = len(audio) / SAMPLE_RATE
    zones = speech_regions(SileroVad(s.vad_model).probabilities(audio), s.vad2(), total)
    return [(r.start, r.end) for r in split_quiet(zones, audio, total, PAUSE_S, min_speech=s.vad2_min_speech_ms / 1000)]


def write_wav(path, audio):
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes((audio.clip(-1, 1) * 32767).astype("<i2").tobytes())


def named(text, start, end, origin):
    w = Word(0, text, float(start), float(end))
    w.origin = origin
    return w


def time_all(audio, words, given, s, listen=False, answers=None, folder=None):
    times, info, more = [(a, b) for _, a, b in words], {"aligned": False, "why": "no English model"}, {}
    if (Path(s.english_align_dir) / "pytorch_model.bin").is_file():
        from cfx_engine.align import Letters, load_aligner
        from cfx_engine.english import time_words
        kept = folder / "letters.npy" if folder else None
        everywhere = np.load(kept) if answers is not None and kept.is_file() else None
        aligner = load_aligner(s.english_align_dir) if everywhere is None else Letters(s.english_align_dir)
        if listen or answers is not None:
            from cfx_engine.takes import Listener
            speech = speech_regions(SileroVad(s.vad_model).probabilities(audio), s.vad1(), len(audio) / SAMPLE_RATE)
            it = Listener([named(*w, n) for n, w in enumerate(words)], audio, speech, aligner, everywhere)
            info = it.listen()
            if answers is not None and info["aligned"]:
                info, more["used"] = it.take_in([[named(w["text"], w["start"], w["end"], [n, k]) for k, w in enumerate(a)] for n, a in enumerate(answers)], info)
                more["from"] = [w.origin for w in it.words]
                given = [given[w.origin] if isinstance(w.origin, int) else None for w in it.words]
            elif listen:
                more["again"] = []
                if it.spots and aligner.blank == aligner.vocab.get("<pad>"):
                    np.save(kept, it.everywhere)
                for n, spot in enumerate(it.spots):
                    a, b = it.span(spot)
                    write_wav(folder / f"again_{n}.wav", audio[int(a * SAMPLE_RATE):int(b * SAMPLE_RATE)])
                    more["again"].append({"wav": str(folder / f"again_{n}.wav"), "at": round(a, 3)})
            words = [(w.text, w.start, w.end) for w in it.words]
            times = [(a, b) for _, a, b in words]
        else:
            times, info = time_words(aligner, audio, words)
        if everywhere is None:
            print("device = " + aligner.device, flush=True)
    runs = info.pop("unsure", []) if info["aligned"] else [(0, len(words))]
    if runs:
        speech = voice(audio, s)
        for i, j in runs:
            lo = times[i - 1][1] if i else 0.0
            hi = times[j][0] if j < len(words) else len(audio) / SAMPLE_RATE
            times[i:j] = spread_words(words[i:j], speech, given[i:j], lo, max(lo, hi))
    info.pop("scores", None)
    return times, {**info, **more, "spread": sum(j - i for i, j in runs)}


def spread_placed(audio, words, given, s):
    times = spread_words(words, voice(audio, s), given, exact=True)
    return times, {"aligned": False, "why": "translated", "spread": len(times)}


if __name__ == "__main__":
    wav, heard, models, out = sys.argv[1:5]
    said = json.loads(Path(heard).read_text("utf-8"))
    how = sys.argv[5] if len(sys.argv) > 5 else ""
    more = {"listen": True, "folder": Path(out).parent} if how == "listen" else {"answers": json.loads(Path(sys.argv[6]).read_text("utf-8")), "folder": Path(out).parent} if how == "again" else {}
    place = spread_placed if how == "placed" else time_all
    times, info = place(read_wav(Path(wav)), [(w["text"], float(w["start"]), float(w["end"])) for w in said],
                        [tuple(w["sentence"]) if w.get("sentence") else None for w in said], Settings(models=Path(models)), **more)
    Path(out).write_text(json.dumps({**info, "times": [[round(a, 3), round(b, 3)] for a, b in times]}), "utf-8")
