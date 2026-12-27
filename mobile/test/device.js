// Runs the installed app on an Android emulator or iPhone simulator and uses every tool for real:
// opens a sample, converts or edits it, saves it with the phone's own storage and checks the saved file.
//   node test/device.js android     (an emulator is running and a build with web debugging is installed)
//   node test/device.js ios         (Appium is running on port 4723; APP is the path to the simulator build)
// Pictures of each step go in $SHOTS.
const fs = require("fs");
const path = require("path");
const ID = "com.morishan.mytools";
const shots = process.env.SHOTS || "device-shots";
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Both return { run(code): result of async code in the app's page, shot(name), ... } */
async function android() {
  const { _android } = require("playwright-core");
  const [device] = await _android.devices();
  const sh = async (c) => (await device.shell(c)).toString();
  await sh("cmd connectivity airplane-mode enable"); // the app has to work with no connection at all
  await sh(`am start -n ${ID}/.MainActivity`);
  const page = await (await device.webView({ pkg: ID })).page();
  return {
    run: (code) => page.evaluate(`(async () => { ${code} })()`),
    shot: async (n) => fs.writeFileSync(path.join(shots, n + ".png"), await device.screenshot()),
    tapBack: () => sh("input keyevent KEYCODE_BACK"),
    sh, close: () => device.close(),
  };
}
async function ios() {
  const { remote } = await import("webdriverio");
  const d = await remote({ hostname: "127.0.0.1", port: 4723, logLevel: "warn", connectionRetryTimeout: 900000, capabilities: {
    platformName: "iOS", "appium:automationName": "XCUITest", "appium:app": process.env.APP, "appium:deviceName": process.env.DEVICE, "appium:platformVersion": process.env.IOS_VERSION, "appium:udid": process.env.UDID,
    "appium:wdaLaunchTimeout": 600000, "appium:simulatorStartupTimeout": 600000, "appium:webviewConnectTimeout": 60000, "appium:newCommandTimeout": 600 } });
  const web = async () => {
    for (let i = 0; i < 60; i++) {
      const w = (await d.getContexts()).map((c) => c.id || c).find((c) => /WEBVIEW/.test(c));
      if (w) return d.switchContext(w);
      await sleep(1000);
    }
    throw new Error("the app's page never showed up");
  };
  await web();
  await d.setTimeout({ script: 200000 });
  return {
    async run(code) {
      const r = await d.executeAsync(`const done = arguments[arguments.length - 1]; (async () => { ${code} })().then((value) => done({ value }), (e) => done({ error: String(e && e.message || e) }));`, []);
      if (r && r.error) throw new Error(r.error);
      return r && r.value;
    },
    async shot(n) { await d.switchContext("NATIVE_APP"); await d.saveScreenshot(path.resolve(shots, n + ".png")); await web(); },
    close: () => d.deleteSession(),
  };
}

const HELP = `
  const $ = (s) => document.querySelector(s);
  const until = async (what, f, ms = 170000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error("waited too long for " + what + ($("#toast") ? " (message: " + $("#toast").textContent + ")" : "") + " " + [...document.querySelectorAll(".bad")].map((e) => e.textContent.trim()).join(" ")); await new Promise((r) => setTimeout(r, 200)); } };
  const shown = (s) => { const e = $(s); return e && e.checkVisibility() && e; };
  const saved = async () => { const h = await until("the save to finish", () => $("#mShare") || [...document.querySelectorAll("dialog[open] h2")].find((e) => /Not saved/.test(e.textContent))); if (h.id !== "mShare") throw new Error(h.parentElement.textContent); const n = $("dialog[open] .m-name").textContent; $("dialog[open] [data-close]").click(); return n; };
`;
const CONVERT = (pick) => `$("#sampleBtn").click(); await until("the sample", () => shown(".has-files #go")); await new Promise((r) => setTimeout(r, 800)); ${pick || ""}
  $("#go").click(); await until("the conversion", () => shown("#mSave")); $("#mSave").click(); return saved();`;
const pill = (t) => `[...document.querySelectorAll(".pill")].find((p) => p.textContent.trim() === "${t}").click();`;
const PDF = `$("#emptySample").click(); await until("the PDF", () => document.querySelectorAll(".sheet svg.marks").length === 2); await new Promise((r) => setTimeout(r, 1500));`;
const task = (t) => `$("#toolsBtn").click(); $('#toolsMenu [data-task="${t}"]').click(); await until("the ${t} sheet", () => $("#taskDlg[open]"));`;
const EDITOR = `$("#sampleBtn").click(); await until("the song", () => shown("#editor")); await new Promise((r) => setTimeout(r, 800));`;
// name, page, what to do, and the bytes the saved file must start with (offset, text)
const STEPS = [
  ["photo to JPG", "image.html", CONVERT(), 0, "\xff\xd8\xff"],
  ["photo to PNG", "image.html", CONVERT(pill("PNG")), 1, "PNG"],
  ["video to MP4", "video.html", CONVERT(), 4, "ftyp"],
  ["video to WebM", "video.html", CONVERT(pill("WebM")), 0, "\x1aE\xdf\xa3"],
  ["song to M4A", "audio-converter.html", CONVERT(pill("M4A")), 4, "ftyp"],
  ["PDF to Word", "pdf-to-word.html", CONVERT(), 0, "PK"],
  ["PDF saved", "pdf.html", `${PDF} $("#saveBtn").click(); return saved();`, 0, "%PDF"],
  ["PDF compressed", "pdf.html", `${PDF} ${task("compress")} $("#cGo").click(); await until("compressing", () => shown("#cSave")); $("#cSave").click(); return saved();`, 0, "%PDF"],
  ["PDF read with OCR", "pdf.html", `${PDF} ${task("ocr")} $("#oForce").click(); $("#oGo").click(); await until("reading", () => /Found \\d+ line|couldn't/.test($("#taskStatus").textContent)); if (!/Found [1-9]/.test($("#taskStatus").textContent)) throw new Error($("#taskStatus").textContent); return $("#taskStatus").textContent;`],
  ["song edited", "audio-editor.html", `${EDITOR} $("#selAll").click(); $("#finBtn").click(); $('.m-tabs [data-t="save"]').click(); $("#exBtn").click(); return saved();`, 0, ""],
];

(async () => {
  const target = process.argv[2];
  const app = await (target === "ios" ? ios() : android());
  const fails = [];
  const check = async (name, f) => {
    try { const r = await f(); console.log(`ok   ${name}${r ? " (" + r + ")" : ""}`); }
    catch (e) { fails.push(name); console.log(`FAIL ${name}: ${String(e.message).slice(0, 600)}`); }
    await app.shot(name.replace(/\W+/g, "-")).catch((e) => console.log("     (no picture: " + e.message.slice(0, 100) + ")"));
  };
  // The way a person gets there: the back arrow (leaving unsaved changes when asked), then the card on the home screen
  const go = async (url) => {
    await open("index.html", `const x = shown("dialog[open] [data-close]"); if (x) x.click(); const b = [...document.querySelectorAll("[data-back]")].find((e) => e.checkVisibility()); if (b) { b.click(); setTimeout(() => $("#mYes") && $("#mYes").click(), 400); }`);
    await open(url, `$('a[href="${url}"]').click();`);
  };
  const open = async (url, tap) => {
    await app.run(`${HELP} setTimeout(() => { ${tap} }, 50); return 1;`);
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try { if (await app.run(`return document.readyState === "complete" && (location.pathname.endsWith("${url}") || (location.pathname === "/" && "${url}" === "index.html"));`)) return sleep(500); } catch (e) { /* between pages */ }
    }
    throw new Error("couldn't open " + url);
  };

  await sleep(3000);
  await check("home", () => app.run(`${HELP} await until("the cards", () => document.querySelectorAll(".m-card").length === 6); return navigator.userAgent;`));
  for (const [name, url, code, offset, magic] of STEPS) {
    await check(name, async () => {
      await go(url);
      const file = await app.run(HELP + code);
      if (magic === undefined) return file;
      // Read it back from the phone's storage, not from the page
      const got = await app.run(`const F = window.capacitorExports.registerPlugin("Filesystem"), at = { directory: "DOCUMENTS", path: ${target === "ios" ? '""' : '"My Tools/"'} + ${JSON.stringify(file)} };
        const { size } = await F.stat(at); const head = atob((await F.readFile(at)).data.slice(0, 64)); return { size, head };`);
      if (got.size < 5000) throw new Error(`${file} is only ${got.size} bytes`);
      if (got.head.slice(offset, offset + magic.length) !== magic) throw new Error(`${file} doesn't look right: ${JSON.stringify(got.head.slice(0, 12))}`);
      return `${file}, ${Math.round(got.size / 1024)} KB`;
    });
  }
  await check("saved list", async () => { await go("saved.html"); return app.run(`${HELP} await until("the files", () => document.querySelectorAll(".m-file").length >= 8, 15000); return document.querySelectorAll(".m-file").length + " files";`); });
  await check("nothing came from the internet", () => app.run(`const out = performance.getEntriesByType("resource").map((e) => e.name).filter((n) => !n.startsWith(location.origin) && !/^(blob|data):/.test(n)); if (out.length) throw new Error(out.join()); return location.origin;`));
  await check("share sheet", async () => {
    await app.run(`document.querySelector(".m-open").click(); return 1;`); await sleep(4000);
    if (app.sh && !/ChooserActivity|ResolverActivity/i.test(await app.sh("dumpsys activity activities"))) throw new Error("Android's share sheet didn't open");
  });
  if (app.tapBack) {
    await check("back button", async () => {
      await app.tapBack(); await sleep(1500); // closes the share sheet
      await app.tapBack(); await sleep(1500);
      const at = await app.run("return location.pathname;");
      if (!/index\.html$|\/$/.test(at)) throw new Error("back went to " + at);
      await app.tapBack(); await sleep(1500);
      if (/mResumedActivity.*mytools|topResumedActivity.*mytools/.test(await app.sh("dumpsys activity activities"))) throw new Error("back on the home screen didn't leave the app");
    });
    await check("no internet permission", async () => { if (/android\.permission\.INTERNET/.test(await app.sh(`dumpsys package ${ID}`))) throw new Error("the app asks for internet access"); });
  }
  await app.close().catch(() => {});
  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(", ")}` : "\nEverything passed");
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
