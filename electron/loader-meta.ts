import { L } from './mainI18n'
import { fetchJson, fetchText } from './net'

export const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged'
export const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const PROMOS_URL = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const TTL = 60 * 60 * 1000

export const META = {
  fabric: {
    label: 'Fabric',
    loaders: 'https://meta.fabricmc.net/v2/versions/loader',
    games: 'https://meta.fabricmc.net/v2/versions/game',
  },
  quilt: {
    label: 'Quilt',
    loaders: 'https://meta.quiltmc.org/v3/versions/loader',
    games: 'https://meta.quiltmc.org/v3/versions/game',
  },
} as const

export const LEGACY_FABRIC = {
  loaders: 'https://meta.legacyfabric.net/v2/versions/loader',
  games: 'https://meta.legacyfabric.net/v2/versions/game',
} as const

export type MetaKind = keyof typeof META

export type MetaCandidate = { version: string; minJava: number | null }

export const isModernMc = (mc: string) => Number(mc.split('.')[0]) >= 26

const numParts = (v: string) => v.split(/[.\-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : -1))

export function compareVersions(a: string, b: string): number {
  const x = numParts(a)
  const y = numParts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export const mavenVersions = (xml: string) => [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])

export function neoPrefix(mc: string): { artifact: 'forge' | 'neoforge'; prefix: string } | null {
  if (mc === '1.20.1') return { artifact: 'forge', prefix: '1.20.1-' }
  const [a = 0, b = 0, c] = mc.split('.').map(Number)
  if (a >= 26) return { artifact: 'neoforge', prefix: c === undefined ? `${a}.${b}.0.` : `${a}.${b}.${c}.` }
  if (a === 1 && b >= 20) return { artifact: 'neoforge', prefix: c === undefined ? `${b}.0.` : `${b}.${c}.` }
  return null
}

function memo<T>(fn: () => Promise<T>): () => Promise<T | null> {
  let at = 0
  let value: T | null = null
  return async () => {
    if (value !== null && Date.now() - at < TTL) return value
    try {
      value = await fn()
      at = Date.now()
    } catch (err) {
      console.error('LOADER LIST FAILED:', err)
    }
    return value
  }
}

export const forgePromos = memo(async () => (await fetchJson<{ promos: Record<string, string> }>(PROMOS_URL)).promos)

export const forgeAll = memo(async () => mavenVersions(await fetchText(`${FORGE_MAVEN}/maven-metadata.xml`)))

export const neoLists = memo(async () => ({
  neoforge: mavenVersions(await fetchText(`${NEO_MAVEN}/neoforge/maven-metadata.xml`)),
  forge: mavenVersions(await fetchText(`${NEO_MAVEN}/forge/maven-metadata.xml`)),
}))

const gameSet = (url: string) => memo(async () => new Set((await fetchJson<{ version: string }[]>(url)).map((g) => g.version)))

const gameLists = {
  fabric: gameSet(META.fabric.games),
  legacyFabric: gameSet(LEGACY_FABRIC.games),
  quilt: gameSet(META.quilt.games),
}

const ORNITHE_META = 'https://meta.ornithemc.net'
const ORNITHE_SITE = 'https://ornithemc.net/mc-versions'

export const ornitheGeneration = memo(
  async () =>
    (await fetchJson<{ stableIntermediaryGeneration: number }>(`${ORNITHE_META}/v3/versions/intermediary_generations`))
      .stableIntermediaryGeneration,
)

export async function ornitheGen(): Promise<number> {
  return (await ornitheGeneration()) ?? 2
}

const ornitheGameCache = new Map<number, () => Promise<Set<string> | null>>()

export async function ornitheGames(): Promise<Set<string> | null> {
  const gen = await ornitheGen()
  let load = ornitheGameCache.get(gen)
  if (!load) {
    load = memo(
      async () =>
        new Set(
          (await fetchJson<{ version: string; environment?: string }[]>(`${ORNITHE_META}/v3/versions/gen${gen}/game`))
            .filter((g) => g.environment !== 'server')
            .map((g) => g.version),
        ),
    )
    ornitheGameCache.set(gen, load)
  }
  return load()
}

export const ornitheVanillaUrl = (gen: number, mc: string) =>
  `${ORNITHE_SITE}/gen${gen}/version/manifest/${encodeURIComponent(mc)}.json`

export const ornitheProfileUrl = (gen: number, mc: string, loaderVersion: string) =>
  `${ORNITHE_META}/v3/versions/gen${gen}/fabric-loader/${encodeURIComponent(mc)}/${loaderVersion}/profile/json`

export async function ornitheLibraries(gen: number, mc: string): Promise<{ name: string; url?: string }[]> {
  try {
    return await fetchJson<{ name: string; url?: string }[]>(
      `${ORNITHE_META}/v3/versions/gen${gen}/libraries/${encodeURIComponent(mc)}`,
    )
  } catch {
    return []
  }
}

export async function ornitheCandidates(gen: number): Promise<MetaCandidate[]> {
  const list = await fetchJson<{ version: string; stable?: boolean }[]>(
    `${ORNITHE_META}/v3/versions/gen${gen}/fabric-loader`,
  )
  const items = list.map((x) => ({
    version: x.version,
    stable: x.stable === true || (x.stable === undefined && !x.version.includes('-')),
  }))
  const byNewest = (a: { version: string }, b: { version: string }) => compareVersions(b.version, a.version)
  const stable = items.filter((x) => x.stable).sort(byNewest)
  const rest = items.filter((x) => !x.stable).sort(byNewest)
  return [...stable, ...rest].map(({ version }) => ({ version, minJava: null }))
}

async function forgeFromMaven(mc: string): Promise<string | null> {
  const all = await forgeAll()
  if (!all) return null
  const prefix = `${mc}-`
  const suffix = `-${mc}`
  const versions = all
    .filter((v) => v.startsWith(prefix))
    .map((v) => v.slice(prefix.length))
    .map((v) => (v.endsWith(suffix) ? v.slice(0, -suffix.length) : v))
  if (!versions.length) return null
  return [...versions].sort(compareVersions)[versions.length - 1]
}

export async function loaderAvailability(mc: string): Promise<Record<string, boolean | null>> {
  const [promos, forgeList, neo, fabric, legacy, quilt, ornithe] = await Promise.all([
    forgePromos(),
    forgeAll(),
    neoLists(),
    gameLists.fabric(),
    gameLists.legacyFabric(),
    gameLists.quilt(),
    ornitheGames(),
  ])
  const np = neoPrefix(mc)
  const forgeKnown = Boolean(promos?.[`${mc}-recommended`] ?? promos?.[`${mc}-latest`])
  const forgeListed = Boolean(forgeList?.some((v) => v.startsWith(`${mc}-`)))
  return {
    forge: promos || forgeList ? forgeKnown || forgeListed : null,
    neoforge: !np ? false : neo ? neo[np.artifact].some((v) => v.startsWith(np.prefix)) : null,
    fabric: fabric || legacy ? Boolean(fabric?.has(mc) || legacy?.has(mc)) : null,
    quilt: quilt ? quilt.has(mc) : null,
    ornithe: ornithe ? ornithe.has(mc) : null,
  }
}

export async function recommendedForge(mc: string): Promise<string> {
  const promos = await forgePromos()
  const version = promos?.[`${mc}-recommended`] ?? promos?.[`${mc}-latest`] ?? (await forgeFromMaven(mc))
  if (!version) throw new Error(L('Для Minecraft {0} нет версии Forge', { 0: String(mc) }))
  return version
}

export async function forgeInstallerUrls(mc: string, ver: string): Promise<string[]> {
  let names = [`${mc}-${ver}`, `${mc}-${ver}-${mc}`]
  try {
    const all = mavenVersions(await fetchText(`${FORGE_MAVEN}/maven-metadata.xml`))
    const full = all.find((v) => v === `${mc}-${ver}`) ?? all.find((v) => v.startsWith(`${mc}-${ver}-`))
    if (full) names = [full]
  } catch {
    names = [`${mc}-${ver}`, `${mc}-${ver}-${mc}`]
  }
  return names.map((n) => `${FORGE_MAVEN}/${n}/forge-${n}-installer.jar`)
}

export async function latestNeoForge(mc: string): Promise<{ version: string; artifact: 'forge' | 'neoforge' }> {
  const np = neoPrefix(mc)
  if (!np) throw new Error(L('NeoForge не поддерживает Minecraft {0}', { 0: String(mc) }))
  const lists = await neoLists()
  if (!lists) throw new Error('Не удалось получить список версий NeoForge')
  const matching = lists[np.artifact].filter((v) => v.startsWith(np.prefix))
  const stable = matching.filter((v) => !/[a-z]/i.test(v.slice(np.prefix.length)))
  const candidates = stable.length ? stable : matching
  if (!candidates.length) throw new Error(L('Для Minecraft {0} нет версии NeoForge', { 0: String(mc) }))
  const version = [...candidates].sort(compareVersions)[candidates.length - 1]
  return { version, artifact: np.artifact }
}

export const neoInstallerUrl = (artifact: 'forge' | 'neoforge', ver: string) =>
  `${NEO_MAVEN}/${artifact}/${ver}/${artifact}-${ver}-installer.jar`

export async function loadersUrl(kind: MetaKind, mc: string): Promise<string> {
  if (kind === 'fabric') {
    const [official, legacy] = await Promise.all([gameLists.fabric(), gameLists.legacyFabric()])
    if (!official?.has(mc) && legacy?.has(mc)) return LEGACY_FABRIC.loaders
  }
  return META[kind].loaders
}

export async function metaCandidates(kind: MetaKind, mc: string): Promise<MetaCandidate[]> {
  const base = await loadersUrl(kind, mc)
  const list = await fetchJson<
    { loader: { version: string; stable?: boolean }; launcherMeta?: { min_java_version?: number } }[]
  >(`${base}/${mc}`)
  const items = list.map((x) => ({
    version: x.loader.version,
    minJava: x.launcherMeta?.min_java_version ?? null,
    stable: x.loader.stable === true || (x.loader.stable === undefined && !x.loader.version.includes('-')),
  }))
  const byNewest = (a: { version: string }, b: { version: string }) => compareVersions(b.version, a.version)
  const stable = items.filter((x) => x.stable).sort(byNewest)
  const rest = items.filter((x) => !x.stable).sort(byNewest)
  return [...stable, ...rest].map(({ version, minJava }) => ({ version, minJava }))
}