import { t, intlLocale } from './i18n'

export function duration(sec: number): string {
  if (sec <= 0) return t('0 мин')
  if (sec < 60) return t('меньше минуты')
  if (sec < 3600) return t('{n} мин', { n: Math.round(sec / 60) })
  return t('{n} ч', { n: (sec / 3600).toFixed(1).replace('.0', '') })
}

export function parseDate(s: string): Date {
  return new Date(s.replace(' ', 'T') + 'Z')
}

export function ago(s: string | null): string {
  if (!s) return t('ещё не запускали')
  const diff = Date.now() - parseDate(s).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return t('только что')
  if (min < 60) return t('{n} мин назад', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('{n} ч назад', { n: h })
  const d = Math.floor(h / 24)
  if (d === 1) return t('вчера')
  if (d < 7) return t('{n} дн. назад', { n: d })
  return parseDate(s).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long' })
}

export function fullDate(s: string): string {
  return parseDate(s).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
}

export const loaderName: Record<string, string> = {
  forge: 'Forge',
  fabric: 'Fabric',
  neoforge: 'NeoForge',
  quilt: "Quilt",
  rust: "Rust"
}

export const loaderColor: Record<string, string> = {
  forge: '#f18a3c',
  fabric: '#d8c9a6',
  neoforge: '#a77de0',
  quilt: "#d0679b",
  rust: "#e91010"
}