import { reactive, watch } from "vue";
import { questEvent } from "./questEvents";
import { t as tr } from "./i18n";

// ---------- Скины: выбранный и последние (до 6) ----------
export type SkinModel = "auto" | "classic" | "slim";
// upload = загружен вами, default = скин аккаунта Microsoft или Steve (в игре не публикуется)
export type SkinSource = "upload" | "default";
export type SavedSkin = { id: string; name: string; dataUrl: string; model: SkinModel; source: SkinSource };
type StoredSkin = SavedSkin & { history: SavedSkin[]; shadow: boolean; publish: boolean };

export const MAX_SKINS = 6;
const KEY = "nexus.skin.v1";
const PNG = "data:image/png;base64,";
const MODELS = ["auto", "classic", "slim"];

const EMPTY: StoredSkin = {
  id: "",
  name: "",
  dataUrl: "",
  model: "auto",
  source: "default",
  history: [],
  shadow: true,
  publish: true,
};

function cleanSkin(x: any): SavedSkin | null {
  if (!x || typeof x.dataUrl !== "string" || !x.dataUrl.startsWith(PNG)) return null;
  return {
    id: typeof x.id === "string" && x.id ? x.id : crypto.randomUUID(),
    name: typeof x.name === "string" ? x.name : "",
    dataUrl: x.dataUrl,
    model: MODELS.includes(x.model) ? x.model : "auto",
    source: x.source === "default" ? "default" : "upload",
  };
}

function load(): StoredSkin {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const history: SavedSkin[] = (Array.isArray(raw.history) ? raw.history : [])
      .map(cleanSkin)
      .filter(Boolean)
      .slice(0, MAX_SKINS);
    let active = cleanSkin(raw);
    if (active && !history.some((h) => h.id === active!.id)) {
      // старый формат без истории: текущий скин становится первой плиткой
      const same = history.find((h) => h.dataUrl === active!.dataUrl);
      if (same) active = same;
      else history.unshift(active);
    }
    return {
      ...EMPTY,
      ...(active ?? {}),
      history,
      shadow: typeof raw.shadow === "boolean" ? raw.shadow : true,
      publish: typeof raw.publish === "boolean" ? raw.publish : true,
    };
  } catch {
    return { ...EMPTY, history: [] };
  }
}

export const skin = reactive<StoredSkin>(load());

watch(
  skin,
  () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(skin));
    } catch {}
  },
  { deep: true },
);

function activate(s: SavedSkin) {
  skin.id = s.id;
  skin.name = s.name;
  skin.dataUrl = s.dataUrl;
  skin.model = s.model;
  skin.source = s.source;
}

// добавляет скин в начало списка (не больше 6) и делает его выбранным
export function addSkin(e: Omit<SavedSkin, "id">) {
  if (e.source === "upload") questEvent("skin_upload");
  const same = skin.history.find((h) => h.dataUrl === e.dataUrl);
  const saved: SavedSkin = same ? { ...same, ...e, id: same.id } : { ...e, id: crypto.randomUUID() };
  skin.history = [saved, ...skin.history.filter((h) => h.id !== saved.id)].slice(0, MAX_SKINS);
  activate(saved);
}

export function pickSkin(id: string) {
  const s = skin.history.find((h) => h.id === id);
  if (!s) return;
  skin.history = [s, ...skin.history.filter((h) => h.id !== id)];
  activate(s);
}

export function removeSkin(id: string) {
  skin.history = skin.history.filter((h) => h.id !== id);
  if (skin.id !== id) return;
  const next = skin.history[0];
  if (next) activate(next);
  else {
    skin.id = "";
    skin.name = "";
    skin.dataUrl = "";
    skin.model = "auto";
    skin.source = "default";
  }
}

export function setSkinModel(m: SkinModel) {
  skin.model = m;
  const h = skin.history.find((x) => x.id === skin.id);
  if (h) h.model = m;
}

// ---------- Загрузка и проверка файла ----------
const MAX_BYTES = 100 * 1024;

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(tr("Не удалось прочитать картинку")));
    img.src = src;
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(tr("Не удалось прочитать файл")));
    r.readAsDataURL(file);
  });
}

export async function readSkinFile(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (file.type !== "image/png" && !/\.png$/i.test(file.name)) {
    return { ok: false, error: tr("Скин должен быть файлом PNG") };
  }
  if (file.size > MAX_BYTES) return { ok: false, error: tr("Файл слишком большой (максимум 100 КБ)") };
  try {
    const dataUrl = await readAsDataUrl(file);
    const img = await loadImage(dataUrl);
    if (img.width !== 64 || (img.height !== 64 && img.height !== 32)) {
      return { ok: false, error: tr("Размер скина должен быть 64×64 (или старый формат 64×32), у вас {w}×{h}", { w: img.width, h: img.height }) };
    }
    return { ok: true, dataUrl };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ---------- Работа с текстурой ----------
// Приводит старый формат 64×32 к 64×64 (левые руку и ногу зеркалим из правых).
export function normalizeTo64(img: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0);
  if (img.height === 32) {
    const flip = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => {
      g.save();
      g.translate(dx + w, dy);
      g.scale(-1, 1);
      g.drawImage(c, sx, sy, w, h, 0, 0, w, h);
      g.restore();
    };
    const mirrorLimb = (sx: number, sy: number, dx: number, dy: number) => {
      flip(sx + 4, sy, 4, 4, dx + 4, dy); // верх
      flip(sx + 8, sy, 4, 4, dx + 8, dy); // низ
      flip(sx, sy + 4, 4, 12, dx + 8, dy + 4); // правая грань -> левая
      flip(sx + 8, sy + 4, 4, 12, dx, dy + 4); // левая грань -> правая
      flip(sx + 4, sy + 4, 4, 12, dx + 4, dy + 4); // перед
      flip(sx + 12, sy + 4, 4, 12, dx + 12, dy + 4); // зад
    };
    mirrorLimb(0, 16, 16, 48); // нога
    mirrorLimb(40, 16, 32, 48); // рука
  }
  return c;
}

// Тонкая (slim) модель: места, которые у обычной модели закрашены, здесь прозрачны.
export function detectSlim(c64: HTMLCanvasElement): boolean {
  const g = c64.getContext("2d")!;
  const empty = (x: number, y: number, w: number, h: number) => {
    const d = g.getImageData(x, y, w, h).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
    return true;
  };
  return empty(50, 16, 2, 4) && empty(54, 20, 2, 12) && empty(42, 48, 2, 4) && empty(46, 52, 2, 12);
}

// Плоская картинка персонажа 16×32 (вид спереди или сзади), со вторым слоем (шляпа, куртка, рукава).
export function renderFlat(
  src: HTMLCanvasElement,
  side: "front" | "back",
  slim: boolean,
  capeImg?: HTMLImageElement | null,
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = 16;
  out.height = 32;
  const g = out.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  const part = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) =>
    g.drawImage(src, sx, sy, w, h, dx, dy, w, h);
  const aw = slim ? 3 : 4;
  const lx = 4 - aw; // рука слева от зрителя
  const rx = 12; // рука справа от зрителя

  if (side === "front") {
    part(8, 8, 8, 8, 4, 0);
    part(20, 20, 8, 12, 4, 8);
    part(44, 20, aw, 12, lx, 8);
    part(36, 52, aw, 12, rx, 8);
    part(4, 20, 4, 12, 4, 20);
    part(20, 52, 4, 12, 8, 20);
    part(40, 8, 8, 8, 4, 0);
    part(20, 36, 8, 12, 4, 8);
    part(44, 36, aw, 12, lx, 8);
    part(52, 52, aw, 12, rx, 8);
    part(4, 36, 4, 12, 4, 20);
    part(4, 52, 4, 12, 8, 20);
  } else {
    part(24, 8, 8, 8, 4, 0);
    part(32, 20, 8, 12, 4, 8);
    part(slim ? 43 : 44, 52, aw, 12, lx, 8);
    part(slim ? 51 : 52, 20, aw, 12, rx, 8);
    part(28, 52, 4, 12, 4, 20);
    part(12, 20, 4, 12, 8, 20);
    part(56, 8, 8, 8, 4, 0);
    part(32, 36, 8, 12, 4, 8);
    part(slim ? 59 : 60, 52, aw, 12, lx, 8);
    part(slim ? 51 : 52, 36, aw, 12, rx, 8);
    part(12, 52, 4, 12, 4, 20);
    part(12, 36, 4, 12, 8, 20);
    // плащ висит сзади и закрывает спину
    if (capeImg) {
      const k = capeScale(capeImg.width);
      g.drawImage(capeImg, k, k, 10 * k, 16 * k, 3, 8, 10, 16);
    }
  }
  return out;
}

// ---------- Стандартный скин (рисуется кодом, файл не нужен) ----------
let defaultUrl = "";
export function defaultSkinUrl(): string {
  if (defaultUrl) return defaultUrl;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const fill = (col: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };
  const SKIN = "#c58c63", HAIR = "#4a2f1a", SHIRT = "#2f9fb5", PANTS = "#3b3f9e", SHOE = "#4a4a4a";
  fill(SKIN, 0, 0, 32, 16); // голова
  fill(HAIR, 8, 0, 8, 8);
  fill(HAIR, 0, 8, 32, 3);
  fill(HAIR, 24, 8, 8, 8);
  fill("#ffffff", 9, 12, 2, 1); // глаза
  fill("#ffffff", 13, 12, 2, 1);
  fill("#3b2a6b", 10, 12, 1, 1);
  fill("#3b2a6b", 13, 12, 1, 1);
  fill("#8a4b3a", 11, 14, 2, 1); // рот
  fill(SHIRT, 16, 16, 24, 16); // тело
  fill(SKIN, 40, 16, 16, 16); // правая рука
  fill(SHIRT, 40, 16, 16, 8);
  fill(SKIN, 32, 48, 16, 16); // левая рука
  fill(SHIRT, 32, 48, 16, 8);
  fill(PANTS, 0, 16, 16, 16); // правая нога
  fill(SHOE, 0, 28, 16, 4);
  fill(PANTS, 16, 48, 16, 16); // левая нога
  fill(SHOE, 16, 60, 16, 4);
  defaultUrl = c.toDataURL("image/png");
  return defaultUrl;
}


// ---------- Скин игрока по умолчанию (аккаунт Microsoft или Steve) ----------
type MojangResult =
  | { ok: true; name: string; skin: string | null; slim: boolean; cape: string | null }
  | { ok: false; error: string };

async function fetchProfile(uuid: string | null): Promise<MojangResult> {
  const api = (window as any).mojangApi;
  if (!api) return { ok: false, error: "mojangApi не найден: обновите electron/preload.ts и main.ts" };
  try {
    return (await api.profile(uuid)) as MojangResult;
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

const STEVE_KEY = "nexus.steve.v1";
async function steveSkin(): Promise<string> {
  const cached = localStorage.getItem(STEVE_KEY);
  if (cached?.startsWith(PNG)) return cached;
  const r = await fetchProfile(null);
  if (r.ok && r.skin) {
    try {
      localStorage.setItem(STEVE_KEY, r.skin);
    } catch {}
    return r.skin;
  }
  return defaultSkinUrl(); // нет интернета: рисуем запасной скин кодом
}

// ставит скин аккаунта Microsoft; если его нет (или вход без Microsoft), то Steve
export async function useDefaultSkin(mcUuid?: string) {
  if (mcUuid) {
    const r = await fetchProfile(mcUuid);
    if (r.ok && r.skin) {
      addSkin({ name: "Мой скин", dataUrl: r.skin, model: r.slim ? "slim" : "classic", source: "default" });
      return;
    }
  }
  addSkin({ name: "Steve", dataUrl: await steveSkin(), model: "classic", source: "default" });
}

let ensuring: Promise<void> | null = null;
// при первом запуске выбираем скин игрока; плащи аккаунта Microsoft подтягиваем всегда
export function ensureDefaultSkin(mcUuid?: string, profileId?: number): Promise<void> {
  if (!ensuring) {
    ensuring = (async () => {
      if (!skin.dataUrl) await useDefaultSkin(mcUuid);
      if (mcUuid) await refreshMicrosoftCapes(mcUuid, profileId);
    })().finally(() => (ensuring = null));
  }
  return ensuring;
}

// ---------- Плащи: свои и от Microsoft ----------
export type SavedCape = { id: string; name: string; dataUrl: string };
export type OwnedCape = { id: string; name: string; dataUrl: string; active: boolean };
export type CapeState = {
  id: string; // "none" | "ms:<id плаща Mojang>" | id своего плаща
  customs: SavedCape[];
  owned: OwnedCape[]; // плащи аккаунта Microsoft
};
export const MAX_CAPES = 6;

const CAPE_KEY = "nexus.cape.v2";

function loadCape(): CapeState {
  try {
    const raw = JSON.parse(localStorage.getItem(CAPE_KEY) ?? "{}");
    const ok = (u: unknown): u is string => typeof u === "string" && u.startsWith(PNG);
    const customs: SavedCape[] = (Array.isArray(raw.customs) ? raw.customs : [])
      .filter((c: any) => c && ok(c.dataUrl))
      .map((c: any) => ({ id: String(c.id || crypto.randomUUID()), name: String(c.name ?? ""), dataUrl: c.dataUrl }))
      .slice(0, MAX_CAPES);
    const owned: OwnedCape[] = (Array.isArray(raw.owned) ? raw.owned : [])
      .filter((c: any) => c && c.id && ok(c.dataUrl))
      .map((c: any) => ({ id: String(c.id), name: String(c.name ?? "Плащ"), dataUrl: c.dataUrl, active: !!c.active }));
    // прошлая версия хранила один плащ Microsoft
    if (!owned.length && raw.ms && ok(raw.ms.dataUrl)) {
      owned.push({ id: "active", name: "Microsoft", dataUrl: raw.ms.dataUrl, active: true });
    }
    let id = typeof raw.id === "string" ? raw.id : "none";
    if (id === "ms") id = owned[0] ? `ms:${owned[0].id}` : "none";
    if (id.startsWith("ms:") && !owned.some((o) => `ms:${o.id}` === id)) id = "none";
    if (id !== "none" && !id.startsWith("ms:") && !customs.some((c) => c.id === id)) id = "none";
    return { id, customs, owned };
  } catch {
    return { id: "none", customs: [], owned: [] };
  }
}

export const cape = reactive<CapeState>(loadCape());

watch(
  cape,
  () => {
    try {
      localStorage.setItem(CAPE_KEY, JSON.stringify(cape));
    } catch {}
  },
  { deep: true },
);

// URL выбранного плаща или null, если плаща нет
export function capeUrl(): string | null {
  if (cape.id === "none") return null;
  if (cape.id.startsWith("ms:")) return cape.owned.find((o) => `ms:${o.id}` === cape.id)?.dataUrl ?? null;
  return cape.customs.find((c) => c.id === cape.id)?.dataUrl ?? null;
}

// добавляет свой плащ (не больше 6) и возвращает его id
export function addCape(name: string, dataUrl: string): string {
  const same = cape.customs.find((c) => c.dataUrl === dataUrl);
  if (same) return same.id;
  const saved: SavedCape = { id: crypto.randomUUID(), name, dataUrl };
  const list = [saved, ...cape.customs];
  while (list.length > MAX_CAPES) {
    let idx = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id !== cape.id && list[i].id !== saved.id) {
        idx = i;
        break;
      }
    }
    if (idx < 0) break;
    list.splice(idx, 1);
  }
  cape.customs = list;
  return saved.id;
}

export function removeCape(id: string) {
  cape.customs = cape.customs.filter((c) => c.id !== id);
  if (cape.id === id) cape.id = "none";
}

// плащи аккаунта Microsoft: все, что есть у аккаунта (нужен вход), или хотя бы надетый сейчас
export async function refreshMicrosoftCapes(mcUuid: string, profileId?: number) {
  let list: OwnedCape[] | null = null;
  const api = (window as any).mojangApi;
  if (profileId != null && api?.capes) {
    try {
      const r = await api.capes(profileId);
      if (r?.ok) {
        list = (r.capes as OwnedCape[]).map((c) => ({ id: c.id, name: c.name, dataUrl: c.dataUrl, active: c.active }));
      }
    } catch {}
  }
  if (!list) {
    const r = await fetchProfile(mcUuid);
    if (!r.ok) return; // нет сети: оставляем прежние
    list = r.cape ? [{ id: "active", name: "Microsoft", dataUrl: r.cape, active: true }] : [];
  }
  cape.owned = list;
  if (cape.id.startsWith("ms:") && !list.some((o) => `ms:${o.id}` === cape.id)) cape.id = "none";
}

// у HD-плащей размеры кратны 64×32, у старых это 22×17 или 46×22
export function capeScale(width: number): number {
  if (width % 64 === 0) return width / 64;
  if (width % 22 === 0) return width / 22;
  return 1;
}

// маленькая картинка наружной стороны плаща для плитки выбора
export async function capeFaceUrl(dataUrl: string): Promise<string> {
  const img = await loadImage(dataUrl);
  const k = capeScale(img.width);
  const c = document.createElement("canvas");
  c.width = 10;
  c.height = 16;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, k, k, 10 * k, 16 * k, 0, 0, 10, 16);
  return c.toDataURL("image/png");
}

export async function readCapeFile(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (file.type !== "image/png" && !/\.png$/i.test(file.name)) {
    return { ok: false, error: tr("Плащ должен быть файлом PNG") };
  }
  if (file.size > 200 * 1024) return { ok: false, error: tr("Файл слишком большой (максимум 200 КБ)") };
  try {
    const dataUrl = await readAsDataUrl(file);
    const img = await loadImage(dataUrl);
    const { width: w, height: h } = img;
    const ok = (w === 22 && h === 17) || (w === 46 && h === 22) || (w % 64 === 0 && h === w / 2);
    if (!ok) {
      return { ok: false, error: tr("Размер плаща должен быть 64×32 (или 22×17), у вас {w}×{h}", { w, h }) };
    }
    return { ok: true, dataUrl };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}