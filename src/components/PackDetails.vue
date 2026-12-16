<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ArrowDownUp, Check, ChevronLeft, ChevronRight, Download, ExternalLink, X } from "@lucide/vue";
import { friendlyError, onBackOnline } from "../lib/network";
import { intlLocale, t } from "../lib/i18n";

type Source = "modrinth" | "curseforge";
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
type Block = { t: "h" | "p" | "li"; text: string };
type Ver = {
  id: string;
  name: string;
  number: string;
  type: "release" | "beta" | "alpha";
  mcVersions: string[];
  loaders: string[];
  date: string;
  downloads: number;
  changelog: string;
};
type Detail = {
  description: Block[];
  gallery: { url: string; title: string; description: string }[];
  created: string;
  updated: string;
  downloads: number;
  followers: number | null;
  author: string;
  categories: string[];
  loaders: string[];
  mcVersions: string[];
  versions: Ver[];
  url: string;
};

const props = defineProps<{
  item: Item;
  installing: Record<string, { progress: number; message: string }>;
  done: string[];
  canInstall: boolean;
  prefer: { mcVersion: string; loader: string };
}>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "install", versionId: string): void;
  (e: "toast", text: string): void;
}>();

const api = (window as any).api;

const LOADER_LABELS: Record<string, string> = { forge: "Forge", fabric: "Fabric", neoforge: "NeoForge", quilt: "Quilt" };
const typeLabel = (k: string) =>
  k === "release" ? t("Релиз") : k === "beta" ? t("Бета") : k === "alpha" ? t("Альфа") : k;
const PAGE = 40;

const detail = ref<Detail | null>(null);
const loading = ref(true);
const error = ref("");
const tab = ref<"about" | "gallery" | "versions">("about");
const selectedId = ref("");
const shot = ref(0);
const brokenShots = ref<number[]>([]);
const brokenIcon = ref(false);
const brokenBg = ref(false);

const vMc = ref("");
const vLoader = ref("");
const vReleaseOnly = ref(false);
const vNewestFirst = ref(true);
const vLimit = ref(PAGE);

const itemKey = computed(() => `${props.item.source}:${props.item.id}`);
const ik = (v: Ver) => `${itemKey.value}@${v.id}`;
const busy = (v: Ver) => props.installing[ik(v)];
const isDone = (v: Ver) => props.done.includes(ik(v));

function cmpMc(a: string, b: string) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const r = await api.catalogDetails({ id: props.item.id, source: props.item.source });
    if (!r.ok) {
      error.value = r.error;
      return;
    }
    detail.value = r.data;
    pickDefault();
  } catch (e) {
    error.value = t("Не удалось загрузить сведения: {error}", { error: e instanceof Error ? e.message : String(e) });
  } finally {
    loading.value = false;
  }
}

// по умолчанию выбираем свежий релиз под фильтры главной (версия и ядро), если они были заданы
function pickDefault() {
  const list = detail.value?.versions ?? [];
  const mc = props.prefer.mcVersion;
  const ld = props.prefer.loader;
  const match = (v: Ver) => (!mc || v.mcVersions.includes(mc)) && (!ld || v.loaders.includes(ld));
  const want =
    list.find((v) => match(v) && v.type === "release") ??
    list.find(match) ??
    list.find((v) => v.type === "release") ??
    list[0];
  selectedId.value = want?.id ?? "";
}

const versions = computed(() => detail.value?.versions ?? []);
const selected = computed(() => versions.value.find((v) => v.id === selectedId.value) ?? null);
const mcOptions = computed(() =>
  [...new Set(versions.value.flatMap((v) => v.mcVersions))].sort((a, b) => cmpMc(b, a)),
);
const loaderOptions = computed(() => [...new Set(versions.value.flatMap((v) => v.loaders))]);

const filteredVersions = computed(() => {
  let list = versions.value.filter(
    (v) =>
      (!vMc.value || v.mcVersions.includes(vMc.value)) &&
      (!vLoader.value || v.loaders.includes(vLoader.value)) &&
      (!vReleaseOnly.value || v.type === "release"),
  );
  if (!vNewestFirst.value) list = [...list].reverse();
  return list;
});
const shownVersions = computed(() => filteredVersions.value.slice(0, vLimit.value));
watch([vMc, vLoader, vReleaseOnly, vNewestFirst], () => (vLimit.value = PAGE));

const newestVer = computed(() => versions.value[0] ?? null);
const oldestVer = computed(() => versions.value[versions.value.length - 1] ?? null);

// ---------- Описание ----------
type Group = { t: "h" | "p" | "ul"; text?: string; items?: string[] };
const groups = computed<Group[]>(() => {
  const out: Group[] = [];
  for (const b of detail.value?.description ?? []) {
    if (b.t === "li") {
      const last = out[out.length - 1];
      if (last?.t === "ul") last.items!.push(b.text);
      else out.push({ t: "ul", items: [b.text] });
    } else {
      out.push({ t: b.t, text: b.text });
    }
  }
  return out;
});

// ---------- Галерея ----------
const gallery = computed(() => detail.value?.gallery ?? []);
const current = computed(() => gallery.value[shot.value] ?? null);
function go(d: number) {
  const n = gallery.value.length;
  if (n) shot.value = (shot.value + d + n) % n;
}

// ---------- Оформление ----------
const bg = computed(() => (brokenBg.value ? null : (gallery.value[0]?.url ?? props.item.image ?? props.item.icon)));
const fmtNum = (n: number) => n.toLocaleString(intlLocale());
const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString(intlLocale(), { day: "numeric", month: "long", year: "numeric" }) : "—";
const loaderLabel = (l: string) => LOADER_LABELS[l] ?? l;
const srcLabel = computed(() => (props.item.source === "curseforge" ? "CurseForge" : "Modrinth"));
const mcRange = computed(() => {
  const list = [...(detail.value?.mcVersions ?? [])].sort(cmpMc);
  if (!list.length) return "—";
  return list.length === 1 ? list[0] : `${list[0]} – ${list[list.length - 1]}`;
});
const verLabel = (v: Ver) => {
  const title = v.name && v.name !== v.number ? v.name : v.number || v.name;
  return clip(title, 60);
};
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const verOption = (v: Ver) =>
  `${verLabel(v)} · ${v.mcVersions[0] ?? "?"} · ${fmtDate(v.date)}${v.type !== "release" ? ` · ${typeLabel(v.type)}` : ""}`;

function install(v: Ver | null) {
  if (!v || busy(v) || isDone(v) || !props.canInstall) return;
  emit("install", v.id);
}
function chooseVersion(v: Ver | null) {
  if (v) selectedId.value = v.id;
}
function openSite() {
  if (!detail.value?.url) return;
  api.catalogOpen(detail.value.url).then((r: { ok: boolean; error?: string }) => {
    if (r && !r.ok) emit("toast", r.error ?? t("Не удалось открыть ссылку"));
  });
}

const closing = ref(false);
// сначала играем анимацию закрытия, потом сообщаем родителю
function close() {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit("close"), 160);
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") close();
  else if (tab.value === "gallery" && e.key === "ArrowRight") go(1);
  else if (tab.value === "gallery" && e.key === "ArrowLeft") go(-1);
}

onBackOnline(() => {
  if (error.value) load();
});

onMounted(() => {
  window.addEventListener("keydown", onKey);
  load();
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
    <div class="pd-backdrop" :class="{ closing }" @mousedown.self="close()">
      <div class="pd-box" role="dialog" aria-modal="true" :aria-label="item.title">
        <header class="pd-head">
          <img v-if="bg" class="pd-bg" :src="bg" alt="" @error="brokenBg = true" />
          <div class="pd-shade"></div>
          <button class="pd-x" type="button" :aria-label="t('Закрыть')" @click="close()"><X :size="18" /></button>
          <div class="pd-id">
            <div class="pd-icon">
              <img v-if="item.icon && !brokenIcon" :src="item.icon" alt="" @error="brokenIcon = true" />
              <b v-else>{{ item.title[0] }}</b>
            </div>
            <div class="pd-titles">
              <h2>{{ item.title }}</h2>
              <p v-if="detail?.author || item.author">{{ t("от {author}", { author: detail?.author || item.author }) }}</p>
              <div class="pd-chips">
                <span :class="['src', item.source]">{{ srcLabel }}</span>
                <span v-for="l in detail?.loaders ?? item.loaders" :key="l" class="loader">{{ loaderLabel(l) }}</span>
                <span v-for="c in detail?.categories ?? item.categories" :key="c" class="cat">{{ c }}</span>
              </div>
            </div>
          </div>
        </header>

        <div class="pd-main">
          <div class="pd-content">
            <div class="pd-stats">
              <div>
                <span>{{ t("Скачиваний") }}</span><b>{{ fmtNum(detail?.downloads ?? item.downloads) }}</b>
              </div>
              <div v-if="detail?.followers != null">
                <span>{{ t("Подписчиков") }}</span><b>{{ fmtNum(detail.followers) }}</b>
              </div>
              <div>
                <span>{{ t("Создана") }}</span><b>{{ detail ? fmtDate(detail.created) : "…" }}</b>
              </div>
              <div>
                <span>{{ t("Обновлена") }}</span><b>{{ fmtDate(detail?.updated || item.updated) }}</b>
              </div>
              <div>
                <span>Minecraft</span><b>{{ detail ? mcRange : "…" }}</b>
              </div>
              <div>
                <span>{{ t("Версий сборки") }}</span><b>{{ detail ? versions.length : "…" }}</b>
              </div>
            </div>

            <nav class="pd-tabs">
              <button type="button" :class="{ on: tab === 'about' }" @click="tab = 'about'">{{ t("Описание") }}</button>
              <button type="button" :class="{ on: tab === 'gallery' }" @click="tab = 'gallery'">
                {{ t("Галерея") }}<em v-if="gallery.length">{{ gallery.length }}</em>
              </button>
              <button type="button" :class="{ on: tab === 'versions' }" @click="tab = 'versions'">
                {{ t("Версии") }}<em v-if="versions.length">{{ versions.length }}</em>
              </button>
            </nav>

            <p v-if="error" class="pd-err">
              {{ friendlyError(error) }} <button type="button" class="pd-link" @click="load">{{ t("Повторить") }}</button>
            </p>

            <!-- Описание -->
            <section v-if="tab === 'about'" class="pd-pane">
              <template v-if="loading">
                <div class="pd-skel" v-for="n in 6" :key="n"></div>
              </template>
              <template v-else>
                <p class="pd-short">{{ item.description }}</p>
                <template v-for="(g, i) in groups" :key="i">
                  <h4 v-if="g.t === 'h'">{{ g.text }}</h4>
                  <p v-else-if="g.t === 'p'">{{ g.text }}</p>
                  <ul v-else>
                    <li v-for="(x, j) in g.items" :key="j">{{ x }}</li>
                  </ul>
                </template>
                <p v-if="!groups.length && !error" class="pd-muted">{{ t("Автор не добавил подробного описания.") }}</p>
              </template>
            </section>

            <!-- Галерея -->
            <section v-else-if="tab === 'gallery'" class="pd-pane">
              <div v-if="loading" class="pd-skel pd-skel-shot"></div>
              <p v-else-if="!gallery.length" class="pd-muted">{{ t("У этой сборки нет картинок.") }}</p>
              <template v-else>
                <div class="pd-viewer">
                  <img
                    v-if="current && !brokenShots.includes(shot)"
                    :key="shot"
                    :src="current.url"
                    alt=""
                    @error="brokenShots.push(shot)"
                  />
                  <span v-else class="pd-muted">{{ t("Картинка не загрузилась") }}</span>
                  <template v-if="gallery.length > 1">
                    <button type="button" class="pd-arrow left" :aria-label="t('Назад')" @click="go(-1)">
                      <ChevronLeft :size="22" />
                    </button>
                    <button type="button" class="pd-arrow right" :aria-label="t('Вперёд')" @click="go(1)">
                      <ChevronRight :size="22" />
                    </button>
                  </template>
                  <span class="pd-count">{{ shot + 1 }} / {{ gallery.length }}</span>
                </div>
                <div v-if="current && (current.title || current.description)" class="pd-caption">
                  <b v-if="current.title">{{ current.title }}</b>
                  <span v-if="current.description">{{ current.description }}</span>
                </div>
                <div v-if="gallery.length > 1" class="pd-thumbs">
                  <button
                    v-for="(g, i) in gallery"
                    :key="i"
                    type="button"
                    :class="{ on: i === shot }"
                    @click="shot = i"
                  >
                    <img :src="g.url" alt="" loading="lazy" />
                  </button>
                </div>
              </template>
            </section>

            <!-- Версии -->
            <section v-else class="pd-pane">
              <div class="pd-vtools">
                <select v-model="vMc" :aria-label="t('Версия Minecraft')">
                  <option value="">{{ t("Любая версия MC") }}</option>
                  <option v-for="v in mcOptions" :key="v" :value="v">{{ v }}</option>
                </select>
                <select v-if="loaderOptions.length > 1" v-model="vLoader" :aria-label="t('Ядро')">
                  <option value="">{{ t("Любое ядро") }}</option>
                  <option v-for="l in loaderOptions" :key="l" :value="l">{{ loaderLabel(l) }}</option>
                </select>
                <label class="pd-check"><input v-model="vReleaseOnly" type="checkbox" /> {{ t("Только релизы") }}</label>
                <button type="button" class="pd-ghost" @click="vNewestFirst = !vNewestFirst">
                  <ArrowDownUp :size="14" /> {{ vNewestFirst ? t("Сначала новые") : t("Сначала старые") }}
                </button>
              </div>

              <template v-if="loading">
                <div class="pd-skel" v-for="n in 5" :key="n"></div>
              </template>
              <p v-else-if="!filteredVersions.length" class="pd-muted">{{ t("Нет версий под эти фильтры.") }}</p>
              <div v-else class="pd-vlist">
                <article
                  v-for="v in shownVersions"
                  :key="v.id"
                  :class="['pd-ver', { sel: v.id === selectedId }]"
                  @click="chooseVersion(v)"
                >
                  <div class="pd-ver-main">
                    <div class="pd-ver-title">
                      <b :title="v.name">{{ verLabel(v) }}</b>
                      <span :class="['pd-type', v.type]">{{ typeLabel(v.type) }}</span>
                    </div>
                    <div class="pd-ver-meta">
                      <span>MC {{ v.mcVersions.slice(0, 3).join(", ") || "?" }}<template v-if="v.mcVersions.length > 3">…</template></span>
                      <span v-for="l in v.loaders" :key="l">{{ loaderLabel(l) }}</span>
                      <span>{{ fmtDate(v.date) }}</span>
                      <span>{{ t("{n} скач.", { n: fmtNum(v.downloads) }) }}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    :class="['pd-get', { done: isDone(v) }]"
                    :disabled="!!busy(v) || isDone(v) || !canInstall"
                    @click.stop="install(v)"
                  >
                    <i v-if="busy(v)" class="pd-fill" :style="{ width: busy(v).progress + '%' }"></i>
                    <span>
                      <Check v-if="isDone(v)" :size="14" />
                      <Download v-else-if="!busy(v)" :size="14" />
                      {{ isDone(v) ? t("Добавлено") : busy(v) ? busy(v).progress + "%" : t("Скачать") }}
                    </span>
                  </button>
                </article>
                <button v-if="filteredVersions.length > vLimit" type="button" class="pd-more" @click="vLimit += PAGE">
                  {{ t("Показать ещё ({n})", { n: filteredVersions.length - vLimit }) }}
                </button>
              </div>
            </section>
          </div>

          <!-- Установка -->
          <aside class="pd-side">
            <span class="pd-label">{{ t("ВЕРСИЯ СБОРКИ") }}</span>
            <template v-if="loading"><div class="pd-skel"></div><div class="pd-skel"></div></template>
            <template v-else-if="versions.length">
              <select v-model="selectedId" class="pd-select" :aria-label="t('Версия сборки')">
                <option v-for="v in versions" :key="v.id" :value="v.id">{{ verOption(v) }}</option>
              </select>
              <div class="pd-quick">
                <button type="button" :class="{ on: selectedId === newestVer?.id }" @click="chooseVersion(newestVer)">{{ t("Последняя") }}</button>
                <button type="button" :class="{ on: selectedId === oldestVer?.id }" @click="chooseVersion(oldestVer)">{{ t("Первая") }}</button>
              </div>

              <div v-if="selected" class="pd-sel">
                <div class="pd-sel-title">
                  <b>{{ verLabel(selected) }}</b>
                  <span :class="['pd-type', selected.type]">{{ typeLabel(selected.type) }}</span>
                </div>
                <dl>
                  <div><dt>Minecraft</dt><dd>{{ selected.mcVersions.slice(0, 4).join(", ") || "?" }}</dd></div>
                  <div v-if="selected.loaders.length">
                    <dt>{{ t("Ядро") }}</dt><dd>{{ selected.loaders.map(loaderLabel).join(", ") }}</dd>
                  </div>
                  <div><dt>{{ t("Выпущена") }}</dt><dd>{{ fmtDate(selected.date) }}</dd></div>
                  <div><dt>{{ t("Скачиваний") }}</dt><dd>{{ fmtNum(selected.downloads) }}</dd></div>
                </dl>
                <p v-if="selected.changelog" class="pd-log">{{ selected.changelog }}</p>
              </div>

              <button
                type="button"
                :class="['pd-install', { done: selected && isDone(selected) }]"
                :disabled="!selected || !canInstall || !!(selected && busy(selected)) || !!(selected && isDone(selected))"
                @click="install(selected)"
              >
                <i v-if="selected && busy(selected)" class="pd-fill" :style="{ width: busy(selected)!.progress + '%' }"></i>
                <span>
                  <Check v-if="selected && isDone(selected)" :size="17" />
                  <Download v-else-if="!(selected && busy(selected))" :size="17" />
                  {{
                    selected && isDone(selected)
                      ? t("Добавлено в «Мои сборки»")
                      : selected && busy(selected)
                        ? t("Установка… {n}%", { n: busy(selected)!.progress })
                        : t("Установить эту версию")
                  }}
                </span>
              </button>
              <small v-if="selected && busy(selected)" class="pd-status">{{ busy(selected)!.message }}</small>
              <small v-else-if="!canInstall" class="pd-status">{{ t("Профиль ещё загружается…") }}</small>
            </template>
            <p v-else-if="!error" class="pd-muted">{{ t("Для этой сборки нет доступных версий.") }}</p>

            <button v-if="detail?.url" type="button" class="pd-ghost wide" @click="openSite">
              <ExternalLink :size="14" /> {{ t("Открыть на сайте") }}
            </button>
          </aside>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 78%, transparent);
  backdrop-filter: blur(3px);
  animation: pdIn 0.2s var(--ease-out);
}
.pd-backdrop.closing {
  animation: pdOut 0.16s ease-in forwards;
  pointer-events: none;
}
.pd-backdrop.closing .pd-box {
  animation: pdPopOut 0.16s ease-in forwards;
}
@keyframes pdOut {
  to {
    opacity: 0;
  }
}
@keyframes pdPopOut {
  to {
    opacity: 0;
    transform: translateY(10px) scale(0.97);
  }
}
@keyframes pdIn {
  from {
    opacity: 0;
  }
}
.pd-box {
  width: min(1060px, 100%);
  height: min(780px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif;
  font-size: 14px;
  animation: pdPop 0.3s var(--ease-spring);
}
@keyframes pdPop {
  from {
    opacity: 0;
    transform: translateY(20px) scale(0.96);
  }
}

/* шапка */
.pd-head {
  position: relative;
  flex: none;
  min-height: 170px;
  overflow: hidden;
  background: linear-gradient(135deg, color-mix(in srgb, var(--panel, #111614), #fff 12%), var(--panel, #111614));
}
.pd-bg {
  position: absolute;
  inset: -30px;
  width: calc(100% + 60px);
  height: calc(100% + 60px);
  object-fit: cover;
  filter: blur(14px) saturate(1.15);
  opacity: 0.55;
}
.pd-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--panel, #111614) 15%, transparent), color-mix(in srgb, var(--panel, #111614) 95%, transparent));
}
.pd-x {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 2;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  color: #edf2e7;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 75%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.pd-x:hover {
  background: #a5352e;
  border-color: #a5352e;
}
.pd-id {
  position: absolute;
  left: 24px;
  right: 24px;
  bottom: 18px;
  display: flex;
  align-items: flex-end;
  gap: 18px;
}
.pd-icon {
  flex: none;
  width: 96px;
  height: 96px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 3px solid var(--bg-deep);
  box-shadow: 4px 4px 0 var(--bg-deep);
}
.pd-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pd-icon b {
  font-size: 40px;
  color: var(--accent);
}
.pd-titles {
  min-width: 0;
}
.pd-titles h2 {
  margin: 0 0 4px;
  font-size: 28px;
  line-height: 1.15;
  color: #fff4df;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pd-titles p {
  margin: 0 0 10px;
  font-size: 14px;
  color: #b3bdb3;
}
.pd-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pd-chips span {
  padding: 3px 9px;
  font-size: 12px;
  color: #dfe6da;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 80%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.pd-chips .src {
  font-weight: 700;
  color: color-mix(in srgb, var(--panel, #111614), #000 30%);
  border-color: transparent;
}
.pd-chips .src.modrinth {
  background: #4fc27a;
}
.pd-chips .src.curseforge {
  background: var(--ac-up2, #f1a05a);
}
.pd-chips .loader {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
}
.pd-chips .cat {
  color: color-mix(in srgb, var(--accent, #ef762d) 40%, #fff);
  background: color-mix(in srgb, var(--accent, #ef762d) 28%, #000);
  border-color: color-mix(in srgb, var(--accent, #ef762d) 65%, #000);
}

/* тело */
.pd-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
}
.pd-content {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 22px 24px;
}
.pd-side {
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px;
  background: color-mix(in srgb, var(--panel, #111614), #000 45%);
  border-left: 1px solid var(--line, #343f38);
}
.pd-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 8px;
  margin-bottom: 18px;
}
.pd-stats div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 12px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.pd-stats span {
  font-size: 11px;
  color: #8a968c;
}
.pd-stats b {
  font-size: 14px;
  font-weight: 650;
  color: #f1f3e8;
}

.pd-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--line, #343f38);
}
.pd-tabs button {
  padding: 9px 16px;
  font-size: 14px;
  color: #8a968c;
  background: transparent;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  transition: color 0.2s;
}
.pd-tabs button:hover {
  color: #edf2e7;
}
.pd-tabs button.on {
  color: #fff;
  border-bottom-color: var(--accent);
}
.pd-tabs em {
  margin-left: 6px;
  padding: 1px 6px;
  font-size: 11px;
  font-style: normal;
  color: #c3ccc2;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
}

.pd-pane h4 {
  margin: 18px 0 6px;
  font-size: 16px;
  color: #f4f4e9;
}
.pd-pane p {
  margin: 0 0 10px;
  line-height: 1.6;
  color: #c3ccc2;
  overflow-wrap: anywhere;
}
.pd-pane .pd-short {
  font-size: 15px;
  color: #edf2e7;
  padding-bottom: 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--line, #343f38), #000 25%);
}
.pd-pane ul {
  margin: 0 0 10px;
  padding-left: 20px;
  line-height: 1.6;
  color: #c3ccc2;
}
.pd-pane li {
  margin-bottom: 3px;
  overflow-wrap: anywhere;
}
.pd-muted {
  color: #8a968c;
}
.pd-err {
  margin: 0 0 12px;
  color: #ff8d84;
}
.pd-link {
  margin-left: 6px;
  color: var(--ac-up3, #ffb26b);
  background: transparent;
  text-decoration: underline;
}

/* галерея */
.pd-viewer {
  position: relative;
  aspect-ratio: 16 / 9;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--bg-deep, #060908);
  border: 1px solid var(--line, #343f38);
}
.pd-viewer img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  animation: pdFade 0.25s ease-out;
}
@keyframes pdFade {
  from {
    opacity: 0;
  }
}
.pd-arrow {
  position: absolute;
  top: 50%;
  width: 40px;
  height: 56px;
  margin-top: -28px;
  display: grid;
  place-items: center;
  color: #fff;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 70%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  opacity: 0;
  transition: opacity 0.2s, background 0.2s;
}
.pd-viewer:hover .pd-arrow {
  opacity: 1;
}
.pd-arrow:hover {
  background: var(--accent);
  border-color: var(--accent);
}
.pd-arrow.left {
  left: 10px;
}
.pd-arrow.right {
  right: 10px;
}
.pd-count {
  position: absolute;
  right: 10px;
  bottom: 10px;
  padding: 3px 8px;
  font-size: 12px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 80%, transparent);
}
.pd-caption {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 2px 0;
  font-size: 13px;
  color: #b3bdb3;
}
.pd-caption b {
  color: #edf2e7;
}
.pd-thumbs {
  display: flex;
  gap: 8px;
  margin-top: 12px;
  padding-bottom: 6px;
  overflow-x: auto;
}
.pd-thumbs button {
  flex: none;
  width: 112px;
  height: 64px;
  padding: 0;
  overflow: hidden;
  background: var(--bg-deep, #060908);
  border: 2px solid var(--line, #343f38);
  opacity: 0.65;
  transition: all 0.2s;
}
.pd-thumbs button:hover {
  opacity: 1;
}
.pd-thumbs button.on {
  opacity: 1;
  border-color: var(--accent);
}
.pd-thumbs img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* версии */
.pd-vtools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.pd-vtools select,
.pd-select {
  height: 36px;
  padding: 0 8px;
  font-size: 13px;
  font-family: inherit;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  outline: 0;
  cursor: pointer;
}
.pd-vtools select:focus,
.pd-select:focus {
  border-color: var(--accent);
}
.pd-select {
  width: 100%;
  height: 40px;
}
.pd-vtools option,
.pd-select option {
  background: var(--panel, #111614);
}
.pd-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #c3ccc2;
  cursor: pointer;
}
.pd-check input {
  accent-color: var(--accent);
}
.pd-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.pd-ghost:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  border-color: var(--accent);
}
.pd-ghost.wide {
  width: 100%;
  margin-top: auto;
}
.pd-vlist {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pd-ver {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 4%);
  border: 1px solid var(--line, #343f38);
  border-left: 3px solid transparent;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.pd-ver:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 7%);
}
.pd-ver.sel {
  background: color-mix(in srgb, var(--accent, #ef762d) 12%, var(--panel, #111614));
  border-color: color-mix(in srgb, var(--accent, #ef762d) 40%, #000);
  border-left-color: var(--accent);
}
.pd-ver-main {
  flex: 1;
  min-width: 0;
}
.pd-ver-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.pd-ver-title b {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  color: #f1f3e8;
}
.pd-ver-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 12px;
  color: #8a968c;
}
.pd-type {
  flex: none;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 700;
  color: color-mix(in srgb, var(--panel, #111614), #000 30%);
}
.pd-type.release {
  background: #4fc27a;
}
.pd-type.beta {
  background: #e3b64b;
}
.pd-type.alpha {
  background: #df6055;
}
.pd-get,
.pd-install {
  position: relative;
  overflow: hidden;
  flex: none;
  font-weight: 700;
  color: var(--accent-ink, #fff5e8);
  background: var(--accent);
  border: 1px solid var(--ac-up2, #ff9a4b);
  transition: background 0.2s;
}
.pd-get {
  min-width: 108px;
  height: 34px;
  font-size: 13px;
}
.pd-install {
  width: 100%;
  height: 46px;
  font-size: 15px;
  box-shadow: 3px 3px 0 color-mix(in srgb, var(--accent, #ef762d), #000 50%);
}
.pd-get span,
.pd-install span {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.pd-get:hover:not(:disabled),
.pd-install:hover:not(:disabled) {
  background: var(--ac-up2, #ff9140);
}
.pd-get:disabled,
.pd-install:disabled {
  cursor: default;
}
.pd-get:disabled:not(.done),
.pd-install:disabled:not(.done) {
  background: color-mix(in srgb, var(--accent, #ef762d) 14%, var(--panel, #111614));
}
.pd-install:disabled:not(.done):not(:has(.pd-fill)) {
  opacity: 0.6;
}
.pd-get.done,
.pd-install.done {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
  box-shadow: none;
}
.pd-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--accent);
  transition: width 0.3s;
}
.pd-more {
  height: 38px;
  font-size: 13px;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  border: 1px dashed color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.pd-more:hover {
  border-color: var(--accent);
}

/* боковая панель */
.pd-label {
  font-family: "Press Start 2P", monospace;
  font-size: 8px;
  color: #7d8d80;
}
.pd-quick {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.pd-quick button {
  height: 32px;
  font-size: 13px;
  color: #9eae9f;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 15%);
  transition: all 0.2s;
}
.pd-quick button:hover,
.pd-quick button.on {
  color: color-mix(in srgb, var(--accent, #ef762d) 25%, #fff);
  background: color-mix(in srgb, var(--accent, #ef762d) 38%, #000);
  border-color: var(--accent);
}
.pd-sel {
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.pd-sel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.pd-sel-title b {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
}
.pd-sel dl {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
}
.pd-sel dl div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
}
.pd-sel dt {
  color: #8a968c;
}
.pd-sel dd {
  margin: 0;
  text-align: right;
  color: #dfe6da;
}
.pd-log {
  margin: 10px 0 0;
  padding-top: 10px;
  max-height: 150px;
  overflow-y: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.5;
  color: #a3b0a2;
  border-top: 1px solid color-mix(in srgb, var(--line, #343f38), #000 25%);
}
.pd-status {
  font-size: 12px;
  color: #8a968c;
  overflow-wrap: anywhere;
}

/* скелетоны */
.pd-skel {
  height: 16px;
  margin-bottom: 12px;
  background: linear-gradient(100deg, color-mix(in srgb, var(--panel, #111614), #fff 6%) 30%, color-mix(in srgb, var(--panel, #111614), #fff 10%) 50%, color-mix(in srgb, var(--panel, #111614), #fff 6%) 70%);
  background-size: 200% 100%;
  animation: pdShimmer 1.3s linear infinite;
}
.pd-skel-shot {
  height: 320px;
}
@keyframes pdShimmer {
  to {
    background-position: -200% 0;
  }
}

@media (max-width: 900px) {
  .pd-main {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .pd-content,
  .pd-side {
    overflow: visible;
  }
  .pd-side {
    border-left: 0;
    border-top: 1px solid var(--line, #343f38);
  }
}
</style>