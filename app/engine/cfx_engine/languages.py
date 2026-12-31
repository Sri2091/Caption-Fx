"""The 22 languages IndicConformer 600M transcribes, and how each one gets word times.

IndicConformer writes each language in its own script (Kannada in Kannada letters, Urdu in Perso-Arabic …).
Word times come from forced alignment with the Hindi wav2vec2 model (align.py), which only knows
Devanagari letters. Nine Brahmic scripts are laid out in Unicode in parallel with Devanagari (all come
from ISCII), so `to_devanagari` maps their letters onto it, letter for letter, for the aligner only —
the transcript itself keeps its own script. Perso-Arabic, Meetei Mayek and Ol Chiki can't be mapped
that way: those languages keep IndicConformer's own CTC word times (less exact next to pauses).
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    code: str  # IndicConformer's code
    name: str
    native: str
    script: str  # how the transcript is written


LANGUAGES: dict[str, Language] = {lang.code: lang for lang in [
    Language("as", "Assamese", "অসমীয়া", "Assamese (Bengali-Assamese)"),
    Language("bn", "Bengali", "বাংলা", "Bengali"),
    Language("brx", "Bodo", "बड़ो", "Devanagari"),
    Language("doi", "Dogri", "डोगरी", "Devanagari"),
    Language("gu", "Gujarati", "ગુજરાતી", "Gujarati"),
    Language("hi", "Hindi", "हिन्दी", "Devanagari"),
    Language("kn", "Kannada", "ಕನ್ನಡ", "Kannada"),
    Language("ks", "Kashmiri", "کٲشُر", "Perso-Arabic"),
    Language("kok", "Konkani", "कोंकणी", "Devanagari"),
    Language("mai", "Maithili", "मैथिली", "Devanagari"),
    Language("ml", "Malayalam", "മലയാളം", "Malayalam"),
    Language("mni", "Manipuri", "ꯃꯤꯇꯩꯂꯣꯟ", "Meetei Mayek"),
    Language("mr", "Marathi", "मराठी", "Devanagari"),
    Language("ne", "Nepali", "नेपाली", "Devanagari"),
    Language("or", "Odia", "ଓଡ଼ିଆ", "Odia"),
    Language("pa", "Punjabi", "ਪੰਜਾਬੀ", "Gurmukhi"),
    Language("sa", "Sanskrit", "संस्कृतम्", "Devanagari"),
    Language("sat", "Santali", "ᱥᱟᱱᱛᱟᱲᱤ", "Ol Chiki"),
    Language("sd", "Sindhi", "सिन्धी", "Devanagari"),
    Language("ta", "Tamil", "தமிழ்", "Tamil"),
    Language("te", "Telugu", "తెలుగు", "Telugu"),
    Language("ur", "Urdu", "اردو", "Perso-Arabic"),
]}

DEFAULT = "hi"

# Captions Gen's one language beyond IndicConformer's 22: English, transcribed by Whisper locked to "en".
WHISPER_ONLY: dict[str, Language] = {"en": Language("en", "English", "English", "Latin")}

# Languages whisper.cpp knows (the Whisper backend); the others fall back to its auto-detect.
_WHISPER = {"as", "bn", "gu", "hi", "kn", "ml", "mr", "ne", "pa", "sa", "sd", "ta", "te", "ur"} | set(WHISPER_ONLY)

# Unicode block start of each Brahmic script that runs parallel to Devanagari (U+0900).
_BLOCKS = {0x0980: "Bengali", 0x0A00: "Gurmukhi", 0x0A80: "Gujarati", 0x0B00: "Odia",
           0x0B80: "Tamil", 0x0C00: "Telugu", 0x0C80: "Kannada", 0x0D00: "Malayalam"}
_DEVANAGARI = 0x0900

# Letters whose parallel code point means something else in Devanagari, or that the Hindi
# aligner has no letter for. "" = leave out (length marks, gemination signs).
_SPECIAL = {
    "ৰ": "र", "ৱ": "व",  # Assamese ra, wa
    "ৎ": "त्",  # Bengali khanda ta
    "ৗ": "", "ୖ": "", "ୗ": "", "ௗ": "", "ౕ": "", "ౖ": "",
    "ೕ": "", "ೖ": "", "ൗ": "",  # vowel length marks
    "ੰ": "ं", "ੱ": "", "ੲ": "इ", "ੳ": "उ", "ੵ": "",  # Gurmukhi tippi, addak …
    "ୱ": "व",  # Odia wa
    "ౘ": "च", "ౙ": "ज", "ౚ": "र",  # Telugu archaic letters (would land on क़ ख़ ग़)
    "ೞ": "ळ",  # Kannada llla (would land on फ़)
    "ൺ": "ण्", "ൻ": "न्", "ർ": "र्", "ൽ": "ल्", "ൾ": "ळ्", "ൿ": "क्",  # chillus
    "ൔ": "म्", "ൕ": "य्", "ൖ": "ळ्", "ൎ": "र्",
    "ഺ": "", "഻": "", "഼": "",
}
# Devanagari letters the Hindi aligner doesn't know → the nearest ones it does.
_NEAREST = {
    "ऎ": "ए", "ऒ": "ओ", "ॆ": "े", "ॊ": "ो",  # short e / o (Dravidian)
    "ऩ": "न", "ऱ": "र", "ऴ": "ळ", "ॠ": "ऋ", "ऌ": "ल", "ॡ": "ल", "ॢ": "ि", "ॣ": "ी", "ॄ": "ृ",
    "ऍ": "ए",  # Gujarati candra e (ઍ)
    "ऀ": "ँ", "ऄ": "ं",  # Bengali / Telugu candrabindu, anusvara above
    "ऽ": "", "ॐ": "ओम्",  # avagraha; Om (Tamil ௐ)
}


def get(code: str) -> Language:
    return LANGUAGES.get(code) or LANGUAGES[DEFAULT]


def lookup(code: str | None) -> Language:
    """An IndicConformer or a Whisper-only language by code (Hindi when unknown)."""
    return LANGUAGES.get(code or "") or WHISPER_ONLY.get(code or "") or LANGUAGES[DEFAULT]


def resolve(code: str | None) -> str:
    """The language a job transcribes in: "auto" / "" / "en" / unknown → Hindi (as before)."""
    return code if code in LANGUAGES else DEFAULT


def whisper_code(code: str | None) -> str:
    """The language to lock whisper.cpp to: the panel's choice when Whisper knows it, else "auto"."""
    return code if code in _WHISPER else "auto"


def label(code: str | None) -> str:
    """"Kannada (kn)" for the report; other codes (Whisper's "en", "") as they are."""
    lang = LANGUAGES.get(code or "")
    return f"{lang.name} ({lang.code})" if lang else (code or "n/a")


def alignable(code: str) -> bool:
    """True when the Hindi wav2vec2 aligner can time this language's words (Devanagari or a
    Brahmic script mapped onto it)."""
    return get(code).script not in ("Perso-Arabic", "Meetei Mayek", "Ol Chiki")


def to_devanagari(text: str) -> str:
    """Kannada / Tamil / Telugu / Malayalam / Bengali / Assamese / Gujarati / Odia / Gurmukhi letters →
    their Devanagari counterparts, for the aligner only ("ಕನ್ನಡ" → "कन्नड", "தமிழ்" → "तमिळ्").
    Devanagari passes through; other characters are kept and the aligner skips them."""
    out = []
    for ch in unicodedata.normalize("NFC", text):
        if ch in _SPECIAL:
            out.append(_SPECIAL[ch])
            continue
        cp = ord(ch)
        base = cp & ~0x7F
        if base in _BLOCKS:
            ch = chr(_DEVANAGARI + (cp - base))
        out.append(_NEAREST.get(ch, ch))
    return "".join(out)
