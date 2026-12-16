import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import path from 'node:path'
import { getMainSettings } from './settings'

// Поведение окна лаунчера: трей, автозапуск в свёрнутом виде, реакция на запуск и выход из игры.

type Ctx = { getWin: () => BrowserWindow | null; createWindow: () => void }

let ctx: Ctx | null = null
let tray: Tray | null = null
let backgroundOnly = false // окна нет, процесс живёт, пока идёт игра
let hiddenByGame = false // окно спрятали мы из-за запуска игры
let initialHidden = process.argv.includes('--hidden') // запуск автозапуском

export function initWindowMode(c: Ctx) {
  ctx = c
}

export const isBackgroundOnly = () => backgroundOnly

// нужна иконка public/tray.png (PNG 32x32 или 256x256); без неё окно не прячем, чтобы не потерять его
function createTray(): boolean {
  if (tray) return true
  const icon = nativeImage.createFromPath(path.join(process.env.VITE_PUBLIC ?? '', 'tray.png'))
  if (icon.isEmpty()) {
    console.error('TRAY ICON NOT FOUND: положи public/tray.png')
    return false
  }
  tray = new Tray(icon)
  tray.setToolTip('Axion')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Открыть лаунчер', click: () => showLauncher() },
      { type: 'separator' },
      { label: 'Выйти', click: () => app.quit() },
    ]),
  )
  tray.on('click', () => showLauncher())
  return true
}

function destroyTray() {
  tray?.destroy()
  tray = null
}

// true, если первое окно нужно создать скрытым (автозапуск) и трей для этого готов
export function takeStartHidden(): boolean {
  const want = initialHidden
  initialHidden = false
  return want && createTray()
}

export function showLauncher() {
  backgroundOnly = false
  hiddenByGame = false
  destroyTray()
  const w = ctx?.getWin()
  if (!w || w.isDestroyed()) {
    ctx?.createWindow()
    return
  }
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
}

// вызвать из game:play в момент, когда процесс игры реально стартовал
export function gameStarted() {
  const w = ctx?.getWin()
  if (!w || w.isDestroyed()) return
  const mode = getMainSettings().onGameStart
  if (mode === 'tray') {
    if (!createTray()) return
    hiddenByGame = w.isVisible()
    w.hide()
  } else if (mode === 'close') {
    backgroundOnly = true
    w.destroy()
  }
}

// вызвать из game:play, когда процесс игры завершился (после finishPlay и прочей записи статистики)
export function gameExited(code: number | null) {
  if (backgroundOnly) {
    // нормальный выход: гасим процесс; вылет: показываем лаунчер с логами
    if (code === 0) app.quit()
    else showLauncher()
    return
  }
  if (hiddenByGame) showLauncher()
}