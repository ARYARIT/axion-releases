import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type OvExtra = { recKey: string; markKey: string; hideOverlay: boolean; recDir: string; authCheck: boolean }

export const DEFAULT_REC_KEY = 'Ctrl+Alt+R'
export const DEFAULT_MARK_KEY = 'Ctrl+Alt+M'

const ACC = /^(?:(?:Ctrl|Alt|Shift|Super)\+){0,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Up|Down|Left|Right|Space|Tab|Home|End|PageUp|PageDown|Insert|Delete|Backspace)$/

export const validAccelerator = (a: unknown): a is string =>
  typeof a === 'string' && ACC.test(a) && (/^(Ctrl|Alt|Shift|Super)\+/.test(a) || /^F\d/.test(a))

const defaults = (): OvExtra => ({ recKey: DEFAULT_REC_KEY, markKey: DEFAULT_MARK_KEY, hideOverlay: true, recDir: '', authCheck: true })

const file = () => path.join(app.getPath('userData'), 'overlay-extra.json')

let cur: OvExtra = defaults()

export function loadOvExtra() {
  const d = defaults()
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf-8')) as Partial<OvExtra>
    cur = {
      recKey: validAccelerator(raw.recKey) ? raw.recKey : d.recKey,
      markKey: validAccelerator(raw.markKey) ? raw.markKey : d.markKey,
      hideOverlay: raw.hideOverlay !== false,
      recDir: typeof raw.recDir === 'string' && path.isAbsolute(raw.recDir) ? raw.recDir : '',
      authCheck: raw.authCheck !== false,
    }
  } catch {
    cur = d
  }
}

export const ovExtra = () => cur

export function patchOvExtra(p: Partial<OvExtra>) {
  cur = { ...cur, ...p }
  try {
    fs.writeFileSync(file(), JSON.stringify(cur), 'utf-8')
  } catch (err) {
    console.error('OVERLAY EXTRA SAVE FAILED:', err)
  }
}