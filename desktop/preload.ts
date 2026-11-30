const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("yanfieldDesktop", {
  getInfo: () => ipcRenderer.invoke("yanfield:get-info"),
  setPortable: (enabled) => ipcRenderer.invoke("yanfield:set-portable", Boolean(enabled)),
  setAutoCheckUpdates: (enabled) => ipcRenderer.invoke("yanfield:set-auto-check-updates", Boolean(enabled)),
  checkForUpdates: () => ipcRenderer.invoke("yanfield:check-for-updates"),
})
