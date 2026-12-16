import { ipcMain, type BrowserWindow } from 'electron'
import { showBadgeToast } from './overlay'

type Db = typeof import('./db')

const TIER_XP = new Set([50, 150, 400, 1000, 2500])
const TIERS = new Set(['bronze', 'silver', 'gold', 'diamond', 'netherite'])
const CODE = /^[a-z0-9_]{1,40}$/
const SVG = /^<svg [^<>]*>(?:<(?:path|circle|rect)\b[^<>]*\/>)+<\/svg>$/

let gameRunning = false

export function setGameRunning(on: boolean) {
  gameRunning = on
}

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')

function cleanToast(p: any) {
  const name = clip(p?.name, 80)
  const tierLabel = clip(p?.tierLabel, 24)
  const svg = typeof p?.svg === 'string' ? p.svg : ''
  const xp = Number(p?.xp)
  if (!name || !TIERS.has(p?.tier) || !Number.isFinite(xp) || xp < 0 || xp > 100000) return null
  if (svg.length > 1600 || !SVG.test(svg)) return null
  return { code: clip(p?.code, 40), name, tier: p.tier as string, tierLabel, xp: Math.round(xp), svg }
}

export function registerBadges(db: Db, getWin: () => BrowserWindow | null) {
  ipcMain.handle('badge:list', (_e, pid: number) => (Number.isInteger(pid) ? db.listAchievements(pid) : []))

  ipcMain.handle('badge:unlock', (_e, pid: number, code: string, xp: number) => {
    if (!Number.isInteger(pid) || !CODE.test(String(code)) || !TIER_XP.has(Number(xp))) return { isNew: false }
    const res = db.unlockAchievement(pid, code, Number(xp))
    if (res.isNew) getWin()?.webContents.send('quests:changed')
    return res
  })

  ipcMain.handle('badge:notify', (_e, payload: unknown) => {
    const toast = cleanToast(payload)
    if (toast && gameRunning && showBadgeToast(toast)) return { where: 'overlay' }
    return { where: 'launcher' }
  })
}