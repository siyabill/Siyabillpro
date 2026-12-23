const { app, protocol, net, BrowserWindow, dialog, ipcMain, nativeTheme, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { autoUpdater } = require('electron-updater');
const log = require('electron-log');
// WhatsApp Server dependencies removed

process.on('uncaughtException', (err) => {
  log.error('[Main] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  log.error('[Main] Unhandled Rejection:', reason);
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return ['https:', 'mailto:', 'tel:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function isTrustedIpcSender(event, isDevMode = !app.isPackaged) {
  const senderUrl = event?.senderFrame?.url;
  if (!senderUrl) return false;
  return isTrustedAppOrigin(senderUrl, isDevMode);
}

const APP_CSP = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "connect-src 'self' https://zqatplurzspvszsnnwvn.supabase.co wss://zqatplurzspvszsnnwvn.supabase.co https://*.sentry.io https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://va.vercel-scripts.com https://*.google-analytics.com",
  "script-src 'self' https://va.vercel-scripts.com https://www.googletagmanager.com",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
].join('; ');

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', APP_CSP);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const body = response.status === 204 || response.status === 304 ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function sanitizeConsoleMessage(rawMessage) {
  const redacted = String(rawMessage ?? '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');
  const MAX_LEN = 500;
  return redacted.length > MAX_LEN ? `${redacted.slice(0, MAX_LEN)}...[truncated]` : redacted;
}

const ALLOWED_PROFILES = new Set(['profile-fix-v6']);

function isTrustedAppOrigin(originOrUrl, isDevMode) {
  try {
    if (!originOrUrl) return false;
    const parsed = new URL(originOrUrl);
    if (parsed.origin === 'app://localhost') return true;
    if (isDevMode && (parsed.origin === 'http://localhost:5173' || parsed.origin === 'http://127.0.0.1:5173')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedAppNavigation(rawUrl, isDevMode) {
  if (!rawUrl || rawUrl === 'about:blank') return true;
  return isTrustedAppOrigin(rawUrl, isDevMode);
}



// Register 'app' scheme as privileged to solve Dexie/IndexedDB origin security without disabling web security
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      allowServiceWorkers: true
    }
  }
]);

// Configure logging for auto-updater
log.transports.file.level = 'info';
autoUpdater.logger = log;
// Enable experimental Web Platform features (for Web Serial API compatibility)
app.commandLine.appendSwitch('enable-experimental-web-platform-features');
// Fix Supabase LockManager issue in Electron (Navigator LockManager null lock)
app.commandLine.appendSwitch('enable-features', 'WebLocks');

let mainWindow;

const profileConfigFile = path.join(app.getPath('userData'), 'active_profile.json');
let profileName = 'profile-fix-v6';

// Bypass old potentially locked active_profile.json to ensure instant boot
try {
  fs.writeFileSync(profileConfigFile, JSON.stringify({ profile: profileName }));
} catch (e) {
  console.error('Error writing profile config:', e);
}

app.setPath('userData', path.join(app.getPath('userData'), profileName));

// Window state manager
const windowStateFile = path.join(app.getPath('userData'), 'window_state.json');
let windowState = {
  width: 1200,
  height: 800,
  isMaximized: false
};

try {
  if (fs.existsSync(windowStateFile)) {
    const parsed = JSON.parse(fs.readFileSync(windowStateFile, 'utf-8'));
    if (parsed && typeof parsed === 'object') {
      const w = Number(parsed.width);
      const h = Number(parsed.height);
      windowState = {
        width: Number.isFinite(w) ? Math.min(4096, Math.max(400, w)) : 1200,
        height: Number.isFinite(h) ? Math.min(4096, Math.max(300, h)) : 800,
        isMaximized: Boolean(parsed.isMaximized),
      };
    }
  }
} catch (e) {
  console.error('Error reading window state:', e);
}

function saveWindowState() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bounds = mainWindow.getBounds();
    const isMaximized = mainWindow.isMaximized();
    
    if (!isMaximized) {
      windowState.width = Math.min(4096, Math.max(400, bounds.width));
      windowState.height = Math.min(4096, Math.max(300, bounds.height));
    }
    windowState.isMaximized = isMaximized;
    
    fs.writeFileSync(windowStateFile, JSON.stringify(windowState));
  } catch (e) {
    console.error('Error writing window state:', e);
  }
}

ipcMain.on('switch-profile', (event, newProfile) => {
  if (!isTrustedIpcSender(event)) {
    log.warn('[Main] Rejected switch-profile from untrusted sender');
    return;
  }
  if (typeof newProfile !== 'string' || !ALLOWED_PROFILES.has(newProfile)) {
    log.warn('[Main] Rejected disallowed switch-profile target');
    return;
  }
  try {
    fs.writeFileSync(profileConfigFile, JSON.stringify({ profile: newProfile }));
    app.relaunch();
    app.exit();
  } catch (err) {
    log.error('[Main] Failed to switch profile:', err);
  }
});

function resolveAppIcon() {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'build', 'icon.ico'),
        path.join(process.resourcesPath, 'build', 'icon.png'),
        path.join(__dirname, '..', 'build', 'icon.ico'),
        path.join(__dirname, '..', 'build', 'icon.png'),
      ]
    : [
        path.join(__dirname, '..', 'build', 'icon.ico'),
        path.join(__dirname, '..', 'build', 'icon.png'),
      ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: windowState.width || 1200,
    height: windowState.height || 800,
    show: false, // Hide window initially to prevent blank white screen
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0B0F19' : '#FAFBFC',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, 'preload.js')
    },
    icon: resolveAppIcon()
  });

  mainWindow.removeMenu();

  mainWindow.once('ready-to-show', () => {
    if (windowState.isMaximized) {
      mainWindow.maximize();
    } else {
      mainWindow.show();
    }
    mainWindow.focus();
  });

  // Listen to OS native theme changes and broadcast to renderer
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('native-theme-changed', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
    }
  });

  mainWindow.on('close', () => {
    saveWindowState();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Redirect renderer console messages to electron-log (redacted & truncated; supports Electron 30 and 35+ event shape)
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const isDetailsObj = event && typeof event.message === 'string';
    const rawLevel = isDetailsObj ? event.level : level;
    const rawMessage = isDetailsObj ? event.message : message;
    const rawLine = isDetailsObj ? event.lineNumber : line;
    const rawSourceId = isDetailsObj ? event.sourceId : sourceId;
    const levels = ['debug', 'info', 'warn', 'error'];
    const lvl = typeof rawLevel === 'string' && levels.includes(rawLevel)
      ? rawLevel
      : (levels[rawLevel] || 'info');
    const srcLabel = rawSourceId ? path.basename(rawSourceId) : 'renderer';
    log[lvl](`[Renderer] ${sanitizeConsoleMessage(rawMessage)} (${srcLabel}:${rawLine})`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    log.error('[Main] Renderer process gone:', details?.reason, details?.exitCode);
  });

  // Check if we are in development mode
  const isDev = !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadURL('app://localhost');
  }

    // Auto-select serial port for thermal printer or ask user if multiple
    mainWindow.webContents.session.on('select-serial-port', (event, portList, webContents, callback) => {
      event.preventDefault();
      if (portList && portList.length > 0) {
        if (portList.length === 1) {
          callback(portList[0].portId);
        } else {
          const { dialog } = require('electron');
          const options = {
            type: 'question',
            buttons: portList.map(p => p.displayName ? `${p.portName} - ${p.displayName}` : p.portName).concat(['Cancel']),
            defaultId: 0,
            title: 'Select Printer Port',
            message: 'Multiple COM ports detected. Please select your Thermal Printer port:',
          };
          
          dialog.showMessageBox(mainWindow, options).then(result => {
            if (result.response < portList.length) {
              callback(portList[result.response].portId);
            } else {
              callback('');
            }
          }).catch(err => {
            console.log(err);
            callback('');
          });
        }
      } else {
        const { dialog } = require('electron');
        dialog.showErrorBox('No COM Ports Found', 'Koi bhi COM port detect nahi hua. Kripya check karein ki printer connect hai aur uske Virtual COM (VCP) drivers install hain ya nahi.');
        callback(''); // No ports found
      }
    });

    mainWindow.webContents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      if (permission === 'serial' && isTrustedAppOrigin(requestingOrigin || webContents?.getURL(), isDev)) {
        return true;
      }
      return false;
    });

    mainWindow.webContents.session.setDevicePermissionHandler((details) => {
      if (details.deviceType === 'serial' && isTrustedAppOrigin(details.origin, isDev)) {
        return true;
      }
      return false;
    });
  }

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  // Register custom protocol handler for 'app://' to serve packaged files securely
  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      let decodedPathname;
      try {
        decodedPathname = decodeURIComponent(url.pathname || '/');
      } catch {
        return withSecurityHeaders(new Response('Bad Request', { status: 400 }));
      }
      const relativePath = decodedPathname.replace(/^\/+/, '');
      const distPath = path.resolve(__dirname, '..', 'dist');
      let filePath = path.resolve(distPath, relativePath || 'index.html');

      // Prevent directory traversal & sibling prefix attacks (requires distPath + path.sep)
      if (filePath !== distPath && !filePath.startsWith(distPath + path.sep)) {
        return withSecurityHeaders(new Response('Access Denied', { status: 403 }));
      }

      const ext = path.extname(filePath).toLowerCase();
      return net.fetch(pathToFileURL(filePath).href)
        .then((res) => withSecurityHeaders(res))
        .catch(() => {
          if (!ext || ext === '.html') {
            const indexPath = path.resolve(distPath, 'index.html');
            return net.fetch(pathToFileURL(indexPath).href)
              .then((res) => withSecurityHeaders(res));
          }
          return withSecurityHeaders(new Response('Not Found', { status: 404 }));
        });
    } catch (err) {
      log.error('[Protocol Handle] Error:', err);
      return withSecurityHeaders(new Response('Internal Server Error', { status: 500 }));
    }
  });

  Menu.setApplicationMenu(null);
  createWindow();




  // Check for updates when app is packaged
  if (app.isPackaged) {
    autoUpdater.checkForUpdatesAndNotify();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// IPC for opening external URLs safely in user's default browser
ipcMain.handle('open-external', async (event, url) => {
  if (!isTrustedIpcSender(event)) {
    log.warn('[Main] Rejected open-external from untrusted sender');
    return false;
  }
  if (typeof url === 'string' && isAllowedExternalUrl(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

// App-level handler for all web contents / popups (single centralized enforcement)
app.on('web-contents-created', (event, contents) => {
  const isDevMode = !app.isPackaged;
  contents.setWindowOpenHandler(({ url }) => {
    if (url && isAllowedExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  contents.on('will-navigate', (navEvent, navigationUrl) => {
    if (isAllowedAppNavigation(navigationUrl, isDevMode)) {
      return;
    }
    navEvent.preventDefault();
    if (isAllowedExternalUrl(navigationUrl)) {
      shell.openExternal(navigationUrl);
    }
  });
});

// IPC for App Version
ipcMain.handle('get-app-version', (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Untrusted IPC sender');
  }
  return app.getVersion();
});

// IPC for Native Theme query
ipcMain.handle('get-native-theme', (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Untrusted IPC sender');
  }
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
});

// IPC for Manual Update Check
ipcMain.on('check-for-updates', (event) => {
  if (!isTrustedIpcSender(event)) {
    return;
  }
  if (app.isPackaged) {
    autoUpdater.checkForUpdates();
  } else {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-not-available');
  }
});

ipcMain.on('quit-and-install', (event) => {
  if (!isTrustedIpcSender(event)) {
    return;
  }
  if (!app.isPackaged) {
    return;
  }
  autoUpdater.quitAndInstall();
});

// Auto-Updater Event Listeners
autoUpdater.on('checking-for-update', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-checking');
});

autoUpdater.on('update-available', (info) => {
  log.info('Update available.');
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-available', info);
});

autoUpdater.on('update-not-available', (info) => {
  log.info('Update not available.');
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-not-available', info);
});

autoUpdater.on('download-progress', (progressObj) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-download-progress', progressObj);
});

autoUpdater.on('update-downloaded', (info) => {
  log.info('Update downloaded.');
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-downloaded', info);
  
  const dialogOpts = {
    type: 'info',
    buttons: ['Restart', 'Later'],
    title: 'Application Update',
    message: info.version,
    detail: 'A new version has been downloaded. Restart the application to apply the updates.'
  };

  const parentWin = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : null;
  dialog.showMessageBox(parentWin, dialogOpts).then((returnValue) => {
    if (returnValue.response === 0) {
      autoUpdater.quitAndInstall();
    }
  });
});

autoUpdater.on('error', (err) => {
  log.error('Error in auto-updater. ' + err);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-error', err.message);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  // WhatsApp Server shutdown call removed
});

