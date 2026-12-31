"""The engine's settings. Models are read from one folder: the runtime's models/ (server/runtime.js passes it)."""

from __future__ import annotations

import importlib.util
import os
from dataclasses import dataclass
from pathlib import Path

INDIC_MODEL = "indic-conformer-600m-multilingual"
ALIGN_MODEL = "indicwav2vec-hindi"
ENGLISH_ALIGN_MODEL = "wav2vec2-large-960h-lv60-self"


@dataclass
class VadParams:
    threshold: float
    min_silence_ms: int
    min_speech_ms: int
    pad_ms: int


def silero_model(models: Path) -> str:
    """The ONNX model that comes with the silero-vad package, else models/silero_vad.onnx."""
    spec = importlib.util.find_spec("silero_vad")
    if spec and spec.submodule_search_locations:
        candidate = Path(list(spec.submodule_search_locations)[0]) / "data" / "silero_vad.onnx"
        if candidate.is_file():
            return str(candidate)
    return str(models / "silero_vad.onnx")


@dataclass
class Settings:
    models: Path
    # IndicConformer garbles long non-stop speech (25 s = word salad, 15 s = broken words, 8 s = clean):
    # it gets at most this many seconds per run, split in the quietest spot.
    indic_chunk_s: float = 8.0
    indic_threads: int = int(os.environ.get("CFX_INDIC_THREADS", "0"))  # 0 = onnxruntime's default
    # Word times from forced alignment (align.py) instead of IndicConformer's CTC marks, which can sit 0.3-2 s off
    # next to pauses.
    indic_align: bool = True
    spacer_ms: int = 400  # silence put between the pieces of speech that are heard together
    # VAD pass 1, gentle: only drops clear silence before the speech model
    vad1_threshold: float = 0.35
    vad1_min_silence_ms: int = 700
    vad1_min_speech_ms: int = 150
    vad1_pad_ms: int = 250
    # VAD pass 2, strict: the pauses inside speech, where a phrase's last word may need its end moved
    vad2_threshold: float = 0.55
    vad2_min_silence_ms: int = 250
    vad2_min_speech_ms: int = 100
    vad2_pad_ms: int = 60

    @property
    def indic_model_dir(self) -> str:
        return str(self.models / INDIC_MODEL)

    @property
    def align_model_dir(self) -> str:
        return str(self.models / ALIGN_MODEL)

    @property
    def english_align_dir(self) -> str:
        return str(self.models / ENGLISH_ALIGN_MODEL)

    @property
    def vad_model(self) -> str:
        return silero_model(self.models)

    def vad1(self) -> VadParams:
        return VadParams(self.vad1_threshold, self.vad1_min_silence_ms, self.vad1_min_speech_ms, self.vad1_pad_ms)

    def vad2(self) -> VadParams:
        return VadParams(self.vad2_threshold, self.vad2_min_silence_ms, self.vad2_min_speech_ms, self.vad2_pad_ms)
