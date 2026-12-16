import { app, ipcMain, type BrowserWindow } from 'electron'
import electronUpdater from 'electron-updater'

// Обновления лаунчера прямо в программе (electron-updater).
// Лаунчер сам проверяет новую версию, показывает плашку, по кнопке скачивает обновление и перезапускается.
// Скачивается только изменившаяся часть файлов, а не весь установщик заново.
// Откуда берутся обновления, задаёт блок publish в настройках electron-builder (см. RELEASE.md).

const { autoUpdater } = electronUpdater

export type UpdateState = {
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'error'
  current: string
  version?: string
  notes?: string
  percent?: number
  speed?: number
  error?: string
}

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

// описание обновления из GitHub приходит с HTML: оставляем чистый текст
function plainNotes(raw: unknown): string {
  const text = Array.isArray(raw)
    ? raw.map((n) => (typeof n === 'string' ? n : String((n as { note?: string })?.note ?? ''))).join('\n')
    : typeof raw === 'string'
      ? raw
      : ''
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600)
}

export function registerUpdater(getWin: () => BrowserWindow | null, isBusy: () => boolean) {
  let state: UpdateState = { status: 'idle', current: app.getVersion() }
  let manual = false // проверку запустил пользователь: об ошибках сообщаем, при фоновой проверке молчим

  const set = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch, current: app.getVersion() }
    const win = getWin()
    if (win && !win.isDestroyed()) win.webContents.send('update:state', state)
  }

  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('update:get', () => state)

  // В режиме разработки обновлять нечего
  if (!app.isPackaged) {
    ipcMain.handle('update:check', () => state)
    ipcMain.handle('update:download', () => ({ ok: false, error: 'dev' }))
    ipcMain.handle('update:install', () => ({ ok: false, error: 'dev' }))
    return
  }

  autoUpdater.autoDownload = false // сначала плашка, скачивает пользователь
  autoUpdater.autoInstallOnAppQuit = true // скачанное обновление поставится и при обычном закрытии лаунчера
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: undefined }))
  autoUpdater.on('update-not-available', () => set({ status: 'none' }))
  autoUpdater.on('update-available', (info) =>
    set({ status: 'available', version: info.version, notes: plainNotes(info.releaseNotes), percent: 0 }),
  )
  autoUpdater.on('download-progress', (p) =>
    set({ status: 'downloading', percent: Math.round(p.percent), speed: Math.round(p.bytesPerSecond) }),
  )
  autoUpdater.on('update-downloaded', (info) => set({ status: 'downloaded', version: info.version, percent: 100 }))
  autoUpdater.on('error', (err) => {
    console.error('UPDATER ERROR:', err)
    const wasDownloading = state.status === 'downloading'
    if (manual || wasDownloading) set({ status: 'error', error: err instanceof Error ? err.message : String(err) })
    else set({ status: 'idle' })
  })

  const check = async (userAction: boolean) => {
    if (state.status === 'downloading' || state.status === 'downloaded') return state
    manual = userAction
    try {
      await autoUpdater.checkForUpdates()
    } catch (err) {
      console.error('UPDATE CHECK FAILED:', err)
    }
    return state
  }

  ipcMain.handle('update:check', () => check(true))

  ipcMain.handle('update:download', async () => {
    if (state.status !== 'available') return { ok: false, error: 'no update' }
    manual = true
    try {
      set({ status: 'downloading', percent: 0 })
      await autoUpdater.downloadUpdate()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('update:install', () => {
    if (state.status !== 'downloaded') return { ok: false, error: 'not downloaded' }
    // при запущенной игре перезапускать лаунчер нельзя
    if (isBusy()) return { ok: false, error: 'busy' }
    autoUpdater.quitAndInstall(true, true)
    return { ok: true }
  })

  // Фоновые проверки: через несколько секунд после запуска и дальше раз в несколько часов
  setTimeout(() => void check(false), 8000)
  setInterval(() => void check(false), CHECK_EVERY_MS)
}