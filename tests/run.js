// Runs every tool with its options on the website, in the desktop app or in the phone app's pages and checks the files it saves.
//   node tests/run.js web|app|mobile [filter]
const path = require("path");
const fs = require("fs");
const H = require("./harness");
const S = (f) => path.join(H.ROOT, "samples", f);

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const problems = [];
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

/* Set form fields by id (select, checkbox, text), firing the events the page listens for */
async function setFields(page, fields) {
  await page.evaluate((fields) => {
    for (const [id, v] of Object.entries(fields)) {
      const el = document.getElementById(id);
      if (!el) throw new Error("no field #" + id);
      if (el.type === "checkbox" || el.type === "radio") el.checked = !!v;
      else el.value = String(v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, fields);
}

/* Queue tools (video, audio converter, images, PDF to Word): add files, convert, save each result */
async function queueTool(env, url, { files, fields = {}, before, timeout = 180000, dl = '[data-act="dl"]' }) {
  const page = await env.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(env.base + url);
  if (before) await before(page);
  await setFields(page, fields);
  await page.setInputFiles("#file", files);
  await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById("go").click());
  // An item is finished when it shows a result (.ok), an error (.bad) or is marked failed
  await page.waitForFunction((dl) => {
    const items = [...document.querySelectorAll(dl)].map((b) => b.closest(".item,.tile,.doc"));
    return items.length && items.every((el) => el.querySelector(".ok,.bad") || el.classList.contains("failed"));
  }, dl, { timeout, polling: 250 });
  const states = await page.evaluate((dl) => [...document.querySelectorAll(dl)].map((b) => {
    const el = b.closest(".item,.tile,.doc");
    const s = el.querySelector(".ok,.bad") || el.querySelector(".state,.res") || el;
    return { ok: s.classList.contains("ok"), text: s.textContent.trim() };
  }), dl);
  const bad = states.filter((s) => !s.ok);
  if (bad.length) throw new Error("failed: " + bad.map((b) => b.text).join(" | "));
  await page.evaluate((dl) => document.querySelectorAll(dl).forEach((b) => b.click()), dl);
  const outs = await page.takeDownloads(states.length);
  if (errors.length) throw new Error("page errors: " + errors.join(" | "));
  return { outs, states, page };
}

const cases = [];
const add = (name, fn) => cases.push({ name, fn });

/* ---------------- Video converter ---------------- */
const VIDEO = S("sample-video.mkv"); // 6.0 s, 640x400 H.264 + AAC
for (const [fmt, vcodec, acodec, container] of [
  ["mp4", "h264", "aac", "mp4"], ["webm", "vp8", "opus", "webm"], ["mov", "h264", "aac", "mov"],
  ["mkv", "h264", "aac", "matroska"], ["avi", "mpeg4", "mp3", "avi"], ["gif", "gif", null, "gif"],
  ["mp3", null, "mp3", "mp3"], ["m4a", null, "aac", "mp4"], ["wav", null, "pcm_s16le", "wav"],
]) {
  add(`video ${fmt}`, async (env) => {
    const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt } });
    const p = H.ffprobe(outs[0].file);
    expect(p.format.includes(container), `container ${p.format}`);
    if (vcodec) expect(p.video && p.video.codec === vcodec, `video codec ${p.video && p.video.codec}`);
    else expect(!p.video, "has a picture");
    if (acodec) expect(p.audio && p.audio.codec === acodec, `audio codec ${p.audio && p.audio.codec}`);
    if (fmt !== "gif") expect(near(p.duration, 6, 0.5), `duration ${p.duration}`);
  });
}
add("video mp4 smaller (360p, small, re-encode)", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "mp4", res: 360, quality: "small", mode: "encode" } });
  const p = H.ffprobe(outs[0].file);
  expect(p.video.height === 360 && p.video.width === 576, `size ${p.video.width}x${p.video.height}`);
});
add("video cut 1-3 s", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "mp4", tStart: "0:01", tEnd: "3" } });
  const p = H.ffprobe(outs[0].file);
  expect(near(p.duration, 2, 0.6), `duration ${p.duration}`);
});
add("video rotate, mute, 2x speed, 15 fps", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "mp4", rot: "cw", mute: true, speed: 2, fps: 15 } });
  const p = H.ffprobe(outs[0].file);
  expect(p.video.width === 400 && p.video.height === 640, `size ${p.video.width}x${p.video.height}`);
  expect(!p.audio, "still has sound");
  expect(near(p.duration, 3, 0.4), `duration ${p.duration}`);
  expect(p.video.fps === "15/1", `fps ${p.video.fps}`);
});
add("video fit into 1 MB", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "mp4", targetMB: 1 } });
  const size = fs.statSync(outs[0].file).size;
  expect(size <= 1.05 * 1048576, `size ${size}`);
});
add("video gif small", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "gif", gifW: 320, gifFps: 8 } });
  const p = H.ffprobe(outs[0].file);
  expect(p.video.width === 320, `width ${p.video.width}`);
});
add("video mp3 at 320k from 1 s", async (env) => {
  const { outs } = await queueTool(env, "video.html", { files: VIDEO, fields: { fmt: "mp3", abr: 320, tStart: "1" } });
  const p = H.ffprobe(outs[0].file);
  expect(near(p.duration, 5, 0.5), `duration ${p.duration}`);
});
add("video two files + zip", async (env) => {
  const { outs, page } = await queueTool(env, "video.html", { files: [VIDEO, S("sample-audio.mp3")], fields: { fmt: "m4a" } });
  expect(outs.length === 2, "two results");
  await page.evaluate(() => document.getElementById("zip").click());
  expect((await H.savedSet(env, page, 2)).length === 2, "not both files");
});

/* ---------------- Audio converter ---------------- */
const AUDIO = S("sample-audio.mp3"); // 8.4 s, 44.1 kHz stereo MP3
for (const [fmt, codec, container] of [
  ["mp3", "mp3", "mp3"], ["wav", "pcm_s16le", "wav"], ["m4a", "aac", "mp4"], ["aac", "aac", "aac"], ["ogg", "vorbis", "ogg"],
  ["opus", "opus", "ogg"], ["flac", "flac", "flac"], ["alac", "alac", "mp4"], ["aiff", "pcm_s16be", "aiff"], ["wv", "wavpack", "wv"],
  ["wma", "wmav2", "asf"], ["ac3", "ac3", "ac3"], ["mp2", "mp2", "mp3"], ["m4r", "aac", "mp4"],
]) {
  add(`audio ${fmt}`, async (env) => {
    const { outs } = await queueTool(env, "audio-converter.html", { files: AUDIO, fields: { fmt } });
    const p = H.ffprobe(outs[0].file);
    expect(p.audio && p.audio.codec === codec, `codec ${p.audio && p.audio.codec}`);
    expect(p.format.includes(container), `container ${p.format}`);
    expect(near(p.duration, 8.44, 0.4), `duration ${p.duration}`);
  });
}
add("audio wav 24-bit, 22.05 kHz mono", async (env) => {
  const { outs } = await queueTool(env, "audio-converter.html", { files: AUDIO, fields: { fmt: "wav", depth: 24, rate: 22050, ch: 1 } });
  const p = H.ffprobe(outs[0].file);
  expect(p.audio.codec === "pcm_s24le" && p.audio.rate === 22050 && p.audio.channels === 1, JSON.stringify(p.audio));
});
add("audio mp3 cut, fades, louder, normalise, tags", async (env) => {
  const { outs } = await queueTool(env, "audio-converter.html", { files: AUDIO, fields: { fmt: "mp3", abr: 128, tStart: "1", tEnd: "6", fadeIn: true, fadeOut: true, vol: 3, norm: true, tagTitle: "Test title", tagArtist: "Test artist", tagAlbum: "Test album" } });
  const p = H.ffprobe(outs[0].file);
  expect(near(p.duration, 5, 0.4), `duration ${p.duration}`);
  const tags = Object.fromEntries(Object.entries(p.tags).map(([k, v]) => [k.toLowerCase(), v]));
  expect(tags.title === "Test title" && tags.artist === "Test artist" && tags.album === "Test album", "tags " + JSON.stringify(tags));
});
add("audio join two files", async (env) => {
  const { outs } = await queueTool(env, "audio-converter.html", { files: [AUDIO, AUDIO], fields: { fmt: "mp3", joinAll: true }, dl: '#joinBox [data-act="dl"]' });
  expect(outs.length === 1, `${outs.length} files`);
  const p = H.ffprobe(outs[0].file);
  expect(near(p.duration, 16.9, 0.8), `duration ${p.duration}`);
});
add("audio from video file", async (env) => {
  const { outs } = await queueTool(env, "audio-converter.html", { files: VIDEO, fields: { fmt: "flac" } });
  expect(H.ffprobe(outs[0].file).audio.codec === "flac", "codec");
});

/* ---------------- Image converter ---------------- */
const PHOTO = S("sample-photo.jpg"); // 1600x1000
for (const [type, format] of [["image/jpeg", "JPEG"], ["image/png", "PNG"], ["image/webp", "WEBP"], ["image/avif", "AVIF"]]) {
  add(`image ${format}`, async (env) => {
    // AVIF is only offered where the browser can save it (not Chromium/Electron today)
    if (type === "image/avif") { const p = await env.newPage(); await p.goto(env.base + "image.html"); await p.waitForTimeout(500); const has = await p.evaluate(() => !!document.querySelector('option[value="image/avif"]')); if (!has) { console.log("     (AVIF not offered here: skipped)"); return; } }
    const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: type } });
    const im = H.image(outs[0].file);
    expect(im.format === format && im.w === 1600 && im.h === 1000, JSON.stringify(im));
  });
}
add("image resize 50%", async (env) => {
  const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: "image/png", mode: "pct", pct: 50 } });
  const im = H.image(outs[0].file);
  expect(im.w === 800 && im.h === 500, JSON.stringify(im));
});
add("image long side 400", async (env) => {
  const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: "image/jpeg", mode: "long", long: 400 } });
  const im = H.image(outs[0].file);
  expect(im.w === 400 && im.h === 250, JSON.stringify(im));
});
for (const fit of ["contain", "cover", "pad", "stretch"]) {
  add(`image box 300x300 ${fit}`, async (env) => {
    const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: "image/png", mode: "box", bw: 300, bh: 300, fit } });
    const im = H.image(outs[0].file);
    const want = fit === "contain" ? [300, 188] : [300, 300];
    expect(near(im.w, want[0], 1) && near(im.h, want[1], 1), JSON.stringify(im));
  });
}
add("image max 50 KB", async (env) => {
  const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: "image/jpeg", maxKB: 50 } });
  expect(fs.statSync(outs[0].file).size <= 50 * 1024, "size " + fs.statSync(outs[0].file).size);
});
add("image rotate 90, flip, grey, suffix", async (env) => {
  const { outs } = await queueTool(env, "image.html", { files: PHOTO, fields: { fmt: "image/png", rot: 90, flipH: true, gray: true, suffix: "-edit" } });
  const im = H.image(outs[0].file);
  expect(im.w === 1000 && im.h === 1600, JSON.stringify(im));
  expect(outs[0].name === "sample-photo-edit.png", "name " + outs[0].name);
});

/* ---------------- PDF to Word ---------------- */
for (const mode of ["edit", "exact"]) {
  add(`pdf-to-word ${mode}`, async (env) => {
    const { outs } = await queueTool(env, "pdf-to-word.html", {
      files: S("sample.pdf"),
      before: (page) => page.evaluate((m) => { const r = document.querySelector(`input[name="mode"][value="${m}"]`); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); }, mode),
    });
    const list = H.zipList(outs[0].file);
    expect(list.includes("word/document.xml"), "no document.xml");
    const xml = H.zipRead(outs[0].file, "word/document.xml");
    if (mode === "edit") expect(/Sample Report/.test(xml) && /What you can try/.test(xml), "text missing");
    expect(list.some((n) => n.startsWith("word/media/")), "no pictures");
  });
}

/* ---------------- Every page ---------------- */
// Each page opens without errors, uses the fonts that come with the site, and fetches nothing from other sites
for (const url of ["index.html", "pdf.html", "video.html", "audio-editor.html", "audio-converter.html", "image.html", "pdf-to-word.html", "privacy.html", "support.html"]) {
  add(`page ${url} opens with its own fonts`, async (env) => {
    if (env.target === "mobile" && /privacy|support/.test(url)) return; // website only: the phone app links to them
    const page = await env.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(env.base + url);
    await page.waitForLoadState("load");
    const r = await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(["16px Inter", "700 16px Inter", "16px Anton", "16px 'JetBrains Mono'"].map((f) => document.fonts.load(f)));
      return {
        loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")),
        elsewhere: performance.getEntriesByType("resource").map((e) => e.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith("blob:") && !n.startsWith("data:")),
      };
    });
    for (const fam of ["Inter", "Anton", "JetBrains Mono"]) expect(r.loaded.includes(fam), fam + " didn't load");
    expect(!r.elsewhere.length, "fetched from other sites: " + r.elsewhere.join(", "));
    expect(!errors.length, "page errors: " + errors.join(" | "));
  });
}

module.exports = { cases, queueTool, setFields, expect, near, add, S };

if (require.main === module) {
  (async () => {
    const [target = "web", filter = ""] = process.argv.slice(2);
    // More cases (PDF editor, audio editor, phone app) register themselves
    for (const f of fs.readdirSync(__dirname)) if (/^cases-.*\.js$/.test(f)) require(path.join(__dirname, f));
    const env = await H.open(target);
    let pass = 0;
    const fails = [];
    for (const c of cases.filter((c) => c.name.includes(filter) && (!c.only || c.only === target))) {
      const t0 = Date.now();
      try { await c.fn(env); pass++; console.log(`ok   ${c.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
      catch (e) { if (env.failed) await env.failed(c.name); fails.push([c.name, e.message]); console.log(`FAIL ${c.name}: ${e.message.replace(/\n\s*/g, " ").slice(0, 1500)}`); }
      await env.endCase();
    }
    await env.close();
    console.log(`\n${pass} passed, ${fails.length} failed (${target})`);
    process.exit(fails.length ? 1 : 0);
  })();
}
