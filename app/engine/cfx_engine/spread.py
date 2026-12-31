"""Word times for English that nobody said: Whisper heard another language and wrote it in English.

There is no moment at which such a word is spoken, so nothing can be aligned, and Whisper's own word times are
guesses: some words get a second, the last ones of a sentence hundredths. What Whisper does know is when each
sentence is said, to about half a second. So: a sentence keeps its place, moved to the nearest real pause in the
voice, and its words are spread over the speech in it, long words longer, none in a pause.
"""

from __future__ import annotations

import re

from .english import spoken

NEAR_S = 0.8  # a sentence's edge moves at most this far to a pause
WORD_MIN_S = 0.08  # less speech than this per word: the sentence's whole time is used, not only its speech
PAUSE_S = 0.2  # shorter gaps inside a sentence are not kept free of words
LETTERS = 2.0  # every word costs this many letters more than it has: "a" is not five times shorter than "house"
COMMA = 0.12  # a pause goes to a comma this much (part of the sentence) further away than the nearest word

Span = tuple[float, float]


def weight(text: str) -> float:
    return LETTERS + sum(len(w) for w in spoken(text))


def sentences(words: list[tuple[str, float, float]], given: list[Span | None] | None = None) -> list[tuple[int, int, float, float]]:
    """(first word, one past the last, start, end) of every sentence. given: per word the time of the sentence
    Whisper heard it in; without it, a sentence ends at its full stop."""
    out: list[list] = []
    for i, (_, a, b) in enumerate(words):
        g = given[i] if given else None
        same = out and (g == out[-1][4] if g else out[-1][4] is None and not re.search(r"[.!?]$", words[i - 1][0]))
        if same:
            out[-1][1] = i + 1
            out[-1][3] = g[1] if g else max(out[-1][3], b)
        else:
            out.append([i, i + 1, *(g or (a, b)), g])
    return [(i, j, a, max(a, b)) for i, j, a, b, _ in out]


def snap(parts: list[tuple[int, int, float, float]], speech: list[Span]) -> list[list[float]]:
    """[start, end] of every sentence, with the edge between two of them in a pause: a long one rather than a near one."""
    out = [[a, b] for _, _, a, b in parts]
    gaps = [(x[1], y[0]) for x, y in zip(speech, speech[1:])]
    for n in range(len(out) - 1):
        end, start = out[n][1], max(out[n][1], out[n + 1][0])
        best, most = None, 0.0
        for a, b in gaps:
            off = max(0.0, a - start, end - b)
            if off > NEAR_S or a <= out[n][0] + 0.2 or b >= max(out[n + 1][1], start) - 0.2:
                continue
            good = min(b - a, 0.6) + 0.5 - 0.6 * off
            if good > most:
                best, most = (a, b), good
        if best:
            out[n][1], out[n + 1][0] = best
        else:
            out[n + 1][0] = start
    return out


def lay(texts: list[str], pieces: list[Span]) -> list[Span]:
    """The words one after another over the pieces of speech, each word in one piece."""
    cost = [weight(t) for t in texts]
    total, long = sum(cost), sum(b - a for a, b in pieces) or 1.0
    upto = [0.0]
    for c in cost:
        upto.append(upto[-1] + c / total)
    # which word each pause comes before
    cuts, kept, said = [0], [list(pieces[0])], 0.0
    for before, p in zip(pieces, pieces[1:]):
        said += (before[1] - before[0]) / long
        at = min(range(len(texts) + 1), key=lambda k: abs(upto[k] - said) - (COMMA if 0 < k < len(texts) and re.search(r"[,;:.!?]$", texts[k - 1]) else 0))
        if cuts[-1] < at < len(texts):
            cuts.append(at)
            kept.append(list(p))
        else:  # no word for this bit of speech: the words around it run on through it
            kept[-1][1] = p[1]
    out: list[Span] = []
    for i, j, (a, b) in zip(cuts, cuts[1:] + [len(texts)], kept):
        full = upto[j] - upto[i]
        out += [(a + (b - a) * (upto[k] - upto[i]) / full, a + (b - a) * (upto[k + 1] - upto[i]) / full) for k in range(i, j)]
    return out


def spread_words(words: list[tuple[str, float, float]], speech: list[Span], given: list[Span | None] | None = None,
                 lo: float = 0.0, hi: float = float("inf"), exact: bool = False) -> list[Span]:
    """(start, end) for every word, all between lo and hi. speech: where the voice is, in order.
    exact: the sentences' times are not Whisper's, but right already."""
    parts = [(i, j, min(max(a, lo), hi), min(max(b, lo), hi)) for i, j, a, b in sentences(words, given)]
    out: list[Span] = []
    for (i, j, *_), (a, b) in zip(parts, [[a, b] for *_, a, b in parts] if exact else snap(parts, speech)):
        pieces: list[list[float]] = []
        for x, y in speech:
            x, y = max(x, a), min(y, b)
            if y - x < 0.05:
                continue
            if pieces and x - pieces[-1][1] < PAUSE_S:
                pieces[-1][1] = y
            else:
                pieces.append([x, y])
        if sum(y - x for x, y in pieces) < WORD_MIN_S * (j - i):
            pieces = [[a, b]]
        out += lay([w[0] for w in words[i:j]], [(x, y) for x, y in pieces])
    return out
