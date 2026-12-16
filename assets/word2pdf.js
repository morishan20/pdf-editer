/* Word (.docx) to PDF, entirely in the browser.
   docx-preview lays the document out as pages, html2canvas turns each page into a picture, and pdf-lib
   writes the PDF with an invisible text layer on top, so the text can still be selected and searched.
   Used by the PDF editor. */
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
  /* Page numbers in headers and footers are fields, and the file only keeps the number Word last showed
     there (often the page count). They become markers here, and each page fills in its own number. */
  const PG = "#PG#", NP = "#NP#";
  const MARK = { PAGE: PG, NUMPAGES: NP, SECTIONPAGES: NP };
  function markFields(x) {
    const setResult = (inner, mark) => {
      let first = true;
      return inner.replace(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g, () => { const t = first ? mark : ""; first = false; return '<w:t xml:space="preserve">' + t + "</w:t>"; });
    };
    // complex fields: instruction, separator, the saved result, end
    x = x.replace(/(<w:instrText[^>]*>\s*(PAGE|NUMPAGES|SECTIONPAGES)\b[^<]*<\/w:instrText>)([\s\S]*?)(<w:fldChar\b[^>]*w:fldCharType="end"[^>]*\/>)/g, (m, instr, kind, mid, end) => {
      const i = mid.indexOf('w:fldCharType="separate"');
      return i < 0 ? m : instr + mid.slice(0, i) + setResult(mid.slice(i), MARK[kind]) + end;
    });
    // simple fields
    x = x.replace(/(<w:fldSimple\b[^>]*w:instr="\s*(PAGE|NUMPAGES|SECTIONPAGES)\b[^"]*"[^>]*>)([\s\S]*?)(<\/w:fldSimple>)/g, (m, open, kind, inner, close) => open + setResult(inner, MARK[kind]) + close);
    return x;
  }
  async function prepare(buf) {
    try {
      const zip = await JSZip.loadAsync(buf);
      let changed = false;
      const num = zip.file("word/numbering.xml");
      if (num) {
        let x = await num.async("string");
        const before = x;
        x = x.replace(/w:lvlText w:val="([^"]*)"/g, (m, v) => 'w:lvlText w:val="' + [...v].map((c) => BULLETS[c] || (c >= "" && c <= "" ? "•" : c)).join("") + '"');
        x = x.replace(/w:(ascii|hAnsi|cs|eastAsia)="(Symbol|Wingdings[^"]*)"/g, 'w:$1="Arial"');
        if (x !== before) { zip.file("word/numbering.xml", x); changed = true; }
      }
      for (const name of Object.keys(zip.files).filter((n) => /^word\/(header|footer)\d*\.xml$/.test(n))) {
        const x = await zip.file(name).async("string"), y = markFields(x);
        if (y !== x) { zip.file(name, y); changed = true; }
      }
      return changed ? await zip.generateAsync({ type: "arraybuffer" }) : buf;
    } catch (e) { return buf; }
  }
  /* The page-number markers of one page, so each page can be given its own numbers */
  function fieldNodes(section) {
    const list = [], walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) if (n.data.includes(PG) || n.data.includes(NP)) list.push({ n, t: n.data });
    return list;
  }
  /* Page-number lines of a long section, measured once: each page's numbers are then drawn straight onto
     its picture in the line's own font and alignment, instead of taking a new picture of every footer */
  function numberLines(section, fields) {
    const base = section.getBoundingClientRect(), range = document.createRange(), seen = new Set(), out = [];
    for (const f of fields) {
      const para = f.n.parentElement.closest("p, li, div, td") || f.n.parentElement;
      if (seen.has(para)) continue;
      seen.add(para);
      const nodes = [], walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      for (let n; (n = walker.nextNode());) {
        if (!n.data) continue;
        range.selectNodeContents(n);
        const r = range.getClientRects()[0];
        if (!r) continue;
        const cs = getComputedStyle(n.parentElement);
        nodes.push({ text: n.data, x: r.left - base.left, y: r.top - base.top, h: r.height,
          font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, color: cs.color });
      }
      if (nodes.length) out.push({ para, nodes, align: getComputedStyle(para).textAlign });
    }
    return out;
  }
  // returns where each piece of text went, for the searchable text layer
  function drawNumbers(g, lines, shiftY, page, pages) {
    const placed = [];
    for (const ln of lines) {
      const widths = ln.nodes.map((n) => { g.font = n.font; return [g.measureText(n.text).width, g.measureText(fill(n.text, page, pages)).width]; });
      const delta = widths.reduce((a, [o, w]) => a + w - o, 0);
      let shift = /center/.test(ln.align) ? -delta / 2 : /right|end/.test(ln.align) ? -delta : 0;
      ln.nodes.forEach((n, i) => {
        const text = fill(n.text, page, pages);
        g.font = n.font;
        g.fillStyle = n.color && !/rgba\(0, 0, 0, 0\)|transparent/.test(n.color) ? n.color : "#000";
        const m = g.measureText("Hg"), asc = m.fontBoundingBoxAscent || parseFloat(n.font.split(" ")[2]) * 0.8, desc = m.fontBoundingBoxDescent || asc * 0.25;
        g.textBaseline = "alphabetic";
        g.fillText(text, n.x + shift, n.y + shiftY + (n.h - asc - desc) / 2 + asc);
        if (text.trim()) placed.push({ str: text.trim(), x: n.x + shift + (g.measureText(text).width - g.measureText(text.trimStart()).width), y: n.y, w: g.measureText(text.trim()).width, h: n.h });
        shift += widths[i][1] - widths[i][0];
      });
    }
    return placed;
  }
  const fill = (str, page, pages) => str.split(PG).join(String(page)).split(NP).join(String(pages));
  /* A page with nothing in its body (for example the one Word's saved page-end mark leaves after a page break) */
  function isEmpty(section) {
    const a = section.querySelector("article") || section;
    return !a.textContent.trim() && !a.querySelector("img, svg, table, canvas, hr, object");
  }
  const isZip = (b) => { const u = new Uint8Array(b, 0, 4); return u[0] === 0x50 && u[1] === 0x4b && u[2] === 3 && u[3] === 4; };
  const isOldDoc = (b) => { const u = new Uint8Array(b, 0, 8); return u[0] === 0xd0 && u[1] === 0xcf && u[2] === 0x11 && u[3] === 0xe0; };
  const ptToPx = (v) => (v || "").endsWith("pt") ? parseFloat(v) / PX : parseFloat(v) || 0;

  /* The words of a page as lines: [{ str, x, y, w, h }] in CSS pixels from the page's top-left */
  function textLines(section) {
    const base = section.getBoundingClientRect(), out = [];
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let line = null;
    for (let node; (node = walker.nextNode());) {
      const text = node.data;
      if (!text.trim()) continue;
      for (const m of text.matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const r = range.getClientRects()[0];
        if (!r || !r.width) continue;
        const top = r.top - base.top, left = r.left - base.left;
        // Words carry on the line, across runs of different formatting too ("Page " "2" " of " "7"),
        // and pieces of one word split between runs stay one word
        const gap = line ? left - (line.x + line.w) : 0;
        if (line && Math.abs(top - line.y) < 2 && gap > -1 && gap < r.height * 0.8) {
          line.str += (gap > 1 ? " " : "") + m[0];
          line.w = left + r.width - line.x;
        } else {
          if (line) out.push(line);
          line = { str: m[0], x: left, y: top, w: r.width, h: r.height };
        }
      }
    }
    if (line) out.push(line);
    return out;
  }

  const mid = (l) => l.y + l.h / 2;   // a line belongs to the band its middle is in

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
    // html2canvas measures the crop from the element's own top-left corner, not the document's
    return html2canvas(section, {
      scale, backgroundColor: "#ffffff", logging: false, useCORS: true,
      x: 0, y: y0, width: r.width, height: y1 - y0,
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
    onProgress && onProgress(0, 1, "Loading the Word converter…");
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
    fix.textContent = `#${HOST_ID} *{hyphens:manual!important;-webkit-hyphens:manual!important}#${HOST_ID} .w2p-blank,#${HOST_ID} .w2p-blank *{color:transparent!important}`;
    host.append(fix, styles, body);
    document.body.append(host);
    try {
      onProgress && onProgress(0, 1, "Reading the document…");
      try {
        // Pages break at the document's own page and section breaks; everything else is laid out here, since
        // the "page ended here" marks Word saves were measured with Word's fonts and its own layout
        await docx.renderAsync(await prepare(buf), body, styles, {
          className: "w2p", inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: true,
          renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
          useBase64URL: true, ignoreFonts: false, experimental: true,
        });
      } catch (e) { throw new Error("Couldn't read this Word file. It may be damaged or password-protected."); }
      await document.fonts.ready;
      await Promise.all([...body.querySelectorAll("img")].map((im) => (im.complete ? 0 : im.decode().catch(() => 0))));
      let sections = [...body.querySelectorAll("section.w2p")];
      if (sections.length > 1) sections = sections.filter((s) => !isEmpty(s));
      if (!sections.length) sections = [body.querySelector("section.w2p")].filter(Boolean);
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
        // The bands repeated on every page of a long section: the top margin with the header, and the
        // bottom margin with the footer (Word puts these inside the margins, the layout just above them)
        const st = sec.getBoundingClientRect().top, hd = sec.querySelector(":scope > header"), ft = sec.querySelector(":scope > footer");
        const padTop = Math.max(parseFloat(cs.paddingTop) || 0, hd && hd.offsetHeight ? hd.getBoundingClientRect().bottom - st : 0);
        const padBottom = Math.max(parseFloat(cs.paddingBottom) || 0, ft && ft.offsetHeight ? total - (ft.getBoundingClientRect().top - st) : 0);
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
      const MAX_PIXELS = 12e6;     // per picture, within what phones can draw
      const pagePreview = (c) => {
        const t = document.createElement("canvas"), k = 360 / c.width;
        t.width = 360; t.height = Math.round(c.height * k);
        t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
        preview = t.toDataURL("image/jpeg", 0.85);
      };
      for (const pl of plan) {
        const { sec, W, total, pageH, padTop, padBottom, slices } = pl;
        const lines = textLines(sec), fields = fieldNodes(sec);
        // 1.8× is sharp on screen and in print while keeping files small
        const scale = Math.min(1.8, MAX_SIDE / Math.max(W, pageH));
        const single = slices.length === 1 && slices[0][0] === 0;
        const textFor = (num) => (fields.length ? lines.map((l) => ({ ...l, str: fill(l.str, num, count) })) : lines);
        if (single) {
          // A one-page section: one picture of the whole page, page numbers filled in first
          onProgress && onProgress(done, count, `Page ${done + 1} of ${count}`);
          const num = done + 1;
          for (const f of fields) f.n.data = fill(f.t, num, count);
          const filled = fields.length ? textLines(sec) : lines;
          const shot = await snap(sec, 0, total, scale);
          if (!preview) pagePreview(shot);
          const page = out.addPage([W * PX, pageH * PX]);
          const img = await out.embedJpg(await jpeg(shot));
          shot.width = shot.height = 0;
          page.drawImage(img, { x: 0, y: (pageH - total) * PX, width: W * PX, height: total * PX });
          await addTextLayer(out, page, font, filled, 0, 0, pageH);
          done++;
          continue;
        }
        // A long section: the header and footer are pictured once (page numbers left blank and drawn on each
        // page later), and the body in as few pictures as fit in memory, then cut into pages
        const numbers = fields.length ? numberLines(sec, fields) : [];
        numbers.forEach((n) => n.para.classList.add("w2p-blank"));
        const head = padTop > 1 ? await snap(sec, 0, padTop, scale) : null;
        const foot = padBottom > 1 ? await snap(sec, total - padBottom, total, scale) : null;
        numbers.forEach((n) => n.para.classList.remove("w2p-blank"));
        const maxH = Math.max(pageH, MAX_PIXELS / (W * scale * scale));
        let chunk = null;
        for (const [y0, y1] of slices) {
          onProgress && onProgress(done, count, `Page ${done + 1} of ${count}`);
          const num = done + 1;
          if (!chunk || y1 > chunk.y1) {
            if (chunk) chunk.c.width = chunk.c.height = 0;
            // this page and as many after it as fit in one picture
            let cy1 = y1;
            for (const [, e] of slices) if (e > cy1 && e - y0 <= maxH) cy1 = e;
            chunk = { y0, y1: cy1, c: await snap(sec, y0, cy1, scale) };
          }
          const c = document.createElement("canvas");
          c.width = Math.round(W * scale); c.height = Math.round(pageH * scale);
          const g = c.getContext("2d");
          g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
          if (head) g.drawImage(head, 0, 0);
          const sy = Math.round((y0 - chunk.y0) * scale), sh = Math.max(1, Math.round((y1 - y0) * scale));
          g.drawImage(chunk.c, 0, sy, chunk.c.width, sh, 0, Math.round(padTop * scale), chunk.c.width, sh);
          if (foot) g.drawImage(foot, 0, c.height - foot.height);
          let placed = [];
          if (numbers.length) {
            g.save(); g.scale(scale, scale);
            // a line belongs to the band its middle is in
            const mid0 = (n) => n.nodes[0].y + n.nodes[0].h / 2;
            placed = drawNumbers(g, numbers.filter((n) => mid0(n) < padTop), 0, num, count)
              .concat(drawNumbers(g, numbers.filter((n) => mid0(n) >= total - padBottom), pageH - total, num, count));
            g.restore();
          }
          if (!preview) pagePreview(c);
          const page = out.addPage([W * PX, pageH * PX]);
          const img = await out.embedJpg(await jpeg(c));
          c.width = c.height = 0;
          page.drawImage(img, { x: 0, y: 0, width: W * PX, height: pageH * PX });
          // lines holding page numbers are replaced by the text exactly where the numbers were drawn
          const numbered = placed.length ? lines.filter((l) => !l.str.includes(PG) && !l.str.includes(NP)).concat(placed) : textFor(num);
          await addTextLayer(out, page, font, numbered.filter((l) => mid(l) >= y0 && mid(l) < y1), y0, padTop, pageH);
          // the header and footer text on every page as well
          const band = (a, b, at) => numbered.filter((l) => mid(l) >= a && mid(l) < b).map((l) => ({ ...l, y: l.y - a + at }));
          await addTextLayer(out, page, font, band(0, padTop, 0), 0, 0, pageH);
          await addTextLayer(out, page, font, band(total - padBottom, total, pageH - padBottom), 0, 0, pageH);
          done++;
        }
        if (chunk) chunk.c.width = chunk.c.height = 0;
        if (head) head.width = head.height = 0;
        if (foot) foot.width = foot.height = 0;
      }
      onProgress && onProgress(count, count, "Saving…");
      return { bytes: await out.save(), pages: count, preview };
    } finally {
      host.remove();
    }
  }

  window.WordToPdf = { convert, isWordFile: (f) => /\.docx$/i.test(f.name) || f.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
})();
