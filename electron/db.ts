import { L } from './mainI18n'
import sqlite from 'node-sqlite3-wasm'
import { app } from 'electron'
import path from 'node:path'
import { generateShareCode } from './share-code'
import * as quests from './quests'

export { quests }

const { Database } = sqlite
let db: InstanceType<typeof Database>

export type ModpackInput = {
  name: string
  description: string
  loader: string
  mc_version: string
  java_version: number
  ram_min: number
  ram_max: number
  icon: string | null
}

export type Modpack = ModpackInput & {
  favorite: number
  id: number
  profile_id: number
  loader_version: string | null
  share_code: string | null
  created_at: string
  last_played: string | null
  playtime_sec: number
}

export type ModpackResult = { ok: true; modpack: Modpack } | { ok: false; error: string }

export function initDb() {
  db = new Database(path.join(app.getPath('userData'), 'launcher.db'))

  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nickname TEXT NOT NULL UNIQUE,
      avatar TEXT,
      level INTEGER NOT NULL DEFAULT 1,
      xp INTEGER NOT NULL DEFAULT 0,
      playtime_sec INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS quests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      xp_reward INTEGER NOT NULL,
      type TEXT NOT NULL DEFAULT 'daily'
    );

    CREATE TABLE IF NOT EXISTS profile_quests (
      profile_id INTEGER NOT NULL,
      quest_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (profile_id, quest_id, date)
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER NOT NULL,
      code TEXT NOT NULL,
      xp_reward INTEGER NOT NULL DEFAULT 0,
      unlocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (profile_id, code)
    );

    CREATE TABLE IF NOT EXISTS modpacks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      loader TEXT NOT NULL DEFAULT 'forge',
      mc_version TEXT NOT NULL,
      loader_version TEXT,
      java_version INTEGER NOT NULL DEFAULT 17,
      ram_min INTEGER NOT NULL DEFAULT 2048,
      ram_max INTEGER NOT NULL DEFAULT 4096,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_played TEXT,
      playtime_sec INTEGER NOT NULL DEFAULT 0,
      icon TEXT,
      favorite INTEGER NOT NULL DEFAULT 0
    );
  `)

  const cols = db.all('PRAGMA table_info(profiles)') as { name: string }[]
  if (!cols.some((c) => c.name === 'remote_id')) {
    db.exec('ALTER TABLE profiles ADD COLUMN remote_id TEXT')
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_remote ON profiles(remote_id)')

  const mpCols = db.all('PRAGMA table_info(modpacks)') as { name: string }[]
  if (!mpCols.some((c) => c.name === 'icon')) {
    db.exec('ALTER TABLE modpacks ADD COLUMN icon TEXT')
  }
  if (!mpCols.some((c) => c.name === 'favorite')) {
    db.exec('ALTER TABLE modpacks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0')
  }
  if (!mpCols.some((c) => c.name === 'share_code')) {
    db.exec('ALTER TABLE modpacks ADD COLUMN share_code TEXT')
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_modpacks_share ON modpacks(share_code)')

  const ver = db.get('PRAGMA user_version') as { user_version: number } | null
  if ((ver?.user_version ?? 0) < 1) {
    db.exec('UPDATE modpacks SET loader_version = NULL')
    db.exec('PRAGMA user_version = 1')
  }

  // ежедневные задания и серия: electron/quests.ts
  quests.initQuests(db, addXp)
}

export const xpForLevel = (n: number) => Math.floor(100 * Math.pow(n, 1.5))

export function getProfiles() {
  return db.all('SELECT * FROM profiles ORDER BY id')
}

export function createProfile(nickname: string) {
  const r = db.run('INSERT INTO profiles (nickname) VALUES (?)', [nickname])
  return db.get('SELECT * FROM profiles WHERE id = ?', [Number(r.lastInsertRowid)])
}

export function ensureProfile(remoteId: string, nickname: string) {
  const byRemote = db.get('SELECT id FROM profiles WHERE remote_id = ?', [remoteId]) as
    | { id: number }
    | null
  if (byRemote) {
    // ник мог смениться на сервере (настройки / другое устройство): подтягиваем в локальный профиль
    const cur = db.get('SELECT nickname FROM profiles WHERE id = ?', [byRemote.id]) as
      | { nickname: string }
      | null
    if (
      cur &&
      cur.nickname !== nickname &&
      !db.get('SELECT 1 AS x FROM profiles WHERE nickname = ? AND id <> ?', [nickname, byRemote.id])
    ) {
      db.run('UPDATE profiles SET nickname = ? WHERE id = ?', [nickname, byRemote.id])
    }
    return db.get('SELECT * FROM profiles WHERE id = ?', [byRemote.id])
  }

  const old = db.get('SELECT id FROM profiles WHERE nickname = ? AND remote_id IS NULL', [nickname]) as
    | { id: number }
    | null
  if (old) {
    db.run('UPDATE profiles SET remote_id = ? WHERE id = ?', [remoteId, old.id])
    return db.get('SELECT * FROM profiles WHERE id = ?', [old.id])
  }

  let nick = nickname
  if (db.get('SELECT 1 AS x FROM profiles WHERE nickname = ?', [nick])) {
    nick = `${nickname}_${remoteId.slice(0, 4)}`
  }
  const r = db.run('INSERT INTO profiles (nickname, remote_id) VALUES (?, ?)', [nick, remoteId])
  return db.get('SELECT * FROM profiles WHERE id = ?', [Number(r.lastInsertRowid)])
}

export function addXp(profileId: number, amount: number) {
  const p = db.get('SELECT level, xp FROM profiles WHERE id = ?', [profileId]) as
    | { level: number; xp: number }
    | null
  if (!p) return null

  let { level, xp } = p
  xp += amount
  while (xp >= xpForLevel(level)) {
    xp -= xpForLevel(level)
    level++
  }
  db.run('UPDATE profiles SET level = ?, xp = ? WHERE id = ?', [level, xp, profileId])
  return { level, xp, next: xpForLevel(level) }
}

export function getTodayQuests(profileId: number) {
  return quests.getTodayQuests(profileId)
}

// «Забрать»: опыт выдаётся только за выполненное задание, плюс бонус за серию
export function completeQuest(profileId: number, questId: number) {
  return quests.claimQuest(profileId, questId)
}

export function addPlaytime(profileId: number, seconds: number) {
  db.run('UPDATE profiles SET playtime_sec = playtime_sec + ? WHERE id = ?', [seconds, profileId])
  return addXp(profileId, Math.floor(seconds / 60))
}

// 'rust' = движок Horizon (Minecraft 26.3 на Rust, автор Ludovic Marie, github.com/ludovic111/horizon)
const LOADERS = ['forge', 'fabric', 'neoforge', 'quilt', 'rust']
const HORIZON_MC = '26.3'
const JAVA_VERSIONS = [8, 17, 21, 25]

function parseMc(v: string) {
  const [first = 1, second = 0, third = 0] = v.split('.').map(Number)
  if (first >= 26) return { minor: 999, patch: 0 }
  return { minor: second, patch: third }
}

function validateModpack(i: ModpackInput): string | null {
  const name = (i.name ?? '').trim()
  if (name.length < 2) return 'Название: минимум 2 символа'
  if (name.length > 32) return 'Название: максимум 32 символа'
  if ((i.description ?? '').length > 300) return 'Описание: максимум 300 символов'
  if (!LOADERS.includes(i.loader)) return 'Выберите ядро сборки'
  if (!/^\d+\.\d+(\.\d+)?$/.test(i.mc_version ?? '')) return 'Выберите версию Minecraft'
  if (!JAVA_VERSIONS.includes(i.java_version)) return 'Выберите версию Java'

  if (i.loader === 'rust' && i.mc_version !== HORIZON_MC) {
    return L('Horizon работает только с Minecraft {0}', { 0: String(HORIZON_MC) })
  }

  if (i.loader === 'quilt') {
    const first = Number(i.mc_version.split('.')[0])
    const { minor, patch } = parseMc(i.mc_version)
    if (first >= 26) return 'Quilt пока не поддерживает Minecraft 26.1 и новее'
    if (!(minor > 14 || (minor === 14 && patch >= 4))) {
      return 'Quilt доступен только для Minecraft 1.14.4 и новее'
    }
  }

  if (i.loader === 'neoforge') {
    const { minor, patch } = parseMc(i.mc_version)
    if (!(minor > 20 || (minor === 20 && patch >= 1))) {
      return 'NeoForge доступен только для Minecraft 1.20.1 и новее'
    }
  }

  if (i.icon != null) {
    if (typeof i.icon !== 'string' || !i.icon.startsWith('data:image/')) {
      return 'Логотип: неверный формат картинки'
    }
    if (i.icon.length > 600000) return 'Логотип: картинка слишком большая'
  }

  const min = Number(i.ram_min)
  const max = Number(i.ram_max)
  if (!Number.isInteger(min) || !Number.isInteger(max)) return 'Память: укажите целые числа'
  if (min < 512) return 'Память: минимум 512 МБ'
  if (max > 65536) return 'Память: максимум 64 ГБ'
  if (max < min) return 'Максимум памяти не может быть меньше минимума'
  return null
}

function nameTaken(profileId: number, name: string, exceptId = 0) {
  const rows = db.all('SELECT id, name FROM modpacks WHERE profile_id = ?', [profileId]) as {
    id: number
    name: string
  }[]
  const n = name.toLowerCase()
  return rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === n)
}

function freshShareCode() {
  for (;;) {
    const code = generateShareCode()
    if (!db.get('SELECT 1 AS x FROM modpacks WHERE share_code = ?', [code])) return code
  }
}

export function ensureShareCode(id: number) {
  const row = db.get('SELECT share_code FROM modpacks WHERE id = ?', [id]) as
    | { share_code: string | null }
    | null
  if (!row) return null
  if (row.share_code) return row.share_code
  const code = freshShareCode()
  db.run('UPDATE modpacks SET share_code = ? WHERE id = ?', [code, id])
  return code
}

export function regenShareCode(id: number) {
  if (!db.get('SELECT 1 AS x FROM modpacks WHERE id = ?', [id])) return null
  const code = freshShareCode()
  db.run('UPDATE modpacks SET share_code = ? WHERE id = ?', [code, id])
  return code
}

export function listModpacks(profileId: number) {
  return db.all(
    'SELECT * FROM modpacks WHERE profile_id = ? ORDER BY COALESCE(last_played, created_at) DESC, id DESC',
    [profileId]
  )
}

export function createModpack(profileId: number, input: ModpackInput): ModpackResult {
  const error = validateModpack(input)
  if (error) return { ok: false, error }
  const name = input.name.trim()
  if (nameTaken(profileId, name)) return { ok: false, error: 'Сборка с таким названием уже есть' }

  const r = db.run(
    `INSERT INTO modpacks
       (profile_id, name, description, loader, mc_version, java_version, ram_min, ram_max, icon)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      profileId,
      name,
      (input.description ?? '').trim(),
      input.loader,
      input.mc_version,
      input.java_version,
      input.ram_min,
      input.ram_max,
      input.icon ?? null,
    ]
  )
  const newId = Number(r.lastInsertRowid)
  db.run('UPDATE modpacks SET share_code = ? WHERE id = ?', [freshShareCode(), newId])
  const modpack = db.get('SELECT * FROM modpacks WHERE id = ?', [newId]) as Modpack
  quests.recordEvent(profileId, 'pack_create', 1)
  return { ok: true, modpack }
}

export function updateModpack(id: number, input: ModpackInput): ModpackResult {
  const existing = db.get('SELECT profile_id, loader, mc_version FROM modpacks WHERE id = ?', [id]) as
    | { profile_id: number; loader: string; mc_version: string }
    | null
  if (!existing) return { ok: false, error: 'Сборка не найдена' }

  const error = validateModpack(input)
  if (error) return { ok: false, error }
  const name = input.name.trim()
  if (nameTaken(existing.profile_id, name, id)) {
    return { ok: false, error: 'Сборка с таким названием уже есть' }
  }

  db.run(
    `UPDATE modpacks
     SET name = ?, description = ?, loader = ?, mc_version = ?,
         java_version = ?, ram_min = ?, ram_max = ?, icon = ?
     WHERE id = ?`,
    [
      name,
      (input.description ?? '').trim(),
      input.loader,
      input.mc_version,
      input.java_version,
      input.ram_min,
      input.ram_max,
      input.icon ?? null,
      id,
    ]
  )

  if (existing.loader !== input.loader || existing.mc_version !== input.mc_version) {
    db.run('UPDATE modpacks SET loader_version = NULL WHERE id = ?', [id])
  }
  const modpack = db.get('SELECT * FROM modpacks WHERE id = ?', [id]) as Modpack
  return { ok: true, modpack }
}

export function deleteModpack(id: number) {
  db.run('DELETE FROM modpacks WHERE id = ?', [id])
  return true
}

export function setModpackFavorite(id: number, value: boolean) {
  db.run('UPDATE modpacks SET favorite = ? WHERE id = ?', [value ? 1 : 0, id])
  return value
}

export function getModpack(id: number) {
  return db.get('SELECT * FROM modpacks WHERE id = ?', [id]) as Modpack | null
}

export function getProfile(id: number) {
  return db.get('SELECT id, nickname FROM profiles WHERE id = ?', [id]) as
    | { id: number; nickname: string }
    | null
}

export function setLoaderVersion(id: number, version: string) {
  db.run('UPDATE modpacks SET loader_version = ? WHERE id = ?', [version, id])
}

export function markPlayStart(id: number) {
  db.run("UPDATE modpacks SET last_played = datetime('now') WHERE id = ?", [id])
}

export function finishPlay(id: number, profileId: number, seconds: number) {
  db.run('UPDATE modpacks SET playtime_sec = playtime_sec + ? WHERE id = ?', [seconds, id])
  const res = addPlaytime(profileId, seconds)
  // после игры выдаём бонус за серию (раз в день), если его ещё не забрали
  return quests.grantStreakBonus(profileId) ?? res
}
export function listAchievements(profileId: number) {
  return db.all('SELECT code, xp_reward, unlocked_at FROM achievements WHERE profile_id = ?', [profileId])
}

export function unlockAchievement(profileId: number, code: string, xp: number) {
  const r = db.run('INSERT OR IGNORE INTO achievements (profile_id, code, xp_reward) VALUES (?, ?, ?)', [
    profileId,
    code,
    xp,
  ])
  if (!r.changes) return { isNew: false as const }
  return { isNew: true as const, level: addXp(profileId, xp) }
}