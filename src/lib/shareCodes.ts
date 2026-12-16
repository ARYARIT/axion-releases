import { supabase } from './supabase'
import { t } from './i18n'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export type ShareItem = {
  type: 'mod' | 'resourcepack' | 'shader' | 'map'
  source: 'modrinth' | 'curseforge'
  projectId: string
  versionId?: string
  fileId?: string
  title: string
}

export type ShareManifest = {
  v: 1
  name: string
  description: string
  icon: string | null
  mc: string
  loader: string
  loaderVersion: string | null
  ramMin: number
  ramMax: number
  items: ShareItem[]
}

export type ShareProgress = { message: string; done: number; total: number }

export type ShareImportResult = {
  modpack: Modpack
  failed: { name: string; error: string }[]
}

type ShareApi = {
  shareEnsureCode: (packId: number) => Promise<Result<string>>
  shareRegenCode: (packId: number) => Promise<Result<string>>
  shareExport: (packId: number) => Promise<Result<{ manifest: ShareManifest; skipped: string[] }>>
  shareImport: (profileId: number, manifest: ShareManifest) => Promise<Result<ShareImportResult>>
  onShareProgress: (cb: (p: ShareProgress) => void) => () => void
}

export const shareApi = () => window.api as unknown as ShareApi

const CODE_RE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/

export function formatCodeInput(input: string) {
  const clean = input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8)
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export function isValidCode(code: string) {
  return CODE_RE.test(code)
}

function friendly(message: string) {
  if (/row-level security|jwt|not authenticated/i.test(message)) {
    return t('Войдите в аккаунт, чтобы делиться сборками')
  }
  if (/failed to fetch|network/i.test(message)) return t('Нет связи с сервером. Проверьте интернет')
  return message
}

export async function publishPack(packId: number) {
  const api = shareApi()

  const session = await supabase.auth.getSession()
  if (!session.data.session) throw new Error(t('Войдите в аккаунт, чтобы делиться сборками'))

  const exported = await api.shareExport(packId)
  if (!exported.ok) throw new Error(exported.error)
  const { manifest, skipped } = exported.data

  const first = await api.shareEnsureCode(packId)
  if (!first.ok) throw new Error(first.error)
  let code = first.data

  for (let attempt = 0; attempt < 5; attempt++) {
    const inserted = await supabase.from('shared_builds').insert({ code, manifest })
    if (!inserted.error) return { code, skipped }
    if (inserted.error.code !== '23505') throw new Error(friendly(inserted.error.message))

    const updated = await supabase
      .from('shared_builds')
      .update({ manifest, updated_at: new Date().toISOString() })
      .eq('code', code)
      .select('code')
    if (updated.error) throw new Error(friendly(updated.error.message))
    if (updated.data && updated.data.length) return { code, skipped }

    const next = await api.shareRegenCode(packId)
    if (!next.ok) throw new Error(next.error)
    code = next.data
  }
  throw new Error(t('Не удалось получить свободный код, попробуйте ещё раз'))
}

export async function fetchSharedBuild(input: string): Promise<ShareManifest> {
  const code = formatCodeInput(input)
  if (!isValidCode(code)) throw new Error(t('Код выглядит так: XXXX-XXXX'))

  const { data, error } = await supabase
    .from('shared_builds')
    .select('manifest')
    .eq('code', code)
    .maybeSingle()
  if (error) throw new Error(friendly(error.message))
  if (!data) throw new Error(t('Сборка с таким кодом не найдена'))

  const manifest = data.manifest as ShareManifest
  if (!manifest || manifest.v !== 1) throw new Error(t('Код создан в более новой версии лаунчера. Обновите лаунчер'))
  return manifest
}