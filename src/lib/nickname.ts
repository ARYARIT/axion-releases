import { supabase } from "./supabase";
import { t } from "./i18n";

export const NICK_COOLDOWN_DAYS = 30;
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;

// те же правила, что и на сервере (supabase/change_nickname.sql)
export function validateNickname(raw: string): string | null {
  const n = raw.trim();
  if (n.length < 3) return t("Минимум 3 символа");
  if (n.length > 16) return t("Максимум 16 символов");
  if (!NICK_RE.test(n)) return t("Только латиница, цифры и _");
  return null;
}

// true = свободен, false = занят, null = не удалось проверить
export async function checkNicknameAvailable(nick: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("nickname_free", { nick: nick.trim() });
  if (error) {
    console.error("nickname_free:", error.message);
    return null;
  }
  return data === true;
}

// когда можно менять ник в следующий раз (null = можно сейчас)
export async function getNicknameStatus(): Promise<Date | null> {
  const { data, error } = await supabase.rpc("my_nickname_status");
  if (error) {
    console.error("my_nickname_status:", error.message);
    return null;
  }
  const next = (data as { next_change_at?: string | null } | null)?.next_change_at;
  return next ? new Date(next) : null;
}

export type ChangeNicknameResult =
  | { ok: true; nickname: string; next_change_at: string }
  | { ok: false; error: string; next_change_at?: string | null };

export async function changeNickname(nick: string): Promise<ChangeNicknameResult> {
  const { data, error } = await supabase.rpc("change_nickname", { new_nick: nick.trim() });
  if (error) return { ok: false, error: error.message };
  return data as ChangeNicknameResult;
}