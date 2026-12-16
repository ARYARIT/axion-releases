<script setup lang="ts">
import { computed } from "vue";
import { Music, Pause, Play } from "@lucide/vue";
import { currentId, ensureSoundtracks, loading, playing, soundtrackOf, toggle, trackInfo } from "../lib/soundtrack";
import { t } from "../lib/i18n";

// Маленькая строка «♪ название» под ником в списках друзей и участников групп. Клик слушает/останавливает.
// Это не <button>: её кладут внутрь строк-кнопок, а кнопка в кнопке в HTML недопустима.
const props = defineProps<{ userId: string | null | undefined }>();

ensureSoundtracks([props.userId]);
const id = computed(() => soundtrackOf(props.userId));
const info = computed(() => trackInfo(id.value));
const now = computed(() => !!id.value && currentId.value === id.value && playing.value);
const busy = computed(() => loading.value && !now.value);

function onToggle() {
  if (id.value && !busy.value) void toggle(id.value);
}
</script>

<template>
  <span
    v-if="info"
    class="sc-chip"
    :class="{ now }"
    role="button"
    tabindex="0"
    :title="now ? t('Остановить') : t('Послушать: {title}', { title: info.title })"
    :aria-label="now ? t('Остановить музыку профиля') : t('Послушать музыку профиля: {title}', { title: info.title })"
    @click.stop="onToggle"
    @keydown.enter.stop.prevent="onToggle"
    @keydown.space.stop.prevent="onToggle"
  >
    <Pause v-if="now" :size="11" />
    <Play v-else :size="11" />
    <Music :size="11" class="sc-note" />
    <span class="sc-name">{{ info.title }}</span>
  </span>
</template>

<style scoped>
.sc-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; margin-top: 2px; padding: 1px 6px 1px 4px; font-size: 11px; line-height: 1.5; color: var(--muted, #8a968c); background: rgba(255, 255, 255, 0.04); border: 1px solid transparent; cursor: pointer; transition: color 0.2s, border-color 0.2s; }
.sc-chip:hover { color: var(--text, #edf2e7); border-color: var(--line, #343f38); }
.sc-chip.now { color: var(--accent); border-color: var(--accent); }
.sc-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.sc-note { flex: none; opacity: 0.7; }
.sc-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>