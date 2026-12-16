import { app, ipcMain, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import dns from 'node:dns'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { emitQuest, setQuestGame } from './questBus'
import { ovExtra } from './ovSettings'

type Addr = { host: string; port: number }
type GameCtx = { packId: number; mc: string; loader: string; name: string; profileId?: number }
type Ping = {
  online: boolean
  ms: number
  players: number
  max: number
  version: string
  protocol: number
  motd: string
  icon: string
}
type Compat = 'ok' | 'maybe' | 'no'
type Auth = 'online' | 'offline' | 'unknown'
type CatalogItem = Addr & { name: string; tags: string[]; min?: string; max?: string }
type Saved = Addr & { name: string }
type Store = { saved: Saved[]; favs: string[]; recent: string[]; last: GameCtx | null; share: boolean }
type PlayResult = { ok: boolean; error?: string }
type Bound = {
  play: (packId: number, opts: { server: Addr }) => Promise<PlayResult>
  stop: () => boolean
  running: () => number | null
}

const CATALOG: CatalogItem[] = [
  { host: 'mc.hypixel.net', port: 25565, name: 'Hypixel', tags: ['Мини-игры', 'PvP'], min: '1.8', max: '99.0' },
  { host: 'play.hivemc.com', port: 25565, name: 'The Hive', tags: ['Мини-игры'] },
  { host: 'play.cubecraft.net', port: 25565, name: 'CubeCraft', tags: ['Мини-игры'] },
  { host: 'play.wynncraft.com', port: 25565, name: 'Wynncraft', tags: ['RPG'] },
  { host: 'play.pika-network.net', port: 25565, name: 'PikaNetwork', tags: ['Мини-игры', 'Выживание'] },
  { host: 'play.manacube.com', port: 25565, name: 'ManaCube', tags: ['Выживание', 'Мини-игры'] },
  { host: 'donutsmp.net', port: 25565, name: 'DonutSMP', tags: ['Выживание', 'PvP'] },
  { host: '2b2t.org', port: 25565, name: '2b2t', tags: ['Анархия'] },
]

const HOST =
  /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*$/
const PING_TTL = 20_000
const MAX_SAVED = 60
const MAX_FAVS = 120
const MAX_RECENT = 8

const keyOf = (a: Addr) => `${a.host.toLowerCase()}:${a.port}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const within = <T>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))])
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')

export function parseAddress(raw: unknown): Addr | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '')
  if (!s || s.length > 260) return null
  let port = 25565
  const m = /^(.*):(\d{1,5})$/.exec(s)
  if (m) {
    s = m[1]
    port = Number(m[2])
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  const host = s.toLowerCase()
  if (!HOST.test(host)) return null
  return { host, port }
}

const addrFromKey = (key: string) => parseAddress(key)

const storeFile = () => path.join(app.getPath('userData'), 'servers.json')
const protoFile = () => path.join(app.getPath('userData'), 'mc-protocols.json')

let store: Store = { saved: [], favs: [], recent: [], last: null, share: true }
let live: GameCtx | null = null
let bound: Bound | null = null
let getWin: () => BrowserWindow | null = () => null
let protocols: Record<string, number> | null = null
const pingCache = new Map<string, { at: number; ping: Ping }>()
const authCache = new Map<string, { at: number; auth: Auth }>()
const AUTH_TTL = 6 * 3_600_000

function loadStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf-8')) as Partial<Store>
    const saved: Saved[] = []
    for (const s of Array.isArray(raw.saved) ? raw.saved : []) {
      const a = parseAddress(`${s?.host}:${s?.port}`)
      if (a && saved.length < MAX_SAVED) saved.push({ ...a, name: clip(s.name, 60) || a.host })
    }
    const keys = (v: unknown, max: number) =>
      (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && !!addrFromKey(x)).slice(0, max)
    const l = raw.last
    const last =
      l && Number.isInteger(l.packId) && typeof l.mc === 'string' && typeof l.loader === 'string'
        ? { packId: l.packId, mc: l.mc, loader: l.loader, name: clip(l.name, 80), profileId: Number.isInteger(l.profileId) ? l.profileId : undefined }
        : null
    store = {
      saved,
      favs: keys(raw.favs, MAX_FAVS),
      recent: keys(raw.recent, MAX_RECENT),
      last,
      share: raw.share !== false,
    }
  } catch {
    store = { saved: [], favs: [], recent: [], last: null, share: true }
  }
}

function saveStore() {
  try {
    fs.writeFileSync(storeFile(), JSON.stringify(store), 'utf-8')
  } catch (err) {
    console.error('SERVERS SAVE FAILED:', err)
  }
}

async function loadProtocols() {
  try {
    const st = fs.statSync(protoFile())
    if (Date.now() - st.mtimeMs < 7 * 86_400_000) {
      protocols = JSON.parse(fs.readFileSync(protoFile(), 'utf-8'))
      return
    }
  } catch {
    protocols = null
  }
  try {
    const res = await fetch(
      'https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/common/protocolVersions.json',
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const list = (await res.json()) as { minecraftVersion?: string; version?: number }[]
    const map: Record<string, number> = {}
    for (const v of list) {
      if (typeof v.minecraftVersion === 'string' && Number.isInteger(v.version)) map[v.minecraftVersion] = v.version as number
    }
    if (Object.keys(map).length) {
      protocols = map
      fs.writeFileSync(protoFile(), JSON.stringify(map), 'utf-8')
    }
  } catch (err) {
    console.error('PROTOCOLS FAILED:', err)
    if (!protocols) {
      try {
        protocols = JSON.parse(fs.readFileSync(protoFile(), 'utf-8'))
      } catch {
        protocols = null
      }
    }
  }
}

const writeVarInt = (n: number) => {
  const out: number[] = []
  let v = n >>> 0
  do {
    let b = v & 0x7f
    v >>>= 7
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}

function readVarInt(buf: Buffer, off: number): { value: number; size: number } | null {
  let value = 0
  let size = 0
  for (;;) {
    if (off + size >= buf.length || size >= 5) return null
    const b = buf[off + size]
    value |= (b & 0x7f) << (7 * size)
    size++
    if (!(b & 0x80)) return { value, size }
  }
}

const packet = (id: number, body: Buffer) => {
  const inner = Buffer.concat([writeVarInt(id), body])
  return Buffer.concat([writeVarInt(inner.length), inner])
}

const mcString = (s: string) => {
  const b = Buffer.from(s, 'utf8')
  return Buffer.concat([writeVarInt(b.length), b])
}

const u16 = (n: number) => {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(n)
  return b
}

const offline = (): Ping => ({ online: false, ms: 0, players: 0, max: 0, version: '', protocol: 0, motd: '', icon: '' })

function flat(d: unknown): string {
  if (typeof d === 'string') return d
  if (!d || typeof d !== 'object') return ''
  const o = d as { text?: unknown; extra?: unknown[] }
  return (typeof o.text === 'string' ? o.text : '') + (Array.isArray(o.extra) ? o.extra.map(flat).join('') : '')
}

const cleanText = (s: string) => s.replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim().slice(0, 140)

function toPing(j: any, ms: number): Ping {
  const icon =
    typeof j?.favicon === 'string' && j.favicon.startsWith('data:image/png;base64,') && j.favicon.length < 60_000
      ? j.favicon
      : ''
  return {
    online: true,
    ms,
    players: Number.isFinite(j?.players?.online) ? Number(j.players.online) : 0,
    max: Number.isFinite(j?.players?.max) ? Number(j.players.max) : 0,
    version: cleanText(typeof j?.version?.name === 'string' ? j.version.name : ''),
    protocol: Number.isInteger(j?.version?.protocol) ? j.version.protocol : 0,
    motd: cleanText(flat(j?.description)),
    icon,
  }
}

async function resolveTarget(a: Addr): Promise<Addr> {
  if (a.port === 25565 && !net.isIP(a.host)) {
    try {
      const r = await within(dns.promises.resolveSrv(`_minecraft._tcp.${a.host}`), 2000, [])
      if (r.length) return { host: r[0].name, port: r[0].port }
    } catch {
      return a
    }
  }
  return a
}

async function rawPing(a: Addr): Promise<Ping> {
  const target = await resolveTarget(a)
  return new Promise((resolve) => {
    const t0 = Date.now()
    let done = false
    let buf = Buffer.alloc(0)
    const sock = net.createConnection({ host: target.host, port: target.port })
    const finish = (p: Ping) => {
      if (done) return
      done = true
      sock.destroy()
      resolve(p)
    }
    sock.setTimeout(4500, () => finish(offline()))
    sock.on('error', () => finish(offline()))
    sock.on('connect', () => {
      const hs = Buffer.concat([writeVarInt(765), mcString(a.host), u16(a.port), writeVarInt(1)])
      sock.write(Buffer.concat([packet(0, hs), packet(0, Buffer.alloc(0))]))
    })
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      if (buf.length > 2_000_000) return finish(offline())
      const len = readVarInt(buf, 0)
      if (!len || buf.length < len.size + len.value) return
      const id = readVarInt(buf, len.size)
      if (!id || id.value !== 0) return finish(offline())
      const sl = readVarInt(buf, len.size + id.size)
      if (!sl) return finish(offline())
      const start = len.size + id.size + sl.size
      if (sl.value < 0 || buf.length < start + sl.value) return finish(offline())
      try {
        finish(toPing(JSON.parse(buf.toString('utf8', start, start + sl.value)), Date.now() - t0))
      } catch {
        finish(offline())
      }
    })
  })
}

function loginStart(protocol: number): Buffer {
  const name = mcString('AxionCheck')
  if (protocol >= 764) return Buffer.concat([name, Buffer.alloc(16)])
  if (protocol >= 761) return Buffer.concat([name, Buffer.from([0])])
  if (protocol === 760) return Buffer.concat([name, Buffer.from([0, 0])])
  if (protocol === 759) return Buffer.concat([name, Buffer.from([0])])
  return name
}

async function rawAuth(a: Addr, protocol: number): Promise<Auth> {
  const target = await resolveTarget(a)
  return new Promise((resolve) => {
    let done = false
    let buf = Buffer.alloc(0)
    const sock = net.createConnection({ host: target.host, port: target.port })
    const finish = (v: Auth) => {
      if (done) return
      done = true
      sock.destroy()
      resolve(v)
    }
    sock.setTimeout(4500, () => finish('unknown'))
    sock.on('error', () => finish('unknown'))
    sock.on('connect', () => {
      const hs = Buffer.concat([writeVarInt(protocol), mcString(a.host), u16(a.port), writeVarInt(2)])
      sock.write(Buffer.concat([packet(0, hs), packet(0, loginStart(protocol))]))
    })
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      const len = readVarInt(buf, 0)
      if (!len || buf.length < len.size + len.value) return
      const id = readVarInt(buf, len.size)
      if (!id) return finish('unknown')
      if (id.value === 1) return finish('online')
      if (id.value === 2 || id.value === 3) return finish('offline')
      finish('unknown')
    })
  })
}

async function authCached(a: Addr, ping: Ping): Promise<Auth> {
  if (!ovExtra().authCheck) return 'unknown'
  if (!ping.online || !ping.protocol) return 'unknown'
  const k = keyOf(a)
  const hit = authCache.get(k)
  if (hit && Date.now() - hit.at < AUTH_TTL) return hit.auth
  const auth = await within<Auth>(rawAuth(a, ping.protocol), 7000, 'unknown')
  authCache.set(k, { at: Date.now(), auth })
  if (authCache.size > 200) authCache.delete(authCache.keys().next().value as string)
  return auth
}

async function pingCached(a: Addr): Promise<Ping> {
  const k = keyOf(a)
  const hit = pingCache.get(k)
  if (hit && Date.now() - hit.at < PING_TTL) return hit.ping
  const ping = await within(rawPing(a), 7000, offline())
  pingCache.set(k, { at: Date.now(), ping })
  if (pingCache.size > 200) pingCache.delete(pingCache.keys().next().value as string)
  return ping
}

const vnum = (v: string) => {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(v)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
}
const vcmp = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

function compatOf(range: { min?: string; max?: string }, p: Ping | undefined, mc: string | null): Compat {
  const cur = mc ? vnum(mc) : null
  if (!mc || !cur) return 'maybe'
  if (p && p.online) {
    if (protocols && protocols[mc] && p.protocol === protocols[mc]) return 'ok'
    const r = /(\d+\.\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+\.\d+(?:\.\d+)?)/i.exec(p.version)
    if (r) {
      const a = vnum(r[1])
      const b = vnum(r[2])
      if (a && b && vcmp(cur, a) >= 0 && vcmp(cur, b) <= 0) return 'ok'
    }
    const seen = p.version.match(/\d+\.\d+(?:\.\d+)?/g)
    if (seen && seen.includes(mc)) return 'ok'
  }
  if (range.min && range.max) {
    const a = vnum(range.min)
    const b = vnum(range.max)
    if (a && b) return vcmp(cur, a) >= 0 && vcmp(cur, b) <= 0 ? 'ok' : 'no'
  }
  return 'maybe'
}

type Entry = Addr & { key: string; name: string; tags: string[]; kind: 'catalog' | 'saved' | 'recent'; fav: boolean; min?: string; max?: string }

function entries(): Entry[] {
  const favs = new Set(store.favs)
  const out: Entry[] = []
  const seen = new Set<string>()
  for (const c of CATALOG) {
    const key = keyOf(c)
    seen.add(key)
    out.push({ ...c, key, kind: 'catalog', fav: favs.has(key) })
  }
  for (const s of store.saved) {
    const key = keyOf(s)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ ...s, key, tags: [], kind: 'saved', fav: favs.has(key) })
  }
  return out
}

function entryByKey(key: string): Entry | null {
  const known = entries().find((e) => e.key === key)
  if (known) return known
  const a = addrFromKey(key)
  return a ? { ...a, key: keyOf(a), name: a.host, tags: [], kind: 'recent', fav: store.favs.includes(keyOf(a)) } : null
}

function ctxView() {
  if (live) return { ...live, running: true }
  if (store.last) return { ...store.last, running: false }
  return null
}

async function pingMany(list: Entry[], mc: string | null) {
  const out: Record<string, { ping: Ping; compat: Compat; auth: Auth }> = {}
  let i = 0
  const worker = async () => {
    while (i < list.length) {
      const e = list[i++]
      const ping = await pingCached(e)
      out[e.key] = { ping, compat: compatOf(e, ping, mc), auth: authCache.get(e.key)?.auth ?? 'unknown' }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker))
  return out
}

type Cur = Addr & { since: number }
let cur: Cur | null = null
let gamePid = 0
let watch: ReturnType<typeof setInterval> | null = null
let misses = 0

function emit() {
  const w = getWin()
  if (!w || w.isDestroyed()) return
  w.webContents.send('game:server', cur && store.share ? { host: cur.host, port: cur.port } : null)
}

function hasRemoteConnection(pid: number): Promise<boolean | null> {
  return new Promise((resolve) => {
    const remoteOk = (addr: string) => {
      const m = /^(.*):(\d+)$/.exec(addr)
      if (!m) return false
      const host = m[1]
      const port = Number(m[2])
      if (port === 0 || port === 80 || port === 443) return false
      return !(host.startsWith('127.') || host === '[::1]' || host === '::1' || host === '0.0.0.0' || host === '[::]' || host === '*')
    }
    if (process.platform === 'win32') {
      execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true, timeout: 8000, maxBuffer: 8_000_000 }, (err, out) => {
        if (err) return resolve(null)
        for (const line of String(out).split(/\r?\n/)) {
          const t = line.trim().split(/\s+/)
          if (t[0] !== 'TCP' || t.length < 5) continue
          if (Number(t[t.length - 1]) === pid && remoteOk(t[2])) return resolve(true)
        }
        resolve(false)
      })
    } else {
      execFile('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-Fn'], { timeout: 8000, maxBuffer: 4_000_000 }, (err, out) => {
        if (err && !String(out)) return resolve(null)
        for (const line of String(out).split(/\r?\n/)) {
          if (!line.startsWith('n')) continue
          const arrow = line.indexOf('->')
          if (arrow >= 0 && remoteOk(line.slice(arrow + 2))) return resolve(true)
        }
        resolve(false)
      })
    }
  })
}

function stopWatch() {
  if (watch) clearInterval(watch)
  watch = null
}

function startWatch() {
  if (watch || !gamePid) return
  watch = setInterval(async () => {
    if (!cur) return stopWatch()
    const alive = await hasRemoteConnection(gamePid)
    if (alive === null) return
    misses = alive ? 0 : misses + 1
    if (misses >= 2) {
      cur = null
      misses = 0
      stopWatch()
      emit()
    }
  }, 8000)
}

export function observeGameOutput(text: string) {
  const all = [...text.matchAll(/Connecting to ([A-Za-z0-9_.-]+), (\d{1,5})/g)]
  const m = all[all.length - 1]
  if (!m) return
  const a = parseAddress(`${m[1]}:${m[2]}`)
  if (!a) return
  cur = { ...a, since: Date.now() }
  misses = 0
  startWatch()
  emit()
}

export function noteServerGame(g: GameCtx | null, pid = 0, joined: Addr | null = null) {
  live = g
  gamePid = pid
  if (g) {
    store.last = { ...g, name: clip(g.name, 80) }
    setQuestGame(g)
    saveStore()
  }
  stopWatch()
  misses = 0
  cur = joined ? { ...joined, since: Date.now() } : null
  if (cur) startWatch()
  emit()
}

export function liveGame() {
  return live
}

export function bindServerLauncher(b: Bound) {
  bound = b
}

function pushRecent(a: Addr) {
  const k = keyOf(a)
  store.recent = [k, ...store.recent.filter((x) => x !== k)].slice(0, MAX_RECENT)
  saveStore()
}

async function join(a: Addr, force: boolean, friend: boolean) {
  if (!bound) return { ok: false, error: 'Лаунчер ещё не готов' }
  const running = bound.running()
  let packId: number
  if (running !== null) {
    if (!force) {
      return { ok: false, needStop: true, game: live?.name ?? '', error: 'Игра уже запущена' }
    }
    bound.stop()
    const t0 = Date.now()
    while (bound.running() !== null && Date.now() - t0 < 20_000) await sleep(250)
    if (bound.running() !== null) return { ok: false, error: 'Игра не закрылась вовремя' }
    packId = running
  } else if (store.last) {
    packId = store.last.packId
  } else {
    return { ok: false, error: 'Сначала запусти любую сборку, чтобы я знал версию' }
  }
  pushRecent(a)
  const r = await bound.play(packId, { server: a })
  if (r.ok) {
    void emitQuest('server_join', 1)
    if (friend) void emitQuest('friend_server_join', 1)
    return { ok: true }
  }
  return { ok: false, error: r.error || 'Не удалось запустить игру' }
}

export function registerServers(win: () => BrowserWindow | null) {
  getWin = win
  loadStore()
  if (store.last) setQuestGame(store.last)
  void loadProtocols()

  ipcMain.handle('ovsv', async (_e, kind: string, p: any) => {
    try {
      switch (kind) {
        case 'state': {
          const list = entries()
          const recent = store.recent.map(entryByKey).filter((e): e is Entry => !!e)
          return {
            ok: true,
            ctx: ctxView(),
            entries: list,
            recent,
            current: cur ? { host: cur.host, port: cur.port, since: cur.since } : null,
            share: store.share,
          }
        }
        case 'pings': {
          const keys: string[] = (Array.isArray(p?.keys) ? p.keys : []).filter((k: unknown) => typeof k === 'string').slice(0, 40)
          const list = keys.map(entryByKey).filter((e): e is Entry => !!e)
          const mc = ctxView()?.mc ?? null
          return { ok: true, pings: await pingMany(list, mc) }
        }
        case 'auth': {
          const e = entryByKey(clip(p?.key, 270))
          if (!e) return { ok: false, error: 'Неверный сервер' }
          const ping = await pingCached(e)
          return { ok: true, auth: await authCached(e, ping) }
        }
        case 'probe': {
          const a = parseAddress(p?.address)
          if (!a) return { ok: false, error: 'Неверный адрес' }
          const key = keyOf(a)
          const known = entries().find((e) => e.key === key) ?? null
          const ping = await pingCached(a)
          return {
            ok: true,
            host: a.host,
            port: a.port,
            key,
            ping,
            compat: compatOf(known ?? {}, ping, ctxView()?.mc ?? null),
            auth: authCache.get(key)?.auth ?? 'unknown',
            known: known ? known.kind : null,
            name: known ? known.name : a.host,
          }
        }
        case 'add': {
          const a = parseAddress(p?.address)
          if (!a) return { ok: false, error: 'Неверный адрес' }
          const key = keyOf(a)
          if (entries().some((e) => e.key === key)) return { ok: false, error: 'Сервер уже в списке' }
          if (store.saved.length >= MAX_SAVED) return { ok: false, error: 'Слишком много сохранённых серверов' }
          store.saved.push({ ...a, name: clip(p?.name, 60) || a.host })
          saveStore()
          void emitQuest('server_add', 1)
          return { ok: true, key }
        }
        case 'remove': {
          const key = clip(p?.key, 270)
          const before = store.saved.length
          store.saved = store.saved.filter((s) => keyOf(s) !== key)
          if (store.saved.length === before) return { ok: false, error: 'Этот сервер нельзя удалить' }
          store.favs = store.favs.filter((k) => k !== key)
          store.recent = store.recent.filter((k) => k !== key)
          saveStore()
          return { ok: true }
        }
        case 'fav': {
          const key = clip(p?.key, 270)
          const e = entryByKey(key)
          if (!e) return { ok: false, error: 'Неверный сервер' }
          const has = store.favs.includes(e.key)
          if (p?.on && !has) {
            if (store.favs.length >= MAX_FAVS) return { ok: false, error: 'Слишком много избранных' }
            store.favs.push(e.key)
            void emitQuest('server_fav', 1)
          } else if (!p?.on && has) {
            store.favs = store.favs.filter((k) => k !== e.key)
          }
          saveStore()
          return { ok: true }
        }
        case 'share':
          store.share = !!p?.on
          saveStore()
          emit()
          return { ok: true }
        case 'join': {
          const a = parseAddress(p?.address)
          if (!a) return { ok: false, error: 'Неверный адрес сервера' }
          return await join(a, !!p?.force, !!p?.friend)
        }
        default:
          return { ok: false, error: 'Неизвестный запрос' }
      }
    } catch (err) {
      console.error('SERVERS FAILED:', kind, err)
      return { ok: false, error: 'Внутренняя ошибка' }
    }
  })
}