<script setup lang="ts">
import { computed } from "vue";
import { UsersRound } from "@lucide/vue";

const props = withDefaults(
  defineProps<{
    name: string;
    iconUrl?: string | null;
    size?: number;
  }>(),
  { iconUrl: null, size: 38 },
);

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "#ef762d"];
const bg = computed(() => {
  let h = 0;
  for (const ch of props.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
});
</script>

<template>
  <span
    class="gav"
    :style="{ width: size + 'px', height: size + 'px', background: iconUrl ? '#0b0f0e' : bg }"
  >
    <img v-if="iconUrl" :src="iconUrl" :alt="name" draggable="false" />
    <UsersRound v-else :size="Math.round(size * 0.48)" />
  </span>
</template>

<style scoped>
.gav {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  color: #1b130e;
  border: 2px solid var(--bg-deep);
}
.gav img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
</style>
