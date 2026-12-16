// electron/horizon.ts
// Поддержка движка Horizon (Minecraft Java 26.3, переписанный на Rust).
// Автор Horizon: Ludovic Marie (@ludovic111), лицензия MIT: https://github.com/horizon-rust/horizon
// Horizon не входит в Axion: лаунчер лишь скачивает его релизы с GitHub. Не официальный продукт Minecraft,
// не связан с Mojang и Microsoft.
//
// Как это работает:
//  1. Скачиваем бинарники Horizon с GitHub Releases (horizon-client, horizon-prepare, horizon-ctl).
//  2. Один раз "готовим" ресурсы из ВАШЕЙ копии Minecraft 26.3 (Horizon сам не содержит файлов игры):
//     horizon-prepare --prepare --server-jar <server.jar>  (нужна Java 25)
//  3. Запускаем horizon-client в папке сборки (там он хранит сохранения и настройки).
//
// Файлы игры (versions/26.3, libraries, assets) уже скачивает launcher.ts в root, поэтому
// просто говорим Horizon, где они лежат: HORIZON_MINECRAFT_DIR.
import { app } from 'electron'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { downloadFile, fetchJson, type Report } from './net'
import { tr } from './settings'

export const HORIZON_MC = '26.3'
const REPO = 'horizon-rust/horizon' // раньше ludovic111/horizon, GitHub перенаправляет
const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'
const exe = (name: string) => (isWin ? `${name}.exe` : name)

const baseDir = () => path.join(app.getPath('userData'), 'horizon')
const stateFile = () => path.join(baseDir(), 'state.json')

type State = { tag?: string; installDir?: string; preparedTag?: string; resources?: string; panoramaTag?: string; lastCheck?: number }

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000
const readState = (): State => {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf-8')) as State
  } catch {
    return {}
  }
}
const writeState = (patch: State) => {
  fs.mkdirSync(baseDir(), { recursive: true })
  fs.writeFileSync(stateFile(), JSON.stringify({ ...readState(), ...patch }, null, 2))
}

type GhAsset = { name: string; browser_download_url: string }
type GhRelease = { tag_name: string; draft: boolean; prerelease: boolean; assets: GhAsset[] }

// Названия файлов в релизах заранее не знаю, поэтому выбираю по системе и архитектуре.
// Если выберется не тот файл, поправьте регулярки здесь (смотрите Assets на странице релиза).
// В релизах бывали: horizon-windows-x64.zip, horizon-macos-arm64.zip, horizon-linux-x86_64.tar.gz
function pickAsset(assets: GhAsset[]): GhAsset | null {
  const osRe = isWin ? /windows|(^|[-_.])win(32|64)?([-_.]|$)/i : isMac ? /mac|darwin|apple/i : /linux/i
  const archRe = process.arch === 'arm64' ? /arm64|aarch64/i : /x64|x86_64|amd64/i
  const ok = assets.filter(
    (a) =>
      /\.(zip|tar\.gz|tgz|tar\.xz|tar\.zst|7z)$/i.test(a.name) &&
      !/launcher|installer|setup/i.test(a.name) &&
      osRe.test(a.name) &&
      !(isWin && /darwin/i.test(a.name)),
  )
  return ok.find((a) => archRe.test(a.name)) ?? ok[0] ?? null
}

async function latestRelease(): Promise<{ tag: string; asset: GhAsset }> {
  // В репозитории много релизов других видов (nightly-*, launcher-v*), они забивают первую страницу.
  // Нужны только релизы игры (vГГГГ.ММ.ДД...), поэтому листаем несколько страниц.
  let seen = ''
  const tags: string[] = []
  for (let page = 1; page <= 5; page++) {
    const list = await fetchJson<GhRelease[]>(
      `https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`,
    )
    if (!Array.isArray(list)) throw new Error(tr('GitHub не вернул список релизов Horizon'))
    if (!list.length) break
    for (const r of list) {
      if (tags.length < 6) tags.push(r.tag_name)
      if (r.draft || r.prerelease || !/^v\d{4}\./.test(r.tag_name)) continue
      const asset = pickAsset(r.assets)
      if (asset) return { tag: r.tag_name, asset }
      seen ||= `${r.tag_name}: ${r.assets.map((a) => a.name).join(', ') || tr('нет файлов')}`
    }
  }
  // покажем, что нашли, чтобы можно было поправить фильтры
  const info = seen || `релизы: ${tags.join(', ') || 'пусто'}`
  console.error('HORIZON RELEASES (подходящего нет):', info)
  throw new Error(`${tr('Не нашёл сборку Horizon для вашей системы')} [${process.platform}/${process.arch}] ${info}`)
}

function extract(archive: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true })
  const zipOnLinux = /\.zip$/i.test(archive) && !isWin && !isMac
  const r = zipOnLinux
    ? spawnSync('unzip', ['-q', '-o', archive, '-d', dest], { windowsHide: true })
    : spawnSync('tar', ['-xf', archive, '-C', dest], { windowsHide: true }) // tar есть в Windows 10+ и macOS
  if (r.status !== 0) {
    throw new Error(tr('Не удалось распаковать Horizon: {error}', { error: String(r.stderr || r.error || '') }))
  }
}

function findFile(dir: string, name: string, depth = 4): string | null {
  if (depth < 0 || !fs.existsSync(dir)) return null
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isFile() && ent.name === name) return p
  }
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      const found = findFile(path.join(dir, ent.name), name, depth - 1)
      if (found) return found
    }
  }
  return null
}

// номера версий вида v2026.10.16.06 сравниваем по числам
function isNewer(a: string, b: string): boolean {
  const pa = a.match(/\d+/g)?.map(Number) ?? []
  const pb = b.match(/\d+/g)?.map(Number) ?? []
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return false
}

// Проверка обновления раз в сутки (при нажатии Play). Возвращает тег новой версии или null.
// Сеть недоступна или Horizon ещё не установлен: просто null, запуск не блокируется.
export async function checkHorizonUpdate(): Promise<string | null> {
  const st = readState()
  if (!st.tag) return null
  if (st.lastCheck && Date.now() - st.lastCheck < CHECK_EVERY_MS) return null
  try {
    const { tag } = await latestRelease()
    writeState({ lastCheck: Date.now() })
    return isNewer(tag, st.tag) ? tag : null
  } catch (err) {
    console.error('HORIZON UPDATE CHECK FAILED:', err)
    return null
  }
}

async function ensureInstalled(report: Report, force = false): Promise<{ tag: string; dir: string }> {
  const st = readState()
  // уже установлено: не обновляем на каждый запуск (после обновления ресурсы надо готовить заново)
  if (!force && st.tag && st.installDir && findFile(st.installDir, exe('horizon-client'))) {
    return { tag: st.tag, dir: st.installDir }
  }

  report(tr('Ищу последнюю версию Horizon…'), 96)
  const { tag, asset } = await latestRelease()
  const dir = path.join(baseDir(), 'releases', tag)
  const archive = path.join(baseDir(), 'downloads', asset.name)

  report(tr('Скачиваю Horizon {tag}…', { tag }), 96)
  await downloadFile(asset.browser_download_url, archive)
  fs.rmSync(dir, { recursive: true, force: true })
  extract(archive, dir)
  fs.rmSync(archive, { force: true })

  if (!isWin) {
    for (const n of ['horizon-client', 'horizon-prepare', 'horizon-ctl']) {
      const f = findFile(dir, n)
      if (f) fs.chmodSync(f, 0o755)
    }
  }
  if (!findFile(dir, exe('horizon-client'))) throw new Error(tr('В архиве Horizon нет horizon-client'))
  writeState({ tag, installDir: dir, preparedTag: undefined, resources: undefined, panoramaTag: undefined, lastCheck: Date.now() })
  // старую версию и её подготовленные файлы удаляем
  if (st.tag && st.tag !== tag) {
    fs.rmSync(path.join(baseDir(), 'releases', st.tag), { recursive: true, force: true })
    fs.rmSync(path.join(baseDir(), 'prep', st.tag), { recursive: true, force: true })
  }
  return { tag, dir }
}

function run(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv },
  onLine: (line: string) => void,
  timeoutMs: number,
) {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(cmd, args, { ...opts, windowsHide: true })
    const tail: string[] = []
    const timer = setTimeout(() => proc.kill(), timeoutMs)
    const onData = (chunk: Buffer) => {
      for (const l of chunk.toString().split(/\r?\n/).filter(Boolean)) {
        console.log('[horizon-prepare]', l)
        tail.push(l)
        if (tail.length > 20) tail.shift()
        onLine(l)
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
    proc.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve()
      reject(new Error(`${path.basename(cmd)} (код ${code}): ${tail.slice(-4).join(' | ')}`))
    })
  })
}

// куда horizon-prepare положил результат; точное место зависит от сборки, поэтому смотрим в типичных местах
function findResources(roots: string[]): string | null {
  const rels = [
    ['.local', 'horizon-client', HORIZON_MC],
    ['game-files', 'horizon-client', HORIZON_MC],
    ['horizon-client', HORIZON_MC],
  ]
  for (const root of roots) {
    for (const rel of rels) {
      const p = path.join(root, ...rel)
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p
    }
  }
  return null
}

async function ensurePrepared(opts: {
  tag: string
  installDir: string
  root: string
  javaPath: string
  server?: { url: string; sha1?: string }
  report: Report
}): Promise<string> {
  const { tag, installDir, root, javaPath, server, report } = opts
  const st = readState()
  const prepDir = path.join(baseDir(), 'prep', tag)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HORIZON_MINECRAFT_DIR: root,
    JAVA_HOME: path.dirname(path.dirname(javaPath)),
    PATH: `${path.dirname(javaPath)}${path.delimiter}${process.env.PATH ?? ''}`,
  }
  const onLine = (l: string) => report(tr('Готовлю ресурсы Horizon… {line}', { line: l.slice(0, 60) }), 96)

  if (st.preparedTag === tag && st.resources && fs.existsSync(st.resources)) {
    if (st.panoramaTag !== tag) {
      const prepareBin = findFile(installDir, exe('horizon-prepare'))
      if (prepareBin) {
        fs.mkdirSync(prepDir, { recursive: true })
        try {
          await run(prepareBin, ['panorama', '--minecraft-dir', root], { cwd: prepDir, env }, onLine, 10 * 60_000)
          writeState({ panoramaTag: tag })
        } catch (err) {
          console.error('HORIZON PANORAMA FAILED:', err)
        }
      }
    }
    return st.resources
  }

  if (!server?.url) throw new Error(tr('Нет ссылки на серверный jar Minecraft {mc}', { mc: HORIZON_MC }))
  fs.mkdirSync(prepDir, { recursive: true })

  report(tr('Скачиваю серверный jar для подготовки Horizon…'), 96)
  const serverJar = path.join(baseDir(), `server-${HORIZON_MC}.jar`)
  await downloadFile(server.url, serverJar, server.sha1)

  const prepare = findFile(installDir, exe('horizon-prepare'))
  if (!prepare) throw new Error(tr('В архиве Horizon нет horizon-prepare'))

  env.HORIZON_SERVER_JAR = serverJar

  await run(prepare, ['--prepare', '--server-jar', serverJar, '--minecraft-dir', root], { cwd: prepDir, env }, onLine, 30 * 60_000)
  try {
    await run(prepare, ['sounds', '--minecraft-dir', root], { cwd: prepDir, env }, onLine, 10 * 60_000)
  } catch (err) {
    console.error('HORIZON SOUNDS FAILED (игра запустится без звуков):', err)
  }
  try {
    await run(prepare, ['panorama', '--minecraft-dir', root], { cwd: prepDir, env }, onLine, 10 * 60_000)
    writeState({ panoramaTag: tag })
  } catch (err) {
    console.error('HORIZON PANORAMA FAILED:', err)
  }

  const resources = findResources([prepDir, installDir, path.dirname(prepare)])
  if (!resources) throw new Error(tr('Horizon подготовил файлы, но я не нашёл папку с ресурсами'))
  writeState({ preparedTag: tag, resources })
  return resources
}

export async function launchHorizon(opts: {
  root: string // папка minecraft лаунчера (versions/, libraries/, assets/)
  gameDir: string // папка сборки: тут будут сохранения и настройки
  javaPath: string // Java 25, нужна только для подготовки
  server?: { url: string; sha1?: string }
  update?: boolean // пользователь согласился обновить Horizon до последней версии
  report: Report
}): Promise<{ proc: ChildProcess; tag: string }> {
  const { root, gameDir, javaPath, server, report } = opts
  const { tag, dir } = await ensureInstalled(report, opts.update === true)
  const resources = await ensurePrepared({ tag, installDir: dir, root, javaPath, server, report })

  const client = findFile(dir, exe('horizon-client'))
  if (!client) throw new Error(tr('В архиве Horizon нет horizon-client'))

  fs.mkdirSync(gameDir, { recursive: true })
  const proc = spawn(client, ['--resources', resources], {
    cwd: gameDir,
    env: { ...process.env, HORIZON_MINECRAFT_DIR: root, HORIZON_RESOURCES: resources, HORIZON_HOME: gameDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { proc, tag }
}