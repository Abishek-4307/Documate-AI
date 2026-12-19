# DocuMate AI — Phase 10: OCR & Document Scanning Guide

## 1. OCR Engine Architecture & Selection

DocuMate AI implements a modular, CPU-compatible OCR service (`backend/app/services/ocr_service.py`) supporting two complementary engines:

| Engine | Role | System Binary Required | Languages Supported Out-of-the-Box | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **RapidOCR (`rapidocr-onnxruntime==1.4.4`)** | Default English OCR | None (pure Python + ONNX Runtime CPU) | English (`eng`) | Loaded once lazily per worker process; executes directly in memory with zero external OS installers. |
| **Tesseract OCR (`pytesseract==0.3.13`)** | Multi-language & combined-script OCR | Yes (`tesseract` 5.x + `.traineddata`) | Dynamically discovered from installed `tessdata` (`eng`, `hin`, `tam`, `fra`, `deu`, `spa`, etc.) | Used automatically when non-English or combined (`+`) languages such as `hin`, `tam`, `eng+hin`, or `eng+tam` are requested and installed. |

Heavy GPU/PyTorch frameworks (`easyocr`, `paddlepaddle`) were intentionally avoided to keep CPU/memory footprint low for Render-compatible deployments.

---

## 2. Installation & Language Setup

### Python Dependencies (`backend/requirements.txt`)
Installed inside `backend/.venv`:
- `pytesseract==0.3.13`
- `rapidocr-onnxruntime==1.4.4`

### Optional System Binary for Multi-Language OCR (`hin`, `tam`, `eng+hin`, etc.)
If you want non-English OCR languages (e.g., Hindi `hin`, Tamil `tam`) or combined multi-language OCR (`eng+hin`):

- **Linux / Render Docker Deployment (`apt`):**
  ```bash
  apt-get update && apt-get install -y \
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-hin \
    tesseract-ocr-tam
  ```
- **Windows Local Development:**
  1. Install Tesseract OCR 5.x (e.g., `winget install --id UB-Mannheim.TesseractOCR`).
  2. Include or download `.traineddata` packs (`eng.traineddata`, `hin.traineddata`, `tam.traineddata`) into your `tessdata` directory.
  3. Optionally configure `TESSERACT_CMD` in `backend/.env` if `tesseract.exe` is not on `PATH`.

When Tesseract or a requested `.traineddata` pack is not installed, `GET /api/v1/ocr/capabilities` reports the exact installed languages (`eng` via RapidOCR) and requests for missing languages return HTTP `400` rather than producing fake OCR text.

---

## 3. Environment Configuration (`backend/.env.example`)

| Variable | Default | Bounds | Description |
| :--- | :--- | :--- | :--- |
| `OCR_DEFAULT_DPI` | `200` | `100`–`400` | Default PDF page rendering resolution for OCR |
| `OCR_MAX_DPI` | `300` | `150`–`400` | Hard upper cap on rendering DPI per request |
| `OCR_MAX_IMAGE_DIMENSION` | `10000` | `1000`–`20000` | Max width or height in pixels for uploaded/rendered images |
| `OCR_MAX_IMAGE_PIXELS` | `40000000` | `1M`–`100M` | Total pixel limit (40 MP) guarding against decompression bombs |
| `OCR_PAGE_TEXT_MIN_CHARS` | `25` | `0`–`500` | Minimum embedded text chars before skipping redundant OCR (`force_ocr=false`) |
| `TESSERACT_CMD` | `""` | Path string | Optional explicit path to `tesseract` / `tesseract.exe` binary |

---

## 4. Authenticated API Endpoints (`/api/v1/ocr`)

All OCR endpoints require authentication (`get_current_user`) and enforce ownership (`DocumentRepository.get_by_id_for_user`) on stored documents:

| Method | Path | Input | Output | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/ocr/capabilities` | — | `OcrCapabilitiesResponse` | Active engines, installed vs planned languages, image formats, and server limits |
| `POST` | `/api/v1/ocr/pdf` | JSON (`OcrPdfRequest`) | `OcrPdfResponse` | Extract page-by-page text from a stored PDF (preserves digital text unless `force_ocr=true`) |
| `POST` | `/api/v1/ocr/pdf/upload` | `multipart/form-data` (`file`, options) | `OcrPdfResponse` | Transient OCR on a directly uploaded PDF without persisting files |
| `POST` | `/api/v1/ocr/searchable-pdf` | JSON (`SearchablePdfRequest`) | `SearchablePdfResponse` (`201`) | Embed invisible searchable text layer (`render_mode=3` or Tesseract PDF) into a new UUID `Document` |
| `POST` | `/api/v1/ocr/image` | `multipart/form-data` (`file`, options) | `ImageOcrResponse` | Extract OCR text from `PNG`, `JPG`, `JPEG`, `TIFF`, `BMP`, or `WEBP` uploads |

---

## 5. Known Limitations & Deployment Notes

1. **Synchronous execution:** DocuMate AI runs OCR synchronously with `120s` frontend request timeouts and a `500`-page / `25 MB` safety cap. Very large multi-hundred-page scans in high-traffic deployments should be offloaded to background workers (`workers/`) once Redis/queue infrastructure is provisioned.
2. **Rate limiting:** OCR endpoints do not yet have Redis-backed per-user rate limiting; add shared rate limiting before multi-worker public deployment.
3. **Non-English scripts without Tesseract:** When only RapidOCR is active (`tesseract_available: false`), English (`eng`) OCR runs natively while `hin`, `tam`, and combined `+` selections require installing Tesseract OCR + `.traineddata` packs.
4. **Searchable PDF font fidelity:** RapidOCR overlays WinAnsi-normalized invisible Helvetica text positioned at detected line bounding boxes; complex scripts require Tesseract's PDF glyph generator.
