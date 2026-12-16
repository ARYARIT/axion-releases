// Скин и плащ аккаунта Microsoft (публичные данные Mojang, токен не нужен).
// Запросы идут из основного процесса: из окна лаунчера их заблокировал бы CORS.
import { L } from './mainI18n'
import { ipcMain } from 'electron'
import { getMinecraftSession } from './microsoft'

type Result =
  | { ok: true; name: string; skin: string | null; slim: boolean; cape: string | null }
  | { ok: false; error: string }

const UA = { 'User-Agent': 'Axion-Launcher' }

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: UA })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

// скачиваем только с официального домена текстур
async function getPng(url: string | undefined): Promise<string | null> {
  if (!url) return null
  const u = new URL(url)
  if (u.hostname !== 'textures.minecraft.net') return null
  u.protocol = 'https:'
  const res = await fetch(u, { headers: UA })
  if (!res.ok) return null
  return `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
}

async function profile(uuid: string): Promise<Result> {
  const p = await getJson(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`)
  const prop = (p.properties ?? []).find((x: { name: string }) => x.name === 'textures')
  const tex = prop ? (JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8')).textures ?? {}) : {}
  return {
    ok: true,
    name: String(p.name ?? ''),
    skin: await getPng(tex.SKIN?.url),
    slim: tex.SKIN?.metadata?.model === 'slim',
    cape: await getPng(tex.CAPE?.url),
  }
}

const MC_API = 'https://api.minecraftservices.com'

function mc(token: string, p: string, init: RequestInit = {}) {
  return fetch(`${MC_API}${p}`, {
    ...init,
    headers: { ...UA, Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) },
  })
}

async function apiError(res: Response): Promise<string> {
  if (res.status === 429) return 'Слишком часто: Mojang ограничивает смену скина, подождите минуту'
  if (res.status === 401) return 'Нужно заново войти в Microsoft'
  try {
    const j = (await res.json()) as { errorMessage?: string; error?: string }
    return j.errorMessage || j.error || `HTTP ${res.status}`
  } catch {
    return `HTTP ${res.status}`
  }
}

export function registerMojangSkin() {
  // все плащи аккаунта (нужен вход в Microsoft)
  ipcMain.handle('mojang:capes', async (_e, profileId: number) => {
    try {
      const s = await getMinecraftSession(profileId)
      if (!s) return { ok: false as const, error: 'Аккаунт Microsoft не привязан' }
      const res = await mc(s.accessToken, '/minecraft/profile')
      if (!res.ok) return { ok: false as const, error: await apiError(res) }
      const j = (await res.json()) as { capes?: { id: string; state: string; url: string; alias?: string }[] }
      const capes = await Promise.all(
        (j.capes ?? []).map(async (c) => ({
          id: c.id,
          name: c.alias || 'Плащ',
          active: c.state === 'ACTIVE',
          dataUrl: await getPng(c.url),
        })),
      )
      return { ok: true as const, capes: capes.filter((c) => c.dataUrl) }
    } catch (e) {
      return { ok: false as const, error: (e as Error).message }
    }
  })

  // применить скин и плащ к аккаунту Microsoft: после этого их видят все, без модов
  // capeId: строка = надеть плащ, null = снять плащ, undefined = не трогать
  ipcMain.handle(
    'mojang:apply',
    async (_e, profileId: number, p: { skin: string | null; slim: boolean; capeId?: string | null }) => {
      try {
        const s = await getMinecraftSession(profileId)
        if (!s) return { ok: false as const, error: 'Аккаунт Microsoft не привязан' }

        if (p.skin) {
          if (!p.skin.startsWith('data:image/png;base64,')) return { ok: false as const, error: 'Скин должен быть PNG' }
          const buf = Buffer.from(p.skin.slice('data:image/png;base64,'.length), 'base64')
          if (buf.length > 100 * 1024) return { ok: false as const, error: 'Скин слишком большой' }
          const fd = new FormData()
          fd.append('variant', p.slim ? 'slim' : 'classic')
          fd.append('file', new Blob([buf], { type: 'image/png' }), 'skin.png')
          const res = await mc(s.accessToken, '/minecraft/profile/skins', { method: 'POST', body: fd })
          if (!res.ok) return { ok: false as const, error: L('Скин: {0}', { 0: String(await apiError(res)) }) }
        }

        if (p.capeId === null) {
          const res = await mc(s.accessToken, '/minecraft/profile/capes/active', { method: 'DELETE' })
          if (!res.ok) return { ok: false as const, error: L('Плащ: {0}', { 0: String(await apiError(res)) }) }
        } else if (typeof p.capeId === 'string') {
          const res = await mc(s.accessToken, '/minecraft/profile/capes/active', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ capeId: p.capeId }),
          })
          if (!res.ok) return { ok: false as const, error: L('Плащ: {0}', { 0: String(await apiError(res)) }) }
        }
        return { ok: true as const }
      } catch (e) {
        return { ok: false as const, error: (e as Error).message }
      }
    },
  )

  // uuid = null: берём скин Steve (аккаунт MHF_Steve)
  ipcMain.handle('mojang:profile', async (_e, uuid: string | null): Promise<Result> => {
    try {
      let id = typeof uuid === 'string' ? uuid.replace(/-/g, '').toLowerCase() : ''
      if (uuid != null && !/^[0-9a-f]{32}$/.test(id)) return { ok: false, error: 'Неверный UUID' }
      if (!id) id = (await getJson('https://api.mojang.com/users/profiles/minecraft/MHF_Steve')).id
      return await profile(id)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
}