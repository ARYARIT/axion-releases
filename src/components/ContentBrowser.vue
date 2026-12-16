<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Map as MapIcon,
  Network,
  Package,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "@lucide/vue";
import DependencyTree from "./DependencyTree.vue";
import { dependentsOf, requirementsOf } from "../lib/modGraph";
import { t, intlLocale } from "../lib/i18n";
import { tErr } from "../lib/tErr";
import NetworkNotice from "./NetworkNotice.vue";
import { friendlyError, isNetworkError, onBackOnline } from "../lib/network";

type ContentType = "mod" | "resourcepack" | "shader" | "map";
type Sort = "relevance" | "downloads" | "follows" | "newest" | "updated";
type Source = "modrinth" | "curseforge";
type Item = {
  id: string;
  source: Source;
  title: string;
  description: string;
  icon: string | null;
  author: string;
  downloads: number;
  type: ContentType;
  categories: string[];
  updated: string;
  created: string;
};
type Category = { id: string; label: string };
type Pack = { id: number; name: string; mc_version: string; loader: string };
type Installed = {
  name: string;
  title: string;
  subtitle: string;
  enabled: boolean;
  canToggle: boolean;
  icon: string | null;
  source: Source | null;
  projectId?: string | null;
};

type Block = { t: "h" | "p" | "li"; text: string };
type Detail = {
  description: Block[];
  gallery: { url: string; title: string; description: string }[];
  author: string;
  downloads: number;
  followers: number | null;
  created: string;
  updated: string;
  categories: string[];
  loaders: string[];
  mcVersions: string[];
  url: string;
};

const props = defineProps<{ pack: Pack }>();
const emit = defineEmits<{ (e: "close"): void }>();

const closing = ref(false);
// сначала играем анимацию закрытия, потом сообщаем родителю
function close() {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit("close"), 160);
}

const api = (window as any).api;

const tabs: { id: ContentType; label: string }[] = [
  { id: "mod", label: "Моды" },
  { id: "resourcepack", label: "Ресурспаки" },
  { id: "shader", label: "Шейдеры" },
  { id: "map", label: "Карты" },
];

const sorts: { id: Sort; label: string }[] = [
  { id: "relevance", label: "По релевантности" },
  { id: "downloads", label: "По скачиваниям" },
  { id: "follows", label: "По подпискам" },
  { id: "newest", label: "Сначала новые" },
  { id: "updated", label: "Недавно обновлённые" },
];

const sourceList: { id: Source; label: string }[] = [
  { id: "modrinth", label: "Modrinth" },
  { id: "curseforge", label: "CurseForge" },
];

const LOADER_LABELS: Record<string, string> = {
  forge: "Forge",
  fabric: "Fabric",
  neoforge: "NeoForge",
  quilt: "Quilt",
  iris: "Iris",
  optifine: "OptiFine",
};

const CAT_LIMIT = 10;

const tab = ref<ContentType>("mod");
const query = ref("");
const sort = ref<Sort>("relevance");
const sources = ref<Source[]>(["modrinth", "curseforge"]);
const filterVersion = ref(props.pack.mc_version);
const filterLoader = ref(props.pack.loader);
const selectedCats = ref<string[]>([]);
const showAllCats = ref(false);

const categoryMap = ref<Record<string, Category[]>>({});
const versionList = ref<string[]>([props.pack.mc_version]);

const items = ref<Item[]>([]);
const hasMore = ref(false);
const offsets = ref<Record<string, number>>({});
const loading = ref(false);
const error = ref("");
const note = ref("");
const installed = ref<Installed[]>([]);
const treeOpen = ref(false);
const togglingName = ref<string | null>(null);
const brokenIcons = reactive(new Set<string>());
const busyKey = ref<string | null>(null);
type VersionOpt = { id: string; label: string; date: string; channel: string };
const versionsOf = reactive<Record<string, VersionOpt[]>>({});
const versionsLoading = reactive<Record<string, boolean>>({});
const versionsError = reactive<Record<string, string>>({});
const picked = reactive<Record<string, string>>({});
// что уже есть в этой сборке: из списка установленного (по id проекта) + только что скачанное
const justAdded = reactive(new Set<string>());
const addedKeys = computed(
  () => new Set(installed.value.filter((i) => i.source && i.projectId).map((i) => `${i.source}:${i.projectId}`)),
);
const isAdded = (it: Item) => addedKeys.value.has(itemKey(it)) || justAdded.has(itemKey(it));
const message = ref("");
const importing = ref(false);
const hasKey = ref(true);
const keyInput = ref("");
const keyBusy = ref(false);
const keyError = ref("");

let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
let lastQuery = "";

const isMap = computed(() => tab.value === "map");
const activeSources = computed<Source[]>(() => (isMap.value ? ["curseforge"] : sources.value));
const needKey = computed(() => activeSources.value.includes("curseforge") && !hasKey.value);
const loaderChoices = computed(() =>
  tab.value === "mod" ? ["forge", "fabric", "neoforge", "quilt"] : tab.value === "shader" ? ["iris", "optifine"] : [],
);
const loaderAny = computed(() => (tab.value === "mod" ? t("Любое ядро") : t("Iris и OptiFine")));
const cats = computed(() => categoryMap.value[tab.value] ?? []);
const visibleCats = computed(() => (showAllCats.value ? cats.value : cats.value.slice(0, CAT_LIMIT)));
const enabledCount = computed(() => installed.value.filter((i) => i.enabled).length);
const typeIcon = computed(() => ({ mod: Package, resourcepack: Palette, shader: Sparkles, map: MapIcon })[tab.value]);

const defaultLoader = (type: ContentType) => (type === "mod" ? props.pack.loader : "");
const matchesPack = computed(
  () => filterVersion.value === props.pack.mc_version && filterLoader.value === defaultLoader(tab.value),
);
const installHint = computed(() => {
  if (matchesPack.value) return "";
  const loader = tab.value === "mod" ? ` · ${LOADER_LABELS[props.pack.loader] ?? props.pack.loader}` : "";
  return t("Фильтр отличается от сборки. Скачивание всё равно идёт для {target}.", { target: `Minecraft ${props.pack.mc_version}${loader}` });
});

const loaderLabel = (id: string) => LOADER_LABELS[id] ?? id;
const itemKey = (it: Item) => `${it.source}:${it.id}`;
const sourceLabel = (s: Source) => (s === "curseforge" ? "CurseForge" : "Modrinth");

async function load(append = false) {
  const my = ++seq;
  loading.value = true;
  error.value = "";
  lastQuery = query.value.trim();
  try {
    const r = await api.contentSearch({
      type: tab.value,
      query: lastQuery,
      mcVersion: filterVersion.value,
      loader: filterLoader.value,
      categories: [...selectedCats.value],
      sort: sort.value,
      sources: [...activeSources.value],
      offsets: append ? { ...offsets.value } : {},
    });
    if (my !== seq) return;
    if (!r.ok) {
      error.value = r.error;
      note.value = "";
      if (!append) {
        items.value = [];
        hasMore.value = false;
      }
      return;
    }
    note.value = r.data.note ?? "";
    hasMore.value = r.data.hasMore;
    offsets.value = r.data.offsets ?? {};
    items.value = append ? [...items.value, ...r.data.items] : r.data.items;
  } catch (e) {
    if (my !== seq) return;
    console.error(e);
    error.value = t("Не удалось получить список: {error}", { error: e instanceof Error ? e.message : String(e) });
    if (!append) {
      items.value = [];
      hasMore.value = false;
    }
  } finally {
    if (my === seq) loading.value = false;
  }
}

async function loadInstalled() {
  try {
    const r = await api.contentList(props.pack.id, tab.value);
    installed.value = r.ok ? r.data : [];
  } catch {
    installed.value = [];
  }
}

async function loadMeta() {
  try {
    const c = await api.contentCategories();
    if (c.ok) categoryMap.value = c.data;
  } catch {
    categoryMap.value = {};
  }
  try {
    const list: string[] = await api.mcVersions();
    if (list.length) {
      versionList.value = list.includes(props.pack.mc_version) ? list : [props.pack.mc_version, ...list];
    }
  } catch {
    versionList.value = [props.pack.mc_version];
  }
}

async function loadKeyStatus() {
  try {
    const s = await api.contentCfStatus();
    hasKey.value = !!s?.hasKey;
  } catch {
    hasKey.value = false;
  }
}

async function saveKey() {
  keyBusy.value = true;
  keyError.value = "";
  try {
    const r = await api.contentCfSetKey(keyInput.value);
    if (!r.ok) {
      keyError.value = r.error;
      return;
    }
    hasKey.value = true;
    keyInput.value = "";
    loadMeta();
    load();
  } catch {
    keyError.value = t("Не удалось сохранить ключ");
  } finally {
    keyBusy.value = false;
  }
}

async function loadVersions(it: Item) {
  const k = itemKey(it);
  if (versionsOf[k] || versionsLoading[k]) return;
  versionsLoading[k] = true;
  try {
    const r = await api.contentVersions({ id: it.id, type: it.type, source: it.source }, props.pack.mc_version, props.pack.loader);
    if (r.ok) {
      versionsOf[k] = r.data;
      versionsError[k] = "";
    } else {
      versionsError[k] = r.error;
    }
  } catch (e) {
    versionsError[k] = e instanceof Error ? e.message : String(e);
  } finally {
    versionsLoading[k] = false;
  }
}
const verLabel = (v: VersionOpt) =>
  `${v.label}${v.channel && v.channel !== "release" ? ` (${v.channel})` : ""}${v.date ? ` · ${fmtDate(v.date)}` : ""}`;
function pickVersion(it: Item, e: Event) {
  picked[itemKey(it)] = (e.target as HTMLSelectElement).value;
}

const detailItem = ref<Item | null>(null);
const detail = ref<Detail | null>(null);
const detailLoading = ref(false);
const detailError = ref("");
const shot = ref(0);
let detailSeq = 0;

const detailKey = computed(() => (detailItem.value ? itemKey(detailItem.value) : ""));
const detailVersions = computed(() => versionsOf[detailKey.value] ?? []);
const detailVersionId = computed(() => picked[detailKey.value] || detailVersions.value[0]?.id || "");
const detailGallery = computed(() => detail.value?.gallery ?? []);
const detailAdded = computed(() => (detailItem.value ? isAdded(detailItem.value) : false));
const detailBusy = computed(() => !!detailItem.value && busyKey.value === detailKey.value);
const detailVersionsLoading = computed(() => !!versionsLoading[detailKey.value]);
const detailNoVersions = computed(
  () => !!detailItem.value && !detailVersionsLoading.value && !!versionsOf[detailKey.value] && !detailVersions.value.length,
);
const detailMc = computed(() => {
  const list = detail.value?.mcVersions ?? [];
  return list.length > 10 ? t("{list} и ещё {n}", { list: list.slice(0, 10).join(", "), n: list.length - 10 }) : list.join(", ");
});

async function openDetail(it: Item) {
  const my = ++detailSeq;
  detailItem.value = it;
  detail.value = null;
  detailError.value = "";
  detailLoading.value = true;
  shot.value = 0;
  delete picked[itemKey(it)];
  loadVersions(it);
  try {
    const r = await api.contentDetails({ id: it.id, type: it.type, source: it.source });
    if (my !== detailSeq) return;
    if (!r.ok) {
      detailError.value = r.error;
      return;
    }
    detail.value = r.data;
  } catch (e) {
    if (my !== detailSeq) return;
    detailError.value = t("Не удалось загрузить описание: {error}", { error: e instanceof Error ? e.message : String(e) });
  } finally {
    if (my === detailSeq) detailLoading.value = false;
  }
}

function closeDetail() {
  detailSeq++;
  detailItem.value = null;
  detail.value = null;
  detailLoading.value = false;
}

function stepShot(d: number) {
  const n = detailGallery.value.length;
  if (n) shot.value = (shot.value + d + n) % n;
}

function openSite() {
  if (detail.value?.url) api.catalogOpen(detail.value.url);
}

async function install(it: Item, versionId?: string) {
  if (isAdded(it) || busyKey.value === itemKey(it)) return;
  busyKey.value = itemKey(it);
  message.value = "";
  try {
    const r = await api.contentInstall(
      props.pack.id,
      { id: it.id, type: it.type, source: it.source, title: it.title, icon: it.icon, versionId: versionId || undefined },
      props.pack.mc_version,
      props.pack.loader,
    );
    if (!r.ok) {
      message.value = friendlyError(r.error);
      return;
    }
    justAdded.add(itemKey(it)); // кнопка сразу становится серой «Добавлено»
    const d = r.data.deps as { added: string[]; enabled: string[]; failed: string[] } | undefined;
    const extra: string[] = [];
    if (d?.added?.length) extra.push(t("Автоматически добавлены зависимости ({n}): {list}", { n: d.added.length, list: d.added.join(", ") }));
    if (d?.enabled?.length) extra.push(t("Включены отключённые зависимости: {list}", { list: d.enabled.join(", ") }));
    if (d?.failed?.length) extra.push(t("Не удалось поставить зависимости: {list}. Поставь их вручную", { list: d.failed.join(", ") }));
    message.value = t("Установлено: {file}", { file: r.data.filename }) + extra.map((s) => `. ${s}`).join("");
    await loadInstalled();
  } catch {
    message.value = t("Не удалось установить. Перезапустите лаунчер.");
  } finally {
    busyKey.value = null;
  }
}

// повторное нажатие на серую кнопку «Добавлено» удаляет мод (ресурспак, шейдер, карту) из сборки
async function uninstall(it: Item) {
  if (busyKey.value === itemKey(it)) return;
  const files = installed.value.filter((i) => i.source === it.source && i.projectId === it.id);
  if (!files.length) {
    // файла нет в списке (например, его убрали вручную): просто возвращаем кнопку «Скачать»
    justAdded.delete(itemKey(it));
    return;
  }
  if (it.type === "map" && !window.confirm(t("Удалить карту «{title}» вместе с прогрессом?", { title: it.title }))) return;
  busyKey.value = itemKey(it);
  message.value = "";
  try {
    for (const f of files) await api.contentRemove(props.pack.id, it.type, f.name);
    justAdded.delete(itemKey(it));
    message.value = t("Удалено: {title}", { title: it.title });
  } catch {
    message.value = t("Не удалось удалить. Перезапустите лаунчер.");
  } finally {
    busyKey.value = null;
    await loadInstalled();
  }
}

async function remove(it: Installed) {
  if (tab.value === "map" && !window.confirm(t("Удалить карту «{title}» вместе с прогрессом?", { title: it.title }))) return;
  await api.contentRemove(props.pack.id, tab.value, it.name);
  if (it.source && it.projectId) justAdded.delete(`${it.source}:${it.projectId}`); // удалили: можно скачать снова
  await loadInstalled();
}

// включить/выключить без удаления файла (файл переименовывается в *.disabled)
async function toggle(it: Installed) {
  if (togglingName.value) return;
  togglingName.value = it.name;
  message.value = "";
  try {
    let after = "";
    if (tab.value === "mod") {
      const g = await api.contentGraph(props.pack.id);
      if (g.ok) {
        if (it.enabled) {
          const broken = dependentsOf(g.data, it.name);
          if (broken.length) {
            const names = broken.slice(0, 8).map((n) => n.name).join(", ");
            const list = broken.length > 8 ? t("{list} и др.", { list: names }) : names;
            const ok = window.confirm(
              t("От «{title}» зависят: {list}.\nБез него они не запустятся. Отключить всё равно?", { title: it.title, list }),
            );
            if (!ok) return;
          }
        } else {
          const need = requirementsOf(g.data, it.name);
          const parts: string[] = [];
          if (need.off.length) parts.push(t("включите ещё: {list}", { list: need.off.map((n) => n.name).join(", ") }));
          if (need.missing.length) parts.push(t("не хватает модов: {list}", { list: need.missing.join(", ") }));
          if (parts.length) after = t("Чтобы «{title}» заработал, {parts}", { title: it.title, parts: parts.join("; ") });
        }
      }
    }
    const r = await api.contentToggle(props.pack.id, tab.value, it.name, !it.enabled);
    if (!r.ok) {
      message.value = friendlyError(r.error);
      return;
    }
    if (after) message.value = after;
    await loadInstalled();
  } catch {
    message.value = t("Не удалось изменить состояние");
  } finally {
    togglingName.value = null;
  }
}

async function importMap(kind: "zip" | "folder") {
  importing.value = true;
  message.value = "";
  try {
    const r = await api.contentImportMap(props.pack.id, kind);
    if (!r.ok) {
      message.value = friendlyError(r.error);
      return;
    }
    if (r.data) {
      message.value = t("Карта добавлена: {name}", { name: r.data.name });
      await loadInstalled();
    }
  } catch {
    message.value = t("Не удалось добавить карту");
  } finally {
    importing.value = false;
  }
}

function toggleSource(s: Source, e: Event) {
  const input = e.target as HTMLInputElement;
  if (sources.value.includes(s)) {
    if (sources.value.length === 1) {
      input.checked = true;
      return;
    }
    sources.value = sources.value.filter((x) => x !== s);
  } else {
    sources.value = [...sources.value, s];
  }
}

function toggleCat(id: string) {
  selectedCats.value = selectedCats.value.includes(id)
    ? selectedCats.value.filter((c) => c !== id)
    : [...selectedCats.value, id];
}

function resetToPack() {
  filterVersion.value = props.pack.mc_version;
  filterLoader.value = defaultLoader(tab.value);
}

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || treeOpen.value) return;
  if (detailItem.value) closeDetail();
  else close();
}

watch(tab, () => {
  treeOpen.value = false;
  closeDetail();
  query.value = "";
  items.value = [];
  message.value = "";
  selectedCats.value = [];
  showAllCats.value = false;
  filterVersion.value = props.pack.mc_version;
  filterLoader.value = defaultLoader(tab.value);
  loadInstalled();
});
watch([tab, sort, sources, filterVersion, filterLoader, selectedCats], () => load(), { deep: true });
watch(query, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (query.value.trim() !== lastQuery) load();
  }, 350);
});

onBackOnline(() => {
  if (!error.value) return;
  loadMeta();
  load();
});

onMounted(async () => {
  window.addEventListener("keydown", onKey);
  loadInstalled();
  await loadKeyStatus();
  load();
  loadMeta();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  clearTimeout(timer);
});

const fmt = (n: number) =>
  n >= 1e6 ? t("{n} млн", { n: (n / 1e6).toFixed(1) }) : n >= 1e3 ? t("{n} тыс", { n: Math.round(n / 1e3) }) : String(n);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(intlLocale());
</script>

<template>
  <Teleport to="body">
    <div class="cb-backdrop" :class="{ closing }" @mousedown.self="close()">
      <div class="cb-box" role="dialog" aria-modal="true" :aria-label="t('Каталог контента')">
        <header class="cb-head">
          <div>
            <h2>{{ t("Контент для «{name}»", { name: pack.name }) }}</h2>
            <p>Minecraft {{ pack.mc_version }} · {{ loaderLabel(pack.loader) }}</p>
          </div>
          <button class="cb-x" type="button" :aria-label="t('Закрыть')" @click="close()"><X :size="18" /></button>
        </header>

        <nav class="cb-tabs">
          <button v-for="tb in tabs" :key="tb.id" type="button" :class="{ on: tab === tb.id }" @click="tab = tb.id">
            {{ t(tb.label) }}
          </button>
        </nav>

        <div class="cb-tools">
          <label class="cb-search">
            <Search :size="16" />
            <input v-model="query" type="search" :placeholder="t('Поиск')" />
          </label>

          <select v-model="sort" class="cb-select" :aria-label="t('Сортировка')">
            <option v-for="s in sorts" :key="s.id" :value="s.id">{{ t(s.label) }}</option>
          </select>

          <select v-model="filterVersion" class="cb-select" :aria-label="t('Версия Minecraft')">
            <option value="">{{ t("Любая версия") }}</option>
            <option v-for="v in versionList" :key="v" :value="v">
              {{ v === pack.mc_version ? t("{v} (сборка)", { v }) : v }}
            </option>
          </select>

          <select v-if="loaderChoices.length" v-model="filterLoader" class="cb-select" :aria-label="t('Загрузчик')">
            <option value="">{{ loaderAny }}</option>
            <option v-for="l in loaderChoices" :key="l" :value="l">
              {{ tab === "mod" && l === pack.loader ? t("{v} (сборка)", { v: loaderLabel(l) }) : loaderLabel(l) }}
            </option>
          </select>

          <button v-if="!matchesPack" class="cb-ghost" type="button" @click="resetToPack">
            <RotateCcw :size="14" /> {{ t("Как в сборке") }}
          </button>
        </div>

        <div class="cb-sources">
          <span>{{ t("Источники:") }}</span>
          <template v-if="!isMap">
            <label v-for="s in sourceList" :key="s.id" class="cb-check">
              <input type="checkbox" :checked="sources.includes(s.id)" @change="toggleSource(s.id, $event)" />
              {{ s.label }}
            </label>
          </template>
          <span v-else class="cb-muted-inline">{{ t("карты есть только на CurseForge") }}</span>
        </div>

        <div v-if="needKey" class="cb-key">
          <p>
            {{ t("Для CurseForge нужен бесплатный API-ключ с console.curseforge.com. Добавьте в файл .env строку CURSEFORGE_API_KEY=ключ и перезапустите лаунчер или вставьте ключ сюда. Пока ключа нет, работает только Modrinth.") }}
          </p>
          <div class="cb-key-row">
            <input v-model="keyInput" type="text" :placeholder="t('API-ключ CurseForge')" autocomplete="off" spellcheck="false" />
            <button class="cb-get" type="button" :disabled="keyBusy || !keyInput.trim()" @click="saveKey">
              {{ keyBusy ? t("Проверяем…") : t("Сохранить") }}
            </button>
          </div>
          <p v-if="keyError" class="cb-err">{{ keyError }}</p>
        </div>

        <div v-if="cats.length" class="cb-chips">
          <button
            v-for="c in visibleCats"
            :key="c.id"
            type="button"
            :class="{ on: selectedCats.includes(c.id) }"
            @click="toggleCat(c.id)"
          >
            {{ t(c.label) }}
          </button>
          <button v-if="cats.length > CAT_LIMIT" type="button" class="more" @click="showAllCats = !showAllCats">
            {{ showAllCats ? t("Свернуть") : t("Все ({n})", { n: cats.length }) }}
          </button>
          <button v-if="selectedCats.length" type="button" class="more" @click="selectedCats = []">{{ t("Сбросить") }}</button>
        </div>

        <p v-if="installHint" class="cb-hint">{{ installHint }}</p>
        <p v-if="message" class="cb-msg">{{ message }}</p>

        <div class="cb-cols">
          <section class="cb-results">
            <div v-if="isMap" class="cb-panel">
              <h3>{{ t("Добавить свою карту") }}</h3>
              <p>{{ t("Скачанную карту можно добавить архивом .zip или папкой. Она появится в мирах этой сборки.") }}</p>
              <div class="cb-actions">
                <button class="cb-get" type="button" :disabled="importing" @click="importMap('zip')">
                  <FileArchive :size="15" /> {{ t("Из .zip") }}
                </button>
                <button class="cb-get" type="button" :disabled="importing" @click="importMap('folder')">
                  <FolderOpen :size="15" /> {{ t("Папку") }}
                </button>
              </div>
            </div>

            <NetworkNotice v-if="error && isNetworkError(error)" :busy="loading" @retry="load()" />
            <p v-else-if="error" class="cb-err">{{ error }}</p>
            <p v-else-if="note" class="cb-muted">{{ note }}</p>
            <p v-if="!error && !loading && !items.length" class="cb-muted">{{ t("Ничего не найдено") }}</p>

            <article v-for="it in items" :key="itemKey(it)" class="cb-item" @click="openDetail(it)">
              <img v-if="it.icon" :src="it.icon" alt="" class="cb-ico" />
              <span v-else class="cb-ico ph">{{ it.title[0] }}</span>
              <div class="cb-info">
                <b>{{ it.title }}</b>
                <small>
                  {{ t("{author} · {n} скачиваний", { author: it.author, n: fmt(it.downloads) }) }}<template v-if="it.updated">
                    · {{ t("обновлено {date}", { date: fmtDate(it.updated) }) }}</template
                  >
                </small>
                <p>{{ it.description }}</p>
                <div class="cb-tags">
                  <span class="src" :class="it.source">{{ sourceLabel(it.source) }}</span>
                  <span v-for="c in it.categories" :key="c">{{ t(c) }}</span>
                </div>
              </div>
              <div class="cb-act">
                <button
                  class="cb-get"
                  :class="{ added: isAdded(it) }"
                  type="button"
                  :disabled="busyKey === itemKey(it)"
                  :title="isAdded(it) ? t('Нажмите, чтобы удалить из сборки') : ''"
                  @click.stop="isAdded(it) ? uninstall(it) : install(it)"
                >
                  <template v-if="busyKey === itemKey(it)">…</template>
                  <template v-else-if="isAdded(it)">
                    <span class="lbl-on"><Check :size="15" /> {{ t("Добавлено") }}</span>
                    <span class="lbl-off"><Trash2 :size="15" /> {{ t("Удалить") }}</span>
                  </template>
                  <template v-else><Download :size="15" /> {{ t("Скачать") }}</template>
                </button>
              </div>
            </article>

            <button v-if="items.length && hasMore" class="cb-more" type="button" :disabled="loading" @click="load(true)">
              {{ t("Показать ещё") }}
            </button>
            <p v-if="loading" class="cb-muted">{{ t("Загрузка…") }}</p>
          </section>

          <aside class="cb-installed">
            <div class="cb-inst-head">
              <h3>{{ isMap ? t("Карты в сборке") : t("Установлено") }}</h3>
              <span v-if="installed.length" class="cb-count" :title="t('Включено {a} из {b}', { a: enabledCount, b: installed.length })">
                {{ isMap ? installed.length : `${enabledCount}/${installed.length}` }}
              </span>
            </div>

            <button v-if="tab === 'mod'" class="cb-tree-btn" type="button" @click="treeOpen = true">
              <Network :size="15" /> {{ t("Дерево зависимостей") }}
            </button>

            <div v-if="!installed.length" class="cb-inst-empty">
              <component :is="typeIcon" :size="26" />
              <span>{{ t("Пока пусто") }}</span>
            </div>

            <ul class="cb-inst-list">
              <li v-for="it in installed" :key="it.name" class="cb-inst" :class="{ off: !it.enabled }">
                <img
                  v-if="it.icon && !brokenIcons.has(it.name)"
                  :src="it.icon"
                  alt=""
                  class="cb-inst-ico"
                  @error="brokenIcons.add(it.name)"
                />
                <span v-else class="cb-inst-ico ph"><component :is="typeIcon" :size="18" /></span>

                <div class="cb-inst-info">
                  <b :title="it.name">{{ it.title }}</b>
                  <small>{{ it.enabled ? tErr(it.subtitle) : t("Отключён") + (it.subtitle ? " · " + tErr(it.subtitle) : "") }}</small>
                </div>

                <div class="cb-inst-actions">
                  <button
                    v-if="it.canToggle"
                    type="button"
                    role="switch"
                    class="cb-switch"
                    :class="{ on: it.enabled }"
                    :aria-checked="it.enabled"
                    :aria-label="it.enabled ? t('Отключить {title}', { title: it.title }) : t('Включить {title}', { title: it.title })"
                    :title="it.enabled ? t('Отключить (файл останется)') : t('Включить')"
                    :disabled="togglingName === it.name"
                    @click="toggle(it)"
                  >
                    <i />
                  </button>
                  <button class="cb-inst-del" type="button" :aria-label="t('Удалить {title}', { title: it.title })" :title="t('Удалить')" @click="remove(it)">
                    <Trash2 :size="14" />
                  </button>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      </div>
    </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="detailItem" class="cd-backdrop" @mousedown.self="closeDetail()">
      <div class="cd-box" role="dialog" aria-modal="true" :aria-label="detailItem.title">
        <header class="cd-head">
          <img v-if="detailItem.icon" :src="detailItem.icon" alt="" class="cd-ico" />
          <span v-else class="cd-ico ph">{{ detailItem.title[0] }}</span>
          <div class="cd-title">
            <h2>{{ detailItem.title }}</h2>
            <small>{{ detail?.author || detailItem.author }}</small>
            <div class="cb-tags">
              <span class="src" :class="detailItem.source">{{ sourceLabel(detailItem.source) }}</span>
              <span v-for="c in detail?.categories ?? detailItem.categories" :key="c">{{ t(c) }}</span>
            </div>
          </div>
          <button class="cb-x" type="button" :aria-label="t('Закрыть')" @click="closeDetail()"><X :size="18" /></button>
        </header>

        <div class="cd-body">
          <div class="cd-main">
            <p class="cd-lead">{{ detailItem.description }}</p>

            <p v-if="detailLoading" class="cb-muted">{{ t("Загрузка описания…") }}</p>
            <p v-else-if="detailError" class="cb-err">{{ friendlyError(detailError) }}</p>

            <template v-if="detail">
              <div v-if="detailGallery.length" class="cd-gallery">
                <div class="cd-shot">
                  <img :src="detailGallery[shot].url" :alt="detailGallery[shot].title" />
                  <button
                    v-if="detailGallery.length > 1"
                    class="cd-nav prev"
                    type="button"
                    :aria-label="t('Назад')"
                    @click="stepShot(-1)"
                  >
                    <ChevronLeft :size="20" />
                  </button>
                  <button
                    v-if="detailGallery.length > 1"
                    class="cd-nav next"
                    type="button"
                    :aria-label="t('Дальше')"
                    @click="stepShot(1)"
                  >
                    <ChevronRight :size="20" />
                  </button>
                  <span v-if="detailGallery.length > 1" class="cd-counter">{{ shot + 1 }} / {{ detailGallery.length }}</span>
                </div>
                <p v-if="detailGallery[shot].title || detailGallery[shot].description" class="cd-caption">
                  <b v-if="detailGallery[shot].title">{{ detailGallery[shot].title }}</b>
                  {{ detailGallery[shot].description }}
                </p>
                <div v-if="detailGallery.length > 1" class="cd-thumbs">
                  <button
                    v-for="(g, i) in detailGallery"
                    :key="g.url"
                    type="button"
                    :class="{ on: i === shot }"
                    @click="shot = i"
                  >
                    <img :src="g.url" alt="" loading="lazy" />
                  </button>
                </div>
              </div>

              <div v-if="detail.description.length" class="cd-desc">
                <template v-for="(b, i) in detail.description" :key="i">
                  <h4 v-if="b.t === 'h'">{{ b.text }}</h4>
                  <p v-else-if="b.t === 'li'" class="li">{{ b.text }}</p>
                  <p v-else>{{ b.text }}</p>
                </template>
              </div>
            </template>
          </div>

          <aside class="cd-side">
            <div class="cd-install">
              <template v-if="!detailAdded">
                <label class="cd-label" for="cd-version">{{ t("Версия") }}</label>
                <select
                  id="cd-version"
                  class="cb-select cd-select"
                  :value="detailVersionId"
                  :disabled="detailBusy || !detailVersions.length"
                  @change="pickVersion(detailItem!, $event)"
                >
                  <option v-if="detailVersionsLoading" value="">{{ t("Загрузка…") }}</option>
                  <option v-else-if="!detailVersions.length" value="">{{ t("Нет версий для этой сборки") }}</option>
                  <option v-for="(v, i) in detailVersions" :key="v.id" :value="v.id">
                    {{ i === 0 ? t("{label} · последняя", { label: verLabel(v) }) : verLabel(v) }}
                  </option>
                </select>
                <small class="cd-note">
                  {{ t("Для Minecraft {mc}", { mc: pack.mc_version }) }}<template v-if="detailItem.type === 'mod'"> · {{ loaderLabel(pack.loader) }}</template>
                </small>
                <p v-if="versionsError[detailKey] && !detailVersions.length" class="cb-err">{{ friendlyError(versionsError[detailKey]) }}</p>
                <p v-else-if="detailNoVersions" class="cd-note">{{ t("Под эту сборку подходящих файлов нет.") }}</p>
              </template>
              <p v-else class="cd-note">{{ t("Уже установлено в эту сборку.") }}</p>

              <button
                class="cb-get cd-get"
                :class="{ added: detailAdded }"
                type="button"
                :disabled="detailBusy || (!detailAdded && !detailVersionId)"
                @click="detailAdded ? uninstall(detailItem!) : install(detailItem!, detailVersionId)"
              >
                <template v-if="detailBusy">…</template>
                <template v-else-if="detailAdded">
                  <span class="lbl-on"><Check :size="15" /> {{ t("Добавлено") }}</span>
                  <span class="lbl-off"><Trash2 :size="15" /> {{ t("Удалить") }}</span>
                </template>
                <template v-else><Download :size="15" /> {{ t("Скачать") }}</template>
              </button>
              <p v-if="message" class="cb-msg">{{ message }}</p>
            </div>

            <dl class="cd-facts">
              <div>
                <dt>{{ t("Скачиваний") }}</dt>
                <dd>{{ fmt(detail?.downloads ?? detailItem.downloads) }}</dd>
              </div>
              <div v-if="detail?.followers != null">
                <dt>{{ t("Подписчиков") }}</dt>
                <dd>{{ fmt(detail.followers) }}</dd>
              </div>
              <div v-if="detail?.updated || detailItem.updated">
                <dt>{{ t("Обновлено") }}</dt>
                <dd>{{ fmtDate(detail?.updated || detailItem.updated) }}</dd>
              </div>
              <div v-if="detail?.created || detailItem.created">
                <dt>{{ t("Создано") }}</dt>
                <dd>{{ fmtDate(detail?.created || detailItem.created) }}</dd>
              </div>
              <div v-if="detail?.loaders.length">
                <dt>{{ t("Загрузчики") }}</dt>
                <dd>{{ detail.loaders.map(loaderLabel).join(", ") }}</dd>
              </div>
              <div v-if="detailMc">
                <dt>Minecraft</dt>
                <dd>{{ detailMc }}</dd>
              </div>
            </dl>

            <button v-if="detail?.url" class="cb-ghost cd-site" type="button" @click="openSite">
              <ExternalLink :size="14" /> {{ t("Открыть на {source}", { source: sourceLabel(detailItem.source) }) }}
            </button>
          </aside>
        </div>
      </div>
    </div>
  </Teleport>

  <DependencyTree
    v-if="treeOpen"
    :pack-id="pack.id"
    :pack-name="pack.name"
    @close="treeOpen = false"
    @changed="loadInstalled"
  />
</template>

<style scoped>
.cb-backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 75%, transparent);
  animation: cb-fade 0.2s var(--ease-out);
}
.cb-box {
  width: min(1060px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: cb-pop 0.3s var(--ease-spring);
}
.cb-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}
.cb-head h2 {
  margin: 0;
  font-size: 20px;
}
.cb-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #8a968c;
}
.cb-x {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.cb-tabs {
  display: flex;
  gap: 4px;
}
.cb-tabs button {
  padding: 8px 16px;
  font-size: 14px;
  color: #8a968c;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.cb-tabs button.on {
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border-color: var(--accent);
}
.cb-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.cb-search {
  flex: 1 1 220px;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 10px;
  color: #8a968c;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.cb-search:focus-within {
  border-color: var(--accent);
}
.cb-search input {
  flex: 1;
  height: 100%;
  font-size: 14px;
  color: #edf2e7;
  background: transparent;
  border: 0;
  outline: 0;
}
.cb-select {
  height: 38px;
  max-width: 190px;
  padding: 0 8px;
  font-size: 13px;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  outline: 0;
  cursor: pointer;
}
.cb-select:focus {
  border-color: var(--accent);
}
.cb-select option {
  background: var(--panel, #111614);
}
.cb-ghost {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px;
  font-size: 13px;
  color: #edf2e7;
  background: transparent;
  border: 1px solid var(--accent);
  cursor: pointer;
}
.cb-ghost:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
}
.cb-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cb-chips button {
  padding: 4px 10px;
  font-size: 12px;
  color: #b3bdb3;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.cb-chips button:hover {
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.cb-chips button.on {
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border-color: var(--accent);
  font-weight: 600;
}
.cb-chips button.more {
  color: #8a968c;
  border-style: dashed;
}
.cb-hint {
  margin: 0;
  font-size: 12px;
  color: #ffc46b;
}
.cb-msg {
  margin: 0;
  padding: 8px 12px;
  font-size: 13px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border: 1px solid var(--line, #343f38);
}
.cb-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 290px;
  gap: 14px;
  min-height: 0;
  flex: 1;
}
.cb-results,
.cb-installed {
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.cb-item {
  cursor: pointer;
  transition: border-color 0.15s;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px;
  margin-bottom: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.cb-item:hover {
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.cb-ico {
  flex: none;
  width: 48px;
  height: 48px;
  object-fit: cover;
  border: 1px solid var(--bg-deep);
}
.cb-ico.ph {
  display: grid;
  place-items: center;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
}
.cb-info {
  flex: 1;
  min-width: 0;
}
.cb-info small {
  display: block;
  margin: 2px 0 4px;
  font-size: 12px;
  color: #8a968c;
}
.cb-info p {
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: #b3bdb3;
}
.cb-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}
.cb-tags span {
  padding: 1px 7px;
  font-size: 11px;
  color: #8a968c;
  border: 1px solid var(--line, #343f38);
}
.cb-act {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  width: 170px;
}
.cb-act .cb-get {
  justify-content: center;
}
.cb-get,
.cb-more {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  cursor: pointer;
}
.cb-get:disabled,
.cb-more:disabled {
  opacity: 0.6;
  cursor: default;
}
/* уже добавлено в сборку: серая кнопка, по наведению предлагает удалить */
.cb-get.added {
  color: #8a968c;
  background: color-mix(in srgb, var(--panel, #111614), #fff 10%);
  border-color: var(--line, #343f38);
  box-shadow: none;
}
.cb-get.added:disabled {
  opacity: 0.6;
}
.cb-get .lbl-on,
.cb-get .lbl-off {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.cb-get .lbl-off {
  display: none;
}
.cb-get.added:hover:not(:disabled) {
  color: #ffb3ab;
  background: #3a1f1c;
  border-color: #a8433a;
}
.cb-get.added:hover:not(:disabled) .lbl-on {
  display: none;
}
.cb-get.added:hover:not(:disabled) .lbl-off {
  display: inline-flex;
}
.cb-more {
  width: 100%;
  justify-content: center;
}
.cb-panel {
  padding: 16px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.cb-panel h3 {
  margin: 0 0 8px;
  font-size: 15px;
}
.cb-panel p {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.5;
  color: #b3bdb3;
}
.cb-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.cb-installed {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.cb-inst-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cb-inst-head h3 {
  margin: 0;
  font-size: 14px;
}
.cb-count {
  padding: 1px 8px;
  font-size: 12px;
  font-weight: 600;
  color: #b3bdb3;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.cb-tree-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 34px;
  font-size: 13px;
  font-weight: 600;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border: 1px solid var(--accent);
  cursor: pointer;
  transition: background 0.15s;
}
.cb-tree-btn:hover {
  background: color-mix(in srgb, var(--line, #343f38), #000 25%);
}
.cb-inst-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 26px 0;
  font-size: 13px;
  color: #5d6a61;
  border: 1px dashed var(--line, #343f38);
}
.cb-inst-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.cb-inst {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
  box-shadow: 2px 2px 0 var(--bg-deep);
  transition: border-color 0.15s, opacity 0.15s;
}
.cb-inst:hover {
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.cb-inst-ico {
  flex: none;
  width: 36px;
  height: 36px;
  object-fit: cover;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 2px 2px 0 var(--bg-deep);
  image-rendering: auto;
}
.cb-inst-ico.ph {
  display: grid;
  place-items: center;
  color: #8a968c;
}
.cb-inst-info {
  flex: 1;
  min-width: 0;
}
.cb-inst-info b {
  display: block;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cb-inst-info small {
  display: block;
  overflow: hidden;
  margin-top: 2px;
  font-size: 11px;
  color: #8a968c;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cb-inst-actions {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.cb-inst-del {
  display: grid;
  place-items: center;
  width: 24px;
  height: 20px;
  color: #6f7b72;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.cb-inst-del:hover {
  color: #ff8d84;
}
.cb-inst.off {
  background: color-mix(in srgb, var(--panel, #111614), #000 30%);
  border-style: dashed;
}
.cb-inst.off .cb-inst-ico {
  opacity: 0.4;
  filter: grayscale(1);
}
.cb-inst.off .cb-inst-info b {
  color: #8a968c;
  text-decoration: line-through;
  text-decoration-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.cb-switch {
  position: relative;
  width: 34px;
  height: 18px;
  padding: 0;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
  transition: background 0.18s, border-color 0.18s;
}
.cb-switch i {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  background: #6f7b72;
  transition: transform 0.18s var(--ease-out), background 0.18s;
}
.cb-switch.on {
  background: color-mix(in srgb, var(--accent, #ef762d) 14%, var(--panel, #111614));
  border-color: var(--accent);
}
.cb-switch.on i {
  background: var(--accent);
  transform: translateX(16px);
}
.cb-switch:disabled {
  opacity: 0.5;
  cursor: default;
}
.cb-muted {
  margin: 8px 0;
  font-size: 14px;
  color: #8a968c;
}
.cb-err {
  margin: 8px 0;
  font-size: 14px;
  color: #ff8d84;
}
.cb-sources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  font-size: 13px;
  color: #8a968c;
}
.cb-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #edf2e7;
  cursor: pointer;
}
.cb-check input {
  accent-color: var(--accent);
  cursor: pointer;
}
.cb-muted-inline {
  color: #8a968c;
}
.cb-key {
  padding: 10px 12px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border: 1px solid var(--accent);
}
.cb-key p {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.4;
}
.cb-key-row {
  display: flex;
  gap: 8px;
}
.cb-key-row input {
  flex: 1;
  height: 34px;
  padding: 0 10px;
  font-size: 13px;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.cb-key-row input:focus {
  border-color: var(--accent);
}
.cb-tags span.src {
  color: var(--accent-ink, #1b130e);
  border-color: transparent;
  font-weight: 600;
}
.cb-tags span.src.modrinth {
  background: #4fc27a;
}
.cb-tags span.src.curseforge {
  background: var(--ac-up2, #f1a05a);
}
.cd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 950;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 80%, transparent);
  animation: cb-fade 0.2s var(--ease-out);
}
.cd-box {
  width: min(980px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: cb-pop 0.3s var(--ease-spring);
}
.cd-head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.cd-ico {
  flex: none;
  width: 72px;
  height: 72px;
  object-fit: cover;
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--bg-deep);
}
.cd-ico.ph {
  display: grid;
  place-items: center;
  font-size: 28px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
}
.cd-title {
  flex: 1;
  min-width: 0;
}
.cd-title h2 {
  margin: 0;
  font-size: 22px;
}
.cd-title small {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  color: #8a968c;
}
.cd-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 16px;
  min-height: 0;
  flex: 1;
}
.cd-main,
.cd-side {
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.cd-lead {
  margin: 0 0 14px;
  font-size: 14px;
  line-height: 1.5;
  color: #d3dbd4;
}
.cd-gallery {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}
.cd-shot {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.cd-shot img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.cd-nav {
  position: absolute;
  top: 50%;
  display: grid;
  place-items: center;
  width: 34px;
  height: 44px;
  margin-top: -22px;
  color: #edf2e7;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 80%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.cd-nav:hover {
  border-color: var(--accent);
}
.cd-nav.prev {
  left: 8px;
}
.cd-nav.next {
  right: 8px;
}
.cd-counter {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 2px 8px;
  font-size: 12px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 80%, transparent);
  border: 1px solid var(--line, #343f38);
}
.cd-caption {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: #8a968c;
}
.cd-caption b {
  margin-right: 6px;
  color: #c9d3cb;
}
.cd-thumbs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 4px;
}
.cd-thumbs button {
  flex: none;
  width: 92px;
  height: 52px;
  padding: 0;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  opacity: 0.65;
  cursor: pointer;
}
.cd-thumbs button.on {
  border-color: var(--accent);
  opacity: 1;
}
.cd-thumbs img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cd-desc h4 {
  margin: 16px 0 6px;
  font-size: 15px;
}
.cd-desc p {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.55;
  color: #b3bdb3;
}
.cd-desc p.li {
  padding-left: 14px;
  text-indent: -10px;
}
.cd-desc p.li::before {
  content: "• ";
  color: var(--accent);
}
.cd-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cd-install {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--accent);
}
.cd-label {
  font-size: 12px;
  color: #8a968c;
}
.cd-select {
  width: 100%;
  max-width: none;
}
.cd-note {
  margin: 0;
  font-size: 12px;
  color: #8a968c;
}
.cd-get {
  justify-content: center;
  height: 38px;
}
.cd-facts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.cd-facts div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
.cd-facts dt {
  flex: none;
  color: #8a968c;
}
.cd-facts dd {
  margin: 0;
  text-align: right;
  color: #edf2e7;
}
.cd-site {
  justify-content: center;
}
@media (max-width: 800px) {
  .cb-cols {
    grid-template-columns: 1fr;
  }
  .cd-body {
    grid-template-columns: 1fr;
  }
}
.cb-backdrop.closing {
  animation: cb-fade-out 0.16s ease-in forwards;
  pointer-events: none;
}
.cb-backdrop.closing .cb-box {
  animation: cb-pop-out 0.16s ease-in forwards;
}
@keyframes cb-fade {
  from { opacity: 0; }
}
@keyframes cb-pop {
  from { opacity: 0; transform: translateY(20px) scale(0.96); }
}
@keyframes cb-fade-out {
  to { opacity: 0; }
}
@keyframes cb-pop-out {
  to { opacity: 0; transform: translateY(10px) scale(0.97); }
}
</style>