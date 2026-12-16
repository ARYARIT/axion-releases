import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { downloadFile, fetchJson } from './net'
import { extractZip } from './zip'
import { CURSE, CURSE_GAME, curseGet, curseKey } from './content'
import { L } from './mainI18n'

export type PackSource = 'modrinth' | 'curseforge'
type Sort = 'popular' | 'updated'

export type PackItem = {
  id: string
  source: PackSource
  title: string
  description: string
  icon: string | null
  image: string | null
  author: string
  downloads: number
  updated: string
  mcVersions: string[]
  loaders: string[]
  categories: string[]
}

type Query = {
  query?: string
  mcVersion?: string
  loader?: string
  tag?: string
  sort?: Sort
  sources?: PackSource[]
  offsets?: Partial<Record<PackSource, number>>
}

type Part = { items: PackItem[]; total: number; returned: number }

const MODRINTH = 'https://api.modrinth.com/v2'
const CURSE_MODPACKS = 4471
const PAGE = 24
const SOURCES: PackSource[] = ['modrinth', 'curseforge']
const LOADERS = ['forge', 'fabric', 'neoforge', 'quilt']
const CF_LOADER_ID: Record<string, number> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 }
const CF_LOADER_NAME: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' }
const RELEASE = /^\d+\.\d+(\.\d+)?$/

// ---------- Теги ----------
// modrinth: slug категории; curse: название категории CurseForge; query: слово для поиска,
// если у источника нет подходящей категории
type Tag = { id: string; label: string; modrinth?: string; curse?: string; query?: string }

export const TAGS: Tag[] = [
  { id: 'vanilla-plus', label: 'Vanilla+', curse: 'vanilla+', query: 'vanilla' },
  { id: 'light', label: 'Для слабых ПК', modrinth: 'lightweight', curse: 'small / light' },
  { id: 'zombie', label: 'Зомби апокалипсис', query: 'zombie' },
  { id: 'industrial', label: 'Индустриальная', modrinth: 'technology', curse: 'tech' },
  { id: 'explore', label: 'Исследование', curse: 'exploration', query: 'exploration' },
  { id: 'map', label: 'Карта', curse: 'map based', query: 'map' },
  { id: 'quests', label: 'Квесты', modrinth: 'quests', curse: 'quests' },
  { id: 'magic', label: 'Магия', modrinth: 'magic', curse: 'magic' },
  { id: 'minigames', label: 'Мини-игры', curse: 'mini game', query: 'minigame' },
  { id: 'multiplayer', label: 'Мультиплеер', modrinth: 'multiplayer', curse: 'multiplayer' },
  { id: 'adventure', label: 'Приключения и RPG', modrinth: 'adventure', curse: 'adventure and rpg' },
  { id: 'skyblock', label: 'СкайБлок', query: 'skyblock' },
  { id: 'hardcore', label: 'Хардкор', modrinth: 'challenging', curse: 'hardcore' },
  { id: 'horror', label: 'Хоррор', curse: 'horror', query: 'horror' },
  { id: 'expert', label: 'Экспертная', query: 'expert' },
  { id: 'pvp', label: 'PvP и сражения', modrinth: 'combat', curse: 'combat / pvp' },
  { id: 'russian', label: 'Сборки на русском', query: 'russian' },
]

const CAT_LABELS: Record<string, string> = {
  adventure: 'Приключения',
  challenging: 'Хардкор',
  combat: 'Бой',
  'kitchen-sink': 'Всё и сразу',
  lightweight: 'Лёгкая',
  magic: 'Магия',
  multiplayer: 'Мультиплеер',
  optimization: 'Оптимизация',
  quests: 'Квесты',
  technology: 'Технологии',
}

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]/g, '')
const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function cmpVer(a: string, b: string) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

const releaseVersions = (list: string[]) =>
  [...new Set(list.filter((v) => RELEASE.test(v)))].sort((a, b) => cmpVer(b, a))

let cfCats: Map<string, number> | null = null
async function curseCategoryId(name: string): Promise<number | null> {
  if (!cfCats) {
    const json = await curseGet<{ data: { id: number; name: string; isClass?: boolean }[] }>(
      `/categories?gameId=${CURSE_GAME}&classId=${CURSE_MODPACKS}`,
    )
    cfCats = new Map(json.data.filter((c) => !c.isClass).map((c) => [normName(c.name), c.id]))
  }
  return cfCats.get(normName(name)) ?? null
}

// ---------- Поиск ----------
async function searchModrinth(q: Query, tag: Tag | undefined, offset: number): Promise<Part> {
  const facets: string[][] = [['project_type:modpack']]
  if (q.mcVersion) facets.push([`versions:${q.mcVersion}`])
  if (q.loader) facets.push([`categories:${q.loader}`])
  let text = q.query ?? ''
  if (tag?.modrinth) facets.push([`categories:${tag.modrinth}`])
  else if (tag?.query) text = `${text} ${tag.query}`.trim()

  const index = q.sort === 'updated' ? 'updated' : 'downloads'
  const url =
    `${MODRINTH}/search?query=${encodeURIComponent(text)}` +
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
      categories?: string[]
      display_categories?: string[]
      versions?: string[]
      date_modified?: string
      featured_gallery?: string | null
      gallery?: string[]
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
      image: h.featured_gallery ?? h.gallery?.[0] ?? null,
      author: h.author,
      downloads: h.downloads,
      updated: h.date_modified ?? '',
      mcVersions: releaseVersions(h.versions ?? []),
      loaders: (h.categories ?? []).filter((c) => LOADERS.includes(c)),
      categories: (h.display_categories ?? [])
        .filter((c) => !LOADERS.includes(c))
        .slice(0, 3)
        .map((c) => CAT_LABELS[c] ?? c.charAt(0).toUpperCase() + c.slice(1)),
    })),
  }
}

async function searchCurse(q: Query, tag: Tag | undefined, offset: number): Promise<Part> {
  let text = q.query ?? ''
  let categoryId: number | null = null
  if (tag) {
    if (tag.curse) categoryId = await curseCategoryId(tag.curse).catch(() => null)
    if (categoryId == null && tag.query) text = `${text} ${tag.query}`.trim()
  }
  const p = new URLSearchParams({
    gameId: String(CURSE_GAME),
    classId: String(CURSE_MODPACKS),
    searchFilter: text,
    sortField: q.sort === 'updated' ? '3' : '2',
    sortOrder: 'desc',
    pageSize: String(PAGE),
    index: String(offset),
  })
  if (q.mcVersion) p.set('gameVersion', q.mcVersion)
  if (q.loader && CF_LOADER_ID[q.loader]) p.set('modLoaderType', String(CF_LOADER_ID[q.loader]))
  if (categoryId != null) p.set('categoryId', String(categoryId))

  const json = await curseGet<{
    data: {
      id: number
      name: string
      summary: string
      downloadCount: number
      logo?: { url?: string; thumbnailUrl?: string } | null
      screenshots?: { url?: string }[]
      authors?: { name: string }[]
      categories?: { name: string }[]
      dateModified?: string
      latestFilesIndexes?: { gameVersion: string; modLoader?: number }[]
    }[]
    pagination: { totalCount: number }
  }>(`/mods/search?${p}`)

  return {
    total: json.pagination?.totalCount ?? json.data.length,
    returned: json.data.length,
    items: json.data.map((m) => ({
      id: String(m.id),
      source: 'curseforge' as const,
      title: m.name,
      description: m.summary,
      icon: m.logo?.thumbnailUrl ?? m.logo?.url ?? null,
      image: m.screenshots?.[0]?.url ?? m.logo?.url ?? null,
      author: m.authors?.[0]?.name ?? '',
      downloads: m.downloadCount,
      updated: m.dateModified ?? '',
      mcVersions: releaseVersions((m.latestFilesIndexes ?? []).map((f) => f.gameVersion)),
      loaders: [
        ...new Set(
          (m.latestFilesIndexes ?? []).map((f) => (f.modLoader ? CF_LOADER_NAME[f.modLoader] : '')).filter(Boolean),
        ),
      ],
      categories: (m.categories ?? []).slice(0, 3).map((c) => c.name),
    })),
  }
}

function merge(lists: PackItem[][], sort: Sort) {
  const all = lists.flat().sort((a, b) =>
    sort === 'updated' ? b.updated.localeCompare(a.updated) : b.downloads - a.downloads,
  )
  const seen = new Set<string>()
  return all.filter((it) => {
    const key = normTitle(it.title)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

async function search(q: Query) {
  const sources = (q.sources?.length ? q.sources : SOURCES).filter((s) => SOURCES.includes(s))
  const tag = q.tag ? TAGS.find((t) => t.id === q.tag) : undefined
  const offsets = q.offsets ?? {}

  const settled = await Promise.allSettled(
    sources.map((s) =>
      s === 'modrinth' ? searchModrinth(q, tag, offsets.modrinth ?? 0) : searchCurse(q, tag, offsets.curseforge ?? 0),
    ),
  )

  const parts: Part[] = []
  const failures: string[] = []
  const nextOffsets: Partial<Record<PackSource, number>> = {}
  let hasMore = false
  let total = 0

  settled.forEach((r, i) => {
    const source = sources[i]
    if (r.status === 'fulfilled') {
      parts.push(r.value)
      total += r.value.total
      const next = (offsets[source] ?? 0) + r.value.returned
      nextOffsets[source] = next
      if (r.value.returned > 0 && next < r.value.total) hasMore = true
    } else {
      nextOffsets[source] = offsets[source] ?? 0
      const msg = r.reason instanceof Error ? r.reason.message : String(r.reason)
      console.error('CATALOG SEARCH FAILED:', source, r.reason)
      failures.push(`${source === 'curseforge' ? 'CurseForge' : 'Modrinth'}: ${msg}`)
    }
  })

  if (!parts.length) throw new Error(failures.join('. '))

  return {
    items: merge(
      parts.map((p) => p.items),
      q.sort ?? 'popular',
    ),
    hasMore,
    total,
    offsets: nextOffsets,
    note: failures.length ? failures.join('. ') : undefined,
  }
}

// ---------- Подробности сборки ----------
export type Block = { t: 'h' | 'p' | 'li'; text: string }
export type PackVersion = {
  id: string
  name: string
  number: string
  type: 'release' | 'beta' | 'alpha'
  mcVersions: string[]
  loaders: string[]
  date: string
  downloads: number
  changelog: string
}
export type PackDetail = {
  description: Block[]
  gallery: { url: string; title: string; description: string }[]
  created: string
  updated: string
  downloads: number
  followers: number | null
  author: string
  categories: string[]
  loaders: string[]
  mcVersions: string[]
  versions: PackVersion[]
  url: string
}

function decodeEntities(s: string) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeChar(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, n) => safeChar(Number(n), m))
    .replace(/&amp;/g, '&')
}
function safeChar(code: number, fallback: string) {
  try {
    return String.fromCodePoint(code)
  } catch {
    return fallback
  }
}

// Описания приходят как HTML (CurseForge) или Markdown (Modrinth). В интерфейс они попадают только
// как простой текст по блокам, без v-html, поэтому чужая разметка ничего не выполнит.
export function htmlToText(html: string) {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n\n## $1\n\n')
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<(br|\/p|\/div|\/ul|\/ol|\/tr|\/blockquote)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
}

export function mdToText(md: string) {
  return htmlToText(
    md
      .replace(/```[\s\S]*?```/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '\n## ')
      .replace(/^[ \t]*[-*+][ \t]+/gm, '- ')
      .replace(/^[ \t]*>[ \t]?/gm, '')
      .replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, '')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/`([^`]+)`/g, '$1'),
  )
}

export function toBlocks(text: string, maxBlocks = 150, maxChars = 9000): Block[] {
  const out: Block[] = []
  let chars = 0
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line || line === '-' || /^[-–—_=*\s]{3,}$/.test(line)) continue
    const block: Block = line.startsWith('## ')
      ? { t: 'h', text: line.slice(3).trim() }
      : line.startsWith('- ')
        ? { t: 'li', text: line.slice(2).trim() }
        : { t: 'p', text: line }
    if (!block.text) continue
    out.push(block)
    chars += block.text.length
    if (out.length >= maxBlocks || chars > maxChars) break
  }
  return out
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).trimEnd() + '…' : s)

type MrProject = {
  title: string
  body?: string
  description: string
  icon_url?: string | null
  gallery?: { url: string; title?: string | null; description?: string | null; featured?: boolean; ordering?: number }[]
  downloads: number
  followers?: number
  published?: string
  updated?: string
  categories?: string[]
  additional_categories?: string[]
  loaders?: string[]
  game_versions?: string[]
  slug?: string
}
type MrVersionInfo = {
  id: string
  name: string
  version_number: string
  version_type: string
  game_versions: string[]
  loaders: string[]
  date_published: string
  downloads: number
  changelog?: string | null
}

const vType = (t: string): PackVersion['type'] => (t === 'beta' ? 'beta' : t === 'alpha' ? 'alpha' : 'release')
const gameList = (list: string[]) => {
  const rel = releaseVersions(list)
  return rel.length ? rel : [...list]
}

async function detailsModrinth(item: { id: string }): Promise<PackDetail> {
  const [p, versions, members] = await Promise.all([
    fetchJson<MrProject>(`${MODRINTH}/project/${item.id}`),
    fetchJson<MrVersionInfo[]>(`${MODRINTH}/project/${item.id}/version`),
    fetchJson<{ role: string; user: { username: string } }[]>(`${MODRINTH}/project/${item.id}/members`).catch(
      () => [] as { role: string; user: { username: string } }[],
    ),
  ])
  const owner = members.find((m) => m.role === 'Owner') ?? members[0]
  const gallery = [...(p.gallery ?? [])]
    .sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || (a.ordering ?? 0) - (b.ordering ?? 0))
    .map((g) => ({ url: g.url, title: g.title ?? '', description: g.description ?? '' }))

  return {
    description: toBlocks(mdToText(p.body ?? '')),
    gallery,
    created: p.published ?? '',
    updated: p.updated ?? '',
    downloads: p.downloads,
    followers: p.followers ?? null,
    author: owner?.user.username ?? '',
    categories: [...(p.categories ?? []), ...(p.additional_categories ?? [])]
      .filter((c) => !LOADERS.includes(c))
      .slice(0, 6)
      .map((c) => CAT_LABELS[c] ?? c.charAt(0).toUpperCase() + c.slice(1)),
    loaders: (p.loaders ?? []).filter((l) => LOADERS.includes(l)),
    mcVersions: releaseVersions(p.game_versions ?? []),
    versions: versions
      .map((v) => ({
        id: v.id,
        name: v.name,
        number: v.version_number,
        type: vType(v.version_type),
        mcVersions: gameList(v.game_versions ?? []),
        loaders: (v.loaders ?? []).filter((l) => LOADERS.includes(l)),
        date: v.date_published,
        downloads: v.downloads,
        changelog: clip(
          toBlocks(mdToText(v.changelog ?? ''), 40, 1500)
            .map((b) => (b.t === 'li' ? '• ' + b.text : b.text))
            .join('\n'),
          1500,
        ),
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
    url: `https://modrinth.com/modpack/${p.slug ?? item.id}`,
  }
}

type CfModFull = {
  name: string
  summary: string
  logo?: { url?: string } | null
  screenshots?: { url?: string; title?: string; description?: string }[]
  downloadCount: number
  dateCreated?: string
  dateModified?: string
  authors?: { name: string }[]
  categories?: { name: string }[]
  links?: { websiteUrl?: string }
  latestFilesIndexes?: { gameVersion: string; modLoader?: number }[]
}
type CfFileFull = CfFile & {
  displayName: string
  releaseType: number
  gameVersions: string[]
  downloadCount: number
  isServerPack?: boolean
}

async function detailsCurse(item: { id: string }): Promise<PackDetail> {
  const [mod, desc, first] = await Promise.all([
    curseGet<{ data: CfModFull }>(`/mods/${item.id}`),
    curseGet<{ data: string }>(`/mods/${item.id}/description`).catch(() => ({ data: '' })),
    curseGet<{ data: CfFileFull[]; pagination?: { totalCount: number } }>(`/mods/${item.id}/files?pageSize=50&index=0`),
  ])
  const m = mod.data
  const files = [...first.data]
  const totalFiles = Math.min(first.pagination?.totalCount ?? files.length, 1000)
  if (totalFiles > 50) {
    const pages: number[] = []
    for (let i = 50; i < totalFiles; i += 50) pages.push(i)
    const rest = await Promise.all(
      pages.map((i) => curseGet<{ data: CfFileFull[] }>(`/mods/${item.id}/files?pageSize=50&index=${i}`)),
    )
    for (const r of rest) files.push(...r.data)
  }

  const versions: PackVersion[] = files
    .filter((f) => f.isAvailable !== false && !f.isServerPack)
    .map((f) => ({
      id: String(f.id),
      name: f.displayName || f.fileName,
      number: f.fileName.replace(/\.zip$/i, ''),
      type: f.releaseType === 3 ? ('alpha' as const) : f.releaseType === 2 ? ('beta' as const) : ('release' as const),
      mcVersions: gameList(f.gameVersions ?? []),
      loaders: (f.gameVersions ?? []).map((g) => g.toLowerCase()).filter((g) => LOADERS.includes(g)),
      date: f.fileDate,
      downloads: f.downloadCount ?? 0,
      changelog: '',
    }))
    .sort((a, b) => b.date.localeCompare(a.date))

  const shots = (m.screenshots ?? []).filter((x) => x.url)
  const gallery = shots.length
    ? shots.map((x) => ({ url: x.url as string, title: x.title ?? '', description: x.description ?? '' }))
    : m.logo?.url
      ? [{ url: m.logo.url, title: '', description: '' }]
      : []

  const loaderSet = new Set<string>()
  for (const v of versions) v.loaders.forEach((l) => loaderSet.add(l))

  return {
    description: toBlocks(htmlToText(desc.data ?? '')),
    gallery,
    created: m.dateCreated ?? '',
    updated: m.dateModified ?? '',
    downloads: m.downloadCount,
    followers: null,
    author: m.authors?.[0]?.name ?? '',
    categories: (m.categories ?? []).slice(0, 6).map((c) => c.name),
    loaders: [...loaderSet],
    mcVersions: releaseVersions(versions.flatMap((v) => v.mcVersions)),
    versions,
    url: m.links?.websiteUrl ?? `https://www.curseforge.com/minecraft/modpacks/${item.id}`,
  }
}

const detailCache = new Map<string, { at: number; data: PackDetail }>()

async function details(item: { id: string; source: PackSource }) {
  const k = `${item.source}:${item.id}`
  const hit = detailCache.get(k)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data
  const data = item.source === 'curseforge' ? await detailsCurse(item) : await detailsModrinth(item)
  detailCache.set(k, { at: Date.now(), data })
  return data
}

function openSite(url: string) {
  if (!/^https:\/\/(www\.)?(modrinth|curseforge)\.com\//.test(url)) throw new Error('Недопустимая ссылка')
  return shell.openExternal(url)
}

// ---------- Установка ----------
type Item = { id: string; source: PackSource; title: string; description: string; icon: string | null }
type Filters = { mcVersion?: string; loader?: string; versionId?: string }
type Report = (message: string, progress: number) => void

function recommendedJava(mc: string) {
  const [a = 1, b = 0, c = 0] = mc.split('.').map(Number)
  if (a >= 26) return 25
  if (b > 20 || (b === 20 && c >= 5)) return 21
  if (b >= 17) return 17
  return 8
}

const instanceDir = (id: number) => path.join(app.getPath('userData'), 'instances', String(id))

async function iconDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > 1_500_000) return null
    const mime = res.headers.get('content-type')?.split(';')[0] || 'image/png'
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

async function pool<T>(list: T[], size: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  const workers = Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) {
      const i = next++
      await fn(list[i], i)
    }
  })
  await Promise.all(workers)
}

function safeJoin(root: string, rel: string) {
  const dest = path.resolve(root, rel)
  if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(L('Недопустимый путь в сборке: {path}', { path: rel }))
  return dest
}

function copyOverrides(tmp: string, names: string[], dir: string) {
  for (const n of names) {
    const src = path.join(tmp, n)
    if (fs.existsSync(src) && fs.statSync(src).isDirectory()) {
      fs.cpSync(src, dir, { recursive: true, force: true })
    }
  }
}

type Resolved = { mc: string; loader: string; install: (dir: string, report: Report) => Promise<number> }

async function prepareModrinth(item: Item, f: Filters, tmp: string, report: Report): Promise<Resolved> {
  report('Ищу файл сборки…', 3)
  type MrFiles = { files: { url: string; filename: string; primary: boolean; hashes: { sha1?: string } }[] }
  let v: MrFiles | undefined
  if (f.versionId) {
    v = await fetchJson<MrFiles>(`${MODRINTH}/version/${encodeURIComponent(f.versionId)}`)
  } else {
    const params: string[] = []
    if (f.mcVersion) params.push(`game_versions=${encodeURIComponent(JSON.stringify([f.mcVersion]))}`)
    if (f.loader) params.push(`loaders=${encodeURIComponent(JSON.stringify([f.loader]))}`)
    const versions = await fetchJson<MrFiles[]>(
      `${MODRINTH}/project/${item.id}/version${params.length ? '?' + params.join('&') : ''}`,
    )
    v = versions[0]
  }
  if (!v) throw new Error('Для выбранных версии и ядра нет файла сборки')
  const file = v.files.find((x) => x.filename.endsWith('.mrpack')) ?? v.files.find((x) => x.primary) ?? v.files[0]
  if (!file) throw new Error('У версии сборки нет файлов')

  report('Скачиваю сборку…', 6)
  const zip = path.join(tmp, 'pack.zip')
  await downloadFile(file.url, zip, file.hashes.sha1)
  const unpacked = path.join(tmp, 'unpacked')
  fs.mkdirSync(unpacked, { recursive: true })
  extractZip(zip, unpacked)

  const indexPath = path.join(unpacked, 'modrinth.index.json')
  if (!fs.existsSync(indexPath)) throw new Error('В файле сборки нет modrinth.index.json')
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
    dependencies: Record<string, string>
    files: {
      path: string
      downloads: string[]
      hashes?: { sha1?: string }
      env?: { client?: string }
    }[]
  }
  const deps = index.dependencies ?? {}
  const mc = deps.minecraft
  const loader = deps['fabric-loader']
    ? 'fabric'
    : deps['quilt-loader']
      ? 'quilt'
      : deps.neoforge
        ? 'neoforge'
        : deps.forge
          ? 'forge'
          : ''
  if (!mc) throw new Error('В сборке не указана версия Minecraft')
  if (!loader) throw new Error('Не удалось определить ядро сборки')

  return {
    mc,
    loader,
    install: async (dir, rep) => {
      const files = index.files.filter((x) => x.env?.client !== 'unsupported')
      let done = 0
      let failed = 0
      await pool(files, 8, async (x) => {
        const dest = safeJoin(dir, x.path)
        try {
          if (!fs.existsSync(dest)) {
            let ok = false
            for (const url of x.downloads ?? []) {
              try {
                await downloadFile(url, dest, x.hashes?.sha1)
                ok = true
                break
              } catch {
                /* пробуем следующее зеркало */
              }
            }
            if (!ok) failed++
          }
        } catch (err) {
          console.error('PACK FILE FAILED:', x.path, err)
          failed++
        }
        done++
        rep(L('Скачиваю файлы… {done}/{total}', { done, total: files.length }), 10 + Math.round((done / Math.max(1, files.length)) * 85))
      })
      copyOverrides(unpacked, ['overrides', 'client-overrides'], dir)
      return failed
    },
  }
}

type CfFile = {
  id: number
  modId: number
  fileName: string
  fileDate: string
  downloadUrl: string | null
  isAvailable?: boolean
  hashes?: { value: string; algo: number }[]
}

async function cfPost<T>(p: string, body: unknown): Promise<T> {
  const key = curseKey()
  if (!key) throw new Error('Нужен API-ключ CurseForge')
  const res = await fetch(`${CURSE}${p}`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Axion/1.0' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw new Error(L('CurseForge: ошибка {status}', { status: res.status }))
  return (await res.json()) as T
}

const cfUrl = (f: CfFile) =>
  f.downloadUrl ?? `https://edge.forgecdn.net/files/${Math.floor(f.id / 1000)}/${f.id % 1000}/${encodeURIComponent(f.fileName)}`

async function prepareCurse(item: Item, f: Filters, tmp: string, report: Report): Promise<Resolved> {
  report('Ищу файл сборки…', 3)
  let file: CfFile | undefined
  if (f.versionId) {
    file = (await curseGet<{ data: CfFile }>(`/mods/${item.id}/files/${encodeURIComponent(f.versionId)}`)).data
  } else {
    const p = new URLSearchParams({ pageSize: '20' })
    if (f.mcVersion) p.set('gameVersion', f.mcVersion)
    if (f.loader && CF_LOADER_ID[f.loader]) p.set('modLoaderType', String(CF_LOADER_ID[f.loader]))
    const list = await curseGet<{ data: (CfFile & { isServerPack?: boolean })[] }>(`/mods/${item.id}/files?${p}`)
    file = list.data
      .filter((x) => x.isAvailable !== false && !x.isServerPack)
      .sort((a, b) => b.fileDate.localeCompare(a.fileDate))[0]
  }
  if (!file) throw new Error('Для выбранных версии и ядра нет файла сборки')

  report('Скачиваю сборку…', 6)
  const zip = path.join(tmp, 'pack.zip')
  await downloadFile(cfUrl(file), zip, file.hashes?.find((h) => h.algo === 1)?.value)
  const unpacked = path.join(tmp, 'unpacked')
  fs.mkdirSync(unpacked, { recursive: true })
  extractZip(zip, unpacked)

  const manifestPath = path.join(unpacked, 'manifest.json')
  if (!fs.existsSync(manifestPath)) throw new Error('В файле сборки нет manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    minecraft: { version: string; modLoaders?: { id: string; primary?: boolean }[] }
    files: { projectID: number; fileID: number; required?: boolean }[]
    overrides?: string
  }
  const mc = manifest.minecraft?.version
  const loaders = manifest.minecraft?.modLoaders ?? []
  const main = loaders.find((l) => l.primary) ?? loaders[0]
  const loader = main?.id.match(/^(forge|neoforge|fabric|quilt)/i)?.[1].toLowerCase() ?? ''
  if (!mc) throw new Error('В сборке не указана версия Minecraft')
  if (!loader) throw new Error('Не удалось определить ядро сборки')

  return {
    mc,
    loader,
    install: async (dir, rep) => {
      const refs = manifest.files ?? []
      rep('Получаю список файлов…', 8)
      const files: CfFile[] = []
      for (let i = 0; i < refs.length; i += 200) {
        const chunk = refs.slice(i, i + 200).map((r) => r.fileID)
        const r = await cfPost<{ data: CfFile[] }>('/mods/files', { fileIds: chunk })
        files.push(...r.data)
      }
      const classOf = new Map<number, number>()
      const modIds = [...new Set(files.map((x) => x.modId))]
      for (let i = 0; i < modIds.length; i += 200) {
        const r = await cfPost<{ data: { id: number; classId?: number }[] }>('/mods', { modIds: modIds.slice(i, i + 200) })
        for (const m of r.data) if (m.classId) classOf.set(m.id, m.classId)
      }
      const folderOf = (modId: number) => {
        const c = classOf.get(modId)
        return c === 12 ? 'resourcepacks' : c === 6552 ? 'shaderpacks' : 'mods'
      }

      let done = 0
      let failed = refs.length - files.length
      await pool(files, 8, async (x) => {
        try {
          const dest = safeJoin(dir, path.join(folderOf(x.modId), path.basename(x.fileName)))
          if (!fs.existsSync(dest)) {
            await downloadFile(cfUrl(x), dest, x.hashes?.find((h) => h.algo === 1)?.value)
          }
        } catch (err) {
          console.error('PACK FILE FAILED:', x.fileName, err)
          failed++
        }
        done++
        rep(L('Скачиваю файлы… {done}/{total}', { done, total: files.length }), 10 + Math.round((done / Math.max(1, files.length)) * 85))
      })
      copyOverrides(unpacked, [manifest.overrides ?? 'overrides'], dir)
      return failed
    },
  }
}

type Db = { createModpack: (...a: any[]) => any; deleteModpack: (...a: any[]) => any }

async function installPack(db: Db, profileId: number, item: Item, filters: Filters, report: Report) {
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'nexusmc-pack-'))
  let createdId: number | null = null
  try {
    const resolved =
      item.source === 'curseforge'
        ? await prepareCurse(item, filters, tmp, report)
        : await prepareModrinth(item, filters, tmp, report)

    const sysMb = Math.floor(os.totalmem() / 1024 / 1024)
    const cap = Math.max(2048, Math.floor((sysMb - 1024) / 256) * 256)
    const ramMax = Math.min(6144, cap)
    const input = {
      name: item.title.trim().slice(0, 32) || 'Сборка',
      description: (item.description ?? '').trim().slice(0, 300),
      loader: resolved.loader,
      mc_version: resolved.mc,
      java_version: recommendedJava(resolved.mc),
      ram_min: Math.min(2048, ramMax),
      ram_max: ramMax,
      icon: await iconDataUrl(item.icon),
    }
    const res = await db.createModpack(profileId, input)
    if (!res?.ok) throw new Error(res?.error ?? 'Не удалось создать сборку')
    const modpack = res.modpack as { id: number }
    createdId = modpack.id

    const dir = instanceDir(modpack.id)
    fs.mkdirSync(dir, { recursive: true })
    const skipped = await resolved.install(dir, report)
    report('Готово', 100)
    createdId = null
    return { modpack, skipped }
  } catch (err) {
    if (createdId != null) {
      try {
        await db.deleteModpack(createdId)
        fs.rmSync(instanceDir(createdId), { recursive: true, force: true })
      } catch {
        /* не мешаем показать исходную ошибку */
      }
    }
    throw err
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

export function registerCatalog(db: Db, getWin: () => BrowserWindow | null) {
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R> | R) =>
    async (_e: unknown, ...a: A) => {
      try {
        return { ok: true as const, data: await fn(...a) }
      } catch (err) {
        console.error('CATALOG FAILED:', err)
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    }

  ipcMain.handle('catalog:tags', () => TAGS.map((t) => ({ id: t.id, label: t.label })))
  ipcMain.handle('catalog:search', wrap(search))
  ipcMain.handle('catalog:details', wrap(details))
  ipcMain.handle('catalog:open', wrap(openSite))
  ipcMain.handle(
    'catalog:install',
    wrap((profileId: number, item: Item, filters: Filters, key: string) =>
      installPack(db, profileId, item, filters ?? {}, (message, progress) =>
        getWin()?.webContents.send('catalog:progress', { key, message, progress }),
      ),
    ),
  )
}