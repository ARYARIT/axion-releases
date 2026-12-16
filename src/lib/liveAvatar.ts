import { reactive, ref, shallowRef, watch } from "vue";
import type { AvatarSample } from "./liveAnim";

export type { AvatarSample };

// ---------- Живой аватар: 3D-модель повторяет то, что игрок делает в игре ----------
// Данные присылает помощник в игре (NexusPerfMc.avatar). Идут они так:
//   игра -> POST на локальный порт лаунчера -> main.ts -> IPC "live-avatar" -> этот модуль -> SkinViewer3D
// Помощник шлёт поле avatar только пока лаунчер просит об этом (ответ на POST содержит "avatar":true),
// поэтому, пока тумблер выключен или аватар не на экране, игра ничего лишнего не считает.

const KEY = "nexus.liveAvatar.v1";
/** Данные старше этого срока считаются устаревшими: игра закрыта или помощник замолчал */
export const LIVE_STALE_MS = 2500;

function loadOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** Тумблер в «Профиль → Картинки». Применяется сразу, без кнопки «Сохранить», как «Игровой статус». */
export const liveAvatarOn = ref(loadOn());
watch(liveAvatarOn, (v) => {
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {}
  syncWant();
});

/** Последнее состояние игрока и время (performance.now), когда оно пришло */
export const liveSample = shallowRef<AvatarSample | null>(null);
export let liveSeenAt = -1e9;

export function liveFresh(now = performance.now()): boolean {
  return liveSample.value !== null && now - liveSeenAt < LIVE_STALE_MS;
}

// ---------- Текстуры предметов в руках: присылает мод один раз на предмет ----------
export type ItemTexture = { kind: "item" | "block"; url: string };
export const itemTex = reactive(new Map<string, ItemTexture>());
const ID_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Текстуры брони ("minecraft:armor/iron/1" -> data-url) и огня ("minecraft:fire_0") */
export const armorTex = reactive(new Map<string, string>());
export const fxTex = reactive(new Map<string, string>());

function takeTextures(tex: unknown) {
  if (!tex || typeof tex !== "object") return;
  for (const [id, v] of Object.entries(tex as Record<string, any>)) {
    // в url попадает только проверенный base64 PNG: ничего постороннего в CSS не пролезет
    if (!ID_RE.test(id) || !v || typeof v.d !== "string" || v.d.length > 90000) continue;
    if (!v.d.startsWith("iVBORw0KGgo") || !B64_RE.test(v.d)) continue;
    const url = `data:image/png;base64,${v.d}`;
    if (v.k === "armor" || v.k === "fx") {
      const m = v.k === "armor" ? armorTex : fxTex;
      m.set(id, url);
      if (m.size > 120) m.delete(m.keys().next().value as string);
      continue;
    }
    itemTex.set(id, { kind: v.k === "block" ? "block" : "item", url });
    if (itemTex.size > 300) itemTex.delete(itemTex.keys().next().value as string);
  }
}

function clean(x: any): AvatarSample | null {
  if (!x || typeof x !== "object") return null;
  const num = (v: any, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const str = (v: any) => (typeof v === "string" && v ? v : undefined);
  const a = x.armor && typeof x.armor === "object" ? x.armor : null;
  return {
    pose: typeof x.pose === "string" ? x.pose : "STANDING",
    speed: Math.max(0, Math.min(1, num(x.speed))),
    sprint: !!x.sprint,
    head: num(x.head),
    pitch: num(x.pitch),
    swing: num(x.swing),
    hurt: num(x.hurt),
    lefty: !!x.lefty,
    ride: !!x.ride,
    use: x.use && typeof x.use === "object" ? { anim: String(x.use.anim ?? "NONE"), off: !!x.use.off, left: num(x.use.left) } : undefined,
    main: str(x.main),
    off: str(x.off),
    fire: !!x.fire,
    invis: !!x.invis,
    glow: !!x.glow,
    fx: Array.isArray(x.fx) ? x.fx.filter((e: any) => typeof e === "string" && e.length < 80).slice(0, 16) : undefined,
    armor: a ? { head: str(a.head) ?? null, chest: str(a.chest) ?? null, legs: str(a.legs) ?? null, feet: str(a.feet) ?? null } : undefined,
  };
}

/** Вызывается при каждом сообщении от игры; null = игра закрыта */
export function feedLiveAvatar(raw: unknown) {
  takeTextures((raw as any)?.tex);
  const s = clean(raw);
  liveSample.value = s;
  if (s) liveSeenAt = performance.now();
}

// ---------- Подписка: считаем, сколько аватаров сейчас на экране ----------
const api = () => (window as any).api;
let users = 0;
let off: (() => void) | undefined;
let wantSent: boolean | null = null;

function syncWant() {
  const want = users > 0 && liveAvatarOn.value;
  if (want === wantSent) return;
  wantSent = want;
  try {
    api()?.liveAvatarWant?.(want);
  } catch {}
  if (!want) liveSample.value = null;
}

/**
 * Аватар на экране вызывает это при показе и вызывает возвращённую функцию при скрытии.
 * Подписка на игру одна на всех, пока открыт хотя бы один аватар.
 */
export function attachLiveAvatar(): () => void {
  if (users++ === 0) {
    try {
      off = api()?.onLiveAvatar?.((raw: unknown) => feedLiveAvatar(raw));
    } catch {}
  }
  syncWant();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--users === 0) {
      off?.();
      off = undefined;
      wantSent = null; // при следующем показе отправим флаг заново
      try {
        api()?.liveAvatarWant?.(false);
      } catch {}
      liveSample.value = null;
    } else {
      syncWant();
    }
  };
}
