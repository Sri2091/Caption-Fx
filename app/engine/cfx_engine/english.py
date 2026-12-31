"""Word times for English: Whisper writes the words, wav2vec2 says when each one is said.

Whisper's own word times touch each other (a word starts where the one before it ends), so a pause is
hidden inside the words around it: over a long one (music, B-roll) they come seconds late. Here the words Whisper wrote are aligned, letter
by letter, to wav2vec2's 20 ms frames, like align.py does for IndicConformer's words. Only the times
change: the caption keeps the word as Whisper wrote it ("27th"), the aligner gets it as it is said
("TWENTY SEVENTH").

Every letter is only looked for around its word's old place (BAND_S). That keeps a long file fast, without
cutting the audio into chunks.

Model (Apache-2.0): huggingface.co/facebook/wav2vec2-large-960h-lv60-self, in Settings.english_align_dir.
"""

from __future__ import annotations

import re
import unicodedata

import numpy as np

from .align import STRIDE, Aligner
from .audio import SAMPLE_RATE

FRAME_S = STRIDE / SAMPLE_RATE  # 20 ms
FIELD = 400  # samples one wav2vec2 frame looks at: shorter audio has no frames
WINDOW_S = 24.0  # the audio is read in windows of this much...
MARGIN_S = 2.0  # ...with this much more on both sides, which is thrown away
BAND_S = 30.0  # a word may move this far from Whisper's place for it: Whisper hears 30 s at a time
START_BACK_S = 0.02  # a letter fires a little after its sound starts
MIN_WORD = 0.1  # a word whose letters are heard less surely than this is unsure...
UNSURE_RUN = 3  # ...and this many in a row keep Whisper's times; fewer are held in place by the words around them
MIN_FILE = 0.35  # the middle word's score: lower, and the audio is not (this) English

# ---------- how a written word is said ----------

ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
        "seventeen eighteen nineteen").split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
ORDINAL = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth",
           "twelve": "twelfth"}
MONEY = {"$": "dollars", "₹": "rupees", "€": "euros", "£": "pounds"}
SIGNS = {"%": "percent", "&": "and", "+": "plus", "@": "at", "=": "equals", "°": "degrees"}
SHORT = {"mr": "mister", "mrs": "missus", "dr": "doctor", "vs": "versus", "etc": "et cetera", "rs": "rupees"}
_PIECE = re.compile(r"\d[\d,]*(?:\.\d+)?|[^\W\d_]+(?:'[^\W\d_]+)*|[$₹€£%&+@=°]")


def number(n: int, indian: bool = False) -> list[str]:
    if n < 20:
        return [ONES[n]]
    if n < 100:
        return [TENS[n // 10]] + ([ONES[n % 10]] if n % 10 else [])
    steps = [(10**7, "crore"), (10**5, "lakh")] if indian else [(10**9, "billion"), (10**6, "million")]
    for size, name in steps + [(1000, "thousand"), (100, "hundred")]:
        if n >= size:
            return number(n // size, indian) + [name] + (number(n % size, indian) if n % size else [])
    return []


def _digits(text: str) -> list[str]:
    """ "1,50,000", "2.5", "1999", "9845012345" → the words for it."""
    whole, _, part = text.partition(".")
    indian = bool(re.fullmatch(r"\d{1,2}(,\d\d)+,\d{3}", whole))
    plain = whole.replace(",", "")
    n = int(plain)
    if len(plain) > 9 or (len(plain) > 1 and plain[0] == "0"):  # a phone number, a code: digit by digit
        out = [ONES[int(d)] for d in plain]
    elif not part and whole == plain and len(plain) == 4 and (1100 <= n < 2000 or 2010 <= n < 2100) and n % 100:
        out = number(n // 100) + (["oh"] if n % 100 < 10 else []) + number(n % 100)  # a year
    else:
        out = number(n, indian)
    return out + (["point"] + [ONES[int(d)] for d in part] if part else [])


def spoken(text: str) -> list[str]:
    """The words that are said for one written word, in capitals: "Buy2Get1" → BUY TWO GET ONE, "₹800" →
    EIGHT HUNDRED RUPEES, "well-known" → WELL KNOWN. [] when nothing in it is said ("—")."""
    plain = unicodedata.normalize("NFKD", text.replace("’", "'").replace("‘", "'"))
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch)).lower()
    out: list[str] = []
    money = ""
    pieces = _PIECE.findall(plain)
    for before, p in zip([""] + pieces, pieces):
        if p in MONEY:
            money = MONEY[p]
        elif p[0].isdigit():
            out += _digits(p.rstrip(",")) + ([money] if money else [])
            money = ""
        elif p in ("st", "nd", "rd", "th") and before[:1].isdigit():  # 27th: the number's last word gets the ending
            last = out[-1]
            out[-1] = ORDINAL.get(last) or (last[:-1] + "ieth" if last.endswith("y") else last + "th")
        else:
            out += (SIGNS.get(p) or SHORT.get(p) or p).split()
    return [w.upper() for w in out + ([money] if money else [])]


# ---------- when it is said ----------


def emissions(aligner: Aligner, audio: np.ndarray) -> np.ndarray:
    """(frames × letters) log-probs of the whole file, read in overlapping windows."""
    total = (len(audio) - FIELD) // STRIDE + 1 if len(audio) >= FIELD else 0
    size, margin = int(WINDOW_S / FRAME_S), int(MARGIN_S / FRAME_S)
    parts = []
    for a in range(0, total, size):
        b = min(total, a + size)
        if total - b < margin:  # no crumb at the end: wav2vec2 hears a very short piece badly
            b = total
        first, last = max(0, a - margin), min(total, b + margin)
        logp = aligner.emissions(audio[first * STRIDE:(last - 1) * STRIDE + FIELD])
        parts.append(logp[a - first:b - first])
        if b == total:
            break
    return np.concatenate(parts) if parts else np.zeros((0, len(aligner.vocab)), dtype=np.float32)


def banded_align(logp: np.ndarray, tokens: list[int], lo: list[int], hi: list[int], blank: int
                 ) -> list[tuple[int, int]] | None:
    """CTC Viterbi alignment like align.forced_align, with token k only allowed in frames lo[k]..hi[k].
    (first_frame, last_frame) per token, or None when the tokens can't fit."""
    T, L = logp.shape[0], len(tokens)
    if not L or T < L:
        return None
    S = 2 * L + 1  # blank, token, blank, token, ... blank
    ext = np.full(S, blank)
    ext[1::2] = tokens
    skip = np.zeros(S, dtype=bool)  # a token may follow the one before it without a blank, unless it repeats it
    skip[3::2] = ext[3::2] != ext[1:-2:2]
    # the band only ever moves forward; the blanks reach from the token before to the token after
    lo_t = np.minimum.accumulate(np.asarray(lo)[::-1])[::-1]
    hi_t = np.maximum.accumulate(np.asarray(hi))
    lo_s, hi_s = np.zeros(S, dtype=np.int64), np.full(S, T - 1, dtype=np.int64)
    lo_s[1::2], lo_s[2::2] = lo_t, lo_t
    hi_s[1::2], hi_s[0:-1:2] = hi_t, hi_t
    times = np.arange(T)
    first = np.searchsorted(hi_s, times, side="left")
    end = np.searchsorted(lo_s, times, side="right")
    neg = -1e30
    dp = np.full(S + 2, neg)  # two states of padding before the first one
    dp[2] = logp[0, blank]
    if end[0] > 1:
        dp[3] = logp[0, ext[1]]
    back: list[np.ndarray] = [np.zeros(0, dtype=np.int8)]
    for t in range(1, T):
        a, b = int(first[t]), int(end[t])
        stay, one = dp[a + 2:b + 2], dp[a + 1:b + 1]
        two = np.where(skip[a:b], dp[a:b], neg)
        best = np.maximum(stay, np.maximum(one, two))
        back.append(np.where(best == stay, 0, np.where(best == one, 1, 2)).astype(np.int8))
        new = best + logp[t, ext[a:b]]
        dp[max(0, int(first[t - 1])) + 2:a + 2] = neg
        dp[a + 2:b + 2] = new
    s = S - 1 if dp[S + 1] >= dp[S] else S - 2
    if dp[s + 2] <= neg / 2:
        return None
    spans = [[-1, -1] for _ in range(L)]
    for t in range(T - 1, -1, -1):
        if s % 2:
            k = s // 2
            spans[k][0] = t
            if spans[k][1] < 0:
                spans[k][1] = t
        if t:
            s -= int(back[t][s - int(first[t])])
    return None if any(a < 0 for a, _ in spans) else [(a, b) for a, b in spans]


def time_words(aligner: Aligner, audio: np.ndarray, words: list[tuple[str, float, float]],
               logp: np.ndarray | None = None) -> tuple[list[tuple[float, float]], dict]:
    """New (start, end) for every word, and how it went: {"aligned": False, "why": ...} means the old times
    are the best there are. logp: the audio's emissions(), when they are there already."""
    old = [(a, b) for _, a, b in words]
    if logp is None:
        logp = emissions(aligner, audio)
    T = logp.shape[0]
    tokens: list[int] = []
    owner: list[int] = []
    lo: list[int] = []
    hi: list[int] = []
    for n, (text, a, b) in enumerate(words):
        for said in spoken(text):
            ids = aligner.char_ids(said)
            if not ids:
                continue
            if tokens:
                ids = [aligner.sep] + ids
            first = len(tokens)
            tokens += ids
            owner += [n] * len(ids)
            if first:
                owner[first] = -1  # the space before the word is nobody's
            lo += [max(0, int((a - BAND_S) / FRAME_S))] * len(ids)
            hi += [min(T - 1, int((max(a, b) + BAND_S) / FRAME_S))] * len(ids)
    if not tokens:
        return old, {"aligned": False, "why": "no words it can spell"}
    if any(x > y for x, y in zip(lo, hi)):
        return old, {"aligned": False, "why": "words after the end of the audio"}
    spans = banded_align(logp, tokens, lo, hi, aligner.blank)
    if spans is None:
        return old, {"aligned": False, "why": "the words do not fit in the audio"}

    new: list[tuple[float, float] | None] = [None] * len(words)
    scores: list[float | None] = [None] * len(words)
    letters: dict[int, list[int]] = {}
    for i, n in enumerate(owner):
        if n >= 0:
            letters.setdefault(n, []).append(i)
    for n, mine in letters.items():
        new[n] = (spans[mine[0]][0] * FRAME_S, (spans[mine[-1]][1] + 1) * FRAME_S)
        # how surely the letters are heard where they were put (each at its best frame)
        scores[n] = float(np.exp(np.mean([logp[spans[i][0]:spans[i][1] + 1, tokens[i]].max() for i in mine])))
    middle = float(np.median([s for s in scores if s is not None]))
    if middle < MIN_FILE:
        return old, {"aligned": False, "why": "the audio does not sound like these words", "score": round(middle, 3)}
    kept: list[tuple[int, int]] = []
    run: list[int] = []
    for n in range(len(words) + 1):
        if n < len(words) and scores[n] is not None and scores[n] < MIN_WORD:
            run.append(n)
        elif n == len(words) or scores[n] is not None:  # a word with nothing to say does not end a run
            if len(run) >= UNSURE_RUN:
                kept.append((run[0], run[-1] + 1))
                for k in run:
                    new[k] = None
            run = []
    end = 0.0
    for n, t in enumerate(new):
        if t:
            new[n] = (max(end, t[0] - START_BACK_S), t[1])
            end = t[1]
    out = fill(new, old)
    moved = sorted(abs(a - b) for (a, _), (b, _), s in zip(out, old, scores) if s is not None)
    return out, {"aligned": True, "score": round(middle, 3), "kept": sum(j - i for i, j in kept), "unsure": kept,
                 "moved": round(moved[len(moved) // 2], 3), "scores": [s if s is None else round(s, 3) for s in scores]}


def fill(new: list[tuple[float, float] | None], old: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Words without a new time keep the old one, as far as it fits between the words around them."""
    out: list[tuple[float, float]] = []
    for n, t in enumerate(new):
        if t is None:
            before = out[-1][1] if out else 0.0
            after = next((x[0] for x in new[n + 1:] if x), max(before, old[-1][1]))
            after = max(before, after)
            a = min(max(old[n][0], before), after)
            t = (a, min(max(old[n][1], a), after))
        out.append(t)
    return out
