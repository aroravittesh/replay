// Minimal, safe bridge for the renderer: start provider sign-in in the system browser.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("replay", {
  isApp: true,
  oauth: (provider) => ipcRenderer.invoke("replay:oauth", provider),
});
