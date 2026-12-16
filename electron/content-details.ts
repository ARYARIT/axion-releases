import { ipcMain } from 'electron'
import { fetchJson } from './net'
import { curseGet, labelFor, type ContentSource, type ContentType } from './content'
import { htmlToText, mdToText, toBlocks, type Block } from './catalog'

export type ContentDetail = {
  description: Block[]
  gallery: { url: string; title: string; description: string }[]
  author: string
  downloads: number
  followers: number | null
  created: string
  updated: string
  categories: string[]
  loaders: string[]
  mcVersions: string[]
  url: string
}

const MODRINTH = 'https://api.modrinth.com/v2'
const KNOWN_LOADERS = ['forge', 'fabric', 'neoforge', 'quilt', 'iris', 'optifine']
const CF_LOADER_NAME: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' }
const RELEASE = /^\d+\.\d+(\.\d+)?$/

const cmpVer = (a: string, b: string) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

const releaseVersions = (list: string[]) => [...new Set(list.filter((v) => RELEASE.test(v)))].sort((a, b) => cmpVer(b, a))

type MrProject = {
  body?: string
  project_type?: string
  slug?: string
  gallery?: { url: string; title?: string | null; description?: string | null; featured?: boolean; ordering?: number }[]
  downloads: number
  followers?: number
  published?: string
  updated?: string
  categories?: string[]
  additional_categories?: string[]
  loaders?: string[]
  game_versions?: string[]
}

async function modrinthDetail(item: { id: string; type: ContentType }): Promise<ContentDetail> {
  const [p, members] = await Promise.all([
    fetchJson<MrProject>(`${MODRINTH}/project/${item.id}`),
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
    author: owner?.user.username ?? '',
    downloads: p.downloads,
    followers: p.followers ?? null,
    created: p.published ?? '',
    updated: p.updated ?? '',
    categories: [...(p.categories ?? []), ...(p.additional_categories ?? [])]
      .filter((c) => !KNOWN_LOADERS.includes(c))
      .slice(0, 8)
      .map(labelFor),
    loaders: (p.loaders ?? []).filter((l) => KNOWN_LOADERS.includes(l)),
    mcVersions: releaseVersions(p.game_versions ?? []),
    url: `https://modrinth.com/${p.project_type ?? item.type}/${p.slug ?? item.id}`,
  }
}

type CfMod = {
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

async function curseDetail(item: { id: string }): Promise<ContentDetail> {
  const [mod, desc] = await Promise.all([
    curseGet<{ data: CfMod }>(`/mods/${item.id}`),
    curseGet<{ data: string }>(`/mods/${item.id}/description`).catch(() => ({ data: '' })),
  ])
  const m = mod.data
  const shots = (m.screenshots ?? []).filter((x) => x.url)
  const gallery = shots.length
    ? shots.map((x) => ({ url: x.url as string, title: x.title ?? '', description: x.description ?? '' }))
    : m.logo?.url
      ? [{ url: m.logo.url, title: '', description: '' }]
      : []
  const indexes = m.latestFilesIndexes ?? []
  const loaders = [
    ...new Set(indexes.map((i) => (i.modLoader ? CF_LOADER_NAME[i.modLoader] : '')).filter((l): l is string => !!l)),
  ]

  return {
    description: toBlocks(htmlToText(desc.data ?? '')),
    gallery,
    author: m.authors?.[0]?.name ?? '',
    downloads: m.downloadCount,
    followers: null,
    created: m.dateCreated ?? '',
    updated: m.dateModified ?? '',
    categories: (m.categories ?? []).slice(0, 8).map((c) => c.name),
    loaders,
    mcVersions: releaseVersions(indexes.map((i) => i.gameVersion)),
    url: m.links?.websiteUrl ?? `https://www.curseforge.com/minecraft/mc-mods/${item.id}`,
  }
}

const cache = new Map<string, { at: number; data: ContentDetail }>()

async function details(item: { id: string; type: ContentType; source?: ContentSource }) {
  const key = `${item.source ?? 'modrinth'}:${item.id}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data
  const data = item.source === 'curseforge' ? await curseDetail(item) : await modrinthDetail(item)
  cache.set(key, { at: Date.now(), data })
  return data
}

export function registerContentDetails() {
  ipcMain.handle('content:details', async (_e, item: { id: string; type: ContentType; source?: ContentSource }) => {
    try {
      return { ok: true as const, data: await details(item) }
    } catch (err) {
      console.error('CONTENT DETAILS FAILED:', err)
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
    }
  })
}