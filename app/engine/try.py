"""Does the engine work on this PC, and on what?

    python -s -E -X utf8 try.py <models folder> indic|english

Runs the two models for India's languages, or the one for English word times, once on a few seconds of noise and prints
"device = cuda" (the NVIDIA card) or "device = cpu".
server/models.js runs it on a fresh download, before the engine is used.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the portable Python doesn't add a script's own folder

import numpy as np

from cfx_engine.align import load_aligner
from cfx_engine.settings import Settings

if __name__ == "__main__":
    s = Settings(models=Path(sys.argv[1]))
    noise = np.random.default_rng(1).normal(0, 0.05, 16000 * 8).astype(np.float32)
    if sys.argv[2] == "english":
        aligner = load_aligner(s.english_align_dir)
        aligner.emissions(noise)
        on = aligner.device
    else:
        from cfx_engine.indic import device, load_model
        from cfx_engine.vad import SileroVad

        SileroVad(s.vad_model).probabilities(noise)
        model, aligner = load_model(s.indic_model_dir, s.indic_threads), load_aligner(s.align_model_dir)
        model.logprobs(noise, "ta")
        aligner.emissions(noise)
        on = "cuda" if device(model) == aligner.device == "cuda" else "cpu"
    print("device = " + on, flush=True)
