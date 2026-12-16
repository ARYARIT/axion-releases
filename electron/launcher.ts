import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { execFile, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { ResolvedVersion } from '@xmcl/core'
import { ensureJava } from './java'
import { loaderAvailability } from './loader-meta'
import { ensureLoader, versionJar, versionJson } from './loaders'
import { checkHorizonUpdate, launchHorizon, HORIZON_MC } from './horizon'
import { getMinecraftSession } from './microsoft'
import { getMainSettings, quickPlayArgs, tr } from './settings'
import { ensureSkinLoader } from './skinLoader'
import {
  coopSupported,
  noteCoopGame,
  helperSafeOnServers,
  prepareCoop,
  removeCoopHelper,
  syncCoopHelpers,
  type CoopSession,
} from './coop'
import { bindServerLauncher, noteServerGame, observeGameOutput } from './servers'
import { registerTunnel } from './tunnel'
import { registerUpdater } from './updater'
import { gameStarted, gameExited } from './windowMode'
import { setGameRunning } from './badges'
import { downloadFile, fetchJson, fetchText, pool, type Report } from './net'
import { setAssistantContext } from './assistant'
import { enabledModTitles } from './content'
import { perfBegin, perfEnd, perfJvmArgs, setGameEventSink } from './perf'
import { gameStarted, gameStopped } from './gameState'

// Аргументы JVM по умолчанию (если в настройках поле пустое): G1 с коротким целевым временем паузы и крупной молодой областью.
// Совпадает с пресетом «Оптимизация фризов» в настройках; лаунчер сравнивает 1% Low с прошлой сессией, так что результат видно в оверлее.
const DEFAULT_JVM_ARGS = '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1'.split(' ')

// Память игры не должна выходить за пределы компьютера: если Xmx больше, чем безопасно, Windows уходит в подкачку,
// а игра и мышь начинают дёргаться (куча при этом почти пустая). Оставляем системе и остальным программам
// четверть памяти, но не меньше 2,5 ГБ; игре всегда доступно не менее 2 ГБ. Xms не может быть больше Xmx.
function safeRam(min: number, max: number) {
  const totalMb = Math.floor(os.totalmem() / 1048576)
  const reserve = Math.max(2560, Math.round(totalMb * 0.25))
  const cap = Math.max(2048, Math.floor((totalMb - reserve) / 512) * 512)
  const newMax = Math.min(max, cap)
  return { min: Math.min(min, newMax), max: newMax, cap, totalMb, clamped: newMax < max }
}

// На ноутбуках с двумя видеокартами Windows запускает Java на встроенной. Если пользователь сам не выбирал для этого
// javaw.exe режим в «Параметрах графики», просим Windows использовать мощную видеокарту (пользовательский реестр, права не нужны).
function preferFastGpu(exe: string) {
  if (!isWin) return
  const key = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
  execFile('reg', ['query', key, '/v', exe], { windowsHide: true }, (err) => {
    if (!err) return // выбор уже есть (наш или пользователя)
    execFile('reg', ['add', key, '/v', exe, '/t', 'REG_SZ', '/d', 'GpuPreference=2;', '/f'], { windowsHide: true }, () => {})
  })
}

const require = createRequire(import.meta.url)
const { launch, Version } = require('@xmcl/core') as typeof import('@xmcl/core')

type Db = typeof import('./db')

export type GameState = 'installing' | 'launching' | 'running' | 'stopped' | 'error'
// crash: true только когда игра запустилась и упала (тогда интерфейс открывает окно с логом)
export type GameStatus = { packId: number; state: GameState; message: string; progress: number; crash?: boolean }

const MANIFEST_URL = 'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json'
const isWin = process.platform === 'win32'

// Подключение к чужой игре (совместная игра): только к своему компьютеру, туннель сам слушает порт на 127.0.0.1
// coop: false отключает помощника совместной игры для этого запуска
export type PlayOptions = { join?: { host: string; port: number }; server?: { host: string; port: number }; coop?: boolean }

function cleanJoin(opts?: PlayOptions): { host: string; port: number } | null {
  const j = opts?.join
  if (!j) return null
  const port = Number(j.port)
  if (j.host !== '127.0.0.1' || !Number.isInteger(port) || port < 1024 || port > 65535) return null
  return { host: '127.0.0.1', port }
}

function cleanServer(opts?: PlayOptions): { host: string; port: number } | null {
  const s = opts?.server
  if (!s) return null
  const port = Number(s.port)
  if (typeof s.host !== 'string' || !/^[A-Za-z0-9_.-]{1,253}$/.test(s.host) || !Number.isInteger(port) || port < 1 || port > 65535) return null
  return { host: s.host, port }
}

// Автоподключение при старте: с 1.20 (и у версий 26.x) это quickPlay, раньше обычные --server/--port
function joinArgs(mc: string, host: string, port: number): string[] {
  const m = /^(\d+)\.(\d+)/.exec(mc)
  const quickPlay = !m || Number(m[1]) > 1 || Number(m[2]) >= 20
  return quickPlay ? ['--quickPlayMultiplayer', `${host}:${port}`] : ['--server', host, '--port', String(port)]
}

const rootDir = () => path.join(app.getPath('userData'), 'minecraft')
const instanceDir = (packId: number) => path.join(app.getPath('userData'), 'instances', String(packId))

async function ensureVanilla(mc: string, root: string, report: Report) {
  if (!fs.existsSync(versionJson(root, mc))) {
    report(tr('Получаю данные версии Minecraft…'), 5)
    const manifest = await fetchJson<{ versions: { id: string; url: string }[] }>(MANIFEST_URL)
    const meta = manifest.versions.find((v) => v.id === mc)
    if (!meta) throw new Error(tr('Версия Minecraft {mc} не найдена', { mc }))
    const text = await fetchText(meta.url)
    fs.mkdirSync(path.dirname(versionJson(root, mc)), { recursive: true })
    fs.writeFileSync(versionJson(root, mc), text)
  }
  const resolved = await Version.parse(root, mc)
  const client = resolved.downloads?.['client']
  if (client) {
    report(tr('Скачиваю клиент Minecraft…'), 15)
    await downloadFile(client.url, versionJar(root, mc), client.sha1)
  }
}

async function installDeps(resolved: ResolvedVersion, root: string, report: Report) {
  const libs = resolved.libraries
    .map((lib) => lib.download)
    .filter((d) => d?.path && d.url)
    .map((d) => ({
      url: d.url,
      dest: path.join(root, 'libraries', d.path),
      sha1: d.sha1 || undefined,
    }))
    .filter((l) => l.sha1 || !fs.existsSync(l.dest))
  let done = 0
  await pool(libs, 8, async (l) => {
    await downloadFile(l.url, l.dest, l.sha1)
    done++
    if (done % 5 === 0 || done === libs.length) {
      report(tr('Скачиваю библиотеки… {done} из {total}', { done, total: libs.length }), 30 + Math.round((done / libs.length) * 15))
    }
  })

  const idx = resolved.assetIndex
  if (!idx?.url) return
  const indexPath = path.join(root, 'assets', 'indexes', `${idx.id}.json`)
  await downloadFile(idx.url, indexPath, idx.sha1 || undefined)
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as {
    objects: Record<string, { hash: string }>
  }
  const objects = [...new Set(Object.values(index.objects).map((o) => o.hash))]
  done = 0
  await pool(objects, 16, async (hash) => {
    const part = hash.slice(0, 2)
    await downloadFile(
      `https://resources.download.minecraft.net/${part}/${hash}`,
      path.join(root, 'assets', 'objects', part, hash),
      hash,
    )
    done++
    if (done % 25 === 0 || done === objects.length) {
      report(tr('Скачиваю ресурсы игры… {done} из {total}', { done, total: objects.length }), 45 + Math.round((done / objects.length) * 50))
    }
  })
}

function offlineUuid(name: string): string {
  const h = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest()
  h[6] = (h[6] & 0x0f) | 0x30
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

// Кириллица в латиницу (для читаемых ников в чужом мире)
const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'yi', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

function translit(s: string): string {
  let out = ''
  for (const ch of s) {
    const low = ch.toLowerCase()
    const rep = TRANSLIT[low]
    if (rep === undefined) out += ch
    else out += ch === low ? rep : rep.charAt(0).toUpperCase() + rep.slice(1)
  }
  return out
}

// unique=true: ник для игры в чужом мире (совместная игра).
// Обычный ник остаётся как есть. Ник с кириллицей и другими символами превращается в читаемый и неповторимый
// (Ксенон -> Ksenon_3f9a): иначе у двух таких игроков получился бы один и тот же ник (____) и один UUID.
// Для своих миров ник не меняем, чтобы не менялся UUID и не терялись данные игрока.
function mcNick(nick: string, unique = false): string {
  if (unique) {
    if (/^[A-Za-z0-9_]{3,16}$/.test(nick)) return nick
    let base = translit(nick).replace(/[^A-Za-z0-9_]/g, '').slice(0, 11)
    if (base.length < 3) base = 'Player'
    const tag = crypto.createHash('md5').update(nick).digest('hex').slice(0, 4)
    return `${base}_${tag}`
  }
  const clean = nick.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 16)
  return clean.length >= 3 ? clean : `Player_${clean}`.slice(0, 16)
}

// Minecraft ставит игру на паузу, когда окно теряет фокус (в том числе при открытии оверлея).
// Отключаем это в options.txt сборки; остальные настройки файла не трогаем.
function disablePauseOnLostFocus(gameDir: string) {
  const file = path.join(gameDir, 'options.txt')
  try {
    let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
    let next: string
    if (/^pauseOnLostFocus:/m.test(text)) {
      next = text.replace(/^pauseOnLostFocus:.*$/m, 'pauseOnLostFocus:false')
    } else {
      next = text + (text && !text.endsWith('\n') ? '\n' : '') + 'pauseOnLostFocus:false\n'
    }
    if (next !== text) fs.writeFileSync(file, next)
  } catch (err) {
    console.error('OPTIONS PATCH FAILED:', err)
  }
}

export function registerLauncher(db: Db, getWin: () => BrowserWindow | null) {
  registerTunnel(getWin)
  void syncCoopHelpers() // свежие помощники совместной игры качаем в фоне при старте
  // есть ли помощник для этой версии и загрузчика (если нет, сессию в Supabase не открываем)
  ipcMain.handle('coop:supported', (_e, mc: string, loader: string) => coopSupported(String(mc), String(loader)))
  let running: { packId: number; proc: ChildProcess | null; stopping: boolean } | null = null
  // обновления самого лаунчера (при запущенной игре перезапускать лаунчер нельзя)
  registerUpdater(getWin, () => !!running)

  const send = (s: GameStatus) => getWin()?.webContents.send('game:status', s)

  ipcMain.handle('loaders:available', (_e, mc: string) => loaderAvailability(mc))

  const play = async (packId: number, opts?: PlayOptions) => {
    if (running) return { ok: false as const, error: tr('Игра уже запускается или запущена') }

    const pack = db.getModpack(packId)
    if (!pack) return { ok: false as const, error: tr('Сборка не найдена') }
    const profile = db.getProfile(pack.profile_id)
    if (!profile) return { ok: false as const, error: tr('Профиль не найден') }

    const join = pack.loader === 'rust' ? null : cleanJoin(opts)
    if (opts?.join && !join) return { ok: false as const, error: tr('Недопустимый адрес для подключения') }
    const server = pack.loader === 'rust' || join ? null : cleanServer(opts)
    if (opts?.server && !server && pack.loader !== 'rust') return { ok: false as const, error: tr('Недопустимый адрес сервера') }

    running = { packId, proc: null, stopping: false }
    const report: Report = (message, progress) => send({ packId, state: 'installing', message, progress })
    // объявлен снаружи try: при сбое запуска помощника нужно остановить (таймер опроса, jar в mods, порт для туннеля)
    let coop: CoopSession | null = null

    try {
      const root = rootDir()
      const gameDir = instanceDir(packId)
      fs.mkdirSync(gameDir, { recursive: true })
      if (pack.loader !== 'rust') disablePauseOnLostFocus(gameDir)

      await ensureVanilla(pack.mc_version, root, report)

      const vanilla = await Version.parse(root, pack.mc_version)
      let requiredJava = vanilla.javaVersion?.majorVersion ?? 8
      if (requiredJava === 16) requiredJava = 17
      // свои настройки Java из лаунчера: путь, память, аргументы JVM
      const cfg = getMainSettings()
      // обновление токена Microsoft идёт по сети: запускаем сразу, пока готовятся Java и файлы игры, а не после них
      const msPromise = getMinecraftSession(pack.profile_id)
      msPromise.catch(() => {}) // ошибку обработает await ниже, здесь только чтобы не было «необработанного» отказа
      const customJava = cfg.javaPath && fs.existsSync(cfg.javaPath) ? cfg.javaPath : null
      const getJava = (v: number) => (customJava ? Promise.resolve(customJava) : ensureJava(v, report))
      report(tr('Проверяю Java {version}…', { version: requiredJava }), 2)
      let javaPath = await getJava(requiredJava)
      console.log(`[java] ${requiredJava}: ${javaPath}`)

      // Rust-движок Horizon (автор Ludovic Marie, github.com/ludovic111/horizon): без Forge/Fabric, только 26.3
      const isRust = pack.loader === 'rust'
      if (isRust && pack.mc_version !== HORIZON_MC) {
        throw new Error(tr('Horizon работает только с Minecraft {mc}', { mc: HORIZON_MC }))
      }
      const loader = isRust
        ? { id: pack.mc_version, loaderVersion: pack.loader_version ?? '', minJava: undefined as number | undefined }
        : await ensureLoader(
            pack.loader,
            pack.mc_version,
            root,
            javaPath,
            requiredJava,
            pack.loader_version,
            report,
          )
      if (loader.minJava && loader.minJava > requiredJava) {
        requiredJava = loader.minJava
        report(tr('Проверяю Java {version}…', { version: requiredJava }), 2)
        javaPath = await getJava(requiredJava)
        console.log(`[java] ${requiredJava}: ${javaPath}`)
      }
      const versionId = loader.id
      if (!isRust && loader.loaderVersion !== pack.loader_version) db.setLoaderVersion(packId, loader.loaderVersion)

      report(tr('Скачиваю библиотеки и ресурсы игры… (первый раз это долго)'), 30)
      const resolved = await Version.parse(root, versionId)
      await installDeps(resolved, root, report)

      // мод CustomSkinLoader: чтобы свои скины и плащи были видны в игре (ошибка не мешает запуску)
      if (!isRust) {
        try {
          await ensureSkinLoader(packId, pack.loader, pack.mc_version, report)
        } catch (err) {
          console.error('SKIN LOADER FAILED:', err)
        }
      }

      // запоминаем запущенную игру: приглашения проверяют, умеет ли её версия и загрузчик совместную игру
      noteCoopGame(join || server ? null : { packId, mc: pack.mc_version, loader: pack.loader })
      // помощник (мод nexus-coop) кладётся в сборку на время игры и удаляется после выхода.
      // Совместная игра включается только в своём мире; в чужом мире и на сервере помощник нужен ради метрик производительности
      const wantCoop = !join && !server && opts?.coop !== false
      if (!isRust && (wantCoop || helperSafeOnServers(pack.mc_version, pack.loader))) {
        try {
          coop = await prepareCoop({
            packId,
            mc: pack.mc_version,
            loader: pack.loader,
            gameDir,
            coop: wantCoop,
            send: (st) => getWin()?.webContents.send('coop:state', st),
          })
        } catch (err) {
          console.error('COOP PREPARE FAILED:', err)
        }
      } else {
        removeCoopHelper(gameDir) // Forge 1.12.2 и старше на сервере и Horizon: без помощника, jar с прошлого запуска убираем
      }

      send({ packId, state: 'launching', message: tr('Запускаю Minecraft…'), progress: 95 })
      db.markPlayStart(packId)

      // в чужом мире (join) ник неповторимый, в своих остаётся прежним
      const nick = mcNick(profile.nickname, !!join)
      let account = {
        name: nick,
        uuid: offlineUuid(nick),
        token: crypto.randomBytes(16).toString('hex'),
        online: false,
      }
      const ms = await msPromise
      if (ms) account = { name: ms.name, uuid: ms.uuid, token: ms.accessToken, online: true }

      const javawPath = javaPath.replace(/java\.exe$/i, 'javaw.exe')
      const gameJava = isWin && fs.existsSync(javawPath) ? javawPath : javaPath
      preferFastGpu(gameJava)
      const wantMin = cfg.ramOverride ? cfg.ramMin : pack.ram_min
      const wantMax = cfg.ramOverride ? cfg.ramMax : pack.ram_max
      const ram = safeRam(wantMin, wantMax)
      if (ram.clamped && !isRust) {
        console.warn(`[mem] память урезана ${wantMax} -> ${ram.max} МБ (в компьютере ${ram.totalMb} МБ)`)
        report(
          tr('Память игры уменьшена до {gb} ГБ: в компьютере всего {total} ГБ, нужен запас для системы', {
            gb: (ram.max / 1024).toFixed(1),
            total: (ram.totalMb / 1024).toFixed(1),
          }),
          96,
        )
      }

      let proc: ChildProcess
      if (isRust) {
        // Horizon не Java: ему нужна Java 25 только для одноразовой подготовки ресурсов
        const java25 = await ensureJava(25, report)
        const server = vanilla.downloads?.['server']

        // раз в сутки проверяем GitHub: если вышла новая версия, спрашиваем, обновляться ли
        let update = false
        const newTag = await checkHorizonUpdate()
        if (newTag) {
          const box = {
            type: 'question' as const,
            buttons: [tr('Обновить'), tr('Позже')],
            defaultId: 0,
            cancelId: 1,
            title: 'Horizon',
            message: tr('Вышла новая версия Horizon: {tag}', { tag: newTag }),
            detail: tr('Обновление займёт несколько минут: файлы игры нужно подготовить заново. Можно обновить позже.'),
          }
          const win = getWin()
          const answer = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
          update = answer.response === 0
        }

        const res = await launchHorizon({
          root,
          gameDir,
          javaPath: java25,
          server: server ? { url: server.url, sha1: server.sha1 } : undefined,
          update,
          report,
        })
        proc = res.proc
        if (res.tag !== pack.loader_version) db.setLoaderVersion(packId, res.tag)
      } else {
        proc = await launch({
          gamePath: gameDir,
          resourcePath: root,
          javaPath: gameJava,
          version: versionId,
          gameProfile: { id: account.uuid, name: account.name },
          accessToken: account.token,
          ...(account.online ? ({ userType: 'msa' } as object) : {}),
          minMemory: ram.min,
          maxMemory: ram.max,
          extraJVMArgs: [
            // поле аргументов пустое: подставляем настроенный G1 (как пресет «Оптимизация фризов»); «Без аргументов» задаётся пресетом
            ...(cfg.jvmArgs.trim() ? cfg.jvmArgs.split(/\s+/).filter(Boolean) : DEFAULT_JVM_ARGS),
            ...(coop?.jvmArgs ?? []),
            ...perfJvmArgs(gameDir, requiredJava),
          ],
          // при входе в игру друга свой быстрый запуск сервера не нужен
          extraMCArgs: join
            ? joinArgs(pack.mc_version, join.host, join.port)
            : server
              ? joinArgs(pack.mc_version, server.host, server.port)
              : [...quickPlayArgs(pack.mc_version)],
          launcherName: 'Axion',
        })
      }

      proc.once('spawn', () => {
        gameStarted()
        setGameRunning(true)
      })

      const startedAt = Date.now()
      running.proc = proc
      const gameToken = gameStarted(proc.pid ?? 0) // оверлей открывается только пока игра запущена
      noteServerGame(
        { packId, mc: pack.mc_version, loader: pack.loader, name: (pack as { name?: string }).name ?? '', profileId: pack.profile_id },
        proc.pid ?? 0,
        server,
      )
      // голосовой ассистент оверлея: версия, загрузчик и моды запущенной сборки
      try {
        setAssistantContext({
          name: (pack as { name?: string }).name,
          mc: pack.mc_version,
          loader: pack.loader,
          mods: isRust ? [] : enabledModTitles(packId),
        })
      } catch (err) {
        console.error('ASSISTANT CONTEXT FAILED:', err)
      }
      // производительность: оверлей следит за процессом игры (Horizon не Java, его не меряем)
      if (!isRust) {
        try {
          perfBegin({
            packId,
            name: (pack as { name?: string }).name ?? '',
            mc: pack.mc_version,
            loader: pack.loader,
            pid: proc.pid ?? 0,
            mods: enabledModTitles(packId),
            javaMajor: requiredJava,
            gameDir,
          })
        } catch (err) {
          console.error('PERF BEGIN FAILED:', err)
        }
      }
      // проверка памяти: какие -Xms/-Xmx реально получила Java
      console.log('[mem]', proc.spawnargs.filter((a) => /^-Xm[sx]/.test(a)))

      // задания: запуск и время в игре (раз в 30 секунд, чтобы прогресс шёл вживую)
      const qctx = () => ({ mc: pack.mc_version, loader: pack.loader, packId, night: new Date().getHours() < 5 })
      db.quests.recordEvent(pack.profile_id, 'launch', 1, qctx())
      // игровые данные из мода (пройденные блоки, биомы, измерения) тоже идут в задания
      if (!isRust) setGameEventSink((metric, value) => db.quests.recordEvent(pack.profile_id, metric, value, qctx()))
      let lastTick = Date.now()
      const tickQuests = () => {
        const now = Date.now()
        const sec = Math.min(Math.round((now - lastTick) / 1000), 120)
        lastTick = now
        if (sec > 0) db.quests.recordEvent(pack.profile_id, 'play', sec, qctx())
      }
      const playTimer = setInterval(tickQuests, 30_000)
      let gotOutput = false
      const tail: string[] = []

      const onData = (chunk: Buffer) => {
        const text = chunk.toString()
        observeGameOutput(text)
        console.log(`[MC ${packId}]`, text.trimEnd())
        tail.push(...text.split(/\r?\n/).filter(Boolean))
        if (tail.length > 60) tail.splice(0, tail.length - 60)
        if (!gotOutput) {
          gotOutput = true
          send({ packId, state: 'running', message: tr('Игра запущена'), progress: 100 })
        }
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)

      setTimeout(() => {
        if (!gotOutput && running?.proc === proc) {
          gotOutput = true
          send({ packId, state: 'running', message: tr('Игра запущена'), progress: 100 })
        }
      }, 10000)

      proc.on('error', (err) => {
        clearInterval(playTimer)
        gameStopped(gameToken)
        perfEnd()
        coop?.stop()
        noteCoopGame(null)
        noteServerGame(null)
        setAssistantContext(null)
        send({ packId, state: 'error', message: tr('Не удалось запустить Java: {error}', { error: err.message }), progress: 0 })
        running = null
      })

      proc.on('close', (code) => {
        clearInterval(playTimer)
        gameStopped(gameToken)
        perfEnd()
        coop?.stop()
        noteCoopGame(null)
        noteServerGame(null)
        setAssistantContext(null)
        tickQuests()
        const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000))
        const stoppedByUser = running?.stopping ?? false
        running = null
        try {
          db.finishPlay(packId, pack.profile_id, seconds)
        } catch (err) {
          console.error('FINISH PLAY FAILED:', err)
        }
        if (code === 0 || stoppedByUser) {
          send({ packId, state: 'stopped', message: tr('Игра закрыта'), progress: 0 })
        } else {
          console.error('MC CRASH TAIL:\n' + tail.join('\n'))
          send({
            packId,
            state: 'error',
            message: tr('Игра завершилась с ошибкой (код {code}). Лог: {log}', { code, log: path.join(gameDir, 'logs', 'latest.log') }),
            progress: 0,
            crash: true,
          })
        }
        setGameRunning(false)
        gameExited(code)
      })

      return { ok: true as const }
    } catch (err) {
      console.error('GAME PLAY FAILED:', err)
      const message = err instanceof Error ? err.message : String(err)
      coop?.stop()
      running = null
      send({ packId, state: 'error', message, progress: 0 })
      return { ok: false as const, error: message }
    }
  }
  ipcMain.handle('game:play', (_e, packId: number, opts?: PlayOptions) => play(packId, opts))
  bindServerLauncher({
    play: (packId, opts) => play(packId, opts),
    stop: () => {
      if (!running?.proc) return false
      running.stopping = true
      running.proc.kill()
      return true
    },
    running: () => running?.packId ?? null,
  })

  ipcMain.handle('pack:open-folder', async (_e, packId: number) => {
    const dir = instanceDir(packId)
    fs.mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { ok: false as const, error: err } : { ok: true as const }
  })

  ipcMain.handle('game:stop', () => {
    if (!running?.proc) return false
    running.stopping = true
    running.proc.kill()
    return true
  })
}