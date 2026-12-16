// src/lib/profileStyle.ts
// Оформление профиля: аватар, баннер, фон и стиль ника.
// Хранится в profiles (см. supabase/profile_style.sql), картинки лежат в бакете profile-media.
import { reactive, ref } from "vue";
import { supabase } from "./supabase";
import { mcItem } from "./mcItems";
import { t as tr } from "./i18n";
import { detectSlim, loadImage, normalizeTo64, skin } from "./skin";
import { cleanTheme, sameTheme, type ProfileTheme } from "./profileTheme";
import "../styles/nameFonts.css";

// ---------- Типы и справочники ----------
export type NameFont =
  | "default" | "serif" | "mono" | "round" | "pixel" | "script"
  | "mojangles" | "silkscreen" | "pixelify" | "vt323" | "orbitron" | "russo"
  | "gothic" | "marck" | "glitch" | "vinyl" | "marker" | "shojumaru";
export type NameFill = "solid" | "gradient";
export type NameEffect =
  | "none" | "glow" | "neon" | "outline" | "pop" | "shimmer"
  | "redstone" | "void" | "nether" | "enchant";

export type NameStyle = {
  font: NameFont;
  fill: NameFill;
  effect: NameEffect;
  c1: string; // основной цвет (#rrggbb)
  c2: string; // второй цвет: конец градиента, свечение, обводка
};

// image = обычная картинка или GIF, skin3d = вращающаяся 3D-модель скина
export type AvatarMode = "image" | "skin3d";
export type SkinModelKind = "classic" | "slim";

// ---------- Виджет «Любимый модпак / Основной сервер» ----------
export type FeaturedPack = { kind: "pack"; name: string; loader: string; mc_version: string; note: string };
export type FeaturedServer = { kind: "server"; name: string; address: string; role: string; note: string };
export type Featured = FeaturedPack | FeaturedServer;

export const FEATURED_LIMITS = { name: 32, packName: 40, role: 24, note: 60 };
export const SERVER_ROLES = ["Игрок", "VIP", "Строитель", "Модератор", "Администратор", "Владелец"];

const ADDRESS_OK = /^[A-Za-z0-9.-]{1,100}(:\d{1,5})?$/;
const text = (v: unknown, max: number) =>
  typeof v === "string" && !/[\u0000-\u001f\u007f]/.test(v) ? v.trim().slice(0, max) : "";

// Не доверяем тому, что пришло с сервера: оставляем только известные поля нужной длины.
export function cleanFeatured(raw: unknown): Featured | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const note = text(r.note, FEATURED_LIMITS.note);
  if (r.kind === "pack") {
    const name = text(r.name, FEATURED_LIMITS.packName);
    if (!name) return null;
    return { kind: "pack", name, loader: text(r.loader, 24), mc_version: text(r.mc_version, 16), note };
  }
  if (r.kind === "server") {
    const name = text(r.name, FEATURED_LIMITS.name);
    const address = typeof r.address === "string" ? r.address.trim() : "";
    if (!name || !ADDRESS_OK.test(address)) return null;
    return { kind: "server", name, address, role: text(r.role, FEATURED_LIMITS.role), note };
  }
  return null;
}

export function sameFeatured(a: Featured | null, b: Featured | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---------- Статус-бабл ----------
// icon: "e:<эмодзи>" или "i:<id предмета Minecraft>"; until = когда статус очистится (null = не очищается)
export type Status = { text: string; icon: string | null; until: string | null };
export const STATUS_LIMIT = 40;
export const STATUS_DURATIONS: { label: string; minutes: number | null }[] = [
  { label: "Не очищать", minutes: null },
  { label: "1 час", minutes: 60 },
  { label: "4 часа", minutes: 240 },
  { label: "24 часа", minutes: 1440 },
];

export function cleanStatus(text: unknown, icon: unknown, until: unknown): Status | null {
  const t = typeof text === "string" && !/[\u0000-\u001f\u007f]/.test(text) ? text.trim().slice(0, STATUS_LIMIT) : "";
  let ic: string | null = null;
  if (typeof icon === "string") {
    if (icon.startsWith("i:") && mcItem(icon.slice(2))) ic = icon;
    else if (icon.startsWith("e:") && icon.length <= 18 && !/[\p{L}\p{N}\s\u0000-\u001f]/u.test(icon.slice(2))) ic = icon;
  }
  if (!t && !ic) return null;
  return { text: t, icon: ic, until: typeof until === "string" ? until : null };
}
// статус, который ещё не истёк
export function activeStatus(s: Status | null): Status | null {
  if (!s) return null;
  if (s.until && new Date(s.until).getTime() <= Date.now()) return null;
  return s;
}

export type ProfileStyle = {
  avatar_url: string | null;
  banner_url: string | null;
  bg_url: string | null;
  name_style: NameStyle | null;
  avatar_mode: AvatarMode;
  skin_url: string | null; // текстура скина 64×64 для 3D-аватара (видна друзьям)
  skin_model: SkinModelKind | null;
  featured: Featured | null;
  status: Status | null;
  theme: ProfileTheme | null; // тема, которую видят все, кто открывает профиль
};

export type MediaKind = "avatar" | "banner" | "bg";

export const EMPTY_STYLE: ProfileStyle = Object.freeze({
  avatar_url: null,
  banner_url: null,
  bg_url: null,
  name_style: null,
  avatar_mode: "image",
  skin_url: null,
  skin_model: null,
  featured: null,
  status: null,
  theme: null,
}) as ProfileStyle;

export const DEFAULT_NAME_STYLE: NameStyle = Object.freeze({
  font: "default",
  fill: "solid",
  effect: "none",
  c1: "#edf2e7",
  c2: "#ef762d",
}) as NameStyle;

// scale выравнивает визуальный размер шрифтов (у пиксельных и каллиграфических он разный)
export type FontGroup = "basic" | "pixel" | "style";
export const FONT_GROUPS: { id: FontGroup; label: string }[] = [
  { id: "basic", label: "Обычные" },
  { id: "pixel", label: "Пиксельные" },
  { id: "style", label: "Декоративные" },
];
export const NAME_FONTS: { id: NameFont; label: string; css: string; group: FontGroup; scale: number }[] = [
  { id: "default", label: "Обычный", css: "inherit", group: "basic", scale: 1 },
  { id: "serif", label: "С засечками", css: 'Georgia, "Times New Roman", serif', group: "basic", scale: 1 },
  { id: "mono", label: "Моно", css: 'Consolas, "Courier New", monospace', group: "basic", scale: 1 },
  { id: "round", label: "Округлый", css: '"Trebuchet MS", "Segoe UI", sans-serif', group: "basic", scale: 1 },
  { id: "script", label: "Рукописный", css: '"Segoe Script", "Brush Script MT", cursive', group: "basic", scale: 1 },
  { id: "mojangles", label: "Mojangles", css: 'Mojangles, Monocraft, "Press Start 2P", monospace', group: "pixel", scale: 1.05 },
  { id: "pixel", label: "Press Start 2P", css: '"Press Start 2P", monospace', group: "pixel", scale: 0.8 },
  { id: "silkscreen", label: "Silkscreen", css: 'Silkscreen, monospace', group: "pixel", scale: 0.9 },
  { id: "pixelify", label: "Pixelify Sans", css: '"Pixelify Sans", monospace', group: "pixel", scale: 1 },
  { id: "vt323", label: "VT323", css: 'VT323, "Courier New", monospace', group: "pixel", scale: 1.2 },
  { id: "orbitron", label: "Orbitron", css: "Orbitron, sans-serif", group: "style", scale: 0.92 },
  { id: "russo", label: "Russo One", css: '"Russo One", sans-serif', group: "style", scale: 1 },
  { id: "gothic", label: "Готика", css: 'UnifrakturMaguntia, serif', group: "style", scale: 1.1 },
  { id: "marck", label: "Marck Script", css: '"Marck Script", cursive', group: "style", scale: 1.15 },
  { id: "glitch", label: "Глитч", css: '"Rubik Glitch", sans-serif', group: "style", scale: 0.95 },
  { id: "vinyl", label: "Винил", css: '"Rubik Vinyl", sans-serif', group: "style", scale: 0.95 },
  { id: "marker", label: "Маркер", css: '"Rubik Marker Hatch", sans-serif', group: "style", scale: 0.95 },
  { id: "shojumaru", label: "Shojumaru", css: "Shojumaru, serif", group: "style", scale: 0.9 },
];

export type EffectGroup = "basic" | "mc";
export const EFFECT_GROUPS: { id: EffectGroup; label: string }[] = [
  { id: "basic", label: "Обычные" },
  { id: "mc", label: "Частицы Minecraft" },
];
export const NAME_EFFECTS: { id: NameEffect; label: string; group: EffectGroup }[] = [
  { id: "none", label: "Без эффекта", group: "basic" },
  { id: "glow", label: "Свечение", group: "basic" },
  { id: "neon", label: "Неон", group: "basic" },
  { id: "outline", label: "Контур", group: "basic" },
  { id: "pop", label: "Объём", group: "basic" },
  { id: "shimmer", label: "Блик", group: "basic" },
  { id: "redstone", label: "Редстоун", group: "mc" },
  { id: "void", label: "Эндер", group: "mc" },
  { id: "nether", label: "Огонь Незера", group: "mc" },
  { id: "enchant", label: "Зачарование", group: "mc" },
];
// эффекты с частицами: цвета у них свои, второй цвет не нужен
export const PARTICLE_EFFECTS: NameEffect[] = ["redstone", "void", "nether", "enchant"];

export const NAME_PRESETS: { label: string; style: NameStyle }[] = [
  { label: "Закат", style: { font: "default", fill: "gradient", effect: "none", c1: "#ff9a3c", c2: "#ff4f81" } },
  { label: "Океан", style: { font: "round", fill: "gradient", effect: "glow", c1: "#4fd1ff", c2: "#6a7bff" } },
  { label: "Изумруд", style: { font: "default", fill: "gradient", effect: "shimmer", c1: "#5fe08a", c2: "#d6ff7a" } },
  { label: "Неон", style: { font: "mono", fill: "solid", effect: "neon", c1: "#ff3df2", c2: "#7a3dff" } },
  { label: "Золото", style: { font: "serif", fill: "gradient", effect: "pop", c1: "#ffe07a", c2: "#c98a1b" } },
  { label: "Редстоун", style: { font: "mojangles", fill: "solid", effect: "redstone", c1: "#ff5a4d", c2: "#ef762d" } },
  { label: "Эндер", style: { font: "pixelify", fill: "gradient", effect: "void", c1: "#e0b8ff", c2: "#8a4dff" } },
  { label: "Незер", style: { font: "silkscreen", fill: "gradient", effect: "nether", c1: "#ffd24a", c2: "#ff5a1f" } },
  { label: "Чары", style: { font: "marck", fill: "gradient", effect: "enchant", c1: "#c8a6ff", c2: "#7ee8c0" } },
];

// ---------- Файлы ----------
export const MEDIA_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif";
export const MEDIA_LIMIT: Record<MediaKind, number> = {
  avatar: 4 * 1024 * 1024,
  banner: 8 * 1024 * 1024,
  bg: 8 * 1024 * 1024,
};
const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};
const BUCKET = "profile-media";

export function validateMedia(kind: MediaKind, file: File): string | null {
  if (!EXT[file.type]) return tr("Подходят PNG, JPG, WEBP, GIF и AVIF");
  if (file.size > MEDIA_LIMIT[kind]) return tr("Файл больше {n} МБ", { n: MEDIA_LIMIT[kind] / 1024 / 1024 });
  return null;
}

export function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(tr("Не удалось прочитать файл")));
    r.readAsDataURL(file);
  });
}

// Ссылка годится только если она ведёт в наш бакет и не может «вылезти» из CSS url("...").
const PUBLIC_PREFIX = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/${BUCKET}/`;
export function safeUrl(u: string | null | undefined): string | null {
  if (!u || !u.startsWith(PUBLIC_PREFIX)) return null;
  return /^[^\s"'()\\]+$/.test(u) ? u : null;
}

function pathOf(url: string | null): string | null {
  const u = safeUrl(url);
  return u ? u.slice(PUBLIC_PREFIX.length) : null;
}

async function uploadMedia(userId: string, kind: MediaKind, file: File): Promise<string> {
  const path = `${userId}/${kind}-${Date.now()}.${EXT[file.type]}`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { upsert: false, contentType: file.type, cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// ---------- Кэш оформления всех игроков ----------
const cache = reactive<Record<string, ProfileStyle>>({});
const fetchedAt = new Map<string, number>();
const queue = new Set<string>();
const TTL_MS = 60_000;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function request(id: string) {
  queue.add(id);
  fetchedAt.set(id, Date.now());
  if (!flushTimer) flushTimer = setTimeout(flush, 40);
}

async function flush() {
  flushTimer = undefined;
  const ids = [...queue];
  queue.clear();
  for (let i = 0; i < ids.length; i += 200) await fetchChunk(ids.slice(i, i + 200));
}

async function fetchChunk(chunk: string[]) {
  const { data, error } = await supabase.rpc("get_profile_styles", { ids: chunk });
  if (error) {
    console.error("get_profile_styles:", error.message);
    return;
  }
  const got = new Set<string>();
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const id = String(row.id);
    got.add(id);
    cache[id] = {
      avatar_url: safeUrl(row.avatar_url as string | null),
      banner_url: safeUrl(row.banner_url as string | null),
      bg_url: safeUrl(row.bg_url as string | null),
      name_style: cleanNameStyle(row.name_style),
      avatar_mode: row.avatar_mode === "skin3d" ? "skin3d" : "image",
      skin_url: safeUrl(row.skin_url as string | null),
      skin_model: row.skin_model === "slim" ? "slim" : row.skin_model === "classic" ? "classic" : null,
      featured: cleanFeatured(row.featured),
      status: cleanStatus(row.status_text, row.status_icon, row.status_until),
      theme: cleanTheme(row.theme),
    };
  }
  for (const id of chunk) if (!got.has(id)) cache[id] = EMPTY_STYLE;
}

// Оформление игрока по id. Можно вызывать прямо в шаблоне: недостающее само подгрузится.
export function styleOf(id: string | null | undefined): ProfileStyle {
  if (!id) return EMPTY_STYLE;
  const at = fetchedAt.get(id);
  if (at === undefined || Date.now() - at > TTL_MS) request(id);
  return cache[id] ?? EMPTY_STYLE;
}

// Принудительно обновить (например, при открытии чужого профиля).
export function refreshStyle(id: string) {
  request(id);
}

export function setStyle(id: string, style: ProfileStyle) {
  cache[id] = style;
  fetchedAt.set(id, Date.now());
}

export function resetStyleCache() {
  for (const k of Object.keys(cache)) delete cache[k];
  fetchedAt.clear();
  queue.clear();
}

// Не доверяем тому, что пришло с сервера: оставляем только известные значения.
function cleanNameStyle(raw: unknown): NameStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const hex = /^#[0-9a-fA-F]{6}$/;
  const font = NAME_FONTS.find((f) => f.id === r.font)?.id;
  const effect = NAME_EFFECTS.find((e) => e.id === r.effect)?.id;
  const fill = r.fill === "gradient" ? "gradient" : r.fill === "solid" ? "solid" : null;
  if (!font || !effect || !fill) return null;
  if (typeof r.c1 !== "string" || !hex.test(r.c1)) return null;
  if (typeof r.c2 !== "string" || !hex.test(r.c2)) return null;
  return { font, effect, fill, c1: r.c1, c2: r.c2 };
}

// ---------- Редактор: общее состояние для App.vue ----------
// dirty = есть несохранённые изменения, App не даёт уйти в другой раздел.
export const profileEditor = {
  dirty: ref(false),
  nudge: ref(0), // растёт, когда нужно привлечь внимание к кнопке «Сохранить»
};

export function sameNameStyle(a: NameStyle | null, b: NameStyle | null): boolean {
  if (!a || !b) return a === b;
  return a.font === b.font && a.fill === b.fill && a.effect === b.effect && a.c1 === b.c1 && a.c2 === b.c2;
}

export type Draft = {
  // { file, preview } = новая картинка, null = убрать, undefined = не менялось
  avatar: { file: File; preview: string } | null | undefined;
  banner: { file: File; preview: string } | null | undefined;
  bg: { file: File; preview: string } | null | undefined;
  name_style: NameStyle | null;
  avatar_mode: AvatarMode | undefined; // undefined = не менялось
  featured: Featured | null; // null = виджета нет
  status: { text: string; icon: string | null; minutes: number | null } | undefined; // undefined = не менялось
  theme?: ProfileTheme | null; // null = своей темы нет; undefined = не менялось
};

export type SaveResult = { ok: true; style: ProfileStyle } | { ok: false; error: string };

// ---------- 3D-аватар: скин игрока ----------
// Текущий скин (свой) лежит локально, поэтому для друзей его нужно выложить на сервер.
const SKIN_KEY = (uid: string) => `nexusmc.skin3d.${uid}`;
const skinKey = () => `${skin.dataUrl.length}:${skin.dataUrl.slice(-64)}:${skin.model}`;

// Что показывать как 3D-аватар игрока: свой скин берём локально (мгновенно), чужой с сервера.
export function avatar3dOf(
  id: string | null | undefined,
  isMe: boolean,
): { src: string; slim: boolean | null } | null {
  if (!id) return null;
  const st = styleOf(id);
  if (st.avatar_mode !== "skin3d") return null;
  if (isMe && skin.dataUrl) {
    return { src: skin.dataUrl, slim: skin.model === "auto" ? null : skin.model === "slim" };
  }
  return st.skin_url ? { src: st.skin_url, slim: st.skin_model === "slim" } : null;
}

async function currentSkinPng(): Promise<{ blob: Blob; model: SkinModelKind }> {
  if (!skin.dataUrl) throw new Error(tr("Скин не выбран. Выберите его в разделе «Скины»"));
  const img = await loadImage(skin.dataUrl);
  const c = normalizeTo64(img); // старый формат 64×32 приводим к 64×64
  const model: SkinModelKind = skin.model === "auto" ? (detectSlim(c) ? "slim" : "classic") : skin.model;
  const blob = await new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error(tr("Не удалось подготовить скин")))), "image/png"),
  );
  return { blob, model };
}

async function uploadSkinTexture(userId: string): Promise<{ url: string; model: SkinModelKind }> {
  const { blob, model } = await currentSkinPng();
  const path = `${userId}/skin-${Date.now()}.png`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { upsert: false, contentType: "image/png", cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  return { url: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, model };
}

async function writeStyle(next: ProfileStyle) {
  const { error } = await supabase.rpc("save_my_profile_style", {
    p_avatar_url: next.avatar_url,
    p_banner_url: next.banner_url,
    p_bg_url: next.bg_url,
    p_name_style: next.name_style,
    p_avatar_mode: next.avatar_mode,
    p_skin_url: next.skin_url,
    p_skin_model: next.skin_model,
  });
  if (error) throw new Error(error.message);
}

const MEDIA_URL_KEYS = ["avatar_url", "banner_url", "bg_url", "skin_url"] as const;
function dropStale(saved: ProfileStyle, next: ProfileStyle) {
  const stale = MEDIA_URL_KEYS.filter((k) => saved[k] && saved[k] !== next[k])
    .map((k) => pathOf(saved[k]))
    .filter((p): p is string => !!p);
  if (stale.length) void supabase.storage.from(BUCKET).remove(stale);
}

// Если выбран 3D-аватар и скин в лаунчере сменился, обновляем его для друзей.
let skinSyncing = false;
export async function syncSkin3d(userId: string | undefined) {
  if (!userId || !skin.dataUrl || skinSyncing) return;
  skinSyncing = true;
  try {
    if (!fetchedAt.has(userId)) {
      fetchedAt.set(userId, Date.now());
      await fetchChunk([userId]);
    }
    const saved = cache[userId];
    if (!saved || saved.avatar_mode !== "skin3d") return;
    const key = skinKey();
    if (localStorage.getItem(SKIN_KEY(userId)) === key && saved.skin_url) return;
    const up = await uploadSkinTexture(userId);
    const next: ProfileStyle = { ...saved, skin_url: up.url, skin_model: up.model };
    try {
      await writeStyle(next);
    } catch (e) {
      void supabase.storage.from(BUCKET).remove([pathOf(up.url)].filter((p): p is string => !!p));
      throw e;
    }
    dropStale(saved, next);
    setStyle(userId, next);
    localStorage.setItem(SKIN_KEY(userId), key);
  } catch (e) {
    console.error("SKIN3D SYNC FAILED:", e);
  } finally {
    skinSyncing = false;
  }
}

// Загружает изменённые картинки, записывает оформление, чистит старые файлы.
export async function saveMyStyle(userId: string, saved: ProfileStyle, draft: Draft): Promise<SaveResult> {
  const uploaded: string[] = []; // новые файлы: удалим, если дальше что-то сломается
  try {
    const next: ProfileStyle = { ...saved, name_style: draft.name_style };
    if (draft.avatar_mode !== undefined) next.avatar_mode = draft.avatar_mode;
    for (const kind of ["avatar", "banner", "bg"] as const) {
      const d = draft[kind];
      const key = `${kind}_url` as "avatar_url" | "banner_url" | "bg_url";
      if (d === undefined) continue;
      if (d === null) {
        next[key] = null;
      } else {
        const url = await uploadMedia(userId, kind, d.file);
        uploaded.push(url);
        next[key] = url;
      }
    }
    let skinKeyNow: string | null = null;
    if (next.avatar_mode === "skin3d") {
      // выкладываем скин, если его ещё нет на сервере или он поменялся
      const fresh = localStorage.getItem(SKIN_KEY(userId)) !== skinKey() || !saved.skin_url;
      if (fresh) {
        const up = await uploadSkinTexture(userId);
        uploaded.push(up.url);
        next.skin_url = up.url;
        next.skin_model = up.model;
        skinKeyNow = skinKey();
      }
    }
    await writeStyle(next);
    if (!sameFeatured(draft.featured, saved.featured)) {
      const { error } = await supabase.rpc("save_my_featured", { p_featured: draft.featured });
      if (error) throw new Error(error.message);
    }
    if (draft.status !== undefined) {
      const st = draft.status;
      const { error } = await supabase.rpc("save_my_status", {
        p_text: st.text.trim() || null,
        p_icon: st.icon,
        p_minutes: st.text.trim() || st.icon ? st.minutes : null,
      });
      if (error) throw new Error(error.message);
      const until = st.minutes ? new Date(Date.now() + st.minutes * 60000).toISOString() : null;
      next.status = cleanStatus(st.text, st.icon, until);
    }
    if (draft.theme !== undefined && !sameTheme(draft.theme, saved.theme)) {
      const { error } = await supabase.rpc("save_my_profile_theme", { p_theme: draft.theme });
      if (error) throw new Error(error.message);
      next.theme = draft.theme;
    }
    next.featured = draft.featured;
    if (skinKeyNow) localStorage.setItem(SKIN_KEY(userId), skinKeyNow);

    dropStale(saved, next);
    setStyle(userId, next);
    return { ok: true, style: next };
  } catch (e) {
    const paths = uploaded.map(pathOf).filter((p): p is string => !!p);
    if (paths.length) void supabase.storage.from(BUCKET).remove(paths);
    return { ok: false, error: e instanceof Error ? e.message : tr("Не удалось сохранить") };
  }
}