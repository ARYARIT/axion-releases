// Ежедневные задания и серия дней (стрик).
//
// Как это работает:
//  - лаунчер и интерфейс сообщают о событиях (recordEvent): секунды в игре, запуск, установка мода и т.д.;
//  - события суммируются за день в таблице quest_stats;
//  - прогресс каждого задания СЧИТАЕТСЯ из этой таблицы, поэтому он не теряется при перезапуске;
//  - каждый день для профиля выбирается набор из 5 заданий из большого пула (TEMPLATES);
//  - серия считается по дням, в которые игрок заходил в игру (таблица play_days). Пропустил день: в полночь серия обнуляется.
//
// Чтобы добавить новое задание, достаточно дописать шаблон в TEMPLATES.

import { L } from './mainI18n'

type Sql = {
  run(sql: string, params?: any): { lastInsertRowid: number | bigint }
  get(sql: string, params?: any): any
  all(sql: string, params?: any): any[]
  exec(sql: string): void
}
type GiveXp = (profileId: number, amount: number) => { level: number; xp: number; next: number } | null

let sql: Sql | null = null
let giveXp: GiveXp = () => null
let notifyFn: () => void = () => {}

const db = (): Sql => {
  if (!sql) throw new Error('quests: база не подготовлена')
  return sql
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS daily_quests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    slot INTEGER NOT NULL,
    tpl TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    metric TEXT NOT NULL,
    filter TEXT NOT NULL DEFAULT '{}',
    target INTEGER NOT NULL,
    unit TEXT NOT NULL,
    xp_reward INTEGER NOT NULL,
    difficulty TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    claimed INTEGER NOT NULL DEFAULT 0,
    UNIQUE (profile_id, date, slot)
  );
  CREATE INDEX IF NOT EXISTS idx_daily_quests_done ON daily_quests(profile_id, done, date);

  CREATE TABLE IF NOT EXISTS quest_stats (
    profile_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    metric TEXT NOT NULL,
    mc TEXT NOT NULL DEFAULT '',
    loader TEXT NOT NULL DEFAULT '',
    pack_id INTEGER NOT NULL DEFAULT 0,
    night INTEGER NOT NULL DEFAULT 0,
    value INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, date, metric, mc, loader, pack_id, night)
  );

  -- дни, когда игрок заходил в игру (и сколько секунд играл): из них считается серия
  CREATE TABLE IF NOT EXISTS play_days (
    profile_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, date)
  );

  CREATE TABLE IF NOT EXISTS streak_bonus (
    profile_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    xp INTEGER NOT NULL,
    PRIMARY KEY (profile_id, date)
  );
`

export function initQuests(database: Sql, addXp: GiveXp) {
  sql = database
  giveXp = addXp
  database.exec(SCHEMA)
}

export function setNotifier(fn: () => void) {
  notifyFn = fn
}

let notifyTimer: ReturnType<typeof setTimeout> | null = null
function notifySoon() {
  if (notifyTimer) return
  notifyTimer = setTimeout(() => {
    notifyTimer = null
    try {
      notifyFn()
    } catch {
      /* окно уже закрыто */
    }
  }, 400)
}

// ---------- Даты (по местному времени: день сменяется в полночь у игрока) ----------
const pad = (n: number) => String(n).padStart(2, '0')
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function shiftDate(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number)
  return localDate(new Date(y, m - 1, d + days))
}
// ночь: с 00:00 до 05:00
const isNight = (d = new Date()) => d.getHours() < 5

// ---------- Шаблоны заданий ----------
type Diff = 'easy' | 'medium' | 'hard'
type Filter = { mc?: string; loader?: string; night?: boolean; distinct?: 'pack' | 'mc' | 'loader' }
type Quest = {
  tpl: string
  group: string
  diff: Diff
  metric: string
  unit: 'sec' | 'count'
  target: number
  xp: number
  title: string
  desc: string
  filter: Filter
}
type Ctx = { packs: { mc: string; loader: string }[]; versions: string[]; loaders: string[] }
type Rnd = () => number
type Tpl = { id: string; group: string; diff: Diff; make: (c: Ctx, r: Rnd) => Quest | null }

const MIN = 60
const LOADER_LABEL: Record<string, string> = { forge: 'Forge', fabric: 'Fabric', neoforge: 'NeoForge', quilt: 'Quilt' }
const loaderName = (l: string) => LOADER_LABEL[l] ?? l

function pick<T>(list: T[], r: Rnd): T | undefined {
  return list.length ? list[Math.floor(r() * list.length)] : undefined
}

function simple(
  id: string,
  group: string,
  diff: Diff,
  metric: string,
  unit: 'sec' | 'count',
  target: number,
  xp: number,
  title: string,
  desc: string,
  filter: Filter = {},
  need?: (c: Ctx) => boolean,
): Tpl {
  return {
    id,
    group,
    diff,
    make: (c) => (need && !need(c) ? null : { tpl: id, group, diff, metric, unit, target, xp, title, desc, filter }),
  }
}

// задание, зависящее от версии игры из сборок игрока
function byVersion(id: string, diff: Diff, metric: string, unit: 'sec' | 'count', target: number, xp: number, title: (mc: string) => string, desc: (mc: string) => string): Tpl {
  return {
    id,
    group: 'version',
    diff,
    make: (c, r) => {
      const mc = pick(c.versions, r)
      if (!mc) return null
      return { tpl: id, group: 'version', diff, metric, unit, target, xp, title: title(mc), desc: desc(mc), filter: { mc } }
    },
  }
}

// задание, зависящее от ядра (Forge, Fabric…) из сборок игрока
function byLoader(id: string, diff: Diff, metric: string, unit: 'sec' | 'count', target: number, xp: number, title: (l: string) => string, desc: (l: string) => string): Tpl {
  return {
    id,
    group: 'loader',
    diff,
    make: (c, r) => {
      const l = pick(c.loaders, r)
      if (!l) return null
      return { tpl: id, group: 'loader', diff, metric, unit, target, xp, title: title(loaderName(l)), desc: desc(loaderName(l)), filter: { loader: l } }
    },
  }
}

const TEMPLATES: Tpl[] = [
  // ----- Лёгкие -----
  simple('play_15', 'play', 'easy', 'play', 'sec', 15 * MIN, 50, 'Разминка', L('Проведи в игре {min} мин', { min: 15 })),
  simple('play_30', 'play', 'easy', 'play', 'sec', 30 * MIN, 80, 'Полчаса в мире', L('Проведи в игре {min} мин', { min: 30 })),
  simple('launch_1', 'launch', 'easy', 'launch', 'count', 1, 40, 'Зайди в игру', 'Запусти Minecraft через лаунчер'),
  byVersion('launch_ver', 'easy', 'launch', 'count', 1, 60, (mc) => L('Версия {mc}', { mc }), (mc) => L('Запусти сборку на Minecraft {mc}', { mc })),
  byLoader('launch_loader', 'easy', 'launch', 'count', 1, 55, (l) => L('Ядро {l}', { l }), (l) => L('Запусти сборку на ядре {l}', { l })),
  simple('install_mod_1', 'content', 'easy', 'install_mod', 'count', 1, 60, 'Скачай мод', 'Установи любой мод в одну из сборок'),
  simple('install_rp', 'content', 'easy', 'install_resourcepack', 'count', 1, 70, 'Новая текстура', 'Установи ресурспак в одну из сборок'),
  simple('install_shader', 'content', 'easy', 'install_shader', 'count', 1, 80, 'Красивая картинка', 'Установи шейдер в одну из сборок'),
  simple('install_map', 'content', 'easy', 'install_map', 'count', 1, 80, 'Новый мир', 'Установи карту в одну из сборок'),
  simple('skin_upload', 'skin', 'easy', 'skin_upload', 'count', 1, 80, 'Свой стиль', 'Загрузи свой скин в лаунчер'),
  simple('create_pack', 'pack', 'easy', 'pack_create', 'count', 1, 90, 'Новая сборка', 'Создай сборку или установи её из каталога'),
  simple('messages_5', 'social', 'easy', 'message', 'count', 5, 45, 'Поболтай', 'Отправь 5 сообщений друзьям'),
  simple('friend_add', 'social', 'easy', 'friend_add', 'count', 1, 70, 'Новый друг', 'Отправь заявку в друзья или прими чужую'),
  simple('rec_3', 'record', 'easy', 'record_sec', 'sec', 3 * MIN, 70, 'Оператор', 'Запиши 3 минуты игры через оверлей'),
  simple('server_add_1', 'servers', 'easy', 'server_add', 'count', 1, 60, 'Свой сервер', 'Добавь сервер в список в окне «Серверы» оверлея'),
  simple('server_fav_1', 'servers', 'easy', 'server_fav', 'count', 1, 50, 'Закладка', 'Добавь сервер в избранное в оверлее'),
  simple('music_3', 'music', 'easy', 'music_track', 'count', 3, 55, 'Саундтрек дня', 'Включи 3 трека в плеере оверлея'),

  // ----- Средние -----
  simple('play_60', 'play', 'medium', 'play', 'sec', 60 * MIN, 150, 'Час в игре', L('Проведи в игре {min} мин', { min: 60 })),
  simple('launch_3', 'launch', 'medium', 'launch', 'count', 3, 110, 'Три запуска', 'Запусти игру 3 раза за день'),
  simple('launch_2_packs', 'launch', 'medium', 'launch', 'count', 2, 130, 'Две сборки', 'Запусти две разные сборки', { distinct: 'pack' }, (c) => c.packs.length >= 2),
  simple('launch_2_versions', 'version', 'medium', 'launch', 'count', 2, 140, 'Две версии', 'Запусти две разные версии Minecraft', { distinct: 'mc' }, (c) => c.versions.length >= 2),
  byVersion('play_ver_30', 'medium', 'play', 'sec', 30 * MIN, 140, (mc) => L('Сидим на {mc}', { mc }), (mc) => L('Проведи {min} мин в игре на версии {mc}', { min: 30, mc })),
  byLoader('play_loader_30', 'medium', 'play', 'sec', 30 * MIN, 140, (l) => L('Мастер {l}', { l }), (l) => L('Проведи {min} мин в сборках на {l}', { min: 30, l })),
  {
    id: 'play_combo',
    group: 'version',
    diff: 'medium',
    make: (c, r) => {
      const p = pick(c.packs, r)
      if (!p) return null
      const l = loaderName(p.loader)
      return {
        tpl: 'play_combo',
        group: 'version',
        diff: 'medium',
        metric: 'play',
        unit: 'sec',
        target: 30 * MIN,
        xp: 160,
        title: `${l} ${p.mc}`,
        desc: L('Проведи {min} мин в игре: Minecraft {mc} на {l}', { min: 30, mc: p.mc, l }),
        filter: { mc: p.mc, loader: p.loader },
      }
    },
  },
  simple('night_launch', 'night', 'medium', 'launch', 'count', 1, 100, 'Полуночный запуск', 'Запусти игру между 00:00 и 05:00', { night: true }),
  simple('install_mod_3', 'content', 'medium', 'install_mod', 'count', 3, 150, 'Моддер', 'Установи 3 мода'),
  simple('install_any_3', 'content', 'medium', 'install_any', 'count', 3, 130, 'Коллекционер', 'Установи 3 любых дополнения: моды, ресурспаки, шейдеры или карты'),
  simple('call_10', 'social', 'medium', 'call_sec', 'sec', 10 * MIN, 120, 'Созвон', L('Проведи {min} мин в звонке с друзьями (засчитывается после звонка)', { min: 10 })),
  simple('friend_play_20', 'social', 'medium', 'friend_play_sec', 'sec', 20 * MIN, 160, 'Играем вместе', L('Проведи {min} мин в игре одновременно с другом', { min: 20 })),
  simple('rec_15', 'record', 'medium', 'record_sec', 'sec', 15 * MIN, 150, 'Хроникёр', 'Запиши 15 минут игры через оверлей'),
  simple('clip_1', 'record', 'medium', 'clip_saved', 'count', 1, 130, 'Монтажёр', 'Обрежь запись и сохрани клип в галерее оверлея'),
  simple('marks_3', 'record', 'medium', 'mark_set', 'count', 3, 120, 'Охотник за моментами', 'Поставь 3 метки во время записи'),
  simple('server_join_1', 'servers', 'medium', 'server_join', 'count', 1, 110, 'Исследователь', 'Зайди на сервер через оверлей'),
  simple('server_join_2', 'servers', 'medium', 'server_join', 'count', 2, 150, 'Путешественник', 'Зайди на сервер через оверлей два раза'),
  simple('music_10', 'music', 'medium', 'music_track', 'count', 10, 140, 'Диджей', 'Послушай 10 треков в плеере оверлея'),

  // ----- Сложные -----
  simple('play_120', 'play', 'hard', 'play', 'sec', 120 * MIN, 290, 'Марафон', L('Проведи в игре {min} мин', { min: 120 })),
  simple('play_180', 'play', 'hard', 'play', 'sec', 180 * MIN, 400, 'Долгий вечер', L('Проведи в игре {min} мин', { min: 180 })),
  simple('launch_3_packs', 'launch', 'hard', 'launch', 'count', 3, 230, 'Тройной запуск', 'Запусти три разные сборки', { distinct: 'pack' }, (c) => c.packs.length >= 3),
  byVersion('play_ver_90', 'hard', 'play', 'sec', 90 * MIN, 290, (mc) => L('Эксперт {mc}', { mc }), (mc) => L('Проведи {min} мин в игре на версии {mc}', { min: 90, mc })),
  byLoader('play_loader_60', 'hard', 'play', 'sec', 60 * MIN, 260, (l) => L('Верный {l}', { l }), (l) => L('Проведи {min} мин в сборках на {l}', { min: 60, l })),
  simple('night_play', 'night', 'hard', 'play', 'sec', 30 * MIN, 270, 'Ночная смена', L('Проведи {min} мин в игре между 00:00 и 05:00', { min: 30 }), { night: true }),
  simple('install_mod_5', 'content', 'hard', 'install_mod', 'count', 5, 270, 'Мод-маньяк', 'Установи 5 модов'),
  simple('call_30', 'social', 'hard', 'call_sec', 'sec', 30 * MIN, 240, 'Долгий разговор', L('Проведи {min} мин в звонке с друзьями (засчитывается после звонка)', { min: 30 })),
  simple('friend_play_60', 'social', 'hard', 'friend_play_sec', 'sec', 60 * MIN, 320, 'Командная игра', L('Проведи {min} мин в игре одновременно с другом', { min: 60 })),
  simple('rec_45', 'record', 'hard', 'record_sec', 'sec', 45 * MIN, 290, 'Режиссёр', 'Запиши 45 минут игры через оверлей'),
  simple('clip_3', 'record', 'hard', 'clip_saved', 'count', 3, 280, 'Нарезка', 'Сохрани 3 клипа из своих записей'),
  simple('marks_10', 'record', 'hard', 'mark_set', 'count', 10, 240, 'Хроникёр моментов', 'Поставь 10 меток во время записи'),
  simple('server_join_3', 'servers', 'hard', 'server_join', 'count', 3, 250, 'Турист', 'Зайди на сервер через оверлей три раза'),
  simple('friend_server', 'servers', 'hard', 'friend_server_join', 'count', 1, 260, 'Вместе веселее', 'Зайди к другу на его сервер через оверлей'),
  simple('night_clip', 'night', 'hard', 'clip_saved', 'count', 1, 240, 'Ночной монтаж', 'Сохрани клип между 00:00 и 05:00', { night: true }),
]

// сколько заданий каждой сложности в день (всего 5)
const DAILY_PLAN: Diff[] = ['easy', 'easy', 'medium', 'medium', 'hard']

function rngFor(profileId: number, date: string): Rnd {
  let h = 2166136261
  for (const ch of `${profileId}:${date}`) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(list: T[], r: Rnd): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function pickDaily(c: Ctx, r: Rnd, recent: Set<string>): Quest[] {
  const out: Quest[] = []
  const usedTpl = new Set<string>()
  const usedGroup = new Map<string, number>()
  const plan = [...DAILY_PLAN]

  const take = (t: Tpl): boolean => {
    const q = t.make(c, r)
    if (!q) return false
    out.push(q)
    usedTpl.add(t.id)
    usedGroup.set(t.group, (usedGroup.get(t.group) ?? 0) + 1)
    return true
  }

  // у нового игрока нет сборок: первым делом предлагаем её создать
  if (c.packs.length === 0) {
    const t = TEMPLATES.find((x) => x.id === 'create_pack')
    if (t && take(t)) plan.splice(plan.indexOf('easy'), 1)
  }

  for (const diff of plan) {
    const cands = shuffle(
      TEMPLATES.filter((t) => t.diff === diff && !usedTpl.has(t.id)),
      r,
    )
    // сначала задания из ещё не занятых групп и такие, которых не было вчера
    cands.sort(
      (a, b) =>
        (usedGroup.get(a.group) ?? 0) * 10 + (recent.has(a.id) ? 5 : 0) -
        ((usedGroup.get(b.group) ?? 0) * 10 + (recent.has(b.id) ? 5 : 0)),
    )
    for (const t of cands) if (take(t)) break
  }
  return out
}

const unique = <T>(a: T[]) => [...new Set(a)]

function ensureToday(profileId: number): string {
  const date = localDate()
  const have = db().get('SELECT COUNT(*) AS n FROM daily_quests WHERE profile_id = ? AND date = ?', [profileId, date])
  if (Number(have?.n ?? 0) > 0) return date

  const packs = db().all('SELECT mc_version AS mc, loader FROM modpacks WHERE profile_id = ?', [profileId]) as {
    mc: string
    loader: string
  }[]
  const ctx: Ctx = { packs, versions: unique(packs.map((p) => p.mc)), loaders: unique(packs.map((p) => p.loader)) }
  const recent = new Set(
    (
      db().all('SELECT tpl FROM daily_quests WHERE profile_id = ? AND date >= ? AND date < ?', [
        profileId,
        shiftDate(date, -2),
        date,
      ]) as { tpl: string }[]
    ).map((x) => x.tpl),
  )

  pickDaily(ctx, rngFor(profileId, date), recent).forEach((q, i) => {
    db().run(
      `INSERT OR IGNORE INTO daily_quests
         (profile_id, date, slot, tpl, title, description, metric, filter, target, unit, xp_reward, difficulty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [profileId, date, i, q.tpl, q.title, q.desc, q.metric, JSON.stringify(q.filter), q.target, q.unit, q.xp, q.diff],
    )
  })

  // старое подчищаем: статистика нужна только за сегодня, задания (для серии) храним больше года
  db().run('DELETE FROM quest_stats WHERE date < ?', [shiftDate(date, -14)])
  db().run('DELETE FROM daily_quests WHERE date < ?', [shiftDate(date, -400)])
  db().run('DELETE FROM streak_bonus WHERE date < ?', [shiftDate(date, -400)])
  db().run('DELETE FROM play_days WHERE date < ?', [shiftDate(date, -400)])
  return date
}

// ---------- События и прогресс ----------
export type EventCtx = { mc?: string; loader?: string; packId?: number; night?: boolean }

export function recordEvent(profileId: number, metric: string, value: number, ctx: EventCtx = {}) {
  if (!sql || !(value > 0)) return
  try {
    const date = ensureToday(profileId)
    db().run(
      `INSERT INTO quest_stats (profile_id, date, metric, mc, loader, pack_id, night, value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, date, metric, mc, loader, pack_id, night)
       DO UPDATE SET value = value + excluded.value`,
      [profileId, date, metric, ctx.mc ?? '', ctx.loader ?? '', ctx.packId ?? 0, ctx.night ? 1 : 0, Math.floor(value)],
    )
    // заход в игру: запуск или игровое время засчитывают день для серии
    if (metric === 'launch' || metric === 'play') {
      db().run(
        `INSERT INTO play_days (profile_id, date, seconds) VALUES (?, ?, ?)
         ON CONFLICT(profile_id, date) DO UPDATE SET seconds = seconds + excluded.seconds`,
        [profileId, date, metric === 'play' ? Math.floor(value) : 0],
      )
    }
    evaluate(profileId, date)
    notifySoon()
  } catch (err) {
    console.error('QUEST EVENT FAILED:', err)
  }
}

// события из интерфейса (скин, звонки, друзья). Игрок определяется по id аккаунта на сервере
const REMOTE_LIMITS: Record<string, number> = {
  skin_upload: 1,
  message: 1,
  friend_add: 1,
  call_sec: 6 * 3600,
  friend_play_sec: 600,
}

export function recordRemote(remoteId: string, metric: string, value: number) {
  const limit = REMOTE_LIMITS[metric]
  if (!sql || !limit || typeof remoteId !== 'string') return false
  const row = db().get('SELECT id FROM profiles WHERE remote_id = ?', [remoteId])
  const v = Math.floor(Number(value))
  if (!row || !(v > 0)) return false
  recordEvent(row.id as number, metric, Math.min(v, limit))
  return true
}

const CONTENT_TYPES = ['mod', 'resourcepack', 'shader', 'map']

export function recordInstall(packId: number, type: string) {
  if (!sql || !CONTENT_TYPES.includes(type)) return
  const row = db().get('SELECT profile_id FROM modpacks WHERE id = ?', [packId])
  if (!row) return
  recordEvent(row.profile_id as number, `install_${type}`, 1)
  recordEvent(row.profile_id as number, 'install_any', 1)
}

type Row = {
  id: number
  date: string
  slot: number
  tpl: string
  title: string
  description: string
  metric: string
  filter: string
  target: number
  unit: string
  xp_reward: number
  difficulty: string
  done: number
  claimed: number
  progress: number
}

function progressOf(profileId: number, date: string, q: Row): number {
  let f: Filter = {}
  try {
    f = JSON.parse(q.filter) as Filter
  } catch {
    /* пустой фильтр */
  }
  const where = ['profile_id = ?', 'date = ?', 'metric = ?']
  const params: unknown[] = [profileId, date, q.metric]
  if (f.mc) {
    where.push('mc = ?')
    params.push(f.mc)
  }
  if (f.loader) {
    where.push('loader = ?')
    params.push(f.loader)
  }
  if (f.night) where.push('night = 1')

  if (f.distinct) {
    const col = f.distinct === 'pack' ? 'pack_id' : f.distinct === 'mc' ? 'mc' : 'loader'
    const r = db().get(`SELECT COUNT(DISTINCT ${col}) AS v FROM quest_stats WHERE ${where.join(' AND ')}`, params)
    return Number(r?.v ?? 0)
  }
  const r = db().get(`SELECT COALESCE(SUM(value), 0) AS v FROM quest_stats WHERE ${where.join(' AND ')}`, params)
  return Number(r?.v ?? 0)
}

function evaluate(profileId: number, date: string): Row[] {
  const rows = db().all('SELECT * FROM daily_quests WHERE profile_id = ? AND date = ? ORDER BY slot', [
    profileId,
    date,
  ]) as Row[]
  for (const r of rows) {
    r.progress = progressOf(profileId, date, r)
    if (!r.done && r.progress >= r.target) {
      db().run('UPDATE daily_quests SET done = 1 WHERE id = ?', [r.id])
      r.done = 1
    }
  }
  return rows
}

// ---------- Серия ----------
const MILESTONES: Record<number, number> = { 3: 50, 7: 150, 14: 300, 30: 750, 60: 1500, 100: 3000 }
const MILESTONE_DAYS = Object.keys(MILESTONES).map(Number)

// бонус за серию: 15 опыта за каждый день серии (до 10 дней) + награда за круглые даты
export function bonusFor(streak: number) {
  if (streak < 1) return 0
  return 15 * Math.min(streak, 10) + (MILESTONES[streak] ?? 0)
}

const dayStart = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const HISTORY_DAYS = 91 // 13 недель для календаря активности

export function getStreak(profileId: number) {
  const today = localDate()
  const rows = db().all('SELECT date, seconds FROM play_days WHERE profile_id = ? ORDER BY date DESC LIMIT 400', [
    profileId,
  ]) as { date: string; seconds: number }[]
  const secs = new Map(rows.map((r) => [r.date, r.seconds]))
  const activeToday = secs.has(today)

  // Серия жива до конца следующего дня после последнего захода.
  // Сегодня ещё не заходил, а вчера заходил: серия жива, но сгорит в полночь.
  // Пропущен целый день: серия 0.
  let cur = activeToday ? today : shiftDate(today, -1)
  let streak = 0
  while (secs.has(cur)) {
    streak++
    cur = shiftDate(cur, -1)
  }

  let best = 0
  let run = 0
  let prev = ''
  for (const r of rows) {
    run = prev && shiftDate(r.date, 1) === prev ? run + 1 : 1
    prev = r.date
    best = Math.max(best, run)
  }

  // момент, когда серия сгорит: начало дня через один после последнего захода (в местном времени игрока)
  const lastDay = streak > 0 ? (activeToday ? today : shiftDate(today, -1)) : null
  const expiresAt = lastDay ? dayStart(shiftDate(lastDay, 2)).toISOString() : null

  const taken = !!db().get('SELECT 1 AS x FROM streak_bonus WHERE profile_id = ? AND date = ?', [profileId, today])
  const next = MILESTONE_DAYS.find((d) => d > streak)
  const days = Array.from({ length: HISTORY_DAYS }, (_, i) => {
    const date = shiftDate(today, i - (HISTORY_DAYS - 1))
    return { date, on: secs.has(date), sec: secs.get(date) ?? 0 }
  })

  return {
    streak,
    best: Math.max(best, streak),
    activeToday,
    atRisk: streak > 0 && !activeToday, // серия есть, но сегодня ещё не заходил
    msLeft: Math.max(0, dayStart(shiftDate(today, 1)).getTime() - Date.now()), // до полуночи
    expiresAt,
    activeDays: rows.length,
    bonusTaken: taken,
    // сколько опыта даст серия, если зайти сегодня
    todayBonus: bonusFor(activeToday ? streak : streak + 1),
    nextMilestone: next ? { days: next, left: next - streak, xp: MILESTONES[next] } : null,
    days,
  }
}

// Бонус за серию: один раз в день, после первого захода. Выдаётся при закрытии игры
// или вместе с первым забранным заданием (что наступит раньше).
export function grantStreakBonus(profileId: number) {
  if (!sql) return null
  const s = getStreak(profileId)
  if (!s.activeToday || s.bonusTaken) return null
  const bonus = bonusFor(s.streak)
  db().run('INSERT OR IGNORE INTO streak_bonus (profile_id, date, xp) VALUES (?, ?, ?)', [profileId, localDate(), bonus])
  const res = giveXp(profileId, bonus)
  notifySoon()
  return res ? { ...res, streakBonus: bonus, streak: s.streak } : null
}

// серия по id аккаунта на сервере (для отправки в публичный профиль)
export function getStreakRemote(remoteId: string) {
  if (!sql || typeof remoteId !== 'string') return null
  const row = db().get('SELECT id FROM profiles WHERE remote_id = ?', [remoteId])
  if (!row) return null
  return getStreak(row.id as number)
}

// ---------- Для интерфейса ----------
export function getTodayQuests(profileId: number) {
  const date = ensureToday(profileId)
  return evaluate(profileId, date).map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    xp_reward: r.xp_reward,
    type: 'daily',
    difficulty: r.difficulty,
    unit: r.unit,
    target: r.target,
    progress: Math.min(r.progress, r.target),
    completed: r.claimed, // «получено»
    ready: r.done === 1 && r.claimed === 0, // выполнено, можно забрать
  }))
}

export function claimQuest(profileId: number, questId: number) {
  const date = ensureToday(profileId)
  evaluate(profileId, date)
  const row = db().get('SELECT * FROM daily_quests WHERE id = ? AND profile_id = ? AND date = ?', [
    questId,
    profileId,
    date,
  ]) as Row | null
  if (!row || row.claimed || !row.done) return null

  db().run('UPDATE daily_quests SET claimed = 1 WHERE id = ?', [questId])

  // бонус за серию выдаётся один раз в день, вместе с первым забранным заданием
  const streak = getStreak(profileId)
  let bonus = 0
  if (streak.activeToday && !streak.bonusTaken) {
    bonus = bonusFor(streak.streak)
    db().run('INSERT OR IGNORE INTO streak_bonus (profile_id, date, xp) VALUES (?, ?, ?)', [profileId, date, bonus])
  }

  const res = giveXp(profileId, row.xp_reward + bonus)
  notifySoon()
  return res ? { ...res, reward: row.xp_reward, streakBonus: bonus, streak: streak.streak } : null
}