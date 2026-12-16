export type Tier = "bronze" | "silver" | "gold" | "diamond" | "netherite";
export type Metric =
  | "friends"
  | "groups"
  | "messages"
  | "playtime_h"
  | "launches"
  | "screenshots"
  | "packs"
  | "level"
  | "days"
  | "streak";
export type Category = "social" | "play" | "build" | "loyalty";

export type BadgeDef = {
  code: string;
  name: string;
  desc: string;
  tier: Tier;
  xp: number;
  metric: Metric;
  goal: number;
  icon: string;
  cat: Category;
};

export const TIER_ORDER: Tier[] = ["bronze", "silver", "gold", "diamond", "netherite"];

export const TIERS: Record<Tier, { label: string; xp: number; c1: string; c2: string; glow: string }> = {
  bronze: { label: "Бронза", xp: 50, c1: "#e8a06a", c2: "#8a4b17", glow: "rgba(232, 160, 106, 0.65)" },
  silver: { label: "Серебро", xp: 150, c1: "#e6eef3", c2: "#7d93a3", glow: "rgba(190, 215, 235, 0.6)" },
  gold: { label: "Золото", xp: 400, c1: "#ffe27a", c2: "#c08a12", glow: "rgba(255, 210, 80, 0.7)" },
  diamond: { label: "Алмаз", xp: 1000, c1: "#7df3ff", c2: "#1e8fb0", glow: "rgba(90, 235, 255, 0.75)" },
  netherite: { label: "Незерит", xp: 2500, c1: "#d99cff", c2: "#40284f", glow: "rgba(190, 100, 255, 0.8)" },
};

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "social", label: "Общение" },
  { id: "play", label: "Игра" },
  { id: "build", label: "Сборки" },
  { id: "loyalty", label: "Верность" },
];

export const UNITS: Record<Metric, string> = {
  friends: "друзей",
  groups: "групп",
  messages: "сообщений",
  playtime_h: "часов в игре",
  launches: "запусков игры",
  screenshots: "скриншотов",
  packs: "сборок",
  level: "уровень",
  days: "дней с лаунчером",
  streak: "дней подряд",
};

const GLYPHS: Record<string, string> = {
  users:
    '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4.5 2 4.5 4.5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9"/>',
  flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.5 1 2 2 2.5C11 8.5 11 5.5 12 3z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13.5" r="3.5"/>',
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  gem: '<path d="M7 4h10l4 5-9 11L3 9z"/><path d="M3 9h18M9 4l-2 5 5 11M15 4l2 5-5 11"/>',
  rocket:
    '<path d="M12 3c4 2 6 6 5 11l-3 2h-4l-3-2C6 9 8 5 12 3z"/><circle cx="12" cy="10" r="1.8"/><path d="M9 17l-2 4M15 17l2 4"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12L4 7.5M12 12v9"/>',
  calendar: '<rect x="4" y="5" width="16" height="15"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  star: '<path d="M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17l-5.6 3.3 1.2-6.3L3 9.6l6.3-.8z"/>',
  zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  heart: '<path d="M12 20S4 15 4 9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15 12 20 12 20z"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/>',
  pick: '<path d="M4 20l9-9"/><path d="M8 7c3-3 8-3 12 1-4-1-6 0-7 1z"/><path d="M14 11l-3 3"/>',
  mountain: '<path d="M3 20l6-11 4 6 3-4 5 9z"/>',
  flag: '<path d="M5 21V4M5 5h13l-3 4 3 4H5"/>',
  lock: '<rect x="6" y="11" width="12" height="9"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
};

export function glyphSvg(icon: string): string {
  const inner = GLYPHS[icon] ?? GLYPHS.star;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

export const LOCK_SVG = glyphSvg("lock");

const def = (
  code: string,
  cat: Category,
  tier: Tier,
  metric: Metric,
  goal: number,
  icon: string,
  name: string,
  desc: string,
): BadgeDef => ({ code, cat, tier, xp: TIERS[tier].xp, metric, goal, icon, name, desc });

export const BADGES: BadgeDef[] = [
  def("friend_1", "social", "bronze", "friends", 1, "users", "Первый контакт", "Добавь первого друга"),
  def("friend_5", "social", "silver", "friends", 5, "users", "Отряд", "Собери в списке 5 друзей"),
  def("friend_15", "social", "gold", "friends", 15, "heart", "Деревня", "Набери 15 друзей"),
  def("friend_30", "social", "diamond", "friends", 30, "crown", "Столица", "Набери 30 друзей"),
  def("msg_10", "social", "bronze", "messages", 10, "chat", "Первое слово", "Отправь 10 сообщений"),
  def("msg_200", "social", "silver", "messages", 200, "chat", "Болтун", "Отправь 200 сообщений"),
  def("msg_1500", "social", "gold", "messages", 1500, "chat", "Летописец", "Отправь 1500 сообщений"),
  def("group_1", "social", "bronze", "groups", 1, "flag", "Командный игрок", "Вступи в групповой чат или создай свой"),

  def("play_1h", "play", "bronze", "playtime_h", 1, "clock", "Первые шаги", "Проведи в игре 1 час"),
  def("play_10h", "play", "silver", "playtime_h", 10, "hourglass", "Освоился", "Проведи в игре 10 часов"),
  def("play_50h", "play", "gold", "playtime_h", 50, "pick", "Шахтёр", "Проведи в игре 50 часов"),
  def("play_200h", "play", "diamond", "playtime_h", 200, "mountain", "Покоритель Края", "Проведи в игре 200 часов"),
  def("play_1000h", "play", "netherite", "playtime_h", 1000, "trophy", "Легенда Аксиона", "Проведи в игре 1000 часов"),
  def("launch_1", "play", "bronze", "launches", 1, "rocket", "Поехали!", "Запусти игру из лаунчера"),
  def("launch_50", "play", "silver", "launches", 50, "rocket", "Постоянный клиент", "Запусти игру 50 раз"),
  def("shot_1", "play", "bronze", "screenshots", 1, "camera", "Фотограф", "Сделай первый скриншот в игре"),
  def("shot_50", "play", "silver", "screenshots", 50, "camera", "Фоторепортёр", "Накопи 50 скриншотов"),
  def("shot_300", "play", "gold", "screenshots", 300, "camera", "Хроникёр", "Накопи 300 скриншотов"),

  def("pack_1", "build", "bronze", "packs", 1, "cube", "Архитектор", "Создай первую сборку"),
  def("pack_5", "build", "silver", "packs", 5, "cube", "Коллекционер", "Создай 5 сборок"),
  def("pack_15", "build", "gold", "packs", 15, "cube", "Мастер сборок", "Создай 15 сборок"),
  def("level_5", "build", "bronze", "level", 5, "star", "Закалённый", "Достигни 5 уровня"),
  def("level_15", "build", "silver", "level", 15, "shield", "Ветеран", "Достигни 15 уровня"),
  def("level_30", "build", "gold", "level", 30, "zap", "Мастер", "Достигни 30 уровня"),
  def("level_50", "build", "diamond", "level", 50, "gem", "Гроссмейстер", "Достигни 50 уровня"),

  def("day_7", "loyalty", "bronze", "days", 7, "calendar", "Неделя в пути", "Будь с лаунчером 7 дней"),
  def("day_30", "loyalty", "silver", "days", 30, "compass", "Месяц у костра", "Будь с лаунчером 30 дней"),
  def("day_100", "loyalty", "gold", "days", 100, "shield", "Старожил", "Будь с лаунчером 100 дней"),
  def("day_365", "loyalty", "diamond", "days", 365, "crown", "Год в Аксионе", "Будь с лаунчером целый год"),
  def("day_730", "loyalty", "netherite", "days", 730, "gem", "Хранитель Аксиона", "Будь с лаунчером два года"),
  def("streak_3", "loyalty", "bronze", "streak", 3, "flame", "Огонёк", "Заходи в игру 3 дня подряд"),
  def("streak_7", "loyalty", "silver", "streak", 7, "flame", "Неделя огня", "Заходи в игру 7 дней подряд"),
  def("streak_30", "loyalty", "gold", "streak", 30, "flame", "Неугасимый", "Заходи в игру 30 дней подряд"),
  def("streak_100", "loyalty", "diamond", "streak", 100, "flame", "Вечный огонь", "Заходи в игру 100 дней подряд"),
];

export const BADGE_BY_CODE: Record<string, BadgeDef> = Object.fromEntries(BADGES.map((b) => [b.code, b]));