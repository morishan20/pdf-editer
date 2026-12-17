// Times one video re-encode on the website and in the desktop app, to check the app's faster engine.
//   node tests/bench.js path/to/video.mp4 [web|app ...]
const H = require("./harness");

async function time(target, file) {
  const env = await H.open(target);
  try {
    const page = await env.newPage();
    await page.goto(env.base + "video.html");
    await page.evaluate(() => {
      for (const [id, v] of Object.entries({ fmt: "mp4", mode: "encode" })) {
        const el = document.getElementById(id); el.value = v;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.setInputFiles("#file", file);
    await page.waitForTimeout(300);
    const t0 = Date.now();
    await page.evaluate(() => document.getElementById("go").click());
    await page.waitForFunction(() => document.querySelector("#list .ok,#list .bad,#list .failed"), null, { timeout: 600000, polling: 250 });
    const secs = (Date.now() - t0) / 1000;
    const ok = await page.evaluate(() => !!document.querySelector("#list .ok"));
    return { secs, ok };
  } finally { await env.close(); }
}

(async () => {
  const [file, ...targets] = process.argv.slice(2);
  if (!file) { console.log("usage: node tests/bench.js video.mp4 [web|app ...]"); process.exit(1); }
  for (const t of targets.length ? targets : ["web", "app"]) {
    const r = await time(t, file);
    console.log(`${t.padEnd(4)} ${r.ok ? "ok  " : "FAIL"} ${r.secs.toFixed(1)} s`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
