const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("yanfieldDesktop", {
  getInfo: () => ipcRenderer.invoke("yanfield:get-info"),
  setPortable: (enabled: boolean) => ipcRenderer.invoke("yanfield:set-portable", Boolean(enabled)),
  setAutoCheckUpdates: (enabled: boolean) => ipcRenderer.invoke("yanfield:set-auto-check-updates", Boolean(enabled)),
  checkForUpdates: () => ipcRenderer.invoke("yanfield:check-for-updates"),
})
