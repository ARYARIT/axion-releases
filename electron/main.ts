import './dataDir' // ДОЛЖЕН быть первым: подменяет папку данных до того, как её прочитают остальные
import { runGpuTrial } from './gpuBackend' // сразу после dataDir: переключатели графики (OpenGL/DirectX) задаются до запуска приложения
import { app, BrowserWindow, desktopCapturer, ipcMain, session, systemPreferences } from 'electron'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { registerLauncher } from './launcher'
import { registerMicrosoft } from './microsoft'
import { registerContent } from './content'
import { registerContentDetails } from './content-details'
import { registerCrashLogs } from './crash-logs'
import { registerCatalog } from './catalog'
import { registerShare } from './share'
import { registerMrpack } from './mrpack'
import { getLoaderVersions } from './loader-versions'
import { HORIZON_MC } from './horizon'
import { registerSettingsIpc, registerSettingsScheme } from './settings'
import { registerMojangSkin } from './mojangSkin'
import { registerSkinLoader } from './skinLoader'
import { getOverlayWin, registerOverlay } from './overlay'
import { registerPerf } from './perf'
import { registerLiveAvatar } from './liveAvatar'
import { registerShots } from './shots'
import { registerBadges } from './badges'
import { registerOverlayFriends } from './overlayFriends'
import { registerServers } from './servers'
import { initWindowMode, isBackgroundOnly, showLauncher, takeStartHidden } from './windowMode'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.APP_ROOT = path.join(__dirname, '..')

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, 'public')
  : RENDERER_DIST

// схема nexus-asset:// для своих фонов и шрифтов регистрируется до app.whenReady()
registerSettingsScheme()

// второй запуск (ярлык, пока лаунчер в трее) не открывает копию, а показывает окно
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  console.log('Лаунчер уже запущен (возможно, свёрнут в трей): эта копия закрывается. Закрой старый процесс и запусти снова')
  app.quit()
}
else app.on('second-instance', () => showLauncher())

let win: BrowserWindow | null = null

function createWindow() {
  // запуск с --hidden (автозапуск) стартует свёрнутым в трей
  const startHidden = takeStartHidden()
  win = new BrowserWindow({
    show: !startHidden,
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 650,

    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#10090b',

    icon: path.join(process.env.VITE_PUBLIC!, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),

    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // чтобы рингтон входящего звонка играл, даже если пользователь ещё не кликал в окне
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  win.on('closed', () => {
    win = null
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

ipcMain.handle('window-minimize', () => {
  win?.minimize()
})

ipcMain.handle('window-maximize', () => {
  if (!win) return
  if (win.isMaximized()) {
    win.unmaximize()
  } else {
    win.maximize()
  }
})

ipcMain.handle('window-close', () => {
  win?.close()
})

// ---------- Демонстрация экрана в звонке ----------
// Окно выбора экрана/окна рисует сам лаунчер (ScreenPicker). Здесь мы отдаём список источников
// и запоминаем выбранный: его подставит обработчик getDisplayMedia ниже.
let pendingScreenSource: string | null = null

ipcMain.handle('screen:sources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    })
    return sources
      .filter((s) => !s.thumbnail.isEmpty())
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumb: s.thumbnail.toDataURL(),
      }))
  } catch (err) {
    console.error('SCREEN SOURCES FAILED:', err)
    return []
  }
})

ipcMain.handle('screen:select', (_e, id: string | null) => {
  pendingScreenSource = typeof id === 'string' ? id : null
})

function registerDisplayMedia() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const id = pendingScreenSource
    pendingScreenSource = null
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] })
      const source = (id && sources.find((s) => s.id === id)) || null
      if (!source) {
        // ничего не выбрано: отказ, getDisplayMedia вернёт ошибку
        callback({} as Electron.Streams)
        return
      }
      callback({ video: source })
    } catch (err) {
      console.error('DISPLAY MEDIA FAILED:', err)
      callback({} as Electron.Streams)
    }
  })
}

ipcMain.handle('system:ram', () => Math.floor(os.totalmem() / 1024 / 1024))

let versionsCache: string[] | null = null
ipcMain.handle('loaders:versions', (_e, loader: string) =>
  loader === 'rust' ? [HORIZON_MC] : getLoaderVersions(loader),
)
ipcMain.handle('mc:versions', async () => {
  if (versionsCache) return versionsCache
  try {
    const res = await fetch('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { versions: { id: string; type: string }[] }
    const releases = json.versions.filter((v) => v.type === 'release').map((v) => v.id)
    const end = releases.indexOf('1.7.10')
    versionsCache = end >= 0 ? releases.slice(0, end + 1) : releases
    return versionsCache
  } catch (err) {
    console.error('MC VERSIONS FAILED:', err)
    return [] as string[]
  }
})

type Db = typeof import('./db')

// квесты показываются и в лаунчере, и в оверлее (отдельное окно): событие уходит во все окна сразу
function broadcastQuestsChanged() {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('quests:changed')
  }
}

function registerDbHandlers(db: Db) {
  ipcMain.handle('profiles:list', () => db.getProfiles())
  ipcMain.handle('profiles:create', (_e, nick: string) => db.createProfile(nick))
  ipcMain.handle('profiles:ensure', (_e, rid: string, nick: string) => db.ensureProfile(rid, nick))
  ipcMain.handle('quests:today', (_e, pid: number) => db.getTodayQuests(pid))
  ipcMain.handle('quests:complete', async (_e, pid: number, qid: number) => {
    const res = await db.completeQuest(pid, qid)
    // награду забрали в одном окне: остальные (профиль, оверлей) обновляются сразу
    broadcastQuestsChanged()
    return res
  })
  // ежедневные задания: живое обновление, серия и события из интерфейса
  db.quests.setNotifier(broadcastQuestsChanged)
  ipcMain.handle('quests:streak', (_e, pid: number) => db.quests.getStreak(pid))
  ipcMain.handle('quests:streak-remote', (_e, rid: string) => db.quests.getStreakRemote(rid))
  ipcMain.handle('quests:event', (_e, rid: string, metric: string, value: number) =>
    db.quests.recordRemote(rid, metric, value),
  )
  ipcMain.handle('xp:add', (_e, pid: number, amount: number) => db.addXp(pid, amount))
  ipcMain.handle('playtime:add', (_e, pid: number, sec: number) => db.addPlaytime(pid, sec))

  ipcMain.handle('modpacks:list', (_e, pid: number) => db.listModpacks(pid))
  ipcMain.handle('modpacks:create', (_e, pid: number, input: any) => db.createModpack(pid, input))
  ipcMain.handle('modpacks:update', (_e, id: number, input: any) => db.updateModpack(id, input))
  ipcMain.handle('modpacks:delete', (_e, id: number) => db.deleteModpack(id))
  ipcMain.handle('modpacks:favorite', (_e, id: number, value: boolean) =>
    db.setModpackFavorite(id, value),
  )

  registerLauncher(db, () => win)
  registerCatalog(db, () => win)
  registerShare(db, () => win)
  registerMrpack(db, () => win)
  registerShots(db, () => win)
  registerBadges(db, () => win)
}

app.on('window-all-closed', () => {
  // режим «закрывать лаунчер при запуске игры»: окна нет, но процесс живёт, пока идёт игра
  if (isBackgroundOnly()) return
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.whenReady().then(async () => {
  if (!gotLock) return
  initWindowMode({ getWin: () => win, createWindow })
  // macOS: запрос доступа к микрофону для голосовых звонков
  if (process.platform === 'darwin') {
    try {
      await systemPreferences.askForMediaAccess('microphone')
    } catch (err) {
      console.error('MIC ACCESS FAILED:', err)
    }
  }
  try {
    const db = await import('./db')
    db.initDb()
    registerDbHandlers(db)
    console.log('DB OK')
  } catch (err) {
    console.error('DB INIT FAILED:', err)
  }
  registerSettingsIpc()
  registerMojangSkin()
  registerSkinLoader()
  registerMicrosoft(() => win)
  registerContent()
  registerContentDetails()
  registerCrashLogs()
  registerDisplayMedia()
  registerOverlay(() => win)
  registerLiveAvatar() // живой аватар: renderer просит данные об игроке, perf.ts их пересылает
  // метрики производительности: порт для мода-помощника открываем до первого запуска игры
  await registerPerf(getOverlayWin)
  registerOverlayFriends(() => win)
  registerServers(() => win)
  createWindow()
  // первый запуск нового режима графики: системное окно «всё работает?» (виден даже при чёрном экране)
  runGpuTrial()
})