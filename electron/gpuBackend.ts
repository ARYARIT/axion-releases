// Режим графики окон лаунчера и оверлея: Авто / OpenGL / DirectX 11.
// Переключатели Chromium нужно задать ДО app.whenReady(), поэтому файл импортируется сразу после './dataDir'
// и читает режим из overlay.json синхронно. Смена режима в настройках действует после перезапуска.
//
// Защита от чёрного экрана. Бывает, что драйвер «запускает» режим, но картинка не рисуется (GPU-процесс при этом
// не падает). Поэтому новый режим сначала проходит проверку: при первом запуске в нём показывается системное окно
// (его рисует ОС, а не Chromium, так что оно видно даже при чёрном лаунчере) с вопросом «всё работает?».
//  - «Всё работает»      -> режим запоминается как проверенный;
//  - «Вернуть Авто»      -> откат и перезапуск;
//  - нет ответа 30 секунд -> откат и перезапуск;
//  - лаунчер закрыли, не ответив -> на следующем запуске откат до отрисовки чего-либо.
// Аварийный выход вручную: запуск с флагом --reset-gpu или "gpu": "auto" в overlay.json.
import { app, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type GpuMode = 'auto' | 'opengl' | 'directx'
// старое значение 'vulkan' из прежних конфигов не входит в список и читается как «Авто»
const MODES: GpuMode[] = ['auto', 'opengl', 'directx']
const TRIAL_TIMEOUT_MS = 30_000

const configFile = () => path.join(app.getPath('userData'), 'overlay.json')

function readRaw(): Record<string, unknown> {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf-8'))
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function patchConfig(patch: Record<string, unknown>): boolean {
  try {
    // дописываем в общий конфиг оверлея, не трогая хоткей и тему
    fs.writeFileSync(configFile(), JSON.stringify({ ...readRaw(), ...patch }), 'utf-8')
    return true
  } catch (err) {
    console.error('GPU CONFIG SAVE FAILED:', err)
    return false
  }
}

const isMode = (v: unknown): v is GpuMode => typeof v === 'string' && (MODES as string[]).includes(v)

// выбранный режим отключён и сброшен на «Авто». Хранится в overlay.json, чтобы после перезапуска
// пользователь всё равно увидел, что произошло, пока не нажмёт «Понятно»
export type GpuFail = { mode: GpuMode; reason: string }
export let gpuFail: GpuFail | null = null

const raw0 = readRaw()
// режим, сохранённый в настройках (применится при следующем запуске)
let stored: GpuMode = isMode(raw0.gpu) ? raw0.gpu : 'auto'
// режим, который уже подтверждён пользователем как рабочий
let okMode: GpuMode | null = isMode(raw0.gpuOk) ? raw0.gpuOk : null
// предыдущий запуск в этом режиме уже начинал проверку
const trialStarted = !!(raw0.gpuTrial as { started?: unknown } | undefined)?.started
{
  const f = raw0.gpuFail as { mode?: unknown; reason?: unknown } | undefined
  if (f && isMode(f.mode) && typeof f.reason === 'string') gpuFail = { mode: f.mode, reason: f.reason }
}

function revertToAuto(mode: GpuMode, reason: string) {
  stored = 'auto'
  okMode = null
  gpuFail = { mode, reason }
  patchConfig({ gpu: 'auto', gpuOk: null, gpuTrial: null, gpuFail })
}

// вторая копия лаунчера (первая ещё жива, например в трее) сразу закроется: её проверку и откат не запускаем,
// иначе она испортит состояние, которое ведёт настоящий процесс. Повторный вызов в main.ts безопасен
const ownsInstance = app.requestSingleInstanceLock()

let isTrial = false
if (ownsInstance && stored !== 'auto') {
  if (process.argv.includes('--reset-gpu')) {
    revertToAuto(stored, 'reset')
  } else if (okMode !== stored) {
    if (trialStarted) {
      // прошлый запуск в этом режиме так и не подтвердили (чёрный экран, окно закрыли): откатываем до старта окон
      revertToAuto(stored, 'unconfirmed')
    } else {
      isTrial = true
      patchConfig({ gpuTrial: { mode: stored, started: true } })
    }
  }
}

// режим, с которым процесс реально запущен
export const activeGpuMode: GpuMode = stored

if (activeGpuMode === 'opengl') {
  app.commandLine.appendSwitch('use-angle', 'gl')
} else if (activeGpuMode === 'directx' && process.platform === 'win32') {
  // DirectX 11 через ANGLE: это же штатный режим Chromium на Windows, здесь он просто включается принудительно
  app.commandLine.appendSwitch('use-angle', 'd3d11')
}

export function getGpuMode(): GpuMode {
  return stored
}

export function setGpuMode(mode: unknown): boolean {
  if (!isMode(mode)) return false
  stored = mode
  // пользователь выбрал режим сам: старое сообщение об откате больше не актуально
  gpuFail = null
  if (okMode !== mode) okMode = null
  return patchConfig({ gpu: mode, gpuOk: okMode, gpuTrial: null, gpuFail: null })
}

// Перезапуск для применения режима. В собранной версии это настоящий relaunch. В dev-режиме relaunch нельзя:
// новый Electron запустился бы без dev-сервера Vite (он закрывается вместе с терминалом), поэтому просто выходим,
// а `pnpm dev` запускают заново
export function restartApp() {
  if (app.isPackaged) {
    app.relaunch()
  } else {
    console.log('GPU: режим сохранён. Запусти `pnpm dev` заново, чтобы он применился')
  }
  app.exit(0)
}

export function clearGpuFail() {
  gpuFail = null
  patchConfig({ gpuFail: null })
}

// вызывается из main.ts после createWindow(): при первом запуске нового режима спрашиваем, всё ли в порядке
export function runGpuTrial() {
  if (!isTrial) return
  isTrial = false
  const mode = activeGpuMode
  const names: Record<GpuMode, string> = { auto: 'Авто', opengl: 'OpenGL', directx: 'DirectX 11' }

  const revert = (reason: string) => {
    revertToAuto(mode, reason)
    restartApp()
  }
  const timer = setTimeout(() => revert('timeout'), TRIAL_TIMEOUT_MS)

  dialog
    .showMessageBox({
      type: 'question',
      title: 'Проверка графики',
      message: `Лаунчер запущен в режиме графики ${names[mode]}.`,
      detail:
        'Если окно чёрное или картинка ломается, выбери «Вернуть Авто».\n' +
        `Если не ответить за ${TRIAL_TIMEOUT_MS / 1000} секунд, лаунчер сам вернёт «Авто» и перезапустится.`,
      buttons: ['Всё работает, оставить', 'Вернуть «Авто»'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    .then(({ response }) => {
      clearTimeout(timer)
      if (response === 0) {
        okMode = mode
        patchConfig({ gpuOk: mode, gpuTrial: null })
      } else {
        revert('declined')
      }
    })
    .catch(() => {
      clearTimeout(timer)
      revert('unconfirmed')
    })
}

// страховка на случай явного падения GPU-процесса: на следующем запуске вернём «Авто»
app.on('child-process-gone', (_e, details) => {
  if (details.type !== 'GPU' || activeGpuMode === 'auto') return
  if (!['crashed', 'launch-failed', 'abnormal-exit', 'integrity-failure'].includes(details.reason)) return
  console.error('GPU PROCESS FAILED in mode', activeGpuMode, details.reason)
  revertToAuto(activeGpuMode, details.reason)
})