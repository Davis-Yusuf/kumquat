# Python helpers

The PDF, OCR and HEIC work that Python does better than JavaScript. Each helper runs as its own process, started with `python -W ignore <script> <arguments>` by `runHelper` (`src/features/conversion/engine-kit/python.js`). The Python used is `KUMQUAT_PYTHON` when set, else the shipped `engines/python/bin/python3`, else `python3` on PATH. The packages are in `requirements.txt`.

| File | What it does |
|---|---|
| `pdf_to_docx.py` | PDF to editable Word: `<in.pdf> <out.docx>` |
| `pdf_to_text.py` | PDF to Markdown, HTML or text: `<in.pdf> <out> <md\|html\|txt> [images folder]` |
| `pdf_to_tables.py` | The tables of a PDF as JSON for the Excel writer: `<in.pdf> <out.json>` |
| `pdf_to_layout.py` | Text with exact positions and background pictures, for the PowerPoint writer: `<in.pdf> <out folder>` |
| `unlock.py` | A PDF or Office file with a password: `probe <in>`, or `open <in> [<out>]` with the password on standard input |
| `image_to_heic.py` | An image to HEIC: `<in> <out.heic>` |

The other files are libraries: `helper.py` (package check, progress, running a PDF job), `pdf_ocr.py` (reads scans with RapidOCR), `pdf_fonts.py` (font names, and the installed fonts through fontconfig's `fc-list`), `pdf_spans.py`, `pdf_structure.py`, `pdf_layout.py` and `pdf_flow/` (the Word converter).

Output: `KUMQUAT_PROGRESS <0..1>` lines, `OK` at the end, a one-line reason on stderr. Exit codes: 0 done, 1 failed, 2 a package is missing, 3 the PDF has no text; `unlock.py` also 4 (wrong password) and 5 (cannot be opened). `KUMQUAT_DEBUG=1` makes the Word converter report what it chose.
