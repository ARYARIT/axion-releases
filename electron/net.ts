import { L } from './mainI18n'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type Report = (message: string, progress: number) => void

export const USER_AGENT = 'Axion/0.1'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class HttpError extends Error {
  status: number
  constructor(status: number, url: string) {
    super(`HTTP ${status}: ${url}`)
    this.status = status
  }
}

export async function request(url: string, init: RequestInit = {}, timeoutMs = 60000, tries = 3): Promise<Response> {
  let last: unknown
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.ok) return res
      const error = new HttpError(res.status, url)
      if (res.status < 500 && res.status !== 429) throw error
      last = error
    } catch (err) {
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err
      last = err
    }
    if (attempt < tries) await sleep(500 * attempt)
  }
  throw last
}

export async function fetchText(url: string): Promise<string> {
  return (await request(url)).text()
}

export async function fetchJson<T>(url: string): Promise<T> {
  return JSON.parse(await fetchText(url)) as T
}

export async function urlExists(url: string): Promise<boolean> {
  try {
    await request(url, { method: 'HEAD' }, 20000, 2)
    return true
  } catch {
    return false
  }
}

export const sha1 = (buf: Buffer) => crypto.createHash('sha1').update(buf).digest('hex')

export async function downloadFile(url: string, dest: string, expectedSha1?: string) {
  if (fs.existsSync(dest)) return
  let last: unknown
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await request(url, {}, 180000, 1)
      const buf = Buffer.from(await res.arrayBuffer())
      if (expectedSha1 && sha1(buf) !== expectedSha1) {
        throw new Error(L('Файл повреждён при загрузке: {0}', { 0: String(url) }))
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const tmp = `${dest}.part`
      fs.writeFileSync(tmp, buf)
      fs.renameSync(tmp, dest)
      return
    } catch (err) {
      last = err
      await sleep(400 * attempt)
    }
  }
  throw last
}

export async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++])
  })
  await Promise.all(workers)
}