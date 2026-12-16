import { L } from './mainI18n'
import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getPerfVerdictText } from './perf'

// Голосовой ассистент оверлея (electron/assistant.ts).
// Страница оверлея пишет звук и озвучивает ответ, а сюда приходят только два запроса к Cloudflare Worker:
//   POST {url}/transcribe  (тело: WAV 16 кГц)           -> { text }
//   POST {url}/chat        (JSON: question, history, context) -> { answer }
// Запросы идут из главного процесса, поэтому CORS не нужен, а адрес и токен не видны странице игры.

export type AssistantContext = { name?: string; mc?: string; loader?: string; mods?: string[] }

type Cfg = { url: string; token: string; pttKey: string }

export const DEFAULT_PTT_KEY = 'F8'

// Адрес и токен Worker по умолчанию: ассистент работает сразу, без настройки.
// Значения из окна настроек ассистента важнее этих. Токен в приложении не секрет: его можно достать из сборки.
const DEFAULT_URL = 'https://nexus-assistant.nit83270.workers.dev'

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m) continue
    let v = m[2]
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1)
    else v = v.replace(/\s+#.*$/, '')
    out[m[1]] = v
  }
  return out
}

function readEnv(name: string): string {
  const direct = process.env[name]
  if (direct && direct.trim()) return direct.trim()
  const dirs = [process.cwd(), app.getAppPath(), path.dirname(app.getPath('exe')), process.resourcesPath || '']
  for (const dir of dirs) {
    if (!dir) continue
    try {
      const v = parseEnv(fs.readFileSync(path.join(dir, '.env'), 'utf-8'))[name]
      if (v) return v
    } catch {}
  }
  return ''
}

const cfgFile = () => path.join(app.getPath('userData'), 'assistant.json')

let cfg: Cfg = { url: DEFAULT_URL, token: '', pttKey: DEFAULT_PTT_KEY }
let context: AssistantContext = {}
let getWin: () => BrowserWindow | null = () => null
// страница просит глобальную клавишу «удержания» только когда этот способ включён в настройках ассистента
let pttWanted = false

function loadCfg() {
  try {
    const raw = JSON.parse(fs.readFileSync(cfgFile(), 'utf-8')) as Partial<Cfg>
    if (typeof raw.pttKey === 'string' && raw.pttKey.trim()) cfg.pttKey = raw.pttKey.trim()
  } catch {
    /* файла ещё нет */
  }
}

function saveCfg() {
  try {
    fs.writeFileSync(cfgFile(), JSON.stringify({ pttKey: cfg.pttKey }), 'utf-8')
  } catch (err) {
    console.error('ASSISTANT SAVE FAILED:', err)
  }
}

const isLang = (l: unknown): l is string => l === 'ru' || l === 'en' || l === 'uk'

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')

// Контекст сборки. Его выставляет лаунчер: при запуске игры вызывает setAssistantContext({ name, mc, loader, mods })
export function setAssistantContext(c: AssistantContext | null) {
  if (!c) {
    context = {}
    return
  }
  context = {
    name: clip(c.name, 80),
    mc: clip(c.mc, 20),
    loader: clip(c.loader, 20),
    mods: Array.isArray(c.mods) ? c.mods.map((m) => clip(m, 60)).filter(Boolean).slice(0, 250) : [],
  }
}

// ---------- Клавиша «удерживай и говори» ----------
// Electron не видит отпускание клавиши у чужого окна (игры), поэтому для настоящего удержания нужен глобальный хук
// uiohook-napi. Если пакета нет, работает запасной вариант: нажал — запись пошла, нажал ещё раз — отправилась.
type Hook = { uIOhook: any; UiohookKey: Record<string, number> }
let hook: Hook | null = null
let hookTried = false
let keyIsDown = false
let toggleOn = false
let registeredAccel = ''

function sendPtt(down: boolean) {
  const w = getWin()
  if (w && !w.isDestroyed()) w.webContents.send('assistant:ptt', down)
}

async function loadHook(): Promise<Hook | null> {
  if (hook || hookTried) return hook
  hookTried = true
  try {
    const name = 'uiohook-napi' // имя в переменной: сборка не падает, если пакет не установлен
    const m: any = await import(/* @vite-ignore */ name)
    const mod = m.uIOhook ? m : m.default
    const h: Hook = { uIOhook: mod.uIOhook, UiohookKey: mod.UiohookKey }
    h.uIOhook.on('keydown', (e: any) => {
      if (!pttWanted || keyIsDown || e.keycode !== h.UiohookKey[cfg.pttKey]) return
      keyIsDown = true
      sendPtt(true)
    })
    h.uIOhook.on('keyup', (e: any) => {
      if (!keyIsDown || e.keycode !== h.UiohookKey[cfg.pttKey]) return
      keyIsDown = false
      sendPtt(false)
    })
    h.uIOhook.start()
    hook = h
  } catch (err) {
    console.error('ASSISTANT HOOK UNAVAILABLE (запись по нажатию вместо удержания):', (err as Error).message)
  }
  return hook
}

function unregisterToggle() {
  if (registeredAccel) {
    globalShortcut.unregister(registeredAccel)
    registeredAccel = ''
  }
  toggleOn = false
}

async function applyPtt() {
  unregisterToggle()
  keyIsDown = false
  if (!pttWanted) return
  if (await loadHook()) return
  try {
    if (globalShortcut.register(cfg.pttKey, () => {
      toggleOn = !toggleOn
      sendPtt(toggleOn)
    })) registeredAccel = cfg.pttKey
  } catch {
    /* сочетание занято или не подходит */
  }
}

// ---------- Запросы к Worker ----------
type Ok<T> = ({ ok: true } & T) | { ok: false; error: string }

const base = () => cfg.url.replace(/\/+$/, '')
const headers = (extra: Record<string, string> = {}) => ({ ...(cfg.token ? { 'x-app-token': cfg.token } : {}), ...extra })

async function call<T>(route: string, init: RequestInit, timeoutMs: number): Promise<Ok<{ data: T }>> {
  if (!cfg.url) return { ok: false, error: 'Не указан адрес Worker (настройки ассистента, шестерёнка)' }
  try {
    const res = await fetch(base() + route, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200)
      return { ok: false, error: L('Worker ответил {0}{1}', { 0: String(res.status), 1: String(body ? ': ' + body : '') }) }
    }
    return { ok: true, data: (await res.json()) as T }
  } catch (err) {
    const e = err as Error
    return { ok: false, error: e.name === 'TimeoutError' ? 'Worker не ответил вовремя' : 'Нет связи с Worker: ' + e.message }
  }
}

export function registerAssistant(getOverlayWin: () => BrowserWindow | null) {
  getWin = getOverlayWin
  cfg.token = readEnv('ASSISTANT_TOKEN')
  loadCfg()

  ipcMain.handle('assistant:get', () => ({
    url: cfg.url,
    hasToken: !!cfg.token,
    pttKey: cfg.pttKey,
    defaultKey: DEFAULT_PTT_KEY,
    hold: !!hook, // true: настоящее удержание; false: запасное «нажал — нажал»
    context: { name: context.name ?? '', mc: context.mc ?? '', loader: context.loader ?? '', mods: context.mods?.length ?? 0 },
  }))

  ipcMain.handle('assistant:set-context', (_e, c: AssistantContext | null) => setAssistantContext(c))

  // страница включает или выключает глобальную клавишу
  ipcMain.handle('assistant:ptt-enable', async (_e, on: boolean) => {
    pttWanted = !!on
    await applyPtt()
    return { hold: !!hook }
  })

  ipcMain.handle('assistant:set-key', async (_e, key: string) => {
    const k = clip(key, 20)
    if (!k) return { ok: false, error: 'Пустая клавиша' }
    const h = await loadHook()
    if (h && h.UiohookKey[k] === undefined) return { ok: false, error: 'Эту клавишу ассистент не поддерживает, выбери другую' }
    cfg.pttKey = k
    saveCfg()
    await applyPtt()
    return { ok: true, key: k }
  })

  ipcMain.handle('assistant:transcribe', async (_e, audio: ArrayBuffer | Uint8Array, lang?: unknown) => {
    const body = Buffer.from(new Uint8Array(audio as ArrayBuffer))
    if (body.length < 1000) return { ok: false, error: 'Слишком короткая запись' }
    const r = await call<{ text?: string }>(
      '/transcribe',
      { method: 'POST', headers: headers({ 'content-type': 'audio/wav', ...(isLang(lang) ? { 'x-lang': lang } : {}) }), body },
      30000,
    )
    if (!r.ok) return r
    return { ok: true, text: clip(r.data.text, 1000) }
  })

  ipcMain.handle('assistant:ask', async (_e, p: { question?: unknown; history?: unknown; lang?: unknown }) => {
    const question = clip(p?.question, 1000)
    if (!question) return { ok: false, error: 'Пустой вопрос' }
    const history = Array.isArray(p?.history)
      ? (p.history as { role?: unknown; content?: unknown }[])
          .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .slice(-10)
          .map((m) => ({ role: m.role as string, content: clip(m.content, 800) }))
      : []
    const r = await call<{ answer?: string }>(
      '/chat',
      {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ question, history, context: { ...context, perf: getPerfVerdictText() ?? undefined }, lang: isLang(p?.lang) ? p.lang : '' }),
      },
      45000,
    )
    if (!r.ok) return r
    const answer = clip(r.data.answer, 2000)
    return answer ? { ok: true, answer } : { ok: false, error: 'Пустой ответ от ИИ' }
  })

  ipcMain.handle('assistant:speak', async (_e, p: { text?: unknown; voice?: unknown }) => {
    const text = clip(p?.text, 1500)
    if (!text) return { ok: false, error: 'Пустой текст' }
    const voice =
      typeof p?.voice === 'string' && /^[a-z]{2}-[A-Z]{2}-\w+Neural$/.test(p.voice) ? p.voice : 'ru-RU-SvetlanaNeural'
    try {
      const name = 'msedge-tts'
      const raw: any = await import(/* @vite-ignore */ name)
      const m = raw.MsEdgeTTS ? raw : raw.default
      const tts = new m.MsEdgeTTS()
      await tts.setMetadata(voice, m.OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
      const res = tts.toStream(text)
      const stream = res.audioStream ?? res
      const chunks: Buffer[] = []
      await Promise.race([
        new Promise<void>((resolve, reject) => {
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => resolve())
          stream.on('close', () => resolve())
          stream.on('error', reject)
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Нейроголос не ответил вовремя')), 20000)),
      ])
      try {
        tts.close?.()
      } catch {}
      const audio = Buffer.concat(chunks)
      return audio.length > 1000 ? { ok: true, audio } : { ok: false, error: 'Пустое аудио' }
    } catch (err) {
      console.error('ASSISTANT TTS FAILED:', (err as Error).message)
      return { ok: false, error: (err as Error).message }
    }
  })

  app.on('will-quit', () => {
    unregisterToggle()
    try {
      hook?.uIOhook.stop()
    } catch {
      /* ничего */
    }
  })
}