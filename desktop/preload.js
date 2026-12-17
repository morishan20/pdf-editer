// Lets the pages know they are running inside the desktop app.
const { contextBridge } = require("electron");
contextBridge.exposeInMainWorld("myToolsDesktop", { platform: process.platform });
