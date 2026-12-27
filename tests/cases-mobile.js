// The phone app only: taps through it like a person, with stand-ins for the phone's storage, sharing and back button.
//   node tests/run.js mobile app-
const fs = require("fs");
const path = require("path");
const H = require("./harness");
const { expect, S } = require("./run");
const cases = require("./run").cases;
// These need the app's own pages, so the website and desktop runs leave them out
const add = (name, fn) => cases.push({ name: "app-" + name, only: "mobile", fn });

const TOOLS = [
  ["pdf", "pdf.html", "#fileOpen", "sample.pdf"], ["word", "pdf-to-word.html", "#file", "sample.pdf"],
  ["video", "video.html", "#file", "sample-video.mkv"], ["editor", "audio-editor.html", "#file", "sample-audio.mp3"],
  ["audio", "audio-converter.html", "#file", "sample-audio.mp3"], ["image", "image.html", "#file", "sample-photo.jpg"],
];

/* A page that believes it is on a phone. phone.files is the storage, phone.shared what was handed to Share. */
async function phonePage(env, { platform = "android", dark = false, size } = {}) {
  const page = await env.newPage();
  const phone = { files: new Map(), shared: [], bars: [], exited: 0, full: false };
  page.errors = [];
  page.on("pageerror", (e) => { if (!/^Transition was/.test(e.message)) page.errors.push(e.message); }); // a page animation cut short by the next tap is fine
  page.on("console", (m) => { if (m.type() === "error" && !/save failed|favicon/.test(m.text())) page.errors.push(m.text()); });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  if (size) await page.setViewportSize(size);
  await page.exposeFunction("phoneCall", (plugin, method, a = {}) => {
    const rel = (a.path || "").replace(/^My Tools\/?/, "");
    if (plugin === "Filesystem") {
      if (a.directory !== "DOCUMENTS") throw new Error("wrong folder " + a.directory);
      if (method === "writeFile") { if (phone.full) throw new Error("No space left"); phone.files.set(rel, { data: Buffer.from(a.data, "base64"), mtime: Date.now() + phone.files.size }); return { uri: "file:///Documents/My%20Tools/" + encodeURIComponent(rel) }; }
      if (method === "appendFile") { const f = phone.files.get(rel); f.data = Buffer.concat([f.data, Buffer.from(a.data, "base64")]); return {}; }
      if (method === "deleteFile") { if (!phone.files.delete(rel)) throw new Error("no file"); return {}; }
      if (method === "readdir") { if (!phone.files.size) throw new Error("Folder does not exist"); return { files: [...phone.files].map(([name, f]) => ({ name, type: "file", size: f.data.length, mtime: f.mtime, uri: "file:///Documents/" + encodeURIComponent(name) })) }; }
    }
    if (plugin === "Share") { phone.shared.push(a.files); return {}; }
    if (plugin === "SystemBars") { phone.bars.push(a.style); return {}; }
    if (plugin === "App" && method === "exitApp") { phone.exited++; return {}; }
    throw new Error(`the app called ${plugin}.${method}, which the phone doesn't have`);
  });
  await page.route("**/app/capacitor.js", (r) => r.fulfill({ contentType: "text/javascript", body: `
    window.capacitorExports = { Capacitor: { isNativePlatform: () => true, getPlatform: () => "${platform}" },
      registerPlugin: (name) => new Proxy({}, { get: (_, method) => (...a) => {
        if (method === "addListener") { window["on_" + a[0]] = a[1]; return Promise.resolve({ remove() {} }); }
        return window.phoneCall(name, method, a[0]);
      } }) };` }));
  page.phone = phone;
  page.back = () => page.evaluate(() => window.on_backButton({ canGoBack: true }));
  page.open = (url) => page.goto(env.base + url);
  page.ok = () => expect(!page.errors.length, "page errors: " + page.errors.join(" | "));
  return page;
}
/* Tap "Choose…" and pick a file, as a person would */
async function pick(page, button, files) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.tap(button)]);
  await chooser.setFiles(files);
}
const ready = { pdf: ".sheet svg.marks", editor: "#editor:not([hidden]) #now" };
async function openTool(page, [key, url, input, file]) {
  await page.open(url);
  await pick(page, "#mChoose", S(file));
  await page.waitForSelector(ready[key] || ".has-files #go", { timeout: 60000 });
  await page.waitForTimeout(700);
}
const seen = (page, sel) => page.waitForSelector(sel, { state: "visible", timeout: 90000 });

/* Everything on screen can be reached with a thumb: nothing off the side, covered, cut off or too small */
async function audit(page, where, within) {
  const found = await page.evaluate(async ([within, phoneWidth]) => {
    await Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})));
    const out = [];
    const root = document.querySelector(within || "dialog[open]") || document.body;
    const sideways = Math.max(document.documentElement.scrollWidth, innerWidth) - phoneWidth; // a page that is too wide also widens innerWidth
    if (sideways > 1) out.push(`page is ${sideways}px too wide`);
    const name = (e) => (e.id || String(e.className) || e.tagName) + ":" + (e.textContent.trim().slice(0, 16) || e.getAttribute("aria-label") || e.type || "");
    for (const e of root.querySelectorAll("button,a[href],input,select,textarea,summary,[role=button]")) {
      if (e.disabled || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest("[inert],[aria-hidden=true]") || e.classList.contains("kb-proxy") || /^sr-|visually/.test(e.className)) continue;
      const box = e.matches("[type=checkbox],[type=radio],[type=file]") ? e.closest("label") || e : e;
      box.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = box.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (Math.min(r.width, r.height) < 30 && !(getComputedStyle(e).display === "inline")) out.push(`small ${Math.round(r.width)}x${Math.round(r.height)} ${name(e)}`);
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (r.left < -1 || r.right > phoneWidth + 1) { if (r.width <= phoneWidth) out.push(`off the side ${name(e)}`); }
      const hit = document.elementFromPoint(x, y);
      if (!hit) out.push(`off screen ${name(e)}`);
      else if (!box.contains(hit) && !hit.contains(e) ) out.push(`covered by ${name(hit)}: ${name(e)}`);
      if (e.matches("button") && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX !== "visible") out.push(`text cut off ${name(e)}`);
    }
    return out;
  }, [within, page.viewportSize().width]);
  expect(!found.length, `${where}: ${found.join("; ")}`);
}

/* ---------- getting around ---------- */
add("home opens every tool and comes back", async (env) => {
  const page = await phonePage(env);
  await page.open("index.html");
  for (const [key, url] of TOOLS) {
    await page.tap(`.m-card[data-key="${key}"]`);
    await page.waitForURL("**/" + url);
    await seen(page, "#mChoose");
    await page.tap(".m-start [data-back]");
    await page.waitForURL("**/index.html");
    await page.tap(`.m-card[data-key="${key}"]`); // and with the phone's own back button
    await page.waitForURL("**/" + url);
    await seen(page, "#mChoose");
    await page.back();
    await page.waitForURL("**/index.html");
  }
  await page.waitForTimeout(200);
  await page.back();
  await page.waitForTimeout(200);
  expect(page.phone.exited === 1, "back on the home screen should close the app");
  page.ok();
});
add("settings: light, dark, auto, licences", async (env) => {
  const page = await phonePage(env);
  await page.open("index.html");
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await bg();
  await page.tap("#settingsBtn");
  await page.tap('[data-look="dark"]');
  const dark = await bg();
  expect(dark !== light, "dark looks the same as light");
  await page.tap(".m-lic summary");
  await page.waitForFunction(() => document.querySelector("#licText").textContent.length > 500);
  await page.tap("#settings [data-close]");
  await page.tap('.m-card[data-key="image"]');
  await seen(page, "#mChoose");
  expect(await page.evaluate(() => localStorage.getItem("bp-theme")) === "dark", "dark didn't carry over to a tool");
  await page.back(); await page.waitForURL("**/index.html");
  expect(await bg() === dark, "dark forgotten");
  await page.tap("#settingsBtn");
  await page.tap('[data-look="auto"]');
  expect(await bg() === light, "auto should follow the phone (light)");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(200);
  expect(await bg() === dark, "auto should follow the phone (dark)");
  await page.touchscreen.tap(200, 40); // the dimmed area closes the sheet
  await page.waitForTimeout(200);
  expect(!(await page.$("#settings[open]")), "tapping outside didn't close settings");
  await page.tap("#settingsBtn"); await page.back(); await page.waitForTimeout(200);
  expect(!(await page.$("#settings[open]")) && !page.phone.exited, "back should only close the sheet");
  page.ok();
});

add("settings: privacy, contact, full licences, nothing from the internet", async (env) => {
  const page = await phonePage(env);
  await page.open("index.html");
  await page.tap("#settingsBtn");
  const links = await page.$$eval("#settings a", (all) => all.map((a) => a.href));
  for (const want of ["https://mytools.morishan.com/privacy", "https://mytools.morishan.com/support", "mailto:sealmessenger@yahoo.com"]) expect(links.includes(want), "settings has no link to " + want);
  await page.tap(".m-lic summary");
  await page.waitForFunction(() => /Apache License/.test(document.querySelector("#licText").textContent) && /GNU LESSER GENERAL PUBLIC LICENSE/.test(document.querySelector("#licText").textContent));
  page.ok();
  for (const file of ["index.html", "saved.html", "pdf.html", "pdf-to-word.html", "video.html", "audio-editor.html", "audio-converter.html", "image.html"]) {
    await page.open(file);
    const blocked = await page.evaluate(() => new Promise((done) => {
      addEventListener("securitypolicyviolation", (e) => done(e.blockedURI), { once: true });
      fetch("https://mytools.morishan.com/").catch(() => {}); setTimeout(() => done(""), 2000);
    }));
    expect(blocked.startsWith("https://mytools.morishan.com"), file + " could reach the internet");
  }
});

/* ---------- saving ---------- */
add("save, share, second copy, delete", async (env) => {
  const page = await phonePage(env);
  await page.open("saved.html");
  await seen(page, "#none");
  await openTool(page, TOOLS[5]);
  await page.tap("#go");
  await seen(page, "#mSave");
  await page.tap("#mSave"); await seen(page, "#mShare");
  await page.tap("#mShare"); await page.waitForTimeout(100);
  expect(page.phone.shared.length === 1 && page.phone.shared[0].length === 1, "nothing shared");
  await page.tap(".m-sheet [data-close]");
  await page.tap("#mSave"); await seen(page, "#mShare"); await page.back();
  const names = [...page.phone.files.keys()];
  expect(names.length === 2 && / \(2\)\./.test(names[1]), "second copy name: " + names);
  expect(!page.phone.files.get(names[0]).data.compare(page.phone.files.get(names[1]).data), "copies differ");
  await page.tap(".m-top [data-back]"); await page.waitForURL("**/index.html");
  await page.tap('a[href="saved.html"]');
  await seen(page, ".m-file");
  expect((await page.$$(".m-file")).length === 2, "saved list");
  await page.tap(".m-open"); await page.waitForTimeout(100);
  expect(page.phone.shared.length === 2, "tapping a saved file should share it");
  await page.tap('.m-file [aria-label="Delete"]'); await page.tap(".m-sheet [data-close]"); await page.waitForTimeout(100);
  expect(page.phone.files.size === 2, "Cancel deleted the file");
  for (const left of [1, 0]) { await page.tap('.m-file [aria-label="Delete"]'); await page.tap("#mYes"); await page.waitForTimeout(200); expect(page.phone.files.size === left, "not deleted"); }
  await seen(page, "#none");
  page.ok();
});
add("a big file is saved whole, and a full phone says so", async (env) => {
  const page = await phonePage(env, { platform: "ios" });
  await page.open("index.html");
  const sum = await page.evaluate(async () => {
    const bytes = new Uint8Array(10 * 1024 * 1024 + 7);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    window.done = window.myToolsApp.save("a/b: big?.bin", new Blob([bytes]));
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  });
  await seen(page, "#mShare");
  const [[name, f]] = [...page.phone.files];
  expect(name === "a-b- big-.bin", "name " + name);
  expect(require("crypto").createHash("sha256").update(f.data).digest("hex") === sum, "contents changed");
  expect(/Files app/.test(await page.textContent("dialog[open] .m-small")), "iPhone wording");
  await page.tap("dialog[open] [data-close]");
  page.phone.full = true;
  const saved = page.evaluate(() => window.myToolsApp.save("x.pdf", new Blob(["x"])));
  await page.waitForFunction(() => /Not saved/.test((document.querySelector("dialog[open] h2") || {}).textContent));
  await page.tap("dialog[open] [data-close]");
  expect((await saved) === false && page.phone.files.size === 1, "a failed save counted as saved");
});
add("leaving with unsaved changes asks first", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[3]);
  await page.fill("#selA", "1"); await page.fill("#selB", "3");
  await page.tap("#trimBtn"); await page.waitForTimeout(300);
  await page.back(); await seen(page, "#mYes");
  await page.back(); await page.waitForTimeout(200);
  expect(/audio-editor/.test(page.url()) && !(await page.$("#mYes")), "back should cancel the question");
  await page.tap(".m-top [data-back]"); await page.tap(".m-sheet [data-close]");
  await page.waitForTimeout(200);
  expect(/audio-editor/.test(page.url()), "Cancel left anyway");
  await page.tap(".m-top [data-back]"); await page.tap("#mYes");
  await page.waitForURL("**/index.html");
  page.ok();
});

/* ---------- every converter ---------- */
for (const t of TOOLS.filter(([k]) => !["pdf", "editor"].includes(k))) {
  add(`${t[0]}: try a sample, add, convert, save all, remove, clear`, async (env) => {
    const page = await phonePage(env);
    await page.open(t[1]);
    await page.tap("#sampleBtn");
    await seen(page, ".has-files #go");
    await pick(page, "#mAdd", S(t[3]));
    await page.waitForTimeout(800);
    expect(/2/.test(await page.textContent("#go")), "button says " + (await page.textContent("#go")));
    await page.tap("#go");
    await seen(page, "#mSave");
    expect((await page.textContent("#mSave")) === "Save all", "save says " + (await page.textContent("#mSave")));
    await page.tap("#mSave"); await seen(page, "#mShare");
    expect(page.phone.files.size === 2, "saved " + [...page.phone.files.keys()]);
    await page.tap(".m-sheet [data-close]");
    await page.locator('[data-act="dl"]:visible').first().tap(); await seen(page, "#mShare"); await page.tap(".m-sheet [data-close]");
    expect(page.phone.files.size === 3, "one file's own Save");
    await page.locator('[data-act="rm"]:visible, .btn:visible:has-text("Remove"), [aria-label^="Remove"]:visible').first().tap();
    await page.waitForTimeout(300);
    await seen(page, "#mSave");
    expect((await page.textContent("#mSave")) === "Save", "one left: " + (await page.textContent("#mSave")));
    await page.tap("#clear"); await seen(page, "#mChoose");
    await pick(page, "#mChoose", S("sample.csv").replace("sample.csv", "../README.md")); // not a file the tool can use
    await page.waitForTimeout(1500);
    page.ok();
  });
}
add("video: stop part way, then convert again", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[2]);
  await page.tap('.pill:has-text("WebM")');
  await page.tap("#go"); await seen(page, "#stop");
  await page.waitForTimeout(1500);
  await page.tap("#stop");
  await seen(page, "#go");
  await page.tap('.pill:has-text("MP4")');
  await page.tap("#go"); await seen(page, "#mSave");
  page.ok();
});
for (const [i, group] of [[2, "video"], [4, "audio"], [5, "image"]]) {
  add(`${group}: every format and option can be tapped`, async (env) => {
    const page = await phonePage(env);
    await openTool(page, TOOLS[i]);
    if (!(await page.locator("#moreBtn").getAttribute("aria-expanded") === "true")) await page.tap("#moreBtn");
    await page.waitForTimeout(200);
    for (const pill of await page.$$(".pill")) {
      await pill.tap();
      expect((await pill.evaluate((e) => e.getAttribute("aria-pressed") || e.getAttribute("aria-checked") || String(e.className))).match(/true|on|active|sel/), "format didn't stay chosen: " + (await pill.textContent()));
      for (const sel of await page.$$("main select:visible")) if (await sel.isVisible()) { const n = await sel.evaluate((s) => s.options.length); for (let k = n - 1; k >= 0; k--) await sel.selectOption({ index: k }); }
      await audit(page, `${group} ${await pill.textContent()}`);
    }
    for (const c of await page.$$("main input[type=checkbox]")) if (await c.isVisible()) { const was = await c.isChecked(); await c.tap(); expect((await c.isChecked()) !== was, "checkbox stuck"); }
    page.ok();
  });
}

/* ---------- PDF editor ---------- */
const dock = (label) => `.tools .tool:has(.t-label:text-is("${label}"))`;
// Drag a finger over the page: a real touch, so scrolling and pinching don't get in the way of drawing
async function finger(page, from, to, sheet = 0) {
  const b = await page.locator(".sheet svg.marks").nth(sheet).boundingBox();
  const p = ([fx, fy]) => ({ x: b.x + b.width * fx, y: b.y + b.height * fy });
  const a = p(from), z = p(to), cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [a] });
  for (let k = 1; k <= 8; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + ((z.x - a.x) * k) / 8, y: a.y + ((z.y - a.y) * k) / 8 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(500); // a tap straight after a fast flick is ignored by the system
}
const tapPage = async (page, fx, fy) => { const b = await page.locator(".sheet svg.marks").first().boundingBox(); await page.touchscreen.tap(b.x + b.width * fx, b.y + b.height * fy); await page.waitForTimeout(150); };
const marks = (page) => page.evaluate(() => document.querySelectorAll(".sheet svg.marks [data-id], .sheet svg.hl [data-id], .sheet svg.hl > *").length);

add("pdf: write, draw, shapes, highlight, cover by touch, undo, save", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  await page.tap(dock("Text")); await tapPage(page, 0.3, 0.55);
  await page.keyboard.type("Hello from a phone");
  await page.tap(dock("Select"));
  for (const [label, a, b] of [["Draw", [0.2, 0.6], [0.5, 0.65]], ["Highlight", [0.1, 0.2], [0.6, 0.22]], ["White-out", [0.1, 0.7], [0.4, 0.75]]]) {
    const n = await marks(page);
    await page.tap(dock(label)); await finger(page, a, b);
    expect((await marks(page)) > n, label + " drew nothing");
  }
  await page.tap(dock("Shapes"));
  for (const v of await page.$$eval("#shapeSel option", (o) => o.map((x) => x.value))) {
    const n = await marks(page);
    await page.tap(dock("Shapes"));
    await page.selectOption("#shapeSel", v); await finger(page, [0.55, 0.6], [0.8, 0.7]);
    expect((await marks(page)) > n, "shape drew nothing: " + v);
  }
  // Everything for a selected mark
  await page.tap(dock("Select"));
  await tapPage(page, 0.35, 0.55);
  await seen(page, "body.has-sel");
  let n = await marks(page);
  for (const id of ["dupBtn", "frontBtn", "backBtn"]) await page.tap("#" + id);
  await page.waitForTimeout(150);
  expect((await marks(page)) > n, "duplicate added nothing");
  n = await marks(page);
  await page.tap("#delBtn"); await page.waitForTimeout(150);
  expect((await marks(page)) < n, "delete removed nothing");
  await page.tap("#undoBtn"); await page.waitForTimeout(150);
  expect((await marks(page)) === n, "undo");
  await page.tap("#redoBtn"); await page.waitForTimeout(150);
  expect((await marks(page)) < n, "redo");
  await page.tap("#saveBtn"); await seen(page, "#mShare");
  const [[, f]] = [...page.phone.files];
  const file = path.join(env.outDir, "phone.pdf"); fs.writeFileSync(file, f.data);
  expect(H.pdfText(file).includes("Hello from a phone"), "typed text not in the saved PDF");
  await page.tap(".m-sheet [data-close]");
  await page.back(); await page.waitForURL("**/index.html", { timeout: 5000 }); // saved, so nothing to ask
  page.ok();
});
add("pdf: change existing text, move an area, picture, signature", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  await page.tap(dock("Edit text")); await page.waitForTimeout(800);
  await tapPage(page, 0.2, 0.09); await page.waitForTimeout(300);
  await page.keyboard.press("End"); await page.keyboard.type(" XYZ");
  await page.tap(dock("Select"));
  let n = await marks(page);
  await page.tap(dock("Move area")); await finger(page, [0.1, 0.3], [0.5, 0.4]); await page.waitForTimeout(800);
  expect((await marks(page)) > n, "nothing lifted");
  n = await marks(page);
  await pick(page, dock("Image"), S("sample-photo.jpg")); await page.waitForTimeout(800);
  expect((await marks(page)) > n, "picture not added");
  n = await marks(page);
  await page.tap(dock("Sign")); await seen(page, "#signDlg");
  await audit(page, "sign");
  const c = await page.locator("#signDlg canvas").boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: c.x + 40, y: c.y + 60 }] });
  for (let k = 1; k < 12; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: c.x + 40 + k * 14, y: c.y + 60 + (k % 2) * 25 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(500);
  await page.tap("#sigPlace"); await page.waitForTimeout(400);
  expect((await marks(page)) > n, "signature not placed");
  await page.tap("#saveBtn"); await seen(page, "#mShare");
  const file = path.join(env.outDir, "phone2.pdf"); fs.writeFileSync(file, [...page.phone.files.values()][0].data);
  expect(/XYZ/.test(H.pdfText(file)), "edited text not saved");
  page.ok();
});
add("pdf: pinch to zoom", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  const width = async () => (await page.locator(".sheet svg.marks").first().boundingBox()).width;
  const before = await width();
  const cdp = await page.context().newCDPSession(page);
  const at = (d) => [{ x: 195 - d, y: 300, id: 0 }, { x: 195 + d, y: 300, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(40) });
  for (let d = 50; d <= 120; d += 10) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(d) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(500);
  expect((await width()) > before * 1.8, `page is ${await width()} wide, was ${before}`);
  expect(!(await marks(page)), "pinching left a mark");
  page.ok();
});
add("pdf: pages strip", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  await page.tap(dock("Pages"));
  await seen(page, ".thumb");
  await audit(page, "pages strip");
  const n = () => page.$$eval(".thumb", (t) => t.length);
  for (const [id, want] of [["rotR", 2], ["rotL", 2], ["dupPage", 3], ["moveDown", 3], ["moveUp", 3], ["addBlank", 4], ["delPage", 3]]) { await page.tap("#" + id); await page.waitForTimeout(250); expect((await n()) === want, `${id}: ${await n()} pages`); }
  await pick(page, "#addPdfBtn", S("sample.pdf")); await page.waitForTimeout(1500);
  expect((await n()) === 5, "add pages: " + (await n()));
  await page.locator(".thumb").nth(3).tap(); await page.waitForTimeout(500);
  await page.back(); await page.waitForTimeout(200);
  expect(!(await page.locator(".thumb").first().isVisible()) && /pdf/.test(page.url()), "back should close the strip");
  page.ok();
});
add("pdf: every item in the menu opens, fits and closes", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  await page.tap("#toolsBtn"); await audit(page, "menu", "#toolsMenu"); await page.back(); await page.waitForTimeout(150);
  expect(!(await page.locator("#toolsMenu").isVisible()), "back should close the menu");
  for (const task of await page.$$eval("#toolsMenu [data-task]", (b) => b.map((x) => x.dataset.task))) {
    const chooser = task.startsWith("from") ? page.waitForEvent("filechooser") : null;
    await page.tap("#toolsBtn"); await page.tap(`#toolsMenu [data-task="${task}"]`);
    if (chooser) { await chooser; continue; }
    await page.waitForTimeout(400);
    await audit(page, task);
    if (task === "search") {
      await page.fill("#searchInput", "sample"); await page.waitForTimeout(600);
      expect(/\d/.test(await page.textContent("#searchCount")), "no matches shown");
      await page.tap("#searchNext"); await page.tap("#searchPrev"); await page.tap("#searchClose");
    } else if (task === "crop") {
      await finger(page, [0.1, 0.1], [0.9, 0.6]); await page.waitForTimeout(300);
      await audit(page, "crop box");
      if (await page.locator("#cropDone").isVisible().catch(() => false)) await page.tap("#cropDone");
      await page.tap(dock("Select"));
    } else {
      expect(await page.$("#taskDlg[open]"), task + " didn't open");
      await page.back(); await page.waitForTimeout(200);
      expect(!(await page.$("#taskDlg[open]")), task + " didn't close");
    }
  }
  page.ok();
});
add("pdf: start from a photo, Word, a blank page and the sample", async (env) => {
  const page = await phonePage(env);
  for (const id of ["emptyBlank", "emptySample"]) { await page.open("pdf.html"); await page.tap("#" + id); await seen(page, ".sheet svg.marks"); }
  await page.open("pdf.html"); await pick(page, "#emptyImages", S("sample-photo.jpg")); await seen(page, ".sheet svg.marks");
  page.ok();
});

/* ---------- audio editor ---------- */
add("audio editor: every button on every tab", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[3]);
  for (const id of ["playBtn", "stopBtn", "loopBtn", "loopBtn", "zoomIn", "zoomIn", "zoomOut", "selAll", "selNone"]) { await page.tap("#" + id); await page.waitForTimeout(120); }
  await page.locator("#waveWrap").scrollIntoViewIfNeeded();
  const w = await page.locator("#waveWrap").boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: w.x + 60, y: w.y + 60 }] });
  for (let k = 1; k <= 8; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: w.x + 60 + k * 18, y: w.y + 60 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(500);
  expect(await page.inputValue("#selA") !== await page.inputValue("#selB") && (await page.inputValue("#selB")), "dragging on the wave selected nothing");
  await page.tap("#zoomSel"); await page.waitForTimeout(100);
  if (await page.locator("#zoomFit").isEnabled()) await page.tap("#zoomFit");
  for (const id of ["finBtn", "foutBtn", "silBtn", "normBtn", "revBtn", "monoBtn", "copyBtn", "pasteBtn", "cutBtn", "undoBtn", "redoBtn"]) { await page.tap("#" + id); await page.waitForTimeout(200); }
  for (const [id, dlg] of [["volBtn", "volDlg"], ["gapBtn", "gapDlg"], ["speedBtn", "speedDlg"]]) {
    await page.tap("#" + id); await seen(page, `#${dlg}[open]`); await audit(page, dlg);
    await page.tap(`#${dlg} button[value="ok"]`); await page.waitForTimeout(1500);
  }
  await pick(page, "#joinBtn", S("sample-audio.mp3")); await page.waitForTimeout(1500);
  await page.tap('.m-tabs [data-t="split"]'); await audit(page, "split tab");
  await page.tap("#splitBtn"); await page.tap("#splitEvenBtn"); await seen(page, "#splitDlg[open]"); await audit(page, "splitDlg");
  await page.tap('#splitDlg button[value="ok"]'); await page.waitForTimeout(300);
  await page.tap('.m-tabs [data-t="tracks"]'); await pick(page, "#addTrackBtn", S("sample-audio.mp3")); await page.waitForTimeout(1500);
  await audit(page, "tracks tab");
  await page.tap("#mixBtn"); await page.waitForTimeout(800);
  await page.tap('.m-tabs [data-t="save"]'); await audit(page, "save tab");
  await page.selectOption("#exFmt", { index: 0 });
  await page.tap("#exBtn"); await seen(page, "#mShare"); await page.tap(".m-sheet [data-close]");
  expect(page.phone.files.size === 1, "not saved");
  page.ok();
});

add("audio editor: record, then save the recording", async (env) => {
  const page = await phonePage(env);
  await page.open("audio-editor.html");
  await page.tap("#recEmpty");
  await page.waitForTimeout(2500);
  await audit(page, "recording");
  await page.locator("#recStop:visible, #recEmpty:visible, #recBtn:visible").first().tap();
  await seen(page, "#editor:not([hidden]) #now");
  await page.tap('.m-tabs [data-t="save"]');
  await page.selectOption("#exFmt", { index: 0 });
  await page.tap("#exBtn"); await seen(page, "#mShare");
  const file = path.join(env.outDir, "rec.mp3"); fs.writeFileSync(file, [...page.phone.files.values()][0].data);
  expect(H.ffprobe(file).duration > 1.5, "recording is " + H.ffprobe(file).duration + " s");
  page.ok();
});
add("pdf: fill in a form", async (env) => {
  const { PDFDocument } = require("../vendor/pdf-lib.min.js");
  const doc = await PDFDocument.create(), p = doc.addPage([400, 600]), form = doc.getForm();
  form.createTextField("name").addToPage(p, { x: 50, y: 400, width: 300, height: 40 });
  form.createCheckBox("agree").addToPage(p, { x: 50, y: 300, width: 40, height: 40 });
  const file = path.join(env.outDir, "form.pdf"); fs.writeFileSync(file, await doc.save());
  const page = await phonePage(env);
  await page.open("pdf.html"); await pick(page, "#mChoose", file); await seen(page, ".sheet svg.marks"); await page.waitForTimeout(700);
  await tapPage(page, 0.3, 180 / 600); await page.keyboard.type("Ada Lovelace");
  await tapPage(page, 70 / 400, 280 / 600); await page.waitForTimeout(200);
  await page.tap("#saveBtn"); await seen(page, "#mShare");
  const saved = path.join(env.outDir, "form-out.pdf"); fs.writeFileSync(saved, [...page.phone.files.values()][0].data);
  expect(H.pdfText(saved).includes("Ada Lovelace"), "the answer is not in the saved PDF"); // forms are saved as finished pages
  page.ok();
});
add("pdf: turning the phone keeps the work", async (env) => {
  const page = await phonePage(env);
  await openTool(page, TOOLS[0]);
  await page.tap(dock("Draw")); await finger(page, [0.2, 0.6], [0.5, 0.65]);
  await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(500);
  expect(await marks(page), "drawing lost");
  await page.locator(dock("Select")).tap();
  await audit(page, "sideways with a drawing");
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(500);
  await audit(page, "upright again");
  page.ok();
});

/* ---------- layout ---------- */
const SIZES = { "small phone": { width: 360, height: 640 }, phone: { width: 390, height: 844 }, sideways: { width: 844, height: 390 }, tablet: { width: 820, height: 1180 } };
for (const [label, size] of Object.entries(SIZES)) for (const dark of [false, true]) {
  add(`layout on a ${label}, ${dark ? "dark" : "light"}`, async (env) => {
    const page = await phonePage(env, { size, dark });
    const bad = [];
    const look = async (where) => {
      try { await audit(page, where); } catch (e) { bad.push(e.message); }
      if (process.env.SHOTS) { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(process.env.SHOTS, `${label}-${dark ? "dark" : "light"}-${where}.png`.replace(/ /g, "_")) }); }
    };
    await page.open("index.html"); await page.waitForTimeout(300); await look("home");
    await page.tap("#settingsBtn"); await page.waitForTimeout(300); await look("settings");
    await page.open("saved.html"); await page.waitForTimeout(300); await look("saved empty");
    for (const t of TOOLS) {
      await page.open(t[1]); await page.waitForTimeout(300); await look(t[0] + " start");
      await openTool(page, t); await look(t[0]);
      if (await page.locator("#moreBtn").isVisible().catch(() => false)) { await page.tap("#moreBtn"); await look(t[0] + " options"); }
    }
    expect(!bad.length, bad.join("\n     "));
    page.ok();
  });
}
