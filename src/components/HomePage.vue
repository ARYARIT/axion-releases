<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, Download, Grid2X2, List, RotateCcw, Search } from "@lucide/vue";
import LauncherSelect from "./LauncherSelect.vue";
import PackDetails from "./PackDetails.vue";
import { t, intlLocale } from "../lib/i18n";
import NetworkNotice from "./NetworkNotice.vue";
import { isNetworkError, onBackOnline } from "../lib/network";

type Source = "modrinth" | "curseforge";
type Sort = "popular" | "updated";
type Item = {
  id: string;
  source: Source;
  title: string;
  description: string;
  icon: string | null;
  image: string | null;
  author: string;
  downloads: number;
  updated: string;
  mcVersions: string[];
  loaders: string[];
  categories: string[];
};
type Tag = { id: string; label: string };

const props = defineProps<{ profileId: number | null }>();
const emit = defineEmits<{
  (e: "installed", modpack: any, skipped: number): void;
  (e: "toast", text: string): void;
}>();

const api = (window as any).api;

const LOADERS = ["forge", "fabric", "neoforge", "quilt"];
const LOADER_LABELS: Record<string, string> = {
  forge: "Forge",
  fabric: "Fabric",
  neoforge: "NeoForge",
  quilt: "Quilt",
};
const sourceList: { id: Source; label: string }[] = [
  { id: "modrinth", label: "Modrinth" },
  { id: "curseforge", label: "CurseForge" },
];

// ---------- Состояние фильтров ----------
const sources = ref<Source[]>(["modrinth", "curseforge"]);
const query = ref("");
const tag = ref("all");
const sort = ref<Sort>("popular");
const version = ref("any");
const loader = ref("any");
const view = ref<"grid" | "list">("grid");

const tags = ref<Tag[]>([]);
const mcAll = ref<string[]>([]);
const loaderSets = ref<Record<string, Set<string>>>({});

const loaderOptions = computed(() => [
  { value: "any", label: t("Все ядра") },
  ...LOADERS.map((l) => ({ value: l, label: LOADER_LABELS[l] })),
]);

// только версии, которые лаунчер реально умеет запускать с выбранным ядром
const versionOptions = computed(() => {
  let list = mcAll.value;
  const sets = loaderSets.value;
  if (loader.value !== "any") {
    const s = sets[loader.value];
    if (s && s.size) list = list.filter((v) => s.has(v));
  } else if (LOADERS.some((l) => sets[l]?.size)) {
    list = list.filter((v) => LOADERS.some((l) => sets[l]?.has(v)));
  }
  return [{ value: "any", label: t("Любая версия") }, ...list.map((v) => ({ value: v, label: v }))];
});

const filtersActive = computed(
  () => !!query.value.trim() || tag.value !== "all" || version.value !== "any" || loader.value !== "any",
);

// ---------- Данные ----------
const items = ref<Item[]>([]);
const total = ref(0);
const hasMore = ref(false);
const offsets = ref<Record<string, number>>({});
const loading = ref(false);
const error = ref("");
const note = ref("");

const hasKey = ref(true);

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const key = (it: Item) => `${it.source}:${it.id}`;

function payload(append: boolean) {
  return {
    query: query.value.trim(),
    mcVersion: version.value === "any" ? "" : version.value,
    loader: loader.value === "any" ? "" : loader.value,
    tag: tag.value === "all" ? "" : tag.value,
    sort: sort.value,
    sources: [...sources.value],
    offsets: append ? { ...offsets.value } : {},
  };
}

async function load(append = false) {
  const my = ++seq;
  loading.value = true;
  if (!append) error.value = "";
  try {
    const r = await api.catalogSearch(payload(append));
    if (my !== seq) return;
    if (!r.ok) {
      error.value = r.error;
      note.value = "";
      if (!append) {
        items.value = [];
        hasMore.value = false;
        total.value = 0;
      }
      return;
    }
    note.value = r.data.note ?? "";
    hasMore.value = r.data.hasMore;
    total.value = r.data.total ?? 0;
    offsets.value = r.data.offsets ?? {};
    if (append) {
      const seen = new Set(items.value.map(key));
      items.value = [...items.value, ...r.data.items.filter((i: Item) => !seen.has(key(i)))];
    } else {
      items.value = r.data.items;
    }
  } catch (e) {
    if (my !== seq) return;
    error.value = t("Не удалось получить список: {error}", { error: e instanceof Error ? e.message : String(e) });
    if (!append) {
      items.value = [];
      hasMore.value = false;
    }
  } finally {
    if (my === seq) {
      loading.value = false;
      nextTick(checkMore);
    }
  }
}

function reload() {
  items.value = [];
  hasMore.value = false;
  load();
}

// ---------- Подгрузка при прокрутке ----------
const sentinel = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

function loadMore() {
  if (!loading.value && hasMore.value && items.value.length) load(true);
}
function checkMore() {
  const el = sentinel.value;
  if (!el || !el.offsetParent || !hasMore.value || loading.value) return;
  if (el.getBoundingClientRect().top < window.innerHeight + 400) loadMore();
}

// ---------- Метаданные ----------
async function loadMeta() {
  try {
    api.catalogTags().then((list: Tag[]) => (tags.value = list)).catch(() => {});
    const [list, ...sets] = await Promise.all([
      api.mcVersions() as Promise<string[]>,
      ...LOADERS.map((l) => (api.loaderVersions(l) as Promise<string[]>).catch(() => [] as string[])),
    ]);
    mcAll.value = list;
    const out: Record<string, Set<string>> = {};
    LOADERS.forEach((l, i) => (out[l] = new Set(sets[i])));
    loaderSets.value = out;
  } catch {
    /* фильтры по версиям просто останутся с одним пунктом «Любая версия» */
  }
}

async function loadKeyStatus() {
  try {
    hasKey.value = !!(await api.contentCfStatus())?.hasKey;
  } catch {
    hasKey.value = false;
  }
}

const needKey = computed(() => sources.value.includes("curseforge") && !hasKey.value);

// ---------- Управление фильтрами ----------
function toggleSource(s: Source) {
  if (sources.value.includes(s)) {
    if (sources.value.length === 1) return;
    sources.value = sources.value.filter((x) => x !== s);
  } else {
    sources.value = [...sources.value, s];
  }
}
const onVersion = (v: string | number) => (version.value = String(v));
const onLoader = (v: string | number) => (loader.value = String(v));

function resetFilters() {
  query.value = "";
  tag.value = "all";
  version.value = "any";
  loader.value = "any";
}

watch(loader, () => {
  if (version.value !== "any" && !versionOptions.value.some((o) => o.value === version.value)) {
    version.value = "any";
  }
});
watch([sources, version, loader, tag, sort], reload, { deep: true });
watch(query, () => {
  clearTimeout(timer);
  timer = setTimeout(reload, 350);
});

// ---------- Подборка сверху ----------
const showHero = computed(() => !filtersActive.value && items.value.length >= 1);
const featured = computed(() => items.value[0]);
const side = computed(() => items.value.slice(1, 4));

// ---------- Установка ----------
const installing = ref<Record<string, { progress: number; message: string }>>({});
const done = ref<string[]>([]);
let offProgress: (() => void) | undefined;

const detail = ref<Item | null>(null);
const prefer = computed(() => ({
  mcVersion: version.value === "any" ? "" : version.value,
  loader: loader.value === "any" ? "" : loader.value,
}));

async function install(it: Item, versionId?: string) {
  const k = versionId ? `${key(it)}@${versionId}` : key(it);
  if (installing.value[k] || done.value.includes(k)) return;
  if (props.profileId == null) return;
  installing.value[k] = { progress: 0, message: t("Подготовка…") };
  try {
    const r = await api.catalogInstall(
      props.profileId,
      { id: it.id, source: it.source, title: it.title, description: it.description, icon: it.icon },
      {
        mcVersion: version.value === "any" ? "" : version.value,
        loader: loader.value === "any" ? "" : loader.value,
        versionId: versionId ?? "",
      },
      k,
    );
    if (!r.ok) {
      emit("toast", r.error);
      return;
    }
    done.value = [...done.value, k];
    emit("installed", r.data.modpack, r.data.skipped);
  } catch (e) {
    emit("toast", t("Не удалось установить сборку: {error}", { error: e instanceof Error ? e.message : String(e) }));
  } finally {
    delete installing.value[k];
  }
}

// ---------- Оформление ----------
const failed = ref<string[]>([]);
const art = (it: Item) => {
  const src = it.image ?? it.icon;
  return src && !failed.value.includes(key(it)) ? src : null;
};
function hue(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
const fallbackBg = (it: Item) => {
  const h = hue(it.title);
  return { background: `linear-gradient(135deg, hsl(${h} 45% 28%), hsl(${(h + 50) % 360} 40% 14%))` };
};
const newest = (it: Item) => it.mcVersions[0] ?? "";
const loaderLabel = (l: string) => LOADER_LABELS[l] ?? l;
const srcLabel = (s: Source) => (s === "curseforge" ? "CurseForge" : "Modrinth");
const fmt = (n: number) =>
  n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + "K" : String(n);
function ago(iso: string) {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return t("сегодня");
  if (days < 30) return t("{n} дн. назад", { n: days });
  if (days < 365) return t("{n} мес. назад", { n: Math.floor(days / 30) });
  return t("{n} г. назад", { n: Math.floor(days / 365) });
}

onBackOnline(() => {
  if (!error.value) return;
  loadMeta();
  load();
});

onMounted(async () => {
  offProgress = api.onCatalogProgress((p: { key: string; message: string; progress: number }) => {
    if (installing.value[p.key]) installing.value[p.key] = { progress: p.progress, message: p.message };
  });
  observer = new IntersectionObserver((e) => e[0]?.isIntersecting && loadMore(), { rootMargin: "400px" });
  if (sentinel.value) observer.observe(sentinel.value);
  await loadKeyStatus();
  load();
  loadMeta();
});
onBeforeUnmount(() => {
  offProgress?.();
  observer?.disconnect();
  clearTimeout(timer);
});

// плавное появление картинки после загрузки (см. .loaded в motion.css)
function imgLoaded(e: Event) {
  (e.target as HTMLElement).classList.add("loaded");
}
</script>

<template>
  <div class="hp">
    <div class="home-title-row">
      <div>
        <h1>{{ t("Главная") }}</h1>
        <h2>{{ t("Во что поиграть") }}</h2>
      </div>
      <div class="home-search-area">
        <label class="search-box home-search">
          <Search :size="16" />
          <input v-model="query" :placeholder="t('Поиск по названию или тегу')" />
        </label>
        <button :class="['view-button', { active: view === 'grid' }]" :title="t('Сетка')" @click="view = 'grid'">
          <Grid2X2 :size="16" />
        </button>
        <button :class="['view-button', { active: view === 'list' }]" :title="t('Список')" @click="view = 'list'">
          <List :size="17" />
        </button>
      </div>
    </div>

    <!-- Подборка -->
    <Transition name="rise">
    <section v-if="showHero && featured" class="hp-top">
      <article class="hp-hero" @click="detail = featured">
        <img v-if="art(featured)" class="hp-hero-img" :src="art(featured)!" alt="" @load="imgLoaded" @error="failed.push(key(featured))" />
        <div v-else class="hp-hero-img" :style="fallbackBg(featured)"></div>
        <div class="hp-hero-shade"></div>
        <div class="hp-hero-info">
          <span class="hp-kicker">{{ t("САМАЯ ПОПУЛЯРНАЯ") }}</span>
          <h2>{{ featured.title }}</h2>
          <p>{{ featured.description }}</p>
          <div class="hp-chips">
            <span v-for="c in featured.categories" :key="c" class="cat">{{ t(c) }}</span>
            <span v-if="newest(featured)">{{ newest(featured) }}</span>
            <span v-for="l in featured.loaders" :key="l">{{ loaderLabel(l) }}</span>
          </div>
        </div>
        <button
          class="hp-hero-btn"
          :disabled="!!installing[key(featured)] || done.includes(key(featured))"
          @click.stop="install(featured)"
        >
          <Check v-if="done.includes(key(featured))" :size="16" />
          <Download v-else :size="16" />
          {{
            done.includes(key(featured))
              ? t("Добавлено")
              : installing[key(featured)]
                ? `${installing[key(featured)].progress}%`
                : t("Скачать")
          }}
        </button>
      </article>

      <div class="hp-side">
        <article v-for="it in side" :key="key(it)" class="hp-mini" @click="detail = it">
          <div class="hp-mini-art" :style="art(it) ? undefined : fallbackBg(it)">
            <img v-if="art(it)" :src="it.icon ?? art(it)!" alt="" @error="failed.push(key(it))" />
            <b v-else>{{ it.title[0] }}</b>
          </div>
          <div class="hp-mini-info">
            <h3>{{ it.title }}</h3>
            <p>
              {{ it.categories[0] ? t(it.categories[0]) : srcLabel(it.source) }}<template v-if="newest(it)"> · {{ newest(it) }}</template
              ><template v-if="it.loaders[0]"> · {{ loaderLabel(it.loaders[0]) }}</template>
            </p>
            <span>{{ t("{n} скачиваний", { n: fmt(it.downloads) }) }}</span>
          </div>
          <button class="hp-mini-btn" :disabled="!!installing[key(it)] || done.includes(key(it))" :title="t('Скачать')" @click.stop="install(it)">
            <Check v-if="done.includes(key(it))" :size="16" />
            <span v-else-if="installing[key(it)]">{{ installing[key(it)].progress }}%</span>
            <Download v-else :size="16" />
          </button>
        </article>
      </div>
    </section>
    </Transition>

    <!-- Каталог -->
    <section class="hp-catalog">
      <div class="hp-heading">
        <div>
          <span class="overline">{{ t("КАТАЛОГ") }}</span>
          <h2>
            {{ t("Все сборки") }} <small v-if="total">{{ total.toLocaleString(intlLocale()) }}</small>
          </h2>
        </div>
        <div class="hp-sort">
          <button :class="{ active: sort === 'popular' }" @click="sort = 'popular'">{{ t("Популярность") }}</button>
          <button :class="{ active: sort === 'updated' }" @click="sort = 'updated'">{{ t("Дата обновления") }}</button>
        </div>
      </div>

      <div class="hp-filters">
        <div class="hp-filter">
          <span class="hp-flabel">{{ t("ИСТОЧНИКИ") }}</span>
          <div class="hp-sources">
            <label v-for="s in sourceList" :key="s.id" :class="['hp-src', s.id, { on: sources.includes(s.id) }]">
              <input type="checkbox" :checked="sources.includes(s.id)" @change="toggleSource(s.id)" />
              <i></i>{{ s.label }}
            </label>
          </div>
        </div>
        <div class="hp-filter hp-select">
          <span class="hp-flabel">{{ t("ВЕРСИЯ") }}</span>
          <LauncherSelect
            :model-value="version"
            :options="versionOptions"
            searchable
            :placeholder="t('Любая версия')"
            @update:model-value="onVersion"
          />
        </div>
        <div class="hp-filter hp-select">
          <span class="hp-flabel">{{ t("ЯДРО") }}</span>
          <LauncherSelect :model-value="loader" :options="loaderOptions" @update:model-value="onLoader" />
        </div>
        <button v-if="filtersActive" class="hp-reset" @click="resetFilters"><RotateCcw :size="14" /> {{ t("Сбросить") }}</button>
      </div>

      <div v-if="needKey" class="hp-key">
        <p>
          {{ t("CurseForge отключён: в файле .env не найден ключ. Добавьте строку CURSEFORGE_API_KEY=ваш_ключ рядом с package.json и перезапустите лаунчер. Пока показывается только Modrinth.") }}
        </p>
      </div>

      <div class="tag-label">{{ t("ТЕГИ") }}</div>
      <div class="hp-tags">
        <button :class="{ active: tag === 'all' }" @click="tag = 'all'">{{ t("Все") }}</button>
        <button v-for="tg in tags" :key="tg.id" :class="{ active: tag === tg.id }" @click="tag = tg.id">{{ t(tg.label) }}</button>
      </div>

      <NetworkNotice v-if="error && isNetworkError(error)" :busy="loading" @retry="load()" />
      <p v-else-if="error" class="hp-err">{{ error }}</p>
      <p v-else-if="note && !needKey" class="hp-note">{{ note }}</p>

      <TransitionGroup name="card" move-class="card-nomove" tag="div" :class="['hp-grid', view]">
        <article
          v-for="(it, i) in items"
          :key="key(it)"
          class="hp-card"
          :style="{ '--i': i % 12 }"
          @click="detail = it"
        >
          <div class="hp-art" :style="art(it) ? undefined : fallbackBg(it)">
            <img v-if="art(it)" class="hp-art-img" :src="art(it)!" alt="" loading="lazy" @load="imgLoaded" @error="failed.push(key(it))" />
            <b v-else class="hp-letter">{{ it.title[0] }}</b>
            <span :class="['hp-source', it.source]">{{ srcLabel(it.source) }}</span>
            <span v-if="newest(it)" class="hp-ver">{{ newest(it) }}</span>
          </div>
          <div class="hp-body">
            <h3 :title="it.title">{{ it.title }}</h3>
            <small>{{ it.author }}</small>
            <p>{{ it.description }}</p>
            <div class="hp-chips">
              <span v-for="l in it.loaders.slice(0, 3)" :key="l" class="loader">{{ loaderLabel(l) }}</span>
              <span v-for="c in it.categories.slice(0, 2)" :key="c" class="cat">{{ t(c) }}</span>
            </div>
            <div class="hp-foot">
              <span class="hp-stats">
                {{ fmt(it.downloads) }} <em>{{ t("скач.") }}</em><template v-if="it.updated"> · {{ ago(it.updated) }}</template>
              </span>
              <button
                :class="['hp-get', { busy: !!installing[key(it)], done: done.includes(key(it)) }]"
                :disabled="!!installing[key(it)] || done.includes(key(it))"
                :title="installing[key(it)]?.message"
                @click.stop="install(it)"
              >
                <i v-if="installing[key(it)]" class="hp-fill" :style="{ width: installing[key(it)].progress + '%' }"></i>
                <span>
                  <Check v-if="done.includes(key(it))" :size="15" />
                  <Download v-else-if="!installing[key(it)]" :size="15" />
                  {{
                    done.includes(key(it))
                      ? t("Добавлено")
                      : installing[key(it)]
                        ? `${installing[key(it)].progress}%`
                        : t("Скачать")
                  }}
                </span>
              </button>
            </div>
          </div>
        </article>

        <template v-if="loading && !items.length">
          <div v-for="n in 8" :key="'s' + n" class="hp-card skeleton">
            <div class="hp-art"></div>
            <div class="hp-body"><i></i><i></i><i></i></div>
          </div>
        </template>

        <div v-if="!loading && !error && !items.length" key="empty" class="hp-empty">{{ t("Сборок по этому запросу не нашлось.") }}</div>
      </TransitionGroup>

      <div ref="sentinel" class="hp-sentinel">
        <span v-if="loading && items.length">{{ t("Загрузка…") }}</span>
      </div>
    </section>

    <PackDetails
      v-if="detail"
      :item="detail"
      :installing="installing"
      :done="done"
      :can-install="props.profileId != null"
      :prefer="prefer"
      @close="detail = null"
      @install="(versionId: string) => detail && install(detail, versionId)"
      @toast="emit('toast', $event)"
    />
  </div>
</template>

<style scoped>
.hp {
  --orange: var(--accent);
  --muted: #8a968c;
  font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif;
}

/* ---------- Подборка ---------- */
.hp-top {
  display: grid;
  grid-template-columns: minmax(0, 1.85fr) minmax(290px, 0.85fr);
  gap: 14px;
  margin-bottom: 30px;
}
.hp-hero,
.hp-mini,
.hp-card {
  cursor: pointer;
}
.hp-hero {
  position: relative;
  height: 290px;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel, #111614), #fff 2%);
  border: 1px solid var(--line, #343f38);
}
.hp-hero-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.6s ease;
}
.hp-hero:hover .hp-hero-img {
  transform: scale(1.04);
}
.hp-hero-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 96%, transparent) 0%, color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 78%, transparent) 45%, color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 10%, transparent) 100%),
    linear-gradient(0deg, color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 60%, transparent), transparent 50%);
}
.hp-hero-info {
  position: absolute;
  inset: 0 38% 0 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  padding: 0 30px;
  min-width: 0;
}
.hp-kicker {
  font-family: "Press Start 2P", monospace;
  font-size: 9px;
  color: var(--ac-up1, #f18a3c);
}
.hp-hero-info h2 {
  margin: 0;
  font-size: 30px;
  line-height: 1.15;
  color: #fff4df;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-hero-info p {
  margin: 0;
  max-width: 520px;
  font-size: 14px;
  line-height: 1.5;
  color: #c3ccc0;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.hp-hero-btn {
  position: absolute;
  right: 20px;
  bottom: 20px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 128px;
  height: 42px;
  padding: 0 18px;
  justify-content: center;
  font-size: 15px;
  font-weight: 700;
  color: #fff4e2;
  background: var(--orange);
  box-shadow: 3px 3px 0 color-mix(in srgb, var(--accent, #ef762d), #000 50%);
  transition: transform 0.2s, background 0.2s;
}
.hp-hero-btn:hover:not(:disabled) {
  background: var(--ac-up1, #ff8b3f);
  transform: translateY(-2px);
}
.hp-hero-btn:disabled {
  opacity: 0.75;
  cursor: default;
}

.hp-side {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hp-mini {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  min-height: 0;
  background: color-mix(in srgb, var(--panel, #111614), #fff 2%);
  border: 1px solid var(--line, #343f38);
  transition: transform 0.2s, border-color 0.2s, background 0.2s;
}
.hp-mini:hover {
  transform: translateX(4px);
  border-color: var(--orange);
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
}
.hp-mini-art {
  flex: none;
  width: 62px;
  height: 62px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--bg-deep);
}
.hp-mini-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.hp-mini-art b {
  font-size: 26px;
  color: rgba(255, 255, 255, 0.85);
}
.hp-mini-info {
  flex: 1;
  min-width: 0;
}
.hp-mini-info h3 {
  margin: 0 0 4px;
  font-size: 15px;
  color: #f0f2e7;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-mini-info p,
.hp-mini-info span {
  display: block;
  margin: 0 0 2px;
  font-size: 12.5px;
  color: #a3b0a2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-mini-info span {
  color: #6eaa79;
}
.hp-mini-btn {
  flex: none;
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}
.hp-mini-btn:hover:not(:disabled) {
  filter: brightness(1.12);
}
.hp-mini-btn:disabled {
  opacity: 0.8;
  cursor: default;
}

/* ---------- Каталог ---------- */
.hp-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 14px;
}
.hp-heading h2 {
  margin: 8px 0 0;
  font-size: 20px;
  font-weight: 650;
  color: #f1f3e8;
}
.hp-heading h2 small {
  margin-left: 6px;
  font-size: 15px;
  font-weight: 500;
  color: #89988b;
}
.hp-sort {
  display: flex;
  gap: 6px;
}
.hp-sort button {
  padding: 8px 14px;
  font-size: 14px;
  color: #9cad9e;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 15%);
  transition: all 0.2s;
}
.hp-sort button.active,
.hp-sort button:hover {
  color: color-mix(in srgb, var(--accent, #ef762d) 25%, #fff);
  background: color-mix(in srgb, var(--accent, #ef762d) 38%, #000);
  border-color: var(--orange);
}

.hp-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 14px 18px;
  padding: 14px 16px;
  margin-bottom: 14px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.hp-filter {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.hp-select {
  width: 190px;
}
.hp-flabel {
  font-family: "Press Start 2P", monospace;
  font-size: 8px;
  color: #7d8d80;
}
.hp-sources {
  display: flex;
  gap: 8px;
}
.hp-src {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 14px 0 10px;
  font-size: 14px;
  color: #7d887f;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  user-select: none;
  transition: all 0.2s;
}
.hp-src input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.hp-src i {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  border: 2px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  transition: all 0.2s;
}
.hp-src.on {
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
}
.hp-src.modrinth.on {
  border-color: #4fc27a;
}
.hp-src.modrinth.on i {
  background: #4fc27a;
  border-color: #4fc27a;
}
.hp-src.curseforge.on {
  border-color: var(--ac-up2, #f1a05a);
}
.hp-src.curseforge.on i {
  background: var(--ac-up2, #f1a05a);
  border-color: var(--ac-up2, #f1a05a);
}
.hp-src.on i::after {
  content: "";
  width: 4px;
  height: 8px;
  margin-top: -2px;
  border: solid color-mix(in srgb, var(--panel, #111614), #000 30%);
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}
.hp-reset {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 14px;
  font-size: 14px;
  color: #edf2e7;
  background: transparent;
  border: 1px solid var(--orange);
}
.hp-reset:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
}

.hp-key {
  padding: 12px 14px;
  margin-bottom: 14px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border: 1px solid var(--orange);
}
.hp-key p {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: #d8dfd4;
}
.hp-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 18px;
}
.hp-tags button {
  padding: 8px 13px;
  font-size: 14px;
  color: #9eae9f;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 15%);
  border-radius: 5px;
  transition: all 0.2s;
}
.hp-tags button:hover,
.hp-tags button.active {
  color: color-mix(in srgb, var(--accent, #ef762d) 25%, #fff);
  background: color-mix(in srgb, var(--accent, #ef762d) 38%, #000);
  border-color: var(--orange);
}

.hp-err {
  margin: 8px 0 14px;
  font-size: 14px;
  color: #ff8d84;
}
.hp-note {
  margin: 0 0 14px;
  font-size: 13px;
  color: #ffc46b;
}

/* ---------- Карточки ---------- */
.hp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px;
}
.hp-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel, #111614), #fff 4%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 15%);
  transition: transform 0.24s, border-color 0.24s, box-shadow 0.24s;
}
.hp-card:hover {
  transform: translateY(-4px);
  border-color: var(--orange);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45), 0 0 0 1px color-mix(in srgb, var(--accent, #ef762d) 33%, transparent);
}
.hp-art {
  position: relative;
  height: 150px;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
}
.hp-art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.5s ease;
}
.hp-card:hover .hp-art-img {
  transform: scale(1.06);
}
.hp-art::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(0deg, color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 70%, transparent), transparent 55%);
  pointer-events: none;
}
.hp-letter {
  position: relative;
  z-index: 1;
  font-size: 54px;
  color: rgba(255, 255, 255, 0.85);
  text-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
}
.hp-source,
.hp-ver {
  position: absolute;
  z-index: 2;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 700;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 78%, transparent);
}
.hp-source {
  top: 8px;
  left: 8px;
  color: color-mix(in srgb, var(--panel, #111614), #000 30%);
}
.hp-source.modrinth {
  background: #4fc27a;
}
.hp-source.curseforge {
  background: var(--ac-up2, #f1a05a);
}
.hp-ver {
  right: 8px;
  bottom: 8px;
  font-family: "Press Start 2P", monospace;
  font-size: 8px;
  padding: 5px 6px;
  color: color-mix(in srgb, var(--accent, #ef762d) 30%, #fff);
}
.hp-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px 14px;
  min-width: 0;
}
.hp-body h3 {
  margin: 0;
  font-size: 16px;
  line-height: 1.25;
  color: #f2f0e3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-body small {
  font-size: 12.5px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-body p {
  margin: 0;
  min-height: 2.9em;
  font-size: 13px;
  line-height: 1.45;
  color: #b3bdb3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.hp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.hp-chips span {
  padding: 2px 8px;
  font-size: 12px;
  color: #dfe6da;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 75%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.hp-chips span.cat {
  color: color-mix(in srgb, var(--accent, #ef762d) 40%, #fff);
  background: color-mix(in srgb, var(--accent, #ef762d) 28%, #000);
  border-color: color-mix(in srgb, var(--accent, #ef762d) 65%, #000);
}
.hp-card .hp-chips span.loader {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
}
.hp-foot {
  margin-top: auto;
  padding-top: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.hp-stats {
  min-width: 0;
  font-size: 12.5px;
  color: #6eaa79;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hp-stats em {
  font-style: normal;
}
.hp-get {
  position: relative;
  flex: none;
  min-width: 108px;
  height: 36px;
  padding: 0 12px;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--accent-ink, #fff5e8);
  background: var(--orange);
  border: 1px solid var(--ac-up2, #ff9a4b);
  transition: background 0.2s;
}
.hp-get span {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.hp-get:hover:not(:disabled) {
  background: var(--ac-up2, #ff9140);
}
.hp-get.busy {
  background: color-mix(in srgb, var(--accent, #ef762d) 14%, var(--panel, #111614));
  cursor: default;
}
.hp-get.done {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
  cursor: default;
}
.hp-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--orange);
  transition: width 0.3s;
}

/* список */
.hp-grid.list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hp-grid.list .hp-card {
  flex-direction: row;
  align-items: stretch;
}
.hp-grid.list .hp-art {
  width: 200px;
  height: auto;
  min-height: 112px;
}
.hp-grid.list .hp-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "t f" "a f" "d f" "c f";
  column-gap: 20px;
  align-content: center;
}
.hp-grid.list .hp-body h3 {
  grid-area: t;
}
.hp-grid.list .hp-body small {
  grid-area: a;
}
.hp-grid.list .hp-body p {
  grid-area: d;
  min-height: 0;
}
.hp-grid.list .hp-chips {
  grid-area: c;
}
.hp-grid.list .hp-foot {
  grid-area: f;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  margin: 0;
  padding: 0;
}

/* скелетоны и пустое состояние */
.hp-card.skeleton {
  pointer-events: none;
}
.hp-card.skeleton .hp-art,
.hp-card.skeleton .hp-body i {
  background: linear-gradient(100deg, color-mix(in srgb, var(--panel, #111614), #fff 6%) 30%, color-mix(in srgb, var(--panel, #111614), #fff 10%) 50%, color-mix(in srgb, var(--panel, #111614), #fff 6%) 70%);
  background-size: 200% 100%;
  animation: hpShimmer 1.3s linear infinite;
}
.hp-card.skeleton .hp-body i {
  display: block;
  height: 14px;
}
.hp-card.skeleton .hp-body i:nth-child(2) {
  width: 70%;
}
.hp-card.skeleton .hp-body i:nth-child(3) {
  width: 45%;
  height: 32px;
  margin-top: 8px;
}
@keyframes hpShimmer {
  to {
    background-position: -200% 0;
  }
}
.hp-empty {
  grid-column: 1 / -1;
  padding: 36px;
  text-align: center;
  color: #91a393;
  border: 1px dashed #5b6e60;
}
.hp-sentinel {
  height: 40px;
  display: grid;
  place-items: center;
  font-size: 13px;
  color: var(--muted);
}

@media (max-width: 1100px) {
  .hp-top {
    grid-template-columns: 1fr;
  }
  .hp-side {
    flex-direction: row;
  }
  .hp-hero-info {
    inset: 0 20% 0 0;
  }
}
</style>