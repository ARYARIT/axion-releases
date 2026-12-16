import { L } from './mainI18n'
import { app, ipcMain, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Modpack } from './db'
import { logContent, readLog, type LoggedItem } from './content-log'
import { curseGet, download, FOLDER, install, instanceDir, placeWorld, type ContentType } from './content'
import { fetchJson, pool, request, sha1 } from './net'
import { extractZip } from './zip'

type Db = typeof import('./db')

export type ShareManifest = {
  v: 1
  name: string
  description: string
  icon: string | null
  mc: string
  loader: string
  loaderVersion: string | null
  ramMin: number
  ramMax: number
  items: LoggedItem[]
}

type ModrinthVersionLite = {
  id: string
  project_id?: string
  files: { url: string; filename: string; primary: boolean; hashes: { sha1?: string } }[]
}

type CurseFileLite = {
  id: number
  fileName: string
  downloadUrl: string | null
  hashes: { value: string; algo: number }[]
}

const MODRINTH = 'https://api.modrinth.com/v2'
const KINDS: ContentType[] = ['mod', 'resourcepack', 'shader', 'map']
const LOADERS = ['forge', 'fabric', 'neoforge', 'quilt']
const MODRINTH_ID = /^[A-Za-z0-9]{1,24}$/
const CURSE_ID = /^\d{1,12}$/
const VERSION_TEXT = /^[\w.+-]{1,64}$/
const MAX_ITEMS = 600

function recommendedJava(v: string) {
  const [first = 1, second = 0, third = 0] = v.split('.').map(Number)
  if (first >= 26) return 25
  if (second > 20 || (second === 20 && third >= 5)) return 21
  if (second >= 17) return 17
  return 8
}

async function modrinthByHashes(hashes: string[]) {
  const res = await request(
    `${MODRINTH}/version_files`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes, algorithm: 'sha1' }),
    },
    60000,
    2,
  )
  return (await res.json()) as Record<string, { id: string; project_id: string }>
}

async function exportPack(db: Db, packId: number) {
  const pack = db.getModpack(packId)
  if (!pack) throw new Error('Сборка не найдена')

  const log = readLog(packId)
  const items: LoggedItem[] = []
  const skipped: string[] = []
  const unknown: { type: ContentType; name: string; hash: string }[] = []

  for (const type of KINDS) {
    const dir = path.join(instanceDir(packId), FOLDER[type])
    if (!fs.existsSync(dir)) continue
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name.endsWith('.part') || e.name === 'nexus-coop.jar') continue
      if (type === 'map' ? !e.isDirectory() : !e.isFile()) continue
      const known = log[`${type}/${e.name}`]
      if (known) {
        items.push(known)
        continue
      }
      if (type === 'map') {
        skipped.push(e.name)
        continue
      }
      unknown.push({ type, name: e.name, hash: sha1(fs.readFileSync(path.join(dir, e.name))) })
    }
  }

  if (unknown.length) {
    let found: Record<string, { id: string; project_id: string }> = {}
    try {
      found = await modrinthByHashes(unknown.map((u) => u.hash))
    } catch (err) {
      console.error('SHARE HASH LOOKUP FAILED:', err)
    }
    for (const u of unknown) {
      const v = found[u.hash]
      if (v) {
        items.push({ type: u.type, source: 'modrinth', projectId: v.project_id, versionId: v.id, title: u.name })
      } else {
        skipped.push(u.name)
      }
    }
  }

  const manifest: ShareManifest = {
    v: 1,
    name: pack.name,
    description: pack.description,
    icon: pack.icon,
    mc: pack.mc_version,
    loader: pack.loader,
    loaderVersion: pack.loader_version,
    ramMin: pack.ram_min,
    ramMax: pack.ram_max,
    items,
  }
  return { manifest, skipped }
}

function cleanManifest(raw: unknown): ShareManifest {
  const m = raw as Partial<ShareManifest> | null
  if (!m || typeof m !== 'object') throw new Error('Код сборки повреждён')
  if (m.v !== 1) throw new Error('Код создан в более новой версии лаунчера. Обновите лаунчер')
  if (typeof m.mc !== 'string' || !/^\d+\.\d+(\.\d+)?$/.test(m.mc)) throw new Error('Код сборки повреждён')
  if (typeof m.loader !== 'string' || !LOADERS.includes(m.loader)) throw new Error('Код сборки повреждён')

  const list = Array.isArray(m.items) ? m.items : []
  if (list.length > MAX_ITEMS) throw new Error('В сборке слишком много файлов')

  const items: LoggedItem[] = []
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    if (!KINDS.includes(it.type)) continue
    const title = String(it.title ?? '').slice(0, 80)
    if (it.source === 'modrinth') {
      if (it.type === 'map' || !MODRINTH_ID.test(String(it.projectId))) continue
      const versionId = it.versionId && MODRINTH_ID.test(String(it.versionId)) ? String(it.versionId) : undefined
      items.push({
        type: it.type,
        source: 'modrinth',
        projectId: String(it.projectId),
        ...(versionId ? { versionId } : {}),
        title,
      })
    } else if (it.source === 'curseforge') {
      if (!CURSE_ID.test(String(it.projectId))) continue
      const fileId = it.fileId && CURSE_ID.test(String(it.fileId)) ? String(it.fileId) : undefined
      items.push({
        type: it.type,
        source: 'curseforge',
        projectId: String(it.projectId),
        ...(fileId ? { fileId } : {}),
        title,
      })
    }
  }

  return {
    v: 1,
    name: String(m.name ?? '').trim().slice(0, 32),
    description: String(m.description ?? '').slice(0, 300),
    icon: typeof m.icon === 'string' && m.icon.startsWith('data:image/') ? m.icon : null,
    mc: m.mc,
    loader: m.loader,
    loaderVersion:
      typeof m.loaderVersion === 'string' && VERSION_TEXT.test(m.loaderVersion) ? m.loaderVersion : null,
    ramMin: Number(m.ramMin) || 2048,
    ramMax: Number(m.ramMax) || 4096,
    items,
  }
}

async function placeFile(packId: number, type: ContentType, filename: string, getBuf: () => Promise<Buffer>) {
  const dir = path.join(instanceDir(packId), FOLDER[type])
  fs.mkdirSync(dir, { recursive: true })
  const name = path.basename(filename)
  const dest = path.join(dir, name)
  if (!fs.existsSync(dest)) {
    const buf = await getBuf()
    fs.writeFileSync(`${dest}.part`, buf)
    fs.renameSync(`${dest}.part`, dest)
  }
  return name
}

async function pinnedModrinth(packId: number, it: LoggedItem) {
  const v = await fetchJson<ModrinthVersionLite>(`${MODRINTH}/version/${it.versionId}`)
  const file = v.files.find((f) => f.primary) ?? v.files[0]
  if (!file) throw new Error('У версии нет файлов')
  const name = await placeFile(packId, it.type, file.filename, () => download(file.url, file.hashes.sha1))
  logContent(packId, name, it)
}

async function pinnedCurse(packId: number, it: LoggedItem) {
  const json = await curseGet<{ data: CurseFileLite }>(`/mods/${it.projectId}/files/${it.fileId}`)
  const f = json.data
  const url =
    f.downloadUrl ??
    `https://edge.forgecdn.net/files/${Math.floor(f.id / 1000)}/${f.id % 1000}/${encodeURIComponent(f.fileName)}`
  const want = f.hashes.find((h) => h.algo === 1)?.value
  const getBuf = () => download(url, want)

  if (it.type === 'map') {
    const buf = await getBuf()
    const tmpZip = path.join(
      app.getPath('temp'),
      `nexusmc-map-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`,
    )
    fs.writeFileSync(tmpZip, buf)
    try {
      const name = placeWorld(
        packId,
        (tmp) => extractZip(tmpZip, tmp),
        path.basename(f.fileName, path.extname(f.fileName)),
      )
      logContent(packId, name, it)
    } finally {
      fs.rmSync(tmpZip, { force: true })
    }
    return
  }

  const name = await placeFile(packId, it.type, f.fileName, getBuf)
  logContent(packId, name, it)
}

async function installItem(packId: number, it: LoggedItem, mc: string, loader: string) {
  const pinned = it.source === 'modrinth' ? !!it.versionId : !!it.fileId
  if (pinned) {
    try {
      await (it.source === 'modrinth' ? pinnedModrinth(packId, it) : pinnedCurse(packId, it))
      return
    } catch (err) {
      console.error('SHARE PINNED INSTALL FAILED:', it.title, err)
    }
  }
  await install(packId, { id: it.projectId, type: it.type, source: it.source, title: it.title }, mc, loader)
}

async function importManifest(db: Db, getWin: () => BrowserWindow | null, profileId: number, raw: unknown) {
  const m = cleanManifest(raw)
  const total = m.items.length
  const report = (message: string, done: number) =>
    getWin()?.webContents.send('share:progress', { message, done, total })

  const totalMb = Math.floor(os.totalmem() / 1024 / 1024)
  const cap = Math.min(65536, Math.max(2048, Math.floor((totalMb - 1024) / 256) * 256))
  const ramMax = Math.round(Math.min(Math.max(512, m.ramMax), cap))
  const ramMin = Math.round(Math.min(Math.max(512, m.ramMin), ramMax))

  const base = m.name.length >= 2 ? m.name : 'Сборка'
  let created: Modpack | null = null
  for (let n = 1; n <= 50 && !created; n++) {
    const suffix = n === 1 ? '' : ` (${n})`
    const res = db.createModpack(profileId, {
      name: `${base.slice(0, 32 - suffix.length)}${suffix}`,
      description: m.description,
      loader: m.loader,
      mc_version: m.mc,
      java_version: recommendedJava(m.mc),
      ram_min: ramMin,
      ram_max: ramMax,
      icon: m.icon,
    })
    if (res.ok) created = res.modpack
    else if (!res.error.includes('уже есть')) throw new Error(res.error)
  }
  if (!created) throw new Error('Не удалось подобрать название сборки')

  const pack = created
  if (m.loaderVersion) db.setLoaderVersion(pack.id, m.loaderVersion)

  const failed: { name: string; error: string }[] = []
  let done = 0
  report('Скачиваю файлы сборки…', 0)
  await pool(m.items, 4, async (it) => {
    try {
      await installItem(pack.id, it, m.mc, m.loader)
    } catch (err) {
      failed.push({ name: it.title || it.projectId, error: err instanceof Error ? err.message : String(err) })
    }
    done++
    report(L('Скачиваю файлы… {0} из {1}', { 0: String(done), 1: String(total) }), done)
  })

  return { modpack: db.getModpack(pack.id) as Modpack, failed }
}

export function registerShare(db: Db, getWin: () => BrowserWindow | null) {
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R> | R) =>
    async (_e: unknown, ...a: A) => {
      try {
        return { ok: true as const, data: await fn(...a) }
      } catch (err) {
        console.error('SHARE FAILED:', err)
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    }

  ipcMain.handle(
    'share:ensure-code',
    wrap((packId: number) => {
      const code = db.ensureShareCode(packId)
      if (!code) throw new Error('Сборка не найдена')
      return code
    }),
  )
  ipcMain.handle(
    'share:regen-code',
    wrap((packId: number) => {
      const code = db.regenShareCode(packId)
      if (!code) throw new Error('Сборка не найдена')
      return code
    }),
  )
  ipcMain.handle('share:export', wrap((packId: number) => exportPack(db, packId)))
  ipcMain.handle(
    'share:import',
    wrap((profileId: number, manifest: unknown) => importManifest(db, getWin, profileId, manifest)),
  )
}