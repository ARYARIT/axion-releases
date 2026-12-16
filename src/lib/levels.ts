import { t } from './i18n'

export type LevelTier = {
  id: string
  name: string
  from: number
  color: string
  dark: string
  glow: string
}

export const LEVEL_TIERS: LevelTier[] = [
  { id: 'wood', get name() { return t('Дерево') }, from: 1, color: '#9d684a', dark: '#5b3b2b', glow: 'transparent' },
  { id: 'stone', get name() { return t('Камень') }, from: 5, color: '#9aa39b', dark: '#59615b', glow: 'transparent' },
  { id: 'iron', get name() { return t('Железо') }, from: 10, color: '#dfe3e5', dark: '#8d9499', glow: 'transparent' },
  { id: 'gold', get name() { return t('Золото') }, from: 20, color: '#f1c66e', dark: '#a8741f', glow: 'rgba(241, 198, 110, 0.35)' },
  { id: 'emerald', get name() { return t('Изумруд') }, from: 30, color: '#4fd17a', dark: '#1f7a43', glow: 'rgba(79, 209, 122, 0.4)' },
  { id: 'diamond', get name() { return t('Алмаз') }, from: 40, color: '#5fd7e0', dark: '#1f8a94', glow: 'rgba(95, 215, 224, 0.45)' },
  { id: 'netherite', get name() { return t('Незерит') }, from: 50, color: '#8a6a80', dark: '#3a2a36', glow: 'rgba(239, 118, 45, 0.45)' },
]

export function tierFor(level: number): LevelTier {
  let result = LEVEL_TIERS[0]
  for (const tier of LEVEL_TIERS) if (level >= tier.from) result = tier
  return result
}

export function nextTier(level: number): LevelTier | null {
  return LEVEL_TIERS.find((tier) => tier.from > level) ?? null
}