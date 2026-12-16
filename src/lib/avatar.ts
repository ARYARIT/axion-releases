import { ref, watch } from "vue";
import { supabase } from "./supabase";
import { loadImage, skin } from "./skin";
import { onBackOnline } from "./network";

const BUCKET = "avatars";

// аватар игрока = голова его скина (картинка 8×8), лежит по адресу <id игрока>.png
export function avatarUrl(userId: string): string {
  const base = supabase.storage.from(BUCKET).getPublicUrl(`${userId}.png`).data.publicUrl;
  return `${base}?t=${Math.floor(Date.now() / 60000)}`; // раз в минуту подтягиваем свежую версию
}

// лицо и шляпа (второй слой) из текстуры скина
export async function headDataUrl(skinDataUrl: string): Promise<string> {
  const img = await loadImage(skinDataUrl);
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 8;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
  g.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
  return c.toDataURL("image/png");
}

// своя голова берётся локально, чтобы аватар менялся мгновенно, без сети
export const myHead = ref("");
watch(
  () => skin.dataUrl,
  async (url) => {
    try {
      myHead.value = url ? await headDataUrl(url) : "";
    } catch {
      myHead.value = "";
    }
  },
  { immediate: true },
);

let timer: ReturnType<typeof setTimeout> | undefined;
let lastKey = "";
let pending: { userId: string; skinDataUrl: string } | null = null;

onBackOnline(() => {
  if (pending) scheduleAvatarUpload(pending.userId, pending.skinDataUrl);
});

// выкладывает свою голову на сервер, чтобы её видели друзья и другие игроки
export function scheduleAvatarUpload(userId: string | undefined, skinDataUrl: string) {
  if (!userId || !skinDataUrl) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const key = `${userId}:${skinDataUrl}`;
    if (key === lastKey) return;
    try {
      const blob = await (await fetch(await headDataUrl(skinDataUrl))).blob();
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(`${userId}.png`, blob, { upsert: true, contentType: "image/png", cacheControl: "60" });
      if (error) throw new Error(error.message);
      lastKey = key;
      pending = null;
    } catch (e) {
      pending = { userId, skinDataUrl };
      console.error("AVATAR UPLOAD FAILED:", e);
    }
  }, 800);
}