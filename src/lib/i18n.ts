import { watch } from "vue";
import { mainApi, ui } from "./settings";
import {
  INTL_LOCALES,
  LANG_IDS,
  LANG_NAMES,
  isLang,
  translate,
  translatePlural,
  type Lang,
  type Params,
} from "../locales/build";

export const LANGS = LANG_IDS.map((id) => ({ id, name: LANG_NAMES[id] }));

export function t(key: string, params?: Params): string {
  return translate(ui.lang, key, params);
}

export function tp(key: string, n: number, params?: Params): string {
  return translatePlural(ui.lang, key, n, params);
}

export function intlLocale(): string {
  return INTL_LOCALES[(isLang(ui.lang) ? ui.lang : "en") as Lang];
}

watch(
  () => ui.lang,
  (l) => {
    if (!isLang(l)) {
      ui.lang = "en";
      return;
    }
    document.documentElement.lang = l;
    mainApi()?.set({ lang: l });
  },
  { immediate: true },
);
