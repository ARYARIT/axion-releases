import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

export function extractZip(file: string, dest: string) {
  const buf = fs.readFileSync(file)

  let eocd = -1
  const stop = Math.max(0, buf.length - 22 - 65535)
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Это не zip-архив')

  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || p === 0xffffffff) throw new Error('Архивы zip64 не поддерживаются')

  const root = path.resolve(dest)
  fs.mkdirSync(root, { recursive: true })

  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Архив повреждён')

    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen).replace(/\\/g, '/')
    p += 46 + nameLen + extraLen + commentLen

    if (flags & 1) throw new Error('Архив защищён паролем')
    if (csize === 0xffffffff || local === 0xffffffff) throw new Error('Архивы zip64 не поддерживаются')

    const target = path.resolve(root, name)
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error('В архиве небезопасный путь')
    }

    if (name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true })
      continue
    }

    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('Архив повреждён')
    const lNameLen = buf.readUInt16LE(local + 26)
    const lExtraLen = buf.readUInt16LE(local + 28)
    const start = local + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(start, start + csize)

    let data: Buffer
    if (method === 0) data = raw
    else if (method === 8) data = zlib.inflateRawSync(raw)
    else throw new Error('Неподдерживаемый способ сжатия в архиве')

    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, data)
  }
}