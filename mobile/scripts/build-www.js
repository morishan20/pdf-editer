// Builds mobile/www, the web part of the phone app, from the website's pages:
// the tools' own code is untouched; the page chrome is swapped for the app's design (mobile/app/).
// Every text replacement must match, so a change on the website that breaks the app fails here, not on a phone.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = path.resolve(__dirname, "..", "..");
const app = path.resolve(__dirname, "..", "app");
const out = path.resolve(__dirname, "..", "www");
// "node build-www.js ios" builds the iPhone version, which may not contain GPL code (see mobile/engine/build.sh)
const IOS = process.argv[2] === "ios";

const TOOLS = [
  { page: "pdf.html", key: "pdf", name: "PDF editor", hero: "PDF<br>editor", sub: "Edit, sign, merge and shrink PDFs.", cta: "Open a PDF", input: "emptyOpen" },
  { page: "pdf-to-word.html", key: "word", name: "PDF to Word", hero: "PDF to<br>Word", sub: "Get a Word file you can edit.", cta: "Choose PDFs", input: "file", noun: "PDF" },
  { page: "video.html", key: "video", name: "Video converter", hero: "Video<br>converter", sub: "Any video to MP4, GIF or just the sound.", cta: "Choose videos", input: "file", noun: "video" },
  { page: "audio-editor.html", key: "editor", name: "Audio editor", hero: "Audio<br>editor", sub: "Trim, split, join and layer sound.", cta: "Choose audio", input: "file" },
  { page: "audio-converter.html", key: "audio", name: "Audio converter", hero: "Audio<br>converter", sub: "Save sound in 14 formats, many at once.", cta: "Choose files", input: "file", noun: "file" },
  { page: "image.html", key: "image", name: "Image converter", hero: "Image<br>converter", sub: "HEIC to JPG. Resize. Make files small.", cta: "Choose photos", input: "file", noun: "photo" },
];

const icon = (d) => `<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const BACK = icon('<path d="M15 5l-7 7 7 7"/>');
const PLUS = icon('<path d="M12 5v14M5 12h14"/>');
const ARROW = icon('<path d="M5 12h14M13 6l6 6-6 6"/>');

/* Wording that is about browsers, mice and downloads, in the app's terms */
const DL = [[">Download</button>", ">Save</button>"]];
const TEXT = {
  "video.html": [...DL,
    ["Downloading the video engine (about 31 MB, only the first time)…", "Starting the video engine…"],
    [/<p class="note">Re-encoding runs[^]*?<\/p>/, '<p class="note">Changing MKV to MP4 is quick. Other changes redo every frame, so long videos can take several minutes. Keep the app open while it works.</p>'],
    ["The browser ran out of memory.", "Your phone ran out of memory."],
    ["The video engine didn't download. Check your connection and try again.", "The video engine didn't start. Close the app, open it and try again."]],
  "audio-converter.html": [...DL, ["Downloading the audio engine (about 31 MB, only the first time)…", "Starting the audio engine…"]],
  "image.html": [...DL,
    [/<p class="note">Saved images drop[^]*?<\/p>/, '<p class="note">Saved images drop hidden details such as GPS location and camera info.</p>'],
    ["The browser couldn't save this image.", "This image couldn't be saved."],
    ["This browser can't save ", "This phone can't save "],
    ["This picture is too big for this browser's memory.", "This picture is too big for your phone's memory."],
    ["reduced to fit browser limits", "reduced to fit your phone's limits"]],
  "pdf-to-word.html": [[">Download Word</button>", ">Save</button>"],
    [/<p class="note">Editable text keeps[^]*?<\/p>/, '<p class="note">Columns and tables become simple paragraphs. For a scan, open it in the <a href="pdf.html">PDF editor</a> and use Read scanned text first.</p>']],
  "audio-editor.html": [
    [" with the audio engine (first time downloads about 31 MB)…", "…"],
    [". Try WAV, or check your connection (the audio engine downloads the first time).", ". Try saving as WAV."],
    ["The audio engine needs to download once; check your connection.", "Try a shorter part."],
    ["Recording isn't available in this browser.", "Recording isn't available on this phone."],
    ["Allow it in your browser's site settings, then try again.", "Allow it for My Tools in your phone's settings, then try again."],
    ["This recording is too long for the browser's memory.", "This recording is too long for your phone's memory."],
    ["in a format the browser can't read", "in a format this app can't read"],
    [' : "Record with the microphone"', ' : "Record"'], ['<span class="rlbl">Record with the microphone</span>', '<span class="rlbl">Record</span>'],
    [" · double-click a part to select it", ""], ["No split points. Double-click a part to select it.", "No split points yet."]],
  "pdf.html": [
    [/const HINTS = \{[^]*?\n  \};/, `const HINTS = {
    select: "Tap a mark to select it, then drag to move it.",
    text: "Tap the page to type.",
    edit: "Tap text on the page to change it.",
    move: "Drag a box around anything to lift it out and move it.",
    crop: "Drag over the part of the page to keep.",
    draw: "Drag to draw.",
    shape: "Pick a shape, then drag on the page.",
    highlight: "Drag across the text to mark.",
    whiteout: "Drag to cover. The covered text stays in the file, so use Secure save for private information.",
  };`],
    [/<span id="saveLabel">Save PDF<\/span>/, '<span id="saveLabel">Save</span>'],
    ["It works on the website version of My Tools, which allows it to load.", "Close the app, open it and try again."],
    [". Press Ctrl+V to paste it on any page.", "."],
    ["Click directly on a word", "Tap directly on a word"], ["or press Delete to put it back", "or tap Delete to put it back"], [": click them with Select to fill them in.", ": tap them with Select to fill them in."],
    ["Use Edit text to change them, or Ctrl+F to search.", "Use Edit text to change them, or Search text to find words."],
    ['$("#saveLabel").textContent = "Save PDF"', '$("#saveLabel").textContent = "Save"'],
    ["Sign in the box with your mouse, finger or stylus. It's placed on the current page, where you can move and resize it.", "Sign with your finger. You can move and resize it on the page."],
    [/<script>if\("serviceWorker"in navigator[^]*?<\/script>/, ""]],
};

if (IOS) {
  // H.264 comes from OpenH264. It has no quality setting like x264's crf, so the quality is a fixed quantizer.
  TEXT["video.html"].push(
    ['"-c:v", "libx264", "-preset", "veryfast", ...(rate || ["-crf", String(CRF[o.quality])])', '"-c:v", "libopenh264", "-profile:v", "high", "-slices", "1", "-g", "250", ...(rate ? [...rate, "-rc_mode", "bitrate"] : ["-rc_mode", "quality", "-b:v", "60M", "-qmin", String(CRF[o.quality] + 2), "-qmax", String(CRF[o.quality] + 2)])']);
  // iPhones show a black box instead of the first frame unless told where to start
  TEXT["video.html"].push(["media.src = it.url;", 'media.src = it.url + (media.tagName === "VIDEO" ? "#t=0.001" : "");']);
  // iPhones read HEIC themselves, so the HEIC decoder stays out
  TEXT["image.html"].push([/await loadScript\("vendor\/heic2any\.min\.js"\);\s*const r = await heic2any\(\{ blob: file, toType: "image\/png" \}\);\s*blob = it\.decoded = Array\.isArray\(r\) \? r\[0\] : r;/, 'throw new Error("not a photo this iPhone can read");']);
}

function replaceOrFail(html, page, [from, to]) {
  const found = typeof from === "string" ? html.includes(from) : from.test(html);
  if (!found) throw new Error(`${page}: the website no longer contains ${String(from).slice(0, 90)}. Update mobile/scripts/build-www.js.`);
  return typeof from === "string" ? html.split(from).join(to) : html.replace(from, () => to);
}

// The phone app may load nothing from the internet: every file has to come from inside it
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'self' capacitor: blob: data: 'unsafe-inline' 'unsafe-eval'">`;
const HEAD = (key) => `${CSP}<script src="app/capacitor.js"></script><script src="app/app.js" data-tool="${key}"></script>`;
const CSS = '<link rel="stylesheet" href="app/app.css"><link rel="expect" href="#mReady" blocking="render">';

function toolPage(t) {
  let html = fs.readFileSync(path.join(root, t.page), "utf8");
  const swap = (from, to) => { html = replaceOrFail(html, t.page, [from, to]); };
  for (const r of TEXT[t.page]) html = replaceOrFail(html, t.page, r);

  const start = `<section class="m-start" id="mStart" aria-labelledby="mHero">
  <a class="m-ib" href="index.html" data-back aria-label="All tools">${BACK}</a>
  <h1 class="m-hero" id="mHero">${t.hero}</h1>
  <p class="m-sub">${t.sub}</p>
  <div class="m-start-foot"><button class="m-cta" id="mChoose" type="button" data-input="${t.input}">${t.cta}</button><div class="m-alt" id="mAlt"></div></div>
</section>`;

  // The app script goes first, so the saved theme is in place before anything draws
  swap('<meta charset="utf-8">', `<meta charset="utf-8">${HEAD(t.key)}`);
  if (t.page === "pdf.html") {
    // The editor's own styles sit in the body; move them up so the app's styles come last
    const own = html.match(/<body>\s*(<style>[^]*?<\/style>)/);
    if (!own) throw new Error("pdf.html: styles not found where expected");
    html = html.replace(own[1], () => "").replace("</head>", () => own[1] + CSS + "</head>");
    swap('<div class="app">', start + '\n<div class="app">');
    swap('<dialog id="signDlg"', '<i id="mReady" hidden></i><dialog id="signDlg"');
  } else {
    swap("</head>", CSS + "</head>");
    swap(/<header class="top">[^]*?<\/header>/, `${start}
<header class="m-top"><a class="m-ib" href="index.html" data-back aria-label="All tools">${BACK}</a><b class="m-title" id="mTitle">${t.name}</b><span class="m-acts" id="mActs">${t.noun ? `<button class="m-ib" type="button" id="mAdd" aria-label="Add more files">${PLUS}</button>` : ""}</span></header>`);
    swap("<main>", `<main data-noun="${t.noun || ""}">`);
    swap(/<footer class="foot">[^]*?<\/footer>/, `<div class="m-bar" id="mBar"></div><i id="mReady" hidden></i>`);
  }
  fs.writeFileSync(path.join(out, t.page), html);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const dir of ["assets", "samples", "vendor"]) {
  fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true, filter: (f) => !f.endsWith(".DS_Store") });
}
if (IOS) {
  const engine = path.resolve(__dirname, "..", "engine"), to = path.join(out, "vendor", "ffmpeg");
  const wasm = zlib.gunzipSync(fs.readFileSync(path.join(engine, "ffmpeg-core.wasm.gz")));
  fs.copyFileSync(path.join(engine, "ffmpeg-core.js"), path.join(to, "ffmpeg-core.js"));
  // In two halves, as assets/kit.js expects
  fs.writeFileSync(path.join(to, "ffmpeg-core.wasm.part1"), wasm.subarray(0, wasm.length >> 1));
  fs.writeFileSync(path.join(to, "ffmpeg-core.wasm.part2"), wasm.subarray(wasm.length >> 1));
  fs.rmSync(path.join(out, "vendor", "heic2any.min.js"));
  // List only the parts the iPhone app has
  const list = path.join(out, "vendor", "LICENSES.md"), texts = path.join(out, "vendor", "LICENSE-texts.txt");
  const rows = fs.readFileSync(list, "utf8").split("\n").filter((l) => !/Not in the iPhone app|\| @ffmpeg\/core/.test(l)).join("\n");
  const own = fs.readFileSync(texts, "utf8").split(/(?=^===== )/m).filter((t) => !/^=====.*\[not in the iPhone app\]/.test(t)).join("");
  if (/x264|heic2any/.test(rows + own)) throw new Error("The iPhone licence list still names parts that app doesn't have.");
  fs.writeFileSync(list, rows);
  fs.writeFileSync(texts, own);
}
fs.cpSync(app, path.join(out, "app"), { recursive: true });
fs.copyFileSync(path.join(path.dirname(require.resolve("@capacitor/core/package.json")), "dist", "capacitor.js"), path.join(out, "app", "capacitor.js"));

const cards = TOOLS.map((t) => `<a class="m-card" href="${t.page}" data-key="${t.key}"><b>${t.name}</b>${ARROW}</a>`).join("\n  ");
for (const page of ["index.html", "saved.html"]) {
  const html = fs.readFileSync(path.join(app, page), "utf8").replace("<!-- cards -->", () => cards).replace("<!-- head -->", () => HEAD("")).replace("<!-- css -->", () => CSS).replaceAll("<!-- back -->", () => BACK);
  fs.writeFileSync(path.join(out, page), html);
  fs.rmSync(path.join(out, "app", page));
}
TOOLS.forEach(toolPage);
console.log(IOS ? "Built the iPhone version in" : "Built", path.relative(process.cwd(), out) || out);
