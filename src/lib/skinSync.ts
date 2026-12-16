import { ref } from "vue";
import { supabase } from "./supabase";
import { capeUrl, skin } from "./skin";
import { t } from "./i18n";

const BUCKET = "skins";

export const skinSyncState = ref<{ state: "idle" | "syncing" | "ok" | "error"; message: string }>({
  state: "idle",
  message: "",
});

// корень публичных ссылок, например https://xxxx.supabase.co/storage/v1/object/public/skins
export function skinPublicBase(): string {
  const url = supabase.storage.from(BUCKET).getPublicUrl("x").data.publicUrl;
  return url.replace(/\/x$/, "");
}

// запись для массива loadlist мода CustomSkinLoader (CustomSkinLoader/CustomSkinLoader.json)
export function skinLoaderEntry(): string {
  const base = skinPublicBase();
  return JSON.stringify(
    {
      name: "Axion",
      type: "Legacy",
      checkPNG: false,
      skin: `${base}/skins/{USERNAME}.png`,
      model: "auto",
      cape: `${base}/capes/{USERNAME}.png`,
      elytra: `${base}/elytras/{USERNAME}.png`,
    },
    null,
    2,
  );
}

async function toBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

async function put(path: string, dataUrl: string | null) {
  const bucket = supabase.storage.from(BUCKET);
  if (!dataUrl) {
    const { error } = await bucket.remove([path]);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await bucket.upload(path, await toBlob(dataUrl), {
    upsert: true,
    contentType: "image/png",
    cacheControl: "60",
  });
  if (error) throw new Error(error.message);
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastKey = "";

// выкладывает текущие скин и плащ на сервер под ником игрока (или удаляет, если выключено/сброшено)
export function scheduleSkinSync(nickname: string | undefined) {
  if (!nickname) return;
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(nickname), 1200);
}

async function syncNow(nickname: string) {
  const wantSkin = skin.publish && skin.source === "upload" && skin.dataUrl ? skin.dataUrl : null;
  const wantCape = skin.publish ? capeUrl() : null;
  const key = JSON.stringify([nickname, wantSkin, wantCape]);
  if (key === lastKey) return;
  skinSyncState.value = { state: "syncing", message: t("Загружаем…") };
  try {
    await put(`skins/${nickname}.png`, wantSkin);
    await put(`capes/${nickname}.png`, wantCape);
    lastKey = key;
    skinSyncState.value = {
      state: "ok",
      message: wantSkin || wantCape ? t("Загружено, готово к показу в игре") : t("В игре не показывается"),
    };
  } catch (e) {
    skinSyncState.value = { state: "error", message: t("Не удалось загрузить: {msg}", { msg: (e as Error).message }) };
  }
}

// после смены ника переносим уже загруженные файлы на новое имя
export async function moveSkinFiles(oldNick: string, newNick: string) {
  if (!oldNick || !newNick || oldNick === newNick) return;
  const bucket = supabase.storage.from(BUCKET);
  for (const kind of ["skins", "capes"]) {
    try {
      const { data, error } = await bucket.download(`${kind}/${oldNick}.png`);
      if (error || !data) continue;
      const up = await bucket.upload(`${kind}/${newNick}.png`, data, {
        upsert: true,
        contentType: "image/png",
        cacheControl: "60",
      });
      if (up.error) throw new Error(up.error.message);
      await bucket.remove([`${kind}/${oldNick}.png`]);
    } catch (e) {
      console.error("MOVE SKIN FILES FAILED:", e);
    }
  }
  lastKey = "";
}

// сообщаем основному процессу адрес хранилища, чтобы он ставил мод в сборки и писал его настройки
export async function syncLoaderConfig() {
  try {
    await (window as any).skinsApi?.setConfig({ base: skinPublicBase(), enabled: skin.publish });
  } catch (e) {
    console.error("SKIN LOADER CONFIG FAILED:", e);
  }
}