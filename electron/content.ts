import { app, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fetchJson, request, sha1 } from './net'
import { extractZip } from './zip'
import { logContent, readLog, renameLogged } from './content-log'
import { recordInstall } from './quests'
import { readModMeta, readPackIcon } from './mod-meta'
import { L } from './mainI18n'

export type ContentType = 'mod' | 'resourcepack' | 'shader' | 'map'
export type ContentSort = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated'
export type ContentSource = 'modrinth' | 'curseforge'

export type ContentItem = {
  id: string
  source: ContentSource
  title: string
  description: string
  icon: string | null
  author: string
  downloads: number
  type: ContentType
  categories: string[]
  updated: string
  created: string
}

export type ContentQuery = {
  type: ContentType
  query: string
  mcVersion: string
  loader: string
  categories?: string[]
  sort?: ContentSort
  sources?: ContentSource[]
  offsets?: Partial<Record<ContentSource, number>>
}

export type CategoryOption = { id: string; label: string }

type UnifiedCategory = CategoryOption & { modrinth?: string; curseforge?: number }
type SearchPart = { items: ContentItem[]; total: number; returned: number }

const MODRINTH = 'https://api.modrinth.com/v2'
export const CURSE = 'https://api.curseforge.com/v1'
export const CURSE_GAME = 432
const PAGE = 20

const TYPES: ContentType[] = ['mod', 'resourcepack', 'shader', 'map']
const SORTS: ContentSort[] = ['relevance', 'downloads', 'follows', 'newest', 'updated']
const SOURCES: ContentSource[] = ['modrinth', 'curseforge']

export const FOLDER: Record<ContentType, string> = {
  mod: 'mods',
  resourcepack: 'resourcepacks',
  shader: 'shaderpacks',
  map: 'saves',
}

// выключенный файл = имя + .disabled (игра его не видит, но он остаётся на диске)
const OFF = '.disabled'

const noFile = (mc: string, type: ContentType, loader: string) =>
  type === 'mod'
    ? L('Нет файла для Minecraft {mc} ({loader})', { mc, loader })
    : L('Нет файла для Minecraft {mc}', { mc })

const CURSE_CLASS: Record<ContentType, number> = { mod: 6, resourcepack: 12, shader: 6552, map: 17 }
const CURSE_SORT: Record<ContentSort, number> = { relevance: 2, downloads: 6, follows: 2, newest: 11, updated: 3 }
const CURSE_LOADER: Record<string, number> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 }

const LABELS: Record<string, string> = {
  adventure: 'Приключения',
  cursed: 'Странное',
  decoration: 'Декор',
  economy: 'Экономика',
  equipment: 'Снаряжение',
  food: 'Еда',
  'game-mechanics': 'Механики',
  library: 'Библиотеки',
  magic: 'Магия',
  management: 'Управление',
  minigame: 'Мини-игры',
  mobs: 'Мобы',
  optimization: 'Оптимизация',
  social: 'Социальное',
  storage: 'Хранение',
  technology: 'Технологии',
  transportation: 'Транспорт',
  utility: 'Утилиты',
  worldgen: 'Генерация мира',
  audio: 'Звуки',
  blocks: 'Блоки',
  combat: 'Бой',
  'core-shaders': 'Core-шейдеры',
  entities: 'Существа',
  environment: 'Окружение',
  fonts: 'Шрифты',
  gui: 'Интерфейс',
  items: 'Предметы',
  locale: 'Локализация',
  modded: 'Для модов',
  models: 'Модели',
  realistic: 'Реализм',
  simplistic: 'Простой стиль',
  themed: 'Тематические',
  tweaks: 'Твики',
  'vanilla-like': 'Как в ванили',
  cartoon: 'Мультяшные',
  fantasy: 'Фэнтези',
  'semi-realistic': 'Полуреализм',
  atmosphere: 'Атмосфера',
  bloom: 'Свечение',
  'colored-lighting': 'Цветной свет',
  foliage: 'Растительность',
  'path-tracing': 'Трассировка путей',
  pbr: 'PBR',
  reflections: 'Отражения',
  shadows: 'Тени',
}

export const instanceDir = (packId: number) => path.join(app.getPath('userData'), 'instances', String(packId))
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function labelFor(id: string) {
  if (LABELS[id]) return LABELS[id]
  const text = id.replace(/-/g, ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function loadersFor(loader: string, mc: string): string[] {
  if (loader === 'quilt') return ['quilt', 'fabric']
  if (loader === 'neoforge' && mc === '1.20.1') return ['neoforge', 'forge']
  return [loader]
}

function curseSearchLoader(loader: string) {
  return loader === 'quilt' ? 4 : (CURSE_LOADER[loader] ?? 0)
}

function curseInstallLoaders(loader: string, mc: string) {
  const list =
    loader === 'quilt' ? [5, 4] : loader === 'neoforge' && mc === '1.20.1' ? [6, 1] : [CURSE_LOADER[loader] ?? 0]
  return list.filter(Boolean).length ? list.filter(Boolean) : [0]
}

const keyFile = () => path.join(app.getPath('userData'), 'curseforge.key')

const KEY_NAMES = ['CURSEFORGE_API_KEY', 'CURSEFORGE_KEY', 'CURSE_API_KEY', 'CF_API_KEY', 'VITE_CURSEFORGE_API_KEY']

function readEnvFile(file: string) {
  try {
    const names = KEY_NAMES.join('|')
    const re = new RegExp(`^\\s*(?:export\\s+)?(?:${names})\\s*=\\s*(.*?)\\s*$`)
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(re)
      if (m) return m[1].replace(/^(['"])(.*)\1$/, '$2').trim()
    }
  } catch {
    return ''
  }
  return ''
}

function envFiles() {
  const dirs = [process.env.APP_ROOT, process.cwd(), app.getPath('userData'), path.dirname(app.getPath('exe'))]
  return dirs.filter((d): d is string => !!d).map((d) => path.join(d, '.env'))
}

export function curseKey() {
  for (const n of KEY_NAMES) {
    const env = process.env[n]?.trim()
    if (env) return env
  }
  for (const file of envFiles()) {
    const key = readEnvFile(file)
    if (key) return key
  }
  try {
    return fs.readFileSync(keyFile(), 'utf8').trim()
  } catch {
    return ''
  }
}

async function curseFetch(p: string, key = curseKey()) {
  if (!key) throw new Error('Нужен API-ключ CurseForge')
  const res = await fetch(`${CURSE}${p}`, {
    headers: { 'x-api-key': key, Accept: 'application/json', 'User-Agent': 'Axion/1.0' },
    signal: AbortSignal.timeout(20000),
  })
  if (res.status === 401 || res.status === 403) {
    const body = (await res.text().catch(() => '')).slice(0, 200)
    console.error('CURSEFORGE AUTH FAILED:', res.status, 'key length', key.length, 'starts', key.slice(0, 4), body)
    throw new Error(L('API-ключ CurseForge не подошёл (HTTP {status})', { status: res.status }))
  }
  if (!res.ok) throw new Error(L('CurseForge: ошибка {status}', { status: res.status }))
  return res
}

export async function curseGet<T>(p: string) {
  return (await (await curseFetch(p)).json()) as T
}

async function setCurseKey(key: string) {
  const k = (key ?? '').trim()
  if (k.length < 20) throw new Error('Это не похоже на API-ключ')
  await curseFetch(`/games/${CURSE_GAME}`, k)
  fs.writeFileSync(keyFile(), k, 'utf8')
  categoryCache = null
  return true
}

let categoryCache: Record<ContentType, UnifiedCategory[]> | null = null

async function loadCategories(): Promise<Record<ContentType, UnifiedCategory[]>> {
  if (categoryCache) return categoryCache

  const result: Record<ContentType, UnifiedCategory[]> = { mod: [], resourcepack: [], shader: [], map: [] }
  const byNorm: Record<ContentType, Map<string, UnifiedCategory>> = {
    mod: new Map(),
    resourcepack: new Map(),
    shader: new Map(),
    map: new Map(),
  }
  let anyOk = false

  try {
    const tags = await fetchJson<{ name: string; project_type: string }[]>(`${MODRINTH}/tag/category`)
    for (const t of tags) {
      const type = t.project_type as ContentType
      if (!byNorm[type]) continue
      const key = norm(t.name)
      if (byNorm[type].has(key)) continue
      const cat: UnifiedCategory = { id: key, label: labelFor(t.name), modrinth: t.name }
      byNorm[type].set(key, cat)
      result[type].push(cat)
    }
    anyOk = true
  } catch (err) {
    console.error('MODRINTH CATEGORIES FAILED:', err)
  }

  if (curseKey()) {
    await Promise.all(
      TYPES.map(async (type) => {
        try {
          const json = await curseGet<{ data: { id: number; name: string; isClass?: boolean }[] }>(
            `/categories?gameId=${CURSE_GAME}&classId=${CURSE_CLASS[type]}`,
          )
          for (const c of json.data) {
            if (c.isClass) continue
            const key = norm(c.name)
            if (!key) continue
            const existing = byNorm[type].get(key)
            if (existing) {
              existing.curseforge = c.id
            } else {
              const cat: UnifiedCategory = { id: key, label: c.name, curseforge: c.id }
              byNorm[type].set(key, cat)
              result[type].push(cat)
            }
          }
          anyOk = true
        } catch (err) {
          console.error('CURSEFORGE CATEGORIES FAILED:', type, err)
        }
      }),
    )
  }

  for (const type of TYPES) result[type].sort((a, b) => a.label.localeCompare(b.label, 'ru'))
  if (anyOk) categoryCache = result
  return result
}

async function categories(): Promise<Record<string, CategoryOption[]>> {
  const all = await loadCategories()
  const out: Record<string, CategoryOption[]> = {}
  for (const type of TYPES) out[type] = all[type].map((c) => ({ id: c.id, label: c.label }))
  return out
}

async function searchModrinth(q: ContentQuery, catIds: string[], offset: number): Promise<SearchPart> {
  const facets: string[][] = [[`project_type:${q.type}`]]
  if (q.mcVersion) facets.push([`versions:${q.mcVersion}`])
  if (q.loader && q.type === 'mod') {
    facets.push(loadersFor(q.loader, q.mcVersion).map((l) => `categories:${l}`))
  }
  if (q.loader && q.type === 'shader') facets.push([`categories:${q.loader}`])
  for (const c of catIds) facets.push([`categories:${c}`])

  const index = SORTS.includes(q.sort as ContentSort) ? q.sort : 'relevance'
  const url =
    `${MODRINTH}/search?query=${encodeURIComponent(q.query ?? '')}` +
    `&facets=${encodeURIComponent(JSON.stringify(facets))}` +
    `&limit=${PAGE}&offset=${offset}&index=${index}`

  const json = await fetchJson<{
    total_hits: number
    hits: {
      project_id: string
      title: string
      description: string
      icon_url: string | null
      author: string
      downloads: number
      display_categories?: string[]
      date_modified?: string
      date_created?: string
    }[]
  }>(url)

  return {
    total: json.total_hits,
    returned: json.hits.length,
    items: json.hits.map((h) => ({
      id: h.project_id,
      source: 'modrinth' as const,
      title: h.title,
      description: h.description,
      icon: h.icon_url,
      author: h.author,
      downloads: h.downloads,
      type: q.type,
      categories: (h.display_categories ?? [])
        .filter((c) => !['forge', 'fabric', 'neoforge', 'quilt'].includes(c))
        .slice(0, 3)
        .map(labelFor),
      updated: h.date_modified ?? '',
      created: h.date_created ?? '',
    })),
  }
}

async function searchCurse(
  q: ContentQuery,
  catIds: number[],
  offset: number,
  known: UnifiedCategory[],
): Promise<SearchPart> {
  const p = new URLSearchParams({
    gameId: String(CURSE_GAME),
    classId: String(CURSE_CLASS[q.type]),
    searchFilter: q.query ?? '',
    sortField: String(CURSE_SORT[q.sort ?? 'relevance'] ?? 2),
    sortOrder: 'desc',
    pageSize: String(PAGE),
    index: String(offset),
  })
  if (q.mcVersion) p.set('gameVersion', q.mcVersion)
  if (q.type === 'mod' && q.loader) {
    const l = curseSearchLoader(q.loader)
    if (l) p.set('modLoaderType', String(l))
  }
  if (catIds.length === 1) p.set('categoryId', String(catIds[0]))
  else if (catIds.length > 1) p.set('categoryIds', JSON.stringify(catIds))

  const json = await curseGet<{
    data: {
      id: number
      name: string
      summary: string
      downloadCount: number
      logo?: { thumbnailUrl?: string } | null
      authors?: { name: string }[]
      categories?: { name: string }[]
      dateModified?: string
      dateCreated?: string
    }[]
    pagination: { totalCount: number }
  }>(`/mods/search?${p}`)

  const labels = new Map(known.map((c) => [c.id, c.label]))

  return {
    total: json.pagination?.totalCount ?? json.data.length,
    returned: json.data.length,
    items: json.data.map((m) => ({
      id: String(m.id),
      source: 'curseforge' as const,
      title: m.name,
      description: m.summary,
      icon: m.logo?.thumbnailUrl ?? null,
      author: m.authors?.[0]?.name ?? '',
      downloads: m.downloadCount,
      type: q.type,
      categories: (m.categories ?? []).slice(0, 3).map((c) => labels.get(norm(c.name)) ?? c.name),
      updated: m.dateModified ?? '',
      created: m.dateCreated ?? '',
    })),
  }
}

function mergeItems(lists: ContentItem[][], sort: ContentSort) {
  let all: ContentItem[]
  if (sort === 'downloads') {
    all = lists.flat().sort((a, b) => b.downloads - a.downloads)
  } else if (sort === 'updated') {
    all = lists.flat().sort((a, b) => b.updated.localeCompare(a.updated))
  } else if (sort === 'newest') {
    all = lists.flat().sort((a, b) => b.created.localeCompare(a.created))
  } else {
    all = []
    const longest = Math.max(0, ...lists.map((l) => l.length))
    for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) all.push(l[i])
  }
  const seen = new Set<string>()
  return all.filter((it) => {
    const key = normTitle(it.title)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

async function search(q: ContentQuery) {
  const asked = (q.sources?.length ? q.sources : SOURCES).filter((s) => SOURCES.includes(s))
  const sources = asked.filter((s) => q.type !== 'map' || s === 'curseforge')
  if (!sources.length) {
    return {
      items: [] as ContentItem[],
      hasMore: false,
      offsets: {} as Partial<Record<ContentSource, number>>,
      note: 'Карты есть только на CurseForge. Включите его в источниках.',
    }
  }

  let known: UnifiedCategory[] = []
  try {
    known = (await loadCategories())[q.type]
  } catch {
    known = []
  }
  const selected = (q.categories ?? [])
    .map((id) => known.find((c) => c.id === id))
    .filter((c): c is UnifiedCategory => !!c)
  const offsets = q.offsets ?? {}

  const jobs = sources.map(async (source): Promise<SearchPart> => {
    const own = selected.map((c) => (source === 'modrinth' ? c.modrinth : c.curseforge))
    if (selected.length && own.every((x) => x == null)) return { items: [], total: 0, returned: 0 }
    if (source === 'modrinth') {
      return searchModrinth(q, own.filter((x): x is string => typeof x === 'string'), offsets.modrinth ?? 0)
    }
    return searchCurse(q, own.filter((x): x is number => typeof x === 'number'), offsets.curseforge ?? 0, known)
  })

  const settled = await Promise.allSettled(jobs)
  const parts: SearchPart[] = []
  const failures: string[] = []
  const nextOffsets: Partial<Record<ContentSource, number>> = {}
  let hasMore = false

  settled.forEach((r, i) => {
    const source = sources[i]
    if (r.status === 'fulfilled') {
      parts.push(r.value)
      const next = (offsets[source] ?? 0) + r.value.returned
      nextOffsets[source] = next
      if (r.value.returned > 0 && next < r.value.total) hasMore = true
    } else {
      nextOffsets[source] = offsets[source] ?? 0
      const msg = r.reason instanceof Error ? r.reason.message : String(r.reason)
      console.error('CONTENT SEARCH FAILED:', source, r.reason)
      failures.push(`${source === 'curseforge' ? 'CurseForge' : 'Modrinth'}: ${msg}`)
    }
  })

  if (!parts.length) throw new Error(failures.join('. '))

  return {
    items: mergeItems(
      parts.map((p) => p.items),
      q.sort ?? 'relevance',
    ),
    hasMore,
    offsets: nextOffsets,
    note: failures.length ? failures.join('. ') : undefined,
  }
}

// обязательная зависимость мода (библиотека, API): её нужно поставить вместе с ним
type DepRef = { id: string; source: ContentSource }

type ModrinthVersion = {
  id: string
  version_number: string
  date_published?: string
  version_type?: string
  dependencies: { project_id: string | null; version_id?: string | null; dependency_type: string }[]
  files: { url: string; filename: string; primary: boolean; hashes: { sha1?: string } }[]
}

type CurseFile = {
  id: number
  fileName: string
  fileDate: string
  displayName?: string
  releaseType?: number // 1 релиз, 2 бета, 3 альфа
  downloadUrl: string | null
  isAvailable?: boolean
  hashes: { value: string; algo: number }[]
  dependencies: { modId: number; relationType: number }[]
}

export async function download(url: string, wantSha1?: string) {
  const res = await request(url, {}, 180000, 2)
  const buf = Buffer.from(await res.arrayBuffer())
  if (wantSha1 && sha1(buf) !== wantSha1) {
    throw new Error('Файл повреждён при загрузке, попробуйте ещё раз')
  }
  return buf
}

function storeFile(packId: number, type: ContentType, filename: string, getBuf: () => Promise<Buffer>) {
  const dir = path.join(instanceDir(packId), FOLDER[type])
  fs.mkdirSync(dir, { recursive: true })
  const dest = path.join(dir, path.basename(filename))
  return async () => {
    if (!fs.existsSync(dest) && fs.existsSync(dest + OFF)) {
      fs.renameSync(dest + OFF, dest)
      renameLogged(packId, type, path.basename(dest) + OFF, path.basename(dest))
    }
    if (!fs.existsSync(dest)) {
      const buf = await getBuf()
      fs.writeFileSync(`${dest}.part`, buf)
      fs.renameSync(`${dest}.part`, dest)
    }
    return path.basename(filename)
  }
}

// обязательные зависимости версии Modrinth (встроенные и необязательные не берём)
async function requiredModrinthDeps(v: ModrinthVersion): Promise<DepRef[]> {
  const out: DepRef[] = []
  for (const d of v.dependencies) {
    if (d.dependency_type !== 'required') continue
    let id = d.project_id
    if (!id && d.version_id) {
      try {
        id = (await fetchJson<{ project_id: string }>(`${MODRINTH}/version/${d.version_id}`)).project_id
      } catch {
        id = null
      }
    }
    if (id) out.push({ id, source: 'modrinth' })
  }
  return out
}

async function installModrinth(
  packId: number,
  item: { id: string; type: ContentType; title?: string; icon?: string | null; versionId?: string },
  mcVersion: string,
  loader: string,
) {
  if (item.type === 'map') throw new Error('Карты доступны через CurseForge или из файла')

  const params = [`game_versions=${encodeURIComponent(JSON.stringify([mcVersion]))}`]
  if (item.type === 'mod') {
    params.push(`loaders=${encodeURIComponent(JSON.stringify(loadersFor(loader, mcVersion)))}`)
  }
  const versions = await fetchJson<ModrinthVersion[]>(`${MODRINTH}/project/${item.id}/version?${params.join('&')}`)
  // versionId: игрок выбрал конкретную версию (из списка, подходящего под эту сборку)
  const v = item.versionId ? versions.find((x) => x.id === item.versionId) : versions[0]
  if (item.versionId && !v) throw new Error('Выбранная версия не подходит для этой сборки')
  if (!v) throw new Error(noFile(mcVersion, item.type, loader))

  const file = v.files.find((f) => f.primary) ?? v.files[0]
  if (!file) throw new Error('У версии нет файлов')

  const filename = await storeFile(packId, item.type, file.filename, () => download(file.url, file.hashes.sha1))()
  const deps = await requiredModrinthDeps(v)
  const required = deps.length
  logContent(packId, filename, {
    type: item.type,
    source: 'modrinth',
    projectId: item.id,
    versionId: v.id,
    title: item.title ?? filename,
    icon: item.icon ?? undefined,
  })
  return { filename, required, deps }
}

async function installCurse(
  packId: number,
  item: { id: string; type: ContentType; title?: string; icon?: string | null; versionId?: string },
  mcVersion: string,
  loader: string,
) {
  const loaders = item.type === 'mod' ? curseInstallLoaders(loader, mcVersion) : [0]
  let file: CurseFile | undefined

  for (const l of loaders) {
    const p = new URLSearchParams({ gameVersion: mcVersion, pageSize: item.versionId ? '50' : '20' })
    if (l) p.set('modLoaderType', String(l))
    const json = await curseGet<{ data: CurseFile[] }>(`/mods/${item.id}/files?${p}`)
    const list = json.data
      .filter((f) => f.isAvailable !== false)
      .sort((a, b) => b.fileDate.localeCompare(a.fileDate))
    file = item.versionId ? list.find((f) => String(f.id) === item.versionId) : list[0]
    if (file) break
  }
  if (!file) throw new Error(noFile(mcVersion, item.type, loader))

  const f = file
  const url =
    f.downloadUrl ??
    `https://edge.forgecdn.net/files/${Math.floor(f.id / 1000)}/${f.id % 1000}/${encodeURIComponent(f.fileName)}`
  const want = f.hashes.find((h) => h.algo === 1)?.value

  const fetchBuf = async () => {
    try {
      return await download(url, want)
    } catch (err) {
      if (!f.downloadUrl) {
        throw new Error('Автор запретил скачивание через сторонние программы. Скачайте файл на сайте CurseForge')
      }
      throw err
    }
  }

  const deps: DepRef[] = f.dependencies
    .filter((d) => d.relationType === 3)
    .map((d) => ({ id: String(d.modId), source: 'curseforge' as const }))
  const required = deps.length

  if (item.type === 'map') {
    const buf = await fetchBuf()
    const tmpZip = path.join(app.getPath('temp'), `nexusmc-map-${Date.now()}.zip`)
    fs.writeFileSync(tmpZip, buf)
    try {
      const name = placeWorld(packId, (tmp) => extractZip(tmpZip, tmp), path.basename(f.fileName, path.extname(f.fileName)))
      logContent(packId, name, {
        type: 'map',
        source: 'curseforge',
        projectId: item.id,
        fileId: String(f.id),
        title: item.title ?? name,
        icon: item.icon ?? undefined,
      })
      return { filename: name, required: 0, deps: [] as DepRef[] }
    } finally {
      fs.rmSync(tmpZip, { force: true })
    }
  }

  const filename = await storeFile(packId, item.type, f.fileName, fetchBuf)()
  logContent(packId, filename, {
    type: item.type,
    source: 'curseforge',
    projectId: item.id,
    fileId: String(f.id),
    title: item.title ?? filename,
    icon: item.icon ?? undefined,
  })
  return { filename, required, deps }
}

export async function install(
  packId: number,
  item: { id: string; type: ContentType; source?: ContentSource; title?: string; icon?: string | null; versionId?: string },
  mcVersion: string,
  loader: string,
) {
  return item.source === 'curseforge'
    ? installCurse(packId, item, mcVersion, loader)
    : installModrinth(packId, item, mcVersion, loader)
}

type InstallItem = Parameters<typeof install>[1]

export type VersionOption = { id: string; label: string; date: string; channel: string }

// Версии мода (ресурспака, шейдера, карты), подходящие под версию игры и ядро сборки.
// Первая в списке самая новая: именно её ставит кнопка по умолчанию.
async function listVersions(
  item: { id: string; type: ContentType; source?: ContentSource },
  mcVersion: string,
  loader: string,
): Promise<VersionOption[]> {
  if (item.source === 'curseforge') {
    const loaders = item.type === 'mod' ? curseInstallLoaders(loader, mcVersion) : [0]
    let files: CurseFile[] = []
    for (const l of loaders) {
      const p = new URLSearchParams({ gameVersion: mcVersion, pageSize: '50' })
      if (l) p.set('modLoaderType', String(l))
      const json = await curseGet<{ data: CurseFile[] }>(`/mods/${item.id}/files?${p}`)
      files = json.data.filter((f) => f.isAvailable !== false)
      if (files.length) break // как при установке: берём первое подходящее ядро
    }
    return files
      .sort((a, b) => b.fileDate.localeCompare(a.fileDate))
      .map((f) => ({
        id: String(f.id),
        label: (f.displayName || f.fileName).replace(/\.(jar|zip)$/i, ''),
        date: f.fileDate,
        channel: f.releaseType === 3 ? 'alpha' : f.releaseType === 2 ? 'beta' : 'release',
      }))
  }

  if (item.type === 'map') throw new Error('Карты доступны через CurseForge или из файла')
  const params = [`game_versions=${encodeURIComponent(JSON.stringify([mcVersion]))}`]
  if (item.type === 'mod') {
    params.push(`loaders=${encodeURIComponent(JSON.stringify(loadersFor(loader, mcVersion)))}`)
  }
  const versions = await fetchJson<ModrinthVersion[]>(`${MODRINTH}/project/${item.id}/version?${params.join('&')}`)
  return versions.slice(0, 60).map((v) => ({
    id: v.id,
    label: v.version_number,
    date: v.date_published ?? '',
    channel: v.version_type ?? 'release',
  }))
}

// какие проекты уже стоят в сборке (по журналу установок) и как называется файл на диске
function installedProjects(packId: number): Map<string, string> {
  const dir = path.join(instanceDir(packId), FOLDER.mod)
  const out = new Map<string, string>()
  for (const [k, it] of Object.entries(readLog(packId))) {
    if (it.type !== 'mod' || !k.startsWith('mod/')) continue
    const name = k.slice('mod/'.length)
    if (fs.existsSync(path.join(dir, name))) out.set(`${it.source}:${it.projectId}`, name)
  }
  return out
}

// понятное название для сообщения об ошибке (необязательно, только для Modrinth)
async function depLabel(dep: DepRef): Promise<string> {
  if (dep.source === 'modrinth') {
    try {
      return (await fetchJson<{ title: string }>(`${MODRINTH}/project/${dep.id}`)).title
    } catch {
      /* ниже вернём id */
    }
  }
  return dep.source === 'curseforge' ? `CurseForge #${dep.id}` : dep.id
}

export type DepsReport = { added: string[]; enabled: string[]; failed: string[] }

// Ставит мод и все его обязательные зависимости (библиотеки, API вроде Fabric API),
// включая зависимости зависимостей. Уже стоящие пропускает, отключённые включает.
// Если зависимость не нашлась, сам мод всё равно установлен, а она попадает в failed.
export async function installWithDeps(packId: number, item: InstallItem, mcVersion: string, loader: string) {
  const main = await install(packId, item, mcVersion, loader)
  const report: DepsReport = { added: [], enabled: [], failed: [] }
  if (item.type !== 'mod') return { filename: main.filename, required: 0, deps: report }

  const have = installedProjects(packId)
  const seen = new Set([`${item.source ?? 'modrinth'}:${item.id}`])
  const queue: DepRef[] = [...main.deps]
  let steps = 0

  while (queue.length && steps++ < 40) {
    const dep = queue.shift() as DepRef
    const key = `${dep.source}:${dep.id}`
    if (seen.has(key)) continue
    seen.add(key)

    const existing = have.get(key)
    if (existing) {
      // зависимость уже есть; если игрок её отключал, мод без неё не запустится, поэтому включаем
      if (existing.endsWith(OFF)) {
        try {
          toggleInstalled(packId, 'mod', existing, true)
          report.enabled.push(prettyName(existing))
        } catch {
          report.failed.push(prettyName(existing))
        }
      }
      continue
    }

    try {
      const r = await install(packId, { id: dep.id, type: 'mod', source: dep.source }, mcVersion, loader)
      report.added.push(prettyName(r.filename))
      queue.push(...r.deps)
    } catch (err) {
      console.error('DEPENDENCY INSTALL FAILED:', dep, err)
      report.failed.push(await depLabel(dep))
    }
  }
  if (queue.length) report.failed.push('слишком длинная цепочка зависимостей')

  return { filename: main.filename, required: report.failed.length, deps: report }
}

export type InstalledItem = {
  name: string // реальное имя на диске (у выключенных заканчивается на .disabled)
  title: string
  subtitle: string
  enabled: boolean
  canToggle: boolean
  icon: string | null
  source: ContentSource | null
  projectId: string | null // id проекта на Modrinth/CurseForge (нужен, чтобы пометить «Добавлено»)
}

const EXT: Record<ContentType, string> = { mod: '.jar', resourcepack: '.zip', shader: '.zip', map: '' }
const stripOff = (n: string) => (n.endsWith(OFF) ? n.slice(0, -OFF.length) : n)
const prettyName = (n: string) => stripOff(n).replace(/\.(jar|zip)$/i, '')
const fmtSize = (n: number) =>
  n >= 1048576
    ? L('{n} МБ', { n: (n / 1048576).toFixed(1) })
    : L('{n} КБ', { n: Math.max(1, Math.round(n / 1024)) })

function listInstalled(packId: number, type: ContentType): InstalledItem[] {
  if (!FOLDER[type]) return []
  const dir = path.join(instanceDir(packId), FOLDER[type])
  if (!fs.existsSync(dir)) return []
  const log = readLog(packId)
  const out: InstalledItem[] = []

  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (type === 'map') {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
    } else {
      if (!e.isFile() || e.name.endsWith('.part')) continue
      if (!stripOff(e.name).toLowerCase().endsWith(EXT[type])) continue
    }

    const full = path.join(dir, e.name)
    const logged = log[`${type}/${e.name}`]
    const loggedTitle = logged?.title && logged.title !== stripOff(e.name) ? logged.title : null

    let metaName: string | null = null
    let version: string | null = null
    let icon: string | null = null
    if (type === 'mod') {
      const m = readModMeta(full)
      metaName = m.name
      version = m.version
      icon = m.icon
    } else if (type !== 'map') {
      icon = readPackIcon(full)
    }

    let size = 0
    if (type !== 'map') {
      try {
        size = fs.statSync(full).size
      } catch {
        size = 0
      }
    }

    const parts: string[] = []
    if (version) parts.push(`v${version}`)
    if (size) parts.push(fmtSize(size))
    if (type === 'map') parts.push('Карта')

    out.push({
      name: e.name,
      title: loggedTitle ?? metaName ?? prettyName(e.name),
      subtitle: parts.join(' · '),
      enabled: !e.name.endsWith(OFF),
      canToggle: type !== 'map',
      icon: icon ?? logged?.icon ?? null,
      source: logged?.source ?? null,
      projectId: logged?.projectId ?? null,
    })
  }
  return out.sort((x, y) => x.title.localeCompare(y.title, 'ru'))
}

// названия включённых модов сборки: их лаунчер передаёт голосовому ассистенту как контекст
export function enabledModTitles(packId: number): string[] {
  return listInstalled(packId, 'mod')
    .filter((m) => m.enabled)
    .map((m) => m.title)
}

function toggleInstalled(packId: number, type: ContentType, name: string, enabled: boolean) {
  if (type === 'map') throw new Error('Карты нельзя отключить, только удалить')
  const dir = path.join(instanceDir(packId), FOLDER[type])
  const from = path.join(dir, path.basename(name))
  if (path.dirname(from) !== dir) throw new Error('Неверное имя файла')
  const isOff = name.endsWith(OFF)
  if (enabled === !isOff) return name
  const toName = enabled ? stripOff(path.basename(name)) : path.basename(name) + OFF
  const to = path.join(dir, toName)
  if (fs.existsSync(to)) throw new Error(L('Файл {name} уже существует', { name: toName }))
  try {
    fs.renameSync(from, to)
  } catch {
    throw new Error('Не удалось переименовать файл. Если игра запущена, закройте её и повторите')
  }
  renameLogged(packId, type, path.basename(name), toName)
  return toName
}

export type GraphNode = {
  file: string
  name: string
  version: string | null
  icon: string | null
  enabled: boolean
  modId: string | null
  requires: string[] // файлы модов, которые нужны этому
  requiredBy: string[] // файлы модов, которым нужен этот
  missing: string[] // id обязательных зависимостей, которых нет в сборке
}

// некоторые id в метаданных являются псевдонимами другого мода
const ID_ALIAS: Record<string, string> = { fabric: 'fabric-api' }

function modGraph(packId: number): GraphNode[] {
  const dir = path.join(instanceDir(packId), FOLDER.mod)
  const items = listInstalled(packId, 'mod')
  const metas = new Map(items.map((it) => [it.name, readModMeta(path.join(dir, it.name))]))
  const enabledOf = new Map(items.map((it) => [it.name, it.enabled]))

  // id мода -> файл (включённый файл важнее выключенного)
  const owner = new Map<string, string>()
  for (const it of items) {
    const m = metas.get(it.name)!
    for (const id of [m.id, ...m.provides]) {
      if (!id) continue
      const cur = owner.get(id)
      if (!cur || (it.enabled && !enabledOf.get(cur))) owner.set(id, it.name)
    }
  }
  const resolve = (id: string) => owner.get(id) ?? (ID_ALIAS[id] ? owner.get(ID_ALIAS[id]) : undefined)

  const nodes: GraphNode[] = items.map((it) => {
    const m = metas.get(it.name)!
    const requires = new Set<string>()
    const missing: string[] = []
    for (const id of m.requires) {
      const f = resolve(id)
      if (!f) missing.push(id)
      else if (f !== it.name) requires.add(f)
    }
    return {
      file: it.name,
      name: it.title,
      version: m.version,
      icon: it.icon,
      enabled: it.enabled,
      modId: m.id,
      requires: [...requires],
      requiredBy: [],
      missing,
    }
  })
  const byFile = new Map(nodes.map((n) => [n.file, n]))
  for (const n of nodes) for (const f of n.requires) byFile.get(f)?.requiredBy.push(n.file)
  return nodes
}

function removeInstalled(packId: number, type: ContentType, name: string) {
  const dir = path.join(instanceDir(packId), FOLDER[type])
  const target = path.join(dir, path.basename(name))
  if (path.dirname(target) !== dir) throw new Error('Неверное имя файла')
  fs.rmSync(target, { recursive: true, force: true })
  return true
}

function findWorldRoot(dir: string, depth = 0): string | null {
  if (fs.existsSync(path.join(dir, 'level.dat'))) return dir
  if (depth >= 2) return null
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === '__MACOSX') continue
    const found = findWorldRoot(path.join(dir, e.name), depth + 1)
    if (found) return found
  }
  return null
}

function uniqueName(dir: string, wanted: string) {
  const base = wanted.replace(/[<>:"/\\|?*]/g, '_').trim() || 'Карта'
  let name = base
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base} (${i})`
  return name
}

export function placeWorld(packId: number, fill: (tmp: string) => void, base: string) {
  const saves = path.join(instanceDir(packId), FOLDER.map)
  fs.mkdirSync(saves, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(saves, '.import-'))
  try {
    fill(tmp)
    const root = findWorldRoot(tmp)
    if (!root) throw new Error('Мир Minecraft не найден: в выбранном нет файла level.dat')
    const name = uniqueName(saves, root === tmp ? base : path.basename(root))
    fs.renameSync(root, path.join(saves, name))
    return name
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

async function importMap(packId: number, kind: 'zip' | 'folder') {
  const picked = await dialog.showOpenDialog(
    kind === 'zip'
      ? { title: 'Выберите архив с картой', properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip'] }] }
      : { title: 'Выберите папку с картой', properties: ['openDirectory'] },
  )
  if (picked.canceled || !picked.filePaths[0]) return null

  const src = picked.filePaths[0]
  const name = placeWorld(
    packId,
    (tmp) => (kind === 'zip' ? extractZip(src, tmp) : fs.cpSync(src, tmp, { recursive: true })),
    kind === 'zip' ? path.basename(src, path.extname(src)) : path.basename(src),
  )
  return { name }
}

export function registerContent() {
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R> | R) =>
    async (_e: unknown, ...a: A) => {
      try {
        return { ok: true as const, data: await fn(...a) }
      } catch (err) {
        console.error('CONTENT FAILED:', err)
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    }

  ipcMain.handle('content:search', wrap(search))
  // ставим мод вместе с обязательными зависимостями; в задания идёт только сам выбранный мод
  ipcMain.handle(
    'content:install',
    wrap(async (packId: number, item: InstallItem, mc: string, loader: string) => {
      const r = await installWithDeps(packId, item, mc, loader)
      recordInstall(packId, item.type)
      return r
    }),
  )
  ipcMain.handle('content:versions', wrap(listVersions))
  ipcMain.handle('content:list', wrap(listInstalled))
  ipcMain.handle('content:remove', wrap(removeInstalled))
  ipcMain.handle('content:toggle', wrap(toggleInstalled))
  ipcMain.handle('content:graph', wrap(modGraph))
  ipcMain.handle('content:categories', wrap(categories))
  ipcMain.handle('content:import-map', wrap(importMap))
  ipcMain.handle('content:cf-status', () => ({ hasKey: !!curseKey() }))
  ipcMain.handle('content:cf-set-key', wrap(setCurseKey))
}