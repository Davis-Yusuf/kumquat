# Third-party notices

Kumquat is licensed under the [GNU AGPL v3 or later](LICENSE). This file is written by `npm run notices`; do not edit it by hand.

## Origin of the code

The conversion code of Kumquat (`src/features/conversion`, `src/shared`, `python`) comes from
[Pomelo](https://github.com/zzvimalzz/pomelo), AGPL-3.0-or-later, and has been changed for Linux.

## Programs shipped with Kumquat

| Program | Licence | Source code | Build shipped |
| --- | --- | --- | --- |
| Electron 45.8.2 (with Chromium and Node.js) | MIT; the notices of its parts are in `LICENSES.chromium.html` beside the program | https://github.com/electron/electron/tree/v45.8.2 | https://github.com/electron/electron/releases/tag/v45.8.2 |
| FFmpeg and ffprobe, jellyfin-ffmpeg 8.1.3-2 | GPL-3.0-or-later (built with x264, x265 and other libraries) | https://github.com/jellyfin/jellyfin-ffmpeg/archive/refs/tags/v8.1.3-2.tar.gz | https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v8.1.3-2/jellyfin-ffmpeg_8.1.3-2_portable_linux64-gpl.tar.xz |
| 7-Zip 26.06 | LGPL-2.1-or-later, parts BSD-2-Clause and BSD-3-Clause, with the unRAR restriction below | https://github.com/ip7z/7zip/releases/download/26.06/7z2606-src.tar.xz | https://github.com/ip7z/7zip/releases/download/26.06/7z2606-linux-x64.tar.xz |
| Pandoc 3.15 | GPL-2.0-or-later | https://github.com/jgm/pandoc/archive/refs/tags/3.15.tar.gz | https://github.com/jgm/pandoc/releases/download/3.15/pandoc-3.15-linux-amd64.tar.gz |
| CPython 3.13.18, python-build-standalone 20261215 | PSF-2.0; the libraries built into it have their own licences | https://github.com/astral-sh/python-build-standalone/tree/20261215 | https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.13.18%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz |

The licence texts of FFmpeg, 7-Zip and Pandoc are in `resources/engines/licenses`; Python's is in
`resources/engines/python/lib/python3.13/LICENSE.txt`. LibreOffice is not shipped: Kumquat uses the one installed on the system.

**unRAR restriction.** 7-Zip reads RAR archives with code derived from unRAR. That code may be used to read RAR archives, but not to
develop a RAR (WinRAR) compatible archiver or to re-create the RAR compression algorithm.

## Python packages

Each package's own licence files are in its `.dist-info` folder under `resources/engines/python`.

| Package | Version | Licence | Source |
| --- | --- | --- | --- |
| certifi | 2026.11.20 | MPL-2.0 | https://pypi.org/project/certifi/2026.11.20/#files |
| cffi | 2.1.1 | MIT-0 | https://pypi.org/project/cffi/2.1.1/#files |
| charset-normalizer | 3.5.3 | MIT | https://pypi.org/project/charset-normalizer/3.5.3/#files |
| colorlog | 6.12.0 | MIT License | https://pypi.org/project/colorlog/6.12.0/#files |
| cryptography | 51.0.1 | Apache-2.0 OR BSD-3-Clause | https://pypi.org/project/cryptography/51.0.1/#files |
| flatbuffers | 26.12.11 | Apache 2.0 | https://pypi.org/project/flatbuffers/26.12.11/#files |
| idna | 3.22 | BSD-3-Clause | https://pypi.org/project/idna/3.22/#files |
| lxml | 6.2.1 | BSD-3-Clause | https://pypi.org/project/lxml/6.2.1/#files |
| msoffcrypto-tool | 6.1.0 | MIT | https://pypi.org/project/msoffcrypto-tool/6.1.0/#files |
| numpy | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | https://pypi.org/project/numpy/2.5.5/#files |
| olefile | 0.47 | BSD | https://pypi.org/project/olefile/0.47/#files |
| omegaconf | 2.4.0 | BSD-3-Clause | https://pypi.org/project/omegaconf/2.4.0/#files |
| onnxruntime | 1.31.1 | MIT License | https://pypi.org/project/onnxruntime/1.31.1/#files |
| opencv-python-headless | 5.1.0.95 | Apache-2.0 | https://pypi.org/project/opencv-python-headless/5.1.0.95/#files |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause | https://pypi.org/project/packaging/26.4/#files |
| pillow | 13.0.0 | MIT-CMU | https://pypi.org/project/pillow/13.0.0/#files |
| pillow_heif | 1.8.1 | BSD-3-Clause | https://pypi.org/project/pillow_heif/1.8.1/#files |
| protobuf | 7.37.1 | BSD-3-Clause | https://pypi.org/project/protobuf/7.37.1/#files |
| pyclipper | 1.4.0 | MIT | https://pypi.org/project/pyclipper/1.4.0/#files |
| pycparser | 3.12 | BSD-3-Clause | https://pypi.org/project/pycparser/3.12/#files |
| pymupdf | 1.28.2 | AGPL-3.0-or-later or Artifex commercial | https://pypi.org/project/pymupdf/1.28.2/#files |
| python-docx | 1.2.0 | MIT | https://pypi.org/project/python-docx/1.2.0/#files |
| PyYAML | 6.0.5 | MIT | https://pypi.org/project/PyYAML/6.0.5/#files |
| rapidocr | 3.10.0 | Apache-2.0 | https://pypi.org/project/rapidocr/3.10.0/#files |
| requests | 2.34.2 | Apache-2.0 | https://pypi.org/project/requests/2.34.2/#files |
| shapely | 2.2.0 | BSD-3-Clause | https://pypi.org/project/shapely/2.2.0/#files |
| six | 1.17.0 | MIT | https://pypi.org/project/six/1.17.0/#files |
| tqdm | 4.70.2 | MPL-2.0 AND MIT | https://pypi.org/project/tqdm/4.70.2/#files |
| typing_extensions | 4.16.0 | PSF-2.0 | https://pypi.org/project/typing_extensions/4.16.0/#files |
| urllib3 | 2.8.1 | MIT | https://pypi.org/project/urllib3/2.8.1/#files |

Some wheels carry other libraries: PyMuPDF holds MuPDF (AGPL-3.0, https://github.com/ArtifexSoftware/mupdf); pillow-heif holds libheif and libde265
(LGPL-3.0, https://github.com/strukturag) and the x265 encoder (GPL-2.0-or-later, https://github.com/Multicorewareinc/x265); opencv-python-headless holds FFmpeg
(LGPL-2.1-or-later, https://ffmpeg.org) and others listed in its `LICENSE-3RD-PARTY.txt`; Shapely holds GEOS (LGPL-2.1,
https://github.com/libgeos/geos); lxml holds libxml2 and libxslt (MIT); NumPy holds OpenBLAS (BSD-3-Clause) and the GCC runtime (GPL-3.0 with the GCC
exception). RapidOCR's wheel holds the PP-OCR models of PaddleOCR (Apache-2.0, https://github.com/PaddlePaddle/PaddleOCR).

## npm packages (143)

The production dependencies as packaged for x86_64 Linux. Each package's licence text is in its folder inside the app. libvips
(`@img/sharp-libvips-linux-x64`) and `libheif-js` are LGPL; their source is at the linked repositories.

| Package | Licence |
| --- | --- |
| [@e965/xlsx@0.20.3](https://github.com/e965/sheetjs-npm-publisher) | Apache-2.0 |
| [@img/colour@1.1.0](https://github.com/lovell/colour) | MIT |
| [@img/sharp-libvips-linux-x64@1.3.5](https://github.com/lovell/sharp-libvips) | LGPL-3.0-or-later |
| [@img/sharp-linux-x64@0.35.6](https://github.com/lovell/sharp) | Apache-2.0 |
| [@mixmark-io/domino@2.3.0](https://github.com/mixmark-io/domino) | (BSD-2-Clause AND MIT) |
| [@napi-rs/canvas-linux-x64-gnu@1.2.1](https://github.com/Brooooooklyn/canvas) | MIT |
| [@napi-rs/canvas@1.2.1](https://github.com/Brooooooklyn/canvas) | MIT |
| [@oozcitak/dom@1.15.5](https://github.com/oozcitak/dom) | MIT |
| [@oozcitak/dom@1.15.6](https://github.com/oozcitak/dom) | MIT |
| [@oozcitak/infra@1.0.3](https://github.com/oozcitak/infra) | MIT |
| [@oozcitak/infra@1.0.5](https://github.com/oozcitak/infra) | MIT |
| [@oozcitak/url@1.0.0](https://github.com/oozcitak/url) | MIT |
| [@oozcitak/util@1.0.1](https://github.com/oozcitak/util) | MIT |
| [@oozcitak/util@1.0.2](https://github.com/oozcitak/util) | MIT |
| [@oozcitak/util@8.0.0](https://github.com/oozcitak/util) | MIT |
| [@oozcitak/util@8.3.3](https://github.com/oozcitak/util) | MIT |
| [@oozcitak/util@8.3.4](https://github.com/oozcitak/util) | MIT |
| [@pdf-lib/standard-fonts@1.0.0](https://github.com/Hopding/standard-fonts) | MIT |
| [@pdf-lib/upng@1.0.1](https://github.com/Hopding/upng) | MIT |
| [@selderee/plugin-htmlparser2@0.12.0](https://github.com/mxxii/selderee) | MIT |
| [@types/node@22.20.8](https://github.com/DefinitelyTyped/DefinitelyTyped) | MIT |
| [@types/node@26.6.12](https://github.com/DefinitelyTyped/DefinitelyTyped) | MIT |
| [@xmldom/xmldom@0.8.15](https://github.com/xmldom/xmldom) | MIT |
| [argparse@3.0.5](https://github.com/nodeca/argparse) | PSF-2.0 |
| [base64-js@1.5.1](https://github.com/beatgammit/base64-js) | MIT |
| [browser-split@0.0.1](https://github.com/juliangruber/browser-split) | MIT |
| [buffer-crc32@0.2.13](https://github.com/brianloveswords/buffer-crc32) | MIT |
| [call-bind-apply-helpers@1.0.2](https://github.com/ljharb/call-bind-apply-helpers) | MIT |
| [call-bound@1.0.4](https://github.com/ljharb/call-bound) | MIT |
| [camelize@1.0.1](https://github.com/ljharb/camelize) | MIT |
| [color-name@1.1.4](https://github.com/git@github.com:colorjs/color-name) | MIT |
| [core-util-is@1.0.3](https://github.com/isaacs/core-util-is) | MIT |
| [deepmerge-ts@8.0.3](https://github.com/RebeccaStevens/deepmerge-ts) | BSD-3-Clause |
| [detect-libc@2.1.2](https://github.com/lovell/detect-libc) | Apache-2.0 |
| [dingbat-to-unicode@1.0.2](https://github.com/mwilliamson/dingbat-to-unicode) | BSD-2-Clause |
| [docx@9.20.0](https://github.com/dolanmiu/docx) | MIT |
| [dom-serializer@0.2.2](https://github.com/cheeriojs/dom-renderer) | MIT |
| [dom-serializer@2.0.0](https://github.com/cheeriojs/dom-serializer) | MIT |
| [dom-walk@0.1.2](https://github.com/Raynos/dom-walk) | MIT |
| [domelementtype@1.3.1](https://github.com/fb55/domelementtype) | BSD-2-Clause |
| [domelementtype@2.3.0](https://github.com/fb55/domelementtype) | BSD-2-Clause |
| [domhandler@2.4.2](https://github.com/fb55/DomHandler) | BSD-2-Clause |
| [domhandler@5.0.3](https://github.com/fb55/domhandler) | BSD-2-Clause |
| [domutils@1.7.0](https://github.com/FB55/domutils) | BSD-2-Clause |
| [domutils@3.2.2](https://github.com/fb55/domutils) | BSD-2-Clause |
| [duck@0.1.12](https://github.com/mwilliamson/duck.js) | BSD |
| [dunder-proto@1.0.1](https://github.com/es-shims/dunder-proto) | MIT |
| [ent@2.2.2](https://github.com/ljharb/ent) | MIT |
| [entities@1.1.2](https://github.com/fb55/entities) | BSD-2-Clause |
| [entities@2.2.0](https://github.com/fb55/entities) | BSD-2-Clause |
| [entities@4.5.0](https://github.com/fb55/entities) | BSD-2-Clause |
| [entities@7.0.1](https://github.com/fb55/entities) | BSD-2-Clause |
| [error@4.4.0](https://github.com/Raynos/error) | MIT |
| [es-define-property@1.0.1](https://github.com/ljharb/es-define-property) | MIT |
| [es-errors@1.3.0](https://github.com/ljharb/es-errors) | MIT |
| [es-object-atoms@1.1.2](https://github.com/ljharb/es-object-atoms) | MIT |
| [ev-store@7.0.0](https://github.com/Raynos/ev-store) | MIT |
| [fd-slicer@1.1.0](https://github.com/andrewrk/node-fd-slicer) | MIT |
| [fflate@0.8.4](https://github.com/101arrowz/fflate) | MIT |
| [function-bind@1.1.2](https://github.com/Raynos/function-bind) | MIT |
| [get-intrinsic@1.3.0](https://github.com/ljharb/get-intrinsic) | MIT |
| [get-proto@1.0.1](https://github.com/ljharb/get-proto) | MIT |
| [global@4.4.0](https://github.com/Raynos/global) | MIT |
| [gopd@1.2.0](https://github.com/ljharb/gopd) | MIT |
| [has-symbols@1.1.0](https://github.com/inspect-js/has-symbols) | MIT |
| [has-tostringtag@1.0.2](https://github.com/inspect-js/has-tostringtag) | MIT |
| [hasown@2.0.4](https://github.com/inspect-js/hasOwn) | MIT |
| [heic-convert@2.1.0](https://github.com/catdad-experiments/heic-convert) | ISC |
| [heic-decode@2.1.0](https://github.com/catdad-experiments/heic-decode) | ISC |
| [html-entities@2.6.1](https://github.com/mdevils/html-entities) | MIT |
| [html-to-docx@1.8.0](https://github.com/privateOmega/html-to-docx) | MIT |
| [html-to-text@10.0.1](https://github.com/html-to-text/node-html-to-text) | MIT |
| [html-to-vdom@0.7.0](https://github.com/TimBeyer/html-to-vdom) | ISC |
| [htmlparser2@10.1.0](https://github.com/fb55/htmlparser2) | MIT |
| [htmlparser2@3.10.1](https://github.com/fb55/htmlparser2) | MIT |
| [https@1.0.0](https://www.npmjs.com/package/https) | ISC |
| [image-size@2.4.0](https://codeberg.org/image-size/image-size) | MIT |
| [image-to-base64@2.2.0](https://github.com/renanbastos93/image-to-base64) | MIT |
| [immediate@3.0.6](https://github.com/calvinmetcalf/immediate) | MIT |
| [individual@3.0.0](https://github.com/Raynos/individual) | MIT |
| [inherits@2.0.4](https://github.com/isaacs/inherits) | ISC |
| [is-object@1.0.2](https://github.com/inspect-js/is-object) | MIT |
| [is-regex@1.2.1](https://github.com/inspect-js/is-regex) | MIT |
| [isarray@1.0.0](https://github.com/juliangruber/isarray) | MIT |
| [jpeg-js@0.4.4](https://github.com/eugeneware/jpeg-js) | BSD-3-Clause |
| [jszip@3.10.2](https://github.com/Stuk/jszip) | (MIT OR GPL-3.0-or-later) |
| [leac@0.7.0](https://github.com/mxxii/leac) | MIT |
| [libheif-js@1.23.7](https://github.com/catdad-experiments/libheif-js) | LGPL-3.0 |
| [lie@3.3.0](https://github.com/calvinmetcalf/lie) | MIT |
| [lodash@4.18.1](https://github.com/lodash/lodash) | MIT |
| [lop@0.4.2](https://github.com/mwilliamson/lop) | BSD-2-Clause |
| [mammoth@1.13.1](https://github.com/mwilliamson/mammoth.js) | BSD-2-Clause |
| [marked@18.4.4](https://github.com/markedjs/marked) | MIT |
| [math-intrinsics@1.1.0](https://github.com/es-shims/math-intrinsics) | MIT |
| [mime-db@1.52.0](https://github.com/jshttp/mime-db) | MIT |
| [mime-types@2.1.35](https://github.com/jshttp/mime-types) | MIT |
| [min-document@2.19.2](https://github.com/Raynos/min-document) | MIT |
| [nanoid@3.3.20](https://github.com/ai/nanoid) | MIT |
| [nanoid@6.0.2](https://github.com/ai/nanoid) | MIT |
| [next-tick@0.2.2](https://github.com/medikoo/next-tick) | MIT |
| [node-fetch@2.7.0](https://github.com/bitinn/node-fetch) | MIT |
| [option@0.2.4](https://github.com/mwilliamson/node-options) | BSD-2-Clause |
| [pako@1.0.11](https://github.com/nodeca/pako) | (MIT AND Zlib) |
| [parseley@0.13.1](https://github.com/mxxii/parseley) | MIT |
| [pdf-lib@1.17.1](https://github.com/Hopding/pdf-lib) | MIT |
| [pdfjs-dist@6.5.438](https://github.com/mozilla/pdf.js) | Apache-2.0 |
| [peberminta@0.10.0](https://github.com/mxxii/peberminta) | MIT |
| [pend@1.2.0](https://github.com/andrewrk/node-pend) | MIT |
| [pngjs@6.0.0](https://github.com/lukeapage/pngjs) | MIT |
| [pptxgenjs@4.0.1](https://github.com/gitbrent/PptxGenJS) | MIT |
| [process-nextick-args@2.0.1](https://github.com/calvinmetcalf/process-nextick-args) | MIT |
| [process@0.11.10](https://github.com/shtylman/node-process) | MIT |
| [punycode@1.4.1](https://github.com/bestiejs/punycode.js) | MIT |
| [readable-stream@2.3.8](https://github.com/nodejs/readable-stream) | MIT |
| [readable-stream@3.6.2](https://github.com/nodejs/readable-stream) | MIT |
| [safe-buffer@5.1.2](https://github.com/feross/safe-buffer) | MIT |
| [safe-regex-test@1.1.0](https://github.com/ljharb/safe-regex-test) | MIT |
| [saxes@5.0.1](https://github.com/lddubeau/saxes) | ISC |
| [selderee@0.12.0](https://github.com/mxxii/selderee) | MIT |
| [semver@7.8.6](https://github.com/npm/node-semver) | ISC |
| [setimmediate@1.0.5](https://github.com/YuzuJS/setImmediate) | MIT |
| [sharp@0.35.6](https://github.com/lovell/sharp) | Apache-2.0 |
| [string_decoder@1.1.1](https://github.com/nodejs/string_decoder) | MIT |
| [string-template@0.2.1](https://github.com/Matt-Esch/string-template) | MIT |
| [tr46@0.0.3](https://github.com/Sebmaster/tr46.js) | MIT |
| [tslib@1.14.1](https://github.com/Microsoft/tslib) | 0BSD |
| [turndown-plugin-gfm@1.0.2](https://github.com/domchristie/turndown-plugin-gfm) | MIT |
| [turndown@7.2.5](https://github.com/mixmark-io/turndown) | MIT |
| [underscore@1.13.9](https://github.com/jashkenas/underscore) | MIT |
| [undici-types@6.21.0](https://github.com/nodejs/undici) | MIT |
| [undici-types@8.9.0](https://github.com/nodejs/undici) | MIT |
| [util-deprecate@1.0.2](https://github.com/TooTallNate/util-deprecate) | MIT |
| [virtual-dom@2.1.1](https://github.com/Matt-Esch/virtual-dom) | MIT |
| [webidl-conversions@3.0.1](https://github.com/jsdom/webidl-conversions) | BSD-2-Clause |
| [whatwg-url@5.0.0](https://github.com/jsdom/whatwg-url) | MIT |
| [word-extractor@1.0.4](https://github.com/morungos/node-word-extractor) | MIT |
| [x-is-array@0.1.0](https://github.com/Matt-Esch/x-is-array) | MIT |
| [x-is-string@0.1.0](https://github.com/Matt-Esch/x-is-string) | MIT |
| [xmlbuilder@10.1.1](https://github.com/oozcitak/xmlbuilder-js) | MIT |
| [xmlbuilder2@2.1.2](https://github.com/oozcitak/xmlbuilder2) | MIT |
| [xmlchars@2.2.0](https://github.com/lddubeau/xmlchars) | MIT |
| [xtend@4.0.2](https://github.com/Raynos/xtend) | MIT |
| [yauzl@2.10.0](https://github.com/thejoshwolfe/yauzl) | MIT |
