<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  fetchSharedBuild,
  formatCodeInput,
  isValidCode,
  shareApi,
  type ShareImportResult,
  type ShareManifest,
  type ShareProgress,
} from "../lib/shareCodes";
import { t, tp } from "../lib/i18n";

const props = defineProps<{ profileId: number }>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "saved", modpack: Modpack): void;
}>();

const code = ref("");
const manifest = ref<ShareManifest | null>(null);
const finding = ref(false);
const importing = ref(false);
const error = ref("");
const progress = ref<ShareProgress | null>(null);
const result = ref<ShareImportResult | null>(null);
const failedKey = "Сборка создана, но {n} файл скачать не удалось:|Сборка создана, но {n} файла скачать не удалось:|Сборка создана, но {n} файлов скачать не удалось:";

const loaderNames: Record<string, string> = {
  forge: "Forge",
  fabric: "Fabric",
  neoforge: "NeoForge",
  quilt: "Quilt",
};

const counts = computed(() => {
  const items = manifest.value?.items ?? [];
  const n = (type: string) => items.filter((i) => i.type === type).length;
  return [
    { label: t("Моды"), value: n("mod") },
    { label: t("Ресурспаки"), value: n("resourcepack") },
    { label: t("Шейдеры"), value: n("shader") },
    { label: t("Карты"), value: n("map") },
  ].filter((c) => c.value > 0);
});

const percent = computed(() => {
  const p = progress.value;
  if (!p || !p.total) return 0;
  return Math.round((p.done / p.total) * 100);
});

function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  code.value = formatCodeInput(el.value);
  el.value = code.value;
  manifest.value = null;
  error.value = "";
}

async function find() {
  if (finding.value || importing.value) return;
  error.value = "";
  if (!isValidCode(code.value)) {
    error.value = t("Код выглядит так: XXXX-XXXX");
    return;
  }
  finding.value = true;
  try {
    manifest.value = await fetchSharedBuild(code.value);
  } catch (e) {
    manifest.value = null;
    error.value = e instanceof Error ? t(e.message) : t("Не удалось найти сборку");
  } finally {
    finding.value = false;
  }
}

async function create() {
  if (!manifest.value || importing.value) return;
  importing.value = true;
  error.value = "";
  progress.value = { message: t("Создаю сборку..."), done: 0, total: manifest.value.items.length };
  try {
    const res = await shareApi().shareImport(props.profileId, manifest.value);
    if (!res.ok) {
      error.value = t(res.error);
      return;
    }
    if (res.data.failed.length) {
      result.value = res.data;
      return;
    }
    emit("saved", res.data.modpack);
  } catch (e) {
    console.error(e);
    error.value = t("Не удалось создать сборку. Перезапустите лаунчер.");
  } finally {
    importing.value = false;
  }
}

function finish() {
  if (result.value) emit("saved", result.value.modpack);
}

let offProgress: (() => void) | null = null;

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || importing.value) return;
  if (result.value) finish();
  else emit("close");
}

let pressedOnOverlay = false;
function onOverlayDown(e: MouseEvent) {
  pressedOnOverlay = e.target === e.currentTarget;
}
function onOverlayClick(e: MouseEvent) {
  if (pressedOnOverlay && e.target === e.currentTarget && !importing.value && !result.value) {
    emit("close");
  }
  pressedOnOverlay = false;
}

onMounted(() => {
  window.addEventListener("keydown", onKey);
  offProgress = shareApi().onShareProgress((p) => (progress.value = p));
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  offProgress?.();
});
</script>

<template>
  <Teleport to="body">
    <div class="ic-overlay" @mousedown="onOverlayDown" @click="onOverlayClick">
      <div class="ic-window">
        <header class="ic-header">
          <div>
            <span class="ic-label">{{ t("СБОРКА ПО КОДУ") }}</span>
            <h2>{{ t("Ввести код сборки") }}</h2>
          </div>
          <button type="button" class="ic-close" :disabled="importing" @click="result ? finish() : emit('close')">
            ×
          </button>
        </header>

        <div class="ic-body">
          <template v-if="!result">
            <div class="ic-find">
              <input
                :value="code"
                :disabled="importing"
                placeholder="XXXX-XXXX"
                maxlength="9"
                autocomplete="off"
                spellcheck="false"
                @input="onInput"
                @keydown.enter.prevent="find"
              />
              <button type="button" class="ic-ghost" :disabled="finding || importing" @click="find">
                {{ finding ? t("Ищу...") : t("НАЙТИ") }}
              </button>
            </div>

            <div v-if="manifest" class="ic-card">
              <div class="ic-icon">
                <img v-if="manifest.icon" :src="manifest.icon" alt="" draggable="false" />
                <b v-else>{{ manifest.name.trim()[0]?.toUpperCase() ?? "?" }}</b>
              </div>
              <div class="ic-info">
                <h3>{{ manifest.name }}</h3>
                <p v-if="manifest.description">{{ manifest.description }}</p>
                <div class="ic-chips">
                  <span>Minecraft {{ manifest.mc }}</span>
                  <span>{{ loaderNames[manifest.loader] ?? manifest.loader }}</span>
                  <span v-for="c in counts" :key="c.label">{{ c.label }}: {{ c.value }}</span>
                </div>
              </div>
            </div>

            <div v-if="importing && progress" class="ic-progress">
              <div class="ic-bar"><i :style="{ width: percent + '%' }"></i></div>
              <small>{{ t(progress.message) }}</small>
            </div>
          </template>

          <template v-else>
            <p class="ic-warn">{{ tp(failedKey, result.failed.length) }}</p>
            <ul class="ic-failed">
              <li v-for="f in result.failed" :key="f.name + f.error">
                <b>{{ f.name }}</b>
                <span>{{ t(f.error) }}</span>
              </li>
            </ul>
          </template>

          <p v-if="error" class="ic-error">{{ error }}</p>
        </div>

        <footer class="ic-footer">
          <template v-if="!result">
            <button type="button" class="ic-ghost" :disabled="importing" @click="emit('close')">{{ t("ОТМЕНА") }}</button>
            <button type="button" class="ic-main" :disabled="!manifest || importing" @click="create">
              {{ importing ? t("Создаём...") : t("СОЗДАТЬ СБОРКУ") }}
            </button>
          </template>
          <button v-else type="button" class="ic-main" @click="finish">{{ t("ГОТОВО") }}</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ic-overlay {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--bg-deep, #080405) 75%, transparent);
  backdrop-filter: blur(3px);
}
.ic-window {
  width: 520px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  background: var(--panel, #1a1013);
  color: #f4ece6;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.1));
  border-radius: 14px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.6);
}
.ic-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20px 24px 8px;
}
.ic-label { font-size: 11px; letter-spacing: 2px; color: var(--accent); font-weight: 700; }
.ic-header h2 { margin: 4px 0 0; font-size: 20px; }
.ic-close {
  width: 32px; height: 32px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; font-size: 22px; cursor: pointer;
}
.ic-close:hover:not(:disabled) { background: rgba(255, 255, 255, 0.1); }
.ic-close:disabled { opacity: 0.4; cursor: default; }
.ic-body { padding: 8px 24px 12px; display: flex; flex-direction: column; gap: 14px; overflow-y: auto; }
.ic-find { display: flex; gap: 10px; }
.ic-find input {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.14));
  background: var(--bg);
  color: var(--accent);
  font-size: 22px;
  font-weight: 800;
  letter-spacing: 4px;
  text-align: center;
  outline: none;
  font-family: Consolas, "Courier New", monospace;
}
.ic-find input::placeholder { color: rgba(255, 255, 255, 0.2); }
.ic-find input:focus { border-color: var(--accent); }
.ic-card {
  display: flex;
  gap: 14px;
  padding: 14px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--line, rgba(255, 255, 255, 0.08));
}
.ic-icon {
  flex: none;
  width: 72px;
  height: 72px;
  border-radius: 16px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--ac-dn5, #5a3a22), var(--bg-deep, #1b1010));
}
.ic-icon img { width: 100%; height: 100%; object-fit: cover; }
.ic-icon b { font-size: 32px; font-weight: 800; }
.ic-info { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.ic-info h3 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
.ic-info p { margin: 0; font-size: 13px; opacity: 0.65; line-height: 1.4; overflow-wrap: anywhere; }
.ic-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ic-chips span {
  padding: 3px 9px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--ac-up3, #ffb866);
  font-size: 12px;
}
.ic-progress { display: flex; flex-direction: column; gap: 6px; }
.ic-bar { height: 6px; border-radius: 6px; background: rgba(255, 255, 255, 0.1); overflow: hidden; }
.ic-bar i { display: block; height: 100%; background: var(--accent); transition: width 0.2s ease; }
.ic-progress small { opacity: 0.65; font-size: 12px; }
.ic-warn { margin: 0; color: var(--ac-up3, #ffc46b); font-size: 13px; }
.ic-failed { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.ic-failed li { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.ic-failed span { opacity: 0.6; overflow-wrap: anywhere; }
.ic-error { margin: 0; color: #ff6b5e; font-size: 13px; }
.ic-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 24px 20px;
  border-top: 1px solid var(--line, rgba(255, 255, 255, 0.08));
}
.ic-ghost {
  padding: 11px 18px; border-radius: 8px; border: 1px solid var(--line, rgba(255, 255, 255, 0.18));
  background: transparent; color: inherit; cursor: pointer; font: inherit; font-size: 13px;
}
.ic-ghost:hover:not(:disabled) { background: rgba(255, 255, 255, 0.06); }
.ic-main {
  padding: 11px 22px; border: 0; border-radius: 8px; background: var(--accent);
  color: var(--accent-ink, #1a0f05); font: inherit; font-size: 13px; font-weight: 800; cursor: pointer;
}
.ic-ghost:disabled, .ic-main:disabled { opacity: 0.5; cursor: default; }
</style>