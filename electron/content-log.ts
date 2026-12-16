import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type LoggedItem = {
  type: 'mod' | 'resourcepack' | 'shader' | 'map'
  source: 'modrinth' | 'curseforge'
  projectId: string
  versionId?: string
  fileId?: string
  title: string
  icon?: string
}

const logFile = (packId: number) =>
  path.join(app.getPath('userData'), 'instances', String(packId), 'nexusmc-content.json')

export function readLog(packId: number): Record<string, LoggedItem> {
  try {
    return JSON.parse(fs.readFileSync(logFile(packId), 'utf8')) as Record<string, LoggedItem>
  } catch {
    return {}
  }
}

function writeLog(packId: number, log: Record<string, LoggedItem>) {
  const file = logFile(packId)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(log))
}

export function logContent(packId: number, filename: string, item: LoggedItem) {
  try {
    const log = readLog(packId)
    log[`${item.type}/${filename}`] = {
      type: item.type,
      source: item.source,
      projectId: item.projectId,
      ...(item.versionId ? { versionId: item.versionId } : {}),
      ...(item.fileId ? { fileId: item.fileId } : {}),
      title: item.title,
      ...(item.icon ? { icon: item.icon } : {}),
    }
    writeLog(packId, log)
  } catch (err) {
    console.error('CONTENT LOG FAILED:', err)
  }
}

// при включении/отключении файл переименовывается: переносим запись журнала
export function renameLogged(packId: number, type: string, from: string, to: string) {
  try {
    const log = readLog(packId)
    const old = `${type}/${from}`
    if (!log[old]) return
    log[`${type}/${to}`] = log[old]
    delete log[old]
    writeLog(packId, log)
  } catch (err) {
    console.error('CONTENT LOG RENAME FAILED:', err)
  }
}