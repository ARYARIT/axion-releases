<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { ExternalLink, Music, Pause, Play, Volume2, VolumeX } from "@lucide/vue";
import {
  currentId,
  loadSoundtrack,
  muted,
  play,
  playing,
  soundtrackOf,
  stop,
  toggle,
  trackInfo,
  volume,
} from "../lib/soundtrack";
import { t } from "../lib/i18n";

// userId: чей профиль показываем. trackId: если задан (даже null), берём его вместо серверного (предпросмотр в редакторе).
const props = withDefaults(
  defineProps<{
    userId?: string | null;
    trackId?: string | null;
    autoplay?: boolean;
    compact?: boolean;
  }>(),
  { userId: null, trackId: undefined, autoplay: true, compact: false },
);

const id = computed(() => (props.trackId !== undefined ? props.trackId : soundtrackOf(props.userId)));
// встроенная мелодия или фрагмент из SoundCloud
const track = computed(() => {
  const i = trackInfo(id.value);
  return i && id.value ? { id: id.value, ...i } : null;
});
const active = computed(() => !!track.value && currentId.value === track.value.id && playing.value);

const vol = computed({
  get: () => (muted.value ? 0 : Math.round(volume.value * 100)),
  set: (v: number) => {
    volume.value = v / 100;
    muted.value = v === 0;
  },
});

let owned = false; // эту мелодию запустила именно эта карточка, значит ей и выключать

function sync() {
  const t = track.value;
  if (!props.autoplay) return;
  if (!t) {
    if (owned) stop();
    owned = false;
    return;
  }
  if (muted.value || volume.value === 0) return;
  owned = true;
  void play(t.id);
}
watch(id, sync);

onMounted(() => {
  if (props.trackId === undefined && props.userId) void loadSoundtrack(props.userId);
  sync();
});
onBeforeUnmount(() => {
  if (owned && track.value && currentId.value === track.value.id) stop();
});

function onToggle() {
  if (!track.value) return;
  owned = !active.value;
  void toggle(track.value.id);
}
function onMute() {
  muted.value = !muted.value;
  if (!muted.value && volume.value === 0) volume.value = 0.5;
}
</script>

<template>
  <section v-if="track" class="sb" :class="{ on: active, compact }" :aria-label="t('Саундтрек профиля')">
    <button
      type="button"
      class="sb-play"
      :title="active ? t('Остановить музыку') : t('Включить музыку')"
      :aria-label="active ? t('Остановить музыку') : t('Включить музыку')"
      @click="onToggle"
    >
      <Pause v-if="active" :size="18" />
      <Play v-else :size="18" />
    </button>

    <span class="sb-info">
      <small><Music :size="12" /> {{ t("Саундтрек профиля") }}</small>
      <strong>{{ track.title }}</strong>
      <em v-if="!compact">{{ track.sub }}</em>
    </span>

    <a
      v-if="track.url"
      class="sb-link"
      :href="track.url"
      target="_blank"
      rel="noopener noreferrer"
      :title="t('Открыть на SoundCloud')"
      :aria-label="t('Открыть трек на SoundCloud')"
    >
      <ExternalLink :size="15" />
    </a>

    <span class="sb-eq" :class="{ on: active }" aria-hidden="true">
      <i v-for="n in 5" :key="n" :style="{ '--n': n }"></i>
    </span>

    <span class="sb-vol">
      <button
        type="button"
        class="sb-mute"
        :title="muted ? t('Включить звук') : t('Выключить звук')"
        :aria-label="muted ? t('Включить звук') : t('Выключить звук')"
        @click="onMute"
      >
        <VolumeX v-if="muted || volume === 0" :size="16" />
        <Volume2 v-else :size="16" />
      </button>
      <input v-if="!compact" v-model.number="vol" type="range" min="0" max="100" step="5" :aria-label="t('Громкость')" />
    </span>
  </section>
</template>

<style scoped>
.sb {
  --panel: #111614;
  --panel-2: #151c19;
  --line: #343f38;
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  color: var(--text);
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-left: 3px solid var(--line);
}
.sb.on {
  border-left-color: var(--orange);
  background: linear-gradient(90deg, #2a2218, var(--panel-2) 60%);
}
.pp .sb,
.pf .sb {
  box-shadow: 3px 3px 0 var(--bg-deep);
}

.sb-play {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  color: #1b130e;
  background: var(--orange);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 #8d431e;
  cursor: pointer;
}
.sb-play:hover {
  filter: brightness(1.1);
}
.sb-play:active {
  box-shadow: none;
  transform: translate(2px, 2px);
}
.sb-play:focus-visible,
.sb-mute:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}

.sb-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.sb-info small {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
}
.sb.on .sb-info small {
  color: var(--orange);
}
.sb-info strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
}
.sb-info em {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-style: normal;
  color: var(--muted);
}

/* эквалайзер из квадратных столбиков */
.sb-eq {
  flex: none;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  width: 30px;
  height: 22px;
}
.sb-eq i {
  flex: 1;
  height: 3px;
  background: var(--line);
}
.sb-eq.on i {
  background: var(--orange);
  animation: sb-bounce 0.8s steps(5) infinite;
  animation-delay: calc(var(--n) * -0.17s);
}
@keyframes sb-bounce {
  0%, 100% { height: 3px; }
  25% { height: 20px; }
  50% { height: 9px; }
  75% { height: 15px; }
}

.sb-link {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--muted);
  border: 1px solid #4a5550;
}
.sb-link:hover {
  color: var(--text);
}
.sb-link:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}

.sb-vol {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.sb-mute {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--muted);
  background: transparent;
  border: 1px solid #4a5550;
  cursor: pointer;
}
.sb-mute:hover {
  color: var(--text);
}
.sb-vol input[type="range"] {
  width: 72px;
  accent-color: var(--orange);
}

.sb.compact {
  padding: 8px 10px;
  gap: 10px;
}
.sb.compact .sb-play {
  width: 34px;
  height: 34px;
}
.sb.compact .sb-eq {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .sb-eq.on i {
    animation: none;
    height: 10px;
  }
}
</style>