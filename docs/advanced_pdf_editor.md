# DocuMate AI — Advanced PDF Editor

The Advanced PDF Editor at `/tools/edit-pdf` combines visual overlays, genuine existing-PDF-text editing, lossless/clipped PDF image editing, and structural page management in a unified four-mode workspace while preserving every original uploaded PDF untouched.

---

## 1. Editor Modes

1. **Add Overlays & Drawings (`overlay`)**
   - Places non-destructive annotations onto existing PDF pages: single-line text, wrapping text boxes, highlights, rectangles, circles/ellipses, straight lines, and freehand pointer strokes.
   - Rich-text options use verified bundled TrueType fonts (`Liberation Sans`, `Liberation Serif`, `Liberation Mono`, `Noto Sans`) with bold, italic, underline, alignment, line spacing, color, and opacity.
   - Saves a new PDF copy via `POST /api/v1/editing/apply`.

2. **Edit Existing Text (`existing_text`)**
   - Uses `pdfjs-dist` to render pages and expose selectable native PDF text runs (`GET /api/v1/editing/documents/{id}/pages/{p}/text`).
   - Resolves selected text to exact span/character coordinates (`POST /api/v1/editing/documents/{id}/text/resolve`).
   - Replaces or permanently deletes (`delete_text: true`) selected text via transparent PyMuPDF PDF redaction (`PDF_REDACT_TEXT_REMOVE`) followed by styled PDF text reinsertion (`POST /api/v1/editing/documents/{id}/text/replace`), preserving images and vector graphics.

3. **Edit Images (`image_edit`)**
   - Extracts distinct placement records (`image_id`, `xref`, `smask_xref`, `is_shared_resource`, `in_form_xobject`, `is_clipped`, visual transform, rotation) per page (`GET /api/v1/editing/documents/{id}/pages/{p}/images`).
   - Supports uploading/adding PNG, JPEG, and WebP images (validated up to `10 MB` and `8000 px`), interactive drag move, corner-handle resize (aspect-locked or free), non-destructive PDF clipping (`clip`) vs permanent pixel crop (`permanent`), orthogonal (`90°/180°/270°`) and arbitrary rotation, placement-scoped or shared-resource (`replace_all_shared`) replacement, and targeted deletion.

4. **Manage Pages (`manage_pages`)**
   - Renders batched PDF.js page thumbnails (`16` thumbnails per batch) alongside dimensions, paper-size detection (`A4`, `A3`, `A5`, `Letter`, `Legal`, `Custom`), orientation, rotation, annotations/images counts, and PDF page labels.
   - Supports multi-page selection, drag-and-drop & keyboard reordering with pre-save order preview, inserting blank pages, inserting pages from other user-owned PDFs, deleting pages (preventing 0-page outputs), rotating pages cleanly on top of existing `/Rotate`, duplicating pages, extracting ordered pages, splitting (`every_page`, `group_size`, `ranges` up to `100` files atomically), and merging `2..20` owned PDFs.

---

## 2. Fonts, Fallback & Multilingual Support

- **Bundled Fonts (`backend/assets/fonts/`):** Verified SIL OFL 1.1 Liberation Sans/Serif/Mono and Noto Sans fonts provide embedded Latin and Cyrillic coverage.
- **Permitted Host Fallback Fonts:** Host system fonts are inspected via OpenType/TrueType `OS/2` `fsType` embedding permission bits; fonts marked restricted-license or bitmap-only are rejected rather than embedded illegally.
- **RTL & Complex Scripts:** Bidirectional (`auto`/`ltr`/`rtl`) ordering is supported when runtime host shaping/font support is available; unsupported glyphs fail cleanly with a descriptive HTTP `422` message instead of silently substituting tofu (`□`) boxes.

---

## 3. Undo & Redo Behavior

- **Overlay Mode:** Full local operation-level **Undo** / **Redo** for adding, moving, resizing, and deleting unsaved overlays prior to saving.
- **Saved-Document Revisions (`Undo Edit` / `Redo Edit`):** Single-output edits across *Edit Existing Text*, *Edit Images*, and *Manage Pages* record lightweight document-metadata snapshots (up to `20` entries, retaining zero multi-MB PDF byte buffers in memory) allowing instant switching back and forth between saved immutable revisions.
- **Limitations:** Multi-document *Split PDF* creates multiple standalone library files without altering the active document and is excluded from the linear revision stack. Changing documents via *Switch PDF* clears overlay and revision history to prevent cross-document state leakage.

---

## 4. Known PDF Compatibility & Processing Limits

- **Encrypted / Password-Protected PDFs:** Rejected (`HTTP 400`) in the editor; unlock them first using the *Unlock PDF* security tool.
- **Scanned / Image-Only Pages:** Pages lacking embedded character streams cannot use native text editing (`Edit Existing Text`); run *OCR PDF* or *Searchable PDF* first.
- **Dense Page Layouts:** Existing-text replacement prevents silent overlapping collisions when expanded replacement text exceeds cleared spacing (`allow_margin_expansion`).
- **Limits:** `500` overlay ops/save, `60` text/image/page edits per minute per user, `10 MB` max uploaded edit image (`8000 px` edge / `25M` pixels), `100` max output documents per split request, `20` max source PDFs per merge, and global `MAX_PDF_PAGES` enforcement.
- **Security & Immutability:** Every endpoint enforces cookie/JWT authentication and per-user document ownership; source PDFs are never overwritten, failed database writes roll back transactions, and temporary/orphan files are removed automatically.
