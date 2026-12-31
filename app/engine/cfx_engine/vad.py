"""Silero VAD (ONNX, no PyTorch).

The model runs ONCE per job and its per-frame speech probabilities are kept.
Pass 1 (gentle) and pass 2 (strict) are just two different thresholds /
silence rules applied to the same probabilities, so the strict pass costs
nothing and needs no second audio extraction.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .settings import VadParams
from .audio import SAMPLE_RATE

WINDOW = 512  # samples per Silero frame at 16 kHz (32 ms)
CONTEXT = 64
FRAME_S = WINDOW / SAMPLE_RATE


@dataclass(frozen=True)
class Region:
    start: float
    end: float

    @property
    def duration(self) -> float:
        return self.end - self.start

    def to_list(self) -> list[float]:
        return [round(self.start, 3), round(self.end, 3)]


class SileroVad:
    def __init__(self, model_path: str):
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.inter_op_num_threads = 1
        opts.intra_op_num_threads = 1
        try:
            self.session = ort.InferenceSession(model_path, sess_options=opts,
                                                providers=["CPUExecutionProvider"])
        except Exception as exc:  # noqa: BLE001 — onnxruntime raises several types
            raise RuntimeError(
                f"Could not load Silero VAD model at {model_path}. "
                "Run the installer again (it installs the 'silero-vad' package)."
            ) from exc

    def probabilities(self, audio: np.ndarray, cancel=None) -> np.ndarray:
        """Speech probability for every 32 ms frame of 16 kHz mono audio."""
        n_frames = int(np.ceil(len(audio) / WINDOW))
        padded = np.zeros(n_frames * WINDOW, dtype=np.float32)
        padded[: len(audio)] = audio
        state = np.zeros((2, 1, 128), dtype=np.float32)
        context = np.zeros((1, CONTEXT), dtype=np.float32)
        sr = np.array(SAMPLE_RATE, dtype=np.int64)
        probs = np.empty(n_frames, dtype=np.float32)
        for i in range(n_frames):
            if cancel is not None and i % 128 == 0 and cancel.is_set():
                raise RuntimeError("Cancelled.")
            chunk = padded[i * WINDOW:(i + 1) * WINDOW][None, :]
            x = np.concatenate([context, chunk], axis=1)
            out, state = self.session.run(None, {"input": x, "state": state, "sr": sr})
            probs[i] = float(out[0][0])
            context = x[:, -CONTEXT:]
        return probs


def speech_regions(probs: np.ndarray, params: VadParams, total_s: float) -> list[Region]:
    """Silero's get_speech_timestamps rules, applied to stored probabilities."""
    threshold = params.threshold
    neg_threshold = max(threshold - 0.15, 0.01)
    min_silence = params.min_silence_ms / 1000
    min_speech = params.min_speech_ms / 1000
    pad = params.pad_ms / 1000

    raw: list[list[float]] = []
    triggered = False
    start = 0.0
    temp_end = 0.0
    for i, p in enumerate(probs):
        t = i * FRAME_S
        if p >= threshold and temp_end:
            temp_end = 0.0
        if p >= threshold and not triggered:
            triggered, start = True, t
            continue
        if p < neg_threshold and triggered:
            if not temp_end:
                temp_end = t
            if t - temp_end < min_silence:
                continue
            if temp_end - start > min_speech:
                raw.append([start, temp_end])
            triggered, temp_end = False, 0.0
    if triggered and total_s - start > min_speech:
        raw.append([start, total_s])

    # Pad, splitting the silence evenly when two regions are close.
    for i, seg in enumerate(raw):
        if i == 0:
            seg[0] = max(0.0, seg[0] - pad)
        if i < len(raw) - 1:
            nxt = raw[i + 1]
            silence = nxt[0] - seg[1]
            if silence < 2 * pad:
                seg[1] += silence / 2
                nxt[0] = max(0.0, nxt[0] - silence / 2)
            else:
                seg[1] = min(total_s, seg[1] + pad)
                nxt[0] = max(0.0, nxt[0] - pad)
        else:
            seg[1] = min(total_s, seg[1] + pad)
    return [Region(s, e) for s, e in raw if e > s]


HOP_S = 0.01  # loudness envelope step for refine_edges
EDGE_LEAD_S = 0.30  # refine_edges: a region's start moves back at most this far
EDGE_TAIL_S = 0.45  # ... and its end forward at most this far (vowel tails decay slowly)
EDGE_GAP_FRAMES = 3  # quiet 10 ms frames bridged inside a sound (a stop consonant's closure)


def loudness(audio: np.ndarray) -> np.ndarray:
    """RMS level in dB of every 10 ms of 16 kHz audio."""
    n = int(HOP_S * SAMPLE_RATE)
    k = len(audio) // n
    if k == 0:
        return np.zeros(0, dtype=np.float32)
    frames = np.asarray(audio[: k * n], dtype=np.float32).reshape(k, n)
    return 20 * np.log10(np.sqrt((frames ** 2).mean(axis=1)) + 1e-6)


def voiced_frames(audio: np.ndarray) -> np.ndarray:
    """10 ms frames clearly above this recording's own noise floor (adapts to room noise)."""
    db = loudness(audio)
    if len(db) < 20:
        return np.zeros(len(db), dtype=bool)
    floor, peak = np.percentile(db, 10), np.percentile(db, 95)
    return db > floor + max(6.0, 0.2 * (peak - floor))


def refine_edges(regions: list[Region], audio: np.ndarray, total_s: float,
                 max_lead: float = EDGE_LEAD_S, max_tail: float = EDGE_TAIL_S) -> list[Region]:
    """Silero's speech probability rises after a word's first sound and falls before its last one
    (soft consonants, breathy or decaying vowel tails), so a cut at a VAD edge clips the word.
    Each region's start moves back, and its end forward, over frames that are still well above the
    noise floor (short dips inside a sound are bridged). Regions that then touch are merged."""
    if not regions:
        return []
    voiced = voiced_frames(audio)
    if not voiced.any():
        return list(regions)
    n = len(voiced)
    out: list[Region] = []
    for r in regions:
        a = min(n, max(0, int(r.start / HOP_S)))
        lo, j, miss = max(0, a - int(round(max_lead / HOP_S))), a - 1, 0
        while j >= lo:
            if voiced[j]:
                a, miss = j, 0
            else:
                miss += 1
                if miss > EDGE_GAP_FRAMES:
                    break
            j -= 1
        b = min(n, max(0, int(np.ceil(r.end / HOP_S))))
        hi, j, miss = min(n, b + int(round(max_tail / HOP_S))), b, 0
        while j < hi:
            if voiced[j]:
                b, miss = j + 1, 0
            else:
                miss += 1
                if miss > EDGE_GAP_FRAMES:
                    break
            j += 1
        start, end = min(r.start, a * HOP_S), min(total_s, max(r.end, b * HOP_S))
        if out and start <= out[-1].end:
            out[-1] = Region(out[-1].start, max(out[-1].end, end))
        else:
            out.append(Region(max(0.0, start), end))
    return out


QUIET_DB = 25.0  # split_quiet: a pause is this many dB under the speaker's own loud level (or quieter)


def _runs(mask: np.ndarray) -> list[list[int]]:
    """[start, end) index pairs of the True runs in a boolean array."""
    edges = np.diff(np.r_[False, mask, False].astype(np.int8))
    return [[int(a), int(b)] for a, b in zip(np.where(edges == 1)[0], np.where(edges == -1)[0])]


def split_quiet(zones: list[Region], audio: np.ndarray, total_s: float, min_pause: float,
                quiet_db: float = QUIET_DB, min_speech: float = 0.09) -> list[Region]:
    """Silero says WHERE someone talks (zones), but on phone / room audio it holds its speech score
    (0.8–1.0) through pauses of half a second and more, so its regions keep the pauses. Inside each
    zone the pauses are found by loudness instead: sound more than `quiet_db` under the speaker's own
    loud level for at least `min_pause` (shorter dips — stop consonants, quick breaths — are bridged).
    Speech edges follow the sound, up to EDGE_LEAD_S / EDGE_TAIL_S outside the zone. Loud sound outside
    every zone (a knock, traffic) is not speech; a zone with no loud sound (very soft speech) is kept."""
    db = loudness(audio)
    if not zones or len(db) < 20:
        return list(zones)
    n = len(db)
    zone_idx = [(max(0, int(z.start / HOP_S)), min(n, int(np.ceil(z.end / HOP_S)))) for z in zones]
    inside = np.concatenate([db[a:b] for a, b in zone_idx if b > a] or [db])
    voice = float(np.percentile(inside, 95))
    gate = max(float(np.percentile(db, 10)) + 6.0, voice - quiet_db)
    runs: list[list[int]] = []
    for a, b in _runs(db > gate):
        if runs and (a - runs[-1][1]) * HOP_S < min_pause:
            runs[-1][1] = b
        else:
            runs.append([a, b])
    lead, tail = int(round(EDGE_LEAD_S / HOP_S)), int(round(EDGE_TAIL_S / HOP_S))
    spans: list[Region] = []
    for (za, zb), z in zip(zone_idx, zones):
        hits = [(max(a, za - lead), min(b, zb + tail)) for a, b in runs if a < zb and b > za]
        if not hits:
            spans.append(z)
            continue
        spans += [Region(a * HOP_S, min(total_s, b * HOP_S)) for a, b in hits if (b - a) * HOP_S >= min_speech]
    spans.sort(key=lambda r: r.start)
    merged: list[Region] = []
    for r in spans:
        if merged and r.start <= merged[-1].end:
            merged[-1] = Region(merged[-1].start, max(merged[-1].end, r.end))
        else:
            merged.append(r)
    return merged


@dataclass
class TimeMap:
    """Maps time in the compacted (silence-removed) Whisper audio back to
    time in the original range. pieces: (compact_start, compact_end, orig_start)."""

    pieces: list[tuple[float, float, float]]

    def to_original(self, t: float) -> float:
        if not self.pieces:
            return t
        for cs, ce, os_ in self.pieces:
            if cs <= t <= ce:
                return os_ + (t - cs)
        # Inside a spacer gap → snap to the nearest real audio edge.
        best = min(self.pieces, key=lambda p: min(abs(t - p[0]), abs(t - p[1])))
        cs, ce, os_ = best
        return os_ if abs(t - cs) <= abs(t - ce) else os_ + (ce - cs)

    def to_dict(self) -> list[list[float]]:
        return [[round(a, 4), round(b, 4), round(c, 4)] for a, b, c in self.pieces]


def compact_audio(audio: np.ndarray, regions: list[Region], spacer_ms: int) -> tuple[np.ndarray, TimeMap]:
    """Concatenate speech regions with short silent spacers for Whisper."""
    spacer = np.zeros(int(SAMPLE_RATE * spacer_ms / 1000), dtype=np.float32)
    parts: list[np.ndarray] = []
    pieces: list[tuple[float, float, float]] = []
    cursor = 0.0
    for i, r in enumerate(regions):
        a, b = int(r.start * SAMPLE_RATE), int(r.end * SAMPLE_RATE)
        chunk = audio[a:b]
        if not len(chunk):
            continue
        if parts:
            parts.append(spacer)
            cursor += len(spacer) / SAMPLE_RATE
        parts.append(chunk)
        dur = len(chunk) / SAMPLE_RATE
        pieces.append((cursor, cursor + dur, a / SAMPLE_RATE))
        cursor += dur
    if not parts:
        return np.zeros(0, dtype=np.float32), TimeMap([])
    return np.concatenate(parts), TimeMap(pieces)


def chunk_regions(regions: list[Region], probs: np.ndarray, max_s: float) -> list[list[Region]]:
    """Group speech regions into Whisper chunks of at most `max_s` seconds of speech.
    Chunks only break in silence between regions; a single region longer than
    `max_s` (non-stop talking) is split at its quietest frame in the last 20 %."""
    pieces: list[Region] = []
    for r in regions:
        start = r.start
        while r.end - start > max_s:
            lo, hi = int((start + 0.8 * max_s) / FRAME_S), int((start + max_s) / FRAME_S)
            window = probs[lo:hi]
            cut = (lo + int(np.argmin(window))) * FRAME_S if len(window) else start + max_s
            pieces.append(Region(start, cut))
            start = cut
        pieces.append(Region(start, r.end))
    chunks: list[list[Region]] = []
    used = 0.0
    for p in pieces:
        if chunks and used + p.duration <= max_s:
            chunks[-1].append(p)
            used += p.duration
        else:
            chunks.append([p])
            used = p.duration
    return chunks
