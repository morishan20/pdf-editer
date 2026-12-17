// My Tools desktop app (Mac, Windows, Linux).
// Serves the bundled website from app://tools/ so nothing is downloaded, and sends the
// cross-origin isolation headers that unlock SharedArrayBuffer for the multi-core ffmpeg engine.
const { app, BrowserWindow, protocol, shell, Menu, dialog, session } = require("electron");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const SITE = path.join(__dirname, "site");
const ORIGIN = "app://tools";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp3": "audio/mpeg",
  ".mkv": "video/x-matroska",
  ".pdf": "application/pdf",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".gz": "application/gzip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
]);

// Give big PDFs and long recordings room to work
app.commandLine.appendSwitch("js-flags", "--max-old-space-size=8192");

function serve(request) {
  const url = new URL(request.url);
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.normalize(path.join(SITE, rel));
  if (!file.startsWith(SITE + path.sep)) return new Response("Not found", { status: 404 });
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (e) {
    return new Response("Not found", { status: 404 });
  }
  if (!stat.isFile()) return new Response("Not found", { status: 404 });
  const headers = {
    "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
    "Content-Length": String(stat.size),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "credentialless",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers });
}

function isOurs(u) {
  return typeof u === "string" && u.startsWith(ORIGIN + "/");
}

function createWindow(page = "index.html") {
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 380,
    minHeight: 500,
    backgroundColor: "#000000",
    title: "My Tools",
    icon: path.join(SITE, "icons", "icon-512.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // Keep converting at full speed when the window is in the background
      backgroundThrottling: false,
    },
  });
  win.once("ready-to-show", () => win.show());

  // Links to other websites open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) {
      createWindow(new URL(url).pathname.slice(1));
    } else if (/^https?:/.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!isOurs(url) && !url.startsWith("blob:")) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });

  // Pages with unsaved work ask before they're left ("beforeunload"). Electron cancels silently
  // unless the app asks the person, which made closing, quitting and navigating look stuck.
  win.webContents.on("will-prevent-unload", (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Keep editing", "Discard changes"],
      defaultId: 0,
      cancelId: 0,
      message: "You have unsaved changes",
      detail: "If you leave now, your changes will be lost.",
    });
    if (choice === 1) e.preventDefault(); // here preventDefault means "leave anyway"
  });

  // Loading is aborted when the person chooses "Keep editing"; that's expected
  win.loadURL(`${ORIGIN}/${page}`).catch(() => {});
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    protocol.handle("app", serve);

    // Tell the page whether a download was really saved, so cancelling the Save window
    // doesn't mark edits as saved (see myToolsDesktop.waitForDownload in preload.js)
    session.defaultSession.on("will-download", (_e, item, contents) => {
      item.once("done", (_ev, state) => {
        if (contents && !contents.isDestroyed()) contents.send("mytools:download-done", { filename: item.getFilename(), state });
      });
    });

    const isMac = process.platform === "darwin";
    const pages = [
      ["Home", "index.html"],
      ["PDF editor", "pdf.html"],
      ["Video converter", "video.html"],
      ["Audio editor", "audio-editor.html"],
      ["Audio converter", "audio-converter.html"],
      ["Image converter", "image.html"],
      ["PDF to Word", "pdf-to-word.html"],
    ];
    const go = (page) => {
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
      if (win) win.loadURL(`${ORIGIN}/${page}`).catch(() => {}); // rejects if the person keeps editing
      else createWindow(page);
    };
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(isMac ? [{ role: "appMenu" }] : []),
        {
          label: "File",
          submenu: [
            { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => createWindow() },
            { type: "separator" },
            isMac ? { role: "close" } : { role: "quit" },
          ],
        },
        { role: "editMenu" },
        {
          label: "Tools",
          submenu: pages.map(([label, page], i) => ({ label, accelerator: `CmdOrCtrl+${i + 1}`, click: () => go(page) })),
        },
        {
          label: "View",
          submenu: [
            { role: "reload" },
            { role: "forceReload" },
            { role: "toggleDevTools" },
            { type: "separator" },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { type: "separator" },
            { role: "togglefullscreen" },
          ],
        },
        { role: "windowMenu" },
      ])
    );

    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
