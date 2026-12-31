"""Caption Fx's speech engine for India's languages other than Hindi (Kannada, Tamil, Telugu ...).

Whisper skips speech and repeats itself in these, so they are heard by AI4Bharat IndicConformer 600M
(indic.py), with each word's time from forced alignment with IndicWav2Vec Hindi (align.py), on the
speech that Silero VAD finds (vad.py). Run it through hear.py; server/speech/indic.js does that.

English is heard by Whisper; english.py only finds when each of its words is said (time_english.py).
"""
