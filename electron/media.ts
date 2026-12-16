import { app, desktopCapturer, dialog, globalShortcut, ipcMain, screen, shell, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { liveGame } from './servers'
import { emitQuest } from './questBus'
import { DEFAULT_MARK_KEY, DEFAULT_REC_KEY, loadOvExtra, ovExtra, patchOvExtra, validAccelerator } from './ovSettings'

type Meta = { ms: number; marks: number[]; pack: string; mc: string; loader: string; q: string; fps: number }
type Pending = { id: string; audio: boolean; at: number }

const MEDIA_KEYS: [string, string][] = [
  ['MediaPlayPause', 'toggle'],
  ['MediaNextTrack', 'next'],
  ['MediaPreviousTrack', 'prev'],
]
const NAME = /^(?:Axion|NexusMC) \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.(mp4|webm)$/
const PENDING_TTL = 15_000

let getOverlay: () => BrowserWindow | null = () => null
let pending: Pending | null = null
let stream: fs.WriteStream | null = null
let current: { name: string; file: string } | null = null
let mediaKeysOn = false
let lastTrackAt = 0
let server: http.Server | null = null
let serverBase = ''
const token = crypto.randomBytes(16).toString('hex')

const recDir = () => {
  const d = ovExtra().recDir
  return d && path.isAbsolute(d) ? d : path.join(app.getPath('videos'), 'Axion')
}
const thumbFile = (name: string) => path.join(recDir(), '.thumbs', `${name}.jpg`)
const pad = (n: number) => String(n).padStart(2, '0')
const stamp = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
}
const fmtTime = (sec: number) => `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(Math.floor(sec % 60))}`

export function takeRecordingSource(): { id: string; audio: boolean } | null {
  const p = pending
  pending = null
  if (!p || Date.now() - p.at > PENDING_TTL) return null
  return { id: p.id, audio: p.audio }
}

function runInPage(code: string) {
  const w = getOverlay()
  if (!w || w.isDestroyed() || w.webContents.isLoading()) return
  w.webContents.executeJavaScript(code, true).catch((err) => console.error('MEDIA PAGE CALL FAILED:', err))
}

function setMediaKeys(on: boolean) {
  if (on === mediaKeysOn) return
  mediaKeysOn = on
  for (const [key, cmd] of MEDIA_KEYS) {
    if (on) {
      try {
        globalShortcut.register(key, () => runInPage(`window.__musicCmd && window.__musicCmd(${JSON.stringify(cmd)})`))
      } catch (err) {
        console.error('MEDIA KEY FAILED:', key, err)
      }
    } else {
      globalShortcut.unregister(key)
    }
  }
}

function fileOf(name: unknown): string | null {
  if (typeof name !== 'string' || !NAME.test(name)) return null
  const file = path.join(recDir(), name)
  return fs.existsSync(file) ? file : null
}

async function prepare(p: { mode?: string; audio?: boolean }) {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
  const win = getOverlay()
  const display = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()
  const screens = sources.filter((s) => s.id.startsWith('screen:'))
  const screenSrc = screens.find((s) => s.display_id === String(display.id)) ?? screens[0]
  let src = screenSrc
  let fallback = false
  let kind: 'screen' | 'game' = 'screen'
  if (p.mode === 'game') {
    const game = sources.find((s) => s.id.startsWith('window:') && /^Minecraft/i.test(s.name))
    if (game) {
      src = game
      kind = 'game'
    } else {
      fallback = true
    }
  }
  if (!src) return { ok: false, error: 'Не найден экран для записи' }
  const audioSupported = process.platform === 'win32'
  pending = { id: src.id, audio: !!p.audio && audioSupported, at: Date.now() }
  return { ok: true, id: src.id, name: src.name, kind, fallback, audioSupported }
}

const metaFile = (file: string) => file.replace(/\.(mp4|webm)$/, '.meta.json')

function readMeta(file: string): Meta | null {
  try {
    const j = JSON.parse(fs.readFileSync(metaFile(file), 'utf-8'))
    return {
      ms: Number.isFinite(j.ms) ? Math.max(0, Number(j.ms)) : 0,
      marks: (Array.isArray(j.marks) ? j.marks : []).filter((x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)).slice(0, 500),
      pack: typeof j.pack === 'string' ? j.pack.slice(0, 80) : '',
      mc: typeof j.mc === 'string' ? j.mc.slice(0, 20) : '',
      loader: typeof j.loader === 'string' ? j.loader.slice(0, 20) : '',
      q: typeof j.q === 'string' ? j.q.slice(0, 20) : '',
      fps: Number.isFinite(j.fps) ? Number(j.fps) : 0,
    }
  } catch {
    return null
  }
}

function startServer(): Promise<string> {
  if (serverBase) return Promise.resolve(serverBase)
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const m = /^\/([0-9a-f]{32})\/([^/?]+)/.exec(req.url ?? '')
      let name = ''
      try {
        name = m ? decodeURIComponent(m[2]) : ''
      } catch {
        name = ''
      }
      const file = m && m[1] === token ? fileOf(name) : null
      if (!file) {
        res.writeHead(404)
        res.end()
        return
      }
      const size = fs.statSync(file).size
      const base = {
        'Content-Type': file.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      }
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
      let stream: fs.ReadStream
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
        const end = Math.min(range[1] && range[2] ? Number(range[2]) : size - 1, size - 1)
        if (!(start <= end) || start >= size) {
          res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` })
          res.end()
          return
        }
        res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
        stream = fs.createReadStream(file, { start, end })
      } else {
        res.writeHead(200, { ...base, 'Content-Length': size })
        stream = fs.createReadStream(file)
      }
      stream.on('error', () => res.destroy())
      res.on('close', () => stream.destroy())
      stream.pipe(res)
    })
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address()
      if (a && typeof a === 'object') {
        server = srv
        serverBase = `http://127.0.0.1:${a.port}/${token}/`
        resolve(serverBase)
      } else {
        reject(new Error('no address'))
      }
    })
  })
}

function listRecordings() {
  try {
    const dir = recDir()
    return fs
      .readdirSync(dir)
      .filter((n) => NAME.test(n))
      .map((name) => {
        const st = fs.statSync(path.join(dir, name))
        return { name, size: st.size, mtime: st.mtimeMs, meta: readMeta(path.join(dir, name)) }
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 30)
  } catch {
    return []
  }
}

const registerRec = (acc: string) => globalShortcut.register(acc, () => runInPage('window.__recToggle && window.__recToggle()'))
const registerMark = (acc: string) => globalShortcut.register(acc, () => runInPage('window.__recMark && window.__recMark()'))

function applyKeys(on: boolean) {
  const x = ovExtra()
  globalShortcut.unregister(x.recKey)
  globalShortcut.unregister(x.markKey)
  if (!on) return
  if (!registerRec(x.recKey)) console.error('REC HOTKEY FAILED:', x.recKey)
  if (!registerMark(x.markKey)) console.error('REC MARK HOTKEY FAILED:', x.markKey)
}

function changeKey(which: string, acc: unknown) {
  if (which !== 'rec' && which !== 'mark') return { ok: false, error: 'Неизвестная клавиша' }
  if (!validAccelerator(acc)) return { ok: false, error: 'Нужна клавиша с Ctrl, Alt, Shift или F-клавиша' }
  const x = ovExtra()
  const prev = which === 'rec' ? x.recKey : x.markKey
  const other = which === 'rec' ? x.markKey : x.recKey
  if (acc === other) return { ok: false, error: 'Это сочетание уже занято записью или меткой' }
  if (acc === prev) return { ok: true, key: acc }
  if (globalShortcut.isRegistered(acc)) return { ok: false, error: 'Это сочетание уже занято' }
  globalShortcut.unregister(prev)
  const reg = which === 'rec' ? registerRec : registerMark
  if (!reg(acc)) {
    reg(prev)
    return { ok: false, error: 'Не удалось занять это сочетание: возможно, его использует другая программа' }
  }
  patchOvExtra(which === 'rec' ? { recKey: acc } : { markKey: acc })
  return { ok: true, key: acc }
}

export function registerMedia(overlay: () => BrowserWindow | null) {
  getOverlay = overlay
  loadOvExtra()
  applyKeys(true)

  ipcMain.handle('ovset:get', () => ({
    ...ovExtra(),
    dir: recDir(),
    defaults: { recKey: DEFAULT_REC_KEY, markKey: DEFAULT_MARK_KEY },
  }))
  ipcMain.handle('ovset:set-key', (_e, which: string, acc: unknown) => changeKey(which, acc))
  ipcMain.handle('ovset:reset-key', (_e, which: string) => changeKey(which, which === 'rec' ? DEFAULT_REC_KEY : DEFAULT_MARK_KEY))
  ipcMain.handle('ovset:capture', (_e, on: boolean) => {
    applyKeys(!on)
    return true
  })
  ipcMain.handle('ovset:set', (_e, p: { hideOverlay?: unknown; authCheck?: unknown }) => {
    const patch: { hideOverlay?: boolean; authCheck?: boolean } = {}
    if (typeof p?.hideOverlay === 'boolean') patch.hideOverlay = p.hideOverlay
    if (typeof p?.authCheck === 'boolean') patch.authCheck = p.authCheck
    patchOvExtra(patch)
    return { ok: true }
  })
  ipcMain.handle('ovset:pick-dir', async () => {
    const parent = getOverlay()
    const opts = { properties: ['openDirectory' as const, 'createDirectory' as const] }
    const r = parent && !parent.isDestroyed() ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
    try {
      fs.accessSync(r.filePaths[0], fs.constants.W_OK)
    } catch {
      return { ok: false, error: 'В эту папку нельзя писать' }
    }
    patchOvExtra({ recDir: r.filePaths[0] })
    return { ok: true, dir: recDir() }
  })
  ipcMain.handle('ovset:reset-dir', () => {
    patchOvExtra({ recDir: '' })
    return { ok: true, dir: recDir() }
  })
  ipcMain.handle('media:track', () => {
    if (Date.now() - lastTrackAt < 8000) return false
    lastTrackAt = Date.now()
    void emitQuest('music_track', 1)
    return true
  })

  ipcMain.handle('rec:prepare', async (_e, p) => {
    try {
      return await prepare(p ?? {})
    } catch (err) {
      console.error('REC PREPARE FAILED:', err)
      return { ok: false, error: 'Не удалось получить список экранов' }
    }
  })

  ipcMain.handle('rec:begin', (_e, p: { ext?: string }) => {
    if (stream) return { ok: false, error: 'Запись уже идёт' }
    const ext = p?.ext === 'mp4' ? 'mp4' : 'webm'
    try {
      fs.mkdirSync(recDir(), { recursive: true })
      const name = `Axion ${stamp()}.${ext}`
      const file = path.join(recDir(), name)
      stream = fs.createWriteStream(file)
      stream.on('error', (err) => console.error('REC WRITE FAILED:', err))
      current = { name, file }
      return { ok: true, name }
    } catch (err) {
      console.error('REC BEGIN FAILED:', err)
      return { ok: false, error: 'Не удалось создать файл записи' }
    }
  })

  ipcMain.on('rec:chunk', (_e, data: ArrayBuffer | Uint8Array) => {
    if (!stream) return
    stream.write(Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data)))
  })

  ipcMain.handle('rec:end', async (_e, p: { marks?: unknown; ms?: unknown; q?: unknown; fps?: unknown; from?: unknown }) => {
    const s = stream
    const cur = current
    stream = null
    current = null
    if (!s || !cur) return { ok: false, error: 'Запись не идёт' }
    await new Promise<void>((resolve) => s.end(() => resolve()))
    let size = 0
    try {
      size = fs.statSync(cur.file).size
    } catch {
      return { ok: false, error: 'Файл записи пропал' }
    }
    const marks = (Array.isArray(p?.marks) ? p.marks : [])
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0)
      .slice(0, 500)
    const fromFile = fileOf(p?.from)
    const fromMeta = fromFile ? readMeta(fromFile) : null
    const game = liveGame()
    const meta: Meta = {
      ms: typeof p?.ms === 'number' && Number.isFinite(p.ms) ? Math.max(0, Math.round(p.ms)) : 0,
      marks,
      pack: fromMeta ? fromMeta.pack : game ? game.name : '',
      mc: fromMeta ? fromMeta.mc : game ? game.mc : '',
      loader: fromMeta ? fromMeta.loader : game ? game.loader : '',
      q: typeof p?.q === 'string' ? p.q.slice(0, 20) : '',
      fps: typeof p?.fps === 'number' && Number.isFinite(p.fps) ? p.fps : 0,
    }
    try {
      fs.writeFileSync(metaFile(cur.file), JSON.stringify(meta), 'utf-8')
      if (marks.length) {
        fs.writeFileSync(cur.file.replace(/\.(mp4|webm)$/, '.markers.txt'), marks.map((x, i) => `${i + 1}. ${fmtTime(x)}`).join('\n'), 'utf-8')
      }
    } catch (err) {
      console.error('REC META FAILED:', err)
    }
    if (fromFile) {
      void emitQuest('clip_saved', 1)
    } else {
      if (meta.ms >= 5000) void emitQuest('record_sec', Math.round(meta.ms / 1000))
      if (marks.length) void emitQuest('mark_set', marks.length)
    }
    return { ok: true, name: cur.name, size }
  })

  ipcMain.handle('rec:protect', (_e, on: boolean) => {
    const w = getOverlay()
    if (w && !w.isDestroyed()) w.setContentProtection(!!on && ovExtra().hideOverlay)
    return true
  })

  ipcMain.handle('rec:list', () => listRecordings())
  ipcMain.handle('rec:open', async (_e, name: string) => {
    const f = fileOf(name)
    if (!f) return { ok: false, error: 'Файл не найден' }
    const err = await shell.openPath(f)
    return err ? { ok: false, error: err } : { ok: true }
  })
  ipcMain.handle('rec:reveal', (_e, name: string) => {
    const f = fileOf(name)
    if (!f) return { ok: false, error: 'Файл не найден' }
    shell.showItemInFolder(f)
    return { ok: true }
  })
  ipcMain.handle('rec:delete', (_e, name: string) => {
    const f = fileOf(name)
    if (!f) return { ok: false, error: 'Файл не найден' }
    if (current && current.file === f) return { ok: false, error: 'Эта запись ещё идёт' }
    try {
      fs.rmSync(f, { force: true })
      fs.rmSync(thumbFile(name), { force: true })
      fs.rmSync(metaFile(f), { force: true })
      fs.rmSync(f.replace(/\.(mp4|webm)$/, '.markers.txt'), { force: true })
      return { ok: true }
    } catch (err) {
      console.error('REC DELETE FAILED:', err)
      return { ok: false, error: 'Не удалось удалить файл' }
    }
  })
  ipcMain.handle('rec:thumb', (_e, name: string) => {
    if (!fileOf(name)) return ''
    try {
      return `data:image/jpeg;base64,${fs.readFileSync(thumbFile(name)).toString('base64')}`
    } catch {
      return ''
    }
  })
  ipcMain.handle('rec:thumb-save', (_e, name: string, data: string) => {
    if (!fileOf(name) || typeof data !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,300000}$/.test(data)) return false
    try {
      fs.mkdirSync(path.join(recDir(), '.thumbs'), { recursive: true })
      fs.writeFileSync(thumbFile(name), Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('rec:url', async () => {
    try {
      return { ok: true, base: await startServer() }
    } catch (err) {
      console.error('REC SERVER FAILED:', err)
      return { ok: false, error: 'Не удалось запустить просмотр' }
    }
  })
  ipcMain.handle('rec:folder', async () => {
    fs.mkdirSync(recDir(), { recursive: true })
    const err = await shell.openPath(recDir())
    return err ? { ok: false, error: err } : { ok: true }
  })

  ipcMain.handle('media:music-active', (_e, on: boolean) => {
    setMediaKeys(!!on)
    return true
  })

  app.on('will-quit', () => {
    applyKeys(false)
    setMediaKeys(false)
    server?.close()
  })
}