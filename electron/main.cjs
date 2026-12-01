const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('node:path')
const { createSecureStore } = require('./secure-store.cjs')

const isDevelopment = !app.isPackaged

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 360,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f7f8fc',
    icon: path.join(__dirname, '..', isDevelopment ? 'public' : 'dist', 'taskey.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  if (isDevelopment) {
    window.loadURL('http://127.0.0.1:5173')
  } else {
    window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

function registerSecureStorageHandlers() {
  const store = createSecureStore(path.join(app.getPath('userData'), 'secure-data.enc'))
  const verifySender = (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('Secure storage request rejected.')
    }
  }

  ipcMain.handle('plana-secure-storage:status', (event) => {
    verifySender(event)
    return store.status()
  })
  ipcMain.handle('plana-secure-storage:initialize', (event, password, data) => {
    verifySender(event)
    return store.initialize(password, data)
  })
  ipcMain.handle('plana-secure-storage:unlock', (event, password) => {
    verifySender(event)
    return store.unlock(password)
  })
  ipcMain.handle('plana-secure-storage:save', (event, password, data) => {
    verifySender(event)
    return store.save(password, data)
  })

}

app.whenReady().then(() => {
  registerSecureStorageHandlers()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
