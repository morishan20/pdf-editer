// PDF editor: drives the real interface (tools, page actions, Tools menu) and checks the saved files.
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");
const H = require("./harness");
const { add, expect, S } = require("./run");

async function openPdf(env, file = S("sample.pdf"), pages = 2) {
  const page = await env.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(env.base + "pdf.html");
  await page.setInputFiles("#fileOpen", file);
  await page.waitForFunction((n) => document.querySelectorAll(".sheet svg.marks").length === n && !document.querySelector("#loading:not([hidden])"), pages, { timeout: 60000 });
  await page.waitForTimeout(500);
  return page;
}
const sheet = (page, i = 0) => page.locator(".sheet svg.marks").nth(i);
// A point on page i as fractions of its width and height, scrolled into view first
async function at(page, i, fx, fy) {
  const el = sheet(page, i);
  await el.scrollIntoViewIfNeeded();
  const vh = await page.evaluate(() => innerHeight); // the app window has no Playwright viewport
  for (let k = 0; k < 6; k++) {
    const b = await el.boundingBox();
    const x = b.x + b.width * fx, y = b.y + b.height * fy;
    if (y > 80 && y < vh - 40) return [x, y];
    await page.mouse.move(x, vh / 2);
    await page.mouse.wheel(0, y - vh / 2);
    await page.waitForTimeout(250);
  }
  throw new Error("couldn't scroll the point into view");
}
async function drag(page, i, from, to) {
  // Measure both ends, then the start again: bringing the end into view may have scrolled
  await at(page, i, ...from); await at(page, i, ...to);
  const [x1, y1] = await at(page, i, ...from), [x2, y2] = await at(page, i, ...to);
  await page.mouse.move(x1, y1); await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(x1 + ((x2 - x1) * k) / 8, y1 + ((y2 - y1) * k) / 8);
  await page.mouse.up();
}
async function tool(page, key) { await page.locator("body").press(key); await page.waitForTimeout(100); }
async function save(page) {
  await page.click("#saveBtn");
  const [f] = await page.takeDownloads(1);
  if (page.errors.length) throw new Error("page errors: " + page.errors.join(" | "));
  return f;
}
async function menuTask(page, task) {
  await page.click("#toolsBtn");
  await page.click(`#toolsMenu [data-task="${task}"]`);
  await page.waitForTimeout(200);
}
async function runAction(page, id, waitFor) {
  await page.click("#" + id);
  if (waitFor) await page.waitForFunction(waitFor, null, { timeout: 120000 });
}

add("pdf type text and save", async (env) => {
  const page = await openPdf(env);
  await tool(page, "t");
  const [x, y] = await at(page, 0, 0.3, 0.55);
  await page.mouse.click(x, y);
  await page.keyboard.type("Typed by the test 4821");
  await tool(page, "Escape");
  const out = await save(page);
  expect(H.pdfPages(out.file) === 2, "pages");
  expect(H.pdfText(out.file).includes("Typed by the test 4821"), "typed text missing in saved PDF");
});

add("pdf draw, shape, highlight, white-out save", async (env) => {
  const page = await openPdf(env);
  // Each tool must add something to the page's layers (marks or highlight layer)
  const count = () => page.evaluate(() => document.querySelectorAll(".sheet svg.marks [data-id], .sheet svg.hl [data-id], .sheet svg.hl > *").length);
  for (const [key, from, to] of [["d", [0.2, 0.7], [0.5, 0.75]], ["s", [0.55, 0.7], [0.8, 0.8]], ["h", [0.1, 0.2], [0.6, 0.22]], ["w", [0.1, 0.85], [0.4, 0.9]]]) {
    const before = await count();
    await tool(page, key); await drag(page, 0, from, to);
    await tool(page, "Escape");
    const after = await count();
    expect(after > before, `tool "${key}" added nothing (${before} -> ${after})`);
  }
  const out = await save(page);
  expect(H.pdfPages(out.file) === 2, "pages");
});

add("pdf page actions: rotate, duplicate, delete, blank, reorder", async (env) => {
  const page = await openPdf(env);
  if (env.target === "mobile") await page.click(".tools .tool:first-child"); // page actions are under Pages
  await page.click("#rotR");
  await page.click("#dupPage");
  await page.click("#addBlank");
  await page.waitForTimeout(300);
  let count = await page.evaluate(() => document.querySelectorAll(".sheet svg.marks").length);
  expect(count === 4, `pages after add: ${count}`);
  await page.click("#delPage");
  await page.waitForTimeout(300);
  count = await page.evaluate(() => document.querySelectorAll(".sheet svg.marks").length);
  expect(count === 3, `pages after delete: ${count}`);
  const out = await save(page);
  expect(H.pdfPages(out.file) === 3, "saved pages " + H.pdfPages(out.file));
  const info = execFileSync("pdfinfo", ["-f", "1", "-l", "3", out.file], { encoding: "utf8" });
  expect(/Page\s+1 rot:\s+90/.test(info), "page 1 not rotated:\n" + info.split("\n").filter((l) => /rot/.test(l)).join("\n"));
});

add("pdf merge another PDF", async (env) => {
  const page = await openPdf(env);
  await page.setInputFiles("#fileAdd", S("sample.pdf"));
  await page.waitForFunction(() => document.querySelectorAll(".sheet svg.marks").length === 4, null, { timeout: 60000 });
  const out = await save(page);
  expect(H.pdfPages(out.file) === 4, "pages " + H.pdfPages(out.file));
});

add("pdf search", async (env) => {
  const page = await openPdf(env);
  await menuTask(page, "search");
  await page.fill("#searchInput", "sample");
  await page.waitForTimeout(800);
  const text = await page.textContent("#searchCount");
  expect(/\d+/.test(text) && !/^0/.test(text.trim()), "search count: " + text);
});

add("pdf compress", async (env) => {
  const page = await openPdf(env);
  await menuTask(page, "compress");
  await runAction(page, "cGo", () => !document.getElementById("cSave").hidden);
  await page.click("#cSave");
  const [f] = await page.takeDownloads(1);
  expect(H.pdfPages(f.file) === 2, "pages");
  expect(f.name.endsWith("-compressed.pdf"), f.name);
});

add("pdf save as images", async (env) => {
  const page = await openPdf(env);
  await menuTask(page, "images");
  await page.click("#iGo");
  const [f] = await page.takeDownloads(1);
  const list = H.zipList(f.file);
  expect(list.length === 2 && list.every((n) => /\.(png|jpe?g)$/.test(n)), "zip: " + list.join(","));
});

for (const mode of ["one", "each", "every"]) {
  add(`pdf split: ${mode}`, async (env) => {
    const page = await openPdf(env);
    await menuTask(page, "split");
    await page.check(`#taskDlg input[name="smode"][value="${mode}"]`);
    if (mode !== "every") await page.fill("#sPages", "2");
    else await page.fill("#sEvery", "1");
    await page.click("#sGo");
    const [f] = await page.takeDownloads(1);
    if (mode === "one") expect(H.pdfPages(f.file) === 1, "pages");
    else expect(H.zipList(f.file).length === (mode === "each" ? 1 : 2), "zip " + H.zipList(f.file).join(","));
  });
}

add("pdf page numbers and watermark", async (env) => {
  const page = await openPdf(env);
  await menuTask(page, "numbers");
  await page.fill("#nFoot", "Footer test 77");
  await page.click("#nGo");
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await menuTask(page, "watermark");
  await page.fill("#wmText", "WMTEST");
  await page.selectOption("#wmAngle", "0"); // pdftotext skips diagonal text
  await page.click("#wmGo");
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  const out = await save(page);
  const text = H.pdfText(out.file);
  expect(text.includes("Footer test 77"), "footer missing");
  expect(text.includes("WMTEST"), "watermark missing");
  expect(/\b1\b/.test(text) && /\b2\b/.test(text), "page numbers missing");
});

add("pdf convert to Word, then back with New PDF from Word", async (env) => {
  const page = await openPdf(env);
  await menuTask(page, "word");
  await page.click("#wGo");
  const [docx] = await page.takeDownloads(1);
  expect(H.zipRead(docx.file, "word/document.xml").includes("Sample Report"), "docx text missing");
  // Round trip: open the .docx as a new PDF
  const page2 = await env.newPage();
  await page2.goto(env.base + "pdf.html");
  await page2.setInputFiles("#fileWord", docx.file);
  await page2.waitForFunction(() => document.querySelectorAll(".sheet svg.marks").length >= 1, null, { timeout: 90000 });
  await page2.waitForTimeout(800);
  page2.errors = [];
  const out = await save(page2);
  expect(H.pdfText(out.file).includes("Sample Report"), "text missing after Word to PDF");
});

add("pdf secure save removes covered text", async (env) => {
  const page = await openPdf(env);
  // White-out over the title, then Secure save must drop the text underneath
  await tool(page, "w"); await drag(page, 0, [0.05, 0.04], [0.95, 0.12]);
  await menuTask(page, "secure");
  await page.click("#rGo");
  const [f] = await page.takeDownloads(1);
  const text = H.pdfText(f.file);
  expect(!text.includes("Sample Report"), "covered title still in the file");
  expect(text.includes("What you can try") || H.pdfPages(f.file) === 2, "rest of the document missing");
});

add("pdf new from image + OCR", async (env) => {
  // Make a picture with words on it
  const png = path.join(os.tmpdir(), "ocr-test.png");
  execFileSync("python3", ["-I", "-c", `
from PIL import Image, ImageDraw, ImageFont
im = Image.new("RGB", (1240, 1754), "white")
d = ImageDraw.Draw(im)
f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 72)
d.text((120, 300), "Invoice number", fill="black", font=f)
d.text((120, 420), "Thank you", fill="black", font=f)
im.save(r"${png}")`]);
  const page = await env.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(env.base + "pdf.html");
  await page.setInputFiles("#fileImages", png);
  await page.waitForFunction(() => document.querySelectorAll(".sheet svg.marks").length === 1, null, { timeout: 60000 });
  await menuTask(page, "ocr");
  await page.click("#oGo");
  await page.waitForFunction(() => /Done|Found|added|text/i.test((document.getElementById("taskStatus") || {}).textContent || "") && !document.getElementById("oGo").disabled, null, { timeout: 180000 });
  await page.keyboard.press("Escape");
  const out = await save(page);
  const text = H.pdfText(out.file);
  expect(/Invoice/i.test(text) && /Thank/i.test(text), "OCR text not in saved PDF: " + JSON.stringify(text.trim().slice(0, 200)));
});

add("pdf crop", async (env) => {
  const page = await openPdf(env);
  await tool(page, "c");
  await drag(page, 0, [0.1, 0.1], [0.9, 0.5]);
  await page.click("#cropDone").catch(() => {});
  const out = await save(page);
  const info = execFileSync("pdfinfo", ["-box", "-f", "1", "-l", "1", out.file], { encoding: "utf8" });
  const m = info.match(/Page\s+1 CropBox:\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  expect(m && +m[4] - +m[2] < 600, "page not cropped: " + (m ? m[0] : info));
});
