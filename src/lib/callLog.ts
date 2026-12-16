// src/lib/callLog.ts
// Запись о звонке хранится как обычное сообщение чата, но с особым началом текста.
// Так не нужно менять таблицы в Supabase: интерфейс сам рисует из него карточку.

import { t } from "./i18n";

export const CALL_LOG_PREFIX = "::call::";

export type CallLog = {
  by: string; // кто начал звонок
  n: string; // его ник
  s: number; // время начала (мс)
  e: number; // время конца (мс)
  a: 0 | 1; // 1 = на звонок ответили
};

export function encodeCallLog(log: CallLog): string {
  return CALL_LOG_PREFIX + JSON.stringify(log);
}

export function isCallLog(body: string | null | undefined): boolean {
  return !!body && body.startsWith(CALL_LOG_PREFIX);
}

export function parseCallLog(body: string | null | undefined): CallLog | null {
  if (!isCallLog(body)) return null;
  try {
    const v = JSON.parse(body!.slice(CALL_LOG_PREFIX.length)) as CallLog;
    return typeof v.by === "string" && typeof v.s === "number" && typeof v.e === "number" ? v : null;
  } catch {
    return null;
  }
}

export function formatCallDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return t("{h} ч {m} мин", { h, m });
  if (m) return t("{m} мин {s} с", { m, s });
  return t("{s} с", { s });
}

/** Короткий текст для списка чатов вместо сырого содержимого. */
export function callLogPreview(body: string | null | undefined): string | null {
  if (!isCallLog(body)) return null;
  const log = parseCallLog(body);
  if (!log) return t("Звонок");
  return log.a ? t("Звонок, {d}", { d: formatCallDuration(log.e - log.s) }) : t("Пропущенный звонок");
}