/* Shared helpers for the My Tools pages. Everything runs in the browser; files never leave the device. */
(function () {
  const $ = (s, el = document) => el.querySelector(s);

  let toastTimer;
  function toast(msg, isError) {
    let t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite"); document.body.append(t); }
    t.textContent = msg;
    t.classList.toggle("error", !!isError);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), isError ? 5200 : 2600);
  }

  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
    if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1) + " MB";
    return (n / 1024 ** 3).toFixed(2) + " GB";
  }
  function fmtTime(s, ms) {
    if (!isFinite(s) || s < 0) s = 0;
    // Round first so 59.996 s shows as 1:00.00, not 0:60.00
    s = ms ? Math.round(s * 100) / 100 : Math.floor(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const ss = ms ? sec.toFixed(2).padStart(5, "0") : String(Math.floor(sec)).padStart(2, "0");
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + ss;
  }
  /* "1:23.5", "83.5", "1:02:03", "1,5" -> seconds; empty -> null */
  function parseTime(v) {
    v = String(v || "").trim().replace(/,/g, ".");
    if (!v) return null;
    const parts = v.split(":").map(Number);
    if (parts.some((x) => !isFinite(x) || x < 0)) return NaN;
    return parts.reduce((acc, x) => acc * 60 + x, 0);
  }
  const stem = (name) => name.replace(/\.[^.]+$/, "") || "file";
  const ext = (name) => (name.match(/\.([^.]+)$/) || [, ""])[1].toLowerCase();

  const MIME = {
    mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", mov: "video/quicktime", avi: "video/x-msvideo", gif: "image/gif",
    mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", aac: "audio/aac",
    aiff: "audio/aiff", wma: "audio/x-ms-wma", ac3: "audio/ac3", m4r: "audio/mp4", wv: "audio/x-wavpack", mp2: "audio/mpeg",
    jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif", zip: "application/zip", pdf: "application/pdf",
  };

  /* ---------- audio formats shared by the converter and the editor ---------- */
  // Everything the engine can read: common music formats, phone and voice recorders, old and pro formats, and video files
  const AUDIO_IN = "mp3 mp2 mp1 mpga wav wave w64 bwf aif aiff aifc caf m4a m4b m4r mp4 aac adts 3gp 3ga 3g2 ogg oga opus spx flac alac ape wv tta tak mpc mp+ shn ofr wma asf amr awb ac3 eac3 ec3 dts thd mlp dsf dff ra rm au snd voc gsm qcp xwma mka webm weba mkv mov avi flv wmv ts mts m2ts mpg mpeg vob".split(" ");
  const audioAccept = "audio/*,video/*," + AUDIO_IN.map((e) => "." + e).join(",");
  const isAudioFile = (f) => /^(audio|video)\//.test(f.type) || AUDIO_IN.includes(ext(f.name));
  const OPUS = ["-c:a", "opus", "-strict", "-2"]; // ffmpeg's own Opus encoder: the libopus build in the engine crashes on stereo
  // lossy formats take a bitrate; rates lists the sample rates a format accepts (first is the fallback)
  const AUDIO_OUT = {
    mp3: { label: "MP3 (plays everywhere)", ext: "mp3", lossy: true, rates: [44100, 48000, 32000, 24000, 22050, 16000, 12000, 11025, 8000], codec: (br) => ["-c:a", "libmp3lame", "-b:a", br] },
    wav: { label: "WAV (no loss, large)", ext: "wav", depth: true, codec: (br, d) => ["-c:a", d === 24 ? "pcm_s24le" : d === 32 ? "pcm_f32le" : "pcm_s16le"] },
    m4a: { label: "M4A (AAC, Apple and Android)", ext: "m4a", lossy: true, codec: (br) => ["-c:a", "aac", "-b:a", br, "-movflags", "+faststart"] },
    aac: { label: "AAC (raw)", ext: "aac", lossy: true, codec: (br) => ["-c:a", "aac", "-b:a", br, "-f", "adts"] },
    // Vorbis by quality level: a fixed bitrate fails on low sample rates and mono
    ogg: { label: "OGG (Vorbis)", ext: "ogg", lossy: true, codec: (br) => ["-c:a", "libvorbis", "-q:a", String({ 64: 1, 128: 4, 192: 6, 256: 8, 320: 9 }[parseInt(br)] ?? 6)] },
    opus: { label: "OPUS (small, modern)", ext: "opus", lossy: true, maxBr: 256, rates: [48000], codec: (br) => [...OPUS, "-b:a", br] },
    flac: { label: "FLAC (no loss, smaller than WAV)", ext: "flac", codec: () => ["-c:a", "flac"] },
    alac: { label: "ALAC (Apple lossless, .m4a)", ext: "m4a", codec: () => ["-c:a", "alac", "-f", "ipod"] },
    aiff: { label: "AIFF (no loss, Mac)", ext: "aiff", depth: true, codec: (br, d) => ["-c:a", d === 24 ? "pcm_s24be" : d === 32 ? "pcm_s32be" : "pcm_s16be"] },
    wv: { label: "WavPack (no loss)", ext: "wv", codec: () => ["-c:a", "wavpack"] },
    wma: { label: "WMA (Windows)", ext: "wma", lossy: true, maxBr: 320, rates: [44100, 48000, 32000, 22050, 16000, 11025, 8000], codec: (br) => ["-c:a", "wmav2", "-b:a", br] },
    ac3: { label: "AC3 (Dolby Digital)", ext: "ac3", lossy: true, rates: [48000, 44100, 32000], codec: (br) => ["-c:a", "ac3", "-b:a", br] },
    mp2: { label: "MP2", ext: "mp2", lossy: true, rates: [44100, 48000, 32000, 24000, 22050, 16000], codec: (br) => ["-c:a", "mp2", "-b:a", br] },
    m4r: { label: "M4R (iPhone ringtone, up to 40 s)", ext: "m4r", lossy: true, maxLen: 40, codec: (br) => ["-c:a", "aac", "-b:a", br, "-f", "ipod"] },
  };
  /* ffmpeg output arguments for a format. rate: the chosen sample rate (0 = keep); srcRate: the input's */
  function audioOut(fmt, { kbps = 192, depth = 16, rate = 0, srcRate = 0 } = {}) {
    const f = AUDIO_OUT[fmt];
    let ar = rate;
    if (f.rates) { const r = rate || srcRate; if (!f.rates.includes(r)) ar = f.rates[0]; }
    // MP2 below 32 kHz allows at most 160 kbps
    const lowRate = (ar || srcRate) && (ar || srcRate) < 32000;
    const br = Math.min(kbps, f.maxBr || 320, fmt === "mp2" && lowRate ? 160 : 999) + "k";
    const args = [...f.codec(br, depth)];
    if (ar) args.unshift("-ar", String(ar));
    return { args, ext: f.ext, maxLen: f.maxLen || 0 };
  }
  function fillAudioFormats(select, selected = "mp3") {
    select.innerHTML = Object.entries(AUDIO_OUT).map(([k, f]) => `<option value="${k}"${k === selected ? " selected" : ""}>${f.label}</option>`).join("");
  }

  /* Resolves true once the file is saved. In the desktop app a Save window opens,
     so that waits for the person to pick a place (false if they cancel). */
  function deliver(filename, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: MIME[ext(filename)] || "application/octet-stream" });
    // The phone app writes the file to the phone itself (mobile/app/app.js)
    if (window.myToolsApp) return window.myToolsApp.save(filename, blob);
    const desk = window.myToolsDesktop && window.myToolsDesktop.waitForDownload ? window.myToolsDesktop.waitForDownload(filename) : null;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    if (!desk) { toast("Downloaded " + filename); return Promise.resolve(true); }
    return desk.then(({ state }) => {
      if (state === "completed") { toast("Saved " + filename); return true; }
      if (state === "cancelled") toast("Save cancelled.");
      else toast("The file couldn't be saved. Try again, or pick another folder.", true);
      return false;
    });
  }

  const scripts = {};
  function loadScript(src) {
    return scripts[src] || (scripts[src] = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = res;
      s.onerror = () => { delete scripts[src]; rej(new Error("Couldn't load " + src)); };
      document.head.append(s);
    }));
  }

  async function zipAll(files, name) {
    // On a phone, separate files are easier to use than a zip
    if (window.myToolsApp) return window.myToolsApp.saveAll(files);
    try { await loadScript("vendor/jszip.min.js"); }
    catch (e) { toast("Couldn't prepare the zip. Check your connection, or download the files one by one.", true); return false; }
    const zip = new JSZip();
    const used = new Set();
    for (const f of files) {
      let n = f.name, i = 1;
      while (used.has(n)) n = stem(f.name) + " (" + i++ + ")." + ext(f.name);
      used.add(n);
      zip.file(n, f.blob);
    }
    let blob;
    try { blob = await zip.generateAsync({ type: "blob" }); }
    catch (e) { toast("Couldn't make the zip, probably too big for the browser's memory. Download the files one by one.", true); return false; }
    return deliver(name, blob);
  }

  /* After files are added: say so, and bring the file list into view if it's off screen */
  function announceAdded(before) {
    const q = $("#queue");
    if (!q) return;
    const n = q.querySelectorAll(".list > *, .grid > *").length - before;
    if (n <= 0) return;
    const t = $("#toast");
    // the page's own message (a skipped file, a problem) stays; otherwise confirm
    if (!window.myToolsApp && !(t && t.classList.contains("show"))) toast(`${n} file${n === 1 ? "" : "s"} added. Choose your settings, then press Convert.`);
    q.classList.remove("flash"); void q.offsetWidth; q.classList.add("flash");
    const r = q.getBoundingClientRect();
    if (r.top < 60 || r.top > innerHeight - 120) q.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
  /* Drop zone: click, keyboard, drag and drop, and paste all feed onFiles */
  function dropzone(zone, input, onFiles) {
    const feed = onFiles;
    onFiles = (files) => {
      const q = $("#queue"), before = q ? q.querySelectorAll(".list > *, .grid > *").length : 0;
      feed(files);
      setTimeout(() => announceAdded(before), 60);
    };
    zone.addEventListener("click", () => input.click());
    zone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
    input.addEventListener("change", () => { if (input.files.length) onFiles([...input.files]); input.value = ""; });
    let depth = 0;
    window.addEventListener("dragenter", (e) => { if ([...e.dataTransfer.types].includes("Files")) { depth++; zone.classList.add("over"); } });
    window.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; zone.classList.remove("over"); } });
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
      e.preventDefault(); depth = 0; zone.classList.remove("over");
      const files = [...(e.dataTransfer.files || [])];
      if (files.length) onFiles(files);
    });
    window.addEventListener("paste", (e) => {
      if (e.target.closest && e.target.closest("input, textarea")) return;
      const files = [...(e.clipboardData && e.clipboardData.files || [])];
      if (files.length) onFiles(files);
    });
  }

  /* ---------- ffmpeg.wasm (single-thread core, so it needs no special server headers) ---------- */
  let ffP = null, ffBusy = Promise.resolve(), coreURLs = null;
  async function fetchWithProgress(url, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Couldn't download " + url + " (" + res.status + ")");
    const total = +res.headers.get("content-length") || 0;
    if (!res.body || !total) return res.blob();
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress && onProgress(Math.min(1, got / total));
    }
    return new Blob(chunks);
  }
  /* The desktop app turns on SharedArrayBuffer and ships the multi-core engine: about twice as fast
     at H.264/H.265 video. Websites can't use it without special server headers. Audio codecs use one
     core anyway and the multi-core engine takes longer to start, so audio pages keep the single-core one.
     The multi-core engine crashes or freezes when encoders start more threads than it can handle, so
     each output gets at most 4 threads, a job that freezes is stopped, and a failed job is run again
     on the single-core engine. */
  let useMT = !!(window.myToolsDesktop && window.crossOriginIsolated && /\/video\.html$/.test(location.pathname));
  const MT_THREADS = String(Math.max(1, Math.min(4, navigator.hardwareConcurrency || 4)));
  const MT_STALL_MS = 60000;
  let userStopped = false;
  function guardMT(ff) {
    let last = Date.now();
    ff.on("log", () => { last = Date.now(); });
    const exec = ff.exec.bind(ff);
    ff.exec = (args, ...rest) => {
      args = [...args];
      // "-threads N" just before the output file limits that output's encoder threads
      const out = String(args[args.length - 1]);
      if (args.length > 2 && !out.startsWith("-") && args[args.length - 2] !== "-i") args.splice(args.length - 1, 0, "-threads", MT_THREADS);
      last = Date.now();
      const watch = setInterval(() => { if (Date.now() - last > MT_STALL_MS) { clearInterval(watch); ff.terminate(); } }, 2000);
      return exec(args, ...rest).finally(() => clearInterval(watch));
    };
    ff.multiCore = true;
    return ff;
  }
  async function loadMT(onLoadProgress) {
    await loadScript("vendor/ffmpeg/ffmpeg.js");
    const mt = new URL("vendor/ffmpeg-mt/", location.href).href;
    const ff = new FFmpegWASM.FFmpeg();
    try {
      await ff.load({ coreURL: mt + "ffmpeg-core.js", wasmURL: mt + "ffmpeg-core.wasm", workerURL: mt + "ffmpeg-core.worker.js" });
      onLoadProgress && onLoadProgress(1);
      return guardMT(ff);
    } catch (e) {
      console.warn("Multi-core engine failed to start; using the single-core one", e);
      useMT = false;
      try { ff.terminate(); } catch (_) {}
      return null;
    }
  }
  function getFFmpeg(onLoadProgress, allowMT = true) {
    if (ffP) return ffP;
    ffP = (async () => {
      if (useMT && allowMT) {
        const mtFF = await loadMT(onLoadProgress);
        if (mtFF) return mtFF;
      }
      await loadScript("vendor/ffmpeg/ffmpeg.js");
      const base = new URL("vendor/ffmpeg/", location.href).href;
      if (!coreURLs) {
        // The engine is stored in two halves: hosts such as Cloudflare Pages refuse files over 25 MiB
        const parts = ["ffmpeg-core.wasm.part1", "ffmpeg-core.wasm.part2"];
        const done = [0, 0];
        const blobs = await Promise.all(parts.map((name, i) => fetchWithProgress(base + name, (f) => { done[i] = f; onLoadProgress && onLoadProgress((done[0] + done[1]) / 2); })));
        coreURLs = { coreURL: base + "ffmpeg-core.js", wasmURL: URL.createObjectURL(new Blob(blobs, { type: "application/wasm" })) };
      }
      const ff = new FFmpegWASM.FFmpeg();
      await ff.load(coreURLs);
      return ff;
    })();
    ffP.catch(() => { ffP = null; });
    return ffP;
  }
  /* Stop whatever ffmpeg is doing. The next job loads a fresh copy (the download is kept).
     Pages call this for their Stop button; internal=true is the engine tidying up after a job. */
  function stopFFmpeg(internal) {
    if (internal !== true) userStopped = true;
    if (!ffP) return;
    const p = ffP;
    ffP = null;
    p.then((ff) => ff.terminate()).catch(() => {});
  }
  /* Run one ffmpeg job at a time. job(ff) does the writes, exec and reads.
     The engine leaks a little memory on every run and crashes after a few dozen, so each job
     gets a fresh copy; restarting takes about a third of a second because the download is kept. */
  function withFFmpeg(job, onLoadProgress) {
    const run = ffBusy.then(async () => {
      userStopped = false;
      try {
        const ff = await getFFmpeg(onLoadProgress);
        try { return await job(ff); }
        catch (e) {
          if (!ff.multiCore || userStopped) throw e;
          console.warn("Multi-core engine failed on this job; running it again on the single-core one", e);
          stopFFmpeg(true);
          return await job(await getFFmpeg(onLoadProgress, false));
        }
      } finally { stopFFmpeg(true); }
    });
    ffBusy = run.catch(() => {});
    return run;
  }
  /* Read stream info from ffmpeg's banner: duration, and each stream's kind and codec */
  async function probe(ff, inName) {
    const lines = [];
    const onLog = ({ message }) => lines.push(message);
    ff.on("log", onLog);
    try { await ff.exec(["-hide_banner", "-i", inName]); } catch (e) { /* ffmpeg exits non-zero with no output file */ }
    ff.off("log", onLog);
    const text = lines.join("\n");
    const d = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const streams = [];
    for (const m of text.matchAll(/Stream #\d+:(\d+)[^:]*:\s*(Video|Audio|Subtitle|Data|Attachment):\s*([a-z0-9_]+)([^\n]*)/gi)) {
      const info = { index: +m[1], kind: m[2].toLowerCase(), codec: m[3].toLowerCase(), rest: m[4] };
      const wh = m[4].match(/\b(\d{2,5})x(\d{2,5})\b/);
      if (wh) { info.width = +wh[1]; info.height = +wh[2]; }
      if (/attached pic/.test(m[4])) info.cover = true;
      const hz = m[4].match(/\b(\d{4,6}) Hz\b/);
      if (hz) info.rate = +hz[1];
      streams.push(info);
    }
    return { duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, streams, text };
  }
  /* Run ffmpeg and report progress (0..1) from its time= output, which is steadier than the built-in event */
  async function execWithProgress(ff, args, duration, onProgress) {
    const onLog = ({ message }) => {
      const m = message.match(/time=\s*(-?\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (m && duration > 0) onProgress(Math.max(0, Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / duration)));
    };
    const tail = [];
    const keep = ({ message }) => { tail.push(message); if (tail.length > 30) tail.shift(); };
    ff.on("log", onLog);
    ff.on("log", keep);
    let code;
    try { code = await ff.exec(args); }
    finally { ff.off("log", onLog); ff.off("log", keep); }
    if (code !== 0) {
      const err = new Error("ffmpeg failed");
      err.log = tail.join("\n");
      throw err;
    }
  }
  async function safeDelete(ff, name) { try { await ff.deleteFile(name); } catch (e) { /* not there */ } }
  /* Let ffmpeg read a File straight from disk instead of copying it into memory first */
  let mountN = 0;
  async function mountInput(ff, file) {
    const dir = "/in" + ++mountN;
    await ff.createDir(dir);
    try {
      await ff.mount("WORKERFS", { files: [file] }, dir);
      return { path: dir + "/" + file.name, release: async () => { try { await ff.unmount(dir); await ff.deleteDir(dir); } catch (e) { /* already gone */ } } };
    } catch (e) {
      const path = dir + "/input." + (ext(file.name) || "bin");
      await ff.writeFile(path, new Uint8Array(await file.arrayBuffer()));
      return { path, release: async () => { await safeDelete(ff, path); try { await ff.deleteDir(dir); } catch (e2) { /* fine */ } } };
    }
  }

  /* Theme: dark (the morishan.com look) unless this device chose light */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  const currentTheme = () => (store.get("bp-theme") === "light" ? "light" : "dark");
  function applyTheme(t) {
    if (t === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t === "light" ? "#f2ede6" : "#000000";
    const btn = $("#themeBtn");
    if (btn) {
      const label = t === "light" ? "Light theme (switch to dark)" : "Dark theme (switch to light)";
      btn.setAttribute("aria-label", label);
      btn.title = label;
      btn.querySelector("use").setAttribute("href", "#k-theme-" + t);
    }
    document.dispatchEvent(new CustomEvent("themechange"));
  }
  function themeButton() {
    const top = $(".top");
    if (!top || $("#themeBtn")) return;
    const icons = document.createElement("div");
    icons.innerHTML = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
      <symbol id="k-theme-light" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></symbol>
      <symbol id="k-theme-dark" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></symbol></svg>`;
    document.body.prepend(icons.firstElementChild);
    const btn = document.createElement("button");
    btn.className = "btn small icon";
    btn.id = "themeBtn";
    btn.type = "button";
    btn.innerHTML = '<svg class="i"><use href="#k-theme-dark"/></svg>';
    if (!$(".spacer", top)) { const sp = document.createElement("span"); sp.className = "spacer"; top.append(sp); }
    top.append(btn);
    btn.addEventListener("click", () => {
      const next = currentTheme() === "light" ? "dark" : "light";
      store.set("bp-theme", next);
      applyTheme(next);
      toast(next === "light" ? "Light theme" : "Dark theme");
    });
  }
  themeButton();
  applyTheme(currentTheme());

  /* ---------- look: brand mark, footer, pills, More options, samples ---------- */
  const MARK = '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16"/><path d="M9.6 21.6V10.8l6.4 7.4 6.4-7.4v10.8"/></svg>';
  const TOOLS = [["pdf.html", "PDF editor"], ["pdf-to-word.html", "PDF to Word"], ["video.html", "Video converter"], ["audio-editor.html", "Audio editor"], ["audio-converter.html", "Audio converter"], ["image.html", "Image converter"]];
  // The footer on every page: the brand, every tool, and the maker
  function footer() {
    const f = $(".foot");
    if (!f || f.classList.contains("full")) return;
    const here = location.pathname.split("/").pop() || "index.html";
    f.classList.add("full");
    f.innerHTML = `<div class="foot-in">
      <div class="foot-brand"><a class="home" href="./">${MARK}<span>My Tools</span></a><p>Free file tools that run on your own device. Nothing you open is uploaded.</p></div>
      <nav class="foot-links" aria-label="All tools">${TOOLS.map(([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>
      <div class="foot-meta"><span>Files stay on your device. <a href="privacy.html">Privacy</a> · <a href="support.html">Support</a></span><a href="https://morishan.com" target="_blank" rel="noopener">Made by <b>morishan</b> ↗</a></div>
    </div>`;
  }
  footer();

  /* A <select> shown as a row of pills. The select stays the source of truth: the page reads and sets it
     as before, and the pills follow it (also when options are added or removed later). */
  function pills(select, { hint = true } = {}) {
    const field = select.closest(".field") || select.parentNode;
    const label = field.querySelector(":scope > label, :scope > .label");
    const set = document.createElement("div");
    set.className = "pillset";
    set.setAttribute("role", "radiogroup");
    if (label) { label.id ||= select.id + "Label"; set.setAttribute("aria-labelledby", label.id); label.removeAttribute("for"); }
    const tip = hint ? Object.assign(document.createElement("small"), { className: "pill-hint" }) : null;
    select.after(set);
    if (tip) set.after(tip);
    select.classList.add("pill-src");
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    // "MP3 (plays everywhere)" → pill "MP3", hint "plays everywhere"
    const split = (t) => { const m = t.match(/^(.*?)\s*\((.*)\)\s*$/); return m ? [m[1], m[2]] : [t, ""]; };
    const pill = (o) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pill";
      b.setAttribute("role", "radio");
      b.dataset.value = o.value;
      b.textContent = split(o.textContent)[0];
      b.title = o.textContent;
      return b;
    };
    function build() {
      set.replaceChildren();
      let loose = null;
      for (const c of select.children) {
        if (c.tagName === "OPTGROUP") {
          const g = document.createElement("div");
          g.className = "pill-group";
          g.innerHTML = `<span class="pill-glabel"></span><div class="pills"></div>`;
          g.firstChild.textContent = c.label;
          for (const o of c.children) g.lastChild.append(pill(o));
          set.append(g);
        } else {
          if (!loose) { loose = document.createElement("div"); loose.className = "pills"; set.append(loose); }
          loose.append(pill(c));
        }
      }
      sync();
    }
    function sync() {
      const all = [...set.querySelectorAll(".pill")];
      for (const b of all) {
        const on = b.dataset.value === select.value;
        b.setAttribute("aria-checked", on);
        b.tabIndex = on ? 0 : -1;
      }
      if (tip) tip.textContent = split((select.selectedOptions[0] || {}).textContent || "")[1];
    }
    const choose = (b) => {
      if (select.value !== b.dataset.value) { select.value = b.dataset.value; select.dispatchEvent(new Event("change", { bubbles: true })); }
      sync();
    };
    set.addEventListener("click", (e) => { const b = e.target.closest(".pill"); if (b) choose(b); });
    set.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const all = [...set.querySelectorAll(".pill")], i = all.indexOf(document.activeElement);
      const b = all[(i + step + all.length) % all.length];
      choose(b); b.focus();
    });
    select.addEventListener("change", sync);
    new MutationObserver(build).observe(select, { childList: true, subtree: true });
    build();
    return { sync };
  }

  /* "More options": shows how many of the folded settings differ from their defaults */
  function moreOptions(details) {
    const out = details.querySelector(".changed");
    const isDefault = (el) => {
      if (el.type === "checkbox" || el.type === "radio") return el.checked === el.defaultChecked;
      if (el.tagName === "SELECT") { const d = [...el.options].findIndex((o) => o.defaultSelected); return el.selectedIndex === Math.max(0, d); }
      return el.value === el.defaultValue;
    };
    function count() {
      const n = [...details.querySelectorAll("select, input")].filter((el) => !el.closest("[hidden]") && !isDefault(el)).length;
      if (out) out.textContent = n ? `· ${n} changed` : "";
    }
    document.addEventListener("change", count);
    document.addEventListener("input", count);
    count();
    return { count };
  }

  /* "Try a sample": fetches a small file from samples/ and hands it to the page like a picked file
     (onFiles: the page's file input, or a function taking a list of files) */
  function trySample(btn, url, name, type, onFiles) {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const r = await fetch(url);
        if (!r.ok && r.status) throw new Error(r.status); // the iPhone app answers sound files with no status at all
        const file = new File([await r.blob()], name, { type });
        // a file input: hand it the file as if it had been picked, so the page's own code runs
        if (onFiles instanceof HTMLInputElement) {
          const dt = new DataTransfer();
          dt.items.add(file);
          onFiles.files = dt.files;
          onFiles.dispatchEvent(new Event("change", { bubbles: true }));
        } else onFiles([file]);
      } catch (err) { toast("Couldn't load the sample. Check your connection.", true); }
      btn.disabled = false;
    });
  }

  /* Glass icons lean toward the mouse while it is over their card or drop zone */
  if (matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const host of document.querySelectorAll("a.tool, .drop")) {
      const ic = host.querySelector(".glass-ic");
      if (!ic) continue;
      host.addEventListener("pointermove", (e) => {
        const r = ic.getBoundingClientRect();
        const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 160));
        const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 160));
        ic.style.setProperty("--ry", (dx * 22).toFixed(1) + "deg");
        ic.style.setProperty("--rx", (-dy * 18).toFixed(1) + "deg");
      });
      host.addEventListener("pointerleave", () => { ic.style.removeProperty("--rx"); ic.style.removeProperty("--ry"); });
    }
  }

  /* Cards and panels ease in when the page opens */
  document.querySelectorAll("[data-rise]").forEach((el, i) => { el.classList.add("rise"); el.style.setProperty("--i", el.dataset.rise || i); });

  /* Offline support and install */
  if ("serviceWorker" in navigator && !window.myToolsApp && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  window.Kit = { MARK, pills, moreOptions, trySample, $, toast, fmtBytes, fmtTime, parseTime, stem, ext, MIME, deliver, loadScript, zipAll, dropzone, getFFmpeg, stopFFmpeg, withFFmpeg, probe, execWithProgress, safeDelete, mountInput, store, AUDIO_IN, audioAccept, isAudioFile, AUDIO_OUT, audioOut, fillAudioFormats };
})();
