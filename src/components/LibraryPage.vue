<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  FolderOpen,
  Package,
  Pencil,
  Play,
  Plus,
  Search,
  Square,
  Star,
  Trash2,
} from "@lucide/vue";
import { ago, duration, fullDate, loaderColor, loaderName } from "../lib/format";
import { mainSettings } from "../lib/settings";
import { t, intlLocale } from "../lib/i18n";
import { friendlyError } from "../lib/network";
import ContentBrowser from "./ContentBrowser.vue";
import CrashLogViewer from "./CrashLogViewer.vue";

type PackLite = {
  id: number;
  name: string;
  description: string;
  icon: string | null;
  loader: string;
  mc_version: string;
  loader_version: string | null;
  java_version: number;
  ram_min: number;
  ram_max: number;
  created_at: string;
  last_played: string | null;
  playtime_sec: number;
  favorite: number;
};
type GameLite = {
  packId: number;
  state: "installing" | "launching" | "running" | "stopped" | "error";
  message: string;
  progress: number;
  crash?: boolean;
} | null;

const props = defineProps<{
  modpacks: PackLite[];
  selectedId: number | null;
  game: GameLite;
}>();

const emit = defineEmits<{
  (e: "select", id: number): void;
  (e: "play", pack: PackLite): void;
  (e: "stop"): void;
  (e: "create"): void;
  (e: "edit", pack: PackLite): void;
  (e: "favorite", pack: PackLite): void;
  (e: "delete", pack: PackLite): void;
  (e: "open-folder", pack: PackLite): void;
}>();

const contentOpen = ref(false);
const logsPack = ref<PackLite | null>(null);

// игра упала: сразу показываем окно с логом
watch(
  () => props.game,
  (g) => {
    if (g?.state !== "error" || !g.crash) return;
    const m = props.modpacks.find((p) => p.id === g.packId);
    if (!m) return;
    emit("select", m.id);
    logsPack.value = m;
  },
);

// ---------- Список слева ----------
const query = ref("");
const sortBy = ref<"recent" | "name">("recent");
const collapsed = ref<Record<string, boolean>>({});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = props.modpacks.filter((m) =>
    !q ? true : `${m.name} ${m.mc_version} ${loaderName[m.loader] ?? m.loader}`.toLowerCase().includes(q),
  );
  return sortBy.value === "name"
    ? [...list].sort((a, b) => a.name.localeCompare(b.name, intlLocale()))
    : list; // с сервера уже идут по «недавно запускали»
});
const favorites = computed(() => filtered.value.filter((m) => m.favorite));
const others = computed(() => filtered.value.filter((m) => !m.favorite));
// порядок для навигации стрелками: так же, как на экране
const flat = computed(() => [
  ...(collapsed.value.fav ? [] : favorites.value),
  ...(collapsed.value.all ? [] : others.value),
]);

const selected = computed(
  () => props.modpacks.find((m) => m.id === props.selectedId) ?? props.modpacks[0] ?? null,
);

function onKey(e: KeyboardEvent) {
  if (!flat.value.length) return;
  const i = flat.value.findIndex((m) => m.id === selected.value?.id);
  if (e.key === "ArrowDown") {
    e.preventDefault();
    emit("select", flat.value[Math.min(flat.value.length - 1, i + 1)].id);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    emit("select", flat.value[Math.max(0, i - 1)].id);
  } else if (e.key === "Enter" && selected.value) {
    e.preventDefault();
    if (!busy.value) emit("play", selected.value);
  }
}

// ---------- Состояние запуска ----------
const busy = computed(
  () => !!props.game && ["installing", "launching", "running"].includes(props.game.state),
);
const thisGame = computed(() =>
  props.game && selected.value && props.game.packId === selected.value.id ? props.game : null,
);
const isPreparing = computed(
  () => !!thisGame.value && ["installing", "launching"].includes(thisGame.value.state),
);
const isRunning = computed(() => thisGame.value?.state === "running");
const otherIsBusy = computed(() => busy.value && !thisGame.value);

function isActive(m: PackLite) {
  return !!props.game && props.game.packId === m.id &&
    ["installing", "launching", "running"].includes(props.game.state);
}

const playLabel = computed(() => {
  if (isRunning.value) return t("Игра запущена");
  if (isPreparing.value) return t("Подготовка… {p}%", { p: thisGame.value?.progress ?? 0 });
  if (otherIsBusy.value) return t("Запущена другая сборка");
  return t("Играть");
});

const hero = computed(() => {
  const m = selected.value;
  if (!m) return {};
  return m.icon
    ? { backgroundImage: `url(${m.icon})` }
    : { backgroundImage: `linear-gradient(135deg, ${loaderColor[m.loader] ?? "#c9a227"}55, #111614 70%)` };
});

function loaderLine(m: PackLite) {
  const name = loaderName[m.loader] ?? m.loader;
  return `${name}${m.loader_version ? " " + m.loader_version.replace(/^\d+\.\d+(\.\d+)?-/, "") : ""}`;
}

// память, с которой игра запустится на самом деле: общая настройка лаунчера перебивает значение сборки
const memLine = computed(() => {
  const m = selected.value;
  if (!m) return "";
  const o = mainSettings.ramOverride;
  const min = o ? mainSettings.ramMin : m.ram_min;
  const max = o ? mainSettings.ramMax : m.ram_max;
  const mem = t("{min}–{max} ГБ", { min: min / 1024, max: max / 1024 });
  return o ? t("{mem} (общая настройка)", { mem }) : mem;
});
</script>

<template>
  <div class="lib">
    <!-- Левая колонка: список сборок -->
    <aside class="lib-side" :aria-label="t('Список сборок')">
      <div class="lib-tools">
        <label class="lib-search">
          <Search :size="16" />
          <input v-model="query" type="search" :placeholder="t('Поиск по сборкам')" />
        </label>
        <button class="lib-add" type="button" :title="t('Создать сборку')" :aria-label="t('Создать сборку')" @click="emit('create')">
          <Plus :size="18" />
        </button>
      </div>

      <div class="lib-sort" role="group" :aria-label="t('Сортировка')">
        <button type="button" :class="{ on: sortBy === 'recent' }" @click="sortBy = 'recent'">{{ t("Недавние") }}</button>
        <button type="button" :class="{ on: sortBy === 'name' }" @click="sortBy = 'name'">{{ t("По названию") }}</button>
      </div>

      <div class="lib-list" tabindex="0" role="listbox" :aria-label="t('Сборки')" @keydown="onKey">
        <template v-if="favorites.length">
          <button class="lib-group" type="button" @click="collapsed.fav = !collapsed.fav">
            <component :is="collapsed.fav ? ChevronRight : ChevronDown" :size="14" />
            {{ t("Избранное") }} <b>{{ favorites.length }}</b>
          </button>
          <template v-if="!collapsed.fav">
            <button
              v-for="m in favorites"
              :key="m.id"
              type="button"
              role="option"
              class="lib-item"
              :class="{ sel: selected?.id === m.id }"
              :aria-selected="selected?.id === m.id"
              tabindex="-1"
              @click="emit('select', m.id)"
              @dblclick="!busy && emit('play', m)"
            >
              <span class="lib-ico" :style="{ background: m.icon ? '#0b0f0e' : loaderColor[m.loader] }">
                <img v-if="m.icon" :src="m.icon" alt="" />
                <template v-else>{{ m.name[0]?.toUpperCase() }}</template>
              </span>
              <span class="lib-name">{{ m.name }}</span>
              <i v-if="isActive(m)" class="lib-live" :title="t('Запущена')"></i>
            </button>
          </template>
        </template>

        <button v-if="others.length" class="lib-group" type="button" @click="collapsed.all = !collapsed.all">
          <component :is="collapsed.all ? ChevronRight : ChevronDown" :size="14" />
          {{ favorites.length ? t("Остальные") : t("Все сборки") }} <b>{{ others.length }}</b>
        </button>
        <template v-if="!collapsed.all">
          <button
            v-for="m in others"
            :key="m.id"
            type="button"
            role="option"
            class="lib-item"
            :class="{ sel: selected?.id === m.id }"
            :aria-selected="selected?.id === m.id"
            tabindex="-1"
            @click="emit('select', m.id)"
            @dblclick="!busy && emit('play', m)"
          >
            <span class="lib-ico" :style="{ background: m.icon ? '#0b0f0e' : loaderColor[m.loader] }">
              <img v-if="m.icon" :src="m.icon" alt="" />
              <template v-else>{{ m.name[0]?.toUpperCase() }}</template>
            </span>
            <span class="lib-name">{{ m.name }}</span>
            <i v-if="isActive(m)" class="lib-live" :title="t('Запущена')"></i>
          </button>
        </template>

        <p v-if="modpacks.length && !filtered.length" class="lib-none">{{ t("Ничего не найдено") }}</p>
      </div>
    </aside>

    <!-- Правая часть: выбранная сборка -->
    <section v-if="selected" class="lib-main">
      <div :key="selected.id" class="lib-hero">
        <div class="lib-hero-bg" :style="hero"></div>
        <div class="lib-hero-fade"></div>

        <div class="lib-hero-tools">
          <button
            type="button"
            class="lib-iconbtn"
            :class="{ on: selected.favorite }"
            :title="selected.favorite ? t('Убрать из избранного') : t('В избранное')"
            :aria-label="selected.favorite ? t('Убрать из избранного') : t('В избранное')"
            @click="emit('favorite', selected)"
          >
            <Star :size="18" />
          </button>
          <button type="button" class="lib-iconbtn" :title="t('Изменить сборку')" :aria-label="t('Изменить сборку')" @click="emit('edit', selected)">
            <Pencil :size="18" />
          </button>
          <button
            type="button"
            class="lib-iconbtn danger"
            :title="t('Удалить сборку')"
            :aria-label="t('Удалить сборку')"
            @click="emit('delete', selected)"
          >
            <Trash2 :size="18" />
          </button>
        </div>

        <div class="lib-hero-info">
          <div class="lib-logo" :style="{ background: selected.icon ? '#0b0f0e' : loaderColor[selected.loader] }">
            <img v-if="selected.icon" :src="selected.icon" alt="" />
            <template v-else>{{ selected.name[0]?.toUpperCase() }}</template>
          </div>
          <div class="lib-titles">
            <h1>{{ selected.name }}</h1>
            <div class="lib-chips">
              <span>{{ loaderLine(selected) }}</span>
              <span>Minecraft {{ selected.mc_version }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Полоса действий, как в Steam -->
      <div :key="selected.id" class="lib-bar">
        <Transition name="swap" mode="out-in">
        <button
          v-if="!isRunning"
          class="lib-play"
          type="button"
          :disabled="busy"
          @click="emit('play', selected)"
        >
          <Play :size="20" fill="currentColor" />
          {{ playLabel }}
        </button>
        <button v-else class="lib-play stop" type="button" @click="emit('stop')">
          <Square :size="18" fill="currentColor" />
          {{ t("Остановить игру") }}
        </button>
        </Transition>

        <dl class="lib-stats">
          <div>
            <dt>{{ t("Последний запуск") }}</dt>
            <dd>{{ ago(selected.last_played) }}</dd>
          </div>
          <div>
            <dt>{{ t("Время в игре") }}</dt>
            <dd>{{ duration(selected.playtime_sec) }}</dd>
          </div>
        </dl>

        <div class="lib-bar-right">
          <button class="lib-ghost" type="button" @click="contentOpen = true">
            <Package :size="17" /> {{ t("Моды и контент") }}
          </button>
          <button class="lib-ghost" type="button" @click="logsPack = selected">
            <FileText :size="17" /> {{ t("Логи") }}
          </button>
          <button class="lib-ghost" type="button" @click="emit('open-folder', selected)">
            <FolderOpen :size="17" /> {{ t("Открыть папку") }}
          </button>
        </div>
      </div>

      <Transition name="rise">
      <div v-if="isPreparing || (thisGame && thisGame.state === 'error')" class="lib-status" :class="{ err: thisGame?.state === 'error' }">
        <template v-if="isPreparing">
          <div class="lib-progress"><i :style="{ width: (thisGame?.progress ?? 0) + '%' }"></i></div>
        </template>
        <p>{{ friendlyError(thisGame?.message) }}</p>
      </div>
      </Transition>

      <div :key="selected.id" class="lib-cols">
        <section class="lib-block">
          <h2>{{ t("О сборке") }}</h2>
          <p v-if="selected.description" class="lib-desc">{{ selected.description }}</p>
          <p v-else class="lib-muted">{{ t("Описание не добавлено. Его можно написать в настройках сборки.") }}</p>
        </section>

        <section class="lib-block">
          <h2>{{ t("Параметры запуска") }}</h2>
          <dl class="lib-params">
            <div><dt>{{ t("Ядро") }}</dt><dd>{{ loaderLine(selected) }}</dd></div>
            <div><dt>Minecraft</dt><dd>{{ selected.mc_version }}</dd></div>
            <div><dt>Java</dt><dd>{{ t("подбирается автоматически") }}</dd></div>
            <div><dt>{{ t("Память") }}</dt><dd>{{ memLine }}</dd></div>
            <div><dt>{{ t("Создана") }}</dt><dd>{{ fullDate(selected.created_at) }}</dd></div>
          </dl>
        </section>
      </div>

      <ContentBrowser v-if="contentOpen" :pack="selected" @close="contentOpen = false" />
      <CrashLogViewer
        v-if="logsPack"
        :pack-id="logsPack.id"
        :pack-name="logsPack.name"
        @close="logsPack = null"
      />
    </section>

    <!-- Пусто -->
    <section v-else class="lib-main lib-empty">
      <h1>{{ t("Здесь будут твои сборки") }}</h1>
      <p>{{ t("Создай первую сборку: выбери версию Minecraft и ядро, а лаунчер сам всё скачает и настроит.") }}</p>
      <button class="lib-play" type="button" @click="emit('create')">
        <Plus :size="20" /> {{ t("Создать сборку") }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.lib {
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent, #ef762d);
  --pixel: "Press Start 2P", monospace;
  display: grid;
  grid-template-columns: 290px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  color: var(--text);
}

/* ---------- Левая колонка ---------- */
.lib-side {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: calc(100vh - 150px);
  padding: 12px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.lib-tools {
  display: flex;
  gap: 8px;
}
.lib-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  height: 36px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.lib-search:focus-within {
  border-color: var(--orange);
}
.lib-search input {
  flex: 1;
  min-width: 0;
  height: 100%;
  font-size: 14px;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text);
}
.lib-add {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep, #050706);
  box-shadow: 2px 2px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
}
.lib-add:hover {
  filter: brightness(1.1);
}

.lib-sort {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
}
.lib-sort button {
  padding: 6px;
  font-size: 13px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.lib-sort button.on {
  color: var(--text);
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}

.lib-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 0 4px;
  outline: 0;
}
.lib-list:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}
.lib-group {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 4px 6px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: var(--muted);
  background: transparent;
}
.lib-group b {
  margin-left: auto;
  font-weight: 500;
}
.lib-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 8px;
  text-align: left;
  color: #c3ccc2;
  background: transparent;
  border-left: 3px solid transparent;
}
.lib-item:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
  color: var(--text);
}
.lib-item.sel {
  color: #fff;
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent, #ef762d) 16%, var(--panel, #111614)), color-mix(in srgb, var(--panel, #111614), #fff 8%));
  border-left-color: var(--orange);
}
.lib-ico {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  overflow: hidden;
  font-weight: 700;
  font-size: 14px;
  color: var(--accent-ink, #1b130e);
  border: 1px solid var(--bg-deep, #050706);
}
.lib-ico img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.lib-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
}
.lib-live {
  flex: none;
  width: 8px;
  height: 8px;
  background: #62d17e;
  box-shadow: 0 0 7px #62d17e;
}
.lib-none {
  margin: 10px 4px;
  font-size: 13px;
  color: var(--muted);
}

/* ---------- Правая часть ---------- */
.lib-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.lib-hero {
  position: relative;
  height: 230px;
  overflow: hidden;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.lib-hero-bg {
  position: absolute;
  inset: -20px;
  background-size: cover;
  background-position: center;
  filter: blur(18px) saturate(1.1);
  opacity: 0.55;
}
.lib-hero-fade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--panel, #111614) 10%, transparent) 0%, color-mix(in srgb, var(--panel, #111614) 92%, transparent) 100%);
}
.lib-hero-tools {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  gap: 6px;
}
.lib-iconbtn {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  color: var(--text);
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 75%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.lib-iconbtn:hover {
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #fff 8%) 95%, transparent);
}
.lib-iconbtn.on {
  color: #f1c66e;
  border-color: #f1c66e;
}
.lib-iconbtn.on svg {
  fill: currentColor;
}
.lib-iconbtn.danger {
  color: #ff8d84;
  border-color: rgba(223, 96, 85, 0.6);
}
.lib-iconbtn.danger:hover {
  background: rgba(165, 53, 46, 0.55);
}
.lib-hero-info {
  position: absolute;
  left: 20px;
  right: 20px;
  bottom: 18px;
  display: flex;
  align-items: flex-end;
  gap: 18px;
}
.lib-logo {
  flex: none;
  width: 96px;
  height: 96px;
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: 40px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  border: 3px solid var(--bg-deep, #050706);
  box-shadow: 4px 4px 0 var(--bg-deep, #050706);
}
.lib-logo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.lib-titles {
  min-width: 0;
}
.lib-titles h1 {
  margin: 0 0 10px;
  font-size: 32px;
  line-height: 1.15;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lib-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.lib-chips span {
  padding: 4px 10px;
  font-size: 13px;
  color: #dfe6da;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 40%) 80%, transparent);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}

/* Полоса действий */
.lib-bar {
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 14px 16px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.lib-play {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-width: 190px;
  height: 52px;
  padding: 0 26px;
  font-size: 17px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep, #050706);
  box-shadow: 4px 4px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  transition: filter 0.15s;
}
.lib-play:hover:not(:disabled) {
  filter: brightness(1.1);
}
.lib-play:disabled {
  opacity: 0.6;
  cursor: default;
  box-shadow: none;
}
.lib-play.stop {
  color: #fff;
  background: #a5352e;
  box-shadow: 4px 4px 0 #5e1f1b;
}
.lib-stats {
  display: flex;
  gap: 28px;
  margin: 0;
}
.lib-stats dt {
  margin-bottom: 4px;
  font-size: 12px;
  color: var(--muted);
}
.lib-stats dd {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.lib-bar-right {
  margin-left: auto;
  display: flex;
  gap: 8px;
}
.lib-ghost {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 14px;
  font-size: 14px;
  color: var(--text);
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 3px 3px 0 color-mix(in srgb, var(--panel, #111614), #fff 10%);
}
.lib-ghost:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
}

/* Статус запуска */
.lib-status {
  margin-top: -6px;
  padding: 12px 16px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.lib-status.err {
  border-color: #a5352e;
}
.lib-status p {
  margin: 0;
  font-size: 14px;
  color: var(--muted);
}
.lib-status.err p {
  color: #ff8d84;
}
.lib-progress {
  height: 6px;
  margin-bottom: 10px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
}
.lib-progress i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #68bb5d, var(--orange));
  transition: width 0.3s;
}

/* Блоки информации */
.lib-cols {
  display: grid;
  grid-template-columns: 1.3fr 1fr;
  gap: 18px;
  align-items: start;
}
.lib-block {
  padding: 18px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.lib-block h2 {
  margin: 0 0 14px;
  font-size: 18px;
  font-weight: 650;
}
.lib-desc {
  margin: 0;
  font-size: 15px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-width: 70ch;
}
.lib-muted {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
}
.lib-params {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
}
.lib-params > div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line, #343f38);
  font-size: 14px;
}
.lib-params > div:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.lib-params dt {
  color: var(--muted);
}
.lib-params dd {
  margin: 0;
  text-align: right;
}

.lib-danger {
  display: flex;
}
.lib-danger button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  font-size: 14px;
  color: #ff8d84;
  background: transparent;
  border: 1px solid rgba(223, 96, 85, 0.5);
}
.lib-danger button:hover {
  background: rgba(223, 96, 85, 0.12);
}

/* Пустое состояние */
.lib-empty {
  align-items: flex-start;
  padding: 36px;
  background: var(--panel, #111614);
  border: 1px dashed color-mix(in srgb, var(--accent, #ef762d) 50%, transparent);
}
.lib-empty h1 {
  margin: 0;
  font-size: 26px;
}
.lib-empty p {
  margin: 0;
  max-width: 52ch;
  line-height: 1.5;
  color: var(--muted);
}

button:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}

@media (max-width: 1100px) {
  .lib {
    grid-template-columns: 1fr;
  }
  .lib-side {
    position: static;
    max-height: 320px;
  }
  .lib-cols {
    grid-template-columns: 1fr;
  }
  .lib-bar {
    flex-wrap: wrap;
  }
  .lib-bar-right {
    margin-left: 0;
    flex-wrap: wrap;
  }
}
</style>