# Bundled Font Assets & Licensing Notices

DocuMate AI bundles the following verified open-source font families in `backend/assets/fonts/` for deterministic PDF text insertion and typography fidelity.

---

## 1. Liberation Fonts (Sans, Serif, Mono)

- **Version:** `2.1.5`
- **Upstream Source:** `https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5` (`liberation-fonts-ttf-2.1.5.tar.gz`)
- **License:** SIL Open Font License, Version 1.1 (`SIL OFL 1.1`, SPDX: `OFL-1.1`)
- **Full License & Attribution:** See [liberation/LICENSE](./liberation/LICENSE) and [liberation/AUTHORS](./liberation/AUTHORS)
- **Copyright & Reserved Font Names:**
  - Digitized data copyright (c) 2010 Google Corporation with Reserved Font Names `Arimo`, `Tinos`, and `Cousine`.
  - Copyright (c) 2012 Red Hat, Inc. with Reserved Font Name `Liberation`.
- **Files Included:**
  - `liberation/LiberationSans-{Regular,Bold,Italic,BoldItalic}.ttf`
  - `liberation/LiberationSerif-{Regular,Bold,Italic,BoldItalic}.ttf`
  - `liberation/LiberationMono-{Regular,Bold,Italic,BoldItalic}.ttf`

---

## 2. Noto Sans

- **Upstream Source:** `https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf/NotoSans`
- **License:** SIL Open Font License, Version 1.1 (`SIL OFL 1.1`, SPDX: `OFL-1.1`)
- **Full License:** See [noto/LICENSE](./noto/LICENSE)
- **Copyright:** Copyright 2018 The Noto Project Authors (`github.com/googlei18n/noto-fonts`).
- **Files Included:**
  - `noto/NotoSans-{Regular,Bold,Italic,BoldItalic}.ttf`

---

## Script Coverage & Fallback Notes

- The bundled **Liberation Sans/Serif/Mono** and **Noto Sans** TTFs provide full native coverage for **Latin (English & Western/Central European), Greek, and Cyrillic** scripts across Regular, Bold, Italic, and Bold Italic weights.
- **Arabic, Devanagari (Hindi), Tamil, Japanese, and Simplified Chinese** glyphs are not contained in the base Latin-Greek-Cyrillic `Liberation*` / `NotoSans` TTF files. At runtime, DocuMate AI inspects exact per-codepoint font glyph coverage (`pymupdf.Font.has_glyph`) and resolves verified host system script fallback fonts (or rejects unsupported characters safely rather than emitting corrupted/blank glyphs).
