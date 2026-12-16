<script setup lang="ts">
import { RefreshCw } from "@lucide/vue";
import { t } from "../lib/i18n";
import { networkMessage } from "../lib/network";
import PixelOfflineIcon from "./PixelOfflineIcon.vue";

withDefaults(defineProps<{ message?: string; busy?: boolean; compact?: boolean }>(), {
  message: "",
  busy: false,
  compact: false,
});
const emit = defineEmits<{ (e: "retry"): void }>();
</script>

<template>
  <div class="nn" :class="{ compact }" role="status">
    <i class="nn-bar" aria-hidden="true"></i>
    <div class="nn-plate">
      <PixelOfflineIcon :size="compact ? 52 : 92" :searching="busy" />
    </div>
    <div class="nn-body">
      <span class="nn-over">{{ t("НЕТ СВЯЗИ") }}</span>
      <p class="nn-text">{{ message || networkMessage() }}</p>
      <button type="button" class="nn-btn" :disabled="busy" @click="emit('retry')">
        <RefreshCw :size="13" :stroke-width="2.6" :class="{ spin: busy }" />
        {{ busy ? t("Проверяю…") : t("Повторить") }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.nn {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  margin: 10px 0;
  padding: 24px 22px 22px;
  text-align: center;
  color: var(--text, #edf2e7);
  background: linear-gradient(180deg, color-mix(in srgb, var(--panel, #111614), #fff 3%), var(--panel, #101614));
  border: 2px solid var(--line, #343f38);
  box-shadow: 0 0 0 2px var(--bg-deep, #0b0f0e), 4px 4px 0 2px rgba(0, 0, 0, 0.45);
}

.nn-bar {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: linear-gradient(180deg, var(--accent, #ff9d2e), color-mix(in srgb, var(--accent, #ef762d), #000 45%));
  box-shadow: 0 0 10px color-mix(in srgb, var(--accent, #ff9d2e) 45%, transparent);
}

.nn-plate {
  display: grid;
  place-items: center;
  padding: 14px 22px;
  background:
    radial-gradient(circle at 50% 55%, color-mix(in srgb, var(--accent, #ff9d2e) 14%, transparent), transparent 65%),
    var(--bg-deep, #0b0f0e);
  border: 2px solid var(--line, #343f38);
  box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.35);
}

.nn-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.nn-over {
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--accent, #ff9d2e);
}

.nn-text {
  margin: 0;
  max-width: 340px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted, #8a968c);
}

.nn-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  margin-top: 4px;
  padding: 0 16px;
  font-family: var(--pixel, "Press Start 2P", monospace);
  font-size: 9px;
  color: var(--accent-ink, #1b130e);
  background: var(--accent, #ff9d2e);
  border: 1px solid var(--bg-deep, #0b0f0e);
  box-shadow: 3px 3px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  cursor: pointer;
  transition: transform 0.06s steps(2, end), box-shadow 0.06s steps(2, end), filter 0.15s;
}

.nn-btn:hover:not(:disabled) { filter: brightness(1.1); }

.nn-btn:active:not(:disabled) {
  transform: translate(3px, 3px);
  box-shadow: 0 0 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
}

.nn-btn:disabled {
  cursor: default;
  opacity: 0.75;
}

.spin { animation: nn-spin 0.9s linear infinite; }

@keyframes nn-spin {
  to { transform: rotate(360deg); }
}

.nn.compact {
  flex-direction: row;
  align-items: center;
  gap: 14px;
  padding: 12px 14px 12px 18px;
  text-align: left;
}

.nn.compact .nn-plate { padding: 8px 10px; }

.nn.compact .nn-body {
  align-items: flex-start;
  gap: 6px;
}

.nn.compact .nn-text { max-width: none; font-size: 12px; }

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
}
</style>