import { L } from './mainI18n'
import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import {
  META,
  forgeInstallerUrls,
  latestNeoForge,
  loadersUrl,
  metaCandidates,
  neoInstallerUrl,
  ornitheCandidates,
  ornitheGen,
  ornitheLibraries,
  ornitheProfileUrl,
  ornitheVanillaUrl,
  recommendedForge,
  type MetaCandidate,
  type MetaKind,
} from './loader-meta'
import { downloadFile, fetchText, urlExists, type Report } from './net'

export type LoaderResult = { id: string; loaderVersion: string; minJava?: number }

type LoaderPlan = {
  version: string
  resolveUrls: () => Promise<string[]>
  expectedId: string
  label: string
  neo: boolean
}

const LOADER_LIB = {
  fabric: /^net\.fabricmc:fabric-loader:/,
  quilt: /^org\.quiltmc:quilt-loader:/,
}

const DEFAULT_MAVEN = {
  fabric: 'https://maven.fabricmc.net/',
  quilt: 'https://maven.quiltmc.org/repository/release/',
}

const MAX_CANDIDATES = 8

export const versionJson = (root: string, id: string) => path.join(root, 'versions', id, `${id}.json`)
export const versionJar = (root: string, id: string) => path.join(root, 'versions', id, `${id}.jar`)

async function planForge(mc: string, saved: string | null): Promise<LoaderPlan> {
  const ver = saved ?? (await recommendedForge(mc))
  return {
    version: ver,
    resolveUrls: () => forgeInstallerUrls(mc, ver),
    expectedId: `${mc}-forge-${ver}`,
    label: `Forge ${ver}`,
    neo: false,
  }
}

async function planNeoForge(mc: string, saved: string | null): Promise<LoaderPlan> {
  const latest = saved ? null : await latestNeoForge(mc)
  const artifact = latest?.artifact ?? (mc === '1.20.1' ? 'forge' : 'neoforge')
  const ver = saved ?? (latest as { version: string }).version
  return {
    version: ver,
    resolveUrls: async () => [neoInstallerUrl(artifact, ver)],
    expectedId: artifact === 'forge' ? `${mc}-forge-${ver.slice(mc.length + 1)}` : `neoforge-${ver}`,
    label: `NeoForge ${ver}`,
    neo: true,
  }
}

function parseZip(buf: Buffer): Map<string, () => Buffer> {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Не удалось прочитать файл установщика')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, () => Buffer>()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const elen = buf.readUInt16LE(p + 30)
    const clen = buf.readUInt16LE(p + 32)
    const lho = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nlen)
    p += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28)
    const data = buf.subarray(start, start + csize)
    out.set(name, () => (method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data)))
  }
  return out
}

function mavenPath(coord: string): string {
  const [group, artifact, version, classifier] = coord.split(':')
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.jar`
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`
}

function installLegacyForge(jarPath: string, root: string, mc: string): string | null {
  const zip = parseZip(fs.readFileSync(jarPath))
  const profileEntry = zip.get('install_profile.json')
  if (!profileEntry) return null
  const profile = JSON.parse(profileEntry().toString('utf8'))
  if (!profile.versionInfo || !profile.install?.path || !profile.install?.filePath) return null

  const info = profile.versionInfo
  const id = info.id as string
  const forgeFile = zip.get(profile.install.filePath)
  if (!forgeFile) throw new Error(L('В установщике Forge нет файла {0}', { 0: String(profile.install.filePath) }))

  const dest = path.join(root, 'libraries', mavenPath(profile.install.path))
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, forgeFile())

  const text = JSON.stringify(info, null, 2).replaceAll(
    'http://files.minecraftforge.net/maven/',
    'https://maven.minecraftforge.net/',
  )
  fs.mkdirSync(path.dirname(versionJson(root, id)), { recursive: true })
  fs.writeFileSync(versionJson(root, id), text)

  if (!info.inheritsFrom) {
    fs.copyFileSync(versionJar(root, mc), versionJar(root, id))
  }
  return id
}

function versionIds(root: string): string[] {
  const dir = path.join(root, 'versions')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((n) => fs.existsSync(versionJson(root, n)))
}

function findInstalledVersion(root: string, plan: LoaderPlan, mc: string, before: string[] | null): string | null {
  if (fs.existsSync(versionJson(root, plan.expectedId))) return plan.expectedId
  const all = versionIds(root).filter((n) => plan.neo || n.includes(mc))
  const lastPart = plan.version.split('-').pop() as string
  const fresh = before ? all.filter((n) => !before.includes(n)) : []
  return (
    all.find((n) => n.includes(plan.version)) ??
    (/^\d/.test(lastPart) ? all.find((n) => n.includes(lastPart)) : undefined) ??
    fresh[0] ??
    null
  )
}

function runInstaller(javaPath: string, jar: string, root: string, plan: LoaderPlan, flag: string, report: Report) {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(javaPath, ['-Djava.awt.headless=true', '-jar', jar, flag, root], {
      cwd: root,
      windowsHide: true,
    })
    const tail: string[] = []
    let lastReport = 0
    const timer = setTimeout(() => proc.kill(), 15 * 60 * 1000)
    const onData = (chunk: Buffer) => {
      const lines = chunk.toString().split(/\r?\n/).filter(Boolean)
      for (const l of lines) console.log('[installer]', l)
      tail.push(...lines)
      if (tail.length > 30) tail.splice(0, tail.length - 30)
      const now = Date.now()
      if (lines.length && now - lastReport > 700) {
        lastReport = now
        report(L('Устанавливаю {0}… {1}', { 0: String(plan.label), 1: String(lines[lines.length - 1].slice(0, 70)) }), 20)
      }
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    proc.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve()
      reject(new Error(L('Установщик {0} завершился с ошибкой (код {1}): {2}', { 0: String(plan.label), 1: String(code), 2: String(tail.slice(-4).join(' | ')) })))
    })
  })
}

async function ensureForgeLike(
  loader: 'forge' | 'neoforge',
  mc: string,
  root: string,
  javaPath: string,
  saved: string | null,
  report: Report,
): Promise<LoaderResult> {
  report(L('Ищу версию {0}…', { 0: String(loader === 'forge' ? 'Forge' : 'NeoForge') }), 10)
  const plan = loader === 'forge' ? await planForge(mc, saved) : await planNeoForge(mc, saved)

  const already = findInstalledVersion(root, plan, mc, null)
  if (already) return { id: already, loaderVersion: plan.version }

  report(L('Скачиваю установщик {0}…', { 0: String(plan.label) }), 14)
  let url: string | null = null
  for (const u of await plan.resolveUrls()) {
    if (await urlExists(u)) {
      url = u
      break
    }
  }
  if (!url) throw new Error(L('Не найден установщик {0}', { 0: String(plan.label) }))
  const jar = path.join(app.getPath('userData'), 'installers', `${loader}-${mc}-${plan.version}.jar`)
  await downloadFile(url, jar)

  if (loader === 'forge') {
    const legacyId = installLegacyForge(jar, root, mc)
    if (legacyId) return { id: legacyId, loaderVersion: plan.version }
  }

  fs.mkdirSync(root, { recursive: true })
  const profiles = path.join(root, 'launcher_profiles.json')
  if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, JSON.stringify({ profiles: {} }))

  report(L('Устанавливаю {0}… (может занять несколько минут)', { 0: String(plan.label) }), 20)
  const before = versionIds(root)
  const flags = ['--installClient', '--install-client']
  let failure: unknown = null
  for (let i = 0; i < flags.length; i++) {
    try {
      await runInstaller(javaPath, jar, root, plan, flags[i], report)
      failure = null
      break
    } catch (err) {
      failure = err
      const text = err instanceof Error ? err.message : String(err)
      if (i === flags.length - 1 || !/unrecogni|unknown|not a recognized|usage/i.test(text)) break
    }
  }
  if (failure) {
    fs.rmSync(jar, { force: true })
    throw failure
  }

  const id = findInstalledVersion(root, plan, mc, before)
  if (!id) throw new Error(L('Установщик {0} завершился, но версия не появилась', { 0: String(plan.label) }))
  return { id, loaderVersion: plan.version }
}

async function loaderJavaMajor(kind: MetaKind, profileText: string, root: string): Promise<number | null> {
  const profile = JSON.parse(profileText) as { libraries?: { name: string; url?: string }[] }
  const lib = profile.libraries?.find((l) => LOADER_LIB[kind].test(l.name))
  if (!lib) return null
  const base = (lib.url ?? DEFAULT_MAVEN[kind]).replace(/\/?$/, '/')
  const rel = mavenPath(lib.name)
  const dest = path.join(root, 'libraries', rel)
  await downloadFile(base + rel, dest)
  const zip = parseZip(fs.readFileSync(dest))
  const names = [...zip.keys()].filter((n) => n.endsWith('.class') && !n.startsWith('META-INF/'))
  const entry = names.find((n) => n.endsWith('/knot/KnotClient.class')) ?? names[0]
  if (!entry) return null
  const read = zip.get(entry)
  if (!read) return null
  return read().readUInt16BE(6) - 44
}

async function metaProfileText(kind: MetaKind, mc: string, version: string, root: string): Promise<string> {
  const local = versionJson(root, `${kind}-loader-${version}-${mc}`)
  if (fs.existsSync(local)) return fs.readFileSync(local, 'utf8')
  return fetchText(`${await loadersUrl(kind, mc)}/${mc}/${version}/profile/json`)
}

async function ensureMetaLoader(
  kind: MetaKind,
  mc: string,
  root: string,
  javaMajor: number,
  saved: string | null,
  report: Report,
): Promise<LoaderResult> {
  const meta = META[kind]

  report(L('Ищу версию {0}…', { 0: String(meta.label) }), 10)
  const savedOk = saved !== null && /^0\.\d+\.\d+/.test(saved)
  const candidates: MetaCandidate[] = savedOk
    ? [{ version: saved as string, minJava: null }]
    : (await metaCandidates(kind, mc)).slice(0, MAX_CANDIDATES)
  if (!candidates.length) throw new Error(L('{0} не поддерживает Minecraft {1}', { 0: String(meta.label), 1: String(mc) }))

  let fallback: { version: string; text: string; major: number | null } | null = null
  let chosen: { version: string; text: string; major: number | null } | null = null
  let lastError: unknown = null

  for (const c of candidates) {
    if (c.minJava !== null && c.minJava > javaMajor) continue
    try {
      const text = await metaProfileText(kind, mc, c.version, root)
      const major = await loaderJavaMajor(kind, text, root)
      const item = { version: c.version, text, major }
      if (major === null || major <= javaMajor) {
        chosen = item
        break
      }
      fallback ??= item
    } catch (err) {
      lastError = err
    }
  }

  const picked = chosen ?? fallback
  if (!picked) throw lastError ?? new Error(L('Не удалось подобрать версию {0} для Minecraft {1}', { 0: String(meta.label), 1: String(mc) }))

  report(L('Устанавливаю {0}…', { 0: String(meta.label) }), 12)
  const realId = (JSON.parse(picked.text) as { id?: string }).id ?? `${kind}-loader-${picked.version}-${mc}`
  if (!fs.existsSync(versionJson(root, realId))) {
    fs.mkdirSync(path.dirname(versionJson(root, realId)), { recursive: true })
    fs.writeFileSync(versionJson(root, realId), picked.text)
  }
  const needsMore = picked.major !== null && picked.major > javaMajor
  return {
    id: realId,
    loaderVersion: picked.version,
    ...(needsMore ? { minJava: picked.major as number } : {}),
  }
}

const ORNITHE_MAVEN = 'https://maven.ornithemc.net/releases/'

async function ensureOrnithe(
  mc: string,
  root: string,
  javaMajor: number,
  saved: string | null,
  report: Report,
): Promise<LoaderResult> {
  report('Ищу версию Ornithe…', 10)
  const gen = await ornitheGen()
  const baseId = `${mc}-gen${gen}`

  if (!fs.existsSync(versionJson(root, baseId))) {
    const base = JSON.parse(await fetchText(ornitheVanillaUrl(gen, mc))) as Record<string, unknown>
    base.id = baseId
    fs.mkdirSync(path.dirname(versionJson(root, baseId)), { recursive: true })
    fs.writeFileSync(versionJson(root, baseId), JSON.stringify(base))
  }
  const baseInfo = JSON.parse(fs.readFileSync(versionJson(root, baseId), 'utf8')) as {
    downloads?: { client?: { url: string; sha1?: string } }
  }
  const client = baseInfo.downloads?.client
  if (client?.url) {
    report('Скачиваю клиент Minecraft для Ornithe…', 11)
    await downloadFile(client.url, versionJar(root, baseId), client.sha1)
  }

  const savedOk = saved !== null && /^0\.\d+\.\d+/.test(saved)
  if (savedOk) {
    const existing = `ornithe-loader-${saved}-${mc}`
    if (fs.existsSync(versionJson(root, existing))) return { id: existing, loaderVersion: saved as string }
  }

  const candidates: MetaCandidate[] = savedOk
    ? [{ version: saved as string, minJava: null }]
    : (await ornitheCandidates(gen)).slice(0, MAX_CANDIDATES)
  if (!candidates.length) throw new Error(L('Ornithe не поддерживает Minecraft {0}', { 0: String(mc) }))

  let fallback: { version: string; text: string; major: number | null } | null = null
  let chosen: { version: string; text: string; major: number | null } | null = null
  let lastError: unknown = null

  for (const c of candidates) {
    try {
      const text = await fetchText(ornitheProfileUrl(gen, mc, c.version))
      const major = await loaderJavaMajor('fabric', text, root)
      const item = { version: c.version, text, major }
      if (major === null || major <= javaMajor) {
        chosen = item
        break
      }
      fallback ??= item
    } catch (err) {
      lastError = err
    }
  }

  const picked = chosen ?? fallback
  if (!picked) throw lastError ?? new Error(L('Не удалось подобрать версию Ornithe для Minecraft {0}', { 0: String(mc) }))

  report('Устанавливаю Ornithe…', 12)
  const profile = JSON.parse(picked.text) as {
    id?: string
    inheritsFrom?: string
    libraries?: { name: string; url?: string }[]
  }
  const id = `ornithe-loader-${picked.version}-${mc}`
  profile.id = id
  profile.inheritsFrom = baseId
  const own = (profile.libraries ?? []).map((l) =>
    l.name.startsWith('net.fabricmc:intermediary')
      ? { ...l, name: l.name.replace('net.fabricmc:intermediary', 'net.ornithemc:calamus-intermediary'), url: ORNITHE_MAVEN }
      : l,
  )
  const extra = await ornitheLibraries(gen, mc)
  profile.libraries = [...own, ...extra].map((l) => (l.url ? { ...l, url: l.url.replace(/\/?$/, '/') } : l))

  fs.mkdirSync(path.dirname(versionJson(root, id)), { recursive: true })
  fs.writeFileSync(versionJson(root, id), JSON.stringify(profile))

  const needsMore = picked.major !== null && picked.major > javaMajor
  return {
    id,
    loaderVersion: picked.version,
    ...(needsMore ? { minJava: picked.major as number } : {}),
  }
}

export async function ensureLoader(
  loader: string,
  mc: string,
  root: string,
  javaPath: string,
  javaMajor: number,
  saved: string | null,
  report: Report,
): Promise<LoaderResult> {
  if (loader === 'forge' || loader === 'neoforge') {
    return ensureForgeLike(loader, mc, root, javaPath, saved, report)
  }
  if (loader === 'fabric' || loader === 'quilt') {
    return ensureMetaLoader(loader, mc, root, javaMajor, saved, report)
  }
  if (loader === 'ornithe') {
    return ensureOrnithe(mc, root, javaMajor, saved, report)
  }
  throw new Error(L('Неизвестное ядро: {0}', { 0: String(loader) }))
}