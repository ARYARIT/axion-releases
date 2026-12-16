<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { RefreshCw } from "@lucide/vue";
import { t } from "../lib/i18n";
import PixelOfflineIcon from "./PixelOfflineIcon.vue";

const RETRY_MS = 5000;
const PROBES = ["https://api.modrinth.com/", "https://www.gstatic.com/generate_204"];

const visible = ref(false);
const checking = ref(false);
const failed = ref(false);
const dismissed = ref(false);
const cycle = ref(0);

let showTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setInterval> | null = null;

async function probe() {
  const results = await Promise.all(
    PROBES.map((url) =>
      fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(6000) })
        .then(() => true)
        .catch(() => false),
    ),
  );
  return results.some(Boolean);
}

function stopTimers() {
  if (showTimer) clearTimeout(showTimer);
  if (retryTimer) clearInterval(retryTimer);
  showTimer = null;
  retryTimer = null;
}

function goOnline() {
  stopTimers();
  visible.value = false;
  dismissed.value = false;
  failed.value = false;
  checking.value = false;
}

function startRetry() {
  if (retryTimer) return;
  cycle.value++;
  retryTimer = setInterval(async () => {
    if (checking.value || !visible.value) return;
    if (navigator.onLine || (await probe())) goOnline();
    else cycle.value++;
  }, RETRY_MS);
}

function onOffline() {
  if (dismissed.value || showTimer) return;
  showTimer = setTimeout(() => {
    showTimer = null;
    if (navigator.onLine || dismissed.value) return;
    visible.value = true;
    startRetry();
  }, 1200);
}

async function reconnect() {
  if (checking.value) return;
  checking.value = true;
  failed.value = false;
  const [ok] = await Promise.all([
    navigator.onLine ? Promise.resolve(true) : probe(),
    new Promise((resolve) => setTimeout(resolve, 800)),
  ]);
  checking.value = false;
  if (ok) goOnline();
  else {
    failed.value = true;
    cycle.value++;
  }
}

function dismiss() {
  dismissed.value = true;
  visible.value = false;
  stopTimers();
}

onMounted(() => {
  window.addEventListener("offline", onOffline);
  window.addEventListener("online", goOnline);
  if (!navigator.onLine) onOffline();
});

onBeforeUnmount(() => {
  window.removeEventListener("offline", onOffline);
  window.removeEventListener("online", goOnline);
  stopTimers();
});
</script>

<template>
  <Transition name="off-fade">
    <div
      v-if="visible"
      class="off-overlay"
      role="alertdialog"
      aria-live="assertive"
      aria-labelledby="off-title"
    >
      <div class="off-card">
        <i class="off-corner tl" aria-hidden="true"></i>
        <i class="off-corner tr" aria-hidden="true"></i>
        <i class="off-corner bl" aria-hidden="true"></i>
        <i class="off-corner br" aria-hidden="true"></i>

        <div class="off-head">
          <span class="off-overline">{{ t("AXION / СЕТЬ") }}</span>
          <span class="off-chip"><i></i>{{ t("НЕТ СВЯЗИ") }}</span>
        </div>

        <div class="off-plate">
          <PixelOfflineIcon :size="140" :searching="checking" />
        </div>

        <h2 id="off-title" class="off-title">{{ t("Кажется, вы отключены от сети") }}</h2>
        <p class="off-text">
          {{
            failed
              ? t("Всё ещё нет связи. Проверьте кабель или Wi-Fi и попробуйте снова.")
              : t("Проверьте подключение к интернету. Лаунчер сам попробует подключиться снова.")
          }}
        </p>

        <div class="off-meter" :class="{ busy: checking }" aria-hidden="true">
          <i v-for="n in 10" :key="`${cycle}-${n}`" :style="{ '--i': n - 1 }"></i>
        </div>

        <div class="off-actions">
          <button type="button" class="off-btn" :disabled="checking" @click="reconnect">
            <RefreshCw :size="15" :stroke-width="2.6" :class="{ spin: checking }" />
            {{ checking ? t("Проверяю…") : t("Переподключиться") }}
          </button>
          <button type="button" class="off-skip" @click="dismiss">
            {{ t("Продолжить без сети") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.off-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background:
    radial-gradient(ellipse 60% 50% at 50% 42%, color-mix(in srgb, var(--accent, #ff9d2e) 10%, transparent), transparent 70%),
    repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.025) 0 1px, transparent 1px 4px),
    color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 90%, transparent);
  backdrop-filter: blur(5px);
}

.off-card {
  position: relative;
  width: min(470px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 26px 30px 24px;
  text-align: center;
  color: var(--text, #edf2e7);
  background: linear-gradient(180deg, color-mix(in srgb, var(--panel, #111614), #fff 3%) 0%, var(--panel, #0f1513) 100%);
  border: 2px solid var(--line, #343f38);
  box-shadow:
    0 0 0 2px var(--bg-deep, #0b0f0e),
    10px 10px 0 2px rgba(0, 0, 0, 0.6),
    0 0 70px color-mix(in srgb, var(--accent, #ff9d2e) 9%, transparent);
}

.off-card::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent, #ef762d), #000 45%), var(--accent, #ff9d2e) 50%, color-mix(in srgb, var(--accent, #ef762d), #000 45%));
  box-shadow: 0 0 14px color-mix(in srgb, var(--accent, #ff9d2e) 50%, transparent);
}

.off-corner {
  position: absolute;
  width: 8px;
  height: 8px;
  background: var(--accent, #ff9d2e);
  border: 2px solid var(--bg-deep, #0b0f0e);
}
.off-corner.tl { top: -6px; left: -6px; }
.off-corner.tr { top: -6px; right: -6px; }
.off-corner.bl { bottom: -6px; left: -6px; }
.off-corner.br { bottom: -6px; right: -6px; }

.off-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 6px;
}

.off-overline {
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--accent, #ff9d2e);
}

.off-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 8px;
  letter-spacing: 0.08em;
  color: #ff8d84;
  background: rgba(255, 90, 77, 0.08);
  border: 1px solid rgba(255, 90, 77, 0.45);
}

.off-chip i {
  width: 6px;
  height: 6px;
  background: #ff5a4d;
  animation: off-dot 1.2s steps(1, end) infinite;
}

.off-plate {
  width: 100%;
  display: grid;
  place-items: center;
  padding: 24px 0;
  background:
    radial-gradient(circle at 50% 55%, color-mix(in srgb, var(--accent, #ff9d2e) 15%, transparent), transparent 62%),
    var(--bg-deep, #0b0f0e);
  border: 2px solid var(--line, #343f38);
  box-shadow:
    inset 0 0 0 2px rgba(0, 0, 0, 0.35),
    inset 0 -18px 30px rgba(0, 0, 0, 0.35);
}

.off-title {
  margin: 0;
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 13px;
  line-height: 1.75;
  font-weight: 400;
  letter-spacing: 0.02em;
  text-shadow: 2px 2px 0 #000;
}

.off-text {
  margin: 0;
  max-width: 360px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted, #8a968c);
}

.off-meter {
  display: flex;
  gap: 3px;
}

.off-meter i {
  width: 22px;
  height: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid #000;
  animation: off-seg 0.2s steps(2, end) forwards;
  animation-delay: calc(var(--i) * 0.5s);
}

.off-meter.busy i {
  animation: off-busy 0.9s steps(1, end) infinite;
  animation-delay: calc(var(--i) * 0.08s);
}

.off-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}

.off-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  height: 46px;
  padding: 0 24px;
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 10px;
  color: var(--accent-ink, #1b130e);
  background: var(--accent, #ff9d2e);
  border: 1px solid var(--bg-deep, #0b0f0e);
  box-shadow: 4px 4px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  cursor: pointer;
  transition: transform 0.06s steps(2, end), box-shadow 0.06s steps(2, end), filter 0.15s;
}

.off-btn:hover:not(:disabled) { filter: brightness(1.1); }

.off-btn:active:not(:disabled) {
  transform: translate(4px, 4px);
  box-shadow: 0 0 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
}

.off-btn:disabled {
  cursor: default;
  opacity: 0.78;
}

.off-skip {
  padding: 4px 8px;
  font: inherit;
  font-size: 12px;
  color: var(--muted, #8a968c);
  background: transparent;
  border: 0;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.off-skip:hover { color: var(--text, #edf2e7); }

.spin { animation: off-spin 0.9s linear infinite; }

@keyframes off-spin {
  to { transform: rotate(360deg); }
}

@keyframes off-dot {
  0%, 59% { opacity: 1; }
  60%, 100% { opacity: 0.2; }
}

@keyframes off-seg {
  to {
    background: var(--accent, #ff9d2e);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent, #ff9d2e) 55%, transparent);
  }
}

@keyframes off-busy {
  0%, 29% {
    background: var(--accent, #ff9d2e);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent, #ff9d2e) 55%, transparent);
  }
  30%, 100% {
    background: color-mix(in srgb, var(--panel, #111614), #000 40%);
    box-shadow: none;
  }
}

.off-fade-enter-active,
.off-fade-leave-active { transition: opacity 0.22s ease; }
.off-fade-enter-from,
.off-fade-leave-to { opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  .spin,
  .off-chip i,
  .off-meter.busy i { animation: none; }
  .off-meter i { animation-duration: 0.01s; animation-delay: 0s; }
  .off-fade-enter-active,
  .off-fade-leave-active { transition: none; }
}
</style>