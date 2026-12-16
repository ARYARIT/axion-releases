import { ipcMain, type BrowserWindow } from 'electron'
import { askLauncher } from './shots'
import { showLauncher } from './windowMode'
import { coopInviteBlocker } from './coop'

const TIMEOUT: Record<string, number> = {
  list: 8000,
  fonts: 8000,
  messages: 12000,
  send: 15000,
  call: 8000,
  profile: 8000,
  respond: 10000,
  remove: 10000,
  'gd-sync': 8000,
  // совместная игра: приглашение выкладывает сборку по коду, а вход может ставить сборку и запускать игру — ждём долго
  invite: 45000,
  'invite-group': 45000,
  join: 900000,
  'join-session': 900000,
  answer: 900000,
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')
const uuid = (s: unknown) => (typeof s === 'string' && UUID.test(s) ? s : '')
// id чата: друг (uuid) или группа ("g:12")
const GROUP = /^g:\d{1,10}$/
const chatKey = (s: unknown) => (typeof s === 'string' && (UUID.test(s) || GROUP.test(s)) ? s : '')

function clean(kind: string, p: any): Record<string, unknown> | null {
  switch (kind) {
    case 'list':
    case 'fonts':
      return {}
    case 'messages':
      return chatKey(p?.id) ? { id: p.id } : null
    case 'profile':
      return uuid(p?.id) ? { id: p.id } : null
    case 'send': {
      const text = clip(p?.text, 1000)
      return chatKey(p?.id) && text ? { id: p.id, text } : null
    }
    case 'call': {
      const name = clip(p?.name, 60)
      return uuid(p?.id) && name ? { id: p.id, name } : null
    }
    case 'gd-sync': {
      const out: Record<string, unknown> = { share: p?.share !== false }
      const b = p?.beacon
      if (b && Number.isFinite(b.x) && Number.isFinite(b.z)) {
        out.beacon = {
          name: clip(b.name, 32) || 'Маяк',
          x: Math.floor(b.x),
          y: Math.floor(Number.isFinite(b.y) ? b.y : 0),
          z: Math.floor(b.z),
          dim: ['overworld', 'nether', 'end'].includes(b.dim) ? b.dim : 'other',
        }
      }
      return out
    }
    case 'respond':
      return Number.isInteger(p?.fid) ? { fid: p.fid, accept: !!p.accept } : null
    case 'remove':
      return Number.isInteger(p?.fid) ? { fid: p.fid } : null
    case 'invite':
    case 'join':
      return uuid(p?.id) ? { id: p.id } : null
    case 'invite-group':
      return typeof p?.id === 'string' && GROUP.test(p.id) ? { id: p.id } : null
    case 'join-session':
      return uuid(p?.session) ? { session: p.session } : null
    case 'answer':
      return Number.isInteger(p?.id) ? { id: p.id, accept: !!p.accept } : null
    default:
      return null
  }
}

export function registerOverlayFriends(getWin: () => BrowserWindow | null) {
  ipcMain.handle('ovfr', async (_e, kind: string, payload: unknown) => {
    if (!(kind in TIMEOUT)) return { ok: false, error: 'Неизвестный запрос' }
    const body = clean(kind, payload)
    if (!body) return { ok: false, error: 'Неверные данные' }
    // приглашать можно только из игры, которая умеет совместную игру: иначе другу и группе ничего не уходит
    if (kind === 'invite' || kind === 'invite-group') {
      const reason = coopInviteBlocker()
      if (reason) return { ok: false, error: reason }
    }
    if (kind === 'profile') showLauncher()
    return askLauncher(getWin(), 'fr:' + kind, body, TIMEOUT[kind])
  })
}