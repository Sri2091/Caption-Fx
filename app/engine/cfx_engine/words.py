"""A heard word and the clean-ups every word list gets."""

from __future__ import annotations

from dataclasses import asdict, dataclass


class TranscribeError(RuntimeError):
    pass


@dataclass
class Word:
    index: int
    text: str
    start: float  # seconds from the start of the audio
    end: float
    prob: float = 1.0

    def to_dict(self) -> dict:
        d = asdict(self)
        d["start"], d["end"], d["prob"] = round(self.start, 3), round(self.end, 3), round(self.prob, 3)
        return d


def _repair_monotonic(words: list[Word]) -> None:
    """Every word starts at or after the one before it and lasts at least 20 ms."""
    for i in range(1, len(words)):
        if words[i].start < words[i - 1].start:
            words[i].start = words[i - 1].start
        if words[i].end < words[i].start:
            words[i].end = words[i].start + 0.02
    for i, w in enumerate(words):
        w.index = i


def drop_instant_runs(words: list[Word], minimum: int = 3, width: float = 0.1) -> tuple[list[Word], list[list[Word]]]:
    """A run of words all on one instant, with no audio under it, is a phantom: left out (and returned apart)."""
    kept: list[Word] = []
    dropped: list[list[Word]] = []
    i = 0
    while i < len(words):
        j = i
        while (j + 1 < len(words) and abs(words[j + 1].start - words[i].start) < 1e-3
               and words[j + 1].end - words[j + 1].start <= width):
            j += 1
        run = words[i:j + 1]
        if len(run) >= minimum and run[0].end - run[0].start <= width:
            dropped.append(run)
        else:
            kept.extend(run)
        i = j + 1
    for n, w in enumerate(kept):
        w.index = n
    return kept, dropped
