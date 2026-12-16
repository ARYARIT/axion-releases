import type { Row } from "../build";

// порядок: ru, uk, en, pl, de, es, fr, pt, tr, ja, zh-CN
const rows: Row[] = [
  ["Океан", "Океан", "Ocean", "Ocean", "Ozean", "Océano", "Océan", "Oceano", "Okyanus", "オーシャン", "海洋"],
  ["Лес", "Ліс", "Forest", "Las", "Wald", "Bosque", "Forêt", "Floresta", "Orman", "フォレスト", "森林"],
  ["Фиолет", "Фіолет", "Violet", "Fiolet", "Violett", "Violeta", "Violet", "Violeta", "Mor", "バイオレット", "紫罗兰"],
  ["Алый", "Червоний", "Crimson", "Szkarłat", "Purpurrot", "Carmesí", "Cramoisi", "Carmesim", "Kızıl", "クリムゾン", "绯红"],
  ["Графит", "Графіт", "Graphite", "Grafit", "Graphit", "Grafito", "Graphite", "Grafite", "Grafit", "グラファイト", "石墨"],
  ["Как сейчас", "Як зараз", "As it is now", "Jak teraz", "Wie jetzt", "Como ahora", "Comme actuellement", "Como agora", "Şu anki", "現在のまま", "保持当前"],
  ["Consolas (моноширинный)", "Consolas (моноширинний)", "Consolas (monospace)", "Consolas (stała szerokość)", "Consolas (Festbreite)", "Consolas (monoespaciada)", "Consolas (chasse fixe)", "Consolas (monoespaçada)", "Consolas (sabit genişlik)", "Consolas(等幅)", "Consolas(等宽)"],
  ["Минимум 3 символа", "Мінімум 3 символи", "At least 3 characters", "Co najmniej 3 znaki", "Mindestens 3 Zeichen", "Mínimo 3 caracteres", "3 caractères minimum", "Mínimo de 3 caracteres", "En az 3 karakter", "3文字以上", "至少 3 个字符"],
  ["Максимум 16 символов", "Максимум 16 символів", "At most 16 characters", "Maksymalnie 16 znaków", "Höchstens 16 Zeichen", "Máximo 16 caracteres", "16 caractères maximum", "Máximo de 16 caracteres", "En fazla 16 karakter", "16文字以内", "最多 16 个字符"],
  ["Только латиница, цифры и _", "Лише латиниця, цифри та _", "Latin letters, digits and _ only", "Tylko litery łacińskie, cyfry i _", "Nur lateinische Buchstaben, Ziffern und _", "Solo letras latinas, números y _", "Uniquement lettres latines, chiffres et _", "Apenas letras latinas, números e _", "Yalnızca Latin harfleri, rakamlar ve _", "英字・数字・_ のみ", "仅限拉丁字母、数字和 _"],
];

export default rows;