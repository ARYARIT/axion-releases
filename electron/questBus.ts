type Game = { profileId?: number; mc: string; loader: string; packId: number }

let game: Game | null = null

export function setQuestGame(g: Game | null) {
  if (g) game = g
}

export async function emitQuest(metric: string, value = 1) {
  const g = game
  if (!g || typeof g.profileId !== 'number') return
  const v = Math.max(1, Math.min(Math.round(value), 86400))
  try {
    const db = await import('./db')
    const q = db.quests as unknown as { recordEvent: (...a: unknown[]) => unknown }
    q.recordEvent(g.profileId, metric, v, { mc: g.mc, loader: g.loader, packId: g.packId, night: new Date().getHours() < 5 })
  } catch (err) {
    console.error('QUEST EMIT FAILED:', metric, err)
  }
}