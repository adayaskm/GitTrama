import { contextBridge, ipcRenderer } from 'electron'
import type { MarcoApi } from './contracts.ts'

const api: MarcoApi = {
  initial: () => ipcRenderer.invoke('marco:initial'),
  browse: () => ipcRenderer.invoke('marco:browse'),
  openRecent: path => ipcRenderer.invoke('marco:recent', path),
  refresh: () => ipcRenderer.invoke('marco:refresh'),
  overview: repo => ipcRenderer.invoke('marco:overview', repo),
  history: (repo, offset, tips) => ipcRenderer.invoke('marco:history', repo, offset, tips),
  diff: (repo, query) => ipcRenderer.invoke('marco:diff', repo, query),
  act: (repo, action) => ipcRenderer.invoke('marco:act', repo, action),
  reviewRemotes: repo => ipcRenderer.invoke('marco:review-remotes', repo),
  reviewConnect: (repo, remote, token) => ipcRenderer.invoke('marco:review-connect', repo, remote, token),
  reviewDisconnect: (repo, remote) => ipcRenderer.invoke('marco:review-disconnect', repo, remote),
  reviewList: (repo, remote, page) => ipcRenderer.invoke('marco:review-list', repo, remote, page),
  reviewCreate: (repo, remote, draft) => ipcRenderer.invoke('marco:review-create', repo, remote, draft),
  reviewOpen: (repo, remote, number) => ipcRenderer.invoke('marco:review-open', repo, remote, number),
  onChanged: listener => {
    const handler = (_event: unknown, kind: unknown) => { if (kind === 'files' || kind === 'refs') listener(kind) }
    ipcRenderer.on('marco:changed', handler)
    return () => { ipcRenderer.removeListener('marco:changed', handler) }
  },
  onProgress: listener => {
    const handler = (_event: unknown, value: unknown) => {
      if (value === null) return listener(null)
      const item = value as { action?: unknown; line?: unknown }
      if ((item.action === 'fetch' || item.action === 'pull' || item.action === 'push') && typeof item.line === 'string') {
        listener({ action: item.action, line: item.line })
      }
    }
    ipcRenderer.on('marco:progress', handler)
    return () => { ipcRenderer.removeListener('marco:progress', handler) }
  },
  cancel: () => ipcRenderer.invoke('marco:cancel'),
  trust: directory => ipcRenderer.invoke('marco:trust', directory),
  clone: (url, folder) => ipcRenderer.invoke('marco:clone', url, folder),
  init: () => ipcRenderer.invoke('marco:init'),
  files: repo => ipcRenderer.invoke('marco:files', repo),
  fileLog: (repo, path) => ipcRenderer.invoke('marco:file-log', repo, path),
  blame: (repo, path, revision) => ipcRenderer.invoke('marco:blame', repo, path, revision),
  search: (repo, query, mode) => ipcRenderer.invoke('marco:search', repo, query, mode),
  commitRange: (repo, base) => ipcRenderer.invoke('marco:range', repo, base),
  undoState: repo => ipcRenderer.invoke('marco:undo-state', repo),
  undo: (repo, direction) => ipcRenderer.invoke('marco:undo', repo, direction),
}
contextBridge.exposeInMainWorld('marco', api)
