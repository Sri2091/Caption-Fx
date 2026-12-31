"""Word times by forced alignment with a wav2vec2 CTC model (AI4Bharat IndicWav2Vec Hindi).

IndicConformer decides WHAT was said; this decides WHEN. Its CTC marks can sit 0.3–2 s off next to
pauses (C0402 "फैक्टर", C0507 "करो", C0451 "बटन"), which puts cut points in the wrong place. Here the
words IndicConformer wrote are aligned, character by character, to wav2vec2's 20 ms frames with Viterbi
(every character must sit where the audio says it is), and each word gets its first and last frame.

Model (gated, Apache-2.0): huggingface.co/ai4bharat/indicwav2vec-hindi, in Settings.align_model_dir.
Needs torch and transformers.
"""

from __future__ import annotations

import json
import threading
import unicodedata
from pathlib import Path

import numpy as np

from .audio import SAMPLE_RATE
from .words import TranscribeError

STRIDE = 320  # wav2vec2 feature encoder: one frame per 20 ms at 16 kHz


def gpu_device(torch) -> str:
    """"cuda" when an NVIDIA GPU is usable (Windows/Linux), else "cpu".
    CFX_DEVICE=cpu forces the CPU."""
    import os
    if os.environ.get("CFX_DEVICE", "").lower() == "cpu":
        return "cpu"
    try:
        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


class Aligner:
    def __init__(self, model_dir: str):
        root = Path(model_dir)
        if not (root / "vocab.json").is_file():
            raise TranscribeError(f"Alignment model missing in {root} (vocab.json not found).")
        try:
            import torch
            from transformers import Wav2Vec2ForCTC
        except ImportError as exc:
            raise TranscribeError("Word alignment needs torch and transformers in the server venv.") from exc
        self.torch = torch
        self.device = gpu_device(torch)
        self.model = Wav2Vec2ForCTC.from_pretrained(str(root)).eval().to(self.device)
        self._read_letters(root)
        if self.blank is None:
            self.blank = self.model.config.pad_token_id
        pre = root / "preprocessor_config.json"
        self.normalize_audio = json.loads(pre.read_text("utf-8")).get("do_normalize", True) if pre.is_file() else True
        self.lock = threading.Lock()

    def _read_letters(self, root: Path) -> None:
        self.vocab: dict[str, int] = json.loads((root / "vocab.json").read_text("utf-8"))
        self.blank = self.vocab.get("<pad>")
        self.sep = self.vocab.get("|")

    def emissions(self, audio: np.ndarray) -> np.ndarray:
        """(frames × vocab) log-probs, one frame per 20 ms."""
        torch = self.torch
        x = np.asarray(audio, dtype=np.float32)
        if self.normalize_audio:
            x = (x - x.mean()) / np.sqrt(x.var() + 1e-7)
        with self.lock, torch.inference_mode():
            try:
                return self._logp(torch.from_numpy(x).unsqueeze(0))
            except torch.OutOfMemoryError:  # long chunk on a small GPU: finish this run on the CPU
                if self.device == "cpu":
                    raise
                torch.cuda.empty_cache()
                self.device = "cpu"
                self.model = self.model.to("cpu")
                return self._logp(torch.from_numpy(x).unsqueeze(0))

    def _logp(self, x) -> np.ndarray:
        logits = self.model(x.to(self.device)).logits[0]
        out = self.torch.log_softmax(logits.float(), dim=-1).cpu().numpy()
        if self.device != "cpu":  # hand the activations back: IndicConformer (onnxruntime) shares the GPU
            del logits
            self.torch.cuda.empty_cache()
        return out

    def char_ids(self, word: str) -> list[int]:
        """The word's characters as vocab ids; characters the model doesn't know are skipped."""
        out = []
        for ch in unicodedata.normalize("NFC", word):
            if ch in self.vocab:
                out.append(self.vocab[ch])
            else:  # e.g. "ज़" → "ज" + nukta
                out += [self.vocab[c] for c in unicodedata.normalize("NFD", ch) if c in self.vocab]
        return out


class Letters(Aligner):
    """An Aligner that only knows its alphabet, for audio whose emissions are there already: no torch, no model, no
    graphics card."""

    def __init__(self, model_dir: str):
        self.device = "none"
        self._read_letters(Path(model_dir))

    def emissions(self, audio: np.ndarray) -> np.ndarray:
        raise TranscribeError("The alignment model is not loaded.")


def coverage(aligner: Aligner, words: list[str]) -> float:
    """Share of the words' letters (and vowel signs) the aligner has in its alphabet."""
    letters = [ch for w in words for ch in unicodedata.normalize("NFC", w) if unicodedata.category(ch)[0] in "LM"]
    if not letters:
        return 0.0
    return sum(1 for ch in letters if aligner.char_ids(ch)) / len(letters)


def forced_align(logp: np.ndarray, tokens: list[int], blank: int) -> list[tuple[int, int]] | None:
    """CTC Viterbi alignment. Returns (first_frame, last_frame) per token, or None when the
    tokens can't fit in the frames."""
    T, L = logp.shape[0], len(tokens)
    if L == 0:
        return []
    ext = [blank]
    for t in tokens:
        ext += [t, blank]
    S = len(ext)
    ext_a = np.array(ext)
    # a state may also be entered from two back: a token after a blank, unless it repeats the token before
    skip = np.zeros(S, dtype=bool)
    skip[3::2] = ext_a[3::2] != ext_a[1:-2:2]
    neg = -1e30
    dp = np.full(S, neg)
    dp[0], dp[1] = logp[0, ext[0]], logp[0, ext[1]]
    back = np.zeros((T, S), dtype=np.int8)  # 0 = stay, 1 = from s-1, 2 = from s-2
    emit = logp[:, ext_a]
    for t in range(1, T):
        stay = dp
        one = np.concatenate(([neg], dp[:-1]))
        two = np.where(skip, np.concatenate(([neg, neg], dp[:-2])), neg)
        best = np.maximum(stay, np.maximum(one, two))
        back[t] = np.where(best == stay, 0, np.where(best == one, 1, 2))
        dp = best + emit[t]
    end = S - 1 if dp[S - 1] >= dp[S - 2] else S - 2
    if dp[end] <= neg / 2:
        return None
    states = np.empty(T, dtype=np.int64)
    s = end
    for t in range(T - 1, -1, -1):
        states[t] = s
        s -= int(back[t, s])
    spans: list[list[int]] = [[-1, -1] for _ in range(L)]
    for t, st in enumerate(states):
        if st % 2:
            k = st // 2
            if spans[k][0] < 0:
                spans[k][0] = t
            spans[k][1] = t
    if any(a < 0 for a, _ in spans):
        return None
    return [(a, b) for a, b in spans]


def align_words(aligner: Aligner, audio: np.ndarray, words: list[tuple[str, float, float]]
                ) -> list[tuple[float, float]] | None:
    """New (start, end) for every word, in the same time as `audio`. Words with no character the
    model knows are placed between their neighbours. None = alignment impossible (keep the old times)."""
    if not words:
        return []
    logp = aligner.emissions(audio)
    ids = [aligner.char_ids(w) for w, _, _ in words]
    tokens: list[int] = []
    owner: list[int] = []
    for n, chars in enumerate(ids):
        if not chars:
            continue
        if tokens and aligner.sep is not None:
            tokens.append(aligner.sep)
            owner.append(-1)
        tokens += chars
        owner += [n] * len(chars)
    spans = forced_align(logp, tokens, aligner.blank)
    if spans is None:
        return None
    step = STRIDE / SAMPLE_RATE
    out: list[tuple[float, float] | None] = [None] * len(words)
    for n in range(len(words)):
        mine = [spans[i] for i, o in enumerate(owner) if o == n]
        if mine:
            out[n] = (mine[0][0] * step, (mine[-1][1] + 1) * step)
    for n, t in enumerate(out):  # words the model can't spell: squeeze in between neighbours
        if t is None:
            prev = next((out[k][1] for k in range(n - 1, -1, -1) if out[k]), 0.0)
            nxt = next((out[k][0] for k in range(n + 1, len(out)) if out[k]), max(prev, len(audio) / SAMPLE_RATE))
            out[n] = (prev, max(prev, nxt))
    return [t for t in out]  # type: ignore[misc]


_ALIGNERS: dict[str, Aligner] = {}
_ALIGNERS_LOCK = threading.Lock()


def load_aligner(model_dir: str) -> Aligner:
    with _ALIGNERS_LOCK:
        if model_dir not in _ALIGNERS:
            _ALIGNERS[model_dir] = Aligner(model_dir)
        return _ALIGNERS[model_dir]

