"""The words of one audio file, heard by IndicConformer, with word times from wav2vec2 alignment.

    python -s -E -X utf8 -u hear.py <16 kHz mono wav> <language code> <work folder> <models folder>

Prints "device = cuda" (the NVIDIA card) or "device = cpu", "progress = <0..1>" lines while it hears, and writes <work folder>/words.json: [{text, start, end, p}].
"""
import json
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the portable Python doesn't add a script's own folder

from cfx_engine import languages
from cfx_engine.align import load_aligner
from cfx_engine.audio import read_wav
from cfx_engine.indic import device, fit_phrase_ends, load_model, transcribe_chunks, unaligned_words
from cfx_engine.settings import Settings
from cfx_engine.vad import SileroVad, chunk_regions, compact_audio, speech_regions, split_quiet
from cfx_engine.words import TranscribeError, drop_instant_runs


def progress(frac: float) -> None:
    print(f"progress = {frac:.3f}", flush=True)


def hear(wav: Path, code: str, work: Path, s: Settings) -> list:
    audio = read_wav(wav)
    total_s = len(audio) / 16000
    probs = SileroVad(s.vad_model).probabilities(audio)
    speech = speech_regions(probs, s.vad1(), total_s)
    if not speech:
        raise TranscribeError("No speech was found in the audio.")
    # the pauses inside speech, by loudness: on phone and room audio Silero keeps scoring "speech" through them
    pauses = split_quiet(speech_regions(probs, s.vad2(), total_s), audio, total_s, s.vad2_min_silence_ms / 1000,
                         min_speech=s.vad2_min_speech_ms / 1000)
    chunks = chunk_regions(speech, probs, s.indic_chunk_s)
    pieces = [compact_audio(audio, regions, s.spacer_ms) for regions in chunks]
    language = languages.resolve(code)
    # The Hindi aligner reads Devanagari and the Brahmic scripts mapped onto it; Urdu, Kashmiri, Manipuri and
    # Santali keep IndicConformer's own CTC word times.
    aligner = load_aligner(s.align_model_dir) if s.indic_align and languages.alignable(language) else None
    print("device = " + device(load_model(s.indic_model_dir, s.indic_threads)), flush=True)
    words, raw = transcribe_chunks(pieces, model_dir=s.indic_model_dir, language=language, threads=s.indic_threads,
                                   cancel=threading.Event(), aligner=aligner, on_chunk=lambda n, k: progress(n / k))
    (work / "indic_raw.json").write_text(json.dumps(raw, ensure_ascii=False, indent=1), "utf-8")
    loose = unaligned_words(words, raw)  # alignment puts words where the audio is; CTC marks need the patch
    if loose:
        fit_phrase_ends(loose, pauses)
    words, _ = drop_instant_runs(words)
    return words


if __name__ == "__main__":
    wav, code, work, models = sys.argv[1:5]
    heard = hear(Path(wav), code, Path(work), Settings(models=Path(models)))
    out = [{"text": w.text, "start": round(w.start, 3), "end": round(w.end, 3), "p": round(w.prob, 2)} for w in heard]
    (Path(work) / "words.json").write_text(json.dumps(out, ensure_ascii=False), "utf-8")
    progress(1)
