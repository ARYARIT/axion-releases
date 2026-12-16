<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { Activity, Camera, Gamepad2, Image as ImageIcon, ImagePlus, MessageSquare, Music, Palette, Pause, Play, RotateCcw, Save, Star, Trash2, Type, VolumeX } from "@lucide/vue";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import SkinViewer3D from "./SkinViewer3D.vue";
import FeaturedWidget from "./FeaturedWidget.vue";
import McIcon from "./McIcon.vue";
import ColorPicker from "./ColorPicker.vue";
import StatusBubble from "./StatusBubble.vue";
import PlayingBadge from "./PlayingBadge.vue";
import { showPlaying } from "../lib/playingInfo";
import { liveAvatarOn } from "../lib/liveAvatar";
import SoundtrackBadge from "./SoundtrackBadge.vue";
import SoundCloudPicker from "./SoundCloudPicker.vue";
import {
  TRACKS,
  currentId as playingTrackId,
  loadSoundtrack,
  muted as soundMuted,
  playing as soundPlaying,
  saveMySoundtrack,
  soundtrackOf,
  stop as stopSound,
  toggle as toggleSound,
} from "../lib/soundtrack";
import { MC_ITEMS, QUICK_EMOJI } from "../lib/mcItems";
import { loaderName } from "../lib/format";
import { t } from "../lib/i18n";
import { looksLikeNetworkError } from "../lib/network";
import { ADDRESS_RE } from "../lib/serverStatus";
import { skin } from "../lib/skin";
import { tierFor } from "../lib/levels";
import { THEMES } from "../lib/settings";
import { sameTheme, themeOf, themeVars, type ProfileTheme } from "../lib/profileTheme";
import {
  DEFAULT_NAME_STYLE,
  EFFECT_GROUPS,
  FEATURED_LIMITS,
  FONT_GROUPS,
  MEDIA_ACCEPT,
  NAME_EFFECTS,
  NAME_FONTS,
  NAME_PRESETS,
  PARTICLE_EFFECTS,
  SERVER_ROLES,
  STATUS_DURATIONS,
  STATUS_LIMIT,
  cleanStatus,
  profileEditor,
  readDataUrl,
  refreshStyle,
  sameFeatured,
  sameNameStyle,
  saveMyStyle,
  styleOf,
  validateMedia,
  type AvatarMode,
  type Draft,
  type Featured,
  type Status,
  type MediaKind,
  type NameStyle,
} from "../lib/profileStyle";

type PackLite = {
  id: number;
  name: string;
  loader: string;
  mc_version: string;
  favorite: number;
  last_played: string | null;
  playtime_sec: number;
};
const props = defineProps<{
  userId?: string | null;
  nickname?: string;
  level?: number;
  modpacks?: PackLite[];
}>();
const emit = defineEmits<{ (e: "toast", text: string): void }>();

const nick = computed(() => props.nickname || t("Игрок"));

// ---------- Вкладки ----------
// Новая функция = новая вкладка: добавьте запись сюда, блок <section> ниже и (если нужно) её «грязность» в tabDirty().
type TabId = "images" | "theme" | "name" | "widget" | "status" | "music";
const TABS: { id: TabId; label: string; icon: unknown }[] = [
  { id: "images", label: "Картинки", icon: ImageIcon },
  { id: "theme", label: "Тема", icon: Palette },
  { id: "name", label: "Ник", icon: Type },
  { id: "widget", label: "Виджет", icon: Star },
  { id: "status", label: "Статус", icon: MessageSquare },
  { id: "music", label: "Музыка", icon: Music },
];
const tab = ref<TabId>("images");

// ---------- Что сохранено на сервере и что правим сейчас ----------
const saved = computed(() => styleOf(props.userId));

const draft = reactive<Draft>({ avatar: undefined, banner: undefined, bg: undefined, name_style: null, avatar_mode: undefined });
const nameEdit = reactive<NameStyle>({ ...DEFAULT_NAME_STYLE });
const errors = reactive<Record<MediaKind, string>>({ avatar: "", banner: "", bg: "" });
let touched = false; // правки начались: серверные данные больше не затирают черновик

// null = обычный ник без оформления
const draftName = computed<NameStyle | null>(() =>
  sameNameStyle(nameEdit, DEFAULT_NAME_STYLE) ? null : { ...nameEdit },
);
const mediaDirty = computed(
  () =>
    draft.avatar !== undefined ||
    draft.banner !== undefined ||
    draft.bg !== undefined ||
    draft.avatar_mode !== undefined,
);
const nameDirty = computed(() => !sameNameStyle(draftName.value, saved.value.name_style));

// ---------- Тема профиля ----------
// Видна всем, кто открывает ваш профиль. Тема самого лаунчера (Настройки) не меняется.
// id = null: своей темы нет, каждый видит профиль в своей теме лаунчера.
const savedTheme = computed(() => themeOf(saved.value));
const themeEdit = reactive<{ id: string | null; accent: string }>({ id: null, accent: "" });
const draftTheme = computed<ProfileTheme | null>(() =>
  themeEdit.id ? (themeEdit.accent ? { id: themeEdit.id, accent: themeEdit.accent } : { id: themeEdit.id }) : null,
);
const themeDirty = computed(() => !sameTheme(draftTheme.value, savedTheme.value));
const themeAccent = computed(
  () => themeEdit.accent || (THEMES.find((th) => th.id === themeEdit.id) ?? THEMES[0]).accent,
);
function pickProfileTheme(id: string | null) {
  themeEdit.id = id;
  themeEdit.accent = "";
}
function setThemeAccent(color: string) {
  if (!themeEdit.id) themeEdit.id = THEMES[0].id; // свой цвет нужен поверх какой-то темы
  themeEdit.accent = color;
}
// предпросмотр: тема применяется только к карточке справа. --panel-2 / --panel-3 пересчитываем здесь,
// иначе они остались бы от темы самого лаунчера
const previewVars = computed<Record<string, string>>(() =>
  draftTheme.value
    ? {
        ...themeVars(draftTheme.value),
        "--panel-2": "color-mix(in srgb, var(--panel, #111614), #fff 3%)",
        "--panel-3": "color-mix(in srgb, var(--panel, #111614), #000 40%)",
      }
    : {},
);
// ---------- Виджет: любимый модпак или основной сервер ----------
type FeatKind = "none" | "pack" | "server";
const feat = reactive({
  kind: "none" as FeatKind,
  packName: "",
  loader: "",
  mc: "",
  sname: "",
  address: "",
  role: "",
  note: "",
});
const demoPlaying = computed(() => `${t("Моя сборка")} · 1.20.1 · Fabric`);

function loadFeat(f: Featured | null) {
  feat.kind = f?.kind ?? "none";
  feat.note = f?.note ?? "";
  feat.packName = f?.kind === "pack" ? f.name : "";
  feat.loader = f?.kind === "pack" ? f.loader : "";
  feat.mc = f?.kind === "pack" ? f.mc_version : "";
  feat.sname = f?.kind === "server" ? f.name : "";
  feat.address = f?.kind === "server" ? f.address : "";
  feat.role = f?.kind === "server" ? f.role : "";
}
const featError = computed(() => {
  if (feat.kind === "pack" && !feat.packName) return t("Выберите сборку из списка");
  if (feat.kind === "server") {
    if (!feat.sname.trim()) return t("Введите название сервера");
    if (!ADDRESS_RE.test(feat.address.trim())) return t("Адрес: латиница, цифры, точка и дефис, можно с портом (play.example.com:25565)");
  }
  return "";
});
const draftFeatured = computed<Featured | null>(() => {
  if (feat.kind === "none" || featError.value) return null;
  const note = feat.note.trim();
  if (feat.kind === "pack") return { kind: "pack", name: feat.packName, loader: feat.loader, mc_version: feat.mc, note };
  return { kind: "server", name: feat.sname.trim(), address: feat.address.trim(), role: feat.role.trim(), note };
});
// кривой черновик не считаем изменением: сохранить его всё равно нельзя
const featDirty = computed(() => !featError.value && !sameFeatured(draftFeatured.value, saved.value.featured));
const featPacks = computed(() =>
  [...(props.modpacks ?? [])].sort((a, b) => b.favorite - a.favorite || a.name.localeCompare(b.name)),
);
const selectedPack = computed(() => props.modpacks?.find((m) => m.name === feat.packName) ?? null);
function pickPack(m: PackLite) {
  feat.packName = m.name;
  feat.loader = m.loader;
  feat.mc = m.mc_version;
}

// ---------- Статус-бабл ----------
const stat = reactive({
  text: "",
  icon: null as string | null,
  minutes: null as number | null | "keep", // "keep" = оставить как есть (до прежнего срока)
  iconTab: "items" as "items" | "emoji",
  custom: "",
});
function loadStat(s: Status | null) {
  stat.text = s?.text ?? "";
  stat.icon = s?.icon ?? null;
  stat.minutes = s?.until ? "keep" : null;
  stat.custom = "";
}
const statEmpty = computed(() => !stat.text.trim() && !stat.icon);
const statDirty = computed(() => {
  const sv = saved.value.status;
  if (stat.text.trim() !== (sv?.text ?? "") || stat.icon !== (sv?.icon ?? null)) return true;
  if (statEmpty.value) return false;
  return stat.minutes !== (sv?.until ? "keep" : null);
});
const draftStatus = computed(() => {
  if (!statDirty.value) return undefined;
  const until = saved.value.status?.until;
  const minutes =
    stat.minutes === "keep"
      ? until
        ? Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60000))
        : null
      : stat.minutes;
  return { text: stat.text, icon: stat.icon, minutes };
});
const previewStatus = computed(() => cleanStatus(stat.text, stat.icon, null));
const pickIcon = (v: string) => (stat.icon = stat.icon === v ? null : v);
// свой эмодзи: вставленный символ принимаем, если он проходит проверку
watch(
  () => stat.custom,
  (v) => {
    const emo = v.trim();
    if (emo && cleanStatus("", `e:${emo}`, null)) stat.icon = `e:${emo}`;
  },
);
const selectedItem = computed(() => MC_ITEMS.find((i) => `i:${i.id}` === stat.icon) ?? null);

// ---------- Саундтрек профиля ----------
const savedSnd = computed(() => soundtrackOf(props.userId));
const snd = reactive<{ id: string | null }>({ id: null });
let touchedSnd = false; // выбор начался: серверные данные больше не затирают его
const sndDirty = computed(() => snd.id !== savedSnd.value);
function pickTrack(id: string | null) {
  touchedSnd = true;
  snd.id = snd.id === id ? null : id;
}
// выбран фрагмент песни из SoundCloud
function pickCustom(id: string) {
  touchedSnd = true;
  snd.id = id;
}
// пока ничего не выбирали, подтягиваем то, что пришло с сервера
watch(
  savedSnd,
  (v) => {
    if (!touchedSnd) snd.id = v;
  },
  { immediate: true },
);
const sndNow = (id: string) => playingTrackId.value === id && soundPlaying.value;

const otherDirty = computed(
  () => mediaDirty.value || themeDirty.value || nameDirty.value || featDirty.value || statDirty.value,
);
const dirty = computed(() => otherDirty.value || sndDirty.value);
const tabDirty = (id: TabId) =>
  id === "images"
    ? mediaDirty.value
    : id === "theme"
      ? themeDirty.value
      : id === "name"
      ? nameDirty.value
      : id === "widget"
        ? featDirty.value
        : id === "music"
          ? sndDirty.value
          : statDirty.value;

function revert() {
  draft.avatar = draft.banner = draft.bg = undefined;
  draft.avatar_mode = undefined;
  loadFeat(saved.value.featured);
  loadStat(saved.value.status);
  themeEdit.id = savedTheme.value?.id ?? null;
  themeEdit.accent = savedTheme.value?.accent ?? "";
  Object.assign(nameEdit, saved.value.name_style ?? DEFAULT_NAME_STYLE);
  errors.avatar = errors.banner = errors.bg = "";
  touchedSnd = false;
  snd.id = savedSnd.value;
}

if (props.userId) {
  refreshStyle(props.userId);
  void loadSoundtrack(props.userId);
}
// пока ничего не правили, подтягиваем то, что пришло с сервера
watch(
  saved,
  () => {
    if (!dirty.value || !touched) revert();
  },
  { immediate: true },
);
watch(dirty, (v) => {
  if (v) touched = true;
  profileEditor.dirty.value = v;
});

// Ctrl+S сохраняет
function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    void save();
  }
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  stopSound(); // предпрослушивание не должно играть после ухода со страницы
  profileEditor.dirty.value = false;
});

// ---------- Картинки ----------
const KINDS: { id: MediaKind; title: string; hint: string }[] = [
  { id: "avatar", title: "Аватар", hint: "Квадрат от 256×256. До 4 МБ." },
  { id: "banner", title: "Баннер", hint: "Широкая картинка 3:1, например 1200×400. До 8 МБ." },
  { id: "bg", title: "Фон профиля", hint: "Лежит за блоками вашего профиля. До 8 МБ." },
];
const inputs: Record<string, HTMLInputElement | null> = {};
const dragging = ref<MediaKind | null>(null);

// режим аватара: картинка/GIF или 3D-модель скина
const mode = computed<AvatarMode>(() => draft.avatar_mode ?? saved.value.avatar_mode);
function setMode(m: AvatarMode) {
  draft.avatar_mode = m === saved.value.avatar_mode ? undefined : m;
}
const skinSlim = computed(() => (skin.model === "auto" ? null : skin.model === "slim"));
const pick = (kind: MediaKind) => inputs[kind]?.click();

function savedUrl(kind: MediaKind): string | null {
  return saved.value[`${kind}_url` as "avatar_url" | "banner_url" | "bg_url"];
}
// что показывать сейчас: новая картинка, сохранённая или ничего
function shown(kind: MediaKind): string | null {
  const d = draft[kind];
  return d === undefined ? savedUrl(kind) : (d?.preview ?? null);
}

async function setFile(kind: MediaKind, file: File | undefined) {
  if (!file) return;
  const err = validateMedia(kind, file);
  errors[kind] = err ?? "";
  if (err) {
    tab.value = "images";
    return;
  }
  try {
    draft[kind] = { file, preview: await readDataUrl(file) };
  } catch (e) {
    errors[kind] = e instanceof Error ? e.message : t("Не удалось прочитать файл");
  }
}
function onPick(kind: MediaKind, e: Event) {
  const el = e.target as HTMLInputElement;
  void setFile(kind, el.files?.[0]);
  el.value = ""; // чтобы можно было выбрать тот же файл ещё раз
}
function onDrop(kind: MediaKind, e: DragEvent) {
  dragging.value = null;
  void setFile(kind, e.dataTransfer?.files?.[0]);
}
function clearMedia(kind: MediaKind) {
  errors[kind] = "";
  // если на сервере ничего не было, достаточно забыть выбранный файл
  draft[kind] = savedUrl(kind) ? null : undefined;
}
function undoMedia(kind: MediaKind) {
  draft[kind] = undefined;
  errors[kind] = "";
}

// ---------- Ник ----------
const SWATCHES = ["#edf2e7", "#f1c66e", "#ef762d", "#df6055", "#ff4f81", "#a77de0", "#6a7bff", "#4fd1ff", "#68bb5d", "#d6ff7a"];
const needsSecond = computed(
  () => nameEdit.fill === "gradient" || ["neon", "outline", "pop"].includes(nameEdit.effect),
);
const isParticle = (e: NameStyle["effect"]) => PARTICLE_EFFECTS.includes(e);
// в чипах шрифтов частицы не показываем: 18 анимаций сразу ни к чему
const fontSample = (id: NameStyle["font"]): NameStyle => ({
  ...nameEdit,
  font: id,
  effect: isParticle(nameEdit.effect) ? "none" : nameEdit.effect,
});
const colorRows = computed(() => {
  const rows: { key: "c1" | "c2"; label: string }[] = [{ key: "c1", label: t("Основной цвет") }];
  if (needsSecond.value) rows.push({ key: "c2", label: nameEdit.fill === "gradient" ? t("Второй цвет градиента") : t("Цвет эффекта") });
  return rows;
});
const applyPreset = (s: NameStyle) => Object.assign(nameEdit, s);

// ---------- Предпросмотр ----------
const cssUrl = (u: string | null) => (u ? `url("${u}")` : "");
const tier = computed(() => tierFor(props.level ?? 1));
const frameVars = computed(() => ({
  "--frame": tier.value.color,
  "--frame-dark": tier.value.dark,
  "--glow": tier.value.glow,
}));
const bannerStyle = computed(() => (shown("banner") ? { backgroundImage: cssUrl(shown("banner")) } : {}));
const stageStyle = computed(() => (shown("bg") ? { backgroundImage: cssUrl(shown("bg")) } : {}));

// ---------- Сохранение ----------
const saving = ref(false);
async function save() {
  if (!props.userId || saving.value || !dirty.value) return;
  if (featError.value && feat.kind !== "none") {
    tab.value = "widget";
    emit("toast", featError.value);
    return;
  }
  saving.value = true;
  const failText = (error: unknown, fallback: string) =>
    looksLikeNetworkError(error)
      ? t("Нет связи с интернетом. Изменения не сохранены, повторите, когда подключение вернётся.")
      : fallback;
  try {
    if (sndDirty.value) {
      const sr = await saveMySoundtrack(props.userId, snd.id);
      if (!sr.ok) {
        emit("toast", failText(sr.error, t("Не удалось сохранить музыку: {error}", { error: sr.error })));
        return;
      }
    }
    const res = otherDirty.value
      ? await saveMyStyle(props.userId, saved.value, {
          avatar: draft.avatar,
          banner: draft.banner,
          bg: draft.bg,
          name_style: draftName.value,
          avatar_mode: draft.avatar_mode,
          featured: draftFeatured.value,
          status: draftStatus.value,
          theme: draftTheme.value,
        })
      : ({ ok: true } as const);
    if (!res.ok) {
      emit("toast", failText(res.error, t("Не удалось сохранить: {error}", { error: res.error })));
      return;
    }
    touched = false;
    revert();
    emit("toast", t("Оформление профиля сохранено"));
  } catch (e) {
    console.error(e);
    emit("toast", failText(e, t("Не удалось сохранить: {error}", { error: e instanceof Error ? e.message : String(e) })));
  } finally {
    saving.value = false;
  }
}

// App.vue просит обратить внимание, когда человек пытается уйти без сохранения
const shaking = ref(false);
watch(profileEditor.nudge, () => {
  shaking.value = false;
  requestAnimationFrame(() => (shaking.value = true));
  setTimeout(() => (shaking.value = false), 700);
});
</script>

<template>
  <div class="pe">
    <!-- Скрытые поля выбора файла: их открывают и вкладка, и предпросмотр -->
    <input
      v-for="k in KINDS"
      :key="k.id"
      :ref="(el) => (inputs[k.id] = el as HTMLInputElement | null)"
      type="file"
      :accept="MEDIA_ACCEPT"
      hidden
      @change="onPick(k.id, $event)"
    />

    <header class="pe-bar" :class="{ dirty, shake: shaking }">
      <div class="pe-bar-title">
        <h1>{{ t("Редактор профиля") }}</h1>
        <p :class="{ warn: dirty }"><i></i>{{ dirty ? t("Есть несохранённые изменения") : t("Все изменения сохранены") }}</p>
      </div>
      <div class="pe-bar-actions">
        <button type="button" class="pe-btn ghost" :disabled="!dirty || saving" @click="revert">
          <RotateCcw :size="16" /> {{ t("Отменить") }}
        </button>
        <button type="button" class="pe-btn" :disabled="!dirty || saving" title="Ctrl+S" @click="save">
          <Save :size="16" /> {{ saving ? t("Сохраняем…") : t("Сохранить") }}
        </button>
      </div>
    </header>

    <div class="pe-grid">
      <div class="pe-main">
        <nav class="pe-tabs" role="tablist" :aria-label="t('Разделы редактора')">
          <button
            v-for="tb in TABS"
            :key="tb.id"
            type="button"
            role="tab"
            :aria-selected="tab === tb.id"
            :class="['pe-tab', { on: tab === tb.id }]"
            @click="tab = tb.id"
          >
            <component :is="tb.icon" :size="17" />
            {{ t(tb.label) }}
            <i v-if="tabDirty(tb.id)" class="pe-dot" :title="t('Есть несохранённые изменения')"></i>
          </button>
        </nav>

        <!-- ===== Картинки ===== -->
        <section v-if="tab === 'images'" class="pe-panel" role="tabpanel">
          <article v-for="k in KINDS" :key="k.id" :class="['pe-media', k.id]">
            <div v-if="k.id === 'avatar' && mode === 'skin3d'" class="pe-drop skin3d">
              <SkinViewer3D v-if="skin.dataUrl" :src="skin.dataUrl" :slim="skinSlim" :height="112" :live="liveAvatarOn" />
              <span v-else class="pe-drop-empty">{{ t("Скин не выбран") }}</span>
            </div>
            <div
              v-else
              :class="['pe-drop', { over: dragging === k.id, filled: !!shown(k.id) }]"
              role="button"
              tabindex="0"
              :aria-label="t('Выбрать файл: {name}', { name: t(k.title) })"
              @click="pick(k.id)"
              @keydown.enter.prevent="pick(k.id)"
              @dragover.prevent="dragging = k.id"
              @dragleave="dragging = null"
              @drop.prevent="onDrop(k.id, $event)"
            >
              <img v-if="shown(k.id)" :src="shown(k.id)!" alt="" draggable="false" />
              <span v-else class="pe-drop-empty"><ImagePlus :size="22" />{{ t("Перетащите файл") }}</span>
              <span v-if="shown(k.id)" class="pe-drop-hover"><Camera :size="18" />{{ t("Заменить") }}</span>
            </div>

            <div class="pe-media-info">
              <h2>{{ t(k.title) }}</h2>
              <div v-if="k.id === 'avatar'" class="pe-seg" role="group" :aria-label="t('Режим аватара')">
                <button type="button" :class="{ on: mode === 'image' }" @click="setMode('image')">{{ t("Картинка / GIF") }}</button>
                <button type="button" :class="{ on: mode === 'skin3d' }" @click="setMode('skin3d')">{{ t("3D-скин") }}</button>
              </div>
              <p v-if="k.id === 'avatar' && mode === 'skin3d'">
                {{ t("В профиле будет вращающаяся 3D-модель вашего скина, её можно крутить мышью. Скин берётся из раздела «Скины» и обновляется сам. Картинка ниже остаётся аватаром в списках, чатах и звонках.") }}
              </p>
              <label v-if="k.id === 'avatar' && mode === 'skin3d'" class="pe-switch pe-live">
                <input v-model="liveAvatarOn" type="checkbox" />
                <i aria-hidden="true"></i>
                <span><Activity :size="15" /> {{ t("Живой аватар: повторять мои действия в игре") }}</span>
              </label>
              <p v-if="k.id === 'avatar' && mode === 'skin3d' && liveAvatarOn" class="pe-hint">
                {{ t("Пока вы играете, модель ходит, бегает, приседает, бьёт, ест, плавает и носит вашу броню. Нужен помощник Axion в игре; без игры показывается обычный скин. Применяется сразу, без сохранения.") }}
              </p>
              <p v-else>{{ t("{hint} PNG, JPG, WEBP, GIF, AVIF.", { hint: t(k.hint) }) }}</p>
              <p v-if="errors[k.id]" class="pe-err">{{ errors[k.id] }}</p>
              <p v-else-if="draft[k.id] !== undefined" class="pe-pending">
                {{ draft[k.id] === null ? t("Будет убрано после сохранения") : t("Новый файл, ещё не сохранён") }}
              </p>
              <div class="pe-row">
                <button type="button" class="pe-btn small" @click="pick(k.id)">
                  <ImagePlus :size="15" /> {{ shown(k.id) ? t("Заменить") : t("Загрузить") }}
                </button>
                <button v-if="shown(k.id)" type="button" class="pe-btn small ghost" @click="clearMedia(k.id)">
                  <Trash2 :size="15" /> {{ t("Убрать") }}
                </button>
                <button v-if="draft[k.id] !== undefined" type="button" class="pe-btn small ghost" @click="undoMedia(k.id)">
                  <RotateCcw :size="15" /> {{ t("Вернуть") }}
                </button>
              </div>
            </div>
          </article>
        </section>

        <!-- ===== Тема профиля ===== -->
        <section v-else-if="tab === 'theme'" class="pe-panel" role="tabpanel">
          <div class="pe-group">
            <h2>{{ t("Тема профиля") }}</h2>
            <p class="pe-hint">
              {{ t("Эту тему увидят все, кто открывает ваш профиль. На тему вашего лаунчера, которая выбирается в настройках, она не влияет.") }}
            </p>
            <div class="pe-themes">
              <button type="button" :class="['pe-theme', { on: !themeEdit.id }]" @click="pickProfileTheme(null)">
                <i class="none"></i>
                {{ t("Как у зрителя") }}
              </button>
              <button
                v-for="th in THEMES"
                :key="th.id"
                type="button"
                :class="['pe-theme', { on: themeEdit.id === th.id && !themeEdit.accent }]"
                @click="pickProfileTheme(th.id)"
              >
                <i :style="{ background: th.bg, borderColor: th.accent }"><b :style="{ background: th.accent }"></b></i>
                {{ t(th.name) }}
              </button>
            </div>
          </div>
          <div class="pe-group">
            <h2>{{ t("Свой акцентный цвет") }}</h2>
            <div class="pe-row">
              <ColorPicker :model-value="themeAccent" @update:model-value="setThemeAccent" />
              <button v-if="themeEdit.accent" type="button" class="pe-btn small ghost" @click="themeEdit.accent = ''">
                <RotateCcw :size="15" /> {{ t("Сбросить") }}
              </button>
            </div>
          </div>
        </section>

        <!-- ===== Ник ===== -->
        <section v-else-if="tab === 'name'" class="pe-panel" role="tabpanel">
          <div class="pe-group">
            <h2>{{ t("Готовые стили") }}</h2>
            <div class="pe-chips">
              <button v-for="p in NAME_PRESETS" :key="p.label" type="button" class="pe-chip" @click="applyPreset(p.style)">
                <StyledName :name="t(p.label)" :override="p.style" still />
              </button>
            </div>
          </div>

          <div v-for="g in FONT_GROUPS" :key="g.id" class="pe-group">
            <h2>{{ t("Шрифт: {g}", { g: t(g.label).toLowerCase() }) }}</h2>
            <div class="pe-chips">
              <button
                v-for="f in NAME_FONTS.filter((x) => x.group === g.id)"
                :key="f.id"
                type="button"
                :class="['pe-chip tall', { on: nameEdit.font === f.id }]"
                @click="nameEdit.font = f.id"
              >
                <StyledName :name="nick" :override="fontSample(f.id)" still />
                <small>{{ t(f.label) }}</small>
              </button>
            </div>
          </div>

          <div class="pe-group">
            <h2>{{ t("Цвет") }}</h2>
            <div class="pe-seg" role="group" :aria-label="t('Тип заливки')">
              <button type="button" :class="{ on: nameEdit.fill === 'solid' }" @click="nameEdit.fill = 'solid'">{{ t("Один цвет") }}</button>
              <button type="button" :class="{ on: nameEdit.fill === 'gradient' }" @click="nameEdit.fill = 'gradient'">{{ t("Градиент") }}</button>
            </div>
            <div v-for="row in colorRows" :key="row.key" class="pe-color">
              <span>{{ row.label }}</span>
              <div class="pe-swatches">
                <button
                  v-for="c in SWATCHES"
                  :key="c"
                  type="button"
                  :class="['pe-sw', { on: nameEdit[row.key].toLowerCase() === c }]"
                  :style="{ background: c }"
                  :aria-label="t('Цвет {c}', { c })"
                  @click="nameEdit[row.key] = c"
                ></button>
                <label class="pe-sw custom" :title="t('Свой цвет')">
                  <input v-model="nameEdit[row.key]" type="color" />
                </label>
              </div>
            </div>
          </div>

          <div v-for="g in EFFECT_GROUPS" :key="g.id" class="pe-group">
            <h2>{{ t("Эффект: {g}", { g: t(g.label).toLowerCase() }) }}</h2>
            <div class="pe-chips">
              <button
                v-for="e in NAME_EFFECTS.filter((x) => x.group === g.id)"
                :key="e.id"
                type="button"
                :class="['pe-chip tall', { on: nameEdit.effect === e.id }]"
                @click="nameEdit.effect = e.id"
              >
                <StyledName :name="nick" :override="{ ...nameEdit, effect: e.id }" :still="!isParticle(e.id)" />
                <small>{{ t(e.label) }}</small>
              </button>
            </div>
          </div>

          <div class="pe-row">
            <button type="button" class="pe-btn small ghost" :disabled="!draftName" @click="Object.assign(nameEdit, DEFAULT_NAME_STYLE)">
              <RotateCcw :size="15" /> {{ t("Обычный ник") }}
            </button>
          </div>
        </section>

        <!-- ===== Виджет ===== -->
        <section v-else-if="tab === 'widget'" class="pe-panel" role="tabpanel">
          <div class="pe-group">
            <h2>{{ t("Что показывать в профиле") }}</h2>
            <div class="pe-seg" role="group" :aria-label="t('Тип виджета')">
              <button type="button" :class="{ on: feat.kind === 'none' }" @click="feat.kind = 'none'">{{ t("Ничего") }}</button>
              <button type="button" :class="{ on: feat.kind === 'pack' }" @click="feat.kind = 'pack'">{{ t("Любимый модпак") }}</button>
              <button type="button" :class="{ on: feat.kind === 'server' }" @click="feat.kind = 'server'">{{ t("Основной сервер") }}</button>
            </div>
          </div>

          <div v-if="feat.kind === 'pack'" class="pe-group">
            <h2>{{ t("Выберите сборку") }}</h2>
            <div v-if="featPacks.length || feat.packName" class="pe-packs">
              <button
                v-for="m in featPacks"
                :key="m.id"
                type="button"
                :class="['pe-pack', { on: feat.packName === m.name }]"
                @click="pickPack(m)"
              >
                <strong>{{ m.name }}</strong>
                <small>{{ loaderName[m.loader] ?? m.loader }}, {{ m.mc_version }}<template v-if="m.favorite"> · {{ t("в избранном") }}</template></small>
              </button>
              <button
                v-if="feat.packName && !selectedPack"
                type="button"
                class="pe-pack on"
              >
                <strong>{{ feat.packName }}</strong>
                <small>{{ t("Нет в вашей библиотеке") }}</small>
              </button>
            </div>
            <p v-else class="pe-hint">{{ t("В библиотеке пока нет сборок. Создайте или установите сборку, и она появится здесь.") }}</p>
          </div>

          <div v-if="feat.kind === 'server'" class="pe-group">
            <h2>{{ t("Сервер") }}</h2>
            <label class="pe-field">
              <span>{{ t("Название") }}</span>
              <input v-model="feat.sname" type="text" :maxlength="FEATURED_LIMITS.name" :placeholder="t('Например, MyCraft')" />
            </label>
            <label class="pe-field">
              <span>{{ t("Адрес") }}</span>
              <input v-model="feat.address" type="text" maxlength="106" spellcheck="false" placeholder="play.example.com:25565" />
            </label>
            <div class="pe-field">
              <span>{{ t("Ваша роль на сервере") }}</span>
              <div class="pe-chips">
                <button
                  v-for="r in SERVER_ROLES"
                  :key="r"
                  type="button"
                  :class="['pe-chip', { on: feat.role === r }]"
                  @click="feat.role = feat.role === r ? '' : r"
                >
                  {{ t(r) }}
                </button>
              </div>
              <input v-model="feat.role" type="text" :maxlength="FEATURED_LIMITS.role" :placeholder="t('Или своя роль')" />
              <small class="pe-hint">{{ t("Роль вы указываете сами, лаунчер её не проверяет.") }}</small>
            </div>
          </div>

          <label v-if="feat.kind !== 'none'" class="pe-field">
            <span>{{ t("Подпись (необязательно)") }}</span>
            <input v-model="feat.note" type="text" :maxlength="FEATURED_LIMITS.note" :placeholder="t('Например, «играем с друзьями каждый вечер»')" />
          </label>

          <p v-if="featError && feat.kind !== 'none'" class="pe-err">{{ featError }}</p>
        </section>

        <!-- ===== Статус ===== -->
        <section v-else-if="tab === 'status'" class="pe-panel" role="tabpanel">
          <label class="pe-field">
            <span>{{ t("Короткий статус ({n}/{max})", { n: stat.text.length, max: STATUS_LIMIT }) }}</span>
            <input v-model="stat.text" type="text" :maxlength="STATUS_LIMIT" :placeholder="t('Копаю шахту…')" />
          </label>

          <div class="pe-group">
            <h2>{{ t("Иконка") }}</h2>
            <div class="pe-seg" role="group" :aria-label="t('Тип иконки')">
              <button type="button" :class="{ on: stat.iconTab === 'items' }" @click="stat.iconTab = 'items'">{{ t("Предметы Minecraft") }}</button>
              <button type="button" :class="{ on: stat.iconTab === 'emoji' }" @click="stat.iconTab = 'emoji'">{{ t("Эмодзи") }}</button>
            </div>

            <div v-if="stat.iconTab === 'items'" class="pe-icons">
              <button
                v-for="it in MC_ITEMS"
                :key="it.id"
                type="button"
                :class="['pe-ico', { on: stat.icon === 'i:' + it.id }]"
                :title="t(it.label)"
                :aria-label="t(it.label)"
                :aria-pressed="stat.icon === 'i:' + it.id"
                @click="pickIcon('i:' + it.id)"
              >
                <McIcon :icon="'i:' + it.id" :size="34" />
              </button>
            </div>
            <p v-if="stat.iconTab === 'items'" class="pe-hint">
              {{ selectedItem ? t(selectedItem.label) : t("Нажмите на предмет. Повторное нажатие убирает иконку.") }}
            </p>

            <template v-else>
              <div class="pe-icons">
                <button
                  v-for="e in QUICK_EMOJI"
                  :key="e"
                  type="button"
                  :class="['pe-ico', { on: stat.icon === 'e:' + e }]"
                  :aria-pressed="stat.icon === 'e:' + e"
                  @click="pickIcon('e:' + e)"
                >
                  <McIcon :icon="'e:' + e" :size="30" />
                </button>
              </div>
              <label class="pe-field">
                <span>{{ t("Или любой другой эмодзи (на Windows: Win + .)") }}</span>
                <input v-model="stat.custom" type="text" maxlength="16" :placeholder="t('Вставьте эмодзи')" />
              </label>
            </template>
          </div>

          <div class="pe-group">
            <h2>{{ t("Очистить через") }}</h2>
            <div class="pe-chips">
              <button
                v-for="d in STATUS_DURATIONS"
                :key="d.label"
                type="button"
                :class="['pe-chip', { on: stat.minutes === d.minutes }]"
                :disabled="statEmpty"
                @click="stat.minutes = d.minutes"
              >
                {{ t(d.label) }}
              </button>
            </div>
            <p v-if="stat.minutes === 'keep'" class="pe-hint">{{ t("Сейчас статус очистится сам, срок не меняется. Выберите значение, чтобы задать новый.") }}</p>
          </div>

          <div class="pe-row">
            <button type="button" class="pe-btn small ghost" :disabled="statEmpty" @click="stat.text = ''; stat.icon = null; stat.custom = ''">
              <Trash2 :size="15" /> {{ t("Убрать статус") }}
            </button>
          </div>

          <div class="pe-group">
            <h2>{{ t("Игровой статус") }}</h2>
            <label class="pe-switch">
              <input v-model="showPlaying" type="checkbox" />
              <i aria-hidden="true"></i>
              <span><Gamepad2 :size="15" /> {{ t("Показывать, в какую сборку я играю") }}</span>
            </label>
            <p class="pe-hint">{{ t("Рядом с «В сети» друзья увидят название сборки, версию Minecraft и ядро. Применяется сразу, без сохранения.") }}</p>
          </div>
        </section>

        <!-- ===== Музыка ===== -->
        <section v-else-if="tab === 'music'" class="pe-panel" role="tabpanel">
          <div class="pe-group">
            <h2>{{ t("Саундтрек профиля") }}</h2>
            <p class="pe-hint">
              {{ t("Короткая 8-bit мелодия играет фоном, когда вы или ваши друзья открываете ваш профиль. Нажмите на мелодию, чтобы выбрать её, а на кнопку слева, чтобы послушать.") }}
            </p>
            <p v-if="soundMuted" class="pe-hint pe-pending">{{ t("Звук выключен в плеере на этом компьютере: включите его кнопкой в карточке справа.") }}</p>
          </div>

          <SoundCloudPicker :current="snd.id" @pick="pickCustom" />

          <div class="pe-tracks">
            <button type="button" :class="['pe-track none', { on: snd.id === null }]" @click="pickTrack(null)">
              <span class="pe-track-ico"><VolumeX :size="18" /></span>
              <span class="pe-track-text">
                <strong>{{ t("Без музыки") }}</strong>
                <small>{{ t("В профиле будет тишина") }}</small>
              </span>
            </button>

            <div v-for="tr in TRACKS" :key="tr.id" :class="['pe-track', { on: snd.id === tr.id, now: sndNow(tr.id) }]">
              <button
                type="button"
                class="pe-track-play"
                :title="sndNow(tr.id) ? t('Остановить') : t('Послушать')"
                :aria-label="t('{action}: {title}', { action: sndNow(tr.id) ? t('Остановить') : t('Послушать'), title: t(tr.title) })"
                @click="toggleSound(tr.id)"
              >
                <Pause v-if="sndNow(tr.id)" :size="16" />
                <Play v-else :size="16" />
              </button>
              <button type="button" class="pe-track-pick" :aria-pressed="snd.id === tr.id" @click="pickTrack(tr.id)">
                <span class="pe-track-text">
                  <strong>{{ t(tr.title) }}</strong>
                  <small>{{ t("{sub} · {bpm} уд/мин", { sub: t(tr.sub), bpm: tr.bpm }) }}</small>
                </span>
                <span class="pe-track-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <!-- ===== Предпросмотр: можно кликать по аватару, баннеру и фону ===== -->
      <aside class="pe-side" :style="previewVars">
        <h2 class="pe-side-title">{{ t("Так вас увидят") }}</h2>
        <div class="pe-stage" :class="{ 'has-bg': !!shown('bg') }" :style="stageStyle">
          <button type="button" class="pe-bgbtn" @click="pick('bg')"><ImageIcon :size="14" />{{ t("Фон") }}</button>
          <div class="pe-card">
            <button type="button" class="pe-banner" :class="{ 'has-img': !!shown('banner') }" :style="bannerStyle" @click="pick('banner')">
              <span class="pe-hot"><Camera :size="15" />{{ t("Баннер") }}</span>
            </button>
            <div class="pe-card-body">
              <div v-if="mode === 'skin3d'" class="pe-ava-wrap three" :style="frameVars">
                <SkinViewer3D v-if="skin.dataUrl" :src="skin.dataUrl" :slim="skinSlim" :height="150" :live="liveAvatarOn" />
                <b class="pe-lvl">{{ level ?? 1 }}</b>
              </div>
              <div v-else class="pe-ava-wrap" :style="frameVars">
                <button type="button" class="pe-ava" :aria-label="t('Сменить аватар')" @click="pick('avatar')">
                  <UserAvatar :user-id="userId" :name="nickname" :custom="shown('avatar')" />
                  <span class="pe-hot round"><Camera :size="18" /></span>
                </button>
                <b class="pe-lvl">{{ level ?? 1 }}</b>
              </div>
              <StatusBubble
                v-if="previewStatus"
                class="pe-bubble"
                :status="previewStatus"
                :style="{ left: mode === 'skin3d' ? '142px' : '114px', maxWidth: `calc(100% - ${mode === 'skin3d' ? 154 : 126}px)` }"
              />
              <h3><StyledName :name="nick" :override="draftName" /></h3>
              <p class="pe-online"><i></i> {{ t("В сети") }}<PlayingBadge v-if="showPlaying" :raw="demoPlaying" compact /></p>
            </div>
          </div>
        </div>

        <div class="pe-mini" :aria-label="t('Как вы выглядите в списке друзей')">
          <span class="pe-mini-ava"><UserAvatar :user-id="userId" :name="nickname" :custom="shown('avatar')" /></span>
          <span class="pe-mini-text">
            <StyledName :name="nick" :override="draftName" still />
            <small>{{ t("В списке друзей") }}</small>
          </span>
        </div>
        <SoundtrackBadge :track-id="snd.id" :autoplay="false" compact />
        <FeaturedWidget :item="draftFeatured" :stats="selectedPack" compact />
        <p class="pe-note">{{ t("Нажмите на аватар, баннер или «Фон», чтобы заменить картинку. Ctrl+S сохраняет.") }}</p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.pe {
  --panel-2: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  --panel-3: color-mix(in srgb, var(--panel, #111614), #000 40%);
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  max-width: 1120px;
  margin: 0 auto;
  padding-bottom: 96px; /* место под нижнюю панель «Играть» */
  color: var(--text);
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.pe h1,
.pe h2,
.pe h3 {
  margin: 0;
}

/* ---------- Верхняя панель ---------- */
.pe-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px 18px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  border-left: 4px solid var(--line, #343f38);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
}
.pe-bar.dirty {
  border-color: var(--orange);
}
.pe-bar h1 {
  font-size: 20px;
}
.pe-bar p {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
}
.pe-bar p i {
  width: 8px;
  height: 8px;
  background: #68bb5d;
}
.pe-bar p.warn {
  color: var(--orange);
}
.pe-bar p.warn i {
  background: var(--orange);
  box-shadow: 0 0 8px var(--orange);
}
.pe-bar-actions {
  display: flex;
  gap: 10px;
}
.pe-bar.shake {
  animation: pe-shake 0.5s ease;
}
@keyframes pe-shake {
  20% { transform: translateX(-8px); }
  40% { transform: translateX(8px); }
  60% { transform: translateX(-5px); }
  80% { transform: translateX(5px); }
}

/* ---------- Сетка ---------- */
.pe-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 18px;
  align-items: start;
}
@media (max-width: 940px) {
  .pe-grid {
    grid-template-columns: 1fr;
  }
  .pe-side {
    order: -1;
    position: static;
  }
}
.pe-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* ---------- Вкладки ---------- */
.pe-tabs {
  display: flex;
  gap: 2px;
  border-bottom: 1px solid var(--line, #343f38);
}
.pe-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 11px 18px;
  font: inherit;
  font-weight: 700;
  color: var(--muted);
  background: transparent;
  border: 0;
  border-bottom: 3px solid transparent;
  margin-bottom: -1px;
  cursor: pointer;
}
.pe-tab:hover {
  color: var(--text);
  background: var(--panel-2);
}
.pe-tab.on {
  color: var(--text);
  background: var(--panel, #111614);
  border-bottom-color: var(--orange);
}
.pe-tab:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: -2px;
}
.pe-dot {
  width: 8px;
  height: 8px;
  background: var(--orange);
}
.pe-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  border-top: 0;
}

/* ---------- Картинки ---------- */
.pe-media {
  display: flex;
  gap: 16px;
  padding: 14px;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.pe-media.banner,
.pe-media.bg {
  flex-direction: column;
}
.pe-media-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.pe-media-info h2 {
  font-size: 16px;
}
.pe-media-info p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.pe-drop {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  overflow: hidden;
  cursor: pointer;
  background: var(--panel-3);
  border: 1px dashed var(--line, #343f38);
}
.pe-media.avatar .pe-drop { width: 112px; height: 112px; }
.pe-media.banner .pe-drop { width: 100%; aspect-ratio: 3 / 1; }
.pe-media.bg .pe-drop { width: 100%; aspect-ratio: 16 / 6; }
.pe-drop:hover,
.pe-drop.over {
  border-color: var(--orange);
}
.pe-drop:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}
.pe-media.avatar .pe-drop.skin3d {
  width: 130px;
  height: 130px;
  cursor: default;
  border-style: solid;
}
.pe-drop.filled {
  border-style: solid;
}
.pe-drop img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pe-drop-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.pe-drop-hover {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  opacity: 0;
  background: rgba(8, 11, 10, 0.62);
  transition: opacity 0.15s;
}
.pe-drop:hover .pe-drop-hover,
.pe-drop:focus-visible .pe-drop-hover {
  opacity: 1;
}
.pe .pe-err {
  color: #df6055;
}
.pe .pe-pending {
  color: var(--orange);
}
.pe-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* ---------- Ник ---------- */
.pe-group {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.pe-group h2 {
  font-size: 14px;
  color: var(--muted);
}
.pe-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.pe-chip {
  position: relative;
  overflow: hidden; /* частицы не вылезают за кнопку */
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
  padding: 7px 12px;
  font: inherit;
  font-size: 15px;
  color: var(--text);
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-chip.tall {
  min-width: 112px;
  padding: 9px 12px 7px;
  font-size: 17px;
}
.pe-chip small {
  font-size: 11px;
  color: var(--muted);
}
.pe-chip:hover {
  border-color: var(--muted);
}
.pe-chip.on {
  border-color: var(--orange);
  box-shadow: inset 0 0 0 1px var(--orange);
}
.pe-themes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 10px;
}
.pe-theme {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  font: inherit;
  color: var(--text);
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-theme i {
  position: relative;
  display: block;
  width: 100%;
  height: 40px;
  border: 2px solid var(--line, #343f38);
}
.pe-theme i.none {
  background: repeating-linear-gradient(45deg, var(--panel-3), var(--panel-3) 6px, var(--panel-2) 6px, var(--panel-2) 12px);
}
.pe-theme i b {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  height: 8px;
}
.pe-theme:hover {
  border-color: var(--muted);
}
.pe-theme.on {
  border-color: var(--orange);
  box-shadow: inset 0 0 0 1px var(--orange);
}
.pe-theme:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}
.pe-seg {
  display: inline-flex;
  align-self: flex-start;
  border: 1px solid var(--line, #343f38);
}
.pe-seg button {
  padding: 8px 16px;
  font: inherit;
  font-weight: 700;
  color: var(--muted);
  background: var(--panel-2);
  border: 0;
  cursor: pointer;
}
.pe-seg button + button {
  border-left: 1px solid var(--line, #343f38);
}
.pe-seg button.on {
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}
.pe-color {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--muted);
}
.pe-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pe-sw {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 2px solid var(--panel-3);
  box-shadow: 0 0 0 1px var(--line, #343f38);
  cursor: pointer;
}
.pe-sw:hover {
  box-shadow: 0 0 0 1px var(--muted);
}
.pe-sw.on {
  box-shadow: 0 0 0 2px var(--orange);
}
.pe-sw.custom {
  position: relative;
  overflow: hidden;
  background: conic-gradient(#ff4f4f, #ffd24f, #6dff4f, #4fe6ff, #6a4fff, #ff4fd8, #ff4f4f);
}
.pe-sw.custom input {
  position: absolute;
  inset: -6px;
  width: 44px;
  height: 44px;
  opacity: 0;
  cursor: pointer;
}

/* ---------- Кнопки ---------- */
.pe-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  font: inherit;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--orange);
  cursor: pointer;
}
.pe-btn.small {
  padding: 6px 10px;
  font-size: 13px;
}
.pe-btn.ghost {
  color: var(--text);
  background: transparent;
  border-color: var(--line, #343f38);
}
.pe-btn:hover:not(:disabled) {
  filter: brightness(1.1);
}
.pe-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.pe-btn:focus-visible,
.pe-chip:focus-visible,
.pe-sw:focus-visible,
.pe-seg button:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}

/* ---------- Предпросмотр ---------- */
.pe-side {
  position: sticky;
  top: 84px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pe-side-title {
  font-size: 14px;
  color: var(--muted);
}
.pe-stage {
  position: relative;
  padding: 30px 18px 18px;
  background: var(--panel, #111614) center / cover no-repeat;
  border: 1px solid var(--line, #343f38);
}
.pe-stage.has-bg {
  box-shadow: inset 0 0 0 9999px rgba(8, 11, 10, 0.55);
}
.pe-bgbtn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  font: inherit;
  font-size: 12px;
  color: var(--text);
  background: rgba(8, 11, 10, 0.75);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-bgbtn:hover {
  border-color: var(--orange);
}
.pe-card {
  overflow: hidden;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.pe-banner {
  position: relative;
  display: block;
  width: 100%;
  height: 100px;
  padding: 0;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 25%, var(--panel-3)), var(--panel-2)) center / cover no-repeat;
  border: 0;
  cursor: pointer;
}
.pe-hot {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  font-size: 12px;
  color: var(--text);
  background: rgba(8, 11, 10, 0.75);
  opacity: 0;
  transition: opacity 0.15s;
}
.pe-banner:hover .pe-hot,
.pe-banner:focus-visible .pe-hot,
.pe-ava:hover .pe-hot,
.pe-ava:focus-visible .pe-hot {
  opacity: 1;
}
.pe-hot.round {
  inset: 0;
  justify-content: center;
  padding: 0;
  color: var(--text);
}
.pe-banner:focus-visible,
.pe-ava:focus-visible,
.pe-bgbtn:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: -2px;
}
.pe-card-body {
  position: relative;
  padding: 0 16px 16px;
}
.pe-ava-wrap {
  position: relative;
  width: 84px;
  height: 84px;
  margin-top: -42px;
}
.pe-ava {
  position: relative;
  display: grid;
  place-items: center;
  width: 84px;
  height: 84px;
  padding: 0;
  overflow: hidden;
  font: inherit;
  font-size: 30px;
  font-weight: 800;
  color: #1b130e;
  background: #9d684a;
  border: 4px solid var(--frame, #4a5750);
  box-shadow: 0 0 0 2px var(--bg-deep), 0 0 14px var(--glow, transparent);
  cursor: pointer;
}
.pe-ava-wrap.three {
  width: 112px;
  height: 150px;
  margin-top: -96px;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.5));
}
.pe-ava-wrap.three::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 2px;
  width: 80px;
  height: 14px;
  transform: translateX(-50%);
  background: radial-gradient(ellipse, var(--glow, rgba(255, 255, 255, 0.25)), transparent 70%);
  pointer-events: none;
}
.pe-lvl {
  position: absolute;
  right: -8px;
  bottom: -8px;
  min-width: 26px;
  padding: 2px 6px;
  font-size: 13px;
  text-align: center;
  color: var(--accent-ink, #1b130e);
  background: var(--frame, var(--orange));
  border: 1px solid var(--bg-deep);
}
.pe-card-body h3 {
  margin: 12px 0 4px;
  font-size: 22px;
  overflow-wrap: anywhere;
}
.pe-online {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  color: #8fd49a;
}
.pe-online i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #68bb5d;
}
.pe-switch {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
}
.pe-switch input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.pe-switch i {
  position: relative;
  flex: none;
  width: 40px;
  height: 22px;
  background: var(--panel-2, #1a211d);
  border: 1px solid var(--line, #343f38);
  border-radius: 11px;
  transition: background 0.2s, border-color 0.2s;
}
.pe-switch i::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  background: #9aa59d;
  border-radius: 50%;
  transition: transform 0.2s, background 0.2s;
}
.pe-switch input:checked + i {
  background: color-mix(in srgb, var(--accent) 35%, transparent);
  border-color: var(--accent);
}
.pe-switch input:checked + i::after {
  background: var(--accent);
  transform: translateX(18px);
}
.pe-switch input:focus-visible + i {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.pe-switch span {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pe-live {
  margin: 4px 0 2px;
}
.pe-mini {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.pe-mini-ava {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  overflow: hidden;
  font-weight: 800;
  color: #1b130e;
  background: #9d684a;
}
.pe-mini-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-weight: 700;
}
.pe-mini-text small {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}
.pe-icons {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(46px, 1fr));
  gap: 6px;
}
.pe-ico {
  display: grid;
  place-items: center;
  height: 46px;
  padding: 0;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-ico:hover {
  border-color: var(--muted);
}
.pe-ico.on {
  border-color: var(--orange);
  box-shadow: inset 0 0 0 1px var(--orange);
}
.pe-ico:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}
.pe-bubble {
  position: absolute;
  top: 8px;
  margin: 0;
}
.pe-packs {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 8px;
}
.pe-pack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 9px 12px;
  text-align: left;
  font: inherit;
  color: var(--text);
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-pack strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pe-pack small {
  font-size: 12px;
  color: var(--muted);
}
.pe-pack:hover {
  border-color: var(--muted);
}
.pe-pack.on {
  border-color: var(--orange);
  box-shadow: inset 0 0 0 1px var(--orange);
}
.pe-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--muted);
}
.pe-field input[type="text"] {
  padding: 9px 11px;
  font: inherit;
  color: var(--text);
  background: var(--panel-3);
  border: 1px solid var(--line, #343f38);
}
.pe-field input[type="text"]:focus {
  outline: 2px solid var(--orange);
  outline-offset: -1px;
}
.pe .pe-hint {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.pe-note {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

/* ---------- Музыка ---------- */
.pe-tracks {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}
.pe-track {
  display: flex;
  align-items: stretch;
  min-width: 0;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.pe-track:hover {
  border-color: var(--muted);
}
.pe-track.on {
  border-color: var(--orange);
  box-shadow: inset 0 0 0 1px var(--orange);
}
.pe-track.now {
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 16%, var(--panel-2)), var(--panel-2) 70%);
}
.pe-track.none {
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  font: inherit;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.pe-track-ico {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  color: var(--muted);
  background: var(--panel-3);
  border: 1px solid var(--line, #343f38);
}
.pe-track-play {
  flex: none;
  display: grid;
  place-items: center;
  width: 46px;
  color: var(--text);
  background: var(--panel-3);
  border: 0;
  border-right: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.pe-track-play:hover {
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}
.pe-track.now .pe-track-play {
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}
.pe-track-pick {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  padding: 9px 12px;
  font: inherit;
  color: var(--text);
  text-align: left;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.pe-track-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.pe-track-text strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pe-track-text small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--muted);
}
.pe-track-eq {
  flex: none;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  width: 20px;
  height: 18px;
}
.pe-track-eq i {
  flex: 1;
  height: 3px;
  background: var(--line, #343f38);
}
.pe-track.now .pe-track-eq i {
  background: var(--orange);
  animation: pe-eq 0.8s steps(5) infinite;
}
.pe-track.now .pe-track-eq i:nth-child(2) { animation-delay: -0.2s; }
.pe-track.now .pe-track-eq i:nth-child(3) { animation-delay: -0.4s; }
.pe-track.now .pe-track-eq i:nth-child(4) { animation-delay: -0.6s; }
@keyframes pe-eq {
  0%, 100% { height: 3px; }
  25% { height: 17px; }
  50% { height: 8px; }
  75% { height: 13px; }
}
.pe-track-play:focus-visible,
.pe-track-pick:focus-visible,
.pe-track.none:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: -2px;
}
</style>