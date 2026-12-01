import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import {
  clearStoreDatabase,
  initDatabase,
  getLocalDbPath,
  getServiceDbPath,
  sealAllStoreDatabases,
} from './db';
import { registerIpcHandlers } from './ipc';
import { getSession, clearSession, requireAdmin } from './session';
import { startConnectivityMonitor, stopConnectivityMonitor } from './cloud';

let mainWindow: BrowserWindow | null = null;

function getDistDir() {
  // Packaged: <resources>/app.asar/dist
  // Dev build: <project>/dist-electron/../dist
  return app.isPackaged
    ? path.join(app.getAppPath(), 'dist')
    : path.join(__dirname, '../dist');
}

function resolveAppIcon() {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'pharmacounter-icon.ico'),
        path.join(process.resourcesPath, 'pharmacounter-icon.png'),
        path.join(app.getAppPath(), 'build', 'pharmacounter-icon.ico'),
        path.join(app.getAppPath(), 'build', 'pharmacounter-icon.png'),
      ]
    : [
        path.join(__dirname, '../build/pharmacounter-icon.ico'),
        path.join(__dirname, '../build/pharmacounter-icon.png'),
      ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function createWindow() {
  const distDir = getDistDir();
  const indexHtml = path.join(distDir, 'index.html');
  const preloadPath = path.join(__dirname, 'preload.js');
  const iconPath = resolveAppIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    title: 'PharmaCounter',
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Dev server is http://localhost; packaged file:// keeps same-origin for dist assets
      webSecurity: true,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else if (fs.existsSync(indexHtml)) {
    mainWindow.loadFile(indexHtml);
  } else {
    mainWindow.loadURL(
      `data:text/html,<h2 style="font-family:sans-serif;padding:2rem">UI files missing.<br/>Expected: ${indexHtml}</h2>`
    );
  }

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('did-fail-load', code, desc, url);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  try {
    initDatabase();
  } catch (err) {
    dialog.showErrorBox(
      'Database error',
      err instanceof Error ? err.message : String(err)
    );
  }

  registerIpcHandlers();
  startConnectivityMonitor(15000);

  ipcMain.handle('app:getSession', () => getSession());
  ipcMain.handle('app:logout', () => {
    clearSession();
    clearStoreDatabase();
    return { ok: true };
  });

  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (typeof url !== 'string' || !/^(https?:\/\/|sms:|mailto:)/i.test(url)) {
      return { ok: false, error: 'Invalid URL' };
    }
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('backup:export', async () => {
    try {
      requireAdmin();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Admin required' };
    }
    const result = await dialog.showOpenDialog({
      title: 'Choose folder for dual DB backup',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false };
    const dir = result.filePaths[0];
    const stamp = new Date().toISOString().slice(0, 10);
    const localOut = path.join(dir, `medical-store.local-${stamp}.db`);
    const serviceOut = path.join(dir, `medical-store.service-${stamp}.db`);
    fs.copyFileSync(getLocalDbPath(), localOut);
    fs.copyFileSync(getServiceDbPath(), serviceOut);
    return { ok: true, path: dir, local: localOut, service: serviceOut };
  });

  ipcMain.handle('backup:import', async () => {
    try {
      requireAdmin();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Admin required' };
    }
    const localPick = await dialog.showOpenDialog({
      title: 'Restore LOCAL database (inventory/sales)',
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
      properties: ['openFile'],
    });
    if (localPick.canceled || !localPick.filePaths[0]) return { ok: false };

    const servicePick = await dialog.showOpenDialog({
      title: 'Restore SERVICE database (deliveries/chat)',
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
      properties: ['openFile'],
    });
    if (servicePick.canceled || !servicePick.filePaths[0]) return { ok: false };

    fs.copyFileSync(localPick.filePaths[0], getLocalDbPath());
    fs.copyFileSync(servicePick.filePaths[0], getServiceDbPath());
    clearSession();
    app.relaunch();
    app.exit(0);
    return { ok: true };
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopConnectivityMonitor();
  try {
    sealAllStoreDatabases();
  } catch {
    /* ignore */
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  stopConnectivityMonitor();
  try {
    sealAllStoreDatabases();
  } catch {
    /* ignore */
  }
});
