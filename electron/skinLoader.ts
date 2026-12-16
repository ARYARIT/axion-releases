// Мод CustomSkinLoader: ставим в сборку и направляем на хранилище скинов Axion,
// чтобы свои скины и плащи были видны в игре (в том числе при входе без Microsoft).
import { app, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fetchJson, type Report } from './net'
import { install, instanceDir } from './content'

const CSL_ID = 'idMHQ4n2' // CustomSkinLoader на Modrinth
const MODRINTH = 'https://api.modrinth.com/v2'

type Cfg = { base: string; enabled: boolean }
const cfgFile = () => path.join(app.getPath('userData'), 'skin-loader.json')

export function readCfg(): Cfg {
  try {
    const j = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'))
    return { base: typeof j.base === 'string' ? j.base : '', enabled: j.enabled !== false }
  } catch {
    return { base: '', enabled: true }
  }
}

function modLoaders(loader: string, mc: string): string[] {
  if (loader === 'quilt') return ['quilt', 'fabric']
  if (loader === 'neoforge' && mc === '1.20.1') return ['neoforge', 'forge']
  return [loader]
}

// обязательные зависимости мода для этой версии игры (например, Fabric API), иначе игра не запустится
async function requiredDeps(mc: string, loader: string): Promise<string[]> {
  const q = `game_versions=${encodeURIComponent(JSON.stringify([mc]))}&loaders=${encodeURIComponent(JSON.stringify(modLoaders(loader, mc)))}`
  const versions = await fetchJson<{ dependencies?: { project_id: string | null; dependency_type: string }[] }[]>(
    `${MODRINTH}/project/${CSL_ID}/version?${q}`,
  )
  return (versions[0]?.dependencies ?? [])
    .filter((d) => d.dependency_type === 'required' && d.project_id)
    .map((d) => d.project_id as string)
}

function entry(base: string) {
  return {
    name: 'Axion',
    type: 'Legacy',
    checkPNG: false,
    skin: `${base}/skins/{USERNAME}.png`,
    model: 'auto',
    cape: `${base}/capes/{USERNAME}.png`,
    elytra: `${base}/elytras/{USERNAME}.png`,
  }
}

// наша запись всегда первая в loadlist, остальные настройки игрока не трогаем
function writeConfig(gameDir: string, base: string) {
  const dir = path.join(gameDir, 'CustomSkinLoader')
  const file = path.join(dir, 'CustomSkinLoader.json')
  fs.mkdirSync(dir, { recursive: true })
  let cfg: any = null
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}
  const mine = entry(base)
  if (!cfg || !Array.isArray(cfg.loadlist)) {
    cfg = { enable: true, loadlist: [mine, { name: 'Mojang', type: 'MojangAPI' }] }
  } else {
    cfg.loadlist = [mine, ...cfg.loadlist.filter((x: any) => x?.name !== 'Axion' && x?.name !== 'NexusMC')]
  }
  const text = JSON.stringify(cfg, null, 2)
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text)
}

export async function ensureSkinLoader(packId: number, loader: string, mc: string, report: Report) {
  const cfg = readCfg()
  if (!cfg.enabled || !cfg.base) return
  const gameDir = instanceDir(packId)
  const mods = path.join(gameDir, 'mods')
  // любой файл с таким именем (в том числе выключенный .off) считаем решением игрока и не трогаем
  const have = fs.existsSync(mods) && fs.readdirSync(mods).some((f) => /customskinloader/i.test(f))
  if (!have) {
    report('Устанавливаю мод для скинов…', 96)
    for (const id of await requiredDeps(mc, loader)) {
      await install(packId, { id, type: 'mod', source: 'modrinth' }, mc, loader)
    }
    await install(packId, { id: CSL_ID, type: 'mod', source: 'modrinth', title: 'CustomSkinLoader' }, mc, loader)
  }
  writeConfig(gameDir, cfg.base)
}

export function registerSkinLoader() {
  // лаунчер сообщает адрес хранилища скинов и включён ли показ скинов в игре
  ipcMain.handle('skins:config', (_e, c: { base?: unknown; enabled?: unknown }) => {
    const base = typeof c?.base === 'string' ? c.base.trim().replace(/\/+$/, '') : ''
    if (base && !/^https:\/\/[^\s]+$/.test(base)) return false
    fs.writeFileSync(cfgFile(), JSON.stringify({ base, enabled: c?.enabled !== false }))
    return true
  })
}