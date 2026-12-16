import { app, clipboard, ipcMain, nativeImage, shell, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

type Db = typeof import('./db')
type Entry = { file: string; mtime: number }
type ShareTo = { type: 'friend' | 'group'; id: string | number }

const registry = new Map<string, Entry>()
const pending = new Map<string, (r: unknown) => void>()
const IMAGE = /\.(png|jpe?g)$/i
const instancesDir = () => path.join(app.getPath('userData'), 'instances')
const thumbDir = () => path.join(app.getPath('userData'), 'shot-thumbs')
const makeId = (file: string) => crypto.createHash('sha1').update(file).digest('hex').slice(0, 16)
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')

function scan(db: Db) {
  registry.clear()
  const packs: { id: number; name: string; mc: string; loader: string; count: number }[] = []
  const items: { id: string; pack: number; name: string; mtime: number; size: number }[] = []
  let dirs: string[] = []
  try {
    dirs = fs.readdirSync(instancesDir())
  } catch {
    return { packs, items }
  }
  for (const d of dirs) {
    const packId = Number(d)
    if (!Number.isInteger(packId)) continue
    const dir = path.join(instancesDir(), d, 'screenshots')
    let files: string[] = []
    try {
      files = fs.readdirSync(dir)
    } catch {
      continue
    }
    let count = 0
    for (const f of files) {
      if (!IMAGE.test(f)) continue
      const file = path.join(dir, f)
      try {
        const st = fs.statSync(file)
        if (!st.isFile()) continue
        const id = makeId(file)
        registry.set(id, { file, mtime: st.mtimeMs })
        items.push({ id, pack: packId, name: f, mtime: st.mtimeMs, size: st.size })
        count++
      } catch {}
    }
    if (!count) continue
    const mp = db.getModpack(packId)
    packs.push({ id: packId, name: mp ? mp.name : '', mc: mp ? mp.mc_version : '', loader: mp ? mp.loader : '', count })
  }
  items.sort((a, b) => b.mtime - a.mtime)
  packs.sort((a, b) => a.name.localeCompare(b.name))
  return { packs, items }
}

function toJpeg(file: string, maxWidth: number, quality: number): Buffer | null {
  const img = nativeImage.createFromPath(file)
  if (img.isEmpty()) return null
  const out = img.getSize().width > maxWidth ? img.resize({ width: maxWidth, quality: 'best' }) : img
  return out.toJPEG(quality)
}

const dataUrl = (buf: Buffer) => 'data:image/jpeg;base64,' + buf.toString('base64')

function thumb(id: string): string | null {
  const e = registry.get(id)
  if (!e) return null
  const cache = path.join(thumbDir(), `${id}-${Math.round(e.mtime)}.jpg`)
  try {
    return dataUrl(fs.readFileSync(cache))
  } catch {}
  const buf = toJpeg(e.file, 360, 78)
  if (!buf) return null
  try {
    fs.mkdirSync(thumbDir(), { recursive: true })
    fs.writeFileSync(cache, buf)
  } catch {}
  return dataUrl(buf)
}

export function askLauncher(win: BrowserWindow | null, kind: string, payload: unknown, timeoutMs: number) {
  if (!win || win.isDestroyed()) {
    return Promise.resolve({ ok: false, error: 'Окно лаунчера закрыто. Открой лаунчер из трея и повтори' })
  }
  return new Promise<unknown>((resolve) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ ok: false, error: 'Лаунчер не ответил' })
    }, timeoutMs)
    pending.set(id, (r) => {
      clearTimeout(timer)
      resolve(r)
    })
    win.webContents.send('bridge:request', { id, kind, payload })
  })
}

export function registerShots(db: Db, getWin: () => BrowserWindow | null) {
  ipcMain.on('bridge:reply', (_e, id: string, result: unknown) => {
    const done = pending.get(id)
    if (!done) return
    pending.delete(id)
    done(result)
  })

  ipcMain.handle('shots:list', () => scan(db))
  ipcMain.handle('shots:thumb', (_e, id: string) => thumb(String(id)))

  ipcMain.handle('shots:full', (_e, id: string) => {
    const e = registry.get(String(id))
    const buf = e ? toJpeg(e.file, 1600, 90) : null
    return buf ? dataUrl(buf) : null
  })

  ipcMain.handle('shots:copy', (_e, id: string) => {
    const e = registry.get(String(id))
    if (!e) return { ok: false, error: 'Файл не найден' }
    const img = nativeImage.createFromPath(e.file)
    if (img.isEmpty()) return { ok: false, error: 'Не удалось прочитать файл' }
    clipboard.writeImage(img)
    return { ok: true }
  })

  ipcMain.handle('shots:reveal', (_e, id: string) => {
    const e = registry.get(String(id))
    if (e) shell.showItemInFolder(e.file)
    return { ok: !!e }
  })

  ipcMain.handle('shots:remove', async (_e, id: string) => {
    const e = registry.get(String(id))
    if (!e) return { ok: false, error: 'Файл не найден' }
    try {
      await shell.trashItem(e.file)
      registry.delete(String(id))
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('shots:targets', () => askLauncher(getWin(), 'targets', null, 8000))

  ipcMain.handle('shots:share', async (_e, p: { id?: unknown; to?: Partial<ShareTo>; caption?: unknown }) => {
    const e = registry.get(String(p?.id))
    if (!e) return { ok: false, error: 'Файл не найден' }
    const type = p?.to?.type
    if ((type !== 'friend' && type !== 'group') || p?.to?.id == null) return { ok: false, error: 'Не выбран получатель' }
    const bytes = toJpeg(e.file, 1920, 88)
    if (!bytes) return { ok: false, error: 'Не удалось подготовить снимок' }
    return askLauncher(
      getWin(),
      'send',
      { to: { type, id: p.to!.id }, caption: clip(p?.caption, 300), name: 'screenshot.jpg', bytes },
      45000,
    )
  })
}