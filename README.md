# Offline Notes AI

Turns text, PDFs and transcripts into notes (including EMR-style notes) using an AI model that runs
inside your own browser. After a one-time model download it works with **no internet and no cloud**.
Your text never leaves your computer.

## Use it online
https://arqamsalam.github.io/offline-notes-ai/

Each device downloads its own copy of the model once. On phones use only the Tiny or Light model.
Never commit patient information to this repository: it is public.

## Or run it from this folder
1. Unzip this folder.
2. Windows: double-click `start-windows.bat`. Mac/Linux: double-click `start-mac-linux.command`
   (or run `python3 start.py`). Needs only Python 3.
3. Your browser opens at http://localhost:8765. Use **Chrome or Edge** (WebGPU required).

## First time (needs internet once)
Pick a model in step 3 and press **Download & load**. It is stored in the browser.
From then on it works offline. Models marked "✓ downloaded" are ready for offline use.

Tip: in Chrome, click the install icon in the address bar. The app then opens like a normal
program, even with the server stopped, as long as the browser keeps its stored data.

## Which model?
| Model | Download | Graphics memory | Use for |
|---|---|---|---|
| Qwen 2.5 3B | ~2 GB | ~3 GB | quick general notes |
| Phi 3.5 mini | ~2.3 GB | ~4 GB | better reasoning, mid laptops |
| **Llama 3.1 8B / Qwen 2.5 7B** | ~4.5 GB | ~5–6 GB | **EMR notes (best here)** |

## Clinical / EMR notes
Progress note (hospitalist), H&P, discharge summary, consult, SOAP, I-PASS handoff, patient instructions.
The AI is told to copy values exactly, never add findings, and write "Not documented" or "[verify: …]"
instead of guessing. Paste your raw material (rounding notes, results, overnight events, a prior note)
and it drafts the structure.

**Your instructions:** every note type has an instructions box, remembered per type on that device. Name a set
and save it to get your own button under "My note types". Instructions control format, never the facts.

**Important limits:** these are 3–8 billion-parameter models, far smaller than cloud AI. They know
medicine reasonably well but can miss details, mix up numbers, and their knowledge stops at their
training date, so guidelines may be out of date. Treat every output as a draft and verify it against
the chart before signing. Handling of PHI and compliance remain your responsibility.

## Files
`index.html app.js lib.js style.css sw.js` is the app. `vendor/` holds the AI engine (WebLLM 0.2.89) and
PDF reader (PDF.js 6.5), bundled so no internet is needed to load the app.
Scanned (image-only) PDFs need OCR first. If you edit app files, change `ona-shell-v4` in `sw.js`.
