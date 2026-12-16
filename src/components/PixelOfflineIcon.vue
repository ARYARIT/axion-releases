<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(defineProps<{ searching?: boolean; size?: number }>(), {
  searching: false,
  size: 144,
});

const GRID = [
  "....##########....",
  "..###........###..",
  ".##............##.",
  "##..............##",
  "..................",
  ".....########.....",
  "...###......###...",
  "...##........##...",
  "..................",
  ".......####.......",
  "......##..##......",
  "..................",
  "........##........",
  "........##........",
];

const cells = computed(() => {
  const out: { x: number; y: number; g: number }[] = [];
  GRID.forEach((row, y) => {
    const g = y <= 3 ? 3 : y <= 7 ? 2 : y <= 10 ? 1 : 0;
    for (let x = 0; x < row.length; x++) if (row[x] === "#") out.push({ x, y, g });
  });
  return out;
});

const slash = computed(() =>
  Array.from({ length: 14 }, (_, i) => ({ x: Math.round(1 + (i * 15) / 13), y: i })),
);

const style = computed(() => ({
  width: `${props.size}px`,
  height: `${Math.round((props.size * 14) / 18)}px`,
}));
</script>

<template>
  <svg
    class="pxo"
    :class="{ searching }"
    :style="style"
    viewBox="0 0 18 14"
    shape-rendering="crispEdges"
    aria-hidden="true"
  >
    <rect
      v-for="(c, i) in cells"
      :key="`h${i}`"
      class="pxo-shade"
      :x="c.x + 0.5"
      :y="c.y + 0.5"
      width="1"
      height="1"
    />
    <rect
      v-for="(c, i) in cells"
      :key="`w${i}`"
      :class="`pxo-px g${c.g}`"
      :x="c.x"
      :y="c.y"
      width="1"
      height="1"
    />
    <rect
      v-for="(s, i) in slash"
      :key="`o${i}`"
      class="pxo-edge"
      :x="s.x - 1"
      :y="s.y"
      width="4"
      height="1"
    />
    <rect
      v-for="(s, i) in slash"
      :key="`s${i}`"
      class="pxo-slash"
      :x="s.x"
      :y="s.y"
      width="2"
      height="1"
    />
  </svg>
</template>

<style scoped>
.pxo {
  display: block;
  image-rendering: pixelated;
  filter: drop-shadow(0 0 10px color-mix(in srgb, var(--accent, #ff9d2e) 18%, transparent));
}

.pxo-shade { fill: rgba(0, 0, 0, 0.55); }
.pxo-px { fill: #aebbb1; }
.pxo-px.g0 { fill: var(--accent, #ff9d2e); }
.pxo-edge { fill: color-mix(in srgb, var(--panel, #111614), #000 40%); }
.pxo-slash { fill: #ff5a4d; }

.pxo:not(.searching) .g0 { animation: pxo-blink 1.6s steps(1, end) infinite; }
.pxo.searching .g0 { animation: pxo-wave 1.2s steps(1, end) infinite; }
.pxo.searching .g1 { animation: pxo-wave 1.2s steps(1, end) infinite 0.2s; }
.pxo.searching .g2 { animation: pxo-wave 1.2s steps(1, end) infinite 0.4s; }
.pxo.searching .g3 { animation: pxo-wave 1.2s steps(1, end) infinite 0.6s; }

@keyframes pxo-blink {
  0%, 59% { opacity: 1; }
  60%, 100% { opacity: 0.25; }
}

@keyframes pxo-wave {
  0%, 24% { opacity: 1; }
  25%, 100% { opacity: 0.2; }
}

@media (prefers-reduced-motion: reduce) {
  .pxo .pxo-px,
  .pxo.searching .pxo-px { animation: none; }
}
</style>