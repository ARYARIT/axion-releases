import { supabase } from "./supabase";
import { t } from "./i18n";

// Приглашение в игру внутри чата: обычное сообщение с невидимым маркером и JSON в начале текста.
// Старые версии лаунчера покажут просто текст, новые нарисуют карточку (см. GameInviteCard.vue).

export type GameCard = {
  v: 1;
  s: string; // id сессии
  n: string; // название сборки
  mc: string;
  l: string; // загрузчик
  i: string | null; // иконка сборки (ссылка на картинку в хранилище)
};

// Порядок полей важен: SQL (game_card_session) ждёт {"v":1,"s":"<uuid>" в самом начале
const PREFIX = "\u2060NXG1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeGameCard(c: { s: string; n: string; mc: string; l: string; i: string | null }): string {
  return PREFIX + JSON.stringify({ v: 1, s: c.s, n: c.n.slice(0, 40), mc: c.mc, l: c.l, i: c.i });
}

// Картинки принимаем только из хранилища нашего проекта: чужая ссылка могла бы выдать твой IP
const iconBase = () => supabase.storage.from("chat").getPublicUrl("").data.publicUrl;

export function parseGameCard(body: string | null | undefined): GameCard | null {
  if (!body || !body.startsWith(PREFIX)) return null;
  try {
    const j = JSON.parse(body.slice(PREFIX.length)) as Record<string, unknown>;
    if (j.v !== 1 || !UUID.test(String(j.s))) return null;
    const icon = typeof j.i === "string" && j.i.startsWith(iconBase()) ? j.i : null;
    return {
      v: 1,
      s: String(j.s),
      n: String(j.n ?? "").slice(0, 40),
      mc: String(j.mc ?? "").slice(0, 16),
      l: String(j.l ?? "").slice(0, 16),
      i: icon,
    };
  } catch {
    return null;
  }
}

/** Короткий текст для списков и уведомлений, чтобы там не показывался JSON. */
export function gameCardPreview(body: string | null | undefined): string {
  const c = parseGameCard(body);
  return c ? `${t("Приглашение в игру")}: ${c.n}` : "";
}