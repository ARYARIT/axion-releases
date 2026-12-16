// src/lib/mcItems.ts
// Иконки предметов для статуса: 16×16 пикселей, нарисованы специально для лаунчера
// (это не текстуры Mojang). Строка = ряд, символ = ключ цвета из palette, точка = прозрачно.
import { t } from "./i18n";

export type McItem = {
  id: string;
  label: string;
  ench: boolean; // зачарованный предмет: светится
  rows: string[];
  palette: Record<string, string>;
};

export const MC_ITEMS: McItem[] = [
  {
    "id": "diamond_pickaxe",
    get label() { return t("Алмазная кирка"); },
    "ench": false,
    "rows": [
      "................",
      "......kkkk......",
      ".....kwwcckkk...",
      "....kwwcccccck..",
      "....kckkkkccck..",
      ".....k...kkcdk..",
      "........khhkddk.",
      ".......khhk.kdk.",
      "......khhk...k..",
      ".....khhk.......",
      "....khhk........",
      "...khhk.........",
      "..khhk..........",
      ".khhk...........",
      "..kk............",
      "................"
    ],
    "palette": {
      "h": "#8a5a2b",
      "c": "#4ee3d6",
      "w": "#e6fffc",
      "d": "#1b9e92",
      "k": "#0a3a36"
    }
  },
  {
    "id": "diamond_sword",
    get label() { return t("Алмазный меч"); },
    "ench": false,
    "rows": [
      "................",
      "............kk..",
      "...........kcck.",
      "..........kwcck.",
      ".........kccck..",
      "........kwcck...",
      ".......kccck....",
      "......kwcck.....",
      "...kkkccck......",
      "..kggwcck.......",
      "...kggck........",
      "..kccggk........",
      "..kchkggk.......",
      ".khhk.kggk......",
      "khhk...kk.......",
      "khk............."
    ],
    "palette": {
      "c": "#4ee3d6",
      "w": "#e6fffc",
      "g": "#6b6b6b",
      "h": "#8a5a2b",
      "k": "#0a3a36"
    }
  },
  {
    "id": "enchanted_book",
    get label() { return t("Зачарованная книга"); },
    "ench": true,
    "rows": [
      "................",
      "................",
      "...kkkkkkkkkk...",
      "..knnbbbbbbbbk..",
      "..knnbbbbbbbbk..",
      "..knnbbbbbbbbk..",
      "..knnbpppppbbk..",
      "..knnbpppppbbk..",
      "..knnbbbbbbbbk..",
      "..knnbppppbbbk..",
      "..knnbbbbbpbbk..",
      "..knnbbbbbbbbk..",
      "..knnbbbbbbbbk..",
      "..knnwwwwwwwwk..",
      "...kkkkkkkkkk...",
      "................"
    ],
    "palette": {
      "b": "#7a4a2a",
      "n": "#5a331b",
      "w": "#efe6d0",
      "p": "#c07bff",
      "k": "#2a170a"
    }
  },
  {
    "id": "notch_apple",
    get label() { return t("Яблоко Нотча"); },
    "ench": true,
    "rows": [
      "................",
      ".........kk.....",
      "........kggk....",
      ".......ksgk.....",
      ".......ksk......",
      ".....kkyyykk....",
      "....kywyyyyyk...",
      "...kywwyyyyyyk..",
      "...kywyyyypyyk..",
      "..kyyypyyyyyook.",
      "..kyyyyyyyypook.",
      "...kyyypyyoook..",
      "...kyyyyypoook..",
      "....kyyyooook...",
      ".....kkoookk....",
      ".......kkk......"
    ],
    "palette": {
      "y": "#f6d34a",
      "o": "#d19a1a",
      "w": "#fff3b0",
      "s": "#6b4423",
      "g": "#4fa040",
      "p": "#c07bff",
      "k": "#4a3306"
    }
  },
  {
    "id": "golden_apple",
    get label() { return t("Золотое яблоко"); },
    "ench": false,
    "rows": [
      "................",
      ".........kk.....",
      "........kggk....",
      ".......ksgk.....",
      ".......ksk......",
      ".....kkyyykk....",
      "....kywyyyyyk...",
      "...kywwyyyyyyk..",
      "...kywyyyyyyyk..",
      "..kyyyyyyyyyook.",
      "..kyyyyyyyyoook.",
      "...kyyyyyyoook..",
      "...kyyyyyooook..",
      "....kyyyooook...",
      ".....kkoookk....",
      ".......kkk......"
    ],
    "palette": {
      "y": "#f6d34a",
      "o": "#d19a1a",
      "w": "#fff3b0",
      "s": "#6b4423",
      "g": "#4fa040",
      "k": "#4a3306"
    }
  },
  {
    "id": "diamond",
    get label() { return t("Алмаз"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      "....kkkkkk......",
      "...kcccccck.....",
      "..kccwwcccck....",
      ".kccwwcccccck...",
      ".kcdwddddddddk..",
      "..kccwccddddk...",
      "...kccccdddk....",
      "....kcccddk.....",
      ".....kccddk.....",
      "......kcdk......",
      ".......kk.......",
      "................",
      "................",
      "................"
    ],
    "palette": {
      "c": "#4ee3d6",
      "w": "#e6fffc",
      "d": "#1b9e92",
      "k": "#0a3a36"
    }
  },
  {
    "id": "emerald",
    get label() { return t("Изумруд"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      "....kkkkkk......",
      "...kcccccck.....",
      "..kccwwcccck....",
      ".kccwwcccccck...",
      ".kcdwddddddddk..",
      "..kccwccddddk...",
      "...kccccdddk....",
      "....kcccddk.....",
      ".....kccddk.....",
      "......kcdk......",
      ".......kk.......",
      "................",
      "................",
      "................"
    ],
    "palette": {
      "c": "#3fd66a",
      "w": "#d9ffe4",
      "d": "#139a3a",
      "k": "#073d17"
    }
  },
  {
    "id": "redstone",
    get label() { return t("Красная пыль"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      "................",
      "................",
      "......kk........",
      ".....krrkk......",
      "....krwrrrk.....",
      "....kkkrrwrk....",
      "...krkrrrkkrk...",
      "....krrrdrdk....",
      ".....krrrdrk....",
      "......kdkkk.....",
      ".......k........",
      "................",
      "................",
      "................"
    ],
    "palette": {
      "r": "#e02a2a",
      "w": "#ff8c8c",
      "d": "#8a1010",
      "k": "#3a0707"
    }
  },
  {
    "id": "torch",
    get label() { return t("Факел"); },
    "ench": false,
    "rows": [
      ".......kk.......",
      "......kfyk......",
      "......kffk......",
      ".....kfyyfk.....",
      ".....kfyyfk.....",
      ".....kfyyfk.....",
      "......kffk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      "......khgk......",
      ".......kk......."
    ],
    "palette": {
      "h": "#a9783a",
      "g": "#7a5224",
      "f": "#f5842a",
      "y": "#ffe07a",
      "k": "#3a2406"
    }
  },
  {
    "id": "ender_pearl",
    get label() { return t("Жемчуг Края"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      ".......kkk......",
      ".....kkeeekk....",
      "....keeeeeeek...",
      "...keeeweeeeek..",
      "...keeweeeeeek..",
      "..keeeweeemeeek.",
      "..keeeeeemeeedk.",
      "..keeeeemmeeddk.",
      "...keeemeeeddk..",
      "...keeeeeedddk..",
      "....keeeedddk...",
      ".....kkeddkk....",
      ".......kkk......",
      "................"
    ],
    "palette": {
      "e": "#1f8f7a",
      "d": "#0f5a4c",
      "w": "#8affe4",
      "m": "#0a2f4a",
      "k": "#05211a"
    }
  },
  {
    "id": "tnt",
    "label": "TNT",
    "ench": false,
    "rows": [
      "................",
      "................",
      "..kkkkkkkkkkkk..",
      ".kdrrdrrdrrdrrk.",
      ".kdrrdrrdrrdrrk.",
      ".kdrrdrrdrrdrrk.",
      ".kwwwwwwwwwwwwk.",
      ".kwkkwkwkwkkwwk.",
      ".kwkwwkkkwwkwwk.",
      ".kwkwwkwkwwkwwk.",
      ".kwwwwwwwwwwwwk.",
      ".kdrrdrrdrrdrrk.",
      ".kdrrdrrdrrdrrk.",
      ".kdrrdrrdrrdrrk.",
      "..kkkkkkkkkkkk..",
      "................"
    ],
    "palette": {
      "r": "#d63a2a",
      "d": "#a02416",
      "w": "#e9e2d0",
      "k": "#2a0d08"
    }
  },
  {
    "id": "heart",
    get label() { return t("Сердце"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      "................",
      "....kkkk.kkkk...",
      "...kwwrrkrrrrk..",
      "..krwrrrrrrrrrk.",
      "..krrrrrrrrrrrk.",
      ".krrrrrrrrrrrrk.",
      "..krrrrrrrdrrk..",
      "...krrrrrrdrk...",
      "....krrrrdrk....",
      ".....krrdrk.....",
      "......krrk......",
      ".......kk.......",
      "................",
      "................"
    ],
    "palette": {
      "r": "#e23b3b",
      "w": "#ff9c9c",
      "d": "#a31919",
      "k": "#3a0707"
    }
  },
  {
    "id": "potion",
    get label() { return t("Зелье"); },
    "ench": false,
    "rows": [
      "................",
      "......kkkk......",
      ".....khhhhk.....",
      "......kwwk......",
      "......kwwk......",
      "......kqqk......",
      "......kqqkk.....",
      ".....kqqqqqk....",
      "....kqqwqqqqk...",
      "...kqqwqqqqqqk..",
      "...kqqwqqqqqqk..",
      "...kqqqqqqqqqk..",
      "....kqqqqddqk...",
      ".....kqqqqqk....",
      "......kkkkk.....",
      "................"
    ],
    "palette": {
      "q": "#d94bd0",
      "d": "#8a2a84",
      "w": "#f2c1ef",
      "h": "#8a5a2b",
      "k": "#2a0b28"
    }
  },
  {
    "id": "netherite_ingot",
    get label() { return t("Незеритовый слиток"); },
    "ench": false,
    "rows": [
      "................",
      "................",
      "................",
      "................",
      "......kkkkkkkk..",
      ".....kllllllldk.",
      "....klnnnnnndk..",
      "....kllllnnndk..",
      "...klnnnnnndk...",
      "...klnnnnnndk...",
      "..klnnnnnndk....",
      "..klnnnnnndk....",
      "...kkkkkkkk.....",
      "................",
      "................",
      "................"
    ],
    "palette": {
      "n": "#4a3f44",
      "l": "#6f6168",
      "d": "#2c2429",
      "k": "#120d10"
    }
  }
];

export const mcItem = (id: string): McItem | undefined => MC_ITEMS.find((i) => i.id === id);

// Быстрые эмодзи для выбора. Любой другой можно вставить вручную (на Windows: Win + .).
export const QUICK_EMOJI = [
  "⛏️", "⚔️", "🏹", "🛡️", "🔥", "💎", "🧱", "🪵", "🌲", "🌾", "🐄", "🐺",
  "🐉", "👾", "🎮", "🕹️", "💻", "🛠️", "⚙️", "🧪", "📖", "🗺️", "🧭", "🏰",
  "🚀", "🌙", "☀️", "⭐", "❤️", "💤", "🎧", "🍕", "☕", "🎉", "😎", "🤔",
];