const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_LISTENER_CHANNELS = new Set([
  'native-theme-changed',
  'update-checking',
  'update-available',
  'update-not-available',
  'update-download-progress',
  'update-downloaded',
  'update-error',
]);

function subscribeChannel(channel, callback) {
  if (typeof callback !== 'function' || !ALLOWED_LISTENER_CHANNELS.has(channel)) {
    return () => {};
  }
  // Never leak raw IpcRendererEvent / sender objects to the renderer
  const subscription = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, subscription);
  return () => ipcRenderer.removeListener(channel, subscription);
}

contextBridge.exposeInMainWorld('electronAPI', {
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.send('check-for-updates'),
  quitAndInstall: () => ipcRenderer.send('quit-and-install'),
  switchProfile: (profile) => ipcRenderer.send('switch-profile', profile),
  getNativeTheme: () => ipcRenderer.invoke('get-native-theme'),
  onThemeChanged: (callback) => subscribeChannel('native-theme-changed', callback),
  onUpdateChecking: (callback) => subscribeChannel('update-checking', callback),
  onUpdateAvailable: (callback) => subscribeChannel('update-available', callback),
  onUpdateNotAvailable: (callback) => subscribeChannel('update-not-available', callback),
  onUpdateDownloadProgress: (callback) => subscribeChannel('update-download-progress', callback),
  onUpdateDownloaded: (callback) => subscribeChannel('update-downloaded', callback),
  onUpdateError: (callback) => subscribeChannel('update-error', callback),
  removeListeners: (channel) => {
    if (ALLOWED_LISTENER_CHANNELS.has(channel)) {
      ipcRenderer.removeAllListeners(channel);
    }
  },
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
});

contextBridge.exposeInMainWorld('electron', {
  onThemeChanged: (callback) => subscribeChannel('native-theme-changed', callback),
});
