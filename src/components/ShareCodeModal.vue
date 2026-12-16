<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { publishPack } from "../lib/shareCodes";
import { t } from "../lib/i18n";

const props = defineProps<{ packId: number; packName: string }>();
const emit = defineEmits<{ (e: "close"): void }>();

const code = ref("");
const skipped = ref<string[]>([]);
const busy = ref(true);
const error = ref("");
const copied = ref(false);
let copyTimer = 0;

const skippedNote = computed(() =>
  t("Не вошли в код ({n}): {list}. Это файлы, добавленные вручную, их нет на Modrinth и CurseForge.", {
    n: skipped.value.length,
    list: skipped.value.slice(0, 5).join(", ") + (skipped.value.length > 5 ? "..." : ""),
  }),
);

async function publish() {
  busy.value = true;
  error.value = "";
  try {
    const res = await publishPack(props.packId);
    code.value = res.code;
    skipped.value = res.skipped;
  } catch (e) {
    error.value = e instanceof Error ? t(e.message) : t("Не удалось опубликовать сборку");
  } finally {
    busy.value = false;
  }
}

async function copy() {
  if (!code.value) return;
  try {
    await navigator.clipboard.writeText(code.value);
    copied.value = true;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copied.value = false), 1800);
  } catch {
    error.value = t("Не удалось скопировать, выделите код вручную");
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") emit("close");
}

let pressedOnOverlay = false;
function onOverlayDown(e: MouseEvent) {
  pressedOnOverlay = e.target === e.currentTarget;
}
function onOverlayClick(e: MouseEvent) {
  if (pressedOnOverlay && e.target === e.currentTarget) emit("close");
  pressedOnOverlay = false;
}

onMounted(() => {
  window.addEventListener("keydown", onKey);
  publish();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  window.clearTimeout(copyTimer);
});
</script>

<template>
  <Teleport to="body">
    <div class="sc-overlay" @mousedown="onOverlayDown" @click="onOverlayClick">
      <div class="sc-window">
        <header class="sc-header">
          <div>
            <span class="sc-label">{{ t("КОД СБОРКИ") }}</span>
            <h2>{{ packName }}</h2>
          </div>
          <button type="button" class="sc-close" @click="emit('close')">×</button>
        </header>

        <div class="sc-body">
          <p v-if="busy" class="sc-hint">{{ t("Загружаю сборку на сервер...") }}</p>

          <template v-else-if="code">
            <div class="sc-code">{{ code }}</div>
            <p class="sc-hint">{{ t("Отправьте этот код другу. В окне создания сборки он нажмёт «Ввести код» и получит такую же сборку: иконку, описание, моды, ресурспаки, шейдеры и карты.") }}</p>
            <p v-if="skipped.length" class="sc-warn">{{ skippedNote }}</p>
          </template>

          <p v-if="error" class="sc-error">{{ error }}</p>
        </div>

        <footer class="sc-footer">
          <button type="button" class="sc-ghost" :disabled="busy" @click="publish">{{ t("ОБНОВИТЬ") }}</button>
          <button type="button" class="sc-main" :disabled="busy || !code" @click="copy">
            {{ copied ? t("СКОПИРОВАНО") : t("КОПИРОВАТЬ КОД") }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sc-overlay {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--bg-deep, #080405) 75%, transparent);
  backdrop-filter: blur(3px);
}
.sc-window {
  width: 460px;
  max-width: calc(100vw - 32px);
  background: var(--panel, #1a1013);
  color: #f4ece6;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.1));
  border-radius: 14px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.6);
}
.sc-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20px 24px 8px;
}
.sc-label { font-size: 11px; letter-spacing: 2px; color: var(--accent); font-weight: 700; }
.sc-header h2 { margin: 4px 0 0; font-size: 20px; overflow-wrap: anywhere; }
.sc-close {
  width: 32px; height: 32px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; font-size: 22px; cursor: pointer;
}
.sc-close:hover { background: rgba(255, 255, 255, 0.1); }
.sc-body { padding: 8px 24px 12px; display: flex; flex-direction: column; gap: 12px; }
.sc-code {
  padding: 18px 12px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, var(--accent) 60%, transparent);
  background: var(--bg);
  color: var(--accent);
  text-align: center;
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 6px;
  user-select: all;
  font-family: Consolas, "Courier New", monospace;
}
.sc-hint { margin: 0; opacity: 0.65; font-size: 13px; line-height: 1.45; }
.sc-warn { margin: 0; color: var(--ac-up3, #ffc46b); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.sc-error { margin: 0; color: #ff6b5e; font-size: 13px; }
.sc-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 24px 20px;
  border-top: 1px solid var(--line, rgba(255, 255, 255, 0.08));
}
.sc-ghost {
  padding: 11px 18px; border-radius: 8px; border: 1px solid var(--line, rgba(255, 255, 255, 0.18));
  background: transparent; color: inherit; cursor: pointer; font: inherit; font-size: 13px;
}
.sc-ghost:hover:not(:disabled) { background: rgba(255, 255, 255, 0.06); }
.sc-main {
  padding: 11px 22px; border: 0; border-radius: 8px; background: var(--accent);
  color: var(--accent-ink, #1a0f05); font: inherit; font-size: 13px; font-weight: 800; cursor: pointer;
}
.sc-ghost:disabled, .sc-main:disabled { opacity: 0.5; cursor: default; }
</style>