// Lets the pages know they are running inside the desktop app.
const { contextBridge, ipcRenderer } = require("electron");

// Each finished download goes to the waiter for that file name; if none matches
// (the name was changed for the disk), to the oldest waiter, as downloads mostly finish in order
const waiters = [];
ipcRenderer.on("mytools:download-done", (_e, info) => {
  if (!waiters.length) return;
  let i = waiters.findIndex((w) => w.name && w.name === info.filename);
  if (i < 0) i = 0;
  const [w] = waiters.splice(i, 1);
  w.resolve(info);
});

contextBridge.exposeInMainWorld("myToolsDesktop", {
  platform: process.platform,
  // Call just before starting a download; resolves with { filename, state } where state is
  // "completed", "cancelled" (the person closed the Save window) or "interrupted"
  waitForDownload: (name) => new Promise((resolve) => waiters.push({ name: name ? String(name) : "", resolve })),
});
