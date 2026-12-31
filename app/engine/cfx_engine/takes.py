"""English: the words Whisper left out, and words that stay where someone talks.

Whisper hears 30 seconds at a time and tidies them up: a line said three times in a row is often written once,
and then there is no caption for the other two. wav2vec2 (english.py) doesn't tidy, it writes a letter for every
sound. So once Whisper's words are aligned to it, letters in places without a word are speech that Whisper left out.
Each of those utterances is heard again on its own, with nothing else in sight, and the new text is used when it fits
wav2vec2's letters clearly better than the old one.

Whisper is run by the server (server/generate.js), so this goes in two rounds: `listen` gives exact times and the spots
to hear again, `take_in` puts the answers in their place.
"""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from difflib import SequenceMatcher

import numpy as np

from .align import Aligner
from .audio import SAMPLE_RATE
from .english import FRAME_S, MIN_FILE, MIN_WORD, emissions, spoken, time_words
from .vad import Region, split_quiet
from .words import Word, _repair_monotonic

UTTERANCE_PAUSE_S = 0.25  # two takes with a pause this long between them are heard one by one
PAD_S = 0.12  # sound around an utterance that goes with it
LEFT_OUT = 4  # letters without a word that are worth a second look ("um" and "uh" are not) ...
LEFT_OUT_ALONE = 2  # ... or this many in an utterance without any word ("Hi", "Yes")
MIN_FIT = 0.5  # the new text must fit the letters wav2vec2 heard at least this well ...
BETTER = 0.05  # ... and this much better than the old one
NOT_SPEECH = -20.0  # how likely (log) a letter is outside the speech

Letter = tuple[float, str]  # when it was heard, and which


def only_speech(logp: np.ndarray, speech: list[Region], aligner: Aligner) -> np.ndarray:
    """Silence where nobody talks: a mumbled word fits loud music about as well as the voice, and would slide into it."""
    silence = np.full(logp.shape[1], NOT_SPEECH, dtype=logp.dtype)
    silence[[aligner.blank, aligner.sep]] = 0.0
    out = np.tile(silence, (len(logp), 1))
    for r in speech:
        a, b = max(0, int(r.start / FRAME_S) - 1), int(r.end / FRAME_S) + 2
        out[a:b] = logp[a:b]
    return out


def with_clear_words(speech: list[Region], words: list[Word], times: list[tuple[float, float]],
                     scores: list[float | None]) -> list[Region]:
    """The speech, and the places outside it where a word is clearly heard: singing, or a voice too soft for the VAD.
    Whisper hears the whole audio, so its words can be there."""
    more = [Region(a, b) for w, (a, b), s in zip(words, times, scores) if s is not None and s >= MIN_FILE and len(letters_of([w])) >= 3]
    out: list[Region] = []
    for r in sorted(speech + more, key=lambda r: r.start):
        if out and r.start <= out[-1].end:
            out[-1] = Region(out[-1].start, max(out[-1].end, r.end))
        else:
            out.append(Region(r.start, r.end))
    return out


def heard_letters(logp: np.ndarray, vocab: dict[str, int], blank: int) -> list[Letter]:
    """What wav2vec2 hears without knowing any words: the likeliest letter of every frame, repeats joined."""
    names = {i: ch for ch, i in vocab.items() if len(ch) == 1 and ch.isalpha()}
    out: list[Letter] = []
    before = blank
    for t, i in enumerate(logp.argmax(axis=1) if len(logp) else []):
        if i != before and int(i) in names:
            out.append((t * FRAME_S, names[int(i)]))
        before = i
    return out


def letters_of(words: list[Word]) -> str:
    return "".join(ch for w in words for said in spoken(w.text) for ch in said if ch.isalpha())


def fit(words: list[Word], heard: list[Letter]) -> float:
    """0-1: how well the words match the letters that were heard."""
    return SequenceMatcher(None, letters_of(words), "".join(ch for _, ch in heard), autojunk=False).ratio()


def left_out(heard: list[Letter], words: list[Word]) -> list[Letter]:
    """The letters no word stands on. A word pulled over a missing take (its first letter in one take, its last in
    the next) has far more letters under it than it is spelled with: it counts as no word."""
    times = np.array([t for t, _ in heard])
    free = np.ones(len(heard), dtype=bool)
    for w in words:
        under = (times >= w.start - 0.06) & (times <= w.end + 0.06)
        if under.sum() <= 2 * len(letters_of([w])) + 4:
            free &= ~under
    return [x for x, f in zip(heard, free) if f]


def settle(words: list[Word], heard: list[Letter], utterances: list[Region]) -> None:
    """Next to a missing take the aligner can put a word's first letter in that take and its last one behind it. Such a
    word goes back to the end that sounds like it, so that it can't land in the middle of the take."""
    times = [t for t, _ in heard]
    for w in words:
        text = letters_of([w])
        a, b = bisect_left(times, w.start - 0.06), bisect_right(times, w.end + 0.06)
        crosses = sum(r.end + PAD_S > w.start and r.start - PAD_S < w.end for r in utterances) > 1
        if not text or not crosses or b - a <= 1.5 * len(text) + 1:
            continue  # "160 km" may be said with a pause in it
        ends = []
        for near in (heard[a:a + len(text) + 2], heard[max(a, b - len(text) - 2):b]):
            same = SequenceMatcher(None, text, "".join(ch for _, ch in near), autojunk=False).get_matching_blocks()[:-1]
            if same:
                last = same[-1]
                ends.append((sum(m.size for m in same), near[same[0].b][0], near[last.b + last.size - 1][0]))
        if ends:
            _, first, last = max(ends, key=lambda e: e[0])
            w.start, w.end = max(w.start, first - 0.02), min(w.end, last + 0.04)


def hold(words: list[Word], times: list[tuple[float, float]], scores: list[float | None], speech: list[Region]
         ) -> list[tuple[float, float]]:
    """A mumbled word at the end of a sentence can hop over the silence behind it, whole or with its last letter. It
    stays in the stretch of speech where Whisper heard it. (words: still with Whisper's times)"""
    def stretch(t: float) -> int:
        return min(range(len(speech)), key=lambda i: max(speech[i].start - t, t - speech[i].end))

    out = list(times)
    for n, (w, (a, b), score) in enumerate(zip(words, times, scores)):
        if score is None or not speech:
            continue
        middle = (w.start + w.end) / 2
        was, first, last = stretch(middle), stretch(a), stretch(b)
        if first != last and len(spoken(w.text)) == 1:  # nobody pauses inside a word
            if was == last:
                a = max(speech[last].start, min(w.start, b - 0.1))
            else:
                b = min(speech[first].end, max(w.end, a + 0.1))
        elif score < MIN_WORD and first != was:
            before = out[n - 1][1] if n else 0.0
            after = times[n + 1][0] if n + 1 < len(times) else speech[-1].end
            if before <= middle <= after:
                a, b = max(before, w.start), min(after, w.end)
        out[n] = (a, b)
    return out


def _inside(r: Region, t: float) -> bool:
    return r.start - PAD_S <= t <= r.end + PAD_S


class Listener:
    """One file: Whisper's words (Word, with its times) and what wav2vec2 hears. After listen() the words have exact times,
    `info` is english.time_words's and `spots` are the utterances to hear again. `everywhere` is what wav2vec2 heard in the
    whole audio (english.emissions): given back in the second round, the model is not needed again."""

    def __init__(self, words: list[Word], audio: np.ndarray, speech: list[Region], aligner: Aligner,
                 everywhere: np.ndarray | None = None):
        self.everywhere = everywhere
        self.words, self.audio, self.speech, self.aligner = words, audio, speech, aligner
        self.total = len(audio) / SAMPLE_RATE
        self.spots: list[Region] = []

    def _retime(self) -> dict:
        times, info = time_words(self.aligner, self.audio, [(w.text, w.start, w.end) for w in self.words], self.logp)
        if info["aligned"]:
            for w, (a, b) in zip(self.words, hold(self.words, times, info["scores"], self.speech)):
                w.start, w.end = a, max(b, a + 0.02)
            _repair_monotonic(self.words)
        return info

    def listen(self) -> dict:
        if self.everywhere is None:
            self.everywhere = emissions(self.aligner, self.audio)
        everywhere = self.everywhere
        times, info = time_words(self.aligner, self.audio, [(w.text, w.start, w.end) for w in self.words], everywhere)
        if not info["aligned"]:
            return info
        self.speech = with_clear_words(self.speech, self.words, times, info["scores"])
        self.logp = only_speech(everywhere, self.speech, self.aligner)
        inside = self._retime()
        if not inside["aligned"]:  # the speech was not found well enough to hold the words in it
            for w, (a, b) in zip(self.words, times):
                w.start, w.end = a, b
            return info
        self.heard = heard_letters(self.logp, self.aligner.vocab, self.aligner.blank)
        self.utterances = split_quiet(self.speech, self.audio, self.total, UTTERANCE_PAUSE_S)
        settle(self.words, self.heard, self.utterances)
        missed = left_out(self.heard, self.words)
        self.spots = [r for r in self.utterances
                      if sum(_inside(r, t) for t, _ in missed)
                      >= (LEFT_OUT if any(_inside(r, (w.start + w.end) / 2) for w in self.words) else LEFT_OUT_ALONE)]
        return inside

    def span(self, r: Region) -> tuple[float, float]:
        """The sound of a spot that is heard again."""
        return max(0.0, r.start - PAD_S), min(self.total, r.end + PAD_S)

    def take_in(self, answers: list[list[Word]], info: dict) -> tuple[dict, int]:
        """answers: per spot what Whisper heard there now, with times in the whole file. How many of them were used."""
        used = 0
        for r, new in zip(self.spots, answers):
            old = [w for w in self.words if _inside(r, (w.start + w.end) / 2)]
            here = [x for x in self.heard if _inside(r, x[0])]
            if fit(new, here) < max(MIN_FIT, fit(old, here) + BETTER):
                continue
            used += 1
            gone = {id(w) for w in old}
            self.words = sorted([w for w in self.words if id(w) not in gone] + new, key=lambda w: w.start)
        if used:
            _repair_monotonic(self.words)
            again = self._retime()
            info = again if again["aligned"] else {**info, "unsure": []}
            settle(self.words, self.heard, self.utterances)
        return info, used
