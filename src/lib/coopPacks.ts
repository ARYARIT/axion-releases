import { fetchSharedBuild, publishPack, shareApi, type ShareManifest } from "./shareCodes";
import type { PackHooks } from "./gameInvites";
import { coopTunnel } from "./coopTunnel";
import { supabase } from "./supabase";
import { t } from "./i18n";

type Deps = {
  profileId: () => number | null;
  reloadPacks: () => Promise<void>;
  play: (packId: number, join?: { host: string; port: number }) => Promise<{ ok: boolean; error?: string }>;
  progress?: (msg: string) => void;
};

type LocalPack = { id: number; mc_version: string; loader: string; share_code?: string | null };

// Какую локальную сборку мы поставили по коду хоста (и в каком состоянии она была)
const KEY = "nexus-coop-packs";
type Known = Record<string, { packId: number; fp: string }>;

function loadKnown(): Known {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function saveKnown(k: Known) {
  try {
    localStorage.setItem(KEY, JSON.stringify(k));
  } catch {
    /* ничего */
  }
}

// Отпечаток состава сборки: если хост добавил или заменил мод, отпечаток меняется и мы ставим свежую копию
function fingerprint(m: ShareManifest): string {
  const items = m.items
    .map((i) => `${i.type}:${i.source}:${i.projectId}:${i.versionId ?? i.fileId ?? ""}`)
    .sort()
    .join("|");
  const s = `${m.mc}|${m.loader}|${m.loaderVersion ?? ""}|${items}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}:${s.length}`;
}

// Иконку сборки (она хранится у тебя на компьютере) один раз выкладываем в хранилище, чтобы друзья видели её в чате
const iconUrls = new Map<string, string>();

async function uploadIcon(dataUrl: string): Promise<string | null> {
  const known = iconUrls.get(dataUrl.slice(0, 64) + dataUrl.length);
  if (known) return known;
  const mime = /^data:image\/(png|jpeg|webp|gif)/.exec(dataUrl)?.[1];
  if (!mime) return null;
  const me = (await supabase.auth.getSession()).data.session?.user.id;
  if (!me) return null;
  let h = 5381;
  for (let i = 0; i < dataUrl.length; i++) h = ((h * 33) ^ dataUrl.charCodeAt(i)) >>> 0;
  const path = `${me}/packicon-${h.toString(36)}-${dataUrl.length}.${mime === "jpeg" ? "jpg" : mime}`;
  const blob = await (await fetch(dataUrl)).blob();
  const { error } = await supabase.storage.from("chat").upload(path, blob, { contentType: blob.type, upsert: false });
  // «уже загружено» не ошибка: имя файла зависит от содержимого
  if (error && !/exist|duplicate/i.test(error.message)) return null;
  const url = supabase.storage.from("chat").getPublicUrl(path).data.publicUrl;
  iconUrls.set(dataUrl.slice(0, 64) + dataUrl.length, url);
  return url;
}

export function makePackHooks(deps: Deps): PackHooks {
  return {
    async publishHost(packId) {
      try {
        const r = await publishPack(packId);
        if (r.skipped.length) {
          deps.progress?.(t("{n} файлов не попадут в код сборки: у друзей их не будет", { n: r.skipped.length }));
        }
        return { ok: true, skipped: r.skipped.length };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },

    async iconOf(packId) {
      try {
        const pid = deps.profileId();
        if (pid == null) return null;
        const packs = (await (window.api as any).listModpacks(pid)) as { id: number; icon?: string | null }[];
        const icon = packs.find((p) => p.id === packId)?.icon;
        return icon && icon.startsWith("data:image/") ? await uploadIcon(icon) : null;
      } catch {
        return null;
      }
    },

    async ensurePack(s) {
      const pid = deps.profileId();
      if (pid == null) return { ok: false, error: t("Нет входа в аккаунт") };

      let manifest: ShareManifest;
      try {
        manifest = await fetchSharedBuild(s.share_code);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (manifest.mc !== s.mc_version || manifest.loader !== s.loader) {
        return { ok: false, error: t("Сборка хоста изменилась. Попроси друга пригласить заново") };
      }

      const packs = (await (window.api as any).listModpacks(pid)) as LocalPack[];
      const own = packs.find((p) => p.share_code === s.share_code);
      if (own) return { ok: true, packId: own.id };

      const fp = fingerprint(manifest);
      const known = loadKnown();
      const k = known[s.share_code];
      if (k && k.fp === fp && packs.some((p) => p.id === k.packId)) return { ok: true, packId: k.packId };

      deps.progress?.(t("Устанавливаю сборку друга…"));
      const off = shareApi().onShareProgress((p) => deps.progress?.(p.message));
      let res;
      try {
        res = await shareApi().shareImport(pid, manifest);
      } finally {
        off();
      }
      if (!res.ok) return { ok: false, error: res.error };
      if (res.data.failed.length) {
        return { ok: false, error: t("Не удалось скачать файлов: {n}. Попробуй ещё раз", { n: res.data.failed.length }) };
      }
      known[s.share_code] = { packId: res.data.modpack.id, fp };
      saveKnown(known);
      await deps.reloadPacks();
      return { ok: true, packId: res.data.modpack.id };
    },

    connect: (s) => coopTunnel.connect(s),
    disconnect: () => coopTunnel.disconnect(),
    launch: (packId, join) => deps.play(packId, join),
  };
}