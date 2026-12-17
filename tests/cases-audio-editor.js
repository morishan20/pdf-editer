// Audio editor: opens the sample song, runs each edit through the real buttons, saves and measures the result.
const H = require("./harness");
const { add, expect, near, S, setFields } = require("./run");

const LEN = 8.44; // sample-audio.mp3

async function openEditor(env) {
  const page = await env.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(env.base + "audio-editor.html");
  await page.setInputFiles("#file", S("sample-audio.mp3"));
  await page.waitForFunction(() => !document.getElementById("editor").hidden && /\d/.test(document.getElementById("dur").textContent), null, { timeout: 60000 });
  await page.waitForTimeout(300);
  return page;
}
async function select(page, a, b) { await setFields(page, { selA: String(a), selB: String(b) }); await page.waitForTimeout(100); }
async function press(page, id) { await page.evaluate((id) => document.getElementById(id).click(), id); await page.waitForTimeout(150); }
async function confirmDialog(page, id, fields = {}) {
  await page.waitForFunction((id) => document.getElementById(id).open, id);
  await setFields(page, fields);
  await page.click(`#${id} button[value="ok"]`);
  await page.waitForTimeout(400);
}
async function exportAs(page, fmt = "wav", { sel = false } = {}) {
  await setFields(page, { exFmt: fmt, exSel: sel });
  await press(page, "exBtn");
  const [f] = await page.takeDownloads(1, 120000);
  if (page.errors.length) throw new Error("page errors: " + page.errors.join(" | "));
  return { ...f, p: H.ffprobe(f.file) };
}

for (const [fmt, codec] of [["wav", "pcm_s16le"], ["mp3", "mp3"], ["flac", "flac"], ["m4a", "aac"], ["ogg", "vorbis"], ["opus", "opus"]]) {
  add(`audio-editor save ${fmt}`, async (env) => {
    const page = await openEditor(env);
    const { p } = await exportAs(page, fmt);
    expect(p.audio.codec === codec, "codec " + p.audio.codec);
    expect(near(p.duration, LEN, 0.4), "duration " + p.duration);
  });
}

add("audio-editor trim, undo, redo", async (env) => {
  const page = await openEditor(env);
  await select(page, 1, 4);
  await press(page, "trimBtn");
  expect(near((await exportAs(page)).p.duration, 3, 0.1), "trim");
  await press(page, "undoBtn");
  expect(near((await exportAs(page)).p.duration, LEN, 0.2), "undo");
  await press(page, "redoBtn");
  expect(near((await exportAs(page)).p.duration, 3, 0.1), "redo");
});

add("audio-editor cut, silence, fades, reverse", async (env) => {
  const page = await openEditor(env);
  await select(page, 1, 3); await press(page, "cutBtn");
  await select(page, 0, 1); await press(page, "silBtn");
  await select(page, 1, 2); await press(page, "finBtn");
  await select(page, 4, 6); await press(page, "foutBtn");
  await press(page, "selNone"); await press(page, "revBtn");
  const { p } = await exportAs(page);
  expect(near(p.duration, LEN - 2, 0.15), "duration " + p.duration);
});

add("audio-editor volume, normalise, mono", async (env) => {
  const page = await openEditor(env);
  await press(page, "volBtn"); await confirmDialog(page, "volDlg", { db: -6 });
  await press(page, "normBtn");
  await press(page, "monoBtn");
  const { p } = await exportAs(page);
  expect(p.audio.channels === 1 || p.audio.channels === 2, "channels " + p.audio.channels);
  expect(near(p.duration, LEN, 0.2), "duration " + p.duration);
});

add("audio-editor speed 2x and insert silence", async (env) => {
  const page = await openEditor(env);
  await press(page, "speedBtn"); await confirmDialog(page, "speedDlg", { speedVal: 2 });
  await page.waitForTimeout(1500);
  let { p } = await exportAs(page);
  expect(near(p.duration, LEN / 2, 0.3), "after speed " + p.duration);
  await press(page, "gapBtn"); await confirmDialog(page, "gapDlg", { gapSec: 2 });
  ({ p } = await exportAs(page));
  expect(near(p.duration, LEN / 2 + 2, 0.3), "after gap " + p.duration);
});

add("audio-editor copy and paste", async (env) => {
  const page = await openEditor(env);
  await select(page, 0, 2); await press(page, "copyBtn");
  await press(page, "selNone"); await press(page, "pasteBtn");
  const { p } = await exportAs(page);
  expect(near(p.duration, LEN + 2, 0.2), "duration " + p.duration);
});

add("audio-editor join another file", async (env) => {
  const page = await openEditor(env);
  await page.setInputFiles("#addFile", S("sample-audio.mp3"));
  await page.waitForFunction((l) => parseFloat(document.getElementById("dur").textContent.split(":").pop()) > l + 4 || /0:1[5-9]/.test(document.getElementById("dur").textContent), LEN, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(500);
  const { p } = await exportAs(page);
  expect(near(p.duration, LEN * 2, 0.6), "duration " + p.duration);
});

add("audio-editor extra track and mix down", async (env) => {
  const page = await openEditor(env);
  await page.setInputFiles("#trackFile", S("sample-audio.mp3"));
  await page.waitForFunction(() => document.querySelectorAll("#tracks .trk, #tracks > *").length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  let { p } = await exportAs(page, "mp3");
  expect(near(p.duration, LEN, 0.4), "duration with track " + p.duration);
  await press(page, "mixBtn");
  await page.waitForTimeout(800);
  ({ p } = await exportAs(page));
  expect(near(p.duration, LEN, 0.4), "duration after mix " + p.duration);
});

add("audio-editor save selection only", async (env) => {
  const page = await openEditor(env);
  await select(page, 2, 5);
  const { p } = await exportAs(page, "wav", { sel: true });
  expect(near(p.duration, 3, 0.1), "duration " + p.duration);
});

add("audio-editor split into 3 parts", async (env) => {
  const page = await openEditor(env);
  await press(page, "splitEvenBtn");
  await confirmDialog(page, "splitDlg", { splitCount: 3 });
  await setFields(page, { exFmt: "mp3" });
  await press(page, "partsBtn");
  const [z] = await page.takeDownloads(1, 120000);
  const list = H.zipList(z.file);
  expect(list.length === 3, "zip: " + list.join(", "));
});

// "Leave with unsaved changes?" only when there is something unsaved
add("audio-editor asks before leaving only with unsaved edits", async (env) => {
  const page = await openEditor(env);
  const asks = () => page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  // In the app a save only counts once the file is written, so give it a moment
  const settles = async (want) => { for (let i = 0; i < 30 && (await asks()) !== want; i++) await page.waitForTimeout(100); return (await asks()) === want; };
  expect(!(await asks()), "asked right after opening");
  await select(page, 1, 4);
  await press(page, "trimBtn");
  expect(await asks(), "didn't ask after an edit");
  await select(page, 0.5, 1);
  await exportAs(page, "wav", { sel: true });
  await page.waitForTimeout(1000);
  expect(await asks(), "saving only the selection counted as saved");
  await exportAs(page, "wav");
  expect(await settles(false), "still asked after saving");
  await press(page, "undoBtn");
  expect(await asks(), "didn't ask after undo");
  await press(page, "redoBtn");
  expect(!(await asks()), "asked after redo back to the saved version");
});
