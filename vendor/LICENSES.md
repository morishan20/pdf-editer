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
| ffmpeg/ffmpeg.js, ffmpeg/814.ffmpeg.js | @ffmpeg/ffmpeg (ffmpeg.wasm) | 0.12.10 | MIT |
| ffmpeg/ffmpeg-core.js, ffmpeg/ffmpeg-core.wasm.part1 + .part2 (the .wasm split in two) | @ffmpeg/core (FFmpeg built with x264, x265, libvpx, LAME, Vorbis, Opus and others) | 0.12.6 | GPL-2.0-or-later (FFmpeg built with --enable-gpl); source at https://github.com/ffmpegwasm/ffmpeg.wasm and https://ffmpeg.org |
| ffmpeg/ in the iPhone app only (from `mobile/engine/`) | FFmpeg 5.1.4 built without its GPL parts by `mobile/engine/build.sh`, with OpenH264 2.4.1 (Cisco), libvpx 1.13.1, LAME 3.100, libvorbis 1.3.7, libogg 1.3.5, zlib 1.3.1 | see Project | FFmpeg and LAME LGPL-2.1-or-later; the others BSD or zlib. The script names every source and can rebuild or change it |
| ffmpeg-mt/ffmpeg-core.js, .wasm, .worker.js (desktop app only, added by `desktop/scripts/copy-site.js`) | @ffmpeg/core-mt (multi-thread build of the same) | 0.12.6 | GPL-2.0-or-later; same source |
| docx-preview.min.js | docx-preview (docxjs) | 0.4.1 | Apache-2.0 |
| html2canvas.min.js | html2canvas | 1.4.1 | MIT |
| fonts/word/carlito-*.woff2, fonts/word/caladea-*.woff2 | Carlito and Caladea fonts (via @fontsource 5.3.1) | 5.3.1 | SIL Open Font License 1.1, see fonts/word/LICENSE-*.txt |
| heic2any.min.js | heic2any (includes libheif) | 0.0.4 | MIT; libheif LGPL-3.0. Not in the iPhone app |
| fonts/ui/*.woff2, fonts/ui/fonts.css (the site's interface fonts) | Anton 5.3.1, Inter (variable) 5.3.2, JetBrains Mono 5.3.1 (via @fontsource) | see Project | SIL Open Font License 1.1, see fonts/ui/LICENSE-*.txt |
| @capacitor/core, app, filesystem, share (phone app only, added by `mobile/scripts/build-www.js` and the app builds) | Capacitor (Ionic) | 9.x | MIT |

The full licence texts are in LICENSE-texts.txt. My Tools' own source is at https://github.com/morishan20/pdf-editer

Note: raw control characters inside string literals in the minified JavaScript files were rewritten as
equivalent `\xNN` escape sequences so the files are plain text. Behaviour is unchanged.
