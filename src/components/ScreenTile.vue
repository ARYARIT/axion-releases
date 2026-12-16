<script setup lang="ts">
import { t } from "../lib/i18n";
import { onBeforeUnmount, ref, watch } from "vue";
import { Maximize2 } from "@lucide/vue";

const props = defineProps<{
  stream: MediaStream;
  label: string;
  muted?: boolean;
}>();

const video = ref<HTMLVideoElement | null>(null);

watch(
  [video, () => props.stream],
  ([el, stream]) => {
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
  },
  { immediate: true, flush: "post" },
);

onBeforeUnmount(() => {
  if (video.value) video.value.srcObject = null;
});

function fullscreen() {
  const el = video.value;
  if (!el) return;
  if (document.fullscreenElement) void document.exitFullscreen();
  else void el.requestFullscreen().catch(() => undefined);
}
</script>

<template>
  <figure class="stile" @dblclick="fullscreen">
    <video ref="video" autoplay playsinline muted></video>
    <figcaption>{{ label }}</figcaption>
    <button type="button" class="stile-fs" :title="t('На весь экран (двойной клик)')" :aria-label="t('На весь экран')" @click.stop="fullscreen">
      <Maximize2 :size="14" />
    </button>
  </figure>
</template>

<style scoped>
.stile {
  position: relative;
  margin: 0;
  aspect-ratio: 16 / 9;
  background: #000;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.14));
  border-radius: 10px;
  overflow: hidden;
}
.stile video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #000;
}
.stile figcaption {
  position: absolute;
  left: 8px;
  bottom: 6px;
  max-width: calc(100% - 48px);
  padding: 2px 8px;
  font-size: 12px;
  color: #fff;
  background: rgba(0, 0, 0, 0.6);
  border-radius: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stile-fs {
  position: absolute;
  right: 6px;
  bottom: 6px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  color: #fff;
  background: rgba(0, 0, 0, 0.6);
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}
.stile:hover .stile-fs,
.stile-fs:focus-visible {
  opacity: 1;
}
</style>
