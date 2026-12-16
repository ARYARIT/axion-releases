// Какие игры запущены лаунчером прямо сейчас. Оверлей открывается только поверх запущенной игры.
const games = new Map<number, number>() // метка запуска -> pid процесса игры
let seq = 0

export function gameStarted(pid: number): number {
  const token = ++seq
  games.set(token, pid)
  return token
}

export function gameStopped(token: number) {
  games.delete(token)
}

export const anyGameRunning = () => games.size > 0

export const isGamePid = (pid: number) => pid > 0 && [...games.values()].includes(pid)