// Lets the pages know they are running inside the desktop app.
const { contextBridge, ipcRenderer } = require("electron");

// Downloads finish in the order they were started, so each waiter gets the next result
const waiters = [];
ipcRenderer.on("mytools:download-done", (_e, info) => {
  const resolve = waiters.shift();
  if (resolve) resolve(info);
});

contextBridge.exposeInMainWorld("myToolsDesktop", {
  platform: process.platform,
  // Call just before starting a download; resolves with { filename, state } where state is
  // "completed", "cancelled" (the person closed the Save window) or "interrupted"
  waitForDownload: () => new Promise((resolve) => waiters.push(resolve)),
});
