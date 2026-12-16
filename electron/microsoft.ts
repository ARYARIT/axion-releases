import { L } from './mainI18n'
import { app, ipcMain, safeStorage, shell, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const CLIENT_ID: string | undefined =
  (import.meta as any).env?.VITE_MS_CLIENT_ID || process.env.MS_CLIENT_ID

const MS_BASE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0'
const SCOPE = 'XboxLive.signin offline_access'

export type McSession = { name: string; uuid: string; accessToken: string }
type Account = { uuid: string; name: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request(url: string, init: RequestInit) {
  const res = await fetch(url, init)
  let data: any = null
  try {
    data = await res.json()
  } catch {

  }
  return { ok: res.ok, status: res.status, data }
}

const form = (body: Record<string, string>) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(body).toString(),
})
const json = (body: unknown, extra: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...extra },
  body: JSON.stringify(body),
})

type Store = { accounts: Record<string, { name: string; refresh: string }>; links: Record<string, string> }
const storeFile = () => path.join(app.getPath('userData'), 'ms-accounts.json')

function readStore(): Store {
  try {
    return JSON.parse(fs.readFileSync(storeFile(), 'utf-8')) as Store
  } catch {
    return { accounts: {}, links: {} }
  }
}
const writeStore = (s: Store) => fs.writeFileSync(storeFile(), JSON.stringify(s))

function enc(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Безопасное хранилище системы недоступно')
  return safeStorage.encryptString(value).toString('base64')
}
const dec = (value: string) => safeStorage.decryptString(Buffer.from(value, 'base64'))

async function startDeviceCode() {
  const r = await request(`${MS_BASE}/devicecode`, form({ client_id: CLIENT_ID!, scope: SCOPE }))
  if (!r.ok) throw new Error(r.data?.error_description ?? `Microsoft: HTTP ${r.status}`)
  return r.data as {
    device_code: string
    user_code: string
    verification_uri: string
    expires_in: number
    interval: number
  }
}

async function pollForToken(
  dc: { device_code: string; expires_in: number; interval: number },
  cancelled: () => boolean,
) {
  let interval = (dc.interval || 5) * 1000
  const deadline = Date.now() + dc.expires_in * 1000
  while (Date.now() < deadline) {
    await sleep(interval)
    if (cancelled()) throw new Error('Вход отменён')
    const r = await request(
      `${MS_BASE}/token`,
      form({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: CLIENT_ID!,
        device_code: dc.device_code,
      }),
    )
    if (r.ok) return r.data as { access_token: string; refresh_token?: string }
    const err = r.data?.error
    if (err === 'authorization_pending') continue
    if (err === 'slow_down') {
      interval += 5000
      continue
    }
    if (err === 'authorization_declined') throw new Error('Вход отклонён')
    if (err === 'expired_token') break
    throw new Error(r.data?.error_description ?? `Microsoft: ${err ?? r.status}`)
  }
  throw new Error('Время ожидания входа истекло')
}

async function refreshMs(refreshToken: string) {
  const r = await request(
    `${MS_BASE}/token`,
    form({ grant_type: 'refresh_token', client_id: CLIENT_ID!, refresh_token: refreshToken, scope: SCOPE }),
  )
  if (!r.ok) throw new Error(r.data?.error_description ?? `Microsoft: HTTP ${r.status}`)
  return r.data as { access_token: string; refresh_token?: string }
}

const XERR: Record<number, string> = {
  2148916233: 'У этого аккаунта Microsoft нет профиля Xbox. Зайдите на xbox.com и создайте его.',
  2148916235: 'Xbox Live недоступен в вашей стране.',
  2148916236: 'Аккаунту нужна проверка возраста на xbox.com.',
  2148916237: 'Аккаунту нужна проверка возраста на xbox.com.',
  2148916238: 'Это детский аккаунт: добавьте его в семью Microsoft и разрешите онлайн-игры.',
}

async function toMinecraft(msAccessToken: string): Promise<McSession> {
  const xbl = await request(
    'https://user.auth.xboxlive.com/user/authenticate',
    json({
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msAccessToken}` },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    }),
  )
  if (!xbl.ok) throw new Error(`Xbox Live: HTTP ${xbl.status}`)
  const uhs = xbl.data.DisplayClaims.xui[0].uhs as string

  const xsts = await request(
    'https://xsts.auth.xboxlive.com/xsts/authorize',
    json({
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.data.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    }),
  )
  if (!xsts.ok) throw new Error(XERR[xsts.data?.XErr as number] ?? `XSTS: HTTP ${xsts.status}`)

  const mc = await request(
    'https://api.minecraftservices.com/authentication/login_with_xbox',
    json({ identityToken: `XBL3.0 x=${uhs};${xsts.data.Token}` }),
  )
  if (!mc.ok) {
    if (/Invalid app registration/i.test(JSON.stringify(mc.data))) {
      throw new Error(
        'Mojang пока не одобрил ваш Client ID (Invalid app registration). Подайте заявку на aka.ms/mce-reviewappid и дождитесь ответа.',
      )
    }
    throw new Error(`Minecraft Services: HTTP ${mc.status}`)
  }
  const accessToken = mc.data.access_token as string

  const profile = await request('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (profile.status === 404) throw new Error('На этом аккаунте нет лицензии Minecraft Java Edition')
  if (!profile.ok) throw new Error(L('Профиль Minecraft: HTTP {0}', { 0: String(profile.status) }))
  return { name: profile.data.name, uuid: profile.data.id, accessToken }
}

export async function getMinecraftSession(profileId: number): Promise<McSession | null> {
  const store = readStore()
  const uuid = store.links[String(profileId)]
  const acc = uuid ? store.accounts[uuid] : null
  if (!uuid || !acc) return null
  if (!CLIENT_ID) throw new Error('Не задан VITE_MS_CLIENT_ID в .env')
  try {
    const oldRefresh = dec(acc.refresh)
    const tokens = await refreshMs(oldRefresh)
    const session = await toMinecraft(tokens.access_token)
    store.accounts[uuid] = { name: session.name, refresh: enc(tokens.refresh_token ?? oldRefresh) }
    writeStore(store)
    return session
  } catch (err) {
    throw new Error(L('Войдите в Microsoft заново: {0}', { 0: String(err instanceof Error ? err.message : err) }))
  }
}

export function registerMicrosoft(getWin: () => BrowserWindow | null) {
  let cancelled = false

  ipcMain.handle('ms:login', async () => {
    if (!CLIENT_ID) {
      return { ok: false as const, error: 'Не задан VITE_MS_CLIENT_ID в .env (см. инструкцию по Azure)' }
    }
    cancelled = false
    try {
      const dc = await startDeviceCode()
      getWin()?.webContents.send('ms:device-code', {
        userCode: dc.user_code,
        verificationUri: dc.verification_uri,
        expiresIn: dc.expires_in,
      })
      shell.openExternal(dc.verification_uri)

      const tokens = await pollForToken(dc, () => cancelled)
      if (!tokens.refresh_token) throw new Error('Microsoft не вернул refresh-токен')
      const session = await toMinecraft(tokens.access_token)

      const store = readStore()
      store.accounts[session.uuid] = { name: session.name, refresh: enc(tokens.refresh_token) }
      writeStore(store)
      const account: Account = { uuid: session.uuid, name: session.name }
      return { ok: true as const, account, accessToken: session.accessToken }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('ms:cancel', () => {
    cancelled = true
    return true
  })

  ipcMain.handle('ms:link', (_e, profileId: number, uuid: string) => {
    const store = readStore()
    if (!store.accounts[uuid]) return false
    store.links[String(profileId)] = uuid
    writeStore(store)
    return true
  })

  ipcMain.handle('ms:status', (_e, profileId: number): Account | null => {
    const store = readStore()
    const uuid = store.links[String(profileId)]
    const acc = uuid ? store.accounts[uuid] : null
    return uuid && acc ? { uuid, name: acc.name } : null
  })

  ipcMain.handle('ms:logout', (_e, profileId: number) => {
    const store = readStore()
    const uuid = store.links[String(profileId)]
    delete store.links[String(profileId)]
    if (uuid && !Object.values(store.links).includes(uuid)) delete store.accounts[uuid]
    writeStore(store)
    return true
  })
}