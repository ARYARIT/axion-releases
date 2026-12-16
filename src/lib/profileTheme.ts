import { THEMES, accentScale, ink } from "./settings";

// Тема, которую игрок выбрал именно для своего профиля. Её видят все, кто открывает профиль.
// Тема самого лаунчера (Настройки) от этого не зависит. null = своей темы нет: профиль в теме зрителя.
export type ProfileTheme = { id: string; accent?: string };

const HEX = /^#[0-9a-fA-F]{6}$/;

// У темы «Axion» panel / line / deep не заданы (их даёт appearance.css), а у зрителя может стоять другая тема.
// Поэтому для профиля с «Axion» подставляем эти значения явно. Подправьте под appearance.css, если они там другие.
const AXION_BASE = { panel: "#1a1113", line: "#3a2a22", deep: "#080405" };

// Проверка данных с сервера: неизвестная тема или кривой цвет не должны ломать чужой профиль
export function cleanTheme(raw: unknown): ProfileTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !THEMES.some((t) => t.id === r.id)) return null;
  const accent = typeof r.accent === "string" && HEX.test(r.accent) ? r.accent.toLowerCase() : undefined;
  return accent ? { id: r.id, accent } : { id: r.id };
}

// Достать тему из объекта оформления профиля (styleOf(...))
export const themeOf = (style: unknown): ProfileTheme | null =>
  cleanTheme((style as { theme?: unknown } | null | undefined)?.theme);

export const sameTheme = (a: ProfileTheme | null, b: ProfileTheme | null) =>
  (a?.id ?? "") === (b?.id ?? "") && (a?.accent ?? "") === (b?.accent ?? "");

// CSS-переменные для корня профиля (:style). Для null пусто, и профиль остаётся в теме зрителя.
export function themeVars(theme: ProfileTheme | null): Record<string, string> {
  const th = theme ? THEMES.find((t) => t.id === theme.id) : undefined;
  if (!theme || !th) return {};
  const accent = theme.accent ?? th.accent;
  return {
    "--accent": accent,
    "--accent-ink": ink(accent),
    "--bg": th.bg,
    "--panel": th.panel ?? AXION_BASE.panel,
    "--line": th.line ?? AXION_BASE.line,
    "--bg-deep": th.deep ?? AXION_BASE.deep,
    "--deco": accent,
    ...accentScale(accent),
  };
}