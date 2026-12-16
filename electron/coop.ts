import { L } from './mainI18n'
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

// Совместная игра: помощник внутри игры (мод nexus-coop) сам открывает мир для сети и сообщает порт.
// Лаунчер кладёт мод в сборку на время игры, передаёт параметры и следит за файлом nexus-session.json.

export type CoopState = { packId: number; open: boolean; port: number; players: number }
export type CoopSession = { port: number; jvmArgs: string[]; stop: () => void }

// Помощник ищется по имени файла в resources/coop/:
//   nexus-coop-<fabric|neoforge|forge>-<с версии>_<по версию>.jar
// Пример: nexus-coop-fabric-1.20.2_1.20.4.jar подходит для Minecraft 1.20.2, 1.20.3 и 1.20.4.
// Quilt пока не поддерживается. Нет подходящего файла: совместная игра для этой версии недоступна.
// (Старые имена без диапазона, например nexus-coop-fabric-1.21.jar, считаются одной версией.)

const MOD_FILE = 'nexus-coop.jar'
export const SESSION_FILE = 'nexus-session.json'

const bundledDir = () =>
  app.isPackaged ? path.join(process.resourcesPath, 'coop') : path.join(app.getAppPath(), 'resources', 'coop')
// Скачанные помощники (обновляются без выхода новой версии лаунчера)
const downloadedDir = () => path.join(app.getPath('userData'), 'coop')

// Откуда качать: GitHub Release с тегом coop-helper (его выкладывает CI). Замени OWNER на владельца репозитория
// или задай адрес переменной окружения NEXUS_COOP_URL. Пока в адресе OWNER, скачивание выключено.
const HELPER_BASE = (process.env['NEXUS_COOP_URL'] || 'https://github.com/ARYARIT/nexus-coop/releases/download/coop-helper').replace(/\/+$/, '')
const HELPER_NAME = /^nexus-coop-(fabric|neoforge|forge)-(\d+(?:\.\d+)*)(?:_(\d+(?:\.\d+)*))?\.jar$/
const MAX_JAR = 5 * 1024 * 1024
const SYNC_EVERY_MS = 6 * 3600 * 1000

const versionParts = (v: string) => v.split('.').map(Number)

function compareVersions(a: string, b: string): number {
  const x = versionParts(a)
  const y = versionParts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

function findHelper(mc: string, loader: string): { name: string; dir: string } | null {
  // Quilt пока не поддерживается: помощник для него не собирался и не проверялся
  const family = loader === 'fabric' ? 'fabric' : loader === 'neoforge' ? 'neoforge' : loader === 'forge' ? 'forge' : null
  if (!family || !/^\d+(\.\d+)*$/.test(mc)) return null
  // NeoForge 1.20.1 это ответвление Forge 1.20.1 и грузит те же моды, отдельного файла для него нет
  const families = family === 'neoforge' && mc === '1.20.1' ? ['neoforge', 'forge'] : [family]
  // сначала скачанные (они новее), потом те, что лежат в самом лаунчере
  for (const dir of [downloadedDir(), bundledDir()]) {
    let files: string[] = []
    try {
      files = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const fam of families) {
      for (const name of files) {
        const m = HELPER_NAME.exec(name)
        if (!m || m[1] !== fam) continue
        const from = m[2]
        const to = m[3] ?? m[2]
        if (compareVersions(mc, from) >= 0 && compareVersions(mc, to) <= 0) return { name, dir }
      }
    }
  }
  return null
}

export const coopSupported = (mc: string, loader: string) => !!findHelper(mc, loader)

// Forge 1.12.2 и старше при входе на сервер присылает список модов, и лишний мод виден: там помощник только для своей игры
export const helperSafeOnServers = (mc: string, loader: string) => !(loader === 'forge' && compareVersions(mc, '1.13') < 0)

// ---------- Скачивание помощников ----------
// В релизе лежат jar-файлы и manifest.json: { v: 1, files: [{ name, sha256, size }] }.
// Файл принимается, только если имя подходит под шаблон, а sha256 совпадает с манифестом.
const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex')

async function fetchBuf(url: string, ms: number, max: number): Promise<Buffer> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow' })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > max) throw new Error('слишком большой файл')
    return buf
  } finally {
    clearTimeout(timer)
  }
}

let syncing: Promise<void> | null = null
let nextSync = 0

export function syncCoopHelpers(): Promise<void> {
  if (HELPER_BASE.includes('OWNER')) return Promise.resolve()
  if (syncing) return syncing
  if (Date.now() < nextSync) return Promise.resolve()
  syncing = (async () => {
    try {
      const man = JSON.parse((await fetchBuf(`${HELPER_BASE}/manifest.json`, 8000, 256 * 1024)).toString('utf8')) as {
        files?: { name?: unknown; sha256?: unknown }[]
      }
      if (!man || !Array.isArray(man.files)) throw new Error('манифест без списка файлов')
      const dir = downloadedDir()
      fs.mkdirSync(dir, { recursive: true })
      for (const f of man.files) {
        const name = String(f?.name)
        const sha = String(f?.sha256 ?? '').toLowerCase()
        if (!HELPER_NAME.test(name) || !/^[0-9a-f]{64}$/.test(sha)) continue
        const dest = path.join(dir, name)
        try {
          if (sha256(fs.readFileSync(dest)) === sha) continue // уже есть эта версия
        } catch {
          /* файла нет: скачаем */
        }
        try {
          const buf = await fetchBuf(`${HELPER_BASE}/${name}`, 60_000, MAX_JAR)
          if (sha256(buf) !== sha) throw new Error('контрольная сумма не совпала')
          fs.writeFileSync(dest + '.tmp', buf)
          fs.renameSync(dest + '.tmp', dest)
        } catch (err) {
          console.warn('COOP: не скачался', name, (err as Error)?.message ?? err)
        }
      }
      nextSync = Date.now() + SYNC_EVERY_MS
    } catch (err) {
      console.warn('COOP SYNC FAILED:', (err as Error)?.message ?? err)
      nextSync = Date.now() + 30 * 60 * 1000 // нет сети или релиза: попробуем снова через полчаса
    } finally {
      syncing = null
    }
  })()
  return syncing
}

const LOADER_NAMES: Record<string, string> = {
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge',
  ornithe: 'Ornithe',
  rust: 'Horizon',
}

// Почему приглашения в игру недоступны для этой версии и загрузчика (null: доступны)
export function coopUnsupportedReason(mc: string, loader: string): string | null {
  if (findHelper(mc, loader)) return null
  const name = LOADER_NAMES[loader] ?? loader
  if (loader === 'quilt') return 'На Quilt приглашения в игру пока недоступны. Приглашение не отправлено.'
  if (loader === 'rust') return 'В Horizon приглашения в игру недоступны. Приглашение не отправлено.'
  return L('На Minecraft {0} ({1}) приглашения в игру пока недоступны. Приглашение не отправлено.', { 0: String(mc), 1: String(name) })
}

// Игра, которая сейчас запущена хозяином (чужой мир и «нет игры» не считаются)
let game: { packId: number; mc: string; loader: string } | null = null
export function noteCoopGame(g: { packId: number; mc: string; loader: string } | null) {
  game = g
}

// Вызывается перед отправкой приглашения другу или в группу: текст ошибки, если запущенная игра не умеет приглашать
export function coopInviteBlocker(): string | null {
  return game ? coopUnsupportedReason(game.mc, game.loader) : null
}

// Убирает помощника из сборки. Нужен и после сбоя запуска, и когда помощник не нужен (вход в чужой мир),
// иначе jar от прошлого запуска остаётся в mods и меняет список модов (у Forge 1.12.2 это видно при входе на сервер).
export function removeCoopHelper(gameDir: string) {
  fs.rmSync(path.join(gameDir, 'mods', MOD_FILE), { force: true })
  fs.rmSync(path.join(gameDir, SESSION_FILE), { force: true })
}

// Порт открытого мира нужен туннелю (шаг 4)
let current: { packId: number; port: number } | null = null
export const coopCurrent = () => current

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port
      srv.close(() => resolve(port))
    })
  })
}

export async function prepareCoop(o: {
  packId: number
  mc: string
  loader: string
  gameDir: string
  send: (s: CoopState) => void
  // false: совместная игра не нужна (вход в чужой мир, сервер), но помощник кладётся ради метрик производительности
  coop?: boolean
}): Promise<CoopSession | null> {
  removeCoopHelper(o.gameDir) // старый jar мог остаться от другой версии игры или от аварийного выхода
  // свежие помощники: ждём не дольше 10 секунд, чтобы запуск игры не зависал без сети
  await Promise.race([syncCoopHelpers(), new Promise((r) => setTimeout(r, 10_000))])
  const helper = findHelper(o.mc, o.loader)
  if (!helper) return null
  const src = path.join(helper.dir, helper.name)
  if (!fs.existsSync(src)) {
    console.warn('COOP: нет файла помощника', src)
    return null
  }

  const modsDir = path.join(o.gameDir, 'mods')
  fs.mkdirSync(modsDir, { recursive: true })
  const dest = path.join(modsDir, MOD_FILE)
  const file = path.join(o.gameDir, SESSION_FILE)
  fs.rmSync(file, { force: true })
  fs.rmSync(dest, { force: true })
  fs.copyFileSync(src, dest)

  if (o.coop === false) {
    // только метрики производительности: порт, опрос файла и приглашения не нужны, мод без -Dnexus.coop ничего не открывает
    return {
      port: 0,
      jvmArgs: [],
      stop() {
        fs.rmSync(dest, { force: true })
      },
    }
  }

  const port = await freePort()
  current = { packId: o.packId, port }

  let last = ''
  let wasOpen = false
  const emit = (open: boolean, players: number) => o.send({ packId: o.packId, open, port, players })

  const poll = () => {
    let raw = ''
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch {
      // файла нет: мир закрыт (игрок вышел в меню)
      if (wasOpen) {
        wasOpen = false
        last = ''
        emit(false, 0)
      }
      return
    }
    if (raw === last) return
    last = raw
    try {
      const j = JSON.parse(raw) as { state?: string; port?: number; players?: number }
      if (j.state === 'open' && Number(j.port) === port) {
        wasOpen = true
        emit(true, Math.max(1, Number(j.players) || 1))
      }
    } catch {
      /* файл дописывается, прочитаем в следующий раз */
    }
  }
  const timer = setInterval(poll, 1000)

  return {
    port,
    jvmArgs: ['-Dnexus.coop=1', `-Dnexus.coop.port=${port}`, `-Dnexus.coop.file=${file}`],
    stop() {
      clearInterval(timer)
      if (wasOpen) emit(false, 0)
      wasOpen = false
      fs.rmSync(dest, { force: true })
      fs.rmSync(file, { force: true })
      if (current?.port === port) current = null
    },
  }
}