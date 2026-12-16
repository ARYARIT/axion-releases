import { BrowserWindow, ipcMain } from 'electron'

// Живой аватар: 3D-модель в профиле повторяет действия игрока в игре.
// Помощник в игре присылает поле "avatar" вместе с метриками (см. perf.ts), здесь мы его пересылаем в окна лаунчера.
// Пока ни один аватар не открыт (или тумблер выключен), renderer говорит want=false: игре в ответе сообщаем "avatar":false
// и она ничего лишнего не считает и не шлёт.

let wanted = false

/** Нужно ли сейчас присылать данные об игроке (для ответа помощнику на POST) */
export function avatarWanted(): boolean {
  return wanted
}

function broadcast(sample: unknown) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('live-avatar', sample)
  }
}

/** Пересылает состояние игрока в окна. Вызывать для каждого POST помощника, где есть поле avatar */
export function pushAvatar(sample: unknown) {
  if (wanted && sample && typeof sample === 'object') broadcast(sample)
}

/** Игра закрыта или помощник замолчал: аватар возвращается к обычной анимации */
export function clearAvatar() {
  broadcast(null)
}

export function registerLiveAvatar() {
  ipcMain.on('live-avatar:want', (_e, on: unknown) => {
    wanted = on === true
    if (!wanted) clearAvatar()
  })
}
