"""Word-level transcript from AI4Bharat IndicConformer 600M (multilingual, hybrid CTC/RNNT).

Only the CTC head is used. It scores every encoder frame on its own, with no decoder
writing "tidy" text, so a phrase said twice is written twice and nothing is stretched
over a gap. Word times come from the frames where the word's tokens fire.

Output is Devanagari only (English words come back transliterated: "बॉन्ड्स") and has
no punctuation.

Model (gated, MIT): huggingface.co/ai4bharat/indic-conformer-600m-multilingual, kept in
Settings.indic_model_dir. Runs the repo's ONNX encoder + CTC decoder with onnxruntime and
its TorchScript preprocessor with torch — not the repo's Python code.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np

from .audio import SAMPLE_RATE
from .words import TranscribeError, Word, _repair_monotonic
from .vad import TimeMap

FRAME_S = 0.08  # encoder frame: 10 ms features, 8× subsampling (the repo's FRAME_DURATION_MS)
WORD_START = "▁"  # SentencePiece marks the first piece of a word
UNK = "<unk>"
MAX_WORDS_PER_S = 6.0  # fast Hinglish speech; a re-timed phrase end may not go faster
END_GROW_S = 0.24  # a CTC spike sits inside the word: let its end run on this far (not into the next word)
START_BACK_S = 0.04  # ...and its start a little earlier
MIN_ALIGN_COVERAGE = 0.6  # share of a chunk's letters the aligner must know before its times are used


@dataclass
class Token:
    text: str
    first: int  # frame indices, inclusive
    last: int
    prob: float


class IndicModel:
    def __init__(self, model_dir: str, threads: int = 0):
        root = Path(model_dir)
        assets = root / "assets"
        need = [assets / n for n in ("encoder.onnx", "ctc_decoder.onnx", "preprocessor.ts", "vocab.json",
                                     "language_masks.json")]
        missing = [p.name for p in need if not p.is_file()]
        if missing:
            raise TranscribeError(f"IndicConformer files missing in {root}: {', '.join(missing)}")
        try:
            import onnxruntime as ort
            import torch
        except ImportError as exc:
            raise TranscribeError("IndicConformer needs torch and onnxruntime in the server venv.") from exc
        self.torch = torch
        opts = ort.SessionOptions()
        # errors only: the CUDA provider's "Memcpy nodes are added" warning is harmless, and on Windows
        # onnxruntime writes it to server.log as UTF-16 (unreadable)
        opts.log_severity_level = 3
        if threads:
            opts.intra_op_num_threads = threads
        providers = _providers(ort, torch)
        self.encoder = ort.InferenceSession(str(assets / "encoder.onnx"), opts, providers=providers)
        self.ctc = ort.InferenceSession(str(assets / "ctc_decoder.onnx"), opts, providers=providers)
        self.preprocessor = torch.jit.load(str(assets / "preprocessor.ts"), map_location="cpu")
        self.preprocessor.eval()
        self.vocab: dict[str, list[str]] = json.loads((assets / "vocab.json").read_text("utf-8"))
        self.masks: dict[str, list[bool]] = json.loads((assets / "language_masks.json").read_text("utf-8"))
        self.lock = threading.Lock()  # one decode at a time per process

    def logprobs(self, audio: np.ndarray, lang: str) -> tuple[np.ndarray, float]:
        """(frames × language vocab + blank) log-probs and the frame step in seconds."""
        if lang not in self.vocab:
            raise TranscribeError(f"IndicConformer has no language '{lang}'.")
        torch = self.torch
        wav = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32)).unsqueeze(0)
        with self.lock, torch.inference_mode():
            feats, feat_len = self.preprocessor(input_signal=wav, length=torch.tensor([wav.shape[-1]]))
            enc_out, enc_len = self.encoder.run(
                ["outputs", "encoded_lengths"],
                {"audio_signal": feats.numpy(), "length": feat_len.numpy()})
            logits = self.ctc.run(["logprobs"], {"encoder_output": enc_out})[0]
        frames = int(np.asarray(enc_len).reshape(-1)[0])
        logits = logits[0, :frames][:, np.asarray(self.masks[lang], dtype=bool)]
        logits = logits - _logsumexp(logits)  # renormalise over this language's tokens
        return logits, FRAME_S


def _providers(ort, torch) -> list:
    """CUDA first when onnxruntime-gpu and an NVIDIA GPU are there (CPU stays as the fallback).
    onnxruntime-gpu borrows the CUDA 12 / cuDNN 9 DLLs that a cu12x torch wheel ships in torch/lib.
    CFX_DEVICE=cpu forces the CPU."""
    import os
    cpu = ["CPUExecutionProvider"]
    if os.environ.get("CFX_DEVICE", "").lower() == "cpu":
        return cpu
    if "CUDAExecutionProvider" not in ort.get_available_providers():
        return cpu
    try:
        if not torch.cuda.is_available():
            return cpu
        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls(directory=os.path.join(os.path.dirname(torch.__file__), "lib"))
    except Exception:
        return cpu
    cuda = {"cudnn_conv_algo_search": "HEURISTIC",  # chunk lengths vary: skip the per-shape search
            "arena_extend_strategy": "kSameAsRequested"}  # 6 GB cards: don't grow the pool in big steps
    return [("CUDAExecutionProvider", cuda)] + cpu


def _logsumexp(x: np.ndarray) -> np.ndarray:
    m = x.max(axis=-1, keepdims=True)
    return m + np.log(np.exp(x - m).sum(axis=-1, keepdims=True))


def ctc_tokens(logprobs: np.ndarray, vocab: list[str]) -> list[Token]:
    """Greedy CTC: one Token per run of the same non-blank id. Blank = the last id."""
    blank = logprobs.shape[1] - 1
    ids = logprobs.argmax(axis=1)
    out: list[Token] = []
    prev = blank
    for t, i in enumerate(ids):
        i = int(i)
        if i != blank and i == prev and out:
            out[-1].last = t
            out[-1].prob = max(out[-1].prob, float(np.exp(logprobs[t, i])))
        elif i != blank:
            out.append(Token(vocab[i], t, t, float(np.exp(logprobs[t, i]))))
        prev = i
    return out


def tokens_to_words(tokens: list[Token], step: float) -> list[tuple[str, float, float, float]]:
    """(text, start, end, prob) per word, in the decoded audio's time."""
    groups: list[list[Token]] = []
    for tok in tokens:
        if not groups or tok.text.startswith(WORD_START):
            groups.append([tok])
        else:
            groups[-1].append(tok)
    words = []
    for g in groups:
        text = "".join(t.text for t in g if t.text != UNK).replace(WORD_START, "").strip()
        if not text:
            continue
        words.append([text, g[0].first * step, (g[-1].last + 1) * step, float(np.mean([t.prob for t in g]))])
    for n, w in enumerate(words):
        prev_end = words[n - 1][2] if n else 0.0
        nxt = words[n + 1][1] if n + 1 < len(words) else float("inf")
        w[1] = max(prev_end, w[1] - START_BACK_S)
        w[2] = max(w[2], min(w[2] + END_GROW_S, nxt))
    return [tuple(w) for w in words]


def fit_phrase_ends(words: list[Word], speech: list, lead_s: float = 0.3, window_s: float = 1.5) -> int:
    """CTC fires the last words before a pause late — into the pause (vs Whisper DTW: phrase
    ends +0.3 s median, starts and middles ±0.04 s). A cut that starts on such a word then misses
    it (C0402 "कर लेना", C0525 "हुआ"). For every pause between strict-VAD speech regions, the
    phrase's last `window_s` of words is squeezed back so it ends where the speech ends. Words
    starting within `lead_s` of the next region belong to it (CTC fires onsets a little early).
    Returns the number of phrases re-timed."""
    fixed = 0
    for cur, nxt in zip(speech, speech[1:]):
        g0, g1 = cur.end, nxt.start
        run = [w for w in words if cur.start - lead_s <= w.start < g1 - lead_s]
        if not run or run[-1].end <= g0:
            continue
        tail = [w for w in run if w.start >= g0 - window_s] or run[-1:]
        a, b = tail[0].start, tail[-1].end
        # CTC also fires a phrase's first words EARLY, into the pause before it (C0524: "ऐसे तीन"
        # 0.6 s before the speech, after a crew "डन"). Squeezing those back would cram them into
        # the crew word, faster than anyone speaks — so only squeeze to a real speaking rate.
        if len(tail) > MAX_WORDS_PER_S * (g0 - a):
            continue
        k = (g0 - a) / (b - a)
        for w in tail:
            w.start = a + (w.start - a) * k
            w.end = a + (w.end - a) * k
        fixed += 1
    _repair_monotonic(words)
    return fixed


_MODELS: dict[tuple[str, int], IndicModel] = {}
_MODELS_LOCK = threading.Lock()


def load_model(model_dir: str, threads: int = 0) -> IndicModel:
    with _MODELS_LOCK:
        key = (model_dir, threads)
        if key not in _MODELS:
            _MODELS[key] = IndicModel(model_dir, threads)
        return _MODELS[key]


def device(model: IndicModel) -> str:
    """What it really runs on: onnxruntime goes on without the card, silently, when it can't use it."""
    return "cuda" if "CUDAExecutionProvider" in model.encoder.get_providers() else "cpu"


def transcribe_chunks(
    chunks: list[tuple[np.ndarray, TimeMap]],
    *,
    model_dir: str,
    language: str = "hi",
    threads: int = 0,
    cancel: threading.Event | None = None,
    on_chunk: Callable[[int, int], None] | None = None,
    aligner=None,
) -> tuple[list[Word], list[dict]]:
    """Words in original-range time for compacted speech chunks, plus per-chunk raw output
    (for the work folder). With an `aligner` (align.py) the words' times come from forced
    alignment instead of IndicConformer's own CTC marks."""
    from .languages import to_devanagari

    model = load_model(model_dir, threads)
    if language not in model.vocab:
        raise TranscribeError(f"IndicConformer has no language '{language}'.")
    lang = language
    words: list[Word] = []
    raw: list[dict] = []
    for n, (audio, time_map) in enumerate(chunks):
        if cancel is not None and cancel.is_set():
            raise TranscribeError("Cancelled.")
        if on_chunk:
            on_chunk(n, len(chunks))
        if len(audio) < SAMPLE_RATE // 10:
            continue
        logprobs, step = model.logprobs(audio, lang)
        tokens = ctc_tokens(logprobs, model.vocab[lang])
        chunk_words = tokens_to_words(tokens, step)
        entry = {"chunk": n, "frame_s": round(step, 5), "frames": int(logprobs.shape[0]),
                 "words": [[t, round(a, 3), round(b, 3), round(p, 3)] for t, a, b, p in chunk_words]}
        if aligner is not None and chunk_words:
            from .align import align_words, coverage
            # the Hindi aligner reads Devanagari: other Brahmic scripts are mapped onto it, letter for letter
            spelled = [(to_devanagari(t), a, b) for t, a, b, _ in chunk_words]
            cover = coverage(aligner, [t for t, _, _ in spelled])
            entry["aligner_coverage"] = round(cover, 3)
            # mostly letters it can't read (English in Latin letters, another script): keep CTC times
            times = align_words(aligner, audio, spelled) if cover >= MIN_ALIGN_COVERAGE else None
            entry["aligned"] = times is not None
            if times is not None:
                chunk_words = [(t, a, b, p) for (t, _, _, p), (a, b) in zip(chunk_words, times)]
                entry["aligned_words"] = [[t, round(a, 3), round(b, 3)] for t, a, b, _ in chunk_words]
        raw.append(entry)
        entry["word_range"] = [len(words), len(words) + len(chunk_words)]  # this chunk's words (end exclusive)
        for text, a, b, p in chunk_words:
            t0, t1 = time_map.to_original(a), time_map.to_original(b)
            words.append(Word(len(words), text, t0, max(t1, t0 + 0.02), p))
    _repair_monotonic(words)
    return words, raw


def unaligned_words(words: list[Word], raw: list[dict]) -> list[Word]:
    """Words still on IndicConformer's own CTC times (no aligner, or a chunk it couldn't read)."""
    out: list[Word] = []
    for e in raw:
        if not e.get("aligned"):
            a, b = e.get("word_range", [0, 0])
            out += words[a:b]
    return out
