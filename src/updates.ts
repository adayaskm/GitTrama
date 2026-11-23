import { autoUpdater, dialog, type BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export async function startMsixUpdates(currentWindow: () => BrowserWindow | null, installWhenIdle: () => void) {
  if (process.platform !== 'win32' || !process.windowsStore) return
  const config = await readFile(path.join(process.resourcesPath, 'update-feed.json'), 'utf8')
    .then(text => JSON.parse(text) as { url?: string }).catch(() => null)
  if (!config?.url) return
  let url: URL
  try { url = new URL(config.url) } catch { return }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return

  let checking = false
  let downloaded = false
  autoUpdater.on('error', () => {
    checking = false
    console.error('A consulta de atualização do GitTrama falhou.')
  })
  autoUpdater.on('update-not-available', () => { checking = false })
  autoUpdater.on('update-downloaded', () => {
    downloaded = true
    checking = false
    const window = currentWindow()
    if (!window) return
    void dialog.showMessageBox(window, {
      type: 'info', title: 'Atualização do GitTrama', message: 'Nova versão pronta para instalar.',
      buttons: ['Mais tarde', 'Reiniciar e instalar'], defaultId: 0, cancelId: 0,
    }).then(({ response }) => {
      if (response === 1) installWhenIdle()
    }).catch(() => {})
  })
  try { autoUpdater.setFeedURL({ url: url.href, allowAnyVersion: false }) }
  catch { return }
  const check = () => {
    if (checking || downloaded) return
    checking = true
    try { autoUpdater.checkForUpdates() }
    catch { checking = false }
  }
  setTimeout(check, 30000).unref()
  setInterval(check, 4 * 60 * 60 * 1000).unref()
}
