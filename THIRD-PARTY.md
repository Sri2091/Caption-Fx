# Work by others in Caption Fx

| What | Where | Licence |
|---|---|---|
| [Node.js](https://nodejs.org) | `runtime/node` of an installed copy | MIT, below. It has other projects' work in it: the [full list](https://github.com/nodejs/node/blob/main/LICENSE) |
| [FFmpeg](https://ffmpeg.org), the build by [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) | `runtime/tools/ffmpeg` of an installed copy | GPL version 3: its `LICENSE` and `README.txt` are beside it, and the README says where its source code is. Caption Fx runs it as a separate program |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) 1.9.6 | `runtime/tools/whisper-cpp` of an installed copy | MIT: its `LICENSE.txt` is beside it |
| Microsoft Visual C++ runtime (`msvcp140`, `vcruntime140`, `vcomp140` and the ones that go with them) | beside whisper.cpp, and copied into `runtime/python` | Microsoft's own files, unchanged, from the [redistributable](https://learn.microsoft.com/cpp/windows/redistributing-visual-cpp-files) part of Visual C++ |
| [Whisper large-v3](https://github.com/openai/whisper) by OpenAI, in ggml form | downloaded on request to `runtime/models`, from [Hugging Face](https://huggingface.co/Sri2901/caption-fx-models) | MIT |
| whisper.cpp for NVIDIA cards, with NVIDIA's CUDA libraries | downloaded on request to `runtime/tools/whisper-nvidia`, from whisper.cpp's own release | MIT; the CUDA libraries: [NVIDIA's CUDA EULA](https://docs.nvidia.com/cuda/eula/) |
| [IndicConformer 600M](https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual) by AI4Bharat | downloaded on request to `runtime/models`, from [Hugging Face](https://huggingface.co/Sri2901/caption-fx-models) | MIT |
| [IndicWav2Vec Hindi](https://huggingface.co/ai4bharat/indicwav2vec-hindi) by AI4Bharat | the same | Apache 2.0 |
| [Wav2Vec2 Large 960h Lv60 Self](https://huggingface.co/facebook/wav2vec2-large-960h-lv60-self) by Facebook AI | the same | Apache 2.0 |
| [Python](https://www.python.org) 3.12 | downloaded on request to `runtime/python`, from python.org | [PSF License](https://docs.python.org/3.12/license.html): its `LICENSE.txt` is beside it |
| [PyTorch](https://pytorch.org), [ONNX Runtime](https://onnxruntime.ai), [Transformers](https://github.com/huggingface/transformers), [Silero VAD](https://github.com/snakers4/silero-vad), [NumPy](https://numpy.org) and the packages they need (`app/engine/requirements-lock-*.txt`) | the same, from pypi.org and pytorch.org | BSD 3-Clause, MIT, Apache 2.0, MIT, BSD 3-Clause; each package keeps its licence in `Lib/site-packages`. PyTorch for NVIDIA has NVIDIA's CUDA libraries in it: [NVIDIA's CUDA EULA](https://docs.nvidia.com/cuda/eula/) |
| [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) and [Skia](https://skia.org) | `node_modules/@napi-rs` | MIT (its `LICENSE` is beside it), BSD 3-Clause |
| Allison, Anton, Archivo, Barlow Condensed, Caprasimo, DM Serif Display, Dune Rise, Esteban, Fraunces, Fredoka, Inter, Jost, Kalam, Londrina Solid, Montserrat, Piedra, Poppins, Road Rage, Wendy One | `fonts/` | SIL Open Font License 1.1: one `OFL-*.txt` per family, beside the fonts |

Some templates are designed for paid fonts (Helvetica Neue, for example). Those are not included: a PC without them
draws an open font in their place.

## Node.js

Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
