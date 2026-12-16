<script setup lang="ts">
import { computed } from "vue";
import { LOCK_SVG, TIERS, type Tier } from "../lib/badgeCatalog";

const props = withDefaults(defineProps<{ tier: Tier; svg: string; locked?: boolean; size?: number }>(), { size: 64 });

const vars = computed(() => ({
  "--s": props.size + "px",
  "--c1": TIERS[props.tier].c1,
  "--c2": TIERS[props.tier].c2,
  "--glow": TIERS[props.tier].glow,
}));
</script>

<template>
  <span class="em" :class="[tier, { locked }]" :style="vars">
    <i class="em-aura"></i>
    <i class="em-rim"></i>
    <i class="em-face"></i>
    <span class="em-glyph" v-html="svg"></span>
    <i v-if="!locked" class="em-shine"></i>
    <span v-if="locked" class="em-lock" v-html="LOCK_SVG"></span>
  </span>
</template>

<style scoped>
.em {
  --oct: polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%);
  position: relative;
  display: inline-block;
  flex: none;
  width: var(--s);
  height: var(--s);
}
.em i,
.em-glyph,
.em-lock {
  position: absolute;
}
.em-aura {
  inset: -24%;
  background: radial-gradient(circle, var(--glow), transparent 66%);
  opacity: 0.5;
  pointer-events: none;
}
.em-rim {
  inset: 0;
  background: linear-gradient(145deg, var(--c1), var(--c2));
  clip-path: var(--oct);
}
.em-face {
  inset: 7%;
  background: radial-gradient(circle at 35% 25%, color-mix(in srgb, var(--c2) 60%, #1b1b22), #0d1013 78%);
  clip-path: var(--oct);
}
.em-glyph {
  inset: 25%;
  display: grid;
  place-items: center;
  color: var(--c1);
  filter: drop-shadow(0 0 4px var(--glow));
}
.em-glyph :deep(svg) {
  width: 100%;
  height: 100%;
}
.em-shine {
  inset: 0;
  clip-path: var(--oct);
  background: linear-gradient(115deg, transparent 38%, rgba(255, 255, 255, 0.55) 50%, transparent 62%) -120% 0 / 220% 100% no-repeat;
  animation: em-sweep 4.4s ease-in-out infinite;
  pointer-events: none;
}
.em.netherite .em-rim {
  background: linear-gradient(145deg, #e0a8ff, #5b3a73 55%, #2a1836);
}
.em.diamond .em-rim {
  background: linear-gradient(145deg, #c7fbff, #4fd2ea 50%, #1e8fb0);
}
.em.locked .em-rim {
  background: linear-gradient(145deg, #5b626c, #2b3037);
}
.em.locked .em-face {
  background: #0f1215;
}
.em.locked .em-glyph {
  color: #5f6770;
  filter: none;
}
.em.locked .em-aura {
  display: none;
}
.em-lock {
  right: -4%;
  bottom: -4%;
  display: grid;
  place-items: center;
  width: 38%;
  height: 38%;
  padding: 18%;
  color: #cfd6dd;
  background: #1a1e23;
  border: 1px solid #3b424a;
}
.em-lock :deep(svg) {
  width: 100%;
  height: 100%;
}
@keyframes em-sweep {
  0%,
  55% {
    background-position: -120% 0;
  }
  100% {
    background-position: 120% 0;
  }
}
@keyframes em-pulse {
  50% {
    opacity: 0.9;
    transform: scale(1.08);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .em.diamond .em-aura,
  .em.netherite .em-aura {
    animation: em-pulse 2.6s ease-in-out infinite;
  }
}
@media (prefers-reduced-motion: reduce) {
  .em-shine {
    animation: none;
    display: none;
  }
}
</style>