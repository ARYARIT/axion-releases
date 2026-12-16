import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerAssistant } from './assistant'
import { anyGameRunning, isGamePid } from './gameState'
import { registerMedia } from './media'
import { activeGpuMode, clearGpuFail, getGpuMode, gpuFail, restartApp, setGpuMode } from './gpuBackend'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const DEFAULT_OVERLAY_HOTKEY = 'Shift+F3'

type OverlayTheme = { accent: string; bg: string; radius: number }

const configFile = () => path.join(app.getPath('userData'), 'overlay.json')

let hotkey = DEFAULT_OVERLAY_HOTKEY
let registered = ''
let overlayWin: BrowserWindow | null = null
// тема, которую присылает интерфейс лаунчера (запоминается и между запусками)
let theme: OverlayTheme | null = null
let escOn = false
// оверлей открыт для взаимодействия (окно может быть видимым и при закрытом оверлее, если есть закреплённые окна)
let interactive = false
// есть ли хотя бы одно закреплённое окно (сообщает страница оверлея)
let hasPinned = false
let getMainWin: () => BrowserWindow | null = () => null

const safeColor = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && !/[;{}<>]/.test(v) && v.trim().length > 0

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf-8')) as { hotkey?: unknown; theme?: Partial<OverlayTheme> }
    if (typeof raw.hotkey === 'string' && raw.hotkey.trim()) hotkey = raw.hotkey.trim()
    const t = raw.theme
    if (t && safeColor(t.accent) && safeColor(t.bg)) {
      const r = Number(t.radius)
      theme = { accent: t.accent, bg: t.bg, radius: Number.isFinite(r) ? Math.max(0, Math.min(40, r)) : 0 }
    }
  } catch {
    /* файла ещё нет: берём значения по умолчанию */
  }
}

function saveConfig() {
  try {
    // сохраняем и чужие поля файла (например, gpuFail), а не только хоткей с темой
    let prev: Record<string, unknown> = {}
    try {
      prev = JSON.parse(fs.readFileSync(configFile(), 'utf-8')) ?? {}
    } catch {
      /* файла ещё нет */
    }
    fs.writeFileSync(configFile(), JSON.stringify({ ...prev, hotkey, theme, gpu: getGpuMode() }), 'utf-8')
  } catch (err) {
    console.error('OVERLAY SAVE FAILED:', err)
  }
}

// Нужна хотя бы одна обычная клавиша (не только Ctrl/Shift/Alt)
const MODIFIERS = new Set(['ctrl', 'control', 'cmdorctrl', 'commandorcontrol', 'cmd', 'command', 'alt', 'option', 'altgr', 'shift', 'super', 'meta'])
function validAccelerator(acc: string) {
  const parts = acc.split('+').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return false
  return parts.some((p) => !MODIFIERS.has(p.toLowerCase()))
}

// Esc закрывает оверлей. Игра остаётся активным окном и клавиатура может не доходить до оверлея,
// поэтому пока он открыт, Esc ловится глобально.
function setEscape(on: boolean) {
  if (on === escOn) return
  if (on) {
    try {
      escOn = globalShortcut.register('Escape', closeOverlay)
    } catch {
      escOn = false
    }
  } else {
    globalShortcut.unregister('Escape')
    escOn = false
  }
}

function createOverlay() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const { x, y, width, height } = display.bounds

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // скрытое окно не «засыпает»: таймер из оверлея срабатывает вовремя, даже когда оверлей закрыт
      backgroundThrottling: false,
      // запись голоса и озвучка ассистента работают и пока оверлей скрыт, без клика по странице
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  // поверх полноэкранных окон (игра в «окне без рамки» / borderless)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  // Esc, когда у оверлея есть фокус
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      e.preventDefault()
      closeOverlay()
    }
  })
  win.on('hide', () => {
    interactive = false
    setEscape(false)
  })

  // диагностика: если preload не загрузился, ошибка будет в консоли лаунчера (терминал, где запущен npm run dev)
  win.webContents.on('preload-error', (_e, p, err) => console.error('OVERLAY PRELOAD ERROR:', p, err))
  win.webContents.on('console-message', (...args: any[]) => {
    const e = args[0]
    console.log('OVERLAY PAGE:', e && typeof e === 'object' && 'message' in e ? e.message : args[2])
  })
  // канал «страница → главный процесс» без preload: кнопка закрытия работает, даже если overlayApi недоступен
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('nexus-overlay://close')) closeOverlay()
    else if (url.startsWith('nexus-overlay://pinned/')) hasPinned = url.endsWith('/1')
    else if (url.startsWith('nexus-overlay://peek/')) peekOverlay(url.endsWith('/1'))
    else if (url.startsWith('nexus-overlay://invite-done')) clearInviteKeys()
    return { action: 'deny' }
  })
  // и данные приходят без preload: главный процесс сам кладёт тему и клавишу в страницу
  win.webContents.on('did-finish-load', () => {
    win.webContents
      .executeJavaScript('typeof window.overlayApi')
      .then((t) => console.log('OVERLAY overlayApi in page:', t))
      .catch(() => {})
    void pushToPage()
  })

  const devUrl = process.env['VITE_DEV_SERVER_URL']
  if (devUrl) {
    win.loadURL(new URL('overlay.html', devUrl).toString())
  } else {
    win.loadFile(path.join(process.env.APP_ROOT ?? path.join(__dirname, '..'), 'dist', 'overlay.html'))
  }

  win.on('closed', () => {
    if (overlayWin === win) overlayWin = null
    interactive = false
    hasPinned = false
    setEscape(false)
  })
  return win
}


// ---------- Возврат фокуса в игру (Windows) ----------
// Electron не умеет узнать чужое активное окно, поэтому держим один фоновый PowerShell с user32:
// перед показом оверлея запоминаем окно игры, после закрытия возвращаем в него фокус.
const PS_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($null -eq $l) { break }
  $p = $l.Split(' ')
  if ($p[0] -eq 'get') {
    $fg = [W]::GetForegroundWindow()
    $wp = [uint32]0
    [void][W]::GetWindowThreadProcessId($fg, [ref]$wp)
    $nm = ''
    try { $nm = [System.Diagnostics.Process]::GetProcessById([int]$wp).ProcessName } catch {}
    [Console]::Out.WriteLine('H ' + $p[1] + ' ' + $fg.ToInt64() + ' ' + $wp + ' ' + $nm)
    [Console]::Out.Flush()
  } elseif ($p[0] -eq 'set') {
    $h = [IntPtr]([int64]$p[1])
    if ([W]::IsWindow($h)) {
      [W]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
      [W]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
      if ([W]::IsIconic($h)) { [void][W]::ShowWindow($h, 9) }
      [void][W]::SetForegroundWindow($h)
    }
  }
}
`

let ps: ReturnType<typeof spawn> | null = null
let psBuf = ''
let reqId = 0
const psWaiters = new Map<number, (hwnd: string) => void>()
let prevHwnd: string | null = null
// процесс окна, которое было активным в момент последнего запроса (null: узнать не удалось)
let fgInfo: { pid: number; name: string } | null = null
let opening = false

function startFocusHelper() {
  if (process.platform !== 'win32' || ps) return
  try {
    const p = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS_SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    )
    p.stdout!.setEncoding('utf8')
    p.stdout!.on('data', (d: string) => {
      psBuf += d
      let i: number
      while ((i = psBuf.indexOf('\n')) >= 0) {
        const parts = psBuf.slice(0, i).trim().split(' ')
        psBuf = psBuf.slice(i + 1)
        if (parts[0] === 'H') {
          const cb = psWaiters.get(Number(parts[1]))
          psWaiters.delete(Number(parts[1]))
          fgInfo = { pid: Number(parts[3]) || 0, name: (parts[4] ?? '').toLowerCase() }
          cb?.(parts[2] ?? '0')
        }
      }
    })
    p.on('exit', () => {
      if (ps === p) ps = null
    })
    p.on('error', (err) => {
      console.error('OVERLAY FOCUS HELPER FAILED:', err)
      if (ps === p) ps = null
    })
    ps = p
  } catch (err) {
    console.error('OVERLAY FOCUS HELPER FAILED:', err)
  }
}

function getForeground(): Promise<string | null> {
  return new Promise((resolve) => {
    if (!ps || !ps.stdin || !ps.stdin.writable) return resolve(null)
    const id = ++reqId
    const timer = setTimeout(() => {
      psWaiters.delete(id)
      resolve(null)
    }, 400)
    psWaiters.set(id, (h) => {
      clearTimeout(timer)
      resolve(h)
    })
    ps.stdin.write(`get ${id}\n`)
  })
}

function isOwnWindow(hwnd: string) {
  return BrowserWindow.getAllWindows().some((w) => {
    try {
      const b = w.getNativeWindowHandle()
      const v = b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))
      return v.toString() === hwnd
    } catch {
      return false
    }
  })
}

async function captureForeground() {
  prevHwnd = null
  fgInfo = null
  const h = await getForeground()
  if (h && h !== '0' && !isOwnWindow(h)) prevHwnd = h
  else fgInfo = h && h !== '0' ? { pid: -1, name: 'nexus' } : null
}

// Оверлей открывается только поверх игры: она запущена лаунчером и её окно сейчас активно.
// Окно лаунчера, браузер и другие программы не считаются. Если активное окно узнать не удалось (не Windows), хватает самой игры.
// Закреплённые окна и HUD живут только поверх игры: пока активно что-то другое (браузер, лаунчер), окно оверлея прячется,
// а когда игра снова в фокусе, возвращается. Проверка раз в 600 мс, пока что-то закреплено.
let focusHidden = false
let watchTimer: ReturnType<typeof setInterval> | null = null
let watching = false

async function watchFocus() {
  if (watching) return
  const win = overlayWin
  if (!win || win.isDestroyed() || interactive || !hasPinned) {
    focusHidden = false
    return
  }
  watching = true
  try {
    const h = await getForeground()
    if (h && h !== '0' && isOwnWindow(h)) fgInfo = { pid: -1, name: 'nexus' }
    else if (!h) fgInfo = null
    if (win.isDestroyed() || interactive || !hasPinned) return
    const active = gameIsActive()
    if (!active && win.isVisible()) {
      win.hide()
      focusHidden = true
    } else if (active && focusHidden) {
      focusHidden = false
      win.showInactive()
    }
  } finally {
    watching = false
  }
}

function startFocusWatch() {
  if (watchTimer) return
  watchTimer = setInterval(() => void watchFocus(), 600)
}

function gameIsActive(): boolean {
  if (!anyGameRunning()) return false
  if (!fgInfo) return true
  if (fgInfo.pid === -1) return false // активно окно самого лаунчера
  return isGamePid(fgInfo.pid) || /^(javaw?|minecraft.*|horizon.*)$/.test(fgInfo.name)
}

function restoreFocus() {
  const h = prevHwnd
  prevHwnd = null
  if (!h) return
  // небольшая пауза: сначала окно оверлея должно реально скрыться
  setTimeout(() => {
    if (ps && ps.stdin && ps.stdin.writable) ps.stdin.write(`set ${h}\n`)
  }, 40)
}

export function getOverlayWin() {
  return overlayWin
}

export function isOverlayOpen() {
  return interactive && !!overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()
}

// тема уже применена к странице хотя бы один раз (после этого повторные показы не ждут сканирования)
let themeReady = false

function whenLoaded(win: BrowserWindow) {
  return new Promise<void>((resolve) => {
    if (!win.webContents.isLoading()) resolve()
    else win.webContents.once('did-finish-load', () => resolve())
  })
}

// Вспышка при показе была из-за устаревшего кадра: скрытое окно хранит последний кадр с видимым оверлеем
// и показывает его на пару кадров, пока страница не перерисуется. Поэтому перед скрытием мы делаем
// содержимое страницы прозрачным (класс .on), а после показа плавно включаем его обратно.
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const nextFrames = (js: string) =>
  `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { ${js}; r(true) })))`
// режимы страницы: open — оверлей открыт; idle — оверлей закрыт, но видны закреплённые окна; off — всё скрыто
const PAGE_ON = `window.__setMode && window.__setMode('open')`
const pageOff = () => `window.__setMode && window.__setMode('${hasPinned ? 'idle' : 'off'}')`

function showOverlay() {
  if (!overlayWin || overlayWin.isDestroyed()) overlayWin = createOverlay()
  const win = overlayWin
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  win.setBounds(display.bounds)
  const show = async () => {
    await whenLoaded(win)
    if (win.isDestroyed()) return
    if (!themeReady) await pushToPage() // первый показ: сначала тема, потом окно
    else void pushToPage()
    // окно могло остаться видимым с закреплёнными окнами: возвращаем ему мышь и фокус
    win.setIgnoreMouseEvents(false)
    win.setFocusable(true)
    interactive = true
    focusHidden = false
    win.show()
    win.moveTop()
    win.focus()
    win.webContents.focus()
    setEscape(true)
    try {
      // включаем содержимое после того, как окно реально отрисовано (запасной вариант по таймеру)
      await Promise.race([win.webContents.executeJavaScript(nextFrames(PAGE_ON)), wait(150)])
      await win.webContents.executeJavaScript(PAGE_ON)
    } catch {
      /* ничего: страница могла закрыться */
    }
  }
  void show()
}

// просим окно оверлея заново прочитать тему и клавишу (DOM-события focus/visibilitychange поверх игры ненадёжны)
function pushRefresh() {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('overlay:refresh')
  void pushToPage()
}

// кладём клавишу и тему прямо в страницу оверлея (не зависит от preload)
async function pushToPage() {
  const win = overlayWin
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return
  try {
    const data = { hotkey, th: await readTheme(getMainWin) }
    await win.webContents.executeJavaScript(
      `window.__applyOverlay && window.__applyOverlay(${JSON.stringify(data)})`,
    )
    themeReady = true
  } catch (err) {
    console.error('OVERLAY PUSH FAILED:', err)
  }
}

export function openOverlay() {
  if (opening) return
  opening = true
  // сначала запоминаем окно игры (пока фокус ещё у неё), потом показываем оверлей
  void captureForeground().finally(() => {
    opening = false
    if (gameIsActive()) showOverlay()
  })
}

export function closeOverlay() {
  const win = overlayWin
  const wasOpen = isOverlayOpen()
  interactive = false
  setEscape(false)
  if (!win || win.isDestroyed()) return
  void (async () => {
    if (wasOpen) {
      // сначала меняем содержимое страницы и ждём перерисовку, и только потом прячем окно
      try {
        await Promise.race([win.webContents.executeJavaScript(nextFrames(pageOff())), wait(80)])
      } catch {
        /* ничего */
      }
    }
    if (!win.isDestroyed()) {
      if (hasPinned) {
        // есть закреплённые окна: оверлей остаётся на экране, но не ловит мышь и не забирает фокус у игры
        win.setIgnoreMouseEvents(true, { forward: true })
        win.setFocusable(false)
      } else {
        win.hide()
      }
    }
    if (wasOpen) restoreFocus()
  })()
}

// Окно создаётся заранее и скрыто: ассистент должен слышать клавишу и голос, даже если оверлей ни разу не открывали
function prewarmOverlay() {
  if (!overlayWin || overlayWin.isDestroyed()) overlayWin = createOverlay()
}

// Показать оверлей «на секунду» без фокуса и мыши (ответ ассистента поверх игры) и спрятать обратно.
// Ничего не делает, пока оверлей открыт для работы.
function peekOverlay(on: boolean) {
  const win = overlayWin
  if (!win || win.isDestroyed() || interactive) return
  void (async () => {
    await whenLoaded(win)
    if (win.isDestroyed() || interactive) return
    if (on) {
      win.setBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds)
      win.setIgnoreMouseEvents(true, { forward: true })
      win.setFocusable(false)
      try {
        await win.webContents.executeJavaScript(`window.__setMode && window.__setMode('idle')`)
      } catch {
        /* ничего */
      }
      if (!interactive) win.showInactive()
    } else if (!hasPinned) {
      try {
        await Promise.race([
          win.webContents.executeJavaScript(nextFrames(`window.__setMode && window.__setMode('off')`)),
          wait(80),
        ])
      } catch {
        /* ничего */
      }
      if (!interactive && !win.isDestroyed()) win.hide()
    }
  })()
}

export function showBadgeToast(payload: unknown): boolean {
  const win = overlayWin
  if (!win || win.isDestroyed()) return false
  peekOverlay(true)
  void (async () => {
    await whenLoaded(win)
    if (win.isDestroyed()) return
    try {
      await win.webContents.executeJavaScript(`window.__badgeToast && window.__badgeToast(${JSON.stringify(payload)})`)
    } catch (err) {
      console.error('BADGE TOAST FAILED:', err)
    }
  })()
  return true
}

// ---------- Приглашения в игру ----------
// Пока оверлей в режиме peek, он кликопрозрачный и без фокуса, поэтому принять или отклонить
// можно глобальными клавишами. Они занимаются только на время тоста (не дольше 30 секунд).
const INVITE_ACCEPT = 'Alt+Y'
const INVITE_DECLINE = 'Alt+N'
const INVITE_KEYS_MAX_MS = 30_000
let inviteKeys: string[] = []
let inviteTimer: ReturnType<typeof setTimeout> | null = null

function clearInviteKeys() {
  for (const k of inviteKeys) globalShortcut.unregister(k)
  inviteKeys = []
  if (inviteTimer) clearTimeout(inviteTimer)
  inviteTimer = null
}

function answerInvite(id: number, accept: boolean) {
  clearInviteKeys()
  const win = overlayWin
  if (!win || win.isDestroyed()) return
  void win.webContents
    .executeJavaScript(`window.__inviteAnswer && window.__inviteAnswer(${Number(id)}, ${accept ? 'true' : 'false'})`)
    .catch(() => {
      /* ничего */
    })
}

// payload: { id, name, avatar, pack, version, loader, ttl } — его собирает gameInvites.ts в лаунчере.
// Вызывай из того же места, где у тебя вызывается showBadgeToast.
export function showInviteToast(payload: { id: number; ttl?: number; [k: string]: unknown }): boolean {
  const win = overlayWin
  if (!win || win.isDestroyed()) return false
  const id = Number(payload.id)
  const life = Math.min(Math.max(Number(payload.ttl) || 0, 3000), INVITE_KEYS_MAX_MS)
  peekOverlay(true)
  clearInviteKeys() // активно одно приглашение: клавиши отвечают на последнее
  for (const [acc, ok] of [
    [INVITE_ACCEPT, true],
    [INVITE_DECLINE, false],
  ] as const) {
    try {
      if (globalShortcut.register(acc, () => answerInvite(id, ok))) inviteKeys.push(acc)
    } catch {
      /* клавиша занята */
    }
  }
  inviteTimer = setTimeout(clearInviteKeys, life)
  const view = { ...payload, ttl: life, accept: INVITE_ACCEPT, decline: INVITE_DECLINE }
  void (async () => {
    await whenLoaded(win)
    if (win.isDestroyed()) return
    try {
      await win.webContents.executeJavaScript(`window.__inviteToast && window.__inviteToast(${JSON.stringify(view)})`)
    } catch (err) {
      console.error('INVITE TOAST FAILED:', err)
    }
  })()
  return true
}

// Быстрый маяк для компаса «Игровых данных»: клавиша работает поверх игры, страница оверлея сама решает, что делать
const BEACON_KEY = 'Ctrl+Alt+B'
function registerBeaconKey() {
  try {
    globalShortcut.register(BEACON_KEY, () => {
      const win = overlayWin
      if (!win || win.isDestroyed() || !anyGameRunning()) return
      void win.webContents.executeJavaScript('window.__gdBeacon && window.__gdBeacon()').catch(() => {
        /* ничего */
      })
    })
  } catch {
    /* клавиша занята */
  }
}

export function toggleOverlay() {
  if (opening) return
  if (isOverlayOpen()) closeOverlay()
  else if (anyGameRunning()) openOverlay() // нет запущенной игры: клавиша ничего не делает

}

function unregisterHotkey() {
  if (registered) {
    globalShortcut.unregister(registered)
    registered = ''
  }
}

function registerHotkey(acc: string): boolean {
  unregisterHotkey()
  try {
    const ok = globalShortcut.register(acc, toggleOverlay)
    if (ok) registered = acc
    return ok
  } catch {
    return false
  }
}

type SetResult = { ok: true; hotkey: string } | { ok: false; error: string }

function setHotkey(acc: string): SetResult {
  const next = (acc ?? '').trim()
  if (!validAccelerator(next)) {
    return { ok: false, error: 'Нужна хотя бы одна обычная клавиша, не только Ctrl/Shift/Alt' }
  }
  const prev = hotkey
  if (!registerHotkey(next)) {
    registerHotkey(prev)
    return { ok: false, error: 'Не удалось занять это сочетание: возможно, оно используется другой программой' }
  }
  hotkey = next
  saveConfig()
  pushRefresh()
  return { ok: true, hotkey }
}

// Запасной вариант: берём CSS-переменные и цвета прямо из главного окна. Читаем с элемента в центре экрана,
// чтобы подхватить переменные, заданные на любом предке (html, body, #app…) и любым селектором.
const THEME_SCRIPT = `(() => {
  const names = new Set();
  const addFrom = (style) => {
    for (let i = 0; i < style.length; i++) {
      const n = style.item(i);
      if (n.startsWith('--')) names.add(n);
    }
  };
  addFrom(document.documentElement.style);
  addFrom(document.body.style);
  const app = document.querySelector('#app');
  if (app) addFrom(app.style);
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) if (rule.style) addFrom(rule.style);
  }
  const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2) || document.body;
  const cs = getComputedStyle(el);
  const bs = getComputedStyle(document.body);
  const vars = {};
  for (const n of names) {
    const v = cs.getPropertyValue(n).trim();
    if (v) vars[n] = v;
  }
  return { vars, bg: bs.backgroundColor, color: bs.color, font: bs.fontFamily };
})()`

async function readTheme(getWin: () => BrowserWindow | null) {
  let scanned: { vars: Record<string, string>; bg?: string; color?: string; font?: string } = { vars: {} }
  const main = getWin()
  if (main && !main.isDestroyed()) {
    try {
      // главное окно может быть свёрнуто или скрыто, тогда скрипт зависает: не ждём дольше 700 мс
      scanned = await Promise.race([
        main.webContents.executeJavaScript(THEME_SCRIPT),
        new Promise<typeof scanned>((resolve) => setTimeout(() => resolve({ vars: {} }), 700)),
      ])
    } catch (err) {
      console.error('OVERLAY THEME SCAN FAILED:', err)
    }
  }
  return { ...scanned, explicit: theme }
}

export function registerOverlay(getWin: () => BrowserWindow | null) {
  getMainWin = getWin
  startFocusHelper()
  startFocusWatch()
  loadConfig()
  if (!registerHotkey(hotkey)) {
    console.error('OVERLAY HOTKEY FAILED:', hotkey)
    if (hotkey !== DEFAULT_OVERLAY_HOTKEY) {
      hotkey = DEFAULT_OVERLAY_HOTKEY
      registerHotkey(hotkey)
    }
  }

  registerBeaconKey()

  ipcMain.handle('overlay:get', () => ({
    hotkey,
    default: DEFAULT_OVERLAY_HOTKEY,
    // режим графики: выбранный (применится после перезапуска) и тот, с которым лаунчер запущен сейчас
    gpu: getGpuMode(),
    gpuActive: activeGpuMode,
    gpuFail,
  }))
  ipcMain.handle('overlay:gpu-dismiss', () => clearGpuFail())
  ipcMain.handle('overlay:set-gpu', (_e, mode: string) => ({ ok: setGpuMode(mode), restart: getGpuMode() !== activeGpuMode }))
  ipcMain.handle('overlay:restart', () => restartApp())
  ipcMain.handle('overlay:theme', () => readTheme(getWin))
  // интерфейс присылает актуальные цвета темы (акцент, фон, скругление)
  ipcMain.handle('overlay:set-theme', (_e, t: Partial<OverlayTheme>) => {
    if (!t || !safeColor(t.accent) || !safeColor(t.bg)) {
      console.error('OVERLAY THEME REJECTED:', t)
      return false
    }
    const rawRadius = Number(t.radius)
    const radius = Number.isFinite(rawRadius) ? Math.max(0, Math.min(40, Math.round(rawRadius))) : 0
    if (theme && theme.accent === t.accent && theme.bg === t.bg && theme.radius === radius) return true
    theme = { accent: t.accent, bg: t.bg, radius }
    saveConfig()
    pushRefresh()
    return true
  })
  ipcMain.handle('overlay:set-hotkey', (_e, acc: string) => setHotkey(acc))
  ipcMain.handle('overlay:reset-hotkey', () => setHotkey(DEFAULT_OVERLAY_HOTKEY))
  // на время записи нового сочетания в настройках глобальный хоткей отключаем,
  // иначе нажатие Shift+F3 откроет оверлей вместо записи
  ipcMain.handle('overlay:suspend', (_e, on: boolean) => {
    if (on) unregisterHotkey()
    else registerHotkey(hotkey)
  })
  // страница сообщает, есть ли закреплённые окна
  ipcMain.handle('overlay:pinned', (_e, on: boolean) => {
    hasPinned = !!on
  })
  ipcMain.handle('overlay:peek', (_e, on: boolean) => peekOverlay(!!on))
  ipcMain.handle('overlay:toggle', () => toggleOverlay())
  // приглашение в игру: тост поверх игры (его присылает gameInvites.ts из лаунчера)
  ipcMain.handle('overlay:invite-toast', (_e, p: { id: number; ttl?: number }) => showInviteToast(p))
  ipcMain.handle('overlay:close', () => closeOverlay())

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    ps?.kill()
  })

  registerAssistant(() => overlayWin)
  registerMedia(() => overlayWin)
  prewarmOverlay()
}