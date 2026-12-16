<script setup lang="ts">
import { t } from "../lib/i18n";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

type Option = { value: string | number; label: string };

const props = defineProps<{
  modelValue: string | number;
  options: Option[];
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
}>();
const emit = defineEmits<{
  (e: "update:modelValue", value: string | number): void;
  (e: "change", value: string | number): void;
}>();

const open = ref(false);
const query = ref("");
const root = ref<HTMLElement | null>(null);
const button = ref<HTMLElement | null>(null);
const listEl = ref<HTMLElement | null>(null);
const searchEl = ref<HTMLInputElement | null>(null);
const panelStyle = ref<Record<string, string>>({});

const selectedLabel = computed(
  () => props.options.find((o) => o.value === props.modelValue)?.label ?? "",
);
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? props.options.filter((o) => o.label.toLowerCase().includes(q)) : props.options;
});

function placePanel() {
  const rect = button.value?.getBoundingClientRect();
  if (!rect) return;
  const below = window.innerHeight - rect.bottom - 12;
  const above = rect.top - 12;
  const openUp = below < 220 && above > below;
  const maxHeight = Math.max(160, Math.min(320, openUp ? above : below));
  panelStyle.value = {
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    maxHeight: `${maxHeight}px`,
    ...(openUp
      ? { bottom: `${window.innerHeight - rect.top + 6}px` }
      : { top: `${rect.bottom + 6}px` }),
  };
}

function toggle() {
  if (props.disabled) return;
  open.value = !open.value;
}

function pick(o: Option) {
  emit("update:modelValue", o.value);
  emit("change", o.value);
  open.value = false;
}

function pickFirst() {
  if (filtered.value.length) pick(filtered.value[0]);
}

watch(open, async (isOpen) => {
  if (!isOpen) return;
  query.value = "";
  placePanel();
  await nextTick();
  searchEl.value?.focus();
  const list = listEl.value;
  const active = list?.querySelector<HTMLElement>(".ls-item.active");
  if (list && active) {
    list.scrollTop = active.offsetTop - list.clientHeight / 2 + active.clientHeight / 2;
  }
});

function onOutside(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) {
    open.value = false;
  }
}
function onScrollOrResize(e: Event) {
  if (!open.value) return;
  if (e.target instanceof Node && root.value?.contains(e.target)) return;
  open.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && open.value) {
    open.value = false;
    e.stopPropagation();
  }
}

onMounted(() => {
  document.addEventListener("mousedown", onOutside);
  window.addEventListener("scroll", onScrollOrResize, true);
  window.addEventListener("resize", onScrollOrResize);
});
onBeforeUnmount(() => {
  document.removeEventListener("mousedown", onOutside);
  window.removeEventListener("scroll", onScrollOrResize, true);
  window.removeEventListener("resize", onScrollOrResize);
});
</script>

<template>
  <div ref="root" class="ls" :class="{ open, disabled }" @keydown="onKey">
    <button
      ref="button"
      type="button"
      class="ls-button"
      :disabled="disabled"
      @click="toggle"
    >
      <span class="ls-value" :class="{ placeholder: !selectedLabel }">
        {{ selectedLabel || placeholder || t("Выберите") }}
      </span>
      <svg class="ls-arrow" viewBox="0 0 12 8" width="12" height="8" aria-hidden="true">
        <path d="M1 1.5 6 6.5 11 1.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>

    <div v-if="open" class="ls-panel" :style="panelStyle">
      <input
        v-if="searchable"
        ref="searchEl"
        v-model="query"
        class="ls-search"
        :placeholder="t('Поиск...')"
        autocomplete="off"
        @keydown.enter.prevent="pickFirst"
      />
      <div ref="listEl" class="ls-list">
        <button
          v-for="o in filtered"
          :key="o.value"
          type="button"
          class="ls-item"
          :class="{ active: o.value === modelValue }"
          @click="pick(o)"
        >
          {{ o.label }}
        </button>
        <div v-if="!filtered.length" class="ls-empty">{{ t("Ничего не найдено") }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ls { position: relative; }
.ls-button {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--bg);
  color: #f4ece6;
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.ls-button:hover:not(:disabled) { border-color: color-mix(in srgb, var(--accent, #ff9d2e) 50%, transparent); }
.ls.open .ls-button { border-color: var(--accent, #ff9d2e); }
.ls-button:disabled { opacity: 0.6; cursor: default; }
.ls-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ls-value.placeholder { opacity: 0.5; }
.ls-arrow { flex: none; color: var(--accent, #ff9d2e); transition: transform 0.15s ease; }
.ls.open .ls-arrow { transform: rotate(180deg); }

.ls-panel {
  position: fixed;
  z-index: 100;
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--bg, #1a1013), #fff 4%);
  border: 1px solid color-mix(in srgb, var(--accent, #ff9d2e) 55%, transparent);
  border-radius: 10px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.65);
  overflow: hidden;
}
.ls-search {
  flex: none;
  margin: 8px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--bg);
  color: #f4ece6;
  font: inherit;
  font-size: 13px;
  outline: none;
}
.ls-search:focus { border-color: var(--accent, #ff9d2e); }

.ls-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
}
.ls-item {
  display: block;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #f4ece6;
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.ls-item:hover { background: color-mix(in srgb, var(--accent, #ff9d2e) 14%, transparent); }
.ls-item.active { background: var(--accent, #ff9d2e); color: var(--accent-ink, #1a0f05); font-weight: 700; }
.ls-empty { padding: 14px 10px; font-size: 13px; opacity: 0.55; text-align: center; }

/* стилизованный скроллбар */
.ls-list::-webkit-scrollbar { width: 8px; }
.ls-list::-webkit-scrollbar-track { background: transparent; margin: 4px 0; }
.ls-list::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--accent, #ff9d2e) 40%, transparent);
  border-radius: 8px;
}
.ls-list::-webkit-scrollbar-thumb:hover { background: var(--accent, #ff9d2e); }
</style>