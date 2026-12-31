# Caption Fx

A Premiere Pro panel for Windows that makes animated captions:

- **Generate** writes captions from the audio, in English, Hindi and 21 more Indian languages. Or load an SRT.
- **The Studio** plays your timeline with the captions on it. Pick a template, then change the colours, fonts and timing of all captions, one caption or one word.
- **Send to Premiere** puts them on your timeline as transparent clips, or as a normal Premiere caption track.

Speech recognition runs on your own PC, so your video and audio never leave it. With your own [OpenRouter](https://openrouter.ai) key, an AI also corrects the spelling and translates: it is sent the words, never the audio. Everything else works without a key.

> [!WARNING]
> **Big downloads.** The first time you open the panel, it downloads the speech models: 11.9 GB with an NVIDIA graphics card, 8.3 GB without. Keep about 18 GB of disk space free. Models that [Cut-Fx](https://github.com/Sri2091/Cut-Fx) or an older Caption Fx has on your PC are used again, not downloaded.
>
> **Windows only.** Tested on NVIDIA RTX 40 and 50 series cards. Without an NVIDIA card it runs on the processor, which is much slower.

## Install

You need Windows 10 or 11 (64-bit) and Premiere Pro 2022 or later.

1. Close Premiere Pro.
2. Download **CaptionFx-Setup** from [Releases](https://github.com/Sri2091/Caption-Fx/releases/latest) and run it. If Windows shows a blue warning, click **More info**, then **Run anyway**: the setup has no paid signature.
3. Paste your OpenRouter key when the setup asks for it, or leave it empty. Create one at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) and add a little credit.
4. Open Premiere Pro, then **Window > Extensions > Caption Fx**.
5. Wait while the panel downloads the speech models. **Generate** works as soon as the first one is there.

If a download stops, open the panel again: it goes on from there. The panel tells you when there is a new version.

## Models it uses

| Model | What it does | Licence |
|---|---|---|
| [Whisper large-v3](https://huggingface.co/openai/whisper-large-v3) by OpenAI | Understands English and Hindi | MIT |
| [IndicConformer 600M](https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual) by AI4Bharat | Understands India's other languages | MIT |
| [IndicWav2Vec Hindi](https://huggingface.co/ai4bharat/indicwav2vec-hindi) by AI4Bharat | Finds when each Indian-language word is said | Apache-2.0 |
| [wav2vec2 large 960h](https://huggingface.co/facebook/wav2vec2-large-960h-lv60-self) by Meta | Finds when each English word is said | Apache-2.0 |
| [Gemma 4 31B](https://openrouter.ai/google/gemma-4-31b-it) by Google, on OpenRouter | Corrects the spelling and translates | Gemma terms |

The four speech models are downloaded from [Sri2901/caption-fx-models](https://huggingface.co/Sri2901/caption-fx-models).

## Licence

[MIT](LICENSE). Work by others in it: [THIRD-PARTY.md](THIRD-PARTY.md).
