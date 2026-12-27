// Shared test harness: opens the site either in Chromium (the website) or in the Electron
// desktop app (or the phone app's pages in a phone-sized Chromium), and collects the files a page downloads so they can be checked.
//
//   node tests/run.js web            website in headless Chromium
//   node tests/run.js app            desktop app (needs `cd desktop && npm ci`; the site copy is refreshed each run)
//   node tests/run.js mobile         phone app's pages (needs `cd mobile && npm ci && npm run www`)
//   node tests/run.js web video      only cases whose name contains "video"
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

async function startServer(root) {
  const port = 8800 + Math.floor(Math.random() * 500);
  const proc = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: root, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${port}/index.html`); return { base: `http://127.0.0.1:${port}/`, stop: () => proc.kill() }; }
    catch (e) { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server didn't start");
}

async function open(target) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "mytools-out-"));
  if (target === "web" || target === "mobile") {
    const phone = target === "mobile" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } };
    const server = await startServer(target === "mobile" ? path.join(ROOT, "mobile", "www") : ROOT);
    // The phone app's cases record sound: give them a pretend microphone
    const browser = await chromium.launch({ args: target === "mobile" ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : [] });
    const context = await browser.newContext({ acceptDownloads: true, ...phone });
    const pages = [];
    return {
      target, outDir, base: server.base,
      // SHOTS=folder keeps a picture of the screen where a case failed
      async failed(name) { if (process.env.SHOTS && pages.length) await pages.at(-1).screenshot({ path: path.join(process.env.SHOTS, "FAIL " + name.replace(/[^\w ,-]/g, "") + ".png") }).catch(() => {}); },
      async endCase() { for (const p of pages.splice(0)) await p.close().catch(() => {}); },
      async newPage() {
        const page = await context.newPage();
        pages.push(page);
        const queue = [];
        page.on("download", (d) => queue.push(d.saveAs(path.join(outDir, d.suggestedFilename())).then(() => ({ name: d.suggestedFilename(), file: path.join(outDir, d.suggestedFilename()) }))));
        page.takeDownloads = async (n, timeout = 120000) => {
          const t0 = Date.now();
          while (queue.length < n) { if (Date.now() - t0 > timeout) throw new Error(`expected ${n} download(s), got ${queue.length}`); await page.waitForTimeout(100); }
          return Promise.all(queue.splice(0, n));
        };
        return page;
      },
      async close() { await browser.close(); server.stop(); },
    };
  }
  // Desktop app: refresh its copy of the site so it tests the current files, then start it with a
  // small wrapper (electron-test-main.js) and drive it over the DevTools protocol
  execFileSync(process.execPath, [path.join(ROOT, "desktop", "scripts", "copy-site.js")], { stdio: "ignore" });
  const electronBin = require(path.join(ROOT, "desktop", "node_modules", "electron"));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(electronBin, [path.join(__dirname, "electron-test-main.js"), "--no-sandbox", `--remote-debugging-port=${port}`], { env: { ...process.env, NODE_OPTIONS: "" }, stdio: "ignore" });
  let browser;
  for (let i = 0; i < 100 && !browser; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch (e) { await new Promise((r) => setTimeout(r, 200)); }
  }
  if (!browser) throw new Error("couldn't connect to the desktop app");
  let page;
  for (let i = 0; i < 50 && !page; i++) { page = browser.contexts()[0] && browser.contexts()[0].pages()[0]; if (!page) await new Promise((r) => setTimeout(r, 200)); }
  // Connecting over DevTools hands downloads to Playwright, so they're collected the same way as on the website
  const queue = [];
  page.on("download", (d) => queue.push(d.saveAs(path.join(outDir, d.suggestedFilename())).then(() => ({ name: d.suggestedFilename(), file: path.join(outDir, d.suggestedFilename()) }))));
  page.takeDownloads = async (n, timeout = 120000) => {
    const t0 = Date.now();
    while (queue.length < n) { if (Date.now() - t0 > timeout) throw new Error(`expected ${n} download(s), got ${queue.length}`); await new Promise((r) => setTimeout(r, 100)); }
    return Promise.all(queue.splice(0, n));
  };
  // The app answers "Leave with unsaved changes?" itself (stubbed to "Discard" in electron-test-main.js).
  // A no-op listener stops Playwright from also trying to answer it.
  page.on("dialog", () => {});
  // Engine fallbacks are worth seeing in the test log
  const logWarnings = () => page.on("console", (m) => { if (m.type() === "warning" && /engine/i.test(m.text())) console.log("     (app warning: " + m.text().slice(0, 160) + ")"); });
  logWarnings();
  return {
    target, outDir, base: "app://tools/",
    async endCase() { page.removeAllListeners("pageerror"); page.removeAllListeners("console"); logWarnings(); },
    // One window for every case; each case loads its page fresh
    async newPage() { return page; },
    async close() { await browser.close().catch(() => {}); proc.kill(); },
  };
}

/* ---------- checks on output files ---------- */
function ffprobe(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { encoding: "utf8" });
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
  const a = j.streams.find((s) => s.codec_type === "audio");
  return {
    format: j.format.format_name, duration: +j.format.duration || 0, tags: j.format.tags || {},
    video: v && { codec: v.codec_name, width: v.width, height: v.height, fps: v.avg_frame_rate },
    audio: a && { codec: a.codec_name, rate: +a.sample_rate, channels: a.channels, bits: a.bits_per_raw_sample || a.bits_per_sample, tags: a.tags || {} },
  };
}
function image(file) {
  const out = execFileSync("python3", ["-I", "-c", "import sys,json;from PIL import Image\nim=Image.open(sys.argv[1]);print(json.dumps({'format':im.format,'w':im.size[0],'h':im.size[1],'mode':im.mode}))", file], { encoding: "utf8" });
  return JSON.parse(out);
}
function pdfText(file) { return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" }); }
function pdfPages(file) { const m = execFileSync("pdfinfo", [file], { encoding: "utf8" }).match(/Pages:\s+(\d+)/); return m ? +m[1] : 0; }
function zipList(file) {
  return JSON.parse(execFileSync("python3", ["-I", "-c", "import sys,json,zipfile;print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))", file], { encoding: "utf8" }));
}
function zipRead(file, member) {
  return execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode('utf8','replace'))", file, member], { encoding: "utf8", maxBuffer: 64 << 20 });
}

// "Save all" makes one ZIP on the website and separate files in the phone app; returns the names either way
async function savedSet(env, page, n) {
  if (env.target === "mobile") return (await page.takeDownloads(n)).map((f) => f.name);
  const [z] = await page.takeDownloads(1);
  return zipList(z.file);
}

module.exports = { savedSet, open, ffprobe, image, pdfText, pdfPages, zipList, zipRead, ROOT };
