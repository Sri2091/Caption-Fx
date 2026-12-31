"""Run by english.test.mjs: engine/cfx_engine/takes.py on made-up sound, one letter number per 20 ms frame, which the
stand-in wav2vec2 reads back."""
import sys

sys.path.insert(0, sys.argv[1])
import numpy as np

from cfx_engine.align import STRIDE
from cfx_engine.english import spoken
from cfx_engine.takes import Listener, hold
from cfx_engine.vad import Region
from cfx_engine.words import Word

VOCAB = {"<pad>": 0, "|": 1, **{ch: i for i, ch in enumerate("ABCDEFGHIJKLMNOPQRSTUVWXYZ'", 2)}}


class FakeAligner:
    vocab, blank, sep = VOCAB, 0, 1

    def emissions(self, audio):
        ids = np.rint(audio[200::STRIDE][:(len(audio) - 400) // STRIDE + 1] * 100).astype(int)
        logp = np.full((len(ids), len(VOCAB)), np.log(0.001))
        logp[np.arange(len(ids)), ids] = np.log(0.97)
        return logp

    def char_ids(self, word):
        return [VOCAB[ch] for ch in word if ch in VOCAB]


def say(total_s, *lines):
    audio, truth = np.zeros(int(total_s * 16000), dtype=np.float32), []
    for start, text in lines:
        frame = round(start / 0.02)
        for word in text.split():
            first = frame
            for ch in "".join(spoken(word)):
                audio[frame * STRIDE:(frame + 2) * STRIDE] = VOCAB[ch] / 100
                frame += 3
            truth.append((word, first * 0.02, (frame - 1) * 0.02))
            audio[(frame - 1) * STRIDE:frame * STRIDE] = 1 / 100
    return audio, truth


def as_words(rows):
    return [Word(i, t, a, b) for i, (t, a, b) in enumerate(rows)]


def near(words, truth):
    assert [w.text for w in words] == [t for t, _, _ in truth], [w.text for w in words]
    assert max(abs(w.start - a) for w, (_, a, _) in zip(words, truth)) <= 0.05, words


def spread(text, r):
    ws, d = text.split(), r.end - r.start
    return [Word(i, w, r.start + d * i / len(ws), r.start + d * (i + 1) / len(ws)) for i, w in enumerate(ws)]


line = "the range is great"
audio, truth = say(9, (1.0, line), (4.0, line), (7.0, "so buy it now"))
heard = as_words([("the", 1.0, 1.2), ("range", 1.3, 1.6), ("is", 4.6, 4.7), ("great", 4.8, 5.1)] + truth[8:])
it = Listener(heard, audio, [Region(0.9, 5.4), Region(6.9, 8.4)], FakeAligner())  # one line pulled over both takes
info = it.listen()
assert info["aligned"] and len(it.spots) == 1, it.spots
info, used = it.take_in([spread(line, it.spots[0])], info)
assert used == 1
near(it.words, truth)

class Deaf(FakeAligner):
    def emissions(self, audio):
        raise AssertionError("the second round loads no model")


again = Listener(as_words([("the", 1.0, 1.2), ("range", 1.3, 1.6), ("is", 4.6, 4.7), ("great", 4.8, 5.1)] + truth[8:]), audio,
                 [Region(0.9, 5.4), Region(6.9, 8.4)], Deaf(), it.everywhere)
info = again.listen()
_, used = again.take_in([spread(line, again.spots[0])], info)
assert used == 1 and [(w.text, w.start, w.end) for w in again.words] == [(w.text, w.start, w.end) for w in it.words]

audio, truth = say(6, (1.0, "honestly yes"), (3.5, "only if you can"))
it = Listener(as_words(truth), audio, [Region(0.9, 5.5)], FakeAligner())
it.listen()
assert not it.spots  # every word is there
near(it.words, truth)

audio, truth = say(7, (1.0, "honestly yes"), (3.5, "wonderful morning everybody"))
it = Listener(as_words(truth[:2]), audio, [Region(0.9, 6.0)], FakeAligner())
info = it.listen()
_, used = it.take_in([spread("thanks for watching", r) for r in it.spots], info)
assert it.spots and not used
near(it.words, truth[:2])

audio, truth = say(9, (1.0, "the purpose behind it"), (5.0, "behind it"))  # mumbled, and a song with the same letters later
audio[int(truth[2][1] * 16000):int((truth[3][2] + 0.02) * 16000)] = 0
it = Listener(as_words(truth[:3]), audio, [Region(0.9, 2.6)], FakeAligner())
it.listen()
assert it.words[1].end <= truth[1][2] + 0.05

speech = [Region(3.5, 8.6), Region(17.3, 27.5)]
w = as_words([("behind", 7.8, 8.05), ("it.", 8.09, 8.53), ("A", 17.5, 17.6)])
times = [(7.7, 8.0), (17.32, 17.46), (17.5, 17.6)]
assert hold(w, times, [0.6, 0.04, 0.9], speech)[1] == (8.09, 8.53)
assert hold(w, times, [0.6, 0.8, 0.9], speech)[1] == (17.32, 17.46)

audio, _ = say(6, (1.0, "kuch aur hi baat"), (3.0, "yahan boli gayi"))
it = Listener(as_words([("something", 1.0, 1.5), ("else", 1.6, 2.0), ("entirely", 3.0, 3.6)]), audio, [Region(0.9, 5)], FakeAligner())
assert not it.listen()["aligned"] and not it.spots
print("all good")
