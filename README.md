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

Made by morishan.

## Hosting

Upload the whole folder (all `.html` files plus `assets/`, `icons/`, `samples/`, `vendor/`, `manifest.webmanifest` and `sw.js`) to any static host: GitHub Pages, Netlify, Cloudflare Pages or your own server. Serve it over HTTPS so the site can be installed as an app and work offline.

The video and audio engine (about 31 MB, stored as `vendor/ffmpeg/ffmpeg-core.wasm.part1` and `.part2` because Cloudflare Pages refuses files over 25 MiB; the page joins them) is the single-thread build, so it needs no special server headers. It downloads the first time someone converts video or audio, and is then kept for offline use.

## Editing

- `blue-pencil-pdf.html` is the source of the PDF editor. After changing it, run `python3 build_site.py` to rebuild `pdf.html`.
- `assets/kit.css` and `assets/kit.js` hold the look and helpers shared by the other tools: the brand mark and footer, format pills (`Kit.pills`), the "More options" counter (`Kit.moreOptions`) and "Try a sample" (`Kit.trySample`).
- `samples/` holds the small files behind the "Try a sample" buttons (a photo, a song, a video and a PDF), all made for this site.
- When you change a page, bump `CACHE` in `sw.js` so installed copies pick up the new version promptly.
- The interface fonts (Anton, Inter, JetBrains Mono) are served from `vendor/fonts/ui/`, not Google Fonts, so pages look the same offline and in the desktop app.
- `.assetsignore` keeps `desktop/`, `mobile/`, `tests/` and other non-site files out of the Cloudflare upload.

## Tests

`tests/run.js` uses every tool through its real buttons, with each main option, and checks the files it saves (with `ffprobe`, `pdftotext`, `pdfinfo` and Python's PIL). It needs Node with Playwright, Python 3, FFmpeg and poppler-utils.

- `node tests/run.js web` tests the website in headless Chromium.
- `node tests/run.js mobile` tests the phone app's pages (after `cd mobile && npm ci && npm run www`).
- `node tests/run.js app` tests the desktop app (after `cd desktop && npm ci`; on Linux without a screen, run it under `xvfb-run -a`).
- Add a word to run only matching cases, for example `node tests/run.js web video`.
- `node tests/bench.js some-video.mp4` times one MP4 conversion on the website and in the app.

## Desktop app (Mac and Windows)

`desktop/` wraps the same pages as a desktop app with Electron. Compared with the website it:

- ships every library inside the app, so nothing downloads and it works offline from the first launch;
- uses the multi-core video engine (`@ffmpeg/core-mt`), about 2.5 times as fast at converting to MP4 on a 4-core machine. The app serves its pages with the headers that allow this; the website can't, so it keeps the single-core engine. `assets/kit.js` picks the engine, caps it at 4 threads per file (more can hang it), and runs a file again on the single-core engine if the multi-core one fails or stops responding;
- keeps converting at full speed when the window is in the background, and gives the pages more memory.

Build it yourself: `cd desktop && npm ci && npm start` (or `npm run dist:mac` / `npm run dist:win` for installers in `desktop/dist/`). `npm run site` copies the website into `desktop/site/` first, so always edit the website files, never `desktop/site/`.

GitHub Actions (`.github/workflows/desktop.yml`) builds the Mac (`.dmg`, Apple Silicon and Intel) and Windows (`.exe` installer) apps on every push to `main`; download them from the run's Artifacts. To publish a version on the Releases page, create a release with a new tag such as `desktop-v1.0.0` (the workflow attaches the files). The "Get the desktop app" buttons on `index.html` always point at the newest release's files, which keep the same names (`My-Tools-mac-arm64.dmg`, `My-Tools-mac-x64.dmg`, `My-Tools-win-x64.exe`) from version to version, so the repository must be public for visitors to download them.

The apps are not signed with paid Apple or Microsoft certificates, so the first launch shows a warning: on Mac, open it once, then click "Open Anyway" in System Settings > Privacy & Security; on Windows, click "More info" then "Run anyway". Adding an Apple Developer ID ($99 a year) and a Windows code-signing certificate as repository secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`) removes the warnings.

## Phone app (Android and iPhone)

`mobile/` wraps the same tools as a phone app with [Capacitor](https://capacitorjs.com). It has its own look (designed in Figma, `mobile/app/`), while the website and the desktop app keep theirs. Everything is inside the app, so it works with no connection; the Android app doesn't even ask for internet access. Saved files go to `Documents/My Tools` on Android and to the My Tools folder in the Files app on iPhone.

- `cd mobile && npm ci && npm run www` builds `mobile/www` from the website's pages (needs Node 24). Always edit the website files or `mobile/app/`, never `mobile/www/`. If a change on the website breaks a wording the app replaces, the build stops and says which.
- `npm run android` builds an Android app (needs the Android SDK and Java 21); `npm run ios` opens the project in Xcode (needs a Mac).
- `npm run www:ios` builds the iPhone version of the pages. App Store terms clash with the GPL, so that version uses its own video and sound engine without GPL parts (`mobile/engine/`, rebuilt with `mobile/engine/build.sh`) and leaves H.264 to OpenH264 and HEIC to the iPhone. Run the tests on it the same way.
- `node tests/run.js mobile` taps through the app's pages like a person, at phone and tablet sizes. `mobile/test/device.js` uses every tool in the installed app on an emulator or simulator.

GitHub Actions (`.github/workflows/mobile.yml`) builds and tests both. A release with a tag such as `mobile-v1.0.0` gets `My-Tools-android.apk` attached, once the signing key is in the repository's secrets (`ANDROID_KEYSTORE`, base64, and `ANDROID_KEYSTORE_PASSWORD`). Android only updates an app signed with the same key, so keep that key safe and out of the repository. Putting the iPhone app on phones needs an Apple Developer account.

Phones can also install the website itself as an app from the browser (it is a Progressive Web App).

Third-party licenses are listed in `vendor/LICENSES.md`.
