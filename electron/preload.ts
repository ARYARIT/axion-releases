import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.invoke('window-minimize'),
  maximize: () => ipcRenderer.invoke('window-maximize'),
  close: () => ipcRenderer.invoke('window-close'),
  // демонстрация экрана: список экранов/окон и выбор источника для getDisplayMedia
  getScreenSources: () => ipcRenderer.invoke('screen:sources'),
  selectScreenSource: (id: string | null) => ipcRenderer.invoke('screen:select', id),
  onBridgeRequest: (cb: (req: { id: string; kind: string; payload: unknown }) => void) => {
    const handler = (_e: unknown, req: { id: string; kind: string; payload: unknown }) => cb(req)
    ipcRenderer.on('bridge:request', handler)
    return () => ipcRenderer.removeListener('bridge:request', handler)
  },
  bridgeReply: (id: string, result: unknown) => ipcRenderer.send('bridge:reply', id, result),
})

contextBridge.exposeInMainWorld('api', {
  listProfiles: () => ipcRenderer.invoke('profiles:list'),
  createProfile: (nick: string) => ipcRenderer.invoke('profiles:create', nick),
  ensureProfile: (rid: string, nick: string) => ipcRenderer.invoke('profiles:ensure', rid, nick),
  todayQuests: (pid: number) => ipcRenderer.invoke('quests:today', pid),
  completeQuest: (pid: number, qid: number) => ipcRenderer.invoke('quests:complete', pid, qid),
  questStreak: (pid: number) => ipcRenderer.invoke('quests:streak', pid),
  questStreakRemote: (rid: string) => ipcRenderer.invoke('quests:streak-remote', rid),
  questEvent: (rid: string, metric: string, value: number) =>
    ipcRenderer.invoke('quests:event', rid, metric, value),
  onQuestsChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('quests:changed', handler)
    return () => ipcRenderer.removeListener('quests:changed', handler)
  },
  addXp: (pid: number, amount: number) => ipcRenderer.invoke('xp:add', pid, amount),
  addPlaytime: (pid: number, sec: number) => ipcRenderer.invoke('playtime:add', pid, sec),

  listModpacks: (pid: number) => ipcRenderer.invoke('modpacks:list', pid),
  createModpack: (pid: number, input: unknown) => ipcRenderer.invoke('modpacks:create', pid, input),
  updateModpack: (id: number, input: unknown) => ipcRenderer.invoke('modpacks:update', id, input),
  deleteModpack: (id: number) => ipcRenderer.invoke('modpacks:delete', id),
  setModpackFavorite: (id: number, value: boolean) =>
    ipcRenderer.invoke('modpacks:favorite', id, value),

  systemRam: () => ipcRenderer.invoke('system:ram'),
  mcVersions: () => ipcRenderer.invoke('mc:versions'),
  loadersAvailable: (mc: string) => ipcRenderer.invoke('loaders:available', mc),
  loaderVersions: (loader: string) => ipcRenderer.invoke('loaders:versions', loader),

  // opts.join — подключение к миру друга (совместная игра): { join: { host, port } }
  playModpack: (id: number, opts?: unknown) => ipcRenderer.invoke('game:play', id, opts),
  stopGame: () => ipcRenderer.invoke('game:stop'),
  coopSupported: (mc: string, loader: string) => ipcRenderer.invoke('coop:supported', mc, loader),
  // совместная игра: помощник в игре открыл мир (open) или мир закрыт, число игроков
  onCoopState: (cb: (s: unknown) => void) => {
    const handler = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('coop:state', handler)
    return () => ipcRenderer.removeListener('coop:state', handler)
  },
  // приглашение в игру: показать тост в оверлее поверх игры
  overlayInviteToast: (p: unknown) => ipcRenderer.invoke('overlay:invite-toast', p),
  onGameServer: (cb: (s: { host: string; port: number } | null) => void) => {
    const handler = (_e: unknown, s: { host: string; port: number } | null) => cb(s)
    ipcRenderer.on('game:server', handler)
    return () => ipcRenderer.removeListener('game:server', handler)
  },
  openPackFolder: (id: number) => ipcRenderer.invoke('pack:open-folder', id),
  exportMrpack: (id: number) => ipcRenderer.invoke('pack:export-mrpack', id),
  // живой аватар в профиле: просим помощника присылать состояние игрока и получаем его (electron/liveAvatar.ts)
  liveAvatarWant: (on: boolean) => ipcRenderer.send('live-avatar:want', on),
  onLiveAvatar: (cb: (s: unknown) => void) => {
    const handler = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('live-avatar', handler)
    return () => ipcRenderer.removeListener('live-avatar', handler)
  },
  onGameStatus: (cb: (s: unknown) => void) => {
    const handler = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('game:status', handler)
    return () => ipcRenderer.removeListener('game:status', handler)
  },

  contentSearch: (q: unknown) => ipcRenderer.invoke('content:search', q),
  contentInstall: (packId: number, item: unknown, mc: string, loader: string) =>
    ipcRenderer.invoke('content:install', packId, item, mc, loader),
  contentVersions: (item: unknown, mc: string, loader: string) =>
    ipcRenderer.invoke('content:versions', item, mc, loader),
  contentDetails: (item: unknown) => ipcRenderer.invoke('content:details', item),
  contentList: (packId: number, type: string) => ipcRenderer.invoke('content:list', packId, type),
  contentRemove: (packId: number, type: string, name: string) =>
    ipcRenderer.invoke('content:remove', packId, type, name),
  contentToggle: (packId: number, type: string, name: string, enabled: boolean) =>
    ipcRenderer.invoke('content:toggle', packId, type, name, enabled),
  contentGraph: (packId: number) => ipcRenderer.invoke('content:graph', packId),
  contentCategories: () => ipcRenderer.invoke('content:categories'),
  contentImportMap: (packId: number, kind: string) =>
    ipcRenderer.invoke('content:import-map', packId, kind),
  contentCfStatus: () => ipcRenderer.invoke('content:cf-status'),
  contentCfSetKey: (key: string) => ipcRenderer.invoke('content:cf-set-key', key),

  // логи и отчёты о вылете сборки (electron/crash-logs.ts)
  logsList: (packId: number) => ipcRenderer.invoke('logs:list', packId),
  logsRead: (packId: number, kind: string, name: string) =>
    ipcRenderer.invoke('logs:read', packId, kind, name),
  logsDiagnose: (input: unknown) => ipcRenderer.invoke('logs:diagnose', input),

  catalogTags: () => ipcRenderer.invoke('catalog:tags'),
  catalogSearch: (q: unknown) => ipcRenderer.invoke('catalog:search', q),
  catalogDetails: (item: unknown) => ipcRenderer.invoke('catalog:details', item),
  catalogOpen: (url: string) => ipcRenderer.invoke('catalog:open', url),
  catalogInstall: (profileId: number, item: unknown, filters: unknown, key: string) =>
    ipcRenderer.invoke('catalog:install', profileId, item, filters, key),
  onCatalogProgress: (cb: (p: unknown) => void) => {
    const handler = (_e: unknown, p: unknown) => cb(p)
    ipcRenderer.on('catalog:progress', handler)
    return () => ipcRenderer.removeListener('catalog:progress', handler)
  },

  shareEnsureCode: (packId: number) => ipcRenderer.invoke('share:ensure-code', packId),
  shareRegenCode: (packId: number) => ipcRenderer.invoke('share:regen-code', packId),
  shareExport: (packId: number) => ipcRenderer.invoke('share:export', packId),
  shareImport: (profileId: number, manifest: unknown) =>
    ipcRenderer.invoke('share:import', profileId, manifest),
  onShareProgress: (cb: (p: unknown) => void) => {
    const handler = (_e: unknown, p: unknown) => cb(p)
    ipcRenderer.on('share:progress', handler)
    return () => ipcRenderer.removeListener('share:progress', handler)
  },

  msLogin: () => ipcRenderer.invoke('ms:login'),
  msCancel: () => ipcRenderer.invoke('ms:cancel'),
  msLink: (profileId: number, uuid: string) => ipcRenderer.invoke('ms:link', profileId, uuid),
  msStatus: (profileId: number) => ipcRenderer.invoke('ms:status', profileId),
  msLogout: (profileId: number) => ipcRenderer.invoke('ms:logout', profileId),
  onMsDeviceCode: (cb: (d: unknown) => void) => {
    const handler = (_e: unknown, d: unknown) => cb(d)
    ipcRenderer.on('ms:device-code', handler)
    return () => ipcRenderer.removeListener('ms:device-code', handler)
  },
})

// настройки лаунчера (electron/settings.ts)
contextBridge.exposeInMainWorld('settingsApi', {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  pickAsset: (kind: 'image' | 'video' | 'font') => ipcRenderer.invoke('settings:pick-asset', kind),
  pickDir: () => ipcRenderer.invoke('settings:pick-dir'),
  pickJava: () => ipcRenderer.invoke('settings:pick-java'),
  checkJava: (p: string) => ipcRenderer.invoke('settings:check-java', p),
  moveData: (dir: string) => ipcRenderer.invoke('settings:move-data', dir),
  openData: () => ipcRenderer.invoke('settings:open-data'),
  discordPresence: (p: unknown) => ipcRenderer.invoke('discord:presence', p),
})

// скин и плащ аккаунта Microsoft (electron/mojangSkin.ts)
contextBridge.exposeInMainWorld('mojangApi', {
  profile: (uuid: string | null) => ipcRenderer.invoke('mojang:profile', uuid),
  capes: (profileId: number) => ipcRenderer.invoke('mojang:capes', profileId),
  apply: (profileId: number, payload: unknown) => ipcRenderer.invoke('mojang:apply', profileId, payload),
})

// оверлей поверх игры и его горячая клавиша (electron/overlay.ts)
contextBridge.exposeInMainWorld('overlayApi', {
  get: () => ipcRenderer.invoke('overlay:get'),
  theme: () => ipcRenderer.invoke('overlay:theme'),
  setTheme: (t: { accent: string; bg: string; radius: number }) => ipcRenderer.invoke('overlay:set-theme', t),
  setHotkey: (acc: string) => ipcRenderer.invoke('overlay:set-hotkey', acc),
  resetHotkey: () => ipcRenderer.invoke('overlay:reset-hotkey'),
  setGpu: (mode: string) => ipcRenderer.invoke('overlay:set-gpu', mode),
  restart: () => ipcRenderer.invoke('overlay:restart'),
  dismissGpuFail: () => ipcRenderer.invoke('overlay:gpu-dismiss'),
  suspend: (on: boolean) => ipcRenderer.invoke('overlay:suspend', on),
  setPinned: (on: boolean) => ipcRenderer.invoke('overlay:pinned', on),
  peek: (on: boolean) => ipcRenderer.invoke('overlay:peek', on),
  toggle: () => ipcRenderer.invoke('overlay:toggle'),
  close: () => ipcRenderer.invoke('overlay:close'),
  // главный процесс просит оверлей обновить тему и клавишу
  onRefresh: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('overlay:refresh', handler)
    return () => ipcRenderer.removeListener('overlay:refresh', handler)
  },
})

// производительность игры: снимок раз в 0,5 с и радар нагрузки (electron/perf.ts)
contextBridge.exposeInMainWorld('perfApi', {
  get: () => ipcRenderer.invoke('perf:get'),
  setRadar: (on: boolean) => ipcRenderer.invoke('perf:radar', on),
  onTick: (cb: (s: unknown) => void) => {
    const handler = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('perf:tick', handler)
    return () => ipcRenderer.removeListener('perf:tick', handler)
  },
})

// игровые данные: сохранённые точки (electron/perf.ts), сами данные приходят в снимке perfApi
contextBridge.exposeInMainWorld('gameDataApi', {
  points: () => ipcRenderer.invoke('gamedata:points'),
  save: (name?: string) => ipcRenderer.invoke('gamedata:save', name),
  remove: (id: string) => ipcRenderer.invoke('gamedata:delete', id),
})

// голосовой ассистент оверлея (electron/assistant.ts)
contextBridge.exposeInMainWorld('assistantApi', {
  get: () => ipcRenderer.invoke('assistant:get'),
  setContext: (c: unknown) => ipcRenderer.invoke('assistant:set-context', c),
  pttEnable: (on: boolean) => ipcRenderer.invoke('assistant:ptt-enable', on),
  setKey: (key: string) => ipcRenderer.invoke('assistant:set-key', key),
  transcribe: (audio: ArrayBuffer, lang?: string) => ipcRenderer.invoke('assistant:transcribe', audio, lang),
  ask: (p: { question: string; history: unknown[]; lang?: string }) => ipcRenderer.invoke('assistant:ask', p),
  speak: (p: { text: string; voice?: string }) => ipcRenderer.invoke('assistant:speak', p),
  // главный процесс сообщает: клавиша «говорить» нажата (true) или отпущена (false)
  onPtt: (cb: (down: boolean) => void) => {
    const handler = (_e: unknown, down: boolean) => cb(!!down)
    ipcRenderer.on('assistant:ptt', handler)
    return () => ipcRenderer.removeListener('assistant:ptt', handler)
  },
})

// обновления лаунчера (electron/updater.ts)
contextBridge.exposeInMainWorld('updateApi', {
  get: () => ipcRenderer.invoke('update:get'),
  check: () => ipcRenderer.invoke('update:check'),
  download: () => ipcRenderer.invoke('update:download'),
  install: () => ipcRenderer.invoke('update:install'),
  onState: (cb: (s: unknown) => void) => {
    const handler = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('update:state', handler)
    return () => ipcRenderer.removeListener('update:state', handler)
  },
})

// туннель совместной игры между друзьями (electron/tunnel.ts)
contextBridge.exposeInMainWorld('tunnelApi', {
  listen: () => ipcRenderer.invoke('tunnel:listen'),
  connect: (key: string) => ipcRenderer.invoke('tunnel:connect', key),
  write: (key: string, data: Uint8Array) => ipcRenderer.send('tunnel:write', key, data),
  end: (key: string) => ipcRenderer.send('tunnel:end', key),
  pause: (key: string) => ipcRenderer.send('tunnel:pause', key),
  resume: (key: string) => ipcRenderer.send('tunnel:resume', key),
  closeAll: () => ipcRenderer.send('tunnel:close-all'),
  onData: (cb: (key: string, data: Uint8Array) => void) => {
    const handler = (_e: unknown, key: string, data: Uint8Array) => cb(key, data)
    ipcRenderer.on('tunnel:data', handler)
    return () => ipcRenderer.removeListener('tunnel:data', handler)
  },
  onClose: (cb: (key: string) => void) => {
    const handler = (_e: unknown, key: string) => cb(key)
    ipcRenderer.on('tunnel:close', handler)
    return () => ipcRenderer.removeListener('tunnel:close', handler)
  },
  onAccept: (cb: (key: string) => void) => {
    const handler = (_e: unknown, key: string) => cb(key)
    ipcRenderer.on('tunnel:accept', handler)
    return () => ipcRenderer.removeListener('tunnel:accept', handler)
  },
})

contextBridge.exposeInMainWorld('friendsApi', {
  call: (kind: string, payload?: unknown) => ipcRenderer.invoke('ovfr', kind, payload ?? {}),
})

contextBridge.exposeInMainWorld('serversApi', {
  call: (kind: string, payload?: unknown) => ipcRenderer.invoke('ovsv', kind, payload ?? {}),
})

contextBridge.exposeInMainWorld('recApi', {
  prepare: (p: unknown) => ipcRenderer.invoke('rec:prepare', p),
  begin: (p: unknown) => ipcRenderer.invoke('rec:begin', p),
  chunk: (data: ArrayBuffer) => ipcRenderer.send('rec:chunk', data),
  end: (p: unknown) => ipcRenderer.invoke('rec:end', p),
  protect: (on: boolean) => ipcRenderer.invoke('rec:protect', on),
  list: () => ipcRenderer.invoke('rec:list'),
  open: (name: string) => ipcRenderer.invoke('rec:open', name),
  reveal: (name: string) => ipcRenderer.invoke('rec:reveal', name),
  remove: (name: string) => ipcRenderer.invoke('rec:delete', name),
  folder: () => ipcRenderer.invoke('rec:folder'),
  url: () => ipcRenderer.invoke('rec:url'),
  thumb: (name: string) => ipcRenderer.invoke('rec:thumb', name),
  thumbSave: (name: string, data: string) => ipcRenderer.invoke('rec:thumb-save', name, data),
})

contextBridge.exposeInMainWorld('musicApi', {
  setActive: (on: boolean) => ipcRenderer.invoke('media:music-active', on),
  track: () => ipcRenderer.invoke('media:track'),
})

contextBridge.exposeInMainWorld('ovsApi', {
  get: () => ipcRenderer.invoke('ovset:get'),
  setKey: (which: string, acc: string) => ipcRenderer.invoke('ovset:set-key', which, acc),
  resetKey: (which: string) => ipcRenderer.invoke('ovset:reset-key', which),
  capture: (on: boolean) => ipcRenderer.invoke('ovset:capture', on),
  set: (p: unknown) => ipcRenderer.invoke('ovset:set', p),
  pickDir: () => ipcRenderer.invoke('ovset:pick-dir'),
  resetDir: () => ipcRenderer.invoke('ovset:reset-dir'),
})

contextBridge.exposeInMainWorld('badgesApi', {
  list: (pid: number) => ipcRenderer.invoke('badge:list', pid),
  unlock: (pid: number, code: string, xp: number) => ipcRenderer.invoke('badge:unlock', pid, code, xp),
  notify: (p: unknown) => ipcRenderer.invoke('badge:notify', p),
})

contextBridge.exposeInMainWorld('shotsApi', {
  list: () => ipcRenderer.invoke('shots:list'),
  thumb: (id: string) => ipcRenderer.invoke('shots:thumb', id),
  full: (id: string) => ipcRenderer.invoke('shots:full', id),
  copy: (id: string) => ipcRenderer.invoke('shots:copy', id),
  reveal: (id: string) => ipcRenderer.invoke('shots:reveal', id),
  remove: (id: string) => ipcRenderer.invoke('shots:remove', id),
  targets: () => ipcRenderer.invoke('shots:targets'),
  share: (p: { id: string; to: { type: 'friend' | 'group'; id: string | number }; caption: string }) =>
    ipcRenderer.invoke('shots:share', p),
})

// мод скинов в сборках (electron/skinLoader.ts)
contextBridge.exposeInMainWorld('skinsApi', {
  setConfig: (cfg: { base: string; enabled: boolean }) => ipcRenderer.invoke('skins:config', cfg),
})