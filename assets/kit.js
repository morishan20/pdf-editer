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

  function deliver(filename, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: MIME[ext(filename)] || "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast("Downloaded " + filename);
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
    try { await loadScript("vendor/jszip.min.js"); }
    catch (e) { toast("Couldn't prepare the zip. Check your connection, or download the files one by one.", true); return; }
    const zip = new JSZip();
    const used = new Set();
    for (const f of files) {
      let n = f.name, i = 1;
      while (used.has(n)) n = stem(f.name) + " (" + i++ + ")." + ext(f.name);
      used.add(n);
      zip.file(n, f.blob);
    }
    try { deliver(name, await zip.generateAsync({ type: "blob" })); }
    catch (e) { toast("Couldn't make the zip, probably too big for the browser's memory. Download the files one by one.", true); }
  }

  /* Drop zone: click, keyboard, drag and drop, and paste all feed onFiles */
  function dropzone(zone, input, onFiles) {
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
  function getFFmpeg(onLoadProgress) {
    if (ffP) return ffP;
    ffP = (async () => {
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
  /* Stop whatever ffmpeg is doing. The next job loads a fresh copy (the download is kept). */
  function stopFFmpeg() {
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
      try { return await job(await getFFmpeg(onLoadProgress)); }
      finally { stopFFmpeg(); }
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

  /* Offline support and install */
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  window.Kit = { $, toast, fmtBytes, fmtTime, parseTime, stem, ext, MIME, deliver, loadScript, zipAll, dropzone, getFFmpeg, stopFFmpeg, withFFmpeg, probe, execWithProgress, safeDelete, mountInput, store, AUDIO_IN, audioAccept, isAudioFile, AUDIO_OUT, audioOut, fillAudioFormats };
})();
