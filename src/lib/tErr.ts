// src/lib/tErr.ts
// Переводит сообщения, пришедшие из главного процесса (ошибки, прогресс установки, заметки, подписи).
// Использование: tErr(res.error), tErr(progress.message), tErr(item.subtitle), tErr(res.data.note)
import { t } from "./i18n";

const PACKED = /⟦([^␞⟧]*)␞([^⟧]*)⟧/g;

function unpack(s: string): string {
  return s.replace(PACKED, (_m, key: string, json: string) => {
    try {
      return t(key, JSON.parse(json));
    } catch {
      return key;
    }
  });
}

export function tErr(msg: string | null | undefined): string {
  if (!msg) return "";
  const s = unpack(msg);
  const whole = t(s);
  if (whole !== s) return whole;
  // составные сообщения: "CurseForge: ошибка 500. Modrinth: Нужен API-ключ ..."
  return s
    .split(". ")
    .map((part) => {
      const m = /^(CurseForge|Modrinth): ([\s\S]*)$/.exec(part);
      return m ? `${m[1]}: ${t(m[2])}` : t(part);
    })
    .join(". ");
}