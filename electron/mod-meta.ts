import fs from 'node:fs'
import zlib from 'node:zlib'
import { nativeImage } from 'electron'

// ---------- Минимальный читатель zip/jar: читает только оглавление и нужные файлы ----------
type Source = { size: number; read: (pos: number, len: number) => Buffer }
type Entry = { method: number; csize: number; offset: number }

const MAX_ENTRY = 8 * 1024 * 1024

class Zip {
  private entries = new Map<string, Entry>()
  private src: Source

  constructor(src: Source) {
    this.src = src
    const tailLen = Math.min(src.size, 65557)
    const tail = src.read(src.size - tailLen, tailLen)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) throw new Error('not a zip')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOffset = tail.readUInt32LE(eocd + 16)
    const cd = src.read(cdOffset, cdSize)
    let p = 0
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break
      const method = cd.readUInt16LE(p + 10)
      const csize = cd.readUInt32LE(p + 20)
      const nlen = cd.readUInt16LE(p + 28)
      const elen = cd.readUInt16LE(p + 30)
      const clen = cd.readUInt16LE(p + 32)
      const offset = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nlen)
      this.entries.set(name, { method, csize, offset })
      p += 46 + nlen + elen + clen
    }
  }

  has(name: string) {
    return this.entries.has(name)
  }

  names() {
    return [...this.entries.keys()]
  }

  read(name: string): Buffer | null {
    const e = this.entries.get(name)
    if (!e || e.csize > MAX_ENTRY) return null
    try {
      const head = this.src.read(e.offset, 30)
      const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      const data = this.src.read(start, e.csize)
      return e.method === 0 ? data : zlib.inflateRawSync(data)
    } catch {
      return null
    }
  }

  text(name: string): string | null {
    const b = this.read(name)
    return b ? b.toString('utf8').replace(/^\uFEFF/, '') : null
  }

  json(name: string): any {
    const t = this.text(name)
    if (!t) return null
    try {
      return JSON.parse(t)
    } catch {
      return null
    }
  }
}

function withZip<T>(file: string, fn: (zip: Zip) => T): T | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const open = fd
    const size = fs.fstatSync(open).size
    const zip = new Zip({
      size,
      read: (pos, len) => {
        const buf = Buffer.alloc(len)
        fs.readSync(open, buf, 0, len, pos)
        return buf
      },
    })
    return fn(zip)
  } catch {
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

function bufferZip(buf: Buffer): Zip | null {
  try {
    return new Zip({ size: buf.length, read: (pos, len) => buf.subarray(pos, pos + len) })
  } catch {
    return null
  }
}

// ---------- Иконки ----------
function toIcon(buf: Buffer | null): string | null {
  if (!buf || buf.length > 4_000_000) return null
  try {
    const img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) return null
    return img.resize({ width: 64, height: 64, quality: 'good' }).toDataURL()
  } catch {
    return null
  }
}

const iconFrom = (zip: Zip, p: unknown) =>
  typeof p === 'string' && p ? toIcon(zip.read(p.replace(/^\/+/, ''))) : null

function pickFabricIcon(v: unknown): string | null {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') {
    const list = Object.entries(v as Record<string, unknown>)
      .map(([k, p]) => [Number(k), p] as const)
      .filter(([, p]) => typeof p === 'string')
      .sort((a, b) => b[0] - a[0])
    return (list[0]?.[1] as string | undefined) ?? null
  }
  return null
}

// ---------- Метаданные мода ----------
export type ModMeta = {
  id: string | null
  provides: string[]
  name: string | null
  version: string | null
  icon: string | null
  requires: string[]
}

const EMPTY: ModMeta = { id: null, provides: [], name: null, version: null, icon: null, requires: [] }

// то, что даёт сама игра или загрузчик, а не отдельный мод
const IGNORED = new Set([
  'minecraft',
  'java',
  'forge',
  'neoforge',
  'fml',
  'javafml',
  'lowcodefml',
  'mcp',
  'fabricloader',
  'fabric-loader',
  'fabric_loader',
  'quilt_loader',
  'quilt-loader',
])

const clean = (ids: unknown[], self: string[]) => [
  ...new Set(
    ids
      .filter((x): x is string => typeof x === 'string' && x.length > 0)
      .map((x) => x.trim())
      .filter((x) => !IGNORED.has(x.toLowerCase()) && !self.includes(x)),
  ),
]

function manifestVersion(zip: Zip): string | null {
  const m = zip.text('META-INF/MANIFEST.MF')?.match(/^Implementation-Version:\s*(.+?)\s*$/m)
  return m ? m[1] : null
}

function fromFabric(zip: Zip, j: any): ModMeta {
  const id = typeof j.id === 'string' ? j.id : null
  const provides: string[] = Array.isArray(j.provides) ? j.provides.filter((s: unknown) => typeof s === 'string') : []

  // вложенные модули (например, Fabric API состоит из десятков jar внутри jar)
  const nested: unknown[] = Array.isArray(j.jars) ? j.jars.slice(0, 120) : []
  for (const n of nested) {
    const f = (n as { file?: unknown } | null)?.file
    if (typeof f !== 'string') continue
    const inner = bufferZip(zip.read(f) ?? Buffer.alloc(0))
    const ij = inner?.json('fabric.mod.json')
    if (ij?.id) provides.push(String(ij.id), ...(Array.isArray(ij.provides) ? ij.provides : []))
  }

  const depends = j.depends && typeof j.depends === 'object' ? Object.keys(j.depends) : []
  return {
    id,
    provides: clean(provides, id ? [id] : []),
    name: typeof j.name === 'string' ? j.name : id,
    version: typeof j.version === 'string' ? j.version : null,
    icon: iconFrom(zip, pickFabricIcon(j.icon)),
    requires: clean(depends, [id ?? '', ...provides]),
  }
}

function fromQuilt(zip: Zip, j: any): ModMeta {
  const ql = j.quilt_loader ?? {}
  const id = typeof ql.id === 'string' ? ql.id : null
  const provides: string[] = Array.isArray(ql.provides)
    ? ql.provides.map((p: any) => (typeof p === 'string' ? p : p?.id))
    : []
  const depends: unknown[] = Array.isArray(ql.depends)
    ? ql.depends
        .filter((d: any) => !(d && typeof d === 'object' && d.optional))
        .map((d: any) => (typeof d === 'string' ? d : d?.id))
    : []
  return {
    id,
    provides: clean(provides, id ? [id] : []),
    name: typeof ql.metadata?.name === 'string' ? ql.metadata.name : id,
    version: typeof ql.version === 'string' ? ql.version : null,
    icon: iconFrom(zip, pickFabricIcon(ql.metadata?.icon)),
    requires: clean(depends, [id ?? '', ...provides]),
  }
}

type TomlProps = Record<string, string | boolean>

function tomlValue(raw: string): string | boolean {
  const v = raw.trim()
  if (v.startsWith('"')) return v.match(/^"((?:[^"\\]|\\.)*)"/)?.[1] ?? v
  if (v.startsWith("'")) return v.match(/^'([^']*)'/)?.[1] ?? v
  if (/^true\b/.test(v)) return true
  if (/^false\b/.test(v)) return false
  return v.replace(/\s*#.*$/, '')
}

function parseModsToml(text: string) {
  const mods: TomlProps[] = []
  const deps: { owner: string; props: TomlProps }[] = []
  let cur: TomlProps | null = null
  let multi: string | null = null

  for (const raw of text.split(/\r?\n/)) {
    if (multi) {
      if (raw.includes(multi)) multi = null
      continue
    }
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue

    if (/^\[\[\s*mods\s*\]\]/.test(line)) {
      cur = {}
      mods.push(cur)
      continue
    }
    const d = line.match(/^\[\[\s*dependencies\.(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\s*\]\]/)
    if (d) {
      cur = {}
      deps.push({ owner: d[1] ?? d[2] ?? d[3], props: cur })
      continue
    }
    if (line.startsWith('[')) {
      cur = null
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/)
    if (!kv) continue
    const value = kv[2].trim()
    const open = value.startsWith("'''") ? "'''" : value.startsWith('"""') ? '"""' : null
    if (open) {
      if (value.indexOf(open, 3) < 0) multi = open
      continue
    }
    if (cur) cur[kv[1]] = tomlValue(value)
  }
  return { mods, deps }
}

function fromToml(zip: Zip, text: string): ModMeta | null {
  const { mods, deps } = parseModsToml(text)
  const ids = mods.map((m) => String(m.modId ?? '')).filter(Boolean)
  if (!ids.length) return null
  const first = mods[0]
  const required = deps
    .filter((d) => ids.includes(d.owner))
    .filter((d) => d.props.mandatory === true || String(d.props.type ?? '').toLowerCase() === 'required')
    .map((d) => d.props.modId)

  let version = typeof first.version === 'string' ? first.version : null
  if (!version || version.startsWith('${')) version = manifestVersion(zip)

  return {
    id: ids[0],
    provides: clean(ids.slice(1), [ids[0]]),
    name: typeof first.displayName === 'string' ? first.displayName : ids[0],
    version,
    icon: iconFrom(zip, first.logoFile),
    requires: clean(required, ids),
  }
}

function fromMcmod(zip: Zip, raw: any): ModMeta | null {
  const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.modList) ? raw.modList : []
  const m = list[0]
  if (!m?.modid) return null
  const req: unknown[] = Array.isArray(m.requiredMods) ? m.requiredMods : []
  const ids = req.map((s) => (typeof s === 'string' ? s.split(/[@;]/)[0].trim() : ''))
  return {
    id: String(m.modid),
    provides: [],
    name: typeof m.name === 'string' ? m.name : String(m.modid),
    version: typeof m.version === 'string' ? m.version : null,
    icon: iconFrom(zip, m.logoFile),
    requires: clean(ids, [String(m.modid)]),
  }
}

function parseMod(zip: Zip): ModMeta {
  try {
    const fabric = zip.json('fabric.mod.json')
    if (fabric) return fromFabric(zip, fabric)
    const quilt = zip.json('quilt.mod.json')
    if (quilt) return fromQuilt(zip, quilt)
    for (const f of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
      const t = zip.text(f)
      const meta = t ? fromToml(zip, t) : null
      if (meta) return meta
    }
    const mc = zip.json('mcmod.info')
    const old = mc ? fromMcmod(zip, mc) : null
    if (old) return old
  } catch (err) {
    console.error('MOD META FAILED:', err)
  }
  return EMPTY
}

const modCache = new Map<string, ModMeta>()
const iconCache = new Map<string, string | null>()

function stamp(file: string) {
  const st = fs.statSync(file)
  return `${file}|${st.mtimeMs}|${st.size}`
}

export function readModMeta(file: string): ModMeta {
  try {
    const key = stamp(file)
    const hit = modCache.get(key)
    if (hit) return hit
    const meta = withZip(file, parseMod) ?? EMPTY
    modCache.set(key, meta)
    return meta
  } catch {
    return EMPTY
  }
}

// иконка ресурспака или шейдера: pack.png в корне архива
export function readPackIcon(file: string): string | null {
  try {
    const key = stamp(file)
    if (iconCache.has(key)) return iconCache.get(key) ?? null
    const icon = withZip(file, (zip) => toIcon(zip.read('pack.png'))) ?? null
    iconCache.set(key, icon)
    return icon
  } catch {
    return null
  }
}