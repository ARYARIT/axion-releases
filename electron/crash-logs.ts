import { ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { instanceDir } from './content'
import { L } from './mainI18n'

export type LogKind = 'crash' | 'log'
export type LogFile = { kind: LogKind; name: string; size: number; mtime: number }

const DIRS: Record<LogKind, { dir: string; ext: string }> = {
  crash: { dir: 'crash-reports', ext: '.txt' },
  log: { dir: 'logs', ext: '.log' },
}
const MAX_BYTES = 2 * 1024 * 1024 // большие логи читаем с конца

function listLogs(packId: number): LogFile[] {
  const out: LogFile[] = []
  for (const kind of Object.keys(DIRS) as LogKind[]) {
    const dir = path.join(instanceDir(packId), DIRS[kind].dir)
    if (!fs.existsSync(dir)) continue
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isFile() || !e.name.toLowerCase().endsWith(DIRS[kind].ext)) continue
      try {
        const st = fs.statSync(path.join(dir, e.name))
        out.push({ kind, name: e.name, size: st.size, mtime: st.mtimeMs })
      } catch {
        /* файл исчез: пропускаем */
      }
    }
  }
  // сначала отчёты о вылете, внутри группы самые свежие выше
  return out.sort((a, b) => (a.kind === b.kind ? b.mtime - a.mtime : a.kind === 'crash' ? -1 : 1))
}

function readLogFile(packId: number, kind: LogKind, name: string) {
  if (!DIRS[kind]) throw new Error('Неизвестный тип лога')
  const dir = path.join(instanceDir(packId), DIRS[kind].dir)
  const file = path.join(dir, path.basename(name))
  if (path.dirname(file) !== dir) throw new Error('Неверное имя файла')

  const size = fs.statSync(file).size
  if (size <= MAX_BYTES) return { text: fs.readFileSync(file, 'utf8'), truncated: false }

  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(MAX_BYTES)
    fs.readSync(fd, buf, 0, MAX_BYTES, size - MAX_BYTES)
    return { text: buf.toString('utf8'), truncated: true }
  } finally {
    fs.closeSync(fd)
  }
}

// Адрес твоего сервера диагностики (ai-server/server.mjs). Пример: https://api.твойсайт.ru/diagnose
// Можно переопределить переменной окружения NEXUS_AI_URL.
const AI_URL = process.env.NEXUS_AI_URL || 'https://nexus-ai.nit83270.workers.dev/diagnose'
type DiagnoseInput = { name: string; text: string; problems: { title: string; detail?: string }[] }

async function diagnose(input: DiagnoseInput) {
  if (!AI_URL || AI_URL.includes('example.com')) {
    throw new Error('Адрес сервера диагностики не настроен (AI_URL в electron/crash-logs.ts)')
  }
  const text = String(input?.text ?? '').slice(-20000)
  if (!text.trim()) throw new Error('Лог пустой')

  let res: Response
  try {
    res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: String(input.name ?? '').slice(0, 120),
        text,
        problems: (input.problems ?? []).slice(0, 8).map((p) => ({
          title: String(p.title).slice(0, 200),
          detail: p.detail ? String(p.detail).slice(0, 400) : undefined,
        })),
      }),
      signal: AbortSignal.timeout(60000),
    })
  } catch {
    throw new Error('Не удалось связаться с сервером диагностики')
  }
  if (res.status === 429) throw new Error('Слишком много запросов, попробуй позже')
  if (!res.ok) throw new Error(L('Сервер диагностики: ошибка {status}', { status: res.status }))
  const json = (await res.json()) as { text?: string }
  if (!json.text) throw new Error('Сервер вернул пустой ответ')
  return json.text
}

export function registerCrashLogs() {
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R> | R) =>
    async (_e: unknown, ...a: A) => {
      try {
        return { ok: true as const, data: await fn(...a) }
      } catch (err) {
        console.error('LOGS FAILED:', err)
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    }

  ipcMain.handle('logs:list', wrap(listLogs))
  ipcMain.handle('logs:read', wrap(readLogFile))
  ipcMain.handle('logs:diagnose', wrap(diagnose))
}