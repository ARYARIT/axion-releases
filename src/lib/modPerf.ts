import type { GraphNode } from './modGraph'
import { t } from './i18n'

// Узел графа; size (байты jar-файла) необязателен, если main-процесс его отдаёт, оценка станет точнее.
export type PerfNode = GraphNode & { size?: number | null }

// Плюс = нагрузка, минус = экономия. Шкала примерно от -10 до 10.
export type Profile = { cpu: number; gpu: number; ram: number; note: string; known: boolean }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// [cpu, gpu, ram, пояснение]. Ключи нормализованы: строчные буквы и цифры без разделителей.
const DB: Record<string, [number, number, number, string]> = {
  // ---------- Ускорители ----------
  sodium: [-2, -9, 0, 'Переписывает рендер мира: главный ускоритель FPS'],
  embeddium: [-2, -8, 0, 'Оптимизация рендера для Forge (аналог Sodium)'],
  rubidium: [-2, -8, 0, 'Оптимизация рендера для Forge (аналог Sodium)'],
  celeritas: [-2, -8, 0, 'Оптимизация рендера чанков'],
  sodiumextra: [0, -2, 0, 'Дополнительные оптимизации Sodium'],
  nothirium: [-1, -4, 0, 'Ускоряет отрисовку чанков (1.12.2)'],
  lithium: [-6, 0, 0, 'Оптимизирует игровую логику, тики и ИИ'],
  radium: [-5, 0, 0, 'Оптимизация игровой логики (порт Lithium)'],
  canary: [-5, 0, 0, 'Оптимизация игровой логики'],
  c2me: [-6, 0, -1, 'Многопоточная генерация и загрузка чанков'],
  noisium: [-3, 0, 0, 'Ускоряет генерацию мира'],
  vmp: [-3, 0, 0, 'Оптимизация сервера и работы с игроками'],
  verymanyplayers: [-3, 0, 0, 'Оптимизация сервера и работы с игроками'],
  ferritecore: [0, 0, -7, 'Сильно снижает расход оперативной памяти'],
  foamfix: [-1, 0, -6, 'Снижает расход памяти и ускоряет загрузку (1.12.2)'],
  modernfix: [-3, 0, -6, 'Меньше памяти, быстрее запуск и загрузка'],
  memoryleakfix: [0, 0, -3, 'Исправляет утечки памяти'],
  vanillafix: [-3, 0, -2, 'Исправляет баги и ускоряет загрузку (1.12.2)'],
  betterfps: [-4, 0, 0, 'Быстрые математические функции (1.12.2)'],
  surge: [-2, 0, 0, 'Ускоряет запуск и загрузку (1.12.2)'],
  phosphor: [-3, 0, 0, 'Быстрое освещение'],
  starlight: [-4, 0, 0, 'Переписанный движок освещения'],
  alfheim: [-4, 0, 0, 'Быстрое освещение (1.12.2)'],
  entityculling: [-3, -4, 0, 'Не рисует сущности, скрытые за стенами'],
  moreculling: [0, -3, 0, 'Отсекает невидимые грани блоков'],
  immediatelyfast: [-3, -4, 0, 'Оптимизирует отрисовку интерфейса и сущностей'],
  dynamicfps: [-3, -4, 0, 'Снижает нагрузку, когда окно игры в фоне'],
  krypton: [-2, 0, 0, 'Оптимизация сетевого стека'],
  smoothboot: [-2, 0, 0, 'Ускоряет запуск'],
  badoptimizations: [-3, -2, 0, 'Набор мелких оптимизаций'],
  clumps: [-2, 0, 0, 'Объединяет шарики опыта'],
  alternatecurrent: [-3, 0, 0, 'Быстрый редстоун'],
  saturn: [0, 0, -3, 'Экономит память'],
  lazydfu: [-1, 0, 0, 'Ускоряет запуск'],
  aireducer: [-3, 0, 0, 'Снижает нагрузку от ИИ мобов'],
  aiimprovements: [-3, 0, 0, 'Оптимизация ИИ мобов'],
  fpsreducer: [-3, -3, -2, 'Снижает нагрузку вдали от игрока и при простое'],

  // ---------- Тяжёлые моды ----------
  iris: [0, 1, 1, 'Поддержка шейдеров (сами шейдеры нагружают видеокарту)'],
  oculus: [0, 1, 1, 'Поддержка шейдеров (сами шейдеры нагружают видеокарту)'],
  create: [4, 3, 4, 'Много механизмов, анимаций и сущностей'],
  mekanism: [4, 2, 5, 'Большие машины и сети труб'],
  appliedenergistics2: [4, 2, 3, 'Сети хранения нагружают тики'],
  ae2: [4, 2, 3, 'Сети хранения нагружают тики'],
  refinedstorage: [3, 1, 2, 'Сети хранения'],
  botania: [3, 3, 3, 'Много эффектов и частиц'],
  twilightforest: [4, 3, 5, 'Огромное измерение и много мобов'],
  biomesoplenty: [3, 1, 4, 'Много биомов и блоков'],
  terralith: [5, 0, 2, 'Тяжёлая генерация мира'],
  tectonic: [5, 0, 2, 'Тяжёлая генерация мира'],
  betterend: [4, 2, 4, 'Расширенный Энд: больше блоков и мобов'],
  betternether: [4, 2, 4, 'Расширенный Незер: больше блоков и мобов'],
  alexsmobs: [4, 3, 4, 'Много мобов со сложными анимациями'],
  alexscaves: [5, 4, 6, 'Тяжёлое измерение, много моделей и эффектов'],
  iceandfire: [5, 4, 5, 'Драконы и сложные сущности'],
  cataclysm: [4, 3, 4, 'Крупные боссы и структуры'],
  immersiveengineering: [3, 3, 3, 'Крупные машины с моделями'],
  tconstruct: [3, 2, 4, 'Много материалов, моделей и рецептов'],
  pneumaticcraft: [4, 2, 3, 'Давление, дроны и машины'],
  thermal: [2, 1, 3, 'Много машин и рецептов'],
  jei: [2, 0, 4, 'Индексирует все рецепты, заметно ест память'],
  justenoughitems: [2, 0, 4, 'Индексирует все рецепты, заметно ест память'],
  roughlyenoughitems: [2, 0, 3, 'Индекс предметов и рецептов'],
  emi: [2, 0, 3, 'Индекс предметов и рецептов'],
  journeymap: [3, 2, 4, 'Карта мира в реальном времени'],
  xaerominimap: [2, 1, 3, 'Миникарта'],
  xaerosminimap: [2, 1, 3, 'Миникарта'],
  xaeroworldmap: [2, 1, 3, 'Карта мира'],
  xaersworldmap: [2, 1, 3, 'Карта мира'],
  voxelmap: [3, 1, 3, 'Миникарта'],
  fancymenu: [2, 1, 3, 'Кастомные меню и анимации'],
  ctm: [0, 1, 2, 'Соединённые текстуры'],
  continuity: [0, 1, 2, 'Соединённые текстуры'],
  lambdynlights: [1, 2, 0, 'Динамическое освещение'],
  dynamiclights: [1, 2, 0, 'Динамическое освещение'],
  arsnouveau: [3, 3, 3, 'Магия, частицы и анимации'],
  apotheosis: [3, 0, 3, 'Много предметов и пересчёта характеристик'],
  valkyrienskies: [8, 4, 5, 'Физика кораблей: очень тяжёлый мод'],
  distanthorizons: [7, 6, 7, 'Дальняя прорисовка: нагружает всё'],
  immersiveportals: [6, 8, 5, 'Сквозные порталы рендерят несколько миров'],
  minecolonies: [6, 2, 4, 'Много жителей и ИИ'],
  chunky: [5, 0, 1, 'Предгенерация мира (нагружает, только пока работает)'],
  kubejs: [2, 0, 4, 'Скрипты и рецепты'],
  crafttweaker: [1, 0, 2, 'Скрипты и рецепты'],
  geckolib: [2, 2, 2, 'Анимации сущностей (библиотека)'],
  sophisticatedbackpacks: [2, 0, 2, 'Рюкзаки с обновлениями'],
  supplementaries: [2, 1, 2, 'Много блоков и сущностей'],
  patchouli: [0, 0, 2, 'Книги и гайды'],
  ftblibrary: [0.5, 0, 2, 'Библиотека интерфейсов'],
  cctweaked: [2, 0, 1, 'Компьютеры и скрипты'],
  computercraft: [2, 0, 1, 'Компьютеры и скрипты'],
  dynamicsurroundings: [4, 2, 3, 'Звуки и эффекты окружения'],
  dynamictrees: [4, 3, 4, 'Деревья как сложные структуры'],
  lycanitesmobs: [5, 3, 5, 'Сотни мобов с моделями и ИИ'],
  srparasites: [4, 2, 3, 'Заражение и массовые мобы'],
  techguns: [3, 4, 4, 'Оружие и модели высокой детализации'],
  mocreatures: [2, 2, 3, 'Много животных и мобов'],
  mowziesmobs: [2, 2, 2, 'Крупные мобы с анимациями'],
  roguelikedungeons: [3, 0, 2, 'Крупные подземелья при генерации'],
  betterquesting: [1, 0, 2, 'Квесты и интерфейсы'],
}

function candidates(n: PerfNode): string[] {
  const base = n.file
    .replace(/(\.disabled|\.jar)+$/gi, '')
    .replace(/[-_ +]v?\d.*$/, '')
  const noLoader = base.replace(/[-_ ](fabric|forge|neoforge|quilt)\b/gi, '')
  return [n.modId ?? '', n.name, base, noLoader].filter(Boolean)
}

export function profileOf(n: PerfNode): Profile {
  for (const c of candidates(n)) {
    const hit = DB[norm(c)]
    if (hit) return { cpu: hit[0], gpu: hit[1], ram: hit[2], note: t(hit[3]), known: true }
  }

  const text = `${n.name} ${n.modId ?? ''}`.toLowerCase()
  if (/optimi|\bfps\b|cull|\blag|boost|reducer|performance/.test(text)) {
    return { cpu: -1.5, gpu: -1, ram: -0.5, note: t('Похоже на оптимизатор (по названию)'), known: false }
  }

  let cpu = 0.25
  let gpu = 0.1
  let ram = 0.4
  if (n.size) {
    ram += Math.min(n.size / 1_500_000, 3)
    cpu += Math.min(n.size / 8_000_000, 1)
  }
  if (/biome|dimension|worldgen|terrain/.test(text)) {
    cpu += 2
    ram += 1.5
  }
  if (/mob|creature|monster|dragon|animal|fauna/.test(text)) {
    cpu += 1.5
    gpu += 1
    ram += 1.5
  }
  if (/shader|light|particle|effect/.test(text)) gpu += 1.5
  if (/map/.test(text)) {
    cpu += 1.5
    gpu += 1
    ram += 2
  }
  return { cpu, gpu, ram, note: t('Нет в базе, приблизительная оценка'), known: false }
}