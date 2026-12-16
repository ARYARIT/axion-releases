import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { instanceDir } from './content'

type Db = typeof import('./db')

type ZipEntry = { name: string; read: () => Buffer }

type IndexFile = {
  path: string
  hashes: { sha1: string; sha512: string }
  env: { client: 'required'; server: 'required' }
  downloads: string[]
  fileSize: number
}

type ModrinthVersion = {
  files: { url: string; filename: string; hashes: { sha1: string; sha512: string } }[]
}

const API = 'https://api.modrinth.com/v2'
const HASHED_DIRS = ['mods', 'resourcepacks', 'shaderpacks']
const OVERRIDE_DIRS = ['config', 'defaultconfigs', 'kubejs', 'scripts', 'saves']
const LOADER_KEY: Record<string, string> = {
  forge: 'forge',
  neoforge: 'neoforge',
  fabric: 'fabric-loader',
  quilt: 'quilt-loader',
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, date }
}

function writeZip(dest: string, entries: ZipEntry[]) {
  const fd = fs.openSync(dest, 'w')
  const central: Buffer[] = []
  const { time, date } = dosDateTime(new Date())
  let offset = 0
  try {
    for (const entry of entries) {
      const data = entry.read()
      const name = Buffer.from(entry.name, 'utf8')
      const crc = crc32(data)
      const deflated = zlib.deflateRawSync(data)
      const stored = deflated.length >= data.length
      const body = stored ? data : deflated
      const method = stored ? 0 : 8

      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(0x0800, 6)
      local.writeUInt16LE(method, 8)
      local.writeUInt16LE(time, 10)
      local.writeUInt16LE(date, 12)
      local.writeUInt32LE(crc, 14)
      local.writeUInt32LE(body.length, 18)
      local.writeUInt32LE(data.length, 22)
      local.writeUInt16LE(name.length, 26)
      local.writeUInt16LE(0, 28)

      fs.writeSync(fd, local)
      fs.writeSync(fd, name)
      fs.writeSync(fd, body)

      const head = Buffer.alloc(46)
      head.writeUInt32LE(0x02014b50, 0)
      head.writeUInt16LE(20, 4)
      head.writeUInt16LE(20, 6)
      head.writeUInt16LE(0x0800, 8)
      head.writeUInt16LE(method, 10)
      head.writeUInt16LE(time, 12)
      head.writeUInt16LE(date, 14)
      head.writeUInt32LE(crc, 16)
      head.writeUInt32LE(body.length, 20)
      head.writeUInt32LE(data.length, 24)
      head.writeUInt16LE(name.length, 28)
      head.writeUInt32LE(offset, 42)
      central.push(head, name)

      offset += 30 + name.length + body.length
      if (offset > 0xfffffff0 || entries.length > 0xfffe) throw new Error('Сборка слишком большая для формата .mrpack')
    }

    const centralBuf = Buffer.concat(central)
    fs.writeSync(fd, centralBuf)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(centralBuf.length, 12)
    end.writeUInt32LE(offset, 16)
    fs.writeSync(fd, end)
  } finally {
    fs.closeSync(fd)
  }
}

function walk(root: string, rel = ''): string[] {
  const dir = path.join(root, rel)
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...walk(root, next))
    else if (e.isFile() && !e.name.endsWith('.part')) out.push(next)
  }
  return out
}

async function lookupModrinth(sha1s: string[]) {
  const found = new Map<string, ModrinthVersion>()
  for (let i = 0; i < sha1s.length; i += 200) {
    const chunk = sha1s.slice(i, i + 200)
    try {
      const res = await fetch(`${API}/version_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Axion/1.0' },
        body: JSON.stringify({ hashes: chunk, algorithm: 'sha1' }),
        signal: AbortSignal.timeout(30000),
      })
      if (!res.ok) continue
      const json = (await res.json()) as Record<string, ModrinthVersion>
      for (const [hash, version] of Object.entries(json)) found.set(hash, version)
    } catch (err) {
      console.error('MRPACK LOOKUP FAILED:', err)
    }
  }
  return found
}

function safeFileName(name: string) {
  const clean = name.replace(/[\\/:*?"<>|]/g, '_').trim()
  return clean || 'modpack'
}

async function exportMrpack(db: Db, getWin: () => BrowserWindow | null, packId: number) {
  const pack = db.getModpack(packId)
  if (!pack) return { ok: false as const, error: 'Сборка не найдена' }

  const loaderKey = LOADER_KEY[pack.loader]
  if (!loaderKey) return { ok: false as const, error: 'Это ядро нельзя экспортировать в .mrpack' }

  let loaderVersion = String(pack.loader_version ?? '').trim()
  if (loaderVersion.startsWith(`${pack.mc_version}-`)) loaderVersion = loaderVersion.slice(pack.mc_version.length + 1)
  if (!loaderVersion || loaderVersion === 'latest') {
    return { ok: false as const, error: 'Сначала запустите сборку один раз, чтобы определилась версия ядра' }
  }

  const win = getWin()
  const options = {
    defaultPath: path.join(app.getPath('downloads'), `${safeFileName(pack.name)}.mrpack`),
    filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }],
  }
  const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (picked.canceled || !picked.filePath) return { ok: true as const, canceled: true as const }
  const dest = picked.filePath

  const root = instanceDir(packId)
  const hashed: { rel: string; abs: string; sha1: string; sha512: string; size: number }[] = []
  for (const folder of HASHED_DIRS) {
    const base = path.join(root, folder)
    if (!fs.existsSync(base)) continue
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      if (!e.isFile() || e.name.endsWith('.part')) continue
      const abs = path.join(base, e.name)
      const data = fs.readFileSync(abs)
      hashed.push({
        rel: `${folder}/${e.name}`,
        abs,
        sha1: crypto.createHash('sha1').update(data).digest('hex'),
        sha512: crypto.createHash('sha512').update(data).digest('hex'),
        size: data.length,
      })
    }
  }

  const found = await lookupModrinth([...new Set(hashed.map((h) => h.sha1))])

  const files: IndexFile[] = []
  const entries: ZipEntry[] = []
  let bundled = 0

  for (const h of hashed) {
    const version = found.get(h.sha1)
    const match = version?.files.find((f) => f.hashes.sha1 === h.sha1)
    if (match) {
      files.push({
        path: h.rel,
        hashes: { sha1: h.sha1, sha512: h.sha512 },
        env: { client: 'required', server: 'required' },
        downloads: [match.url],
        fileSize: h.size,
      })
    } else {
      bundled++
      entries.push({ name: `overrides/${h.rel}`, read: () => fs.readFileSync(h.abs) })
    }
  }

  for (const folder of OVERRIDE_DIRS) {
    for (const rel of walk(root, folder)) {
      entries.push({ name: `overrides/${rel}`, read: () => fs.readFileSync(path.join(root, rel)) })
    }
  }

  const index = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: '1.0.0',
    name: pack.name,
    summary: String(pack.description ?? '').slice(0, 300),
    files,
    dependencies: { minecraft: pack.mc_version, [loaderKey]: loaderVersion },
  }
  entries.unshift({ name: 'modrinth.index.json', read: () => Buffer.from(JSON.stringify(index, null, 2), 'utf8') })

  const tmp = `${dest}.part`
  try {
    writeZip(tmp, entries)
    fs.renameSync(tmp, dest)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }

  shell.showItemInFolder(dest)
  return { ok: true as const, canceled: false as const, path: dest, linked: files.length, bundled }
}

export function registerMrpack(db: Db, getWin: () => BrowserWindow | null) {
  ipcMain.handle('pack:export-mrpack', async (_e, packId: number) => {
    try {
      return await exportMrpack(db, getWin, packId)
    } catch (err) {
      console.error('MRPACK EXPORT FAILED:', err)
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
    }
  })
}