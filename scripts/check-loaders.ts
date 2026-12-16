import fs from 'node:fs'
import {
  forgeInstallerUrls,
  latestNeoForge,
  loadersUrl,
  metaCandidates,
  neoInstallerUrl,
  ornitheCandidates,
  ornitheGames,
  ornitheGen,
  ornitheProfileUrl,
  ornitheVanillaUrl,
  recommendedForge,
  type MetaKind,
} from '../electron/loader-meta'
import { fetchJson, pool, request, urlExists } from '../electron/net'

const MANIFEST_URL = 'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json'

type Row = { mc: string; forge: string; neoforge: string; fabric: string; quilt: string; ornithe: string }

const short = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 60)

async function checkForge(mc: string): Promise<string> {
  try {
    const ver = await recommendedForge(mc)
    const urls = await forgeInstallerUrls(mc, ver)
    for (const u of urls) if (await urlExists(u)) return `ok ${ver}`
    return `нет установщика ${ver}`
  } catch {
    return 'нет'
  }
}

async function checkNeo(mc: string): Promise<string> {
  try {
    const { version, artifact } = await latestNeoForge(mc)
    return (await urlExists(neoInstallerUrl(artifact, version))) ? `ok ${version}` : `нет установщика ${version}`
  } catch {
    return 'нет'
  }
}

async function checkMeta(kind: MetaKind, mc: string): Promise<string> {
  try {
    const list = await metaCandidates(kind, mc)
    if (!list.length) return 'нет'
    const base = await loadersUrl(kind, mc)
    const res = await request(`${base}/${mc}/${list[0].version}/profile/json`)
    const profile = (await res.json()) as { mainClass?: string }
    const legacy = kind === 'fabric' && base.includes('legacyfabric') ? ' (legacy)' : ''
    return profile.mainClass ? `ok ${list[0].version}${legacy}` : 'профиль без mainClass'
  } catch (err) {
    if (err instanceof Error && /HTTP 40[04]/.test(err.message)) return 'нет'
    return `ошибка: ${short(err)}`
  }
}

async function checkOrnithe(mc: string): Promise<string> {
  try {
    const games = await ornitheGames()
    if (!games || !games.has(mc)) return 'нет'
    const gen = await ornitheGen()
    if (!(await urlExists(ornitheVanillaUrl(gen, mc)))) return 'нет ванильного профиля'
    const list = await ornitheCandidates(gen)
    if (!list.length) return 'нет'
    const res = await request(ornitheProfileUrl(gen, mc, list[0].version))
    const profile = (await res.json()) as { mainClass?: string }
    return profile.mainClass ? `ok ${list[0].version}` : 'профиль без mainClass'
  } catch (err) {
    if (err instanceof Error && /HTTP 40[04]/.test(err.message)) return 'нет'
    return `ошибка: ${short(err)}`
  }
}

async function main() {
  const manifest = await fetchJson<{ versions: { id: string; type: string }[] }>(MANIFEST_URL)
  const releases = manifest.versions.filter((v) => v.type === 'release').map((v) => v.id)
  const versions = releases

  const rows: Row[] = []
  let done = 0
  await pool(versions, 4, async (mc) => {
    const [forge, neoforge, fabric, quilt, ornithe] = await Promise.all([
      checkForge(mc),
      checkNeo(mc),
      checkMeta('fabric', mc),
      checkMeta('quilt', mc),
      checkOrnithe(mc),
    ])
    rows.push({ mc, forge, neoforge, fabric, quilt, ornithe })
    done++
    process.stdout.write(`\r${done}/${versions.length}`)
  })
  process.stdout.write('\n')

  rows.sort((a, b) => versions.indexOf(a.mc) - versions.indexOf(b.mc))
  const cols = ['mc', 'forge', 'neoforge', 'fabric', 'quilt', 'ornithe'] as const
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => r[c].length)))
  const line = (r: Row) => cols.map((c, i) => r[c].padEnd(width[i])).join('  ')
  const header = line({ mc: 'mc', forge: 'forge', neoforge: 'neoforge', fabric: 'fabric', quilt: 'quilt', ornithe: 'ornithe' })
  const report = [header, ...rows.map(line)].join('\n')

  fs.writeFileSync('loader-report.txt', report + '\n')
  console.log(report)

  const bad = rows.filter((r) =>
    [r.forge, r.neoforge, r.fabric, r.quilt, r.ornithe].some(
      (v) => v.startsWith('ошибка') || v.startsWith('нет установщика') || v.startsWith('профиль') || v.startsWith('нет ванильного'),
    ),
  )
  console.log(bad.length ? `\nПроблемных строк: ${bad.length}` : '\nПроблемных строк нет')
}

main()