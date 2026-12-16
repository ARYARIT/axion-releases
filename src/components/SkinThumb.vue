<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { detectSlim, loadImage, normalizeTo64, renderFlat, type SkinModel } from "../lib/skin";

const props = defineProps<{ src: string; model: SkinModel }>();
const canvas = ref<HTMLCanvasElement | null>(null);
let seq = 0;

// маленькая картинка персонажа спереди для плитки скина
async function draw() {
  const my = ++seq;
  const el = canvas.value;
  if (!el || !props.src) return;
  try {
    const img = await loadImage(props.src);
    if (my !== seq) return;
    const c = normalizeTo64(img);
    const slim = props.model === "slim" ? true : props.model === "classic" ? false : detectSlim(c);
    const flat = renderFlat(c, "front", slim);
    el.width = flat.width;
    el.height = flat.height;
    const g = el.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, el.width, el.height);
    g.drawImage(flat, 0, 0);
  } catch {}
}

onMounted(draw);
watch(() => [props.src, props.model], draw);
</script>

<template>
  <canvas ref="canvas" width="16" height="32" class="skin-thumb"></canvas>
</template>

<style scoped>
.skin-thumb {
  display: block;
  width: 48px;
  height: 96px;
  image-rendering: pixelated;
}
</style>