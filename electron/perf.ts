import { app, BrowserWindow, ipcMain } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { avatarWanted, clearAvatar, pushAvatar } from './liveAvatar'

// Производительность игры для оверлея.
// Источники данных:
//  1) мод-помощник в сборке шлёт JSON на локальный порт (FPS, кадры, MSPT/TPS, GC, куча, чанки, сущности), протокол в PERF_HELPER.md;
//  2) без мода: лог сборщика мусора JVM (Java 9+), загрузка CPU/RAM/GPU/диска процесса игры из системы.
// Анализ (причина фриза, упор в железо, индекс плавности, история по сборкам) делается здесь, интерфейс получает готовый снимок.

const isWin = process.platform === 'win32'
const GC_LOG = 'nexus-gc.log'

type Frame = { t: number; ft: number; m: boolean }
type Zone = { dx: number; dz: number; e: number; b: number; top: string }
export type Freeze = { id: number; at: number; sec: number; ms: number; kind: string; short: string; text: string; advice: string }
type SessionInfo = { packId: number; name: string; mc: string; loader: string; pid: number; mods: string[]; javaMajor: number; gameDir: string }
type SavedSession = { at: number; durSec: number; avgFps: number; low1: number; smooth: number; mods: string[]; freezes: number; gcPerMin: number }

const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null

let getOverlay: () => BrowserWindow | null = () => null
let server: http.Server | null = null
let port = 0
let token = ''

let S: (SessionInfo & { startedAt: number; helperAt: number; helperSeen: boolean }) | null = null
let frames: Frame[] = []
let events: { t: number; kind: 'gc' | 'chunk' | 'freeze'; ms: number }[] = []
let gcRecent: { t: number; ms: number }[] = []
let chunkLoads: { t: number; n: number }[] = []
let freezes: Freeze[] = []
let lastFreeze: Freeze | null = null
let freezeSeq = 0 // номер для записей: растёт всё время игры, чтобы интерфейс не путал фризы
let freezeCount = 0 // фризы текущей сессии (для истории)
// мир: сброс статистики при заходе в новый мир, меню и загрузка в неё не входят
let inWorld = false
let worldSeen = false
let lastWorldSig = 0
let heapRing: { t: number; f: number }[] = []
let recentFt: number[] = []
let zones: Zone[] = []
let radarOn = false

let hist = new Uint32Array(4001)
let totalFrames = 0
let microFrames = 0
let sumFt = 0
let gcCount = 0

const eng: { tps: number | null; mspt: number | null; chunks: number | null; entities: number | null; blockEntities: number | null; renderDist: number | null; mainCpu: number | null; fps: number | null } = {
  tps: null, mspt: null, chunks: null, entities: null, blockEntities: null, renderDist: null, mainCpu: null, fps: null,
}
const jvm: { used: number | null; max: number | null; nonHeap: number | null; lastGcMs: number | null; lastGcAt: number } = { used: null, max: null, nonHeap: null, lastGcMs: null, lastGcAt: 0 }
const sys: {
  cpu: number | null; cores: number[]; gameCpu: number | null; ramUsed: number; ramTotal: number; gameRam: number | null
  gpu: number | null; vramUsed: number | null; vramTotal: number | null; gpuTemp: number | null; gpuClock: number | null; cpuTemp: number | null; disk: number | null
} = { cpu: null, cores: [], gameCpu: null, ramUsed: 0, ramTotal: os.totalmem(), gameRam: null, gpu: null, vramUsed: null, vramTotal: null, gpuTemp: null, gpuClock: null, cpuTemp: null, disk: null }

let timers: ReturnType<typeof setInterval>[] = []
let psProc: ChildProcess | null = null
let prevCpus: os.CpuInfo[] | null = null
let prevProc: { cpuT: number; t: number } | null = null
let nvDisabled = false
let nvFails = 0
let logOffset = 0
let baseline: SavedSession | null = null

const historyFile = () => path.join(app.getPath('userData'), 'perf-history.json')
function loadHistory(): Record<string, { sessions: SavedSession[] }> {
  try {
    return JSON.parse(fs.readFileSync(historyFile(), 'utf-8')) ?? {}
  } catch {
    return {}
  }
}

// ---------- Игровые данные: координаты, измерение, биом, предмет, телеметрия ----------
// Мод в пакете может слать необязательный объект world:
//   { name, x, y, z, yaw, pitch, dim, biome, dayTime, days, moon, light: { block, sky }, item: { name, left, max }, target: { x, y, z } }
// name: папка мира или адрес сервера; dim: "minecraft:the_nether" и т.п.; left/max: остаток и максимум прочности;
// target: блок, на который смотрит игрок (для маяка). Всё, чего нет, просто не показывается.
type Dim = 'overworld' | 'nether' | 'end' | 'other'
type GameNote = { id: number; kind: 'biome' | 'dim' | 'tool'; val: string }
type GamePoint = { id: string; name: string; x: number; y: number; z: number; dim: Dim; biome: string; world: string; at: number }

const G: {
  at: number
  x: number | null; y: number | null; z: number | null; yaw: number | null; pitch: number | null
  dim: Dim | null; dimRaw: string; biome: string; world: string
  dayTime: number | null; moon: number | null; block: number | null; sky: number | null
  item: { name: string; left: number; max: number } | null
  target: { x: number; y: number; z: number } | null
} = { at: 0, x: null, y: null, z: null, yaw: null, pitch: null, dim: null, dimRaw: '', biome: '', world: '', dayTime: null, moon: null, block: null, sky: null, item: null, target: null }

const trip = {
  dist: 0,
  distNether: 0,
  pend: 0, // ещё не отданные квестам блоки
  pendNether: 0,
  biomes: new Set<string>(),
  dims: new Set<Dim>(),
  dimChanges: 0,
  last: null as { x: number; y: number; z: number; dim: Dim | null } | null,
}
let gameNotes: GameNote[] = []
let noteSeq = 0
let toolWarn = ''
let pointsRev = 0
// приёмник событий для заданий: metric = walk | walk_nether | biome | dimension (его ставит launcher.ts)
let gameSink: ((metric: string, value: number) => void) | null = null
export function setGameEventSink(f: ((metric: string, value: number) => void) | null) {
  gameSink = f
}

const pointsFile = () => path.join(app.getPath('userData'), 'game-points.json')
function loadPoints(): Record<string, GamePoint[]> {
  try {
    return JSON.parse(fs.readFileSync(pointsFile(), 'utf-8')) ?? {}
  } catch {
    return {}
  }
}

function normDim(v: unknown): Dim | null {
  if (typeof v !== 'string') return null
  const s = v.toLowerCase()
  if (s.includes('nether')) return 'nether'
  if (/the_end|:end$|^end$/.test(s)) return 'end'
  if (s.includes('overworld')) return 'overworld'
  return 'other'
}
const cleanId = (v: unknown, max = 60) => (typeof v === 'string' ? v.replace(/^[a-z0-9_.-]+:/i, '').slice(0, max) : '')
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

function gameNote(kind: GameNote['kind'], val: string) {
  gameNotes.push({ id: ++noteSeq, kind, val })
  if (gameNotes.length > 20) gameNotes.shift()
}

function onWorld(w: Record<string, unknown>, now: number) {
  const x = num(w.x, -3e7, 3e7)
  const y = num(w.y, -2048, 4096)
  const z = num(w.z, -3e7, 3e7)
  if (x == null || y == null || z == null) return
  G.at = now
  G.x = x
  G.y = y
  G.z = z
  G.yaw = num(w.yaw, -1e6, 1e6)
  G.pitch = num(w.pitch, -90, 90)
  const wname = cleanId(w.name)
  if (wname) G.world = wname

  // измерение: смена и первое посещение за сессию
  const dim = normDim(w.dim)
  if (dim) {
    if (typeof w.dim === 'string') G.dimRaw = cleanId(w.dim)
    if (G.dim && dim !== G.dim) {
      trip.dimChanges++
      gameNote('dim', dim)
    }
    if (!trip.dims.has(dim)) {
      trip.dims.add(dim)
      gameSink?.('dimension', 1)
    }
    G.dim = dim
  }

  // биом: каждый новый за сессию идёт в задания «посети N биомов»
  const biome = cleanId(w.biome)
  if (biome && biome !== G.biome) {
    if (!trip.biomes.has(biome)) {
      trip.biomes.add(biome)
      gameSink?.('biome', 1)
      if (trip.biomes.size > 1) gameNote('biome', biome)
    }
    G.biome = biome
  }

  // пройденный путь: скачки дальше 100 блоков (телепорт, смена мира) не считаем
  const last = trip.last
  if (last && last.dim === G.dim) {
    const d = Math.hypot(x - last.x, y - last.y, z - last.z)
    if (d > 0.05 && d < 100) {
      trip.dist += d
      trip.pend += d
      if (G.dim === 'nether') {
        trip.distNether += d
        trip.pendNether += d
      }
      if (trip.pend >= 50) {
        const n = Math.floor(trip.pend)
        trip.pend -= n
        gameSink?.('walk', n)
      }
      if (trip.pendNether >= 50) {
        const n = Math.floor(trip.pendNether)
        trip.pendNether -= n
        gameSink?.('walk_nether', n)
      }
    }
  }
  trip.last = { x, y, z, dim: G.dim }

  // время суток, фаза луны, освещённость
  const dt = num(w.dayTime, 0, 1e13)
  if (dt != null) G.dayTime = Math.floor(dt) % 24000
  const days = num(w.days, 0, 1e9)
  const moon = num(w.moon, 0, 7)
  G.moon = moon != null ? Math.round(moon) : days != null ? Math.floor(days) % 8 : null
  const l = obj(w.light)
  G.block = l ? num(l.block, 0, 15) : null
  G.sky = l ? num(l.sky, 0, 15) : null

  // предмет в руке: прочность и предупреждение, когда осталось меньше 10%
  const it = obj(w.item)
  const name = it ? cleanId(it.name) : ''
  const max = it ? num(it.max, 1, 1e6) : null
  const left = it ? num(it.left, 0, 1e6) : null
  if (name && max != null && left != null) {
    G.item = { name, left: Math.round(left), max: Math.round(max) }
    const frac = left / max
    if (frac <= 0.1 && toolWarn !== name) {
      toolWarn = name
      gameNote('tool', name)
    } else if (frac > 0.15 && toolWarn === name) toolWarn = ''
  } else G.item = null

  const tg = obj(w.target)
  const tx = tg ? num(tg.x, -3e7, 3e7) : null
  const ty = tg ? num(tg.y, -2048, 4096) : null
  const tz = tg ? num(tg.z, -3e7, 3e7) : null
  G.target = tx != null && ty != null && tz != null ? { x: tx, y: ty, z: tz } : null
}

function resetGame() {
  trip.dist = trip.distNether = trip.pend = trip.pendNether = 0
  trip.biomes.clear()
  trip.dims.clear()
  trip.dimChanges = 0
  trip.last = null
  Object.assign(G, { at: 0, x: null, y: null, z: null, yaw: null, pitch: null, dim: null, dimRaw: '', biome: '', world: '', dayTime: null, moon: null, block: null, sky: null, item: null, target: null })
  gameNotes = []
  toolWarn = ''
}

function gameSnap(now: number) {
  if (!S || G.x == null || G.y == null || G.z == null || now - G.at > 5000) return null
  const m = /^(\d+)\.(\d+)/.exec(S.mc ?? '')
  const minor = m ? Number(m[2]) : 20
  return {
    at: G.at,
    x: G.x,
    y: G.y,
    z: G.z,
    yaw: G.yaw,
    pitch: G.pitch,
    dim: G.dim ?? 'overworld',
    dimRaw: G.dimRaw,
    biome: G.biome,
    world: G.world,
    dayTime: G.dayTime,
    moon: G.moon,
    block: G.block,
    sky: G.sky,
    // до 1.18 монстры спавнятся при свете до 7, с 1.18 только в полной темноте
    spawnMax: minor >= 18 ? 0 : 7,
    item: G.item,
    target: G.target,
    trip: {
      sec: Math.round((now - S.startedAt) / 1000),
      dist: Math.round(trip.dist),
      distNether: Math.round(trip.distNether),
      biomes: trip.biomes.size,
      dims: trip.dims.size,
      dimChanges: trip.dimChanges,
    },
    notes: gameNotes.slice(-5),
    pointsRev,
  }
}

// сохранённые точки: у каждой сборки свой список, а если мод сообщает имя мира, то и у каждого мира свой
function listPoints(): GamePoint[] {
  if (!S) return []
  const list = loadPoints()[String(S.packId)] ?? []
  return G.world ? list.filter((p) => !p.world || p.world === G.world) : list
}

function savePoint(name: unknown): GamePoint | null {
  const now = Date.now()
  if (!S || G.x == null || G.y == null || G.z == null || now - G.at > 5000) return null
  try {
    const all = loadPoints()
    const key = String(S.packId)
    const list = all[key] ?? []
    const nm = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : `Точка ${listPoints().length + 1}`
    const pt: GamePoint = {
      id: crypto.randomBytes(6).toString('hex'),
      name: nm,
      x: Math.floor(G.x),
      y: Math.floor(G.y),
      z: Math.floor(G.z),
      dim: G.dim ?? 'overworld',
      biome: G.biome,
      world: G.world,
      at: now,
    }
    list.push(pt)
    all[key] = list.slice(-100)
    fs.writeFileSync(pointsFile(), JSON.stringify(all), 'utf-8')
    pointsRev++
    return pt
  } catch (err) {
    console.error('GAME POINT SAVE FAILED:', err)
    return null
  }
}

function removePoint(id: unknown): boolean {
  if (!S || typeof id !== 'string') return false
  try {
    const all = loadPoints()
    const key = String(S.packId)
    const list = all[key] ?? []
    const next = list.filter((p) => p.id !== id)
    if (next.length === list.length) return false
    all[key] = next
    fs.writeFileSync(pointsFile(), JSON.stringify(all), 'utf-8')
    pointsRev++
    return true
  } catch (err) {
    console.error('GAME POINT DELETE FAILED:', err)
    return false
  }
}

// ---------- Ввод кадров и событий ----------
function median(a: number[]) {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  return s[s.length >> 1]
}

function pushFrame(t: number, ft: number) {
  const med = median(recentFt)
  const micro = ft > 25 && (med === 0 ? ft > 50 : ft > med * 2)
  frames.push({ t, ft, m: micro })
  recentFt.push(ft)
  if (recentFt.length > 61) recentFt.shift()
  totalFrames++
  sumFt += ft
  hist[Math.min(4000, Math.round(ft * 4))]++
  if (micro) microFrames++
  if (ft >= 60 || (ft > 33 && med > 0 && ft > med * 3.5)) raiseFreeze(ft, t)
}

function trimFrames(now: number) {
  const cut = now - 60000
  let i = 0
  while (i < frames.length && frames[i].t < cut) i++
  if (i) frames = frames.slice(i)
  events = events.filter((e) => e.t >= now - 60000)
  gcRecent = gcRecent.filter((g) => g.t >= now - 60000)
  chunkLoads = chunkLoads.filter((c) => c.t >= now - 60000)
  heapRing = heapRing.filter((h) => h.t >= now - 60000)
}

function heapFrac() {
  return jvm.used != null && jvm.max ? jvm.used / jvm.max : null
}
function gcPerMin() {
  return gcRecent.length
}

function heapAdvice(): string {
  const f = heapFrac()
  if (f != null && f > 0.8) return 'Куча Java почти заполнена: выдели сборке на 2 ГБ больше памяти'
  return 'Попробуй флаги сборщика: -XX:+UseG1GC -XX:MaxGCPauseMillis=50 (или ZGC на Java 17+)'
}

function raiseFreeze(ms: number, t: number) {
  if (!S) return
  // кадры одного фриза склеиваем: следующий долгий кадр в пределах 400 мс обновляет прежнюю запись
  if (lastFreeze && t - lastFreeze.at < 400) {
    if (ms > lastFreeze.ms) {
      lastFreeze.ms = Math.round(ms)
      const f = explain(ms, t)
      Object.assign(lastFreeze, f)
    }
    return
  }
  const f = explain(ms, t)
  const fr: Freeze = { id: ++freezeSeq, at: t, sec: Math.round((t - S.startedAt) / 1000), ms: Math.round(ms), ...f }
  freezeCount++
  freezes.unshift(fr)
  if (freezes.length > 50) freezes.pop()
  lastFreeze = fr
  events.push({ t, kind: 'freeze', ms: fr.ms })
}

function explain(ms: number, t: number): { kind: string; short: string; text: string; advice: string } {
  const r = Math.round(ms)
  const gc = gcRecent
    .filter((g) => Math.abs(t - g.t) < 1500 && (g.ms >= ms * 0.4 || g.ms >= 30))
    .sort((a, b) => b.ms - a.ms)[0]
  if (gc) {
    return { kind: 'gc', short: `GC Pause: ${Math.round(gc.ms)} мс`, text: `Фриз ${r} мс: очистка памяти Java (пауза ${Math.round(gc.ms)} мс)`, advice: heapAdvice() }
  }
  const loads = chunkLoads.filter((c) => Math.abs(t - c.t) < 1500).reduce((s, c) => s + c.n, 0)
  if (loads >= 6) {
    const diskBusy = sys.disk != null && sys.disk >= 85
    return {
      kind: 'chunks',
      short: `Чанки: +${loads}`,
      text: `Фриз ${r} мс: подгрузка чанков (${loads} новых)${diskBusy ? ', диск занят' : ''}`,
      advice: diskBusy ? 'Диск перегружен: перенеси игру на SSD' : 'Уменьши дальность прорисовки или поставь мод на быструю загрузку чанков',
    }
  }
  if (eng.mspt != null && eng.mspt > 50) {
    return { kind: 'server', short: `Сервер: ${eng.mspt.toFixed(0)} мс/тик`, text: `Фриз ${r} мс: сервер не успевает (MSPT ${eng.mspt.toFixed(1)}, TPS ${eng.tps != null ? eng.tps.toFixed(1) : '?'})`, advice: 'Нагрузка в мире: сущности, механизмы, чанкогрузчики. Найди источник через радар' }
  }
  if (sys.disk != null && sys.disk >= 85) {
    return { kind: 'disk', short: `Диск: ${Math.round(sys.disk)}%`, text: `Фриз ${r} мс: диск загружен на ${Math.round(sys.disk)}%`, advice: 'Закрой программы, которые читают диск, или перенеси игру на SSD' }
  }
  if (sys.cpu != null && sys.cpu >= 92) {
    const other = sys.gameCpu != null && sys.cpu - sys.gameCpu > 35
    return {
      kind: 'cpu',
      short: other ? 'Другая программа' : 'CPU 100%',
      text: other ? `Фриз ${r} мс: другая программа нагружает процессор` : `Фриз ${r} мс: процессор загружен полностью`,
      advice: other ? 'Закрой тяжёлые программы в фоне' : 'Снизь дальность прорисовки и симуляции, поставь моды-оптимизаторы',
    }
  }
  return { kind: 'unknown', short: `Фриз: ${r} мс`, text: `Фриз ${r} мс: причина не определена`, advice: '' }
}

// ---------- Приём данных от мода ----------
function onPacket(p: Record<string, unknown>) {
  if (!S) return
  const now = Date.now()
  S.helperAt = now
  S.helperSeen = true
  const fr = Array.isArray(p.frames) ? (p.frames as unknown[]).slice(-240).map((x) => num(x, 0.1, 5000)).filter((x): x is number => x != null) : []
  let t = now
  const stamps: number[] = new Array(fr.length)
  for (let i = fr.length - 1; i >= 0; i--) {
    stamps[i] = t
    t -= fr[i]
  }
  // Мир есть, пока мод присылает чанки или TPS. Заход в новый мир (после меню или другого мира) начинает статистику заново,
  // кадры меню и загрузки в неё не попадают. Версии игры без этих данных работают как одна сессия.
  const worldSig = num(p.chunks, 0, 1e7) != null || num(p.tps, 0, 100) != null
  if (worldSig) {
    const prevSig = lastWorldSig
    lastWorldSig = now
    if (!inWorld) {
      inWorld = true
      if (worldSeen) saveSession(prevSig) // конец прошлого мира: последний пакет с данными мира
      worldSeen = true
      resetStats()
    }
  } else if (inWorld && now - lastWorldSig > 3000) {
    inWorld = false
    Object.assign(eng, { tps: null, mspt: null, chunks: null, entities: null, blockEntities: null })
    zones = []
  }
  const world = obj(p.world)
  if (world) onWorld(world, now)
  // живой аватар: состояние игрока (поза, предметы, броня) уходит в окно профиля
  if (p.avatar) pushAvatar(p.avatar)
  const countFrames = !worldSeen || inWorld
  const loadN = num(p.chunkLoads, 0, 100000) ?? 0
  if (loadN > 0) {
    chunkLoads.push({ t: now, n: loadN })
    if (loadN >= 4) events.push({ t: now, kind: 'chunk', ms: loadN })
  }
  const gcs = Array.isArray(p.gc) ? (p.gc as { ms?: unknown }[]).slice(0, 20) : []
  for (const g of gcs) {
    const ms = num(g?.ms, 0, 60000)
    if (ms == null) continue
    gcRecent.push({ t: now, ms })
    gcCount++
    jvm.lastGcMs = ms
    jvm.lastGcAt = now
    events.push({ t: now, kind: 'gc', ms })
  }
  const set = <K extends keyof typeof eng>(k: K, v: number | null) => {
    if (v != null) eng[k] = v as never
  }
  set('fps', num(p.fps, 0, 10000))
  set('tps', num(p.tps, 0, 100))
  set('mspt', num(p.mspt, 0, 100000))
  set('chunks', num(p.chunks, 0, 1e7))
  set('entities', num(p.entities, 0, 1e7))
  set('blockEntities', num(p.blockEntities, 0, 1e7))
  set('renderDist', num(p.renderDist, 2, 64))
  set('mainCpu', num(p.mainCpu, 0, 100))
  const hu = num(p.heapUsed, 0, 1e12)
  const hm = num(p.heapMax, 0, 1e12)
  if (hu != null) jvm.used = hu
  if (hm != null) jvm.max = hm
  const nh = num(p.nonHeap, 0, 1e12)
  if (nh != null) jvm.nonHeap = nh
  if (Array.isArray(p.zones)) {
    zones = (p.zones as Record<string, unknown>[]).slice(0, 60).map((z) => ({
      dx: num(z.dx, -64, 64) ?? 0,
      dz: num(z.dz, -64, 64) ?? 0,
      e: num(z.e, 0, 1e6) ?? 0,
      b: num(z.b, 0, 1e6) ?? 0,
      top: typeof z.top === 'string' ? z.top.slice(0, 40) : '',
    }))
  }
  if (countFrames) fr.forEach((ft, i) => pushFrame(stamps[i], ft))
}

function startIngest(): Promise<void> {
  return new Promise((resolve) => {
    token = crypto.randomBytes(16).toString('hex')
    server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.headers['x-nexus-token'] !== token) {
        res.statusCode = 403
        res.end()
        return
      }
      let size = 0
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > 131072) {
          req.destroy()
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'))
          if (body && typeof body === 'object') onPacket(body)
        } catch {
          /* битый пакет игнорируем */
        }
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, radar: radarOn, avatar: avatarWanted() }))
      })
    })
    server.on('error', (err) => {
      console.error('PERF INGEST FAILED:', err)
      server = null
      resolve()
    })
    server.listen(0, '127.0.0.1', () => {
      port = (server!.address() as { port: number }).port
      resolve()
    })
  })
}

// ---------- Системные метрики ----------
function sampleCpu() {
  const cur = os.cpus()
  if (prevCpus && prevCpus.length === cur.length) {
    const cores = cur.map((c, i) => {
      const a = prevCpus![i].times
      const b = c.times
      const idle = b.idle - a.idle
      const total = b.user + b.nice + b.sys + b.idle + b.irq - (a.user + a.nice + a.sys + a.idle + a.irq)
      return total > 0 ? Math.round((1 - idle / total) * 100) : 0
    })
    sys.cores = cores
    sys.cpu = Math.round(cores.reduce((s, x) => s + x, 0) / Math.max(1, cores.length))
  }
  prevCpus = cur
  sys.ramTotal = os.totalmem()
  sys.ramUsed = os.totalmem() - os.freemem()
}

const PS_LOOP = (pid: number) => `
$ErrorActionPreference = 'SilentlyContinue'
# сборщик метрик не должен отнимать процессор у игры
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
$gp = ${pid}
$i = 0
$temp = $null
while ($true) {
  $p = Get-Process -Id $gp
  if (-not $p) { break }
  $o = @{ cpuT = $p.TotalProcessorTime.TotalSeconds; ws = $p.WorkingSet64; t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  # WMI-счётчики GPU и диска самые тяжёлые запросы: берём раз в три круга (последнее значение лаунчер помнит)
  # счётчик, который ни разу не ответил за ~70 секунд, больше не опрашиваем (на части ПК WMI их не отдаёт, запросы шли впустую)
  if ($i % 3 -eq 0) {
    if (-not $skipGe) {
      $ge = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.Name -like "pid_$gp*" -and $_.Name -like '*engtype_3D*' }
      if ($ge) { $o.gpu = ($ge | Measure-Object UtilizationPercentage -Sum).Sum; $okGe = $true }
      elseif (-not $okGe) { $failGe++; if ($failGe -ge 15) { $skipGe = $true } }
    }
    if (-not $skipGm) {
      $gm = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | Where-Object { $_.Name -like "pid_$gp*" }
      if ($gm) { $o.vram = ($gm | Measure-Object DedicatedUsage -Sum).Sum; $okGm = $true }
      elseif (-not $okGm) { $failGm++; if ($failGm -ge 15) { $skipGm = $true } }
    }
    if (-not $skipD) {
      $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
      if ($d) { $o.disk = $d.PercentDiskTime; $okD = $true }
      elseif (-not $okD) { $failD++; if ($failD -ge 8) { $skipD = $true } }
    }
  }
  if ($i % 5 -eq 0) {
    $z = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1
    if ($z) { $temp = [math]::Round($z.CurrentTemperature / 10 - 273.15) }
  }
  if ($temp) { $o.temp = $temp }
  $i++
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 1500
}
`

function startProcessSampler(pid: number) {
  const cores = Math.max(1, os.cpus().length)
  if (isWin) {
    try {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS_LOOP(pid), 'utf16le').toString('base64')], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      let buf = ''
      p.stdout!.setEncoding('utf8')
      p.stdout!.on('data', (d: string) => {
        buf += d
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (!line) continue
          try {
            const o = JSON.parse(line) as Record<string, number>
            if (prevProc && o.t > prevProc.t) {
              const pct = ((o.cpuT - prevProc.cpuT) / ((o.t - prevProc.t) / 1000) / cores) * 100
              sys.gameCpu = Math.max(0, Math.min(100, Math.round(pct)))
            }
            prevProc = { cpuT: o.cpuT, t: o.t }
            sys.gameRam = o.ws ?? null
            if (nvDisabled || sys.gpu == null) sys.gpu = typeof o.gpu === 'number' ? Math.min(100, Math.round(o.gpu)) : sys.gpu
            if (typeof o.vram === 'number' && (nvDisabled || sys.vramUsed == null)) sys.vramUsed = o.vram
            sys.disk = typeof o.disk === 'number' ? o.disk : sys.disk
            if (typeof o.temp === 'number') sys.cpuTemp = o.temp
          } catch {
            /* строка не JSON */
          }
        }
      })
      p.on('error', (err) => console.error('PERF SAMPLER FAILED:', err))
      psProc = p
    } catch (err) {
      console.error('PERF SAMPLER FAILED:', err)
    }
    return
  }
  timers.push(
    setInterval(() => {
      execFile('ps', ['-p', String(pid), '-o', '%cpu=,rss='], { timeout: 2000 }, (err, out) => {
        if (err) return
        const [c, r] = String(out).trim().split(/\s+/).map(Number)
        if (Number.isFinite(c)) sys.gameCpu = Math.min(100, Math.round(c / cores))
        if (Number.isFinite(r)) sys.gameRam = r * 1024
      })
      if (process.platform === 'linux') {
        try {
          let max = 0
          for (const d of fs.readdirSync('/sys/class/thermal')) {
            if (!d.startsWith('thermal_zone')) continue
            const v = Number(fs.readFileSync(`/sys/class/thermal/${d}/temp`, 'utf-8')) / 1000
            if (v > max) max = v
          }
          if (max > 0) sys.cpuTemp = Math.round(max)
        } catch {
          /* нет датчиков */
        }
      }
    }, 2000),
  )
}

function sampleNvidia() {
  if (nvDisabled) return
  execFile(
    'nvidia-smi',
    ['--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,clocks.gr', '--format=csv,noheader,nounits'],
    { timeout: 3000, windowsHide: true },
    (err, out) => {
      if (err) {
        if (++nvFails >= 3) nvDisabled = true
        return
      }
      nvFails = 0
      const v = String(out).split('\n')[0].split(',').map((x) => Number(x.trim()))
      if (v.length < 5 || v.some((x) => !Number.isFinite(x))) return
      sys.gpu = v[0]
      sys.vramUsed = v[1] * 1048576
      sys.vramTotal = v[2] * 1048576
      sys.gpuTemp = v[3]
      sys.gpuClock = v[4]
    },
  )
}

// ---------- Лог сборщика мусора (без мода) ----------
function tailGcLog() {
  if (!S) return
  const file = path.join(S.gameDir, GC_LOG)
  let st: fs.Stats
  try {
    st = fs.statSync(file)
  } catch {
    return
  }
  if (st.size < logOffset) logOffset = 0
  if (st.size === logOffset) return
  let text = ''
  try {
    const fd = fs.openSync(file, 'r')
    const len = Math.min(st.size - logOffset, 262144)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, logOffset)
    fs.closeSync(fd)
    logOffset += len
    text = buf.toString('utf-8')
  } catch {
    return
  }
  const now = Date.now()
  for (const line of text.split(/\r?\n/)) {
    const m = /GC\(\d+\)\s+Pause[^\n]*?(\d+)M->(\d+)M\((\d+)M\)\s+([\d.,]+)ms/.exec(line)
    if (!m) continue
    const after = Number(m[2]) * 1048576
    const cap = Number(m[3]) * 1048576
    const ms = Number(m[4].replace(',', '.'))
    // с модом куча приходит от него, лог нужен только когда мода нет
    if (!S.helperSeen || now - S.helperAt > 4000) {
      jvm.used = after
      jvm.max = Math.max(jvm.max ?? 0, cap)
      gcRecent.push({ t: now, ms })
      gcCount++
      jvm.lastGcMs = ms
      jvm.lastGcAt = now
      events.push({ t: now, kind: 'gc', ms })
      if (ms >= 80) raiseFreeze(ms, now)
    }
  }
}

// ---------- Анализ ----------
function pct(sorted: number[], q: number) {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
}

function liveStats(now: number) {
  const win = frames.filter((f) => f.t >= now - 60000)
  const fts = win.map((f) => f.ft).sort((a, b) => a - b)
  const last1 = frames.filter((f) => f.t >= now - 1000)
  const fps = eng.fps != null && S?.helperSeen && now - S.helperAt < 3000 ? eng.fps : last1.length ? Math.round(last1.length / (last1.reduce((s, f) => s + f.ft, 0) / 1000)) : null
  const p99 = pct(fts, 0.99)
  const low1 = p99 > 0 ? Math.round(1000 / p99) : null
  const micro = win.filter((f) => f.m).length
  const smooth = win.length >= 30 ? Math.round((1 - micro / win.length) * 1000) / 10 : null
  const avgFt = fts.length ? fts.reduce((s, x) => s + x, 0) / fts.length : 0
  return { fps, low1, smooth, avg: avgFt > 0 ? Math.round(1000 / avgFt) : null, p95: pct(fts, 0.95) }
}

function sessionLow1() {
  let need = Math.ceil(totalFrames * 0.01)
  for (let i = 4000; i >= 0; i--) {
    need -= hist[i]
    if (need <= 0) return i > 0 ? Math.round(1000 / (i / 4)) : null
  }
  return null
}

type Verdict = { level: 'ok' | 'warn' | 'bad'; text: string; kind: string; label: string; pct: number | null; bars: { core: number | null; gpu: number | null; disk: number | null } }

function diagnose(now: number, st: ReturnType<typeof liveStats>): Verdict {
  const coreMax = sys.cores.length ? Math.max(...sys.cores) : null
  const mainCore = eng.mainCpu ?? coreMax
  const bars = { core: mainCore, gpu: sys.gpu, disk: sys.disk }
  const recentChunks = chunkLoads.filter((c) => now - c.t < 4000).reduce((s, c) => s + c.n, 0)
  const hf = heapFrac()
  let kind = 'none'
  let label = 'Упора нет'
  let p: number | null = null
  const fpsOk = st.fps == null || st.fps >= 40
  if (eng.mspt != null && (eng.mspt > 50 || (eng.tps != null && eng.tps < 17)) && fpsOk) {
    kind = 'server'
    label = `Просадка на стороне сервера (TPS ${eng.tps != null ? eng.tps.toFixed(1) : '?'})`
    p = Math.min(100, Math.round((eng.mspt / 50) * 100))
  } else if (hf != null && hf > 0.92) {
    kind = 'memory'
    label = 'Упор в память Java'
    p = Math.round(hf * 100)
  } else if (sys.gpu != null && sys.gpu >= 92 && (mainCore == null || mainCore < 90)) {
    kind = 'gpu'
    label = 'Упор в GPU (шейдеры, дальность прорисовки)'
    p = sys.gpu
  } else if (mainCore != null && mainCore >= 92 && (sys.cpu == null || sys.cpu < 75)) {
    kind = 'cpu1'
    label = 'Упор в 1 ядро CPU'
    p = mainCore
  } else if (sys.cpu != null && sys.cpu >= 92) {
    kind = 'cpuAll'
    label = 'Процессор загружен полностью'
    p = sys.cpu
  } else if (sys.disk != null && sys.disk >= 90 && recentChunks > 0) {
    kind = 'disk'
    label = 'Упор в диск (подгрузка чанков)'
    p = Math.round(sys.disk)
  }
  const recent = lastFreeze && now - lastFreeze.at < 10000 ? lastFreeze : null
  let level: Verdict['level'] = 'ok'
  let text: string
  if (recent) {
    level = recent.ms >= 150 ? 'bad' : 'warn'
    text = recent.text
  } else if (kind !== 'none') {
    level = kind === 'server' || kind === 'memory' ? 'warn' : 'ok'
    text = `Система работает стабильно · ${label}`
    if (level === 'warn') text = label
  } else {
    text = 'Система работает стабильно · упора нет'
  }
  return { level, text, kind, label, pct: p, bars }
}

function buildAdvice(v: Verdict): string[] {
  const out: string[] = []
  const hf = heapFrac()
  if (hf != null && hf > 0.85) out.push(`Куча Java заполнена на ${Math.round(hf * 100)}%: выдели +2 ГБ в настройках сборки`)
  if (gcPerMin() > 12) out.push(`Сборка мусора идёт ${gcPerMin()} раз в минуту: попробуй -XX:+UseG1GC -XX:MaxGCPauseMillis=50`)
  if (sys.vramUsed != null && sys.vramTotal && sys.vramUsed / sys.vramTotal > 0.9) {
    const n = eng.renderDist
    if (n) {
      const m = Math.max(6, n - 4)
      const freed = (sys.vramUsed * 0.6 * (1 - ((2 * m + 1) / (2 * n + 1)) ** 2)) / 1073741824
      out.push(`Видеопамять занята на ${Math.round((sys.vramUsed / sys.vramTotal) * 100)}%: снизь дальность прорисовки с ${n} до ${m} (освободит ~${freed.toFixed(1)} ГБ)`)
    } else out.push('Видеопамять почти заполнена: снизь дальность прорисовки и разрешение текстур')
  }
  if (v.kind === 'cpu1') out.push('Упор в одно ядро: поставь моды-оптимизаторы (Sodium, Lithium, Embeddium) и уменьши дальность симуляции')
  if (v.kind === 'gpu') out.push('Упор в GPU: отключи шейдеры или снизь их качество и разрешение')
  if (v.kind === 'disk' || (sys.disk != null && sys.disk > 90)) out.push('Диск загружен: игре нужен SSD')
  if (v.kind === 'server') out.push('Сервер не успевает: уменьши число сущностей и механизмов, найди источник через радар')
  return out.slice(0, 5)
}

function whatIf() {
  const n = eng.renderDist
  // грубая оценка: без дальности прорисовки и хотя бы ~15 секунд кадров её не показываем
  if (!n || totalFrames < 900) return []
  return [8, 12, 16, 24]
    .filter((r) => r !== n)
    .map((r) => {
      const area = ((2 * r + 1) / (2 * n + 1)) ** 2
      const vram = sys.vramUsed != null ? Math.round((sys.vramUsed * 0.6 * (area - 1)) / 1048576) : null
      const fpsPct = Math.round((Math.min(2.5, Math.max(0.4, Math.pow(n / r, 1))) - 1) * 100)
      return { rd: r, vramMb: vram, fpsPct }
    })
}

function compare(low1: number | null) {
  if (!S || !baseline || low1 == null || totalFrames < 1800) return null
  const prev = new Set(baseline.mods)
  const cur = new Set(S.mods)
  const added = S.mods.filter((m) => !prev.has(m))
  const removed = baseline.mods.filter((m) => !cur.has(m))
  const delta = low1 - baseline.low1
  const rel = baseline.low1 ? Math.abs(delta) / baseline.low1 : 0
  const names = (a: string[]) => a.slice(0, 2).join(', ') + (a.length > 2 ? ` и ещё ${a.length - 2}` : '')
  const sign = delta >= 0 ? '+' : '−'
  const val = `1% Low ${sign}${Math.abs(delta)} FPS`
  if (added.length && rel >= 0.05) return { kind: delta < 0 ? 'worse' : 'better', delta, text: `После добавления ${names(added)}: ${val}` }
  if (removed.length && rel >= 0.05) return { kind: delta < 0 ? 'worse' : 'better', delta, text: `После удаления ${names(removed)}: ${val}` }
  if (!added.length && !removed.length && rel >= 0.1) return { kind: delta < 0 ? 'worse' : 'better', delta, text: `Моды те же, но ${val} относительно прошлой сессии` }
  return null
}

function snapshot() {
  const now = Date.now()
  if (!S) return { running: false }
  trimFrames(now)
  const st = liveStats(now)
  const v = diagnose(now, st)
  const BUCKETS = 300
  const series: number[] = new Array(BUCKETS).fill(0)
  const t0 = now - 30000
  for (const f of frames) {
    if (f.t < t0) continue
    const i = Math.min(BUCKETS - 1, Math.floor(((f.t - t0) / 30000) * BUCKETS))
    if (f.ft > series[i]) series[i] = Math.round(f.ft * 10) / 10
  }
  const lowSession = sessionLow1()
  return {
    running: true,
    helper: S.helperSeen && now - S.helperAt < 5000,
    helperEver: S.helperSeen,
    packId: S.packId,
    name: S.name,
    uptime: Math.round((now - S.startedAt) / 1000),
    fps: st.fps,
    low1: st.low1,
    avg: st.avg,
    smooth: st.smooth,
    sessionLow1: lowSession,
    spark: frames.slice(-60).map((f) => Math.round(f.ft * 10) / 10),
    series,
    events: events.filter((e) => e.t >= t0).map((e) => ({ ago: now - e.t, kind: e.kind, ms: Math.round(e.ms) })),
    sys: { ...sys, cores: sys.cores },
    jvm: {
      used: jvm.used,
      max: jvm.max,
      nonHeap: jvm.nonHeap,
      gcPerMin: gcPerMin(),
      lastGcMs: jvm.lastGcMs,
      lastGcAgo: jvm.lastGcAt ? now - jvm.lastGcAt : null,
      heap: heapRing.map((h) => ({ ago: now - h.t, f: h.f })),
      gcAgo: gcRecent.map((g) => ({ ago: now - g.t, ms: Math.round(g.ms) })),
    },
    engine: { ...eng },
    verdict: v,
    freezes: freezes.slice(0, 20),
    lastFreeze,
    advice: buildAdvice(v),
    whatIf: whatIf(),
    compare: compare(lowSession),
    zones: radarOn ? zones : [],
    radar: radarOn,
    game: gameSnap(now),
  }
}

// ---------- Жизненный цикл ----------
let hiddenTicks = 0
function push() {
  const win = getOverlay()
  if (!win || win.isDestroyed()) return
  // скрытый оверлей (нет ни HUD, ни окон) получает снимок раз в 2 с: снимок строится заново каждый раз и это работа в игровое время
  if (!win.isVisible() && ++hiddenTicks % 4 !== 0) return
  try {
    win.webContents.send('perf:tick', snapshot())
  } catch {
    /* окно закрывается */
  }
}

export function perfJvmArgs(gameDir: string, javaMajor: number): string[] {
  const args: string[] = []
  if (port) args.push(`-Dnexus.perf.port=${port}`, `-Dnexus.perf.token=${token}`)
  if (javaMajor >= 9) {
    // относительный путь: рабочая папка игры равна gameDir, а двоеточие диска (C:\) ломает разбор -Xlog
    try {
      fs.rmSync(path.join(gameDir, GC_LOG), { force: true })
    } catch {
      /* ничего */
    }
    args.push(`-Xlog:gc:file=${GC_LOG}:uptime:filecount=1,filesize=5m`)
  }
  return args
}

export function perfBegin(info: SessionInfo) {
  perfEnd()
  S = { ...info, startedAt: Date.now(), helperAt: 0, helperSeen: false }
  resetStats()
  zones = []
  radarOn = false
  inWorld = false
  worldSeen = false
  lastWorldSig = 0
  logOffset = 0
  prevProc = null
  prevCpus = null
  Object.assign(eng, { tps: null, mspt: null, chunks: null, entities: null, blockEntities: null, renderDist: null, mainCpu: null, fps: null })
  Object.assign(jvm, { used: null, max: null, nonHeap: null, lastGcMs: null, lastGcAt: 0 })
  Object.assign(sys, { cpu: null, cores: [], gameCpu: null, gameRam: null, gpu: null, vramUsed: null, vramTotal: null, gpuTemp: null, gpuClock: null, cpuTemp: null, disk: null })
  const h = loadHistory()[String(info.packId)]
  baseline = h ? [...h.sessions].reverse().find((s) => s.durSec >= 120) ?? null : null
  sampleCpu()
  lowerLauncherPriority()
  timers.push(setInterval(lowerLauncherPriority, 20000)) // новые окна (оверлей) тоже получают низкий приоритет
  if (info.pid) startProcessSampler(info.pid)
  timers.push(setInterval(sampleCpu, 1000))
  timers.push(setInterval(sampleNvidia, 3000))
  timers.push(setInterval(tailGcLog, 1000))
  timers.push(
    setInterval(() => {
      const f = heapFrac()
      if (f != null) heapRing.push({ t: Date.now(), f })
    }, 500),
  )
  timers.push(setInterval(push, 500))
}

// сохраняем итоги сессии (мира) в историю сборки: нужны для сравнения «до и после установки мода»
function saveSession(endAt = Date.now()) {
  if (!S) return
  const durSec = Math.round((endAt - S.startedAt) / 1000)
  if (durSec >= 60 && totalFrames >= 300) {
    try {
      const all = loadHistory()
      const key = String(S.packId)
      const list = all[key]?.sessions ?? []
      list.push({
        at: Date.now(),
        durSec,
        avgFps: Math.round(1000 / (sumFt / totalFrames)),
        low1: sessionLow1() ?? 0,
        smooth: Math.round((1 - microFrames / totalFrames) * 1000) / 10,
        mods: S.mods,
        freezes: freezeCount,
        gcPerMin: Math.round((gcCount / Math.max(1, durSec)) * 60),
      })
      all[key] = { sessions: list.slice(-30) }
      fs.writeFileSync(historyFile(), JSON.stringify(all), 'utf-8')
    } catch (err) {
      console.error('PERF HISTORY SAVE FAILED:', err)
    }
  }
}

// статистика сессии с нуля: новый мир или новый запуск. Кольца и счётчики не должны переживать смену мира
function resetStats() {
  frames = []
  events = []
  gcRecent = []
  chunkLoads = []
  freezes = []
  lastFreeze = null
  freezeCount = 0
  recentFt = []
  heapRing = []
  hist = new Uint32Array(4001)
  totalFrames = microFrames = gcCount = 0
  sumFt = 0
  resetGame()
  if (S) S.startedAt = Date.now()
}

// Пока идёт игра, процессы лаунчера работают с пониженным приоритетом: игра получает процессор первой
let prioLowered = false
function setLauncherPriority(prio: number, withMain = false) {
  try {
    // Главный процесс при понижении не трогаем: в нём живёт глобальный хук клавиатуры и мыши (uiohook-napi).
    // Хук обязан отвечать мгновенно, а при загрузке процессора 90% у процесса с низким приоритетом Windows ждёт его
    // и мышь во всей системе (и в игре) начинает дёргаться.
    const pids = new Set<number>(withMain ? [process.pid] : [])
    for (const m of app.getAppMetrics()) if (withMain || m.pid !== process.pid) pids.add(m.pid)
    for (const pid of pids) {
      try {
        os.setPriority(pid, prio)
      } catch {
        /* процесс уже закрылся или нет прав */
      }
    }
  } catch {
    /* метрики недоступны */
  }
}
function lowerLauncherPriority() {
  prioLowered = true
  setLauncherPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
}

export function perfEnd() {
  for (const t of timers) clearInterval(t)
  timers = []
  if (prioLowered) {
    prioLowered = false
    setLauncherPriority(os.constants.priority.PRIORITY_NORMAL, true)
  }
  psProc?.kill()
  psProc = null
  gameSink = null
  clearAvatar()
  if (!S) return
  saveSession()
  S = null
  freezeSeq = 0
  const win = getOverlay()
  if (win && !win.isDestroyed()) win.webContents.send('perf:tick', { running: false })
}

// Короткий вердикт для голосового ассистента: «почему сейчас залагало?»
export function getPerfVerdictText(): string | null {
  if (!S) return null
  const now = Date.now()
  if (lastFreeze && now - lastFreeze.at < 120000) {
    const ago = Math.round((now - lastFreeze.at) / 1000)
    return `${lastFreeze.text}, это было ${ago} секунд назад. ${lastFreeze.advice}`.trim()
  }
  return diagnose(now, liveStats(now)).text
}

export async function registerPerf(getWin: () => BrowserWindow | null) {
  getOverlay = getWin
  await startIngest()
  ipcMain.handle('perf:get', () => snapshot())
  ipcMain.handle('gamedata:points', () => listPoints())
  ipcMain.handle('gamedata:save', (_e, name: unknown) => savePoint(name))
  ipcMain.handle('gamedata:delete', (_e, id: unknown) => removePoint(id))
  ipcMain.handle('perf:radar', (_e, on: boolean) => {
    radarOn = !!on
    if (!radarOn) zones = []
    return radarOn
  })
  app.on('will-quit', () => {
    perfEnd()
    server?.close()
  })
}