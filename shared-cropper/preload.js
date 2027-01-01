/**
 * 预加载脚本：用 contextBridge 把主进程能力暴露为 window.cropper.*
 * contextIsolation: true / nodeIntegration: false —— 渲染层拿不到任何 node 能力。
 */
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('cropper', {
  /** 院校清单（id / name / enName / brand） */
  getUniversities: () => ipcRenderer.invoke('tool:getUniversities'),
  /** 生效目录扫描结果 { dir, dirExists, byId } */
  getStatus: () => ipcRenderer.invoke('tool:getStatus'),
  ready: () => ipcRenderer.invoke('tool:ready'),
  /** 保存裁切结果（data 走 ArrayBuffer，比 base64 省内存） */
  saveCrop: (payload) => ipcRenderer.invoke('tool:saveCrop', payload),
  /** 删除已保存的图（进系统回收站，可恢复）。payload = { id, kind, seq?, file? } */
  deleteImage: (payload) => ipcRenderer.invoke('tool:deleteImage', payload),
  /** 在资源管理器中打开生效目录 */
  openDir: () => ipcRenderer.invoke('tool:openDir'),
  /** 路径与常量（排错用） */
  getConfig: () => ipcRenderer.invoke('tool:getConfig')
})
