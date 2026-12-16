import { t } from "./i18n";

export const emailOk = (e: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

const COMMON = ["password", "12345678", "123456789", "qwerty123", "11111111", "password1"];

export function passwordIssues(p: string): string[] {
  const out: string[] = [];
  if (p.length < 8) out.push(t("минимум 8 символов"));
  if (!/[a-z]/.test(p)) out.push(t("нужна строчная буква"));
  if (!/[A-Z]/.test(p)) out.push(t("нужна заглавная буква"));
  if (!/\d/.test(p)) out.push(t("нужна цифра"));
  if (/\s/.test(p)) out.push(t("без пробелов"));
  if (COMMON.includes(p.toLowerCase())) out.push(t("слишком простой пароль"));
  return out;
}

export function nicknameIssue(n: string): string | null {
  if (n.length < 3) return t("Ник: минимум 3 символа");
  if (n.length > 16) return t("Ник: максимум 16 символов");
  if (!/^[A-Za-z0-9_]+$/.test(n)) return t("Ник: только латиница, цифры и _");
  return null;
}