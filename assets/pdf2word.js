/* PDF to Word (.docx), entirely in the browser.
   pdf.js reads each page's text, fonts and pictures; the text is rebuilt as Word paragraphs (headings, bold,
   italic, indents, centred lines) with the pictures in reading order. Pages with no text, such as scans,
   are placed as pictures so nothing is lost. "Exact look" places every page as a picture instead.
   Used by pdf-to-word.html. */
(function () {
  const here = (document.currentScript && document.currentScript.src) || location.href;
  const root = new URL("../", here).href;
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
    if (!window.pdfjsLib) await load("vendor/pdf.min.js");
    pdfjsLib.GlobalWorkerOptions.workerSrc = root + "vendor/pdf.worker.min.js";
  }

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const xmlEsc = (t) => String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const twip = (pt) => Math.round(pt * 20), emu = (pt) => Math.round(pt * 12700);
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  /* Font names inside PDFs look like "ABCDEF+TimesNewRomanPS-BoldMT"; Word wants "Times New Roman" */
  const KNOWN = [[/^timesnewroman|^times/i, "Times New Roman"], [/^arial|^helvetica/i, "Arial"], [/^calibri/i, "Calibri"], [/^cambria/i, "Cambria"],
    [/^couriernew|^courier/i, "Courier New"], [/^georgia/i, "Georgia"], [/^verdana/i, "Verdana"], [/^tahoma/i, "Tahoma"], [/^garamond/i, "Garamond"],
    [/^bookantiqua/i, "Book Antiqua"], [/^centurygothic/i, "Century Gothic"], [/^trebuchet/i, "Trebuchet MS"], [/^segoeui/i, "Segoe UI"],
    [/^aptos/i, "Aptos"], [/^liberationsans|^arimo/i, "Arial"], [/^liberationserif|^tinos/i, "Times New Roman"], [/^dejavusans/i, "DejaVu Sans"],
    [/^cm(r|bx|sl|ti|b|csc|u|dunh|bxti|bxsl)\d/i, "Times New Roman"], [/^cmss/i, "Arial"], [/^cmtt|^cmitt/i, "Courier New"], [/^cm(mi|sy|ex|bsy|mib)\d/i, "Cambria Math"],
    [/^lmroman|^lmr\d|^latinmodern/i, "Times New Roman"], [/^lmsans/i, "Arial"], [/^lmmono/i, "Courier New"], [/^nimbusrom|^nimbusroman|^texgyretermes|^stix/i, "Times New Roman"],
    [/^nimbussan|^nimbussans|^texgyreheros/i, "Arial"], [/^nimbusmon|^texgyrecursor/i, "Courier New"], [/^palatino|^urwpalladio|^texgyrepagella/i, "Palatino Linotype"],
    [/^itcfranklingothic|^franklingothic/i, "Franklin Gothic Book"], [/^bookman|^urwbookman/i, "Bookman Old Style"], [/^centuryschoolbook|^ncsb/i, "Century Schoolbook"],
    [/^opensans/i, "Open Sans"], [/^roboto/i, "Roboto"], [/^lato/i, "Lato"], [/^carlito/i, "Calibri"], [/^caladea/i, "Cambria"], [/^symbol/i, "Symbol"]];
  function fontInfo(page, fontName, styles) {
    let name = "", bold = false, italic = false;
    try {
      if (fontName && page.commonObjs.has(fontName)) {
        const fo = page.commonObjs.get(fontName);
        name = String(fo.name || "");
        const plain = name.replace(/^[A-Z]{6}\+/, "");
        bold = !!(fo.bold || fo.black) || /bold|black|heavy|semibold|demi|^cmbx|^cmb\d/i.test(plain);
        italic = !!fo.italic || /ital|oblique|-(it|boldit|semiboldit|mediumit|lightit)$|^cm(ti|mi|sl|bxti|bxsl)\d/i.test(plain);
      }
    } catch (e) { /* font not loaded */ }
    const base = name.replace(/^[A-Z]{6}\+/, "").split(/[-,]/)[0].replace(/(PS)?MT$|PSMT$|PS$/, "");
    let family = "";
    for (const [re, f] of KNOWN) if (re.test(base)) { family = f; break; }
    if (!family) {
      const generic = styles && styles[fontName] && styles[fontName].fontFamily;
      if (base && /^[A-Za-z][A-Za-z0-9 ]{2,30}$/.test(base) && !/^(F\d+|T\d|TT\d|Font)/.test(base)) family = base.replace(/([a-z])([A-Z])/g, "$1 $2");
      else family = generic === "serif" ? "Times New Roman" : generic === "monospace" ? "Courier New" : "Arial";
    }
    return { family, bold, italic };
  }

  async function openPdf(file, password) {
    const data = new Uint8Array(await file.arrayBuffer());
    if (!(data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46) && !new TextDecoder("latin1").decode(data.subarray(0, 1024)).includes("%PDF-")) {
      throw new Error("This isn't a PDF file.");
    }
    try {
      return await pdfjsLib.getDocument({ data, password: password || undefined, isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === "PasswordException") {
        const err = new Error(e.code === 2 ? "That password isn't right. Try again." : "This PDF is locked with a password.");
        err.locked = true; err.wrong = e.code === 2;
        throw err;
      }
      throw new Error("Couldn't read this PDF. It may be damaged.");
    }
  }

  async function renderPage(page, scale) {
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    return c;
  }
  const blobBytes = (c, type, q) => new Promise((res, rej) => c.toBlob(async (b) => (b ? res(new Uint8Array(await b.arrayBuffer())) : rej(new Error("Couldn't save a picture."))), type, q));

  /* A picture object from pdf.js as a canvas, or null when its pixels can't be read */
  function imageCanvas(img) {
    if (!img || !img.width || !img.height) return null;
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    if (img.bitmap) { g.drawImage(img.bitmap, 0, 0); return c; }
    if (!img.data) return null;
    const out = g.createImageData(img.width, img.height), d = out.data, s = img.data, n = img.width * img.height;
    if (img.kind === 3) d.set(s.subarray(0, n * 4));
    else if (img.kind === 2) for (let i = 0, j = 0; i < n; i++, j += 3) { d[i * 4] = s[j]; d[i * 4 + 1] = s[j + 1]; d[i * 4 + 2] = s[j + 2]; d[i * 4 + 3] = 255; }
    else if (img.kind === 1) {
      const row = (img.width + 7) >> 3;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        const v = s[y * row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0, k = (y * img.width + x) * 4;
        d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
      }
    } else return null;
    g.putImageData(out, 0, 0);
    return c;
  }
  const getObj = (page, id) => new Promise((res) => {
    const store = id.startsWith("g_") ? page.commonObjs : page.objs;
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; res(null); } }, 4000);
    try { store.get(id, (v) => { if (!done) { done = true; clearTimeout(t); res(v); } }); }
    catch (e) { done = true; clearTimeout(t); res(null); }
  });

  /* Where each picture is drawn on the page: [{ id|img, x, y, w, h }] in points from the top-left */
  function placedImages(ops, vpT) {
    const O = pdfjsLib.OPS, out = [], stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], a = ops.argsArray[i];
      if (fn === O.save) stack.push(ctm);
      else if (fn === O.restore) ctm = stack.pop() || ctm;
      else if (fn === O.transform) ctm = mul(ctm, a);
      else if (fn === O.paintFormXObjectBegin) { stack.push(ctm); if (a && a[0]) ctm = mul(ctm, a[0]); }
      else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageXObjectRepeat) {
        const m = mul(vpT, ctm), pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(m, x, y));
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
        if (fn === O.paintInlineImageXObject) out.push({ ...box, img: a[0] });
        else if (fn === O.paintImageXObject) out.push({ ...box, id: a[0] });
      }
    }
    return out;
  }

  /* Two-column pages (papers, newsletters): find the empty strip between the columns, so each column is read
     top to bottom instead of line by line across both. Tables don't count: their cells are short, columns of
     running text fill most of each line. Returns the strip's middle, or 0. */
  function gutter(items, left, contentW) {
    const up = items.filter((t) => !t.rot);
    if (up.length < 20) return 0;
    const step = 2, n = Math.ceil(contentW / step) + 1, cover = new Array(n).fill(0);
    for (const t of up) for (let b = Math.max(0, Math.floor((t.x - left) / step)), e = Math.min(n - 1, Math.floor((t.x + t.w - left) / step)); b <= e; b++) cover[b]++;
    // the strip may be crossed by a few full-width lines (a title, author names), so "empty" is relative
    const lo = Math.floor(n * 0.3), hi = Math.ceil(n * 0.7), mid = cover.slice(lo, hi + 1).sort((a, b) => a - b);
    const tol = Math.max(2, up.length * 0.04, mid[mid.length >> 1] * 0.4);
    let best = null;
    for (let b = lo; b <= hi; b++) {
      if (cover[b] > tol) continue;
      let e = b;
      while (e + 1 <= hi && cover[e + 1] <= tol) e++;
      if ((e - b + 1) * step >= 6 && (!best || e - b > best[1] - best[0])) best = [b, e];
      b = e;
    }
    if (!best) return 0;
    const g = left + ((best[0] + best[1] + 1) / 2) * step;
    const sides = [up.filter((t) => t.x + t.w <= g + 2), up.filter((t) => t.x >= g - 2)];
    if (sides.some((s) => s.length < up.length * 0.25)) return 0;
    // running text: the lines on each side reach across most of their column
    const full = sides.map((s, k) => {
      const lines = new Map();
      for (const t of s) { const key = Math.round(t.y / 3); const l = lines.get(key) || [Infinity, -Infinity]; lines.set(key, [Math.min(l[0], t.x), Math.max(l[1], t.x + t.w)]); }
      const colW = k ? left + contentW - g : g - left, widths = [...lines.values()].map(([a, b]) => b - a).sort((a, b) => a - b);
      return widths.length >= 8 && widths[widths.length >> 1] >= colW * 0.6;
    });
    return full[0] && full[1] ? g : 0;
  }

  /* Text pieces become lines, lines become paragraphs */
  function paragraphs(items, left, contentW) {
    if (!items.length) return [];
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      // same line when the heights overlap well, so raised and lowered marks (x², author marks, braces) stay in it;
      // a mark can come before its line's text in top-to-bottom order, so the last few lines are tried
      let ln = null, best = 0;
      for (let k = lines.length - 1; k >= Math.max(0, lines.length - 4) && !it.rot; k--) {
        const c = lines[k];
        if (c.rot) continue;
        const over = Math.min(c.y, it.y) - Math.max(c.y - c.size, it.y - it.size), need = Math.min(c.size, it.size) * 0.45;
        if (over > need && Math.abs(c.y - it.y) < Math.max(c.size, it.size) * 0.75 && over / need > best) { best = over / need; ln = c; }
      }
      if (ln) {
        ln.segs.push(it);
        // the line's baseline and size are its main text's, not a small mark's
        if (it.size > ln.size) { ln.size = it.size; ln.y = it.y; }
      } else lines.push({ y: it.y, size: it.size, segs: [it], rot: it.rot });
    }
    lines.sort((a, b) => a.y - b.y);
    for (const ln of lines) {
      ln.segs.sort((a, b) => a.x - b.x);
      ln.x = ln.segs[0].x;
      ln.right = Math.max(...ln.segs.map((s) => s.x + s.w));
      ln.parts = [];
      ln.segs.forEach((sg, i) => {
        const prev = ln.segs[i - 1];
        let t = sg.str;
        if (prev) { const gap = sg.x - (prev.x + prev.w); if (gap > sg.size * 2.5) t = "\t" + t.replace(/^\s+/, ""); else if (gap > sg.size * 0.15 && !/\s$/.test(prev.str) && !/^\s/.test(t)) t = " " + t; }
        // small and raised or lowered: a superscript (x², footnote marks) or subscript (H₂O)
        const va = sg.size < ln.size * 0.85 ? (sg.y < ln.y - ln.size * 0.15 ? "superscript" : sg.y > ln.y + ln.size * 0.1 ? "subscript" : "") : "";
        ln.parts.push({ t, bold: sg.bold, italic: sg.italic, size: va ? ln.size : sg.size, font: sg.font, va });
      });
      ln.chars = ln.parts.reduce((n, q) => n + q.t.length, 0);
    }
    const sizes = [];
    lines.forEach((l) => { for (let i = 0; i < Math.min(l.chars, 200); i++) sizes.push(l.size); });
    sizes.sort((a, b) => a - b);
    const body = sizes[sizes.length >> 1] || 11;
    const paras = [];
    let cur = null;
    for (const ln of lines) {
      const heading = ln.size >= body * 1.3;
      const prev = cur && cur.last;
      const bullet = /^\s*([•▪●◦‣⁃–\-*]|\d{1,3}[.)]|[a-z][.)])\s/.test(ln.parts[0].t);
      const join = cur && !heading && !cur.heading && !ln.rot && !bullet && Math.abs(ln.size - prev.size) < ln.size * 0.15 &&
        ln.y - prev.y < prev.size * 1.75 && ln.y > prev.y && Math.abs(ln.x - cur.x) < ln.size * 3 && prev.right - left > contentW * 0.6;
      if (join) {
        const last = cur.parts[cur.parts.length - 1];
        if (last && /[a-z]-$/.test(last.t)) last.t = last.t.slice(0, -1); else ln.parts[0].t = " " + ln.parts[0].t.replace(/^\s+/, "");
        cur.parts.push(...ln.parts);
        cur.last = ln;
        cur.right = Math.max(cur.right, ln.right);
        cur.minX = Math.min(cur.minX, ln.x);
      } else {
        cur = { x: ln.x, minX: ln.x, y: ln.y - ln.size, right: ln.right, size: ln.size, heading, parts: ln.parts.slice(), last: ln, gapBefore: prev ? ln.y - prev.y - prev.size * 1.2 : 0 };
        paras.push(cur);
      }
    }
    return paras.map((pp) => {
      const style = pp.size >= body * 1.8 ? "Heading1" : pp.size >= body * 1.3 ? "Heading2" : "";
      const mid = (pp.x + pp.right) / 2, centre = left + contentW / 2;
      const centered = Math.abs(mid - centre) < contentW * 0.05 && pp.right - pp.x < contentW * 0.8 && pp.x - left > contentW * 0.08;
      // the paragraph's left edge, plus a first-line indent when only its first line starts further in
      const indent = !centered && pp.minX - left > 4 ? twip(Math.min(pp.minX - left, contentW * 0.6)) : 0;
      const first = !centered && pp.x - pp.minX > 4 ? twip(Math.min(pp.x - pp.minX, contentW * 0.3)) : 0;
      const runs = [];
      for (const q of pp.parts) {
        const r = runs[runs.length - 1];
        if (r && r.bold === q.bold && r.italic === q.italic && r.font === q.font && r.va === q.va && Math.abs(r.size - q.size) < 0.6) r.t += q.t; else runs.push({ ...q });
      }
      const rx = runs.map((r) => {
        const pieces = r.t.split("\t").map((t) => `<w:t xml:space="preserve">${xmlEsc(t)}</w:t>`).join("<w:tab/>");
        const f = xmlEsc(r.font || "Arial");
        return `<w:r><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>${r.bold ? "<w:b/>" : ""}${r.italic ? "<w:i/>" : ""}<w:sz w:val="${Math.round(clamp(r.size, 4, 96) * 2)}"/><w:szCs w:val="${Math.round(clamp(r.size, 4, 96) * 2)}"/>${r.va ? `<w:vertAlign w:val="${r.va}"/>` : ""}</w:rPr>${pieces}</w:r>`;
      }).join("");
      // the gap above it in the PDF (paragraphs have no gap of their own, so pages fill as they did)
      const before = pp.gapBefore > pp.size * 0.3 ? `<w:spacing w:before="${twip(Math.min(pp.gapBefore, 48))}"/>` : "";
      return { y: pp.y, xml: `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${before}${indent || first ? `<w:ind${indent ? ` w:left="${indent}"` : ""}${first ? ` w:firstLine="${first}"` : ""}/>` : ""}${centered ? '<w:jc w:val="center"/>' : ""}</w:pPr>${rx}</w:p>` };
    });
  }

  function sectInner(w, h, m) {
    return `<w:pgSz w:w="${twip(w)}" w:h="${twip(h)}"${w > h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${twip(m.top)}" w:right="${twip(m.right)}" w:bottom="${twip(m.bottom)}" w:left="${twip(m.left)}" w:header="0" w:footer="0" w:gutter="0"/>`;
  }
  let picId = 0;
  function pictureRun(rel, w, h, name) {
    const id = ++picId, cx = emu(w), cy = emu(h);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${xmlEsc(name)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${xmlEsc(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  async function makeDocx(body, media, title) {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
    zip.file("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(title)}</dc:title><dc:creator>My Tools PDF to Word</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, "Z")}</dcterms:created></cp:coreProperties>`);
    zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${media.map((m) => `<Relationship Id="${m.rel}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join("")}</Relationships>`);
    zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="245" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="60"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="40"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/></w:rPr></w:style></w:styles>`);
    for (const m of media) zip.file("word/media/" + m.name, m.bytes);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  }

  /* Each page is its own Word section, so every page keeps its own size and orientation */
  // (the break rides on the page's last paragraph, so a full page can't spill an empty one onto the next)
  function endPage(out, blocks, last, w, h, m) {
    const sect = `<w:sectPr>${sectInner(w, h, m)}</w:sectPr>`;
    if (last) { out.push(...blocks, sect); return; }
    const end = blocks.pop() || "<w:p><w:pPr></w:pPr></w:p>";
    const i = end.indexOf("</w:pPr>");
    out.push(...blocks, end.slice(0, i) + sect + end.slice(i));
  }
  const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };

  async function convert(file, { mode = "edit", password = "", onProgress } = {}) {
    await ready();
    const doc = await openPdf(file, password);
    const media = [], body = [], cache = new Map();
    let preview = null, pictured = 0, textPages = 0;
    picId = 0;
    const addMedia = (bytes, ext) => { const n = media.length + 1, m = { rel: "rIdImg" + n, name: `image${n}.${ext}`, bytes }; media.push(m); return m; };
    const pagePicture = async (page, w, h, n) => {
      const c = await renderPage(page, 150 / 72);
      const m = addMedia(await blobBytes(c, "image/jpeg", 0.85), "jpeg");
      c.width = c.height = 0;
      return `<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${pictureRun(m.rel, w, h * 0.985, "Page " + n)}</w:p>`;
    };
    try {
      const count = doc.numPages;
      for (let i = 1; i <= count; i++) {
        onProgress && onProgress(i - 1, count, `Page ${i} of ${count}`);
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 1 }), W = vp.width, H = vp.height, last = i === count;
        if (!preview) {
          const c = await renderPage(page, 360 / W);
          preview = c.toDataURL("image/jpeg", 0.85);
          c.width = c.height = 0;
        }
        if (mode === "exact") {
          endPage(body, [await pagePicture(page, W, H, i)], last, W, H, NO_MARGIN);
          pictured++;
          page.cleanup();
          continue;
        }
        const ops = await page.getOperatorList();
        const tc = await page.getTextContent();
        const items = [];
        for (const it of tc.items) {
          if (!it.str || !it.str.trim()) continue;
          const t = pdfjsLib.Util.transform(vp.transform, it.transform);
          const size = Math.hypot(t[2], t[3]);
          if (!(size > 0.5)) continue;
          const rot = Math.abs(t[1]) > size * 0.05 || Math.abs(t[2]) > size * 0.05;
          const f = fontInfo(page, it.fontName, tc.styles);
          items.push({ x: t[4], y: t[5], w: rot ? size * it.str.length * 0.5 : it.width * (vp.scale || 1), size, str: it.str, bold: f.bold, italic: f.italic, font: f.family, rot });
        }
        // Filled-in form fields
        try {
          for (const a of await page.getAnnotations()) {
            if (a.subtype !== "Widget" || a.fieldType !== "Tx" || typeof a.fieldValue !== "string" || !a.fieldValue.trim()) continue;
            const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
            const size = clamp(Math.abs(y2 - y1) * 0.7, 6, 14);
            a.fieldValue.split("\n").forEach((l, k) => l.trim() && items.push({ x: Math.min(x1, x2) + 2, y: Math.min(y1, y2) + size * (1.1 + k * 1.2), w: l.length * size * 0.5, size, str: l, bold: false, italic: false, font: "Arial" }));
          }
        } catch (e) { /* no form */ }

        // Some PDFs carry text the computer can't read back (letters mapped to odd symbols); such a page
        // would come out as gibberish, so it is kept as a picture instead
        const chars = items.map((t) => t.str).join("").replace(/\s+/g, "");
        const odd = (chars.match(/[\u0180-\u036f\u0370-\u0377\u037a-\u0385\ue000-\uf8ff\ufffd\u0000-\u001f]/g) || []).length;
        if (chars.length && odd > chars.length * 0.12) items.length = 0;
        if (!items.length) {
          // A scan or a drawing with no text: keep the page as a picture
          endPage(body, [await pagePicture(page, W, H, i)], last, W, H, NO_MARGIN);
          pictured++;
          page.cleanup();
          continue;
        }
        textPages++;
        const xs = items.filter((t) => !t.rot);
        const minX = Math.min(...xs.map((t) => t.x)), maxR = Math.max(...xs.map((t) => t.x + t.w));
        const minY = Math.min(...xs.map((t) => t.y - t.size)), maxY = Math.max(...xs.map((t) => t.y));
        const m = { left: clamp(minX, 18, 108), right: clamp(W - maxR, 18, 108), top: clamp(minY, 18, 96), bottom: clamp(H - maxY - 6, 18, 72) };
        const contentW = Math.max(72, W - m.left - m.right);
        // Reading order: with two columns the page is cut into bands at the lines that cross both columns
        // (titles, wide figures), and each band is read left column first, then right
        const g = gutter(items, m.left, contentW);
        const colOf = (x, w) => (!g ? 0 : x + w <= g + 2 ? 1 : x >= g - 2 ? 2 : 0);
        // a line with any piece across the gap belongs to neither column as a whole (titles, author lists)
        if (g) {
          for (const t of items) t.c = t.rot ? 0 : colOf(t.x, t.w);
          const byY = items.filter((t) => !t.rot).sort((a, b) => a.y - b.y);
          for (let a = 0; a < byY.length;) {
            let b = a + 1;
            while (b < byY.length && byY[b].y - byY[a].y < Math.max(byY[a].size, byY[b].size) * 0.75) b++;
            const row = byY.slice(a, b), ry = Math.round(Math.max(...row.map((t) => t.y)));
            if (row.some((t) => t.c === 0)) row.forEach((t) => (t.c = 0));
            row.forEach((t) => (t.ry = ry));
            a = b;
          }
        }
        // Pictures, in reading order with the text; a picture behind the whole page (a scan under its text) is left out
        const imgs = placedImages(ops, vp.transform).filter((im) => im.w >= 12 && im.h >= 12 && im.w * im.h <= W * H * 0.85);
        const spanYs = g ? [...new Set([...items.filter((t) => !t.rot && t.c === 0).map((t) => t.ry),
          ...imgs.filter((im) => colOf(im.x, im.w) === 0).map((im) => Math.round(im.y + im.h))])].sort((a, b) => a - b) : [];
        const place = (x, w, y, c) => {
          const col = c === undefined ? colOf(x, w) : c, above = spanYs.filter((v) => v < y - 1).length;
          return { band: col ? above : above + (spanYs.some((v) => Math.abs(v - y) <= 1) ? 1 : 0), col };
        };
        const groups = new Map();
        for (const t of items) {
          const k = g ? place(t.x, t.w, t.rot ? t.y : t.ry, t.c) : { band: 0, col: 0 }, id = k.band + ":" + k.col;
          if (!groups.has(id)) groups.set(id, { ...k, items: [] });
          groups.get(id).items.push(t);
        }
        const blocks = [];
        for (const gr of groups.values()) {
          const [l, w] = gr.col === 1 ? [m.left, g - m.left - 6] : gr.col === 2 ? [g + 6, m.left + contentW - g - 6] : [m.left, contentW];
          for (const b of paragraphs(gr.items, l, w)) blocks.push({ ...b, band: gr.band, col: gr.col });
        }

        for (const im of imgs) {
          let entry = im.id ? cache.get(im.id) : null;
          if (!entry) {
            const obj = im.img || await getObj(page, im.id);
            const c = imageCanvas(obj);
            if (!c) continue;
            let src = c;
            const k = Math.min(1, 2400 / Math.max(c.width, c.height));
            if (k < 1) { src = document.createElement("canvas"); src.width = Math.round(c.width * k); src.height = Math.round(c.height * k); src.getContext("2d").drawImage(c, 0, 0, src.width, src.height); }
            const px = src.getContext("2d").getImageData(0, 0, src.width, src.height).data;
            let alpha = false;
            for (let j = 3; j < px.length; j += 4) if (px[j] < 250) { alpha = true; break; }
            const mm = alpha ? addMedia(await blobBytes(src, "image/png"), "png") : addMedia(await blobBytes(src, "image/jpeg", 0.9), "jpeg");
            entry = mm;
            if (im.id) cache.set(im.id, mm);
            c.width = c.height = 0;
            if (src !== c) src.width = src.height = 0;
          }
          const where = place(im.x, im.w, im.y + im.h);
          const scale = Math.min(1, (where.col ? contentW / 2 : contentW) / im.w);
          const centered = Math.abs(im.x + im.w / 2 - W / 2) < W * 0.06;
          const ind = !centered && im.x - m.left > 4 ? `<w:ind w:left="${twip(Math.min(im.x - m.left, contentW - im.w * scale))}"/>` : "";
          blocks.push({ ...where, y: im.y, xml: `<w:p><w:pPr><w:spacing w:after="80"/>${ind}${centered ? '<w:jc w:val="center"/>' : ""}</w:pPr>${pictureRun(entry.rel, im.w * scale, im.h * scale, entry.name)}</w:p>` });
        }
        blocks.sort((a, b) => a.band - b.band || a.col - b.col || a.y - b.y);
        endPage(body, blocks.map((b) => b.xml), last, W, H, m);
        page.cleanup();
      }
      onProgress && onProgress(count, count, "Saving…");
      const bytes = await makeDocx(body.join(""), media, file.name.replace(/\.pdf$/i, ""));
      return { bytes, pages: count, preview, pictured, textPages };
    } finally {
      doc.destroy();
    }
  }

  window.PdfToWord = { convert, isPdfFile: (f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf" };
})();
