<script setup lang="ts">
import { t } from "../lib/i18n";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { AlertTriangle, Trash2 } from "@lucide/vue";

const props = withDefaults(
  defineProps<{
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
  }>(),
  { danger: false },
);

const emit = defineEmits<{
  (e: "confirm"): void;
  (e: "cancel"): void;
}>();

const closing = ref(false);
// сначала играем анимацию закрытия, потом сообщаем родителю
function close(kind: "confirm" | "cancel") {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit(kind), 160);
}

const cancelBtn = ref<HTMLButtonElement | null>(null);
const confirmBtn = ref<HTMLButtonElement | null>(null);

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close("cancel");
  } else if (e.key === "Tab") {

    const order = [cancelBtn.value, confirmBtn.value].filter(Boolean) as HTMLElement[];
    const i = order.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    order[(i + (e.shiftKey ? order.length - 1 : 1)) % order.length]?.focus();
  }
}

onMounted(async () => {
  window.addEventListener("keydown", onKey, true);
  await nextTick();

  (props.danger ? cancelBtn.value : confirmBtn.value)?.focus();
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <Teleport to="body">
    <div class="cd-backdrop" :class="{ closing }" @mousedown.self="close('cancel')">
      <div class="cd-box" :class="{ danger }" role="alertdialog" aria-modal="true" :aria-label="title">
        <div class="cd-head">
          <span class="cd-icon"><component :is="danger ? Trash2 : AlertTriangle" :size="20" /></span>
          <h2>{{ title }}</h2>
        </div>
        <p class="cd-text">{{ message }}</p>
        <div class="cd-actions">
          <button ref="cancelBtn" type="button" class="cd-btn" @click="close('cancel')">
            {{ cancelText ?? t("Отмена") }}
          </button>
          <button ref="confirmBtn" type="button" class="cd-btn main" @click="close('confirm')">
            {{ confirmText ?? t("Подтвердить") }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg-deep, #050706) 72%, transparent);
  backdrop-filter: blur(3px);
  animation: cd-fade 0.2s var(--ease-out);
}
.cd-box {
  width: min(440px, 100%);
  padding: 22px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #4a5550);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: cd-pop 0.3s var(--ease-spring);
}
.cd-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.cd-icon {
  flex: none;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border: 1px solid var(--bg-deep);
}
.cd-box.danger .cd-icon {
  color: #fff;
  background: #a5352e;
}
.cd-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  line-height: 1.25;
}
.cd-text {
  margin: 0 0 20px;
  font-size: 15px;
  line-height: 1.5;
  color: #b3bdb3;
  overflow-wrap: anywhere;
  white-space: pre-line;
}
.cd-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
.cd-btn {
  min-width: 110px;
  height: 40px;
  padding: 0 18px;
  font-size: 14px;
  font-weight: 600;
  color: #edf2e7;
  background: transparent;
  border: 1px solid var(--line, #4a5550);
  box-shadow: 3px 3px 0 var(--bg-deep, #1f2824);
  cursor: pointer;
}
.cd-btn:hover {
  background: color-mix(in srgb, var(--panel, #1a221f) 88%, #fff);
}
.cd-btn.main {
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border-color: var(--bg-deep);
  box-shadow: 3px 3px 0 var(--ac-dn4, #8d431e);
}
.cd-box.danger .cd-btn.main {
  color: #fff;
  background: #a5352e;
  box-shadow: 3px 3px 0 #5e1f1b;
}
.cd-btn.main:hover {
  filter: brightness(1.1);
}
.cd-btn {
  transition: background 0.15s, filter 0.15s, transform 0.1s, box-shadow 0.1s;
}
.cd-btn:active {
  transform: translate(2px, 2px);
  box-shadow: 1px 1px 0 var(--bg-deep, #1f2824);
}
.cd-btn.main:active {
  box-shadow: 1px 1px 0 var(--ac-dn4, #8d431e);
}
.cd-box.danger .cd-btn.main:active {
  box-shadow: 1px 1px 0 #5e1f1b;
}
.cd-backdrop.closing {
  animation: cd-fade-out 0.16s ease-in forwards;
  pointer-events: none;
}
.cd-backdrop.closing .cd-box {
  animation: cd-pop-out 0.16s ease-in forwards;
}
@keyframes cd-fade-out {
  to { opacity: 0; }
}
@keyframes cd-pop-out {
  to { opacity: 0; transform: translateY(10px) scale(0.97); }
}
@keyframes cd-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes cd-pop {
  from { opacity: 0; transform: translateY(16px) scale(0.95); }
  to { opacity: 1; transform: none; }
}
</style>