<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { loadImage } from "../lib/skin";

const props = defineProps<{ src: string }>();
const canvas = ref<HTMLCanvasElement | null>(null);
let seq = 0;

async function draw() {
  const my = ++seq;
  const el = canvas.value;
  if (!el || !props.src) return;
  try {
    const img = await loadImage(props.src);
    if (my !== seq) return;
    const g = el.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, 8, 8);
    g.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8); // лицо
    g.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8); // шляпа (второй слой)
  } catch {}
}

onMounted(draw);
watch(() => props.src, draw);
</script>

<template>
  <canvas ref="canvas" width="8" height="8" class="skin-head"></canvas>
</template>

<style scoped>
.skin-head {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
</style>