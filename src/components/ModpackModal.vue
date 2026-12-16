<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import LauncherSelect from "./LauncherSelect.vue";
import ImportCodeModal from "./ImportCodeModal.vue";
import ShareCodeModal from "./ShareCodeModal.vue";
import { t } from "../lib/i18n";

type Loader = "forge" | "fabric" | "neoforge" | "quilt" | "rust";

const props = defineProps<{ editing: Modpack | null; profileId: number }>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "saved", modpack: Modpack): void;
}>();

const name = ref(props.editing?.name ?? "");
const description = ref(props.editing?.description ?? "");
const loader = ref<Loader>((props.editing?.loader as Loader) ?? "forge");
const mcVersion = ref(props.editing?.mc_version ?? "");
const javaVersion = ref(props.editing?.java_version ?? 17);
const javaTouched = ref(!!props.editing);
const ramMin = ref(props.editing?.ram_min ?? 2048);
const ramMax = ref(props.editing?.ram_max ?? 4096);
const icon = ref<string | null>(props.editing?.icon ?? null);

const versions = ref<string[]>([]);
const systemRam = ref(8192);
const loadingVersions = ref(true);
const busy = ref(false);
const showImport = ref(false);
const showShare = ref(false);
const exporting = ref(false);
const exported = ref(false);
const error = ref("");

const descEl = ref<HTMLTextAreaElement | null>(null);
const fileEl = ref<HTMLInputElement | null>(null);

const loaders: { id: Loader; label: string; badge?: string }[] = [
  { id: "forge", label: "Forge" },
  { id: "fabric", label: "Fabric" },
  { id: "neoforge", label: "NeoForge" },
  { id: "quilt", label: "Quilt" },
  { id: "rust", label: "Horizon", badge: "Rust" },
];

// Horizon: Minecraft 26.3 на Rust, автор Ludovic Marie (@ludovic111), лицензия MIT
const HORIZON_URL = "https://github.com/horizon-rust/horizon";
function openHorizon() {
  try {
    (window.api as unknown as { catalogOpen: (url: string) => Promise<unknown> }).catalogOpen(HORIZON_URL);
  } catch (e) {
    console.error(e);
  }
}

const javaOptions = computed(() => [
  { value: 8, label: t("Java 8 (для 1.16.5 и старше)") },
  { value: 17, label: t("Java 17 (для 1.17 – 1.20.4)") },
  { value: 21, label: t("Java 21 (для 1.20.5 – 1.21.x)") },
  { value: 25, label: t("Java 25 (для 26.1 и новее)") },
]);

const FALLBACK_VERSIONS = [
  "1.21.1", "1.21", "1.20.6", "1.20.4", "1.20.2", "1.20.1", "1.19.4", "1.19.2",
  "1.18.2", "1.17.1", "1.16.5", "1.12.2", "1.8.9", "1.7.10",
];

function parseMc(v: string) {
  const [first = 1, second = 0, third = 0] = v.split(".").map(Number);
  if (first >= 26) return { modern: true, minor: 999, patch: 0 };
  return { modern: false, minor: second, patch: third };
}

function recommendedJava(v: string) {
  const { modern, minor, patch } = parseMc(v);
  if (modern) return 25;
  if (minor > 20 || (minor === 20 && patch >= 5)) return 21;
  if (minor >= 17) return 17;
  return 8;
}

const allVersions = ref<string[]>([]);
const loaderSets = new Map<Loader, Set<string>>();
let versionsSeq = 0;

function mcKey(v: string) {
  const [a = 1, b = 0, c = 0] = v.split(".").map(Number);
  return a * 1_000_000 + b * 1_000 + c;
}

function nearestVersion(current: string, list: string[]) {
  if (!current || !list.length) return list[0] ?? "";
  const target = mcKey(current);
  let best = list[0];
  let bestDist = Infinity;
  for (const v of list) {
    const d = Math.abs(mcKey(v) - target);
    if (d < bestDist) {
      best = v;
      bestDist = d;
    }
  }
  return best;
}

async function fetchLoaderSet(id: Loader) {
  const cached = loaderSets.get(id);
  if (cached) return cached;
  try {
    const api = window.api as unknown as { loaderVersions: (loader: string) => Promise<string[]> };
    const list = await api.loaderVersions(id);
    if (list.length) {
      const set = new Set(list);
      loaderSets.set(id, set);
      return set;
    }
  } catch {
    return null;
  }
  return null;
}

async function applyLoaderVersions(id: Loader, initialLoad: boolean) {
  const seq = ++versionsSeq;
  loadingVersions.value = true;
  const set = await fetchLoaderSet(id);
  if (seq !== versionsSeq) return;

  const filtered = set ? allVersions.value.filter((v) => set.has(v)) : allVersions.value;
  versions.value = filtered.length ? filtered : allVersions.value;

  if (initialLoad && props.editing && mcVersion.value && !versions.value.includes(mcVersion.value)) {
    versions.value = [mcVersion.value, ...versions.value];
  } else if (!versions.value.includes(mcVersion.value)) {
    mcVersion.value = nearestVersion(mcVersion.value, versions.value);
  }
  loadingVersions.value = false;
}

const versionOptions = computed(() => versions.value.map((v) => ({ value: v, label: v })));
const initial = computed(() => name.value.trim()[0]?.toUpperCase() ?? "?");
const recJava = computed(() => (mcVersion.value ? recommendedJava(mcVersion.value) : null));

const ramCap = computed(() =>
  Math.min(65536, Math.max(2048, Math.floor((systemRam.value - 1024) / 256) * 256)),
);
const gb = (mb: number) => t("{n} ГБ", { n: +(mb / 1024).toFixed(2) });

function onVersion(v: string | number) {
  mcVersion.value = String(v);
}
function onJava(v: string | number) {
  javaVersion.value = Number(v);
  javaTouched.value = true;
}

const DESC_MAX_HEIGHT = 180;
function autosize() {
  const el = descEl.value;
  if (!el) return;
  el.style.height = "auto";
  const border = el.offsetHeight - el.clientHeight;
  const full = el.scrollHeight;
  el.style.height = `${Math.min(full, DESC_MAX_HEIGHT) + border}px`;
  el.style.overflowY = full > DESC_MAX_HEIGHT ? "auto" : "hidden";
}
watch(description, () => nextTick(autosize));

async function pickIcon(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    error.value = t("Выберите картинку (PNG, JPG или WEBP)");
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    error.value = t("Картинка больше 10 МБ, выберите поменьше");
    return;
  }
  try {
    const bmp = await createImageBitmap(file);
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");

    const side = Math.min(bmp.width, bmp.height);
    ctx.drawImage(
      bmp,
      (bmp.width - side) / 2,
      (bmp.height - side) / 2,
      side,
      side,
      0,
      0,
      size,
      size,
    );
    bmp.close();
    icon.value = canvas.toDataURL("image/webp", 0.9);
    error.value = "";
  } catch (err) {
    console.error(err);
    error.value = t("Не удалось прочитать картинку. Попробуйте PNG или JPG.");
  }
}

watch(mcVersion, (v) => {
  if (!v) return;
  if (!javaTouched.value) javaVersion.value = recommendedJava(v);
});

watch(loader, (id) => {
  applyLoaderVersions(id, false);
});

watch(ramMin, (v) => {
  if (v > ramMax.value) ramMax.value = v;
});
watch(ramMax, (v) => {
  if (v < ramMin.value) ramMin.value = v;
});

let pressedOnOverlay = false;
function onOverlayDown(e: MouseEvent) {
  pressedOnOverlay = e.target === e.currentTarget;
}
function onOverlayClick(e: MouseEvent) {

  if (pressedOnOverlay && e.target === e.currentTarget) emit("close");
  pressedOnOverlay = false;
}
function onKey(e: KeyboardEvent) {
  if (showImport.value || showShare.value) return;
  if (e.key === "Escape") emit("close");
}

onMounted(async () => {
  window.addEventListener("keydown", onKey);
  nextTick(autosize);

  try {
    systemRam.value = (await window.api.systemRam()) || 8192;
  } catch {

  }

  ramMax.value = Math.min(ramMax.value, ramCap.value);
  ramMin.value = Math.min(ramMin.value, ramMax.value);

  try {
    const list = await window.api.mcVersions();
    allVersions.value = list.length ? list : FALLBACK_VERSIONS;
  } catch {
    allVersions.value = FALLBACK_VERSIONS;
  }

  await applyLoaderVersions(loader.value, true);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

async function save() {
  error.value = "";
  const n = name.value.trim();
  if (n.length < 2) {
    error.value = t("Название: минимум 2 символа");
    return;
  }
  if (!mcVersion.value) {
    error.value = t("Выберите версию Minecraft");
    return;
  }

  const input: ModpackInput = {
    name: n,
    description: description.value.trim(),
    loader: loader.value,
    mc_version: mcVersion.value,
    java_version: javaVersion.value,
    ram_min: ramMin.value,
    ram_max: ramMax.value,
    icon: icon.value,
  };

  busy.value = true;
  try {
    const res = props.editing
      ? await window.api.updateModpack(props.editing.id, input)
      : await window.api.createModpack(props.profileId, input);
    if (!res.ok) {
      error.value = res.error;
      return;
    }
    emit("saved", res.modpack);
  } catch (e) {
    console.error(e);
    error.value = t("Не удалось сохранить сборку. Перезапустите лаунчер.");
  } finally {
    busy.value = false;
  }
}
async function exportMrpack() {
  if (!props.editing || exporting.value) return;
  error.value = "";
  exported.value = false;
  exporting.value = true;
  try {
    const api = window.api as unknown as {
      exportMrpack: (id: number) => Promise<
        { ok: true; canceled: boolean } | { ok: false; error: string }
      >;
    };
    const res = await api.exportMrpack(props.editing.id);
    if (!res.ok) {
      error.value = res.error;
    } else if (!res.canceled) {
      exported.value = true;
      setTimeout(() => {
        exported.value = false;
      }, 3000);
    }
  } catch (e) {
    console.error(e);
    error.value = t("Не удалось экспортировать сборку в .mrpack");
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="mp-overlay" @mousedown="onOverlayDown" @click="onOverlayClick">
    <form class="mp-window" @submit.prevent="save">
      <header class="mp-header">
        <div>
          <span class="mp-label">{{ editing ? t("РЕДАКТИРОВАНИЕ") : t("НОВАЯ СБОРКА") }}</span>
          <h2>{{ editing ? t("Настройки сборки") : t("Создать сборку") }}</h2>
        </div>
        <div class="mp-header-actions">
          <button v-if="!editing" type="button" class="mp-code-btn" @click="showImport = true">
            {{ t("Ввести код") }}
          </button>
          <button v-else type="button" class="mp-code-btn" @click="showShare = true">
            {{ t("Поделиться") }}
          </button>
          <button
            v-if="editing"
            type="button"
            class="mp-code-btn"
            :disabled="exporting"
            @click="exportMrpack"
          >
            {{ exporting ? t("Экспорт…") : exported ? t("Готово ✓") : t("В .mrpack") }}
          </button>
          <button type="button" class="mp-close" @click="emit('close')">×</button>
        </div>
      </header>

      <div class="mp-body">
        <div class="mp-top">
          <div class="mp-icon-col">
            <button
              type="button"
              class="mp-icon"
              :class="`loader-${loader}`"
              :title="t('Сменить логотип')"
              @click="fileEl?.click()"
            >
              <img v-if="icon" :src="icon" alt="" draggable="false" />
              <b v-else>{{ initial }}</b>
              <span class="mp-icon-hover">{{ t("Сменить") }}</span>
            </button>
            <button
              v-if="icon"
              type="button"
              class="mp-icon-remove"
              @click="icon = null"
            >
              {{ t("Убрать") }}
            </button>
            <input
              ref="fileEl"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              @change="pickIcon"
            />
          </div>

          <label class="mp-field mp-grow">
            <span>{{ t("Название") }}</span>
            <input
              v-model="name"
              maxlength="32"
              autocomplete="off"
              :placeholder="t('Например, Моя выживалка')"
            />
            <small class="mp-hint">{{ t("Нажмите на картинку слева, чтобы выбрать логотип.") }}</small>
          </label>
        </div>

        <label class="mp-field">
          <span>{{ t("Описание") }} <em>{{ t("необязательно") }}</em></span>
          <textarea
            ref="descEl"
            v-model="description"
            rows="2"
            maxlength="300"
            :placeholder="t('О чём эта сборка?')"
            @input="autosize"
          ></textarea>
          <small class="mp-counter">{{ description.length }} / 300</small>
        </label>

        <div class="mp-field">
          <span>{{ t("Ядро") }}</span>
          <div class="mp-seg">
            <button
              v-for="l in loaders"
              :key="l.id"
              type="button"
              :class="{ active: loader === l.id }"
              @click="loader = l.id"
            >
              {{ l.label }}<em v-if="l.badge">{{ l.badge }}</em>
            </button>
            <button type="button" disabled :title="t('Добавим позже')">
              LabyMod <em>{{ t("скоро") }}</em>
            </button>
          </div>
        </div>

        <div class="mp-row">
          <div class="mp-field">
            <span>{{ t("Версия Minecraft") }}</span>
            <LauncherSelect
              :model-value="mcVersion"
              :options="versionOptions"
              :disabled="loadingVersions"
              :placeholder="loadingVersions ? t('Загрузка списка...') : t('Выберите версию')"
              searchable
              @update:model-value="onVersion"
            />
          </div>

          <div class="mp-field">
            <span>{{ t("Версия Java") }}</span>
            <LauncherSelect
              :model-value="javaVersion"
              :options="javaOptions"
              :disabled="loader === 'rust'"
              @update:model-value="onJava"
            />
          </div>
        </div>
        <small v-if="recJava" class="mp-hint">
          {{ t("Для {mc} нужна Java {java}. Лаунчер сам найдёт или скачает нужную Java при запуске.", { mc: mcVersion, java: recJava }) }}
        </small>

        <div v-if="loader === 'rust'" class="mp-field">
          <small class="mp-warn">
            {{ t("Horizon — движок на Rust, только для Minecraft 26.3. Java-моды не работают, вход через Microsoft пока недоступен. Java 25 нужна один раз для подготовки файлов.") }}
          </small>
          <small class="mp-hint">
            {{ t("Движок Horizon создал Ludovic Marie (@ludovic111), лицензия MIT.") }}
            <a href="#" class="mp-link" @click.prevent="openHorizon">{{ t("Страница проекта") }}</a>
          </small>
        </div>

        <div v-else class="mp-field">
          <span>{{ t("Оперативная память") }}</span>
          <div class="mp-ram">
            <div class="mp-ram-row">
              <label>{{ t("Минимум") }}</label>
              <input
                v-model.number="ramMin"
                type="range"
                min="512"
                :max="ramCap"
                step="256"
              />
              <b>{{ gb(ramMin) }}</b>
            </div>
            <div class="mp-ram-row">
              <label>{{ t("Максимум") }}</label>
              <input
                v-model.number="ramMax"
                type="range"
                min="512"
                :max="ramCap"
                step="256"
              />
              <b>{{ gb(ramMax) }}</b>
            </div>
          </div>
          <small class="mp-hint">
            {{ t("В компьютере {ram}. Не ставьте максимум больше двух третей этой памяти, иначе система начнёт тормозить.", { ram: gb(systemRam) }) }}
          </small>
        </div>

        <p v-if="error" class="mp-error">{{ error }}</p>
      </div>

      <footer class="mp-footer">
        <button type="button" class="mp-cancel" @click="emit('close')">{{ t("ОТМЕНА") }}</button>
        <button class="mp-save" :disabled="busy">
          {{ busy ? t("Сохраняем…") : editing ? t("СОХРАНИТЬ") : t("СОЗДАТЬ СБОРКУ") }}
        </button>
      </footer>
    </form>
    <ImportCodeModal
      v-if="showImport"
      :profile-id="profileId"
      @close="showImport = false"
      @saved="emit('saved', $event)"
    />
    <ShareCodeModal
      v-if="showShare && editing"
      :pack-id="editing.id"
      :pack-name="editing.name"
      @close="showShare = false"
    />
  </div>
</template>

<style scoped>
.mp-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 4, 5, 0.75);
  backdrop-filter: blur(3px);
}
.mp-window {
  width: 580px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--bg, #1a1013), #fff 4%);
  color: #f4ece6;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 14px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.6);
}
.mp-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20px 24px 14px;
}
.mp-label { font-size: 11px; letter-spacing: 2px; color: var(--accent, #ff9d2e); font-weight: 700; }
.mp-header h2 { margin: 4px 0 0; font-size: 22px; }
.mp-close {
  width: 32px; height: 32px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; font-size: 22px; cursor: pointer;
}
.mp-close:hover { background: rgba(255, 255, 255, 0.1); }
.mp-header-actions { display: flex; align-items: center; gap: 8px; }
.mp-code-btn {
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--accent, #ff9d2e) 50%, transparent);
  background: transparent;
  color: var(--accent, #ff9d2e);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.mp-code-btn:hover { background: color-mix(in srgb, var(--accent, #ff9d2e) 12%, transparent); }
.mp-code-btn:disabled { opacity: 0.6; cursor: default; }

.mp-body {
  padding: 4px 24px 8px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.mp-field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; min-width: 0; }
.mp-field > span { font-weight: 600; }
.mp-field em { font-style: normal; font-weight: 400; opacity: 0.5; margin-left: 6px; }
.mp-grow { flex: 1; }
.mp-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

.mp-top { display: flex; gap: 16px; align-items: flex-start; }
.mp-icon-col { display: flex; flex-direction: column; align-items: center; gap: 6px; flex: none; }
.mp-icon {
  position: relative;
  width: 88px;
  height: 88px;
  padding: 0;
  border: 1px dashed rgba(255, 255, 255, 0.3);
  border-radius: 18px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent, #ff9d2e) 35%, #000), color-mix(in srgb, var(--bg, #1a1013), #000 30%));
  color: rgba(255, 255, 255, 0.9);
  font: inherit;
  cursor: pointer;
}
.mp-icon.loader-forge { background: linear-gradient(135deg, #8a4516, #2a1208); }
.mp-icon.loader-fabric { background: linear-gradient(135deg, #3d7a52, #10261a); }
.mp-icon.loader-neoforge { background: linear-gradient(135deg, #6b46a3, #1d1230); }
.mp-icon.loader-quilt { background: linear-gradient(135deg, #8b4fb8, #2a1038); }
.mp-icon.loader-rust { background: linear-gradient(135deg, #b7410e, #2a0f06); }
.mp-icon:hover { border-color: var(--accent, #ff9d2e); }
.mp-icon img { width: 100%; height: 100%; object-fit: cover; user-select: none; }
.mp-icon b { font-size: 40px; font-weight: 800; }
.mp-icon-hover {
  position: absolute;
  inset: auto 0 0 0;
  padding: 4px 0;
  background: rgba(8, 4, 5, 0.7);
  font-size: 11px;
  font-weight: 700;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.mp-icon:hover .mp-icon-hover { opacity: 1; }
.mp-icon-remove {
  padding: 2px 6px;
  border: 0;
  background: transparent;
  color: #ff6b5e;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.mp-icon-remove:hover { text-decoration: underline; }

input:not([type]), input[type="text"], textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--bg);
  color: inherit;
  font: inherit;
  font-size: 14px;
  outline: none;
}

textarea {
  resize: none;
  min-height: 62px;
  line-height: 1.4;
  overflow-y: hidden;
  overflow-wrap: anywhere;
}
input:focus, textarea:focus { border-color: var(--accent, #ff9d2e); }

.mp-counter { align-self: flex-end; opacity: 0.5; font-size: 11px; }

.mp-seg { display: flex; flex-wrap: wrap; gap: 6px; }
.mp-seg button {
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mp-seg button:hover:not(:disabled):not(.active) { background: rgba(255, 255, 255, 0.06); }
.mp-seg button.active {
  background: var(--accent, #ff9d2e); color: var(--accent-ink, #1a0f05); border-color: var(--accent, #ff9d2e); font-weight: 700;
}
.mp-seg button:disabled { opacity: 0.4; cursor: not-allowed; }
.mp-seg button em { font-size: 10px; margin-left: 4px; opacity: 0.8; }

.mp-ram { display: flex; flex-direction: column; gap: 10px; }
.mp-ram-row { display: grid; grid-template-columns: 72px 1fr 64px; align-items: center; gap: 10px; }
.mp-ram-row label { opacity: 0.7; }
.mp-ram-row b { text-align: right; color: var(--accent, #ff9d2e); }
.mp-ram-row input[type="range"] { accent-color: var(--accent, #ff9d2e); width: 100%; }

.mp-hint { opacity: 0.55; font-size: 12px; line-height: 1.4; }
.mp-warn { color: #ffc46b; font-size: 12px; line-height: 1.4; }
.mp-link { color: var(--accent, #ff9d2e); text-decoration: underline; }
.mp-error { margin: 0; color: #ff6b5e; font-size: 13px; }

.mp-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 24px 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.mp-cancel {
  padding: 11px 18px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent; color: inherit; cursor: pointer; font: inherit; font-size: 13px;
}
.mp-cancel:hover { background: rgba(255, 255, 255, 0.06); }
.mp-save {
  padding: 11px 22px; border: 0; border-radius: 8px; background: var(--accent, #ff9d2e);
  color: var(--accent-ink, #1a0f05); font: inherit; font-size: 13px; font-weight: 800; cursor: pointer;
}
.mp-save:disabled { opacity: 0.6; cursor: default; }

.mp-body::-webkit-scrollbar,
textarea::-webkit-scrollbar { width: 8px; }
.mp-body::-webkit-scrollbar-track,
textarea::-webkit-scrollbar-track { background: transparent; margin: 4px 0; }
.mp-body::-webkit-scrollbar-thumb,
textarea::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--accent, #ff9d2e) 40%, transparent);
  border-radius: 8px;
}
.mp-body::-webkit-scrollbar-thumb:hover,
textarea::-webkit-scrollbar-thumb:hover { background: var(--accent, #ff9d2e); }
</style>