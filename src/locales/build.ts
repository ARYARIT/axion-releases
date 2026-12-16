export const LANG_IDS = ["ru", "uk", "en", "pl", "de", "es", "fr", "pt", "tr", "ja", "zh-CN"] as const;
export type Lang = (typeof LANG_IDS)[number];

export const LANG_NAMES: Record<Lang, string> = {
  ru: "Русский",
  uk: "Українська",
  en: "English",
  pl: "Polski",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  pt: "Português",
  tr: "Türkçe",
  ja: "日本語",
  "zh-CN": "简体中文",
};

export const INTL_LOCALES: Record<Lang, string> = {
  ru: "ru-RU",
  uk: "uk-UA",
  en: "en-US",
  pl: "pl-PL",
  de: "de-DE",
  es: "es-ES",
  fr: "fr-FR",
  pt: "pt-BR",
  tr: "tr-TR",
  ja: "ja-JP",
  "zh-CN": "zh-CN",
};

export type Row = string[];
export type Params = Record<string, string | number | undefined | null>;

import core from "./parts/core";
import profile from "./parts/profile";
import home from "./parts/home";
import social from "./parts/social";
import content from "./parts/content";
import profileModal from "./parts/profileModal";
import packDetails from "./parts/packDetails";
import groupMembersPanel from "./parts/groupMembersPanel";
import authScreen from "./parts/authScreen";
import callOverlay from "./parts/callOverlay";
import callPanel from "./parts/callPanel";
import crashLogViewer from "./parts/crashLogViewer";
import dependencyTree from "./parts/dependencyTree";
import emojiPicker from "./parts/emojiPicker";
import gifPicker from "./parts/gifPicker";
import importCodeModal from "./parts/importCodeModal";
import modMetrics from "./parts/modMetrics";
import offline from "./parts/offline";
import shareCodeModal from "./parts/shareCodeModal";
import skinViewer3D from "./parts/skinViewer3D";
import soundcloud from "./parts/soundcloud";
import callsFormat from "./parts/callsFormat";
import libMisc from "./parts/libMisc";
import modPerfNotes from "./parts/modPerfNotes";
import libStrings from "./parts/libStrings";
import mainStrings from "./parts/mainStrings";
import horizon from "./parts/horizon";
import profileTheme from "./parts/profileTheme";
import overlay from "./parts/overlay";
import missing from "./parts/missing";
import support from "./parts/support";

const PARTS: Row[][] = [support, libStrings, mainStrings, core, skinViewer3D, shareCodeModal, profile, home, social, content, profileModal, packDetails, groupMembersPanel, authScreen, callOverlay, callPanel, crashLogViewer, dependencyTree, emojiPicker, gifPicker, importCodeModal, modMetrics, offline, soundcloud, callsFormat, libMisc, modPerfNotes, horizon, profileTheme, overlay, missing];

// Словарь языка собирается при первом обращении, а не для всех 11 языков сразу при запуске:
// лаунчеру нужны только выбранный язык и английский как запасной.
const dicts: Record<string, Record<string, string>> = {};
function dictOf(lang: string): Record<string, string> | undefined {
  const col = (LANG_IDS as readonly string[]).indexOf(lang);
  if (col < 1) return undefined;
  let d = dicts[lang];
  if (!d) {
    d = dicts[lang] = {};
    for (const part of PARTS) for (const row of part) if (row[col]) d[row[0]] = row[col];
  }
  return d;
}

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANG_IDS as readonly string[]).includes(v);
}

// Язык по умолчанию = язык системы (в Electron на Windows это язык интерфейса Windows).
// Берём первый язык из списка, который у нас есть; если ни одного нет, то русский.
// system: необязательный список из главного процесса (app.getPreferredSystemLanguages()), он точнее navigator.
export function detectLang(system?: string[]): Lang {
  const nav = typeof navigator !== "undefined" ? [...(navigator.languages ?? []), navigator.language] : [];
  for (const raw of [...(system ?? []), ...nav]) {
    if (!raw) continue;
    const l = raw.toLowerCase().replace("_", "-");
    if (l.startsWith("zh")) return "zh-CN";
    const base = l.split("-")[0];
    if (isLang(base)) return base;
  }
  return "ru";
}

function fill(s: string, params?: Params) {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in params && params[k] != null ? String(params[k]) : m));
}

export function translate(lang: string, key: string, params?: Params): string {
  const s = lang === "ru" ? key : (dictOf(lang)?.[key] ?? dictOf("en")?.[key] ?? key);
  return fill(s, params);
}

const CATS: Record<string, string[]> = {
  ru: ["one", "few", "many"],
  uk: ["one", "few", "many"],
  pl: ["one", "few", "many"],
  ja: ["other"],
  "zh-CN": ["other"],
};

export function translatePlural(lang: string, key: string, n: number, params?: Params): string {
  const src = lang === "ru" ? key : (dictOf(lang)?.[key] ?? dictOf("en")?.[key] ?? key);
  const forms = src.split("|");
  const cats = CATS[lang] ?? ["one", "other"];
  let i = cats.indexOf(new Intl.PluralRules(lang).select(n));
  if (i < 0) i = cats.length - 1;
  return fill(forms[Math.min(i, forms.length - 1)], { n, ...params });
}