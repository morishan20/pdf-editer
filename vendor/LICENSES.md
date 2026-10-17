# Bundled third-party files

| File(s) | Project | Version | License |
|---|---|---|---|
| pdf.min.js, pdf.worker.min.js | pdf.js (Mozilla) | 3.11.174 | Apache-2.0 |
| pdf-lib.min.js | pdf-lib | 1.17.1 | MIT |
| fontkit.umd.min.js | @pdf-lib/fontkit | 1.1.1 | MIT |
| jszip.min.js | JSZip | 3.10.1 | MIT or GPL-3.0 (dual) |
| tesseract/tesseract.min.js, tesseract/worker.min.js | tesseract.js | 5.1.1 | Apache-2.0 |
| tesseract/tesseract-core-*.wasm.js | tesseract.js-core | 5.1.1 | Apache-2.0 |
| tesseract/lang/eng.traineddata.gz | @tesseract.js-data/eng (tessdata 4.0.0_best_int) | 1.0.0 | MIT (package); model data Apache-2.0 |
| fonts/DejaVuSans*.ttf | DejaVu Fonts | 2.37 | Bitstream Vera / DejaVu license, see fonts/LICENSE |

Note: raw control characters inside string literals in the minified JavaScript files were rewritten as
equivalent `\xNN` escape sequences so the files are plain text. Behaviour is unchanged.
