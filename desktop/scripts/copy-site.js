// Copies the website into desktop/site so the app works fully offline,
// and adds the multi-core video/audio engine that only the desktop app can use.
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
const out = path.resolve(__dirname, "..", "site");
const skip = new Set(["blue-pencil-pdf.html"]); // source of pdf.html, not a page of its own

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const name of fs.readdirSync(root)) {
  const full = path.join(root, name);
  const isPage = name.endsWith(".html") && !skip.has(name);
  const isFolder = ["assets", "icons", "samples", "vendor"].includes(name);
  if (isPage || isFolder || name === "manifest.webmanifest") {
    fs.cpSync(full, path.join(out, name), { recursive: true });
  }
}

// Multi-core ffmpeg: needs SharedArrayBuffer, which the app turns on (see main.js).
// Browsers only allow it with special server headers, so the website keeps the single-core engine.
// require("@ffmpeg/core-mt") resolves to dist/umd/ffmpeg-core.js; the other files sit beside it
const mtDir = path.dirname(require.resolve("@ffmpeg/core-mt"));
const mtOut = path.join(out, "vendor", "ffmpeg-mt");
fs.mkdirSync(mtOut, { recursive: true });
for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm", "ffmpeg-core.worker.js"]) {
  fs.copyFileSync(path.join(mtDir, f), path.join(mtOut, f));
}

console.log("Copied the site into", out);
