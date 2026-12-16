<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";
import BadgeEmblem from "./BadgeEmblem.vue";
import { TIERS } from "../lib/badgeCatalog";
import { playBadgeSound } from "../lib/badgeSound";
import type { ToastItem } from "../lib/badgeToast";
import { t } from "../lib/i18n";

const props = defineProps<{ item: ToastItem }>();
const emit = defineEmits<{ (e: "done"): void }>();

let timer: ReturnType<typeof setTimeout> | null = null;

onMounted(() => {
  playBadgeSound(props.item.tier);
  timer = setTimeout(() => emit("done"), 6500);
});
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <div
    class="bt"
    role="status"
    aria-live="polite"
    :style="{ '--c1': TIERS[item.tier].c1, '--c2': TIERS[item.tier].c2, '--glow': TIERS[item.tier].glow }"
  >
    <span class="bt-sweep"></span>
    <BadgeEmblem :tier="item.tier" :svg="item.svg" :size="56" />
    <span class="bt-text">
      <small>{{ t("Достижение получено") }}</small>
      <b>{{ item.name }}</b>
      <em>+{{ item.xp }} XP · {{ item.tierLabel }}</em>
    </span>
  </div>
</template>

<style scoped>
.bt {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 9999;
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 300px;
  max-width: 390px;
  padding: 12px 20px 12px 14px;
  overflow: hidden;
  pointer-events: none;
  background: linear-gradient(135deg, color-mix(in srgb, var(--c2) 42%, #101316), #0d1013 72%);
  border: 1px solid var(--c1);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6), 0 18px 44px -10px rgba(0, 0, 0, 0.75), 0 0 34px -2px var(--glow);
  animation: bt-life 6.5s cubic-bezier(0.16, 1, 0.3, 1) both, bt-pulse 1.8s ease-in-out infinite;
}
.bt-sweep {
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 35%, color-mix(in srgb, var(--c1) 35%, transparent) 50%, transparent 65%) -120% 0 / 220% 100% no-repeat;
  animation: bt-sweep 1.6s 0.4s ease-out both;
}
.bt-text {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.bt-text small {
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.65;
}
.bt-text b {
  font-size: 18px;
  line-height: 1.2;
  color: var(--c1);
  text-shadow: 0 0 14px var(--glow);
}
.bt-text em {
  font-size: 13px;
  font-style: normal;
  opacity: 0.85;
}
@keyframes bt-life {
  0% {
    opacity: 0;
    transform: translateY(36px) scale(0.96);
  }
  7% {
    opacity: 1;
    transform: none;
  }
  92% {
    opacity: 1;
    transform: none;
  }
  100% {
    opacity: 0;
    transform: translateY(10px);
  }
}
@keyframes bt-pulse {
  50% {
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6), 0 18px 44px -10px rgba(0, 0, 0, 0.75), 0 0 54px 4px var(--glow);
  }
}
@keyframes bt-sweep {
  to {
    background-position: 120% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bt,
  .bt-sweep {
    animation: bt-life 6.5s linear both;
  }
}
</style>