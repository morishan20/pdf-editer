/* The phone app's own behaviour, on top of the website's tools: theme, saving and sharing files,
   the back button, and the few places where the app lays a tool out differently.
   Loaded first on every page. Outside the app (a browser, the tests) saving falls back to a download. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;
  const tool = document.currentScript.dataset.tool;
  if (tool) root.dataset.app = tool; // not "data-tool": the PDF editor uses that for its buttons

  const cap = window.capacitorExports;
  const native = !!(cap && cap.Capacitor.isNativePlatform());
  const android = native && cap.Capacitor.getPlatform() === "android";
  const plugin = (name) => cap.registerPlugin(name);
  const Files = native && plugin("Filesystem"), Share = native && plugin("Share"), App = native && plugin("App"), Bars = native && plugin("SystemBars");

  const ICON = {
    share: '<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>', bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    pages: '<rect x="4" y="7" width="12" height="14" rx="1"/><path d="M8 7V3h12v14h-4"/>', open: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  };
  const icon = (k) => `<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const size = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + " MB");
  const extOf = (name) => (name.match(/\.([^.]+)$/) || [, ""])[1].toLowerCase();

  /* ---------- theme: follows the phone unless one is chosen ---------- */
  // The tools read "bp-theme" (light or dark), so keep it equal to what the app shows
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage is off */ } } };
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");
  const look = () => store.get("app-look") || "auto";
  const isDark = () => (look() === "auto" ? darkQuery.matches : look() === "dark");
  function applyLook() {
    const t = isDark() ? "dark" : "light";
    store.set("bp-theme", t);
    if (t === "light") root.dataset.theme = "light"; else delete root.dataset.theme;
    document.dispatchEvent(new CustomEvent("themechange"));
    statusBar();
  }
  // Light clock and battery icons over dark colours, dark ones over light colours
  function statusBar() {
    if (!Bars) return;
    const flood = tool && document.body && !document.body.classList.contains("has-files");
    const lightText = flood ? ["pdf", "video", "image"].includes(tool) : isDark();
    Bars.setStyle({ style: lightText ? "DARK" : "LIGHT" }).catch(() => {});
  }
  darkQuery.addEventListener("change", applyLook);
  applyLook();

  /* ---------- bottom sheets ---------- */
  function sheet(html, cls = "") {
    const d = make("dialog", { className: "m-sheet " + cls, innerHTML: html });
    document.body.append(d);
    d.addEventListener("close", () => d.remove());
    d.showModal();
    return d;
  }
  document.addEventListener("click", (e) => {
    const d = e.target.closest("dialog");
    if (!d) return;
    // A tap on the dimmed area behind a sheet lands on the dialog itself, outside its box
    const r = d.getBoundingClientRect();
    if (e.target === d && e.detail && e.clientY < r.top && !d.classList.contains("busy-saving")) d.close("cancel");
    if (e.target.closest("[data-close]") && d.classList.contains("m-sheet")) d.close();
  });
  function ask(title, text, yes) {
    return new Promise((done) => {
      const d = sheet(`<h2></h2><p></p><button class="m-btn" type="button" id="mYes"></button><button class="m-btn soft" type="button" data-close>Cancel</button>`);
      $("h2", d).textContent = title; $("p", d).textContent = text; $("#mYes", d).textContent = yes;
      $("#mYes", d).onclick = () => d.close("yes");
      d.addEventListener("close", () => done(d.returnValue === "yes"));
    });
  }

  /* ---------- saving ----------
     Files go in the phone's own storage: Documents/My Tools on Android, and the app's folder in Files on iPhone. */
  const FOLDER = android ? "My Tools" : "";
  const at = (name) => ({ directory: "DOCUMENTS", path: FOLDER ? FOLDER + "/" + name : name });
  async function listSaved() {
    if (!native) return [];
    try {
      const { files } = await Files.readdir({ directory: "DOCUMENTS", path: FOLDER });
      return files.filter((f) => f.type === "file" && !f.name.startsWith(".")).sort((a, b) => b.mtime - a.mtime);
    } catch (e) { return []; } // nothing saved yet, so no folder
  }
  const base64 = (blob) => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1));
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
  const CHUNK = 3 * 1024 * 1024; // a multiple of 3, so the pieces join up as valid base64
  async function write(name, blob, taken, onProgress) {
    const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "") || "file";
    const e = extOf(clean), stem = e ? clean.slice(0, -e.length - 1) : clean;
    let final = clean;
    for (let i = 2; taken.has(final.toLowerCase()); i++) final = `${stem} (${i})${e ? "." + e : ""}`;
    taken.add(final.toLowerCase());
    const target = at(final);
    try {
      const { uri } = await Files.writeFile({ ...target, data: await base64(blob.slice(0, CHUNK)), recursive: true });
      for (let p = CHUNK; p < blob.size; p += CHUNK) {
        onProgress(p / blob.size);
        await Files.appendFile({ ...target, data: await base64(blob.slice(p, p + CHUNK)) });
      }
      return { name: final, uri };
    } catch (err) {
      await Files.deleteFile(target).catch(() => {}); // don't leave half a file behind
      throw err;
    }
  }
  async function share(uris) {
    try { await Share.share({ files: uris }); }
    catch (e) { if (!/cancel/i.test(String(e && e.message))) toast("Couldn't open sharing. Your files are still in Saved."); }
  }
  function toast(msg) {
    const t = $("#toast") || document.body.appendChild(make("div", { id: "toast", className: "toast" }));
    t.textContent = msg; t.classList.add("show");
    setTimeout(() => t.classList.remove("show"), 3200);
  }
  function download(name, blob) {
    const a = make("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  const savedText = android ? "In the My Tools folder, inside Documents." : "In the My Tools folder in the Files app.";
  /* files: [{ name, blob }]. Resolves true once every one is on the phone. */
  async function saveAll(files) {
    if (!native) { files.forEach((f) => download(f.name, f.blob)); return true; }
    const d = sheet('<h2>Saving…</h2><div class="m-prog"><i></i></div>', "busy-saving");
    const stay = (e) => e.preventDefault();
    d.addEventListener("cancel", stay);
    const done = [];
    let failed = null;
    try {
      const taken = new Set((await listSaved()).map((f) => f.name.toLowerCase()));
      for (const [i, f] of files.entries()) {
        const show = (p) => { $(".m-prog i", d).style.width = ((i + p) / files.length) * 100 + "%"; };
        done.push(await write(f.name, f.blob, taken, show));
        show(1);
      }
    } catch (e) { console.error("save failed", e); failed = e; }
    d.removeEventListener("cancel", stay);
    d.classList.remove("busy-saving");
    if (failed) {
      d.innerHTML = '<h2>Not saved</h2><p></p><button class="m-btn soft" type="button" data-close>OK</button>';
      $("p", d).textContent = (done.length ? `${done.length} of ${files.length} files were saved. ` : "") + "Check that your phone has free space and that My Tools may use storage, then try again.";
      return false;
    }
    d.innerHTML = `<p class="m-hero">Saved.</p><p class="m-name"></p><p class="m-small">${savedText}</p><button class="m-btn" type="button" id="mShare">Share</button><button class="m-btn soft" type="button" data-close>Done</button>`;
    $(".m-name", d).textContent = done.length === 1 ? done[0].name : done.length + " files";
    $("#mShare", d).onclick = () => share(done.map((f) => f.uri));
    return true;
  }
  // The hook the tools look for when they have a file to hand over (assets/kit.js and pdf.html)
  window.myToolsApp = { save: (name, blob) => saveAll([{ name, blob }]), saveAll };

  /* ---------- going back ---------- */
  // Phones don't show the web's "leave this page?" question reliably, so ask the page and show our own.
  // This listener runs before the page's; once the person has agreed to leave, it silences theirs.
  let leaving = false;
  window.addEventListener("beforeunload", (e) => { if (leaving) e.stopImmediatePropagation(); });
  const hasUnsaved = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  async function goHome() {
    if (hasUnsaved() && !(await ask("Leave without saving?", "Your changes will be lost.", "Leave"))) return;
    leaving = true;
    location.href = "index.html";
  }
  function back() {
    const d = $$("dialog[open]").pop();
    if (d) { if (!d.classList.contains("busy-saving")) d.close("cancel"); return; }
    const menu = $("#toolsMenu:not([hidden])");
    if (menu) { $("#toolsBtn").click(); return; }
    if (document.body.classList.contains("pages-open")) { document.body.classList.remove("pages-open"); return; }
    if (document.body.classList.contains("m-home")) App.exitApp(); else goHome();
  }
  if (native) App.addListener("backButton", back);
  document.addEventListener("click", (e) => { const a = e.target.closest("a[data-back]"); if (a) { e.preventDefault(); goHome(); } });

  /* ---------- pages ---------- */
  const watch = (el, opts, fn) => { if (el) new MutationObserver(fn).observe(el, opts); };
  const setBody = (cls, on) => { if (document.body.classList.contains(cls) !== on) { document.body.classList.toggle(cls, on); if (cls === "has-files") { statusBar(); if (on) scrollTo(0, 0); } } };

  function home() {
    const set = $("#settings");
    const mark = () => $$("[data-look]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.look === look()));
    $("#settingsBtn").onclick = () => { mark(); set.showModal(); };
    $$("[data-look]").forEach((b) => { b.onclick = () => { store.set("app-look", b.dataset.look); applyLook(); mark(); }; });
    $(".m-lic", set).addEventListener("toggle", async () => { const p = $("#licText"); if (!p.textContent) p.textContent = (await Promise.all(["LICENSES.md", "LICENSE-texts.txt"].map(async (f) => (await fetch("vendor/" + f)).text()))).join("\n\n"); });
  }

  const KIND = { pdf: "pdf", docx: "word", mp4: "video", webm: "video", mov: "video", mkv: "video", avi: "video", gif: "video", jpg: "image", png: "image", webp: "image", avif: "image", zip: "image" };
  async function saved() {
    const box = $("#files");
    async function draw() {
      const files = await listSaved();
      $("#none").hidden = files.length > 0;
      box.replaceChildren(...files.map((f) => {
        const row = make("div", { className: "m-file" });
        row.innerHTML = `<span class="m-ext"></span><button type="button" class="m-open"><b></b><small></small></button><button type="button" class="m-ib" aria-label="Delete">${icon("bin")}</button>`;
        $(".m-ext", row).textContent = extOf(f.name).slice(0, 4);
        $(".m-ext", row).dataset.kind = KIND[extOf(f.name)] || "editor";
        $("b", row).textContent = f.name;
        $("small", row).textContent = `${size(f.size)}, ${new Date(f.mtime).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
        const open = $(".m-open", row);
        open.setAttribute("aria-label", "Share " + f.name);
        open.onclick = () => share([f.uri]);
        $(".m-ib", row).onclick = async () => {
          if (!(await ask("Delete this file?", f.name, "Delete"))) return;
          await Files.deleteFile(at(f.name)).catch(() => toast("Couldn't delete that file."));
          draw();
        };
        return row;
      }));
    }
    draw();
  }

  /* Video, audio and image converters, PDF to Word: one list, one button */
  function queuePage() {
    const main = $("main"), noun = main.dataset.noun, bar = $("#mBar");
    const go = $("#go"), stop = $("#stop"), zip = $("#zip"), clear = $("#clear");
    const list = $("#list") || $("#grid"), joinBox = $("#joinBox");
    const save = make("button", { type: "button", className: "btn primary", id: "mSave" });
    $$("svg", go).forEach((s) => s.remove());
    bar.append(save, go, ...(stop ? [stop] : []));
    clear.textContent = "Clear";
    $("#mActs").prepend(clear);
    $("#mAdd").onclick = () => $("#file").click();
    $("#mAlt").append($("#sampleBtn"));
    // A converted file shows its own Save button; the big button saves whatever is ready
    const ready = () => $$('[data-act="dl"]:not([hidden])', joinBox && $('[data-act="dl"]:not([hidden])', joinBox) ? joinBox : list);
    save.onclick = () => { const r = ready(); if (r.length === 1) r[0].click(); else zip.click(); };
    function sync() {
      const n = list.children.length;
      setBody("has-files", n > 0);
      const running = go.hidden || $("#queueBar").classList.contains("busy") || (go.disabled && !!$(".working", list));
      const joined = !!(joinBox && $('[data-act="dl"]:not([hidden])', joinBox));
      const r = ready();
      const all = n > 0 && !running && (joined || r.length === n);
      setBody("all-done", all);
      if (save.hidden === all) save.hidden = !all; // only on a change, or watching the bar would never settle
      const text = r.length > 1 ? "Save all" : "Save";
      if (save.textContent !== text) save.textContent = text;
      const join = $("#joinAll");
      const label = join && join.checked ? "Join into one file" : all ? "Convert again" : n === 1 ? "Convert" : `Convert ${n} ${noun}s`;
      if (go.textContent.trim() !== label) go.textContent = label;
      $$(".item", main).forEach((el) => { const e = extOf(($(".name", el) || el).textContent.trim()).slice(0, 4); if (el.dataset.ext !== e) el.dataset.ext = e; });
    }
    for (const el of [list, joinBox, bar]) watch(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "disabled"] }, sync);
    document.addEventListener("change", () => setTimeout(sync));
    sync();
  }

  function audioEditor() {
    const main = $("main"), editor = $("#editor"), choose = $("#mChoose");
    $("#mAlt").append($("#recEmpty"), $("#sampleBtn"));
    $("#mActs").append($("#recBtn"), $("#openBtn"));
    $("#openBtn").classList.add("m-ib"); $("#openBtn").innerHTML = icon("open"); $("#openBtn").setAttribute("aria-label", "Open another file");
    // Time and playback on one line, the overview and zoom on the next
    const tb = $('.tb[aria-label="Playback and view"]');
    const play = make("div", { className: "m-play" }, make("div", { className: "m-time" }, $("#now"), $("#selLen")), ...["undoBtn", "redoBtn", "stopBtn", "loopBtn", "playBtn"].map((id) => $("#" + id)));
    const zoom = make("div", { className: "m-zoom" }, $("#overWrap"), ...["zoomOut", "zoomIn", "zoomSel", "zoomFit"].map((id) => $("#" + id)));
    $("#waveWrap").after(zoom, play);
    tb.remove();
    const tabs = make("div", { className: "m-tabs", role: "tablist" });
    const show = (t) => {
      document.body.dataset.tab = t;
      $$("button", tabs).forEach((b) => b.setAttribute("aria-selected", b.dataset.t === t));
      window.dispatchEvent(new Event("resize")); // track lanes are drawn to fit once they show
    };
    for (const t of ["Edit", "Split", "Tracks", "Save"]) {
      const b = make("button", { type: "button", role: "tab", textContent: t });
      b.dataset.t = t.toLowerCase();
      b.onclick = () => show(b.dataset.t);
      tabs.append(b);
    }
    play.after(tabs);
    $(".tracks-bar").after($("#tracks"));
    editor.append($("#exportCard"));
    $(".times").append($("#hint"));
    const sync = () => {
      setBody("has-files", !editor.hidden);
      if (!$("#fname").textContent) return;
      $("#mTitle").textContent = $("#fname").textContent;
    };
    const loading = $("#loading"), label = choose.textContent;
    const busy = () => { choose.disabled = !loading.hidden; choose.textContent = loading.hidden ? label : "Opening…"; };
    watch(editor, { attributes: true, attributeFilter: ["hidden"] }, sync);
    watch($("#fname"), { childList: true, characterData: true, subtree: true }, sync);
    watch(loading, { attributes: true, attributeFilter: ["hidden"] }, busy);
    show("edit"); sync(); busy();
  }

  function pdfEditor() {
    const top = $(".topbar"), tools = $(".tools");
    const backLink = $(".hub-link");
    backLink.href = "index.html"; backLink.dataset.back = ""; backLink.className = "m-ib";
    $(".hub-back", top).remove();
    $("#undoBtn").after($("#redoBtn"));
    $(".top-actions").prepend($("#undoBtn"), $("#redoBtn"));
    $("#toolsBtn").innerHTML = '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';
    $("#toolsBtn").setAttribute("aria-label", "More tools");
    const another = make("button", { type: "button", innerHTML: icon("open") + "<span>Open another file</span>" });
    another.setAttribute("role", "menuitem");
    another.onclick = () => { $("#toolsBtn").click(); $("#openBtn").click(); };
    $("#toolsMenu").prepend(another);
    $('#toolsMenu [data-task="help"]').remove(); // keyboard shortcuts
    $$("#toolsMenu small").forEach((s) => { if (/^(Ctrl\+F|C)$/.test(s.textContent)) s.remove(); });
    // Bottom dock: Pages first, then the tools; what the chosen tool can change sits just above it
    const pages = make("button", { type: "button", className: "tool", innerHTML: icon("pages") + '<span class="t-label">Pages</span>' });
    pages.onclick = () => {
      document.body.classList.toggle("pages-open");
      pages.setAttribute("aria-pressed", document.body.classList.contains("pages-open"));
      window.dispatchEvent(new Event("resize"));
    };
    tools.prepend(pages);
    $(".app").append($("#hint"), $(".toolbar"));
    tools.addEventListener("click", (e) => { if (e.target.closest(".tool[data-tool]")) { document.body.classList.remove("pages-open"); pages.setAttribute("aria-pressed", "false"); } });
    const alt = $("#mAlt");
    for (const [id, text] of [["emptyImages", "From photos"], ["emptyWord", "From Word"], ["emptyBlank", "Blank page"], ["emptySample", "Try a sample"]]) { const b = $("#" + id); b.className = ""; b.textContent = text; alt.append(b); }
    const sync = () => { setBody("has-files", $("#empty").hidden); setBody("has-sel", !$("#delBtn").disabled); };
    watch($("#empty"), { attributes: true }, sync);
    watch($("#delBtn"), { attributes: true }, sync);
    sync();
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (document.body.classList.contains("m-home")) home();
    else if (document.body.classList.contains("m-saved")) saved();
    else {
      const choose = $("#mChoose");
      choose.addEventListener("click", () => $("#" + choose.dataset.input).click());
      if ($("#queueBar")) queuePage();
      else if (tool === "editor") audioEditor();
      else if (tool === "pdf") pdfEditor();
    }
    statusBar();
    // Android puts its own clock colour back when the launch screen fades, so set ours again after it
    if (android) for (const ms of [400, 1200, 2500]) setTimeout(statusBar, ms);
  });
})();
