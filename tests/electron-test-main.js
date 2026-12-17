// Starts the desktop app for the tests: "unsaved changes" prompts always discard.
// (Saved files are collected by Playwright over the DevTools connection.)
const { dialog } = require("electron");
const path = require("path");
dialog.showMessageBoxSync = () => 1;
require(path.join(__dirname, "..", "desktop", "main.js"));
