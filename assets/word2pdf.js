/* Word (.docx) to PDF, entirely in the browser.
   docx-preview lays the document out as pages, html2canvas turns each page into a picture, and pdf-lib
   writes the PDF with an invisible text layer on top, so the text can still be selected and searched.
   Used by word.html and the PDF editor. */
(function () {
  const here = (document.currentScript && document.currentScript.src) || location.href;
  const root = new URL("../", here).href;
  const PX = 72 / 96;                // CSS pixels to PDF points
  const MAX_SIDE = 8000;             // keep each page picture within what phones can draw
  const scripts = {};
  function load(src) {
    return scripts[src] || (scripts[src] = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = root + src;
      s.onload = res;
      s.onerror = () => { delete scripts[src]; rej(new Error("Couldn't load " + src + ". Check your connection.")); };
      document.head.append(s);
    }));
  }
  async function ready() {
    if (!window.JSZip) await load("vendor/jszip.min.js");
    if (!window.docx) await load("vendor/docx-preview.min.js");
    if (!window.html2canvas) await load("vendor/html2canvas.min.js");
    if (!window.PDFLib) await load("vendor/pdf-lib.min.js");
    addFonts();
  }

  /* Carlito and Caladea have the same letter widths as Calibri and Cambria, so lines and pages break
     where Word breaks them on devices without those fonts. Real Calibri/Cambria win where installed. */
  let fontsAdded = false;
  function addFonts() {
    if (fontsAdded) return;
    fontsAdded = true;
    const latin = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
    const ext = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
    let css = "";
    for (const [name, file] of [["Calibri", "carlito"], ["Carlito", "carlito"], ["Cambria", "caladea"], ["Caladea", "caladea"]]) {
      for (const [w, st] of [[400, "normal"], [700, "normal"], [400, "italic"], [700, "italic"]]) {
        for (const [sub, range] of [["latin", latin], ["latin-ext", ext]]) {
          const local = name === "Calibri" || name === "Cambria" ? `local("${name}"),` : "";
          css += `@font-face{font-family:"${name}";font-style:${st};font-weight:${w};font-display:block;unicode-range:${range};src:${local}url("${root}vendor/fonts/word/${file}-${sub}-${w}-${st}.woff2") format("woff2")}`;
        }
      }
    }
    const s = document.createElement("style");
    s.textContent = css;
    document.head.append(s);
  }

  /* Word draws bullets with private characters of the Symbol and Wingdings fonts, which browsers can't show.
     Swap them for ordinary characters before the document is laid out. */
  const BULLETS = { "\uf0b7": "\u2022", "\uf0a7": "\u25aa", "\uf076": "\u2756", "\uf0d8": "\u27a2", "\uf0fc": "\u2713", "\uf0a8": "\u25a1", "\uf06e": "\u25a0", "\uf0e8": "\u2794", "\uf06f": "\u25a1", "\uf071": "\u25a1", "\uf0a6": "\u25aa", "\uf09f": "\u2022" };
  async function fixBullets(buf) {
    try {
      const zip = await JSZip.loadAsync(buf);
      const f = zip.file("word/numbering.xml");
      if (!f) return buf;
      let x = await f.async("string");
      const before = x;
      x = x.replace(/w:lvlText w:val="([^"]*)"/g, (m, v) => 'w:lvlText w:val="' + [...v].map((c) => BULLETS[c] || (c >= "\uf000" && c <= "\uf0ff" ? "\u2022" : c)).join("") + '"');
      x = x.replace(/w:(ascii|hAnsi|cs|eastAsia)="(Symbol|Wingdings[^"]*)"/g, 'w:$1="Arial"');
      if (x === before) return buf;
      zip.file("word/numbering.xml", x);
      return await zip.generateAsync({ type: "arraybuffer" });
    } catch (e) { return buf; }
  }
  const isZip = (b) => { const u = new Uint8Array(b, 0, 4); return u[0] === 0x50 && u[1] === 0x4b && u[2] === 3 && u[3] === 4; };
  const isOldDoc = (b) => { const u = new Uint8Array(b, 0, 8); return u[0] === 0xd0 && u[1] === 0xcf && u[2] === 0x11 && u[3] === 0xe0; };
  const ptToPx = (v) => (v || "").endsWith("pt") ? parseFloat(v) / PX : parseFloat(v) || 0;

  /* The words of a page as lines: [{ str, x, y, w, h }] in CSS pixels from the page's top-left */
  function textLines(section) {
    const base = section.getBoundingClientRect(), out = [];
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node; (node = walker.nextNode());) {
      const text = node.data;
      if (!text.trim()) continue;
      let line = null;
      for (const m of text.matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const r = range.getClientRects()[0];
        if (!r || !r.width) continue;
        const top = r.top - base.top, left = r.left - base.left;
        if (line && Math.abs(top - line.y) < 2 && left >= line.x) {
          line.str += " " + m[0];
          line.w = left + r.width - line.x;
        } else {
          if (line) out.push(line);
          line = { str: m[0], x: left, y: top, w: r.width, h: r.height };
        }
      }
      if (line) out.push(line);
    }
    return out;
  }

  /* Places a long page may be cut without slicing through a line: the bottoms of paragraphs, rows and pictures */
  function cutPoints(section) {
    const base = section.getBoundingClientRect().top, ys = new Set();
    for (const el of section.querySelectorAll("p, li, tr, img, h1, h2, h3, h4, h5, h6, table, svg")) {
      const r = el.getBoundingClientRect();
      if (r.height) ys.add(Math.round(r.bottom - base));
    }
    return [...ys].sort((a, b) => a - b);
  }

  async function snap(section, y0, y1, scale) {
    const r = section.getBoundingClientRect();
    return html2canvas(section, {
      scale, backgroundColor: "#ffffff", logging: false, useCORS: true,
      x: r.left + scrollX, y: r.top + scrollY + y0, width: r.width, height: y1 - y0,
      windowWidth: Math.max(document.documentElement.clientWidth, Math.ceil(r.width) + 40),
      // The original sits out of sight; the copy html2canvas draws from must be visible
      onclone: (doc) => { const h = doc.getElementById(HOST_ID); if (h) h.style.opacity = "1"; },
    });
  }
  const HOST_ID = "word2pdf-host";
  const jpeg = (c) => new Promise((res, rej) => c.toBlob(async (b) => (b ? res(new Uint8Array(await b.arrayBuffer())) : rej(new Error("Couldn't draw a page."))), "image/jpeg", 0.85));

  /* Text the standard PDF font can't write uses DejaVu Sans when the page has it, else it is left out */
  let uniFont = null;
  async function fontFor(out, str, std) {
    try { std.encodeText(str); return std; } catch (e) { /* needs a fuller font */ }
    try {
      if (!window.fontkit) await load("vendor/fontkit.umd.min.js");
      if (!uniFont) uniFont = fetch(root + "vendor/fonts/DejaVuSans.ttf").then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      const bytes = await uniFont;
      if (!bytes) return null;
      if (!out.__uni) { out.registerFontkit(window.fontkit); out.__uni = await out.embedFont(bytes, { subset: true }); }
      out.__uni.encodeText(str);
      return out.__uni;
    } catch (e) { return null; }
  }

  async function addTextLayer(out, page, font, lines, y0, top, pageHpx) {
    for (const ln of lines) {
      if (ln.y + ln.h <= y0 || ln.y >= y0 + (pageHpx - top) + 0.5) continue;
      const f = await fontFor(out, ln.str, font);
      if (!f) continue;
      const w1 = f.widthOfTextAtSize(ln.str, 1);
      if (!(w1 > 0)) continue;
      const size = Math.max(1, Math.min((ln.h * PX) * 0.9, (ln.w * PX) / w1));
      const yTop = (ln.y - y0 + top) * PX;
      page.drawText(ln.str, { x: ln.x * PX, y: page.getHeight() - yTop - ln.h * PX * 0.78, size, font: f, opacity: 0 });
    }
  }

  async function convert(file, { onProgress } = {}) {
    await ready();
    const buf = await file.arrayBuffer();
    if (isOldDoc(buf)) throw new Error("This is an old Word file (.doc). Open it in Word or Google Docs and save it as .docx first.");
    if (!isZip(buf)) throw new Error("This isn't a Word .docx file.");
    const host = document.createElement("div");
    host.id = HOST_ID;
    // Out of sight but laid out at its real size; isolated from the page's colours and fonts
    host.style.cssText = "position:absolute;left:0;top:0;opacity:0;pointer-events:none;z-index:-1;width:max-content;background:#fff;color:#000;color-scheme:light;font-family:Calibri,Carlito,sans-serif;";
    const styles = document.createElement("div"), body = document.createElement("div");
    // Word only hyphenates when asked to; the picture step can't draw the browser's own hyphens
    const fix = document.createElement("style");
    fix.textContent = `#${HOST_ID} *{hyphens:manual!important;-webkit-hyphens:manual!important}`;
    host.append(fix, styles, body);
    document.body.append(host);
    try {
      onProgress && onProgress(0, 1, "Reading the document…");
      try {
        await docx.renderAsync(await fixBullets(buf), body, styles, {
          className: "w2p", inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false,
          renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
          useBase64URL: true, ignoreFonts: false, experimental: true,
        });
      } catch (e) { throw new Error("Couldn't read this Word file. It may be damaged or password-protected."); }
      await document.fonts.ready;
      await Promise.all([...body.querySelectorAll("img")].map((im) => (im.complete ? 0 : im.decode().catch(() => 0))));
      const sections = [...body.querySelectorAll("section.w2p")];
      if (!sections.length) throw new Error("This Word file has no pages to convert.");

      const out = await PDFLib.PDFDocument.create();
      const font = await out.embedFont(PDFLib.StandardFonts.Helvetica);
      out.setTitle(file.name.replace(/\.docx$/i, ""));
      out.setProducer("My Tools Word to PDF");
      let done = 0, preview = null;
      // Work out every page first so progress can count them
      const plan = sections.map((sec) => {
        const cs = getComputedStyle(sec);
        const W = sec.getBoundingClientRect().width, total = sec.scrollHeight;
        const pageH = ptToPx(sec.style.minHeight) || ptToPx(cs.minHeight) || W * 1.414;
        const padTop = parseFloat(cs.paddingTop) || 0, padBottom = parseFloat(cs.paddingBottom) || 0;
        const slices = [];
        if (total <= pageH * 1.02) slices.push([0, total]);
        else {
          // Too long for one page: cut between paragraphs, keeping the margins (and header and footer) on every page
          const room = pageH - padTop - padBottom, cuts = cutPoints(sec), end = total - padBottom;
          let start = padTop;
          while (start < end - 1) {
            const limit = start + room;
            let cut = limit >= end ? end : cuts.filter((y) => y > start + room * 0.3 && y <= limit).pop() || limit;
            slices.push([start, cut]);
            start = cut;
          }
        }
        return { sec, W, total, pageH, padTop, padBottom, slices };
      });
      const count = plan.reduce((n, p) => n + p.slices.length, 0);
      for (const pl of plan) {
        const { sec, W, total, pageH, padTop, padBottom, slices } = pl;
        const lines = textLines(sec);
        // 1.8× is sharp on screen and in print while keeping files small
        const scale = Math.min(1.8, MAX_SIDE / Math.max(W, pageH));
        const single = slices.length === 1 && slices[0][0] === 0;
        let headImg = null, footImg = null;
        if (!single) {
          if (padTop > 1) headImg = await out.embedJpg(await jpeg(await snap(sec, 0, padTop, scale)));
          if (padBottom > 1) footImg = await out.embedJpg(await jpeg(await snap(sec, total - padBottom, total, scale)));
        }
        for (const [y0, y1] of slices) {
          onProgress && onProgress(done, count, `Page ${done + 1} of ${count}`);
          const page = out.addPage([W * PX, pageH * PX]);
          const Hpt = pageH * PX;
          const top = single ? 0 : padTop;
          const shot = await snap(sec, y0, y1, scale);
          if (!preview) {
            // A small picture of the first page for previews
            const t = document.createElement("canvas"), k = 360 / shot.width;
            t.width = 360; t.height = Math.round(pageH * scale * k);
            const g = t.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, t.width, t.height);
            g.drawImage(shot, 0, top * scale * k, t.width, shot.height * k);
            preview = t.toDataURL("image/jpeg", 0.85);
          }
          const img = await out.embedJpg(await jpeg(shot));
          shot.width = shot.height = 0;
          page.drawImage(img, { x: 0, y: Hpt - top * PX - (y1 - y0) * PX, width: W * PX, height: (y1 - y0) * PX });
          if (headImg) page.drawImage(headImg, { x: 0, y: Hpt - padTop * PX, width: W * PX, height: padTop * PX });
          if (footImg) page.drawImage(footImg, { x: 0, y: 0, width: W * PX, height: padBottom * PX });
          await addTextLayer(out, page, font, lines.filter((l) => l.y >= y0 - 1 && l.y < y1), y0, top, pageH);
          if (!single) {
            // the header and footer text on every page as well
            const band = (a, b, at) => lines.filter((l) => l.y >= a - 1 && l.y < b).map((l) => ({ ...l, y: l.y - a + at }));
            await addTextLayer(out, page, font, band(0, padTop, 0), 0, 0, pageH);
            await addTextLayer(out, page, font, band(total - padBottom, total, pageH - padBottom), 0, 0, pageH);
          }
          done++;
        }
      }
      onProgress && onProgress(count, count, "Saving…");
      return { bytes: await out.save(), pages: count, preview };
    } finally {
      host.remove();
    }
  }

  window.WordToPdf = { convert, isWordFile: (f) => /\.docx$/i.test(f.name) || f.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
})();
