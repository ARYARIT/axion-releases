<script setup lang="ts">
import { computed } from "vue";
import { mcItem } from "../lib/mcItems";

// Иконка статуса: "i:<id предмета>" рисуется пикселями, "e:<эмодзи>" выводится как текст.
const props = withDefaults(defineProps<{ icon: string; size?: number }>(), { size: 20 });

const item = computed(() => (props.icon.startsWith("i:") ? mcItem(props.icon.slice(2)) : undefined));
const emoji = computed(() => (props.icon.startsWith("e:") ? props.icon.slice(2) : ""));

// склеиваем соседние пиксели одного цвета в ряду: так прямоугольников в разы меньше
const rects = computed(() => {
  const it = item.value;
  if (!it) return [];
  const out: { x: number; y: number; w: number; c: string }[] = [];
  it.rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let w = 1;
      while (x + w < row.length && row[x + w] === ch) w++;
      if (ch !== "." && it.palette[ch]) out.push({ x, y, w, c: it.palette[ch] });
      x += w;
    }
  });
  return out;
});
</script>

<template>
  <svg
    v-if="item"
    :class="['mc-icon', { ench: item.ench }]"
    :width="size"
    :height="size"
    viewBox="0 0 16 16"
    shape-rendering="crispEdges"
    role="img"
    :aria-label="item.label"
  >
    <rect v-for="(r, i) in rects" :key="i" :x="r.x" :y="r.y" :width="r.w" height="1" :fill="r.c" />
  </svg>
  <span v-else-if="emoji" class="mc-emoji" :style="{ fontSize: size * 0.85 + 'px', width: size + 'px', height: size + 'px' }">{{ emoji }}</span>
</template>

<style>
.mc-icon {
  display: block;
  flex: none;
}
/* зачарованные предметы мерцают фиолетовым, как в игре */
.mc-icon.ench {
  filter: drop-shadow(0 0 2px #b06bff);
  animation: mc-glint 2.4s ease-in-out infinite;
}
@keyframes mc-glint {
  50% {
    filter: drop-shadow(0 0 4px #d9a8ff) brightness(1.18);
  }
}
.mc-emoji {
  display: inline-grid;
  place-items: center;
  flex: none;
  line-height: 1;
  font-family: "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif;
}
</style>