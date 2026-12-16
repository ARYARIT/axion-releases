type LoaderId = 'forge' | 'fabric' | 'neoforge' | 'quilt'

const RELEASE = /^\d+\.\d+(\.\d+)?$/
const TTL = 30 * 60 * 1000
const cache = new Map<LoaderId, { at: number; list: string[] }>()

const FORGE_META = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml'
const NEOFORGE_META = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml'
const NEOFORGE_LEGACY_META = 'https://maven.neoforged.net/releases/net/neoforged/forge/maven-metadata.xml'
const FABRIC_GAME = 'https://meta.fabricmc.net/v2/versions/game'
const LEGACY_FABRIC_GAME = 'https://meta.legacyfabric.net/v2/versions/game'
const ORNITHE_GAME = 'https://meta.ornithemc.net/v3/versions/gen2/game'
const QUILT_GAME = 'https://meta.quiltmc.org/v3/versions/game'

async function request(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  return res
}

async function xmlVersions(url: string) {
  const xml = await (await request(url)).text()
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])
}

async function metaGame(url: string) {
  const data = (await (await request(url)).json()) as { version: string; stable?: boolean }[]
  return data.filter((g) => g.stable !== false && RELEASE.test(g.version)).map((g) => g.version)
}

function cmpMc(a: string, b: string) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

async function union(tasks: Promise<string[]>[]) {
  const results = await Promise.allSettled(tasks)
  const set = new Set<string>()
  let anyOk = false
  for (const r of results) {
    if (r.status === 'fulfilled') {
      anyOk = true
      r.value.forEach((v) => set.add(v))
    } else {
      console.error('LOADER VERSIONS SOURCE FAILED:', r.reason)
    }
  }
  if (!anyOk) throw new Error('all sources failed')
  return [...set]
}

async function forgeVersions() {
  const set = new Set<string>()
  for (const v of await xmlVersions(FORGE_META)) {
    const mc = v.split('-')[0]
    if (RELEASE.test(mc) && cmpMc(mc, '1.5.2') >= 0) set.add(mc)
  }
  return [...set]
}

async function neoforgeModern() {
  const set = new Set<string>()
  for (const v of await xmlVersions(NEOFORGE_META)) {
    const m = v.match(/^(\d+)\.(\d+)\.(\d+)/)
    if (!m) continue
    const a = Number(m[1])
    if (a >= 26) {
      set.add(`${a}.${m[2]}${m[3] === '0' ? '' : `.${m[3]}`}`)
    } else if (a >= 20) {
      set.add(`1.${a}${m[2] === '0' ? '' : `.${m[2]}`}`)
    }
  }
  return [...set]
}

async function neoforgeLegacy() {
  const has = (await xmlVersions(NEOFORGE_LEGACY_META)).some((v) => v.startsWith('1.20.1-'))
  return has ? ['1.20.1'] : []
}

async function quiltVersions() {
  const list = await metaGame(QUILT_GAME)
  return list.filter((v) => Number(v.split('.')[0]) < 26 && cmpMc(v, '1.14.4') >= 0)
}

const sources: Record<LoaderId, () => Promise<string[]>> = {
  forge: forgeVersions,
  neoforge: () => union([neoforgeModern(), neoforgeLegacy()]),
  fabric: () => union([metaGame(FABRIC_GAME), metaGame(LEGACY_FABRIC_GAME), metaGame(ORNITHE_GAME)]),
  quilt: quiltVersions,
}

export async function getLoaderVersions(loader: string): Promise<string[]> {
  if (!(loader in sources)) return []
  const id = loader as LoaderId
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < TTL) return hit.list
  try {
    const list = await sources[id]()
    cache.set(id, { at: Date.now(), list })
    return list
  } catch (err) {
    console.error('LOADER VERSIONS FAILED:', id, err)
    return hit?.list ?? []
  }
}