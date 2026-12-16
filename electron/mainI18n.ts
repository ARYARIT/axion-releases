// electron/mainI18n.ts
// Главный процесс не знает язык интерфейса, поэтому сообщения с подстановками он отдаёт
// в «упакованном» виде: ⟦ключ␞{"параметры"}⟧. Интерфейс разворачивает их через tErr() (src/lib/tErr.ts).
// Сообщения без параметров остаются обычным русским текстом: он же является ключом перевода.

export function L(key: string, params?: Record<string, string | number>): string {
  return params ? `⟦${key}␞${JSON.stringify(params)}⟧` : key
}