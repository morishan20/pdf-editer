# My Tools

A website of file tools that run entirely in the browser. Files are never uploaded.

| Page | Tool |
|---|---|
| `index.html` | Home page listing every tool |
| `pdf.html` | PDF editor: text, signatures, drawing, editing existing text, pages, open Word files, Word export, compress, OCR |
| `video.html` | Video converter: MKV to MP4, WebM, MOV, AVI, GIF, or sound only (MP3, M4A, WAV) |
| `audio-editor.html` | Audio editor: trim, cut, split into parts (by hand, evenly or at quiet gaps), join with crossfades, extra tracks with volume/loop/mute, record, fade, volume, speed, reverse; save in 14 formats or as separate parts |
| `audio-converter.html` | Audio converter: reads almost any audio (WMA, AMR, APE, ALAC, AC3, DTS…); saves MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, ALAC, AIFF, WavPack, WMA, AC3, MP2, M4R ringtone; batches or join into one |
| `pdf-to-word.html` | PDF to Word: turns PDFs into editable .docx (headings, bold and italic, fonts, pictures; scans kept as pictures) or an exact-look .docx; batches, locked PDFs and zip. Word to PDF lives in the PDF editor (`word.html` now forwards there) |
| `image.html` | Image converter and resizer: HEIC, PNG, WebP, GIF, BMP, SVG to JPG, PNG, WebP or AVIF |
| `look.html` | Photo look copier: reads the colour and tone of an edited photo or screenshot, copies it onto your photos (JPG, PNG, HEIC, RAW; many at once) and saves it as a Lightroom preset (.xmp), LUT (.cube) or HaldCLUT (.png) |

Made by morishan.

## Hosting

Upload the whole folder (all `.html` files plus `assets/`, `icons/`, `samples/`, `vendor/`, `manifest.webmanifest` and `sw.js`) to any static host: GitHub Pages, Netlify, Cloudflare Pages or your own server. Serve it over HTTPS so the site can be installed as an app and work offline.

The video and audio engine (about 31 MB, stored as `vendor/ffmpeg/ffmpeg-core.wasm.part1` and `.part2` because Cloudflare Pages refuses files over 25 MiB; the page joins them) is the single-thread build, so it needs no special server headers. It downloads the first time someone converts video or audio, and is then kept for offline use.

## Editing

- `blue-pencil-pdf.html` is the source of the PDF editor. After changing it, run `python3 build_site.py` to rebuild `pdf.html`.
- `assets/kit.css` and `assets/kit.js` hold the look and helpers shared by the other tools: the brand mark and footer, format pills (`Kit.pills`), the "More options" counter (`Kit.moreOptions`) and "Try a sample" (`Kit.trySample`).
- `samples/` holds the small files behind the "Try a sample" buttons (a photo, a song, a video and a PDF), all made for this site.
- When you change a page, bump `CACHE` in `sw.js` so installed copies pick up the new version promptly.

## Turning it into an app later

The site is already a Progressive Web App (installable from the browser). For app stores, wrap the same folder with Capacitor (Android and iOS) or Tauri/Electron (desktop).

Third-party licenses are listed in `vendor/LICENSES.md`.
