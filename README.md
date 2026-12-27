# Local OCR — Image to Text

A fast, privacy-first OCR (Optical Character Recognition) web app that extracts editable text from images, screenshots, receipts, camera captures, and multi-page PDFs directly inside your browser. Powered by WebAssembly and Web Workers — **your files never leave your device.**

**Live Demo:** [https://localocrimagetotext.netlify.app/](https://localocrimagetotext.netlify.app/) 

## Features

### Flexible Input & Batch Queue
- **Multiple input methods:** Upload via file picker, drag & drop anywhere onto the window, paste screenshots with `Ctrl+V`, or capture directly from your webcam/camera.
- **Supported formats:** `PNG`, `JPG`, `WebP`, `BMP`, `TIFF`, `GIF`, and `PDF`.
- **Multi-page PDF support:** Select specific pages (e.g., `1-5, 8`) or use quick presets (`All`, `First 5`, `First 10`) to render pages locally into the queue.
- **Built-in sample:** One-click Indonesian + English sample receipt (`Try Sample Receipt`) to test OCR immediately.
- **Batch processing:** Queue multiple files, scan items individually or run **Scan All** sequentially while reusing the Tesseract worker, with live progress bars and stop control.
- **Data-loss guard:** Confirmation dialog before navigating away if images or results are still in memory.

### Image Preprocessing & Visual Inspection
- **Quick presets:** `Original`, `Document` (crisp B/W text), `Receipt` (high contrast), and `Dark Mode` (invert light text on dark backgrounds).
- **Transformations:** Rotate (`↺ 90°`, `↻ 90°`, `180°`), horizontal flip, upscale (`1×`, `1.5×`, `2×`), and fine deskew (`-15°` to `15°`).
- **Color & binarization:** Adjust brightness, contrast, grayscale, color inversion, and B/W threshold with **Auto (Otsu)** threshold detection.
- **Region of Interest (ROI):** Drag to select and scan only a specific area of an image.
- **Live comparison & word highlights:** Toggle between original and processed previews, and inspect word-level confidence bounding boxes directly on the canvas:
  - **Green (≥85%)** — Good confidence
  - **Amber (60–84%)** — Worth checking
  - **Red (<60%)** — Low confidence

### OCR Engine Controls
- **Multi-language recognition:** Select one or more languages (defaults to Indonesian + English: `ind` + `eng`).
- **Layout Mode (PSM):** Configure Tesseract Page Segmentation Modes for receipts, columns, or single blocks of text.
- **Character whitelist:** Restrict recognition to all characters, numbers & currency symbols (`0123456789.,+-:/()%$Rp `), or a custom character list.
- **Spacing & PDF options:** Toggle interword space/column preservation and optional Searchable PDF generation.

### Smart Cleanup, Entity Extraction & Export
- **Editable output:** Full text editor with 40-step Undo/Redo history, quick Copy button, confidence badge, word/character/line counters, and scan duration.
- **One-click cleanup:** Fix hyphenated line breaks, merge wrapped paragraphs, trim extra whitespace/blank lines, normalize smart quotes & hidden control characters, or restore the raw unedited OCR result.
- **Find & Replace:** Supports case-sensitive matching, regular expressions (`Regex`), and live match count previews.
- **Automatic data extraction (`Data` tab):** Detects and lets you copy **Emails**, **URLs**, **Phone Numbers**, **Dates**, and **Currency & Amounts** individually or per group.
- **Multi-format export:** Export the current file or all completed batch items combined as **Copy Text**, `.TXT`, `.MD`, or `.JSON`, plus single-item `.TSV`, `.hOCR`, and **Searchable `.PDF`**.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+V` | Paste an image from clipboard |
| `Ctrl+Enter` / `Cmd+Enter` | Run OCR on the active item |
| `Esc` | Close active modal or cancel area selection (crop) |

## Tech Stack

| Technology | Role | License |
| :--- | :--- | :--- |
| [SvelteKit](https://svelte.dev) & Svelte 5 | Application framework (runes mode) | MIT |
| [TypeScript](https://www.typescriptlang.org/) | Static typing | Apache-2.0 |
| [Tailwind CSS](https://tailwindcss.com) | Responsive UI styling | MIT |
| [tesseract.js](https://www.npmjs.com/package/tesseract.js) | WebAssembly Tesseract OCR engine | Apache-2.0 |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) | Client-side PDF page rendering | Apache-2.0 |

## Project Structure

```text
src/
├── app.d.ts
├── app.html
├── lib/
│   ├── assets/
│   ├── components/
│   │   ├── CameraModal.svelte
│   │   └── ImageCanvasEditor.svelte
│   ├── types/
│   │   └── ocr.ts
│   ├── utils/
│   │   ├── imagePreprocess.ts
│   │   ├── ocrEngine.ts
│   │   ├── pdfRenderer.ts
│   │   └── textCleanup.ts
│   └── index.ts
└── routes/
    ├── +layout.svelte
    ├── +layout.ts
    ├── +page.svelte
    ├── layout.css
    └── about/
        └── +page.svelte
```

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (LTS recommended) and `npm`

### Installation & Development

```bash
# Clone the repository
git clone [https://github.com/bgst-p/Local-OCR-Image-to-Text.git](https://github.com/bgst-p/Local-OCR-Image-to-Text.git)
cd Local-OCR-Image-to-Text

# Install dependencies
npm install

# Start the development server
npm run dev
```

### Verification & Production Build

```bash
npx svelte-kit sync && npx svelte-check && npx eslint . && npm run build
```

## Privacy Note

All image rendering, preprocessing, PDF parsing, and OCR recognition run strictly in browser memory with zero server uploads. On the first scan for a selected language, Tesseract.js downloads the corresponding `traineddata` language pack once and caches it locally in your browser for subsequent runs.

## Acknowledgments

Special thanks to the maintainers of [Tesseract.js](https://github.com/naptha/tesseract.js), Google’s Tesseract OCR engine, and Mozilla’s [PDF.js](https://mozilla.github.io/pdf.js/) project for bringing fast document parsing and OCR directly to the web platform.

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
