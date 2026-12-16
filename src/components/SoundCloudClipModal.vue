<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Check, ExternalLink, Pause, Play, X } from "@lucide/vue";
import { CLIP_MAX_SEC, CLIP_MIN_SEC, clipUrl, currentId, fmtTime, loading, makeClipId, play, playing, stop } from "../lib/soundtrack";
import type { ScInfo } from "../lib/soundtrack";
import { t } from "../lib/i18n";

// Окно выбора фрагмента: трек уже проверен (info), остаётся выбрать начало и длину.
const props = defineProps<{ info: ScInfo; initial?: { start: number; end: number } | null }>();
const emit = defineEmits<{
  (e: "confirm", clip: { start: number; end: number }): void;
  (e: "cancel"): void;
}>();

const total = computed(() => Math.max(1, props.info.duration));
const maxLen = computed(() => Math.min(CLIP_MAX_SEC, total.value));
const minLen = computed(() => Math.min(CLIP_MIN_SEC, maxLen.value));

const len = ref(props.initial ? Math.min(maxLen.value, Math.max(minLen.value, props.initial.end - props.initial.start)) : maxLen.value);
const start = ref(props.initial ? Math.min(props.initial.start, total.value - len.value) : 0);
const end = computed(() => start.value + len.value);

const clampStart = (v: number) => Math.round(Math.min(Math.max(0, v), total.value - len.value));

// ---------- Перетаскивание окна фрагмента ----------
const track = ref<HTMLElement | null>(null);
let drag: { x: number; from: number } | null = null;
const winStyle = computed(() => ({
  left: `${(start.value / total.value) * 100}%`,
  width: `${(len.value / total.value) * 100}%`,
}));

function onWinDown(e: PointerEvent) {
  drag = { x: e.clientX, from: start.value };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onWinMove(e: PointerEvent) {
  if (!drag || !track.value) return;
  const w = track.value.getBoundingClientRect().width || 1;
  start.value = clampStart(drag.from + ((e.clientX - drag.x) / w) * total.value);
}
function onWinUp() {
  if (!drag) return;
  drag = null;
  restartIfPlaying();
}
function onTrackDown(e: PointerEvent) {
  if (!track.value || (e.target as HTMLElement).closest(".cm-win")) return;
  const r = track.value.getBoundingClientRect();
  start.value = clampStart(((e.clientX - r.left) / r.width) * total.value - len.value / 2);
  restartIfPlaying();
}
function onWinKey(e: KeyboardEvent) {
  const step = e.shiftKey ? 5 : 1;
  if (e.key === "ArrowLeft") start.value = clampStart(start.value - step);
  else if (e.key === "ArrowRight") start.value = clampStart(start.value + step);
  else return;
  e.preventDefault();
  restartIfPlaying();
}
function onLen() {
  start.value = clampStart(start.value); // окно не должно выйти за конец трека
}

// ---------- Прослушивание ----------
const clipId = () => makeClipId({ path: props.info.path, start: start.value, end: end.value, title: "" });
const previewing = computed(() => playing.value && currentId.value?.startsWith("sc|") === true);
const failed = ref(false);
async function listen() {
  failed.value = false;
  if (previewing.value) return stop();
  try {
    failed.value = !(await play(clipId()));
  } catch {
    failed.value = true;
  }
}
function restartIfPlaying() {
  if (previewing.value) void play(clipId());
}

function confirm() {
  stop();
  emit("confirm", { start: start.value, end: end.value });
}
function cancel() {
  stop();
  emit("cancel");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") cancel();
}
onMounted(() => {
  stop(); // тишина, пока выбираем
  document.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey);
  stop();
});
</script>

<template>
  <Teleport to="body">
    <div class="cm-backdrop" @mousedown.self="cancel">
      <section class="cm" role="dialog" aria-modal="true" :aria-label="t('Выбор фрагмента песни')">
        <button type="button" class="cm-x" :title="t('Закрыть')" :aria-label="t('Закрыть')" @click="cancel"><X :size="18" /></button>

        <header class="cm-head">
          <img v-if="info.artwork" class="cm-art" :src="info.artwork" alt="" referrerpolicy="no-referrer" />
          <span v-else class="cm-art none" aria-hidden="true">♪</span>
          <div class="cm-meta">
            <strong>{{ info.title }}</strong>
            <small>{{ info.artist }} · {{ fmtTime(info.duration) }}</small>
            <a :href="clipUrl(info.path)" target="_blank" rel="noopener noreferrer" class="cm-link">
              {{ t("Открыть на SoundCloud") }} <ExternalLink :size="12" />
            </a>
          </div>
        </header>

        <p class="cm-hint">
          {{ t("Выберите отрезок до {max} сек: он будет играть по кругу в вашем профиле. Перетащите окно по шкале или двигайте его стрелками (Shift — по 5 секунд).", { max: CLIP_MAX_SEC }) }}
        </p>

        <div ref="track" class="cm-track" @pointerdown="onTrackDown">
          <div
            class="cm-win"
            :class="{ on: previewing }"
            :style="winStyle"
            role="slider"
            tabindex="0"
            :aria-label="t('Начало фрагмента')"
            :aria-valuemin="0"
            :aria-valuemax="total - len"
            :aria-valuenow="start"
            :aria-valuetext="t('с {from} до {to}', { from: fmtTime(start), to: fmtTime(end) })"
            @pointerdown.stop="onWinDown"
            @pointermove="onWinMove"
            @pointerup="onWinUp"
            @pointercancel="onWinUp"
            @keydown="onWinKey"
          ></div>
        </div>
        <div class="cm-scale"><span>0:00</span><span>{{ fmtTime(total) }}</span></div>

        <div class="cm-range">
          <b>{{ fmtTime(start) }} – {{ fmtTime(end) }}</b>
          <span>{{ t("{len} сек из {max}", { len, max: maxLen }) }}</span>
        </div>

        <label class="cm-len">
          <span>{{ t("Длина фрагмента") }}</span>
          <input v-model.number="len" type="range" :min="minLen" :max="maxLen" step="1" :disabled="minLen === maxLen" @input="onLen" @change="restartIfPlaying" />
        </label>

        <p v-if="failed" class="cm-err">{{ t("Не удалось запустить звук. Нажмите «Послушать» ещё раз или проверьте интернет.") }}</p>

        <footer class="cm-actions">
          <button type="button" class="cm-btn ghost" :disabled="loading" @click="listen">
            <Pause v-if="previewing" :size="16" />
            <Play v-else :size="16" />
            {{ loading ? t("Загружаем…") : previewing ? t("Остановить") : t("Послушать фрагмент") }}
          </button>
          <span class="cm-grow"></span>
          <button type="button" class="cm-btn ghost" @click="cancel">{{ t("Отмена") }}</button>
          <button type="button" class="cm-btn" @click="confirm"><Check :size="16" /> {{ t("Использовать") }}</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.cm-backdrop { position: fixed; inset: 0; z-index: 300; display: grid; place-items: center; padding: 24px; background: rgba(5, 7, 6, 0.74); }
.cm {
  --panel-2: color-mix(in srgb, var(--panel, #111614), #fff 3%); --panel-3: color-mix(in srgb, var(--panel, #111614), #000 40%); --text: #edf2e7; --muted: #8a968c; --orange: var(--accent);
  position: relative; display: flex; flex-direction: column; gap: 12px; width: min(520px, 100%); max-height: 100%; overflow-y: auto;
  padding: 22px; color: var(--text); background: var(--panel, #111614); border: 1px solid var(--line, #343f38);
}
.cm-x { position: absolute; top: 10px; right: 10px; display: grid; place-items: center; width: 30px; height: 30px; color: var(--muted); background: transparent; border: 0; cursor: pointer; }
.cm-x:hover { color: var(--text); background: var(--panel-2); }
.cm-head { display: flex; align-items: center; gap: 14px; padding-right: 28px; }
.cm-art { flex: none; width: 72px; height: 72px; object-fit: cover; background: var(--panel-3); border: 1px solid var(--line, #343f38); }
.cm-art.none { display: grid; place-items: center; font-size: 30px; color: var(--orange); }
.cm-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.cm-meta strong { overflow-wrap: anywhere; }
.cm-meta small { color: var(--muted); font-size: 12px; }
.cm-link { display: inline-flex; align-items: center; gap: 4px; width: fit-content; font-size: 12px; color: var(--orange); text-decoration: none; }
.cm-link:hover { text-decoration: underline; }
.cm-hint { margin: 0; font-size: 13px; line-height: 1.45; color: var(--muted); }

.cm-track { position: relative; height: 54px; margin-top: 4px; background: var(--panel-3); border: 1px solid var(--line, #343f38); cursor: pointer; touch-action: none; }
.cm-win {
  position: absolute; top: -1px; bottom: -1px; min-width: 10px; background: color-mix(in srgb, var(--orange) 30%, transparent);
  border: 2px solid var(--orange); cursor: grab; touch-action: none; transition: background 0.2s;
}
.cm-win:active { cursor: grabbing; }
.cm-win.on { background: color-mix(in srgb, var(--orange) 48%, transparent); }
.cm-win:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
.cm-scale { display: flex; justify-content: space-between; margin-top: -6px; font-size: 11px; color: var(--muted); }
.cm-range { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.cm-range b { font-size: 18px; }
.cm-range span { font-size: 12px; color: var(--muted); }
.cm-len { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--muted); }
.cm-len input { width: 100%; accent-color: var(--orange); }
.cm-err { margin: 0; font-size: 13px; color: #df6055; }
.cm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.cm-grow { flex: 1; }
.cm-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px; font: inherit; font-weight: 700; color: var(--accent-ink, #1b130e);
  background: var(--orange); border: 1px solid var(--orange); cursor: pointer;
}
.cm-btn.ghost { color: var(--text); background: transparent; border-color: var(--line, #343f38); }
.cm-btn:hover:not(:disabled) { filter: brightness(1.1); }
.cm-btn:disabled { opacity: 0.55; cursor: default; }
.cm-btn:focus-visible, .cm-x:focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }
</style>