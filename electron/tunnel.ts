import { ipcMain, type BrowserWindow } from 'electron'
import net from 'node:net'
import { coopCurrent } from './coop'

// Мост между играми и WebRTC-каналами лаунчера. WebRTC живёт в окне лаунчера (src/lib/coopTunnel.ts),
// а TCP-сокеты открываются здесь.
//   гость: слушаем 127.0.0.1:<случайный порт>, туда подключается Minecraft
//   хост: каждое соединение друга превращаем в подключение к открытому миру на 127.0.0.1:<порт мира>
// Куда подключаться на хосте, решает только main (порт из coop.ts), окно лаунчера порт не задаёт.

const MAX_KEY = 120

export function registerTunnel(getWin: () => BrowserWindow | null) {
  const sockets = new Map<string, net.Socket>()
  let server: net.Server | null = null
  let seq = 0

  const send = (channel: string, ...args: unknown[]) => {
    const win = getWin()
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
  }

  const wire = (key: string, s: net.Socket) => {
    sockets.set(key, s)
    s.setNoDelay(true)
    s.on('data', (buf) => send('tunnel:data', key, buf))
    s.on('close', () => {
      if (sockets.get(key) === s) sockets.delete(key)
      send('tunnel:close', key)
    })
    s.on('error', () => s.destroy())
  }

  const closeAll = () => {
    for (const s of sockets.values()) s.destroy()
    sockets.clear()
    server?.close()
    server = null
  }

  ipcMain.handle('tunnel:listen', () => {
    closeAll()
    return new Promise<{ ok: boolean; port?: number; error?: string }>((resolve) => {
      const srv = net.createServer((s) => {
        const key = `c${++seq}`
        wire(key, s)
        send('tunnel:accept', key)
      })
      // on, а не once: ошибка уже слушающего сервера без обработчика роняет главный процесс
      srv.on('error', (err) => resolve({ ok: false, error: err.message }))
      srv.listen(0, '127.0.0.1', () => {
        server = srv
        resolve({ ok: true, port: (srv.address() as net.AddressInfo).port })
      })
    })
  })

  ipcMain.handle('tunnel:connect', (_e, key: string) => {
    if (typeof key !== 'string' || !key || key.length > MAX_KEY) return { ok: false, error: 'bad key' }
    const cur = coopCurrent()
    if (!cur) return { ok: false, error: 'no open world' }
    sockets.get(key)?.destroy()
    wire(key, net.connect({ host: '127.0.0.1', port: cur.port }))
    return { ok: true }
  })

  ipcMain.on('tunnel:write', (_e, key: string, data: Uint8Array) => {
    const s = sockets.get(key)
    if (s && data) s.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength))
  })
  ipcMain.on('tunnel:end', (_e, key: string) => {
    const s = sockets.get(key)
    if (!s) return
    s.end()
    // Minecraft обычно закрывает соединение сам, но если нет, не оставляем сокет висеть
    setTimeout(() => s.destroy(), 5000).unref()
  })
  ipcMain.on('tunnel:pause', (_e, key: string) => sockets.get(key)?.pause())
  ipcMain.on('tunnel:resume', (_e, key: string) => sockets.get(key)?.resume())
  ipcMain.on('tunnel:close-all', () => closeAll())
}