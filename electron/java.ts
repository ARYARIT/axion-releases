import { L } from './mainI18n'
import { app } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Report } from './net'
import { customJavaPath, probeTarget } from './settings'

const isWin = process.platform === 'win32'
const JAVA_BIN = isWin ? 'java.exe' : 'java'

type JavaInfo = { major: number; is64: boolean }

export const runtimeDir = () => path.join(app.getPath('userData'), 'runtime')

function javaInfo(javaPath: string): Promise<JavaInfo | null> {
  return new Promise((resolve) => {
    execFile(javaPath, ['-version'], { timeout: 10000, windowsHide: true }, (_err, _out, stderr) => {
      const text = String(stderr ?? '')
      const m = /version "(\d+)(?:\.(\d+))?/.exec(text)
      if (!m) return resolve(null)
      resolve({
        major: m[1] === '1' ? Number(m[2]) : Number(m[1]),
        is64: /64-Bit/i.test(text),
      })
    })
  })
}

function scanForJava(base: string, depth = 3, out: string[] = []): string[] {
  if (!fs.existsSync(base)) return out
  const direct = path.join(base, 'bin', JAVA_BIN)
  if (fs.existsSync(direct)) out.push(direct)
  const mac = path.join(base, 'Contents', 'Home', 'bin', JAVA_BIN)
  if (fs.existsSync(mac)) out.push(mac)
  if (depth <= 0) return out
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(base, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.isDirectory()) scanForJava(path.join(base, e.name), depth - 1, out)
  }
  return out
}

function javaCandidates(): string[] {
  const bases: string[] = [runtimeDir()]
  if (process.env.JAVA_HOME) bases.push(process.env.JAVA_HOME)
  if (isWin) {
    for (const pf of [process.env['ProgramFiles'], process.env['ProgramFiles(x86)']]) {
      if (!pf) continue
      for (const v of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'BellSoft', 'Amazon Corretto', 'Semeru']) {
        bases.push(path.join(pf, v))
      }
    }
    if (process.env.APPDATA) bases.push(path.join(process.env.APPDATA, '.minecraft', 'runtime'))
  } else if (process.platform === 'darwin') {
    bases.push('/Library/Java/JavaVirtualMachines')
  } else {
    bases.push('/usr/lib/jvm')
  }
  const found: string[] = []
  for (const b of bases) scanForJava(b, 3, found)
  found.push('java')
  return [...new Set(found)]
}

async function findJava(required: number, allowNewer: boolean): Promise<string | null> {
  const newer: { p: string; major: number }[] = []
  const need64 = process.arch === 'x64' || process.arch === 'arm64'
  for (const p of javaCandidates()) {
    const info = await javaInfo(p)
    if (!info) continue
    if (need64 && !info.is64) continue
    if (info.major === required) return p
    if (allowNewer && info.major > required) newer.push({ p, major: info.major })
  }
  newer.sort((a, b) => a.major - b.major)
  return newer[0]?.p ?? null
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 5 * 60 * 1000 }, (err) => (err ? reject(err) : resolve()))
  })
}

async function installJava(major: number, report: Report) {
  const osName = isWin ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64'
  const dest = path.join(runtimeDir(), `java-${major}`)
  const tmp = `${dest}.tmp`
  const archive = path.join(runtimeDir(), `java-${major}${isWin ? '.zip' : '.tar.gz'}`)

  report(L('Скачиваю Java {0}…', { 0: String(major) }), 3)
  const url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`
  const res = await fetch(url)
  if (!res.ok) throw new Error(L('Не удалось скачать Java {0} (HTTP {1})', { 0: String(major), 1: String(res.status) }))
  fs.mkdirSync(runtimeDir(), { recursive: true })
  fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()))

  report(L('Распаковываю Java {0}…', { 0: String(major) }), 8)
  try {
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp, { recursive: true })
    await run('tar', [isWin ? '-xf' : '-xzf', archive, '-C', tmp])
    fs.rmSync(dest, { recursive: true, force: true })
    fs.renameSync(tmp, dest)
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true })
    throw err
  } finally {
    fs.rmSync(archive, { force: true })
  }
}

export async function ensureJava(required: number, report: Report): Promise<string> {
  const custom = customJavaPath()
  if (custom) {
    const target = probeTarget(custom)
    if (!(await javaInfo(target))) {
      throw new Error('Java из настроек не запускается. Выберите другой файл или включите автоматический режим.')
    }
    return target
  }
  const exact = await findJava(required, false)
  if (exact) return exact
  try {
    await installJava(required, report)
    const installed = await findJava(required, false)
    if (installed) return installed
  } catch (err) {
    console.error('JAVA INSTALL FAILED:', err)
    const newer = await findJava(required, true)
    if (newer) return newer
    throw new Error(
      L('Не удалось скачать Java {0}: {1}. Проверьте интернет.', { 0: String(required), 1: String(err instanceof Error ? err.message : err) }),
    )
  }
  throw new Error(L('Не найдена Java {0} после установки', { 0: String(required) }))
}