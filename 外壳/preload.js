// preload.js —— 渲染层与主进程之间的白名单桥
// 原则：渲染层拿不到 Node，只能调这里显式暴露的方法。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shell', {
  // 窗口控制（无边框窗口自己画按钮）
  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMax: () => ipcRenderer.invoke('win:toggleMax'),
  close: () => ipcRenderer.invoke('win:close'),

  // 环境信息（版本、路径）
  info: () => ipcRenderer.invoke('app:info'),

  // 启动失败页的两个按钮（第 4 期）
  bootRetry: () => ipcRenderer.invoke('boot:retry'),
  bootQuit: () => ipcRenderer.invoke('boot:quit'),
});
